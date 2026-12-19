/**
 * Session keeper sidecar (review R10-B).
 *
 * Owns exactly three things the gateway must never do: spawn/close Chrome, drive CDP, and talk to
 * AWS Quick's login surface. It exposes a tiny loopback HTTP API for the Admin UI (through the
 * gateway) and pushes harvested sessions into the gateway vault with a shared Bearer token.
 *
 * Control flow (deliberate): the UI/gateway *asks* for a refresh; the keeper never accepts commands
 * from anything but its token-authenticated loopback endpoint, and `QUICK_KEEPER_ARMED=1` is
 * required before a browser may start (DNS-rebinding / drive-by protection, Neon R10-E).
 */
import http from 'node:http';
import { keeperError, assertLoopbackHttp, cdpListTargets, pickPageTarget, CdpConnection } from './cdp.mjs';
import {
  resolveChromePath,
  launchChrome,
  closeChrome,
  waitForChromeExit,
  profileLockState,
  compactProfile,
  profileSize,
  profileSizeDetailed,
  DISPOSABLE_PROFILE_ENTRIES,
  launchFingerprint,
} from './chrome.mjs';
import { harvestSession, waitForSignIn, waitForPageUrl, QUICK_ORIGIN } from './harvest.mjs';
import { createKeeperState, KeeperConflict, MIN_RUNTIME_ARM_MS, MAX_RUNTIME_ARM_MS } from './state.mjs';
import { profileDirForAccount } from './config.mjs';
import { detectGoogleSession, detectIdpSession } from './google-session.mjs';

/** Compact a profile created outside an interactive login only when it grew past this ceiling. */
const COMPACT_THRESHOLD_BYTES = 25 * 1024 * 1024;
import fsp from 'node:fs/promises';
import path from 'node:path';
import { constantTimeEqual, isLoopbackAddress } from '../gateway/security.mjs';

const BODY_LIMIT = 16 * 1024;
const DEFAULT_SLEEP = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The AWS account id lives in the wsUrl path: `/sn/account/<id>/wsproxy/...`. */
function upstreamIdFromWsUrl(wsUrl) {
  const match = String(wsUrl ?? '').match(/\/sn\/account\/([^/]+)\//);
  return match ? decodeURIComponent(match[1]) : null;
}

function defaultLog(level, message, extra = {}) {
  const line = { at: new Date().toISOString(), level, message, ...extra };
  const out = level === 'error' ? console.error : console.log;
  out(`[keeper] ${JSON.stringify(line)}`);
}

function jsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.byteLength;
      if (total > BODY_LIMIT) {
        reject(keeperError('KEEPER_BODY_TOO_LARGE', 'Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(keeperError('KEEPER_BAD_JSON', 'Malformed JSON body'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * @param {{
 *   config: ReturnType<import('./config.mjs').readKeeperConfig>,
 *   deps?: Record<string, any>,
 * }} options
 */
export function createKeeper({ config, deps = {} }) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? DEFAULT_SLEEP;
  const log = deps.log ?? defaultLog;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const launch = deps.launchChrome ?? launchChrome;
  const close = deps.closeChrome ?? closeChrome;
  const listTargets = deps.cdpListTargets ?? cdpListTargets;
  const openCdp = deps.openCdp ?? CdpConnection.open;
  const harvest = deps.harvestSession ?? harvestSession;
  const waitSignIn = deps.waitForSignIn ?? waitForSignIn;
  const detectGoogleProbe = deps.detectGoogleSession ?? detectGoogleSession;
  // HANDOFF §32 (C1-waiver): the probe the keeper actually needs answers for BOTH IdP families —
  // Google SSO *and* AWS Sign-in. Tests inject it as `detectIdpSession`; without it we adapt the
  // Google probe (real or mocked) below, so a Google-only mock keeps its old meaning.
  const detectIdpProbe = deps.detectIdpSession ?? null;
  const resolveChrome = deps.resolveChromePath ?? resolveChromePath;
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;

  const gatewayBase = assertLoopbackHttp(config.gateway, { code: 'KEEPER_GATEWAY_NOT_LOOPBACK', what: 'Gateway URL' });
  const state = createKeeperState({
    now,
    cooldownMs: config.cooldownMs,
    maxLaunchesPerHour: config.maxLaunchesPerHour,
    maxInteractiveLaunchesPerHour: config.maxInteractiveLaunchesPerHour,
    maxTotalLaunchesPerHour: config.maxTotalLaunchesPerHour,
    maxInteractivePerAccountPerHour: config.maxInteractivePerAccountPerHour,
    maxTotalPerAccountPerHour: config.maxTotalPerAccountPerHour,
    maxAutoReloginPerDay: config.maxAutoReloginPerDay,
    mode: config.mode,
    armed: config.armed,
  });

  const chromePath = config.chromePath || resolveChrome({ env, platform });
  if (!chromePath) {
    // Keep the keeper up (so the UI can explain what is missing) but never pretend it can work.
    log('error', 'keeper.chrome_missing', { hint: 'Set QUICK_KEEPER_CHROME to chrome.exe/msedge.exe' });
  }

  let activeHandle = null;
  let activeCdp = null;
  let cancelRequested = false;
  let lastKnownPageUrl = null;
  let currentProfileDir = null;
  let lastRunHarvested = false;
  let lastCompaction = null;
  const idpSessionCache = new Map(); // accountId -> { value, reason, expiresAt }
  const autoReloginBlocked = new Map(); // accountId -> { reason, sticky?, minExpiresAt?, at }
  const autoSkipLoggedAt = new Map(); // `${accountId}:${reason}` -> last log ms
  const autoReloginOutcomes = new Map(); // accountId -> { outcome, at, consecutiveFailures, durationMs }

  const gatewayHeaders = () => ({
    authorization: `Bearer ${config.token}`,
    'content-type': 'application/json',
  });

  async function pushSession({ accountId, cookieHeader, wsUrl, csrfToken, sessionExpiresAt = null }) {
    const res = await fetchImpl(new URL('/admin/api/keeper/session', gatewayBase), {
      method: 'POST',
      headers: gatewayHeaders(),
      // `sessionExpiresAt` (§25.4) is metadata computed from the CDP jar; the gateway would otherwise
      // have to guess it from a header that carries no expiry attributes.
      body: JSON.stringify({ accountId, cookieHeader, wsUrl, csrfToken, sessionExpiresAt }),
      signal: AbortSignal.timeout(15_000),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      throw keeperError(payload?.error?.code ?? 'KEEPER_GATEWAY_REJECTED',
        payload?.error?.message ?? `Gateway rejected the session (HTTP ${res.status})`);
    }
    return payload;
  }

  async function fetchWork() {
    const res = await fetchImpl(new URL('/admin/api/keeper/work', gatewayBase), {
      headers: gatewayHeaders(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw keeperError('KEEPER_GATEWAY_WORK_FAILED', `Gateway /keeper/work returned HTTP ${res.status}`);
    }
    return res.json();
  }

  async function waitForPageTarget(cdpBase, { timeoutMs = 10_000 } = {}) {
    const deadline = now() + timeoutMs;
    while (now() <= deadline) {
      const targets = await listTargets(cdpBase).catch(() => []);
      const target = pickPageTarget(targets);
      if (target) return target;
      await sleep(250);
    }
    return null;
  }

  /**
   * Probe whether an account profile can drive a Google-SSO re-login. Cached (10 min for a
   * definitive answer, 1 min for an unreadable/locked DB) so the 20s poll does not reopen SQLite
   * every tick. `null` (unknown) is never treated as "no session": we skip and retry next tick.
   */
  /**
   * Normalise any probe result to one shape: `{ hasIdpSession, idp, names, reason, ... }`.
   * A probe that only knows Google (`{hasGoogleSession}` — the older test doubles) is still valid:
   * `true` ⇒ an IdP session; `null` ⇒ unreadable DB (never treated as "no"); `false` ⇒ none.
   */
  function rawIdpProbe(profileDir) {
    if (detectIdpProbe) return detectIdpProbe(profileDir);
    const g = detectGoogleProbe(profileDir);
    if (!g) return null;
    if (typeof g.hasIdpSession === 'boolean' || g.hasIdpSession === null) return g;
    const google = g.hasGoogleSession;
    const aws = g.hasAwsSigninSession ?? false;
    const undetermined = google === null || g.hasAwsSigninSession === null;
    const hasSession = google === true || aws === true ? true : (undetermined ? null : false);
    const awsReason = g.awsReason ?? null;
    return {
      hasIdpSession: hasSession,
      idp: google === true ? 'google' : (aws === true ? 'aws-signin' : null),
      names: google === true ? (g.names ?? []) : (aws === true ? (g.awsNames ?? []) : []),
      reason: hasSession === true
        ? (google === true ? 'OK' : (awsReason ?? 'AWS_SIGNIN_SESSION_OK'))
        : (awsReason && awsReason.startsWith('AWS_SIGNIN') ? awsReason : (g.reason ?? 'NO_GOOGLE_AUTH_COOKIE')),
      google,
      awsSignin: aws,
      awsNames: g.awsNames ?? [],
      visited: g.visited ?? [],
      googleReason: g.reason,
      awsReason,
      dbState: g.dbState,
      dbPath: g.dbPath,
    };
  }

  /**
   * Probe whether an account profile holds a usable, long-lived IdP session (Google SSO or AWS
   * Sign-in) — cached (10 min for a definitive answer, 1 min for an unreadable/locked DB) so the 20s
   * poll does not reopen SQLite every tick. `null` (unknown) is never treated as "no": skip + retry.
   */
  function probeIdpSession(profileDir, accountId) {
    const cached = idpSessionCache.get(accountId);
    if (cached && cached.expiresAt > now()) return { value: cached.value, reason: cached.reason };
    let probe = null;
    try {
      probe = rawIdpProbe(profileDir);
    } catch {
      probe = null;
    }
    const value = probe && (typeof probe.hasIdpSession === 'boolean' || probe.hasIdpSession === null)
      ? probe.hasIdpSession
      : null;
    const reason = probe?.reason ?? 'IDP_SESSION_UNKNOWN';
    idpSessionCache.set(accountId, {
      value,
      reason,
      expiresAt: now() + (value === null ? 60_000 : 10 * 60_000),
    });
    return { value, reason };
  }

  function logAutoSkipOnce(accountId, reason) {
    const key = `${accountId}:${reason}`;
    const last = autoSkipLoggedAt.get(key) ?? 0;
    if (now() - last < 60 * 60_000) return;
    autoSkipLoggedAt.set(key, now());
    log('info', 'keeper.auto_relogin_skipped', { accountId, reason });
  }

  /** Skip auto re-login for an account until the block clears (manual refresh clears it). */
  function autoReloginBlockFor(next) {
    const blocked = autoReloginBlocked.get(next.accountId);
    if (!blocked) return null;
    if (blocked.sticky) return blocked;
    const expiry = Number.isFinite(Number(next.sessionExpiresAt)) ? Number(next.sessionExpiresAt) : null;
    if ('blockedExpiresAt' in blocked) {
      if (expiry === blocked.blockedExpiresAt) return blocked;
      autoReloginBlocked.delete(next.accountId);
      return null;
    }
    autoReloginBlocked.delete(next.accountId);
    return null;
  }

  async function runOnce({
    accountId,
    mode,
    expectedUpstreamAccountId = null,
    boundUpstreamAccountIds = null,
    budget = null,
    ticket = false,
    autoRelogin = false,
  }) {
    state.begin({ accountId, mode, budget, ticket, autoRelogin });
    lastRunHarvested = false;
    let handle = null;
    let cdp = null;
    // Review R37/§24.1-2: the `refresh` run that actually harvests must be able to say WHICH `seed`
    // login it is picking up — otherwise counting `seed ×5 on a fresh profile` stays manual and
    // `hasWsUrl` is missing from the one log line the acceptance criteria names.
    let harvestOrigin = null;
    try {
      // One profile per account (review R24-A): a shared profile kept the first account's SSO
      // cookies, so every new account reopened already signed in as the old one.
      const profileDir = profileDirForAccount(config.profileRoot, accountId);
      currentProfileDir = profileDir;
      // Review R36 — record the evidence up front, because the last two "root cause" conclusions in
      // this project were both wrong for the same reason: the run that "proved" them reused state
      // nobody wrote down. `profileState: 'fresh'|'reused'` plus the Google-session answer and the
      // exact flag set would have settled R35 on the spot instead of days later by hand.
      //
      // Secrets: this logs cookie NAMES and counts only — never values, never a full path, and the
      // start URL is reduced to its origin by `launchFingerprint`.
      const fingerprint = launchFingerprint({
        chromePath,
        profileDir,
        headless: mode === 'refresh',
        startUrl: `${QUICK_ORIGIN}/`,
        mode: mode === 'cdp-clean' ? 'cdp-clean' : (mode === 'seed' ? 'seed' : 'harvest'),
      });
      let idpSession = null;
      try {
        const probe = rawIdpProbe(profileDir);
        // `visited` separates "Google was only visited" from "Google was signed in" in the log, so a
        // 409 refusal can be diagnosed from evidence instead of re-opening Chrome to check (R38).
        idpSession = {
          hasSession: probe?.hasIdpSession ?? probe?.hasGoogleSession ?? null,
          idp: probe?.idp ?? null,
          hasGoogleSession: probe?.google ?? probe?.hasGoogleSession ?? null,
          hasAwsSigninSession: probe?.awsSignin ?? probe?.hasAwsSigninSession ?? null,
          names: probe?.names ?? [],
          awsNames: probe?.awsNames ?? [],
          visited: probe?.visited ?? [],
          reason: probe?.reason ?? null,
        };
      } catch {
        idpSession = null;
      }
      log('info', 'keeper.launch', {
        accountId,
        mode,
        headless: mode === 'refresh',
        fingerprint,
        googleSession: idpSession,
      });

      if (mode === 'seed') {
        // Neon R31: hand the operator a browser that looks exactly like a hand-launched one, because
        // a third-party IdP (Google) is about to judge it. No CDP endpoint, no anti-telemetry flags.
        // The session is harvested by a *separate* `refresh` run afterwards, when the IdP is gone.
        handle = await launch({
          chromePath,
          profileDir,
          headless: false,
          startUrl: `${QUICK_ORIGIN}/`,
          platform,
          env,
          mode: 'seed',
        });
        handle.profileDir = profileDir;
        activeHandle = handle;
        // Review R37: `seed` hands the work to a separate `refresh` run, so `session_imported` is
        // emitted by THAT run. Without the origin of the login we still know the mode, which is the
        // half §24.1-2 counts by hand today.
        harvestOrigin = { seedMode: 'seed', loginFingerprint: fingerprint };
        lastKnownPageUrl = null;
        const outcome = await waitForChromeExit(handle, {
          timeoutMs: config.loginTimeoutMs,
          platform,
          sleep,
          now,
          isCancelled: () => cancelRequested,
        });
        log('info', 'keeper.seed_finished', {
          accountId,
          reason: outcome.reason,
          forced: outcome.forced,
          lockWaitMs: outcome.lockWaitMs ?? 0,
        });
        if (cancelRequested || outcome.reason === 'cancel') {
          state.cancel({ reason: 'CANCELLED_BY_OPERATOR' });
          return state.snapshot();
        }
        // QuickPro review R34: an operator who left the window open (lunch, a long MFA) hits the
        // timeout even though the sign-in already succeeded. Killing that work forces them to redo it,
        // so attempt a harvest first: if the cookie is on disk we simply proceed, and only report a
        // timeout when there is genuinely nothing to harvest.
        if (outcome.reason === 'timeout') {
          log('warn', 'keeper.seed_timeout', { accountId, timeoutMs: config.loginTimeoutMs });
          state.fail({ code: 'KEEPER_SEED_TIMEOUT', reason: 'WINDOW_LEFT_OPEN', idp: false });
          // A timeout after signing in still hands over a single-use harvest permit (HANDOFF B).
          state.markSeedReady(accountId);
          return {
            ...state.snapshot(),
            seedReady: true,
            nextAction: 'refresh',
            note: 'The sign-in window was left open past the timeout. If you already signed in, '
              + 'running the harvest will pick the session up.',
          };
        }
        // The operator closed the window. That is the only confirmation available — there is no
        // debug socket to read cookies from — so report "ready" and let the caller run a harvest.
        if (outcome.closed === false) {
          // Chrome exited but the profile is still locked (background app, AV scan). Saying "ready"
          // here would make the harvest fail with KEEPER_PROFILE_LOCKED and look like a sign-in bug.
          return {
            ...state.fail({ code: 'KEEPER_PROFILE_STILL_LOCKED', reason: 'LOCK_HELD_AFTER_EXIT', idp: false }),
            seedReady: false,
            lockWaitMs: outcome.lockWaitMs ?? 0,
            note: 'Chrome closed but its profile is still locked. Close all Chrome windows (or wait a '
              + 'few seconds) and press Retry — your sign-in is not lost.',
          };
        }
        state.fail({ code: 'KEEPER_SEED_READY', reason: 'LOGIN_WINDOW_CLOSED', idp: false });
        // Reserve the harvest refresh slot so the post-seed launch cannot be rate-limited (HANDOFF B).
        state.markSeedReady(accountId);
        return {
          ...state.snapshot(),
          seedReady: true,
          nextAction: 'refresh',
        };
      }

      // `login` and `cdp-clean` are the two driven modes: headed, debug socket, wait for the human.
      // They differ ONLY in the flag set, which is exactly the variable QuickPro asked us to isolate:
      // if `cdp-clean` signs in successfully, CDP was never the trigger — the anti-telemetry flags were.
      const driven = mode === 'login' || mode === 'cdp-clean';
      const launchMode = mode === 'cdp-clean' ? 'cdp-clean' : 'harvest';
      handle = await launch({
        chromePath,
        profileDir,
        headless: !driven,
        startUrl: `${QUICK_ORIGIN}/`,
        platform,
        env,
        mode: launchMode,
      });
      handle.profileDir = profileDir;
      harvestOrigin = { launchMode, loginFingerprint: fingerprint };
      activeHandle = handle;
      const target = await waitForPageTarget(handle.cdpBase);
      if (!target) throw keeperError('KEEPER_NO_PAGE_TARGET', 'Chrome started but exposed no page target');
      cdp = await openCdp(target.webSocketDebuggerUrl);
      activeCdp = cdp;
      if (driven) {
        // Review R21-C: `armed` is a permission to START, checked once before launch. A run already
        // in flight is bounded by its own login timeout and is never killed when the 15-minute arm
        // window happens to expire while the operator is typing an OTP.
        // Interactive sign-in: keep waiting while the human is on the AWS Signin / SSO / MFA page.
        const signIn = await waitSignIn(cdp, {
          timeoutMs: config.loginTimeoutMs,
          sleep,
          now,
          stopOnIdp: false,
          // Cheap observation for the UI only; failures are irrelevant to the flow.
          // Origin only: a redirect can transiently carry `code`/`state`/tokens in the query or
          // hash, and those have no business travelling to the Admin UI or its logs (review R23-B).
          onTick: (url) => {
            try {
              lastKnownPageUrl = new URL(String(url)).origin;
            } catch {
              lastKnownPageUrl = null;
            }
          },
          // Review R36: the navigation chain + phase timings. When a sign-in fails, this is the
          // difference between "Google refused" and a guess about Google refusing — the exact gap that
          // let R31 and R35 both conclude the wrong root cause. Sanitised upstream (origin + path).
          // HANDOFF B7: automatic re-login may click the landing-page "Sign in" link (strict,
          // origin + host allowlist + exactly-one candidate inside waitForSignIn). Manual flows
          // never auto-click.
          autoClickSignIn: autoRelogin === true && mode === 'cdp-clean',
          onAutoClick: (event) => log('info', 'keeper.auto_signin_click', { accountId, mode, ...event }),
          onFlow: (flow) => log('info', 'keeper.signin_flow', { accountId, mode, ...flow }),
        });
        if (cancelRequested) {
          state.cancel({ reason: 'CANCELLED_BY_OPERATOR' });
          log('info', 'keeper.cancelled', { accountId });
          return state.snapshot();
        }
        if (signIn.state !== 'signed_in') {
          // A timeout is transient (the operator can click again); only a *background* refresh that
          // lands on the IdP is terminal, and that path never reaches this branch.
          const snapshot = state.fail({
            code: 'KEEPER_LOGIN_TIMEOUT',
            reason: signIn.timedOut ? 'LOGIN_TIMEOUT' : signIn.reason,
            idp: false,
          });
          log('warn', 'keeper.login_failed', { accountId, reason: signIn.reason, timedOut: Boolean(signIn.timedOut) });
          return snapshot;
        }
      }

      if (!driven) {
        // A brand-new target has no navigation history for a moment; wait for the first URL instead
        // of reporting "not signed in" for a page that simply had not loaded yet (Neon R10 top-risk #3).
        const readyUrl = await waitForPageUrl(cdp, { timeoutMs: Math.min(config.harvestTimeoutMs, 15_000), now, sleep });
        if (!readyUrl) {
          state.fail({ code: 'KEEPER_NO_ACTIVE_PAGE', reason: 'NO_NAVIGATION' });
          log('warn', 'keeper.harvest_failed', { accountId, code: 'KEEPER_NO_ACTIVE_PAGE' });
          return state.snapshot();
        }
      }

      const result = await harvest({ cdp, timeoutMs: config.harvestTimeoutMs, now });
      if (result.ok) {
        // Review R24-B: fail HERE with an actionable message instead of harvesting the wrong AWS
        // account and letting the gateway answer 409. The keeper knows the harvested id from the
        // wsUrl path; the gateway told us which id this record expects (and which ids are taken).
        const harvestedId = upstreamIdFromWsUrl(result.wsUrl);
        const expected = expectedUpstreamAccountId ? String(expectedUpstreamAccountId) : null;
        const bound = Array.isArray(boundUpstreamAccountIds) ? boundUpstreamAccountIds.map(String) : [];
        const wrongAccount = expected && harvestedId && harvestedId !== expected;
        const stolenAccount = !expected && harvestedId && bound.includes(harvestedId);
        if (wrongAccount || stolenAccount) {
          state.fail({ code: 'KEEPER_WRONG_AWS_ACCOUNT', reason: harvestedId });
          log('warn', 'keeper.wrong_aws_account', { accountId, harvestedId, expected: expected ?? null });
          return {
            ...state.snapshot(),
            error: {
              code: 'KEEPER_WRONG_AWS_ACCOUNT',
              message: wrongAccount
                ? `Chrome đang đăng nhập AWS account ${harvestedId}, nhưng account này cần ${expected}. `
                  + 'Bấm "Đăng xuất Chrome" (hoặc "Xoá profile") rồi đăng nhập lại đúng account.'
                : `AWS account ${harvestedId} đã được import cho account khác. `
                  + 'Đăng xuất khỏi Chrome (hoặc xoá profile) rồi đăng nhập bằng AWS account khác.',
              harvestedUpstreamAccountId: harvestedId,
              expectedUpstreamAccountId: expected,
            },
          };
        }
      }
      if (!result.ok) {
        // A sign-in redirect is terminal; everything else is transient (timeout, socket race).
        state.fail({
          code: result.code,
          reason: result.reason ?? null,
          // Auto re-login failures stay transient (daily cap + backoff bound them); a global
          // needs_login would starve the other Google-SSO accounts in the same pool.
          idp: autoRelogin ? false : result.code === 'KEEPER_SIGNED_OUT',
        });
        log('warn', 'keeper.harvest_failed', { accountId, code: result.code, reason: result.reason ?? null });
        return state.snapshot();
      }

      await pushSession({
        accountId,
        cookieHeader: result.cookieHeader,
        wsUrl: result.wsUrl,
        csrfToken: result.csrfToken ?? null,
        // §25.4: pass the CDP-derived expiry through so `/admin/api/sessions` can show it.
        sessionExpiresAt: result.sessionExpiresAt ?? null,
      });
      lastRunHarvested = true;
      state.succeed({
        accountId,
        cookieNames: result.cookieNames,
        hasWsUrl: Boolean(result.wsUrl),
        capturedAt: result.capturedAt,
      });
      // Review R37 / Neon §24.1-2: this is THE line the `seed ×5 on a fresh profile` acceptance
      // criteria reads. `hasWsUrl` used to live only in `state.succeed()` (never on disk), so a PASS
      // could not be proven from the log — exactly the "measurement we cannot re-read later" failure
      // mode that let the Google bug survive three rounds. `profileState` comes from the SAME
      // `launchFingerprint` call this run already made, so counting a `reused` profile as a fresh
      // verification becomes a one-line grep instead of a timestamp-join by hand.
      const harvestFingerprint = harvestOrigin?.loginFingerprint ?? null;
      log('info', 'keeper.session_imported', {
        accountId,
        cookies: result.cookieNames?.length ?? 0,
        hasWsUrl: Boolean(result.wsUrl),
        mode: harvestOrigin?.launchMode ?? (mode === 'seed' ? 'seed' : 'harvest'),
        // `unknown` (not `reused`) when a caller drives the keeper without a profile, so the
        // acceptance table can tell "did not look" from "looked and it was reused".
        profileState: harvestFingerprint?.profileState ?? 'unknown',
        // Only for a run that itself completed a `seed`: the harvest run never proves freshness.
        seedProfileState: harvestOrigin?.seedMode ? harvestFingerprint?.profileState ?? 'unknown' : null,
        // §25.4: `null` means the CDP jar reported a session-only token — visible on purpose, so
        // "no expiry" cannot be confused with "we did not look".
        sessionExpiresAt: result.sessionExpiresAt ?? null,
      });
      return state.snapshot();
    } catch (err) {
      state.fail({ code: err.code ?? 'KEEPER_REFRESH_FAILED', reason: err.message });
      log('error', 'keeper.failed', { accountId, code: err.code ?? 'KEEPER_REFRESH_FAILED', message: err.message });
      return state.snapshot();
    } finally {
      activeCdp = null;
      activeHandle = null;
      try {
        cdp?.close();
      } catch {
        /* already gone */
      }
      await close(handle, { platform }).catch((err) => {
        log('warn', 'keeper.close_failed', { message: err.message });
      });
      // Review R26-A: shrink the profile to what actually carries the session (~5–10 MB instead of
      // tens/hundreds of MB). Only AFTER Chrome has exited, and only for a run that succeeded —
      // a failed run may still be needed for diagnosis, and the profile must never be touched while
      // a browser holds it.
      if (lastRunHarvested === true && currentProfileDir) {
        try {
          // Review R26-A: compacting after EVERY headless refresh would wipe `Code Cache` and the
          // service-worker script cache, forcing V8 to re-parse the app bundle each time (slower
          // refreshes, for a few MB). Rule: always on an interactive login, otherwise only past a
          // hard ceiling.
          const sizeNow = await profileSize(currentProfileDir).catch(() => 0);
          const aboveCeiling = sizeNow > COMPACT_THRESHOLD_BYTES;
          if (mode === 'login' || aboveCeiling) {
            const compacted = await compactProfile(currentProfileDir, { root: config.profileRoot });
            lastCompaction = compacted;
            if (compacted.reclaimedBytes > 0) {
              log('info', 'keeper.profile_compacted', {
                accountId,
                reclaimedMB: Math.round((compacted.reclaimedBytes / 1024 / 1024) * 10) / 10,
                nowMB: Math.round((compacted.afterBytes / 1024 / 1024) * 10) / 10,
              });
            }
          }
        } catch (err) {
          log('warn', 'keeper.compact_failed', { message: err.message });
        }
      }
    }
  }

  let running = null;

  function requestRefresh({
    accountId,
    mode = 'refresh',
    expectedUpstreamAccountId = null,
    boundUpstreamAccountIds = null,
  } = {}) {
    if (!accountId || typeof accountId !== 'string') {
      throw keeperError('KEEPER_ACCOUNT_REQUIRED', 'accountId is required');
    }
    if (!['login', 'refresh', 'seed', 'cdp-clean'].includes(mode)) {
      throw keeperError('KEEPER_UNKNOWN_MODE', `Unknown refresh mode: ${mode}`);
    }
    // Review R34 (Neon + QuickPro): a CDP-driven sign-in is the shape a third-party IdP refuses, and
    // no UI surface offers it any more. Keep it for CLI/debugging only, behind an explicit opt-in, so
    // a stale tab or a script cannot silently open a browser that is guaranteed to fail at Google.
    // The gate lives here (inside `createKeeper`, which owns `config`) rather than in the HTTP layer,
    // so ANY caller — HTTP, CLI, tests — passes through the same check.
    // Review R34: `login` (CDP *with* the anti-telemetry flags) is the shape a third-party IdP refuses
    // most reliably; it is kept for debugging / non-Google IdPs behind an explicit opt-in.
    if (mode === 'login' && !config.allowCdpLogin) {
      throw keeperError('KEEPER_CDP_LOGIN_DISABLED',
        "'login' (CDP-driven sign-in) is disabled. Use mode 'seed' (clean Chrome) instead. "
        + 'Set QUICK_KEEPER_ALLOW_CDP_LOGIN=1 on the keeper only for debugging or a non-Google IdP.',
        { status: 403 });
    }
    // Review R36 — the actual root cause of the recurring "This browser or app may not be secure".
    //
    // R35 concluded that `cdp-clean` passes Google and made it the primary path. That measurement was
    // taken on a profile that ALREADY held Google auth cookies from an earlier `seed` sign-in, so
    // Google never performed an authentication. Dumped from the Chrome `Cookies` DB on this machine: a
    // fresh profile + CDP is refused, a fresh profile without CDP is accepted.
    //
    // So: `cdp-clean` is legitimate for re-auth of a profile that already has a Google session (a
    // consent round-trip, not an authentication), and for non-Google IdPs. It is refused on a fresh
    // profile, where it is guaranteed to fail. Fail-open by design: an unreadable cookie DB (locked,
    // renamed, no `node:sqlite`) never blocks the operator.
    if (mode === 'cdp-clean' && !config.allowCdpFreshLogin) {
      const profileDir = profileDirForAccount(config.profileRoot, accountId);
      const idp = rawIdpProbe(profileDir);
      if (idp && idp.hasIdpSession === false) {
        log('warn', 'keeper.cdp_needs_idp_session', {
          accountId,
          idp: idp.idp ?? null,
          reason: idp.reason,
          // Names only, never values. Empty `names` means no auth cookie; `visited` then shows whether
          // Google was reached at all (a profile that only holds `__Host-GAPS` visited but never
          // signed in — that distinction is the difference between "guard is wrong" and "guard is right").
          names: idp.names ?? [],
          awsNames: idp.awsNames ?? [],
          awsReason: idp.awsReason ?? null,
          visited: idp.visited ?? [],
        });
        throw keeperError('KEEPER_CDP_NEEDS_GOOGLE_SESSION',
          'Chrome có cổng debug (CDP) không thể đăng nhập IdP lần đầu — cần profile ĐÃ có phiên IdP '
          + '(Google SSO hoặc AWS Sign-in). Dùng "Đăng nhập (Chrome)" (mode seed: Chrome sạch, không cổng '
          + 'debug) rồi đóng cửa sổ khi xong. Mode này chỉ dùng được khi profile ĐÃ có phiên IdP '
          + '(đăng nhập lại account đang sống). '
          + 'Bỏ qua guard: QUICK_KEEPER_ALLOW_CDP_FRESH_LOGIN=1.',
          { status: 409 });
      }
    }
    if (!chromePath) {
      throw keeperError('KEEPER_CHROME_NOT_FOUND',
        'No Chrome/Edge/Brave binary found — set QUICK_KEEPER_CHROME to the executable path');
    }
    // An operator clicking "Retry / Sign in again" is a deliberate action: it bypasses the
    // 60s cooldown AND the failure backoff (review R12-2 — otherwise Retry bounced with
    // KEEPER_BACKOFF right after a timeout), but never bypasses "armed", "busy" or the hourly cap.
    // Classification is by entry path: every HTTP `/refresh` comes from the Admin UI / CLI, so it
    // charges the interactive budget; the background poller calls runOnce() directly as `auto`.
    // A post-seed harvest presents the single-use ticket reserved when the seed window closed.
    // A deliberate operator action for this account clears any auto-relogin circuit breaker so
    // manual recovery is never blocked by a previous auto attempt.
    autoReloginBlocked.delete(accountId);
    autoReloginOutcomes.delete(accountId);
    idpSessionCache.delete(accountId);
    const ticket = mode === 'refresh' && state.hasSeedTicket(accountId);
    const manualCheck = state.canLaunch({ manual: true, accountId, budget: 'interactive', ticket });
    if (!manualCheck.ok) {
      throw new KeeperConflict(manualCheck.code, manualCheck.message, {
        retryAfterMs: manualCheck.retryAfterMs ?? null,
        budget: manualCheck.budget ?? null,
        used: manualCheck.used ?? null,
        limit: manualCheck.limit ?? null,
      });
    }
    // A manual run clears any leftover backoff so the next automatic attempt is not delayed by it.
    if (state.snapshot().nextAttemptAt !== null) state.clearBackoff();
    running = runOnce({
      accountId,
      mode,
      expectedUpstreamAccountId,
      boundUpstreamAccountIds,
      budget: 'interactive',
      ticket,
    }).catch((err) => {
      log('error', 'keeper.unhandled', { message: err.message });
      return state.snapshot();
    });
    return state.snapshot();
  }

  async function cancel({ requestedBy = 'api' } = {}) {
    if (!state.snapshot().busy) return state.snapshot();
    // Audit the reason: an unexpected cancel right after launch was invisible in the logs before
    // (same `keeper.cancelled` line for a human clicking Cancel and for a stray HTTP request).
    log('info', 'keeper.cancel_requested', { requestedBy, accountId: state.snapshot().activeAccountId });
    cancelRequested = true;
    try {
      activeCdp?.close();
    } catch {
      /* ignore */
    }
    // `closeChrome()` waits for the exit event and falls back to killing the tree, so by the time we
    // answer 200 the profile lock is released and an immediate Retry cannot trip
    // KEEPER_PROFILE_LOCKED/KEEPER_BUSY (review R13-B).
    const closed = activeHandle ? await close(activeHandle, { platform }).catch(() => null) : null;
    const snapshot = state.cancel({ reason: 'CANCELLED_BY_OPERATOR' });
    if (closed && closed.closed === false) {
      // The browser survived the teardown: say so instead of pretending the cancel worked.
      state.fail({ code: 'KEEPER_CANCEL_INCOMPLETE', reason: 'BROWSER_STILL_RUNNING' });
      return state.snapshot();
    }
    return snapshot;
  }

  /**
   * Runtime arm (review R11-B): bounded, audited, and refusable on locked-down hosts.
   * @param {{ ttlMs?: number }} [opts]
   */
  function arm({ ttlMs = MAX_RUNTIME_ARM_MS } = {}) {
    if (config.disallowRuntimeArm) {
      throw keeperError('KEEPER_ARM_DISALLOWED',
        'Runtime arming is disabled on this host (QUICK_KEEPER_DISALLOW_RUNTIME_ARM=1); restart the keeper with QUICK_KEEPER_ARMED=1',
        { status: 403 });
    }
    if (!chromePath) {
      throw keeperError('KEEPER_CHROME_NOT_FOUND',
        'No Chrome/Edge/Brave binary found — set QUICK_KEEPER_CHROME to the executable path');
    }
    const ttl = Math.min(Math.max(Number(ttlMs) || MAX_RUNTIME_ARM_MS, MIN_RUNTIME_ARM_MS), MAX_RUNTIME_ARM_MS);
    const snapshot = state.arm({ ttlMs: ttl });
    log('info', 'keeper.armed', { ttlMs: ttl, until: snapshot.armedUntil });
    return snapshot;
  }

  /**
   * Wipe one account's Chrome profile (review R24-C/E). This is the recovery action when Chrome is
   * stuck signed into the wrong AWS account: closing the window is not enough, the SSO cookies live
   * in the profile.
   */
  async function resetProfile({ accountId }) {
    if (state.snapshot().busy) {
      throw new KeeperConflict('KEEPER_BUSY', 'A browser session is running — cancel it before resetting a profile');
    }
    const dir = profileDirForAccount(config.profileRoot, accountId);
    const lock = profileLockState(dir, { platform });
    if (lock.locked) {
      throw new KeeperConflict('KEEPER_PROFILE_LOCKED',
        'That Chrome profile is still open — close its window, then reset it');
    }
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    log('info', 'keeper.profile_reset', { accountId });
    return { ok: true, accountId, removed: true };
  }

  /** Remove the pre-R24 shared profile once, so it cannot sign new accounts in as the old one. */
  async function cleanupLegacyProfile() {
    const legacy = config.legacyProfileDir;
    if (!legacy) return { removed: false, reason: 'NO_LEGACY_PATH' };
    // Normalize before comparing: on Windows the same directory can be written in different case or
    // with a trailing slash, and deleting the ROOT itself would wipe every account's profile.
    const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
    if (norm(legacy) === norm(config.profileRoot)) return { removed: false, reason: 'SAME_AS_ROOT' };
    try {
      const lock = profileLockState(legacy, { platform });
      if (lock.locked) return { removed: false, reason: 'LOCKED' };
      await fsp.access(legacy);
    } catch {
      return { removed: false, reason: 'ABSENT' };
    }
    await fsp.rm(legacy, { recursive: true, force: true }).catch(() => {});
    log('info', 'keeper.legacy_profile_removed', { path: legacy.split(/[\\/]/).pop() });
    return { removed: true };
  }

  /** Size of one account's profile, for the Admin UI storage row. */
  async function profileInfo({ accountId }) {
    const dir = profileDirForAccount(config.profileRoot, accountId);
    const detailed = await profileSizeDetailed(dir).catch(() => ({ bytes: 0, truncated: false }));
    const bytes = detailed.bytes;
    return {
      accountId,
      exists: bytes > 0,
      bytes,
      // `truncated` lets the UI say "> X MB" instead of under-reporting a pathological profile.
      truncated: detailed.truncated,
      megabytes: Math.round((bytes / 1024 / 1024) * 10) / 10,
      disposable: DISPOSABLE_PROFILE_ENTRIES.length,
      lastCompaction,
    };
  }

  /** Manual compaction (same list as the automatic one) for one account. */
  async function compactOne({ accountId }) {
    if (state.snapshot().busy) {
      throw new KeeperConflict('KEEPER_BUSY', 'A browser session is running — cancel it before compacting a profile');
    }
    const dir = profileDirForAccount(config.profileRoot, accountId);
    const lock = profileLockState(dir, { platform });
    if (lock.locked) {
      throw new KeeperConflict('KEEPER_PROFILE_LOCKED', 'That Chrome profile is still open — close its window first');
    }
    const result = await compactProfile(dir, { root: config.profileRoot });
    log('info', 'keeper.profile_compacted', { accountId, manual: true, reclaimedMB: Math.round((result.reclaimedBytes / 1024 / 1024) * 10) / 10 });
    return { ok: true, ...result, megabytes: Math.round((result.afterBytes / 1024 / 1024) * 10) / 10 };
  }

  function status() {
    return {
      ...state.snapshot(),
      configured: Boolean(config.token) && Boolean(chromePath),
      runtimeArmAllowed: !config.disallowRuntimeArm,
      // Current page of the driven target, so the Admin UI can say "signed in — saving the session,
      // don't close Chrome" instead of an indistinguishable spinner (review R22-D3).
      pageUrl: lastKnownPageUrl,
      lastCompaction,
      chromeAvailable: Boolean(chromePath),
      profileLocked: currentProfileDir ? profileLockState(currentProfileDir, { platform }).locked : false,
      chromeName: chromePath ? chromePath.split(/[\\/]/).pop() : null,
      profileConfigured: Boolean(config.profileRoot),
      // Show the parent + per-account leaf, e.g. "profiles/acc_04bf…", never a full user path.
      profileHint: config.profileRoot
        ? `${config.profileRoot.split(/[\\/]/).slice(-1)}/<accountId>`
        : null,
      profileRoot: config.profileRoot,
      activeProfileHint: currentProfileDir ? currentProfileDir.split(/[\\/]/).slice(-1)[0] : null,
      gateway: gatewayBase.origin,
      autoRelogin: {
        ...state.snapshot().autoRelogin,
        enabled: config.autoRelogin,
        reauthLeadMs: config.reauthLeadMs,
        capPerDay: config.maxAutoReloginPerDay,
        blocked: Object.fromEntries(
          [...autoReloginBlocked].map(([accountId, block]) => [accountId, {
            reason: block.reason,
            sticky: Boolean(block.sticky),
          }])
        ),
        outcomes: Object.fromEntries(
          [...autoReloginOutcomes].map(([accountId, entry]) => [accountId, {
            outcome: entry.outcome,
            at: entry.at,
            consecutiveFailures: entry.consecutiveFailures,
            durationMs: entry.durationMs ?? null,
          }])
        ),
      },
    };
  }

  let pollTimer = null;
  let ticking = false;

  async function tick() {
    if (ticking || !state.armed || state.mode === 'off' || !chromePath || !config.token) return;
    const current = state.snapshot();
    // Review R13-C: skip explicitly instead of letting `state.begin()` throw KEEPER_BUSY on every
    // tick while a human is on the MFA page (that would pollute logs and look like an error).
    if (current.busy || current.state === 'waiting_login' || current.state === 'refreshing') return;
    ticking = true;
    try {
      const work = await fetchWork();
      if (!work?.enabled) return;
      const workAccounts = Array.isArray(work.accounts) ? work.accounts : [];
      const boundUpstreamAccountIds = workAccounts.map((a) => a.upstreamAccountId).filter(Boolean);
      // Due/reauth accounts first; missing_ws headless refresh after.
      const ordered = workAccounts
        .filter((entry) => entry?.accountId && entry?.needs)
        .sort((a, b) => {
          // Fast headless `missing_ws` refreshes run before interactive re-login so a failing
          // 300s cdp-clean attempt can never starve them.
          const rank = (needs) => (needs === 'missing_ws' ? 0 : 1);
          return rank(a.needs) - rank(b.needs);
        });

      for (const next of ordered) {
        const isAutoRelogin = next.needs === 'reauth' || next.needs === 'reauth_due';
        const check = state.canLaunch({
          manual: false,
          accountId: next.accountId,
          budget: 'auto',
          autoRelogin: isAutoRelogin,
        });
        if (!check.ok) {
          if (isAutoRelogin) logAutoSkipOnce(next.accountId, check.code ?? 'CANNOT_LAUNCH');
          continue;
        }
        if (next.needs === 'missing_ws') {
          log('info', 'keeper.auto_refresh', { accountId: next.accountId, needs: next.needs });
          await runOnce({
            accountId: next.accountId,
            mode: 'refresh',
            expectedUpstreamAccountId: next.upstreamAccountId ?? null,
            boundUpstreamAccountIds,
            budget: 'auto',
          });
          return;
        }
        if (!isAutoRelogin) continue;

        // HANDOFF B7: only profiles that already hold a Google SSO session may be driven with
        // cdp-clean. `alphajump` has no Google SSO → skipped (manual seed), never auto-launched.
        if (!config.autoRelogin) {
          logAutoSkipOnce(next.accountId, 'AUTO_RELOGIN_DISABLED');
          continue;
        }
        const blocked = autoReloginBlockFor(next);
        if (blocked) {
          logAutoSkipOnce(next.accountId, `BLOCKED_${blocked.reason}`);
          continue;
        }
        const profileDir = profileDirForAccount(config.profileRoot, next.accountId);
        const idp = probeIdpSession(profileDir, next.accountId);
        if (idp.value !== true) {
          logAutoSkipOnce(
            next.accountId,
            idp.value === null ? `IDP_SESSION_UNKNOWN_${idp.reason}` : `NO_IDP_SESSION_${idp.reason}`,
          );
          continue;
        }

        const beforeExpiry = Number.isFinite(Number(next.sessionExpiresAt)) ? Number(next.sessionExpiresAt) : null;
        const startedAt = now();
        log('info', 'keeper.auto_relogin_start', { accountId: next.accountId, needs: next.needs });
        const snapshot = await runOnce({
          accountId: next.accountId,
          mode: 'cdp-clean',
          expectedUpstreamAccountId: next.upstreamAccountId ?? null,
          boundUpstreamAccountIds,
          budget: 'auto',
          autoRelogin: true,
        });
        const durationMs = now() - startedAt;
        const outcome = snapshot?.state === 'live'
          ? 'success'
          : (snapshot?.error?.code ?? snapshot?.lastError?.code ?? 'failed');
        const previousOutcome = autoReloginOutcomes.get(next.accountId);
        autoReloginOutcomes.set(next.accountId, {
          outcome,
          at: now(),
          consecutiveFailures: outcome === 'success' ? 0 : (previousOutcome?.consecutiveFailures ?? 0) + 1,
          durationMs,
        });
        if (outcome !== 'success') idpSessionCache.delete(next.accountId);
        log('info', 'keeper.auto_relogin_result', {
          accountId: next.accountId,
          needs: next.needs,
          mode: 'cdp-clean',
          outcome,
          durationMs,
        });

        if (snapshot?.error?.code === 'KEEPER_WRONG_AWS_ACCOUNT' || outcome === 'AWS_ACCOUNT_ALREADY_BOUND') {
          autoReloginBlocked.set(next.accountId, { reason: outcome, sticky: true, at: now() });
          log('warn', 'keeper.auto_relogin_blocked', { accountId: next.accountId, reason: outcome });
        } else if (outcome === 'success') {
          const after = await fetchWork().catch(() => null);
          const still = (after?.accounts ?? []).find((a) => a.accountId === next.accountId);
          const afterExpiry = still && Number.isFinite(Number(still.sessionExpiresAt))
            ? Number(still.sessionExpiresAt)
            : null;
          // Any account that STILL needs re-auth after a successful harvest is blocked until its
          // vault expiry changes: covers both no extension (old expiry) and a session TTL shorter
          // than reauthLeadMs (new expiry still inside the lead window), which otherwise loops.
          if (still && (still.needs === 'reauth_due' || still.needs === 'reauth')) {
            autoReloginBlocked.set(next.accountId, {
              reason: 'NO_EXTENSION',
              blockedExpiresAt: afterExpiry,
              at: now(),
            });
            log('warn', 'keeper.auto_relogin_no_extension', {
              accountId: next.accountId,
              beforeExpiresAt: beforeExpiry,
              afterExpiresAt: afterExpiry,
              afterNeeds: still.needs,
            });
          } else {
            autoReloginBlocked.delete(next.accountId);
          }
        }
        return;
      }
    } catch (err) {
      log('warn', 'keeper.poll_failed', { message: err.message });
    } finally {
      ticking = false;
    }
  }

  return {
    state,
    status,
    requestRefresh,
    arm,
    cancel,
    runOnce,
    tick,
    resetProfile,
    cleanupLegacyProfile,
    profileInfo,
    compactOne,
    get running() {
      return running;
    },
    async startPolling() {
      if (pollTimer) return;
      pollTimer = setInterval(() => {
        tick().catch(() => {});
      }, config.pollMs);
      pollTimer.unref?.();
      log('info', 'keeper.polling_started', { everyMs: config.pollMs, mode: state.mode, armed: state.armed });
    },
    stopPolling() {
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
    },
  };
}

/**
 * Tiny loopback HTTP API. Every route requires the shared Bearer token and a loopback `Host`
 * (a DNS-rebinding page cannot reach it: browsers send their own Host header).
 */
export function createKeeperServer({ keeper, token, host = '127.0.0.1', port = 0, log = defaultLog }) {
  if (!token || String(token).trim().length < 8) {
    throw keeperError('KEEPER_TOKEN_REQUIRED', 'Run `npm run keeper:init` (or set QUICK_KEEPER_TOKEN) before starting the keeper');
  }

  const authorized = (req) => {
    const hostHeader = String(req.headers.host ?? '');
    let hostname = '';
    try {
      hostname = new URL(`http://${hostHeader}`).hostname;
    } catch {
      return false;
    }
    const loopbackHost = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname);
    if (!loopbackHost) return false;
    if (!isLoopbackAddress(req.socket?.remoteAddress)) return false;
    const auth = String(req.headers.authorization ?? '');
    if (!auth.startsWith('Bearer ')) return false;
    return constantTimeEqual(auth.slice(7).trim(), String(token));
  };

  const send = (res, status, payload, extra = {}) => {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
      ...extra,
    });
    res.end(body);
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    try {
      if (!authorized(req)) {
        return send(res, 401, { error: { code: 'KEEPER_UNAUTHORIZED', message: 'Bearer keeper token required' } });
      }
      if (req.method === 'GET' && url.pathname === '/health') {
        return send(res, 200, { ok: true, state: keeper.status().state });
      }
      if (req.method === 'GET' && url.pathname === '/status') {
        return send(res, 200, { ok: true, ...keeper.status() });
      }
      if (req.method === 'POST' && url.pathname === '/refresh') {
        const body = await jsonBody(req);
        // Review R30: `mode` decides which browser we spawn, so it must never be taken verbatim from
        // a request body. The gateway already normalises it, but the keeper is the trust boundary: a
        // script passing a typo would fall through to a headed branch and pop a window nobody asked
        // for. Whitelist, do not coerce.
        //
        // Neon R31 added `seed`: headed, no debug socket, handed to a human because a third-party IdP
        // refuses to authenticate a browser that is being driven.
        const rawMode = body?.mode;
        if (rawMode !== undefined && rawMode !== 'refresh' && rawMode !== 'login'
          && rawMode !== 'seed' && rawMode !== 'cdp-clean') {
          return send(res, 400, {
            error: { code: 'INVALID_MODE', message: "mode must be 'refresh', 'login', 'seed' or 'cdp-clean'" },
          });
        }
 
        const snapshot = keeper.requestRefresh({ accountId: body.accountId, mode: rawMode ?? 'refresh' });
        return send(res, 202, { ok: true, ...snapshot });
      }
      if (req.method === 'POST' && url.pathname === '/arm') {
        const body = await jsonBody(req);
        const snapshot = keeper.arm({ ttlMs: body.ttlMs });
        return send(res, 200, { ok: true, ...snapshot });
      }
      if (req.method === 'GET' && url.pathname === '/profile') {
        const accountId = url.searchParams.get('accountId');
        if (!accountId) {
          return send(res, 400, { error: { code: 'KEEPER_ACCOUNT_REQUIRED', message: 'accountId is required' } });
        }
        return send(res, 200, await keeper.profileInfo({ accountId }));
      }
      if (req.method === 'POST' && url.pathname === '/profile/compact') {
        const body = await jsonBody(req);
        if (!body.accountId) {
          return send(res, 400, { error: { code: 'KEEPER_ACCOUNT_REQUIRED', message: 'accountId is required' } });
        }
        return send(res, 200, await keeper.compactOne({ accountId: body.accountId }));
      }
      if (req.method === 'POST' && url.pathname === '/profile/reset') {
        const body = await jsonBody(req);
        if (!body.accountId) {
          return send(res, 400, { error: { code: 'KEEPER_ACCOUNT_REQUIRED', message: 'accountId is required' } });
        }
        const out = await keeper.resetProfile({ accountId: body.accountId });
        return send(res, 200, out);
      }
      if (req.method === 'POST' && url.pathname === '/cancel') {
        const snapshot = await keeper.cancel({ requestedBy: 'http' });
        return send(res, 200, { ok: true, ...snapshot });
      }
      return send(res, 404, { error: { code: 'KEEPER_NOT_FOUND', message: `Unknown endpoint: ${req.method} ${url.pathname}` } });
    } catch (err) {
      const status = err.status ?? (err.code === 'KEEPER_BODY_TOO_LARGE' || err.code === 'KEEPER_BAD_JSON' ? 400 : 409);
      log('warn', 'keeper.http_error', { code: err.code ?? null, message: err.message });
      return send(res, status, {
        error: {
          code: err.code ?? 'KEEPER_ERROR',
          message: err.message,
          retryAfterMs: err.retryAfterMs ?? null,
          ...(err.budget ? { budget: err.budget } : {}),
          ...(Number.isFinite(err.used) ? { used: err.used } : {}),
          ...(Number.isFinite(err.limit) ? { limit: err.limit } : {}),
        },
      });
    }
  });

  return {
    server,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve(server.address()));
    }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

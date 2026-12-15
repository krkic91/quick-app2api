import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { validateProxyUrl } from './outbound-proxy.mjs';
import { resolveSessionStatus } from '../quick-wire/session-status.mjs';

const execFileAsync = promisify(execFile);

export const MAX_ACCOUNTS = 64;
export const MAX_API_KEYS = 256;
export const DEFAULT_STALE_LOCK_MS = 10_000;

/**
 * Default gateway settings (strictly bounded, fail-closed on unknown keys or continuation: true).
 */
export const DEFAULT_SETTINGS = Object.freeze({
  maxConcurrent: 8,
  timeoutMs: 180_000,
  maxPromptBytes: 0,           // 0 = disabled (falls back to 4 MiB ceiling)
  allowRemoteImages: false,
  mcpEnabled: true,
  allowAutomaticRecovery: true,
  allowQuotaFailover: true,
  defaultProxyUrl: null,
  // Browser-session automation is opt-in: `off` = the keeper sidecar must never start Chrome on
  // its own (manual "Sign in" / "Refresh now" buttons still work). `reactive` = the keeper may
  // refresh after a turn proved the session dead (docs/HANDOFF.md §12).
  sessionAutomation: 'off',
});

/**
 * Canonical models for AWS Quick gateway.
 */
/**
 * Canonical models, now tied to the tiers that REALLY exist on the wire (R41 / HANDOFF §27.2):
 * `agent_mode` is `fast` / `balanced` / `smart` and nothing else.
 *
 *  - `quick-standard` → `balanced` ("a mix of speed and depth").
 *  - `quick-pro`      → `smart`    ("deeper reasoning").
 *  - `quick-research` → **alias of `quick-pro`** (`agent_mode: smart`). The client has no research
 *    tier in its effort menu, so this id can only be a convenience alias; `aliasOf` is what stops it
 *    from drifting into a third mode later, and it inherits `quick-pro`'s tier gate so a `free`
 *    account cannot reach `smart` through the alias.
 *
 * `contextWindow` is deliberately ABSENT: no window has ever been measured for these ids, and the
 * old 128k/256k values made clients (OpenWebUI, Cline…) cut or overload prompts on a number nobody
 * verified (§27.6, Neon Q4). `/v1/models` therefore reports `context_window: null`.
 * Fields are additive on purpose: `/v1/models` and `/admin/api/models` expose `agent_mode` so the
 * mapping is inspectable.
 */
export const CANONICAL_MODELS = Object.freeze({
  'quick-standard': { id: 'quick-standard', minTier: 'free', agentMode: 'balanced' },
  // The gate stays ON for the two ids that now really are a different (deeper) backbone. It is not a
  // hard block: `isAccountEligible` lets an account through as soon as the model is VERIFIED on it
  // (Admin → Models → test), which is the honest way to answer "does a free-tier account get `smart`?"
  // — a question that has NOT been measured here (Neon review R41, Q3). Removing the gate instead
  // would let every free account fire turns that may fail upstream, and would drop the R2 guard.
  'quick-pro': { id: 'quick-pro', minTier: 'plus', agentMode: 'smart' },
  'quick-research': {
    id: 'quick-research',
    minTier: 'plus',
    agentMode: 'smart',
    aliasOf: 'quick-pro',
  },
});

/**
 * Canonical id an alias resolves to (`quick-research` → `quick-pro`); non-aliases return themselves.
 *
 * Used by model attribution: both ids resolve to the SAME upstream backbone, so with
 * `QUICK_MODEL_STRICT=1` a `quick-research` turn must be compared against `quick-pro` — otherwise the
 * gateway rejects a turn that is exactly right (Neon review R41, Q1).
 */
export function canonicalModelTarget(model) {
  const id = String(model ?? '');
  return CANONICAL_MODELS[id]?.aliasOf ?? id;
}

const TIER_RANK = Object.freeze({
  free: 0,
  plus: 1,
  max: 2,
  enterprise: 3,
});

export function validateSettingsPatch(patch, current = DEFAULT_SETTINGS) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    const err = new Error('Settings patch must be a JSON object');
    err.status = 400;
    err.code = 'INVALID_SETTING';
    throw err;
  }
  const next = { ...DEFAULT_SETTINGS, ...current };
  for (const [key, val] of Object.entries(patch)) {
    if (key === 'continuation') {
      const err = new Error('Upstream continuation is unsupported; full-history replay is enforced');
      err.status = 400;
      err.code = 'UNSUPPORTED_CONTINUATION';
      throw err;
    }
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) {
      const err = new Error(`Unsupported setting: ${key}`);
      err.status = 400;
      err.code = 'UNSUPPORTED_SETTING';
      throw err;
    }
    switch (key) {
      case 'maxConcurrent':
        if (!Number.isInteger(val) || val < 1 || val > 64) {
          const err = new Error('maxConcurrent must be an integer 1..64');
          err.status = 400; err.code = 'INVALID_SETTING'; throw err;
        }
        next.maxConcurrent = val;
        break;
      case 'timeoutMs':
        if (!Number.isInteger(val) || val < 1000 || val > 600_000) {
          const err = new Error('timeoutMs must be an integer 1000..600000');
          err.status = 400; err.code = 'INVALID_SETTING'; throw err;
        }
        next.timeoutMs = val;
        break;
      case 'maxPromptBytes':
        if (!Number.isInteger(val) || val < 0 || val > 256 * 1024 * 1024) {
          const err = new Error('maxPromptBytes must be an integer >= 0');
          err.status = 400; err.code = 'INVALID_SETTING'; throw err;
        }
        next.maxPromptBytes = val;
        break;
      case 'allowRemoteImages':
      case 'mcpEnabled':
      case 'allowAutomaticRecovery':
      case 'allowQuotaFailover':
        if (typeof val !== 'boolean') {
          const err = new Error(`${key} must be a boolean`);
          err.status = 400; err.code = 'INVALID_SETTING'; throw err;
        }
        next[key] = val;
        break;
      case 'defaultProxyUrl':
        next.defaultProxyUrl = validateProxyUrl(val);
        break;
      case 'sessionAutomation':
        if (val !== 'off' && val !== 'reactive') {
          const err = new Error("sessionAutomation must be 'off' or 'reactive'");
          err.status = 400; err.code = 'INVALID_SETTING'; throw err;
        }
        next.sessionAutomation = val;
        break;
    }
  }
  return next;
}

export function createDefaultModelStates() {
  const states = {};
  for (const modelId of Object.keys(CANONICAL_MODELS)) {
    states[modelId] = {
      state: 'unverified',
      updatedAt: null,
      lastErrorCode: null,
    };
  }
  return states;
}

export function createAccountRecord(accountId, opts = {}) {
  const maxConcurrency = Number.isInteger(opts.maxConcurrency) && opts.maxConcurrency >= 1 && opts.maxConcurrency <= 8
    ? opts.maxConcurrency
    : 2;
  const proxyUrl = opts.proxyUrl ? validateProxyUrl(opts.proxyUrl) : null;

  return {
    accountId,
    label: typeof opts.label === 'string' && opts.label.trim() ? opts.label.trim() : accountId,
    proxyUrl,
    maxConcurrency,
    adminState: opts.disabled ? 'disabled' : 'enabled',
    // Needed by the sessionless purge so a just-created account is never deleted mid-paste (R19-D2).
    createdAt: Number.isFinite(opts.createdAt) ? opts.createdAt : Date.now(),
    authState: opts.authState ?? 'signed_in',
    modelStates: opts.modelStates ?? createDefaultModelStates(),
    subscription: opts.subscription ?? {
      tier: 'unknown',
      confirmed: false,
      observedAt: null,
    },
    quota: opts.quota ?? {
      observedAt: null,
      summary: null,
    },
    credentials: {
      accountId,
      ...(opts.credentials ?? {}),
    },
    runtime: {
      inFlight: 0,
      lastUsedAt: 0,
    },
  };
}

/**
 * HANDOFF §34.9 (A) — how close to expiry an account stops receiving NEW requests.
 *
 * Measured reality behind the number: `sessionExpiresAt` is the death time of `aws-ds-access-token`
 * (12.0 h, measured on 4 profiles, §25.4). Before this guard the gateway only learned a session was
 * dead *after* AWS answered 302/401, so a turn was spent discovering it — reproduced twice on
 * 2026-12-13 with `UPSTREAM_SESSION_EXPIRED` while the pool still listed the account as `signed_in`.
 *
 * The skew is NOT a guess dressed as a p99: the real p99 of a live turn is not measurable from the
 * artifacts on this machine (the request journal is in-memory behind admin auth, the gateway log only
 * has boot lines), so 15 minutes is stated as a BOUND — 3.5 % of a 12 h TTL, large enough to cover a
 * multi-minute streaming turn, small enough that it costs nothing. `QUICK_SESSION_SKEW_MS` overrides
 * it, and the Sessions page now prints the measured p99 latency next to the warning so the next
 * session can retune it with data instead of opinion.
 */
export const DEFAULT_SESSION_SKEW_MS = 15 * 60_000;

/** Read once at load; a bad value must not silently become 0 (that would disable the guard). */
export const SESSION_SKEW_MS = (() => {
  const raw = process.env.QUICK_SESSION_SKEW_MS;
  if (raw === undefined || String(raw).trim() === '') return DEFAULT_SESSION_SKEW_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_SESSION_SKEW_MS;
})();

/**
 * SOFT skip — "do not hand this account a new request", never a state change.
 *
 * Two independent reviews (§34.9) killed the first version of this idea, which flipped
 * `authState = 'reauth_required'` from metadata: a skewed clock or a stale `sessionExpiresAt` would
 * then lock a perfectly live account, and the only way back would be another harvest. So this stays a
 * routing decision and `reauth_required` keeps exactly one author — what AWS actually answered.
 *
 * `null`/`NaN`/`0` = unknown ⇒ never skip. Refusing to route on a number we do not have would turn
 * "we don't know" into "you cannot work", which is the worse of the two failures.
 */
export function isSessionExpiringSoon(record, { now = Date.now(), skewMs = SESSION_SKEW_MS } = {}) {
  if (!Number.isFinite(skewMs) || skewMs < 0) return false;
  // Shared predicate with the vault/UI (HANDOFF A): wrong-unit values (seconds/µs), 0, NaN and junk
  // resolve to `unknown` ⇒ never skip; a real expiry inside the skew (including already-expired) skips.
  const status = resolveSessionStatus(
    { sessionExpiresAt: record?.credentials?.sessionExpiresAt },
    { now, soonMs: skewMs },
  );
  return status.state === 'expired' || status.state === 'expiring';
}

export function isAccountEligible(record, {
  model = 'quick-standard',
  allowlist = null,
  now = Date.now(),
  sessionSkewMs = SESSION_SKEW_MS,
} = {}) {
  if (!record) return false;
  if (allowlist && !allowlist.has(record.accountId)) return false;
  if (record.adminState !== 'enabled') return false;
  // Review R19-B: no override here. A `reauth_required` account must never be routed even if a stale
  // cookie+wsUrl is still in RAM — AWS already told us the session is dead (302/401), and routing to
  // it would burn retries instead of failing over. Boot hydration and the import path own the
  // transition back to `signed_in`.
  if (record.authState === 'reauth_required') return false;
  // §34.9 (A): a session we KNOW is about to die must not be handed a new request. Soft skip only —
  // no state, no marker, so the account returns to service by itself as soon as the next harvest
  // pushes a later `sessionExpiresAt`. Checked PER REQUEST, not at boot: a gateway that runs across
  // the 12 h mark would otherwise keep routing to an account whose RAM state went stale.
  if (isSessionExpiringSoon(record, { now, skewMs: sessionSkewMs })) return false;
  // In live mode an account is only routable when it has BOTH halves of the browser session
  // (sealed cookie + wsUrl). Otherwise traffic would land on an account whose every turn fails
  // with a non-retryable 400 instead of failing over (review R2, finding C).
  if (record.credentials?.liveRequired === true && !record.credentials?.wsUrl) return false;
  // Live mode serializes per account (one `workingSessionId` per socket). The override lives in
  // `runtime` so the operator's persisted `maxConcurrency` is never rewritten.
  const concurrency = record.runtime?.maxConcurrencyOverride ?? record.maxConcurrency ?? 2;
  if ((record.runtime?.inFlight ?? 0) >= concurrency) return false;

  const modelSpec = CANONICAL_MODELS[model];
  if (modelSpec && record.subscription?.confirmed === true) {
    const accountRank = TIER_RANK[record.subscription.tier];
    const requiredRank = TIER_RANK[modelSpec.minTier];
    const modelState = record.modelStates?.[model]?.state ?? 'unverified';
    if (
      Number.isInteger(accountRank) &&
      Number.isInteger(requiredRank) &&
      accountRank < requiredRank &&
      modelState !== 'verified'
    ) {
      return false;
    }
  }
  return true;
}

export function serializePublicState(accountsMap, apiKeys = [], settings = DEFAULT_SETTINGS) {
  const accounts = [];
  for (const record of accountsMap.values()) {
    accounts.push({
      accountId: record.accountId,
      label: record.label,
      proxyUrl: record.proxyUrl,
      maxConcurrency: record.maxConcurrency,
      adminState: record.adminState,
      authState: record.authState === 'refreshing' ? 'signed_in' : record.authState,
      // Kept so the sessionless purge can exempt freshly created accounts (review R19-D2).
      createdAt: record.createdAt ?? null,
      modelStates: record.modelStates,
      subscription: record.subscription,
      quota: record.quota,
    });
  }
  // Never store raw API key secrets in state.json (metadata + hash only)
  const publicApiKeys = (apiKeys ?? []).map((k) => ({
    id: k.id,
    label: k.label,
    hash: k.hash,
    prefix: k.prefix,
    createdAt: k.createdAt,
    revokedAt: k.revokedAt ?? null,
  }));
  return {
    schemaVersion: 2,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    accounts,
    apiKeys: publicApiKeys,
  };
}

export function serializeCredentials(accountsMap, apiKeys = []) {
  const credentials = {};
  for (const record of accountsMap.values()) {
    // A browser cookie is hydrated into memory for live turns only; the sealed copy in the
    // SessionVault is the single source of truth and the plaintext must never reach disk.
    // `wsUrl` carries the short-lived `mbtc` bearer token, so it is sealed in the SessionVault
    // next to the cookie and must never be written to credentials.json.
    // `sessionExpiresAt` is in this list for a different reason than the secrets: it is metadata, but
    // the SessionVault is its single source of truth (§25.4) and a second persisted copy could drift
    // out of step with the jar-derived value. Keeping it out means `credentials.json` is byte-identical
    // to before this change, and routing reads the mirrored RAM value that hydration/import write.
    const { cookieHeader, cookie, csrfToken, wsUrl, liveRequired, sessionExpiresAt, ...safe } = record.credentials ?? {};
    credentials[record.accountId] = {
      ...safe,
      accountId: record.accountId,
      ...(cookieHeader || cookie || csrfToken ? { cookieSession: true } : {}),
    };
  }
  const apiKeySecrets = {};
  for (const k of apiKeys ?? []) {
    if (k.secret && !k.revokedAt) {
      apiKeySecrets[k.id] = k.secret;
    }
  }
  return {
    schemaVersion: 2,
    credentials,
    apiKeySecrets,
  };
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

async function assertSafeTargetPath(targetPath, expectedType) {
  let stat;
  try {
    stat = await fs.lstat(targetPath);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  if (stat.isSymbolicLink()) {
    const e = new Error(`Unsafe symlink rejected: ${targetPath}`);
    e.code = 'UNSAFE_STATE_PERMISSIONS';
    throw e;
  }
  if (expectedType === 'dir' && !stat.isDirectory()) {
    const e = new Error(`Expected directory at ${targetPath}`);
    e.code = 'UNSAFE_STATE_PERMISSIONS';
    throw e;
  }
  if (expectedType === 'file') {
    if (!stat.isFile()) {
      const e = new Error(`Expected regular file at ${targetPath}`);
      e.code = 'UNSAFE_STATE_PERMISSIONS';
      throw e;
    }
    if (process.platform !== 'win32' && stat.nlink > 1) {
      const e = new Error(`Unsafe hardlink count (${stat.nlink}) at ${targetPath}`);
      e.code = 'UNSAFE_STATE_PERMISSIONS';
      throw e;
    }
  }
  if (process.platform !== 'win32') {
    const mode = stat.mode & 0o777;
    const allowedMask = expectedType === 'dir' ? 0o700 : 0o600;
    if ((mode & ~allowedMask) !== 0) {
      const e = new Error(`Unsafe permissions 0${mode.toString(8)} on ${targetPath}`);
      e.code = 'UNSAFE_STATE_PERMISSIONS';
      throw e;
    }
  }
  return stat;
}

async function hardenWindowsAcl(targetPath) {
  if (process.platform !== 'win32') return;
  try {
    const user = os.userInfo().username;
    if (!user) return;
    await execFileAsync('icacls', [
      targetPath,
      '/inheritance:r',
      '/grant:r',
      '*S-1-5-18:(OI)(CI)F',
      '*S-1-5-32-544:(OI)(CI)F',
      `${user}:(OI)(CI)F`,
    ], { timeout: 5000 });
  } catch {
    // Best-effort on non-NTFS / restricted test sandboxes
  }
}

async function atomicWriteSecureJson(filePath, payload) {
  await assertSafeTargetPath(filePath, 'file');
  const dir = path.dirname(filePath);
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`);
  const data = JSON.stringify(payload, null, 2) + '\n';
  const openFlags = fsSync.constants.O_WRONLY | fsSync.constants.O_CREAT | fsSync.constants.O_EXCL |
    (fsSync.constants.O_NOFOLLOW ?? 0);

  let fh;
  try {
    fh = await fs.open(tmpPath, openFlags, 0o600);
    await fh.writeFile(data, 'utf8');
    await fh.sync();
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  } finally {
    if (fh) await fh.close().catch(() => {});
  }

  if (process.platform !== 'win32') {
    await fs.chmod(tmpPath, 0o600);
  }
  await fs.rename(tmpPath, filePath);
}

export class StateStore {
  constructor({ dataDir, staleLockMs = DEFAULT_STALE_LOCK_MS, hardenWinAcl = false } = {}) {
    if (!dataDir) throw new TypeError('StateStore requires dataDir');
    this.dataDir = path.resolve(dataDir);
    this.statePath = path.join(this.dataDir, 'state.json');
    this.credentialsPath = path.join(this.dataDir, 'credentials.json');
    this.lockPath = path.join(this.dataDir, 'runtime.lock');
    this.staleLockMs = staleLockMs;
    this.hardenWinAcl = hardenWinAcl;
    this.#writeChain = Promise.resolve();
  }

  #writeChain;
  #lockDepth = 0;

  async ensureDataDir() {
    const existing = await assertSafeTargetPath(this.dataDir, 'dir');
    if (!existing) {
      await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
      if (process.platform !== 'win32') {
        await fs.chmod(this.dataDir, 0o700);
      } else if (this.hardenWinAcl) {
        await hardenWindowsAcl(this.dataDir);
      }
    }
  }

  async #acquireLock(timeoutMs = 2000) {
    // Re-entrant for this instance: save() may run inside withLock().
    if (this.#lockDepth > 0) {
      this.#lockDepth += 1;
      return;
    }
    await this.ensureDataDir();
    const deadline = Date.now() + timeoutMs;
    const lockFlags = fsSync.constants.O_WRONLY | fsSync.constants.O_CREAT | fsSync.constants.O_EXCL |
      (fsSync.constants.O_NOFOLLOW ?? 0);

    while (true) {
      try {
        const fh = await fs.open(this.lockPath, lockFlags, 0o600);
        try {
          await fh.writeFile(JSON.stringify({ pid: process.pid, createdAt: Date.now() }), 'utf8');
          await fh.sync();
        } finally {
          await fh.close().catch(() => {});
        }
        this.#lockDepth = 1;
        return;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;

        let stat;
        try {
          stat = await fs.lstat(this.lockPath, { bigint: true });
        } catch (statErr) {
          if (statErr.code === 'ENOENT') continue;
          throw statErr;
        }
        if (stat.isSymbolicLink() || !stat.isFile()) {
          const unsafe = new Error(`Unsafe lockfile at ${this.lockPath}`);
          unsafe.code = 'STATE_IN_USE';
          throw unsafe;
        }

        let isStale = Date.now() - Number(stat.mtimeMs) > this.staleLockMs;
        if (!isStale) {
          try {
            const raw = await fs.readFile(this.lockPath, 'utf8');
            const parsed = JSON.parse(raw);
            if (Number.isInteger(parsed?.pid) && parsed.pid !== process.pid && !isPidAlive(parsed.pid)) {
              isStale = true;
            }
          } catch {
            // rely on mtime expiry
          }
        }

        if (isStale) {
          try {
            const freshStat = await fs.lstat(this.lockPath, { bigint: true });
            if (freshStat.ino === stat.ino && freshStat.mtimeNs === stat.mtimeNs) {
              const tombPath = `${this.lockPath}.stale.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`;
              await fs.rename(this.lockPath, tombPath);
              await fs.unlink(tombPath).catch(() => {});
            }
          } catch {
            // Another process already handled the stale lock
          }
          continue;
        }

        if (Date.now() >= deadline) {
          const busy = new Error(`State directory is locked: ${this.lockPath}`);
          busy.code = 'STATE_IN_USE';
          throw busy;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
    }
  }

  async #releaseLock() {
    this.#lockDepth = Math.max(0, this.#lockDepth - 1);
    if (this.#lockDepth > 0) return;
    await fs.unlink(this.lockPath).catch(() => {});
  }

  get lockDepth() {
    return this.#lockDepth;
  }

  /**
   * Load state & credentials with deterministic reconciliation:
   * - `state.json` is the authoritative account catalog.
   * - Orphaned credential entries not present in `state.json` are pruned cleanly.
   * - Accounts missing credentials on disk are downgraded to `reauth_required`.
   */
  /** Run `fn` while holding the cross-process state lock (no nested save allowed). */
  async withLock(fn) {
    await this.#acquireLock();
    try {
      return await fn();
    } finally {
      await this.#releaseLock();
    }
  }

  /** Read-only credential snapshot for one account (never takes the write lock). */
  async loadCredentials(accountId) {
    const stat = await assertSafeTargetPath(this.credentialsPath, 'file');
    if (!stat) return null;
    const data = JSON.parse(await fs.readFile(this.credentialsPath, 'utf8'));
    const entry = data.credentials?.[accountId];
    return entry ? { ...entry, accountId } : null;
  }

  async load() {
    await this.ensureDataDir();
    const stateStat = await assertSafeTargetPath(this.statePath, 'file');
    const credStat = await assertSafeTargetPath(this.credentialsPath, 'file');

    const stateData = stateStat
      ? JSON.parse(await fs.readFile(this.statePath, 'utf8'))
      : { schemaVersion: 2, settings: { ...DEFAULT_SETTINGS }, accounts: [], apiKeys: [] };
    const credData = credStat
      ? JSON.parse(await fs.readFile(this.credentialsPath, 'utf8'))
      : { schemaVersion: 2, credentials: {}, apiKeySecrets: {} };

    const accounts = new Map();
    const validIds = new Set();
    let needsReconcileSave = false;

    for (const item of stateData.accounts ?? []) {
      validIds.add(item.accountId);
      const rawCred = credData.credentials?.[item.accountId];
      // `cookieSession: true` means the plaintext lives in the SessionVault (by design — it must
      // never be written to credentials.json), so this is a valid credential, not a missing one.
      // Ignoring it downgraded every live account to `reauth_required` on every restart, which took
      // it out of routing even though its session was fine (review R19-A).
      //
      // The persisted `authState` is only a HINT: a `signed_in` claim needs a credential to back it,
      // and a `reauth_required` marker is re-evaluated by `hydrateStoredSessions()` right after load
      // (the vault — not state.json — decides whether a sealed session still exists).
      const hasCred = Boolean(
        rawCred && (rawCred.accessToken || rawCred.refreshToken || rawCred.cookieHeader || rawCred.cookieSession)
      );
      const authState = !hasCred && item.authState === 'signed_in'
        ? 'reauth_required'
        : (item.authState === 'refreshing' ? 'signed_in' : item.authState);
      if (authState !== item.authState) needsReconcileSave = true;

      accounts.set(
        item.accountId,
        createAccountRecord(item.accountId, {
          label: item.label,
          proxyUrl: item.proxyUrl,
          maxConcurrency: item.maxConcurrency,
          disabled: item.adminState === 'disabled',
          createdAt: item.createdAt,
          authState,
          modelStates: item.modelStates,
          subscription: item.subscription,
          quota: item.quota,
          credentials: rawCred ?? { accountId: item.accountId },
        })
      );
    }

    const orphanedCredentials = Object.keys(credData.credentials ?? {}).filter((id) => !validIds.has(id));
    if (orphanedCredentials.length > 0) {
      needsReconcileSave = true;
    }

    const apiKeys = (Array.isArray(stateData.apiKeys) ? stateData.apiKeys : []).map((k) => ({
      ...k,
      secret: !k.revokedAt ? (credData.apiKeySecrets?.[k.id] ?? null) : null,
    }));

    const settings = { ...DEFAULT_SETTINGS, ...(stateData.settings ?? {}) };
    if (needsReconcileSave && stateStat) {
      await this.save(accounts, apiKeys, settings);
    }

    return {
      accounts,
      apiKeys,
      settings,
      reconciledOrphans: orphanedCredentials.length,
    };
  }

  async save(accountsMap, apiKeys = [], settings = DEFAULT_SETTINGS) {
    const run = async () => {
      await this.#acquireLock();
      try {
        const publicState = serializePublicState(accountsMap, apiKeys, settings);
        const credState = serializeCredentials(accountsMap, apiKeys);
        await atomicWriteSecureJson(this.credentialsPath, credState);
        await atomicWriteSecureJson(this.statePath, publicState);
      } finally {
        await this.#releaseLock();
      }
    };
    const next = this.#writeChain.then(run, run);
    this.#writeChain = next.catch(() => {});
    return next;
  }
}

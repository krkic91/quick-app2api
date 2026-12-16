import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { loadLocalEnvFile } from './env-loader.mjs';
import { StateStore, CANONICAL_MODELS, SESSION_SKEW_MS } from './gateway/state.mjs';
import { AccountManager } from './gateway/accounts.mjs';
import { AccountPool, sessionFallbackStats } from './gateway/pool.mjs';
import { QuickProvider } from './quick-provider.mjs';
import { RequestResumption, computeResumptionKey, hashCanonicalBody } from './gateway/request-resumption.mjs';
import { QuotaRefreshJobs } from './gateway/quota-refresh-jobs.mjs';
import { RequestJournal } from './gateway/request-journal.mjs';
import { createTtlJournal } from './gateway/ttl-journal.mjs';
import { AdminSecurity, constantTimeEqual, isLoopbackHost, isLoopbackAddress } from './gateway/security.mjs';
import { createMcpDispatcher, SUPPORTED_MCP_PROTOCOL_VERSIONS, buildMcpToolDefinitions, jsonRpcError } from './gateway/mcp-core.mjs';
import { parseAndValidateToolOutput } from './tool-protocol.mjs';
import { validateStructuredOutputText } from './gateway/structured-output.mjs';
import { createSyntheticQuickSuite } from './quick-wire/synthetic-adapter.mjs';
import { loadProtocolProfile, describeProfile } from './quick-wire/protocol-profile.mjs';
import { selectTransport, describeTransport } from './quick-wire/transport-registry.mjs';
import { parseCurl } from './quick-wire/curl-capture.mjs';
import {
  readKeeperEndpoint,
  keeperStatus,
  keeperRefresh,
  keeperCancel,
  keeperArm,
  keeperResetProfile,
  keeperProfileInfo,
  keeperCompactProfile,
} from './gateway/keeper-client.mjs';
import { reauthLeadMs } from './keeper/config.mjs';
import { validateQuickWsUrl } from './quick-wire/ws-endpoint.mjs';
import { SessionVault, createCookieAuthFlow, redactCookieHeader, summarizeCookieNames, parseCookieExpiry } from './quick-wire/session-capture.mjs';
// The keeper's `lastError.reason` is a short enum from `harvest.mjs`, but it travels through the same
// `/ready` document external monitors read, so it is redacted before it leaves this process (R38).
import { redactSecrets, AGENT_MODES } from './quick-wire/quick-live.mjs';
import { loadOAuthProfile, describeOAuthProfile, startLoopbackLogin, PendingLogins, createOAuthAuthFlow } from './quick-wire/oauth-loopback.mjs';
import {
  listOpenAiModels,
  normalizeChatCompletionRequest,
  normalizeResponsesRequest,
  formatOpenAiErrorBody,
  buildCompletionId,
  buildResponseId,
  buildSseChunk,
  buildChatCompletionJson,
  buildResponsesJson,
  makeHttpError,
  hasRealUsage,
  resolveUsage,
  buildUsagePayload,
  buildSseUsageChunk,
} from './http/openai-mapper.mjs';

const DEFAULT_MAX_BODY_BYTES = 128 * 1024 * 1024; // 128 MiB raw HTTP body ceiling
const DEFAULT_MAX_TEXT_PROMPT_BYTES = 4 * 1024 * 1024; // 4 MiB text payload
const ADMIN_PATCH_MAX_BYTES = 4096;
const PLAYGROUND_MAX_CHARS = 32_000;
/** Freshly created accounts are exempt from the sessionless purge: the operator is mid-paste. */
const PURGE_GRACE_MS = 5 * 60 * 1000;

const adminUiDir = new URL('./admin-v2/', import.meta.url);
const ADMIN_STATIC_FILES = new Map([
  ['/admin', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/admin/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/admin/index.html', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/admin/app.js', { file: 'app.js', type: 'application/javascript; charset=utf-8' }],
  ['/admin/styles.css', { file: 'styles.css', type: 'text/css; charset=utf-8' }],
]);

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

async function readRawBody(req, maxBytes = DEFAULT_MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      throw makeHttpError(413, 'PROMPT_SIZE_LIMIT', `Request body exceeded ${maxBytes} bytes`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJsonBody(req, maxBytes = DEFAULT_MAX_BODY_BYTES) {
  const raw = await readRawBody(req, maxBytes);
  if (!raw.trim()) {
    throw makeHttpError(400, 'INVALID_JSON', 'Request body is empty');
  }
  try {
    return { raw, parsed: JSON.parse(raw) };
  } catch {
    throw makeHttpError(400, 'INVALID_JSON', 'Malformed JSON request body');
  }
}

function authorizeBearer(req, { staticApiKeys = [], accounts = null, allowUnauthenticatedLocal = false } = {}) {
  const hasAnyKeys = (staticApiKeys && staticApiKeys.length > 0) || (accounts && accounts.listActiveApiKeys().length > 0);
  const auth = req.headers.authorization ?? '';
  if (!auth) {
    if (!hasAnyKeys && allowUnauthenticatedLocal) return 'anonymous-local';
    throw makeHttpError(401, 'UNAUTHORIZED', 'Gateway API key authentication is required');
  }
  if (!auth.startsWith('Bearer ')) {
    throw makeHttpError(401, 'UNAUTHORIZED', 'Missing or invalid Authorization Bearer token');
  }
  const provided = auth.slice(7).trim();
  if (!provided) {
    throw makeHttpError(401, 'UNAUTHORIZED', 'Empty Bearer token');
  }
  const staticMatch = (staticApiKeys ?? []).find((k) => constantTimeEqual(k, provided));
  if (staticMatch) {
    return crypto.createHash('sha256').update(staticMatch).digest('hex').slice(0, 16);
  }
  if (accounts) {
    const keyId = accounts.verifyApiKeySecret(provided);
    if (keyId) return keyId;
  }
  throw makeHttpError(401, 'UNAUTHORIZED', 'Invalid API key');
}

function emitResponsesSse(res, respObj) {
  const sendEv = (name, data) => {
    res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  sendEv('response.created', { type: 'response.created', response: { ...respObj, status: 'in_progress', output: [], output_text: '' } });
  if (respObj.output_text) {
    sendEv('response.output_text.delta', { type: 'response.output_text.delta', delta: respObj.output_text });
    sendEv('response.output_text.done', { type: 'response.output_text.done', text: respObj.output_text });
  }
  for (const item of respObj.output) {
    sendEv('response.output_item.done', { type: 'response.output_item.done', item });
  }
  sendEv('response.completed', { type: 'response.completed', response: respObj });
}
/**
 * Reduce the keeper's `lastError` to the shape `/ready` is allowed to publish (review R38 / §24.3-4).
 *
 * Why a projection instead of passing `status.lastError` through: `/ready` is read by external
 * monitors, not by the operator's browser, so it must carry exactly the two fields that answer
 * "did the last session attempt fail, and why" — and nothing that is free text from a browser
 * session. `reason` values come from `harvest.mjs` enums today, but `redactSecrets` is applied
 * anyway: an enum that one day interpolates a URL must not be able to publish a `mbtc`/cookie on
 * the one endpoint nobody authenticates.
 *
 * `succeed()` in `src/keeper/state.mjs` already resets `lastError` to `null`, so a recovered keeper
 * clears this field on its own; there is no TTL to get wrong here.
 */
function summarizeKeeperLastError(status) {
  const err = status?.lastError;
  if (!err || typeof err !== 'object') return null;
  const code = typeof err.code === 'string' && err.code ? err.code : null;
  if (!code) return null;
  return {
    code,
    // Truncated to the same 200 chars the probe-failure branch below uses. `reason` is the ONLY free
    // text a keeper run publishes on an endpoint that requires no authentication, so an unbounded
    // string here (a stack line, an interpolated header, a whole redirect URL) would be handed to any
    // caller of `/ready` — the cap is the shape's contract, not a cosmetic limit.
    reason: typeof err.reason === 'string' && err.reason ? redactSecrets(err.reason).slice(0, 200) : null,
    // Always a number, like the probe branch: a monitor has to be able to age the error, and
    // `null` forces it to special-case "failure with no time" that nothing else in /ready produces.
    at: Number.isFinite(err.at) ? err.at : Date.now(),
  };
}

/**
 * The one place that decides whether an `sessionExpiresAt` value is a usable epoch-ms timestamp (§25.4,
 * §34.13).
 *
 * Three failure modes have to die here, and two of them were found in review, not by me:
 *   - `Number(null)` and `Number('')` are both `0` ⇒ "expired in 1970" instead of "unknown";
 *   - a value in **epoch seconds** (~1.7e9) is a plausible-looking positive number, and comparing it to
 *     `Date.now()` makes every account look decades expired ⇒ the routing guard would skip the WHOLE
 *     pool, permanently. That is a total outage from a unit mistake, so the unit is bounded, not guessed;
 *   - a value in **micro/nanoseconds** (>1e13) fails the same way in the other direction.
 *
 * The window is deliberately NOT "multiply by 1000 if small": that turns a genuinely expired 2001 value
 * into "expires in 2031" — the dangerous, fail-OPEN direction. Out of window ⇒ `null` (unknown) ⇒ never
 * skipped, plus one warning per account so a broken producer is visible instead of silently ignored.
 */
export const SESSION_EPOCH_MIN = 1e12; // 2001-09-09 — no browser session can expire before this
export const SESSION_EPOCH_MAX = 1e13; // 2286-11-20 — anything larger is µs/ns, i.e. a different unit

const warnedSessionEpoch = new Set();

/** @returns {number|null} epoch ms, or `null` when the value is not a usable timestamp. */
export function toSessionEpoch(value, { accountId = null } = {}) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (Number.isFinite(parsed) && parsed >= SESSION_EPOCH_MIN && parsed < SESSION_EPOCH_MAX) return parsed;
  // One line per account per process: a warning that repeats on every hydration is noise, and a warning
  // that never appears is how a unit bug survives three months.
  const key = String(accountId ?? '<unknown>');
  if (!warnedSessionEpoch.has(key)) {
    warnedSessionEpoch.add(key);
    console.warn(
      `[quick-app2api] ignoring sessionExpiresAt for ${key}: ${JSON.stringify(value)} is not an epoch-ms `
      + 'timestamp (expected 1e12..1e13). Treating the session expiry as unknown — routing will NOT skip it.'
    );
  }
  return null;
}

/** The ingress validator: keeper push / operator import. Numbers only — a string here is a caller bug. */
function readSessionExpiresAt(value) {
  return typeof value === 'number' ? toSessionEpoch(value) : null;
}

/**
 * §25.7 (V5) — is the session-TTL journal allowed to write to disk?
 *
 * Default OFF, and that is a decision, not an oversight: `summarize()` filters on `blindGapMin`, which
 * is computed from `lastSuccessAt` — an in-memory Map that resets on every restart. Every sample on
 * disk therefore has `blindGapMin: null` and `usableSamples` can never leave 0, so the file grows while
 * being unreadable. Turn it back on with `QUICK_TTL_JOURNAL=1` when the proactive-refresh round starts
 * and `lastSuccessAt` is persisted; the existing rows are kept as historical evidence either way.
 */
export function readTtlJournalOptions(env = process.env) {
  const raw = String(env?.QUICK_TTL_JOURNAL ?? '').trim().toLowerCase();
  const enabled = raw === '1' || raw === 'on' || raw === 'true' || raw === 'yes';
  return {
    enabled,
    disabledReason: enabled
      ? null
      : 'QUICK_TTL_JOURNAL is not enabled (HANDOFF §25.7): samples cannot be used until lastSuccessAt persists',
  };
}

/**
 * Create the full-scope multi-account OpenAI + MCP + Admin Console v2 gateway HTTP server.
 */
export function createGatewayServer({
  provider,
  pool,
  apiKeys = [],
  allowUnauthenticatedLocal = false,
  adminSecurity = null,
  quotaRefreshJobs = null,
  requestResumption = null,
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
  remoteImageOptions = {},
  upstreamMode = 'synthetic',
  oauthProfile = null,
  protocolProfile = null,
  sessionVault = null,
  transport = null,
  requestJournal = null,
  keeperEndpoint = null,
  ttlJournal = null,
} = {}) {
  if (!provider || !pool) {
    throw new TypeError('createGatewayServer requires provider and pool');
  }

  const accounts = pool.accounts;
  /**
   * Read-time view of accounts + vault session metadata (HANDOFF A). Both /admin/api/overview
   * (what the Admin UI actually assigns to S.accounts) and /admin/api/accounts must use this —
   * enriching only one of them made cards render "Live" while /ready said 0 eligible.
   * Never persisted, never mutates authState (C2/C3), explicit null state when no vault entry.
   */
  const accountsWithSessionState = () => accounts.listSafeAccounts().map((account) => {
    let described = null;
    try {
      described = sessionVault ? sessionVault.describe(account.accountId) : null;
    } catch {
      described = null;
    }
    if (!described?.stored) {
      return {
        ...account,
        sessionStored: false,
        sessionState: null,
        sessionExpiresAt: null,
        effectiveExpiresAt: null,
      };
    }
    return {
      ...account,
      sessionStored: true,
      sessionState: described.sessionState ?? 'unknown',
      sessionExpiresAt: described.sessionExpiresAt ?? null,
      effectiveExpiresAt: described.effectiveExpiresAt ?? null,
    };
  });
  const security = adminSecurity ?? new AdminSecurity({ adminPassword: '', allowRemote: false });
  const resumption = requestResumption ?? new RequestResumption();
  const quotaJobs = quotaRefreshJobs ?? new QuotaRefreshJobs({ accounts });
  const journal = requestJournal ?? new RequestJournal();
  // A provider created outside `startCliServer` (tests, custom hosts) may not have been given the
  // journal yet; attach it here so every transport is journalled consistently.
  if (provider && !provider.journal && typeof journal.record === 'function') {
    provider.journal = journal;
  }
  const mcpDispatch = createMcpDispatcher({ provider, pool });
  const pendingLogins = new PendingLogins({ maxEntries: 4 });

  /**
   * Keeper endpoint, resolved lazily: the token file may be created (`npm run keeper:init`) or
   * rotated AFTER the gateway booted, and a browser session is exactly the kind of thing an
   * operator fixes without restarting the service.
   */
  const readKeeper = () => {
    if (typeof keeperEndpoint === 'function') {
      try {
        return keeperEndpoint();
      } catch (err) {
        return {
          configured: false,
          token: null,
          tokenSource: 'none',
          url: null,
          error: { code: err.code ?? 'KEEPER_CONFIG_ERROR', message: err.message },
        };
      }
    }
    return keeperEndpoint;
  };

  /**
   * Seal a browser session and mark the account signed in. Shared by the operator paste path and
   * the keeper sidecar push so both land in the vault with identical semantics: a partial
   * `wsUrl`-only update keeps the stored cookie (HANDOFF §7.6).
   */
  // `sessionExpiresAt` (§25.4) is optional metadata: the keeper computes it from the CDP jar, while a
  // pasted cURL has no expiry attributes at all (the vault then falls back to the header, or `null`).
  const importBrowserSession = async ({
    accountId,
    cookieHeader = '',
    csrfToken = null,
    wsUrl = null,
    sessionExpiresAt = null,
  }) => {
    if (!sessionVault) {
      throw makeHttpError(409, 'SESSION_VAULT_UNAVAILABLE',
        'Browser sessions need a persisted state directory (GATEWAY_DATA_DIR).');
    }
    // The AWS account id lives in the wsUrl path. It is not a secret (the Admin UI already prints
    // it), and storing it makes a "keeper profile signed into a different AWS account" visible
    // instead of silently binding someone else's cookies to this record (review R11-C).
    let upstreamAccountId = null;
    if (wsUrl) {
      const checked = validateQuickWsUrl(wsUrl, { allowInsecureLoopback: false, allowAnyHost: true });
      if (checked.ok) upstreamAccountId = checked.accountId ?? null;
    }
    // Review R19-C: two local records must not claim the same AWS account. The AWS id is only known
    // at import time, so this is the earliest place to catch it (a duplicate means the operator
    // pasted the same session into two accounts, and usage would be attributed twice).
    if (upstreamAccountId) {
      const clash = accounts.listAccounts().find((other) => {
        if (other.accountId === accountId) return false;
        try {
          const entry = sessionVault.describe(other.accountId);
          return entry?.stored && entry.upstreamAccountId === upstreamAccountId;
        } catch {
          return false;
        }
      });
      if (clash) {
        // Friendly, actionable: the operator usually just signed into the same AWS account twice.
        throw makeHttpError(409, 'AWS_ACCOUNT_ALREADY_BOUND',
          `This browser session belongs to AWS account ${upstreamAccountId}, which is already imported as `
          + `"${clash.label}". Use that account (or delete it first) instead of adding a duplicate.`);
      }
    }

    const described = await sessionVault.put(accountId, {
      cookieHeader,
      csrfToken,
      wsUrl,
      upstreamAccountId,
      label: accounts.getAccount(accountId)?.label ?? null,
      sessionExpiresAt,
    });
    const record = accounts.getAccount(accountId);
    if (record) {
      // Re-read the sealed copy: a partial update (wsUrl only) keeps the stored cookie, and the RAM
      // mirror must match exactly what a later turn will hydrate.
      const sealed = await sessionVault.get(accountId);
      // Hydrate into RAM immediately so the next turn can go live without a restart;
      // `serializeCredentials()` strips both secrets before anything reaches disk.
      record.credentials = {
        ...record.credentials,
        cookieSession: true,
        cookieHeader: sealed?.cookieHeader ?? cookieHeader,
        ...(sealed?.csrfToken ? { csrfToken: sealed.csrfToken } : {}),
        ...(sealed?.wsUrl ? { wsUrl: sealed.wsUrl } : {}),
        // §34.9 (A): RAM mirror of the vault's `sessionExpiresAt`, so the routing predicate can skip an
        // account whose cookie is about to die. Memory only — `serializeCredentials()` excludes it.
        // Validated here too (§34.13): the import path is the other way a bad unit could enter RAM, and
        // it was the one write path the first mutation round did not cover.
        sessionExpiresAt: toSessionEpoch(described.sessionExpiresAt, { accountId }),
      };
      record.authState = 'signed_in';
      await accounts.persist();
    }
    if (described.upstreamAccountIdChanged) {
      // Durable record of the rebind (ids only, never the cookie): a toast is easy to dismiss, and
      // this is the event an operator needs when usage attribution looks wrong (review R14-B).
      console.warn(
        `[quick-app2api] session rebind: account ${accountId} moved from AWS account `
        + `${described.previousUpstreamAccountId} to ${described.upstreamAccountId}`
      );
    }
    return {
      accountId,
      upstreamAccountId: described.upstreamAccountId ?? upstreamAccountId,
      // A keeper Chrome profile signed into a different AWS account silently rebinds this record;
      // surface the switch (non-secret) instead of attributing usage to the wrong account.
      upstreamAccountChanged: described.upstreamAccountIdChanged === true,
      previousUpstreamAccountId: described.previousUpstreamAccountId ?? null,
      session: described,
      cookieNames: described.names ?? summarizeCookieNames(cookieHeader),
      // Two different numbers on purpose (§25.4): `expiresAt` = earliest expiry in the header,
      // `sessionExpiresAt` = when `aws-ds-access-token` dies (≈12h). Both are metadata, never secrets.
      expiresAt: described.expiresAt ?? parseCookieExpiry(cookieHeader),
      sessionExpiresAt: described.sessionExpiresAt ?? null,
      // Why a measurement was refused (§25.4 floor guard): the caller can tell "saw 30 min" from
      // "unknown" instead of both looking like `null`.
      sessionExpiryRejected: described.sessionExpiryRejected ?? null,
      // The transport is selected once at boot; importing a session afterwards cannot retro-fit a
      // WebSocket codec, so say so instead of silently staying synthetic.
      restartRequired: Boolean(transport) && transport.mode !== 'quick-live',
      transportMode: transport?.mode ?? 'synthetic',
    };
  };

  /** Machine auth for the sidecar: shared Bearer token + real loopback peer + loopback Host. */
  const authorizeKeeperMachine = (req) => {
    const endpoint = readKeeper();
    if (!endpoint?.configured) {
      return { ok: false, status: 503, code: 'KEEPER_NOT_CONFIGURED', message: 'Session keeper is not configured on this gateway' };
    }
    if (!isLoopbackAddress(req.socket?.remoteAddress)) {
      return { ok: false, status: 403, code: 'KEEPER_LOOPBACK_ONLY', message: 'The keeper API only accepts loopback peers' };
    }
    const hostHeader = String(req.headers.host ?? '');
    let hostname = '';
    try {
      hostname = new URL(`http://${hostHeader}`).hostname;
    } catch {
      hostname = '';
    }
    if (!isLoopbackHost(hostname)) {
      return { ok: false, status: 403, code: 'KEEPER_BAD_HOST', message: 'The keeper API only accepts loopback Host headers' };
    }
    const auth = String(req.headers.authorization ?? '');
    if (!auth.startsWith('Bearer ')) {
      return { ok: false, status: 401, code: 'KEEPER_UNAUTHORIZED', message: 'Bearer keeper token required' };
    }
    if (!constantTimeEqual(auth.slice(7).trim(), String(endpoint.token ?? ''))) {
      return { ok: false, status: 401, code: 'KEEPER_UNAUTHORIZED', message: 'Invalid keeper token' };
    }
    return { ok: true };
  };

  const effectiveBodyLimit = () => {
    const custom = accounts.settings?.maxPromptBytes ?? 0;
    if (custom > 0) return Math.min(maxBodyBytes, custom);
    return maxBodyBytes;
  };

  const runGenerationEvents = (normalized, { signal, sessionKey, owner, rawBody, endpoint }) => {
    const journalContext = { endpoint, streaming: Boolean(normalized.stream) };
    const useResumption = Boolean(sessionKey && (accounts.settings?.allowAutomaticRecovery ?? true));
    if (!useResumption) {
      return provider.streamCompletion(normalized, { signal, sessionKey, ephemeral: true, journalContext });
    }
    const key = computeResumptionKey({
      owner,
      sessionKey,
      endpoint,
      bodyHash: hashCanonicalBody(rawBody),
    });
    if (!key) {
      return provider.streamCompletion(normalized, { signal, sessionKey, ephemeral: true, journalContext });
    }
    const timeoutMs = accounts.settings?.timeoutMs ?? 180_000;
    return resumption.subscribe(
      key,
      (sharedSignal) => provider.streamCompletion(normalized, { signal: sharedSignal, sessionKey, ephemeral: true, journalContext }),
      { signal, timeoutMs }
    );
  };

  /**
   * Review R32 / Neon P1-2: `/ready` must tell the truth about the sidecar, without turning a probe
   * into a dependency.
   *
   * Three rules, all of them deliberate:
   *  - `/health` NEVER does network I/O. It is the liveness of THIS process; blocking it on a sidecar
   *    makes a monitor report the gateway dead because Chrome is wedged.
   *  - `/ready` refreshes on demand, but through a single-flight cache with a hard 200 ms ceiling, so
   *    10 concurrent probes cause 1 keeper call and a hung keeper cannot hold the response open.
   *  - An unconfigured keeper is reported as `null`, not `false`: "there is no sidecar" is different
   *    from "the sidecar is dead", and the UI/ops response differs.
   *
   * Review R38 (Neon §24.3-4): `lastError` is part of the same value, taken from the SAME `/status`
   * response that produced `reachable`/`authOk`, so the three fields can never disagree about which
   * probe they describe. It is `null` — never `undefined` — on every branch, because `JSON.stringify`
   * drops `undefined` and a monitor would then alert on a missing key instead of a cleared error.
   * When the probe itself fails, `lastError` carries THAT failure (see the catch below): an unreachable
   * sidecar is exactly when a monitor needs a non-null answer.
   */
  const KEEPER_PROBE_TTL_MS = 5_000;
  const KEEPER_PROBE_TIMEOUT_MS = 200;
  let keeperProbeCache = { at: 0, value: null };
  let keeperProbeInFlight = null;
  const keeperProbe = () => {
    // No I/O when the sidecar is not configured at all.
    const endpoint = readKeeper();
    if (!endpoint?.configured) {
      return Promise.resolve({
        configured: false,
        reachable: null,
        authOk: null,
        lastError: null,
      });
    }
    const age = Date.now() - keeperProbeCache.at;
    if (keeperProbeCache.value && age < KEEPER_PROBE_TTL_MS) return Promise.resolve(keeperProbeCache.value);
    if (keeperProbeInFlight) return keeperProbeInFlight;
    keeperProbeInFlight = (async () => {
      let value;
      try {
        const status = await keeperStatus(endpoint, { timeoutMs: KEEPER_PROBE_TIMEOUT_MS });
        value = {
          configured: true,
          reachable: true,
          authOk: true,
          lastError: summarizeKeeperLastError(status),
        };
      } catch (err) {
        const code = err?.code ?? 'KEEPER_UNREACHABLE';
        // Only the keeper's own 401 envelope proves "up but token mismatch" (review R28-A).
        //
        // `lastError` here describes THIS probe, not the keeper's last harvest. Two wrong answers were
        // possible and both are avoided (Neon R38 point 5):
        //   - replaying the previous probe's `lastError` would report a stale failure as current, the
        //     "error that never clears" trap §24.3-4 names;
        //   - hard-coding `null` would make `/ready` go blind precisely when the sidecar is broken,
        //     which is when a monitor most needs to know.
        // So the failure of the probe itself is published, under the same `{code, reason, at}` shape a
        // keeper-side failure uses — one shape, one reader, no special cases.
        const probeError = {
          code,
          reason: redactSecrets(err?.message ?? '').slice(0, 200) || null,
          at: Date.now(),
        };
        value = code === 'KEEPER_UNAUTHORIZED'
          ? { configured: true, reachable: true, authOk: false, lastError: probeError }
          : { configured: true, reachable: false, authOk: null, lastError: probeError };
      }
      keeperProbeCache = { at: Date.now(), value };
      return value;
    })().finally(() => { keeperProbeInFlight = null; });
    return keeperProbeInFlight;
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = req.method ?? 'GET';
    const clientIp = req.socket?.remoteAddress ?? '127.0.0.1';

    try {
      // Convenience root: open Admin Console instead of a bare JSON 404
      if ((method === 'GET' || method === 'HEAD') && url.pathname === '/') {
        res.writeHead(302, { location: '/admin/', 'cache-control': 'no-store' });
        res.end();
        return;
      }

      // --- Health & Readiness (never triggers model probes) ---
      if (method === 'GET' && url.pathname === '/health') {
        return sendJson(res, 200, { ok: true, status: 'alive' });
      }
      if (method === 'GET' && url.pathname === '/ready') {
        const readiness = pool.getReadiness();
        // Additive only: `ready`/`ok` keep their meaning so existing clients and probes are unaffected.
        // Keeper death is a degraded-operations signal (no auto-refresh), not a serving failure.
        const keeper = await keeperProbe();
        return sendJson(res, readiness.ready ? 200 : 503, { ...readiness, keeper });
      }

      // --- Admin Console Static Assets ---
      if (method === 'GET' && ADMIN_STATIC_FILES.has(url.pathname)) {
        const asset = ADMIN_STATIC_FILES.get(url.pathname);
        const fullPath = fileURLToPath(new URL(asset.file, adminUiDir));
        const body = fs.readFileSync(fullPath);
        res.writeHead(200, {
          'content-type': asset.type,
          'content-length': body.byteLength,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
        });
        res.end(body);
        return;
      }

      // --- Admin API (strictly separated HttpOnly Cookie + Origin/Host + CSRF) ---
      if (url.pathname.startsWith('/admin/api/')) {
        if (method === 'GET' && url.pathname === '/admin/api/session') {
          security.assertAllowedOrigin(req, { requireOrigin: false });
          let session = security.getSessionFromRequest(req);
          let setCookie = null;

          if (!session) {
            if (security.passwordRequired) {
              // Mirrors gemini-app2api: press for the admin password instead of a bare 200
              return sendJson(res, 401, {
                error: {
                  message: 'Admin password required',
                  type: 'invalid_request_error',
                  code: 'ADMIN_LOGIN_REQUIRED',
                },
                passwordRequired: true,
                authenticated: false,
              });
            }
            if (!security.canBootstrapPasswordless(req)) {
              return sendJson(res, 403, {
                error: {
                  message: 'Passwordless admin bootstrap is only allowed for loopback clients',
                  type: 'invalid_request_error',
                  code: 'ORIGIN_REJECTED',
                },
                passwordRequired: true,
                authenticated: false,
              });
            }
            session = security.createSession();
            setCookie = security.buildSessionCookieHeader(session);
          }

          return sendJson(
            res,
            200,
            {
              authenticated: true,
              passwordRequired: false,
              csrfToken: session.csrfToken,
            },
            setCookie ? { 'set-cookie': setCookie } : {}
          );
        }

        if (method === 'POST' && url.pathname === '/admin/api/login') {
          security.assertAllowedOrigin(req, { requireOrigin: true });
          const { parsed } = await readJsonBody(req, ADMIN_PATCH_MAX_BYTES);
          const session = security.verifyLogin(clientIp, parsed?.password ?? '');
          return sendJson(
            res,
            200,
            { authenticated: true, csrfToken: session.csrfToken },
            { 'set-cookie': security.buildSessionCookieHeader(session) }
          );
        }

        if (method === 'POST' && url.pathname === '/admin/api/logout') {
          security.assertAdminAuthorized(req, { mutating: true });
          security.destroySession(req);
          return sendJson(res, 200, { ok: true }, { 'set-cookie': security.buildClearCookieHeader() });
        }

        // --- Session keeper sidecar (machine-to-machine) ---
        // Authenticated with the shared keeper token instead of an admin cookie, so this block must
        // sit before the admin session check. Loopback peer + loopback Host are enforced as well:
        // a DNS-rebinding page cannot reach it and a leaked cookie is useless here.
        if (url.pathname === '/admin/api/keeper/session' || url.pathname === '/admin/api/keeper/work') {
          const machine = authorizeKeeperMachine(req);
          if (!machine.ok) {
            return sendJson(res, machine.status,
              formatOpenAiErrorBody(makeHttpError(machine.status, machine.code, machine.message)));
          }
          if (method === 'POST' && url.pathname === '/admin/api/keeper/session') {
            const { parsed } = await readJsonBody(req, 128 * 1024);
            const accountId = typeof parsed?.accountId === 'string' ? parsed.accountId.trim() : '';
            if (!accountId || !accounts.getAccount(accountId)) {
              return sendJson(res, 404, formatOpenAiErrorBody(makeHttpError(404, 'ACCOUNT_NOT_FOUND',
                `Unknown account: ${accountId || '(empty)'}`)));
            }
            const cookieHeader = typeof parsed?.cookieHeader === 'string' ? parsed.cookieHeader.trim() : '';
            if (!cookieHeader) {
              return sendJson(res, 400, formatOpenAiErrorBody(makeHttpError(400, 'KEEPER_COOKIE_MISSING',
                'The keeper must send the harvested Cookie header')));
            }
            const wsUrl = typeof parsed?.wsUrl === 'string' && parsed.wsUrl.trim() ? parsed.wsUrl.trim() : null;
            if (wsUrl) {
              const checked = validateQuickWsUrl(wsUrl, { allowInsecureLoopback: false });
              if (!checked.ok) {
                return sendJson(res, 400, formatOpenAiErrorBody(makeHttpError(400, checked.code, checked.message)));
              }
            }
            const csrfToken = typeof parsed?.csrfToken === 'string' ? parsed.csrfToken : null;
            // §25.4: the keeper computed this from the CDP jar; anything else is ignored (a wrong type
            // here must not silently become `0`, which `Number(null)` would happily produce).
            const sessionExpiresAt = readSessionExpiresAt(parsed?.sessionExpiresAt);
            if (sessionExpiresAt === null) {
              // A keeper built from THIS tree always sends the jar-derived expiry. Its absence means the
              // running sidecar predates §25.4, and the vault value will be reset to "unknown" — say so
              // instead of letting the operator wonder why Sessions says unknown after a harvest.
              console.warn(
                `[quick-app2api] keeper sent no sessionExpiresAt for ${accountId}: `
                + 'restart the keeper (npm start) so it reports the CDP session expiry (HANDOFF §25.4)'
              );
            }
            return sendJson(res, 201, await importBrowserSession({
              accountId, cookieHeader, csrfToken, wsUrl, sessionExpiresAt,
            }));
          }
          if (method === 'GET' && url.pathname === '/admin/api/keeper/work') {
            // The keeper polls this. `enabled` mirrors the admin setting: automation is opt-in, so a
            // keeper cannot start Chrome behind the operator's back.
            const automation = accounts.settings?.sessionAutomation ?? 'off';
            const enabled = automation === 'reactive';
            const workAccounts = [];
            const workLeadMs = reauthLeadMs(process.env);
            if (enabled && sessionVault) {
              for (const record of accounts.listAccounts()) {
                if (record.adminState !== 'enabled') continue;
                let described = null;
                try {
                  described = sessionVault.describe(record.accountId);
                } catch {
                  described = null;
                }
                const sessionExpiresAt = typeof described?.sessionExpiresAt === 'number'
                  && Number.isFinite(described.sessionExpiresAt)
                  ? described.sessionExpiresAt
                  : null;
                // HANDOFF B7 (unfrozen 2026-12-16): metadata expiry inside the lead window is a
                // separate work reason. It does NOT mutate authState (C2 — only AWS 302/401 does);
                // keeper decides whether it can auto re-login (Google SSO profile) or skip.
                // reauth_due wins over missing_ws so we do not burn a headless refresh right before
                // a full interactive re-login.
                let needs = null;
                if (record.authState === 'reauth_required') needs = 'reauth';
                else if (record.authState === 'signed_in') {
                  if (sessionExpiresAt !== null && sessionExpiresAt - Date.now() <= workLeadMs) needs = 'reauth_due';
                  else if (!described?.hasWsUrl) needs = 'missing_ws';
                }
                if (!needs) continue;
                workAccounts.push({
                  accountId: record.accountId,
                  label: record.label ?? null,
                  needs,
                  hasWsUrl: Boolean(described?.hasWsUrl),
                  wsUpdatedAt: described?.wsUpdatedAt ?? null,
                  sessionExpiresAt,
                  // Lets the keeper fast-fail when Chrome is signed into a different AWS account
                  // instead of harvesting the wrong one (review R24-B).
                  upstreamAccountId: described?.upstreamAccountId ?? null,
                });
              }
            }
            return sendJson(res, 200, { enabled, mode: automation, accounts: workAccounts });
          }
          return sendJson(res, 405, formatOpenAiErrorBody(makeHttpError(405, 'KEEPER_METHOD_NOT_ALLOWED',
            `Unsupported keeper method: ${method} ${url.pathname}`)));
        }

        const isMutating = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method);
        security.assertAdminAuthorized(req, { mutating: isMutating });

        // --- Session keeper (Admin UI view/control) ---
        if (method === 'GET' && url.pathname === '/admin/api/keeper') {
          const automation = accounts.settings?.sessionAutomation ?? 'off';
          let status = null;
          let reachable = false;
          // `reachable` means "a keeper process answered on its loopback port". A 401 from the keeper
          // PROVES it is running, so conflating that with "not running" told the operator to restart
          // a sidecar that was already up — and restarting it with the same mismatched token loops
          // forever (review R28-A). `reachable` stays boolean for contract compatibility; the reason
          // travels in `error.code`.
          let authOk = null;
          let keeperError = null;
          const endpoint = readKeeper();
          if (endpoint?.configured) {
            try {
              status = await keeperStatus(endpoint);
              reachable = true;
              authOk = true;
            } catch (err) {
              const code = err.code ?? 'KEEPER_UNREACHABLE';
              // Only the keeper's OWN 401 envelope counts as 'up but token mismatch'. A bare 401
              // (KEEPER_IMPERSONATOR) means something else holds the port, and calling that a token
              // problem would send the operator to rotate a token that is fine (review R28-A).
              if (code === 'KEEPER_UNAUTHORIZED') {
                reachable = true;
                authOk = false;
              }
              keeperError = { code, message: err.message };
            }
          }
          const hint = !endpoint?.configured
            ? 'Generate a shared token: npm run keeper:init (then start npm run keeper)'
            : authOk === false
              // Restarting cannot fix a token mismatch on its own: both sides read keeper.token, so
              // rotating it means regenerating AND restarting both.
              ? 'Keeper is running but rejected the shared token — run `npm run keeper:init -- --force`, then restart BOTH the gateway and the keeper.'
              : reachable
                ? null
                : 'Start the sidecar: npm run keeper:armed';
          return sendJson(res, 200, {
            configured: Boolean(endpoint?.configured),
            reachable,
            authOk,
            automation,
            enabled: automation === 'reactive',
            tokenSource: endpoint?.tokenSource ?? 'none',
            status,
            error: keeperError,
            hint,
          });
        }

        if (method === 'POST' && url.pathname === '/admin/api/keeper/refresh') {
          const { parsed } = await readJsonBody(req, 4096);
          const accountId = typeof parsed?.accountId === 'string' ? parsed.accountId.trim() : '';
          // Neon R31: `seed` opens a headed Chrome with NO debug socket so a third-party IdP (Google)
          // sees a hand-launched browser. `login` keeps the CDP-driven flow for IdPs that allow it.
          const rawMode = parsed?.mode;
          // Review R35 (found by live probing): a typo used to fall through to `'refresh'`, so a
          // caller asking for a sign-in silently got a headless harvest — the operator saw
          // "waiting…" then nothing, with no error explaining why. Whitelist strictly instead: an
          // omitted mode still means the headless refresh, but an unknown one is a client bug.
          if (rawMode !== undefined && rawMode !== null
            && !['login', 'seed', 'cdp-clean', 'refresh'].includes(rawMode)) {
            return sendJson(res, 400, formatOpenAiErrorBody(makeHttpError(400, 'INVALID_MODE',
              `Unknown keeper mode: ${JSON.stringify(rawMode)}. Use 'refresh', 'seed', 'cdp-clean' `
              + "(or 'login' with QUICK_KEEPER_ALLOW_CDP_LOGIN=1 for debugging).")));
          }
          const mode = ['login', 'seed', 'cdp-clean'].includes(rawMode) ? rawMode : 'refresh';
          // Review R34/R35: `login` (CDP *with* the anti-telemetry flags) is the mode measured to make
          // Google refuse. It is a debugging path the keeper gates behind
          // QUICK_KEEPER_ALLOW_CDP_LOGIN=1, so refuse it here with a clear reason instead of forwarding
          // a request whose 403 the operator would read as "the keeper is broken". `cdp-clean` is the
          // primary interactive mode and passes through.
          if (mode === 'login') {
            return sendJson(res, 403, formatOpenAiErrorBody(makeHttpError(403, 'KEEPER_CDP_LOGIN_DISABLED',
              "CDP sign-in is disabled. Use mode 'seed' (clean Chrome) — it is the mode the Admin UI "
              + 'offers. Enable it with QUICK_KEEPER_ALLOW_CDP_LOGIN=1 on the keeper only for debugging.')));
          }
          if (!accountId || !accounts.getAccount(accountId)) {
            return sendJson(res, 404, formatOpenAiErrorBody(makeHttpError(404, 'ACCOUNT_NOT_FOUND',
              `Unknown account: ${accountId || '(empty)'}`)));
          }
          // Which AWS account does this record expect, and which ids are already taken? The keeper
          // needs both to fail fast instead of harvesting the wrong session (review R24-B).
          let expectedUpstreamAccountId = null;
          const boundUpstreamAccountIds = [];
          for (const record of accounts.listAccounts()) {
            let described = null;
            try {
              described = sessionVault ? sessionVault.describe(record.accountId) : null;
            } catch {
              described = null;
            }
            if (!described?.upstreamAccountId) continue;
            boundUpstreamAccountIds.push(described.upstreamAccountId);
            if (record.accountId === accountId) expectedUpstreamAccountId = described.upstreamAccountId;
          }
          return sendJson(res, 202, await keeperRefresh(readKeeper(), {
            accountId,
            mode,
            expectedUpstreamAccountId,
            boundUpstreamAccountIds,
          }));
        }

        // Storage view: how much disk this account's Chrome profile uses (the UI shows a row + a
        // "Compact now" button next to "Delete profile").
        if (method === 'GET' && url.pathname === '/admin/api/keeper/profile') {
          const accountId = url.searchParams.get('accountId') ?? '';
          if (!accountId || !accounts.getAccount(accountId)) {
            return sendJson(res, 404, formatOpenAiErrorBody(makeHttpError(404, 'ACCOUNT_NOT_FOUND',
              `Unknown account: ${accountId || '(empty)'}`)));
          }
          return sendJson(res, 200, await keeperProfileInfo(readKeeper(), { accountId }));
        }

        if (method === 'POST' && url.pathname === '/admin/api/keeper/profile/compact') {
          const { parsed } = await readJsonBody(req, 4096);
          const accountId = typeof parsed?.accountId === 'string' ? parsed.accountId.trim() : '';
          if (!accountId || !accounts.getAccount(accountId)) {
            return sendJson(res, 404, formatOpenAiErrorBody(makeHttpError(404, 'ACCOUNT_NOT_FOUND',
              `Unknown account: ${accountId || '(empty)'}`)));
          }
          return sendJson(res, 200, await keeperCompactProfile(readKeeper(), { accountId }));
        }

        // Wipe one account's Chrome profile: the recovery action when the profile is stuck signed
        // into a different AWS account (the SSO cookies live there, not in the vault).
        if (method === 'POST' && url.pathname === '/admin/api/keeper/profile/reset') {
          const { parsed } = await readJsonBody(req, 4096);
          const accountId = typeof parsed?.accountId === 'string' ? parsed.accountId.trim() : '';
          if (!accountId || !accounts.getAccount(accountId)) {
            return sendJson(res, 404, formatOpenAiErrorBody(makeHttpError(404, 'ACCOUNT_NOT_FOUND',
              `Unknown account: ${accountId || '(empty)'}`)));
          }
          // The vault session is independent of the browser profile: keep it, only the profile goes.
          return sendJson(res, 200, await keeperResetProfile(readKeeper(), { accountId }));
        }

        // One-shot cleanup for records that can never serve a turn (review R18-E). Explicitly
        // previewable + confirmable; never touches accounts that hold a sealed session.
        if (method === 'GET' && url.pathname === '/admin/api/accounts/sessionless') {
          const rows = [];
          for (const record of accounts.listAccounts()) {
            let described = null;
            try {
              described = sessionVault ? sessionVault.describe(record.accountId) : null;
            } catch {
              described = null;
            }
            // Review R20-B1: "sessionless" must be decided from the VAULT, never from RAM.
            // `markReauthRequired()` evicts the RAM copy, so a RAM-based predicate would offer a
            // real (just expired) account for deletion. An expired account has a sealed entry and
            // is therefore never purged.
            if (described?.stored) continue;
            // Review R19-D2: never offer an account the operator just created — they are probably
            // still pasting the cURL into its drawer.
            const createdAt = Number(record.createdAt ?? 0);
            if (createdAt && Date.now() - createdAt < PURGE_GRACE_MS) continue;
            rows.push({
              accountId: record.accountId,
              label: record.label ?? null,
              authState: record.authState,
              adminState: record.adminState,
              hasVaultEntry: Boolean(described?.stored),
              ageMs: createdAt ? Date.now() - createdAt : null,
            });
          }
          return sendJson(res, 200, { count: rows.length, accounts: rows });
        }

        if (method === 'POST' && url.pathname === '/admin/api/accounts/sessionless/purge') {
          const { parsed } = await readJsonBody(req, 4096);
          if (parsed?.confirm !== true) {
            return sendJson(res, 400, formatOpenAiErrorBody(makeHttpError(400, 'CONFIRM_REQUIRED',
              'Sending { confirm: true } is required — this deletes account records')));
          }
          const removed = [];
          for (const record of accounts.listAccounts()) {
            let described = null;
            try {
              described = sessionVault ? sessionVault.describe(record.accountId) : null;
            } catch {
              described = null;
            }
            // Never delete a record that has a sealed session: that is a working account.
            if (described?.stored) continue;
            const createdAt = Number(record.createdAt ?? 0);
            if (createdAt && Date.now() - createdAt < PURGE_GRACE_MS) continue;
            if (sessionVault) await sessionVault.remove(record.accountId).catch(() => {});
            await accounts.deleteAccount(record.accountId);
            removed.push(record.accountId);
          }
          return sendJson(res, 200, { removed, count: removed.length });
        }

        if (method === 'POST' && url.pathname === '/admin/api/keeper/arm') {
          // Bounded, audited, expiring: enough for one interactive sign-in (review R11-B).
          const { parsed } = await readJsonBody(req, 4096);
          return sendJson(res, 200, await keeperArm(readKeeper(), { ttlMs: parsed?.ttlMs }));
        }

        if (method === 'POST' && url.pathname === '/admin/api/keeper/cancel') {
          return sendJson(res, 200, await keeperCancel(readKeeper()));
        }

        if (method === 'GET' && url.pathname === '/admin/api/overview') {
          return sendJson(res, 200, {
            upstreamMode,
            transport: {
              ...(transport ?? { mode: upstreamMode, upstreamMode }),
              modelAttribution: provider.requireModelAttribution ? 'strict' : 'relaxed',
            },
            providerLogin: describeOAuthProfile(oauthProfile),
            protocolProfile: describeProfile(protocolProfile),
            browserSessions: sessionVault
              ? (() => ({ available: true }))()
              : { available: false },
            readiness: pool.getReadiness(),
            settings: { ...accounts.settings },
            accounts: accountsWithSessionState(),
            apiKeys: accounts.listActiveApiKeys(),
            modelTelemetry: provider.telemetry.snapshot(),
          });
        }

        if (method === 'GET' && url.pathname === '/admin/api/diagnostics') {
          return sendJson(res, 200, {
            modelTelemetry: provider.telemetry.snapshot(),
            resumption: { entries: resumption.size, bytes: resumption.totalBytes },
            stickySessions: pool.stickyStore.size,
            pendingCleanups: provider.pendingCleanups,
            globalInFlight: pool.globalInFlight,
            requestJournal: journal.snapshot(),
            /**
             * §34.15 / HANDOFF B3 — the session-expiry fallback counter, on screen instead of only in code.
             *
             * `planRetry` already counts every time the 15-minute skew had to be overruled (all accounts
             * inside the skew ⇒ use the longest-lived one). That number is the evidence that decides
             * whether the skew, the harvest schedule or both need to change, and it was only reachable by
             * reading a test. Read straight from the exported object on purpose: no new state, no new
             * bookkeeping, and it resets exactly when the process restarts (in-memory like the rest of the
             * diagnostics block). `byAccount` is an accountId → count map, never a credential.
             */
            sessionFallback: {
              events: sessionFallbackStats.events,
              byAccount: { ...sessionFallbackStats.byAccount },
              skewMinutes: Math.round(SESSION_SKEW_MS / 60_000),
            },
          });
        }

        // --- Sessions page: sealed browser-session metadata for every account (never a secret) ---
        // --- Requests page: metadata-only ring buffer (no prompt/completion text is ever stored) ---
        if (method === 'GET' && url.pathname === '/admin/api/requests') {
          const limit = Number(url.searchParams.get('limit') ?? 50);
          return sendJson(res, 200, {
            ...journal.snapshot(),
            filters: { status: url.searchParams.get('status') ?? null, model: url.searchParams.get('model') ?? null },
            entries: journal.list({
              limit,
              status: url.searchParams.get('status') ?? null,
              model: url.searchParams.get('model') ?? null,
              accountId: url.searchParams.get('accountId') ?? null,
            }),
            note: 'Metadata only: prompt and completion text are never stored.',
          });
        }

        if (method === 'DELETE' && url.pathname === '/admin/api/requests') {
          return sendJson(res, 200, { cleared: journal.clear() });
        }

        if (method === 'GET' && url.pathname === '/admin/api/sessions') {
          const list = accounts.listAccounts().map((record) => {
            // `describe()` is pure metadata (never the cookie/wsUrl values). `names` is renamed to
            // `cookieNames` once so the UI has a single field name to read.
            const { names, ...described } = sessionVault ? sessionVault.describe(record.accountId) : { stored: false };
            return {
              accountId: record.accountId,
              label: record.label,
              authState: record.authState,
              adminState: record.adminState,
              liveRequired: transport?.mode === 'quick-live',
              ...described,
              cookieNames: names ?? [],
            };
          });
          const stats = sessionVault
            ? await sessionVault.stats()
            : { stored: 0, expired: 0, effectiveExpired: 0, expiringSoon: 0, unknownExpiry: 0 };
          return sendJson(res, 200, {
            available: Boolean(sessionVault),
            transportMode: transport?.mode ?? 'synthetic',
            stored: stats.stored,
            expired: stats.expired,
            effectiveExpired: stats.effectiveExpired ?? 0,
            expiringSoon: stats.expiringSoon ?? 0,
            unknownExpiry: stats.unknownExpiry ?? 0,
            serverNow: Date.now(),
            sessions: list,
          });
        }

        // --- Models page: canonical models, per-account verification, upstream ids, telemetry ---
        if (method === 'GET' && url.pathname === '/admin/api/models') {
          return sendJson(res, 200, {
            models: Object.values(CANONICAL_MODELS).map((spec) => ({ ...spec })),
            modelAttribution: provider.requireModelAttribution ? 'strict' : 'relaxed',
            upstreamModelMap: readModelAttributionEnv(process.env).map,
            accounts: accounts.listAccounts().map((record) => ({
              accountId: record.accountId,
              label: record.label,
              tier: record.subscription?.confirmed ? record.subscription.tier : 'unknown',
              states: record.modelStates,
            })),
            telemetry: provider.telemetry.snapshot(),
            // How long sessions actually live — the evidence needed BEFORE a proactive refresh
            // threshold can be chosen (review R32 / Neon P1-3). Sample counts only, never secrets.
            sessionTtl: ttlJournal
              ? await ttlJournal.summarize().catch(() => null)
              : null,
          });
        }

        // --- MCP page: endpoint + tools + stdio bridge (no secrets) ---
        if (method === 'GET' && url.pathname === '/admin/api/mcp') {
          return sendJson(res, 200, {
            enabled: accounts.settings?.mcpEnabled !== false,
            endpoint: '/mcp',
            protocol: 'streamable-http',
            supportedProtocolVersions: [...SUPPORTED_MCP_PROTOCOL_VERSIONS],
            auth: 'Authorization: Bearer <gateway API key>',
            tools: buildMcpToolDefinitions().map((tool) => ({
              name: tool.name,
              description: tool.description,
            })),
            stdio: { command: 'bin/quick-gateway', args: ['mcp'] },
            remoteRequiresHttps: !allowUnauthenticatedLocal,
          });
        }

        if (method === 'GET' && url.pathname === '/admin/api/settings') {
          return sendJson(res, 200, { settings: { ...accounts.settings } });
        }

        if (method === 'PATCH' && url.pathname === '/admin/api/settings') {
          const { parsed } = await readJsonBody(req, ADMIN_PATCH_MAX_BYTES);
          const updated = await accounts.updateSettings(parsed);
          pool.maxConcurrent = updated.maxConcurrent;
          resumption.clearCompleted();
          return sendJson(res, 200, { settings: updated });
        }

        if (method === 'GET' && url.pathname === '/admin/api/accounts') {
          // Same helper as /admin/api/overview (the Admin UI's accounts source): read-time join of
          // vault session metadata, never persisted and never mutating authState (C2/C3).
          return sendJson(res, 200, { accounts: accountsWithSessionState() });
        }

        if (method === 'GET' && url.pathname === '/admin/api/accounts/login/status') {
          return sendJson(res, 200, describeOAuthProfile(oauthProfile));
        }

        if (method === 'POST' && url.pathname === '/admin/api/accounts/login/start') {
          if (!oauthProfile) {
            return sendJson(res, 409, formatOpenAiErrorBody(makeHttpError(409, 'OAUTH_NOT_CONFIGURED',
              'Provider sign-in is not configured. Set QUICK_OAUTH_AUTHORIZE_URL, QUICK_OAUTH_TOKEN_URL and QUICK_OAUTH_CLIENT_ID.')));
          }
          const body = await readJsonBody(req, 4096).catch(() => ({ parsed: {} }));
          const label = typeof body.parsed?.label === 'string' && body.parsed.label.trim()
            ? body.parsed.label.trim().slice(0, 64)
            : 'Provider account';
          const flow = startLoopbackLogin(oauthProfile, {
            label,
            onSuccess: async (credentials, accountLabel) => {
              const accountId = `acc_${crypto.randomBytes(6).toString('hex')}`;
              const rec = await accounts.addAccount(accountId, { label: accountLabel, credentials });
              return accounts.toSafeAccountView(rec);
            },
          });
          try {
            await flow.started;
          } catch (err) {
            return sendJson(res, err.status ?? 409, formatOpenAiErrorBody(err));
          }
          pendingLogins.add(flow.state, flow);
          return sendJson(res, 201, {
            state: flow.state,
            authorizeUrl: flow.authorizeUrl,
            redirectUri: flow.redirectUri,
            expiresInMs: oauthProfile.timeoutMs,
          });
        }

        if (method === 'GET' && url.pathname === '/admin/api/accounts/login/pending') {
          const state = url.searchParams.get('state') ?? '';
          const entry = pendingLogins.get(state);
          if (!entry) {
            return sendJson(res, 404, formatOpenAiErrorBody(makeHttpError(404, 'OAUTH_STATE_UNKNOWN', 'Unknown or expired sign-in attempt')));
          }
          if (!entry.result) return sendJson(res, 200, { status: 'pending' });
          if (!entry.result.ok) {
            pendingLogins.take(state);
            return sendJson(res, 200, { status: 'error', code: entry.result.code, message: entry.result.message });
          }
          pendingLogins.take(state);
          return sendJson(res, 200, { status: 'ok', account: entry.result.account });
        }

        if (url.pathname === '/admin/api/sessions/stats' && method === 'GET') {
          if (!sessionVault) return sendJson(res, 200, { stored: 0, expired: 0, available: false });
          const stats = await sessionVault.stats();
          return sendJson(res, 200, { available: true, stored: stats.stored, expired: stats.expired, redacted: true });
        }

        const sessionMatch = url.pathname.match(/^\/admin\/api\/accounts\/([^/]+)\/session$/);
        if (sessionMatch) {
          const accId = decodeURIComponent(sessionMatch[1]);
          if (!accounts.getAccount(accId)) {
            return sendJson(res, 404, formatOpenAiErrorBody(makeHttpError(404, 'ACCOUNT_NOT_FOUND', `Unknown account: ${accId}`)));
          }
          if (!sessionVault) {
            return sendJson(res, 409, formatOpenAiErrorBody(makeHttpError(409, 'SESSION_VAULT_UNAVAILABLE',
              'Browser sessions need a persisted state directory (GATEWAY_DATA_DIR).')));
          }
          if (method === 'GET') {
            return sendJson(res, 200, sessionVault.describe(accId));
          }
          if (method === 'POST') {
            const { parsed } = await readJsonBody(req, 32 * 1024);
            let cookieHeader = typeof parsed?.cookieHeader === 'string' ? parsed.cookieHeader : '';
            let wsUrl = typeof parsed?.wsUrl === 'string' ? parsed.wsUrl : null;
            let csrfToken = typeof parsed?.csrfToken === 'string' ? parsed.csrfToken : null;

            // One-paste path: the operator drops the whole `Copy as cURL (bash)` capture and the
            // gateway extracts cookie + wsUrl + csrf with the canonical (unit-tested) parser.
            if (typeof parsed?.curl === 'string' && parsed.curl.trim()) {
              const captured = parseCurl(parsed.curl);
              if (!captured.url) {
                return sendJson(res, 400, formatOpenAiErrorBody(makeHttpError(400, 'CURL_PARSE_FAILED',
                  'No URL found in the pasted cURL — copy the ChatBidirectionalStream request again')));
              }
              cookieHeader = String(captured.headers.cookie ?? '').trim();
              wsUrl = captured.url;
              csrfToken = captured.headers['x-amzn-csrf-token'] ?? null;
              if (!cookieHeader) {
                return sendJson(res, 400, formatOpenAiErrorBody(makeHttpError(400, 'CURL_COOKIE_MISSING',
                  'The pasted cURL has no cookie header — make sure you copied the WebSocket (101) request')));
              }
            }

            // Optional (`live:bind` sends it from the CDP jar); a pasted cURL has none, so the vault
            // falls back to whatever the header says — usually nothing (HANDOFF §25.4).
            const sessionExpiresAt = readSessionExpiresAt(parsed?.sessionExpiresAt);
            return sendJson(res, 201, await importBrowserSession({
              accountId: accId, cookieHeader, csrfToken, wsUrl, sessionExpiresAt,
            }));
          }
          if (method === 'DELETE') {
            const removed = await sessionVault.remove(accId);
            const record = accounts.getAccount(accId);
            if (record) {
              record.credentials = {
                ...record.credentials,
                cookieHeader: undefined,
                csrfToken: undefined,
                wsUrl: undefined,
                // §34.12: the cookie is gone, so the expiry that described it must go too. Keeping a
                // stale future value here is the fail-CLOSED direction — the router would skip an
                // account for a session that no longer exists.
                sessionExpiresAt: null,
              };
              record.authState = 'reauth_required';
              await accounts.persist();
            }
            return sendJson(res, 200, { removed, accountId: accId });
          }
        }

        if (method === 'POST' && url.pathname === '/admin/api/accounts') {
          const { parsed } = await readJsonBody(req, 16_384);
          const requestedLabel = typeof parsed?.label === 'string' ? parsed.label.trim().slice(0, 64) : '';
          const requestedId = typeof parsed?.accountId === 'string' && parsed.accountId.trim()
            ? parsed.accountId.trim().slice(0, 64)
            : null;

          // A label is a required, human-meaningful name (review R18-C). Accepting blanks produced
          // unnamed `acc_…` records that looked like a bug in the list.
          if (!requestedLabel) {
            return sendJson(res, 400, formatOpenAiErrorBody(makeHttpError(400, 'ACCOUNT_LABEL_REQUIRED',
              'A non-empty label is required (it is the account name shown everywhere)')));
          }

          // Label is the natural key (review R14-A / R18-A): "I typed a name, save it" must be an
          // idempotent save, not an INSERT that fails the second time. Default behaviour is
          // upsert-by-label; `reuseByLabel: false` keeps the strict create-only contract for
          // scripted callers that want the 409.
          const normalizedLabel = requestedLabel.toLowerCase();
          const duplicate = accounts.listAccounts().find(
            (r) => String(r.label ?? '').trim().toLowerCase() === normalizedLabel
          );
          if (duplicate && duplicate.accountId !== requestedId) {
            if (parsed?.reuseByLabel === false) {
              return sendJson(res, 409, formatOpenAiErrorBody(makeHttpError(409, 'ACCOUNT_LABEL_EXISTS',
                `An account labelled "${duplicate.label}" already exists (${duplicate.accountId})`)));
            }
            // Reuse, but NEVER clobber: an existing account keeps its credentials and authState when
            // the caller sends no new secret (review R18 regression #1).
            const hasNewSecret = Boolean(
              parsed?.credentials && Object.keys(parsed.credentials).length > 0
            ) || Boolean(parsed?.accessToken);
            if (hasNewSecret) {
              const merged = await accounts.addAccount(duplicate.accountId, {
                label: duplicate.label,
                proxyUrl: parsed?.proxyUrl ?? duplicate.proxyUrl ?? null,
                maxConcurrency: parsed?.maxConcurrency ?? duplicate.maxConcurrency,
                credentials: parsed?.credentials ?? { accessToken: parsed?.accessToken ?? '' },
              });
              return sendJson(res, 200, {
                account: accounts.toSafeAccountView(merged),
                created: false,
                reusedByLabel: true,
                updated: true,
              });
            }
            return sendJson(res, 200, {
              account: accounts.toSafeAccountView(duplicate),
              created: false,
              reusedByLabel: true,
            });
          }

          const accountId = requestedId ?? `acc_${crypto.randomBytes(6).toString('hex')}`;
          const credentials = parsed?.credentials ?? { accessToken: parsed?.accessToken ?? '' };
          const hasCookie = Boolean(credentials.cookieHeader || credentials.cookieSession);
          const rec = await accounts.addAccount(accountId, {
            label: requestedLabel,
            proxyUrl: parsed?.proxyUrl ?? null,
            maxConcurrency: parsed?.maxConcurrency,
            disabled: parsed?.enabled === false,
            credentials,
            // Review R18-D: in live mode an account with no browser session cannot serve a turn.
            // Saying `signed_in` there made `/ready`, the card and routing disagree with reality.
            // Synthetic/token-only accounts keep the historical `signed_in` default.
            ...(transport?.mode === 'quick-live' && !hasCookie ? { authState: 'reauth_required' } : {}),
          });
          return sendJson(res, 201, {
            account: accounts.toSafeAccountView(rec),
            created: true,
            // The UI turns this into "no session yet — sign in", instead of a healthy-looking card.
            needsSession: transport?.mode === 'quick-live' && !hasCookie,
          });
        }

        if (method === 'POST' && url.pathname === '/admin/api/accounts/quota-refresh') {
          const batch = await quotaJobs.refreshAll();
          return sendJson(res, 200, batch);
        }

        const accQuotaMatch = url.pathname.match(/^\/admin\/api\/accounts\/([^/]+)\/quota-refresh$/);
        if (method === 'POST' && accQuotaMatch) {
          const accId = decodeURIComponent(accQuotaMatch[1]);
          const result = await quotaJobs.refreshOne(accId);
          return sendJson(res, 200, result);
        }

        const accTestMatch = url.pathname.match(/^\/admin\/api\/accounts\/([^/]+)\/test$/);
        if (method === 'POST' && accTestMatch) {
          const accId = decodeURIComponent(accTestMatch[1]);
          const { parsed } = await readJsonBody(req, 4096).catch(() => ({ parsed: {} }));
          const model = typeof parsed?.model === 'string' && CANONICAL_MODELS[parsed.model] ? parsed.model : 'quick-standard';
          const abortController = new AbortController();
          res.on('close', () => {
            if (!res.writableEnded) abortController.abort();
          });
          const signal = AbortSignal.any([
            abortController.signal,
            AbortSignal.timeout(accounts.settings?.timeoutMs ?? 180_000),
          ]);
          let text = '';
          for await (const ev of provider.streamCompletion(
            { model, messages: [{ role: 'user', content: 'Reply with OK' }] },
            { targetAccountId: accId, ephemeral: true, signal }
          )) {
            if (ev.type === 'delta' && ev.text) text += ev.text;
          }
          return sendJson(res, 200, { ok: true, accountId: accId, model, sampleLength: text.length });
        }

        const accIdMatch = url.pathname.match(/^\/admin\/api\/accounts\/([^/]+)$/);;
        if (accIdMatch) {
          const accId = decodeURIComponent(accIdMatch[1]);
          if (method === 'PATCH') {
            const { parsed } = await readJsonBody(req, ADMIN_PATCH_MAX_BYTES);
            const updated = await accounts.updateAccount(accId, parsed);
            return sendJson(res, 200, { account: updated });
          }
          if (method === 'DELETE') {
            // Review R26: the vault entry is the account's sealed session; deleting the record must
            // remove it too, otherwise every deleted account leaves a permanent ~5 KB orphan behind
            // (that is where the 4 orphans in this state dir came from).
            if (sessionVault) await sessionVault.remove(accId).catch(() => {});
            const out = await accounts.deleteAccount(accId);
            // Best-effort: free that account's Chrome profile too. Never fails the deletion — the
            // gateway state is the source of truth and the keeper may be down (review R25-C).
            const endpoint = readKeeper();
            let profileCleanup = { skipped: 'NOT_CONFIGURED' };
            if (endpoint?.configured) {
              profileCleanup = await keeperResetProfile(endpoint, { accountId: accId }, { timeoutMs: 8_000 })
                .then(() => ({ removed: true }))
                .catch((err) => {
                  console.warn(`[quick-app2api] keeper profile cleanup skipped for ${accId}: ${err.code ?? err.message}`);
                  return { skipped: err.code ?? 'ERROR' };
                });
            }
            return sendJson(res, 200, { ...out, profileCleanup });
          }
        }

        if (method === 'GET' && url.pathname === '/admin/api/keys') {
          return sendJson(res, 200, { apiKeys: accounts.listActiveApiKeys() });
        }

        if (method === 'POST' && url.pathname === '/admin/api/keys') {
          const { parsed } = await readJsonBody(req, ADMIN_PATCH_MAX_BYTES).catch(() => ({ parsed: {} }));
          const createdKey = await accounts.createApiKey(parsed?.label ?? 'Client Key');
          return sendJson(res, 201, createdKey);
        }

        const keyRevealMatch = url.pathname.match(/^\/admin\/api\/keys\/([^/]+)\/reveal$/);
        if (method === 'POST' && keyRevealMatch) {
          const keyId = decodeURIComponent(keyRevealMatch[1]);
          return sendJson(res, 200, accounts.revealApiKey(keyId));
        }

        const keyIdMatch = url.pathname.match(/^\/admin\/api\/keys\/([^/]+)$/);;
        if (method === 'DELETE' && keyIdMatch) {
          const keyId = decodeURIComponent(keyIdMatch[1]);
          const out = await accounts.revokeApiKey(keyId);
          return sendJson(res, 200, out);
        }

        if (method === 'POST' && url.pathname === '/admin/api/playground') {
          const { parsed } = await readJsonBody(req, 64 * 1024);
          const prompt = typeof parsed?.prompt === 'string' ? parsed.prompt : '';
          if (!prompt.trim() || prompt.length > PLAYGROUND_MAX_CHARS) {
            throw makeHttpError(400, 'INVALID_PLAYGROUND_PROMPT', `Prompt must be 1..${PLAYGROUND_MAX_CHARS} characters`);
          }
          const model = typeof parsed?.model === 'string' && CANONICAL_MODELS[parsed.model] ? parsed.model : 'quick-standard';
          const abortController = new AbortController();
          res.on('close', () => {
            if (!res.writableEnded) abortController.abort();
          });
          const signal = AbortSignal.any([
            abortController.signal,
            AbortSignal.timeout(accounts.settings?.timeoutMs ?? 180_000),
          ]);
          let text = '';
          for await (const ev of provider.streamCompletion(
            { model, messages: [{ role: 'user', content: prompt }] },
            { ephemeral: true, signal }
          )) {
            if (ev.type === 'delta' && ev.text) text += ev.text;
          }
          return sendJson(res, 200, { model, text });
        }

        return sendJson(res, 404, formatOpenAiErrorBody(makeHttpError(404, 'NOT_FOUND', `Unknown admin endpoint: ${method} ${url.pathname}`)));
      }

      // --- Streamable HTTP MCP Endpoint (POST /mcp) ---
      if (url.pathname === '/mcp') {
        if (method !== 'POST') {
          return sendJson(res, 405, formatOpenAiErrorBody(makeHttpError(405, 'METHOD_NOT_ALLOWED', 'Only POST /mcp is supported')), {
            Allow: 'POST',
          });
        }
        if (url.search && url.search.length > 0) {
          return sendJson(res, 400, formatOpenAiErrorBody(makeHttpError(400, 'UNSUPPORTED_QUERY_PARAMETER', 'Query strings are not supported on /mcp')));
        }
        // DNS-rebinding protection if Origin is present
        security.assertAllowedOrigin(req, { requireOrigin: false });
        const mcpVersion = req.headers['mcp-protocol-version'];
        if (mcpVersion && !SUPPORTED_MCP_PROTOCOL_VERSIONS.has(String(mcpVersion))) {
          return sendJson(res, 400, formatOpenAiErrorBody(makeHttpError(400, 'UNSUPPORTED_MCP_PROTOCOL_VERSION', `Unsupported MCP-Protocol-Version: ${mcpVersion}`)));
        }

        const keyOwner = authorizeBearer(req, { staticApiKeys: apiKeys, accounts, allowUnauthenticatedLocal });
        if (accounts.settings?.mcpEnabled === false) {
          return sendJson(res, 403, formatOpenAiErrorBody(makeHttpError(403, 'MCP_DISABLED', 'MCP endpoint is disabled in gateway settings')));
        }

        const raw = await readRawBody(req, effectiveBodyLimit());
        let rpc;
        try {
          rpc = JSON.parse(raw);
        } catch {
          return sendJson(res, 200, jsonRpcError(null, -32700, 'Parse error'));
        }

        const abortController = new AbortController();
        req.on('close', () => {
          if (!res.writableEnded) abortController.abort();
        });

        const outcome = await mcpDispatch(rpc, { signal: abortController.signal, sessionKey: `${keyOwner}:mcp` });
        if (outcome.status === 202) {
          res.writeHead(202, { 'cache-control': 'no-store' });
          res.end();
          return;
        }
        return sendJson(res, outcome.status, outcome.body);
      }

      // --- OpenAI-Compatible API (/v1/*) ---
      if (url.pathname.startsWith('/v1/')) {
        const keyOwner = authorizeBearer(req, { staticApiKeys: apiKeys, accounts, allowUnauthenticatedLocal });

        if (method === 'GET' && url.pathname === '/v1/models') {
          return sendJson(res, 200, listOpenAiModels());
        }

        if (method === 'POST' && (url.pathname === '/v1/chat/completions' || url.pathname === '/v1/responses')) {
          const isResponses = url.pathname === '/v1/responses';
          const { raw, parsed } = await readJsonBody(req, effectiveBodyLimit());
          const allowRemoteImages = Boolean(accounts.settings?.allowRemoteImages);
          const normalized = isResponses
            ? await normalizeResponsesRequest(parsed, { allowRemoteImages, remoteImageOptions })
            : await normalizeChatCompletionRequest(parsed, { allowRemoteImages, remoteImageOptions });

          const promptText = normalized.messages.map((m) => m.content).join('\n');
          if (Buffer.byteLength(promptText, 'utf8') > DEFAULT_MAX_TEXT_PROMPT_BYTES) {
            throw makeHttpError(413, 'PROMPT_SIZE_LIMIT', `Prompt text exceeded ${DEFAULT_MAX_TEXT_PROMPT_BYTES} bytes`);
          }

          const sessionHeader = req.headers['x-session-id'] ?? parsed.prompt_cache_key ?? null;
          const sessionKey = sessionHeader ? `${keyOwner}:${String(sessionHeader).slice(0, 128)}` : null;

          const abortController = new AbortController();
          req.on('close', () => {
            if (!res.writableEnded) abortController.abort();
          });

          // `X-Quick-Usage` is only sent where the answer is known when headers go out
          // (non-streaming responses). A stream only learns whether the upstream reported real
          // counts in its last chunk, so `estimated` there would contradict the body (R7-B, R10-C).
          const baseHeaders = {
            'X-Quick-Model': normalized.model,
            ...(normalized.tokenLimitIgnored ? { 'X-Quick-Token-Limit': 'not-enforced' } : {}),
            ...(normalized.ignoredParameters.length > 0
              ? { 'X-Quick-Ignored-Parameters': normalized.ignoredParameters.join(', ') }
              : {}),
          };
          const usageHeaders = (usage) => ({ 'X-Quick-Usage': hasRealUsage(usage) ? 'upstream' : 'estimated' });

          const id = isResponses ? buildResponseId() : buildCompletionId();
          const created = Math.floor(Date.now() / 1000);
          const mustBufferForValidation =
            normalized.toolPolicy?.enabled ||
            (normalized.structuredOutput && normalized.structuredOutput.type !== 'text') ||
            isResponses;

          // Direct incremental SSE for plain /v1/chat/completions
          if (normalized.stream && !mustBufferForValidation) {
            let headersSent = false;
            let roleSent = false;
            let closedWithTerminal = false;
            let upstreamUsage = null;
            let streamedText = '';
            const includeUsage = normalized.streamIncludeUsage === true;

            // Standard (non-`include_usage`) chunks stay byte-identical: no `usage` key at all.
            const chunk = (fields) =>
              buildSseChunk({
                id,
                created,
                model: normalized.model,
                ...(includeUsage ? { usage: null } : {}),
                ...fields,
              });

            // `stream_options.include_usage`: one extra chunk with an EMPTY `choices` array right
            // before `[DONE]`, carrying the totals for the whole turn.
            const writeUsageChunk = () => {
              if (!includeUsage) return;
              const resolved = resolveUsage({ usage: upstreamUsage, promptText, fallbackText: streamedText });
              res.write(buildSseUsageChunk({ id, created, model: normalized.model, usage: buildUsagePayload(resolved) }));
            };

            const ensureSseHeaders = () => {
              if (headersSent) return;
              headersSent = true;
              res.writeHead(200, {
                'content-type': 'text/event-stream; charset=utf-8',
                'cache-control': 'no-cache, no-transform',
                connection: 'keep-alive',
                ...baseHeaders,
              });
            };

            try {
              for await (const event of runGenerationEvents(normalized, {
                signal: abortController.signal,
                sessionKey,
                owner: keyOwner,
                rawBody: raw,
                endpoint: url.pathname,
              })) {
                if (event.type === 'usage') {
                  // Live Quick reports the real counts in `turn_usage`, before the terminal message.
                  upstreamUsage = event.usage ?? null;
                  continue;
                }
                ensureSseHeaders();
                if (!roleSent) {
                  roleSent = true;
                  res.write(chunk({ delta: { role: 'assistant' } }));
                }
                if (event.type === 'delta' && event.text) {
                  streamedText += event.text;
                  res.write(chunk({ delta: { content: event.text } }));
                } else if (event.type === 'done') {
                  closedWithTerminal = true;
                  res.write(chunk({ delta: {}, finishReason: 'stop' }));
                  writeUsageChunk();
                  res.write('data: [DONE]\n\n');
                } else if (event.type === 'incomplete') {
                  closedWithTerminal = true;
                  res.write(
                    chunk({
                      delta: {},
                      finishReason: 'stop',
                      incomplete: true,
                      incompleteReason: event.reason,
                    })
                  );
                  writeUsageChunk();
                  res.write('data: [DONE]\n\n');
                }
              }
              if (headersSent && !closedWithTerminal) {
                res.write(chunk({ delta: {}, finishReason: 'stop' }));
                writeUsageChunk();
                res.write('data: [DONE]\n\n');
              }
              if (headersSent) res.end();
              return;
            } catch (err) {
              if (!headersSent) {
                return sendJson(res, err.status ?? 502, formatOpenAiErrorBody(err), {
                  ...(err.code === 'GENERATION_FAILED' ? { 'X-Should-Retry': 'false' } : {}),
                });
              }
              if (!res.writableEnded) {
                res.write(
                  // An interrupted turn has no trustworthy usage, so `include_usage` gets no
                  // totals chunk here — the `incomplete` flag is the signal that matters.
                  chunk({
                    delta: {},
                    finishReason: 'stop',
                    incomplete: true,
                    incompleteReason: err.code ?? 'UPSTREAM_INTERRUPTED',
                  })
                );
                res.write('data: [DONE]\n\n');
                res.end();
              }
              return;
            }
          }

          // Buffered path (non-streaming JSON, tool validation, structured outputs, or /v1/responses)
          let rawText = '';
          let incomplete = false;
          let incompleteReason = null;
          let upstreamUsage = null;

          for await (const event of runGenerationEvents(normalized, {
            signal: abortController.signal,
            sessionKey,
            owner: keyOwner,
            rawBody: raw,
            endpoint: url.pathname,
          })) {
            if (event.type === 'delta' && event.text) {
              rawText += event.text;
            } else if (event.type === 'usage') {
              // The live Quick transport reports the real token counts in `turn_usage`.
              upstreamUsage = event.usage ?? null;
            } else if (event.type === 'incomplete') {
              incomplete = true;
              incompleteReason = event.reason;
            }
          }

          let finalText = rawText;
          let toolCalls = [];
          if (normalized.toolPolicy?.enabled) {
            const parsedTools = parseAndValidateToolOutput(rawText, normalized.toolPolicy);
            finalText = parsedTools.cleanText;
            toolCalls = parsedTools.toolCalls;
          } else if (normalized.structuredOutput && normalized.structuredOutput.type !== 'text') {
            finalText = validateStructuredOutputText(rawText, normalized.structuredOutput);
          }

          if (isResponses) {
            const respJson = buildResponsesJson({
              id,
              created,
              model: normalized.model,
              text: finalText,
              toolCalls,
              promptText,
              incomplete,
              incompleteReason,
              // Live Quick `turn_usage` → /v1/responses `usage` (falls back to the estimate).
              usage: upstreamUsage,
            });
            if (normalized.stream) {
              res.writeHead(200, {
                'content-type': 'text/event-stream; charset=utf-8',
                'cache-control': 'no-cache, no-transform',
                connection: 'keep-alive',
                ...baseHeaders,
              });
              emitResponsesSse(res, respJson);
              res.end();
              return;
            }
            return sendJson(res, 200, respJson, { ...baseHeaders, ...usageHeaders(upstreamUsage) });
          }

          if (normalized.stream) {
            const includeUsage = normalized.streamIncludeUsage === true;
            const chunk = (fields) =>
              buildSseChunk({
                id,
                created,
                model: normalized.model,
                ...(includeUsage ? { usage: null } : {}),
                ...fields,
              });
            res.writeHead(200, {
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache, no-transform',
              connection: 'keep-alive',
              ...baseHeaders,
            });
            res.write(chunk({ delta: { role: 'assistant' } }));
            if (finalText) {
              res.write(chunk({ delta: { content: finalText } }));
            }
            if (toolCalls.length > 0) {
              res.write(
                chunk({
                  delta: {
                    tool_calls: toolCalls.map((tc, index) => ({
                      index,
                      id: tc.id,
                      type: 'function',
                      function: tc.function,
                    })),
                  },
                })
              );
            }
            res.write(
              chunk({
                delta: {},
                finishReason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
                incomplete,
                incompleteReason,
              })
            );
            // Buffered streaming (tools / structured output) only knows the totals at the very end,
            // so `include_usage` appends the same terminal chunk as the direct SSE path.
            if (includeUsage) {
              const resolved = resolveUsage({ usage: upstreamUsage, promptText, fallbackText: finalText });
              res.write(buildSseUsageChunk({ id, created, model: normalized.model, usage: buildUsagePayload(resolved) }));
            }
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          return sendJson(
            res,
            200,
            buildChatCompletionJson({
              id,
              created,
              model: normalized.model,
              text: finalText,
              toolCalls,
              promptText,
              incomplete,
              incompleteReason,
              usage: upstreamUsage,
            }),
            // Header must agree with the body: only claim `upstream` when the mapper really used it.
            { ...baseHeaders, ...usageHeaders(upstreamUsage) }
          );
        }

        return sendJson(
          res,
          404,
          formatOpenAiErrorBody(makeHttpError(404, 'UNSUPPORTED_ENDPOINT', `Unsupported endpoint: ${method} ${url.pathname}`))
        );
      }

      return sendJson(
        res,
        404,
        formatOpenAiErrorBody(makeHttpError(404, 'NOT_FOUND', `Not found: ${method} ${url.pathname}`))
      );
    } catch (err) {
      if (!res.headersSent) {
        const errorBody = formatOpenAiErrorBody(err);
        if (Number.isFinite(err.retryAfterMs)) {
          errorBody.error.retryAfterMs = err.retryAfterMs;
          if (err.budget) errorBody.error.budget = err.budget;
          if (Number.isFinite(err.used)) errorBody.error.used = err.used;
          if (Number.isFinite(err.limit)) errorBody.error.limit = err.limit;
        }
        return sendJson(res, err.status ?? 500, errorBody, {
          ...(err.code === 'GENERATION_FAILED' ? { 'X-Should-Retry': 'false' } : {}),
          ...(Number.isFinite(err.retryAfterMs)
            ? { 'retry-after': String(Math.max(1, Math.ceil(err.retryAfterMs / 1000))) }
            : {}),
        });
      }
      if (!res.writableEnded) res.end();
    }
  });

  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

/**
 * Pull every sealed browser session into RAM for the live transport (cookie + wsUrl).
 * Expired entries are skipped: `isAccountEligible` already excludes `reauth_required` accounts,
 * and the per-request refresh path re-hydrates + marks the account when a turn hits an expired token.
 */
export async function hydrateStoredSessions({ sessionVault, accounts }) {
  if (!sessionVault) return { cookieHeader: null, wsUrl: null, hydrated: 0 };
  let cookieHeader = null;
  let wsUrl = null;
  let hydrated = 0;
  for (const record of accounts.listAccounts()) {
    try {
      const entry = await sessionVault.hydrate(record.accountId);
      if (!entry?.cookieHeader) continue;

      // Decide BEFORE touching RAM. A restored session only clears a stale `reauth_required` marker
      // when the vault entry is newer than the failure; otherwise a 302 followed by a restart
      // resurrected the dead session (the vault still holds the rejected copy, so "vault has a
      // wsUrl" is not proof of validity — review R20-A).
      const failedAt = Number(record.credentials?.lastAuthErrorAt ?? 0);
      const vaultUpdatedAt = Number(entry?.wsUpdatedAt ?? entry?.updatedAt ?? 0);
      const vaultIsNewer = vaultUpdatedAt > failedAt;
      if (record.authState === 'reauth_required' && !vaultIsNewer) {
        // Keep the sealed copy dormant: no RAM hydration, so routing stays closed and the UI says
        // "session expired — re-authenticate" instead of "no session".
        continue;
      }

      hydrated += 1;
      record.credentials.cookieHeader = entry.cookieHeader;
      if (entry.csrfToken) record.credentials.csrfToken = entry.csrfToken;
      if (entry.wsUrl) record.credentials.wsUrl = entry.wsUrl;
      record.credentials.cookieSession = true;
      // §34.9 (A): carry the vault's expiry into RAM. Deliberately NOT a decision here — the account is
      // still hydrated and stays `signed_in`; the per-request predicate decides whether to route to it.
      // Two reviews killed the earlier version of this idea (flip `authState` at boot): metadata must
      // never be able to lock a live account, and a boot-only check misses the 12 h crossing.
      //
      // `Number(null)` and `Number('')` are BOTH `0` and `Number.isFinite(0)` is true — an old vault
      // entry with no expiry would have been stored as the epoch, i.e. "expired since 1970". Caught in
      // review §34.12; the predicate already refuses `<= 0`, but a number that means "unknown" must not
      // travel as a number at all.
      record.credentials.sessionExpiresAt = toSessionEpoch(entry.sessionExpiresAt, { accountId: record.accountId });
      if (record.authState === 'reauth_required') {
        record.authState = 'signed_in';
        record.credentials.lastAuthErrorCode = null;
        record.credentials.lastAuthErrorAt = undefined;
      }
      cookieHeader ??= entry.cookieHeader;
      wsUrl ??= entry.wsUrl ?? null;
    } catch {
      // expired or missing: routing already excludes reauth_required accounts
    }
  }
  return { cookieHeader, wsUrl, hydrated };
}

/**
 * Optional single-account bootstrap from the environment (docs/HANDOFF.md §6). Both values must be
 * present; they are only applied to accounts that have no sealed session of their own.
 */
export function readEnvSession(env = process.env) {
  const cookieHeader = (env.QUICK_COOKIE ?? '').trim() || null;
  const wsUrl = (env.QUICK_WS_URL ?? '').trim() || null;
  const csrfToken = (env.QUICK_CSRF_TOKEN ?? '').trim() || null;
  if (!cookieHeader && !wsUrl) return { cookieHeader: null, wsUrl: null, csrfToken: null };
  return { cookieHeader, wsUrl, csrfToken };
}

/**
 * Model attribution policy for the live socket.
 *
 * `turn_usage.resolved_model_id` is an AWS model id, so comparing it to a canonical gateway id
 * always fails. `QUICK_MODEL_MAP` (JSON object, AWS id → canonical id) makes strict attribution
 * usable, and `QUICK_MODEL_STRICT=1` turns the silent-downgrade check back on. Without a map the
 * relay records the truth (`overview.transport.modelAttribution = 'relaxed'`) instead of pretending.
 */
/**
 * `QUICK_WS_HEADERS` = JSON object of extra handshake headers found by `phase0:ws-audit`
 * (e.g. `{"x-amz-user-agent":"aws-sdk-js/3.700.0"}`). Invalid JSON fails fast at boot.
 */
export function parseWsHeadersEnv(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('QUICK_WS_HEADERS must be a JSON object of header name → value');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('QUICK_WS_HEADERS must be a JSON object of header name → value');
  }
  return parsed;
}

export function readModelAttributionEnv(env = process.env) {
  let map = null;
  const rawMap = (env.QUICK_MODEL_MAP ?? '').trim();
  if (rawMap) {
    try {
      const parsed = JSON.parse(rawMap);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        map = Object.fromEntries(
          Object.entries(parsed)
            .filter(([from, to]) => typeof from === 'string' && typeof to === 'string' && from && to)
            .slice(0, 64)
        );
      }
    } catch {
      throw new Error('QUICK_MODEL_MAP must be a JSON object mapping AWS model ids to canonical ids');
    }
  }
  const strictFlag = String(env.QUICK_MODEL_STRICT ?? '').trim().toLowerCase();
  const strict = strictFlag === '1' || strictFlag === 'true' || strictFlag === 'strict';
  return { map, strict };
}

/**
 * `QUICK_AGENT_MODE_MAP` — operator escape for the model → `agent_mode` mapping (§27.4).
 *
 * Shape: `{"quick-pro":"smart"}` (canonical model id → one of fast/balanced/smart). Values outside
 * `AGENT_MODES` are DROPPED here, not passed through: the wire field is a private enum and an
 * unknown string would be ignored by the server, i.e. the operator would think they changed
 * something and nothing would change. Same failure shape as the R33/R38 regex lessons.
 */
export function readAgentModeMap(env = process.env) {
  const raw = String(env.QUICK_AGENT_MODE_MAP ?? '').trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('QUICK_AGENT_MODE_MAP must be a JSON object mapping canonical model ids to fast|balanced|smart');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('QUICK_AGENT_MODE_MAP must be a JSON object mapping canonical model ids to fast|balanced|smart');
  }
  const map = {};
  for (const [model, mode] of Object.entries(parsed)) {
    if (typeof model !== 'string' || !model) continue;
    if (typeof mode !== 'string' || !AGENT_MODES.includes(mode)) {
      console.warn(`[quick-app2api] QUICK_AGENT_MODE_MAP ignored ${model}=${JSON.stringify(mode)}: `
        + `agent_mode must be one of ${AGENT_MODES.join('|')}`);
      continue;
    }
    map[model] = mode;
  }
  return Object.keys(map).length > 0 ? map : null;
}

/**
 * Review R32 / Neon P1-1: `QUICK_MODEL_STRICT=1` without a map is a dead configuration.
 *
 * AWS reports `turn_usage.resolved_model_id` as an AWS model id (`us.anthropic.claude-opus-5-5`), which
 * can never equal a canonical gateway id, so strict attribution rejects **every** real turn with
 * `502 MODEL_DOWNGRADE_REJECTED`. Measured on the live transport. Discovering that from a 502 on a
 * client request is too late and looks like an upstream outage.
 *
 * Fail at boot instead, with the fix in the message. There is deliberately no escape hatch env: the
 * only way to express "strict but no mapping" is to write the identity mapping into `QUICK_MODEL_MAP`,
 * which makes the intent explicit instead of adding a second flag that legitimises a broken state
 * (Neon: "adding a junk env to legalise a dead state is noise").
 */
export function assertModelAttributionUsable({ map, strict } = {}, { transportMode = null } = {}) {
  if (!strict) return;
  // HTTP profiles keep the strict check against their own wire format (no AWS id involved), so only
  // the live Quick socket is affected by the missing map (see requireModelAttribution below).
  if (transportMode && transportMode !== 'quick-live') return;
  if (map && Object.keys(map).length > 0) return;
  throw new Error(
    'QUICK_MODEL_STRICT is enabled but QUICK_MODEL_MAP is empty: AWS reports its own model ids '
    + '(e.g. `us.anthropic.claude-opus-5-5`), so every live turn would be rejected with '
    + 'MODEL_DOWNGRADE_REJECTED. Either remove QUICK_MODEL_STRICT or set the mapping, e.g. '
    + 'QUICK_MODEL_MAP=\'{"us.anthropic.claude-opus-5-5":"quick-standard"}\'.'
  );
}

/**
 * Cheap log safety valve (review R26): the gateway is usually started with `>> gateway.stdout.log`,
 * and nothing rotates it. Truncate at startup when it grew past 5 MB — one line, no rotation scheme.
 */
function truncateOversizedLogs(dataDir, { maxBytes = 5 * 1024 * 1024 } = {}) {
  if (!dataDir) return;
  for (const name of ['gateway.stdout.log', 'gateway.stderr.log', 'keeper.stdout.log', 'keeper.stderr.log']) {
    const file = path.join(dataDir, name);
    try {
      const stat = fs.statSync(file);
      if (stat.size > maxBytes) {
        fs.writeFileSync(file, `[truncated by gateway startup at ${new Date().toISOString()} — previous size ${stat.size} bytes]\n`);
      }
    } catch {
      /* absent or unreadable: nothing to do */
    }
  }
}

export async function startCliServer() {
  loadLocalEnvFile();

  const host = process.env.GATEWAY_HOST || '127.0.0.1';
  const port = Number(process.env.GATEWAY_PORT || 18990);
  const defaultDataDir = path.join(os.homedir(), '.quick-app2api');
  const dataDir = process.env.GATEWAY_DATA_DIR === 'none'
    ? null
    : (process.env.GATEWAY_DATA_DIR || defaultDataDir);
  const allowRemote = process.env.GATEWAY_ALLOW_REMOTE === '1';
  const adminPassword = process.env.GATEWAY_ADMIN_PASSWORD ?? '';
  const publicOrigin = process.env.GATEWAY_PUBLIC_ORIGIN || null;
  const apiKeys = process.env.GATEWAY_API_KEY ? [process.env.GATEWAY_API_KEY] : [];
  const allowUnauthenticatedLocal = process.env.ALLOW_UNAUTHENTICATED_LOCAL === '1' && isLoopbackHost(host);

  const adminSecurity = new AdminSecurity({ adminPassword, allowRemote, publicOrigin });
  const synthetic = createSyntheticQuickSuite();
  const oauthProfile = loadOAuthProfile();
  const sessionVault = dataDir ? new SessionVault({ dataDir }) : null;
  const authFlow = oauthProfile
    ? createOAuthAuthFlow({ profile: oauthProfile, fallback: synthetic.authFlow })
    : sessionVault
      ? createCookieAuthFlow({ vault: sessionVault, fallback: synthetic.authFlow })
      : synthetic.authFlow;

  // A captured protocol profile switches the gateway from the offline synthetic adapter
  // to the live upstream. Absent profile => synthetic (fully offline, zero network).
  let protocolProfile = null;
  let protocolProfileError = null;
  try {
    protocolProfile = loadProtocolProfile();
  } catch (err) {
    protocolProfileError = err;
  }
  if (protocolProfileError) {
    throw new Error(`Protocol profile rejected: ${protocolProfileError.code} — ${protocolProfileError.message}`);
  }

  truncateOversizedLogs(dataDir);
  const stateStore = dataDir ? new StateStore({ dataDir, hardenWinAcl: true }) : null;
  const accounts = new AccountManager({ stateStore, authFlow, sessionVault });
  if (stateStore) {
    await accounts.load();
  }
  // Prune vault entries whose account no longer exists: mirrors the credentials pruning in
  // StateStore.load(). Guarded twice (review R26-A): only when state.json loaded cleanly, and only
  // before the HTTP server is listening, so no session import can be in flight.
  if (sessionVault && stateStore) {
    try {
      const liveIds = new Set(accounts.listAccounts().map((r) => r.accountId));
      const storedIds = await sessionVault.stats().then((s) => s.accountIds ?? []);
      const orphans = storedIds.filter((id) => !liveIds.has(id));
      for (const id of orphans) await sessionVault.remove(id).catch(() => {});
      if (orphans.length > 0) {
        console.log(`[quick-app2api] pruned ${orphans.length} orphaned session vault entr${orphans.length === 1 ? 'y' : 'ies'}`);
      }
    } catch (err) {
      console.warn(`[quick-app2api] vault orphan pruning skipped: ${err.message}`);
    }
  }

  const hydrated = await hydrateStoredSessions({ sessionVault, accounts });
  // Seed the offline demo account ONLY for an ephemeral run (no persisted state dir). With a real
  // state dir the operator's account list stays exactly what they created — no dummy accounts that
  // would otherwise be written to state.json and resurface on every boot.
  if (accounts.listAccounts().length === 0 && !stateStore) {
    await accounts.addAccount('synthetic-acc-1', {
      label: 'Synthetic Account 1',
      credentials: { accessToken: 'synthetic-token-1' },
    });
  }

  // Transport selection happens *after* hydration: whether a live socket can serve a turn depends
  // on the sealed cookie + wsUrl, not on a build-time flag (HANDOFF §6 / §11.4).
  const envSession = readEnvSession(process.env);
  // §27.4: model → `agent_mode` (validated against the measured enum before it reaches the codec).
  const agentModeMap = readAgentModeMap(process.env);
  const transport = selectTransport({
    protocolProfile,
    cookieHeader: hydrated.cookieHeader ?? envSession.cookieHeader,
    wsUrl: hydrated.wsUrl ?? envSession.wsUrl,
    quickLiveEnv: process.env.QUICK_LIVE,
    agentModeMap,
    createSynthetic: () => synthetic,
    fetchImpl: fetch,
    quickLiveFetchOptions: {
      // Loopback ws:// is a test-server affordance only and must be opted into explicitly.
      allowInsecureLoopback: process.env.QUICK_LIVE_ALLOW_LOOPBACK === '1',
      csrfToken: envSession.csrfToken,
      // Two handshake headers are best-effort guesses; let the operator paste the browser's real
      // values when AWS answers 500/403 instead of a clean upgrade.
      ...(process.env.QUICK_TARGET ? { target: process.env.QUICK_TARGET } : {}),
      ...(process.env.QUICK_CLIENT_VERSION ? { clientVersion: process.env.QUICK_CLIENT_VERSION } : {}),
      // Headers the browser sends but we do not — get them with `npm run phase0:ws-audit`.
      ...(process.env.QUICK_WS_HEADERS ? { extraHeaders: parseWsHeadersEnv(process.env.QUICK_WS_HEADERS) } : {}),
    },
  });
  if (!hydrated.cookieHeader && envSession.cookieHeader) {
    const envWsUrl = envSession.wsUrl;
    for (const record of accounts.listAccounts()) {
      if (record.credentials.cookieSession || record.credentials.cookieHeader) continue;
      record.credentials.cookieHeader = envSession.cookieHeader;
      if (envSession.csrfToken) record.credentials.csrfToken = envSession.csrfToken;
      if (envWsUrl) record.credentials.wsUrl = envWsUrl;
      // §34.12: `QUICK_COOKIE` carries no expiry attributes, so this session's death time is genuinely
      // unknown — and an unknown expiry means "never skip", which is the safe direction. What must NOT
      // happen is inheriting a number that described a different cookie.
      record.credentials.sessionExpiresAt = null;
    }
  }

  if (transport.mode === 'quick-live') {
    for (const record of accounts.listAccounts()) {
      // Routing must know that a session-less account cannot serve a turn (state.isAccountEligible).
      record.credentials.liveRequired = true;
      // One socket per turn shares one `workingSessionId`: parallel turns on the same account would
      // interleave two conversations on one server-side session, so serialize per account.
      // Runtime override (never persisted) so the operator's stored config stays untouched.
      record.runtime.maxConcurrencyOverride = 1;
    }
  }

  const hasAnyKeys = apiKeys.length > 0 || accounts.listActiveApiKeys().length > 0;
  if (!hasAnyKeys && !allowUnauthenticatedLocal && !dataDir) {
    throw new Error(
      'Refusing to start without GATEWAY_API_KEY or persisted state dir (fail-closed). Set GATEWAY_API_KEY, GATEWAY_DATA_DIR, or ALLOW_UNAUTHENTICATED_LOCAL=1 on loopback.'
    );
  }

  const pool = new AccountPool({ accounts, maxConcurrent: accounts.settings.maxConcurrent });
  const quickModelAttribution = readModelAttributionEnv(process.env);
  // Fail BEFORE the HTTP server binds: a strict-without-map gateway answers 502 to every real turn,
  // and finding that out from a client request looks like an upstream outage (review R32 / Neon P1-1).
  assertModelAttributionUsable(quickModelAttribution, { transportMode: transport.mode });
  const requestJournal = new RequestJournal({ capacity: Number(process.env.QUICK_JOURNAL_CAPACITY ?? 200) });
  // Session-TTL evidence (review R32 / Neon P1-3): append-only JSONL in the data dir so samples survive
  // the startup log truncation. Lives next to the vault, never inside it (it holds no secrets).
  //
  // §25.7 (V5): switched OFF by default. The file can only ever report `usableSamples: 0`, because
  // `lastSuccessAt` is an in-memory Map that resets on every restart ⇒ `blindGapMin` is always null and
  // every row is filtered out. Writing rows nobody can read just grows the disk; the existing file is
  // kept as historical evidence. Re-enable with `QUICK_TTL_JOURNAL=1` when the proactive-refresh round
  // (#3/#4/#5) starts and the sampling is fixed.
  const ttlJournalOptions = readTtlJournalOptions(process.env);
  const ttlJournal = createTtlJournal({ dataDir, ...ttlJournalOptions });
  if (!ttlJournalOptions.enabled && dataDir) {
    // Not silent (Neon review R40b): whoever investigates a session failure must be able to see that
    // the journal is off, and how to turn it back on, without reading this file.
    console.log(`[quick-app2api] TTL journal writes disabled — ${ttlJournalOptions.disabledReason}`);
  }
  // The gateway only *talks* to the keeper sidecar (Bearer token, loopback); it never spawns Chrome.
  // In an ephemeral run (`GATEWAY_DATA_DIR=none`) there is no token file, so only QUICK_KEEPER_TOKEN counts.
  const keeperEndpointFactory = () => readKeeperEndpoint({
    env: process.env,
    dataDir: dataDir ?? path.join(os.tmpdir(), 'quick-app2api-no-state'),
  });
  {
    const probe = keeperEndpointFactory();
    if (probe.error) console.warn(`[quick-app2api] session keeper disabled: ${probe.error.message}`);
    else if (!probe.configured) console.log('[quick-app2api] session keeper: run `npm run keeper:init` to enable it');
  }
  const provider = new QuickProvider({
    pool,
    codec: transport.codec,
    conversationApi: transport.conversationApi,
    fetchImpl: transport.fetchImpl,
    // The live Quick protocol reports `turn_usage.resolved_model_id`, which is an AWS model id and
    // not a canonical gateway id, so strict attribution would reject every real turn. HTTP profiles
    // keep the strict check (fail-closed on a silent model downgrade).
    requireModelAttribution: transport.mode === 'quick-live' ? quickModelAttribution.strict : true,
    modelMap: quickModelAttribution.map,
    journal: requestJournal,
    ttlJournal,
  });

  const server = createGatewayServer({
    provider,
    pool,
    apiKeys,
    allowUnauthenticatedLocal,
    adminSecurity,
    oauthProfile,
    protocolProfile,
    upstreamMode: transport.upstreamMode,
    transport: describeTransport(transport, { protocolProfile }),
    sessionVault,
    requestJournal,
    keeperEndpoint: keeperEndpointFactory,
    ttlJournal,
  });

  await new Promise((resolve, reject) => {
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        reject(new Error(`Port ${port} on ${host} is already in use. Stop the existing process or set GATEWAY_PORT.`));
        return;
      }
      reject(err);
    });
    server.listen(port, host, () => {
      console.log(`[quick-app2api] gateway listening on http://${host}:${port}`);
      console.log(`[quick-app2api] admin console: http://${host}:${port}/admin/`);
      if (dataDir) console.log(`[quick-app2api] state dir: ${dataDir}`);
      if (!hasAnyKeys && !allowUnauthenticatedLocal) {
        console.log('[quick-app2api] /v1/* and /mcp are fail-closed until you create a key in Admin Console or set GATEWAY_API_KEY.');
      }
      resolve();
    });
  });

  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startCliServer().catch((err) => {
    console.error(`[quick-app2api] failed to start: ${err.message}`);
    process.exitCode = 1;
  });
}

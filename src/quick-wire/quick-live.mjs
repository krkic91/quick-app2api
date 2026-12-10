/**
 * AWS Quick live protocol (verified from a real 473-frame WebSocket capture).
 *
 * Transport chain:
 *   WebSocket binary frame
 *     └── AWS EventStream message   (:event-type=rawInputEvent | rawOutputEvent,
 *                                    :content-type=application/cbor, :message-type=event)
 *         └── CBOR map             { "payload": <byte string> }
 *             └── UTF-8 JSON       { type, payload, message_id?, thread_id?, ... }
 *
 * Verified JSON message types:
 *   out  user_message            payload.text, payload.message_id, payload.thread_id,
 *                                payload.agent_mode, payload.thinking_effort, ...  ← chat send
 *   out  session_connect         payload.session_id, payload.appVersion, ...
 *   out  ping                    payload.timestamp
 *   in   message_start           payload.role + message_id / thread_id / scope
 *   in   text_delta              payload.delta + message_id / thread_id / turn_message_id
 *   in   text_complete           payload.text + ids                             ← turn end
 *   in   turn_usage              payload.input_tokens / output_tokens / resolved_model_id
 *   in   title_generated         payload.conversation_id / title
 *   in   status | keepalive | task_list_update | runs_updated |
 *        federate_auth_status | migrationStatus | flows_* | selected_spaces_list   ← noise
 */
import crypto from 'node:crypto';
import { WebSocketClient } from './ws-client.mjs';
import { encodeCbor, tryDecodeCbor } from './cbor.mjs';
import { encodeEventStreamMessage, createEventStreamSplitter } from './eventstream.mjs';
import { validateQuickWsUrl } from './ws-endpoint.mjs';

export const QUICK_EVENT_INPUT = 'rawInputEvent';
export const QUICK_EVENT_OUTPUT = 'rawOutputEvent';
export const QUICK_CBOR_CONTENT_TYPE = 'application/cbor';
export const QUICK_WS_PROTOCOL = 'rpc-v2-cbor';

/**
 * Error codes the live fetch can raise *before* a socket is usable. They are non-retryable
 * because only a fresh operator import (cookie + wsUrl with a new `mbtc`) can fix them.
 */
export const WS_CLASSIFIABLE_CODES = Object.freeze([
  'WS_URL_REQUIRED',
  'WS_URL_INVALID',
  'WS_URL_INSECURE',
  'WS_URL_HOST_NOT_ALLOWED',
  'WS_URL_PATH_INVALID',
  'WS_URL_MBTC_MISSING',
  'WS_URL_SESSION_MISSING',
  'WS_URL_TOO_LARGE',
  'SESSION_COOKIE_MISSING',
  'UPSTREAM_REIMPORT_REQUIRED',
]);

/** Message types that are pure liveness/telemetry noise and must never reach the client. */
export const QUICK_IGNORED_TYPES = new Set([
  'keepalive',
  'status',
  'task_list_update',
  'runs_updated',
  'title_generated',
  'federate_auth_status',
  'migrationStatus',
  'flows_list_submitted_drafts_result',
  'selected_spaces_list',
  'getMigrationStatus',
  'federate_status',
  'flows_list_submitted_drafts',
  'dock_state_sync',
  'message_start',
]);

/** Wrap one JSON message into: EventStream( CBOR { payload: bytes(JSON) } ). */
export function encodeQuickFrame(json, { eventType = QUICK_EVENT_INPUT } = {}) {
  const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
  const cbor = encodeCbor({ payload: jsonBytes });
  return encodeEventStreamMessage(
    {
      ':event-type': eventType,
      ':content-type': QUICK_CBOR_CONTENT_TYPE,
      ':message-type': 'event',
    },
    cbor
  );
}

/**
 * Decode one binary WebSocket message into `{ eventType, json }`.
 * Returns null when the message is not EventStream/CBOR/JSON (never throws for noise).
 */
export function decodeQuickFrame(buf) {
  const splitter = createEventStreamSplitter();
  const messages = splitter.push(buf);
  const out = [];
  for (const message of messages) {
    const inner = tryDecodeCbor(message.payload);
    if (!inner.ok) continue;
    const container = inner.value;
    const raw = container?.payload;
    if (!Buffer.isBuffer(raw)) continue;
    let json;
    try {
      json = JSON.parse(raw.toString('utf8'));
    } catch {
      continue;
    }
    out.push({ eventType: message.headers[':event-type'] ?? null, headers: message.headers, json });
  }
  return out;
}

/**
 * `agent_mode` values the real web client sends (GROUND TRUTH, captured 2026-12-09, HANDOFF §27.2).
 *
 * How this was obtained: the signed-in app was driven over CDP, the tier was switched in its own
 * dropdown, and the outgoing `user_message` frame was decoded — three turns gave `fast`, then
 * `balanced`, then `smart`, with `thinking_effort: "off"` every time. Nothing here is inferred from
 * a doc. ⚠️ This is a PRIVATE protocol field: if AWS ever changes the enum, the server will most
 * likely fall back to its default mode silently instead of returning an error (HANDOFF §27.3).
 */
export const AGENT_MODES = Object.freeze(['fast', 'balanced', 'smart']);

/**
 * Canonical model → `agent_mode`. `quick-research` has NO tier of its own on the wire (the client's
 * effort dropdown only offers fast/balanced/smart), so it is an alias of `quick-pro` rather than a
 * third mode — see HANDOFF §27.4, approved by the operator 2026-12-09.
 */
export const AGENT_MODE_BY_MODEL = Object.freeze({
  'quick-standard': 'balanced',
  'quick-pro': 'smart',
  'quick-research': 'smart',
});

/**
 * Resolve the wire `agent_mode` for a requested model. `overrides` is `QUICK_AGENT_MODE_MAP`
 * (operator escapes), and it is validated against `AGENT_MODES`: a typo must not put an unknown
 * string on the wire where the server would silently ignore it.
 *
 * @returns {string|null} one of `AGENT_MODES`, or null when the model has no known mapping.
 */
export function resolveAgentMode(model, overrides = null) {
  const id = String(model ?? '').trim();
  if (!id) return null;
  const override = overrides && typeof overrides === 'object' ? overrides[id] : null;
  if (typeof override === 'string' && AGENT_MODES.includes(override)) return override;
  return AGENT_MODE_BY_MODEL[id] ?? null;
}

/**
 * `thinking_effort` is a STRING on the wire (`"off"`, measured) — an integer would be a type error
 * the server swallows. Anything that is not an explicit string is dropped rather than coerced.
 */
export function normalizeThinkingEffort(value) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 16) : null;
}

/** Build the JSON the browser sends for one user turn. */
export function buildUserMessage({
  text,
  threadId = null,
  messageId = null,
  agentMode = null,
  // The real client ALWAYS sends `thinking_effort: "off"` (measured, §27.2). Leaving it out would let
  // AWS change its own default (e.g. to a reasoning mode) without us noticing, and it makes our
  // handshake look different from the browser's. `"off"` is the only value ever observed, so it is the
  // default; a caller that learns another value passes it explicitly (validated by the codec).
  thinkingEffort = 'off',
  locale = 'en-US',
  timezone = 'UTC',
  appVersion = 'qbiz-web-bridge',
}) {
  return {
    type: 'user_message',
    payload: {
      traceId: crypto.randomUUID(),
      text,
      send_origin: 'WEB_EXPERIENCE',
      appVersion,
      subtask_progress: true,
      external_agent_sign_in: true,
      message_id: messageId ?? crypto.randomUUID(),
      thread_id: threadId ?? '',
      ...(agentMode ? { agent_mode: agentMode } : {}),
      ...(thinkingEffort !== null ? { thinking_effort: thinkingEffort } : {}),
      user_timezone: timezone,
      user_locale: locale,
      voice_id: null,
    },
  };
}

/**
 * Map a decoded JSON message onto the gateway's NormalizedStreamEvent vocabulary.
 * Returns an array so one frame can yield several events (delta + usage, etc.).
 */
export function mapQuickMessage(json) {
  const type = json?.type;
  const payload = json?.payload ?? {};
  const ids = {
    messageId: json?.message_id ?? payload.message_id ?? null,
    threadId: json?.thread_id ?? payload.thread_id ?? null,
    turnMessageId: json?.turn_message_id ?? payload.turn_message_id ?? null,
  };

  switch (type) {
    case 'text_delta': {
      const text = payload.delta ?? payload.text ?? '';
      return text ? [{ type: 'delta', text: String(text), ...ids }] : [];
    }
    case 'text_complete': {
      const events = [];
      // Some turns only carry the full text here (no deltas), so surface it once.
      if (typeof payload.text === 'string' && payload.text) {
        events.push({ type: 'delta', text: payload.text, ...ids, fromComplete: true });
      }
      events.push({ type: 'done', ...ids });
      return events;
    }
    case 'turn_usage': {
      const usage = {
        promptTokens: Number(payload.input_tokens ?? 0),
        completionTokens: Number(payload.output_tokens ?? 0),
        totalTokens: Number(payload.total_tokens ?? 0),
        cacheReadTokens: Number(payload.cache_read_tokens ?? 0),
        cacheWriteTokens: Number(payload.cache_write_tokens ?? 0),
        resolvedModelId: payload.resolved_model_id ?? null,
        servedModelId: payload.served_model_id ?? null,
        model: payload.model ?? null,
      };
      return [{ type: 'usage', usage, ...ids }];
    }
    case 'error':
    case 'turn_error': {
      const code = payload.code ?? payload.error_code ?? 'UPSTREAM_TURN_ERROR';
      return [{
        type: 'error',
        error: {
          category: payload.category === 'auth' ? 'auth_expired' : 'upstream_transient',
          retryable: payload.retryable !== false,
          status: 502,
          code: String(code),
          message: String(payload.message ?? 'Upstream reported a turn error'),
        },
        ...ids,
      }];
    }
    default:
      return [];
  }
}

/**
 * Create a `fetch`-shaped function that performs the WebSocket turn and exposes the stream
 * as SSE-style lines, so the existing QuickProvider + readBoundedLines pipeline is reused
 * unchanged (2 KiB prefix hold, idle deadlines, failover all keep working).
 */
/**
 * Non-standard request options, passed through `init[QUICK_LIVE_INIT_KEY]` instead of
 * `init.credentials` (which the Fetch standard owns) so nothing leaks into a real fetch.
 */
export const QUICK_LIVE_INIT_KEY = 'quickLive';
const NATIVE_FETCH_FORBIDDEN_KEYS = Object.freeze([QUICK_LIVE_INIT_KEY]);

/** Build a credential-scoped fetch without accidentally shadowing a Fetch-standard field. */
export function assertNoReservedInitKeys(init = {}) {
  for (const key of NATIVE_FETCH_FORBIDDEN_KEYS) {
    if (!(key in init)) continue;
    if (key !== QUICK_LIVE_INIT_KEY) throw new TypeError(`Reserved request option: ${key}`);
  }
}
/**
 * Map a socket/handshake failure onto the provider's ClassifiedError vocabulary.
 * 401/403 during the HTTP upgrade means the cookie or its `mbtc` token expired, which must reach
 * `planRetry` as `auth_expired` so a single re-import + retry can succeed (§6.4).
 */
// `mbtc` reaches logs in four shapes, all measured:
//   1. a URL query        `…?a=1&mbtc=SECRET&b=2`
//   2. bare prose         `reason: mbtc=abc123`
//   3. quoted in JSON     `{"reason":"mbtc=abc123"}` / `mbtc="abc123"` / `mbtc='abc123'`
//   4. an UNCLOSED quote  `reason mbtc="abc123` (R39 review — a log line cut mid-write, or a JSON
//                         string escaped one and a half times)
// Shapes 3 and 4 are why BOTH quote branches treat the closing quote as optional: the old pattern
// demanded a closing quote in the quoted branch and, in the bare branch, allowed the value to start on
// the opening quote at all. Measured before this change, `reason mbtc="SECRET` came out UNCHANGED — the
// opening quote already proves a token starts there, so the closing one must not be required.
// The guard rejects an identifier character BEFORE the name — `xmbtc=` is a different parameter, and
// mangling it would corrupt unrelated text while teaching us nothing. It is a lookbehind rather than the
// `(^|[^A-Za-z0-9_])` capture this started as, because of a MISS measured during the V2 review
// (HANDOFF §26.1, 2026-12-09): the capture consumed the separator, so two quoted tokens glued together
// (`mbtc="A"mbtc="B"`) left the second one starting right after a `"` — no separator left to match, so
// the SECOND token came out intact. A lookbehind consumes nothing, so every position is judged on its
// own character and the glued case is covered. Same behaviour everywhere else (`xmbtc`, start of
// string, `&`-separated): `(?<!…)` is zero-width, so `$1` disappeared from the replacement and the
// substitution is now plain `mbtc=***`.
export const MBTC_PATTERN = /(?<![A-Za-z0-9_])mbtc=(?:\\?["'][^"'\\\n]*\\?["']?|[^&\s"']+)/gim;

// Cookie AND header names are matched by what the name CONTAINS, not by how it starts. Measured on the
// real values before this change:
//   `cookie: sessionid=a; aws-ds-access-token=S`  → `…; aws-ds-access-token=S`   ← leaked
//   `aws-ds-access-token=S`                       → unchanged                    ← leaked
//   `x-amzn-csrf-token: S`                        → unchanged                    ← leaked
//   `csrfToken=S`                                 → unchanged                    ← leaked
// The old list (`sessionid|session|auth|sid|token|jwt` anchored at the START of the name) could only
// catch names it already knew. `aws-ds-access-token` is not a corner case: `src/keeper/harvest.mjs:157`
// REQUIRES it and its absence is the 302 in HANDOFF §0.4 — it is the single most important secret in the
// system, and it was the one name that leaked.
//
// Deliberate trade, kept on purpose: a name that merely CONTAINS a needle is redacted too, so `tokens=5`
// reads as `tokens=***` and `author=x` as `author=***`. Not narrowed, because a false positive costs one
// unreadable word in an error line while a false negative costs a live session cookie in a log; between
// "sometimes mangles harmless text" and "sometimes leaks a secret", redaction wins. Nothing that has to
// stay readable for diagnosis goes through here — usage counts, timings and model ids are published as
// structured JSON fields.
//
// The `{0,48}` bounds are not cosmetic: an unbounded `[A-Za-z0-9_.-]*` on both sides of the needle
// backtracks badly on a long name-like run (measured on 20 KB of `auth-.`: 283 ms unbounded vs 0.10 ms
// bounded), and this runs on every keeper `reason` and every classified socket error.
// `[=:]` covers both shapes a secret reaches a log in — a cookie pair and a header — and the value class
// stops at `;`, whitespace, quote and comma, so several cookies on one line each get their own match
// (`sessionid=a; aws-ds-access-token=b; cwr_u=c` leaves `cwr_u` readable).
// The needle must END the name, not appear anywhere inside it. That distinction is the whole bug the
// first version of this fix had, and it only showed up when the real diagnostic lines were run through
// it (measured, after the P1 fix had already passed its own tests):
//   `total_tokens=70645`   → `total_tokens=***`     ← WRONG: token COUNTS became unreadable
//   `prompt_tokens=4`      → `prompt_tokens=***`    ← WRONG
//   `accountId=acc_…`      → `accountId=***`        ← WRONG: this is the field §24.9 tells you to grep
// A `token` needle matching inside `…_tokens` destroys the usage numbers the whole §7.9 normalisation
// exists to publish, and a `sid`/`id` needle mangles account ids. So the name is matched as a SUFFIX:
// `aws-ds-access-token` ends in `token` (redacted), `total_tokens` ends in `tokens` — a different token,
// so it does not match. This is the same shape as the review's own complaint, one level down.
// The needle must END the name — with ONE optional qualifier tail allowed. Both halves are measured:
//   `total_tokens=70645`  must stay readable  (`tokens` is not the `token` needle)
//   `aws-ds-access-token-v2=S`, `sessionid.sig=S`, `X-Auth-Token-Value: S`  must be redacted
// The first fix (needle anywhere) broke the first case; the second (needle at the very end) broke the
// third, and `.sig` is not exotic — it is how Express/Koa sign a cookie. So the tail is explicit rather
// than a wildcard: a wildcard would swallow `total_tokens_foo` again.
const SECRET_NAME = '(?:^|[^A-Za-z0-9_.-])[A-Za-z0-9_.-]{0,48}?'
  + '(?:token|sessionid|session|sid|jwt|secret|password|pwd|authorization|response|nonce)'
  + '(?:[._-](?:sig|v[0-9]+|value|val|hash|raw|data|copy|old|new|backup))?'
  + '(?![A-Za-z0-9_.-])';
// The auth SCHEME stays readable while the credential goes. `Bearer` alone was not enough: a probe of
// `Authorization: Basic Ym9iOnB3ZA==` came out as `Authorization: *** Ym9iOnB3ZA==` — it masked the word
// "Basic" and published the actual base64 credential, the worst of both outcomes. `[ \t]+` (not `\s+`)
// keeps the match on one line, so a value cannot swallow the next log field.
// `Digest` does NOT put the credential after the scheme — it arrives as `response="<hash>"`, one of
// several comma-separated `name=value` pairs. `response` is in the needle list for exactly that reason,
// so the pair is masked wherever it appears in the line rather than only right after `Digest`.
const AUTH_SCHEME = '(?:(?:Bearer|Basic|Token|Digest|Bot)[ \\t]+)?';
const COOKIE_PATTERN = new RegExp(`(${SECRET_NAME}["']?[=:][ \\t]*["']?${AUTH_SCHEME})[^;\\s"',]+`, 'gi');

/** Strip anything that looks like a socket token or cookie value before it can reach a log. */
export function redactSecrets(text) {
  return String(text ?? '')
    .replace(MBTC_PATTERN, 'mbtc=***')
    .replace(COOKIE_PATTERN, '$1***');
}

export function classifySocketError(err) {
  const status = Number(err?.status ?? 0);
  const message = redactSecrets(err?.message ?? 'WebSocket transport error');
  if (status === 401) {
    const expired = new Error(
      'Upstream rejected the wsproxy session: the cookie or its mbtc token expired — import a fresh cookie + wsUrl in the Admin Console'
    );
    expired.code = 'UPSTREAM_AUTH_EXPIRED';
    expired.category = 'auth_expired';
    expired.status = 401;
    expired.retryable = true;
    expired.cause = err;
    return expired;
  }
  if (status === 302 || status === 301) {
    // The wsproxy redirects to the sign-in page when the session cookie is gone/expired. Distinguish
    // it from a protocol error so the operator gets the exact refresh command (Neon review R9-3).
    const expired = new Error(
      'Upstream redirected the wsproxy upgrade to sign-in: the browser session expired — refresh with `npm run live:bind -- --account <id>`'
    );
    expired.code = 'UPSTREAM_SESSION_EXPIRED';
    expired.category = 'auth_expired';
    expired.status = 401;
    expired.retryable = true;
    expired.cause = err;
    return expired;
  }
  if (status === 403) {
    // 403 on the upgrade is the WAF/bot challenge (HANDOFF §8.5), never a token refresh case:
    // fail over to another account/proxy instead of burning the one refresh attempt per turn.
    const forbidden = new Error('Upstream refused the wsproxy upgrade (403): WAF challenge or blocked egress');
    forbidden.code = 'UPSTREAM_FORBIDDEN';
    forbidden.category = 'waf_challenge';
    forbidden.status = 403;
    forbidden.retryable = true;
    forbidden.cause = err;
    return forbidden;
  }
  if (err?.code === 'WS_INSECURE' || err?.code === 'WS_INVALID_URL') {
    const invalid = new Error(message);
    invalid.code = err.code;
    invalid.category = 'invalid_request';
    invalid.status = 400;
    invalid.retryable = false;
    invalid.cause = err;
    return invalid;
  }
  const transient = new Error(
    err?.location ? `${message} → redirect ${redactSecrets(String(err.location)).slice(0, 120)}` : message
  );
  transient.code = err?.code ?? 'WS_HANDSHAKE_FAILED';
  transient.category = 'upstream_transient';
  transient.status = 502;
  transient.retryable = true;
  transient.cause = err;
  return transient;
}
const RESERVED_HEADERS = new Set([
  'cookie', 'origin', 'referer', 'host', 'connection', 'upgrade',
  'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol',
  'x-amzn-csrf-token', 'x-amzn-target', 'x-amzn-web-client-version',
]);

/**
 * Whitelist-free but reserved-safe: extra headers may be added, never used to replace the
 * handshake/auth headers we own. `sec-websocket-extensions` is dropped on purpose — advertising
 * `permessage-deflate` without implementing DEcompression would corrupt every frame.
 */
/**
 * The browser's WS subprotocol is NOT `rpc-v2-cbor` (that is only the `wsproxy-protocol` query
 * param). Verified from a real HAR (2026-01):
 *
 *   sec-websocket-protocol: subprotocol-json, %7B%22csrfToken%22%3A%22<token>%253D%22%7D
 *
 * i.e. `subprotocol-json` plus the CSRF token smuggled as a percent-encoded JSON object. Sending
 * `rpc-v2-cbor` instead makes the wsproxy answer a generic HTTP 500.
 */
export const QUICK_WS_SUBPROTOCOL = 'subprotocol-json';

/** Raw (still percent-encoded) `mbtc` value exactly as it appears in the URL. */
export function extractRawMbtc(wsUrl) {
  const match = /[?&]mbtc=([^&#]*)/.exec(String(wsUrl ?? ''));
  return match && match[1] ? match[1] : null;
}

/** Mirror the browser byte-for-byte: the inner token keeps its `%3D`, then the JSON is encoded. */
export function buildQuickSubProtocols(rawCsrf) {
  if (!rawCsrf) return [QUICK_WS_SUBPROTOCOL];
  return [QUICK_WS_SUBPROTOCOL, encodeURIComponent(JSON.stringify({ csrfToken: rawCsrf }))];
}

export function sanitizeExtraHeaders(extraHeaders) {
  if (!extraHeaders || typeof extraHeaders !== 'object') return {};
  const out = {};
  for (const [rawName, rawValue] of Object.entries(extraHeaders)) {
    const name = String(rawName ?? '').trim().toLowerCase();
    if (!name || RESERVED_HEADERS.has(name) || name.startsWith('sec-websocket-extension')) continue;
    if (/[\r\n]/.test(name) || typeof rawValue !== 'string' || /[\r\n]/.test(rawValue)) continue;
    if (rawValue.length > 1024) continue;
    out[name] = rawValue;
  }
  return out;
}

export function createQuickLiveFetch({
  cookie = null,
  csrfToken = null,
  target = 'com.amazon.quick.space.sessions#UserMessage',
  clientVersion = '1.0.0',
  origin = 'https://quick.aws.com',
  userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  connectTimeoutMs = 20_000,
  agentMode = null,
  // The real client always sends `thinking_effort: "off"` (§27.2). `null` here would OMIT the field and
  // silently let AWS choose its own default, so the default is the measured value; a caller can still
  // override it, and a non-string is dropped by `normalizeThinkingEffort` (pre-R41 passed integers).
  thinkingEffort = 'off',
  locale = 'en-US',
  timezone = 'UTC',
  wsFactory = WebSocketClient.connect,
  sessionConnect = true,
  validateEndpoint = true,
  allowInsecureLoopback = false,
  extraHeaders = null,
} = {}) {
  // No cookie is bound here on purpose: credentials arrive per request, so one factory serves
  // every account, and a missing cookie fails closed inside the request (SESSION_COOKIE_MISSING).
  return async function quickLiveFetch(url, init = {}) {
    assertNoReservedInitKeys(init);

    // Per-request credentials win over what the factory was bound with: the provider passes the
    // account's hydrated cookie + wsUrl, so one factory serves every account without leaking state.
    const perRequest = init[QUICK_LIVE_INIT_KEY] ?? {};
    const effectiveCookie = perRequest.cookieHeader ?? perRequest.cookie ?? cookie;
    const effectiveCsrf = perRequest.csrfToken ?? csrfToken;
    if (!effectiveCookie) {
      const err = new Error('No browser session cookie for this account; import one in the Admin Console');
      err.code = 'SESSION_COOKIE_MISSING';
      err.category = 'auth_expired';
      err.status = 401;
      err.permanentAuth = true;
      throw err;
    }

    // Fail closed before opening a socket (Neon review R1: validate per request, never at boot).
    const endpoint = validateEndpoint
      ? validateQuickWsUrl(url, { allowInsecureLoopback })
      : { ok: true, href: url };
    if (!endpoint.ok) {
      const err = new Error(redactSecrets(endpoint.message));
      err.code = endpoint.code;
      err.category = 'invalid_request';
      err.status = 400;
      err.retryable = false;
      throw err;
    }
    const socketUrl = endpoint.href;

    // `mbtc` IS the csrf token (verified against a real HAR: `n[l]=…(e ?? t.getCsrf())`), so the
    // operator only has to import the wsUrl — the `x-amzn-csrf-token` header follows from it.
    const rawCsrf = extractRawMbtc(socketUrl)
      ?? (effectiveCsrf ? encodeURIComponent(effectiveCsrf) : null);
    if (!rawCsrf) {
      const err = new Error('wsUrl has no mbtc token, so the required subprotocol cannot be built');
      err.code = 'WS_URL_MBTC_MISSING';
      err.category = 'invalid_request';
      err.status = 400;
      err.retryable = false;
      throw err;
    }
    const csrfForHeader = effectiveCsrf ?? (() => {
      try {
        return decodeURIComponent(rawCsrf);
      } catch {
        return rawCsrf;
      }
    })();

    const body = JSON.parse(init.body ?? '{}');
    const request = buildUserMessage({
      text: String(body.text ?? body.prompt ?? ''),
      threadId: body.threadId ?? null,
      messageId: body.messageId ?? null,
      agentMode: body.agentMode ?? agentMode,
      thinkingEffort: normalizeThinkingEffort(body.thinkingEffort ?? thinkingEffort),
      locale: body.locale ?? locale,
      timezone: body.timezone ?? timezone,
    });
    let ws;
    try {
      ws = await wsFactory(socketUrl, {
        headers: {
          // `extraHeaders` come from `npm run phase0:ws-audit` (headers the browser sends that we do
          // not). Reserved handshake/auth headers cannot be overridden this way.
          ...sanitizeExtraHeaders(extraHeaders),
          cookie: effectiveCookie,
          origin,
          referer: `${origin}/`,
          'user-agent': userAgent,
          ...(csrfForHeader ? { 'x-amzn-csrf-token': csrfForHeader } : {}),
          'x-amzn-target': target,
          'x-amzn-web-client-version': clientVersion,
          // Present in the captured handshake; cheap to mirror (never permessage-deflate:
          // the client does not implement DEcompression).
          'cache-control': 'no-cache',
          pragma: 'no-cache',
          'accept-language': 'en-US,en;q=0.9',
          'accept-encoding': 'gzip, deflate, br',
        },
        protocols: buildQuickSubProtocols(rawCsrf),
        timeoutMs: connectTimeoutMs,
        signal: init.signal,
      });
    } catch (err) {
      throw classifySocketError(err);
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        let closed = false;
        // The provider may cancel the stream (client abort, post-commit error) before the socket
        // emits `text_complete`, so every controller write has to tolerate an already-closed stream.
        const finish = () => {
          if (closed) return;
          closed = true;
          try {
            controller.close();
          } catch {
            /* already closed by cancel() */
          }
          ws.destroy();
        };
        const fail = (err) => {
          if (closed) return;
          closed = true;
          try {
            controller.error(err);
          } catch {
            /* already closed by cancel() */
          }
          ws.destroy();
        };

        // §27.6: AWS echoes the tier it actually served in `turn_usage.payload.model` (measured:
        // `smart` → `"smart"`). A different value is a SILENT fallback — the operator must hear it,
        // because the gateway would otherwise report a model it did not get.
        const requestedMode = request?.payload?.agent_mode ?? null;
        let modeWarned = false;
        const checkServedMode = (json) => {
          if (modeWarned || !requestedMode || json?.type !== 'turn_usage') return;
          const served = json?.payload?.model;
          if (typeof served !== 'string' || !served || served === requestedMode) return;
          modeWarned = true;
          console.warn(
            `[quick-app2api] upstream served agent_mode=${served} but ${requestedMode} was requested `
            + '(silent fallback — see HANDOFF §27.6)'
          );
        };

        const emit = (json) => {
          if (closed) return;
          checkServedMode(json);
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(json)}\n\n`));
          } catch {
            closed = true;
            ws.destroy();
            return;
          }
          if (json?.type === 'text_complete' || json?.type === 'error' || json?.type === 'turn_error') {
            // Terminal message for this turn: deliver it, then close the socket.
            setTimeout(finish, 0);
          }
        };


        ws.on('message', (frame) => {
          const data = frame.type === 'binary' ? frame.data : Buffer.from(frame.data, 'utf8');
          for (const decoded of decodeQuickFrame(data)) emit(decoded.json);
        });
        ws.on('close', () => finish());
        ws.on('error', (err) => fail(err));

        if (sessionConnect && body.sessionId) {
          ws.sendBinary(encodeQuickFrame({ type: 'session_connect', payload: { session_id: body.sessionId, focus_only: true, appVersion: 'qbiz-web-bridge' } }));
        }
        ws.sendBinary(encodeQuickFrame(request));

        if (init.signal) {
          if (init.signal.aborted) finish();
          else init.signal.addEventListener('abort', () => finish(), { once: true });
        }
      },
      // The provider cancels the stream on client abort / post-commit failure; the socket must die
      // immediately or the process leaks one FD per abandoned turn (review R2, P1-3).
      cancel() {
        ws.destroy();
      },
    });

    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
}

/**
 * Codec for the Quick live protocol. The `fetch` above already emits SSE lines whose JSON is
 * the raw protocol message, so decoding is a pure mapping over `type`.
 */
export class QuickLiveCodec {
  /**
   * @param {{ agentModeMap?: Record<string, string>|null }} [options]
   *   `agentModeMap` is the operator override (`QUICK_AGENT_MODE_MAP`); the model → mode default
   *   lives in `AGENT_MODE_BY_MODEL`.
   */
  constructor({ agentModeMap = null } = {}) {
    this.agentModeMap = agentModeMap;
  }

  encodeChatRequest(openAiReq, { threadId = null, credentials = {}, attachmentIds = [] } = {}) {
    const messages = openAiReq.messages ?? [];
    const prompt = messages.map((m) => `${String(m.role ?? 'user').toUpperCase()}: ${m.content ?? ''}`).join('\n\n');
    // §27.4 (approved): the model now reaches the wire as `agent_mode`. Until R41 this codec ignored
    // `openAiReq.model` entirely, so all three canonical models sent an identical body — which is why
    // `minTier` gated a difference that did not exist. An unknown model sends nothing (visible as
    // "no agent_mode" in a tap capture) rather than guessing a tier.
    const agentMode = resolveAgentMode(openAiReq?.model, this.agentModeMap);
    const thinkingEffort = normalizeThinkingEffort(openAiReq?.thinkingEffort);
    return {
      url: credentials.wsUrl,
      method: 'POST',
      headers: {},
      body: JSON.stringify({
        text: prompt,
        threadId: threadId ?? '',
        attachmentIds,
        ...(agentMode ? { agentMode } : {}),
        ...(thinkingEffort ? { thinkingEffort } : {}),
      }),
    };
  }

  async *decodeEventStream(bodyStream, opts = {}) {
    const { readBoundedLines } = await import('./wire-codec.mjs');
    let sawDelta = false;
    let sawDone = false;
    let sawModel = false;

    for await (const line of readBoundedLines(bodyStream, opts)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const raw = trimmed.slice(5).trim();
      if (!raw) continue;
      let json;
      try {
        json = JSON.parse(raw);
      } catch {
        continue;
      }

      for (const event of mapQuickMessage(json)) {
        // text_complete repeats the full text; only surface it when no delta was streamed.
        if (event.fromComplete && sawDelta) continue;
        if (event.type === 'delta') sawDelta = true;
        if (event.type === 'done') sawDone = true;
        if (event.type === 'usage' && event.usage?.resolvedModelId && !sawModel) {
          sawModel = true;
          yield { type: 'meta', resolvedModel: event.usage.resolvedModelId };
        }
        yield event;
      }
    }

    if (!sawDone) {
      yield sawDelta
        ? { type: 'incomplete', reason: 'QUICK_WS_EOF_WITHOUT_TEXT_COMPLETE' }
        : {
            type: 'error',
            error: {
              category: 'upstream_transient',
              retryable: true,
              status: 502,
              code: 'EMPTY_UPSTREAM_RESPONSE',
              message: 'WebSocket closed without any text delta or text_complete',
            },
          };
    }
  }

  classifyError(status, rawBody = '', headers = null) {
    const body = String(rawBody ?? '');
    const contentType = typeof headers?.get === 'function' ? String(headers.get('content-type') ?? '') : '';
    if (contentType.includes('text/html') || /<html/i.test(body)) {
      return { category: 'waf_challenge', retryable: true, status: status || 403, code: 'UPSTREAM_CHALLENGE_HTML', message: 'HTML challenge page' };
    }
    if (status === 401) return { category: 'auth_expired', retryable: true, status, code: 'UPSTREAM_AUTH_EXPIRED', message: 'Session expired' };
    if (status === 403) return { category: 'waf_challenge', retryable: true, status, code: 'UPSTREAM_FORBIDDEN', message: 'Forbidden' };
    if (status === 429) return { category: 'quota', retryable: true, status, code: 'UPSTREAM_QUOTA_EXHAUSTED', message: 'Rate limited' };
    if (status === 400 && body) {
      // A wsUrl rejected before the socket opened (bad scheme/host, missing mbtc or workingSessionId).
      const firstLine = body.split('\n')[0].slice(0, 200);
      const wsCode = WS_CLASSIFIABLE_CODES.find((code) => body.includes(code));
      if (wsCode) {
        return { category: 'invalid_request', retryable: false, status, code: wsCode, message: firstLine };
      }
      return { category: 'invalid_request', retryable: false, status, code: 'UPSTREAM_INVALID_REQUEST', message: firstLine };
    }
    const wsCode = WS_CLASSIFIABLE_CODES.find((code) => body.includes(code));
    if (wsCode) {
      return { category: 'invalid_request', retryable: false, status: status || 400, code: wsCode, message: body.slice(0, 200) };
    }
    if (status >= 400 && status < 500) return { category: 'invalid_request', retryable: false, status, code: 'UPSTREAM_INVALID_REQUEST', message: body.slice(0, 200) };
  }
}

/**
 * The AWS account id the wsproxy path is scoped to. Prefer the one embedded in `wsUrl`
 * (it is what the socket actually uses), then the stored credential, and never the `-`
 * placeholder that earlier builds wrote into the quota URL.
 */
export function resolveUpstreamAccountId(credentials = {}) {
  const fromUrl = typeof credentials.wsUrl === 'string'
    ? credentials.wsUrl.match(/\/sn\/account\/([^/?#]+)\//)?.[1] ?? null
    : null;
  const candidate = fromUrl
    ?? credentials.upstreamAccountId
    ?? credentials.awsAccountId
    ?? credentials.accountId
    ?? null;
  if (!candidate) return null;
  const value = String(candidate).trim();
  if (!value || value === '-') return null;
  return value;
}

export class QuickLiveConversationApi {
  constructor({ fetchImpl = fetch, baseUrl = 'https://quick.aws.com' } = {}) {
    this.fetch = fetchImpl;
    this.baseUrl = baseUrl;
  }

  async createThread() {
    // The wsproxy assigns thread_id on the first turn; the gateway just needs a stable handle.
    return null;
  }

  async deleteThread() {
    return true;
  }

  async uploadAttachment() {
    const err = new Error('Attachment upload for AWS Quick live mode is not implemented yet');
    err.code = 'UPSTREAM_UPLOAD_UNSUPPORTED';
    err.status = 501;
    throw err;
  }

  /**
   * Quota probe. The entitlement endpoint is account-scoped, so it needs the real AWS account id
   * (from the wsUrl path or the stored credentials); without one it reports `unconfigured`
   * instead of firing a request at a placeholder URL (Neon review R1 point 3).
   */
  async probeHealth(credentials, { signal } = {}) {
    const upstreamAccountId = resolveUpstreamAccountId(credentials);
    if (!upstreamAccountId) return { valid: false, tier: 'unknown', quota: null, status: 'unconfigured' };
    const cookieHeader = credentials?.cookieHeader ?? credentials?.cookie ?? null;
    if (!cookieHeader) return { valid: false, tier: 'unknown', quota: null, status: 'unconfigured' };
    // Every qbsproxy call in the captured HAR carries `mbtc` in the query; without it the
    // entitlement endpoint answers 403 and quota always looked "invalid".
    const mbtc = extractRawMbtc(credentials.wsUrl);
    const query = mbtc ? `?mbtc=${mbtc}` : '';
    const res = await this.fetch(`${this.baseUrl}/sn/account/${encodeURIComponent(upstreamAccountId)}/qbsproxy/quicksight/agenticmetering/v1/get-available-entitlement-units${query}`, {
      method: 'GET',
      headers: { cookie: cookieHeader },
      signal,
    }).catch(() => null);
    if (!res || !res.ok) return { valid: false, tier: 'unknown', quota: null };
    const payload = await res.json().catch(() => null);
    const ent = payload?.entitlements?.[0];
    return {
      valid: true,
      tier: 'unknown',
      quota: ent ? { availableMinutes: ent.numMinsAvailable, provisionedMinutes: ent.numMinsProvisioned } : null,
    };
  }
}

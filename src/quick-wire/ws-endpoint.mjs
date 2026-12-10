/**
 * Validation for the AWS Quick `wsproxy` endpoint URL.
 *
 * The URL is a *secret*: its `mbtc` query parameter is a short-lived bearer token, so it is
 * sealed in the SessionVault instead of `state.json` and must never be logged or returned to
 * the Admin UI. Everything here returns redacted metadata only.
 *
 * Verified shape (docs/HANDOFF.md §2.2):
 *   wss://quick.aws.com/sn/account/<accountId>/wsproxy/service/SpaceNeedleConversationService/
 *       operation/ChatBidirectionalStream
 *       ?wsproxy-protocol=rpc-v2-cbor&awsAccountId=<a>&surfaceType=WEB_EXPERIENCE
 *       &agentServiceType=UNIFIED_QUICK&outpostId=web0
 *       &workingSessionId=<sessionId>&mbtc=<short-lived-token>
 */
export const QUICK_WS_HOST = 'quick.aws.com';
export const QUICK_WS_PATH_MARKER = '/wsproxy/service/';
export const QUICK_WS_PROTOCOL_PARAM = 'wsproxy-protocol';
export const QUICK_WS_PROTOCOL_VALUE = 'rpc-v2-cbor';
const MAX_WS_URL_BYTES = 8 * 1024;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

function invalid(code, message) {
  return { ok: false, code, message };
}

/**
 * Validate one `wsUrl` string.
 *
 * @param {string} raw
 * @param {{ allowInsecureLoopback?: boolean, allowAnyHost?: boolean }} [options]
 *   `allowInsecureLoopback`/`allowAnyHost` exist for the offline fake-WS tests only.
 * @returns {{ ok: true, href: string, url: URL, accountId: string|null, sessionId: string|null, warnings: string[] }
 *          | { ok: false, code: string, message: string }}
 */
export function validateQuickWsUrl(raw, { allowInsecureLoopback = false, allowAnyHost = false } = {}) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return invalid('WS_URL_REQUIRED', 'wsUrl is required (DevTools → Network → WS → ChatBidirectionalStream → Copy URL)');
  if (Buffer.byteLength(value, 'utf8') > MAX_WS_URL_BYTES) return invalid('WS_URL_TOO_LARGE', 'wsUrl exceeds 8 KiB');
  if (/[\r\n]/.test(value)) return invalid('WS_URL_INVALID', 'wsUrl must be a single line');

  let url;
  try {
    url = new URL(value);
  } catch {
    return invalid('WS_URL_INVALID', 'wsUrl is not a valid absolute URL');
  }

  const host = url.hostname.toLowerCase();
  const isLoopback = LOOPBACK_HOSTS.has(host);
  // Loopback is only reachable as the offline fake-wsproxy test server, and only when the caller
  // opts in (`QUICK_LIVE_ALLOW_LOOPBACK=1`). Production must never accept a wsUrl that points the
  // gateway (and the account cookie) at a local service — review R2, P0 SSRF.
  const testServer = isLoopback && allowInsecureLoopback;
  if (url.username || url.password) {
    return invalid('WS_URL_INVALID', 'wsUrl must not embed credentials');
  }
  if (url.protocol === 'wss:' && url.port && url.port !== '443') {
    return invalid('WS_URL_PORT_NOT_ALLOWED', `wsUrl must use port 443 (got ${url.port})`);
  }
  if (url.pathname.includes('..') || url.pathname.includes('//')
    || /%2e|%2f|%5c/i.test(url.pathname)) {
    return invalid('WS_URL_PATH_INVALID', 'wsUrl path must not contain traversal segments');
  }

  if (url.protocol !== 'wss:' && !testServer) {
    return invalid('WS_URL_INSECURE', 'wsUrl must use wss:// (plain ws:// is only accepted for loopback test servers)');
  }
  if (!allowAnyHost && !testServer && host !== QUICK_WS_HOST) {
    return invalid('WS_URL_HOST_NOT_ALLOWED', `wsUrl host must be ${QUICK_WS_HOST} (got ${host || 'empty'})`);
  }
  if (!url.pathname.includes(QUICK_WS_PATH_MARKER)) {
    return invalid('WS_URL_PATH_INVALID', `wsUrl path must contain ${QUICK_WS_PATH_MARKER}…`);
  }

  const mbtc = url.searchParams.get('mbtc');
  const sessionId = url.searchParams.get('workingSessionId');
  if (!testServer) {
    if (!mbtc || !mbtc.trim()) {
      return invalid('WS_URL_MBTC_MISSING', 'wsUrl is missing the short-lived mbtc token; copy a fresh URL from DevTools');
    }
    if (!sessionId || !sessionId.trim()) {
      return invalid('WS_URL_SESSION_MISSING', 'wsUrl is missing workingSessionId; copy the URL from the WS filter in DevTools');
    }
  }

  const warnings = [];
  const declaredProtocol = url.searchParams.get(QUICK_WS_PROTOCOL_PARAM);
  if (declaredProtocol && declaredProtocol !== QUICK_WS_PROTOCOL_VALUE) {
    return invalid('WS_URL_PROTOCOL_UNSUPPORTED', `wsUrl declares ${QUICK_WS_PROTOCOL_PARAM}=${declaredProtocol}; only ${QUICK_WS_PROTOCOL_VALUE} is supported`);
  }
  if (declaredProtocol !== QUICK_WS_PROTOCOL_VALUE) {
    url.searchParams.set(QUICK_WS_PROTOCOL_PARAM, QUICK_WS_PROTOCOL_VALUE);
    warnings.push('wsproxy-protocol was added');
  }

  const accountMatch = url.pathname.match(/^\/sn\/account\/([^/]+)\//);

  return {
    ok: true,
    href: url.toString(),
    url,
    accountId: accountMatch ? decodeURIComponent(accountMatch[1]) : null,
    sessionId,
    warnings,
  };
}

/** Redacted view of a stored wsUrl — safe for logs, the Admin UI, and `overview`. */
export function describeQuickWsUrl(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return { present: false };
  const checked = validateQuickWsUrl(value, { allowAnyHost: true, allowInsecureLoopback: true });
  if (!checked.ok) return { present: true, valid: false, code: checked.code };
  return {
    present: true,
    valid: true,
    host: checked.url.hostname,
    upstreamAccountId: checked.accountId,
    workingSessionId: checked.sessionId,
    mbtc: '***',
  };
}

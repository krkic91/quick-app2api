/**
 * Gateway → keeper client (review R10-B).
 *
 * The gateway must stay passive: it can *ask* the sidecar to refresh and read its status, but it
 * never spawns Chrome, never reads a cookie jar, and never sees the profile directory. Both
 * directions authenticate with the shared keeper token (`npm run keeper:init`).
 */
import { readKeeperToken, keeperListenUrl, defaultDataDir } from '../keeper/config.mjs';
import { assertLoopbackHttp } from '../keeper/cdp.mjs';

export function readKeeperEndpoint({ env = process.env, dataDir = null } = {}) {
  const resolvedDataDir = dataDir ?? defaultDataDir(env);
  const { token, source } = readKeeperToken({ env, dataDir: resolvedDataDir });
  try {
    const url = assertLoopbackHttp(keeperListenUrl(env), {
      code: 'KEEPER_URL_NOT_LOOPBACK',
      what: 'QUICK_KEEPER_URL',
    });
    return { configured: Boolean(token), token, tokenSource: source, url, error: null };
  } catch (err) {
    return { configured: false, token, tokenSource: source, url: null, error: { code: err.code, message: err.message } };
  }
}

export async function keeperCall(
  endpoint,
  path,
  { method = 'GET', body = undefined, timeoutMs = 10_000, fetchImpl = fetch } = {}
) {
  if (!endpoint?.configured || !endpoint.token || !endpoint.url) {
    const err = new Error(
      endpoint?.error?.message ??
        'Session keeper is not configured — run `npm run keeper:init`, then start `npm run keeper`'
    );
    err.code = endpoint?.error?.code ?? 'KEEPER_NOT_CONFIGURED';
    err.status = 409;
    throw err;
  }
  let res;
  try {
    res = await fetchImpl(new URL(path, endpoint.url), {
      method,
      headers: {
        authorization: `Bearer ${endpoint.token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const out = new Error(`Session keeper unreachable at ${endpoint.url.origin} — start it with \`npm run keeper\``);
    out.code = 'KEEPER_UNREACHABLE';
    out.status = 503;
    out.cause = err;
    throw out;
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(payload?.error?.message ?? `Session keeper returned HTTP ${res.status}`);
    err.code = payload?.error?.code ?? 'KEEPER_REJECTED';
    err.status = res.status >= 500 ? 503 : res.status;
    err.retryAfterMs = payload?.error?.retryAfterMs ?? null;
    if (payload?.error?.budget) err.budget = payload.error.budget;
    if (Number.isFinite(payload?.error?.used)) err.used = payload.error.used;
    if (Number.isFinite(payload?.error?.limit)) err.limit = payload.error.limit;
    // A 401 alone does not prove the KEEPER is listening: any other process squatting on the port
    // (HTTP.sys reservation, another dev server, a corporate proxy) also answers 401. Only the
    // keeper's own error envelope may be read as 'the sidecar is up but the token is wrong'
    // (review R28-A follow-up).
    if (err.code === 'KEEPER_REJECTED' && res.status === 401) err.code = 'KEEPER_IMPERSONATOR';
    throw err;
  }
  return payload;
}

export function keeperStatus(endpoint, opts = {}) {
  return keeperCall(endpoint, '/status', opts);
}

export function keeperRefresh(endpoint, {
  accountId,
  mode = 'refresh',
  expectedUpstreamAccountId = null,
  boundUpstreamAccountIds = null,
}, opts = {}) {
  return keeperCall(endpoint, '/refresh', {
    ...opts,
    method: 'POST',
    body: { accountId, mode, expectedUpstreamAccountId, boundUpstreamAccountIds },
  });
}

export function keeperProfileInfo(endpoint, { accountId }, opts = {}) {
  return keeperCall(endpoint, `/profile?accountId=${encodeURIComponent(accountId)}`, opts);
}

export function keeperCompactProfile(endpoint, { accountId }, opts = {}) {
  return keeperCall(endpoint, '/profile/compact', { ...opts, method: 'POST', body: { accountId } });
}

export function keeperResetProfile(endpoint, { accountId }, opts = {}) {
  return keeperCall(endpoint, '/profile/reset', { ...opts, method: 'POST', body: { accountId } });
}

export function keeperArm(endpoint, { ttlMs } = {}, opts = {}) {
  return keeperCall(endpoint, '/arm', { ...opts, method: 'POST', body: { ttlMs } });
}

export function keeperCancel(endpoint, opts = {}) {
  return keeperCall(endpoint, '/cancel', { ...opts, method: 'POST', body: {} });
}

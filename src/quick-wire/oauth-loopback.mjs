/**
 * Generic OAuth 2.0 / OIDC loopback login (Authorization Code + PKCE), the same
 * shape gemini-app2api uses for Google Desktop OAuth: a local callback server on
 * 127.0.0.1, a state nonce, S256 PKCE, and a single bounded pending login.
 *
 * The AWS Quick identity provider is not published yet, so nothing is hardcoded:
 * the operator supplies the authorize/token endpoints through environment variables
 * during Phase 0 capture, and this module performs the standard flow unchanged.
 */
import http from 'node:http';
import crypto from 'node:crypto';

export const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
export const MAX_PENDING_LOGINS = 4;

const required = ['QUICK_OAUTH_AUTHORIZE_URL', 'QUICK_OAUTH_TOKEN_URL', 'QUICK_OAUTH_CLIENT_ID'];

function parseParams(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
    }
    return out;
  } catch {
    return {};
  }
}

/** Read the provider profile from the environment. Returns null when unconfigured. */
export function loadOAuthProfile(env = process.env) {
  const missing = required.filter((key) => !env[key]);
  if (missing.length > 0) return null;

  let authorizeUrl;
  let tokenUrl;
  try {
    authorizeUrl = new URL(env.QUICK_OAUTH_AUTHORIZE_URL);
    tokenUrl = new URL(env.QUICK_OAUTH_TOKEN_URL);
  } catch {
    return null;
  }
  if (authorizeUrl.protocol !== 'https:' || tokenUrl.protocol !== 'https:') {
    // A loopback http provider is only tolerated for tests through an explicit opt-in flag.
    if (env.QUICK_OAUTH_ALLOW_INSECURE !== '1') return null;
  }

  const redirectPort = Number(env.QUICK_OAUTH_REDIRECT_PORT || 18765);
  if (!Number.isInteger(redirectPort) || redirectPort < 1 || redirectPort > 65535) return null;

  return {
    authorizeUrl: authorizeUrl.toString(),
    tokenUrl: tokenUrl.toString(),
    clientId: String(env.QUICK_OAUTH_CLIENT_ID),
    clientSecret: env.QUICK_OAUTH_CLIENT_SECRET ? String(env.QUICK_OAUTH_CLIENT_SECRET) : null,
    scope: env.QUICK_OAUTH_SCOPE || 'openid profile email offline_access',
    audience: env.QUICK_OAUTH_AUDIENCE ? String(env.QUICK_OAUTH_AUDIENCE) : null,
    redirectPort,
    callbackHost: env.QUICK_OAUTH_CALLBACK_HOST || '127.0.0.1',
    usePkce: env.QUICK_OAUTH_USE_PKCE !== '0',
    extraAuthorizeParams: parseParams(env.QUICK_OAUTH_EXTRA_AUTHORIZE_PARAMS),
    extraTokenParams: parseParams(env.QUICK_OAUTH_EXTRA_TOKEN_PARAMS),
    timeoutMs: Math.min(LOGIN_TIMEOUT_MS, Math.max(30_000, Number(env.QUICK_OAUTH_TIMEOUT_MS || LOGIN_TIMEOUT_MS))),
  };
}

export function describeOAuthProfile(profile) {
  if (!profile) {
    return {
      configured: false,
      missing: required.filter((key) => !process.env[key]),
      hint: 'Set QUICK_OAUTH_AUTHORIZE_URL, QUICK_OAUTH_TOKEN_URL and QUICK_OAUTH_CLIENT_ID (Phase 0 capture) to enable provider sign-in.',
    };
  }
  const redirectUri = `http://${profile.callbackHost}:${profile.redirectPort}/oauth/callback`;
  return {
    configured: true,
    authorizeHost: new URL(profile.authorizeUrl).host,
    tokenHost: new URL(profile.tokenUrl).host,
    clientId: profile.clientId,
    scope: profile.scope,
    pkce: profile.usePkce,
    redirectUri,
  };
}

function pkcePair() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function htmlPage(title, message) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>
  :root{color-scheme:dark}
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#09090b;color:#f4f4f5;
       font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
  .card{max-width:420px;padding:28px 32px;border:1px solid rgb(255 255 255/.14);border-radius:14px;
        background:#111114;box-shadow:0 28px 64px -16px rgb(0 0 0/.82)}
  .mark{width:28px;height:28px;border-radius:8px;background:linear-gradient(145deg,#1f1f24,#0d0d10);
        display:grid;place-items:center;color:#7dd3fc;border:1px solid rgb(255 255 255/.14);margin-bottom:14px}
  h1{font-size:16px;margin:0 0 8px;letter-spacing:-.01em}
  p{margin:0;color:#a1a1aa;font-size:13px}
</style></head>
<body><div class="card"><div class="mark">◈</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></div></body></html>`;
}

const CALLBACK_HEADERS = {
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

async function exchangeCode(profile, { code, verifier, redirectUri, signal }) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: profile.clientId,
    ...profile.extraTokenParams,
  });
  if (profile.clientSecret) body.set('client_secret', profile.clientSecret);
  if (profile.usePkce) body.set('code_verifier', verifier);

  const res = await fetch(profile.tokenUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: body.toString(),
    signal,
  });
  const text = await res.text();
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  if (!res.ok || !payload) {
    const err = new Error(`Token exchange failed (HTTP ${res.status})`);
    err.code = 'OAUTH_TOKEN_EXCHANGE_FAILED';
    err.status = 502;
    err.detail = String(text).slice(0, 240);
    throw err;
  }
  if (payload.error) {
    const err = new Error(String(payload.error_description || payload.error));
    err.code = 'OAUTH_PROVIDER_ERROR';
    err.status = 502;
    throw err;
  }
  if (!payload.access_token) {
    const err = new Error('Token response did not include an access_token');
    err.code = 'OAUTH_MISSING_ACCESS_TOKEN';
    err.status = 502;
    throw err;
  }
  const expiresIn = Number(payload.expires_in);
  return {
    accessToken: String(payload.access_token),
    ...(payload.refresh_token ? { refreshToken: String(payload.refresh_token) } : {}),
    ...(payload.id_token ? { idToken: String(payload.id_token) } : {}),
    ...(payload.token_type ? { tokenType: String(payload.token_type) } : {}),
    ...(Number.isFinite(expiresIn) ? { expiresAt: Date.now() + expiresIn * 1000 } : {}),
    ...(payload.scope ? { scope: String(payload.scope) } : {}),
  };
}

/**
 * Start one loopback login. Returns the URL to open plus a promise that resolves with
 * provider credentials once the operator finishes signing in.
 */
export function startLoopbackLogin(profile, { label = 'Provider sign-in', signal = null, onSuccess = null } = {}) {
  if (!profile) {
    const err = new Error('OAuth provider is not configured');
    err.code = 'OAUTH_NOT_CONFIGURED';
    err.status = 409;
    throw err;
  }

  const state = crypto.randomBytes(24).toString('base64url');
  const { verifier, challenge } = pkcePair();
  const redirectUri = `http://${profile.callbackHost}:${profile.redirectPort}/oauth/callback`;

  const authorizeUrl = new URL(profile.authorizeUrl);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('client_id', profile.clientId);
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('scope', profile.scope);
  authorizeUrl.searchParams.set('state', state);
  if (profile.usePkce) {
    authorizeUrl.searchParams.set('code_challenge', challenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');
  }
  if (profile.audience) authorizeUrl.searchParams.set('audience', profile.audience);
  for (const [k, v] of Object.entries(profile.extraAuthorizeParams)) {
    authorizeUrl.searchParams.set(k, v);
  }

  let settle;
  const result = new Promise((resolve) => { settle = resolve; });
  let finished = false;
  let settled = false;
  let callbackConsumed = false;
  let serverClosed = false;
  let timer = null;

  const closeServerOnce = () => {
    if (serverClosed) return;
    serverClosed = true;
    try {
      server.closeAllConnections?.();
      server.close(() => {});
    } catch {
      /* already closed */
    }
  };

  const finish = (value) => {
    if (finished) return;
    finished = true;
    settled = true;
    if (timer) clearTimeout(timer);
    settle(value);
    closeServerOnce();
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', redirectUri);
    if (url.pathname !== '/oauth/callback') {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const send = (status, title, message) => {
      const body = htmlPage(title, message);
      res.writeHead(status, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': Buffer.byteLength(body),
        ...CALLBACK_HEADERS,
      });
      res.end(body);
    };

    if (settled) {
      // A second callback for an already-completed attempt never exchanges again.
      send(410, 'Sign-in already completed', 'This sign-in attempt has already finished. Close this tab and start a new one if needed.');
      return;
    }

    const returnedState = url.searchParams.get('state');
    if (returnedState !== state) {
      send(400, 'Sign-in rejected', 'The state parameter did not match this login attempt. Close this tab and try again.');
      finish({ ok: false, code: 'OAUTH_STATE_MISMATCH', message: 'State mismatch' });
      return;
    }

    const error = url.searchParams.get('error');
    if (error) {
      const description = url.searchParams.get('error_description') ?? '';
      send(400, 'Sign-in was cancelled', `${error}${description ? `: ${description}` : ''}`);
      finish({ ok: false, code: 'OAUTH_PROVIDER_ERROR', message: `${error}${description ? `: ${description}` : ''}` });
      return;
    }

    const code = url.searchParams.get('code');
    if (!code) {
      send(400, 'Sign-in failed', 'The provider did not return an authorization code.');
      finish({ ok: false, code: 'OAUTH_MISSING_CODE', message: 'No authorization code' });
      return;
    }

    // Consume the attempt before touching the token endpoint so a duplicate browser
    // hit can never trigger a second code exchange.
    if (callbackConsumed) {
      send(410, 'Sign-in already in progress', 'This sign-in attempt was already used. Close this tab and start a new one.');
      return;
    }
    callbackConsumed = true;

    try {
      const credentials = await exchangeCode(profile, {
        code,
        verifier,
        redirectUri,
        signal: AbortSignal.timeout(profile.timeoutMs),
      });
      let account = null;
      let accountError = null;
      if (onSuccess) {
        try {
          account = await onSuccess(credentials, label);
        } catch (err) {
          accountError = err;
        }
      }
      if (accountError) {
        send(500, 'Account could not be stored', String(accountError.message || 'Unknown error'));
        finish({ ok: false, code: accountError.code ?? 'OAUTH_ACCOUNT_STORE_FAILED', message: accountError.message });
        return;
      }
      send(200, 'Signed in', 'The account was added to the gateway. You can close this tab.');
      finish({ ok: true, credentials, label, account });
    } catch (err) {
      send(502, 'Token exchange failed', String(err.message || 'Unknown error'));
      finish({ ok: false, code: err.code ?? 'OAUTH_TOKEN_EXCHANGE_FAILED', message: err.message });
    }
  });

  const started = new Promise((resolve, reject) => {
    server.once('error', (err) => {
      const mapped = new Error(
        err.code === 'EADDRINUSE'
          ? `Loopback port ${profile.redirectPort} is already in use; stop the other login or change QUICK_OAUTH_REDIRECT_PORT.`
          : `Could not start the loopback callback server: ${err.message}`
      );
      mapped.code = 'OAUTH_LISTEN_FAILED';
      mapped.status = 409;
      reject(mapped);
    });
    server.listen(profile.redirectPort, profile.callbackHost, () => resolve());
  });

  timer = setTimeout(() => {
    finish({ ok: false, code: 'OAUTH_TIMEOUT', message: 'Sign-in timed out after 10 minutes' });
  }, profile.timeoutMs);
  timer.unref?.();

  if (signal) {
    signal.addEventListener('abort', () => {
      finish({ ok: false, code: 'OAUTH_CANCELLED', message: 'Sign-in cancelled' });
    }, { once: true });
  }

  return {
    state,
    redirectUri,
    authorizeUrl: authorizeUrl.toString(),
    started,
    result,
    cancel() {
      finish({ ok: false, code: 'OAUTH_CANCELLED', message: 'Sign-in cancelled' });
    },
  };
}

/** Bounded registry for admin-initiated logins (one per state, oldest evicted). */
export class PendingLogins {
  constructor({ maxEntries = MAX_PENDING_LOGINS } = {}) {
    this.maxEntries = maxEntries;
    this.#entries = new Map();
  }

  #entries;

  add(state, flow) {
    if (this.#entries.size >= this.maxEntries) {
      const oldest = this.#entries.keys().next().value;
      if (oldest !== undefined) {
        this.#entries.get(oldest)?.flow.cancel();
        this.#entries.delete(oldest);
      }
    }
    const entry = { flow, result: null, createdAt: Date.now() };
    this.#entries.set(state, entry);
    flow.result.then((value) => { entry.result = value; });
    setTimeout(() => this.#entries.delete(state), 11 * 60 * 1000).unref?.();
    return entry;
  }

  get(state) {
    return this.#entries.get(state) ?? null;
  }

  take(state) {
    const entry = this.#entries.get(state) ?? null;
    if (entry) this.#entries.delete(state);
    return entry;
  }

  get size() {
    return this.#entries.size;
  }
}

/**
 * Auth flow backed by the captured OAuth provider: refreshes with grant_type=refresh_token
 * and falls back to another flow (e.g. the synthetic adapter) for accounts that were added
 * by pasting a session token instead of signing in.
 */
export function createOAuthAuthFlow({ profile, fallback = null } = {}) {
  if (!profile) throw new TypeError('createOAuthAuthFlow requires a provider profile');

  const refresh = async (credentials, { signal } = {}) => {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: String(credentials.refreshToken),
      client_id: profile.clientId,
      ...profile.extraTokenParams,
    });
    if (profile.clientSecret) body.set('client_secret', profile.clientSecret);

    const res = await fetch(profile.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: body.toString(),
      signal: signal ?? AbortSignal.timeout(profile.timeoutMs),
    });
    const text = await res.text();
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }

    if (!res.ok || !payload?.access_token) {
      const code = payload?.error ? String(payload.error) : 'OAUTH_REFRESH_FAILED';
      const err = new Error(payload?.error_description ? String(payload.error_description) : `Token refresh failed (HTTP ${res.status})`);
      // invalid_grant / invalid_client / unauthorized_client are permanent credential failures
      err.code = code;
      err.status = res.status || 502;
      err.body = String(text).slice(0, 240);
      throw err;
    }

    const expiresIn = Number(payload.expires_in);
    return {
      ...credentials,
      accessToken: String(payload.access_token),
      ...(payload.refresh_token ? { refreshToken: String(payload.refresh_token) } : {}),
      ...(Number.isFinite(expiresIn) ? { expiresAt: Date.now() + expiresIn * 1000 } : {}),
    };
  };

  return {
    async refreshSession(credentials, opts = {}) {
      if (!credentials?.refreshToken) {
        if (fallback?.refreshSession) return fallback.refreshSession(credentials, opts);
        const err = new Error('No refresh token stored for this account');
        err.code = 'OAUTH_NO_REFRESH_TOKEN';
        err.status = 401;
        throw err;
      }
      return refresh(credentials, opts);
    },
    async probeHealth(credentials, opts = {}) {
      if (fallback?.probeHealth) return fallback.probeHealth(credentials, opts);
      return { valid: Boolean(credentials?.accessToken), tier: 'unknown', quota: null };
    },
  };
}

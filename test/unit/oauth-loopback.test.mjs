import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  loadOAuthProfile,
  describeOAuthProfile,
  startLoopbackLogin,
  PendingLogins,
} from '../../src/quick-wire/oauth-loopback.mjs';

/** Minimal fake OIDC provider: /authorize redirects straight back with a code. */
async function startFakeProvider({
  tokenResponse = { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600 },
  tokenExchangeDelayMs = 0,
} = {}) {
  const seen = { authorize: null, token: null, tokenCalls: 0 };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/authorize') {
      seen.authorize = url;
      const redirect = new URL(url.searchParams.get('redirect_uri'));
      redirect.searchParams.set('code', 'code-abc');
      redirect.searchParams.set('state', url.searchParams.get('state'));
      res.writeHead(302, { location: redirect.toString() });
      res.end();
      return;
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      seen.tokenCalls += 1;
      seen.token = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const body = JSON.stringify(tokenResponse);
      // A deliberately slow exchange keeps the first callback in flight so a duplicate
      // arrives before the response is flushed. Without it the 10 ms window is a coin
      // flip: `tokenExchangeDelayMs: 0` (the default) still races `closeServerOnce`.
      if (tokenExchangeDelayMs > 0) {
        await new Promise((r) => setTimeout(r, tokenExchangeDelayMs));
      }
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
      res.end(body);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    origin: `http://127.0.0.1:${port}`,
    seen,
    close: () => new Promise((r) => server.close(r)),
  };
}

function profileFor(provider, overrides = {}) {
  return {
    authorizeUrl: `${provider.origin}/authorize`,
    tokenUrl: `${provider.origin}/token`,
    clientId: 'quick-test-client',
    clientSecret: null,
    scope: 'openid offline_access',
    audience: null,
    redirectPort: 0, // patched below
    callbackHost: '127.0.0.1',
    usePkce: true,
    extraAuthorizeParams: {},
    extraTokenParams: {},
    timeoutMs: 15000,
    ...overrides,
  };
}

async function freePort() {
  const s = http.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

test('oauth-loopback: full PKCE authorization-code flow creates provider credentials', async () => {
  const provider = await startFakeProvider();
  const port = await freePort();
  const flow = startLoopbackLogin(profileFor(provider, { redirectPort: port }), { label: 'Captured account' });
  try {
    await flow.started;

    // The authorize URL must carry PKCE + state + redirect_uri
    const authorize = new URL(flow.authorizeUrl);
    assert.equal(authorize.searchParams.get('response_type'), 'code');
    assert.equal(authorize.searchParams.get('client_id'), 'quick-test-client');
    assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(authorize.searchParams.get('code_challenge'));
    assert.equal(authorize.searchParams.get('state'), flow.state);
    assert.equal(authorize.searchParams.get('redirect_uri'), flow.redirectUri);

    // Simulate the browser: hitting the provider redirects to our loopback callback
    const providerRes = await fetch(flow.authorizeUrl, { redirect: 'follow' });
    assert.equal(providerRes.status, 200);
    assert.match(await providerRes.text(), /Signed in/);

    const result = await flow.result;
    assert.equal(result.ok, true);
    assert.equal(result.label, 'Captured account');
    assert.equal(result.credentials.accessToken, 'at-1');
    assert.equal(result.credentials.refreshToken, 'rt-1');
    assert.ok(result.credentials.expiresAt > Date.now());

    // Token exchange was a form POST with the verifier and redirect_uri
    assert.equal(provider.seen.token.get('grant_type'), 'authorization_code');
    assert.equal(provider.seen.token.get('code'), 'code-abc');
    assert.equal(provider.seen.token.get('redirect_uri'), flow.redirectUri);
    assert.ok(provider.seen.token.get('code_verifier'));
    assert.equal(provider.seen.token.get('client_secret'), null);
  } finally {
    flow.cancel();
    await provider.close();
  }
});

test('oauth-loopback: state mismatch is rejected and never exchanges the code', async () => {
  const provider = await startFakeProvider();
  const port = await freePort();
  const flow = startLoopbackLogin(profileFor(provider, { redirectPort: port }));
  try {
    await flow.started;
    const res = await fetch(`${flow.redirectUri}?code=evil&state=wrong-state`);
    assert.equal(res.status, 400);
    const result = await flow.result;
    assert.equal(result.ok, false);
    assert.equal(result.code, 'OAUTH_STATE_MISMATCH');
    assert.equal(provider.seen.token, null);
  } finally {
    flow.cancel();
    await provider.close();
  }
});

test('oauth-loopback: provider error and token failure surface as bounded failures', async () => {
  const provider = await startFakeProvider({ tokenResponse: { error: 'invalid_grant' } });
  const port = await freePort();
  const flow = startLoopbackLogin(profileFor(provider, { redirectPort: port }));
  try {
    await flow.started;
    const res = await fetch(flow.authorizeUrl, { redirect: 'follow' });
    assert.equal(res.status, 502);
    const result = await flow.result;
    assert.equal(result.ok, false);
    assert.equal(result.code, 'OAUTH_PROVIDER_ERROR');
    assert.match(result.message, /invalid_grant/);
  } finally {
    flow.cancel();
    await provider.close();
  }
});

test('oauth-loopback: profile is only configured when all required env vars are present', () => {
  assert.equal(loadOAuthProfile({}), null);
  assert.equal(loadOAuthProfile({
    QUICK_OAUTH_AUTHORIZE_URL: 'https://idp.example.com/authorize',
    QUICK_OAUTH_TOKEN_URL: 'https://idp.example.com/token',
  }), null);

  const profile = loadOAuthProfile({
    QUICK_OAUTH_AUTHORIZE_URL: 'https://idp.example.com/authorize',
    QUICK_OAUTH_TOKEN_URL: 'https://idp.example.com/token',
    QUICK_OAUTH_CLIENT_ID: 'client-1',
    QUICK_OAUTH_SCOPE: 'openid email',
    QUICK_OAUTH_REDIRECT_PORT: '18765',
  });
  assert.ok(profile);
  assert.equal(profile.clientId, 'client-1');
  assert.equal(profile.usePkce, true);

  const description = describeOAuthProfile(profile);
  assert.equal(description.configured, true);
  assert.equal(description.redirectUri, 'http://127.0.0.1:18765/oauth/callback');
  assert.equal(description.pkce, true);

  // Plain http provider is refused unless explicitly allowed (test-only escape hatch)
  assert.equal(loadOAuthProfile({
    QUICK_OAUTH_AUTHORIZE_URL: 'http://idp.example.com/authorize',
    QUICK_OAUTH_TOKEN_URL: 'http://idp.example.com/token',
    QUICK_OAUTH_CLIENT_ID: 'client-1',
  }), null);
  assert.ok(loadOAuthProfile({
    QUICK_OAUTH_AUTHORIZE_URL: 'http://127.0.0.1:9999/authorize',
    QUICK_OAUTH_TOKEN_URL: 'http://127.0.0.1:9999/token',
    QUICK_OAUTH_CLIENT_ID: 'client-1',
    QUICK_OAUTH_ALLOW_INSECURE: '1',
  }));
});

test('oauth-loopback: PendingLogins bounds concurrency and evicts the oldest attempt', () => {
  const registry = new PendingLogins({ maxEntries: 2 });
  const cancelled = [];
  const fake = (state) => ({
    state,
    result: new Promise(() => {}),
    cancel: () => cancelled.push(state),
  });

  registry.add('s1', fake('s1'));
  registry.add('s2', fake('s2'));
  assert.equal(registry.size, 2);

  registry.add('s3', fake('s3'));
  assert.equal(registry.size, 2);
  assert.deepEqual(cancelled, ['s1']);
  assert.equal(registry.get('s1'), null);
  assert.ok(registry.get('s3'));

  registry.add('s4', fake('s4'));
  assert.deepEqual(cancelled, ['s1', 's2']);

  assert.ok(registry.take('s3'));
  assert.equal(registry.get('s3'), null);
});

test('oauth auth flow: refresh_token grant rotates credentials and classifies permanent failures', async () => {
  const { createOAuthAuthFlow } = await import('../../src/quick-wire/oauth-loopback.mjs');
  const { isPermanentAuthRefreshError } = await import('../../src/quick-wire/auth-flow.mjs');

  let mode = 'ok';
  const provider = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    assert.equal(form.get('grant_type'), 'refresh_token');
    if (mode === 'ok') {
      const body = JSON.stringify({ access_token: 'at-2', refresh_token: 'rt-2', expires_in: 3600 });
      res.writeHead(200, { 'content-type': 'application/json' }).end(body);
      return;
    }
    res.writeHead(400, { 'content-type': 'application/json' })
      .end(JSON.stringify({ error: 'invalid_grant', error_description: 'refresh token revoked' }));
  });
  await new Promise((r) => provider.listen(0, '127.0.0.1', r));
  const { port } = provider.address();

  const profile = {
    ...profileFor({ origin: `http://127.0.0.1:${port}` }, { redirectPort: 18765 }),
  };
  const flow = createOAuthAuthFlow({ profile });

  const rotated = await flow.refreshSession({ accountId: 'a1', accessToken: 'at-1', refreshToken: 'rt-1' });
  assert.equal(rotated.accessToken, 'at-2');
  assert.equal(rotated.refreshToken, 'rt-2');
  assert.equal(rotated.accountId, 'a1');
  assert.ok(rotated.expiresAt > Date.now());

  mode = 'bad';
  await assert.rejects(
    () => flow.refreshSession({ accountId: 'a1', refreshToken: 'rt-2' }),
    (err) => err.code === 'invalid_grant' && isPermanentAuthRefreshError(err) === true
  );

  // No refresh token: never silently invents one
  await assert.rejects(
    () => flow.refreshSession({ accountId: 'a2', accessToken: 'at-x' }),
    (err) => err.code === 'OAUTH_NO_REFRESH_TOKEN'
  );

  await new Promise((r) => provider.close(r));
});

test('oauth-loopback: callback HTML escapes provider text and is sandboxed (P0 XSS)', async () => {
  const provider = await startFakeProvider();
  const port = await freePort();
  const flow = startLoopbackLogin(profileFor(provider, { redirectPort: port }));
  try {
    await flow.started;
    const res = await fetch(`${flow.redirectUri}?error=access_denied&error_description=${encodeURIComponent('<script>alert(1)</script>')}&state=${flow.state}`);
    assert.equal(res.status, 400);

    const csp = res.headers.get('content-security-policy') ?? '';
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /sandbox/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');

    const html = await res.text();
    assert.ok(!html.includes('<script>alert(1)</script>'), 'raw script tag must never be reflected');
    assert.ok(html.includes('&lt;script&gt;'));

    const result = await flow.result;
    assert.equal(result.ok, false);
    assert.equal(result.code, 'OAUTH_PROVIDER_ERROR');
  } finally {
    flow.cancel();
    await provider.close();
  }
});

test('oauth-loopback: account is created by the callback, and a duplicate callback gets 410', async () => {
  // Slow token endpoint keeps the first attempt in flight long enough for a duplicate hit.
  // Without the delay the exchange finishes first, `closeServerOnce()` runs, and the
  // duplicate lands on a closed socket => `fetch failed` / ECONNRESET instead of a 410.
  const slow = await startFakeProvider({ tokenExchangeDelayMs: 300 });
  const port = await freePort();
  let stored = null;
  const providerUrl = new URL(slow.origin);
  const flow = startLoopbackLogin(profileFor(providerUrl, { redirectPort: port }), {
    label: 'Callback account',
    onSuccess: async (credentials, label) => {
      stored = { accountId: 'acc_from_callback', label, modelStates: {} };
      return stored;
    },
  });

  try {
    await flow.started;

    // First callback: fire it but do not wait yet.
    const first = fetch(`${flow.redirectUri}?code=code-abc&state=${flow.state}`);

    // Duplicate arrives while the first exchange is still running -> rejected, no second exchange.
    // Deterministic ordering instead of a fixed sleep: `/token` is only reached AFTER
    // `callbackConsumed = true`, so once it has been hit the duplicate is guaranteed a replay.
    for (let i = 0; i < 400 && slow.seen.tokenCalls === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(slow.seen.tokenCalls, 1, 'the first callback must reach the token exchange');
    const duplicate = await fetch(`${flow.redirectUri}?code=code-abc&state=${flow.state}`);
    assert.equal(duplicate.status, 410);

    const firstRes = await first;
    assert.equal(firstRes.status, 200);
    assert.match(await firstRes.text(), /Signed in/);

    const result = await flow.result;
    assert.equal(result.ok, true);
    assert.deepEqual(result.account, stored, 'account must exist before any UI polling');
    assert.equal(slow.seen.token.get('code'), 'code-abc');
    assert.equal(slow.seen.tokenCalls, 1, 'a duplicate callback must never trigger a second code exchange');
  } finally {
    flow.cancel();
    await slow.close();
  }
});

test('state lock: concurrent refresh across two managers calls the IdP once and adopts the rotated token', async () => {
  const { StateStore } = await import('../../src/gateway/state.mjs');
  const { AccountManager } = await import('../../src/gateway/accounts.mjs');
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');

  let tokenCalls = 0;
  let currentRefresh = 'rt-1';
  const provider = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    tokenCalls += 1;
    if (form.get('refresh_token') !== currentRefresh) {
      res.writeHead(400, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: 'invalid_grant', error_description: 'reuse detected' }));
      return;
    }
    currentRefresh = 'rt-2';
    res.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ access_token: 'at-2', refresh_token: 'rt-2', expires_in: 3600 }));
  });
  await new Promise((r) => provider.listen(0, '127.0.0.1', r));
  const { port } = provider.address();

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-lock-'));
  try {
    const stateStore = new StateStore({ dataDir: path.join(dir, 'data') });
    const profile = profileFor({ origin: `http://127.0.0.1:${port}` }, { redirectPort: 18765 });
    const { createOAuthAuthFlow } = await import('../../src/quick-wire/oauth-loopback.mjs');
    const authFlow = createOAuthAuthFlow({ profile });

    const a = new AccountManager({ stateStore, authFlow });
    await a.addAccount('acc-1', { credentials: { accountId: 'acc-1', accessToken: 'at-1', refreshToken: 'rt-1' } });

    // Second manager over the same state dir simulates a second process
    const b = new AccountManager({ stateStore: new StateStore({ dataDir: path.join(dir, 'data') }), authFlow });
    await b.load();

    const [ra, rb] = await Promise.all([a.refreshSingleFlight('acc-1'), b.refreshSingleFlight('acc-1')]);
    assert.equal(tokenCalls, 1, 'only one IdP refresh may happen while the state lock is held');
    assert.equal(ra.accessToken, 'at-2');
    assert.equal(rb.accessToken, 'at-2');
    assert.equal(ra.refreshToken, 'rt-2');
  } finally {
    await new Promise((r) => provider.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('session vault: cookies are sealed at rest, expiry parsed, expired sessions block routing', async () => {
  const { SessionVault, parseCookieExpiry, redactCookieHeader, createCookieAuthFlow } = await import('../../src/quick-wire/session-capture.mjs');
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-vault-'));
  try {
    const vault = new SessionVault({ dataDir: dir });
    const cookie = 'sid=SUPER-SECRET-VALUE; csrf=CSRF-SECRET; Max-Age=3600';

    const described = await vault.put('acc-1', { cookieHeader: cookie, csrfToken: 'CSRF-SECRET' });
    assert.equal(described.stored, true);
    assert.deepEqual(described.names, ['sid', 'csrf', 'Max-Age']);
    assert.ok(described.expiresAt > Date.now());

    // Ciphertext on disk must not contain any secret, and state.json is untouched
    const vaultFile = await fs.readFile(path.join(dir, 'sessions.enc.json'), 'utf8');
    for (const secret of ['SUPER-SECRET-VALUE', 'CSRF-SECRET']) {
      assert.ok(!vaultFile.includes(secret), `vault must not store ${secret} in clear text`);
    }
    const keyStat = await fs.lstat(path.join(dir, 'session.key'));
    if (process.platform !== 'win32') assert.equal(keyStat.mode & 0o777, 0o600);

    // Round-trip
    const back = await vault.get('acc-1');
    assert.equal(back.cookieHeader, cookie);
    assert.equal(back.csrfToken, 'CSRF-SECRET');

    // Redaction never leaks values
    assert.equal(redactCookieHeader(cookie), 'sid=***; csrf=***; Max-Age=***');
    assert.equal(parseCookieExpiry('a=1'), null, 'session cookies have no expiry');
    assert.ok(parseCookieExpiry('a=1; Expires=Wed, 21 Oct 2015 07:28:00 GMT') < Date.now());

    // Expired session => permanent auth failure (account becomes reauth_required)
    const expiredVault = new SessionVault({ dataDir: dir, now: () => Date.now() + 10 * 365 * 24 * 3600 * 1000 });
    const flow = createCookieAuthFlow({ vault: expiredVault });
    await assert.rejects(
      () => flow.refreshSession({ accountId: 'acc-1' }),
      (err) => err.code === 'SESSION_COOKIE_EXPIRED' && err.permanentAuth === true
    );

    const stats = await vault.stats();
    assert.equal(stats.stored, 1);

    assert.equal(await vault.remove('acc-1'), true);
    assert.equal(await vault.get('acc-1'), null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

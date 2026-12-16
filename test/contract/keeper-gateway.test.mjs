import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { AdminSecurity } from '../../src/gateway/security.mjs';
import { createGatewayServer } from '../../src/server.mjs';
import { createSyntheticQuickSuite } from '../../src/quick-wire/synthetic-adapter.mjs';
import { listenLocal, fetchLoopback } from '../helpers/loopback.mjs';
import { SessionVault } from '../../src/quick-wire/session-capture.mjs';
import { createKeeper, createKeeperServer } from '../../src/keeper/server.mjs';

const KEEPER_TOKEN = 'test-keeper-token-0123456789';
const VALID_WS_URL =
  'wss://quick.aws.com/sn/account/123/wsproxy/service/SpaceNeedleConversationService/operation/ChatBidirectionalStream'
  + '?wsproxy-protocol=rpc-v2-cbor&awsAccountId=123&workingSessionId=S1&mbtc=TOK%3D';
const COOKIE = 'sessionid=abc; aws-ds-access-token=def';

/** Fake keeper sidecar: records what the gateway asked for, never touches a browser. */
async function startFakeKeeper({ token = KEEPER_TOKEN, refuseRefresh = null } = {}) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const auth = String(req.headers.authorization ?? '');
    if (auth !== `Bearer ${token}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'KEEPER_UNAUTHORIZED', message: 'no' } }));
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/status') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, state: 'live', mode: 'reactive', armed: true, busy: false, lastSuccessAt: 1 }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/arm') {
      calls.push({ kind: 'arm' });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, armed: true, armedUntil: Date.now() + 900_000 }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/refresh' && refuseRefresh) {
      res.writeHead(409, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: refuseRefresh, message: 'refused by test' } }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/refresh') {
      const body = JSON.parse(await new Promise((resolve) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8') || '{}'));
      }));
      calls.push({ kind: 'refresh', ...body });
      res.writeHead(202, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, state: body.mode === 'login' ? 'waiting_login' : 'refreshing' }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/cancel') {
      calls.push({ kind: 'cancel' });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, state: 'stale' }));
      return;
    }
    res.writeHead(404).end();
  });
  // §33: the sidecar must actually answer before the gateway is pointed at it (§30.8 flake).
  const { url } = await listenLocal(server);
  return {
    calls,
    url,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function startGateway({ keeperUrl = 'http://127.0.0.1:1', dataDir }) {
  const synthetic = createSyntheticQuickSuite();
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { label: 'main', credentials: { accessToken: 'tok-1' } });
  await accounts.addAccount('acc-2', { label: 'spare', credentials: { accessToken: 'tok-2' } });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });
  const sessionVault = new SessionVault({ dataDir });
  const adminSecurity = new AdminSecurity({ adminPassword: '', allowRemote: false });
  const server = createGatewayServer({
    provider,
    pool,
    apiKeys: ['static-key-1'],
    adminSecurity,
    sessionVault,
    keeperEndpoint: keeperUrl
      ? { configured: true, token: KEEPER_TOKEN, tokenSource: 'test', url: new URL(keeperUrl), error: null }
      : { configured: false, token: null, tokenSource: 'none', url: null, error: null },
  });
  // §33: rendezvous before the bootstrap request (see test/helpers/loopback.mjs).
  const { url: baseUrl } = await listenLocal(server);

  const sessionRes = await fetchLoopback(`${baseUrl}/admin/api/session`, { headers: { origin: baseUrl } });
  const setCookie = String(sessionRes.headers.get('set-cookie') ?? '').split(';')[0];
  const { csrfToken } = await sessionRes.json();

  const admin = (pathname, init = {}) => fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: {
      cookie: setCookie,
      origin: baseUrl,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.method && init.method !== 'GET' ? { 'x-csrf-token': csrfToken } : {}),
      ...(init.headers ?? {}),
    },
  });

  return {
    baseUrl,
    accounts,
    sessionVault,
    admin,
    csrfToken,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** Raw request so we can spoof the Host header (that is exactly the DNS-rebinding probe). */
function rawRequest({ port, method = 'GET', path: reqPath = '/', headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

const keeperAuth = { authorization: `Bearer ${KEEPER_TOKEN}` };

test('keeper API: bearer token + loopback peer + loopback Host, then the session lands in the vault', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-gw-'));
  const keeper = await startFakeKeeper();
  const gw = await startGateway({ keeperUrl: keeper.url, dataDir });
  const port = Number(new URL(gw.baseUrl).port);
  try {
    const payload = JSON.stringify({ accountId: 'acc-1', cookieHeader: COOKIE, wsUrl: VALID_WS_URL, csrfToken: 'TOK=' });

    // No token → 401 (an admin cookie must not be enough for the machine API).
    const anonymous = await fetch(`${gw.baseUrl}/admin/api/keeper/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
    });
    assert.equal(anonymous.status, 401);

    const wrongToken = await fetch(`${gw.baseUrl}/admin/api/keeper/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer nope-nope-nope' },
      body: payload,
    });
    assert.equal(wrongToken.status, 401);

    // Spoofed Host (a page resolving a domain to 127.0.0.1 sends its own Host): rejected.
    const spoofed = await rawRequest({
      port,
      method: 'POST',
      path: '/admin/api/keeper/session',
      headers: { host: 'evil.example', ...keeperAuth, 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) },
    });
    assert.equal(spoofed.status, 403);
    assert.match(spoofed.body, /KEEPER_BAD_HOST/);

    const pushed = await fetch(`${gw.baseUrl}/admin/api/keeper/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...keeperAuth },
      body: payload,
    });
    const pushedText = await pushed.text();
    assert.equal(pushed.status, 201, pushedText);
    const pushedBody = JSON.parse(pushedText);
    assert.equal(pushedBody.accountId, 'acc-1');
    assert.equal(pushedBody.session.hasWsUrl, true);
    assert.deepEqual(pushedBody.cookieNames, ['sessionid', 'aws-ds-access-token']);

    // The vault holds it, the account is signed in, and no plaintext cookie reached the disk.
    const stored = await gw.sessionVault.describe('acc-1');
    assert.equal(stored.stored, true);
    assert.equal(stored.hasWsUrl, true);
    assert.equal(gw.accounts.getAccount('acc-1').authState, 'signed_in');
    const onDisk = await fsp.readFile(path.join(dataDir, 'sessions.enc.json'), 'utf8');
    assert.equal(onDisk.includes('aws-ds-access-token=def'), false, 'cookie must stay sealed');
    assert.equal(onDisk.includes('mbtc'), false, 'mbtc must stay sealed');

    // A wsUrl outside quick.aws.com is refused even when the keeper is trusted.
    const hostile = await fetch(`${gw.baseUrl}/admin/api/keeper/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...keeperAuth },
      body: JSON.stringify({ accountId: 'acc-2', cookieHeader: COOKIE, wsUrl: 'wss://evil.example/ws' }),
    });
    assert.equal(hostile.status, 400);
    assert.match(await hostile.text(), /WS_URL_HOST_NOT_ALLOWED/);

    const missingCookie = await fetch(`${gw.baseUrl}/admin/api/keeper/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...keeperAuth },
      body: JSON.stringify({ accountId: 'acc-2' }),
    });
    assert.equal(missingCookie.status, 400);
  } finally {
    await gw.close();
    await keeper.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('keeper work queue: opt-in only, and only accounts that actually need a session', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-work-'));
  const gw = await startGateway({ dataDir });
  try {
    // Default setting is `off`: the keeper must not start a browser behind the operator's back.
    let work = await (await fetch(`${gw.baseUrl}/admin/api/keeper/work`, { headers: keeperAuth })).json();
    assert.equal(work.enabled, false);
    assert.deepEqual(work.accounts, []);

    const patched = await gw.admin('/admin/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ sessionAutomation: 'reactive' }),
    });
    const patchedText = await patched.text();
    assert.equal(patched.status, 200, patchedText);
    assert.equal(JSON.parse(patchedText).settings.sessionAutomation, 'reactive');

    // A fresh live-mode account has no wsUrl yet → that is work for the keeper.
    await gw.accounts.persist();
    work = await (await fetch(`${gw.baseUrl}/admin/api/keeper/work`, { headers: keeperAuth })).json();
    assert.equal(work.enabled, true);
    assert.deepEqual(work.accounts.map((a) => [a.accountId, a.needs]), [
      ['acc-1', 'missing_ws'],
      ['acc-2', 'missing_ws'],
    ]);

    await gw.accounts.markReauthRequired('acc-1', 'UPSTREAM_SESSION_EXPIRED');
    work = await (await fetch(`${gw.baseUrl}/admin/api/keeper/work`, { headers: keeperAuth })).json();
    assert.equal(work.accounts.find((a) => a.accountId === 'acc-1').needs, 'reauth');

    // An invalid automation value is rejected before it reaches state.json.
    const rejected = await gw.admin('/admin/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ sessionAutomation: 'proactive' }),
    });
    assert.equal(rejected.status, 400);
    assert.match(await rejected.text(), /INVALID_SETTING/);
  } finally {
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('keeper work queue: metadata expiry becomes reauth_due without changing authState (B7)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-work-due-'));
  const gw = await startGateway({ dataDir });
  try {
    await gw.admin('/admin/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ sessionAutomation: 'reactive' }),
    });
    const now = Date.now();
    const WS2 = VALID_WS_URL.replace('/account/123/', '/account/999/');
    // The vault refuses a newly stored expiry <1h away (floor guard), so temporarily set its clock
    // 1h in the past to persist a legitimate within-lead expiry (now+10m / now+5m).
    const realVaultNow = gw.sessionVault.now;
    gw.sessionVault.now = () => now - 60 * 60_000;
    try {
      await gw.sessionVault.put('acc-1', {
        cookieHeader: COOKIE,
        wsUrl: VALID_WS_URL,
        upstreamAccountId: '123',
        sessionExpiresAt: now + 10 * 60_000,
      });
      await gw.accounts.addAccount('acc-3', { label: 'three', credentials: { accessToken: 'tok-3' } });
      await gw.sessionVault.put('acc-3', {
        cookieHeader: COOKIE,
        sessionExpiresAt: now + 60_000, // due AND no wsUrl: reauth_due must win over missing_ws
      });
    } finally {
      gw.sessionVault.now = realVaultNow;
    }
    await gw.sessionVault.put('acc-2', {
      cookieHeader: COOKIE,
      wsUrl: WS2,
      upstreamAccountId: '999',
      sessionExpiresAt: now + 2 * 60 * 60_000,
    });

    const work = await (await fetch(`${gw.baseUrl}/admin/api/keeper/work`, { headers: keeperAuth })).json();
    const byId = Object.fromEntries(work.accounts.map((a) => [a.accountId, a]));
    assert.equal(byId['acc-1'].needs, 'reauth_due');
    assert.equal(byId['acc-1'].sessionExpiresAt, now + 10 * 60_000);
    assert.equal(byId['acc-2'], undefined, 'a session far from expiry is not work');
    assert.equal(byId['acc-3'].needs, 'reauth_due', 'due wins over missing_ws so no wasted headless refresh');
    assert.equal(gw.accounts.getAccount('acc-1').authState, 'signed_in',
      'C2: metadata expiry never mutates authState');

    // Already expired is also due (not only the within-lead window).
    await gw.sessionVault.put('acc-1', {
      cookieHeader: COOKIE,
      wsUrl: VALID_WS_URL,
      upstreamAccountId: '123',
      sessionExpiresAt: now - 60_000,
    });
    const work2 = await (await fetch(`${gw.baseUrl}/admin/api/keeper/work`, { headers: keeperAuth })).json();
    assert.equal(work2.accounts.find((a) => a.accountId === 'acc-1').needs, 'reauth_due');
  } finally {
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('admin keeper panel: status, refresh, cancel, and a clear answer when the sidecar is down', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-admin-'));
  const keeper = await startFakeKeeper();
  const gw = await startGateway({ keeperUrl: keeper.url, dataDir });
  try {
    const statusRes = await gw.admin('/admin/api/keeper');
    assert.equal(statusRes.status, 200);
    const status = await statusRes.json();
    assert.equal(status.configured, true);
    assert.equal(status.reachable, true);
    assert.equal(status.status.state, 'live');
    assert.equal(status.automation, 'off');
    assert.equal(status.hint, null);

    // Review R34: the gateway refuses the CDP sign-in path outright (no UI offers it any more), so
    // this test uses the mode the UI actually sends. The forwarding contract is what is under test
    // here, not which Chrome flags a sign-in ends up with.
    const refresh = await gw.admin('/admin/api/keeper/refresh', {
      method: 'POST',
      body: JSON.stringify({ accountId: 'acc-1', mode: 'seed' }),
    });
    assert.equal(refresh.status, 202);
    // R24-B: the gateway also tells the keeper which AWS account this record expects.
    assert.deepEqual(keeper.calls.at(-1), {
      kind: 'refresh', accountId: 'acc-1', mode: 'seed',
      expectedUpstreamAccountId: null, boundUpstreamAccountIds: [],
    });

    // And the CDP path is refused with an actionable code, not a generic error.
    const cdp = await gw.admin('/admin/api/keeper/refresh', {
      method: 'POST',
      body: JSON.stringify({ accountId: 'acc-1', mode: 'login' }),
    });
    assert.equal(cdp.status, 403);
    assert.equal((await cdp.json()).error.code, 'KEEPER_CDP_LOGIN_DISABLED');

    const unknown = await gw.admin('/admin/api/keeper/refresh', {
      method: 'POST',
      body: JSON.stringify({ accountId: 'nope', mode: 'refresh' }),
    });
    assert.equal(unknown.status, 404);

    const cancel = await gw.admin('/admin/api/keeper/cancel', { method: 'POST', body: '{}' });
    assert.equal(cancel.status, 200);
    assert.deepEqual(keeper.calls.at(-1), { kind: 'cancel' });

    // Mutating keeper calls still require the admin CSRF token (UI path only).
    const noCsrf = await fetch(`${gw.baseUrl}/admin/api/keeper/refresh`, {
      method: 'POST',
      headers: { cookie: (await gw.admin('/admin/api/keeper')).headers.get('cookie') ?? '', origin: gw.baseUrl, 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'acc-1', mode: 'refresh' }),
    });
    assert.equal(noCsrf.status, 401);
  } finally {
    await gw.close();
    await keeper.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }

  // Sidecar down: the panel still renders and says what to do.
  const dir2 = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-admin2-'));
  const deadKeeper = await startFakeKeeper();
  const deadUrl = deadKeeper.url;
  await deadKeeper.close();
  const gw2 = await startGateway({ keeperUrl: deadUrl, dataDir: dir2 });
  try {
    const res = await gw2.admin('/admin/api/keeper');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.reachable, false);
    assert.equal(body.error.code, 'KEEPER_UNREACHABLE');
    assert.match(body.hint, /npm run keeper/);

    const refresh = await gw2.admin('/admin/api/keeper/refresh', {
      method: 'POST',
      body: JSON.stringify({ accountId: 'acc-1', mode: 'refresh' }),
    });
    assert.equal(refresh.status, 503);
    assert.match(await refresh.text(), /KEEPER_UNREACHABLE/);
  } finally {
    await gw2.close();
    await fsp.rm(dir2, { recursive: true, force: true });
  }
});

test('keeper panel: a token mismatch reports "running, unauthorized" instead of "not running" (R28-A)', async () => {
  // The keeper answers 401 when the shared token disagrees. That response PROVES the sidecar is up,
  // so telling the operator to restart it (the old behaviour) sent them in a loop: restarting with
  // the same stale token produces the same 401 forever.
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-unauth-'));
  const keeper = await startFakeKeeper({ token: 'a-different-shared-token-000000' });
  const gw = await startGateway({ keeperUrl: keeper.url, dataDir });
  try {
    const res = await gw.admin('/admin/api/keeper');
    assert.equal(res.status, 200);
    const body = await res.json();
    // `reachable` stays boolean for contract compatibility: the process answered.
    assert.equal(body.reachable, true);
    assert.equal(body.authOk, false);
    assert.equal(body.error.code, 'KEEPER_UNAUTHORIZED');
    assert.equal(body.status, null);
    // The hint must point at the token, never at "start the sidecar".
    assert.doesNotMatch(body.hint, /Start the sidecar/);
    assert.match(body.hint, /keeper:init -- --force/);
    assert.match(body.hint, /restart BOTH/i);
  } finally {
    await gw.close();
    await keeper.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('keeper panel: a healthy keeper reports authOk true so the UI cannot misread it', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-authok-'));
  const keeper = await startFakeKeeper();
  const gw = await startGateway({ keeperUrl: keeper.url, dataDir });
  try {
    const body = await (await gw.admin('/admin/api/keeper')).json();
    assert.equal(body.reachable, true);
    assert.equal(body.authOk, true);
    assert.equal(body.error, null);
    assert.equal(body.hint, null);
  } finally {
    await gw.close();
    await keeper.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('keeper sidecar: one refresh pushes a session into the gateway and reports live', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-e2e-'));
  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-profile-'));
  const gw = await startGateway({ dataDir });
  const closed = [];
  let harvestedFor = 0;
  const keeper = createKeeper({
    config: {
      url: 'http://127.0.0.1:0',
      gateway: gw.baseUrl,
      token: KEEPER_TOKEN,
      tokenSource: 'test',
      profileRoot: profileDir,
      legacyProfileDir: null,
      chromePath: '/fake/chrome',
      armed: true,
      mode: 'reactive',
      pollMs: 20_000,
      loginTimeoutMs: 1_000,
      harvestTimeoutMs: 1_000,
      maxLaunchesPerHour: 10,
      // Review R34: the CDP sign-in path is now opt-in. These contract tests exercise it directly,
      // so they opt in explicitly — the UI no longer can.
      allowCdpLogin: true,
      cooldownMs: 60_000,
    },
    deps: {
      log: () => {},
      platform: 'linux',
      launchChrome: async () => ({
        child: null,
        pid: 4242,
        port: 1,
        cdpBase: 'http://127.0.0.1:1',
        browserPath: '/devtools/browser/x',
        exited: new Promise(() => {}),
        headless: true,
      }),
      cdpListTargets: async () => [{ type: 'page', url: 'https://quick.aws.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/1' }],
      openCdp: async () => ({
        // The readiness wait asks for the current URL; a brand-new target has none for a moment.
        send: async (method) => (method === 'Page.getNavigationHistory'
          ? { currentIndex: 0, entries: [{ url: 'https://quick.aws.com/' }] }
          : {}),
        on: () => () => {},
        close: () => {},
      }),
      // Each account gets its own AWS account id: one AWS account may only be bound to one record
      // (review R19-C), and this test does a second run for acc-2.
      harvestSession: async () => {
        harvestedFor += 1;
        return {
          ok: true,
          cookieHeader: COOKIE,
          cookieNames: ['aws-ds-access-token', 'sessionid'],
          wsUrl: harvestedFor === 1 ? VALID_WS_URL : VALID_WS_URL.replace('/account/123/', '/account/999/'),
          csrfToken: 'TOK=',
          capturedAt: Date.now(),
        };
      },
      closeChrome: async (handle) => {
        closed.push(Boolean(handle));
        return { closed: true, forced: false };
      },
      waitForSignIn: async () => ({ state: 'signed_in', reason: 'OK', waitedMs: 0 }),
    },
  });

  const entry = createKeeperServer({ keeper, token: KEEPER_TOKEN, port: 0, log: () => {} });
  const address = await entry.listen();
  const keeperBase = `http://127.0.0.1:${address.port}`;

  try {
    // The keeper's own API requires its token and refuses a spoofed Host.
    const noToken = await fetch(`${keeperBase}/status`);
    assert.equal(noToken.status, 401);
    const statusRes = await fetch(`${keeperBase}/status`, { headers: keeperAuth });
    assert.equal(statusRes.status, 200);
    const status = await statusRes.json();
    assert.equal(status.configured, true);
    assert.equal(status.state, 'stale');

    const snapshot = await keeper.runOnce({ accountId: 'acc-1', mode: 'refresh' });
    assert.equal(snapshot.state, 'live', JSON.stringify(snapshot));
    assert.equal(snapshot.lastSession.cookieCount, 2);
    assert.deepEqual(closed, [true], 'the browser is always closed, even on success');

    const stored = await gw.sessionVault.describe('acc-1');
    assert.equal(stored.stored, true);
    assert.equal(stored.hasWsUrl, true);
    assert.equal(gw.accounts.getAccount('acc-1').authState, 'signed_in');

    // Refresh-now through the HTTP API (manual) works even inside the cooldown window.
    const refreshed = await fetch(`${keeperBase}/refresh`, {
      method: 'POST',
      headers: { ...keeperAuth, 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'acc-2', mode: 'refresh' }),
    });
    assert.equal(refreshed.status, 202);
    await keeper.running;
    const afterManual = await (await fetch(`${keeperBase}/status`, { headers: keeperAuth })).json();
    assert.equal(afterManual.state, 'live');
    assert.equal(afterManual.lastSession.accountId, 'acc-2');

    const cancel = await fetch(`${keeperBase}/cancel`, { method: 'POST', headers: keeperAuth });
    assert.equal(cancel.status, 200);
  } finally {
    await entry.close();
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
    await fsp.rm(profileDir, { recursive: true, force: true });
  }
});

test('keeper API: /refresh rejects an unknown mode instead of falling into the headed branch (R30)', async () => {
  // `mode` decides headed vs headless (`headless: mode !== 'login'`), so a typo from a script must be
  // refused rather than coerced: anything that is not 'refresh' used to reach runOnce and could open
  // a window nobody asked for.
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-mode-'));
  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-mode-profile-'));
  const gw = await startGateway({ dataDir });
  const launched = [];
  const launchedModes = [];
  const keeper = createKeeper({
    config: {
      url: 'http://127.0.0.1:0',
      gateway: gw.baseUrl,
      token: KEEPER_TOKEN,
      tokenSource: 'test',
      profileRoot: profileDir,
      legacyProfileDir: null,
      chromePath: '/fake/chrome',
      armed: true,
      mode: 'reactive',
      pollMs: 20_000,
      loginTimeoutMs: 1_000,
      harvestTimeoutMs: 1_000,
      maxLaunchesPerHour: 10,
      // Review R34: the CDP sign-in path is now opt-in. These contract tests exercise it directly,
      // so they opt in explicitly — the UI no longer can.
      allowCdpLogin: true,
      cooldownMs: 0,
    },
    deps: {
      log: () => {},
      platform: 'linux',
      launchChrome: async ({ headless, mode }) => {
        launched.push(Boolean(headless));
        launchedModes.push(mode ?? 'harvest');
        return {
          child: null,
          pid: 4242,
          port: 1,
          cdpBase: 'http://127.0.0.1:1',
          browserPath: '/devtools/browser/x',
          exited: new Promise(() => {}),
          headless: Boolean(headless),
        };
      },
      cdpListTargets: async () => [{ type: 'page', url: 'https://quick.aws.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/1' }],
      openCdp: async () => ({
        send: async (method) => (method === 'Page.getNavigationHistory'
          ? { currentIndex: 0, entries: [{ url: 'https://quick.aws.com/' }] }
          : {}),
        on: () => () => {},
        close: () => {},
      }),
      harvestSession: async () => ({
        ok: true,
        cookieHeader: COOKIE,
        cookieNames: ['sessionid'],
        wsUrl: VALID_WS_URL,
        csrfToken: 'TOK=',
        capturedAt: Date.now(),
      }),
      closeChrome: async () => ({ closed: true, forced: false }),
      waitForSignIn: async () => ({ state: 'signed_in', reason: 'OK', waitedMs: 0 }),
    },
  });

  const entry = createKeeperServer({ keeper, token: KEEPER_TOKEN, port: 0, log: () => {} });
  const address = await entry.listen();
  const keeperBase = `http://127.0.0.1:${address.port}`;
  const postRefresh = (body) => fetch(`${keeperBase}/refresh`, {
    method: 'POST',
    headers: { ...keeperAuth, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  try {
    // Every non-whitelisted value is a 400 AND must not reach the browser.
    for (const bad of ['auto', 'headless', 'Login', '', 123, true, null, {}]) {
      const res = await postRefresh({ accountId: 'acc-1', mode: bad });
      assert.equal(res.status, 400, `mode ${JSON.stringify(bad)} must be rejected`);
      const payload = await res.json();
      assert.equal(payload.error.code, 'INVALID_MODE');
    }
    assert.deepEqual(launched, [], 'a rejected mode must never launch a browser');

    // A missing mode defaults to the headless refresh path.
    const omitted = await postRefresh({ accountId: 'acc-1' });
    assert.equal(omitted.status, 202);
    await keeper.running;
    assert.deepEqual(launched, [true], 'omitted mode ⇒ headless refresh');

    // An explicit 'login' is still allowed (that is the operator's Sign in button) and is headed.
    const loginRes = await postRefresh({ accountId: 'acc-2', mode: 'login' });
    assert.equal(loginRes.status, 202, `login must be accepted when allowCdpLogin is on; got ${JSON.stringify(await loginRes.clone().json().catch(() => null))}`);
    await keeper.running;
    assert.deepEqual(launched, [true, false], "explicit 'login' ⇒ headed");

    // Neon R31: 'seed' is whitelisted and reaches the launcher as a headed browser whose mode is
    // 'seed' — the flag set (no debug socket) is asserted in the chrome unit tests.
    launchedModes.length = 0;
    const seedRes = await postRefresh({ accountId: 'acc-3', mode: 'seed' });
    assert.equal(seedRes.status, 202);
    await keeper.running;
    assert.deepEqual(launchedModes, ['seed'], "'seed' ⇒ a clean headed Chrome, not a harvest run");
    assert.equal(launched[launched.length - 1], false, "'seed' is never headless");
  } finally {
    await entry.close();
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
    await fsp.rm(profileDir, { recursive: true, force: true });
  }
});

test('keeper sidecar: interactive login tolerates the IdP page, a background refresh parks in needs_login (R11-C)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-idp-'));
  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-idp-profile-'));
  const gw = await startGateway({ dataDir });
  const keeper = createKeeper({
    config: {
      url: 'http://127.0.0.1:0',
      gateway: gw.baseUrl,
      token: KEEPER_TOKEN,
      tokenSource: 'test',
      profileRoot: profileDir,
      legacyProfileDir: null,
      chromePath: '/fake/chrome',
      armed: true,
      mode: 'reactive',
      pollMs: 20_000,
      loginTimeoutMs: 1_000,
      harvestTimeoutMs: 1_000,
      maxLaunchesPerHour: 10,
      // Review R34: the CDP sign-in path is now opt-in. These contract tests exercise it directly,
      // so they opt in explicitly — the UI no longer can.
      allowCdpLogin: true,
      cooldownMs: 60_000,
    },
    deps: {
      log: () => {},
      platform: 'linux',
      launchChrome: async () => ({ child: null, pid: 1, port: 1, cdpBase: 'http://127.0.0.1:1', browserPath: '/b', exited: Promise.resolve(), headless: false }),
      cdpListTargets: async () => [{ type: 'page', url: 'https://signin.aws.amazon.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/1' }],
      openCdp: async () => ({
        // The readiness wait asks for the current URL; a brand-new target has none for a moment.
        send: async (method) => (method === 'Page.getNavigationHistory'
          ? { currentIndex: 0, entries: [{ url: 'https://quick.aws.com/' }] }
          : {}),
        on: () => () => {},
        close: () => {},
      }),
      harvestSession: async () => ({ ok: false, code: 'KEEPER_SIGNED_OUT', reason: 'AWS_SIGNIN_REDIRECT' }),
      closeChrome: async () => ({ closed: true, forced: false }),
      waitForSignIn: async () => ({ state: 'needs_login', reason: 'AWS_SIGNIN_REDIRECT', waitedMs: 10 }),
    },
  });

  try {
    // R11-C: during an INTERACTIVE login the IdP page is normal, so a login that ends without a
    // session is a transient timeout (retryable), not a terminal `needs_login`.
    const snapshot = await keeper.runOnce({ accountId: 'acc-1', mode: 'login' });
    assert.equal(snapshot.state, 'stale');
    assert.equal(snapshot.lastError.code, 'KEEPER_LOGIN_TIMEOUT');
    assert.equal(keeper.state.canLaunch().code, 'KEEPER_BACKOFF');

    // A BACKGROUND refresh that lands on the IdP is terminal: zero retries, no window popping up.
    keeper.state.clearBackoff();
    const background = await keeper.runOnce({ accountId: 'acc-1', mode: 'refresh' });
    assert.equal(background.state, 'needs_login');
    assert.equal(keeper.state.canLaunch().code, 'KEEPER_NEEDS_LOGIN');
    assert.equal(keeper.state.canLaunch({ manual: true }).ok, true, 'Re-authenticate is always allowed');

    // Nothing was imported, and the account keeps its previous auth state.
    const stored = await gw.sessionVault.describe('acc-1');
    assert.equal(stored.stored, false);
  } finally {
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
    await fsp.rm(profileDir, { recursive: true, force: true });
  }
});

test('keeper arm: bounded runtime arming is exposed through the admin API (R11-B)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-arm-'));
  const keeper = await startFakeKeeper();
  const gw = await startGateway({ keeperUrl: keeper.url, dataDir });
  try {
    const armed = await gw.admin('/admin/api/keeper/arm', {
      method: 'POST',
      body: JSON.stringify({ ttlMs: 15 * 60_000 }),
    });
    assert.equal(armed.status, 200, await armed.text());
    assert.deepEqual(keeper.calls.at(-1), { kind: 'arm' });

    // Arming without the admin CSRF token is refused (UI-only capability).
    const noCsrf = await fetch(`${gw.baseUrl}/admin/api/keeper/arm`, {
      method: 'POST',
      headers: { cookie: '', origin: gw.baseUrl, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(noCsrf.status, 401);
  } finally {
    await gw.close();
    await keeper.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('add-account flow: a refused launch must not leave a sessionless duplicate (R11-A)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-rollback-'));
  const keeper = await startFakeKeeper({ refuseRefresh: 'KEEPER_NOT_ARMED' });
  const gw = await startGateway({ keeperUrl: keeper.url, dataDir });
  const before = gw.accounts.listAccounts().length;
  try {
    // This is exactly what the UI does: create, then ask the keeper, then roll back on refusal.
    const created = await gw.admin('/admin/api/accounts', {
      method: 'POST',
      body: JSON.stringify({ label: 'ui-test', accessToken: 'cookie-session' }),
    });
    const createdText = await created.text();
    assert.equal(created.status, 201, createdText);
    const accountId = JSON.parse(createdText).account.accountId;
    assert.equal(gw.accounts.listAccounts().length, before + 1);

    const refused = await gw.admin('/admin/api/keeper/refresh', {
      method: 'POST',
      body: JSON.stringify({ accountId, mode: 'seed' }),
    });
    assert.equal(refused.status, 409);
    assert.match(await refused.text(), /KEEPER_NOT_ARMED/);

    const rolledBack = await gw.admin(`/admin/api/accounts/${accountId}`, { method: 'DELETE' });
    assert.equal(rolledBack.status, 200, await rolledBack.text());
    assert.equal(gw.accounts.listAccounts().length, before, 'retry starts clean, no duplicate');
  } finally {
    await gw.close();
    await keeper.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('keeper session import: the AWS account id from the socket is visible, and a switch is detectable (R11-C)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-id-'));
  const keeper = await startFakeKeeper();
  const gw = await startGateway({ keeperUrl: keeper.url, dataDir });
  try {
    const push = (wsUrl) => fetch(`${gw.baseUrl}/admin/api/keeper/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...keeperAuth },
      body: JSON.stringify({ accountId: 'acc-1', cookieHeader: COOKIE, wsUrl }),
    });

    const first = await push(VALID_WS_URL);
    const firstText = await first.text();
    assert.equal(first.status, 201, firstText);
    assert.equal(JSON.parse(firstText).upstreamAccountId, '123');
    assert.equal((await gw.sessionVault.describe('acc-1')).upstreamAccountId, '123');

    // A keeper profile that signs in to a DIFFERENT AWS account overwrites the id: the UI can see it.
    const other = VALID_WS_URL.replace('/account/123/', '/account/999/').replace('awsAccountId=123', 'awsAccountId=999');
    const second = await push(other);
    const secondText = await second.text();
    assert.equal(second.status, 201, secondText);
    const secondBody = JSON.parse(secondText);
    assert.equal(secondBody.upstreamAccountId, '999');
    // Review R11-C: a rebind onto a different AWS account is flagged, never silent.
    assert.equal(secondBody.upstreamAccountChanged, true);
    assert.equal(secondBody.previousUpstreamAccountId, '123');

    // Re-importing the SAME account is not a change (no false alarm on every refresh).
    const again = await push(other);
    const againBody = JSON.parse(await again.text());
    assert.equal(againBody.upstreamAccountChanged, false);
  } finally {
    await gw.close();
    await keeper.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('keeper sidecar: Retry right after a timeout is accepted, not blocked by backoff (R12-2)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-retry-'));
  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-retry-profile-'));
  const gw = await startGateway({ dataDir });
  let run = 0;
  const keeper = createKeeper({
    config: {
      url: 'http://127.0.0.1:0',
      gateway: gw.baseUrl,
      token: KEEPER_TOKEN,
      tokenSource: 'test',
      profileRoot: profileDir,
      legacyProfileDir: null,
      chromePath: '/fake/chrome',
      armed: true,
      mode: 'reactive',
      pollMs: 20_000,
      loginTimeoutMs: 1_000,
      harvestTimeoutMs: 1_000,
      maxLaunchesPerHour: 10,
      // Review R34: the CDP sign-in path is now opt-in. These contract tests exercise it directly,
      // so they opt in explicitly — the UI no longer can.
      allowCdpLogin: true,
      cooldownMs: 60_000,
    },
    deps: {
      log: () => {},
      platform: 'linux',
      launchChrome: async () => ({ child: null, pid: 1, port: 1, cdpBase: 'http://127.0.0.1:1', browserPath: '/b', exited: Promise.resolve(), headless: false }),
      cdpListTargets: async () => [{ type: 'page', url: 'https://quick.aws.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/1' }],
      openCdp: async () => ({
        send: async (method) => (method === 'Page.getNavigationHistory'
          ? { currentIndex: 0, entries: [{ url: 'https://quick.aws.com/' }] }
          : {}),
        on: () => () => {},
        close: () => {},
      }),
      // First attempt fails transiently (no socket after reload), the retry succeeds.
      harvestSession: async () => {
        run += 1;
        if (run === 1) return { ok: false, code: 'KEEPER_WS_URL_TIMEOUT', reason: 'NO_SOCKET_AFTER_RELOAD' };
        return { ok: true, cookieHeader: COOKIE, cookieNames: ['sessionid'], wsUrl: VALID_WS_URL, csrfToken: 'TOK=', capturedAt: Date.now() };
      },
      closeChrome: async () => ({ closed: true, forced: false }),
      waitForSignIn: async () => ({ state: 'needs_login', reason: 'AWS_SIGNIN_REDIRECT', waitedMs: 5 }),
    },
  });
  const entry = createKeeperServer({ keeper, token: KEEPER_TOKEN, port: 0, log: () => {} });
  const address = await entry.listen();
  const keeperBase = `http://127.0.0.1:${address.port}`;
  const post = (path, body) => fetch(`${keeperBase}${path}`, {
    method: 'POST',
    headers: { ...keeperAuth, 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });

  try {
    await keeper.runOnce({ accountId: 'acc-1', mode: 'refresh' });
    const afterFail = await (await fetch(`${keeperBase}/status`, { headers: keeperAuth })).json();
    assert.equal(afterFail.state, 'stale');
    assert.ok(afterFail.nextAttemptAt, 'a backoff window is set after a transient failure');

    // Exactly what the dialog's Retry button does.
    const retry = await post('/refresh', { accountId: 'acc-1', mode: 'refresh' });
    assert.equal(retry.status, 202, await retry.text());
    await keeper.running;
    const done = await (await fetch(`${keeperBase}/status`, { headers: keeperAuth })).json();
    assert.equal(done.state, 'live');
  } finally {
    await entry.close();
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
    await fsp.rm(profileDir, { recursive: true, force: true });
  }
});

test('keeper sidecar: the auto-poller never fights an in-flight run (R13-C) and cancel awaits teardown (R13-B)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-poll-'));
  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-poll-profile-'));
  const gw = await startGateway({ dataDir });
  const launches = [];
  let closeCalls = 0;
  const keeper = createKeeper({
    config: {
      url: 'http://127.0.0.1:0',
      gateway: gw.baseUrl,
      token: KEEPER_TOKEN,
      tokenSource: 'test',
      profileRoot: profileDir,
      legacyProfileDir: null,
      chromePath: '/fake/chrome',
      armed: true,
      mode: 'reactive',
      pollMs: 20_000,
      loginTimeoutMs: 1_000,
      harvestTimeoutMs: 1_000,
      maxLaunchesPerHour: 10,
      // Review R34: the CDP sign-in path is now opt-in. These contract tests exercise it directly,
      // so they opt in explicitly — the UI no longer can.
      allowCdpLogin: true,
      cooldownMs: 60_000,
    },
    deps: {
      log: () => {},
      platform: 'linux',
      launchChrome: async () => {
        launches.push(Date.now());
        return { child: null, pid: 1, port: 1, cdpBase: 'http://127.0.0.1:1', browserPath: '/b', exited: Promise.resolve(), headless: false };
      },
      cdpListTargets: async () => [{ type: 'page', url: 'https://quick.aws.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/1' }],
      openCdp: async () => ({
        send: async (method) => (method === 'Page.getNavigationHistory'
          ? { currentIndex: 0, entries: [{ url: 'https://quick.aws.com/' }] }
          : {}),
        on: () => () => {},
        close: () => {},
      }),
      // Park the run so it is genuinely in flight while the poller ticks.
      harvestSession: () => new Promise((resolve) => setTimeout(() => resolve({ ok: false, code: 'KEEPER_WS_URL_TIMEOUT' }), 150)),
      closeChrome: async () => {
        closeCalls += 1;
        return { closed: true, forced: true };
      },
      waitForSignIn: async ({ timeoutMs }) => new Promise((resolve) => setTimeout(
        () => resolve({ state: 'signed_in', reason: 'OK', waitedMs: timeoutMs }),
        150
      )),
    },
  });

  try {
    // Start a manual login run and let it reach `waiting_login`.
    keeper.requestRefresh({ accountId: 'acc-1', mode: 'login' });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(keeper.status().state, 'waiting_login');

    // Auto-poll ticks while the run is parked: no launch, no conflict, no log spam.
    await keeper.tick();
    await keeper.tick();
    assert.equal(launches.length, 1, 'the poller must not start a second browser');

    // Cancel must return only after the browser is closed, so an immediate retry cannot race the lock.
    const snapshot = await keeper.cancel();
    assert.equal(closeCalls, 1);
    assert.equal(snapshot.busy, false);
    assert.notEqual(snapshot.lastError?.code, 'KEEPER_CANCEL_INCOMPLETE');
  } finally {
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
    await fsp.rm(profileDir, { recursive: true, force: true });
  }
});

test('vault: an AWS-account rebind is flagged once and only once (R11-C, no false alarm)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-rebind-'));
  const vault = new SessionVault({ dataDir });
  try {
    const first = await vault.put('acc-1', {
      cookieHeader: COOKIE,
      wsUrl: VALID_WS_URL,
      upstreamAccountId: '123',
    });
    assert.equal(first.upstreamAccountId, '123');
    assert.equal(first.upstreamAccountIdChanged, false, 'first import is not a change');

    const same = await vault.put('acc-1', {
      cookieHeader: COOKIE,
      wsUrl: VALID_WS_URL.replace('mbtc=TOK%3D', 'mbtc=NEW'),
      upstreamAccountId: '123',
    });
    assert.equal(same.upstreamAccountIdChanged, false, 'refreshing the same account must stay quiet');

    const changed = await vault.put('acc-1', {
      cookieHeader: COOKIE,
      wsUrl: VALID_WS_URL.replace('/account/123/', '/account/999/'),
      upstreamAccountId: '999',
    });
    assert.equal(changed.upstreamAccountIdChanged, true);
    assert.equal(changed.previousUpstreamAccountId, '123');
    assert.equal(changed.upstreamAccountId, '999');
    // The id is metadata only; the cookie itself stays sealed.
    const onDisk = await fsp.readFile(path.join(dataDir, 'sessions.enc.json'), 'utf8');
    assert.equal(onDisk.includes('aws-ds-access-token=def'), false);
    assert.equal(onDisk.includes('999'), true, 'the AWS account id is intentionally visible metadata');
  } finally {
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('accounts: label is the natural key server-side — reuse or 409, never a duplicate (R14-A)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-label-'));
  const gw = await startGateway({ dataDir });
  const create = (body) => gw.admin('/admin/api/accounts', { method: 'POST', body: JSON.stringify(body) });
  try {
    const before = gw.accounts.listAccounts().length;

    const first = await create({ label: 'Prod', accessToken: 'cookie-session' });
    const firstText = await first.text();
    assert.equal(first.status, 201, firstText);
    const firstBody = JSON.parse(firstText);
    assert.equal(firstBody.created, true);

    // Two tabs racing: the second one must land on the SAME record (upsert is the default now).
    const second = await create({ label: '  prod  ', accessToken: 'cookie-session' });
    const secondText = await second.text();
    assert.equal(second.status, 200, secondText);
    const secondBody = JSON.parse(secondText);
    assert.equal(secondBody.created, false);
    assert.equal(secondBody.reusedByLabel, true);
    assert.equal(secondBody.account.accountId, firstBody.account.accountId);
    assert.equal(gw.accounts.listAccounts().length, before + 1, 'no duplicate created');

    // Re-using must not clobber the working account: it stays signed in and keeps its identity.
    assert.equal(secondBody.account.authState, 'signed_in');
    assert.equal(secondBody.account.accountId, firstBody.account.accountId);

    // Strict create-only stays available for scripted callers that want the 409.
    const conflict = await create({ label: 'PROD', reuseByLabel: false, accessToken: 'cookie-session' });
    assert.equal(conflict.status, 409);
    assert.match(await conflict.text(), /ACCOUNT_LABEL_EXISTS/);
    assert.equal(gw.accounts.listAccounts().length, before + 1);

    // A blank label is refused instead of silently becoming a random `acc_…` name (R18-C).
    const blank = await create({ label: '   ', accessToken: 'cookie-session' });
    assert.equal(blank.status, 400);
    assert.match(await blank.text(), /ACCOUNT_LABEL_REQUIRED/);

    // The same label with the SAME accountId is an update, not a conflict (keeper retry path).
    const again = await create({ accountId: firstBody.account.accountId, label: 'Prod', accessToken: 'cookie-session' });
    assert.equal(again.status, 201, await again.text());
    assert.equal(gw.accounts.listAccounts().length, before + 1);
  } finally {
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('keeper sidecar: cancel is audited with who asked, and a no-op cancel is harmless (R15)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-audit-'));
  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-audit-profile-'));
  const gw = await startGateway({ dataDir });
  const logs = [];
  const keeper = createKeeper({
    config: {
      url: 'http://127.0.0.1:0',
      gateway: gw.baseUrl,
      token: KEEPER_TOKEN,
      tokenSource: 'test',
      profileRoot: profileDir,
      legacyProfileDir: null,
      chromePath: '/fake/chrome',
      armed: true,
      mode: 'reactive',
      pollMs: 20_000,
      loginTimeoutMs: 1_000,
      harvestTimeoutMs: 1_000,
      maxLaunchesPerHour: 10,
      // Review R34: the CDP sign-in path is now opt-in. These contract tests exercise it directly,
      // so they opt in explicitly — the UI no longer can.
      allowCdpLogin: true,
      cooldownMs: 60_000,
    },
    deps: {
      log: (level, message, extra) => logs.push({ level, message, extra }),
      platform: 'linux',
      launchChrome: async () => ({ child: null, pid: 1, port: 1, cdpBase: 'http://127.0.0.1:1', browserPath: '/b', exited: Promise.resolve(), headless: false }),
      cdpListTargets: async () => [{ type: 'page', url: 'https://quick.aws.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/1' }],
      openCdp: async () => ({
        send: async (method) => (method === 'Page.getNavigationHistory'
          ? { currentIndex: 0, entries: [{ url: 'https://quick.aws.com/' }] }
          : {}),
        on: () => () => {},
        close: () => {},
      }),
      harvestSession: () => new Promise((resolve) => setTimeout(() => resolve({ ok: false, code: 'KEEPER_WS_URL_TIMEOUT' }), 200)),
      closeChrome: async () => ({ closed: true, forced: false }),
      waitForSignIn: async () => new Promise((resolve) => setTimeout(
        () => resolve({ state: 'signed_in', reason: 'OK', waitedMs: 0 }),
        200
      )),
    },
  });
  const entry = createKeeperServer({ keeper, token: KEEPER_TOKEN, port: 0, log: () => {} });
  const address = await entry.listen();
  const keeperBase = `http://127.0.0.1:${address.port}`;

  try {
    // Cancelling while idle must not touch state (a stray close event, a double-click, a reload).
    const idle = await fetch(`${keeperBase}/cancel`, { method: 'POST', headers: keeperAuth });
    assert.equal(idle.status, 200);
    const idleBody = await idle.json();
    assert.equal(idleBody.busy, false);
    assert.equal(logs.filter((l) => l.message === 'keeper.cancel_requested').length, 0, 'no run → nothing to audit');

    // A real cancel is audited with the requester, so "Chrome died 4s after launch" is explainable.
    keeper.requestRefresh({ accountId: 'acc-1', mode: 'login' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(keeper.status().state, 'waiting_login');
    const real = await fetch(`${keeperBase}/cancel`, { method: 'POST', headers: keeperAuth });
    assert.equal(real.status, 200);
    const audit = logs.find((l) => l.message === 'keeper.cancel_requested');
    assert.equal(audit.extra.requestedBy, 'http');
    assert.equal(audit.extra.accountId, 'acc-1');
  } finally {
    await entry.close();
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
    await fsp.rm(profileDir, { recursive: true, force: true });
  }
});

test('add account: live mode never shows a sessionless record as healthy, and cleanup only removes those (R18-D/E)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-cleanup-'));
  const synthetic = createSyntheticQuickSuite();
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });
  const sessionVault = new SessionVault({ dataDir });
  const server = createGatewayServer({
    provider,
    pool,
    apiKeys: ['static-key-1'],
    adminSecurity: new AdminSecurity({ adminPassword: '', allowRemote: false }),
    sessionVault,
    // Live transport: an account with no browser session cannot serve a turn.
    transport: { mode: 'quick-live', upstreamMode: 'live', transport: 'websocket' },
    keeperEndpoint: { configured: true, token: KEEPER_TOKEN, tokenSource: 'test', url: new URL('http://127.0.0.1:1'), error: null },
  });
  const { url: baseUrl } = await listenLocal(server); // §33: rendezvous (§30.8)
  const sessionRes = await fetchLoopback(`${baseUrl}/admin/api/session`, { headers: { origin: baseUrl } });
  const cookie = String(sessionRes.headers.get('set-cookie') ?? '').split(';')[0];
  const { csrfToken } = await sessionRes.json();
  const admin = (pathname, init = {}) => fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: {
      cookie,
      origin: baseUrl,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.method && init.method !== 'GET' ? { 'x-csrf-token': csrfToken } : {}),
    },
  });

  try {
    // 1. Creating in live mode without a session tells the truth: reauth_required + needsSession.
    const createRes = await admin('/admin/api/accounts', {
      method: 'POST',
      body: JSON.stringify({ label: 'fresh', accessToken: '' }),
    });
    const createText = await createRes.text();
    assert.equal(createRes.status, 201, createText);
    const created = JSON.parse(createText);
    assert.equal(created.needsSession, true, 'the UI must be told there is no session yet');
    assert.equal(created.account.authState, 'reauth_required', 'not "signed_in" while unroutable');
    assert.equal(created.account.hasSession, false);

    // 2. It is not routable, so /ready stays honest instead of advertising capacity.
    const ready = await (await fetch(`${baseUrl}/ready`)).json();
    assert.equal(ready.eligibleAccounts, 0);

    // 3. A working account (session imported) is never offered for cleanup.
    const okRes = await admin('/admin/api/accounts', {
      method: 'POST',
      body: JSON.stringify({ label: 'working', accessToken: 'cookie-session' }),
    });
    const okBody = JSON.parse(await okRes.text());
    await sessionVault.put(okBody.account.accountId, {
      cookieHeader: COOKIE,
      wsUrl: VALID_WS_URL,
      upstreamAccountId: '123',
    });

    // R19-D2: a just-created account is exempt (the operator may still be pasting its cURL), so the
    // preview is empty right after creation and only offers older orphans.
    const fresh = await (await admin('/admin/api/accounts/sessionless')).json();
    assert.equal(fresh.count, 0, 'a freshly created record is never offered for purge');

    // Age the record past the grace window to exercise the real cleanup path.
    // In-memory only: the record is the same object the manager holds.
    for (const record of accounts.listAccounts()) record.createdAt = Date.now() - 10 * 60_000;

    const list = await (await admin('/admin/api/accounts/sessionless')).json();
    assert.equal(list.count, 1, 'only the sessionless record is listed');
    assert.equal(list.accounts[0].label, 'fresh');

    // 4. Purge requires an explicit confirm, then removes only the sessionless record.
    const noConfirm = await admin('/admin/api/accounts/sessionless/purge', { method: 'POST', body: '{}' });
    assert.equal(noConfirm.status, 400);
    assert.match(await noConfirm.text(), /CONFIRM_REQUIRED/);

    const purge = await admin('/admin/api/accounts/sessionless/purge', {
      method: 'POST',
      body: JSON.stringify({ confirm: true }),
    });
    const purgeBody = await purge.json();
    assert.equal(purgeBody.count, 1);
    assert.equal(accounts.listAccounts().length, 1);
    assert.equal(accounts.listAccounts()[0].label, 'working', 'the working account survived');
    assert.equal((await sessionVault.describe(okBody.account.accountId)).stored, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('import: two local records cannot claim the same AWS account (R19-C)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-awsid-'));
  const keeper = await startFakeKeeper();
  const gw = await startGateway({ keeperUrl: keeper.url, dataDir });
  const push = (accountId, wsUrl) => fetch(`${gw.baseUrl}/admin/api/keeper/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...keeperAuth },
    body: JSON.stringify({ accountId, cookieHeader: COOKIE, wsUrl }),
  });
  try {
    const first = await push('acc-1', VALID_WS_URL);
    assert.equal(first.status, 201, await first.text());

    // Same AWS account into a different local record: refuse instead of double-attributing usage.
    const clash = await push('acc-2', VALID_WS_URL);
    const clashText = await clash.text();
    assert.equal(clash.status, 409, clashText);
    assert.match(clashText, /AWS_ACCOUNT_ALREADY_BOUND/);
    // The body is JSON, so the quoting around the label is escaped.
    assert.match(clashText, /already imported as \\?"main/, 'the message must name the account holding it (label)');
    assert.equal((await gw.sessionVault.describe('acc-2')).stored, false);

    // A different AWS account is fine.
    const other = await push('acc-2', VALID_WS_URL.replace('/account/123/', '/account/999/'));
    assert.equal(other.status, 201, await other.text());

    // Re-importing the SAME account into itself is always allowed (refresh path).
    const same = await push('acc-1', VALID_WS_URL);
    assert.equal(same.status, 201, await same.text());
  } finally {
    await gw.close();
    await keeper.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('R24: the keeper refuses a wrong AWS account before harvesting, and reset wipes one profile', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-r24-'));
  const profileRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-r24-profiles-'));
  const gw = await startGateway({ dataDir });
  let launchedProfile = null;
  const keeper = createKeeper({
    config: {
      url: 'http://127.0.0.1:0',
      gateway: gw.baseUrl,
      token: KEEPER_TOKEN,
      tokenSource: 'test',
      profileRoot,
      legacyProfileDir: null,
      chromePath: '/fake/chrome',
      armed: true,
      mode: 'reactive',
      pollMs: 20_000,
      loginTimeoutMs: 1_000,
      harvestTimeoutMs: 1_000,
      maxLaunchesPerHour: 10,
      // Review R34: the CDP sign-in path is now opt-in. These contract tests exercise it directly,
      // so they opt in explicitly — the UI no longer can.
      allowCdpLogin: true,
      cooldownMs: 60_000,
    },
    deps: {
      log: () => {},
      platform: 'linux',
      launchChrome: async ({ profileDir }) => {
        launchedProfile = profileDir;
        return { child: null, pid: 1, port: 1, cdpBase: 'http://127.0.0.1:1', browserPath: '/b', exited: Promise.resolve(), headless: false };
      },
      cdpListTargets: async () => [{ type: 'page', url: 'https://quick.aws.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/1' }],
      openCdp: async () => ({
        send: async (method) => (method === 'Page.getNavigationHistory'
          ? { currentIndex: 0, entries: [{ url: 'https://quick.aws.com/' }] }
          : {}),
        on: () => () => {},
        close: () => {},
      }),
      // Chrome is signed in as AWS account 469208186571 (the "alpha" one) — the R24 bug.
      harvestSession: async () => ({
        ok: true,
        cookieHeader: COOKIE,
        cookieNames: ['sessionid', 'aws-ds-access-token'],
        wsUrl: VALID_WS_URL.replace('/account/123/', '/account/469208186571/'),
        csrfToken: 'TOK=',
        capturedAt: Date.now(),
      }),
      closeChrome: async () => ({ closed: true, forced: false }),
      waitForSignIn: async () => ({ state: 'signed_in', reason: 'OK', waitedMs: 0 }),
    },
  });

  try {
    // 1. Each account gets its own profile directory.
    await keeper.runOnce({ accountId: 'acc-1', mode: 'refresh' });
    const firstProfile = launchedProfile;
    await keeper.runOnce({ accountId: 'acc-2', mode: 'refresh' });
    assert.notEqual(launchedProfile, firstProfile, 'a second account must not reuse the first profile');
    assert.equal(path.basename(firstProfile), 'acc-1', 'the profile is named after the account');
    assert.equal(path.dirname(firstProfile), path.resolve(profileRoot));

    // 2. Wrong AWS account for a record that expects another one: fail early, actionable message.
    const wrong = await keeper.runOnce({
      accountId: 'acc-3',
      mode: 'refresh',
      expectedUpstreamAccountId: '999',
    });
    assert.equal(wrong.state, 'stale');
    assert.equal(wrong.error?.code, 'KEEPER_WRONG_AWS_ACCOUNT');
    assert.match(wrong.error.message, /469208186571/);
    assert.match(wrong.error.message, /cần 999/);
    assert.equal((await gw.sessionVault.describe('acc-3')).stored, false, 'nothing imported');

    // 3. First import, but that AWS account already belongs to another record: also fail early.
    const stolen = await keeper.runOnce({
      accountId: 'acc-4',
      mode: 'refresh',
      boundUpstreamAccountIds: ['469208186571'],
    });
    assert.equal(stolen.error?.code, 'KEEPER_WRONG_AWS_ACCOUNT');
    assert.match(stolen.error.message, /đã được import cho account khác/);

    // 4. Reset wipes exactly that account's profile (the recovery action for a stuck profile).
    await fsp.mkdir(path.join(profileRoot, 'acc-5'), { recursive: true });
    await fsp.writeFile(path.join(profileRoot, 'acc-5', 'marker'), 'x');
    const reset = await keeper.resetProfile({ accountId: 'acc-5' });
    assert.equal(reset.removed, true);
    await assert.rejects(() => fsp.access(path.join(profileRoot, 'acc-5')));
    // An invalid id is refused rather than deleting something unexpected.
    await assert.rejects(() => keeper.resetProfile({ accountId: '../x' }), (err) => err.code === 'KEEPER_PROFILE_ID_INVALID');
  } finally {
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
    await fsp.rm(profileRoot, { recursive: true, force: true });
  }
});

test('R25: deleting an account best-effort-removes its Chrome profile and never fails the delete', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-del-'));
  const profileRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-del-profiles-'));
  const gw = await startGateway({ dataDir });
  const calls = [];
  const keeper = createKeeper({
    config: {
      url: 'http://127.0.0.1:0', gateway: gw.baseUrl, token: KEEPER_TOKEN, tokenSource: 'test',
      profileRoot, legacyProfileDir: null, chromePath: '/fake/chrome', armed: true, mode: 'reactive',
      pollMs: 20_000, loginTimeoutMs: 1_000, harvestTimeoutMs: 1_000, maxLaunchesPerHour: 10, cooldownMs: 60_000, allowCdpLogin: true,
    },
    deps: {
      log: () => {},
      platform: 'linux',
      launchChrome: async () => ({ child: null, pid: 1, port: 1, cdpBase: 'http://127.0.0.1:1', browserPath: '/b', exited: Promise.resolve(), headless: false }),
      cdpListTargets: async () => [],
      openCdp: async () => ({ send: async () => ({}), on: () => () => {}, close: () => {} }),
      harvestSession: async () => ({ ok: false, code: 'KEEPER_WS_URL_TIMEOUT' }),
      closeChrome: async () => ({ closed: true, forced: false }),
      waitForSignIn: async () => ({ state: 'needs_login', reason: 'X', waitedMs: 0 }),
    },
  });
  // A fake keeper HTTP endpoint that records the reset request and always succeeds.
  const http = await import('node:http');
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls.push({ url: req.url, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, removed: true }));
    });
  });
  const { port: fakePort } = await listenLocal(fake); // §33: rendezvous (§30.8)
  const gw2 = await startGateway({
    dataDir,
    keeperUrl: `http://127.0.0.1:${fakePort}`,
  });
  try {
    const del = await gw2.admin('/admin/api/accounts/acc-1', { method: 'DELETE' });
    const delText = await del.text();
    assert.equal(del.status, 200, delText);
    const delBody = JSON.parse(delText);
    assert.equal(delBody.deleted, true);
    assert.equal(delBody.profileCleanup?.removed, true, 'the profile cleanup result is reported');
    const resetCall = calls.find((c) => c.url === '/profile/reset');
    assert.ok(resetCall, 'the gateway asked the keeper to drop that profile');
    assert.match(resetCall.body, /"accountId":"acc-1"/);
  } finally {
    await new Promise((r) => fake.close(r));
    await gw2.close();
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
    await fsp.rm(profileRoot, { recursive: true, force: true });
  }
});

test('R26: deleting an account drops its vault entry; profile size/compact are exposed (no orphans left)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-r26-'));
  const profileRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-r26-profiles-'));
  const gw = await startGateway({ dataDir });
  const calls = [];
  const http = await import('node:http');
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url?.startsWith('/profile?')) {
        res.end(JSON.stringify({ accountId: 'acc-1', exists: true, bytes: 6_500_000, megabytes: 6.2 }));
        return;
      }
      if (req.url === '/profile/compact') {
        res.end(JSON.stringify({ ok: true, removed: ['Default/Cache'], reclaimedBytes: 52_000_000, afterBytes: 6_500_000, megabytes: 6.2 }));
        return;
      }
      res.end(JSON.stringify({ ok: true, removed: true }));
    });
  });
  const { url: fakeUrl } = await listenLocal(fake); // §33: rendezvous (§30.8)
  const gw2 = await startGateway({ dataDir, keeperUrl: fakeUrl });
  try {
    // A working session exists for acc-1 …
    await gw2.sessionVault.put('acc-1', { cookieHeader: COOKIE, wsUrl: VALID_WS_URL, upstreamAccountId: '123' });
    assert.equal((await gw2.sessionVault.stats()).stored, 1);

    // … storage endpoints work through the gateway.
    const info = await (await gw2.admin('/admin/api/keeper/profile?accountId=acc-1')).json();
    assert.equal(info.megabytes, 6.2);
    const compacted = await (await gw2.admin('/admin/api/keeper/profile/compact', {
      method: 'POST', body: JSON.stringify({ accountId: 'acc-1' }),
    })).json();
    assert.equal(compacted.reclaimedBytes, 52_000_000);
    assert.ok(calls.some((c) => c.url === '/profile/compact'));

    // Deleting the account removes the vault entry (the orphan class) as well as the record.
    const del = await gw2.admin('/admin/api/accounts/acc-1', { method: 'DELETE' });
    const delBody = JSON.parse(await del.text());
    assert.equal(delBody.deleted, true);
    assert.equal((await gw2.sessionVault.stats()).stored, 0, 'no orphaned vault entry is left behind');
    assert.ok(calls.some((c) => c.url === '/profile/reset'), 'and the keeper is asked to drop the profile');
  } finally {
    await new Promise((r) => fake.close(r));
    await gw2.close();
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
    await fsp.rm(profileRoot, { recursive: true, force: true });
  }
});

test('R26: auto-compaction runs only after a successful harvest, never after a failed one', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-auto-'));
  const profileRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-auto-profiles-'));
  const gw = await startGateway({ dataDir });
  const compactions = [];
  const makeKeeper = (harvestResult) => createKeeper({
    config: {
      url: 'http://127.0.0.1:0', gateway: gw.baseUrl, token: KEEPER_TOKEN, tokenSource: 'test',
      profileRoot, legacyProfileDir: null, chromePath: '/fake/chrome', armed: true, mode: 'reactive',
      pollMs: 20_000, loginTimeoutMs: 1_000, harvestTimeoutMs: 1_000, maxLaunchesPerHour: 10, cooldownMs: 60_000, allowCdpLogin: true,
    },
    deps: {
      log: () => {},
      platform: 'linux',
      launchChrome: async () => ({ child: null, pid: 1, port: 1, cdpBase: 'http://127.0.0.1:1', browserPath: '/b', exited: Promise.resolve(), headless: false }),
      cdpListTargets: async () => [{ type: 'page', url: 'https://quick.aws.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/1' }],
      openCdp: async () => ({
        send: async (method) => (method === 'Page.getNavigationHistory'
          ? { currentIndex: 0, entries: [{ url: 'https://quick.aws.com/' }] }
          : {}),
        on: () => () => {},
        close: () => {},
      }),
      harvestSession: async () => harvestResult,
      closeChrome: async () => ({ closed: true, forced: false }),
      waitForSignIn: async () => ({ state: 'signed_in', reason: 'OK', waitedMs: 0 }),
    },
  });

  // A failing run must NOT compact (the profile may still be needed for diagnosis).
  const failing = makeKeeper({ ok: false, code: 'KEEPER_WS_URL_TIMEOUT', reason: 'NO_SOCKET_AFTER_RELOAD' });
  await failing.runOnce({ accountId: 'acc-fail', mode: 'refresh' });
  assert.equal(failing.status().lastCompaction, null, 'a failed run leaves the profile alone');

  // A successful run compacts: create junk inside the profile first so there is something to reclaim.
  const okKeeper = makeKeeper({
    ok: true,
    cookieHeader: COOKIE,
    cookieNames: ['sessionid'],
    wsUrl: VALID_WS_URL,
    csrfToken: 'TOK=',
    capturedAt: Date.now(),
  });
  const profileDir = path.join(profileRoot, 'acc-1');
  await fsp.mkdir(path.join(profileDir, 'Default', 'Cache'), { recursive: true });
  // R26-A: a refresh only compacts past the 25 MB ceiling, so grow the junk above it.
  await fsp.writeFile(path.join(profileDir, 'Default', 'Cache', 'blob'), Buffer.alloc(30 * 1024 * 1024));
  await fsp.writeFile(path.join(profileDir, 'Local State'), Buffer.alloc(1024));

  await okKeeper.runOnce({ accountId: 'acc-1', mode: 'refresh' });
  const snapshot = okKeeper.status();
  assert.ok(snapshot.lastCompaction, 'a refresh past the ceiling reports its compaction');
  assert.ok(snapshot.lastCompaction.reclaimedBytes > 25 * 1024 * 1024, 'the junk cache was reclaimed');
  // The session-bearing file survives.
  await fsp.access(path.join(profileDir, 'Local State'));
  await assert.rejects(() => fsp.access(path.join(profileDir, 'Default', 'Cache', 'blob')));

  // A small profile on a refresh run stays untouched (keeps Code Cache warm → faster refreshes).
  const smallKeeper = makeKeeper({
    ok: true, cookieHeader: COOKIE, cookieNames: ['sessionid'], wsUrl: VALID_WS_URL.replace('123', '456'),
    csrfToken: 'TOK=', capturedAt: Date.now(),
  });
  const smallDir = path.join(profileRoot, 'acc-2');
  await fsp.mkdir(path.join(smallDir, 'Default', 'Cache'), { recursive: true });
  await fsp.writeFile(path.join(smallDir, 'Default', 'Cache', 'blob'), Buffer.alloc(2 * 1024 * 1024));
  await smallKeeper.runOnce({ accountId: 'acc-2', mode: 'refresh' });
  assert.equal(smallKeeper.status().lastCompaction, null, 'a refresh under the ceiling does not compact');
  await fsp.access(path.join(smallDir, 'Default', 'Cache', 'blob'));

  // …but a LOGIN run always compacts, whatever the size.
  const loginKeeper = makeKeeper({
    ok: true, cookieHeader: COOKIE, cookieNames: ['sessionid'], wsUrl: VALID_WS_URL.replace('123', '789'),
    csrfToken: 'TOK=', capturedAt: Date.now(),
  });
  await loginKeeper.runOnce({ accountId: 'acc-2', mode: 'login' });
  assert.ok(loginKeeper.status().lastCompaction, 'a login run always compacts');

  await gw.close();
  await fsp.rm(dataDir, { recursive: true, force: true });
  await fsp.rm(profileRoot, { recursive: true, force: true });
});

test('keeper panel: a bare 401 from something else on the port is NOT read as a token mismatch', async () => {
  // A squatter on 127.0.0.1:18993 (HTTP.sys reservation, another dev server) also answers 401. Only
  // the keeper's own error envelope proves the sidecar is up, otherwise the operator is sent to
  // rotate a token that is perfectly fine (review R28-A follow-up).
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-squatter-'));
  const squatter = http.createServer((req, res) => {
    res.writeHead(401, { 'content-type': 'text/plain' });
    res.end('Unauthorized');
  });
  const { url: squatterUrl } = await listenLocal(squatter); // §33: rendezvous (§30.8)
  const gw = await startGateway({ keeperUrl: squatterUrl, dataDir });
  try {
    const body = await (await gw.admin('/admin/api/keeper')).json();
    assert.equal(body.error.code, 'KEEPER_IMPERSONATOR');
    // Not proven to be the keeper: stay conservative and report it as unreachable.
    assert.equal(body.reachable, false);
    assert.equal(body.authOk, null);
    assert.match(body.hint, /Start the sidecar/);
  } finally {
    await gw.close();
    await new Promise((resolve) => squatter.close(resolve));
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('R37: keeper.session_imported carries hasWsUrl + profileState, so §24.1-2 is provable from the log', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-r37-'));
  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-r37-profiles-'));
  const gw = await startGateway({ dataDir });
  const logs = [];

  // Two runs through the real keeper code path:
  //   run 1 — a headless harvest on a profile that has never completed a first run => `fresh`
  //   run 2 — the same profile again => `reused`
  // §24.1-2 must be decidable from these lines alone. Before R37 `hasWsUrl` existed only in
  // `state.succeed()` and never reached the log on disk, so a PASS could not be proven later.
  const runHarvest = async (accountId, mode) => {
    const keeper = createKeeper({
      config: {
        url: 'http://127.0.0.1:0',
        gateway: gw.baseUrl,
        token: KEEPER_TOKEN,
        tokenSource: 'test',
        profileRoot: profileDir,
        legacyProfileDir: null,
        chromePath: '/fake/chrome',
        armed: true,
        mode: 'reactive',
        pollMs: 20_000,
        loginTimeoutMs: 1_000,
        harvestTimeoutMs: 1_000,
        maxLaunchesPerHour: 10,
        allowCdpLogin: true,
        cooldownMs: 0,
      },
      deps: {
        log: (level, message, extra) => logs.push({ level, message, extra }),
        platform: 'linux',
        launchChrome: async ({ profileDir: dir }) => {
          // Mirror what a first Chrome run does: it creates `Default/`. `launchFingerprint` reads
          // exactly that to decide fresh vs reused, so the test drives the real heuristic instead
          // of stubbing the answer.
          await fsp.mkdir(path.join(dir, 'Default'), { recursive: true }).catch(() => {});
          return {
            child: null, pid: 1, port: 1, cdpBase: 'http://127.0.0.1:1',
            browserPath: '/b', exited: Promise.resolve(), headless: true,
          };
        },
        cdpListTargets: async () => [{ type: 'page', url: 'https://quick.aws.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/1' }],
        openCdp: async () => ({
          send: async (method) => (method === 'Page.getNavigationHistory'
            ? { currentIndex: 0, entries: [{ url: 'https://quick.aws.com/' }] }
            : {}),
          on: () => () => {},
          close: () => {},
        }),
        harvestSession: async () => ({
          ok: true,
          cookieHeader: COOKIE,
          cookieNames: ['sessionid', 'aws-ds-access-token'],
          wsUrl: VALID_WS_URL,
          csrfToken: 'TOK=',
          capturedAt: Date.now(),
        }),
        closeChrome: async () => ({ closed: true, forced: false }),
        waitForSignIn: async () => ({ state: 'signed_in', reason: 'OK', waitedMs: 0 }),
      },
    });
    await keeper.runOnce({ accountId, mode });
    return keeper;
  };

  try {
    // A brand-new account: `startGateway()` seeds `acc-1`/`acc-2` only, so this id is unknown to the
    // gateway and the keeper cannot push a session. `runOnce` requires a registered account, so the
    // profile is what carries the fresh/reused signal we are asserting on.
    // ---- run 1: fresh profile -------------------------------------------------
    await runHarvest('acc-1', 'refresh');
    const first = logs.filter((l) => l.message === 'keeper.session_imported');
    assert.equal(first.length, 1, 'a successful harvest must log exactly one session_imported line');
    const a = first[0].extra;

    // PASS #1 (Neon): the acceptance criterion's own field, as a real boolean on disk.
    assert.equal(a.hasWsUrl, true, 'hasWsUrl must be in the log, not only in state.succeed()');
    assert.equal(typeof a.hasWsUrl, 'boolean', 'hasWsUrl must be coerced, never "true"/undefined');
    assert.equal(a.accountId, 'acc-1');
    assert.equal(a.cookies, 2);

    // PASS #2: freshness sits on the SAME line, so §24.1-2 needs no timestamp join.
    assert.equal(a.profileState, 'fresh', `first run on an empty profile must log fresh; got ${a.profileState}`);
    assert.equal(a.mode, 'harvest', 'a headless refresh reports the mode that actually ran');

    // ---- run 2: same profile, so the acceptance table must NOT count it --------
    await runHarvest('acc-1', 'refresh');
    const second = logs.filter((l) => l.message === 'keeper.session_imported')[1];
    assert.ok(second, 'the second harvest must also log');
    assert.equal(second.extra.profileState, 'reused',
      'reusing a profile must be visible in the log — this is the exact confounder that broke R35');

    // A run that never completed a `seed` must not claim a seed freshness verdict.
    assert.equal(second.extra.seedProfileState, null,
      'only a run that itself ran seed may report seedProfileState');

    // PASS #3: nothing else in the launch line changed shape (Neon: do not touch keeper.launch).
    const launches = logs.filter((l) => l.message === 'keeper.launch');
    assert.ok(launches.length >= 2);
    for (const launch of launches) {
      assert.ok(launch.extra.fingerprint, 'keeper.launch keeps its fingerprint block');
      assert.ok('googleSession' in launch.extra, 'keeper.launch keeps googleSession');
      assert.ok('profileState' in launch.extra.fingerprint);
    }
  } finally {
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
    await fsp.rm(profileDir, { recursive: true, force: true });
  }
});

/* ------------------------------------------- D-rẻ (§25.4): session expiry over HTTP ---- */

/**
 * The unit tests cover the vault and the harvest; these two cover the HOP IN BETWEEN — the keeper's
 * HTTP push and the two endpoints that carry `sessionExpiresAt` into `/admin/api/sessions`.
 *
 * Why it matters: this hop was the one thing §26.3 admitted was not tested end-to-end, and the first
 * real harvest afterwards stored `sessionExpiresAt: null` — that turned out to be a STALE keeper
 * process (started before the change), i.e. exactly the class of failure a unit test cannot see.
 */
test('D-rẻ: the keeper-pushed session expiry reaches /admin/api/sessions (12h, not the 30-minute nonce)', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'quick-keeper-expiry-'));
  const gw = await startGateway({ dataDir });
  try {
    const sessionExpiresAt = Date.now() + 12 * 3600_000;
    const pushed = await fetch(`${gw.baseUrl}/admin/api/keeper/session`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEEPER_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        accountId: 'acc-1',
        cookieHeader: COOKIE,
        wsUrl: VALID_WS_URL,
        csrfToken: 'TOK=',
        sessionExpiresAt,
      }),
    });
    assert.equal(pushed.status, 201);
    const body = await pushed.json();
    assert.equal(body.sessionExpiresAt, sessionExpiresAt, 'the push response must echo the stored value');

    const list = await (await gw.admin('/admin/api/sessions')).json();
    const row = list.sessions.find((entry) => entry.accountId === 'acc-1');
    assert.equal(row.sessionExpiresAt, sessionExpiresAt, 'the Sessions page (and UI) reads this field');
    assert.equal(row.sessionExpired, false);
    // Two different numbers on purpose: a real `Cookie:` header carries no attributes, so the
    // header-derived field stays null while the jar-derived one is known.
    assert.equal(row.expiresAt, null, 'expiresAt is the header minimum, NOT the session expiry');
  } finally {
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('D-rẻ: a sub-hour value from the keeper is refused, and the reason survives the round trip', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'quick-keeper-expiry-floor-'));
  const gw = await startGateway({ dataDir });
  try {
    const pushed = await fetch(`${gw.baseUrl}/admin/api/keeper/session`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEEPER_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        accountId: 'acc-1',
        cookieHeader: COOKIE,
        wsUrl: VALID_WS_URL,
        sessionExpiresAt: Date.now() + 30 * 60_000,
      }),
    });
    const body = await pushed.json();
    assert.equal(body.sessionExpiresAt, null, '30 minutes must never become a refresh schedule');
    assert.equal(body.sessionExpiryRejected?.remainingMin, 30, '"saw 45 min, refused" ≠ "unknown"');

    const list = await (await gw.admin('/admin/api/sessions')).json();
    const row = list.sessions.find((entry) => entry.accountId === 'acc-1');
    assert.equal(row.sessionExpiresAt, null);
    assert.equal(row.sessionExpiryRejected?.code, 'SESSION_EXPIRY_BELOW_FLOOR');

    // A value that is not a positive finite number is refused outright (a loose `Number(null) === 0`
    // would otherwise mean "expired in 1970").
    const junk = await fetch(`${gw.baseUrl}/admin/api/keeper/session`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEEPER_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'acc-1', cookieHeader: COOKIE, wsUrl: VALID_WS_URL, sessionExpiresAt: 'soon' }),
    });
    const junkBody = await junk.json();
    assert.equal(junkBody.sessionExpiresAt, null);
    assert.equal(junkBody.sessionExpiryRejected, null, 'a non-number is not a rejected measurement');
  } finally {
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('D-rẻ: the operator endpoint (UI / live:bind) accepts the same metadata', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'quick-operator-expiry-'));
  const gw = await startGateway({ dataDir });
  try {
    const sessionExpiresAt = Date.now() + 12 * 3600_000;
    const res = await gw.admin('/admin/api/accounts/acc-1/session', {
      method: 'POST',
      body: JSON.stringify({ cookieHeader: COOKIE, wsUrl: VALID_WS_URL, sessionExpiresAt }),
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.sessionExpiresAt, sessionExpiresAt);
    const described = await (await gw.admin('/admin/api/accounts/acc-1/session')).json();
    assert.equal(described.sessionExpiresAt, sessionExpiresAt);
  } finally {
    await gw.close();
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

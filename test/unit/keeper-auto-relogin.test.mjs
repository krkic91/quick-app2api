import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { createKeeper } from '../../src/keeper/server.mjs';

const VALID_WS_URL =
  'wss://quick.aws.com/sn/account/123/wsproxy/service/SpaceNeedleConversationService/operation/ChatBidirectionalStream'
  + '?wsproxy-protocol=rpc-v2-cbor&awsAccountId=123&workingSessionId=S1&mbtc=TOK%3D';
const WRONG_WS_URL = VALID_WS_URL.replace('/account/123/', '/account/999/');
const NOW = 1_800_000_000_000;

function makeHarness({
  work,
  afterWork = null,
  googleSessions = {},
  idpSessions = null,
  harvestResult = {},
  configOverrides = {},
} = {}) {
  let clock = NOW;
  const logs = [];
  const launches = [];
  const signInCalls = [];
  const sessionPosts = [];
  const fetches = [];
  let workCalls = 0;
  const profileRoot = path.join(os.tmpdir(), 'quick-auto-relogin-profiles');
  const config = {
    url: 'http://127.0.0.1:0',
    gateway: 'http://127.0.0.1:1',
    token: 't'.repeat(32),
    tokenSource: 'test',
    profileRoot,
    legacyProfileDir: null,
    chromePath: '/fake/chrome',
    armed: true,
    disallowRuntimeArm: false,
    allowCdpLogin: false,
    allowCdpFreshLogin: false,
    mode: 'reactive',
    pollMs: 20_000,
    loginTimeoutMs: 1_000,
    harvestTimeoutMs: 1_000,
    maxLaunchesPerHour: 10,
    maxInteractiveLaunchesPerHour: 16,
    maxTotalLaunchesPerHour: 24,
    maxInteractivePerAccountPerHour: 4,
    maxTotalPerAccountPerHour: 6,
    cooldownMs: 0,
    autoRelogin: true,
    reauthLeadMs: 30 * 60_000,
    maxAutoReloginPerDay: 3,
    ...configOverrides,
  };
  const currentWork = work;
  const fetchImpl = async (url, init = {}) => {
    const pathname = new URL(String(url)).pathname;
    const method = init.method ?? 'GET';
    fetches.push({ method, pathname });
    if (pathname === '/admin/api/keeper/work') {
      workCalls += 1;
      const payload = (workCalls > 1 && afterWork) ? afterWork : currentWork;
      return { ok: true, status: 200, json: async () => payload };
    }
    if (pathname === '/admin/api/keeper/session' && method === 'POST') {
      sessionPosts.push(JSON.parse(init.body));
      return { ok: true, status: 201, json: async () => ({ ok: true }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const keeper = createKeeper({
    config,
    deps: {
      now: () => clock,
      log: (level, message, data) => logs.push({ level, message, data }),
      fetchImpl,
      platform: 'linux',
      detectGoogleSession: (profileDir) => {
        const accountId = profileDir.split(/[\\/]/).pop();
        const entry = googleSessions[accountId];
        if (!entry) return { hasGoogleSession: false, names: [], visited: [], reason: 'NO_GOOGLE_AUTH_COOKIE' };
        return { names: [], visited: [], ...entry };
      },
      ...(idpSessions ? {
        detectIdpSession: (profileDir) => {
          const accountId = profileDir.split(/[\\/]/).pop();
          const entry = idpSessions[accountId];
          if (!entry) return { hasIdpSession: false, idp: null, names: [], reason: 'NO_IDP_SESSION' };
          return { names: [], ...entry };
        },
      } : {}),
      launchChrome: async (options) => {
        launches.push(options);
        return {
          child: null,
          pid: 4242,
          port: 1,
          cdpBase: 'http://127.0.0.1:1',
          browserPath: '/devtools/browser/x',
          exited: new Promise(() => {}),
          headless: Boolean(options.headless),
        };
      },
      cdpListTargets: async () => [{
        type: 'page',
        url: 'https://quick.aws.com/',
        webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/1',
      }],
      openCdp: async () => ({
        send: async (method) => (method === 'Page.getNavigationHistory'
          ? { currentIndex: 0, entries: [{ url: 'https://quick.aws.com/' }] }
          : {}),
        on: () => () => {},
        close: () => {},
      }),
      waitForSignIn: async (cdp, options) => {
        signInCalls.push(options);
        return { state: 'signed_in', reason: 'OK', waitedMs: 1, cookies: [] };
      },
      harvestSession: async () => ({
        ok: true,
        cookieHeader: 'sessionid=abc; aws-ds-access-token=def',
        cookieNames: ['aws-ds-access-token', 'sessionid'],
        wsUrl: VALID_WS_URL,
        csrfToken: 'TOK=',
        sessionExpiresAt: NOW + 12 * 60 * 60_000,
        capturedAt: NOW,
        ...harvestResult,
      }),
      closeChrome: async () => ({ closed: true, forced: false }),
    },
  });
  return {
    keeper,
    logs,
    launches,
    signInCalls,
    sessionPosts,
    fetches,
    profileRoot,
    advance: (ms) => { clock += ms; },
  };
}

test('auto re-login: tick runs cdp-clean only for Google-SSO reauth_due and skips alphajump', async () => {
  const h = makeHarness({
    work: {
      enabled: true,
      accounts: [
        { accountId: 'acc-manual', needs: 'reauth_due', upstreamAccountId: null, sessionExpiresAt: NOW + 60_000 },
        { accountId: 'acc-sso', needs: 'reauth_due', upstreamAccountId: '123', sessionExpiresAt: NOW + 60_000 },
      ],
    },
    afterWork: { enabled: true, accounts: [] },
    googleSessions: {
      'acc-manual': { hasGoogleSession: false, reason: 'NO_GOOGLE_AUTH_COOKIE' },
      'acc-sso': { hasGoogleSession: true, reason: 'OK' },
    },
  });
  await h.keeper.tick();
  assert.equal(h.launches.length, 1, 'only the Google-SSO account is auto-launched');
  assert.equal(h.launches[0].mode, 'cdp-clean');
  assert.equal(h.launches[0].headless, false);
  assert.match(h.launches[0].profileDir, /acc-sso$/);
  assert.equal(h.signInCalls[0].autoClickSignIn, true, 'only auto re-login enables safe auto-click');
  assert.equal(typeof h.signInCalls[0].onAutoClick, 'function');
  assert.equal(h.sessionPosts.length, 1);
  assert.equal(h.sessionPosts[0].accountId, 'acc-sso');
  assert.equal(h.keeper.status().state, 'live');
  assert.equal(h.keeper.status().autoRelogin.attemptsByAccount['acc-sso'], 1);
  assert.match(h.logs.map((l) => `${l.message}:${JSON.stringify(l.data ?? {})}`).join('\n'),
    /keeper\.auto_relogin_start.*acc-sso/);
  assert.match(h.logs.map((l) => `${l.message}:${JSON.stringify(l.data ?? {})}`).join('\n'),
    /keeper\.auto_relogin_skipped.*acc-manual.*NO_IDP_SESSION/);
});

test('auto re-login: an AWS Sign-in profile (no Google cookie, e.g. alphajump) is auto-launched too', async () => {
  // HANDOFF §32 C1-waiver: the gate used to ask "Google?" only, so an account whose IdP is AWS
  // Sign-in (persistent `aws-usi-authn` / `awsd2c-token*`) was skipped every tick. `detectIdpSession`
  // is the detector that knows both families; this proves the tick path launches it.
  const h = makeHarness({
    work: {
      enabled: true,
      accounts: [
        { accountId: 'acc-alphajump', needs: 'reauth_due', upstreamAccountId: '123', sessionExpiresAt: NOW + 60_000 },
      ],
    },
    idpSessions: {
      'acc-alphajump': { hasIdpSession: true, idp: 'aws-signin', reason: 'AWS_SIGNIN_SESSION_OK' },
    },
  });
  await h.keeper.tick();
  assert.equal(h.launches.length, 1, 'the AWS Sign-in account must be auto-launched');
  assert.equal(h.launches[0].mode, 'cdp-clean');
  assert.match(h.launches[0].profileDir, /acc-alphajump$/);
  assert.equal(h.signInCalls[0].autoClickSignIn, true);
  assert.equal(h.sessionPosts[0].accountId, 'acc-alphajump');

  const skipped = makeHarness({
    work: { enabled: true, accounts: [{ accountId: 'acc-none', needs: 'reauth_due', sessionExpiresAt: NOW }] },
    idpSessions: { 'acc-none': { hasIdpSession: false, reason: 'NO_AWS_SIGNIN_COOKIE' } },
  });
  await skipped.keeper.tick();
  assert.equal(skipped.launches.length, 0, 'no IdP session on either family => never launch');
  assert.ok(skipped.logs.some((l) => l.message === 'keeper.auto_relogin_skipped'
    && l.data?.accountId === 'acc-none' && /NO_IDP_SESSION/.test(l.data.reason)));
});

test('auto re-login: missing_ws headless refresh runs before reauth_due to avoid starvation', async () => {
  const h = makeHarness({
    work: {
      enabled: true,
      accounts: [
        { accountId: 'acc-sso', needs: 'reauth_due', upstreamAccountId: '123', sessionExpiresAt: NOW + 60_000 },
        { accountId: 'acc-missing', needs: 'missing_ws', upstreamAccountId: null, sessionExpiresAt: null },
      ],
    },
    googleSessions: { 'acc-sso': { hasGoogleSession: true, reason: 'OK' } },
    harvestResult: { wsUrl: WRONG_WS_URL },
  });
  await h.keeper.tick();
  assert.equal(h.launches.length, 1);
  assert.equal(h.launches[0].mode, 'harvest', 'headless refresh uses launchMode harvest');
  assert.equal(h.launches[0].headless, true);
  assert.match(h.launches[0].profileDir, /acc-missing$/);
  assert.equal(h.sessionPosts[0].accountId, 'acc-missing');
});

test('auto re-login: non-Google / unreadable-Google profiles and disabled config never launch', async () => {
  const noGoogle = makeHarness({
    work: { enabled: true, accounts: [{ accountId: 'acc-manual', needs: 'reauth_due', sessionExpiresAt: NOW }] },
    googleSessions: { 'acc-manual': { hasGoogleSession: false, reason: 'NO_GOOGLE_AUTH_COOKIE' } },
  });
  await noGoogle.keeper.tick();
  assert.equal(noGoogle.launches.length, 0);
  assert.ok(noGoogle.logs.some((l) => l.message === 'keeper.auto_relogin_skipped'
    && l.data?.accountId === 'acc-manual' && /NO_IDP_SESSION/.test(l.data.reason)));

  const unknown = makeHarness({
    work: { enabled: true, accounts: [{ accountId: 'acc-locked', needs: 'reauth_due', sessionExpiresAt: NOW }] },
    googleSessions: { 'acc-locked': { hasGoogleSession: null, reason: 'COOKIE_DB_UNREADABLE' } },
  });
  await unknown.keeper.tick();
  assert.equal(unknown.launches.length, 0, 'unreadable DB must not be treated as no session nor launched');
  assert.ok(unknown.logs.some((l) => l.message === 'keeper.auto_relogin_skipped'
    && /IDP_SESSION_UNKNOWN/.test(l.data?.reason ?? '')));

  const disabled = makeHarness({
    work: { enabled: true, accounts: [{ accountId: 'acc-sso', needs: 'reauth_due', sessionExpiresAt: NOW }] },
    googleSessions: { 'acc-sso': { hasGoogleSession: true, reason: 'OK' } },
    configOverrides: { autoRelogin: false },
  });
  await disabled.keeper.tick();
  assert.equal(disabled.launches.length, 0);
  assert.ok(disabled.logs.some((l) => l.data?.reason === 'AUTO_RELOGIN_DISABLED'));
});

test('auto re-login: wrong AWS account becomes a sticky block and never pushes the session', async () => {
  const h = makeHarness({
    work: {
      enabled: true,
      accounts: [{ accountId: 'acc-wrong', needs: 'reauth_due', upstreamAccountId: '123', sessionExpiresAt: NOW }],
    },
    googleSessions: { 'acc-wrong': { hasGoogleSession: true, reason: 'OK' } },
    harvestResult: { wsUrl: WRONG_WS_URL },
  });
  await h.keeper.tick();
  assert.equal(h.launches.length, 1);
  assert.equal(h.sessionPosts.length, 0, 'wrong-account harvest must not reach the vault');
  assert.equal(h.keeper.status().autoRelogin.blocked['acc-wrong'].reason, 'KEEPER_WRONG_AWS_ACCOUNT');
  assert.equal(h.keeper.status().autoRelogin.blocked['acc-wrong'].sticky, true);
  assert.ok(h.logs.some((l) => l.message === 'keeper.auto_relogin_blocked'));

  h.advance(31_000); // backoff expires; sticky block must still prevent another launch
  await h.keeper.tick();
  assert.equal(h.launches.length, 1, 'wrong-account block is sticky');
  assert.ok(h.logs.some((l) => l.message === 'keeper.auto_relogin_skipped'
    && /BLOCKED_KEEPER_WRONG_AWS_ACCOUNT/.test(l.data?.reason ?? '')));
});

test('auto re-login: a success that does not extend sessionExpiresAt is blocked until expiry moves', async () => {
  const expiring = NOW + 10 * 60_000;
  const work = {
    enabled: true,
    accounts: [{ accountId: 'acc-noext', needs: 'reauth_due', upstreamAccountId: '123', sessionExpiresAt: expiring }],
  };
  const h = makeHarness({
    work,
    afterWork: work,
    googleSessions: { 'acc-noext': { hasGoogleSession: true, reason: 'OK' } },
    harvestResult: { sessionExpiresAt: expiring },
  });
  await h.keeper.tick();
  assert.equal(h.launches.length, 1);
  assert.equal(h.keeper.status().autoRelogin.blocked['acc-noext'].reason, 'NO_EXTENSION');
  assert.ok(h.logs.some((l) => l.message === 'keeper.auto_relogin_no_extension'));

  await h.keeper.tick();
  assert.equal(h.launches.length, 1, 'no-extension block prevents a retry loop');
  assert.ok(h.logs.some((l) => l.message === 'keeper.auto_relogin_skipped'
    && /BLOCKED_NO_EXTENSION/.test(l.data?.reason ?? '')));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyQuickPage, harvestSession, isIdpUrl, isQuickUrl, SESSION_COOKIE_NAME, waitForSignIn } from '../../src/keeper/harvest.mjs';

const VALID_WS_URL =
  'wss://quick.aws.com/sn/account/123/wsproxy/service/SpaceNeedleConversationService/operation/ChatBidirectionalStream'
  + '?wsproxy-protocol=rpc-v2-cbor&awsAccountId=123&workingSessionId=S1&mbtc=TOK%3D';

const sessionCookie = (overrides = {}) => ({
  name: SESSION_COOKIE_NAME,
  value: 'cookie-value',
  domain: '.quick.aws.com',
  expires: Math.floor(Date.now() / 1000) + 3600,
  httpOnly: true,
  ...overrides,
});

/**
 * Fake CDP connection: answers method calls from a table and lets the test fire events. Keeping it
 * this small is what makes the harvest rules testable offline (no Chrome, no AWS).
 */
function fakeCdp({
  url = 'https://quick.aws.com/',
  cookies = [sessionCookie()],
  afterReloadCookies = null,
  socketUrl = VALID_WS_URL,
  emitSocket = true,
} = {}) {
  const handlers = new Map();
  const calls = [];
  let cookieRead = 0;
  const cdp = {
    calls,
    on(method, handler) {
      const set = handlers.get(method) ?? new Set();
      set.add(handler);
      handlers.set(method, set);
      return () => set.delete(handler);
    },
    emit(method, params) {
      for (const handler of handlers.get(method) ?? []) handler(params);
    },
    async send(method, params) {
      calls.push({ method, params });
      switch (method) {
        case 'Page.getNavigationHistory':
          return { currentIndex: 0, entries: [{ url }] };
        case 'Network.getAllCookies':
        case 'Storage.getCookies': {
          cookieRead += 1;
          if (cookieRead > 1 && afterReloadCookies) return { cookies: afterReloadCookies };
          return { cookies };
        }
        case 'Page.reload':
          if (emitSocket) setTimeout(() => cdp.emit('Network.webSocketCreated', { url: socketUrl }), 5);
          return {};
        default:
          return {};
      }
    },
  };
  return cdp;
}

test('harvest: signed-in detection needs quick.aws.com + a live session cookie', () => {
  const verdict = (args) => classifyQuickPage(args).state;
  assert.equal(verdict({ url: 'https://quick.aws.com/', cookies: [sessionCookie()] }), 'signed_in');
  assert.equal(verdict({ url: 'https://quick.aws.com/', cookies: [] }), 'waiting_login');
  assert.equal(verdict({ url: 'https://signin.aws.amazon.com/x', cookies: [sessionCookie()] }), 'needs_login');
  assert.equal(verdict({ url: 'https://evil.example/login', cookies: [sessionCookie()] }), 'waiting_login');
  assert.equal(verdict({ url: '', cookies: [sessionCookie()] }), 'waiting_login');
  // An expired access token is terminal, not "keep waiting".
  assert.equal(
    verdict({ url: 'https://quick.aws.com/', cookies: [sessionCookie({ expires: Math.floor(Date.now() / 1000) - 10 })] }),
    'needs_login'
  );
  // A session cookie object with no expiry (expires: -1) is still valid.
  assert.equal(verdict({ url: 'https://quick.aws.com/', cookies: [sessionCookie({ expires: -1 })] }), 'signed_in');
  assert.equal(isQuickUrl('https://quick.aws.com/chat'), true);
  assert.equal(isQuickUrl('https://quick.aws.com.evil.example/'), false);
  assert.equal(isIdpUrl('https://my-org.awsapps.com/start'), true);
  assert.equal(isIdpUrl('https://quick.aws.com/'), false);
});

test('harvest: captures cookie + wsUrl and always clears the socket block', async () => {
  const cdp = fakeCdp({
    cookies: [sessionCookie(), { name: 'sessionid', value: 's', domain: '.quick.aws.com' }],
  });
  const result = await harvestSession({ cdp, timeoutMs: 500 });
  assert.equal(result.ok, true);
  assert.equal(result.wsUrl, VALID_WS_URL);
  assert.equal(result.csrfToken, 'TOK=');
  assert.ok(result.cookieHeader.includes(`${SESSION_COOKIE_NAME}=cookie-value`));
  assert.ok(result.cookieHeader.includes('sessionid=s'));
  assert.deepEqual(result.cookieNames, [SESSION_COOKIE_NAME, 'sessionid']);

  const blocks = cdp.calls.filter((call) => call.method === 'Network.setBlockedURLs');
  assert.deepEqual(blocks[0].params, { urls: ['*/ChatBidirectionalStream*'] });
  assert.deepEqual(blocks.at(-1).params, { urls: [] }, 'the block list is cleared even on success');
});

test('harvest: reports "not signed in" instead of guessing', async () => {
  const noCookie = await harvestSession({ cdp: fakeCdp({ cookies: [] }), timeoutMs: 200 });
  assert.equal(noCookie.ok, false);
  assert.equal(noCookie.code, 'KEEPER_NOT_SIGNED_IN');
  assert.equal(noCookie.reason, 'SESSION_COOKIE_MISSING');

  const idp = await harvestSession({ cdp: fakeCdp({ url: 'https://signin.aws.amazon.com/ap/signin' }), timeoutMs: 200 });
  assert.equal(idp.ok, false);
  assert.equal(idp.code, 'KEEPER_SIGNED_OUT', 'terminal: a human must complete AWS Signin');
  assert.equal(idp.reason, 'AWS_SIGNIN_REDIRECT');
});

test('harvest: a socket that never appears fails with a diagnostic code', async () => {
  const cdp = fakeCdp({ emitSocket: false });
  const result = await harvestSession({ cdp, timeoutMs: 100 });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'KEEPER_WS_URL_TIMEOUT');
  assert.equal(result.reason, 'NO_SOCKET_AFTER_RELOAD');
  // The block list must not linger: otherwise the browser can never open a socket again.
  const blocks = cdp.calls.filter((call) => call.method === 'Network.setBlockedURLs');
  assert.deepEqual(blocks.at(-1).params, { urls: [] });
});

test('harvest: an invalid or unsafe wsUrl is rejected, never stored', async () => {
  const wrongHost = await harvestSession({
    cdp: fakeCdp({
      socketUrl: 'wss://evil.example/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream?workingSessionId=S1&mbtc=T',
    }),
    timeoutMs: 200,
  });
  assert.equal(wrongHost.ok, false);
  assert.equal(wrongHost.code, 'KEEPER_WS_URL_INVALID');

  const https = await harvestSession({
    cdp: fakeCdp({ socketUrl: 'https://quick.aws.com/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream?workingSessionId=S1&mbtc=T' }),
    timeoutMs: 200,
  });
  assert.equal(https.ok, false);
  assert.equal(https.code, 'KEEPER_WS_URL_INVALID');
});

test('harvest: a jar missing aws-ds-access-token after reload is incomplete, not "good enough"', async () => {
  const cdp = fakeCdp({
    cookies: [sessionCookie()],
    afterReloadCookies: [{ name: 'sessionid', value: 's', domain: '.quick.aws.com' }],
  });
  const result = await harvestSession({ cdp, timeoutMs: 200 });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'KEEPER_COOKIE_INCOMPLETE');
  assert.equal(result.reason, 'SESSION_COOKIE_MISSING');
  assert.deepEqual(result.cookieNames, ['sessionid']);
});

test('waitForSignIn: an interactive sign-in keeps waiting while the human is at the IdP (R11-C)', async () => {
  const urls = ['https://signin.aws.amazon.com/ap/signin', 'https://quick.aws.com/'];
  let index = -1;
  const cdp = {
    send: async (method) => {
      if (method === 'Page.getNavigationHistory') {
        index = Math.min(index + 1, urls.length - 1);
        return { currentIndex: 0, entries: [{ url: urls[index] }] };
      }
      return { cookies: [sessionCookie()] };
    },
    on: () => () => {},
    close: () => {},
  };
  let fakeNow = 0;
  const result = await waitForSignIn(cdp, {
    timeoutMs: 60_000,
    pollMs: 1_000,
    stopOnIdp: false,
    now: () => fakeNow,
    sleep: async (ms) => { fakeNow += ms; },
  });
  assert.equal(result.state, 'signed_in', 'the IdP page is expected during an interactive login');
  assert.ok(result.waitedMs >= 1_000);

  // A background probe still treats the IdP redirect as terminal (zero retries).
  const idpOnly = {
    send: async (method) => (method === 'Page.getNavigationHistory'
      ? { currentIndex: 0, entries: [{ url: 'https://signin.aws.amazon.com/ap/signin' }] }
      : { cookies: [sessionCookie()] }),
    on: () => () => {},
    close: () => {},
  };
  let clock = 0;
  const terminal = await waitForSignIn(idpOnly, {
    timeoutMs: 60_000,
    pollMs: 1_000,
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
  });
  assert.equal(terminal.state, 'needs_login');
});

test('waitForSignIn: onTick reports the live URL so the UI can say "saving, do not close" (R22-D3)', async () => {
  const seen = [];
  let url = 'https://signin.aws.amazon.com/ap/signin';
  const cdp = {
    send: async (method) => {
      if (method === 'Page.getNavigationHistory') return { currentIndex: 0, entries: [{ url }] };
      return { cookies: [sessionCookie()] };
    },
    on: () => () => {},
    close: () => {},
  };
  let clock = 0;
  const run = waitForSignIn(cdp, {
    timeoutMs: 60_000,
    pollMs: 1_000,
    stopOnIdp: false,
    now: () => clock,
    onTick: (u) => { seen.push(u); },
    sleep: async (ms) => {
      clock += ms;
      // The human finishes signing in after the first observation.
      url = 'https://quick.aws.com/';
    },
  });
  const result = await run;
  assert.equal(result.state, 'signed_in');
  assert.ok(seen.length >= 1, 'the observer must be fed the page URL');
  assert.ok(seen.every((u) => typeof u === 'string' && u.length > 0));
});

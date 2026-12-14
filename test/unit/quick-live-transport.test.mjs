import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { SessionVault, createCookieAuthFlow } from '../../src/quick-wire/session-capture.mjs';
import { validateQuickWsUrl, describeQuickWsUrl } from '../../src/quick-wire/ws-endpoint.mjs';
import { selectTransport } from '../../src/quick-wire/transport-registry.mjs';
import {
  encodeQuickFrame,
  decodeQuickFrame,
  createQuickLiveFetch,
  QuickLiveCodec,
  QuickLiveConversationApi,
  classifySocketError,
  redactSecrets,
  resolveUpstreamAccountId,
  QUICK_LIVE_INIT_KEY,
} from '../../src/quick-wire/quick-live.mjs';
import { listenLocal } from '../helpers/loopback.mjs';

/* ---------- fake wsproxy over a real socket (loopback only: the offline guard allows it) ---------- */

function serverFrame(opcode, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload ?? '');
  const len = body.length;
  let header;
  if (len < 126) header = Buffer.from([0x80 | opcode, len]);
  else if (len < 0x10000) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, body]);
}

function parseClientFrames(state, chunk) {
  state.buffer = state.buffer.length ? Buffer.concat([state.buffer, chunk]) : chunk;
  const frames = [];
  while (state.buffer.length >= 2) {
    const b0 = state.buffer[0];
    const b1 = state.buffer[1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let off = 2;
    if (len === 126) {
      if (state.buffer.length < 4) break;
      len = state.buffer.readUInt16BE(2);
      off = 4;
    } else if (len === 127) {
      if (state.buffer.length < 10) break;
      len = Number(state.buffer.readBigUInt64BE(2));
      off = 10;
    }
    const maskLen = masked ? 4 : 0;
    if (state.buffer.length < off + maskLen + len) break;
    const key = masked ? state.buffer.subarray(off, off + 4) : null;
    const payload = state.buffer.subarray(off + maskLen, off + maskLen + len);
    const out = Buffer.alloc(len);
    for (let i = 0; i < len; i += 1) out[i] = key ? payload[i] ^ key[i & 3] : payload[i];
    state.buffer = state.buffer.subarray(off + maskLen + len);
    frames.push({ opcode, payload: out });
  }
  return frames;
}

/**
 * Start a fake wsproxy. `reply` is the text it streams back; `upgradeStatus` lets a test simulate
 * an expired session (401 during the HTTP upgrade) before the socket ever opens.
 */
async function startFakeQuickServer({ reply = ['Hel', 'lo'], upgradeStatus = null, cookieTag = null } = {}) {
  const received = [];
  const upgrades = [];
  const sockets = new Set();
  const server = http.createServer((req, res) => res.writeHead(426).end());

  server.on('upgrade', (req, socket) => {
    upgrades.push({ url: req.url, cookie: req.headers.cookie ?? null, csrf: req.headers['x-amzn-csrf-token'] ?? null });
    if (upgradeStatus) {
      socket.end(`HTTP/1.1 ${upgradeStatus} Nope\r\ncontent-length: 0\r\n\r\n`);
      socket.destroy();
      return;
    }
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const accept = crypto
      .createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        'Sec-WebSocket-Protocol: rpc-v2-cbor',
        '',
        '',
      ].join('\r\n')
    );

    const state = { buffer: Buffer.alloc(0) };
    const sendJson = (eventType, json) => socket.write(serverFrame(0x2, encodeQuickFrame(json, { eventType })));
    socket.on('data', (chunk) => {
      for (const frame of parseClientFrames(state, chunk)) {
        if (frame.opcode !== 0x2) continue;
        for (const decoded of decodeQuickFrame(frame.payload)) {
          received.push(decoded.json);
          if (decoded.json.type !== 'user_message') continue;
          sendJson('rawOutputEvent', { type: 'message_start', payload: { role: 'assistant' }, message_id: 'm1', thread_id: 't1' });
          for (const piece of reply) {
            sendJson('rawOutputEvent', { type: 'text_delta', payload: { delta: piece }, message_id: 'm1', thread_id: 't1' });
          }
          sendJson('rawOutputEvent', {
            type: 'turn_usage',
            payload: { input_tokens: 4, output_tokens: 2, total_tokens: 6, resolved_model_id: 'quick-standard' },
            message_id: 'm1',
            thread_id: 't1',
          });
          sendJson('rawOutputEvent', { type: 'text_complete', payload: { text: reply.join('') }, message_id: 'm1', thread_id: 't1' });
        }
      }
    });
    socket.on('error', () => {});
  });

  const { port } = await listenLocal(server); // §33: rendezvous, not just `listening` (§30.8)
  const tag = cookieTag ?? `srv${port}`;
  return {
    // WorkingSessionId/mbtc are present so the *same* shape works for the strict validator.
    url: `ws://127.0.0.1:${port}/sn/account/AWS-${tag}/wsproxy/service/SpaceNeedleConversationService/operation/ChatBidirectionalStream?wsproxy-protocol=rpc-v2-cbor&workingSessionId=S-${tag}&mbtc=MBTC-${tag}`,
    received,
    upgrades,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        sockets.clear();
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  };
}

function makeProvider({ accounts, transport, fetchImpl, conversationApi, codec }) {
  const pool = new AccountPool({ accounts, maxConcurrent: 4 });
  return {
    pool,
    provider: new QuickProvider({
      pool,
      codec: codec ?? transport.codec,
      conversationApi: conversationApi ?? transport.conversationApi,
      fetchImpl: fetchImpl ?? transport.fetchImpl,
      requireModelAttribution: false,
    }),
  };
}

async function drain(provider, request, opts) {
  let text = '';
  let done = false;
  for await (const event of provider.streamCompletion(request, opts)) {
    if (event.type === 'delta' && event.text) text += event.text;
    if (event.type === 'done') done = true;
  }
  return { text, done };
}

/* ---------- wsUrl validation (fail-closed before any socket is opened) ---------- */

test('ws-endpoint: a real captured wsUrl shape validates and never leaks the mbtc token', () => {
  const url = 'wss://quick.aws.com/sn/account/123456789012/wsproxy/service/SpaceNeedleConversationService/operation/ChatBidirectionalStream?awsAccountId=123456789012&surfaceType=WEB_EXPERIENCE&agentServiceType=UNIFIED_QUICK&outpostId=web0&workingSessionId=ws-1&mbtc=SECRET-TOKEN';
  const checked = validateQuickWsUrl(url);
  assert.equal(checked.ok, true);
  assert.equal(checked.accountId, '123456789012');
  assert.equal(checked.sessionId, 'ws-1');
  assert.deepEqual(checked.warnings, ['wsproxy-protocol was added'], 'the subprotocol param is restored');

  const described = describeQuickWsUrl(checked.href);
  assert.equal(described.valid, true);
  assert.equal(described.mbtc, '***');
  assert.ok(!JSON.stringify(described).includes('SECRET-TOKEN'));
});

test('ws-endpoint: insecure / foreign / token-less URLs are rejected with stable codes', () => {
  const base = '/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream';
  assert.equal(validateQuickWsUrl(`https://quick.aws.com${base}?mbtc=a&workingSessionId=b`).code, 'WS_URL_INSECURE');
  assert.equal(validateQuickWsUrl(`wss://evil.example.com${base}?mbtc=a&workingSessionId=b`).code, 'WS_URL_HOST_NOT_ALLOWED');
  assert.equal(validateQuickWsUrl(`wss://quick.aws.com/other/path?mbtc=a&workingSessionId=b`).code, 'WS_URL_PATH_INVALID');
  assert.equal(validateQuickWsUrl(`wss://quick.aws.com${base}?workingSessionId=b`).code, 'WS_URL_MBTC_MISSING');
  assert.equal(validateQuickWsUrl(`wss://quick.aws.com${base}?mbtc=a`).code, 'WS_URL_SESSION_MISSING');
  assert.equal(validateQuickWsUrl('').code, 'WS_URL_REQUIRED');
  assert.equal(validateQuickWsUrl(`wss://quick.aws.com${base}?mbtc=a&workingSessionId=b\r\nx: y`).code, 'WS_URL_INVALID');
  assert.deepEqual(describeQuickWsUrl('not a url'), { present: true, valid: false, code: 'WS_URL_INVALID' });
});

test('quick-live: the fetch refuses a bad wsUrl before opening a socket', async () => {
  let factoryCalls = 0;
  const fetchQuick = createQuickLiveFetch({
    cookie: 'sessionid=test',
    wsFactory: async () => {
      factoryCalls += 1;
      throw new Error('must not be reached');
    },
  });
  await assert.rejects(
    () => fetchQuick('wss://evil.example.com/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream?mbtc=a&workingSessionId=b', { body: '{}' }),
    (err) => err.code === 'WS_URL_HOST_NOT_ALLOWED' && err.category === 'invalid_request' && err.retryable === false
  );
  assert.equal(factoryCalls, 0, 'no socket is opened for an invalid endpoint');
});

test('quick-live: credentials are resolved per request, never from the bound factory', async () => {
  const serverA = await startFakeQuickServer({ reply: ['A'], cookieTag: 'a' });
  const serverB = await startFakeQuickServer({ reply: ['B'], cookieTag: 'b' });
  try {
    // One factory, bound once, no cookie bound at all → every request must supply its own.
    const fetchQuick = createQuickLiveFetch({ cookie: null, allowInsecureLoopback: true });

    const resA = await fetchQuick(serverA.url, {
      body: JSON.stringify({ text: 'hi' }),
      [QUICK_LIVE_INIT_KEY]: { cookieHeader: 'sessionid=COOKIE-A', wsUrl: serverA.url },
    });
    assert.equal(resA.status, 200);
    const codec = new QuickLiveCodec();
    for await (const _ of codec.decodeEventStream(resA.body)) { /* drain */ }

    const resB = await fetchQuick(serverB.url, {
      body: JSON.stringify({ text: 'hi' }),
      [QUICK_LIVE_INIT_KEY]: { cookieHeader: 'sessionid=COOKIE-B', wsUrl: serverB.url },
    });
    for await (const _ of codec.decodeEventStream(resB.body)) { /* drain */ }

    assert.equal(serverA.upgrades[0].cookie, 'sessionid=COOKIE-A');
    assert.equal(serverB.upgrades[0].cookie, 'sessionid=COOKIE-B');
    assert.ok(serverA.upgrades[0].url.includes('MBTC-a'));
    assert.ok(serverB.upgrades[0].url.includes('MBTC-b'));
    assert.ok(!serverA.upgrades[0].url.includes('MBTC-b'), 'no cross-account token leak');
  } finally {
    await serverA.close();
    await serverB.close();
  }
});

test('quick-live: a missing cookie fails closed as a permanent auth error', async () => {
  const fetchQuick = createQuickLiveFetch({ cookie: null, allowInsecureLoopback: true });
  await assert.rejects(
    () => fetchQuick('wss://quick.aws.com/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream?mbtc=a&workingSessionId=b', { body: '{}' }),
    (err) => err.code === 'SESSION_COOKIE_MISSING' && err.category === 'auth_expired' && err.status === 401
  );
});

/* ---------- full gateway turn through the live transport ---------- */

test('quick-live transport: a provider turn streams over the socket and keeps accounts isolated', async () => {
  const serverA = await startFakeQuickServer({ reply: ['Al', 'pha'], cookieTag: 'a' });
  const serverB = await startFakeQuickServer({ reply: ['Be', 'ta'], cookieTag: 'b' });
  const accounts = new AccountManager({ authFlow: { refreshSession: async (c) => c, probeHealth: async () => ({ valid: true }) } });
  try {
    await accounts.addAccount('acc-a', {
      credentials: { cookieHeader: 'sessionid=COOKIE-A', wsUrl: serverA.url, cookieSession: true },
    });
    await accounts.addAccount('acc-b', {
      credentials: { cookieHeader: 'sessionid=COOKIE-B', wsUrl: serverB.url, cookieSession: true },
    });

    const transport = selectTransport({
      cookieHeader: 'sessionid=COOKIE-A',
      wsUrl: serverA.url,
      quickLiveEnv: '1',
      quickLiveFetchOptions: { allowInsecureLoopback: true },
    });
    assert.equal(transport.mode, 'quick-live');
    assert.equal(transport.upstreamMode, 'live');

    const { provider } = makeProvider({ accounts, transport });

    const first = await drain(provider, { model: 'quick-standard', messages: [{ role: 'user', content: 'hi' }] }, { targetAccountId: 'acc-a', ephemeral: true });
    assert.equal(first.text, 'Alpha');
    assert.equal(first.done, true);

    const second = await drain(provider, { model: 'quick-standard', messages: [{ role: 'user', content: 'hi' }] }, { targetAccountId: 'acc-b', ephemeral: true });
    assert.equal(second.text, 'Beta');

    assert.equal(serverA.upgrades[0].cookie, 'sessionid=COOKIE-A');
    assert.equal(serverB.upgrades[0].cookie, 'sessionid=COOKIE-B');
    assert.equal(serverA.received.filter((m) => m.type === 'user_message').length, 1, 'one socket = one turn');
  } finally {
    await serverA.close();
    await serverB.close();
  }
});

test('quick-live transport: an expired socket (401 upgrade) re-reads the vault and retries once', async () => {
  const expired = await startFakeQuickServer({ upgradeStatus: 401, cookieTag: 'old' });
  const fresh = await startFakeQuickServer({ reply: ['Fre', 'sh'], cookieTag: 'new' });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-live-retry-'));
  try {
    const vault = new SessionVault({ dataDir: dir, allowLoopbackWs: true });
    // The vault holds the *fresh* URL; the account's RAM copy is still the expired one, which is
    // exactly the state after an `mbtc` token ages out mid-session.
    await vault.put('acc-1', { cookieHeader: 'sessionid=COOKIE-FRESH', wsUrl: fresh.url, csrfToken: 'csrf-fresh' });

    const accounts = new AccountManager({ authFlow: createCookieAuthFlow({ vault }) });
    await accounts.addAccount('acc-1', {
      credentials: { cookieHeader: 'sessionid=COOKIE-STALE', wsUrl: expired.url, cookieSession: true },
    });

    const transport = selectTransport({
      cookieHeader: 'sessionid=COOKIE-STALE',
      wsUrl: expired.url,
      quickLiveEnv: '1',
      quickLiveFetchOptions: { allowInsecureLoopback: true },
    });
    const { provider } = makeProvider({ accounts, transport });

    const result = await drain(provider, { model: 'quick-standard', messages: [{ role: 'user', content: 'hi' }] }, { ephemeral: true });
    assert.equal(result.text, 'Fresh', 'the retry used the freshly imported wsUrl');
    assert.equal(expired.upgrades.length, 1, 'the stale socket was attempted exactly once');
    assert.equal(fresh.upgrades.length, 1);
    assert.equal(fresh.upgrades[0].cookie, 'sessionid=COOKIE-FRESH');
    assert.ok(fresh.upgrades[0].url.includes('MBTC-new'));
  } finally {
    await expired.close();
    await fresh.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('quick-live transport: probeHealth uses the real account id and never a placeholder', async () => {
  const seen = [];
  const api = new QuickLiveConversationApi({
    fetchImpl: async (url) => {
      seen.push(url);
      return new Response(JSON.stringify({ entitlements: [{ numMinsAvailable: 10, numMinsProvisioned: 60 }] }), { status: 200 });
    },
  });

  const unconfigured = await api.probeHealth({ accountId: 'acc_internal' });
  assert.equal(unconfigured.status, 'unconfigured');
  assert.equal(seen.length, 0, 'no network call without a real upstream account id');

  const ok = await api.probeHealth({
    accountId: 'acc_internal',
    cookieHeader: 'sessionid=x',
    wsUrl: 'wss://quick.aws.com/sn/account/999/wsproxy/service/x/operation/ChatBidirectionalStream?mbtc=a&workingSessionId=b',
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.quota.availableMinutes, 10);
  assert.match(seen[0], /\/sn\/account\/999\/qbsproxy\//);
  assert.ok(!seen[0].includes('/account/-/'), 'the "-" placeholder is gone');

  assert.equal(resolveUpstreamAccountId({ accountId: '-' }), null);
});

/* ---------- transport precedence (pure, no sockets) ---------- */

test('transport registry: quick-live > live-profile > synthetic, with explicit env overrides', () => {
  const profile = { name: 'captured', baseUrl: 'https://quick.aws.com', framing: 'sse', authType: 'cookie' };
  const quickLive = selectTransport({ cookieHeader: 'sessionid=x', wsUrl: 'wss://quick.aws.com/x', quickLiveEnv: '1' });
  assert.equal(quickLive.mode, 'quick-live');
  assert.equal(quickLive.transport, 'websocket');

  // QUICK_LIVE=1 without a session is a boot failure, never a silent synthetic fallback.
  assert.throws(
    () => selectTransport({ quickLiveEnv: '1' }),
    (err) => err.code === 'QUICK_LIVE_SESSION_MISSING'
  );
  // A cookie without a wsUrl cannot open a socket either: still a boot failure, not a warn.
  assert.throws(
    () => selectTransport({ cookieHeader: 'sessionid=x', quickLiveEnv: '1' }),
    (err) => err.code === 'QUICK_LIVE_SESSION_MISSING'
  );
  // Auto-detect refuses the half-configured account too (cookie only, no wsUrl).
  assert.equal(selectTransport({ cookieHeader: 'sessionid=x' }).mode, 'synthetic');

  // QUICK_LIVE=0 disables the socket even when a cookie exists.
  assert.equal(selectTransport({ cookieHeader: 'sessionid=x', quickLiveEnv: '0' }).mode, 'synthetic');
  assert.equal(selectTransport({ cookieHeader: 'sessionid=x', quickLiveEnv: '0', protocolProfile: profile }).mode, 'live-profile');

  // Auto-detect: a complete session wins over a profile; a profile wins over offline.
  assert.equal(selectTransport({ cookieHeader: 'sessionid=x', wsUrl: 'wss://quick.aws.com/x', protocolProfile: profile }).mode, 'quick-live');
  assert.equal(selectTransport({ protocolProfile: profile }).mode, 'live-profile');
  assert.equal(selectTransport({}).mode, 'synthetic');

  assert.throws(
    () => selectTransport({ protocolProfileError: Object.assign(new Error('TODO: still unproven'), { code: 'PROFILE_UNRESOLVED' }) }),
    (err) => err.code === 'TRANSPORT_PROFILE_REJECTED'
  );
});

/* ---------- the sealed wsUrl never reaches disk ---------- */

test('session vault: wsUrl is sealed with the cookie and survives a round-trip', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-live-vault-'));
  try {
    const vault = new SessionVault({ dataDir: dir, allowLoopbackWs: true });
    const wsUrl = 'wss://quick.aws.com/sn/account/42/wsproxy/service/x/operation/ChatBidirectionalStream?wsproxy-protocol=rpc-v2-cbor&workingSessionId=SESSION-ID&mbtc=MBTC-SECRET';
    const described = await vault.put('acc-1', { cookieHeader: 'sessionid=COOKIE-SECRET', wsUrl });

    assert.equal(described.stored, true);
    assert.equal(described.hasWsUrl, true);
    assert.equal(described.wsSessionId, undefined, 'the socket session id stays sealed');
    assert.ok(!('wsUrl' in described), 'describe() must not return the sealed URL');

    const back = await vault.hydrate('acc-1');
    assert.equal(back.wsUrl, wsUrl);
    assert.equal(back.cookieHeader, 'sessionid=COOKIE-SECRET');

    const raw = await fs.readFile(path.join(dir, 'sessions.enc.json'), 'utf8');
    for (const secret of ['MBTC-SECRET', 'COOKIE-SECRET', 'SESSION-ID']) {
      assert.ok(!raw.includes(secret), `vault file must not store ${secret} in clear text`);
    }

    // A bad wsUrl is rejected at import time, so it can never be sealed.
    await assert.rejects(
      () => vault.put('acc-2', { cookieHeader: 'a=1', wsUrl: 'https://quick.aws.com/nope' }),
      (err) => err.code === 'WS_URL_INSECURE' || err.code === 'WS_URL_PATH_INVALID'
    );

    // refreshSession carries the wsUrl forward so a retry re-encodes the fresh URL.
    const flow = createCookieAuthFlow({ vault });
    const refreshed = await flow.refreshSession({ accountId: 'acc-1', wsUrl: 'stale' });
    assert.equal(refreshed.wsUrl, wsUrl);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/* ---------- review round 2: hardening regressions ---------- */

test('ws-endpoint: loopback relaxation is opt-in and traversal/userinfo/port are rejected', () => {
  const loop = 'ws://127.0.0.1:9000/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream?mbtc=a&workingSessionId=b';
  assert.equal(validateQuickWsUrl(loop).code, 'WS_URL_INSECURE', 'prod must refuse a loopback socket');
  assert.equal(validateQuickWsUrl(loop, { allowInsecureLoopback: true }).ok, true);

  const base = 'wss://quick.aws.com/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream';
  assert.equal(validateQuickWsUrl(`${base}?mbtc=a&workingSessionId=b`, {}).ok, true);
  assert.equal(validateQuickWsUrl(`wss://user:pass@quick.aws.com${base.replace('wss://quick.aws.com', '')}?mbtc=a&workingSessionId=b`).code, 'WS_URL_INVALID');
  assert.equal(validateQuickWsUrl('wss://quick.aws.com:8443/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream?mbtc=a&workingSessionId=b').code, 'WS_URL_PORT_NOT_ALLOWED');
  assert.equal(validateQuickWsUrl('wss://quick.aws.com/sn/account/1/wsproxy/service/../evil/operation/ChatBidirectionalStream?mbtc=a&workingSessionId=b').code, 'WS_URL_PATH_INVALID');
  assert.equal(validateQuickWsUrl(`${base}?mbtc=a&workingSessionId=b&wsproxy-protocol=json`).code, 'WS_URL_PROTOCOL_UNSUPPORTED');
});

test('quick-live: tokens are redacted from error messages and 403 stays a WAF challenge', async () => {
  assert.ok(!redactSecrets('failed wss://quick.aws.com/x?a=1&mbtc=SECRET&b=2').includes('SECRET'));
  assert.ok(!redactSecrets('cookie: sessionid=SECRETVAL; other=1').includes('SECRETVAL'));

  const forbidden = classifySocketError(Object.assign(new Error('expected 101, got 403'), { code: 'WS_HANDSHAKE_FAILED', status: 403 }));
  assert.equal(forbidden.category, 'waf_challenge', '403 must not burn the refresh attempt');
  assert.equal(forbidden.retryable, true);

  const expired = classifySocketError(Object.assign(new Error('expected 101, got 401'), { code: 'WS_HANDSHAKE_FAILED', status: 401 }));
  assert.equal(expired.category, 'auth_expired');
  assert.equal(expired.retryable, true);

  // The stream body may contain the socket host but never a raw token.
  const fetchQuick = createQuickLiveFetch({ cookie: 'sessionid=x', allowInsecureLoopback: true });
  await assert.rejects(
    () => fetchQuick('wss://quick.aws.com/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream?mbtc=LEAKME&workingSessionId=b&wsproxy-protocol=json', { body: '{}' }),
    (err) => !err.message.includes('LEAKME')
  );
});

test('state: an account without a wsUrl is not routable in live mode', async () => {
  const { isAccountEligible, createAccountRecord } = await import('../../src/gateway/state.mjs');
  const record = createAccountRecord('acc-1', { credentials: { liveRequired: true } });
  assert.equal(isAccountEligible(record), false, 'missing wsUrl must drop out of routing');

  record.credentials.wsUrl = 'wss://quick.aws.com/x';
  assert.equal(isAccountEligible(record), true);

  // Cookie-only accounts keep working in synthetic/profile mode where `liveRequired` is unset.
  const offline = createAccountRecord('acc-2', { credentials: { accessToken: 'tok' } });
  assert.equal(isAccountEligible(offline), true);
});

test('provider: QUICK_MODEL_MAP restores strict attribution for AWS model ids', async () => {
  const { readModelAttributionEnv } = await import('../../src/server.mjs');
  const relaxed = readModelAttributionEnv({});
  assert.equal(relaxed.strict, false);
  assert.equal(relaxed.map, null);

  const mapped = readModelAttributionEnv({ QUICK_MODEL_MAP: '{"AWS-QUICK-PRO":"quick-pro"}', QUICK_MODEL_STRICT: '1' });
  assert.equal(mapped.strict, true);
  assert.equal(mapped.map['AWS-QUICK-PRO'], 'quick-pro');
  assert.throws(() => readModelAttributionEnv({ QUICK_MODEL_MAP: 'not json' }), /QUICK_MODEL_MAP/);
});

test('state: live-only routing hints and the concurrency clamp never reach disk', async () => {
  const { isAccountEligible, createAccountRecord, serializeCredentials } = await import('../../src/gateway/state.mjs');
  const record = createAccountRecord('acc-1', { credentials: { liveRequired: true }, maxConcurrency: 4 });

  // Runtime override serializes live turns without rewriting the operator's stored config.
  record.runtime.maxConcurrencyOverride = 1;
  record.runtime.inFlight = 1;
  assert.equal(isAccountEligible(record), false, '1 in-flight turn saturates a live account');
  record.runtime.inFlight = 0;
  assert.equal(record.maxConcurrency, 4, 'stored maxConcurrency is untouched');

  const persisted = serializeCredentials(new Map([['acc-1', record]]));
  const saved = persisted.credentials['acc-1'];
  assert.equal(saved.liveRequired, undefined, 'routing hint must not be persisted');
  assert.equal(saved.maxConcurrencyOverride, undefined);
  assert.equal(saved.wsUrl, undefined);
});

test('ws-endpoint: url-encoded traversal is rejected too', () => {
  const bad = 'wss://quick.aws.com/sn/account/1/wsproxy/service/%2e%2e/evil/operation/ChatBidirectionalStream?mbtc=a&workingSessionId=b';
  assert.equal(validateQuickWsUrl(bad).code, 'WS_URL_PATH_INVALID');
});

test('session vault: refreshing only the wsUrl keeps the sealed cookie (mbtc rotation)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-live-partial-'));
  try {
    const vault = new SessionVault({ dataDir: dir, allowLoopbackWs: true });
    const first = 'ws://127.0.0.1:1/sn/account/7/wsproxy/service/x/operation/ChatBidirectionalStream?mbtc=OLD&workingSessionId=S1';
    const second = 'ws://127.0.0.1:1/sn/account/7/wsproxy/service/x/operation/ChatBidirectionalStream?mbtc=NEW&workingSessionId=S1';
    await vault.put('acc-1', { cookieHeader: 'sessionid=COOKIE; csrf=C1', csrfToken: 'CSRF-1', wsUrl: first });

    // Operator pastes only a fresh wsUrl after mbtc expires.
    const described = await vault.put('acc-1', { wsUrl: second });
    assert.equal(described.hasWsUrl, true);
    assert.deepEqual(described.names, ['sessionid', 'csrf']);

    const entry = await vault.hydrate('acc-1');
    assert.equal(entry.wsUrl, second, 'socket URL rotated');
    assert.equal(entry.cookieHeader, 'sessionid=COOKIE; csrf=C1', 'cookie preserved');
    assert.equal(entry.csrfToken, 'CSRF-1');

    // A brand-new account still needs a cookie: partial update cannot invent one.
    await assert.rejects(() => vault.put('acc-2', { wsUrl: second }), (err) => err.code === 'SESSION_COOKIE_REQUIRED');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('quick-live: extra handshake headers are allowed but reserved ones cannot be hijacked', async () => {
  const { sanitizeExtraHeaders } = await import('../../src/quick-wire/quick-live.mjs');
  const kept = sanitizeExtraHeaders({
    'x-amz-user-agent': 'aws-sdk-js/3.700.0',
    'X-Client': 'ok',
  });
  assert.deepEqual(kept, { 'x-amz-user-agent': 'aws-sdk-js/3.700.0', 'x-client': 'ok' });

  const blocked = sanitizeExtraHeaders({
    cookie: 'evil=1',
    origin: 'https://evil.example',
    referer: 'https://evil.example/',
    'x-amzn-csrf-token': 'evil',
    'x-amzn-target': 'evil',
    'sec-websocket-protocol': 'evil',
    'sec-websocket-extensions': 'permessage-deflate',
    'bad\nheader': 'x',
    'x-huge': 'a'.repeat(2000),
  });
  assert.deepEqual(blocked, {}, 'nothing reserved/injectable/oversized survives');
  assert.deepEqual(sanitizeExtraHeaders(null), {});
});

test('server env: QUICK_WS_HEADERS must be a JSON object', async () => {
  const { parseWsHeadersEnv } = await import('../../src/server.mjs');
  assert.deepEqual(parseWsHeadersEnv('{"x-amz-user-agent":"a"}'), { 'x-amz-user-agent': 'a' });
  assert.equal(parseWsHeadersEnv(''), null);
  assert.throws(() => parseWsHeadersEnv('not json'), /QUICK_WS_HEADERS/);
  assert.throws(() => parseWsHeadersEnv('[1,2]'), /QUICK_WS_HEADERS/);
});

test('quick-live: the handshake subprotocol is subprotocol-json + csrf JSON (not rpc-v2-cbor)', async () => {
  const { buildQuickSubProtocols, extractRawMbtc } = await import('../../src/quick-wire/quick-live.mjs');
  const url = 'wss://quick.aws.com/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream'
    + '?wsproxy-protocol=rpc-v2-cbor&workingSessionId=S&mbtc=5d6iia48Wr7azeQNIg8tc9Ckm4anQaMJAiIzQc4F1xs%3D';

  const raw = extractRawMbtc(url);
  assert.equal(raw, '5d6iia48Wr7azeQNIg8tc9Ckm4anQaMJAiIzQc4F1xs%3D', 'raw token keeps %3D');

  // Byte-for-byte the value observed in a real Chrome HAR.
  const header = buildQuickSubProtocols(raw).join(', ');
  assert.equal(
    header,
    'subprotocol-json, %7B%22csrfToken%22%3A%225d6iia48Wr7azeQNIg8tc9Ckm4anQaMJAiIzQc4F1xs%253D%22%7D'
  );
  assert.deepEqual(buildQuickSubProtocols(null), ['subprotocol-json']);
  assert.equal(extractRawMbtc('wss://quick.aws.com/x?workingSessionId=S'), null);
});

test('quick-live: a wsUrl without mbtc cannot build the subprotocol and fails closed', async () => {
  const server = await startFakeQuickServer({ reply: ['x'] });
  try {
    const fetchQuick = createQuickLiveFetch({ cookie: 'sessionid=t', allowInsecureLoopback: true });
    // Loopback test endpoints are allowed to omit mbtc, so build a URL that has the marker but no token.
    await assert.rejects(
      () => fetchQuick('wss://quick.aws.com/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream?wsproxy-protocol=rpc-v2-cbor&workingSessionId=S', { body: '{}' }),
      (err) => err.code === 'WS_URL_MBTC_MISSING' || err.code === 'SESSION_COOKIE_MISSING'
    );
  } finally {
    await server.close();
  }
});

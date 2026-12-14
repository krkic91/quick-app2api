import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { resolvePath, hasValue } from '../../src/quick-wire/json-path.mjs';
import { normalizeProfile, describeProfile, loadProtocolProfile } from '../../src/quick-wire/protocol-profile.mjs';
import { LiveWireCodec, LiveConversationApi } from '../../src/quick-wire/live-wire.mjs';
import { summarize } from './live-wire.helpers.mjs';
import { listenLocal } from '../helpers/loopback.mjs';

test('json-path resolves dotted, indexed and quoted segments without throwing', () => {
  const payload = { a: { b: [{ c: 1 }] }, 'weird key': [{ v: 'x' }], n: null };
  assert.equal(resolvePath(payload, 'a.b[0].c'), 1);
  assert.equal(resolvePath(payload, 'a.b[1].c'), undefined);
  assert.equal(resolvePath(payload, '["weird key"][0].v'), 'x');
  assert.equal(resolvePath(payload, 'n.deeper'), undefined);
  assert.equal(resolvePath(payload, 'a.b[x].c'), undefined);
  assert.equal(resolvePath(payload, ''), payload);
  assert.equal(hasValue(undefined), false);
  assert.equal(hasValue(null), false);
  assert.equal(hasValue(0), true);
  assert.equal(hasValue(''), true);
});

const BASE_PROFILE = {
  version: 1,
  name: 'unit-capture',
  baseUrl: 'http://127.0.0.1:1',
  auth: { type: 'bearer', header: 'authorization', prefix: 'Bearer ' },
  models: ['quick-standard'],
  endpoints: {
    chatSend: { method: 'POST', path: '/api/chat', body: { prompt: '{{prompt}}', model: '{{model}}', conversationId: '{{threadId}}' } },
    threadCreate: { method: 'POST', path: '/api/threads', body: {}, idPath: 'data.thread.id' },
    threadDelete: { method: 'DELETE', path: '/api/threads/{{threadId}}' },
    quota: { method: 'GET', path: '/api/usage', tierPath: 'subscription.tier' },
    upload: { mode: 'none' },
  },
  stream: { framing: 'sse', dataPrefix: 'data:', doneToken: '[DONE]', paths: { delta: 'delta.text', done: 'done', model: 'model', error: 'error.code', message: 'error.message' } },
  errors: [{ status: 401, category: 'auth_expired', retryable: true, code: 'CAPTURE_AUTH_EXPIRED' }],
};

test('protocol profile: invalid input fails closed with a precise code', () => {
  assert.throws(() => normalizeProfile(null), (e) => e.code === 'PROFILE_INVALID');
  assert.throws(() => normalizeProfile({ baseUrl: 'https://x.test' }), (e) => e.code === 'PROFILE_INVALID');
  assert.throws(
    () => normalizeProfile({ ...BASE_PROFILE, baseUrl: 'http://example.com' }),
    (e) => e.code === 'PROFILE_INVALID'
  );
  assert.throws(
    () => normalizeProfile({ ...BASE_PROFILE, stream: { framing: 'eventstream', paths: { delta: 'x' } } }),
    (e) => e.code === 'PROFILE_FRAMING_UNSUPPORTED'
  );
  assert.throws(
    () => normalizeProfile({ ...BASE_PROFILE, auth: { type: 'bearer' } }),
    (e) => e.code === 'PROFILE_INVALID'
  );
  assert.throws(
    () => normalizeProfile({ ...BASE_PROFILE, stream: { framing: 'sse', paths: {} } }),
    (e) => e.code === 'PROFILE_INVALID'
  );

  const profile = normalizeProfile(BASE_PROFILE);
  assert.equal(profile.stream.framing, 'sse');
  assert.equal(profile.endpoints.threadCreate.idPath, 'data.thread.id');

  const described = describeProfile(profile);
  assert.equal(described.configured, true);
  assert.equal(described.authType, 'bearer');
  assert.equal(described.endpoints.chatSend, 'POST /api/chat');
  assert.equal(describeProfile(null).configured, false);
});

test('live codec: encodes the profile request and decodes SSE deltas with attribution', async () => {
  const profile = normalizeProfile(BASE_PROFILE);
  const codec = new LiveWireCodec(profile);

  const encoded = codec.encodeChatRequest(
    { model: 'quick-standard', messages: [{ role: 'system', content: 'be brief' }, { role: 'user', content: 'hello' }] },
    { threadId: 'thr-1', credentials: { accessToken: 'tok-abc', csrfToken: 'csrf-1' }, attachmentIds: ['a1'] }
  );
  assert.equal(encoded.url, 'http://127.0.0.1:1/api/chat');
  assert.equal(encoded.method, 'POST');
  assert.equal(encoded.headers.authorization, 'Bearer tok-abc');
  assert.equal(encoded.headers['x-csrf-token'], 'csrf-1');
  const body = JSON.parse(encoded.body);
  assert.equal(body.model, 'quick-standard');
  assert.equal(body.conversationId, 'thr-1');
  assert.match(body.prompt, /SYSTEM: be brief/);
  assert.match(body.prompt, /USER: hello/);

  const sse = [
    'data: {"model":"quick-standard","delta":{"text":"Hel"}}',
    'data: {"model":"quick-standard","delta":{"text":"lo"}}',
    'data: {"done":true}',
    'data: [DONE]',
  ].join('\n\n') + '\n\n';
  const stream = new Response(sse).body;
  const events = [];
  for await (const ev of codec.decodeEventStream(stream)) events.push(ev);

  assert.equal(events[0].type, 'meta');
  assert.equal(events[0].resolvedModel, 'quick-standard');
  const text = events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
  assert.equal(text, 'Hello');
  assert.ok(events.some((e) => e.type === 'done'));
});

test('live codec: model mismatch, HTML challenge, empty stream and profile error table all fail closed', async () => {
  const profile = normalizeProfile(BASE_PROFILE);
  const codec = new LiveWireCodec(profile);

  // model downgrade
  const mismatch = new Response('data: {"model":"other-model","delta":{"text":"x"}}\n\n').body;
  const mismatchEvents = [];
  for await (const ev of codec.decodeEventStream(mismatch)) mismatchEvents.push(ev);
  assert.equal(mismatchEvents[0].type, 'meta');
  assert.equal(mismatchEvents[0].resolvedModel, 'other-model');

  // empty stream => upstream_transient error, never silent success
  const empty = new Response('').body;
  const emptyEvents = [];
  for await (const ev of codec.decodeEventStream(empty)) emptyEvents.push(ev);
  assert.equal(emptyEvents.at(-1).type, 'error');
  assert.equal(emptyEvents.at(-1).error.code, 'EMPTY_UPSTREAM_RESPONSE');

  // profile error table wins over defaults
  const authErr = codec.classifyError(401, 'expired', { get: () => 'application/json' });
  assert.equal(authErr.category, 'auth_expired');
  assert.equal(authErr.code, 'CAPTURE_AUTH_EXPIRED');

  // HTML body is always a challenge, never text
  const htmlErr = codec.classifyError(200, '<html>challenge</html>', { get: () => 'text/html' });
  assert.equal(htmlErr.category, 'waf_challenge');

  // unknown 4xx is non-retryable
  const badErr = codec.classifyError(422, 'nope', { get: () => 'application/json' });
  assert.equal(badErr.category, 'invalid_request');
  assert.equal(badErr.retryable, false);
});

test('live conversation api: thread id extraction fails closed when the profile path misses', async () => {
  const profile = normalizeProfile(BASE_PROFILE);
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => ({ data: { thread: {} } }),
    text: async () => '{}',
  });
  const api = new LiveConversationApi(profile, { fetchImpl });

  await assert.rejects(() => api.createThread({ accessToken: 't' }), (err) => err.code === 'PROFILE_THREAD_ID_MISSING');

  const good = new LiveConversationApi(profile, {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ data: { thread: { id: 'thr-9' } } }),
      text: async () => '{}',
    }),
  });
  assert.equal(await good.createThread({ accessToken: 't' }), 'thr-9');
});

test('protocol profile: end-to-end turn through QuickProvider against a fake live upstream', async () => {
  const { QuickProvider } = await import('../../src/quick-provider.mjs');
  const { AccountManager } = await import('../../src/gateway/accounts.mjs');
  const { AccountPool } = await import('../../src/gateway/pool.mjs');

  let deleted = null;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/api/threads' && req.method === 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: { thread: { id: 'thr-live-1' } } }));
      return;
    }
    if (url.pathname.startsWith('/api/threads/') && req.method === 'DELETE') {
      deleted = url.pathname.split('/').pop();
      res.writeHead(204).end();
      return;
    }
    if (url.pathname === '/api/chat') {
      assert.equal(req.headers.authorization, 'Bearer live-token');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"model":"quick-standard","delta":{"text":"live "}}\n\n');
      res.write('data: {"model":"quick-standard","delta":{"text":"answer"}}\n\n');
      res.write('data: {"done":true}\n\n');
      res.end();
      return;
    }
    res.writeHead(404).end();
  });
  const { port } = await listenLocal(server); // §33: rendezvous, not just `listening` (§30.8)

  const profile = normalizeProfile({ ...BASE_PROFILE, baseUrl: `http://127.0.0.1:${port}` });
  const codec = new LiveWireCodec(profile);
  const conversationApi = new LiveConversationApi(profile);

  const accounts = new AccountManager({ authFlow: { refreshSession: async (c) => c, probeHealth: async () => ({ valid: true }) } });
  await accounts.addAccount('live-1', { credentials: { accountId: 'live-1', accessToken: 'live-token' } });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({ pool, codec, conversationApi, fetchImpl: fetch });

  const events = [];
  for await (const ev of provider.streamCompletion({ model: 'quick-standard', messages: [{ role: 'user', content: 'hi' }] })) {
    events.push(ev);
  }
  const summary = summarize(events);

  assert.equal(summary.text, 'live answer');
  assert.equal(summary.sawDone, true);
  assert.equal(summary.incomplete, false);
  assert.equal(accounts.getAccount('live-1').modelStates['quick-standard'].state, 'verified', 'live attribution records verification');
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(deleted, 'thr-live-1', 'ephemeral thread cleanup ran against the live endpoint');

  await new Promise((r) => server.close(r));
});

test('protocol profile: loadProtocolProfile returns null when the file is absent and refuses symlinks', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');

  // Default path absent (no explicit request) => synthetic mode, no error.
  const previousEnv = process.env.QUICK_PROTOCOL_PROFILE;
  delete process.env.QUICK_PROTOCOL_PROFILE;
  try {
    assert.equal(loadProtocolProfile(), null);
  } finally {
    if (previousEnv !== undefined) process.env.QUICK_PROTOCOL_PROFILE = previousEnv;
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-profile-'));
  try {
    const real = path.join(dir, 'real.json');
    await fs.writeFile(real, JSON.stringify({ ...BASE_PROFILE, baseUrl: 'https://quick.aws.com' }));
    const link = path.join(dir, 'link.json');
    try {
      await fs.symlink(real, link);
      assert.throws(() => loadProtocolProfile(link), (e) => e.code === 'PROFILE_UNSAFE');
    } catch (err) {
      if (err.code !== 'EPERM' && err.code !== 'EACCES') throw err;
    }
    const loaded = loadProtocolProfile(real);
    assert.equal(loaded.baseUrl, 'https://quick.aws.com');
    assert.equal(loaded.sourceFile, real);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('security review fixes: no cookie on disk, prototype paths blocked, presigned URLs constrained, explicit profile path must exist', async () => {
  const { StateStore } = await import('../../src/gateway/state.mjs');
  const { AccountManager } = await import('../../src/gateway/accounts.mjs');
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');

  // --- P0-1: a hydrated cookie never reaches credentials.json ---
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-cookie-'));
  try {
    const dataDir = path.join(dir, 'data');
    const store = new StateStore({ dataDir });
    const manager = new AccountManager({ stateStore: store, authFlow: { refreshSession: async (c) => c, probeHealth: async () => ({ valid: true }) } });
    await manager.addAccount('acc-1', { credentials: { accessToken: 'tok', cookieHeader: 'sid=PLAINTEXT-SECRET', csrfToken: 'CSRF-SECRET' } });

    const credFile = await fs.readFile(path.join(dataDir, 'credentials.json'), 'utf8');
    assert.ok(!credFile.includes('PLAINTEXT-SECRET'), 'cookie must not be persisted');
    assert.ok(!credFile.includes('CSRF-SECRET'), 'csrf token must not be persisted');
    assert.match(credFile, /"cookieSession": true/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }

  // --- P0-2: prototype traversal is impossible ---
  const payload = JSON.parse('{"a":1}');
  assert.equal(resolvePath(payload, '__proto__'), undefined);
  assert.equal(resolvePath(payload, 'constructor'), undefined);
  assert.equal(resolvePath(payload, 'prototype.polluted'), undefined);
  assert.equal(resolvePath(payload, 'a.constructor'), undefined);
  assert.equal(resolvePath(payload, 'toString'), undefined, 'prototype methods are not reachable');

  // --- P1-1: presigned upload URL constraints ---
  const profile = normalizeProfile({ ...BASE_PROFILE, endpoints: { ...BASE_PROFILE.endpoints, upload: { mode: 'presigned', initPath: '/api/upload', putUrlPath: 'url', idPath: 'id' } } });
  const calls = [];
  const api = new LiveConversationApi(profile, {
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), headers: init?.headers ?? {}, redirect: init?.redirect });
      if (String(url).endsWith('/api/upload')) {
        return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ url: lastPutUrl, id: 'file-1' }), text: async () => '{}' };
      }
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}), text: async () => '{}' };
    },
  });
  const image = { sha256: 'a'.repeat(64), mimeType: 'image/png', bytes: 4, buffer: Buffer.from('PNG!') };

  let lastPutUrl = 'https://169.254.169.254/latest/meta-data';
  await assert.rejects(() => api.uploadAttachment({ accessToken: 'SECRET-TOKEN' }, image), (err) => err.code === 'PROFILE_UPLOAD_URL_BLOCKED');

  lastPutUrl = 'http://evil.example.com/put';
  await assert.rejects(() => api.uploadAttachment({ accessToken: 'SECRET-TOKEN' }, image), (err) => err.code === 'PROFILE_UPLOAD_URL_INSECURE');

  lastPutUrl = 'https://bucket.example.com/put';
  assert.equal(await api.uploadAttachment({ accessToken: 'SECRET-TOKEN' }, image), 'file-1');
  const put = calls.at(-1);
  assert.equal(put.redirect, 'error', 'redirects are never followed');
  assert.equal(put.headers.authorization, undefined, 'credentials are not sent to a foreign origin');

  // --- P1-2: an explicitly configured but missing profile must not fall back ---
  assert.throws(
    () => loadProtocolProfile(path.join(dir, 'missing-profile.json')),
    (err) => err.code === 'PROFILE_NOT_FOUND'
  );
});

test('session vault: QUICK_VAULT_KEY from the environment is used instead of the key file', async () => {
  const { SessionVault } = await import('../../src/quick-wire/session-capture.mjs');
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const crypto = await import('node:crypto');

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-vaultenv-'));
  const previous = process.env.QUICK_VAULT_KEY;
  process.env.QUICK_VAULT_KEY = crypto.randomBytes(32).toString('base64');
  try {
    const vault = new SessionVault({ dataDir: dir });
    await vault.put('acc-1', { cookieHeader: 'sessionid=SECRET-VALUE' });
    assert.equal((await vault.get('acc-1')).cookieHeader, 'sessionid=SECRET-VALUE');

    const files = await fs.readdir(dir);
    assert.ok(!files.includes('session.key'), 'no key file is created when the key comes from the environment');

    const vaultFile = await fs.readFile(path.join(dir, 'sessions.enc.json'), 'utf8');
    assert.ok(!vaultFile.includes('SECRET-VALUE'));
  } finally {
    if (previous === undefined) delete process.env.QUICK_VAULT_KEY;
    else process.env.QUICK_VAULT_KEY = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

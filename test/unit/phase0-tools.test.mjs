import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeHar } from '../../scripts/har-sanitize.mjs';
import { classifyAuth, classifyTransport, mapEndpoints, recommend } from '../../scripts/phase0-classify.mjs';

function harEntry({ method = 'GET', url, status = 200, mime = 'application/json', requestHeaders = [], responseText = '{}', requestBody = null }) {
  return {
    startedDateTime: new Date().toISOString(),
    time: 10,
    request: {
      method,
      url,
      headers: requestHeaders,
      postData: requestBody ? { mimeType: 'application/json', text: JSON.stringify(requestBody) } : undefined,
    },
    response: {
      status,
      headers: [{ name: 'Content-Type', value: mime }],
      content: { mimeType: mime, text: responseText },
    },
  };
}

const SECRETS = ['SECRET-TOKEN', 'SECRET-COOKIE', 'me@example.com', 'ya29.SECRET'];

test('phase0 har-sanitize: drops credential values, keeps body shape and records presence flags', () => {
  const har = {
    log: {
      entries: [
        harEntry({
          method: 'POST',
          url: 'https://quick.aws.com/api/chat?access_token=SECRET-TOKEN&threadId=t1',
          requestHeaders: [
            { name: 'Authorization', value: 'Bearer SECRET-TOKEN' },
            { name: 'Cookie', value: 'sid=SECRET-COOKIE' },
            { name: 'X-Csrf-Token', value: 'SECRET-TOKEN' },
            { name: 'Content-Type', value: 'application/json' },
          ],
          requestBody: { message: 'hello', conversationId: 'c1', accessToken: 'SECRET-TOKEN', user: { email: 'me@example.com', plan: 'plus' } },
          mime: 'text/event-stream',
          responseText: 'event: delta\ndata: {"type":"delta","text":"hi","token":"SECRET-TOKEN"}\n\nevent: done\ndata: {"type":"done"}\n\n',
        }),
        harEntry({ url: 'https://unrelated.example.com/track', responseText: 'nope' }),
      ],
    },
  };

  const artifact = sanitizeHar(har, { hosts: ['quick.aws.com'] });

  assert.equal(artifact.endpointCount, 1, 'non-matching hosts are dropped');
  assert.ok(artifact.hostsSeen.includes('unrelated.example.com'), 'hostsSeen still records every host');

  const serialized = JSON.stringify(artifact);
  for (const secret of SECRETS) {
    assert.ok(!serialized.includes(secret), `secret must not survive: ${secret}`);
  }

  const entry = artifact.endpoints[0];
  assert.deepEqual(entry.query, { threadId: 't1' }, 'credential query params are dropped, others kept');
  assert.equal(entry.authSignals.hadCookie, true);
  assert.equal(entry.authSignals.hadAuthorization, true);
  assert.equal(entry.authSignals.authScheme, 'bearer');
  assert.equal(entry.authSignals.hadCsrfHeader, true);
  assert.equal(entry.requestBody.shape.message, 'hello');
  assert.equal(entry.requestBody.shape.accessToken, '[redacted]');
  assert.equal(entry.requestBody.shape.user.email, '[redacted]');
  assert.equal(entry.requestBody.shape.user.plan, 'plus', 'non-sensitive values stay readable');
  assert.equal(entry.responseBody.kind, 'sse');
  assert.equal(entry.responseBody.frames[0].event, 'delta');
  assert.equal(entry.responseBody.frames[0].data.token, '[redacted]');
});

test('phase0 classifier: identity-center + SSE capture recommends the OAuth loopback path', () => {
  const artifact = sanitizeHar({
    log: {
      entries: [
        harEntry({ url: 'https://portal.sso.us-east-1.amazonaws.com/federation/console', status: 302, mime: 'text/html', responseText: '' }),
        harEntry({ method: 'POST', url: 'https://oidc.us-east-1.amazonaws.com/token', requestHeaders: [{ name: 'Content-Type', value: 'application/x-www-form-urlencoded' }] }),
        harEntry({
          method: 'POST',
          url: 'https://quick.aws.com/api/chat/completions',
          requestHeaders: [{ name: 'Authorization', value: 'Bearer SECRET-TOKEN' }],
          mime: 'text/event-stream',
          responseText: 'event: delta\ndata: {"type":"delta","text":"hi"}\n\n',
        }),
      ],
    },
  }, { hosts: ['quick.aws.com', 'amazonaws.com'] });

  const auth = classifyAuth(artifact);
  assert.ok(auth.families.includes('identity-center'));
  assert.equal(classifyTransport(artifact).includes('sse'), true);

  const plan = recommend(auth, classifyTransport(artifact));
  assert.match(plan.path, /OAuth loopback/);

  const roles = mapEndpoints(artifact).map((e) => e.roles.join(','));
  assert.ok(roles.some((r) => r.includes('chat')));
  assert.ok(roles.some((r) => r.includes('auth')));
});

test('phase0 classifier: social login + cookie session capture recommends Plan B', () => {
  const artifact = sanitizeHar({
    log: {
      entries: [
        harEntry({ url: 'https://accounts.google.com/o/oauth2/auth?client_id=x', status: 302, mime: 'text/html', responseText: '' }),
        harEntry({ method: 'POST', url: 'https://quick.aws.com/api/auth/session', requestHeaders: [{ name: 'Cookie', value: 'sid=SECRET-COOKIE' }] }),
        harEntry({ method: 'POST', url: 'https://quick.aws.com/api/chat', requestHeaders: [{ name: 'Cookie', value: 'sid=SECRET-COOKIE' }] }),
      ],
    },
  }, { hosts: ['quick.aws.com'] });

  const auth = classifyAuth(artifact);
  assert.ok(auth.families.includes('social-login'), 'social host is detected through hostsSeen');
  assert.ok(auth.families.includes('cookie-session'), 'cookie presence is detected without the value');

  const plan = recommend(auth, classifyTransport(artifact));
  assert.match(plan.path, /session capture/);
});

test('phase0 classifier: a capture without auth evidence stays undetermined instead of guessing', () => {
  const artifact = sanitizeHar({
    log: { entries: [harEntry({ url: 'https://quick.aws.com/api/chat' })] },
  }, { hosts: ['quick.aws.com'] });

  const auth = classifyAuth(artifact);
  assert.deepEqual(auth.families, []);
  assert.equal(recommend(auth, classifyTransport(artifact)).path, 'Undetermined');
});

test('phase0 emit-profile → loader: TODO placeholders block startup instead of failing at runtime', async () => {
  const { buildProfile } = await import('../../scripts/phase0-emit-profile.mjs');
  const { normalizeProfile } = await import('../../src/quick-wire/protocol-profile.mjs');
  const { sanitizeHar } = await import('../../scripts/har-sanitize.mjs');

  const artifact = sanitizeHar({
    log: {
      entries: [
        harEntry({
          method: 'POST',
          url: 'https://quick.aws.com/api/chat',
          requestHeaders: [{ name: 'Authorization', value: 'Bearer SECRET-TOKEN' }],
          mime: 'text/event-stream',
          responseText: 'data: {"delta":{"text":"hi"}}\n\n',
        }),
      ],
    },
  }, { hosts: ['quick.aws.com'] });

  const profile = buildProfile(artifact, { baseUrl: 'https://quick.aws.com' });
  assert.equal(profile.stream.framing, 'sse', 'framing is proven by the capture');
  assert.ok(profile._unresolved.length > 0);

  assert.throws(
    () => normalizeProfile(profile),
    (err) => err.code === 'PROFILE_UNRESOLVED' && /TODO/.test(err.message)
  );

  // Once a human replaces every placeholder the same object loads.
  const filled = JSON.parse(JSON.stringify(profile));
  delete filled._unresolved;
  filled.models = ['quick-standard'];
  filled.endpoints.threadCreate = { method: 'POST', path: '/api/threads', idPath: 'id' };
  filled.endpoints.upload = { mode: 'none' };
  filled.stream.paths = { delta: 'delta.text', done: 'done', model: 'model' };
  assert.equal(normalizeProfile(filled).stream.deltaPath, 'delta.text');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { createGatewayServer } from '../../src/server.mjs';
import { createSyntheticQuickSuite, makeSseResponse } from '../../src/quick-wire/synthetic-adapter.mjs';
import { listenLocal } from '../helpers/loopback.mjs';

async function startTestServer(options = {}) {
  const synthetic = createSyntheticQuickSuite(options.syntheticOptions);
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  for (const acc of options.accounts ?? [{ id: 'acc-1', token: 'tok-1' }]) {
    await accounts.addAccount(acc.id, {
      label: acc.id,
      proxyUrl: acc.proxyUrl ?? null,
      credentials: { accessToken: acc.token },
    });
  }
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });
  const server = createGatewayServer({
    provider,
    pool,
    apiKeys: options.apiKeys ?? ['test-key-123'],
  });
  const { port } = await listenLocal(server); // §33: rendezvous, not just `listening` (§30.8)
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    synthetic,
    accounts,
    pool,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('M1 HTTP Contract: /health, /ready, auth guard, /v1/models, JSON & SSE /v1/chat/completions', async () => {
  const ctx = await startTestServer();
  try {
    // 1. /health and /ready (zero automatic model probes)
    const healthRes = await fetch(`${ctx.baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.equal((await healthRes.json()).ok, true);

    const readyRes = await fetch(`${ctx.baseUrl}/ready`);
    assert.equal(readyRes.status, 200);
    const readyBody = await readyRes.json();
    assert.equal(readyBody.ready, true);
    assert.equal(readyBody.automaticModelProbes, false);
    assert.equal(ctx.synthetic.stats.chatCalls.length, 0);

    // 2. Bearer auth guard on /v1/models
    const unauthRes = await fetch(`${ctx.baseUrl}/v1/models`);
    assert.equal(unauthRes.status, 401);

    const modelsRes = await fetch(`${ctx.baseUrl}/v1/models`, {
      headers: { Authorization: 'Bearer test-key-123' },
    });
    assert.equal(modelsRes.status, 200);
    const modelsBody = await modelsRes.json();
    assert.equal(modelsBody.object, 'list');
    assert.ok(modelsBody.data.some((m) => m.id === 'quick-standard'));

    // 3. Non-streaming JSON /v1/chat/completions + advisory headers
    const chatRes = await fetch(`${ctx.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-key-123',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'quick-standard',
        messages: [{ role: 'user', content: 'hello gateway' }],
        max_tokens: 100,
      }),
    });
    assert.equal(chatRes.status, 200);
    assert.equal(chatRes.headers.get('x-quick-usage'), 'estimated');
    assert.equal(chatRes.headers.get('x-quick-token-limit'), 'not-enforced');
    const chatBody = await chatRes.json();
    assert.equal(chatBody.object, 'chat.completion');
    assert.equal(chatBody.choices[0].message.content, 'Synthetic Quick reply: hello gateway');
    assert.equal(chatBody.usage.estimated, true);

    // 4. Streaming SSE /v1/chat/completions
    const sseRes = await fetch(`${ctx.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-key-123',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'quick-standard',
        stream: true,
        messages: [{ role: 'user', content: 'stream test' }],
      }),
    });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type'), /text\/event-stream/);
    const sseText = await sseRes.text();
    assert.ok(sseText.includes('Synthetic Quick reply: stream test'));
    assert.ok(sseText.includes('data: [DONE]'));

    // 5. Fail-closed on unsupported parameter
    const badRes = await fetch(`${ctx.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-key-123',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'quick-standard',
        store: true,
        messages: [{ role: 'user', content: 'nope' }],
      }),
    });
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.equal(badBody.error.code, 'UNSUPPORTED_PARAMETER');
    assert.equal(badBody.error.param, 'store');
  } finally {
    await ctx.close();
  }
});

test('M1 HTTP Contract: post-commit SSE interruption terminates with incomplete: true + [DONE]', async () => {
  const bigChunk = 'Z'.repeat(2100);
  const ctx = await startTestServer({
    syntheticOptions: {
      accountScripts: {
        'acc-1': [
          () =>
            makeSseResponse([
              `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
              `data: ${JSON.stringify({ type: 'delta', text: bigChunk })}\n\n`,
              `data: ${JSON.stringify({ type: 'error', code: 'UPSTREAM_DROP', message: 'dropped' })}\n\n`,
            ]),
        ],
      },
    },
  });

  try {
    const res = await fetch(`${ctx.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-key-123',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'quick-standard',
        stream: true,
        messages: [{ role: 'user', content: 'long stream' }],
      }),
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.ok(raw.includes(bigChunk));
    assert.ok(raw.includes('"incomplete":true'));
    assert.ok(raw.includes('UPSTREAM_DROP'));
    assert.ok(raw.includes('data: [DONE]'));
  } finally {
    await ctx.close();
  }
});

test('M1 HTTP Contract: empty apiKeys fails closed with 401 unless allowUnauthenticatedLocal is set', async () => {
  const ctx = await startTestServer({ apiKeys: [] });
  try {
    const res = await fetch(`${ctx.baseUrl}/v1/models`);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error.code, 'UNAUTHORIZED');
  } finally {
    await ctx.close();
  }
});

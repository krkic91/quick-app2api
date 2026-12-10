import test from 'node:test';
import assert from 'node:assert/strict';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { readBoundedLines } from '../../src/quick-wire/wire-codec.mjs';
import { createSyntheticQuickSuite, makeSseResponse } from '../../src/quick-wire/synthetic-adapter.mjs';

async function collect(gen) {
  const events = [];
  for await (const ev of gen) events.push(ev);
  return events;
}

test('QuickProvider: early EOF (< 2,048 bytes) commits cleanly, marks model verified, and passes AbortSignal to deleteThread', async () => {
  const synthetic = createSyntheticQuickSuite();
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { credentials: { accessToken: 'tok-1' } });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });

  const events = await collect(
    provider.streamCompletion({ model: 'quick-standard', messages: [{ role: 'user', content: 'Hi' }] })
  );
  const text = events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
  assert.equal(text, 'Synthetic Quick reply: Hi');
  assert.equal(events.at(-1).type, 'done');
  assert.equal(accounts.getAccount('acc-1').modelStates['quick-standard'].state, 'verified');
  assert.equal(accounts.getAccount('acc-1').modelStates['quick-pro'].state, 'unverified');
  assert.equal(synthetic.stats.deleteThreadCalls.length, 1);
  assert.equal(synthetic.stats.deleteThreadCalls[0].hasSignal, true);
});

test('QuickProvider: 401 auth_expired triggers single-flight refresh and retries the SAME account with new token', async () => {
  const synthetic = createSyntheticQuickSuite({
    accountScripts: {
      'acc-1': [
        () => new Response('unauthorized', { status: 401 }),
        ({ authHeader }) =>
          makeSseResponse([
            `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: `ok-with:${authHeader}` })}\n\n`,
            'data: [DONE]\n\n',
          ]),
      ],
    },
  });
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { credentials: { accessToken: 'expired-tok' } });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });

  const events = await collect(
    provider.streamCompletion({ model: 'quick-standard', messages: [{ role: 'user', content: 'retry me' }] })
  );
  const text = events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
  assert.match(text, /^ok-with:Bearer expired-tok-refreshed-1$/);
  assert.equal(synthetic.stats.refreshCalls.length, 1);
  assert.equal(synthetic.stats.chatCalls.length, 2);
  assert.equal(synthetic.stats.chatCalls[0].accountId, 'acc-1');
  assert.equal(synthetic.stats.chatCalls[1].accountId, 'acc-1');
});

test('QuickProvider: 403 WAF fails over to another account/proxy WITHOUT calling refreshSession', async () => {
  const synthetic = createSyntheticQuickSuite({
    accountScripts: {
      'acc-1': [
        () => new Response('<html>CloudFront AWS WAF Challenge</html>', {
          status: 403,
          headers: { 'x-amzn-waf-action': 'challenge' },
        }),
      ],
      'acc-2': [
        () =>
          makeSseResponse([
            `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: 'served-by-acc-2' })}\n\n`,
            'data: [DONE]\n\n',
          ]),
      ],
    },
  });
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { proxyUrl: 'http://p1:8080', credentials: { accessToken: 't1' } });
  await accounts.addAccount('acc-2', { proxyUrl: 'http://p2:8080', credentials: { accessToken: 't2' } });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });

  const events = await collect(
    provider.streamCompletion({ model: 'quick-standard', messages: [{ role: 'user', content: 'waf test' }] })
  );
  const text = events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
  assert.equal(text, 'served-by-acc-2');
  assert.equal(synthetic.stats.refreshCalls.length, 0);
});

test('QuickProvider: pre-commit stream error (< 2KB) fails over cleanly with zero splicing', async () => {
  const synthetic = createSyntheticQuickSuite({
    accountScripts: {
      'acc-1': [
        () =>
          makeSseResponse([
            `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: 'partial-garbage-from-acc-1' })}\n\n`,
            `data: ${JSON.stringify({ type: 'error', code: 'UPSTREAM_RESET', message: 'reset' })}\n\n`,
          ]),
      ],
      'acc-2': [
        () =>
          makeSseResponse([
            `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: 'clean-answer-from-acc-2' })}\n\n`,
            'data: [DONE]\n\n',
          ]),
      ],
    },
  });
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { credentials: { accessToken: 't1' } });
  await accounts.addAccount('acc-2', { credentials: { accessToken: 't2' } });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });

  const events = await collect(
    provider.streamCompletion({ model: 'quick-standard', messages: [{ role: 'user', content: 'test' }] })
  );
  const text = events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
  assert.equal(text, 'clean-answer-from-acc-2');
  assert.ok(!text.includes('partial-garbage'));
});

test('QuickProvider: post-commit stream error (>= 2KB) emits incomplete event and NEVER retries', async () => {
  const bigChunk = 'A'.repeat(2100);
  const synthetic = createSyntheticQuickSuite({
    accountScripts: {
      'acc-1': [
        () =>
          makeSseResponse([
            `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: bigChunk })}\n\n`,
            `data: ${JSON.stringify({ type: 'error', code: 'MID_STREAM_DROP', message: 'dropped' })}\n\n`,
          ]),
      ],
    },
  });
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { credentials: { accessToken: 't1' } });
  await accounts.addAccount('acc-2', { credentials: { accessToken: 't2' } });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });

  const events = await collect(
    provider.streamCompletion({ model: 'quick-standard', messages: [{ role: 'user', content: 'big' }] })
  );
  assert.equal(synthetic.stats.chatCalls.length, 1); // Zero failover after commit
  assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), bigChunk);
  assert.equal(events.at(-1).type, 'incomplete');
  assert.equal(events.at(-1).reason, 'MID_STREAM_DROP');
});

test('QuickProvider: silent model downgrade is rejected fail-closed and recorded per-model', async () => {
  const synthetic = createSyntheticQuickSuite({
    accountScripts: {
      'acc-1': [
        () =>
          makeSseResponse([
            `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: 'downgraded' })}\n\n`,
            'data: [DONE]\n\n',
          ]),
      ],
    },
  });
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { credentials: { accessToken: 't1' } });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });

  await assert.rejects(
    () => collect(provider.streamCompletion({ model: 'quick-pro', messages: [{ role: 'user', content: 'hi' }] })),
    (err) => err.code === 'MODEL_DOWNGRADE_REJECTED' && err.status === 502
  );
  assert.equal(accounts.getAccount('acc-1').modelStates['quick-pro'].state, 'rejected');
});

test('QuickProvider: missing meta frame fails closed with 502 MODEL_META_MISSING and never marks verified', async () => {
  const synthetic = createSyntheticQuickSuite({
    accountScripts: {
      'acc-1': [
        () =>
          makeSseResponse([
            `data: ${JSON.stringify({ type: 'delta', text: 'no meta frame emitted' })}\n\n`,
            'data: [DONE]\n\n',
          ]),
      ],
    },
  });
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { credentials: { accessToken: 't1' } });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });

  await assert.rejects(
    () => collect(provider.streamCompletion({ model: 'quick-standard', messages: [{ role: 'user', content: 'hi' }] })),
    (err) => err.code === 'MODEL_META_MISSING' && err.status === 502
  );
  assert.equal(accounts.getAccount('acc-1').modelStates['quick-standard'].state, 'rejected');
});

test('QuickProvider: maxAttempts=1 still refreshes 401 and succeeds on same account', async () => {
  const synthetic = createSyntheticQuickSuite({
    accountScripts: {
      'acc-1': [
        () => new Response('unauthorized', { status: 401 }),
        () =>
          makeSseResponse([
            `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: 'recovered-with-maxAttempts-1' })}\n\n`,
            'data: [DONE]\n\n',
          ]),
      ],
    },
  });
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { credentials: { accessToken: 'old' } });
  const pool = new AccountPool({ accounts, maxAttempts: 1 });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });

  const events = await collect(
    provider.streamCompletion({ model: 'quick-standard', messages: [{ role: 'user', content: 'hi' }] })
  );
  assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'recovered-with-maxAttempts-1');
});

test('readBoundedLines enforces maxFrameBytes and idleTimeoutMs', async () => {
  const encoder = new TextEncoder();
  const hugeStream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('x'.repeat(200) + '\n'));
      controller.close();
    },
  });
  await assert.rejects(async () => {
    for await (const _line of readBoundedLines(hugeStream, { maxFrameBytes: 64 })) {
      // consume
    }
  }, (err) => err.code === 'STREAM_FRAME_LIMIT');

  const slowStream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('line1\n'));
      // never closes or emits second chunk
    },
  });
  await assert.rejects(async () => {
    for await (const _line of readBoundedLines(slowStream, { firstByteTimeoutMs: 500, idleTimeoutMs: 40 })) {
      // consume line1 then wait
    }
  }, (err) => err.code === 'STREAM_IDLE_TIMEOUT');
});

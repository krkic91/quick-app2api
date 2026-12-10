import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChatCompletionJson,
  buildResponsesJson,
  buildSseChunk,
  buildSseUsageChunk,
  buildUsagePayload,
  hasRealUsage,
  normalizeChatCompletionRequest,
  resolveUsage,
} from '../../src/http/openai-mapper.mjs';

const base = { id: 'x', created: 1, model: 'quick-standard', text: 'PONG', promptText: 'hi' };

// The verified live `turn_usage` shape: AWS reports `input_tokens` EXCLUDING the cached prompt
// tokens, so a naive pass-through produced `prompt_tokens: 4` with `total_tokens: 70645`.
const liveUsage = {
  promptTokens: 4,
  completionTokens: 4,
  totalTokens: 70_645,
  cacheReadTokens: 69_205,
  cacheWriteTokens: 1_429,
  resolvedModelId: 'us.anthropic.claude-opus-5-5',
};

test('usage: falls back to the local estimate when the transport has none', () => {
  const body = buildChatCompletionJson(base);
  assert.equal(body.usage.estimated, true);
  assert.equal(body.usage.cached_tokens, undefined);
  assert.ok(body.usage.total_tokens > 0);
});

test('usage: live Quick `turn_usage` is normalized to the OpenAI contract', () => {
  const body = buildChatCompletionJson({ ...base, usage: liveUsage });
  assert.equal(body.usage.estimated, false);
  // OpenAI counts cached prompt tokens INSIDE prompt_tokens (review R10-E).
  assert.equal(body.usage.prompt_tokens, 70_641);
  assert.equal(body.usage.completion_tokens, 4);
  // ... and the invariant clients bill with must hold, while the upstream total is preserved.
  assert.equal(body.usage.total_tokens, 70_645);
  assert.equal(body.usage.total_tokens, body.usage.prompt_tokens + body.usage.completion_tokens);
  // OpenAI standard location, not a top-level key (review R7, finding E).
  assert.equal(body.usage.prompt_tokens_details.cached_tokens, 69_205);
  assert.equal(body.usage.cached_tokens, undefined);
  // The gateway still reports the requested canonical model, never the AWS id.
  assert.equal(body.model, 'quick-standard');
});

test('usage: partial/unknown upstream usage degrades to the estimate instead of NaN', () => {
  const body = buildChatCompletionJson({ ...base, usage: { promptTokens: 4 } });
  assert.equal(body.usage.estimated, true);
  assert.ok(Number.isFinite(body.usage.total_tokens));
  assert.equal(buildChatCompletionJson({ ...base, usage: null }).usage.estimated, true);

  // Review R7-A: `Number(null)`/`Number('')` are 0, which would have looked like a real 0-token usage.
  for (const bogus of [{ completionTokens: null }, { completion_tokens: null }, { completionTokens: '' }, { completionTokens: 'abc' }]) {
    const out = buildChatCompletionJson({ ...base, usage: bogus });
    assert.equal(out.usage.estimated, true, `must fall back for ${JSON.stringify(bogus)}`);
    assert.ok(Number.isFinite(out.usage.total_tokens));
    assert.ok(out.usage.total_tokens > 0);
    assert.equal(hasRealUsage(bogus), false);
  }
  assert.equal(hasRealUsage({ completion_tokens: 0 }), true, 'a genuine zero still counts as real');
  assert.equal(hasRealUsage({ completionTokens: '5' }), true, 'numeric strings are accepted');
});

test('usage: resolveUsage folds cache reads/writes into the prompt count', () => {
  const resolved = resolveUsage({
    usage: { promptTokens: 10, cacheReadTokens: 90, cacheWriteTokens: 5, completionTokens: 5, totalTokens: 110 },
  });
  assert.deepEqual(resolved, {
    promptTokens: 105,
    completionTokens: 5,
    totalTokens: 110,
    cachedTokens: 90,
    estimated: false,
  });
  // No upstream total: the sum is the total.
  const noTotal = resolveUsage({ usage: { prompt_tokens: 10, cached_tokens: 90, completion_tokens: 5 } });
  assert.equal(noTotal.promptTokens, 100);
  assert.equal(noTotal.totalTokens, 105);
  // Nothing usable: estimate from the text we have.
  const estimated = resolveUsage({ usage: null, promptText: 'abcd', fallbackText: 'efgh' });
  assert.deepEqual(estimated, { promptTokens: 1, completionTokens: 1, totalTokens: 2, cachedTokens: 0, estimated: true });
});

test('usage: buildUsagePayload keeps the SDK-safe shape', () => {
  const withCache = buildUsagePayload(resolveUsage({ usage: liveUsage }));
  assert.deepEqual(withCache, {
    prompt_tokens: 70_641,
    completion_tokens: 4,
    total_tokens: 70_645,
    prompt_tokens_details: { cached_tokens: 69_205 },
    estimated: false,
  });
  const estimated = buildUsagePayload(resolveUsage({ promptText: 'abcd', fallbackText: '' }));
  assert.equal(estimated.prompt_tokens_details, undefined);
  assert.equal(estimated.estimated, true);
});

test('usage: /v1/responses reports the same real counts under the Responses key names', () => {
  const body = buildResponsesJson({ id: 'r', created: 1, model: 'quick-standard', text: 'PONG', promptText: 'hi', usage: liveUsage });
  assert.equal(body.usage.estimated, false);
  assert.equal(body.usage.input_tokens, 70_641);
  assert.equal(body.usage.output_tokens, 4);
  assert.equal(body.usage.total_tokens, 70_645);
  assert.equal(body.usage.input_tokens_details.cached_tokens, 69_205);
  // Estimate path stays marked as estimated.
  const estimated = buildResponsesJson({ id: 'r', created: 1, model: 'quick-standard', text: 'PONG', promptText: 'hi' });
  assert.equal(estimated.usage.estimated, true);
  assert.ok(estimated.usage.total_tokens > 0);
});

test('stream: chunks omit `usage` unless include_usage asked for `usage: null`', () => {
  const plain = JSON.parse(buildSseChunk({ id: 'x', created: 1, model: 'm', delta: { content: 'a' } }).replace(/^data: /, ''));
  assert.equal('usage' in plain, false);
  const withNull = JSON.parse(
    buildSseChunk({ id: 'x', created: 1, model: 'm', delta: { content: 'a' }, usage: null }).replace(/^data: /, '')
  );
  assert.equal(withNull.usage, null);
  assert.equal(withNull.choices[0].finish_reason, null);
});

test('stream: the include_usage terminal chunk has empty choices and no finish_reason', () => {
  const raw = buildSseUsageChunk({
    id: 'chatcmpl_1',
    created: 1,
    model: 'quick-standard',
    usage: buildUsagePayload(resolveUsage({ usage: liveUsage })),
  });
  assert.ok(raw.startsWith('data: '));
  assert.ok(raw.endsWith('\n\n'));
  const chunk = JSON.parse(raw.replace(/^data: /, ''));
  assert.equal(chunk.object, 'chat.completion.chunk');
  assert.deepEqual(chunk.choices, []);
  assert.equal(chunk.usage.total_tokens, 70_645);
  assert.equal(chunk.usage.estimated, false);
});

test('stream_options: include_usage is validated like upstream', async () => {
  const ok = await normalizeChatCompletionRequest({
    model: 'quick-standard',
    messages: [{ role: 'user', content: 'hi' }],
    stream: true,
    stream_options: { include_usage: true },
  });
  assert.equal(ok.streamIncludeUsage, true);

  const unknownSubKey = await normalizeChatCompletionRequest({
    model: 'quick-standard',
    messages: [{ role: 'user', content: 'hi' }],
    stream: true,
    // Newer SDKs send extra sub-options; they must not break the turn.
    stream_options: { include_usage: false, include_obfuscation: true },
  });
  assert.equal(unknownSubKey.streamIncludeUsage, false);

  const noOption = await normalizeChatCompletionRequest({
    model: 'quick-standard',
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.equal(noOption.streamIncludeUsage, false);

  await assert.rejects(
    () => normalizeChatCompletionRequest({
      model: 'quick-standard',
      messages: [{ role: 'user', content: 'hi' }],
      stream_options: { include_usage: true },
    }),
    (err) => err.code === 'INVALID_STREAM_OPTIONS' && err.status === 400
  );
  await assert.rejects(
    () => normalizeChatCompletionRequest({
      model: 'quick-standard',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      stream_options: { include_usage: 'yes' },
    }),
    (err) => err.code === 'INVALID_STREAM_OPTIONS' && err.param === 'stream_options.include_usage'
  );
  await assert.rejects(
    () => normalizeChatCompletionRequest({
      model: 'quick-standard',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      stream_options: ['include_usage'],
    }),
    (err) => err.code === 'INVALID_STREAM_OPTIONS'
  );
});

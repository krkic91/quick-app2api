import crypto from 'node:crypto';
import { CANONICAL_MODELS } from '../gateway/state.mjs';
import { compileToolPolicy, renderToolPromptInstructions } from '../tool-protocol.mjs';
import { flattenResponsesTools } from '../responses-tool-namespaces.mjs';
import { normalizeStructuredOutput, renderStructuredOutputInstructions } from '../gateway/structured-output.mjs';
import { IMAGE_LIMITS, parseDataImageUrl } from '../image-input.mjs';
import { downloadRemoteImage } from '../image-url.mjs';

const CHAT_UNSUPPORTED_FIELDS = new Set([
  'previous_response_id',
  'conversation',
  'audio',
]);

const RESPONSES_UNSUPPORTED_FIELDS = new Set([
  'previous_response_id',
  'conversation',
  'response_format',
]);

const ADVISORY_FIELDS = new Set([
  'temperature',
  'top_p',
  'max_tokens',
  'max_completion_tokens',
  'max_output_tokens',
  'presence_penalty',
  'frequency_penalty',
  'seed',
  'stop',
  'user',
  'metadata',
  'service_tier',
  'reasoning_effort',
]);

export function makeHttpError(status, code, message, param = null) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  if (param) err.param = param;
  return err;
}

export function listOpenAiModels() {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    object: 'list',
    data: Object.values(CANONICAL_MODELS).map((m) => ({
      id: m.id,
      object: 'model',
      created: nowSec,
      owned_by: 'aws-quick-gateway',
      // NEVER measured for these ids; advertising 128k/256k made clients (OpenWebUI, Cline…) cut or
      // overload prompts on a number nobody verified. `null` keeps the key stable without lying.
      context_window: m.contextWindow ?? null,
      // §27.4: the tier this id maps to on the wire, so a client can see that `quick-research` is an
      // alias instead of assuming a distinct upstream model exists.
      agent_mode: m.agentMode ?? null,
      ...(m.aliasOf ? { alias_of: m.aliasOf } : {}),
    })),
  };
}

async function resolveImageUrlPart(url, { allowRemoteImages = false, remoteImageOptions = {} } = {}) {
  if (typeof url !== 'string' || !url) {
    throw makeHttpError(400, 'INVALID_IMAGE_URL', 'Image URL must be a non-empty string');
  }
  if (url.startsWith('data:')) {
    return parseDataImageUrl(url);
  }
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return downloadRemoteImage(url, { allowRemoteImages, ...remoteImageOptions });
  }
  throw makeHttpError(400, 'UNSUPPORTED_IMAGE_SCHEME', 'Only base64 data: or opt-in http(s): image URLs are supported');
}

function assertImageBudget(images) {
  if (images.length > IMAGE_LIMITS.maxImages) {
    throw makeHttpError(400, 'IMAGE_COUNT_LIMIT', `Exceeds max ${IMAGE_LIMITS.maxImages} images per request`);
  }
  let totalBytes = 0;
  for (const img of images) {
    totalBytes += img.bytes;
    if (totalBytes > IMAGE_LIMITS.maxTotalBytes) {
      throw makeHttpError(413, 'IMAGE_SIZE_LIMIT', `Combined images exceed ${IMAGE_LIMITS.maxTotalBytes} bytes`);
    }
  }
}

/**
 * `stream_options.include_usage` (OpenAI): the only sub-option that changes the wire.
 *
 * Unknown sub-keys are ignored ON PURPOSE — OpenAI keeps adding options there
 * (`include_obfuscation`, …) and failing closed would break newer SDKs for a flag that has no
 * effect on this gateway. `stream_options` without `stream: true` is an error, like upstream.
 */
function normalizeStreamOptions(raw, stream) {
  const options = raw.stream_options;
  if (options === undefined || options === null) return false;
  if (typeof options !== 'object' || Array.isArray(options)) {
    throw makeHttpError(400, 'INVALID_STREAM_OPTIONS', 'stream_options must be a JSON object', 'stream_options');
  }
  if (!stream) {
    throw makeHttpError(400, 'INVALID_STREAM_OPTIONS', 'stream_options requires stream: true', 'stream_options');
  }
  const includeUsage = options.include_usage;
  if (includeUsage !== undefined && includeUsage !== null && typeof includeUsage !== 'boolean') {
    throw makeHttpError(400, 'INVALID_STREAM_OPTIONS', 'stream_options.include_usage must be a boolean', 'stream_options.include_usage');
  }
  return includeUsage === true;
}
/**
 * Validate & normalize OpenAI POST /v1/chat/completions payload (fail-closed).
 */
export async function normalizeChatCompletionRequest(raw, { allowRemoteImages = false, remoteImageOptions = {} } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw makeHttpError(400, 'INVALID_REQUEST', 'Request body must be a JSON object');
  }

  for (const field of CHAT_UNSUPPORTED_FIELDS) {
    if (raw[field] !== undefined && raw[field] !== null) {
      throw makeHttpError(400, 'UNSUPPORTED_PARAMETER', `Unsupported parameter: ${field}`, field);
    }
  }

  if (raw.modalities !== undefined && raw.modalities !== null) {
    if (!Array.isArray(raw.modalities) || raw.modalities.length !== 1 || raw.modalities[0] !== 'text') {
      throw makeHttpError(400, 'UNSUPPORTED_PARAMETER', 'Only modalities: ["text"] is supported', 'modalities');
    }
  }

  if (raw.store !== undefined && raw.store !== null && raw.store !== false) {
    throw makeHttpError(400, 'UNSUPPORTED_PARAMETER', 'Only store: false is supported', 'store');
  }

  if (raw.n !== undefined && raw.n !== null && raw.n !== 1) {
    throw makeHttpError(400, 'UNSUPPORTED_PARAMETER', 'Only n: 1 is supported', 'n');
  }

  const stream = Boolean(raw.stream);
  const streamIncludeUsage = normalizeStreamOptions(raw, stream);

  const model = typeof raw.model === 'string' ? raw.model.trim() : '';
  if (!CANONICAL_MODELS[model]) {
    throw makeHttpError(400, 'UNSUPPORTED_MODEL', `Unsupported model: ${model || '(empty)'}`, 'model');
  }

  if (!Array.isArray(raw.messages) || raw.messages.length === 0) {
    throw makeHttpError(400, 'INVALID_MESSAGES', 'messages must be a non-empty array', 'messages');
  }
  if (raw.messages.length > 1024) {
    throw makeHttpError(400, 'MESSAGE_LIMIT_EXCEEDED', 'messages exceeds maximum of 1024 items', 'messages');
  }

  const toolPolicy = compileToolPolicy(raw.tools, raw.tool_choice, {
    parallelToolCalls: raw.parallel_tool_calls !== false,
  });
  const structuredOutput = normalizeStructuredOutput(raw.response_format, { paramName: 'response_format' });
  if (toolPolicy.enabled && structuredOutput.type !== 'text') {
    throw makeHttpError(400, 'UNSUPPORTED_COMBINATION', 'Cannot combine caller tools with JSON response_format in the same turn', 'response_format');
  }

  const images = [];
  const messages = [];

  for (let idx = 0; idx < raw.messages.length; idx += 1) {
    const msg = raw.messages[idx];
    if (!msg || typeof msg !== 'object') {
      throw makeHttpError(400, 'INVALID_MESSAGE', `messages[${idx}] must be an object`, `messages[${idx}]`);
    }
    const role = msg.role;
    if (!['system', 'developer', 'user', 'assistant', 'tool'].includes(role)) {
      throw makeHttpError(400, 'INVALID_ROLE', `Unsupported role at messages[${idx}]: ${role}`, `messages[${idx}].role`);
    }

    let content = '';
    if (typeof msg.content === 'string') {
      content = msg.content;
    } else if (Array.isArray(msg.content)) {
      const textParts = [];
      for (const part of msg.content) {
        if (!part || typeof part !== 'object') continue;
        if ((part.type === 'text' || part.type === 'input_text') && typeof part.text === 'string') {
          textParts.push(part.text);
        } else if (part.type === 'image_url') {
          if (role !== 'user') {
            throw makeHttpError(400, 'INVALID_IMAGE_ROLE', 'Images are only allowed in user messages', `messages[${idx}].content`);
          }
          const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
          const detail = part.image_url?.detail;
          if (detail !== undefined && detail !== null && detail !== 'auto') {
            throw makeHttpError(400, 'UNSUPPORTED_IMAGE_DETAIL', `Unsupported image detail: ${detail}`, `messages[${idx}].content`);
          }
          const validated = await resolveImageUrlPart(url, { allowRemoteImages, remoteImageOptions });
          images.push(validated);
          const ext = validated.mimeType.split('/')[1];
          textParts.push(`[image-${images.length}.${ext}]`);
        }
      }
      content = textParts.join('\n');
    } else if (msg.content !== null && msg.content !== undefined) {
      throw makeHttpError(400, 'INVALID_CONTENT', `Invalid content at messages[${idx}]`, `messages[${idx}].content`);
    }

    // Historical assistant tool_calls replay
    if (role === 'assistant' && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      const replaySummary = JSON.stringify(
        msg.tool_calls.map((tc) => ({
          id: tc.id,
          name: tc.function?.name,
          arguments: tc.function?.arguments,
        }))
      );
      content = content ? `${content}\n[Prior tool calls]: ${replaySummary}` : `[Prior tool calls]: ${replaySummary}`;
    }
    if (role === 'tool') {
      content = `[Caller tool result for ${msg.tool_call_id ?? 'unknown'}]: ${content}`;
    }

    messages.push({ role, content });
  }

  assertImageBudget(images);

  // Inject protocol instructions as leading system message when tools or structured output are active
  const extraInstructions = [
    renderToolPromptInstructions(toolPolicy),
    renderStructuredOutputInstructions(structuredOutput),
  ].filter(Boolean);

  const finalMessages = extraInstructions.length > 0
    ? [{ role: 'system', content: extraInstructions.join('\n\n') }, ...messages]
    : messages;

  const ignoredParameters = [];
  let tokenLimitIgnored = false;
  for (const field of ADVISORY_FIELDS) {
    if (raw[field] !== undefined && raw[field] !== null) {
      ignoredParameters.push(field);
      if (field === 'max_tokens' || field === 'max_completion_tokens') tokenLimitIgnored = true;
    }
  }

  return {
    endpoint: 'chat',
    model,
    messages: finalMessages,
    images,
    toolPolicy,
    structuredOutput,
    stream,
    streamIncludeUsage,
    ignoredParameters,
    tokenLimitIgnored,
  };
}

/**
 * Validate & normalize OpenAI POST /v1/responses payload (fail-closed).
 * Supports string/array input, instructions, flat & type:namespace tools, text.format, input_image, function_call replay.
 */
export async function normalizeResponsesRequest(raw, { allowRemoteImages = false, remoteImageOptions = {} } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw makeHttpError(400, 'INVALID_REQUEST', 'Request body must be a JSON object');
  }

  for (const field of RESPONSES_UNSUPPORTED_FIELDS) {
    if (raw[field] !== undefined && raw[field] !== null) {
      throw makeHttpError(400, 'UNSUPPORTED_PARAMETER', `Unsupported parameter: ${field}`, field);
    }
  }
  if (raw.store !== undefined && raw.store !== null && raw.store !== false) {
    throw makeHttpError(400, 'UNSUPPORTED_PARAMETER', 'Only store: false is supported', 'store');
  }

  const model = typeof raw.model === 'string' ? raw.model.trim() : '';
  if (!CANONICAL_MODELS[model]) {
    throw makeHttpError(400, 'UNSUPPORTED_MODEL', `Unsupported model: ${model || '(empty)'}`, 'model');
  }

  const { flatTools } = flattenResponsesTools(raw.tools);
  const toolPolicy = compileToolPolicy(flatTools, raw.tool_choice, {
    parallelToolCalls: raw.parallel_tool_calls !== false,
  });
  const structuredOutput = normalizeStructuredOutput(raw.text?.format, { paramName: 'text.format' });
  if (toolPolicy.enabled && structuredOutput.type !== 'text') {
    throw makeHttpError(400, 'UNSUPPORTED_COMBINATION', 'Cannot combine caller tools with JSON text.format', 'text.format');
  }

  const messages = [];
  const images = [];
  if (typeof raw.instructions === 'string' && raw.instructions.trim()) {
    messages.push({ role: 'system', content: raw.instructions });
  }

  if (typeof raw.input === 'string') {
    messages.push({ role: 'user', content: raw.input });
  } else if (Array.isArray(raw.input)) {
    if (raw.input.length === 0 || raw.input.length > 1024) {
      throw makeHttpError(400, 'INVALID_INPUT', 'input must contain 1..1024 items', 'input');
    }
    for (let i = 0; i < raw.input.length; i += 1) {
      const item = raw.input[i];
      if (!item || typeof item !== 'object') {
        throw makeHttpError(400, 'INVALID_INPUT', `input[${i}] must be an object`, `input[${i}]`);
      }
      if (item.type === 'reasoning') {
        // Validated and stripped from canonical prompt
        continue;
      }
      if (item.type === 'function_call') {
        messages.push({
          role: 'assistant',
          content: `[Prior function_call ${item.call_id ?? ''}: ${item.namespace ? `${item.namespace}.` : ''}${item.name}](${item.arguments ?? '{}'})`,
        });
        continue;
      }
      if (item.type === 'function_call_output') {
        messages.push({
          role: 'tool',
          content: `[Caller function_call_output ${item.call_id ?? ''}]: ${typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? '')}`,
        });
        continue;
      }
      if (item.type === 'message' || (!item.type && item.role)) {
        const role = item.role ?? 'user';
        if (!['system', 'developer', 'user', 'assistant'].includes(role)) {
          throw makeHttpError(400, 'INVALID_ROLE', `Unsupported role at input[${i}]: ${role}`, `input[${i}].role`);
        }
        let content = '';
        if (typeof item.content === 'string') {
          content = item.content;
        } else if (Array.isArray(item.content)) {
          const parts = [];
          for (const p of item.content) {
            if (!p || typeof p !== 'object') continue;
            if ((p.type === 'input_text' || p.type === 'output_text' || p.type === 'text') && typeof p.text === 'string') {
              parts.push(p.text);
            } else if (p.type === 'input_image') {
              if (role !== 'user') {
                throw makeHttpError(400, 'INVALID_IMAGE_ROLE', 'input_image is only allowed in user messages', `input[${i}].content`);
              }
              const validated = await resolveImageUrlPart(p.image_url, { allowRemoteImages, remoteImageOptions });
              images.push(validated);
              const ext = validated.mimeType.split('/')[1];
              parts.push(`[image-${images.length}.${ext}]`);
            }
          }
          content = parts.join('\n');
        }
        messages.push({ role, content });
        continue;
      }
      throw makeHttpError(400, 'UNSUPPORTED_INPUT_TYPE', `Unsupported input item type: ${item.type}`, 'input.type');
    }
  } else {
    throw makeHttpError(400, 'INVALID_INPUT', 'input must be a string or array', 'input');
  }

  assertImageBudget(images);

  const extraInstructions = [
    renderToolPromptInstructions(toolPolicy),
    renderStructuredOutputInstructions(structuredOutput),
  ].filter(Boolean);

  const finalMessages = extraInstructions.length > 0
    ? [{ role: 'system', content: extraInstructions.join('\n\n') }, ...messages]
    : messages;

  return {
    endpoint: 'responses',
    model,
    messages: finalMessages,
    images,
    toolPolicy,
    structuredOutput,
    stream: Boolean(raw.stream),
    ignoredParameters: [],
    tokenLimitIgnored: raw.max_output_tokens !== undefined && raw.max_output_tokens !== null,
  };
}

export function estimateTokens(text) {
  if (!text) return 0;
  return Math.max(1, Math.ceil(Buffer.byteLength(String(text), 'utf8') / 4));
}

export function formatOpenAiErrorBody(err) {
  return {
    error: {
      message: err?.message ?? 'Internal server error',
      type: (err?.status ?? 500) >= 500 ? 'server_error' : 'invalid_request_error',
      code: err?.code ?? 'INTERNAL_ERROR',
      ...(err?.param ? { param: err.param } : {}),
    },
  };
}

export function buildCompletionId() {
  return `chatcmpl_${crypto.randomBytes(12).toString('hex')}`;
}

export function buildResponseId() {
  return `resp_${crypto.randomBytes(12).toString('hex')}`;
}

export function buildSseChunk({ id, created, model, delta, finishReason = null, incomplete = false, incompleteReason = null, usage }) {
  const payload = {
    id,
    object: 'chat.completion.chunk',
    created,
    model,
    choices: [
      {
        index: 0,
        delta,
        finish_reason: finishReason,
      },
    ],
    // `stream_options.include_usage` requires `usage: null` on every regular chunk; without the
    // option the key stays absent so existing clients see byte-identical frames.
    ...(usage === undefined ? {} : { usage }),
    ...(incomplete ? { incomplete: true, incomplete_details: { reason: incompleteReason ?? 'upstream_interrupted' } } : {}),
  };
  return `data: ${JSON.stringify(payload)}\n\n`;
}

/**
 * OpenAI `stream_options.include_usage` terminal chunk: emitted right before `[DONE]`, `choices`
 * is an EMPTY array and there is no `finish_reason` (that stays on the previous chunk, or stream
 * handlers would close the message early).
 */
export function buildSseUsageChunk({ id, created, model, usage }) {
  return `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [], usage })}\n\n`;
}

/**
 * Strict number coercion: `Number(null) === 0` and `Number("") === 0` would silently turn a
 * missing field into a real zero-token usage (review R7, finding A).
 */
function realNumber(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
    if (typeof candidate === 'string' && candidate.trim() !== '' && Number.isFinite(Number(candidate))) {
      return Number(candidate);
    }
  }
  return null;
}

/** True only when the upstream reported usable completion counts. Single source of truth. */
export function hasRealUsage(usage) {
  return Boolean(usage) && realNumber(usage.completionTokens, usage.completion_tokens) !== null;
}


/**
 * Single source of truth for token accounting, shared by chat completions and /v1/responses.
 *
 * Live Quick reports `input_tokens` EXCLUDING the cached prompt tokens (`cache_read_tokens`,
 * `cache_write_tokens`), while the OpenAI contract defines `prompt_tokens` as INCLUSIVE of cache
 * hits and requires `total_tokens === prompt_tokens + completion_tokens`. Passing AWS's split
 * straight through produces an object where 4 + 4 != 70645, which breaks every client that
 * derives cost or token budgets from it (review R10-E).
 *
 * Upstream totals that are still larger than the sum we can break down (AWS counts a few extra
 * prompt tokens it never itemises) are preserved: the difference is folded into the prompt count
 * so both the upstream total and the OpenAI invariant survive.
 */
export function resolveUsage({ usage = null, promptText = '', fallbackText = '' } = {}) {
  if (!hasRealUsage(usage)) {
    const promptTokens = estimateTokens(promptText);
    const completionTokens = estimateTokens(fallbackText);
    return {
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      cachedTokens: 0,
      estimated: true,
    };
  }
  const inputTokens = realNumber(usage.promptTokens, usage.prompt_tokens) ?? 0;
  const cacheReadTokens = realNumber(usage.cacheReadTokens, usage.cached_tokens, usage.cache_read_tokens) ?? 0;
  const cacheWriteTokens = realNumber(usage.cacheWriteTokens, usage.cache_write_tokens) ?? 0;
  const completionTokens = realNumber(usage.completionTokens, usage.completion_tokens) ?? 0;
  let promptTokens = inputTokens + cacheReadTokens + cacheWriteTokens;
  let totalTokens = promptTokens + completionTokens;
  const upstreamTotal = realNumber(usage.totalTokens, usage.total_tokens);
  if (upstreamTotal !== null && upstreamTotal > totalTokens) {
    promptTokens += upstreamTotal - totalTokens;
    totalTokens = upstreamTotal;
  }
  return { promptTokens, completionTokens, totalTokens, cachedTokens: cacheReadTokens, estimated: false };
}

/**
 * OpenAI wire shape for a resolved usage count. Cache hits live under
 * `prompt_tokens_details.cached_tokens` rather than a top-level key, so strict SDK schemas accept it.
 */
export function buildUsagePayload(resolved) {
  return {
    prompt_tokens: resolved.promptTokens,
    completion_tokens: resolved.completionTokens,
    total_tokens: resolved.totalTokens,
    ...(resolved.cachedTokens > 0 ? { prompt_tokens_details: { cached_tokens: resolved.cachedTokens } } : {}),
    estimated: resolved.estimated,
  };
}
export function buildChatCompletionJson({
  id,
  created,
  model,
  text,
  toolCalls = [],
  promptText,
  incomplete = false,
  incompleteReason = null,
  usage = null,
}) {
  // `usage` comes from the upstream `turn_usage` message when the transport provides it (live Quick).
  // Falling back to the local estimate keeps synthetic/profile mode unchanged.
  const resolvedUsage = resolveUsage({ usage, promptText, fallbackText: text || JSON.stringify(toolCalls) });
  const hasTools = toolCalls.length > 0;
  return {
    id,
    object: 'chat.completion',
    created,
    model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: hasTools && !text ? null : text,
          ...(hasTools ? {
            tool_calls: toolCalls.map((tc) => ({
              id: tc.id,
              type: 'function',
              function: tc.function,
            })),
          } : {}),
        },
        finish_reason: hasTools ? 'tool_calls' : 'stop',
      },
    ],
    usage: buildUsagePayload(resolvedUsage),
    ...(incomplete ? { incomplete: true, incomplete_details: { reason: incompleteReason ?? 'upstream_interrupted' } } : {}),
  };
}

export function buildResponsesJson({
  id,
  created,
  model,
  text,
  toolCalls = [],
  promptText,
  incomplete = false,
  incompleteReason = null,
  usage = null,
}) {
  const output = [];
  if (text) {
    output.push({
      id: `msg_${crypto.randomBytes(8).toString('hex')}`,
      type: 'message',
      role: 'assistant',
      status: incomplete ? 'incomplete' : 'completed',
      content: [{ type: 'output_text', text }],
    });
  }
  for (const tc of toolCalls) {
    output.push({
      id: `fc_${crypto.randomBytes(8).toString('hex')}`,
      type: 'function_call',
      call_id: tc.id,
      ...(tc.namespace ? { namespace: tc.namespace } : {}),
      name: tc.function.name,
      arguments: tc.function.arguments,
      status: 'completed',
    });
  }
  // Same accounting as /v1/chat/completions: real `turn_usage` when the transport reports it,
  // otherwise the local estimate (`estimated: true`, the gateway's documented extension field).
  const resolvedUsage = resolveUsage({ usage, promptText, fallbackText: text || JSON.stringify(toolCalls) });
  return {
    id,
    object: 'response',
    created_at: created,
    model,
    status: incomplete ? 'incomplete' : 'completed',
    incomplete,
    ...(incomplete ? { incomplete_details: { reason: incompleteReason ?? 'upstream_interrupted' } } : {}),
    output,
    output_text: text,
    usage: {
      input_tokens: resolvedUsage.promptTokens,
      output_tokens: resolvedUsage.completionTokens,
      total_tokens: resolvedUsage.totalTokens,
      ...(resolvedUsage.cachedTokens > 0 ? { input_tokens_details: { cached_tokens: resolvedUsage.cachedTokens } } : {}),
      estimated: resolvedUsage.estimated,
    },
  };
}

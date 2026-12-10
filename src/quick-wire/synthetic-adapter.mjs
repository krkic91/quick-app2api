import crypto from 'node:crypto';
import { AuthFlow } from './auth-flow.mjs';
import { WireCodec, readBoundedLines } from './wire-codec.mjs';
import { ConversationApi } from './conversation-api.mjs';

const encoder = new TextEncoder();

function streamFromChunks(chunks) {
  let idx = 0;
  return new ReadableStream({
    async pull(controller) {
      if (idx >= chunks.length) {
        controller.close();
        return;
      }
      const entry = chunks[idx++];
      if (typeof entry === 'string') {
        controller.enqueue(encoder.encode(entry));
        return;
      }
      if (entry.delayMs > 0) {
        await new Promise((r) => setTimeout(r, entry.delayMs));
      }
      if (entry.throwError) {
        controller.error(entry.throwError);
        return;
      }
      controller.enqueue(encoder.encode(entry.text));
    },
  });
}

/**
 * Deterministic offline synthetic adapter for testing quick-app2api end-to-end
 * without touching any real network or AWS Quick account.
 */
export function createSyntheticQuickSuite(options = {}) {
  const stats = {
    refreshCalls: [],
    probeCalls: [],
    uploadCalls: [],
    createThreadCalls: [],
    deleteThreadCalls: [],
    chatCalls: [],
  };

  const accountScripts = new Map(Object.entries(options.accountScripts ?? {}));
  const refreshScripts = new Map(Object.entries(options.refreshScripts ?? {}));
  const probeScripts = new Map(Object.entries(options.probeScripts ?? {}));
  const uploadScripts = new Map(Object.entries(options.uploadScripts ?? {}));
  const defaultReply = options.defaultReply ?? ((req) => {
    const lastUser = [...(req.messages ?? [])].reverse().find((m) => m.role === 'user');
    const content = typeof lastUser?.content === 'string' ? lastUser.content : 'ok';
    return `Synthetic Quick reply: ${content}`;
  });

  class SyntheticAuthFlow extends AuthFlow {
    async refreshSession(creds, opts = {}) {
      stats.refreshCalls.push({
        accountId: creds.accountId,
        oldToken: creds.accessToken,
        hasSignal: Boolean(opts.signal),
      });
      const script = refreshScripts.get(creds.accountId);
      if (typeof script === 'function') return script(creds, opts);
      if (Array.isArray(script) && script.length > 0) {
        const next = script.shift();
        return typeof next === 'function' ? next(creds, opts) : next;
      }
      return {
        ...creds,
        accessToken: `${creds.accessToken ?? 'tok'}-refreshed-${stats.refreshCalls.length}`,
        expiresAt: Date.now() + 3_600_000,
      };
    }

    async probeHealth(creds, opts = {}) {
      stats.probeCalls.push({ accountId: creds.accountId, hasSignal: Boolean(opts.signal) });
      const script = probeScripts.get(creds.accountId);
      if (typeof script === 'function') return script(creds, opts);
      if (Array.isArray(script) && script.length > 0) {
        const next = script.shift();
        return typeof next === 'function' ? next(creds, opts) : next;
      }
      return {
        valid: Boolean(creds?.accessToken),
        tier: 'plus',
        quota: { usedPct: 12, windowRefreshesAt: Date.now() + 3_600_000 },
      };
    }
  }

  class SyntheticConversationApi extends ConversationApi {
    async createThread(creds, opts = {}) {
      const threadId = `thr_${crypto.randomUUID().slice(0, 8)}`;
      stats.createThreadCalls.push({
        accountId: creds.accountId,
        threadId,
        hasSignal: Boolean(opts.signal),
      });
      return threadId;
    }

    async deleteThread(creds, threadId, opts = {}) {
      stats.deleteThreadCalls.push({
        accountId: creds.accountId,
        threadId,
        hasSignal: Boolean(opts.signal),
      });
      return true;
    }

    async uploadAttachment(creds, img, opts = {}) {
      const attachmentId = `att_${creds.accountId}_${img.sha256.slice(0, 12)}_${stats.uploadCalls.length + 1}`;
      stats.uploadCalls.push({
        accountId: creds.accountId,
        mimeType: img.mimeType,
        bytes: img.bytes,
        sha256: img.sha256,
        hasSignal: Boolean(opts.signal),
      });
      const script = uploadScripts.get(creds.accountId);
      if (typeof script === 'function') return script(creds, img, opts);
      return attachmentId;
    }
  }

  class SyntheticWireCodec extends WireCodec {
    encodeChatRequest(openAiReq, { threadId, credentials, attachmentIds = [], proxyUrl = null }) {
      return {
        url: 'https://synthetic.quick.local/api/chat',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${credentials.accessToken ?? ''}`,
          'x-quick-account-id': credentials.accountId,
          'x-quick-thread-id': threadId ?? '',
          ...(proxyUrl ? { 'x-quick-effective-proxy': proxyUrl } : {}),
        },
        body: JSON.stringify({
          threadId,
          model: openAiReq.model,
          messages: openAiReq.messages,
          attachmentIds,
        }),
      };
    }

    async *decodeEventStream(bodyStream, opts = {}) {
      for await (const line of readBoundedLines(bodyStream, opts)) {
        if (!line || line.startsWith(':')) continue;
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw) continue;
        if (raw === '[DONE]') {
          yield { type: 'done' };
          return;
        }
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch {
          yield {
            type: 'error',
            error: {
              category: 'upstream_transient',
              retryable: true,
              status: 502,
              code: 'MALFORMED_STREAM_JSON',
              message: 'Upstream emitted malformed JSON frame',
            },
          };
          return;
        }
        if (parsed.type === 'meta') {
          yield { type: 'meta', resolvedModel: parsed.resolvedModel };
        } else if (parsed.type === 'delta') {
          yield { type: 'delta', text: String(parsed.text ?? '') };
        } else if (parsed.type === 'usage') {
          yield { type: 'usage', usage: parsed.usage };
        } else if (parsed.type === 'error') {
          yield {
            type: 'error',
            error: {
              category: parsed.category ?? 'upstream_transient',
              retryable: parsed.retryable !== false,
              status: parsed.status ?? 502,
              code: parsed.code ?? 'UPSTREAM_STREAM_ERROR',
              retryAfterMs: parsed.retryAfterMs,
              message: parsed.message ?? 'Upstream stream error',
            },
          };
          return;
        }
      }
    }
  }

  const fetchImpl = async (_url, init = {}) => {
    const headers = init.headers ?? {};
    const accountId = headers['x-quick-account-id'] ?? 'unknown';
    const authHeader = headers.authorization ?? '';
    const effectiveProxy = headers['x-quick-effective-proxy'] ?? null;
    const reqBody = JSON.parse(init.body ?? '{}');
    stats.chatCalls.push({
      accountId,
      authHeader,
      effectiveProxy,
      model: reqBody.model,
      threadId: reqBody.threadId,
      attachmentIds: reqBody.attachmentIds ?? [],
    });

    const queue = accountScripts.get(accountId);
    if (Array.isArray(queue) && queue.length > 0) {
      const next = queue.shift();
      return typeof next === 'function' ? next({ accountId, authHeader, effectiveProxy, reqBody, signal: init.signal }) : next;
    }
    if (typeof queue === 'function') {
      return queue({ accountId, authHeader, effectiveProxy, reqBody, signal: init.signal });
    }

    const replyText = defaultReply(reqBody);
    return makeSseResponse([
      `data: ${JSON.stringify({ type: 'meta', resolvedModel: reqBody.model })}\n\n`,
      `data: ${JSON.stringify({ type: 'delta', text: replyText })}\n\n`,
      `data: [DONE]\n\n`,
    ]);
  };

  return {
    authFlow: new SyntheticAuthFlow({ fetchImpl }),
    conversationApi: new SyntheticConversationApi({ fetchImpl }),
    codec: new SyntheticWireCodec(),
    fetchImpl,
    stats,
    setAccountScript(accountId, script) {
      accountScripts.set(accountId, script);
    },
    setRefreshScript(accountId, script) {
      refreshScripts.set(accountId, script);
    },
    setProbeScript(accountId, script) {
      probeScripts.set(accountId, script);
    },
  };
}

export function makeSseResponse(chunks, { status = 200, headers = {} } = {}) {
  return new Response(streamFromChunks(chunks), {
    status,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      ...headers,
    },
  });
}

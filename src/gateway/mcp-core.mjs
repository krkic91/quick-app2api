import { CANONICAL_MODELS } from './state.mjs';
import { parseDataImageUrl } from '../image-input.mjs';

export const SUPPORTED_MCP_PROTOCOL_VERSIONS = new Set([
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]);

export const SERVER_INFO = Object.freeze({
  name: 'quick-app2api',
  version: '0.2.0',
});

export function jsonRpcError(id, code, message, data = undefined) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  };
}

export function buildMcpToolDefinitions() {
  return [
    {
      name: 'ask_quick',
      description: 'Ask AWS Quick (quick-standard, quick-pro, or quick-research) via the gateway pool. Supports optional inline data:image/* attachments.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['prompt'],
        properties: {
          prompt: { type: 'string', description: 'Prompt text to send to AWS Quick.' },
          system: { type: 'string', description: 'Optional system instruction.' },
          model: {
            type: 'string',
            enum: Object.keys(CANONICAL_MODELS),
            description: 'Target model ID (default: quick-standard).',
          },
          images: {
            type: 'array',
            maxItems: 16,
            description: 'Optional inline base64 data:image/(png|jpeg|webp) URLs only (local file paths are forbidden).',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['url'],
              properties: {
                url: { type: 'string' },
              },
            },
          },
        },
      },
    },
    {
      name: 'quick_research',
      description: 'Run a research query via quick-research with structured source citations.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['query'],
        properties: {
          query: { type: 'string', description: 'Research query (<= 16 KiB).' },
          system: { type: 'string', description: 'Optional formatting instructions.' },
        },
      },
    },
    {
      name: 'quick_quota',
      description: 'Return a sanitized pool-level availability and quota summary (zero emails, labels, tokens, or account IDs).',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
    },
  ];
}

export function normalizeAskQuickArgs(rawArgs) {
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    const err = new Error('ask_quick arguments must be an object');
    err.code = 'INVALID_PARAMS';
    throw err;
  }
  const prompt = typeof rawArgs.prompt === 'string' ? rawArgs.prompt : '';
  if (!prompt.trim()) {
    const err = new Error('ask_quick requires a non-empty prompt string');
    err.code = 'INVALID_PARAMS';
    throw err;
  }
  const model = typeof rawArgs.model === 'string' && rawArgs.model.trim() ? rawArgs.model.trim() : 'quick-standard';
  if (!CANONICAL_MODELS[model]) {
    const err = new Error(`Unsupported model: ${model}`);
    err.code = 'UNSUPPORTED_MODEL';
    throw err;
  }
  const system = typeof rawArgs.system === 'string' ? rawArgs.system : '';
  const images = [];
  if (rawArgs.images !== undefined) {
    if (!Array.isArray(rawArgs.images) || rawArgs.images.length > 16) {
      const err = new Error('images must be an array of at most 16 items');
      err.code = 'INVALID_PARAMS';
      throw err;
    }
    for (const item of rawArgs.images) {
      if (!item || typeof item !== 'object') {
        const err = new Error('Each image entry must be an object with a data: URL');
        err.code = 'INVALID_PARAMS';
        throw err;
      }
      // Explicit LFI defense: reject local filesystem paths on HTTP MCP
      if (Object.prototype.hasOwnProperty.call(item, 'path')) {
        const err = new Error('Local filesystem image paths are rejected on HTTP /mcp (LFI defense)');
        err.code = 'LOCAL_FILE_PATH_REJECTED';
        throw err;
      }
      images.push(parseDataImageUrl(item.url));
    }
  }
  return { prompt, system, model, images };
}

export function normalizeQuickResearchArgs(rawArgs) {
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    const err = new Error('quick_research arguments must be an object');
    err.code = 'INVALID_PARAMS';
    throw err;
  }
  const query = typeof rawArgs.query === 'string' ? rawArgs.query : '';
  if (!query.trim()) {
    const err = new Error('quick_research requires a non-empty query');
    err.code = 'INVALID_PARAMS';
    throw err;
  }
  if (Buffer.byteLength(query, 'utf8') > 16 * 1024) {
    const err = new Error('quick_research query exceeds 16 KiB limit');
    err.code = 'PROMPT_SIZE_LIMIT';
    throw err;
  }
  const system = typeof rawArgs.system === 'string' ? rawArgs.system : '';
  return { query, system };
}

/**
 * Build a sanitized pool-level summary with ZERO emails, labels, account IDs, or tokens.
 */
export function formatSanitizedPoolQuotaSummary(pool) {
  const accounts = pool.accounts.listAccounts();
  const totalAccounts = accounts.length;
  const enabledAccounts = accounts.filter((a) => a.adminState === 'enabled').length;
  const signedInAccounts = accounts.filter((a) => a.authState === 'signed_in').length;
  const reauthRequiredAccounts = accounts.filter((a) => a.authState === 'reauth_required').length;
  const tiers = {};
  for (const acc of accounts) {
    const tier = acc.subscription?.confirmed ? acc.subscription.tier : 'unknown';
    tiers[tier] = (tiers[tier] ?? 0) + 1;
  }
  const readiness = pool.getReadiness();
  return {
    ready: readiness.ready,
    totalAccounts,
    enabledAccounts,
    signedInAccounts,
    reauthRequiredAccounts,
    eligibleDefaultModelAccounts: readiness.eligibleAccounts,
    verifiedDefaultModelAccounts: readiness.verifiedAccounts,
    globalInFlight: pool.globalInFlight,
    maxConcurrent: pool.maxConcurrent,
    tiers,
  };
}

/**
 * Create a stateless JSON-RPC 2.0 MCP dispatcher backed by the gateway's provider and pool.
 */
export function createMcpDispatcher({ provider, pool }) {
  const tools = buildMcpToolDefinitions();

  return async function dispatchMcpRequest(rpc, { signal, sessionKey } = {}) {
    if (!rpc || typeof rpc !== 'object' || Array.isArray(rpc) || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
      return { status: 200, body: jsonRpcError(rpc?.id ?? null, -32600, 'Invalid JSON-RPC 2.0 Request') };
    }

    // JSON-RPC notifications (no id) return HTTP 202 with empty body
    const isNotification = !Object.prototype.hasOwnProperty.call(rpc, 'id');
    if (isNotification) {
      return { status: 202, body: null };
    }

    const { id, method, params } = rpc;

    if (method === 'initialize') {
      const clientVersion = params?.protocolVersion;
      const protocolVersion = SUPPORTED_MCP_PROTOCOL_VERSIONS.has(clientVersion)
        ? clientVersion
        : '2025-06-18';
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        },
      };
    }

    if (method === 'ping') {
      return { status: 200, body: { jsonrpc: '2.0', id, result: {} } };
    }

    if (method === 'tools/list') {
      return { status: 200, body: { jsonrpc: '2.0', id, result: { tools } } };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments ?? {};

      if (toolName === 'quick_quota') {
        const summary = formatSanitizedPoolQuotaSummary(pool);
        return {
          status: 200,
          body: {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
              isError: false,
            },
          },
        };
      }

      if (toolName === 'ask_quick' || toolName === 'quick_research') {
        try {
          let model;
          let messages;
          let images = [];

          if (toolName === 'ask_quick') {
            const norm = normalizeAskQuickArgs(toolArgs);
            model = norm.model;
            images = norm.images;
            messages = [
              ...(norm.system ? [{ role: 'system', content: norm.system }] : []),
              { role: 'user', content: norm.prompt },
            ];
          } else {
            const norm = normalizeQuickResearchArgs(toolArgs);
            model = 'quick-research';
            messages = [
              ...(norm.system ? [{ role: 'system', content: norm.system }] : []),
              { role: 'user', content: norm.query },
            ];
          }

          let text = '';
          let incomplete = false;
          let incompleteReason = null;
          for await (const ev of provider.streamCompletion({ model, messages, images }, { signal, sessionKey, ephemeral: true })) {
            if (ev.type === 'delta' && ev.text) text += ev.text;
            if (ev.type === 'incomplete') {
              incomplete = true;
              incompleteReason = ev.reason ?? 'UPSTREAM_INTERRUPTED';
            }
          }

          if (incomplete) {
            return {
              status: 200,
              body: {
                jsonrpc: '2.0',
                id,
                result: {
                  content: [{ type: 'text', text: `[INCOMPLETE: ${incompleteReason}]\n${text}` }],
                  isError: true,
                },
              },
            };
          }

          return {
            status: 200,
            body: {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text }],
                isError: false,
              },
            },
          };
        } catch (err) {
          return {
            status: 200,
            body: {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: `[ERROR ${err?.code ?? 'MCP_TOOL_FAILED'}] ${err?.message ?? 'Tool execution failed'}` }],
                isError: true,
              },
            },
          };
        }
      }

      return { status: 200, body: jsonRpcError(id, -32601, `Unknown tool: ${String(toolName)}`) };
    }

    return { status: 200, body: jsonRpcError(id, -32601, `Method not found: ${method}`) };
  };
}

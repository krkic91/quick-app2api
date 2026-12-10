import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { createMcpDispatcher } from '../../src/gateway/mcp-core.mjs';
import { createSyntheticQuickSuite } from '../../src/quick-wire/synthetic-adapter.mjs';

/**
 * Standalone in-process stdio MCP server (`mcp-quick-app`).
 */
export async function createStandaloneMcpServer({ suite = createSyntheticQuickSuite() } = {}) {
  const accounts = new AccountManager({ authFlow: suite.authFlow });
  await accounts.addAccount('mcp-local-account', {
    label: 'Local MCP Account',
    credentials: { accessToken: 'mcp-local-token' },
  });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: suite.codec,
    conversationApi: suite.conversationApi,
    fetchImpl: suite.fetchImpl,
  });
  const dispatch = createMcpDispatcher({ provider, pool });

  return {
    dispatch,
    async serveStdio({ input = process.stdin, output = process.stdout } = {}) {
      const rl = readline.createInterface({ input, crlfDelay: Infinity });
      for await (const line of rl) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let rpc;
        try {
          rpc = JSON.parse(trimmed);
        } catch {
          output.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`);
          continue;
        }
        const out = await dispatch(rpc);
        if (out.body !== null) {
          output.write(`${JSON.stringify(out.body)}\n`);
        }
      }
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const server = await createStandaloneMcpServer();
  await server.serveStdio();
}

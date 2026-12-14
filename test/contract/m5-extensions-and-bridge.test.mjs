import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { createPiQuickExtension } from '../../extensions/pi/index.js';
import { createOpenCodePlugin } from '../../extensions/opencode/index.js';
import { createOpenClawPlugin } from '../../extensions/openclaw/index.js';
import { createStandaloneMcpServer } from '../../extensions/mcp/server.js';
import { runQuickCli } from '../../extensions/cli/cli.js';
import { runStdioMcpBridge } from '../../bin/quick-gateway';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { createGatewayServer } from '../../src/server.mjs';
import { createSyntheticQuickSuite, makeSseResponse } from '../../src/quick-wire/synthetic-adapter.mjs';
import { listenLocal } from '../helpers/loopback.mjs';

test('M5 Standalone extensions: pi, opencode, openclaw, mcp, and cli work in-process', async () => {
  const piExt = createPiQuickExtension();
  let piOut = '';
  for await (const ev of piExt.stream({ messages: [{ role: 'user', content: 'from pi' }] })) {
    if (ev.type === 'delta') piOut += ev.text;
  }
  assert.equal(piOut, 'Synthetic Quick reply: from pi');

  const oc = createOpenCodePlugin();
  assert.equal(oc.providerId, 'quick-app');
  assert.ok(oc.models.length >= 3);

  const claw = createOpenClawPlugin();
  assert.equal(claw.id, 'openclaw-quick-app');
  assert.ok(claw.listModels().length >= 3);

  const mcp = await createStandaloneMcpServer();
  const listOut = await mcp.dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(listOut.body.result.tools.length, 3);

  const cliSuite = createSyntheticQuickSuite({
    accountScripts: {
      'pi-local-account': [
        () => makeSseResponse([
          `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
          `data: ${JSON.stringify({ type: 'delta', text: '{"answer":42}' })}\n\n`,
          'data: [DONE]\n\n',
        ]),
      ],
    },
  });
  const cliRes = await runQuickCli(
    ['ask', 'compute', '--schema', '{"type":"object","required":["answer"],"properties":{"answer":{"type":"integer"}}}'],
    { suite: cliSuite }
  );
  assert.equal(cliRes.exitCode, 0);
  assert.equal(cliRes.stdout, '{"answer":42}');
});

test('M5 stdio MCP bridge forwards JSON-RPC to gateway and refuses insecure non-loopback HTTP', async () => {
  await assert.rejects(
    () => runStdioMcpBridge({ gatewayUrl: 'http://example.com:18990', input: Readable.from([]), output: new Writable({ write(_c, _e, cb) { cb(); } }) }),
    /Refusing insecure HTTP/
  );

  const synthetic = createSyntheticQuickSuite();
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { credentials: { accessToken: 'tok' } });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });
  const server = createGatewayServer({ provider, pool, apiKeys: ['bridge-key'] });
  const { port } = await listenLocal(server); // §33: rendezvous, not just `listening` (§30.8)

  try {
    const outputs = [];
    const input = Readable.from([
      JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' }) + '\n',
      JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'ask_quick', arguments: { prompt: 'via bridge' } } }) + '\n',
    ]);
    const output = new Writable({
      write(chunk, _enc, cb) {
        outputs.push(chunk.toString('utf8'));
        cb();
      },
    });
    await runStdioMcpBridge({
      gatewayUrl: `http://127.0.0.1:${port}`,
      apiKey: 'bridge-key',
      input,
      output,
    });
    // Bridge must drain all in-flight tasks cleanly on stdin EOF without arbitrary sleep
    const joined = outputs.join('');
    assert.ok(joined.includes('"id":10'));
    assert.ok(joined.includes('Synthetic Quick reply: via bridge'));
  } finally {
    await new Promise((r) => server.close(r));
  }
});

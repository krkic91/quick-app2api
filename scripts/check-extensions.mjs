#!/usr/bin/env node
/**
 * `npm run test:extensions` — HANDOFF B9.
 *
 * The old check only verified that each `package-meta.json` was well-formed and its `main` file
 * existed. That is an entry-only check: a broken import, a renamed export, or a runtime crash all
 * passed silently. This version keeps the metadata checks and then **loads and runs** every
 * extension in-process against the synthetic adapter (zero network, no gateway needed):
 *
 *   pi       create + stream one synthetic prompt
 *   opencode create + list models
 *   openclaw create + list models
 *   mcp      create + JSON-RPC `tools/list`
 *   cli      help + one-shot `ask` against the synthetic suite
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXTENSIONS = ['pi', 'opencode', 'openclaw', 'mcp', 'cli'];

const EXPECTED_EXPORT = {
  pi: 'createPiQuickExtension',
  opencode: 'createOpenCodePlugin',
  openclaw: 'createOpenClawPlugin',
  mcp: 'createStandaloneMcpServer',
  cli: 'runQuickCli',
};

async function exercise(name, mod) {
  const exportName = EXPECTED_EXPORT[name];
  const fn = mod[exportName];
  if (typeof fn !== 'function') {
    throw new Error(`${name}: expected named export ${exportName}() to be a function`);
  }

  if (name === 'pi') {
    const ext = fn();
    let text = '';
    for await (const ev of ext.stream({ messages: [{ role: 'user', content: 'extension check' }] })) {
      if (ev.type === 'delta' && typeof ev.text === 'string') text += ev.text;
    }
    if (!text.includes('Synthetic Quick reply')) {
      throw new Error(`${name}: synthetic stream returned no expected reply (got ${JSON.stringify(text)})`);
    }
    return `streamed ${text.length} chars`;
  }

  if (name === 'opencode') {
    const plugin = fn();
    if (typeof plugin.providerId !== 'string' || !Array.isArray(plugin.models) || plugin.models.length < 3) {
      throw new Error(`${name}: plugin missing providerId/models`);
    }
    if (typeof plugin.stream !== 'function') throw new Error(`${name}: plugin missing stream()`);
    return `${plugin.models.length} models`;
  }

  if (name === 'openclaw') {
    const plugin = fn();
    if (typeof plugin.id !== 'string' || typeof plugin.listModels !== 'function') {
      throw new Error(`${name}: plugin missing id/listModels()`);
    }
    const models = plugin.listModels();
    if (!Array.isArray(models) || models.length < 3) throw new Error(`${name}: listModels() too small`);
    return `${models.length} models`;
  }

  if (name === 'mcp') {
    const server = await fn();
    if (typeof server.dispatch !== 'function') throw new Error(`${name}: server missing dispatch()`);
    const out = await server.dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = out?.body?.result?.tools;
    if (!Array.isArray(tools) || tools.length !== 3) {
      throw new Error(`${name}: tools/list returned ${Array.isArray(tools) ? tools.length : typeof tools} tools, expected 3`);
    }
    return `tools/list -> ${tools.length} tools`;
  }

  if (name === 'cli') {
    const help = await fn(['help']);
    if (help?.exitCode !== 0 || typeof help?.stdout !== 'string' || !help.stdout.includes('Usage:')) {
      throw new Error(`${name}: help exited ${help?.exitCode}`);
    }
    const ask = await fn(['ask', 'extension check']);
    if (ask?.exitCode !== 0 || typeof ask?.stdout !== 'string' || !ask.stdout.includes('Synthetic Quick reply')) {
      throw new Error(`${name}: ask exited ${ask?.exitCode} with ${JSON.stringify(ask?.stdout)}`);
    }
    return 'help + ask';
  }

  throw new Error(`${name}: no exercise defined`);
}

for (const name of EXTENSIONS) {
  const dir = path.join(root, 'extensions', name);
  const metaPath = path.join(dir, 'package-meta.json');
  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
  if (meta.type !== 'module') throw new Error(`${name}: expected type=module`);
  if (Object.keys(meta.dependencies ?? {}).length !== 0) {
    throw new Error(`${name}: expected zero runtime dependencies`);
  }
  const entryPath = path.resolve(dir, meta.main);
  await fs.access(entryPath);

  const mod = await import(pathToFileURL(entryPath).href);
  const detail = await exercise(name, mod);
  console.log(`[ok] extension ${name} (${meta.name}@${meta.version}) -> ${meta.main} — ${detail}`);
}
console.log(`[ok] ${EXTENSIONS.length}/${EXTENSIONS.length} extensions loaded and ran in-process (synthetic, offline)`);

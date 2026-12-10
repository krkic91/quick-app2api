#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPiQuickExtension } from '../pi/index.js';
import { normalizeStructuredOutput, validateStructuredOutputText } from '../../src/gateway/structured-output.mjs';

/**
 * Standalone Unix CLI (`quick-app-cli`) for one-shot pipelines and CI.
 * Supports `ask`, `research`, `quota`, and optional `--schema <json>` output validation.
 */
export async function runQuickCli(argv = [], { suite } = {}) {
  const ext = createPiQuickExtension(suite ? { suite } : {});
  const [cmd, ...rest] = argv;

  if (!cmd || cmd === 'help' || cmd === '--help') {
    return { exitCode: 0, stdout: 'Usage: quick-app <ask|research|quota> [prompt] [--model <id>] [--schema <json>]' };
  }

  if (cmd === 'quota') {
    const q = await ext.quota();
    return { exitCode: 0, stdout: JSON.stringify(q, null, 2) };
  }

  if (cmd === 'ask' || cmd === 'research') {
    let model = cmd === 'research' ? 'quick-research' : 'quick-standard';
    let schemaRaw = null;
    const promptParts = [];

    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i] === '--model' && rest[i + 1]) {
        model = rest[++i];
      } else if (rest[i] === '--schema' && rest[i + 1]) {
        schemaRaw = rest[++i];
      } else {
        promptParts.push(rest[i]);
      }
    }

    const prompt = promptParts.join(' ').trim();
    if (!prompt) {
      return { exitCode: 2, stderr: 'Prompt is required' };
    }

    const structured = schemaRaw
      ? normalizeStructuredOutput({ type: 'json_schema', name: 'cli_output', schema: JSON.parse(schemaRaw) })
      : null;

    let text = '';
    for await (const ev of ext.stream({ model, messages: [{ role: 'user', content: prompt }] })) {
      if (ev.type === 'delta' && ev.text) text += ev.text;
    }

    if (structured) {
      text = validateStructuredOutputText(text, structured);
    }
    return { exitCode: 0, stdout: text };
  }

  return { exitCode: 2, stderr: `Unknown command: ${cmd}` };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const res = await runQuickCli(process.argv.slice(2));
  if (res.stdout) console.log(res.stdout);
  if (res.stderr) console.error(res.stderr);
  process.exitCode = res.exitCode;
}

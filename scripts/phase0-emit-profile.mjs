#!/usr/bin/env node
/**
 * Phase 0 → live adapter in one step.
 *
 *   node scripts/phase0-emit-profile.mjs quick.sanitized.json [--out protocol.json] [--base-url https://quick.aws.com]
 *
 * Reads the sanitized artifact, guesses the endpoint map + stream framing from the capture,
 * and writes a protocol profile with the shape `src/quick-wire/protocol-profile.mjs` accepts.
 * Anything the capture does not prove is emitted as a `TODO:` marker instead of a guess, so
 * `loadProtocolProfile()` keeps failing closed until a human fills it in.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveInputPath } from './phase0-input.mjs';

const TODO = (label) => `TODO:${label}`;

function pickChat(entries) {
  const scored = entries.filter((e) => e.method === 'POST' && /(chat|message|completion|generate|converse|ask)/i.test(e.path));
  // Prefer a streaming endpoint when the capture shows one.
  return scored.sort((a, b) => {
    const aStream = String(a.mimeType ?? '').includes('event-stream') ? 1 : 0;
    const bStream = String(b.mimeType ?? '').includes('event-stream') ? 1 : 0;
    return bStream - aStream;
  })[0] ?? null;
}

function guessFraming(entry) {
  const mime = String(entry?.mimeType ?? '').toLowerCase();
  if (mime.includes('event-stream')) return 'sse';
  if (mime.includes('ndjson') || mime.includes('jsonl')) return 'ndjson';
  return null;
}

function guessDeltaPath(entry) {
  const frames = entry?.responseBody?.frames ?? [];
  for (const frame of frames) {
    const data = frame?.data;
    if (!data || typeof data !== 'object') continue;
    const candidate = findStringLeaf(data, 'text');
    if (candidate) return candidate;
  }
  return null;
}

function findStringLeaf(node, hint, prefix = '') {
  if (!node || typeof node !== 'object') return null;
  for (const [key, value] of Object.entries(node)) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string' && value && (new RegExp(hint, 'i').test(key) || /^(type|role|event|kind)$/i.test(key) === false)) {
      if (new RegExp(`(text|content|delta|answer|message|token)`, 'i').test(key)) return next;
    }
    if (value && typeof value === 'object') {
      const deeper = findStringLeaf(value, hint, next);
      if (deeper) return deeper;
    }
  }
  return null;
}

function guessModelPath(entry) {
  const frames = entry?.responseBody?.frames ?? [];
  for (const frame of frames) {
    const data = frame?.data;
    if (!data || typeof data !== 'object') continue;
    const key = Object.keys(data).find((k) => /model/i.test(k));
    if (key && typeof data[key] === 'string') return key;
  }
  return null;
}

function buildProfile(artifact, { baseUrl }) {
  const entries = artifact.endpoints ?? [];
  const chat = pickChat(entries);
  const thread = entries.find((e) => e.method === 'POST' && /(thread|conversation)/i.test(e.path) && /application\/json/i.test(e.mimeType ?? ''));
  const threadDelete = entries.find((e) => e.method === 'DELETE' && /(thread|conversation)/i.test(e.path));
  const upload = entries.find((e) => /(upload|attachment)/i.test(e.path));
  const quota = entries.find((e) => e.method === 'GET' && /(usage|quota|subscription|plan|entitle)/i.test(e.path));
  const framing = guessFraming(chat);

  const authType = (artifact.endpoints ?? []).some((e) => e.authSignals?.hadAuthorization) ? 'bearer' : 'cookie';

  return {
    version: 1,
    name: path.basename(artifact.sourceFile ?? 'capture').replace(/\.sanitized\.json$/, ''),
    baseUrl,
    auth: {
      type: authType,
      header: authType === 'bearer' ? 'authorization' : null,
      prefix: authType === 'bearer' ? 'Bearer ' : '',
    },
    headers: {},
    models: [TODO('list-model-ids-from-the-model-selector-request')],
    endpoints: {
      chatSend: {
        method: chat?.method ?? 'POST',
        path: chat?.path ?? TODO('chat-send-path'),
        body: {
          message: '{{prompt}}',
          conversationId: '{{threadId}}',
          attachments: '{{attachments}}',
          model: '{{model}}',
        },
      },
      ...(thread
        ? { threadCreate: { method: thread.method, path: thread.path, body: {}, idPath: TODO('id-field-path') } }
        : {}),
      ...(threadDelete
        ? { threadDelete: { method: threadDelete.method, path: threadDelete.path.replace(/[0-9a-f-]{8,}/i, '{{threadId}}') } }
        : {}),
      ...(quota ? { quota: { method: quota.method, path: quota.path, tierPath: TODO('tier-field-path') } } : {}),
      upload: upload
        ? { mode: 'presigned', initPath: upload.path, putUrlPath: TODO('upload-url-path'), idPath: TODO('file-id-path') }
        : { mode: 'none' },
    },
    stream: {
      framing: framing ?? TODO('sse-or-ndjson'),
      dataPrefix: 'data:',
      doneToken: '[DONE]',
      paths: {
        delta: guessDeltaPath(chat) ?? TODO('delta-text-path'),
        done: TODO('done-flag-path-or-remove'),
        error: TODO('error-code-path-or-remove'),
        model: guessModelPath(chat) ?? TODO('resolved-model-path-or-remove'),
        usage: TODO('usage-path-or-remove'),
        message: TODO('error-message-path-or-remove'),
      },
    },
    errors: [
      { status: 401, category: 'auth_expired', retryable: true },
      { status: 403, category: 'waf_challenge', retryable: true },
      { status: 429, category: 'quota', retryable: true },
      { status: 400, category: 'invalid_request', retryable: false },
    ],
    _unresolved: collectTodos(artifact, chat, framing),
  };
}

function collectTodos(artifact, chat, framing) {
  const todos = [];
  if (!chat) todos.push('No POST chat endpoint found: send one message in the captured session.');
  if (!framing) todos.push('Stream framing not proven: capture a streaming reply (SSE/NDJSON).');
  if (!artifact.endpoints?.some((e) => e.authSignals?.hadAuthorization || e.authSignals?.hadCookie)) {
    todos.push('No auth header/cookie seen: re-capture with Preserve log from the signed-in tab.');
  }
  todos.push('Every value prefixed with "TODO:" must be replaced with a real path/field from the capture.');
  todos.push('Binary AWS EventStream is not supported yet: only sse and ndjson framings load.');
  return todos;
}

async function main() {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf('--out');
  const baseIndex = args.indexOf('--base-url');
  const input = resolveInputPath(args, {
    patterns: [/\.sanitized\.json$/],
    envVar: 'QUICK_CAPTURE',
    label: 'sanitized capture (run phase0:har first)',
    usage: 'phase0:emit-profile',
    example: 'quick.sanitized.json',
  });

  const artifact = JSON.parse(await fs.readFile(input, 'utf8'));
  if (!artifact?.artifact?.includes('sanitized')) {
    console.error('Input must be a *.sanitized.json produced by npm run phase0:har (raw HAR is refused here).');
    process.exitCode = 2;
    return;
  }

  const primaryHost = (artifact.hostsSeen ?? []).find((h) => /quick\.aws\.com|aws\.com$/.test(h)) ?? 'quick.aws.com';
  const baseUrl = baseIndex !== -1 ? args[baseIndex + 1] : `https://${primaryHost}`;
  const profile = buildProfile(artifact, { baseUrl });

  const output = outIndex !== -1 ? args[outIndex + 1] : path.join(path.dirname(input), 'protocol.json');
  await fs.writeFile(output, `${JSON.stringify(profile, null, 2)}\n`, 'utf8');

  console.log(`baseUrl      : ${baseUrl}`);
  console.log(`chat endpoint: ${profile.endpoints.chatSend.method} ${profile.endpoints.chatSend.path}`);
  console.log(`framing      : ${profile.stream.framing}`);
  console.log(`auth         : ${profile.auth.type}`);
  console.log(`written to   : ${output}`);
  console.log('\nOutstanding TODOs:');
  for (const todo of profile._unresolved) console.log(`  - ${todo}`);
  console.log('\nThen: QUICK_PROTOCOL_PROFILE=' + output + ' npm start   (gateway flips to upstreamMode "live")');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith('phase0-emit-profile.mjs');
if (isMain) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

export { buildProfile };

#!/usr/bin/env node
/**
 * Phase 0 helper: turn a browser HAR export into a safe, structural artifact.
 *
 *   node scripts/har-sanitize.mjs capture.har [--host quick.aws.com] [--out capture.sanitized.json]
 *
 * What it does
 *  - keeps only requests whose host matches the target list (default: *.aws.com)
 *  - drops credential headers and credential-looking query parameters entirely
 *  - keeps JSON body SHAPE while redacting sensitive values recursively
 *  - truncates large bodies (4 KiB) so the artifact stays reviewable
 *  - prints an endpoint table for a last manual review before sharing
 *
 * It never uploads anything and writes only to the local output path.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveInputPath } from './phase0-input.mjs';

const DROPPED_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'proxy-authorization',
  'x-csrf-token',
  'x-xsrf-token',
  'x-api-key',
  'x-amz-security-token',
  'x-amz-content-sha256',
  'aws-waf-token',
  'x-aws-waf-token',
  'x-goog-authuser',
  'x-client-data',
]);

const DROPPED_QUERY = new Set([
  'code', 'state', 'token', 'access_token', 'id_token', 'refresh_token',
  'signature', 'sig', 'key', 'password', 'session', 'sessionid', 'auth',
]);

const SENSITIVE_KEY = /(token|cookie|secret|password|passwd|authorization|credential|session|email|phone|sub$|subject|userid|user_id|accountid|account_id|bearer|apikey|api_key|jwt|signature|nonce|csrf|xsrf)/i;

const MAX_BODY = 4096;
const REDACTED = '[redacted]';

function hostMatches(host, patterns) {
  const h = String(host || '').toLowerCase();
  return patterns.some((p) => {
    if (p === '*') return true;
    return p.startsWith('*.') ? h.endsWith(p.slice(1)) : h === p || h.endsWith(`.${p}`);
  });
}

function redactValue(value, depth = 0) {
  if (depth > 12) return '[depth-limited]';
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY.test(k)) {
      out[k] = typeof v === 'string' && v.length > 0 ? REDACTED : (v === null ? null : REDACTED);
    } else {
      out[k] = redactValue(v, depth + 1);
    }
  }
  return out;
}

function sanitizeBodyText(text, contentType = '') {
  if (!text) return null;
  const clipped = text.length > MAX_BODY ? `${text.slice(0, MAX_BODY)}…[truncated ${text.length - MAX_BODY}B]` : text;
  const ct = String(contentType).toLowerCase();
  if (ct.includes('json') || /^\s*[[{]/.test(clipped)) {
    try {
      return { kind: 'json', shape: redactValue(JSON.parse(clipped)) };
    } catch {
      return { kind: 'text', text: redactValue(clipped) };
    }
  }
  if (ct.includes('event-stream')) {
    return {
      kind: 'sse',
      frames: clipped.split(/\n\n/).slice(0, 12).map((frame) => {
        const dataLine = frame.split('\n').find((l) => l.startsWith('data:'));
        const eventLine = frame.split('\n').find((l) => l.startsWith('event:'));
        let payload = null;
        if (dataLine) {
          try { payload = redactValue(JSON.parse(dataLine.slice(5).trim())); } catch { payload = '[non-json]'; }
        }
        return { event: eventLine ? eventLine.slice(6).trim() : null, data: payload };
      }),
    };
  }
  return { kind: 'text', text: redactValue(clipped) };
}

function sanitizeHeaders(list = []) {
  const kept = {};
  for (const entry of list) {
    const name = String(entry.name || '').toLowerCase();
    if (DROPPED_HEADERS.has(name)) continue;
    if (name.startsWith('sec-') && name !== 'sec-fetch-mode' && name !== 'sec-fetch-site') continue;
    const value = String(entry.value ?? '');
    kept[name] = value.length > 300 ? `${value.slice(0, 300)}…` : value;
  }
  return kept;
}

function authSignalsOf(rawHeaders = [], cookiePresent = false) {
  // Chrome/HAR store request cookies in entry.request.cookies[], never in headers.
  const names = rawHeaders.map((entry) => String(entry.name || '').toLowerCase());
  const authValue = rawHeaders.find((entry) => String(entry.name || '').toLowerCase() === 'authorization');
  const scheme = authValue ? String(authValue.value || '').split(/\s+/)[0].toLowerCase() : null;
  return {
    hadCookie: cookiePresent || names.includes('cookie'),
    hadAuthorization: names.includes('authorization'),
    authScheme: ['bearer', 'basic', 'digest', 'aws4-hmac-sha256'].includes(scheme) ? scheme : null,
    hadCsrfHeader: names.some((n) => n.includes('csrf') || n.includes('xsrf')),
  };
}

function sanitizeQuery(list = []) {
  const kept = {};
  for (const entry of list) {
    const name = String(entry.name || '');
    const lower = name.toLowerCase();
    if (DROPPED_QUERY.has(lower) || lower.startsWith('x-amz-')) continue;
    kept[name] = SENSITIVE_KEY.test(name) ? REDACTED : String(entry.value ?? '');
  }
  return kept;
}

function parseArgs(argv) {
  const out = {
    input: null,
    hosts: ['quick.aws.com', 'aws.com', 'amazonaws.com', 'amazon.com', 'a2z.com', 'aws.dev', 'cloudfront.net', 'cognito'],
    output: null,
    listHosts: false,
    allHosts: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--host' && argv[i + 1]) out.hosts = [argv[++i].toLowerCase()];
    else if (arg === '--hosts' && argv[i + 1]) out.hosts = argv[++i].toLowerCase().split(',').map((s) => s.trim());
    else if (arg === '--out' && argv[i + 1]) out.output = argv[++i];
    else if (arg === '--list-hosts') out.listHosts = true;
    else if (arg === '--all-hosts') out.allHosts = true;
    else if (!arg.startsWith('--') && !out.input) out.input = arg;
  }
  return out;
}

export function sanitizeHar(har, { hosts = ['quick.aws.com', 'aws.com'] } = {}) {
  const entries = har?.log?.entries ?? [];
  const endpoints = [];
  const hostsSeen = new Set();

  for (const entry of entries) {
    const request = entry.request ?? {};
    let url;
    try {
      url = new URL(request.url);
    } catch {
      continue;
    }
    hostsSeen.add(url.host);
    if (!hostMatches(url.host, hosts)) continue;

    const response = entry.response ?? {};
    const requestContent = response.__requestBody ?? request.postData;
    const contentType = (request.headers ?? []).find((h) => String(h.name).toLowerCase() === 'content-type')?.value ?? '';
    const responseContentType = (response.headers ?? []).find((h) => String(h.name).toLowerCase() === 'content-type')?.value ?? '';

    endpoints.push({
      method: request.method,
      host: url.host,
      path: url.pathname,
      query: sanitizeQuery(url.searchParams.size ? [...url.searchParams].map(([name, value]) => ({ name, value })) : []),
      status: response.status,
      mimeType: response.content?.mimeType ?? null,
      requestHeaders: sanitizeHeaders(request.headers),
      authSignals: authSignalsOf(request.headers, Array.isArray(request.cookies) && request.cookies.length > 0),
      requestBody: requestContent?.text ? sanitizeBodyText(requestContent.text, contentType) : null,
      responseHeaders: sanitizeHeaders(response.headers),
      responseBody: response.content?.text ? sanitizeBodyText(response.content.text, responseContentType) : null,
      startedAt: entry.startedDateTime ?? null,
      timeMs: entry.time ?? null,
    });
  }

  return {
    artifact: 'quick-app2api phase0 capture (sanitized)',
    generatedAt: new Date().toISOString(),
    targetHosts: hosts,
    hostsSeen: [...hostsSeen],
    droppedHeaderNames: [...DROPPED_HEADERS].sort(),
    droppedQueryNames: [...DROPPED_QUERY].sort(),
    endpointCount: endpoints.length,
    endpoints,
  };
}

function printTable(artifact) {
  const rows = artifact.endpoints.map((e) => ({
    method: e.method,
    endpoint: `${e.host}${e.path}`.slice(0, 70),
    status: e.status,
    type: (e.mimeType ?? '').split(';')[0],
  }));
  if (rows.length === 0) {
    console.log('No matching requests found. Check --hosts or capture again with the target page open.');
    return;
  }
  const width = Math.max(...rows.map((r) => r.endpoint.length), 8);
  console.log(`${'METHOD'.padEnd(7)}${'ENDPOINT'.padEnd(width + 2)}STATUS  TYPE`);
  for (const r of rows) {
    console.log(`${r.method.padEnd(7)}${r.endpoint.padEnd(width + 2)}${String(r.status).padEnd(8)}${r.type}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input) {
    args.input = resolveInputPath(process.argv.slice(2), {
      patterns: [/\.har$/],
      exclude: [/\.sanitized\.json$/],
      envVar: 'QUICK_HAR',
      label: 'HAR capture',
      usage: 'phase0:har',
      example: 'quick.har',
    });
  }

  const raw = await fs.readFile(args.input, 'utf8');
  let har;
  try {
    har = JSON.parse(raw);
  } catch {
    console.error('That file is not valid JSON. In DevTools use: Network → right click → "Save all as HAR with content".');
    process.exitCode = 2;
    return;
  }

  if (args.listHosts) {
    const counts = new Map();
    for (const entry of har?.log?.entries ?? []) {
      try {
        const host = new URL(entry.request?.url).host;
        counts.set(host, (counts.get(host) ?? 0) + 1);
      } catch { /* ignore unparsable entries */ }
    }
    const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    console.log(`${rows.length} host(s) in this HAR:`);
    for (const [host, count] of rows) console.log(`  ${String(count).padStart(4)}  ${host}`);
    console.log('\nThen re-run with the API host, e.g.:');
    console.log(`  npm run phase0:har -- "${args.input}" --hosts ${rows[0]?.[0] ?? 'quick.aws.com'}`);
    return;
  }

  const totalEntries = har?.log?.entries?.length ?? 0;
  if (totalEntries < 5) {
    console.warn(
      `\n! This HAR only contains ${totalEntries} request(s). A signed-in session normally has dozens.\n` +
        '  Re-capture with: DevTools open FIRST → tick "Preserve log" + "Disable cache" → reload the page → sign in → send a message → save.\n'
    );
  }

  const artifact = sanitizeHar(har, { hosts: args.allHosts ? ['*'] : args.hosts });
  if (args.allHosts) {
    for (const endpoint of artifact.endpoints) endpoint.host = endpoint.host;
    console.log('(keeping every host: --all-hosts)');
  }
  printTable(artifact);

  const output = args.output
    ?? path.join(path.dirname(args.input), `${path.basename(args.input).replace(/\.har$/i, '')}.sanitized.json`);
  await fs.writeFile(output, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');

  console.log(`\n${artifact.endpointCount} request(s) kept.`);
  console.log(`Sanitized artifact: ${output}`);
  console.log('Review it once before sharing: tokens, cookies and identifying values were replaced with "[redacted]".');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

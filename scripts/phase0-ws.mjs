/**
 * Sanitize captured WebSocket frames (Phase 0, chat transport).
 *
 *   npm run phase0:ws            # auto-discovers qs-frames.json in Downloads
 *   npm run phase0:ws -- frames.json
 *
 * Input: the JSON array produced by the DevTools tap snippet in
 * `docs/WS_FRAME_CAPTURE.md` → `copy(JSON.stringify(window.__qsFrames))`.
 *
 * Output: a reviewable artifact where
 *  - long text payloads are truncated and credential-looking keys are redacted
 *  - binary frames are decoded as CBOR when possible, otherwise summarised by size + hex prefix
 *  - a frame-shape summary is printed so the profile can be written
 */
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { resolveInputPath } from './phase0-input.mjs';
import { tryDecodeCbor, countTextLeaves, collectPaths } from '../src/quick-wire/cbor.mjs';
import { isEventStreamMessage, decodeEventStreamMessage } from '../src/quick-wire/eventstream.mjs';

const MAX_TEXT = 2000;
const SENSITIVE = /(token|secret|password|cookie|authorization|session|csrf|mbtc|email|phone|accountid|account_id|userid|user_id|sub|arn|jwt|signature|credential|apikey|api_key|auth|sig)/i;

/**
 * Try every plausible envelope, in order of decreasing likelihood.
 * 1) AWS EventStream (validated with both CRCs) — the hypothesis that matches the 0x00 prelude.
 * 2) raw CBOR at the start of the message.
 * 3) CBOR after a fixed prefix (length/type header).
 */
function attemptDecodes(buf) {
  const attempts = [];

  if (isEventStreamMessage(buf)) {
    try {
      const { headers, payload } = decodeEventStreamMessage(buf);
      const inner = tryDecodeCbor(payload);
      attempts.push({
        label: 'eventstream',
        ok: true,
        headers,
        payloadBytes: payload.length,
        shape: truncate(inner.ok ? inner.value : payload.subarray(0, 64).toString('hex')),
        textLeaves: inner.ok ? countTextLeaves(inner.value) : 0,
        paths: inner.ok ? [...collectPaths(inner.value).entries()].slice(0, 40) : [],
        consumed: buf.length,
      });
      return { attempts, best: attempts[0] };
    } catch (err) {
      attempts.push({ label: 'eventstream', ok: false, error: err.message });
    }
  }

  const raw = tryDecodeCbor(buf, 0);
  attempts.push({ label: 'raw-cbor', offset: 0, ok: raw.ok, consumed: raw.consumed, shape: raw.ok ? truncate(raw.value) : raw.error, textLeaves: raw.ok ? countTextLeaves(raw.value) : 0 });
  if (raw.ok) return { attempts, best: attempts.at(-1) };

  for (let skip = 1; skip <= 8; skip += 1) {
    const cand = tryDecodeCbor(buf, skip);
    attempts.push({ label: 'skip' + skip, offset: skip, ok: cand.ok, consumed: cand.consumed, shape: cand.ok ? truncate(cand.value) : cand.error, textLeaves: cand.ok ? countTextLeaves(cand.value) : 0 });
    if (cand.ok) return { attempts, best: attempts.at(-1) };
  }

  for (const [label, offset] of [['u32be-len+4', 4], ['u32le-len+4', 4], ['type+u32be-len+5', 5]]) {
    const cand = tryDecodeCbor(buf, offset);
    attempts.push({ label, offset, ok: cand.ok, consumed: cand.consumed, shape: cand.ok ? truncate(cand.value) : cand.error, textLeaves: cand.ok ? countTextLeaves(cand.value) : 0 });
    if (cand.ok) return { attempts, best: attempts.at(-1) };
  }

  return { attempts, best: null };
}

function decodeBase64Payload(b64) {
  const buf = Buffer.from(String(b64 ?? ''), 'base64');
  const hexPrefix = buf.subarray(0, 48).toString('hex');
  const { attempts, best } = attemptDecodes(buf);

  if (best) {
    return {
      kind: best.label === 'eventstream' ? 'eventstream' : 'cbor',
      envelope: best.label,
      offset: best.offset ?? (best.label === 'eventstream' ? 0 : Number(String(best.label).replace(/\D+/g, '') || 0)),
      bytes: buf.length,
      hexPrefix,
      ...(best.headers ? { eventHeaders: redactKeys(best.headers), payloadBytes: best.payloadBytes, paths: best.paths } : {}),
      shape: redactKeys(best.shape),
    };
  }

  const asText = buf.toString('utf8');
  const printable = asText.replace(/[^\x20-\x7E\u00A0-\uFFFC\uFFFE-\uFFFF]/g, '');
  if (printable.length > 0 && printable.length / Math.max(1, asText.length) > 0.85) {
    return { kind: 'text', bytes: buf.length, hexPrefix, shape: truncate(asText) };
  }

  return { kind: 'unknown', bytes: buf.length, hexPrefix, note: 'no envelope matched', attempts: attempts.slice(0, 12) };
}

function decodeByteString(buf) {
  const raw = Buffer.from(buf);
  const text = raw.toString('utf8');
  const printable = text.replace(/[^\x20-\x7E\t\n\u00A0-\uFFFC]/g, '');
  const ratio = text.length ? printable.length / text.length : 0;
  if (ratio > 0.95) {
    const trimmed = text.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return { kind: 'json', value: JSON.parse(trimmed) };
      } catch {
        return { kind: 'text', value: trimmed };
      }
    }
    return { kind: 'text', value: trimmed };
  }
  return { kind: 'binary', value: { bytes: raw.length, hex: raw.subarray(0, 24).toString('hex') } };
}

function truncate(value, depth = 0) {
  if (depth > 12) return '[depth-limited]';
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    const decoded = decodeByteString(value);
    return decoded.kind === 'binary' ? decoded.value : truncate(decoded.value, depth + 1);
  }
  if (typeof value === 'string') return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…[${value.length} chars]` : value;
  if (Array.isArray(value)) return value.slice(0, 40).map((v) => truncate(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = truncate(v, depth + 1);
    return out;
  }
  return value;
}

/* ---------- report ---------- */

export function sanitizeFrames(frames) {
  const list = Array.isArray(frames) ? frames : [];
  const events = list.map((frame, index) => {
    const base = { index, tMs: frame?.t ?? null, dir: frame?.dir ?? 'unknown' };
    if (frame?.url) base.url = String(frame.url);
    if (frame?.code !== undefined) base.closeCode = frame.code;

    if (frame?.binary && frame?.b64) {
      const decoded = decodeBase64Payload(frame.b64);
      return { ...base, binary: true, bytes: Buffer.from(frame.b64, 'base64').length, decoded };
    }
    if (typeof frame?.text === 'string') {
      let parsed = null;
      try { parsed = JSON.parse(frame.text); } catch { parsed = null; }
      return { ...base, binary: false, shape: parsed ? truncate(redactKeys(parsed)) : truncate(frame.text) };
    }
    return base;
  });

  const summary = {
    total: events.length,
    inbound: events.filter((e) => e.dir === 'in').length,
    outbound: events.filter((e) => e.dir === 'out').length,
    binary: events.filter((e) => e.binary).length,
    kinds: [...new Set(events.map((e) => e.decoded?.kind).filter(Boolean))],
  };

  return { artifact: 'quick-app2api phase0 websocket frames (sanitized)', generatedAt: new Date().toISOString(), summary, events };
}

/** Opaque or identity-bearing values: ARNs, JWTs, long tokens, signed URLs, cookie pairs. */
function looksLikeSecret(value) {
  const s = String(value ?? '');
  if (s.length < 8) return false;
  if (/^arn:aws[a-z-]*:/i.test(s)) return true;
  if (/^(Bearer|Basic|AWS4-HMAC-SHA256)\s/i.test(s)) return true;
  if (/^(eyJ|ya29\.|AQoD)[A-Za-z0-9._-]{20,}$/.test(s)) return true;
  // AWS access key ids and long opaque credentials with real entropy (never plain prose/code).
  if (/\b(AKIA|ASIA|AGPA|AIDA|AROA)[A-Z0-9]{16}\b/.test(s)) return true;
  if (/^[A-Za-z0-9+/_-]{40,}={0,2}$/.test(s)
    && /[A-Z]/.test(s) && /[a-z]/.test(s) && /[0-9]/.test(s)
    && !s.includes('://')) return true;
  if (/(mbtc|workingSessionId|X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token|[?&]sig)=/i.test(s)) return true;
  if (/@/.test(s) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return true;
  return false;
}

function redactKeys(value, depth = 0) {
  if (depth > 12) return value;
  if (typeof value === 'string') {
    if (looksLikeSecret(value)) return '[redacted]';
    // A truncated preview can still contain "secretKey":"value" pairs.
    return value.replace(/("(?:[^"]*?(?:token|secret|cookie|csrf|mbtc|arn|email|session|jwt)[^"]*?)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"[redacted]"');
  }
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redactKeys(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SENSITIVE.test(k) ? '[redacted]' : redactKeys(v, depth + 1);
  }
  return out;
}

function readStdinRaw() {
  return readFileSync(0, 'utf8');
}

function readClipboardRaw() {
  const platform = process.platform;
  const attempts = platform === 'win32'
    ? [['powershell', ['-NoProfile', '-Command', 'Get-Clipboard', '-Raw']]]
    : platform === 'darwin'
      ? [['pbpaste', []]]
      : [['wl-paste', []], ['xclip', ['-selection', 'clipboard', '-o']], ['xsel', ['--clipboard', '--output']]];

  for (const [cmd, args] of attempts) {
    try {
      const out = execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 20000 });
      if (out && out.trim()) return out;
    } catch {
      // try the next clipboard tool
    }
  }
  throw new Error(
    'Could not read the clipboard.\n' +
      '  Windows: make sure you copied the JSON (devtools copy() puts it on the clipboard).\n' +
      '  Or save it to a file and pass the path instead.'
  );
}

function parseFrames(raw, source) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`${source} does not contain valid JSON (${err.message}).`);
  }
  if (!Array.isArray(parsed)) {
    throw new Error(
      `${source} is not a frames array (got ${typeof parsed}). \`__qsFramesJson()\` returns the right shape.`
    );
  }
  return parsed;
}

async function main() {
  const useStdin = process.argv.includes('--stdin');
  const useClipboard = process.argv.includes('--clipboard');

  if (useStdin || useClipboard) {
    const raw = useStdin ? readStdinRaw() : readClipboardRaw();
    const source = useStdin ? 'stdin' : 'clipboard';
    const frames = parseFrames(raw, source);
    const artifact = sanitizeFrames(frames);
    report(artifact, source);
    if (process.argv.includes('--verbose')) {
    const idx = process.argv.indexOf('--verbose');
    const limit = Number(process.argv[idx + 1]) || 6;
    console.log('\n=== verbose payloads ===');
    for (const event of artifact.events.filter((e) => e.decoded).slice(0, limit)) {
      console.log(`\n#${event.index} ${event.dir} ${event.decoded.eventHeaders?.[':event-type'] ?? ''}`);
      console.log(JSON.stringify(event.decoded.shape, null, 1).slice(0, 2000));
    }
  }

  const outIndex = process.argv.indexOf('--out');
    const out = outIndex !== -1 && process.argv[outIndex + 1]
      ? path.resolve(process.argv[outIndex + 1])
      : path.resolve('qs-frames.sanitized.json');
    await fs.writeFile(out, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
    console.log(`\nsanitized: ${out}`);
    return;
  }

  const file = resolveInputPath(process.argv.slice(2), {
    // Raw export only: an already-sanitized artifact must never be re-sanitized.
    patterns: [/frames.*\.json$/],
    exclude: [/\.sanitized\.json$/],
    envVar: 'QUICK_WS_FRAMES',
    label: 'WebSocket frames export',
    usage: 'phase0:ws',
    example: 'qs-frames.json',
    // A renamed download (e.g. "qs-frames (1).json", "download.json") is still recognisable
    // by its content: an array of {dir, b64|text} frame objects.
    probe: (candidate) => {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8'));
      if (!Array.isArray(parsed) || parsed.length === 0) return false;
      const first = parsed[0];
      if (!first || typeof first !== 'object') return false;
      const hasFrameShape = 'dir' in first || 'b64' in first || 'binary' in first || 'text' in first;
      const hasArtifactShape = typeof first.artifact === 'string';
      return hasFrameShape && !hasArtifactShape;
    },
  });

  const raw = JSON.parse(await fs.readFile(file, 'utf8'));
  const artifact = sanitizeFrames(raw);
  report(artifact, file);

  if (artifact.summary.total === 0) {
    console.error('No frames recorded. The most common causes:\n');
    console.error('  1. The tap was pasted and the page was then reloaded — a reload wipes the patch.');
    console.error('     Fix: paste the tap, then do NOT reload; just send a message (or click "+ New chat").');
    console.error('  2. The tap was pasted in the wrong DevTools target (iframe / worker).');
    console.error('     Fix: in the Console target dropdown pick the top frame "quick.aws.com".');
    console.error('  3. The message was sent before the tap finished loading.');
    console.error('     Fix: check window.__qsFrames.length right after sending; it must grow.');
    console.error('  4. The export was copied from a different tab than the one you chatted in.\n');
    console.error('Reference: docs/WS_FRAME_CAPTURE.md (snippet: scripts/phase0-ws-tap.js)');
    process.exitCode = 3;
    return;
  }

function report(artifact, source) {
  console.log('=== websocket frames ===');
  console.log(`source   : ${source}`);
  console.log(`frames   : ${artifact.summary.total} (in ${artifact.summary.inbound} / out ${artifact.summary.outbound})`);
  console.log(`binary   : ${artifact.summary.binary}   decoded as: ${artifact.summary.kinds.join(', ') || 'n/a'}`);
  console.log('\nfirst frames:');
  for (const event of artifact.events.slice(0, 12)) {
    const d = event.decoded;
    const label = d
      ? `${d.envelope && d.envelope !== d.kind ? `${d.kind} [${d.envelope}]` : d.kind} ${event.bytes}B`
      : 'text';
    console.log(`  #${event.index} ${String(event.dir).padEnd(6)} ${label}`);
    if (d?.hexPrefix) console.log(`       hex: ${d.hexPrefix}`);
    const shape = d?.shape ?? event.shape;
    if (shape !== undefined && shape !== 0) console.log(`       ${JSON.stringify(shape).slice(0, 400)}`);
    if (d?.eventHeaders) console.log(`       headers: ${JSON.stringify(d.eventHeaders).slice(0, 400)}`);
    if (d?.paths?.length) console.log(`       text paths: ${JSON.stringify(d.paths).slice(0, 400)}`);
    if (d?.attempts) console.log(`       attempts: ${JSON.stringify(d.attempts).slice(0, 400)}`);
  }

  const checks = [];
  const events = artifact.events;
  const outFrames = events.filter((e) => e.dir === 'out');
  const inFrames = events.filter((e) => e.dir === 'in');
  const cborFrames = events.filter((e) => e.decoded?.kind === 'cbor' || e.decoded?.kind === 'eventstream');
  const textLeaves = [];
  const collect = (value) => {
    if (typeof value === 'string') { if (value.trim()) textLeaves.push(value); return; }
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  for (const frame of cborFrames) collect(frame.decoded.shape);

  checks.push(['frames recorded', events.length > 0]);
  checks.push(['at least one outgoing frame (your message)', outFrames.length > 0]);
  checks.push(['at least 3 incoming frames (the streamed reply)', inFrames.length >= 3]);
  checks.push(['frames decoded as CBOR', cborFrames.length > 0]);
  checks.push(['frames carry text payloads', textLeaves.length > 0]);
  const envelopeLabels = [...new Set(events.map((e) => e.decoded?.envelope).filter(Boolean))];
  if (envelopeLabels.length) console.log(`\nframes use envelope: ${envelopeLabels.join(', ')}`);

  // Group by protocol event so the chat request/response names are obvious at a glance.
  const groups = new Map();
  for (const event of events) {
    const d = event.decoded;
    if (!d) continue;
    const eventType = d.eventHeaders?.[':event-type'] ?? '(none)';
    const innerType = d.shape && typeof d.shape === 'object' ? (d.shape.type ?? d.shape.payload?.type) : undefined;
    const key = `${event.dir.padEnd(4)} ${eventType}${innerType ? ' · type=' + innerType : ''}`;
    const entry = groups.get(key) ?? { count: 0, paths: new Set() };
    entry.count += 1;
    for (const [p] of collectPaths(d.shape)) entry.paths.add(p);
    groups.set(key, entry);
  }

  console.log('\n=== protocol events ===');
  for (const [key, info] of [...groups.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 20)) {
    console.log(`  ${String(info.count).padStart(4)}x ${key}`);
    const paths = [...info.paths].slice(0, 14);
    if (paths.length) console.log(`        paths: ${paths.join(', ')}`);
  }

  console.log('\n=== readiness ===');
  for (const [label, ok] of checks) console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`);
  const ready = checks.every(([, ok]) => ok);
  console.log(ready ? '\nREADY — send the sanitized file below and I can implement the adapter.' : '\nNOT READY — see the failing lines above.');
}

  const outIndex = process.argv.indexOf('--out');
  const out = outIndex !== -1 && process.argv[outIndex + 1]
    ? path.resolve(process.argv[outIndex + 1])
    : path.join(path.dirname(file), 'qs-frames.sanitized.json');
  await fs.writeFile(out, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  console.log(`\nsanitized: ${out}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith('phase0-ws.mjs');
if (isMain) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

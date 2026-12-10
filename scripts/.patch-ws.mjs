import fs from 'node:fs';

const target = 'scripts/phase0-ws.mjs';
let w = fs.readFileSync(target, 'utf8');

/* ---------- 1) decode CBOR byte strings as UTF-8 / JSON instead of byte maps ---------- */

const decodeHelper = [
  'function decodeByteString(buf) {',
  '  const raw = Buffer.from(buf);',
  "  const text = raw.toString('utf8');",
  "  const printable = text.replace(/[^\\x20-\\x7E\\t\\n\\u00A0-\\uFFFC]/g, '');",
  '  const ratio = text.length ? printable.length / text.length : 0;',
  '  if (ratio > 0.95) {',
  '    const trimmed = text.trim();',
  "    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {",
  '      try {',
  "        return { kind: 'json', value: JSON.parse(trimmed) };",
  '      } catch {',
  "        return { kind: 'text', value: trimmed };",
  '      }',
  '    }',
  "    return { kind: 'text', value: trimmed };",
  '  }',
  "  return { kind: 'binary', value: { bytes: raw.length, hex: raw.subarray(0, 24).toString('hex') } };",
  '}',
  '',
  'function truncate(value, depth = 0) {',
  "  if (depth > 12) return '[depth-limited]';",
  '  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {',
  '    const decoded = decodeByteString(value);',
  "    return decoded.kind === 'binary' ? decoded.value : truncate(decoded.value, depth + 1);",
  '  }',
].join('\n');

const before = [
  'function truncate(value, depth = 0) {',
  "  if (depth > 12) return '[depth-limited]';",
].join('\n');

if (!w.includes(before)) throw new Error('truncate anchor not found');
w = w.replace(before, decodeHelper);

/* ---------- 2) protocol event table ---------- */

const tableCode = [
  '',
  '  // Group by protocol event so the chat request/response names are obvious at a glance.',
  '  const groups = new Map();',
  '  for (const event of events) {',
  '    const d = event.decoded;',
  '    if (!d) continue;',
  "    const eventType = d.eventHeaders?.[':event-type'] ?? '(none)';",
  '    const innerType = d.shape && typeof d.shape === \'object\'',
  '      ? (d.shape.type ?? d.shape.payload?.type)',
  '      : undefined;',
  '    const key = `${event.dir.padEnd(4)} ${eventType}${innerType ? \' · type=\' + innerType : \'\'}`;',
  '    const entry = groups.get(key) ?? { count: 0, paths: new Set() };',
  '    entry.count += 1;',
  '    for (const [p] of collectPaths(d.shape)) entry.paths.add(p);',
  '    groups.set(key, entry);',
  '  }',
  '',
  "  console.log('\\n=== protocol events ===');",
  '  for (const [key, info] of [...groups.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 20)) {',
  '    console.log(`  ${String(info.count).padStart(4)}x ${key}`);',
  '    const paths = [...info.paths].slice(0, 14);',
  "    if (paths.length) console.log(`        paths: ${paths.join(', ')}`);",
  '  }',
].join('\n');

const tableAnchor = "  console.log(`\\nframes use envelope: ${envelopeLabels.join(', ')}`);";
if (!w.includes(tableAnchor)) throw new Error('envelope anchor not found');
w = w.replace(tableAnchor, tableAnchor + '\n' + tableCode);

/* ---------- 3) --verbose payload dump ---------- */

const verboseCode = [
  "  if (process.argv.includes('--verbose')) {",
  "    const idx = process.argv.indexOf('--verbose');",
  '    const limit = Number(process.argv[idx + 1]) || 6;',
  "    console.log('\\n=== verbose payloads ===');",
  '    for (const event of artifact.events.filter((e) => e.decoded).slice(0, limit)) {',
  "      console.log(`\\n#${event.index} ${event.dir} ${event.decoded.eventHeaders?.[':event-type'] ?? ''}`);",
  '      console.log(JSON.stringify(event.decoded.shape, null, 1).slice(0, 2000));',
  '    }',
  '  }',
  '',
  "  const outIndex = process.argv.indexOf('--out');",
].join('\n');

const outAnchor = "  const outIndex = process.argv.indexOf('--out');";
if (!w.includes(outAnchor)) throw new Error('out anchor not found');
w = w.replace(outAnchor, verboseCode);

fs.writeFileSync(target, w);
console.log('patched:', w.includes('decodeByteString'), w.includes('protocol events'), w.includes('verbose payloads'));

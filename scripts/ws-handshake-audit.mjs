#!/usr/bin/env node
/**
 * Soi request WebSocket upgrade trong HAR: browser gửi gì mà client của mình KHÔNG gửi?
 *
 * Vì sao cần: entry WS upgrade trong HAR có status **101** ⇒ cùng URL/token đó browser handshake
 * thành công. Nếu Node nhận 500 với đúng URL đó thì khác biệt nằm ở handshake (header/cookie),
 * không phải ở token. Tool này liệt kê chính xác phần thiếu.
 *
 *   npm run phase0:ws-audit -- quick.har
 *
 * Output (giá trị secret luôn mask ***):
 *   1. mbtc được dùng lại bao nhiêu lần / có request HTTP 200 nào dùng nó ⇒ token có single-use không
 *   2. toàn bộ header của request upgrade + header nào client hiện tại CHƯA gửi
 *   3. tên cookie trong request upgrade (để so với cookie đã import)
 *
 * Exit 0 = có WS upgrade trong HAR · 2 = không tìm thấy · 1 = lỗi đọc.
 * HAR chứa secret thật ⇒ không commit, không gửi lên mạng.
 */
import fs from 'node:fs';
import path from 'node:path';

const MAX_HAR_BYTES = 512 * 1024 * 1024;

/** Headers our quick-live client already sends (see createQuickLiveFetch). */
const OUR_HEADERS = new Set([
  'cookie',
  'origin',
  'referer',
  'user-agent',
  'x-amzn-csrf-token',
  'x-amzn-target',
  'x-amzn-web-client-version',
  'connection',
  'upgrade',
  'sec-websocket-version',
  'sec-websocket-key',
  'sec-websocket-protocol',
  'host',
]);

const SECRET_KEYS = 'mbtc|workingSessionId|token|csrf|csrfToken|cookie|authorization|set-cookie|password|secret|sessionid|session';
const MASK = new RegExp(`((?:${SECRET_KEYS})["']?\\s*[:=]\\s*["']?)([^&"'\\r\\n,;]{3,})`, 'gi');
const mask = (text) => String(text ?? '')
  .replace(MASK, '$1***')
  .replace(/\b[A-Za-z0-9+/_-]{24,}={0,2}\b/g, '***');

const argv = process.argv.slice(2);
const outPath = (() => {
  const idx = argv.indexOf('--out');
  return idx !== -1 ? argv[idx + 1] ?? null : null;
})();
const outLines = [];
/** Every line also goes to `--out <file>`, because pasting long output from a terminal loses lines. */
const log = (line = '') => {
  outLines.push(String(line));
  console.log(line);
};
process.on('exit', () => {
  if (!outPath) return;
  try {
    fs.writeFileSync(outPath, `${outLines.join('\n')}\n`, { mode: 0o600 });
  } catch {
    /* best effort */
  }
});

const die = (message) => {
  console.error(`[phase0:ws-audit] ${message}`);
  process.exit(1);
};

const file = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--out');
if (!file) die('thiếu đường dẫn HAR. Ví dụ: npm run phase0:ws-audit -- Downloads/quick.har');

let stat;
try {
  stat = fs.statSync(file);
} catch {
  die(`không đọc được ${file}`);
}
if (stat.size > MAX_HAR_BYTES) die(`HAR quá lớn (${stat.size} bytes)`);

let har;
try {
  har = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (err) {
  die(`HAR không phải JSON hợp lệ: ${err.message}`);
}
const entries = har?.log?.entries;
if (!Array.isArray(entries)) die('HAR thiếu log.entries');

const valueOf = (entry, key) => {
  try {
    return new URL(String(entry?.request?.url ?? '')).searchParams.get(key);
  } catch {
    return null;
  }
};
const cookieNamesOf = (headers) => {
  const cookie = (headers ?? []).find((h) => String(h.name).toLowerCase() === 'cookie');
  if (!cookie) return [];
  return String(cookie.value ?? '')
    .split(';')
    .map((pair) => pair.split('=')[0].trim())
    .filter(Boolean);
};

/* ---------- 1. is `mbtc` reusable? ---------- */
const tokenUsage = new Map();
for (const entry of entries) {
  const token = valueOf(entry, 'mbtc');
  if (!token) continue;
  const bucket = tokenUsage.get(token) ?? { count: 0, ok200: 0, upgrades: 0 };
  bucket.count += 1;
  if (Number(entry?.response?.status) === 200) bucket.ok200 += 1;
  if (Number(entry?.response?.status) === 101) bucket.upgrades += 1;
  tokenUsage.set(token, bucket);
}

if (outPath) log(`[phase0:ws-audit] ghi kết quả vào: ${outPath}`);
log(`[phase0:ws-audit] ${path.basename(file)} · ${entries.length} requests`);
if (tokenUsage.size === 0) {
  log('[phase0:ws-audit] không thấy tham số mbtc trong HAR.');
} else {
  log(`[phase0:ws-audit] distinct mbtc values: ${tokenUsage.size}`);
  const ranked = [...tokenUsage.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 3);
  for (const [token, stats] of ranked) {
    log(
      `  · ${mask(`mbtc=${token}`)} → dùng ${stats.count} lần · HTTP 200: ${stats.ok200} · WS 101: ${stats.upgrades}`
    );
  }
  const main = ranked[0][1];
  if (main.ok200 > 0) {
    log('[phase0:ws-audit] ⇒ token này đã được dùng lại cho nhiều request HTTP thành công ⇒ KHÔNG single-use.');
  }
}

/* ---------- 2. the WS upgrade itself ---------- */
const upgrades = entries.filter(
  (e) => Number(e?.response?.status) === 101 || /ChatBidirectionalStream/i.test(String(e?.request?.url ?? ''))
);
if (!upgrades.length) {
  log('[phase0:ws-audit] không tìm thấy request WebSocket upgrade (status 101) trong HAR.');
  process.exit(2);
}

log(`\n[phase0:ws-audit] ${upgrades.length} request WebSocket upgrade:`);
const missing = new Map();

for (const [i, entry] of upgrades.entries()) {
  const url = String(entry?.request?.url ?? '');
  const headers = entry?.request?.headers ?? [];
  const status = entry?.response?.status ?? null;
  let parsed = null;
  try {
    parsed = new URL(url);
  } catch {
    /* ignore */
  }
  log(`\n  #${entry.__index ?? i} status=${status} ${parsed ? `${parsed.origin}${parsed.pathname}` : mask(url)}`);
  if (parsed) {
    const params = [...parsed.searchParams.entries()].map(([k, v]) => `${k}=${/mbtc|session|account/i.test(k) ? '***' : v}`);
    log(`      query: ${params.join(' & ')}`);
  }
  log(`      cookie names: ${cookieNamesOf(headers).join(', ') || '(none)'}`);
  log('      headers:');
  for (const header of headers) {
    const name = String(header.name ?? '').toLowerCase();
    const value = String(header.value ?? '');
    // `sec-websocket-protocol` carries the real subprotocol contract: `subprotocol-json` plus the
    // csrf token as percent-encoded JSON. Reporting it as "known" because the header *name* matches
    // is how the wrong `rpc-v2-cbor` subprotocol survived this long.
    if (name === 'sec-websocket-protocol') {
      const hasJson = /subprotocol-json/i.test(value);
      log(`        ${hasJson ? '✓' : '⚠'} sec-websocket-protocol: ${mask(value)}${hasJson ? '' : '   ← phải là subprotocol-json + csrf JSON'}`);
      if (!hasJson) missing.set(name, value);
      continue;
    }
    const known = OUR_HEADERS.has(name);
    const shown = /cookie|csrf|authorization|token|referer/i.test(name) ? mask(`${name}=${value}`) : `${name}: ${value}`;
    log(`        ${known ? '✓' : '⚠'} ${shown}${known ? '' : '   ← CHƯA gửi'}`);
    if (!known) missing.set(name, value);
  }
}

/* ---------- 3. summary ---------- */
log('\n[phase0:ws-audit] ===== KẾT LUẬN =====');
if (missing.size === 0) {
  log('  Không thiếu header nào so với danh sách client hiện tại.');
  log('  ⇒ 500 khó do header; nghi TLS/WAF fingerprint hoặc cookie bị thiếu giá trị.');
} else {
  log('  Header browser gửi mà client hiện tại KHÔNG gửi:');
  for (const [name, value] of missing) {
    log(`    ⚠ ${name}: ${/cookie|csrf|token|auth/i.test(name) ? mask(value) : value}`);
  }
  const extensionHeader = [...missing.keys()].find((n) => n.startsWith('sec-websocket-extension'));
  if (extensionHeader) {
    log('  ⚠ KHÔNG gửi sec-websocket-extensions: client chưa implement giải nén, gửi vào sẽ hỏng frame.');
  }
  log('  ⇒ thêm các header (trừ sec-websocket-extensions) bằng:');
  log('     $env:QUICK_WS_HEADERS = \'{"x-amz-user-agent":"…"}\'   rồi chạy lại live:accept');
}
const cookieHints = new Set();
for (const entry of upgrades) for (const n of cookieNamesOf(entry?.request?.headers)) cookieHints.add(n);
if (cookieHints.size) {
  log(`  Cookie cần có khi import: ${[...cookieHints].join(', ')}`);
  log('  (thiếu 1 cookie phiên — ví dụ WAF/session token — cũng đủ làm upgrade thành 500)');
}
process.exit(0);

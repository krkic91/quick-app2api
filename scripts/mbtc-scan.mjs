#!/usr/bin/env node
/**
 * P4 — trong HAR gốc, `mbtc` xuất hiện ở đâu?
 *
 * Mục tiêu: nếu `mbtc` nằm trong **response của một request HTTP** thì có endpoint cấp token ⇒
 * gateway tự mint được, chạy headless (không cần CDP, không cần operator copy tay).
 * Nếu nó CHỈ có trong URL WebSocket ⇒ không có endpoint công khai, phải dùng `npm run live:mbtc`.
 *
 * Khác với `phase0:har` (script đó REDACT token trước khi ghi file), tool này KHÔNG sửa/không ghi
 * gì cả: nó chỉ đọc HAR local và in **vị trí** xuất hiện, token luôn bị mask.
 *
 *   npm run phase0:mbtc -- path\to\quick.har
 *   npm run phase0:mbtc -- quick.har --keys mbtc,workingSessionId
 *
 * Exit code: 0 = tìm thấy nơi có thể mint token · 2 = chỉ có trong URL WebSocket (không mint được)
 *            · 1 = lỗi đọc/parse.
 * HAR chứa cookie + token thật ⇒ đừng commit, đừng gửi lên mạng. Xoá sau khi dùng.
 */
import fs from 'node:fs';
import path from 'node:path';

const MAX_HAR_BYTES = 512 * 1024 * 1024;
const MAX_DECODED_BYTES = 32 * 1024 * 1024;
const MAX_EXCERPT = 160;

function die(message) {
  console.error(`[phase0:mbtc] ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const keysArg = args.indexOf('--keys');
const keys = (keysArg !== -1 ? args[keysArg + 1] : 'mbtc')
  .split(',')
  .map((k) => k.trim())
  .filter(Boolean);

if (!file) die('thiếu đường dẫn HAR. Ví dụ: npm run phase0:mbtc -- Downloads/quick.har');

let stat;
try {
  stat = fs.statSync(file);
} catch {
  die(`không đọc được ${file}`);
}
if (stat.isDirectory()) die(`${file} là thư mục`);
if (stat.size > MAX_HAR_BYTES) die(`HAR quá lớn (${stat.size} bytes)`);

let har;
try {
  har = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (err) {
  die(`HAR không phải JSON hợp lệ: ${err.message}`);
}
const entries = har?.log?.entries;
if (!Array.isArray(entries)) die('HAR thiếu log.entries — chắc không phải HAR của Chrome/Edge');

/**
 * Token-like values are masked before anything is printed — both shapes actually found in a HAR:
 *   query/header  `mbtc=…`, `cookie: sessionid=…`
 *   JSON body     `"mbtc":"…"`, `"token": "…"`
 * (test/unit/mbtc-scan.test.mjs guards this: a leak here would end up in a chat/issue.)
 */
const SECRET_KEYS = 'mbtc|workingSessionId|sessionId|token|accessToken|refreshToken|csrf|csrfToken|cookie|authorization|set-cookie|password|secret';
const MASK_KEY_VALUE = new RegExp(`((?:${SECRET_KEYS})["']?\\s*[:=]\\s*["']?)([^&"'\\r\\n,}]{4,})`, 'gi');
const maskTokens = (text) => String(text ?? '')
  .replace(MASK_KEY_VALUE, '$1***')
  .replace(/\b[A-Za-z0-9+/_-]{24,}={0,2}\b/g, '***');

function excerpt(text, needle) {
  const hay = String(text ?? '');
  const idx = hay.toLowerCase().indexOf(needle.toLowerCase());
  if (idx === -1) return '';
  const from = Math.max(0, idx - MAX_EXCERPT / 2);
  return maskTokens(hay.slice(from, idx + MAX_EXCERPT));
}

function decodeContent(content) {
  if (!content || typeof content.text !== 'string') return { text: '', note: null };
  if (String(content.encoding ?? '').toLowerCase() !== 'base64') {
    return { text: content.text.slice(0, MAX_DECODED_BYTES), note: null };
  }
  try {
    const buf = Buffer.from(content.text, 'base64');
    if (buf.byteLength > MAX_DECODED_BYTES) return { text: buf.subarray(0, MAX_DECODED_BYTES).toString('utf8'), note: 'base64 (truncated)' };
    return { text: buf.toString('utf8'), note: 'base64' };
  } catch {
    return { text: '', note: 'base64 decode failed' };
  }
}

const redactUrl = (raw) => {
  try {
    const url = new URL(raw);
    for (const key of ['mbtc', 'workingSessionId', 'awsAccountId', 'code', 'token']) {
      if (url.searchParams.has(key)) url.searchParams.set(key, '***');
    }
    return `${url.origin}${url.pathname}${url.search ? `${url.search}` : ''}`;
  } catch {
    return maskTokens(String(raw ?? ''));
  }
};

const hits = [];
const wsUpgrades = [];

entries.forEach((entry, index) => {
  const request = entry?.request ?? {};
  const response = entry?.response ?? {};
  const rawUrl = String(request.url ?? '');
  const decoded = decodeContent(response.content);
  const requestHeaders = (request.headers ?? []).map((h) => `${h.name}: ${h.value}`).join('\n');
  const responseHeaders = (response.headers ?? []).map((h) => `${h.name}: ${h.value}`).join('\n');
  const postText = String(request.postData?.text ?? request.postData?.params?.map((p) => `${p.name}=${p.value}`).join('&') ?? '');
  const wsFrames = Array.isArray(entry?._webSocketMessages)
    ? entry._webSocketMessages.map((m) => String(m.data ?? '')).join('\n')
    : '';

  const haystacks = [
    ['request.url', rawUrl],
    ['request.headers', requestHeaders],
    ['request.postData', postText],
    ['response.headers', responseHeaders],
    ['response.content', decoded.text],
    ['_webSocketMessages', wsFrames],
  ];

  const isWsUpgrade = /ChatBidirectionalStream|wsproxy-protocol/i.test(rawUrl) || Array.isArray(entry?._webSocketMessages);

  for (const key of keys) {
    const where = haystacks.filter(([, text]) => String(text ?? '').toLowerCase().includes(key.toLowerCase())).map(([name]) => name);
    if (!where.length) continue;

    const record = {
      index,
      method: request.method ?? 'GET',
      status: response.status ?? null,
      url: redactUrl(rawUrl),
      mimeType: response.content?.mimeType ?? null,
      where,
      wsUpgrade: isWsUpgrade,
      key,
      sample: excerpt(decoded.text || postText || requestHeaders, key),
      decodedNote: decoded.note,
    };
    (isWsUpgrade ? wsUpgrades : hits).push(record);
  }
});

const print = (list, title) => {
  if (!list.length) return;
  console.log(`\n${title}`);
  for (const hit of list) {
    console.log(`  #${hit.index} ${hit.method} ${hit.status ?? '-'} ${hit.url}`);
    console.log(`      mime=${hit.mimeType ?? '-'} · found in: ${[...new Set(hit.where)].join(', ')}${hit.decodedNote ? ` · ${hit.decodedNote}` : ''}`);
    if (hit.sample) console.log(`      …${hit.sample.replace(/\s+/g, ' ')}…`);
  }
};

console.log(`[phase0:mbtc] ${path.basename(file)} · ${entries.length} requests · keys: ${keys.join(', ')}`);
console.log('[phase0:mbtc] token/cookie trong output đã bị mask (***).');

// The interesting group: an HTTP request/response that carries the token.
const httpHits = hits.filter((h) => !h.wsUpgrade);
print(wsUpgrades, 'A) WebSocket upgrade (bình thường — token nằm trong URL socket):');
print(httpHits, 'B) HTTP request/response CÓ chứa key ⇒ đây là ứng viên cấp token:');

const mintCandidates = httpHits.filter((h) => h.where.some((w) => w.startsWith('response')));
const requestSide = httpHits.filter((h) => h.where.every((w) => w.startsWith('request')));

if (mintCandidates.length) {
  console.log('\n[live:mbtc] KẾT LUẬN: có response HTTP chứa key ⇒ CÓ THỂ tự mint token.');
  console.log('[live:mbtc] Bước tiếp: gửi tôi tên endpoint + method + status của mục B (đã mask) để tôi viết client mint.');
  process.exit(0);
}
if (requestSide.length) {
  console.log('\n[live:mbtc] KẾT LUẬN: key chỉ xuất hiện ở phía REQUEST (client gửi đi), không có response cấp token.');
  console.log('[live:mbtc] ⇒ không mint được; dùng `npm run live:mbtc -- --block --test`.');
  process.exit(2);
}
console.log('\n[live:mbtc] KẾT LUẬN: key CHỈ có trong URL WebSocket ⇒ không có endpoint cấp token trong HAR này.');
console.log('[live:mbtc] ⇒ dùng `npm run live:mbtc -- --block --test` để lấy token sạch.');
process.exit(2);

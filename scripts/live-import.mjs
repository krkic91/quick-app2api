#!/usr/bin/env node
/**
 * Import one browser session into the gateway from a DevTools "Copy as cURL (bash)" capture.
 *
 * Why: the WS upgrade request already carries everything the gateway needs — the fresh `mbtc`
 * (inside the URL), the complete cookie header (including `aws-ds-access-token`, whose absence makes
 * the wsproxy answer 302) and the two handshake headers. Copying three values by hand is where
 * sessions get broken; copying one request is not.
 *
 *   # 1) DevTools → Network → Preserve log → F5 → filter WS → right-click ChatBidirectionalStream
 *   #    → Copy → Copy as cURL (bash) → paste into curl.txt
 *   npm run live:import -- --curl curl.txt --account main --create
 *   npm run live:import -- --curl curl.txt --account main
 *
 * Only talks to a loopback gateway (the admin session is bootstrapped passwordless there).
 * Secrets are never printed: output is masked.
 */
import fs from 'node:fs';
import { parseCurl, readCurlFile } from '../src/quick-wire/curl-capture.mjs';
import { validateQuickWsUrl, describeQuickWsUrl } from '../src/quick-wire/ws-endpoint.mjs';

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/i;

function arg(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  const next = process.argv[idx + 1];
  return next && !next.startsWith('--') ? next : true;
}

const curlFile = arg('curl', null);
const accountId = typeof arg('account', null) === 'string' ? arg('account', null) : null;
const gateway = String(arg('gateway', process.env.QUICK_GATEWAY ?? 'http://127.0.0.1:18990')).replace(/\/$/, '');
const createIfMissing = arg('create', false) === true;
const label = typeof arg('label', null) === 'string' ? arg('label', null) : accountId;

const die = (message, extra = {}) => {
  console.error(`[live:import] ${message}`);
  for (const [k, v] of Object.entries(extra)) console.error(`             ${k}: ${v}`);
  process.exit(1);
};

if (!curlFile) {
  die('thiếu --curl <file>', {
    how: 'DevTools → Network → Preserve log → F5 → filter WS → chuột phải ChatBidirectionalStream → Copy → Copy as cURL (bash) → dán vào curl.txt',
  });
}
if (!accountId) die('thiếu --account <id>  (ví dụ: --account main --create)');
if (!LOOPBACK.test(gateway)) die(`gateway phải là loopback (nhận: ${gateway})`);

let parsed;
try {
  parsed = parseCurl(readCurlFile(fs, curlFile));
} catch (err) {
  die(`không đọc được ${curlFile}: ${err.message}`);
}
for (const warning of parsed.warnings) console.log('[live:import] cảnh báo:', warning);

if (!parsed.url) die('không tìm thấy URL trong file curl');
const checked = validateQuickWsUrl(parsed.url, { allowInsecureLoopback: true });
if (!checked.ok) die(`wsUrl không hợp lệ: ${checked.code}`, { message: checked.message });

const cookieHeader = String(parsed.headers.cookie ?? '').trim();
if (!cookieHeader) die('không tìm thấy cookie trong file curl', { hint: 'chọn đúng request ChatBidirectionalStream (status 101)' });

const described = describeQuickWsUrl(parsed.url);
console.log('[live:import] account :', accountId);
console.log('[live:import] wsUrl   :', `${described.host} · upstreamAccountId=${described.upstreamAccountId} · workingSessionId=${described.workingSessionId} · mbtc=***`);
console.log('[live:import] cookie  :', `${cookieHeader.split(';').length} cookie · có aws-ds-access-token: ${/aws-ds-access-token=/.test(cookieHeader) ? 'có' : 'KHÔNG (dễ bị 302)'}`);
console.log('[live:import] csrf    :', parsed.headers['x-amzn-csrf-token'] ? 'lấy từ cURL' : 'suy ra từ mbtc');

async function adminSession() {
  const res = await fetch(`${gateway}/admin/api/session`, { headers: { origin: gateway } }).catch(() => null);
  if (!res) die(`không kết nối được gateway ở ${gateway} — đã chạy npm start chưa?`);
  if (!res.ok) die(`admin session thất bại: HTTP ${res.status}`, { hint: 'nếu có GATEWAY_ADMIN_PASSWORD, hãy đăng nhập bằng UI trước' });
  const body = await res.json();
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  return { csrfToken: body.csrfToken, cookie };
}

const { csrfToken, cookie: adminCookie } = await adminSession();
const adminHeaders = {
  origin: gateway,
  'content-type': 'application/json',
  'x-csrf-token': csrfToken,
  ...(adminCookie ? { cookie: adminCookie } : {}),
};

async function listAccounts() {
  const res = await fetch(`${gateway}/admin/api/accounts`, { headers: { origin: gateway, ...(adminCookie ? { cookie: adminCookie } : {}) } });
  const body = await res.json().catch(() => ({}));
  return (body.accounts ?? []).map((a) => a.accountId);
}

const existing = await listAccounts();
if (!existing.includes(accountId)) {
  if (!createIfMissing) {
    die(`account "${accountId}" chưa tồn tại`, { fix: `thêm --create (hoặc tạo trong Admin UI) · đang có: ${existing.join(', ') || '(rỗng)'}` });
  }
  const res = await fetch(`${gateway}/admin/api/accounts`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ accountId, label: label ?? accountId }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) die(`tạo account thất bại: ${res.status} ${body?.error?.code ?? ''} ${body?.error?.message ?? ''}`.trim());
  console.log('[live:import] đã tạo account', accountId);
}

const res = await fetch(`${gateway}/admin/api/accounts/${encodeURIComponent(accountId)}/session`, {
  method: 'POST',
  headers: adminHeaders,
  body: JSON.stringify({
    cookieHeader,
    wsUrl: checked.href,
    ...(parsed.headers['x-amzn-csrf-token'] ? { csrfToken: parsed.headers['x-amzn-csrf-token'] } : {}),
  }),
});
const body = await res.json().catch(() => ({}));
if (!res.ok) die(`import thất bại: ${res.status} ${body?.error?.code ?? ''} ${body?.error?.message ?? ''}`.trim());

console.log('[live:import] OK      :', JSON.stringify({
  accountId: body.accountId,
  hasCookie: true,
  hasWsUrl: body.session?.hasWsUrl ?? null,
  cookieNames: body.cookieNames ?? [],
  expiresAt: body.expiresAt ?? null,
  transportMode: body.transportMode,
}));
if (body.restartRequired) {
  console.log('[live:import] LƯU Ý   : transport đang không phải quick-live ⇒ RESTART gateway (Ctrl+C rồi npm start).');
} else {
  console.log('[live:import] xong    : session có hiệu lực ngay, không cần restart.');
}
process.exit(0);

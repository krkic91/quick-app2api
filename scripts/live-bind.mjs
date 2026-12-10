#!/usr/bin/env node
/**
 * `live:bind` — import a browser session into the gateway with ZERO copy/paste (Neon review R9-A).
 *
 * Reads the *complete* cookie jar (including HttpOnly, which no userscript can see) and a fresh
 * `wsUrl` straight from Chrome via CDP, then pushes both to the gateway's admin API.
 *
 *   # One-time: a Chrome window/profile ONLY for AWS Quick, with the debug port.
 *   chrome.exe --remote-debugging-port=9222 --user-data-dir="%TEMP%\qs-cdp"
 *   # log in to quick.aws.com in that window, then:
 *
 *   npm run live:bind -- --account main --create
 *
 * Safety (Neon R9-2): the debug port must live on a **separate profile**, because any local process
 * that can reach `127.0.0.1:9222` can read every cookie in that profile. This script only talks to
 * loopback, never prints cookie values or `mbtc`, and can dry-run with `--dry-run`.
 */
import { buildCookieHeaderFromCdp, sessionCookieExpiresAt } from './lib/cdp-cookies.mjs';
import { validateQuickWsUrl, describeQuickWsUrl } from '../src/quick-wire/ws-endpoint.mjs';

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/i;

function arg(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  const next = process.argv[idx + 1];
  return next && !next.startsWith('--') ? next : true;
}

const cdpBase = String(arg('cdp', process.env.QUICK_CDP ?? 'http://127.0.0.1:9222')).replace(/\/$/, '');
const gateway = String(arg('gateway', process.env.QUICK_GATEWAY ?? 'http://127.0.0.1:18990')).replace(/\/$/, '');
const accountId = typeof arg('account', null) === 'string' ? arg('account', null) : null;
const createIfMissing = arg('create', false) === true;
const dryRun = arg('dry-run', false) === true;
const blockSocket = arg('block', false) === true;
const reload = arg('reload', true) !== false;
const timeoutMs = Number(arg('timeout', 120_000));

const die = (message, extra = {}) => {
  console.error(`[live:bind] ${message}`);
  for (const [k, v] of Object.entries(extra)) console.error(`           ${k}: ${v}`);
  process.exit(1);
};

if (!LOOPBACK.test(cdpBase)) die(`CDP phải là loopback (nhận: ${cdpBase})`);
if (!LOOPBACK.test(gateway)) die(`gateway phải là loopback (nhận: ${gateway})`);
if (!accountId) die('thiếu --account <id>', { example: 'npm run live:bind -- --account main --create' });
if (process.env.CHROME_PROFILE_IS_DAILY === '1') {
  die('từ chối: CHROME_PROFILE_IS_DAILY=1', { why: 'cổng debug trên profile hằng ngày cho phép process local đọc mọi cookie' });
}

/* ---------- CDP plumbing ---------- */

async function cdpJson(pathname) {
  const res = await fetch(`${cdpBase}${pathname}`).catch(() => null);
  if (!res?.ok) {
    throw new Error(`không kết nối được CDP ở ${cdpBase} — mở Chrome với --remote-debugging-port=9222 --user-data-dir="%TEMP%\\qs-cdp"`);
  }
  return res.json();
}

function openCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const handlers = new Set();
    const timer = setTimeout(() => reject(new Error('timeout mở CDP socket')), 10_000);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve({
        call(method, params = {}) {
          const id = (openCdp.seq = (openCdp.seq ?? 0) + 1);
          ws.send(JSON.stringify({ id, method, params }));
          return id;
        },
        on(fn) {
          handlers.add(fn);
        },
        close() {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
        },
      });
    });
    ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      for (const fn of handlers) fn(msg);
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('CDP socket lỗi (thử thêm --remote-allow-origins=* khi mở Chrome)'));
    });
  });
}

let listing;
try {
  listing = await cdpJson('/json/list');
} catch (err) {
  die(err.message);
}
const pages = (Array.isArray(listing) ? listing : []).filter(
  (t) => t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string'
);
const chosen = pages.filter((t) => /quick\.aws\.com/i.test(t.url ?? ''));
const target = (chosen[0] ?? pages[0]);
if (!target) die('không thấy tab nào trong Chrome debug — mở https://quick.aws.com rồi thử lại');
if (!/quick\.aws\.com/i.test(target.url ?? '')) {
  die('tab đang mở không phải quick.aws.com', { current: String(target.url ?? '').slice(0, 120) });
}
console.log('[live:bind] CDP      :', cdpBase, '· tab:', String(target.url).slice(0, 60));

const client = await openCdp(target.webSocketDebuggerUrl);
const pending = new Map();
let wsUrl = null;
client.on((msg) => {
  if (msg.method === 'Network.webSocketCreated') {
    const url = msg.params?.url ?? null;
    if (url && /ChatBidirectionalStream/i.test(url) && !wsUrl) wsUrl = url;
  }
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});

const call = (method, params = {}) => new Promise((resolve, reject) => {
  const id = client.call(method, params);
  pending.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
  setTimeout(() => {
    if (pending.delete(id)) reject(new Error(`${method}: timeout`));
  }, 15_000);
});

async function cookiesForQuick() {
  const result = await call('Network.getAllCookies').catch(() => call('Storage.getCookies').catch(() => null));
  const cookies = result?.cookies ?? [];
  // `sessionExpiresAt` (§25.4): the header has no attributes, so the jar is the only source.
  return {
    ...buildCookieHeaderFromCdp(cookies, { domain: 'quick.aws.com' }),
    sessionExpiresAt: sessionCookieExpiresAt(cookies, { domain: 'quick.aws.com' }),
  };
}

await call('Network.enable');
if (blockSocket) {
  // Keep the token unspent: the browser's own socket is blocked, so the URL we capture is fresh.
  await call('Network.setBlockedURLs', { urls: ['*/ChatBidirectionalStream*'] });
}
if (reload) {
  await call('Page.enable');
  await call('Page.reload', { ignoreCache: false });
}

const captured = await new Promise((resolve) => {
  const started = Date.now();
  const tick = setInterval(() => {
    if (wsUrl || Date.now() - started > timeoutMs) {
      clearInterval(tick);
      resolve(wsUrl);
    }
  }, 150);
});
await call('Network.setBlockedURLs', { urls: [] }).catch(() => {});

if (!captured) {
  client.close();
  die('không bắt được wsUrl trong thời hạn', { fix: 'mở một cuộc hội thoại mới trong tab đó rồi chạy lại' });
}

const checked = validateQuickWsUrl(captured, { allowInsecureLoopback: false });
if (!checked.ok) {
  client.close();
  die(`wsUrl không hợp lệ: ${checked.code}`, { message: checked.message });
}

const cookie = await cookiesForQuick();
client.close();

const described = describeQuickWsUrl(checked.href);
console.log('[live:bind] wsUrl    :', `${described.host} · upstreamAccountId=${described.upstreamAccountId} · workingSessionId=${described.workingSessionId} · mbtc=***`);
console.log('[live:bind] cookie   :', `${cookie.names.length} cookie · có aws-ds-access-token: ${cookie.names.includes('aws-ds-access-token') ? 'có' : 'KHÔNG (dễ bị 302)'}`);
if (!cookie.header) die('không đọc được cookie nào cho quick.aws.com', { fix: 'đăng nhập quick.aws.com trong cửa sổ Chrome debug' });
if (!cookie.names.includes('aws-ds-access-token')) {
  console.log('[live:bind] cảnh báo: thiếu aws-ds-access-token — phiên có thể bị 302. Đăng nhập lại trong cửa sổ đó.');
}

if (dryRun) {
  console.log('[live:bind] dry-run  : không gửi gì lên gateway. Bỏ --dry-run để import.');
  process.exit(0);
}

/* ---------- push to the gateway ---------- */

async function adminSession() {
  const res = await fetch(`${gateway}/admin/api/session`, { headers: { origin: gateway } }).catch(() => null);
  if (!res) die(`không kết nối được gateway ở ${gateway} — chạy npm start trước`);
  if (!res.ok) die(`admin session thất bại: HTTP ${res.status}`, { hint: 'nếu đặt GATEWAY_ADMIN_PASSWORD, hãy đăng nhập UI trước' });
  const body = await res.json();
  const adminCookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  return { csrfToken: body.csrfToken, adminCookie };
}

const { csrfToken, adminCookie } = await adminSession();
const headers = {
  origin: gateway,
  'content-type': 'application/json',
  'x-csrf-token': csrfToken,
  ...(adminCookie ? { cookie: adminCookie } : {}),
};

const accountsRes = await fetch(`${gateway}/admin/api/accounts`, { headers: { origin: gateway, ...(adminCookie ? { cookie: adminCookie } : {}) } });
const known = ((await accountsRes.json().catch(() => ({}))).accounts ?? []).map((a) => a.accountId);
if (!known.includes(accountId)) {
  if (!createIfMissing) die(`account "${accountId}" chưa tồn tại`, { fix: 'thêm --create', have: known.join(', ') || '(rỗng)' });
  const created = await fetch(`${gateway}/admin/api/accounts`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ accountId, label: accountId }),
  });
  if (!created.ok) {
    const body = await created.json().catch(() => ({}));
    die(`tạo account thất bại: ${created.status} ${body?.error?.code ?? ''}`.trim());
  }
  console.log('[live:bind] account  : đã tạo', accountId);
}

const res = await fetch(`${gateway}/admin/api/accounts/${encodeURIComponent(accountId)}/session`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    cookieHeader: cookie.header,
    wsUrl: checked.href,
    sessionExpiresAt: cookie.sessionExpiresAt ?? null,
  }),
});
const body = await res.json().catch(() => ({}));
if (!res.ok) die(`import thất bại: ${res.status} ${body?.error?.code ?? ''} ${body?.error?.message ?? ''}`.trim());

console.log('[live:bind] OK       :', JSON.stringify({
  accountId: body.accountId,
  hasWsUrl: body.session?.hasWsUrl ?? null,
  cookieNames: body.cookieNames ?? [],
  expiresAt: body.expiresAt ?? null,
  sessionExpiresAt: body.sessionExpiresAt ?? null,
  transportMode: body.transportMode,
  restartRequired: body.restartRequired ?? false,
}));
if (body.restartRequired) {
  console.log('[live:bind] LƯU Ý    : transport chưa phải quick-live ⇒ restart gateway (Ctrl+C rồi npm start).');
} else {
  console.log('[live:bind] xong     : session có hiệu lực ngay.');
}
process.exit(0);

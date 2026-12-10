#!/usr/bin/env node
/**
 * Lấy `wsUrl` (kèm `mbtc` TƯƠI, chưa bị browser tiêu thụ) qua Chrome DevTools Protocol,
 * rồi tuỳ chọn (1) đẩy thẳng vào gateway hoặc (2) test luôn 1 turn thật.
 *
 * Vì sao cần: token `mbtc` là opaque (~32 byte, không có `exp`) và trang Quick giữ socket rất lâu,
 * nên đọc `ws.url` của socket đang mở = token cũ. Copy tay từ DevTools mất 15–30s, dễ hụt TTL,
 * và không phân biệt được "token hết hạn/dùng một lần" với "WAF chặn TLS fingerprint".
 *
 * Cách dùng (Chrome mở với cổng debug, profile RIÊNG):
 *   chrome.exe --remote-debugging-port=9222 --user-data-dir="%TEMP%\qs-cdp"
 *   # đăng nhập quick.aws.com trong cửa sổ đó, rồi:
 *   npm run live:mbtc -- --block --test
 *   npm run live:mbtc -- --block --account acc-live      # đẩy wsUrl vào gateway (giữ cookie cũ)
 *
 * `--block` bật `Network.setBlockedURLs` cho socket của browser ⇒ browser KHÔNG dùng token,
 * nên token lấy được là token "sạch". Nếu socket của gateway vẫn 500 với token sạch ⇒ không phải
 * do token (khả năng cao là TLS fingerprint/WAF), xem docs/HANDOFF.md §9.
 *
 * Bảo mật (Neon review R5-A):
 *   - chỉ kết nối CDP ở loopback, mặc định `http://127.0.0.1:9222`
 *   - không in / không ghi ra file token hay cookie; chỉ in bản đã mask
 *   - đóng kết nối CDP ngay khi xong; nhắc người dùng tắt cổng debug sau khi dùng
 */
import { createQuickLiveFetch, QuickLiveCodec, redactSecrets } from '../src/quick-wire/quick-live.mjs';
import { validateQuickWsUrl } from '../src/quick-wire/ws-endpoint.mjs';

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/i;

function arg(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  const next = process.argv[idx + 1];
  return next && !next.startsWith('--') ? next : true;
}

const cdpBase = String(arg('cdp', process.env.QUICK_CDP ?? 'http://127.0.0.1:9222')).replace(/\/$/, '');
const blockSocket = arg('block', false) === true;
const runTest = arg('test', false) === true;
const accountId = typeof arg('account', null) === 'string' ? arg('account', null) : null;
const gateway = String(arg('gateway', process.env.QUICK_GATEWAY ?? 'http://127.0.0.1:18990')).replace(/\/$/, '');
const timeoutMs = Number(arg('timeout', 180_000));
const reload = arg('no-reload', false) !== true;

if (!LOOPBACK.test(cdpBase)) {
  console.error(`[live:mbtc] CDP phải là loopback (nhận: ${cdpBase}). Không kết nối CDP qua mạng.`);
  process.exit(1);
}
if (accountId && !LOOPBACK.test(gateway)) {
  console.error('[live:mbtc] gateway phải là loopback khi tự đẩy session.');
  process.exit(1);
}

const mask = (url) => redactSecrets(String(url ?? '').replace(/workingSessionId=[^&]+/gi, 'workingSessionId=***'));

async function cdpJson(pathname) {
  const res = await fetch(`${cdpBase}${pathname}`).catch(() => null);
  if (!res?.ok) {
    throw new Error(
      `Không kết nối được CDP ở ${cdpBase}. Mở Chrome với --remote-debugging-port=9222 --user-data-dir="%TEMP%\\qs-cdp" trước.`
    );
  }
  return res.json();
}

/** Mở WebSocket tới CDP target, trả về { send, on, close }. */
function openCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const listeners = new Set();
    const timer = setTimeout(() => reject(new Error('timeout mở CDP socket')), 10_000);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve({
        send(method, params = {}, id) {
          ws.send(JSON.stringify({ id, method, params }));
        },
        on(fn) {
          listeners.add(fn);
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
      for (const fn of listeners) fn(msg);
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('CDP socket lỗi (cổng debug có bật --remote-allow-origins?)'));
    });
  });
}

/** Đẩy wsUrl vào gateway: lấy admin session (loopback bootstrap) rồi POST partial update. */
async function pushToGateway(wsUrl) {
  const sessionRes = await fetch(`${gateway}/admin/api/session`, {
    headers: { origin: gateway },
  });
  if (!sessionRes.ok) throw new Error(`admin session ${sessionRes.status}`);
  const { csrfToken } = await sessionRes.json();
  const cookie = (sessionRes.headers.getSetCookie?.() ?? [])
    .map((c) => c.split(';')[0])
    .join('; ');
  const res = await fetch(`${gateway}/admin/api/accounts/${encodeURIComponent(accountId)}/session`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: gateway,
      'x-csrf-token': csrfToken,
      ...(cookie ? { cookie } : {}),
    },
    // Chỉ wsUrl: vault giữ nguyên cookie/csrf đã seal (partial update).
    body: JSON.stringify({ wsUrl }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${body?.error?.code ?? ''} ${body?.error?.message ?? ''}`.trim());
  return body;
}

/** Chạy 1 turn thật bằng chính token vừa lấy (dùng cookie hiện có của Chrome qua --cookie-file? -> env). */
async function runTurn(wsUrl) {
  const cookie = (process.env.QUICK_COOKIE ?? '').trim();
  const csrfToken = (process.env.QUICK_CSRF_TOKEN ?? '').trim() || null;
  const codec = new QuickLiveCodec();
  const fetchQuick = createQuickLiveFetch({ cookie: cookie || null, csrfToken });
  const wire = await codec.encodeChatRequest(
    { model: 'quick-standard', messages: [{ role: 'user', content: 'Reply with exactly: OK' }] },
    { credentials: { wsUrl } }
  );
  const res = await fetchQuick(wire.url, { body: wire.body });
  let text = '';
  let usage = null;
  let model = null;
  for await (const ev of codec.decodeEventStream(res.body, { idleTimeoutMs: 60_000 })) {
    if (ev.type === 'delta') text += ev.text;
    if (ev.type === 'usage') usage = ev.usage;
    if (ev.type === 'meta') model = ev.resolvedModel;
  }
  return { text, usage, model };
}

let listing;
try {
  listing = await cdpJson('/json/list');
} catch (err) {
  console.error(`[live:mbtc] ${err.message}`);
  process.exit(1);
}
const targets = (Array.isArray(listing) ? listing : []).filter(
  (t) => t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string'
);
const pages = targets.filter((t) => /quick\.aws\.com/i.test(t.url ?? ''));
const chosen = pages.length ? pages : targets;
if (!chosen.length) {
  console.error('[live:mbtc] không thấy tab nào. Mở https://quick.aws.com trong cửa sổ Chrome debug rồi thử lại.');
  process.exit(1);
}
console.log(`[live:mbtc] CDP ${cdpBase} · ${chosen.length} tab · block=${blockSocket} · test=${runTest}`);

let captured = null;
const clients = [];
const done = new Promise((resolve) => {
  const finish = (value) => resolve(value);
  setTimeout(() => finish(null), timeoutMs);

  (async () => {
    let nextId = 1;
    for (const target of chosen) {
      const client = await openCdp(target.webSocketDebuggerUrl).catch(() => null);
      if (!client) continue;
      clients.push(client);
      client.on((msg) => {
        const method = msg.method;
        if (method !== 'Network.webSocketCreated' && method !== 'Network.webSocketWillSendHandshakeRequest') return;
        const url = msg.params?.url ?? msg.params?.request?.url ?? null;
        if (!url || captured) return;
        if (!/ChatBidirectionalStream/i.test(url)) return;
        captured = url;
        finish(url);
      });
      client.send('Network.enable', {}, nextId++);
      if (blockSocket) {
        // Lấy token mà browser KHÔNG tiêu thụ nó.
        client.send('Network.setBlockedURLs', { urls: ['*/ChatBidirectionalStream*'] }, nextId++);
      }
      if (reload) client.send('Page.enable', {}, nextId++);
      if (reload) client.send('Page.reload', { ignoreCache: false }, nextId++);
    }
  })().catch((err) => {
    console.error('[live:mbtc] lỗi CDP:', err.message);
    finish(null);
  });
});

const wsUrl = await done;
if (!wsUrl) {
  for (const c of clients) c.close();
  console.error('[live:mbtc] không bắt được url nào trong thời hạn. Thử mở hội thoại mới trong tab đó.');
  process.exit(1);
}

// Gỡ block ngay để browser dùng lại bình thường.
for (const c of clients) {
  try {
    c.send('Network.setBlockedURLs', { urls: [] }, 9999);
  } catch {
    /* ignore */
  }
}

const checked = validateQuickWsUrl(wsUrl);
console.log('[live:mbtc] captured :', mask(wsUrl));
console.log('[live:mbtc] validate :', checked.ok ? `ok (account=${checked.accountId} session=${checked.sessionId})` : checked.code);

if (!checked.ok) {
  for (const c of clients) c.close();
  console.error(`[live:mbtc] wsUrl không hợp lệ: ${checked.message}`);
  process.exit(1);
}

if (accountId) {
  try {
    const body = await pushToGateway(wsUrl);
    console.log('[live:mbtc] gateway  :', JSON.stringify({
      accountId: body.accountId,
      hasWsUrl: body.session?.hasWsUrl,
      restartRequired: body.restartRequired,
      transportMode: body.transportMode,
    }));
  } catch (err) {
    console.error('[live:mbtc] đẩy vào gateway thất bại:', err.message);
  }
}

if (runTest) {
  const hasCookie = Boolean((process.env.QUICK_COOKIE ?? '').trim());
  console.log('[live:mbtc] test     :', hasCookie ? 'cookie từ env' : 'KHÔNG có cookie (env QUICK_COOKIE) — AWS có thể từ chối');
  try {
    const started = Date.now();
    const { text, usage, model } = await runTurn(wsUrl);
    console.log('[live:mbtc] result   :', JSON.stringify({
      ms: Date.now() - started,
      text: text.slice(0, 120),
      model: model ?? usage?.resolvedModelId ?? null,
      tokens: usage?.totalTokens ?? null,
    }));
    if (usage?.resolvedModelId) {
      console.log('[live:mbtc] suggested:', `QUICK_MODEL_MAP='{"${usage.resolvedModelId}":"quick-standard"}'`);
    }
    console.log(text ? '[live:mbtc] PASS — token sạch dùng được ⇒ lỗi trước đó là do token cũ.' : '[live:mbtc] FAIL — không có text.');
  } catch (err) {
    const status = /got (\d{3})/.exec(String(err.cause?.message ?? err.message ?? ''));
    console.error('[live:mbtc] FAIL    :', err.code ?? 'ERROR', redactSecrets(err.message));
    if (status) console.error('[live:mbtc] upstream:', status[1]);
    if (status?.[1] === '500') {
      console.error('[live:mbtc] ⇒ token sạch vẫn 500: KHÔNG phải do token cũ.');
      console.error('[live:mbtc] ⇒ khả năng cao do TLS/WAF fingerprint. Xem HANDOFF §9 (P3 kết luận).');
    }
  }
}

for (const c of clients) c.close();
console.log('[live:mbtc] xong. Nhớ đóng cửa sổ Chrome debug (tắt cổng 9222) sau khi dùng.');
process.exit(0);

#!/usr/bin/env node
/**
 * Live acceptance probe for AWS Quick (manual, touches the real upstream).
 *
 * Why: the offline suite can prove the protocol shape, but only a real `wsUrl` can prove the
 * session, the model id AWS actually serves, and the token counts. That is the last item on
 * docs/HANDOFF.md §10 and the input for `QUICK_MODEL_MAP`.
 *
 * Inputs (env, never argv — argv leaks into shell history):
 *   QUICK_WS_URL       wss://…/ChatBidirectionalStream?…&workingSessionId=…&mbtc=…
 *   QUICK_COOKIE       Cookie header (only needed for the quota probe + the ws handshake)
 *   QUICK_CSRF_TOKEN   x-amzn-csrf-token (optional but recommended)
 *   QUICK_TARGET / QUICK_CLIENT_VERSION   override the two guessed headers if AWS rejects them
 *
 * Output: redacted. `mbtc`, cookie values and csrf are masked; only the model id, the token
 * counts and the response text are printed.
 *
 *   npm run live:accept                              # dùng env QUICK_*
 *   npm run live:accept -- --curl curl.txt            # dán output "Copy as cURL (bash)" vào file
 *   npm run live:accept -- --prompt "Reply with OK"
 */
import fs from 'node:fs';
import { parseCurl, readCurlFile } from '../src/quick-wire/curl-capture.mjs';
import { createQuickLiveFetch, QuickLiveCodec, QuickLiveConversationApi, redactSecrets } from '../src/quick-wire/quick-live.mjs';
import { validateQuickWsUrl, describeQuickWsUrl } from '../src/quick-wire/ws-endpoint.mjs';

function argValue(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  return process.argv[idx + 1] ?? fallback;
}

const curlFile = argValue('curl', null);
const fromCurl = curlFile
  ? parseCurl(readCurlFile(fs, curlFile))
  : { url: null, headers: {}, warnings: [] };

const prompt = argValue('prompt', 'Reply with exactly: OK');
const wsUrl = ((fromCurl.url ?? process.env.QUICK_WS_URL) ?? '').trim();
const cookie = ((fromCurl.headers.cookie ?? process.env.QUICK_COOKIE) ?? '').trim();
const csrfToken = ((fromCurl.headers['x-amzn-csrf-token'] ?? process.env.QUICK_CSRF_TOKEN) ?? '').trim() || null;
const target = argValue('target', fromCurl.headers['x-amzn-target'] ?? process.env.QUICK_TARGET ?? undefined);
const clientVersion = argValue(
  'client-version',
  fromCurl.headers['x-amzn-web-client-version'] ?? process.env.QUICK_CLIENT_VERSION ?? undefined
);

function fail(message, extra = {}) {
  console.error(`[live-accept] ${message}`);
  for (const [k, v] of Object.entries(extra)) console.error(`             ${k}: ${v}`);
  process.exit(1);
}

if (curlFile) {
  console.log('[live-accept] from curl  :', curlFile, `(${Object.keys(fromCurl.headers).length} headers)`);
  for (const warning of fromCurl.warnings ?? []) console.log('[live-accept] curl warn  :', warning);
}
if (!wsUrl) {
  fail('no wsUrl', {
    fix1: 'DevTools → Network → filter WS → click ChatBidirectionalStream → right-click → Copy → Copy as cURL (bash)',
    fix2: 'npm run live:accept -- --curl curl.txt',
    fix3: 'hoặc đặt env QUICK_WS_URL (không phải URL của socket cũ — phải là request upgrade MỚI)',
  });
}

const checked = validateQuickWsUrl(wsUrl);
if (!checked.ok) fail(`wsUrl rejected (${checked.code})`, { message: checked.message });

const described = describeQuickWsUrl(wsUrl);
console.log('[live-accept] wsUrl     :', `${described.host}${described.valid ? '' : ' (invalid)'}`, `upstreamAccountId=${described.upstreamAccountId}`);
console.log('[live-accept] session   :', `workingSessionId=${described.workingSessionId}`, 'mbtc=***');
console.log('[live-accept] cookie    :', cookie ? 'provided' : 'MISSING (live turns need it)');
console.log('[live-accept] csrf      :', csrfToken ? 'provided' : 'missing (optional)');

const codec = new QuickLiveCodec();
const fetchQuick = createQuickLiveFetch({
  cookie: cookie || null,
  csrfToken,
  ...(target ? { target } : {}),
  ...(clientVersion ? { clientVersion } : {}),
});

const started = Date.now();
let res;
try {
  const wire = await codec.encodeChatRequest(
    { model: 'quick-standard', messages: [{ role: 'user', content: prompt }] },
    { credentials: { wsUrl } }
  );
  res = await fetchQuick(wire.url, { body: wire.body });
} catch (err) {
  const handshakeMatch = /got (\d{3})/.exec(String(err.cause?.message ?? err.message ?? ''));
  const status = handshakeMatch ? Number(handshakeMatch[1]) : null;
  const location = err.cause?.location ?? null;
  fail(`socket failed: ${err.code ?? 'ERROR'} (${redactSecrets(err.message)})`, {
    ...(status ? { upstreamStatus: status } : {}),
    ...(location ? { redirectTo: redactSecrets(String(location)).slice(0, 120) } : {}),
    ...(status === 302
      ? {
          likely: 'session/workingSessionId cũ hoặc thiếu cookie ⇒ wsproxy redirect về sign-in',
          fix: 'Copy as cURL từ request WS của lần load trang MỚI (Preserve log + F5) rồi chạy lại --curl',
        }
      : {}),
    ...(status === 500
      ? {
          likely: 'mbtc stale (AWS answers a generic HTML 500) OR a guessed header is wrong',
          fix1: 'lấy URL từ request upgrade MỚI: DevTools → Network → Preserve log → reload → filter WS',
          fix2: 'nhanh nhất: chuột phải request đó → Copy → Copy as cURL (bash) → npm run live:accept -- --curl curl.txt',
        }
      : {}),
    hint: err.code === 'UPSTREAM_AUTH_EXPIRED' ? 'mbtc/cookie expired — copy a FRESH wsUrl and retry' : 'see HANDOFF §6.4 / §7.6',
  });
}

console.log('[live-accept] socket    :', `HTTP ${res.status} in ${Date.now() - started}ms`);

let text = '';
const seen = [];
let usage = null;
let resolvedModel = null;
let error = null;
let incomplete = null;
let firstByteMs = null;

try {
  for await (const event of codec.decodeEventStream(res.body, { idleTimeoutMs: 60_000, maxBytes: 4 * 1024 * 1024 })) {
    if (event.type === 'delta') {
      if (firstByteMs === null) firstByteMs = Date.now() - started;
      text += event.text;
    }
    seen.push(event.type);
    if (event.type === 'usage') usage = event.usage;
    if (event.type === 'meta') resolvedModel = event.resolvedModel;
    if (event.type === 'error') error = event.error;
    if (event.type === 'incomplete') incomplete = event.reason;
  }
} catch (err) {
  fail(`stream failed: ${err.code ?? 'ERROR'} (${redactSecrets(err.message)})`);
}

console.log('[live-accept] events    :', [...new Set(seen)].join(' → ') || '(none)');
console.log('[live-accept] first byte:', firstByteMs === null ? 'n/a' : `${firstByteMs}ms`);
console.log('[live-accept] reply     :', JSON.stringify(text.slice(0, 400)));

if (resolvedModel) console.log('[live-accept] RESOLVED MODEL:', resolvedModel, '  ← put this into QUICK_MODEL_MAP');
if (usage) {
  console.log('[live-accept] usage     :', JSON.stringify(usage));
  const r = usage.resolvedModelId;
  const served = usage.servedModelId;
  if (r || served) {
    console.log('[live-accept] suggested :', `QUICK_MODEL_MAP='{"${r ?? served}":"quick-standard"}'`);
  }
}
if (error) console.log('[live-accept] upstream error:', JSON.stringify(error));
if (incomplete) console.log('[live-accept] incomplete:', incomplete);

const api = new QuickLiveConversationApi();
const health = await api.probeHealth({ accountId: 'acc_live_accept', cookieHeader: cookie, wsUrl });
console.log('[live-accept] quota     :', JSON.stringify(health));

const ok = Boolean(text) && !error;
console.log(ok ? '[live-accept] PASS — the live socket served a real turn.' : '[live-accept] FAIL — no usable text from the upstream.');
process.exit(ok ? 0 : 1);

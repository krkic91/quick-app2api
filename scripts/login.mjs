#!/usr/bin/env node
/**
 * `npm run login` — ONE command to get a fresh browser session back, whether the gateway is running
 * or not (HANDOFF §34.15, option B from the §34.9 council).
 *
 * WHY THIS EXISTS, AND WHY IT IS A DISPATCHER AND NOT ANOTHER IMPLEMENTATION
 * Two scripts already import a session (`live:bind` from a Chrome debug port, `live:import` from a
 * `Copy as cURL` capture). Both push through the **gateway admin API**, so both need the gateway to be
 * up — which is exactly what the operator may not have at 2am on a dead session. The sibling project
 * solved the same shape with a dual-mode CLI ("live gateway via HTTP, stopped gateway via the state
 * store, zero duplicated auth logic"), and both reviewers insisted on one condition: REUSE, never
 * re-implement.
 *
 * So:
 *   gateway UP   → delegate to `live:bind` / `live:import`, args passed through untouched. The running
 *                  process owns the vault, so the session takes effect immediately and no file is
 *                  written behind a live process's back.
 *   gateway DOWN → write the vault DIRECTLY, under the same `runtime.lock` the gateway uses, so a
 *                  concurrent `npm start` cannot interleave with the write. Only the cURL path is
 *                  offered: capture-from-Chrome needs the CDP plumbing that `live:bind` owns, and
 *                  duplicating it here is precisely how two copies of an auth flow drift apart.
 *
 * USAGE
 *   npm run login -- --status                          # what is expired / expiring, and whether the gateway is up
 *   npm run login -- --account main                    # gateway up: capture from the Chrome debug port
 *   npm run login -- --account main --curl curl.txt    # either mode: import a cURL capture
 *   npm run login -- --account main --create           # create the account if it does not exist
 *   npm run login -- --account main --curl curl.txt --dry-run
 *
 * Secrets are never printed: cookie values and `mbtc` stay inside the vault.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import process from 'node:process';

import { parseCurl, readCurlFile } from '../src/quick-wire/curl-capture.mjs';
import { validateQuickWsUrl, describeQuickWsUrl } from '../src/quick-wire/ws-endpoint.mjs';
import { SessionVault } from '../src/quick-wire/session-capture.mjs';
import { StateStore } from '../src/gateway/state.mjs';

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/i;
const HERE = import.meta.dirname;

function arg(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  const next = process.argv[idx + 1];
  return next && !next.startsWith('--') ? next : true;
}

const gateway = String(arg('gateway', process.env.QUICK_GATEWAY ?? 'http://127.0.0.1:18990')).replace(/\/$/, '');
const accountId = typeof arg('account', null) === 'string' ? arg('account', null) : null;
const curlFile = typeof arg('curl', null) === 'string' ? arg('curl', null) : null;
const createIfMissing = arg('create', false) === true;
const dryRun = arg('dry-run', false) === true;
const statusOnly = arg('status', false) === true;
const cdpBase = String(arg('cdp', process.env.QUICK_CDP ?? 'http://127.0.0.1:9222')).replace(/\/$/, '');

/** Same resolution the gateway uses (§1974): `GATEWAY_DATA_DIR`, else `~/.quick-app2api`. */
function resolveDataDir() {
  const configured = process.env.GATEWAY_DATA_DIR;
  if (configured === 'none') return null; // ephemeral gateway: nothing to write to
  return configured ? path.resolve(configured) : path.join(os.homedir(), '.quick-app2api');
}

const log = (...args) => console.log('[login]', ...args);
function die(message, extra = {}) {
  console.error(`[login] ${message}`);
  for (const [key, value] of Object.entries(extra)) console.error(`        ${key}: ${value}`);
  process.exit(1);
}

if (!LOOPBACK.test(gateway)) die(`gateway phải là loopback (nhận: ${gateway})`);
if (!LOOPBACK.test(cdpBase)) die(`CDP phải là loopback (nhận: ${cdpBase})`);

/* ------------------------------------------------------------ is the gateway up? ---- */

/**
 * `/health` is liveness only (0 I/O, no keeper probe), which makes it the right probe: a dead keeper
 * or an exhausted pool must not be mistaken for "gateway down" — those still accept an import.
 */
async function gatewayUp() {
  try {
    const res = await fetch(`${gateway}/health`, { signal: AbortSignal.timeout(1_000) });
    return res.ok;
  } catch {
    return false;
  }
}

const up = await gatewayUp();
log('gateway :', up ? `UP (${gateway}) — import qua API, có hiệu lực ngay` : `DOWN (${gateway}) — sẽ ghi thẳng vault`);

/* --------------------------------------------------------------- --status ---------- */

if (statusOnly) {
  const dataDir = resolveDataDir();
  if (!dataDir) die('GATEWAY_DATA_DIR=none ⇒ không có vault để đọc');
  const vault = new SessionVault({ dataDir });
  const now = Date.now();
  let entries = [];
  try {
    // `stats()` is what loads the vault (`describe()` alone reads already-loaded entries), and it is
    // the only API that lists ids — there is no `describeAll()`.
    const { accountIds } = await vault.stats();
    // `describe()` does NOT echo the id, so carry it — `entry.accountId` used to be undefined here.
    entries = accountIds.map((id) => ({ id, ...vault.describe(id) }));
  } catch (error) {
    die(`không đọc được vault ở ${dataDir}: ${error.message}`);
  }
  if (!entries.length) {
    log('không có phiên nào trong vault — dùng `npm run login -- --account <id> --curl curl.txt`.');
    process.exit(0);
  }
  const minutes = (ms) => Math.round(ms / 60_000);
  const rows = entries
    .map((entry) => {
      const expiresAt = Number(entry.sessionExpiresAt);
      const known = Number.isFinite(expiresAt) && expiresAt > 0;
      const remainingMin = known ? minutes(expiresAt - now) : null;
      return {
        account: entry.id,
        state: entry.hasWsUrl ? (entry.sessionExpired ? 'EXPIRED' : 'signed_in') : 'no session',
        // `sessionExpiresAt` is the jar-derived death of `aws-ds-access-token`; `expiresAt` is the
        // header minimum (a 30-minute nonce on a real header) and only a fallback.
        expires: known
          ? `${remainingMin <= 0 ? 'quá hạn' : `còn ${remainingMin} phút`} (${new Date(expiresAt).toISOString()})`
          : (entry.expiresAt ? `header: ${new Date(entry.expiresAt).toISOString()}` : 'không rõ (session cookie)'),
        remainingMin,
        needsLogin: entry.sessionExpired === true || !entry.hasWsUrl,
      };
    })
    .sort((a, b) => (a.remainingMin ?? Number.MAX_SAFE_INTEGER) - (b.remainingMin ?? Number.MAX_SAFE_INTEGER));
  for (const row of rows) {
    log(
      `${row.account.padEnd(22)} ${String(row.state).padEnd(14)} ${row.expires}`,
      row.needsLogin ? '← CẦN LOGIN' : '',
    );
  }
  const dead = rows.filter((row) => row.needsLogin).length;
  log(dead ? `${dead} account cần login` : 'tất cả còn dùng được');
  process.exit(0);
}

/* ------------------------------------------------------- gateway UP: delegate ---- */

/** Reuse, do not re-implement (§34.15): the push logic stays in exactly one script per capture mode. */
function runScript(script, args) {
  const child = spawn(process.execPath, [path.join(HERE, script), ...args], { stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code ?? 1));
}

if (!accountId) {
  die('thiếu --account <id>', {
    examples: 'npm run login -- --status · npm run login -- --account main --curl curl.txt',
  });
}

if (up) {
  if (dryRun) {
    log('dry-run : sẽ gọi', curlFile ? 'live:import' : 'live:bind', '(gateway đang chạy ⇒ không ghi file)');
    process.exit(0);
  }
  const passthrough = ['--account', accountId, '--gateway', gateway, ...(createIfMissing ? ['--create'] : [])];
  if (curlFile) runScript('live-import.mjs', ['--curl', curlFile, ...passthrough]);
  else runScript('live-bind.mjs', [...passthrough, '--cdp', cdpBase]);
} else {
  /* --------------------------------------------------- gateway DOWN: direct vault ---- */
  if (!curlFile) {
    die('gateway đang tắt ⇒ chỉ nhập được từ cURL', {
      how: 'DevTools → Network → Preserve log → F5 → filter WS → chuột phải ChatBidirectionalStream → Copy as cURL (bash)',
      then: 'npm run login -- --account <id> --curl curl.txt',
      why: 'chụp từ Chrome cần bộ CDP của live:bind, và một bản sao thứ hai của luồng đó là cách hai luồng lệch nhau',
    });
  }
  const dataDir = resolveDataDir();
  if (!dataDir) die('GATEWAY_DATA_DIR=none ⇒ gateway ephemeral, không có vault để ghi');

  let parsed;
  try {
    parsed = parseCurl(readCurlFile(fs, curlFile));
  } catch (error) {
    die(`không đọc được ${curlFile}: ${error.message}`);
  }
  for (const warning of parsed.warnings) log('cảnh báo:', warning);
  if (!parsed.url) die('không tìm thấy URL trong file curl');

  const checked = validateQuickWsUrl(parsed.url, { allowInsecureLoopback: true });
  if (!checked.ok) die(`wsUrl không hợp lệ: ${checked.code}`, { message: checked.message });
  const cookieHeader = String(parsed.headers.cookie ?? '').trim();
  if (!cookieHeader) die('không thấy cookie trong file curl', { hint: 'chọn đúng request ChatBidirectionalStream (status 101)' });

  const described = describeQuickWsUrl(checked.href);
  log('account :', accountId);
  log('wsUrl   :', `${described.host} · upstreamAccountId=${described.upstreamAccountId} · mbtc=***`);
  log('cookie  :', `${cookieHeader.split(';').length} cookie · aws-ds-access-token: ${/aws-ds-access-token=/.test(cookieHeader) ? 'có' : 'KHÔNG (dễ bị 302)'}`);

  if (dryRun) {
    log('dry-run : sẽ ghi vault tại', dataDir, '— không ghi gì.');
    process.exit(0);
  }

  const store = new StateStore({ dataDir, hardenWinAcl: false });
  /**
   * The lock matters: the gateway also writes `state.json`. A `npm start` racing this write is how a
   * session silently disappears. `runtime.lock` is the same file the gateway uses, so holding it means
   * "no live gateway is writing right now" — and if one IS running, `withLock` waits or reports a live
   * lock instead of corrupting the file.
   */
  let result;
  try {
    result = await store.withLock(async () => {
      // Existence is a question about the ACCOUNT catalog (`state.json`), not about the vault: an
      // account can exist with no session yet, which is the case this command is for. `--create` is
      // deliberately NOT honoured here — creating an account means ids, labels and the persisted shape,
      // i.e. `accounts.addAccount`, and re-implementing that in a shell command is how two writers of
      // the same file begin to disagree.
      const { accounts: catalog } = await store.load();
      if (!catalog?.has?.(accountId)) return { error: 'ACCOUNT_MISSING' };
      const vault = new SessionVault({ dataDir });
      const put = await vault.put(accountId, {
        cookieHeader,
        wsUrl: checked.href,
        label: accountId,
        ...(parsed.headers['x-amzn-csrf-token'] ? { csrfToken: parsed.headers['x-amzn-csrf-token'] } : {}),
      });
      return { put };
    });
  } catch (error) {
    die(`không ghi được vault: ${error.message}`, {
      hint: 'nếu gateway đang chạy, dùng đường API: dừng nó hoặc bỏ --curl để chụp từ Chrome',
    });
  }
  if (result?.error === 'ACCOUNT_MISSING') {
    die(`account "${accountId}" chưa tồn tại trong gateway`, {
      fix: 'chạy `npm start` rồi `npm run login -- --account <id> --curl <file> --create` — tạo account là việc của gateway, không phải của lệnh này',
    });
  }

  log('OK      :', 'đã ghi vào vault');
  log('lưu ý   :', 'gateway đang TẮT — chạy `npm start` để nạp phiên mới (authState tự chuyển signed_in khi vault mới hơn lỗi cũ).');
}

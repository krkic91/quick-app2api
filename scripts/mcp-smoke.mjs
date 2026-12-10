#!/usr/bin/env node
/**
 * `npm run mcp:smoke` — end-to-end check of the MCP surface, from auth to a real turn.
 *
 * Exists because "connected" in a client config is not proof: the four things that actually break
 * are (1) gateway down, (2) missing/revoked Bearer key, (3) the live AWS session expired, and
 * (4) a tool schema regression. Each has its own step and its own exit code, so this is usable as a
 * pre-flight check before pointing a client at the gateway.
 *
 *   npm run mcp:smoke                          # uses GATEWAY_API_KEY from .env / env
 *   npm run mcp:smoke -- --url http://127.0.0.1:18990 --key qk_...
 *   npm run mcp:smoke -- --no-turn             # skip the real generation (cheap, no quota)
 *   npm run mcp:smoke -- --json                # machine-readable result
 *
 * Exit codes: 0 ok · 1 gateway unreachable · 2 auth rejected · 3 tools/list mismatch
 *             4 no eligible account (session expired) · 5 real turn failed
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROTOCOL = '2025-06-18';
const REQUIRED_TOOLS = ['ask_quick', 'quick_research', 'quick_quota'];

function arg(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  const next = process.argv[idx + 1];
  return next && !next.startsWith('--') ? next : true;
}

/** Read GATEWAY_API_KEY from the repo `.env` when the process env does not have it. */
function envApiKey() {
  if (process.env.GATEWAY_API_KEY) return process.env.GATEWAY_API_KEY;
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const raw = fs.readFileSync(path.join(here, '..', '.env'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*GATEWAY_API_KEY\s*=\s*(.+)$/);
      if (m) return m[1].trim().replace(/^['"]|['"]$/g, '');
    }
  } catch {
    /* no .env */
  }
  return '';
}

/** Read the key out of the Pi MCP config, so "works in Pi" and "works here" use the same secret. */
function piConfigKey(serverName = 'quick-app') {
  try {
    const raw = fs.readFileSync(path.join(os.homedir(), '.pi', 'agent', 'mcp.json'), 'utf8');
    const entry = JSON.parse(raw)?.mcpServers?.[serverName];
    const header = String(entry?.headers?.Authorization ?? '');
    return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  } catch {
    return '';
  }
}

const baseUrl = String(arg('url', process.env.QUICK_GATEWAY_URL ?? 'http://127.0.0.1:18990')).replace(/\/$/, '');
const apiKey = String(arg('key', envApiKey() || piConfigKey() || '')).trim();
const skipTurn = arg('no-turn', false) === true;
const asJson = arg('json', false) === true;
const timeoutMs = Number(arg('timeout', 120_000));

const steps = [];
const record = (name, ok, detail = '') => {
  steps.push({ name, ok, detail });
  if (!asJson) console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? ` — ${detail}` : ''}`);
};

function fail(code, message) {
  if (asJson) {
    console.log(JSON.stringify({ ok: false, code, message, steps }, null, 2));
  } else {
    console.error(`\n[mcp:smoke] ${message}`);
  }
  process.exit(code);
}

async function rpc(body, { auth = true, timeout = 30_000 } = {}) {
  const headers = { 'content-type': 'application/json', 'mcp-protocol-version': PROTOCOL };
  if (auth && apiKey) headers.authorization = `Bearer ${apiKey}`;
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await res.text().catch(() => '');
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON error page */
  }
  return { status: res.status, text, json };
}

const toolText = (rpcResult) => rpcResult?.result?.content?.[0]?.text ?? '';

async function main() {
  if (!asJson) console.log(`[mcp:smoke] ${baseUrl} (key: ${apiKey ? `${apiKey.slice(0, 10)}…` : 'none'})\n`);

  // 1 — process liveness
  let health;
  try {
    health = await (await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(5_000) })).json();
  } catch (err) {
    record('gateway reachable', false, err.message);
    fail(1, `Gateway không chạy ở ${baseUrl} — bật bằng \`npm start\`.`);
  }
  record('gateway reachable', health?.ok === true, JSON.stringify(health));

  // 2 — auth is fail-closed: an anonymous tools/list must be 401, never 200
  const anonymous = await rpc({ jsonrpc: '2.0', id: 0, method: 'tools/list' }, { auth: false });
  if (anonymous.status !== 401) {
    record('anonymous request rejected', false, `HTTP ${anonymous.status}`);
    fail(2, `Bảo mật: /mcp trả HTTP ${anonymous.status} khi không có Bearer key (phải là 401).`);
  }
  record('anonymous request rejected', true, 'HTTP 401');

  if (!apiKey) {
    record('api key present', false, 'no key');
    fail(2, 'Thiếu API key — đặt GATEWAY_API_KEY trong .env, hoặc tạo key trong Admin → API keys, hoặc dùng --key.');
  }

  // 3 — handshake + tool inventory
  const init = await rpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'mcp-smoke', version: '1' } },
  });
  if (init.status === 401) {
    record('initialize', false, 'HTTP 401');
    fail(2, 'API key bị từ chối (401) — tạo key mới trong Admin → API keys.');
  }
  const serverInfo = init.json?.result?.serverInfo;
  record('initialize', Boolean(serverInfo), serverInfo ? `${serverInfo.name}/${serverInfo.version} · ${init.json.result.protocolVersion}` : init.text.slice(0, 120));

  const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const tools = (list.json?.result?.tools ?? []).map((t) => t.name);
  const missing = REQUIRED_TOOLS.filter((name) => !tools.includes(name));
  record('tools/list', missing.length === 0, tools.join(', ') || '(none)');
  if (missing.length > 0) fail(3, `Thiếu tool: ${missing.join(', ')}`);

  // 4 — pool state: the cheap way to see "session expired" without burning a generation
  const quota = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'quick_quota', arguments: {} } });
  let pool = null;
  try {
    pool = JSON.parse(toolText(quota.json));
  } catch {
    /* keep null */
  }
  const eligible = pool?.eligibleDefaultModelAccounts ?? 0;
  record(
    'account pool',
    Boolean(pool?.ready) && eligible > 0,
    pool ? `ready=${pool.ready} signedIn=${pool.signedInAccounts} reauth=${pool.reauthRequiredAccounts} eligible=${eligible}` : quota.text.slice(0, 120)
  );
  if (!pool?.ready || eligible === 0) {
    fail(4, 'Không có account dùng được — phiên AWS đã hết hạn. Bấm "Refresh with Chrome"/"Sign in again" trong Admin (hoặc `npm run keeper`).');
  }

  if (skipTurn) {
    if (asJson) console.log(JSON.stringify({ ok: true, skippedTurn: true, steps }, null, 2));
    else console.log('\nOK (bỏ qua turn thật vì --no-turn)');
    return;
  }

  // 5 — the only step that proves the whole chain works: MCP → gateway → WebSocket → AWS Quick
  const startedAt = Date.now();
  const answer = await rpc(
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'ask_quick', arguments: { prompt: 'Reply with the single word SMOKE-OK', model: 'quick-standard' } } },
    { timeout: timeoutMs }
  );
  const text = toolText(answer.json).trim();
  const isError = answer.json?.result?.isError === true;
  record('ask_quick real turn', !isError && /SMOKE-OK/i.test(text), `${Date.now() - startedAt}ms · ${text.slice(0, 80) || answer.text.slice(0, 120)}`);
  if (isError || !/SMOKE-OK/i.test(text)) {
    fail(5, `Turn thật thất bại. Xem Diagnostics/Requests trong Admin; lỗi hay gặp: phiên hết hạn (500/302) hoặc sai model.`);
  }

  if (asJson) console.log(JSON.stringify({ ok: true, steps }, null, 2));
  else console.log('\nALL PASS — MCP hoạt động đầu-cuối');
}

main().catch((err) => fail(5, `Lỗi không mong đợi: ${err.message}`));

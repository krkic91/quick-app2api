#!/usr/bin/env node
/**
 * `npm run keeper` — session keeper sidecar (Neon R10-B).
 *
 *   npm run keeper                       # long-running: loopback API + reactive auto-refresh
 *   npm run keeper -- --status           # ask a running keeper what it is doing
 *   npm run keeper -- --once --account main --mode login     # one headed sign-in + import
 *   npm run keeper -- --once --account main --mode refresh   # one headless refresh + import
 *
 * The gateway never spawns a browser; this process does. It needs the shared token
 * (`npm run keeper:init`) and refuses to launch Chrome unless `QUICK_KEEPER_ARMED=1`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocalEnvFile } from '../src/env-loader.mjs';
import { readKeeperConfig } from '../src/keeper/config.mjs';
import { createKeeper, createKeeperServer } from '../src/keeper/server.mjs';
import { readKeeperEndpoint, keeperStatus } from '../src/gateway/keeper-client.mjs';
import { resolveChromePath } from '../src/keeper/chrome.mjs';

function arg(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  const next = process.argv[idx + 1];
  return next && !next.startsWith('--') ? next : true;
}

// Standalone `npm run keeper` must honour `.env` too (start-all does it for the pair; this covers
// `keeper-armed`, `--once` and direct CLI runs — HANDOFF B env plumbing).
loadLocalEnvFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));

const config = readKeeperConfig(process.env);
const wantStatus = arg('status', false) === true;
const once = arg('once', false) === true;
const accountId = typeof arg('account', null) === 'string' ? arg('account', null) : null;
const mode = arg('mode', 'refresh') === 'login' ? 'login' : 'refresh';

if (!config.token) {
  console.error('[keeper] No shared token. Run `npm run keeper:init` first (writes ~/.quick-app2api/keeper.token).');
  process.exit(1);
}

if (wantStatus) {
  const endpoint = readKeeperEndpoint({ env: process.env });
  try {
    const status = await keeperStatus(endpoint);
    console.log(JSON.stringify(status, null, 2));
    process.exit(0);
  } catch (err) {
    console.error(`[keeper] ${err.code ?? 'KEEPER_UNREACHABLE'} · ${err.message}`);
    process.exit(2);
  }
}

const keeper = createKeeper({ config });

if (once) {
  if (!accountId) {
    console.error('[keeper] --once needs --account <id> (create the account in Admin first)');
    process.exit(1);
  }
  if (!config.armed) {
    console.error('[keeper] Refusing to launch a browser: set QUICK_KEEPER_ARMED=1 for this command.');
    process.exit(1);
  }
  const snapshot = await keeper.runOnce({ accountId, mode });
  console.log(JSON.stringify(snapshot, null, 2));
  process.exit(snapshot.state === 'live' ? 0 : 1);
}

const chromePath = config.chromePath || resolveChromePath({ env: process.env });
if (!chromePath) {
  console.error('[keeper] No Chrome/Edge/Brave found. Set QUICK_KEEPER_CHROME to the executable path.');
  console.error('         The HTTP API still starts so the Admin UI can show what is missing.');
}

const listenUrl = new URL(config.url);
let server;
try {
  server = createKeeperServer({
    keeper,
    token: config.token,
    host: listenUrl.hostname,
    port: Number(listenUrl.port || 18993),
  });
  const address = await server.listen();
  console.log(`[keeper] listening on http://${listenUrl.hostname}:${address.port}`);
} catch (err) {
  console.error(`[keeper] failed to start: ${err.message}`);
  process.exit(1);
}

console.log(`[keeper] gateway     : ${config.gateway}`);
console.log(`[keeper] chrome      : ${chromePath ? chromePath.split(/[\\/]/).pop() : 'NOT FOUND'}`);
console.log(`[keeper] profiles    : ${config.profileRoot} (one directory per account, ACL-hardened)`);
console.log(`[keeper] armed       : ${config.armed ? 'yes' : 'NO — set QUICK_KEEPER_ARMED=1 to allow browser launches'}`);
console.log(`[keeper] mode        : ${config.mode} (reactive = refresh after the gateway reports a dead session)`);
console.log(`[keeper] limits      : auto ${config.maxLaunchesPerHour}/h · interactive ${config.maxInteractiveLaunchesPerHour}/h · total ${config.maxTotalLaunchesPerHour}/h · per-account ${config.maxInteractivePerAccountPerHour}/${config.maxTotalPerAccountPerHour}/h`);
console.log(`[keeper] auto-relogin: ${config.autoRelogin ? 'enabled' : 'disabled'} · lead ${Math.round(config.reauthLeadMs / 60_000)}m · cap ${config.maxAutoReloginPerDay}/account/day`);
console.log('[keeper] No cookies or tokens are ever printed; failures are logged with redacted reasons.');

// Review R24-C: the pre-R24 shared profile still holds the first account's AWS SSO cookies. Leaving
// it on disk means every new account reopens already signed in as that account. Remove it once.
const legacy = await keeper.cleanupLegacyProfile().catch(() => ({ removed: false, reason: 'ERROR' }));
if (legacy.removed) {
  console.log('[keeper] removed the legacy shared Chrome profile (it signed every new account in as the first one)');
}

await keeper.startPolling();

const shutdown = async (signal) => {
  console.log(`[keeper] ${signal} — closing.`);
  keeper.stopPolling();
  await keeper.cancel({ requestedBy: 'shutdown' }).catch(() => {});
  await server.close().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

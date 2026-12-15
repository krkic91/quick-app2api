#!/usr/bin/env node
/**
 * `npm start` — one command, both processes (review R29, operator request).
 *
 * The operator runs this once after a reboot instead of two commands. There is deliberately NO
 * service, no Scheduled Task and no autostart: the pair lives and dies with this terminal, which
 * keeps "who is allowed to open a browser" in the operator's hands (HANDOFF §13.4).
 *
 * Why a sibling supervisor and not `server.mjs` spawning the keeper: the gateway must stay passive
 * (HANDOFF §12.1 / review R10-B — it never spawns Chrome). Here the gateway and the keeper are
 * PEERS: if the gateway dies the keeper is taken down with it, so a half-dead pair can never leave
 * an orphan sidecar holding the profile lock.
 *
 * Logs still land in the data dir, because that is what `truncateOversizedLogs()` in server.mjs
 * rotates and what the operator reads after a failure. Console output is kept as well so an
 * interactive run stays readable.
 *
 *   npm start                  # both
 *   npm run gateway            # gateway only (tests, MCP smoke, troubleshooting)
 *   npm run keeper:armed       # keeper only
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocalEnvFile } from '../src/env-loader.mjs';
import { readKeeperEndpoint, keeperStatus, keeperCancel } from '../src/gateway/keeper-client.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
// HANDOFF B: start-all must read `<repo>/.env` before spawning with `{...process.env}` so keeper
// overrides (QUICK_KEEPER_MAX_*) actually reach the sidecar, not just the gateway.
loadLocalEnvFile(repoRoot);
const dataDir = process.env.GATEWAY_DATA_DIR === 'none'
  ? null
  : (process.env.GATEWAY_DATA_DIR && process.env.GATEWAY_DATA_DIR.trim()) || path.join(os.homedir(), '.quick-app2api');

const children = [];
let shuttingDown = false;

/** Mirror a child stream to the console and to the data-dir log it belongs to. */
function tee(stream, logName, prefix) {
  let sink = null;
  if (dataDir) {
    try {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      sink = fs.createWriteStream(path.join(dataDir, logName), { flags: 'a' });
    } catch {
      sink = null; // a read-only data dir must not stop the run; console still works
    }
  }
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    process.stdout.write(chunk);
    if (sink) sink.write(chunk);
    void prefix;
  });
  return sink;
}

function start(name, args, { env = {}, cwd = repoRoot } = {}) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out = tee(child.stdout, `${name}.stdout.log`);
  const err = tee(child.stderr, `${name}.stderr.log`);
  child.on('exit', () => {
    out?.end();
    err?.end();
  });
  child.svcName = name;
  children.push(child);
  return child;
}

async function keeperAlreadyRunning() {
  const endpoint = readKeeperEndpoint({ env: process.env });
  if (!endpoint?.configured || !endpoint.url) return false;
  try {
    await keeperStatus(endpoint, { timeoutMs: 1500 });
    return true;
  } catch (err) {
    // 401 proves something answered on the port. Starting a second keeper would only fail with
    // EADDRINUSE, so treat it as "already there" and let keeper:armed explain the token problem.
    return err.code === 'KEEPER_UNAUTHORIZED' || err.code === 'KEEPER_IMPERSONATOR';
  }
}

/**
 * Review R32 / Neon P2-1: Windows has no real SIGTERM, so `child.kill()` is `TerminateProcess` — the
 * keeper dies instantly and the Chrome it spawned (a grandchild: keeper → chrome → renderers) is
 * orphaned, still holding `profiles/<accountId>/lockfile`. The next sign-in then fails with
 * KEEPER_PROFILE_LOCKED and nobody can see why.
 *
 * Fix: ask the keeper to stop *first* (`POST /cancel` awaits `closeChrome()`, which closes via CDP and
 * falls back to `taskkill /T`), and only kill what is still alive afterwards. Bounded so a wedged
 * keeper cannot block Ctrl+C forever.
 */
async function askKeeperToStop({ timeoutMs = 4_000 } = {}) {
  const endpoint = readKeeperEndpoint({ env: process.env });
  if (!endpoint?.configured || !endpoint.url) return { asked: false, reason: 'not-configured' };
  try {
    await keeperCancel(endpoint, { timeoutMs });
    return { asked: true, ok: true };
  } catch (err) {
    // A busy keeper answers slowly; a token mismatch or a dead one answers immediately. Either way the
    // signal path below is the backstop, so this is never fatal.
    return { asked: true, ok: false, reason: err?.code ?? err?.message ?? 'unknown' };
  }
}

let exiting = false;
function shutdown(reason, code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[start] ${reason} — stopping both processes.`);
  void finishShutdown(code);
}

async function finishShutdown(code) {
  if (exiting) return;
  exiting = true;
  // Graceful first: only the keeper can close Chrome in a way that releases the profile lock.
  const graceful = await askKeeperToStop().catch(() => ({ asked: false }));
  if (graceful.asked) {
    console.log(graceful.ok
      ? '[start] keeper asked to stop (browser closed, profile unlocked).'
      : `[start] keeper cancel failed (${graceful.reason}) — falling back to a signal.`);
  }
  for (const child of children) {
    if (!child.killed && child.exitCode === null) child.kill();
  }
  // Give the children a moment to unwind, then leave. Without this an unresponsive child would
  // keep the terminal alive and the operator would Ctrl+C into a second shutdown.
  setTimeout(() => process.exit(code), 2500).unref();
}

const gateway = start('gateway', [path.join(repoRoot, 'src', 'server.mjs')]);

if (await keeperAlreadyRunning()) {
  console.log('[start] keeper already listening — leaving it alone (run `npm run keeper:armed` to arm it).');
} else {
  // QUICK_KEEPER_ARMED=1 is injected for the child only: the operator asked for the armed sidecar by
  // running `npm start`, and this does not leak the permission into their shell (review R28-B).
  start('keeper', [path.join(here, 'keeper.mjs')], { env: { QUICK_KEEPER_ARMED: '1' } });
}

gateway.on('exit', (code, signal) => {
  if (shuttingDown) return;
  // The gateway is the reason this command exists; if it dies the pair is useless, and leaving the
  // keeper behind would hold the Chrome profile lock against the next run.
  shutdown(`gateway exited (${signal ? `signal ${signal}` : `code ${code}`})`, code ?? 1);
});

for (const child of children) {
  if (child.svcName === 'gateway') continue;
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    // The keeper is recoverable on its own: live turns keep working without it. Say so loudly
    // instead of taking the gateway down (that would turn a refresh problem into an outage).
    console.error(`[start] keeper exited (${signal ? `signal ${signal}` : `code ${code}`}) —`
      + ' gateway is still serving; restart the keeper with `npm run keeper:armed` when convenient.');
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

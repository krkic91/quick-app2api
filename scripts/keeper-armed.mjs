#!/usr/bin/env node
/**
 * `npm run keeper:armed` — start the session keeper with a browser launch *permitted*, in one
 * command that works in every shell.
 *
 * Why this exists (review R28-B): every hint in the docs, the README and the Admin UI used to spell
 * the permission as `QUICK_KEEPER_ARMED=1 npm run keeper`. That is POSIX shell syntax; on PowerShell
 * (the default shell on Windows, where this project is developed) it fails with
 * "The term 'QUICK_KEEPER_ARMED=1' is not recognized", so the sidecar never started and the UI then
 * reported "Sidecar keeper không chạy". The instruction itself was the trap.
 *
 * Behaviour:
 *   - keeper already listening  → arm the running sidecar for 15 minutes (no restart, keeps its state)
 *                                and print its status.
 *   - keeper not listening      → set `QUICK_KEEPER_ARMED=1` for THIS child process only and run the
 *                                normal keeper entry point (foreground, same logs/behaviour as
 *                                `npm run keeper`). The permission is not exported to your shell.
 *
 * Extra args are forwarded to `scripts/keeper.mjs`, so
 * `npm run keeper:armed -- --status` and `npm run keeper:armed -- --once --account main --mode login`
 * both work.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readKeeperEndpoint, keeperStatus, keeperArm, keeperCancel } from '../src/gateway/keeper-client.mjs';
import { MAX_RUNTIME_ARM_MS } from '../src/keeper/state.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, 'keeper.mjs');
const forwarded = process.argv.slice(2);

const fmtUntil = (ms) => (ms ? new Date(ms).toISOString() : '(no expiry reported)');

async function tryStatus() {
  const endpoint = readKeeperEndpoint({ env: process.env });
  if (!endpoint?.configured || !endpoint.url) return { endpoint, reachable: false, reason: 'not configured' };
  try {
    const status = await keeperStatus(endpoint, { timeoutMs: 3000 });
    return { endpoint, reachable: true, status };
  } catch (err) {
    // Only the keeper's OWN 401 envelope means "up, token mismatch". A bare 401 on the port is some
    // other process squatting there, and starting a second keeper would fail on EADDRINUSE — so in
    // that case report it and stop rather than pretending to know what holds the port.
    if (err.code === 'KEEPER_UNAUTHORIZED') {
      return { endpoint, reachable: true, unauthorized: true, error: err };
    }
    if (err.code === 'KEEPER_IMPERSONATOR') {
      return { endpoint, reachable: true, foreignService: true, error: err };
    }
    return { endpoint, reachable: false, reason: err.code ?? 'KEEPER_UNREACHABLE' };
  }
}

const probe = await tryStatus();

if (probe.foreignService) {
  console.error('[keeper:armed] Something is listening on the keeper port but it is NOT the keeper');
  console.error('              (it answered 401 without the keeper error envelope).');
  console.error('              Find and stop that process first:');
  console.error('                netstat -ano | findstr :18993');
  console.error('              or point the keeper elsewhere: QUICK_KEEPER_URL=http://127.0.0.1:18994');
  process.exit(6);
}

if (probe.unauthorized) {
  console.error('[keeper:armed] The keeper is running but rejected the shared token.');
  console.error('              Rotate it, then restart BOTH sides (they read the same keeper.token):');
  console.error('                npm run keeper:init -- --force');
  process.exit(3);
}

if (probe.reachable) {
  // Already up: arm it. Restarting would throw away its polling state for no benefit.
  try {
    const armed = await keeperArm(probe.endpoint, { ttlMs: MAX_RUNTIME_ARM_MS });
    if (armed?.runtimeArmAllowed === false) {
      console.error('[keeper:armed] Runtime arming is disabled on this host (QUICK_KEEPER_DISALLOW_RUNTIME_ARM=1).');
      console.error('              Restart the keeper with QUICK_KEEPER_ARMED=1 instead.');
      process.exit(4);
    }
    console.log('[keeper:armed] Keeper already running — armed without restarting it.');
    console.log(`              armed until : ${fmtUntil(armed?.armedUntil)}`);
    console.log(`              state       : ${armed?.state ?? 'unknown'}`);
    // The /arm response is a state snapshot without the availability probes; take those from the
    // status call that got us here (undefined must not be reported as 'NOT FOUND').
    const chromeOk = probe.status?.chromeAvailable ?? armed?.chromeAvailable;
    console.log(`              chrome      : ${chromeOk === undefined ? '(unknown)' : chromeOk ? 'available' : 'NOT FOUND'}`);
    console.log(`              profile lock: ${probe.status?.profileLocked ? 'LOCKED (close the other Chrome)' : 'free'}`);
    console.log('');
    console.log('Next: Admin → Accounts → + Add account → "Sign in & auto-import with Chrome".');
    process.exit(0);
  } catch (err) {
    // TOCTOU: the keeper can die between the status probe and this call. Fall through to the
    // cold-start path instead of failing with a confusing ECONNREFUSED (review helper note).
    if (err.code === 'KEEPER_UNREACHABLE') {
      console.error('[keeper:armed] Keeper stopped between the probe and the arm call — starting it instead.');
    } else {
      console.error(`[keeper:armed] Could not arm the running keeper: ${err.code ?? 'ERROR'} · ${err.message}`);
      process.exit(5);
    }
  }
}

// Not running: start it exactly like `npm run keeper`, but with the permission set for this child.
console.log('[keeper:armed] Keeper is not listening — starting it with QUICK_KEEPER_ARMED=1.');
console.log(`              arm window  : ${Math.round(MAX_RUNTIME_ARM_MS / 60_000)} minutes from boot`);
console.log('              (the permission applies to this process only, not to your shell)');
console.log('              Ctrl+C asks the keeper to cancel its run + close Chrome. If the wrapper is');
console.log('              still alive afterwards (npm.cmd swallows signals on Windows), run it directly:');
console.log('                node scripts/keeper-armed.mjs');
console.log('');

const child = spawn(process.execPath, [entry, ...forwarded], {
  stdio: 'inherit',
  env: { ...process.env, QUICK_KEEPER_ARMED: '1' },
  windowsHide: false,
});

child.on('exit', (code, signal) => {
  if (signal) {
    console.error(`[keeper:armed] Keeper stopped by ${signal}.`);
    process.exit(1);
  }
  process.exit(code ?? 0);
});

/**
 * Windows has no real SIGTERM — Node maps it to TerminateProcess, which kills the keeper mid-harvest
 * and leaves a Chrome holding the profile lock. `POST /cancel` is the keeper's own graceful path (it
 * stops polling, cancels the run and closes Chrome), so ask for that first and only then fall back to
 * a signal (review R28-A follow-up).
 */
let closing = false;
async function shutdown(reason) {
  if (closing) return;
  closing = true;
  const endpoint = readKeeperEndpoint({ env: process.env });
  if (endpoint?.configured && endpoint.url) {
    try {
      await keeperCancel(endpoint, { timeoutMs: 5000 });
      console.log(`[keeper:armed] ${reason} — keeper asked to cancel its run and shut down gracefully.`);
    } catch {
      /* keeper already gone, or the token no longer matches: fall through to the signal */
    }
  }
  // `kill()` without a signal is SIGTERM on POSIX and TerminateProcess on Windows; there is no
  // gentler option left at this point.
  if (!child.killed) child.kill();
}

process.on('SIGINT', () => { void shutdown('SIGINT'); });
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('SIGHUP', () => { void shutdown('SIGHUP'); });

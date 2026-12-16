import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createKeeperState, KeeperConflict, SEED_TICKET_TTL_MS } from '../../src/keeper/state.mjs';
import { readKeeperConfig } from '../../src/keeper/config.mjs';
import { loadLocalEnvFile } from '../../src/env-loader.mjs';

function clock(start = 1_000_000) {
  let value = start;
  return {
    now: () => value,
    advance: (ms) => {
      value += ms;
      return value;
    },
  };
}

const base = (t, overrides = {}) => createKeeperState({
  now: t.now,
  armed: true,
  cooldownMs: 0,
  maxLaunchesPerHour: 10,
  maxInteractiveLaunchesPerHour: 10,
  maxTotalLaunchesPerHour: 30,
  maxInteractivePerAccountPerHour: 10,
  maxTotalPerAccountPerHour: 20,
  ...overrides,
});

test('HANDOFF B: auto and interactive budgets are independent and every rejection carries retryAfterMs', () => {
  const t = clock();
  const state = base(t, { maxLaunchesPerHour: 2, maxInteractiveLaunchesPerHour: 3 });

  for (let i = 0; i < 2; i += 1) {
    state.begin({ accountId: `auto-${i}`, mode: 'refresh' });
    state.succeed({ accountId: `auto-${i}`, cookieNames: ['a'], hasWsUrl: true });
  }
  const autoDenied = state.canLaunch({ budget: 'auto', accountId: 'auto-x' });
  assert.equal(autoDenied.code, 'KEEPER_RATE_LIMITED');
  assert.equal(autoDenied.budget, 'auto');
  assert.ok(autoDenied.retryAfterMs > 0, 'retryAfterMs is published');
  assert.match(autoDenied.message, /try again in \d+ min/);

  // A full auto budget must not block operator sign-ins.
  assert.equal(state.canLaunch({ manual: true, accountId: 'manual-1', budget: 'interactive' }).ok, true);
  for (let i = 0; i < 3; i += 1) {
    state.begin({ accountId: `user-${i}`, mode: 'login', budget: 'interactive' });
    state.succeed({ accountId: `user-${i}`, cookieNames: ['a'], hasWsUrl: true });
  }
  const interactiveDenied = state.canLaunch({ manual: true, accountId: 'user-x', budget: 'interactive' });
  assert.equal(interactiveDenied.code, 'KEEPER_RATE_LIMITED');
  assert.equal(interactiveDenied.budget, 'interactive');
  assert.equal(interactiveDenied.used, 3);
  assert.equal(interactiveDenied.limit, 3);
  assert.ok(interactiveDenied.retryAfterMs > 0);
  assert.equal(state.snapshot().autoLaunchesLastHour, 2);
  assert.equal(state.snapshot().interactiveLaunchesLastHour, 3);
  assert.equal(state.snapshot().launchesLastHour, 5);
});

test('HANDOFF B: the global ceiling blocks both budgets while the per-account cap stops one account', () => {
  const t = clock();
  const globalState = base(t, { maxLaunchesPerHour: 10, maxInteractiveLaunchesPerHour: 10, maxTotalLaunchesPerHour: 3 });
  globalState.begin({ accountId: 'a1', mode: 'refresh', budget: 'auto' });
  globalState.succeed({ accountId: 'a1' });
  globalState.begin({ accountId: 'a2', mode: 'refresh', budget: 'auto' });
  globalState.succeed({ accountId: 'a2' });
  globalState.begin({ accountId: 'u1', mode: 'login', budget: 'interactive' });
  globalState.succeed({ accountId: 'u1' });

  const autoDenied = globalState.canLaunch({ budget: 'auto', accountId: 'a3' });
  assert.equal(autoDenied.code, 'KEEPER_RATE_LIMITED');
  assert.equal(autoDenied.budget, 'total');
  assert.equal(autoDenied.used, 3);
  const manualDenied = globalState.canLaunch({ manual: true, budget: 'interactive', accountId: 'u2' });
  assert.equal(manualDenied.code, 'KEEPER_RATE_LIMITED');
  assert.equal(manualDenied.budget, 'total');

  const t2 = clock();
  const accountState = base(t2, { maxInteractivePerAccountPerHour: 2 });
  accountState.begin({ accountId: 'acc-a', mode: 'login', budget: 'interactive' });
  accountState.succeed({ accountId: 'acc-a' });
  accountState.begin({ accountId: 'acc-a', mode: 'login', budget: 'interactive' });
  accountState.succeed({ accountId: 'acc-a' });
  const sameAccount = accountState.canLaunch({ manual: true, accountId: 'acc-a', budget: 'interactive' });
  assert.equal(sameAccount.code, 'KEEPER_RATE_LIMITED');
  assert.equal(sameAccount.budget, 'account-interactive');
  assert.equal(sameAccount.used, 2);
  assert.equal(accountState.canLaunch({ manual: true, accountId: 'acc-b', budget: 'interactive' }).ok, true,
    'another account still has its own per-account budget');
});

test('HANDOFF B: seed reserves its harvest slot, and the single-use ticket cannot be stranded', () => {
  const t = clock();
  const state = base(t, { maxInteractivePerAccountPerHour: 2 });

  // Seed needs room for BOTH the seed and its follow-up harvest.
  state.begin({ accountId: 'acc-a', mode: 'seed' });
  assert.equal(state.snapshot().state, 'waiting_login');
  assert.equal(state.snapshot().interactiveLaunchesLastHour, 1);

  state.fail({ code: 'KEEPER_SEED_READY', reason: 'LOGIN_WINDOW_CLOSED' });
  state.markSeedReady('acc-a');
  assert.equal(state.hasSeedTicket('acc-a'), true);
  assert.equal(state.snapshot().reservedInteractive, 1);
  assert.equal(state.canLaunch({ manual: true, accountId: 'acc-a', budget: 'interactive', ticket: true }).ok, true);

  state.begin({ accountId: 'acc-a', mode: 'refresh', budget: 'interactive', ticket: true });
  assert.equal(state.hasSeedTicket('acc-a'), false, 'ticket is single-use');
  state.succeed({ accountId: 'acc-a', cookieNames: ['aws-ds-access-token'], hasWsUrl: true });
  assert.equal(state.snapshot().interactiveLaunchesLastHour, 2);
  assert.equal(state.snapshot().reservedInteractive, 0);

  // Seed + harvest now consume both per-account slots.
  const third = state.canLaunch({ manual: true, accountId: 'acc-a', budget: 'interactive' });
  assert.equal(third.code, 'KEEPER_RATE_LIMITED');
  assert.equal(third.budget, 'account-interactive');
  assert.equal(state.canLaunch({ manual: true, accountId: 'acc-b', budget: 'interactive' }).ok, true);

  // A seed is refused when only one slot remains (its harvest would be stranded).
  const t2 = clock();
  const tight = base(t2, { maxInteractiveLaunchesPerHour: 2 });
  tight.begin({ accountId: 'other', mode: 'login', budget: 'interactive' });
  tight.succeed({ accountId: 'other' });
  assert.throws(
    () => tight.begin({ accountId: 'acc-s', mode: 'seed' }),
    (err) => err instanceof KeeperConflict && err.code === 'KEEPER_RATE_LIMITED' && err.retryAfterMs > 0,
  );
});

test('HANDOFF B: an unconsumed seed ticket expires after its TTL and stops reserving capacity', () => {
  const t = clock();
  const state = base(t, { maxInteractivePerAccountPerHour: 2 });
  state.begin({ accountId: 'acc-a', mode: 'seed' });
  state.fail({ code: 'KEEPER_SEED_READY' });
  state.markSeedReady('acc-a', { ttlMs: 1_000 });
  assert.equal(state.hasSeedTicket('acc-a'), true);
  t.advance(1_001);
  assert.equal(state.hasSeedTicket('acc-a'), false);
  assert.equal(state.snapshot().reservedInteractive, 0);
  // With the reservation gone the ticket path is no longer special; normal capacity decides.
  assert.equal(
    state.canLaunch({ manual: true, accountId: 'acc-a', budget: 'interactive', ticket: true }).ok,
    true,
    'one interactive slot still exists (seed only used one of two)',
  );
});

test('HANDOFF B: retryAfterMs is computed from the oldest entry in the binding bucket', () => {
  const t = clock(1_000_000_000);
  const state = base(t, { maxInteractiveLaunchesPerHour: 2 });
  state.begin({ accountId: 'u1', mode: 'login', budget: 'interactive' });
  state.succeed({ accountId: 'u1' });
  t.advance(10 * 60_000);
  state.begin({ accountId: 'u2', mode: 'login', budget: 'interactive' });
  state.succeed({ accountId: 'u2' });
  t.advance(5 * 60_000); // 15 minutes after the first launch, 5 after the second
  const denied = state.canLaunch({ manual: true, accountId: 'u3', budget: 'interactive' });
  assert.equal(denied.code, 'KEEPER_RATE_LIMITED');
  assert.equal(denied.retryAfterMs, 45 * 60_000, 'oldest launch frees the slot after 45 more minutes');
  assert.ok(denied.retryAfterMs <= 60 * 60_000 && denied.retryAfterMs >= 1_000, 'clamped');
  t.advance(45 * 60_000);
  assert.equal(state.canLaunch({ manual: true, accountId: 'u3', budget: 'interactive' }).ok, true);
});

test('HANDOFF B: loadLocalEnvFile loads .env without overriding process.env, and keeper config reads the new vars', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-env-loader-'));
  try {
    await fs.writeFile(path.join(dir, '.env'), [
      '# comment',
      'QUICK_KEEPER_MAX_LAUNCHES=5',
      'QUICK_KEEPER_MAX_INTERACTIVE_LAUNCHES=9',
      'QUICK_KEEPER_MAX_TOTAL_LAUNCHES=4',
      'QUICK_KEEPER_MAX_INTERACTIVE_PER_ACCOUNT=2',
      'QUICK_KEEPER_MAX_PER_ACCOUNT=3',
      'QUOTED=\'a b\'',
      '',
    ].join('\n'));
    const env = { QUOTED: 'from-shell' };
    loadLocalEnvFile(dir, { env });
    assert.equal(env.QUICK_KEEPER_MAX_LAUNCHES, '5');
    assert.equal(env.QUICK_KEEPER_MAX_INTERACTIVE_LAUNCHES, '9');
    assert.equal(env.QUICK_KEEPER_MAX_TOTAL_LAUNCHES, '4');
    assert.equal(env.QUOTED, 'from-shell', 'process.env must win over .env');

    const config = readKeeperConfig({ ...env, QUICK_KEEPER_TOKEN: 'x'.repeat(32) });
    assert.equal(config.maxLaunchesPerHour, 5);
    assert.equal(config.maxInteractiveLaunchesPerHour, 9);
    assert.equal(config.maxTotalLaunchesPerHour, 4, 'the global ceiling may bind earlier than a sub-budget');
    assert.equal(config.maxInteractivePerAccountPerHour, 2);
    assert.equal(config.maxTotalPerAccountPerHour, 3);
    assert.equal(config.autoRelogin, true, 'auto re-login defaults ON when reactive');
    assert.equal(config.reauthLeadMs, 30 * 60_000);
    assert.equal(config.maxAutoReloginPerDay, 3);
    const custom = readKeeperConfig({
      QUICK_KEEPER_TOKEN: 'x'.repeat(32),
      QUICK_KEEPER_AUTO_RELOGIN: '0',
      QUICK_KEEPER_REAUTH_LEAD_MS: '600000',
      QUICK_KEEPER_AUTO_RELOGIN_DAILY_CAP: '5',
    });
    assert.equal(custom.autoRelogin, false);
    assert.equal(custom.reauthLeadMs, 600_000);
    assert.equal(custom.maxAutoReloginPerDay, 5);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('HANDOFF B: keeper state constants and defaults line up with the documented limits', () => {
  const t = clock();
  const defaults = createKeeperState({ now: t.now, armed: true });
  assert.deepEqual(defaults.snapshot().limits, {
    autoPerHour: 10,
    interactivePerHour: 16,
    totalPerHour: 24,
    interactivePerAccountPerHour: 4,
    totalPerAccountPerHour: 6,
    autoReloginPerDay: 3,
  });
  assert.equal(SEED_TICKET_TTL_MS, 5 * 60_000);
});

test('HANDOFF B: invalid state limits fall back instead of yielding infinite/NaN capacity', () => {
  const t = clock();
  const state = createKeeperState({
    now: t.now,
    armed: true,
    maxLaunchesPerHour: 0,
    maxInteractiveLaunchesPerHour: Number.NaN,
    maxTotalLaunchesPerHour: -5,
    maxInteractivePerAccountPerHour: 0,
    maxTotalPerAccountPerHour: 0,
  });
  assert.deepEqual(state.snapshot().limits, {
    autoPerHour: 10,
    interactivePerHour: 16,
    totalPerHour: 24,
    interactivePerAccountPerHour: 4,
    totalPerAccountPerHour: 6,
    autoReloginPerDay: 3,
  });
  assert.equal(state.canLaunch({ manual: true, accountId: 'acc', budget: 'interactive' }).ok, true);
});

test('HANDOFF B7: autoRelogin daily cap, needs_login bypass, and snapshot counters', () => {
  const t = clock();
  const state = base(t, { maxAutoReloginPerDay: 2 });
  state.fail({ code: 'KEEPER_SIGNED_OUT', idp: true });
  assert.equal(state.canLaunch({ budget: 'auto', accountId: 'acc-a', autoRelogin: false }).code, 'KEEPER_NEEDS_LOGIN');
  assert.equal(state.canLaunch({ budget: 'auto', accountId: 'acc-a', autoRelogin: true }).ok, true,
    'one failed account must not starve auto re-login for the others');

  for (let i = 0; i < 2; i += 1) {
    state.begin({ accountId: 'acc-a', mode: 'cdp-clean', budget: 'auto', autoRelogin: true });
    state.succeed({ accountId: 'acc-a', cookieNames: ['aws-ds-access-token'], hasWsUrl: true });
  }
  const dailyDenied = state.canLaunch({ accountId: 'acc-a', budget: 'auto', autoRelogin: true });
  assert.equal(dailyDenied.code, 'KEEPER_RATE_LIMITED');
  assert.equal(dailyDenied.budget, 'auto-relogin-daily');
  assert.equal(dailyDenied.used, 2);
  assert.equal(dailyDenied.limit, 2);
  assert.ok(dailyDenied.retryAfterMs > 0 && dailyDenied.retryAfterMs <= 24 * 60 * 60 * 1000);
  assert.equal(state.canLaunch({ accountId: 'acc-b', budget: 'auto', autoRelogin: true }).ok, true,
    'the daily cap is per account');
  assert.deepEqual(state.snapshot().autoRelogin.attemptsByAccount, { 'acc-a': 2 });
  assert.equal(state.snapshot().limits.autoReloginPerDay, 2);

  t.advance(24 * 60 * 60 * 1000 + 1);
  assert.equal(state.canLaunch({ accountId: 'acc-a', budget: 'auto', autoRelogin: true }).ok, true,
    'after 24h the per-account daily window is empty again');
});

test('HANDOFF B7: an hourly rejection never charges the per-account daily autoRelogin counter', () => {
  const t = clock();
  const state = base(t, { maxLaunchesPerHour: 1, maxAutoReloginPerDay: 3 });
  state.begin({ accountId: 'acc-a', mode: 'cdp-clean', budget: 'auto', autoRelogin: true });
  state.succeed({ accountId: 'acc-a' });
  assert.throws(
    () => state.begin({ accountId: 'acc-a', mode: 'cdp-clean', budget: 'auto', autoRelogin: true }),
    (err) => err.code === 'KEEPER_RATE_LIMITED' && err.budget === 'auto',
  );
  assert.deepEqual(state.snapshot().autoRelogin.attemptsByAccount, { 'acc-a': 1 },
    'rejected launch must not be recorded in the daily counter');
});

test('HANDOFF B: keeper requestRefresh charges interactive, direct runOnce(default) charges auto', async () => {
  const { createKeeper } = await import('../../src/keeper/server.mjs');
  const config = {
    url: 'http://127.0.0.1:0',
    gateway: 'http://127.0.0.1:1',
    token: 't'.repeat(32),
    tokenSource: 'test',
    profileRoot: path.join(os.tmpdir(), 'quick-keeper-budget-profile'),
    legacyProfileDir: null,
    chromePath: '/fake/chrome',
    armed: true,
    disallowRuntimeArm: false,
    allowCdpLogin: false,
    allowCdpFreshLogin: false,
    mode: 'reactive',
    pollMs: 20_000,
    loginTimeoutMs: 1_000,
    harvestTimeoutMs: 1_000,
    maxLaunchesPerHour: 10,
    maxInteractiveLaunchesPerHour: 16,
    maxTotalLaunchesPerHour: 24,
    maxInteractivePerAccountPerHour: 4,
    maxTotalPerAccountPerHour: 6,
    cooldownMs: 0,
  };
  const keeper = createKeeper({
    config,
    deps: {
      log: () => {},
      platform: 'linux',
      launchChrome: async () => {
        throw Object.assign(new Error('stub launch failed'), { code: 'STUB_LAUNCH_FAILED' });
      },
      closeChrome: async () => ({ closed: true, forced: false }),
    },
  });

  keeper.requestRefresh({ accountId: 'acc-manual', mode: 'refresh' });
  await new Promise((resolve) => setTimeout(resolve, 25));
  const afterManual = keeper.status();
  assert.equal(afterManual.interactiveLaunchesLastHour, 1, 'operator/HTTP /refresh is interactive');
  assert.equal(afterManual.autoLaunchesLastHour, 0);

  await keeper.runOnce({ accountId: 'acc-auto', mode: 'refresh' });
  const afterAuto = keeper.status();
  assert.equal(afterAuto.autoLaunchesLastHour, 1, 'direct runOnce (poller path) is automatic');
  assert.equal(afterAuto.interactiveLaunchesLastHour, 1);
});

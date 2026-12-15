import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeeperState, KeeperConflict, KEEPER_STATES } from '../../src/keeper/state.mjs';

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

test('keeper state: refuses to launch unless armed, and never two browsers at once', () => {
  const t = clock();
  const state = createKeeperState({ now: t.now, armed: false });
  assert.equal(state.snapshot().state, 'unconfigured');
  assert.deepEqual(
    { code: state.canLaunch().code, ok: state.canLaunch().ok },
    { code: 'KEEPER_NOT_ARMED', ok: false }
  );

  assert.equal(state.arm().state, 'stale');
  assert.equal(state.canLaunch().ok, true);
  state.begin({ accountId: 'acc-1', mode: 'refresh' });
  assert.equal(state.snapshot().state, 'refreshing');
  assert.equal(state.canLaunch({ manual: true }).code, 'KEEPER_BUSY');
  assert.throws(() => state.begin({ accountId: 'acc-2', mode: 'refresh' }), KeeperConflict);
});

test('keeper state: cooldown + auto hourly ceiling protect AWS from a reload loop (review R10-C)', () => {
  const t = clock();
  const state = createKeeperState({ now: t.now, armed: true, cooldownMs: 60_000, maxLaunchesPerHour: 3 });

  state.begin({ accountId: 'acc-1', mode: 'refresh' });
  state.succeed({ accountId: 'acc-1', cookieNames: ['a'], hasWsUrl: true });
  assert.equal(state.canLaunch().code, 'KEEPER_COOLDOWN');
  assert.equal(state.canLaunch({ manual: true }).ok, true, 'an operator click still wins');

  // Spend the rest of the AUTO hourly budget (the first launch already counted).
  for (let i = 0; i < 2; i += 1) {
    t.advance(61_000);
    state.begin({ accountId: 'acc-1', mode: 'refresh' });
    state.succeed({ accountId: 'acc-1', cookieNames: ['a'], hasWsUrl: true });
  }
  t.advance(61_000);
  assert.equal(state.canLaunch().code, 'KEEPER_RATE_LIMITED');
  // HANDOFF B: manual/interactive sign-ins have their own hourly budget; a full auto loop must not
  // block the operator (and vice versa the auto budget must not be spendable by clicking a button).
  assert.equal(state.canLaunch({ manual: true }).ok, true, 'auto ceiling does not block interactive launches');
  assert.equal(state.snapshot().autoLaunchesLastHour, 3);
  assert.equal(state.snapshot().interactiveLaunchesLastHour, 0);
  // An hour later the budget is back.
  t.advance(60 * 60 * 1000);
  assert.equal(state.canLaunch().ok, true);
});

test('keeper state: transient failures back off 30s → 2m → 10m and park in stale', () => {
  const t = clock();
  const state = createKeeperState({ now: t.now, armed: true });

  state.begin({ accountId: 'acc-1', mode: 'refresh' });
  let snapshot = state.fail({ code: 'KEEPER_WS_URL_TIMEOUT', reason: 'NO_SOCKET_AFTER_RELOAD' });
  assert.equal(snapshot.state, 'stale');
  assert.equal(snapshot.nextAttemptAt, t.now() + 30_000);
  assert.equal(state.canLaunch().code, 'KEEPER_BACKOFF');

  t.advance(30_001);
  state.begin({ accountId: 'acc-1', mode: 'refresh' });
  snapshot = state.fail({ code: 'KEEPER_WS_URL_TIMEOUT' });
  assert.equal(snapshot.nextAttemptAt, t.now() + 120_000);

  t.advance(120_001);
  state.begin({ accountId: 'acc-1', mode: 'refresh' });
  snapshot = state.fail({ code: 'KEEPER_WS_URL_TIMEOUT' });
  assert.equal(snapshot.nextAttemptAt, t.now() + 600_000);
  assert.equal(snapshot.consecutiveFailures, 3);
  // A success clears the backoff and records metadata only (no cookie values).
  t.advance(600_001);
  state.begin({ accountId: 'acc-1', mode: 'refresh' });
  snapshot = state.succeed({ accountId: 'acc-1', cookieNames: ['sessionid', 'aws-ds-access-token'], hasWsUrl: true });
  assert.equal(snapshot.state, 'live');
  assert.equal(snapshot.nextAttemptAt, null);
  assert.equal(snapshot.consecutiveFailures, 0);
  assert.deepEqual(snapshot.lastSession, {
    accountId: 'acc-1',
    cookieCount: 2,
    cookieNames: ['aws-ds-access-token', 'sessionid'],
    hasWsUrl: true,
    capturedAt: t.now(),
  });
});

test('keeper state: an AWS sign-in redirect stops automation until a human acts', () => {
  const t = clock();
  const state = createKeeperState({ now: t.now, armed: true });
  state.begin({ accountId: 'acc-1', mode: 'refresh' });
  const snapshot = state.fail({ code: 'KEEPER_SIGNED_OUT', reason: 'AWS_SIGNIN_REDIRECT', idp: true });
  assert.equal(snapshot.state, 'needs_login');
  assert.equal(snapshot.nextAttemptAt, null, 'no automatic retry against AWS Signin');
  assert.equal(state.canLaunch().code, 'KEEPER_NEEDS_LOGIN');
  // The operator clicking "Re-authenticate" is allowed (manual) — that opens a headed window.
  assert.equal(state.canLaunch({ manual: true }).ok, true);
  t.advance(10 * 60_000);
  assert.equal(state.canLaunch().code, 'KEEPER_NEEDS_LOGIN', 'time does not heal an expired SSO session');
});

test('keeper state: cancel returns to a non-busy state and clears the retry gate', () => {
  const t = clock();
  const state = createKeeperState({ now: t.now, armed: true });
  state.begin({ accountId: 'acc-1', mode: 'login' });
  assert.equal(state.snapshot().state, 'waiting_login');
  const snapshot = state.cancel({ reason: 'CANCELLED_BY_OPERATOR' });
  assert.equal(snapshot.state, 'stale');
  assert.equal(snapshot.busy, false);
  assert.equal(snapshot.nextAttemptAt, null);
  assert.deepEqual(KEEPER_STATES.includes(snapshot.state), true);
});

test('keeper state: an unknown mode is rejected at construction', () => {
  assert.throws(() => createKeeperState({ mode: 'proactive' }), TypeError);
  assert.throws(() => createKeeperState().setMode('nightly'), TypeError);
});

test('keeper state: runtime arm is bounded, expiring, and survives without env arming (R11-B)', () => {
  const t = clock();
  const state = createKeeperState({ now: t.now, armed: false });
  assert.equal(state.canLaunch().code, 'KEEPER_NOT_ARMED');

  const armed = state.arm({ ttlMs: 15 * 60_000 });
  assert.equal(armed.armed, true);
  assert.equal(armed.armedUntil, t.now() + 15 * 60_000);
  assert.equal(state.canLaunch().ok, true);

  // Expiry is automatic: no restart, no extra bookkeeping.
  t.advance(15 * 60_000 + 1);
  assert.equal(state.snapshot().armed, false);
  assert.equal(state.canLaunch().code, 'KEEPER_NOT_ARMED');

  // A silly TTL is clamped into [60s, 15m].
  const short = state.arm({ ttlMs: 1 });
  assert.equal(short.armedUntil, t.now() + 60_000);
  const long = state.arm({ ttlMs: 10 * 60 * 60_000 });
  assert.equal(long.armedUntil, t.now() + 15 * 60_000);

  // Disarm is explicit and immediate.
  state.disarm();
  assert.equal(state.snapshot().armed, false);
  assert.equal(state.canLaunch().code, 'KEEPER_NOT_ARMED');
});

test('keeper state: env arming stays independent from the runtime window', () => {
  const t = clock();
  const state = createKeeperState({ now: t.now, armed: true });
  assert.equal(state.snapshot().armed, true);
  state.disarm();
  assert.equal(state.snapshot().armed, false, 'disarm also drops the env flag for this process');
  const armed = state.arm({ ttlMs: 60_000 });
  assert.equal(armed.armed, true);
  t.advance(61_000);
  assert.equal(state.snapshot().armed, false);
});

test('keeper state: a manual retry clears the backoff gate instead of bouncing (R12-2)', () => {
  const t = clock();
  const state = createKeeperState({ now: t.now, armed: true });
  state.begin({ accountId: 'acc-1', mode: 'login' });
  state.fail({ code: 'KEEPER_LOGIN_TIMEOUT', reason: 'LOGIN_TIMEOUT' });
  assert.equal(state.canLaunch().code, 'KEEPER_BACKOFF');
  // The sidecar's requestRefresh() calls clearBackoff() for manual runs; the gate must then be open
  // without waiting out the 30s window.
  state.clearBackoff();
  // The manual path (the Retry button) must be open immediately…
  assert.equal(state.canLaunch({ manual: true }).ok, true);
  // …while the automatic path still honours the 60s cooldown after the failed launch, which is
  // what protects AWS from a retry loop (review R12-2: bypass backoff, never the cooldown/cap).
  assert.equal(state.canLaunch().code, 'KEEPER_COOLDOWN');
  state.begin({ accountId: 'acc-1', mode: 'login' });
  assert.equal(state.snapshot().state, 'waiting_login');
});

test('keeper state: an arm window expiring mid-run does not kill the run (R21-C)', () => {
  const t = clock();
  const state = createKeeperState({ now: t.now, armed: false });
  state.arm({ ttlMs: 60_000 });
  state.begin({ accountId: 'acc-1', mode: 'login' });
  assert.equal(state.snapshot().state, 'waiting_login');

  // 10 minutes pass while the operator is on the MFA page: the arm is long gone.
  t.advance(10 * 60_000);
  assert.equal(state.snapshot().armed, false, 'the window really expired');
  // The run itself is unaffected: still busy, no forced cancel, no state change.
  assert.equal(state.snapshot().busy, true);
  assert.equal(state.snapshot().state, 'waiting_login');
  // And a *new* launch is refused: the window is gone AND a browser is already in flight, so the
  // first check that fails is "not armed" — either way there is no second browser (R21-C).
  const refused = state.canLaunch({ manual: true });
  assert.equal(refused.ok, false);
  assert.ok(['KEEPER_NOT_ARMED', 'KEEPER_BUSY'].includes(refused.code), refused.code);
  state.succeed({ accountId: 'acc-1', cookieNames: ['sessionid'], hasWsUrl: true });
  assert.equal(state.snapshot().state, 'live');
});

/**
 * Neon R31: a `seed` run is an interactive sign-in without a debug socket, so it must report
 * `waiting_login` (a human is looking at a Chrome window) and never `refreshing` (nobody is).
 */
test('keeper state: seed is an interactive run, so it waits for the human (R31)', async () => {
  const { createKeeperState } = await import('../../src/keeper/state.mjs');
  const now = () => 1_000_000;
  const state = createKeeperState({ now, armed: true, mode: 'reactive', cooldownMs: 0, maxLaunchesPerHour: 10 });

  const snapshot = state.begin({ accountId: 'acc-1', mode: 'seed' });
  assert.equal(snapshot.state, 'waiting_login');
  assert.equal(snapshot.reason, 'WAITING_FOR_HUMAN');
  assert.equal(snapshot.busy, true);
  assert.equal(snapshot.activeMode, 'seed');

  // The background `refresh` path must stay distinguishable from an interactive run.
  state.cancel({ reason: 'TEST_RESET' });
  const refresh = state.begin({ accountId: 'acc-2', mode: 'refresh' });
  assert.equal(refresh.state, 'refreshing');
  assert.equal(refresh.reason, 'REFRESHING');
});

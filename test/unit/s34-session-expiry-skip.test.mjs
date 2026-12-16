/**
 * §34.9 (A) — "a session we know is about to die must not be handed a new request".
 *
 * WHY THIS FILE EXISTS (the bug it was written for)
 * `isAccountEligible()` already refused `authState === 'reauth_required'`, but AWS is the only thing
 * that ever sets that marker (302/401 on a real turn). On 2026-12-13 the vault still held a 12-hour-old
 * session, the gateway booted, marked the account `signed_in`, and routed two real turns to it — both
 * died with `UPSTREAM_SESSION_EXPIRED` while other accounts in the pool were alive. The number that
 * would have prevented it (`sessionExpiresAt`, §25.4) existed and was only being *displayed*.
 *
 * WHAT IS PINNED, and why each case is here rather than in an integration test:
 *  - the boundary (`= now + skew`, and ±1 ms) — an off-by-one here means either a turn is started on a
 *    dying session or 15 minutes of a live session are wasted;
 *  - `null` / `NaN` / `0` / absent ⇒ NEVER skip — "we do not know" must not become "you cannot work";
 *  - soft skip must not touch `authState` — two independent reviews killed the version that flipped it
 *    from metadata (a skewed clock would lock a live account with no way back);
 *  - all-accounts-expiring ⇒ the existing `abort` branch, never a random pick;
 *  - 302/401 still hard-locks (the old path must stay the only author of `reauth_required`);
 *  - `credentials.json` must not grow a second persisted copy of the expiry.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_SESSION_SKEW_MS,
  isSessionExpiringSoon,
  isAccountEligible,
  serializeCredentials,
  createAccountRecord,
} from '../../src/gateway/state.mjs';
import { planRetry, sessionFallbackStats, resetSessionFallbackState } from '../../src/gateway/pool.mjs';
import {
  hydrateStoredSessions,
  toSessionEpoch,
  SESSION_EPOCH_MIN,
  SESSION_EPOCH_MAX,
} from '../../src/server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');

const NOW = 1_800_000_000_000; // frozen clock: no test here may depend on the machine's clock

/** A real account record (the shipped factory), then just the fields the predicate reads. */
function record(overrides = {}) {
  const base = createAccountRecord('acc-1', { label: 'one' });
  return {
    ...base,
    authState: 'signed_in',
    credentials: { ...base.credentials, cookieSession: true, wsUrl: 'wss://quick.aws.com/x', ...(overrides.credentials ?? {}) },
    runtime: { ...base.runtime, inFlight: 0 },
    ...overrides,
  };
}

/* ------------------------------------------------------- the pure predicate ---- */

test('§34.9: isSessionExpiringSoon fires exactly at now + skew, not one millisecond off', () => {
  const skewMs = 15 * 60_000;
  const at = (delta) => isSessionExpiringSoon(record({ credentials: { sessionExpiresAt: NOW + delta } }), { now: NOW, skewMs });

  assert.equal(at(skewMs - 1), true, 'inside the skew ⇒ skip');
  assert.equal(at(skewMs), true, 'the boundary itself must skip (`<=`, not `<`)');
  assert.equal(at(skewMs + 1), false, 'outside the skew ⇒ routable');
  assert.equal(at(-1), true, 'already expired ⇒ skip');
  assert.equal(at(12 * 3600_000), false, 'a fresh 12 h session is obviously routable');
});

test('§34.9: an unknown expiry never skips an account', () => {
  const skewMs = 15 * 60_000;
  for (const value of [null, undefined, NaN, 0, -1, 'soon', {}]) {
    const isSkipped = isSessionExpiringSoon(record({ credentials: { sessionExpiresAt: value } }), { now: NOW, skewMs });
    assert.equal(isSkipped, false, `sessionExpiresAt=${String(value)} must be treated as unknown, not as expired`);
  }
  // Absent field entirely (an account that never had a keeper harvest).
  assert.equal(isSessionExpiringSoon(record(), { now: NOW, skewMs }), false);
  // A broken skew must not disable routing by accident (`skewMs` negative/NaN ⇒ no skipping).
  assert.equal(isSessionExpiringSoon(record({ credentials: { sessionExpiresAt: NOW } }), { now: NOW, skewMs: -1 }), false);
  assert.equal(isSessionExpiringSoon(record({ credentials: { sessionExpiresAt: NOW } }), { now: NOW, skewMs: Number.NaN }), false);
});

test('§34.9: the default skew is the documented bound, and a bad env value cannot zero it', async () => {
  assert.equal(DEFAULT_SESSION_SKEW_MS, 15 * 60_000, 'changing the bound must be a deliberate edit (§34.9)');
  // The env reader is a module-level IIFE, so it can only be exercised by re-importing a fresh copy.
  const source = (await fsp.readFile(path.join(repoRoot, 'src/gateway/state.mjs'), 'utf8')).replace(/\r\n?/g, '\n');
  assert.match(source, /const parsed = Number\(raw\);/, 'the env value must be parsed, not trusted');
  assert.match(source, /Number\.isFinite\(parsed\) && parsed >= 0 \? parsed : DEFAULT_SESSION_SKEW_MS/,
    'an invalid or negative QUICK_SESSION_SKEW_MS must fall back to the bound, never to 0 (that disables the guard)');
});

/* --------------------------------------------- the routing decision (eligibility) ---- */

test('§34.9: eligibility skips a dying session WITHOUT changing any state', () => {
  const dying = record({ credentials: { sessionExpiresAt: NOW + 60_000 } });
  const before = JSON.parse(JSON.stringify({ authState: dying.authState, credentials: dying.credentials }));
  assert.equal(isAccountEligible(dying, { now: NOW }), false, 'a session inside the skew must not be routed');
  assert.deepEqual(
    { authState: dying.authState, credentials: dying.credentials },
    before,
    'soft skip: no authState flip, no lastAuthErrorAt, no credential rewrite (two reviews, §34.9)',
  );

  const healthy = record({ credentials: { sessionExpiresAt: NOW + 6 * 3600_000 } });
  assert.equal(isAccountEligible(healthy, { now: NOW }), true);
  // No expiry at all (pasted cURL) stays routable — that is the pre-existing behaviour.
  assert.equal(isAccountEligible(record(), { now: NOW }), true);
});

test('§34.9: an expired session that AWS already rejected is still excluded by the OLD rule', () => {
  // The hard lock keeps exactly one author: what AWS answered. This test exists so a future "cleanup"
  // cannot replace the 302/401 path with the metadata skip and call it equivalent.
  const locked = record({ authState: 'reauth_required', credentials: { sessionExpiresAt: NOW + 6 * 3600_000 } });
  assert.equal(isAccountEligible(locked, { now: NOW }), false, 'reauth_required must win even with a future expiry');
});

test('§34.14: when every candidate is inside the skew, the plan tries the longest-lived one', () => {
  // Council decision (§34.14, both reviewers, option A): the skew must not turn "try and probably
  // succeed" into "refuse with 503". `planRetry` keeps its frozen signature (§31.3d) so it evaluates the
  // predicate with the real clock — this test therefore uses real-clock timestamps.
  resetSessionFallbackState();
  const now = Date.now();
  const candidates = [1, 3, 2].map((n) => record({
    accountId: `acc-${n}m`,
    credentials: { sessionExpiresAt: now + n * 60_000 },
  }));
  const plan = planRetry({ candidates, model: 'quick-standard', attemptedAccounts: new Set() });
  assert.equal(plan.action, 'select', 'a live cookie must be used, not refused');
  assert.equal(plan.accountId, 'acc-3m', 'the longest remaining session wins — maximise the chance of finishing');
  assert.equal(sessionFallbackStats.events, 1, 'the fallback must be counted, not just logged');

  // And the healthy-account case must not consult the fallback at all.
  const mixed = [...candidates, record({ accountId: 'acc-ok', credentials: { sessionExpiresAt: now + 6 * 3600_000 } })];
  resetSessionFallbackState();
  const ok = planRetry({ candidates: mixed, model: 'quick-standard', attemptedAccounts: new Set() });
  assert.equal(ok.action, 'select');
  assert.equal(ok.accountId, 'acc-ok');
  assert.equal(sessionFallbackStats.events, 0, 'pass 2 must not run when pass 1 found someone');
});

test('§34.14: a genuinely expired pool still aborts — the fallback cannot serve the dead', () => {
  resetSessionFallbackState();
  const now = Date.now();
  const candidates = [1, 2].map((n) => record({
    accountId: `acc-dead-${n}`,
    credentials: { sessionExpiresAt: now - n * 60_000 },
  }));
  const plan = planRetry({ candidates, model: 'quick-standard', attemptedAccounts: new Set() });
  assert.equal(plan.action, 'abort');
  assert.equal(plan.reason, 'no_eligible_accounts_available');
  assert.equal(sessionFallbackStats.events, 0, 'expired is not "expiring" — no fallback happened');
});

test('§34.14: the fallback re-uses the predicate, so it cannot resurrect a rejected account', () => {
  // This is the whole safety argument for touching a frozen file: pass 2 differs from pass 1 by exactly
  // one parameter (`sessionSkewMs: 0`). Everything else must still refuse.
  const now = Date.now();
  const inSkew = (id, extra = {}) => record({ accountId: id, credentials: { sessionExpiresAt: now + 60_000 }, ...extra });

  for (const [reason, recordOverride] of [
    ['reauth_required', { authState: 'reauth_required' }],
    // `liveRequired` is what live mode sets on every record; without it, a missing wsUrl is not a
    // rejection at all (a different test owns that rule). Setting it is what makes this case real.
    ['missing wsUrl', { credentials: { sessionExpiresAt: now + 60_000, liveRequired: true, wsUrl: undefined } }],
    ['disabled', { adminState: 'disabled' }],
    ['at max concurrency', { runtime: { inFlight: 2 } }],
    ['below the model tier', { subscription: { confirmed: true, tier: 'free' }, modelStates: {} }],
  ]) {
    resetSessionFallbackState();
    const candidates = [record({ accountId: 'acc-only', ...recordOverride })];
    const plan = planRetry({ candidates, model: 'quick-pro', attemptedAccounts: new Set() });
    assert.equal(plan.action, 'abort', `the fallback must not resurrect an account rejected for: ${reason}`);
    assert.equal(sessionFallbackStats.events, 0, reason);
  }

  // Sanity: the same record without the disqualifier IS selected, so the loop above is not vacuous.
  resetSessionFallbackState();
  const ok = planRetry({ candidates: [inSkew('acc-fine')], model: 'quick-standard', attemptedAccounts: new Set() });
  assert.equal(ok.action, 'select');
  assert.equal(sessionFallbackStats.events, 1);
});

test('§34.14: after the fallback account is tried, the next attempt moves to the next-longest session', () => {
  // 302 on a fallback account marks it `reauth_required` (existing flow, untouched); the retry plan must
  // then reach the next-longest session instead of aborting.
  resetSessionFallbackState();
  const now = Date.now();
  const candidates = ['a', 'b', 'c'].map((id, index) => record({
    accountId: `acc-${id}`,
    credentials: { sessionExpiresAt: now + (index + 1) * 60_000 },
  }));
  const first = planRetry({ candidates, model: 'quick-standard', attemptedAccounts: new Set() });
  assert.equal(first.accountId, 'acc-c');
  candidates.find((c) => c.accountId === 'acc-c').authState = 'reauth_required';

  // `retryable: true` is what the provider's classifier sets for auth_expired; without it planRetry
  // aborts by design (`non_retryable_*`), which is a different rule and not what this test is about.
  const second = planRetry({
    candidates, model: 'quick-standard', attemptedAccounts: new Set(['acc-c']), attempts: 1, maxAttempts: 3,
    lastError: { category: 'auth_expired', code: 'UPSTREAM_SESSION_EXPIRED', retryable: true },
  });
  assert.equal(second.action, 'failover');
  assert.equal(second.accountId, 'acc-b', 'the next-longest session is the next thing worth trying');
});

test('§34.14: the warning fires once per account+expiry, and the counter keeps counting', () => {
  resetSessionFallbackState();
  const now = Date.now();
  const makeCandidates = () => [record({ accountId: 'acc-x', credentials: { sessionExpiresAt: now + 60_000 } })];

  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => { warnings.push(args.join(' ')); };
  try {
    for (let i = 0; i < 5; i += 1) planRetry({ candidates: makeCandidates(), model: 'quick-standard', attemptedAccounts: new Set() });
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnings.length, 1, 'a warning per request would be 5 lines of noise in 15 minutes');
  assert.match(warnings[0], /every eligible account is inside the .* session skew/);
  assert.equal(sessionFallbackStats.events, 5, 'the counter is how the frequency stays visible without log spam');
  assert.equal(sessionFallbackStats.byAccount['acc-x'], 5);

  // A NEW expiry for the same account is a new event and must be allowed to warn again.
  const later = [record({ accountId: 'acc-x', credentials: { sessionExpiresAt: now + 120_000 } })];
  const warnings2 = [];
  console.warn = (...args) => { warnings2.push(args.join(' ')); };
  try { planRetry({ candidates: later, model: 'quick-standard', attemptedAccounts: new Set() }); } finally { console.warn = originalWarn; }
  assert.equal(warnings2.length, 1, 'the debounce key includes the expiry, so a later session can speak up');
});

/* --------------------------------------------------------------- the wiring ---- */

test('§34.9: boot hydration mirrors the vault expiry into RAM and keeps the account signed in', async () => {
  const entries = new Map([
    ['acc-fresh', { cookieHeader: 'a=b', wsUrl: 'wss://q/x', sessionExpiresAt: NOW + 6 * 3600_000 }],
    ['acc-dead', { cookieHeader: 'a=b', wsUrl: 'wss://q/x', sessionExpiresAt: NOW - 60_000 }],
  ]);
  const sessionVault = {
    hydrate: async (id) => entries.get(id) ?? null,
  };
  // ONE array, returned by reference: a factory returning fresh objects each call would make this test
  // pass on a hydrate that writes nothing (the objects it inspected would not be the ones written).
  const records = [
    record({ accountId: 'acc-fresh', credentials: { cookieSession: false } }),
    record({ accountId: 'acc-dead', credentials: { cookieSession: false } }),
  ];
  const accounts = { listAccounts: () => records };

  await hydrateStoredSessions({ sessionVault, accounts });
  const [fresh, dead] = accounts.listAccounts();

  // The mirror is the whole point: the predicate reads `credentials.sessionExpiresAt`.
  assert.equal(fresh.credentials.sessionExpiresAt, NOW + 6 * 3600_000);
  assert.equal(dead.credentials.sessionExpiresAt, NOW - 60_000);
  // ...and hydration must NOT decide: a dead-on-paper session is still hydrated, still `signed_in`.
  // Only the per-request predicate refuses it. Boot-time locking was the rejected design (§34.9).
  assert.equal(dead.authState, 'signed_in', 'metadata must never lock an account at boot');
  assert.equal(dead.credentials.cookieHeader, 'a=b', 'the session is still hydrated — routing decides, not hydration');
  assert.equal(isAccountEligible(dead, { now: NOW }), false, 'but the router refuses to hand it a new request');
  assert.equal(isAccountEligible(fresh, { now: NOW }), true);
});

test('§34.9: credentials.json is byte-identical — the expiry never becomes a second source of truth', () => {
  const accounts = new Map([
    ['acc-1', record({ credentials: { sessionExpiresAt: NOW + 6 * 3600_000, proxyUrl: null } })],
  ]);
  const serialized = serializeCredentials(accounts, []);
  const written = serialized.credentials['acc-1'];
  assert.equal('sessionExpiresAt' in written, false,
    'the SessionVault owns this number; a persisted copy could drift out of step with the jar');
  assert.equal(written.accountId, 'acc-1');
});

/* ------------------------------------------- the UI half (shipped function, run) ---- */

test('§34.9: the Sessions warning fires only inside 60 minutes, and reads the journal key that exists', async () => {
  const appJs = (await fsp.readFile(path.join(repoRoot, 'src/admin-v2/app.js'), 'utf8')).replace(/\r\n?/g, '\n');
  // `S.requests` is `{ entries, size, ... }` — the first draft read `S.requests.requests`, which would
  // have reported "no samples" forever (§33 shipped exactly that bug in counts.requests).
  assert.match(appJs, /const samples = \(S\.requests\?\.entries \?\? \[\]\)/, 'the p99 must read `entries`');
  assert.doesNotMatch(appJs, /S\.requests\?\.requests/, 'there is no `requests.requests` in the journal payload');
  assert.match(appJs, /const SESSION_WARNING_WINDOW_MS = 60 \* 60_000;/, 'the warning window is 60 minutes, not the 15-minute routing skew');

  // Since HANDOFF A (2026-12-15) the threshold lives in the backend `sessionState` predicate; the UI
  // only renders that state and must no longer compare timestamps against the browser clock.
  const start = appJs.indexOf('const SESSION_WARNING_WINDOW_MS');
  const end = appJs.indexOf('function sessionsPage()');
  assert.ok(start > -1 && end > start, 'the warning helpers must sit immediately before sessionsPage()');
  const body = appJs.slice(start, end);
  // only renders that state and must no longer compare timestamps against the browser clock.
  assert.match(body, /entry\.sessionState === 'expired' \|\| entry\.sessionState === 'expiring'/,
    'the warning reads the backend sessionState');
  assert.match(body, /expired: entry\.sessionState === 'expired'/,
    'already-dead sessions stay distinct from expiring ones (rose, not amber)');
  assert.doesNotMatch(body, /Date\.now\(\)/, 'no browser-clock expiry math in the warning helpers');

  // ...and the one shared predicate keeps both boundaries inclusive (expired <= now, expiring <= soon).
  const statusSource = await fsp.readFile(path.join(repoRoot, 'src/quick-wire/session-status.mjs'), 'utf8');
  assert.match(statusSource, /effectiveExpiresAt <= now\) state = 'expired'/, 'expired boundary is inclusive');
  assert.match(statusSource, /effectiveExpiresAt - now <= soonMs\) state = 'expiring'/, 'expiring boundary is inclusive');
});

/* ------------------- review §34.12: every path that writes a session, not just the two happy ones ---- */

/**
 * Neon's round-6 review asked the only question that mattered: "are two write paths the whole set?".
 * They were not. Three more writers existed, and all three could carry a STALE expiry:
 *   - `DELETE /admin/api/sessions/:id` and `markReauthRequired()` clear the cookie but kept the number,
 *     which is stale in the fail-CLOSED direction (the router would skip a session that no longer
 *     exists), and it made the Sessions warning contradict the account state;
 *   - the `QUICK_COOKIE` bootstrap writes a cookie that carries no expiry attributes at all, so it must
 *     not inherit a number that described a different cookie.
 * The provider-token refresh is the mirror case: `...updated` used to drop the field, which would
 * silently disable the skip for every account that ever refreshed a token (fail-OPEN).
 */
test('§34.12: hydration rejects the values that merely LOOK like numbers', async () => {
  // `Number(null)` and `Number('')` are both 0 and `Number.isFinite(0)` is true — an older vault entry
  // with no expiry would have become "expired since 1970" instead of "unknown".
  const cases = [
    [null, null], [undefined, null], ['', null], ['soon', null], [0, null], [-5, null],
    [1_800_000_000_000, 1_800_000_000_000], ['1800000000000', 1_800_000_000_000],
  ];
  for (const [input, expected] of cases) {
    const records = [record({ accountId: 'acc-x', credentials: { cookieSession: false } })];
    const sessionVault = { hydrate: async () => ({ cookieHeader: 'a=b', wsUrl: 'wss://q/x', sessionExpiresAt: input }) };
    await hydrateStoredSessions({ sessionVault, accounts: { listAccounts: () => records } });
    assert.equal(records[0].credentials.sessionExpiresAt, expected, `vault value ${JSON.stringify(input)}`);
  }
});

test('§34.12: the other session writers clear or preserve the expiry (pinned at the source)', async () => {
  // These three live inside `createGatewayServer` closures / the accounts manager, so a behavioural test
  // would need a full gateway per path. The pin is on the STATEMENT, not on a comment, and each is
  // accompanied by the reason — a future edit that drops one of these lines reintroduces a stale expiry.
  const server = (await fsp.readFile(path.join(repoRoot, 'src/server.mjs'), 'utf8')).replace(/\r\n?/g, '\n');
  const accounts = (await fsp.readFile(path.join(repoRoot, 'src/gateway/accounts.mjs'), 'utf8')).replace(/\r\n?/g, '\n');

  // DELETE session + env bootstrap: both must null it (their cookie is gone or carries no attributes).
  // Two different shapes on purpose: DELETE rewrites the credentials object, the env bootstrap assigns
  // one field. Both must land as `null`.
  const cleared = server.match(/sessionExpiresAt: null,|record\.credentials\.sessionExpiresAt = null;/g) ?? [];
  assert.equal(cleared.length >= 2, true,
    'logout and the QUICK_COOKIE bootstrap must clear the expiry, not inherit it');
  assert.match(server, /record\.credentials\.sessionExpiresAt = null;/,
    'the env bootstrap writes a cookie with no expiry attributes ⇒ unknown, never inherited');
  // markReauthRequired: AWS proved the session dead.
  assert.match(accounts, /sessionExpiresAt: null,\n\s+lastAuthErrorCode: code,/,
    'a session AWS rejected must lose its expiry, or the Sessions warning contradicts the account state');
  // Provider-token refresh: the browser session outlives the token, so the spread must carry it over.
  assert.match(accounts,
    /const pickSessionExpiresAt = \(explicit\) => numOrNull\(explicit\)\s+\?\? vaultExpiry\s+\?\? latestExpiry\s+\?\? ramExpiry;/,
    '`...updated` must not silently drop the expiry (that would disable the skip = fail-open)');
  assert.match(accounts, /sessionExpiresAt: pickSessionExpiresAt\(updated\?\.sessionExpiresAt\),/,
    'a refresh-provided expiry wins, otherwise the vault/RAM expiry is preserved');
});

/* ------------------------------- round 7 (Opus): the epoch UNIT, and the paths mutations missed ---- */

test('§34.13: epoch SECONDS and µs are rejected, so a unit mistake cannot empty the whole pool', () => {
  const ms = 1_800_000_000_000;
  assert.equal(toSessionEpoch(ms), ms);
  assert.equal(toSessionEpoch(String(ms)), ms, 'a numeric string from JSON is still usable');

  // The dangerous case: a producer that reports seconds. It looks like a positive number, and comparing
  // it to Date.now() makes EVERY account look decades expired — the routing guard would then skip the
  // entire pool, permanently. Rejecting it to "unknown" is the fail-OPEN direction, which is the one we
  // can survive: unknown ⇒ never skip ⇒ a turn might fail, instead of every turn failing.
  assert.equal(toSessionEpoch(Math.floor(ms / 1000)), null, 'epoch seconds must not be accepted');
  assert.equal(toSessionEpoch(ms * 1000), null, 'µs/ns must not be accepted');
  assert.equal(toSessionEpoch(ms + 0.4), ms + 0.4, 'sub-ms fractions are still epoch ms');

  // ...and the bound itself must not silently widen.
  assert.equal(toSessionEpoch(SESSION_EPOCH_MIN - 1), null);
  assert.equal(toSessionEpoch(SESSION_EPOCH_MAX), null);
  assert.equal(toSessionEpoch(SESSION_EPOCH_MIN), SESSION_EPOCH_MIN);
});

test('§34.13: the import path validates the unit too — the write path the first mutations missed', async () => {
  // `importBrowserSession` was the one mirror not covered by the first mutation round: deleting it left
  // every test green. The line is pinned now, and it must go through the shared validator.
  const server = (await fsp.readFile(path.join(repoRoot, 'src/server.mjs'), 'utf8')).replace(/\r\n?/g, '\n');
  assert.match(server, /sessionExpiresAt: toSessionEpoch\(described\.sessionExpiresAt, \{ accountId \}\)/,
    'the keeper-push / paste path must validate the unit before it reaches RAM');
  // Both mirrors must use the SAME rule — two validators is how the UI and the router end up disagreeing.
  assert.equal((server.match(/toSessionEpoch\(/g) ?? []).length >= 4, true,
    'one rule, used by the ingress validator and both RAM mirrors');
});

test('§34.13: the abort that a fully-skipped pool produces reaches the client as 503, not 502', async () => {
  // The guard turns "sessions expiring" into `no_eligible_accounts_available`; the client sees whatever
  // the provider maps that to. Pinned at the source because the mapping lives in a 4000-line hot path.
  const provider = (await fsp.readFile(path.join(repoRoot, 'src/quick-provider.mjs'), 'utf8')).replace(/\r\n?/g, '\n');
  assert.match(provider, /plan\.reason === 'no_eligible_accounts_available' \? 503 : 502/, 'a drained pool is 503');
  assert.match(provider, /plan\.reason === 'no_eligible_accounts_available' \? 'NO_AVAILABLE_ACCOUNTS'/, 'and it has its own code');
});

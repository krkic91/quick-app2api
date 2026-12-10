import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountRecord, isAccountEligible } from '../../src/gateway/state.mjs';
import { planRetry, StickySessionStore } from '../../src/gateway/pool.mjs';

test('planRetry: post-commit error always aborts (no stream splicing)', () => {
  const acc1 = createAccountRecord('acc-1');
  const acc2 = createAccountRecord('acc-2');
  const decision = planRetry({
    candidates: [acc1, acc2],
    attemptedAccounts: new Set(['acc-1']),
    refreshedAccounts: new Set(),
    lastAccountId: 'acc-1',
    committed: true,
    lastError: { category: 'upstream_transient', retryable: true, status: 502, code: 'ERR', message: 'boom' },
    attempts: 1,
    maxAttempts: 3,
  });
  assert.equal(decision.action, 'abort');
  assert.equal(decision.reason, 'post_commit_error_cannot_failover');
});

test('planRetry: 401 auth_expired triggers refresh_and_retry on non-sticky lastAccountId and retries same account', () => {
  const acc1 = createAccountRecord('acc-1');
  const acc2 = createAccountRecord('acc-2');

  // Step 1: acc-1 fails with 401 auth_expired (note: stickyAccountId is null)
  const attemptedAccounts = new Set(['acc-1']);
  const refreshedAccounts = new Set();
  const refreshDecision = planRetry({
    candidates: [acc1, acc2],
    attemptedAccounts,
    refreshedAccounts,
    lastAccountId: 'acc-1',
    stickyAccountId: null,
    committed: false,
    lastError: { category: 'auth_expired', retryable: true, status: 401, code: 'UPSTREAM_AUTH_EXPIRED', message: 'expired' },
    attempts: 1,
    maxAttempts: 3,
  });
  assert.equal(refreshDecision.action, 'refresh_and_retry');
  assert.equal(refreshDecision.accountId, 'acc-1');

  // Step 2: refresh succeeds -> remove acc-1 from attemptedAccounts, mark refreshed, set forcedAccountId
  refreshedAccounts.add('acc-1');
  attemptedAccounts.delete('acc-1');
  const retryDecision = planRetry({
    candidates: [acc1, acc2],
    attemptedAccounts,
    refreshedAccounts,
    lastAccountId: 'acc-1',
    forcedAccountId: 'acc-1',
    stickyAccountId: null,
    committed: false,
    lastError: null,
    attempts: 1,
    maxAttempts: 3,
  });
  assert.equal(retryDecision.action, 'select');
  assert.equal(retryDecision.accountId, 'acc-1');
  assert.equal(retryDecision.reason, 'post_refresh_retry_same_account');

  // Step 3: if acc-1 STILL fails 401 after refresh, failover to acc-2 instead of infinite refresh loop
  attemptedAccounts.add('acc-1');
  const failoverDecision = planRetry({
    candidates: [acc1, acc2],
    attemptedAccounts,
    refreshedAccounts,
    lastAccountId: 'acc-1',
    forcedAccountId: null,
    committed: false,
    lastError: { category: 'auth_expired', retryable: true, status: 401, code: 'UPSTREAM_AUTH_EXPIRED', message: 'still expired' },
    attempts: 2,
    maxAttempts: 3,
  });
  assert.equal(failoverDecision.action, 'failover');
  assert.equal(failoverDecision.accountId, 'acc-2');
});

test('planRetry: 403 waf_challenge NEVER triggers refresh and prefers account with different proxy', () => {
  const acc1 = createAccountRecord('acc-1', { proxyUrl: 'http://proxy-a:8080' });
  const acc2 = createAccountRecord('acc-2', { proxyUrl: 'http://proxy-a:8080' });
  const acc3 = createAccountRecord('acc-3', { proxyUrl: 'http://proxy-b:8080' });

  const decision = planRetry({
    candidates: [acc1, acc2, acc3],
    attemptedAccounts: new Set(['acc-1']),
    refreshedAccounts: new Set(),
    lastAccountId: 'acc-1',
    committed: false,
    lastError: { category: 'waf_challenge', retryable: true, status: 403, code: 'UPSTREAM_WAF_CHALLENGE', message: 'WAF' },
    attempts: 1,
    maxAttempts: 3,
  });
  assert.equal(decision.action, 'failover');
  assert.equal(decision.accountId, 'acc-3');
  assert.equal(decision.reason, 'failover_waf_challenge');
});

test('planRetry: non-retryable error aborts immediately', () => {
  const acc1 = createAccountRecord('acc-1');
  const decision = planRetry({
    candidates: [acc1],
    attemptedAccounts: new Set(['acc-1']),
    refreshedAccounts: new Set(),
    lastAccountId: 'acc-1',
    committed: false,
    lastError: { category: 'invalid_request', retryable: false, status: 400, code: 'BAD_REQ', message: 'bad' },
    attempts: 1,
    maxAttempts: 3,
  });
  assert.equal(decision.action, 'abort');
  assert.equal(decision.reason, 'non_retryable_invalid_request');
});

test('plan-based routing excludes confirmed free account from quick-pro unless verified', () => {
  const freeAcc = createAccountRecord('free-1', {
    subscription: { tier: 'free', confirmed: true, observedAt: Date.now() },
  });
  assert.equal(isAccountEligible(freeAcc, { model: 'quick-standard' }), true);
  assert.equal(isAccountEligible(freeAcc, { model: 'quick-pro' }), false);

  freeAcc.modelStates['quick-pro'] = { state: 'verified', updatedAt: Date.now(), lastErrorCode: null };
  assert.equal(isAccountEligible(freeAcc, { model: 'quick-pro' }), true);
});

test('StickySessionStore enforces LRU maxEntries and TTL expiration', () => {
  const store = new StickySessionStore({ maxEntries: 2, ttlMs: 5000 });
  const t0 = 1_000_000;
  store.set('s1', 'acc-1', t0);
  store.set('s2', 'acc-2', t0 + 10);
  // Touch s1 so s2 becomes LRU
  assert.equal(store.get('s1', t0 + 20), 'acc-1');
  // Adding s3 evicts s2
  store.set('s3', 'acc-3', t0 + 30);
  assert.equal(store.size, 2);
  assert.equal(store.get('s2', t0 + 40), undefined);
  assert.equal(store.get('s1', t0 + 40), 'acc-1');
  assert.equal(store.get('s3', t0 + 40), 'acc-3');
  // TTL expiration
  assert.equal(store.get('s1', t0 + 6000), undefined);
});

test('planRetry: maxAttempts=1 still allows 401 refresh_and_retry and post-refresh retry on same account', () => {
  const acc1 = createAccountRecord('acc-1');
  const attemptedAccounts = new Set(['acc-1']);
  const refreshedAccounts = new Set();

  const d1 = planRetry({
    candidates: [acc1],
    attemptedAccounts,
    refreshedAccounts,
    lastAccountId: 'acc-1',
    committed: false,
    lastError: { category: 'auth_expired', retryable: true, status: 401, code: 'UPSTREAM_AUTH_EXPIRED', message: '401' },
    attempts: 1,
    maxAttempts: 1,
  });
  assert.equal(d1.action, 'refresh_and_retry');
  assert.equal(d1.accountId, 'acc-1');

  refreshedAccounts.add('acc-1');
  attemptedAccounts.delete('acc-1');
  const d2 = planRetry({
    candidates: [acc1],
    attemptedAccounts,
    refreshedAccounts,
    lastAccountId: 'acc-1',
    forcedAccountId: 'acc-1',
    committed: false,
    lastError: null,
    attempts: 1,
    maxAttempts: 1,
  });
  assert.equal(d2.action, 'select');
  assert.equal(d2.accountId, 'acc-1');
  assert.equal(d2.reason, 'post_refresh_retry_same_account');
});

import { isAccountEligible } from './state.mjs';

/**
 * Bounded LRU + TTL map for sticky session affinity (prevents unbounded OOM).
 */
export class StickySessionStore {
  constructor({ maxEntries = 256, ttlMs = 3_600_000 } = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 4096) {
      throw new RangeError('StickySessionStore maxEntries must be 1..4096');
    }
    if (!Number.isFinite(ttlMs) || ttlMs < 1000) {
      throw new RangeError('StickySessionStore ttlMs must be >= 1000');
    }
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    /** @type {Map<string, { accountId: string, expiresAt: number }>} */
    this.#map = new Map();
  }

  #map;

  get(key, now = Date.now()) {
    if (!key) return undefined;
    const entry = this.#map.get(key);
    if (!entry) return undefined;
    if (now >= entry.expiresAt) {
      this.#map.delete(key);
      return undefined;
    }
    // Refresh LRU recency
    this.#map.delete(key);
    this.#map.set(key, entry);
    return entry.accountId;
  }

  set(key, accountId, now = Date.now()) {
    if (!key || !accountId) return;
    this.#pruneExpired(now);
    if (this.#map.has(key)) {
      this.#map.delete(key);
    } else if (this.#map.size >= this.maxEntries) {
      const oldestKey = this.#map.keys().next().value;
      if (oldestKey !== undefined) this.#map.delete(oldestKey);
    }
    this.#map.set(key, { accountId, expiresAt: now + this.ttlMs });
  }

  delete(key) {
    this.#map.delete(key);
  }

  get size() {
    return this.#map.size;
  }

  #pruneExpired(now) {
    for (const [k, v] of this.#map.entries()) {
      if (now >= v.expiresAt) {
        this.#map.delete(k);
      }
    }
  }
}

/**
 * Pure gateway retry planner.
 * Guardrails enforced:
 * - Strictly separates `attemptedAccounts`, `refreshedAccounts`, `lastAccountId`, and integer `attempts`.
 * - Never retries after `committed === true` (commit boundary).
 * - Applies `refresh_and_retry` to `lastAccountId` (not only `stickyAccountId`) for `401 auth_expired`.
 * - NEVER refreshes tokens for `403 waf_challenge` (fails over to another account, preferring a different proxy).
 *
 * @param {Object} input
 * @param {Array<Object>} input.candidates
 * @param {string} [input.model]
 * @param {Set<string>} input.attemptedAccounts
 * @param {Set<string>} input.refreshedAccounts
 * @param {string | null} [input.lastAccountId]
 * @param {string | null} [input.forcedAccountId]
 * @param {string | null} [input.stickyAccountId]
 * @param {boolean} input.committed
 * @param {import('../quick-wire/wire-codec.mjs').ClassifiedError | null} input.lastError
 * @param {number} input.attempts
 * @param {number} input.maxAttempts
 * @param {Set<string> | null} [input.allowlist]
 * @returns {{ action: 'select'|'refresh_and_retry'|'failover'|'abort', accountId?: string, reason: string }}
 */
export function planRetry({
  candidates,
  model = 'quick-standard',
  attemptedAccounts,
  refreshedAccounts,
  lastAccountId = null,
  forcedAccountId = null,
  stickyAccountId = null,
  committed,
  lastError,
  attempts,
  maxAttempts,
  allowlist = null,
}) {
  if (committed && lastError) {
    return { action: 'abort', reason: 'post_commit_error_cannot_failover' };
  }

  if (lastError && !lastError.retryable) {
    return { action: 'abort', reason: `non_retryable_${lastError.category}` };
  }

  // 401 Auth Expired on lastAccountId -> single-flight refresh once per account per turn
  // Evaluated BEFORE attempts >= maxAttempts so maxAttempts=1 still refreshes an expired token.
  if (
    lastError?.category === 'auth_expired' &&
    lastAccountId &&
    !refreshedAccounts.has(lastAccountId)
  ) {
    const lastRec = candidates.find((c) => c.accountId === lastAccountId);
    if (lastRec && lastRec.adminState === 'enabled' && lastRec.authState !== 'reauth_required') {
      return {
        action: 'refresh_and_retry',
        accountId: lastAccountId,
        reason: 'auth_expired_single_flight_refresh',
      };
    }
  }

  // Immediately retry an account that just completed refresh_and_retry (also bypasses maxAttempts)
  if (forcedAccountId && !attemptedAccounts.has(forcedAccountId)) {
    const forced = candidates.find((c) => c.accountId === forcedAccountId);
    if (forced && isAccountEligible(forced, { model, allowlist })) {
      return {
        action: 'select',
        accountId: forcedAccountId,
        reason: 'post_refresh_retry_same_account',
      };
    }
  }

  if (attempts >= maxAttempts) {
    return { action: 'abort', reason: 'max_attempts_exceeded' };
  }

  // Sticky session affinity (initial attempt only when eligible and untried)
  if (stickyAccountId && !attemptedAccounts.has(stickyAccountId)) {
    const sticky = candidates.find((c) => c.accountId === stickyAccountId);
    if (sticky && isAccountEligible(sticky, { model, allowlist })) {
      return {
        action: 'select',
        accountId: stickyAccountId,
        reason: 'sticky_session_hit',
      };
    }
  }

  const lastProxyUrl = lastAccountId
    ? candidates.find((c) => c.accountId === lastAccountId)?.proxyUrl ?? null
    : null;
  const preferDifferentProxy = lastError?.category === 'waf_challenge' && lastProxyUrl !== null;

  const eligible = candidates
    .filter((c) => !attemptedAccounts.has(c.accountId) && isAccountEligible(c, { model, allowlist }))
    .sort((a, b) => {
      if (preferDifferentProxy) {
        const aDiff = a.proxyUrl !== lastProxyUrl ? 0 : 1;
        const bDiff = b.proxyUrl !== lastProxyUrl ? 0 : 1;
        if (aDiff !== bDiff) return aDiff - bDiff;
      }
      const aInFlight = a.runtime?.inFlight ?? 0;
      const bInFlight = b.runtime?.inFlight ?? 0;
      if (aInFlight !== bInFlight) return aInFlight - bInFlight;
      return (a.runtime?.lastUsedAt ?? 0) - (b.runtime?.lastUsedAt ?? 0);
    });

  if (eligible.length === 0) {
    return { action: 'abort', reason: 'no_eligible_accounts_available' };
  }

  const chosen = eligible[0].accountId;
  const isFailover = attempts > 0;
  return {
    action: isFailover ? 'failover' : 'select',
    accountId: chosen,
    reason: isFailover
      ? (lastError?.category === 'waf_challenge' ? 'failover_waf_challenge' : 'failover_to_healthy_account')
      : 'pool_admission_ok',
  };
}

export class AccountPool {
  constructor({
    accounts,
    maxConcurrent = 8,
    maxAttempts = 3,
    maxSessions = 256,
    sessionTtlMs = 3_600_000,
    allowlist = null,
  }) {
    if (!accounts) throw new TypeError('AccountPool requires AccountManager');
    this.accounts = accounts;
    this.maxConcurrent = Math.min(64, Math.max(1, maxConcurrent));
    this.maxAttempts = Math.min(16, Math.max(1, maxAttempts));
    this.allowlist = allowlist ? new Set(allowlist) : null;
    this.globalInFlight = 0;
    this.stickyStore = new StickySessionStore({ maxEntries: maxSessions, ttlMs: sessionTtlMs });
  }

  acquireAdmission() {
    if (this.globalInFlight >= this.maxConcurrent) return false;
    this.globalInFlight += 1;
    return true;
  }

  releaseAdmission() {
    this.globalInFlight = Math.max(0, this.globalInFlight - 1);
  }

  getReadiness(defaultModel = 'quick-standard') {
    const list = this.accounts.listAccounts();
    let eligibleAccounts = 0;
    let verifiedAccounts = 0;
    for (const acc of list) {
      if (isAccountEligible(acc, { model: defaultModel, allowlist: this.allowlist })) {
        eligibleAccounts += 1;
      }
      if (acc.modelStates?.[defaultModel]?.state === 'verified') {
        verifiedAccounts += 1;
      }
    }
    return {
      ready: eligibleAccounts > 0,
      defaultModel,
      eligibleAccounts,
      verifiedAccounts,
      upstreamVerified: verifiedAccounts > 0,
      automaticModelProbes: false,
    };
  }
}

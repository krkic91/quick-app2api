/**
 * Coalesced batch quota & subscription refresh manager.
 * - Only one active batch runs at a time (concurrent triggers reuse the active job and return `reused: true`).
 * - Bounded worker concurrency (max 2 workers).
 * - Per-account 30-second throttle, 15s per-account deadline, 120s batch deadline.
 */

export class QuotaRefreshJobs {
  constructor({
    accounts,
    concurrency = 2,
    perAccountTimeoutMs = 15_000,
    batchTimeoutMs = 120_000,
    throttleMs = 30_000,
    now = () => Date.now(),
  }) {
    if (!accounts) throw new TypeError('QuotaRefreshJobs requires AccountManager');
    this.accounts = accounts;
    this.concurrency = Math.min(4, Math.max(1, concurrency));
    this.perAccountTimeoutMs = perAccountTimeoutMs;
    this.batchTimeoutMs = batchTimeoutMs;
    this.throttleMs = throttleMs;
    this.now = now;
    /** @type {Map<string, number>} accountId -> lastAttemptAt */
    this.#lastAttempt = new Map();
    /** @type {Map<string, Promise<any>>} Single-flight per-account probe */
    this.#singleFlight = new Map();
    this.#activeBatch = null;
  }

  #lastAttempt;
  #singleFlight;
  #activeBatch;

  async refreshOne(accountId, { force = false } = {}) {
    if (this.#singleFlight.has(accountId)) {
      return this.#singleFlight.get(accountId);
    }
    const record = this.accounts.getAccount(accountId);
    if (!record) {
      const err = new Error(`Account not found: ${accountId}`);
      err.code = 'ACCOUNT_NOT_FOUND';
      err.status = 404;
      throw err;
    }
    const last = this.#lastAttempt.get(accountId) ?? 0;
    const elapsed = this.now() - last;
    if (!force && elapsed < this.throttleMs) {
      const err = new Error('Quota refresh throttled (30s window)');
      err.code = 'QUOTA_REFRESH_THROTTLED';
      err.status = 429;
      throw err;
    }

    const job = (async () => {
      this.#lastAttempt.set(accountId, this.now());
      try {
        const result = await this.accounts.authFlow.probeHealth(record.credentials, {
          signal: AbortSignal.timeout(this.perAccountTimeoutMs),
        });
        const observedAt = this.now();
        if (result?.tier) {
          record.subscription = {
            tier: result.tier,
            confirmed: true,
            source: 'official',
            observedAt,
          };
        }
        record.quota = {
          observedAt,
          summary: result?.quota ?? null,
          status: result?.valid === false ? 'invalid' : 'ok',
        };
        await this.accounts.persist();
        return {
          accountId,
          ok: true,
          subscription: record.subscription,
          quota: record.quota,
        };
      } catch (err) {
        // Preserve prior confirmed tier/quota snapshot while recording error status
        record.quota = {
          ...(record.quota ?? {}),
          lastErrorAt: this.now(),
          lastErrorCode: err?.code ?? 'PROBE_FAILED',
          status: 'error',
        };
        await this.accounts.persist();
        return {
          accountId,
          ok: false,
          errorCode: err?.code ?? 'PROBE_FAILED',
        };
      } finally {
        this.#singleFlight.delete(accountId);
      }
    })();

    this.#singleFlight.set(accountId, job);
    return job;
  }

  /**
   * Start or join the active batch refresh across all signed-in accounts.
   */
  async refreshAll() {
    if (this.#activeBatch) {
      const summary = await this.#activeBatch;
      return { ...summary, reused: true };
    }

    const batchStartedAt = this.now();
    const deadline = batchStartedAt + this.batchTimeoutMs;
    const targets = this.accounts
      .listAccounts()
      .filter((a) => a.authState !== 'reauth_required')
      .map((a) => a.accountId);

    const batchPromise = (async () => {
      const results = [];
      let cursor = 0;

      const worker = async () => {
        while (cursor < targets.length && this.now() < deadline) {
          const accountId = targets[cursor++];
          try {
            const res = await this.refreshOne(accountId);
            results.push(res);
          } catch (err) {
            results.push({
              accountId,
              ok: false,
              throttled: err?.code === 'QUOTA_REFRESH_THROTTLED',
              errorCode: err?.code ?? 'BATCH_ITEM_FAILED',
            });
          }
        }
      };

      const workers = Array.from({ length: Math.min(this.concurrency, targets.length || 1) }, () => worker());
      await Promise.all(workers);
      return {
        reused: false,
        startedAt: batchStartedAt,
        finishedAt: this.now(),
        total: targets.length,
        results,
      };
    })();

    this.#activeBatch = batchPromise;
    try {
      return await batchPromise;
    } finally {
      this.#activeBatch = null;
    }
  }
}

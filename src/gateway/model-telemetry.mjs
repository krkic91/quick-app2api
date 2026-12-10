/**
 * In-memory attempt-level telemetry counters.
 * Strictly stores aggregate counters only — ZERO prompt or response text retention.
 */

export class ModelTelemetry {
  constructor() {
    /** @type {Map<string, { requests: number, successes: number, failures: number, retries: number, outputBytes: number, errorCounts: Record<string, number> }>} */
    this.#models = new Map();
    this.startedAt = Date.now();
  }

  #models;

  #bucket(model) {
    const key = String(model || 'unknown');
    let b = this.#models.get(key);
    if (!b) {
      b = {
        requests: 0,
        successes: 0,
        failures: 0,
        retries: 0,
        outputBytes: 0,
        errorCounts: {},
      };
      this.#models.set(key, b);
    }
    return b;
  }

  recordAttempt(model, { isRetry = false } = {}) {
    const b = this.#bucket(model);
    b.requests += 1;
    if (isRetry) b.retries += 1;
  }

  recordSuccess(model, outputBytes = 0) {
    const b = this.#bucket(model);
    b.successes += 1;
    if (Number.isFinite(outputBytes) && outputBytes > 0) {
      b.outputBytes += Math.floor(outputBytes);
    }
  }

  recordFailure(model, errorCode = 'UNKNOWN_ERROR') {
    const b = this.#bucket(model);
    b.failures += 1;
    const code = String(errorCode || 'UNKNOWN_ERROR').slice(0, 64);
    b.errorCounts[code] = (b.errorCounts[code] ?? 0) + 1;
  }

  snapshot() {
    const models = {};
    for (const [k, v] of this.#models.entries()) {
      models[k] = {
        requests: v.requests,
        successes: v.successes,
        failures: v.failures,
        retries: v.retries,
        outputBytes: v.outputBytes,
        errorCounts: { ...v.errorCounts },
      };
    }
    return {
      startedAt: this.startedAt,
      uptimeMs: Date.now() - this.startedAt,
      models,
    };
  }
}

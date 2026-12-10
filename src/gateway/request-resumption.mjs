import crypto from 'node:crypto';

export const DEFAULT_RESUMPTION_LIMITS = Object.freeze({
  maxEntries: 64,
  maxEntryBytes: 8 * 1024 * 1024,   // 8 MiB per reply
  maxTotalBytes: 32 * 1024 * 1024,  // 32 MiB total RAM cache
  completedTtlMs: 60_000,           // 60 seconds
});

/**
 * Build deterministic request resumption key scoped strictly to (owner, session, endpoint, body).
 */
export function computeResumptionKey({ owner, sessionKey, endpoint, bodyHash }) {
  if (!owner || !sessionKey || !endpoint || !bodyHash) return null;
  return crypto
    .createHash('sha256')
    .update(`${owner}\0${sessionKey}\0${endpoint}\0${bodyHash}`)
    .digest('hex');
}

export function hashCanonicalBody(body) {
  return crypto.createHash('sha256').update(typeof body === 'string' ? body : JSON.stringify(body)).digest('hex');
}

/**
 * Identical-request in-flight sharing & bounded 60s RAM cache.
 * - Multiple subscribers with identical (owner, session, endpoint, body) share one upstream turn.
 * - Single subscriber disconnect detaches only that subscriber without cancelling the shared turn.
 * - Failed or incomplete turns are evicted immediately (no negative caching).
 */
export class RequestResumption {
  constructor(opts = {}) {
    this.maxEntries = Math.min(64, Math.max(1, opts.maxEntries ?? DEFAULT_RESUMPTION_LIMITS.maxEntries));
    this.maxEntryBytes = opts.maxEntryBytes ?? DEFAULT_RESUMPTION_LIMITS.maxEntryBytes;
    this.maxTotalBytes = opts.maxTotalBytes ?? DEFAULT_RESUMPTION_LIMITS.maxTotalBytes;
    this.completedTtlMs = opts.completedTtlMs ?? DEFAULT_RESUMPTION_LIMITS.completedTtlMs;
    /** @type {Map<string, Object>} */
    this.#entries = new Map();
    this.#totalBytes = 0;
  }

  #entries;
  #totalBytes;

  get size() {
    return this.#entries.size;
  }

  get totalBytes() {
    return this.#totalBytes;
  }

  #evictEntry(key) {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#totalBytes = Math.max(0, this.#totalBytes - entry.bytes);
  }

  #pruneExpired(now = Date.now()) {
    for (const [key, entry] of this.#entries.entries()) {
      if (entry.status === 'completed' && now >= entry.expiresAt) {
        this.#evictEntry(key);
      }
    }
  }

  #evictCompletedForSpace(neededBytes) {
    for (const [key, entry] of this.#entries.entries()) {
      if (this.#totalBytes + neededBytes <= this.maxTotalBytes && this.#entries.size < this.maxEntries) {
        break;
      }
      if (entry.status === 'completed') {
        this.#evictEntry(key);
      }
    }
  }

  /**
   * Subscribe to an existing in-flight or cached completed turn, or start a new shared producer.
   * @param {string} key
   * @param {(signal: AbortSignal) => AsyncIterable<any>} startProducer
   * @param {{ signal?: AbortSignal, now?: () => number }} [opts]
   * @returns {AsyncGenerator<any>}
   */
  async *subscribe(key, startProducer, opts = {}) {
    const nowFn = opts.now ?? Date.now;
    const producerTimeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : 180_000;
    this.#pruneExpired(nowFn());

    let entry = this.#entries.get(key);
    if (!entry) {
      if (this.#entries.size >= this.maxEntries) {
        this.#evictCompletedForSpace(0);
      }
      if (this.#entries.size >= this.maxEntries) {
        const err = new Error('Resumable request capacity reached');
        err.code = 'RESUMABLE_REQUEST_CAPACITY';
        err.status = 503;
        throw err;
      }

      const controller = new AbortController();
      const timeoutSignal = AbortSignal.timeout(producerTimeoutMs);
      const producerSignal = AbortSignal.any([controller.signal, timeoutSignal]);

      entry = {
        key,
        status: 'in_flight',
        events: [],
        bytes: 0,
        error: null,
        expiresAt: 0,
        waiters: new Set(),
        controller,
        evicted: false,
      };
      this.#entries.set(key, entry);

      const notify = () => {
        for (const resolve of entry.waiters) resolve();
        entry.waiters.clear();
      };

      // Background producer decoupled from single subscriber disconnect, bounded by hard deadline + byte caps
      (async () => {
        let sawIncomplete = false;
        try {
          for await (const ev of startProducer(producerSignal)) {
            const evBytes = Buffer.byteLength(JSON.stringify(ev), 'utf8');
            if (entry.bytes + evBytes > this.maxEntryBytes) {
              const limitErr = new Error('Resumable output size limit exceeded');
              limitErr.code = 'RESUMABLE_OUTPUT_LIMIT';
              limitErr.status = 502;
              controller.abort(limitErr);
              throw limitErr;
            }
            if (this.#totalBytes + evBytes > this.maxTotalBytes) {
              this.#evictCompletedForSpace(evBytes);
              if (this.#totalBytes + evBytes > this.maxTotalBytes) {
                const cacheErr = new Error('Resumable cache memory limit exceeded');
                cacheErr.code = 'RESUMABLE_CACHE_LIMIT';
                cacheErr.status = 503;
                controller.abort(cacheErr);
                throw cacheErr;
              }
            }
            if (ev.type === 'incomplete') sawIncomplete = true;
            entry.events.push(ev);
            entry.bytes += evBytes;
            this.#totalBytes += evBytes;
            notify();
          }
          entry.status = sawIncomplete ? 'incomplete' : 'completed';
          if (sawIncomplete) {
            entry.evicted = true;
            this.#evictEntry(key);
          } else {
            entry.expiresAt = nowFn() + this.completedTtlMs;
          }
          notify();
        } catch (err) {
          if (!controller.signal.aborted) controller.abort(err);
          entry.status = 'failed';
          entry.error = err;
          // Immediately evict failed turns so retries are never blocked
          entry.evicted = true;
          this.#evictEntry(key);
          notify();
        }
      })();
    }

    let cursor = 0;
    while (true) {
      if (opts.signal?.aborted) {
        // Detach this subscriber ONLY; underlying shared turn continues
        return;
      }
      while (cursor < entry.events.length) {
        yield entry.events[cursor++];
      }
      if (entry.status === 'completed' || entry.status === 'incomplete') {
        return;
      }
      if (entry.status === 'failed') {
        throw entry.error;
      }
      await new Promise((resolve) => {
        const onAbort = () => {
          entry.waiters.delete(done);
          resolve();
        };
        const done = () => {
          if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
          resolve();
        };
        entry.waiters.add(done);
        if (opts.signal) opts.signal.addEventListener('abort', onAbort, { once: true });
      });
    }
  }

  clearCompleted() {
    for (const [key, entry] of this.#entries.entries()) {
      if (entry.status === 'completed') this.#evictEntry(key);
    }
  }
}

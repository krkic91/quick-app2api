/**
 * In-memory request journal for the Admin Console "Requests" page.
 *
 * Deliberately metadata-only: the gateway never stores prompt or completion text, so operators can
 * debug routing/latency/tokens without the process becoming a transcript store (review R8, D).
 *
 * `record()` **whitelists** the fields it keeps, so a caller that accidentally passes the prompt (or
 * any new field) cannot leak it into the journal or the admin API.
 */
export const JOURNAL_FIELDS = Object.freeze([
  'id',
  'at',
  'endpoint',
  'model',
  'accountId',
  'status', // 'ok' | 'error' | 'incomplete'
  'code', // error/degradation code, never a message
  'latencyMs',
  'firstByteMs',
  'streaming',
  'attempts',
  'usageSource', // 'upstream' | 'estimated' | null
  'promptTokens',
  'completionTokens',
  'totalTokens',
  'cachedTokens',
  'bytes',
]);

const MAX_CAPACITY = 1000;
const DEFAULT_CAPACITY = 200;

function finiteOrNull(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/** Keep only whitelisted, type-checked fields. Anything else is dropped silently. */
export function sanitizeJournalEntry(raw = {}) {
  const entry = {
    id: typeof raw.id === 'string' ? raw.id.slice(0, 40) : null,
    at: finiteOrNull(raw.at),
    endpoint: typeof raw.endpoint === 'string' ? raw.endpoint.slice(0, 64) : null,
    model: typeof raw.model === 'string' ? raw.model.slice(0, 64) : null,
    accountId: typeof raw.accountId === 'string' ? raw.accountId.slice(0, 64) : null,
    status: ['ok', 'error', 'incomplete'].includes(raw.status) ? raw.status : 'error',
    code: typeof raw.code === 'string' ? raw.code.slice(0, 64) : null,
    latencyMs: finiteOrNull(raw.latencyMs),
    firstByteMs: finiteOrNull(raw.firstByteMs),
    streaming: raw.streaming === true,
    attempts: finiteOrNull(raw.attempts),
    usageSource: raw.usageSource === 'upstream' ? 'upstream' : raw.usageSource === 'estimated' ? 'estimated' : null,
    promptTokens: finiteOrNull(raw.promptTokens),
    completionTokens: finiteOrNull(raw.completionTokens),
    totalTokens: finiteOrNull(raw.totalTokens),
    cachedTokens: finiteOrNull(raw.cachedTokens),
    bytes: finiteOrNull(raw.bytes),
  };
  // Drop keys that ended up unknown (defensive: JOURNAL_FIELDS is explicit).
  for (const key of Object.keys(entry)) {
    if (!JOURNAL_FIELDS.includes(key)) delete entry[key];
  }
  return entry;
}

export class RequestJournal {
  constructor({ capacity = DEFAULT_CAPACITY, now = () => Date.now() } = {}) {
    const size = Number.isInteger(capacity) ? Math.min(Math.max(capacity, 1), MAX_CAPACITY) : DEFAULT_CAPACITY;
    this.capacity = size;
    this.now = now;
    this.recorded = 0;
    this.dropped = 0;
    /** @type {Array<Record<string, unknown>>} newest last */
    this.#entries = [];
    this.#seq = 0;
  }

  #entries;
  #seq;

  record(raw) {
    const entry = sanitizeJournalEntry({ ...raw, id: raw?.id ?? `req_${(this.#seq += 1).toString(36)}`, at: raw?.at ?? this.now() });
    this.recorded += 1;
    this.#entries.push(entry);
    while (this.#entries.length > this.capacity) {
      this.#entries.shift();
      this.dropped += 1;
    }
    return entry;
  }

  /** Newest first. Filters are exact matches; `limit` is bounded by capacity. */
  list({ limit = 50, status = null, model = null, accountId = null } = {}) {
    const max = Math.min(Math.max(Number(limit) || 50, 1), this.capacity);
    const out = [];
    for (let i = this.#entries.length - 1; i >= 0 && out.length < max; i -= 1) {
      const entry = this.#entries[i];
      if (status && entry.status !== status) continue;
      if (model && entry.model !== model) continue;
      if (accountId && entry.accountId !== accountId) continue;
      out.push(entry);
    }
    return out;
  }

  clear() {
    const removed = this.#entries.length;
    this.#entries = [];
    return removed;
  }

  snapshot() {
    const entries = this.#entries;
    return {
      capacity: this.capacity,
      size: entries.length,
      recorded: this.recorded,
      dropped: this.dropped,
      oldestAt: entries[0]?.at ?? null,
      newestAt: entries[entries.length - 1]?.at ?? null,
      ok: entries.filter((e) => e.status === 'ok').length,
      errors: entries.filter((e) => e.status === 'error').length,
      incomplete: entries.filter((e) => e.status === 'incomplete').length,
    };
  }
}

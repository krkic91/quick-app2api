import crypto from 'node:crypto';

const DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_MAX_ENTRIES = 512;
const DEFAULT_CONCURRENCY = 8;

export function tokenFingerprint(credentials) {
  const raw = String(credentials?.accessToken ?? credentials?.cookieHeader ?? '');
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 16);
}

/**
 * Ephemeral per-account in-memory attachment ID LRU cache (NEVER persisted or shared across accounts).
 */
export class ImageAttachmentCache {
  constructor({ maxEntries = DEFAULT_MAX_ENTRIES, ttlMs = DEFAULT_TTL_MS, now = () => Date.now() } = {}) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.now = now;
    this.#map = new Map();
  }

  #map;

  #key(accountId, fp, mimeType, sha256) {
    return `${accountId}\0${fp}\0${mimeType}\0${sha256}`;
  }

  get(accountId, fp, mimeType, sha256) {
    const k = this.#key(accountId, fp, mimeType, sha256);
    const entry = this.#map.get(k);
    if (!entry) return null;
    if (this.now() >= entry.expiresAt) {
      this.#map.delete(k);
      return null;
    }
    this.#map.delete(k);
    this.#map.set(k, entry);
    return entry.attachmentId;
  }

  set(accountId, fp, mimeType, sha256, attachmentId) {
    const k = this.#key(accountId, fp, mimeType, sha256);
    if (this.#map.has(k)) {
      this.#map.delete(k);
    } else if (this.#map.size >= this.maxEntries) {
      const oldest = this.#map.keys().next().value;
      if (oldest !== undefined) this.#map.delete(oldest);
    }
    this.#map.set(k, { attachmentId, expiresAt: this.now() + this.ttlMs });
  }

  evict(accountId, fp, mimeType, sha256) {
    this.#map.delete(this.#key(accountId, fp, mimeType, sha256));
  }

  clearAccount(accountId) {
    const prefix = `${accountId}\0`;
    for (const k of this.#map.keys()) {
      if (k.startsWith(prefix)) this.#map.delete(k);
    }
  }

  get size() {
    return this.#map.size;
  }
}

/**
 * Upload validated images concurrently (up to concurrency=8) using the adapter's uploadAttachment hook,
 * leveraging the per-account ephemeral LRU cache.
 */
export async function uploadImagesForAccount(images, {
  accountId,
  credentials,
  uploadAttachment,
  cache,
  concurrency = DEFAULT_CONCURRENCY,
  signal,
  bypassCache = false,
}) {
  if (!images || images.length === 0) return [];
  const fp = tokenFingerprint(credentials);
  const results = new Array(images.length);
  let cursor = 0;

  const worker = async () => {
    while (cursor < images.length) {
      const idx = cursor++;
      const img = images[idx];
      if (!bypassCache && cache) {
        const cached = cache.get(accountId, fp, img.mimeType, img.sha256);
        if (cached) {
          results[idx] = { attachmentId: cached, fromCache: true, sha256: img.sha256, mimeType: img.mimeType };
          continue;
        }
      }
      const attachmentId = uploadAttachment
        ? await uploadAttachment(credentials, img, { signal })
        : `att_${accountId}_${img.sha256.slice(0, 16)}`;
      if (cache) {
        cache.set(accountId, fp, img.mimeType, img.sha256, attachmentId);
      }
      results[idx] = { attachmentId, fromCache: false, sha256: img.sha256, mimeType: img.mimeType };
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, images.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * One pure predicate for "can this stored session still serve a turn?" (HANDOFF A/B, 2026-12-15).
 *
 * Why this module exists: `session-capture.mjs` had two expiry fields with different jobs:
 *  - `expiresAt`      = earliest `Expires=`/`Max-Age=` in the cookie header (null for keeper-harvested
 *                       cookies; used by the auth `hydrate()` branch — HANDOFF C4 forbids merging it);
 *  - `sessionExpiresAt` = death of `aws-ds-access-token` (~12h, supplied by the keeper's CDP jar).
 * The Admin UI, stats() and /ready each interpreted them differently, so an expired session looked
 * "live" (row/card teal, `0 expired`) while only the drawer showed the truth.
 *
 * This helper combines the two *outputs* without touching either parser (C4), validates the epoch unit
 * once (C5: seconds/microseconds are "unknown", never "expired in 1970"), and derives one display +
 * routing value. It has no I/O and never mutates a record, so `authState` stays authored only by AWS
 * (C2) and nothing here is ever persisted (C3).
 */

/** Same window the long-standing `sessionExpiresAt` guard uses (§25.4, §34.13). */
export const SESSION_EPOCH_MIN = 1e12; // 2001-09-09: no real browser session expires before this
export const SESSION_EPOCH_MAX = 1e13; // 2286-11-20: anything larger is µs/ns (a unit bug)

/** The "expiring soon" warning window used by the Sessions banner and Overview badge. */
export const SESSION_SOON_WINDOW_MS = 60 * 60_000;

/** @returns {number|null} a usable epoch-ms timestamp, or `null` when missing / wrong unit / junk. */
export function toUsableEpochMs(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n < SESSION_EPOCH_MIN || n >= SESSION_EPOCH_MAX) return null;
  return n;
}

/**
 * @param {{ expiresAt?: number|null, sessionExpiresAt?: number|null }} input
 * @param {{ now?: number, soonMs?: number }} [opts]
 * @returns {{
 *   state: 'unknown'|'live'|'expiring'|'expired',
 *   effectiveExpiresAt: number|null,
 *   cookieExpiresAt: number|null,
 *   sessionExpiresAt: number|null,
 *   expirySource: 'cookie'|'session'|null
 * }}
 */
export function resolveSessionStatus(input = {}, { now = Date.now(), soonMs = SESSION_SOON_WINDOW_MS } = {}) {
  const cookieExpiresAt = toUsableEpochMs(input.expiresAt);
  const sessionExpiresAt = toUsableEpochMs(input.sessionExpiresAt);
  const candidates = [cookieExpiresAt, sessionExpiresAt].filter((value) => value !== null);
  const effectiveExpiresAt = candidates.length > 0 ? Math.min(...candidates) : null;

  let state = 'unknown';
  if (effectiveExpiresAt !== null) {
    if (effectiveExpiresAt <= now) state = 'expired';
    else if (Number.isFinite(soonMs) && soonMs >= 0 && effectiveExpiresAt - now <= soonMs) state = 'expiring';
    else state = 'live';
  }

  let expirySource = null;
  if (effectiveExpiresAt !== null) {
    expirySource = sessionExpiresAt !== null && (cookieExpiresAt === null || sessionExpiresAt <= cookieExpiresAt)
      ? 'session'
      : 'cookie';
  }

  return { state, effectiveExpiresAt, cookieExpiresAt, sessionExpiresAt, expirySource };
}

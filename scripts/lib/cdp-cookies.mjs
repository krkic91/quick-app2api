/**
 * Build a `Cookie:` header from Chrome DevTools Protocol cookie objects
 * (`Network.getAllCookies` / `Storage.getCookies`).
 *
 * Kept as a pure function so it can be unit-tested offline: this is where a wrong filter would
 * silently drop `aws-ds-access-token` (⇒ the wsproxy answers 302) or leak an unrelated domain's
 * cookies into the gateway vault.
 */

const DEFAULT_DOMAIN = 'quick.aws.com';

/**
 * The cookie whose lifetime IS the lifetime of the AWS session: when it expires the socket answers
 * 302 and the keeper must harvest again (HANDOFF §24.9-1, measured 12.0h on two real profiles).
 */
export const SESSION_COOKIE_NAME = 'aws-ds-access-token';

function domainMatches(cookieDomain, target) {
  const domain = String(cookieDomain ?? '').replace(/^\./, '').toLowerCase();
  const wanted = String(target ?? '').toLowerCase();
  return domain === wanted || domain.endsWith(`.${wanted}`);
}

/**
 * @param {Array<{name?: string, value?: string, domain?: string, path?: string, expires?: number, session?: boolean, httpOnly?: boolean}>} cookies
 * @param {{ domain?: string, now?: number }} [options]
 * @returns {{ header: string, names: string[], skipped: number }}
 */
export function buildCookieHeaderFromCdp(cookies, { domain = DEFAULT_DOMAIN, now = Date.now() } = {}) {
  const kept = [];
  let skipped = 0;
  for (const cookie of Array.isArray(cookies) ? cookies : []) {
    const name = String(cookie?.name ?? '').trim();
    const value = cookie?.value;
    if (!name || typeof value !== 'string') {
      skipped += 1;
      continue;
    }
    if (!domainMatches(cookie.domain, domain)) {
      skipped += 1;
      continue;
    }
    // `expires` is seconds since epoch; -1 / session cookies have no expiry.
    const expires = Number(cookie.expires);
    if (Number.isFinite(expires) && expires > 0 && expires * 1000 <= now) {
      skipped += 1;
      continue;
    }
    kept.push({ name, value });
  }

  // De-duplicate by name (CDP returns one object per name+domain+path); keep the longest value.
  const byName = new Map();
  for (const cookie of kept) {
    const existing = byName.get(cookie.name);
    if (!existing || cookie.value.length > existing.value.length) byName.set(cookie.name, cookie);
  }

  const ordered = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  return {
    header: ordered.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
    names: ordered.map((cookie) => cookie.name),
    skipped,
  };
}

/**
 * Expiry of the ONE cookie that decides how long the captured session can keep working.
 *
 * Why not `min` over every cookie in the jar: measured on two real profiles (HANDOFF §25.4),
 * `qs-nonce` and `cwr_s` live 30 minutes while `aws-ds-access-token` lives 12.0h. Taking the
 * minimum would make every account look dead after half an hour — the "refresh storm" the plan
 * forbids — so this deliberately looks at a single name.
 *
 * @returns {number|null} epoch ms, or null when the cookie is session-only / absent / already dead.
 */
export function sessionCookieExpiresAt(cookies, {
  domain = DEFAULT_DOMAIN,
  name = SESSION_COOKIE_NAME,
  now = Date.now(),
} = {}) {
  let best = null;
  for (const cookie of Array.isArray(cookies) ? cookies : []) {
    if (String(cookie?.name ?? '').trim() !== name) continue;
    if (!domainMatches(cookie.domain, domain)) continue;
    if (typeof cookie.value !== 'string' || !cookie.value) continue;
    // `expires` is seconds since epoch; -1 (or 0) means "session cookie" — no expiry to report.
    const expires = Number(cookie.expires);
    if (!Number.isFinite(expires) || expires <= 0) continue;
    const ms = Math.round(expires * 1000);
    // A stale duplicate (same name, other path) must not win over the live one.
    if (ms <= now) continue;
    if (best === null || ms > best) best = ms;
  }
  return best;
}

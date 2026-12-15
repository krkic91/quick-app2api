/**
 * Plan B for consumer accounts: the upstream may only accept a browser session cookie
 * (no loopback OAuth). Cookies are secrets, so they are never written to state.json in
 * clear text — they live in an AES-256-GCM vault file next to (but separate from) the
 * plain credentials, and are hydrated into memory only for the duration of a request.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { validateQuickWsUrl } from './ws-endpoint.mjs';
import { resolveSessionStatus } from './session-status.mjs';
const VAULT_FILE = 'sessions.enc.json';
const KEY_FILE = 'session.key';
const ALGO = 'aes-256-gcm';

function fail(code, message, status = 400) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

/** RFC 6265 Expires / Max-Age → earliest expiry epoch ms (null when the cookie is a session cookie). */
const NON_SESSION_COOKIE = /^(_ga|_gid|_gat|_fbp|_gcl|ajs_|amplitude|intercom|optimizely|mp_|hj|drift|__hs|_clck|_clsk|AMCV|s_ecid)/i;
const EXPIRY_ATTRIBUTES = new Set(['max-age', 'expires']);
/**
 * Attributes that belong to the cookie written BEFORE them. Needed by `parseSessionCookieExpiry`:
 * without this set, `aws-ds-access-token=T; Path=/; Expires=…` was read as "the cookie is now
 * `path`", so the real `Expires` looked like it belonged to someone else and the answer was `null`.
 * Measured before the fix: `Path=/` and `Domain=…` both made the parse return null (Neon review
 * R40b). `Secure`/`HttpOnly` carry no `=` and never reached the name branch anyway.
 */
const COOKIE_ATTRIBUTES = new Set([
  'expires', 'max-age', 'path', 'domain', 'secure', 'httponly', 'samesite', 'priority', 'partitioned',
]);
const SESSION_NAME_HINT = /(session|auth|sid|token|jwt)/i;

/**
 * The cookie whose lifetime IS the AWS session's lifetime (HANDOFF §24.9-1 / §25.4, measured 12.0h).
 * Kept separate from the regexes above because it is metadata, not matching logic.
 */
export const SESSION_COOKIE_NAME = 'aws-ds-access-token';

/**
 * Floor guard (§25.4): `qs-nonce` and `cwr_s` live 30 minutes while `aws-ds-access-token` was
 * measured at 12.0h, so a session expiry under an hour is the WRONG cookie — keeping it would
 * schedule a refresh every 30 minutes (a storm). Values already in the past are NOT clamped:
 * "this session is dead" is real information and cannot cause a storm.
 */
const SESSION_EXPIRY_FLOOR_MS = 60 * 60 * 1000;

/**
 * RFC 6265 Expires / Max-Age → earliest expiry epoch ms.
 *
 * A copied "Cookie:" header normally has no attributes, so this is best-effort: attributes are
 * applied only when the same header also carries a session-bearing cookie name, and analytics
 * cookies are ignored so their short TTL cannot force an account into reauth_required.
 */
export function parseCookieExpiry(cookieHeader, now = Date.now(), { names = null } = {}) {
  const header = String(cookieHeader ?? '');
  const allow = names ? new Set(names.map((n) => String(n).toLowerCase())) : null;

  let earliest = Infinity;
  let hasSessionCookie = allow ? allow.size > 0 : false;
  const pending = [];

  for (const pair of header.split(';')) {
    const [rawName, ...rest] = pair.split('=');
    const name = rawName.trim().toLowerCase();
    if (!name) continue;
    const value = rest.join('=').trim();

    if (EXPIRY_ATTRIBUTES.has(name)) {
      pending.push({ name, value });
      continue;
    }
    if (NON_SESSION_COOKIE.test(name)) continue;
    const isSessionName = SESSION_NAME_HINT.test(name) || (allow ? allow.has(name) : false);
    if (isSessionName) hasSessionCookie = true;
  }

  if (!hasSessionCookie) return null;

  for (const { name, value } of pending) {
    if (name === 'max-age') {
      const seconds = Number(value);
      if (Number.isFinite(seconds)) earliest = Math.min(earliest, now + seconds * 1000);
    } else {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) earliest = Math.min(earliest, parsed);
    }
  }

  return Number.isFinite(earliest) ? earliest : null;
}

/**
 * Expiry of `aws-ds-access-token` ONLY — never the earliest expiry in the header (§25.4).
 *
 * `parseCookieExpiry` above answers "has anything in this header died yet?" and therefore takes the
 * minimum over every `Expires=`/`Max-Age=` attribute, which on a real header is a 30-minute nonce.
 * This answers the different question the TTL work needs: "when does the AWS session itself die?".
 * An `Expires=`/`Max-Age=` attribute is attributed to the cookie it trails (Set-Cookie shape), so a
 * `qs-nonce; Expires=…` block can never be mistaken for the session's expiry.
 *
 * Normal `Cookie:` headers carry no attributes at all, so this legitimately returns `null` for a
 * pasted cURL — the authoritative value there is the CDP jar (`sessionCookieExpiresAt`,
 * `scripts/lib/cdp-cookies.mjs`), passed in by the keeper.
 *
 * @returns {number|null} epoch ms, or null when the header says nothing about that cookie.
 */
export function parseSessionCookieExpiry(cookieHeader, now = Date.now(), { name = SESSION_COOKIE_NAME } = {}) {
  const target = String(name).toLowerCase();
  const header = String(cookieHeader ?? '');
  if (!header) return null;

  let current = null;
  let found = null;
  let foundMaxAge = null;
  // NOT split on ',': `Expires=Wed, 21 Oct 2026 07:28:00 GMT` contains one, so splitting would cut the
  // date in half and silently lose the expiry. `;` is the separator both a `Cookie:` header and a
  // single `Set-Cookie` value use (Neon review round 2).
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    // `Secure` / `HttpOnly` have no `=`: an attribute, never a cookie name.
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim().toLowerCase();
    const value = pair.slice(idx + 1).trim();
    if (!key) continue;
    if (COOKIE_ATTRIBUTES.has(key)) {
      // An attribute describes the cookie it TRAILS. `Path`/`Domain`/`SameSite` must not be mistaken
      // for "the next cookie starts here" — that mistake made `…token=T; Path=/; Expires=…` return
      // null, because the expiry then looked like it belonged to a cookie named `path`.
      if (key === 'max-age' || key === 'expires') {
        if (current !== target) continue;
        // `Max-Age=` with an empty value would become `Number('') === 0` ⇒ "expired 1970", which is a
        // fabricated answer rather than a missing one (Neon review round 2).
        if (value === '') continue;
        if (key === 'max-age') {
          const seconds = Number(value);
          if (!Number.isFinite(seconds)) continue;
          foundMaxAge = now + seconds * 1000;
        } else {
          const parsed = Date.parse(value);
          if (!Number.isFinite(parsed)) continue;
          found = parsed;
        }
      }
      continue;
    }
    current = key;
  }

  // RFC 6265 §5.3: `Max-Age` wins over `Expires` when both describe the same cookie.
  if (typeof foundMaxAge === 'number') return foundMaxAge;
  return typeof found === 'number' ? found : null;
}

/**
 * Decide what `sessionExpiresAt` to persist, applying the floor guard and never losing a known value
 * on a partial (`wsUrl`-only) update. Returns `{ value, ignored }` so the caller can warn once.
 */
export function resolveSessionExpiresAt({
  explicit = undefined,
  cookieHeader = null,
  previous = null,
  cookieWasProvided = false,
  now = Date.now(),
  floorMs = SESSION_EXPIRY_FLOOR_MS,
} = {}) {
  const explicitMs = Number(explicit);
  const candidate = Number.isFinite(explicitMs) && explicitMs > 0
    ? explicitMs
    : parseSessionCookieExpiry(cookieHeader, now);

  if (typeof candidate !== 'number') {
    // Nothing new was learned. A wsUrl-only update must keep the stored value; a fresh cookie that
    // says nothing replaces it, because the old value described the OLD cookie.
    return { value: cookieWasProvided ? null : (typeof previous === 'number' ? previous : null), ignored: null, rejected: null };
  }
  const remaining = candidate - now;
  if (remaining > 0 && remaining < floorMs) {
    const minutes = Math.round(remaining / 60_000);
    return {
      // Not stored (§25.4: a 30-minute value must never become a refresh schedule — that is the storm).
      value: cookieWasProvided ? null : (typeof previous === 'number' ? previous : null),
      ignored: { code: 'SESSION_EXPIRY_BELOW_FLOOR', remainingMin: minutes },
      // ...but not thrown away either (Neon review R40b): "we saw 45 minutes and refused it" is a
      // different fact from "we know nothing", and only the first one is actionable next time.
      rejected: { code: 'SESSION_EXPIRY_BELOW_FLOOR', remainingMin: minutes, at: now },
    };
  }
  return { value: candidate, ignored: null, rejected: null };
}

/** Redact every cookie value while keeping the names (safe for logs and the admin UI). */
export function redactCookieHeader(cookieHeader) {
  const header = String(cookieHeader ?? '').trim();
  if (!header) return '';
  return header.split(';').map((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return pair.trim();
    const name = pair.slice(0, idx).trim();
    return `${name}=***`;
  }).filter(Boolean).join('; ');
}

export function summarizeCookieNames(cookieHeader) {
  return String(cookieHeader ?? '')
    .split(';')
    .map((pair) => pair.split('=')[0].trim())
    .filter(Boolean)
    .slice(0, 12);
}

export class SessionVault {
  constructor({ dataDir, now = () => Date.now(), allowLoopbackWs = false } = {}) {
    if (!dataDir) throw new TypeError('SessionVault requires dataDir');
    this.dataDir = path.resolve(dataDir);
    this.vaultPath = path.join(this.dataDir, VAULT_FILE);
    this.keyPath = path.join(this.dataDir, KEY_FILE);
    this.now = now;
    // Loopback `ws://` is only for the offline fake-wsproxy tests; production stays wss-only.
    this.allowLoopbackWs = allowLoopbackWs === true;
    this.#key = null;
    this.#entries = null;
  }

  #key;
  #entries;

  async #loadKey() {
    if (this.#key) return this.#key;

    // Preferred: operator-supplied key (env / secret manager). Falls back to the 0600 key file.
    const fromEnv = process.env.QUICK_VAULT_KEY;
    if (fromEnv) {
      const decoded = Buffer.from(fromEnv, 'base64');
      if (decoded.length !== 32) throw fail('SESSION_VAULT_INVALID', 'QUICK_VAULT_KEY must be 32 bytes base64-encoded');
      this.#key = decoded;
      return this.#key;
    }

    await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    try {
      const st = await fs.lstat(this.keyPath);
      if (st.isSymbolicLink() || !st.isFile()) throw fail('SESSION_VAULT_UNSAFE', 'Session key file is not a regular file');
      this.#key = await fs.readFile(this.keyPath);
      if (this.#key.length !== 32) throw fail('SESSION_VAULT_INVALID', 'Session key must be 32 bytes');
      return this.#key;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      const key = crypto.randomBytes(32);
      const fh = await fs.open(this.keyPath, fsSync.constants.O_WRONLY | fsSync.constants.O_CREAT | fsSync.constants.O_EXCL, 0o600);
      try {
        await fh.writeFile(key);
        await fh.sync();
      } finally {
        await fh.close();
      }
      this.#key = key;
      return key;
    }
  }

  async #loadEntries() {
    if (this.#entries) return this.#entries;
    await this.#loadKey();
    try {
      const st = await fs.lstat(this.vaultPath);
      if (st.isSymbolicLink() || !st.isFile()) throw fail('SESSION_VAULT_UNSAFE', 'Session vault is not a regular file');
      const raw = JSON.parse(await fs.readFile(this.vaultPath, 'utf8'));
      this.#entries = raw && typeof raw.entries === 'object' && raw.entries ? raw.entries : {};
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      this.#entries = {};
    }
    return this.#entries;
  }

  async #saveEntries() {
    const payload = `${JSON.stringify({ version: 1, entries: this.#entries ?? {} }, null, 2)}\n`;
    const tmp = `${this.vaultPath}.${process.pid}.${this.now()}.tmp`;
    const fh = await fs.open(tmp, fsSync.constants.O_WRONLY | fsSync.constants.O_CREAT | fsSync.constants.O_EXCL, 0o600);
    try {
      await fh.writeFile(payload, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fs.rename(tmp, this.vaultPath);
  }

  #seal(plaintext) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ALGO, this.#key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return {
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: ciphertext.toString('base64'),
    };
  }

  #open(record) {
    try {
      const decipher = crypto.createDecipheriv(ALGO, this.#key, Buffer.from(record.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(record.data, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      throw fail('SESSION_VAULT_DECRYPT_FAILED', 'Stored session could not be decrypted', 500);
    }
  }

  /**
   * Store the browser session for an account; returns metadata only (never the secrets).
   *
   * `wsUrl` is sealed together with the cookie because its `mbtc` query parameter is a
   * short-lived bearer token for the `wsproxy` socket (docs/HANDOFF.md §11.4.2).
   */
  async put(accountId, {
    cookieHeader = null,
    csrfToken = null,
    wsUrl = null,
    label = null,
    expiresAt = undefined,
    // §25.4 (D-rẻ): when `aws-ds-access-token` dies. Supplied by the keeper from the CDP jar (the
    // only authoritative source: a pasted `Cookie:` header carries no attributes), otherwise derived
    // from the header. Plaintext metadata on purpose — it is a timestamp, not a secret.
    sessionExpiresAt = undefined,
    // The AWS account id from the wsUrl path. Not a secret (it is already printed by the Admin UI)
    // and it makes "this record now points at a different AWS account" visible (review R11-C).
    upstreamAccountId = undefined,
    // Review R32 / Neon P1-3: the caller may have already observed an auth failure (a live turn
    // answering 302/401) and wants the FIRST such timestamp to survive. Written once per cookie.
    firstAuthErrorAt = undefined,
  }) {
    await this.#loadEntries();
    const previous = this.#entries[accountId];
    const previousPayload = previous ? JSON.parse(this.#open(previous)) : null;

    // Partial update: `mbtc` dies within minutes, so re-importing only the fresh wsUrl must not
    // force the operator to paste the whole cookie header again.
    // Distinguish "the caller sent a cookie" from "we fell back to the stored one": only a real
    // cookie re-import resets `cookieHarvestedAt` / `firstAuthErrorAt` (review R32 / Neon P1-3).
    const cookieWasProvided = Boolean(String(cookieHeader ?? '').trim());
    const prevFirstAuthErrorAt = typeof firstAuthErrorAt === 'number' ? firstAuthErrorAt : undefined;
    let value = String(cookieHeader ?? '').trim();
    if (!value) {
      if (!previousPayload) throw fail('SESSION_COOKIE_REQUIRED', 'cookieHeader is required for a new session');
      value = String(previousPayload.cookieHeader ?? '').trim();
    }
    if (!value) throw fail('SESSION_COOKIE_REQUIRED', 'cookieHeader is required');
    if (value.length > 16_384) throw fail('SESSION_COOKIE_TOO_LARGE', 'cookieHeader exceeds 16 KiB');
    if (/[\r\n]/.test(value)) throw fail('SESSION_COOKIE_INVALID', 'cookieHeader must be a single line');

    const providedWs = wsUrl === null || wsUrl === undefined || wsUrl === '' ? null : String(wsUrl).trim();
    const socketUrl = providedWs ?? previousPayload?.wsUrl ?? null;
    if (providedWs !== null) {
      if (providedWs.length > 8_192) throw fail('WS_URL_TOO_LARGE', 'wsUrl exceeds 8 KiB');
      if (/[\r\n]/.test(providedWs)) throw fail('WS_URL_INVALID', 'wsUrl must be a single line');
      const checked = validateQuickWsUrl(providedWs, { allowInsecureLoopback: this.allowLoopbackWs });
      if (!checked.ok) throw fail(checked.code, checked.message);
    }

    // §25.4 (D-rẻ): the one number a future proactive refresh may schedule on. Resolved here, not by
    // the caller, so the "never take the minimum over the whole header" rule applies on every path.
    const expiryResolution = resolveSessionExpiresAt({
      explicit: sessionExpiresAt,
      cookieHeader: value,
      previous: previous?.sessionExpiresAt ?? null,
      cookieWasProvided,
      now: this.now(),
    });
    if (expiryResolution.ignored) {
      // Once per write, never per request: a 30-minute value here means the allowlist (or AWS's own
      // cookie lifetimes) changed. A silent `null` would hide exactly that.
      console.warn(
        `[quick-app2api] session expiry ignored for ${accountId}: ${expiryResolution.ignored.code}`
        + ` (${expiryResolution.ignored.remainingMin} min) — expected ~12h, see HANDOFF §25.4`
      );
    }
    const nextSessionExpiresAt = expiryResolution.value;
    // What was refused, and why — kept as metadata so the UI can say "saw 45 min, refused" instead of
    // the unhelpful "unknown" (Neon review R40b). `null` on a fresh cookie that carried no rejection.
    const nextExpiryRejected = expiryResolution.rejected
      ?? (cookieWasProvided ? null : (previous?.sessionExpiryRejected ?? null));
    const effectiveCsrf = csrfToken ?? previousPayload?.csrfToken ?? null;
    const sealed = this.#seal(JSON.stringify({ cookieHeader: value, csrfToken: effectiveCsrf, wsUrl: socketUrl }));
    this.#entries[accountId] = {
      ...sealed,
      label: typeof label === 'string' ? label.slice(0, 64) : (previous?.label ?? null),
      names: summarizeCookieNames(value),
      expiresAt: Number.isFinite(expiresAt) ? expiresAt : parseCookieExpiry(value, this.now()),
      // §25.4 (D-rẻ): the one number a future proactive refresh may schedule on. Resolved here, not
      // by the caller, so the "never take the minimum" rule applies on every path.
      sessionExpiresAt: nextSessionExpiresAt,
      sessionExpiryRejected: nextExpiryRejected,
      hasWsUrl: socketUrl !== null,
      // Only presence is stored in the clear. The session id and mbtc token stay inside the
      // AEAD-sealed payload so nothing about the socket leaks from the vault file's metadata.
      wsUpdatedAt: providedWs ? this.now() : (previous?.wsUpdatedAt ?? null),
      // Review R32 / Neon P1-3: `cookieHarvestedAt` is deliberately SEPARATE from `wsUpdatedAt`.
      // A partial update may replace only the wsUrl (HANDOFF §7.6), and folding the two together would
      // silently reset the cookie's age — exactly the number the TTL decision depends on. Set only when
      // a full import actually carries a cookie.
      cookieHarvestedAt: cookieWasProvided ? this.now() : (previous?.cookieHarvestedAt ?? null),
      // First observed auth failure since that cookie. Written once (`??`) so a retry storm cannot move
      // the upper bound of the TTL interval; cleared by a fresh cookie below.
      firstAuthErrorAt: cookieWasProvided
        ? null
        : (typeof prevFirstAuthErrorAt === 'number' ? prevFirstAuthErrorAt : (previous?.firstAuthErrorAt ?? null)),
      upstreamAccountId: typeof upstreamAccountId === 'string' && upstreamAccountId
        ? upstreamAccountId.slice(0, 64)
        : (previous?.upstreamAccountId ?? null),
      updatedAt: this.now(),
    };
    await this.#saveEntries();
    const described = this.describe(accountId);
    // Detect a switch of the underlying AWS account BEFORE the new value overwrites the old one, so
    // the caller can warn instead of silently attributing the previous account's usage elsewhere.
    const previousUpstream = previous?.upstreamAccountId ?? null;
    const currentUpstream = this.#entries[accountId]?.upstreamAccountId ?? null;
    return {
      ...described,
      upstreamAccountIdChanged: Boolean(
        previousUpstream && currentUpstream && previousUpstream !== currentUpstream
      ),
      previousUpstreamAccountId: previousUpstream,
    };
  }

  async get(accountId) {
    const entries = await this.#loadEntries();
    const record = entries[accountId];
    if (!record) return null;
    const payload = JSON.parse(this.#open(record));
    return {
      cookieHeader: payload.cookieHeader,
      csrfToken: payload.csrfToken ?? null,
      wsUrl: payload.wsUrl ?? null,
      expiresAt: record.expiresAt ?? null,
      // Metadata, never a secret: the caller uses it to decide *when* to harvest again (§25.4).
      sessionExpiresAt: record.sessionExpiresAt ?? null,
      updatedAt: record.updatedAt ?? null,
    };
  }


  describe(accountId) {
    const record = this.#entries?.[accountId];
    if (!record) return { stored: false };
    const now = this.now();
    const expired = typeof record.expiresAt === 'number' && record.expiresAt <= now;
    const status = resolveSessionStatus({
      expiresAt: record.expiresAt,
      sessionExpiresAt: record.sessionExpiresAt,
    }, { now });
    return {
      stored: true,
      names: record.names ?? [],
      expiresAt: record.expiresAt ?? null,
      // §25.4: expiry of `aws-ds-access-token` alone (≈12h), NOT the earliest expiry in the header
      // (that one is a 30-minute nonce). `null` = unknown, e.g. a session pasted as cURL.
      sessionExpiresAt: record.sessionExpiresAt ?? null,
      sessionExpired: typeof record.sessionExpiresAt === 'number' && record.sessionExpiresAt <= now,
      // One derived state for every UI surface + stats + readiness tests (HANDOFF A, 2026-12-15).
      // `unknown` means "stored session, no usable timestamp" — distinct from `stored: false`.
      sessionState: status.state,
      effectiveExpiresAt: status.effectiveExpiresAt,
      expirySource: status.expirySource,
      // Present only when a value was measured and REFUSED as implausible (<1h). Distinguishes
      // "saw 45 min, refused" from "know nothing" (§25.4 floor guard, Neon review R40b).
      sessionExpiryRejected: record.sessionExpiryRejected ?? null,
      expired,
      hasWsUrl: record.hasWsUrl === true,
      wsUpdatedAt: record.wsUpdatedAt ?? null,
      // Age of the COOKIE (not of the socket): the only meaningful `t0` for a session-TTL decision.
      cookieHarvestedAt: record.cookieHarvestedAt ?? record.updatedAt ?? null,
      firstAuthErrorAt: record.firstAuthErrorAt ?? null,
      upstreamAccountId: record.upstreamAccountId ?? null,
      updatedAt: record.updatedAt ?? null,
    };
  }

  /**
   * Review R32 / Neon P1-3: remember the FIRST auth failure seen since the current cookie.
   *
   * Called when a live turn proves the session dead (302/401). The timestamp is written once per
   * cookie so a retry storm cannot push the upper bound of the TTL interval; `lastAuthErrorAt` (in
   * `credentials`) keeps the most recent one for the UI. Returns the recorded metadata so the caller
   * can log a TTL sample without reading the vault again.
   *
   * Never throws: a failed write must not turn an auth error into a different auth error.
   */
  async recordAuthFailure(accountId, { at = null } = {}) {
    const when = typeof at === 'number' && Number.isFinite(at) ? at : this.now();
    try {
      await this.#loadEntries();
      const record = this.#entries?.[accountId];
      if (!record) return { stored: false, recorded: false };
      if (typeof record.firstAuthErrorAt === 'number') {
        return { ...this.describe(accountId), recorded: false };
      }
      record.firstAuthErrorAt = when;
      await this.#saveEntries();
      return { ...this.describe(accountId), recorded: true };
    } catch {
      return { stored: false, recorded: false };
    }
  }

  async remove(accountId) {
    if (!this.#entries[accountId]) return false;
    delete this.#entries[accountId];
    await this.#saveEntries();
    return true;
  }

  async stats() {
    await this.#loadEntries();
    const now = this.now();
    const ids = Object.keys(this.#entries);
    const expired = ids.filter((id) => {
      const exp = this.#entries[id]?.expiresAt;
      return typeof exp === 'number' && exp <= now;
    });
    // `expired` above stays the legacy cookie-header count (contract compatibility). The effective
    // counters below use the same predicate as describe()/UI so an expired keeper-harvested session
    // (expiresAt null, sessionExpiresAt past) can no longer produce "0 expired".
    let effectiveExpired = 0;
    let expiringSoon = 0;
    let unknownExpiry = 0;
    for (const id of ids) {
      const { state } = resolveSessionStatus(this.#entries[id] ?? {}, { now });
      if (state === 'expired') effectiveExpired += 1;
      else if (state === 'expiring') expiringSoon += 1;
      else if (state === 'unknown') unknownExpiry += 1;
    }
    return {
      stored: ids.length,
      expired: expired.length,
      effectiveExpired,
      expiringSoon,
      unknownExpiry,
      accountIds: ids,
    };
  }

  /** Pull the cookie into memory for one request; marks nothing and writes nothing. */
  async hydrate(accountId) {
    const entry = await this.get(accountId);
    if (!entry) return null;
    if (typeof entry.expiresAt === 'number' && entry.expiresAt <= this.now()) {
      const err = fail('SESSION_COOKIE_EXPIRED', 'Stored browser session has expired; import a fresh cookie', 401);
      err.permanentAuth = true;
      throw err;
    }
    return entry;
  }
}

/**
 * Auth flow for cookie-session upstreams: "refresh" means re-read the sealed cookie,
 * and an expired cookie is a permanent credential failure (account → reauth_required).
 */
export function createCookieAuthFlow({ vault, fallback = null } = {}) {
  if (!vault) throw new TypeError('createCookieAuthFlow requires a vault');
  return {
    async refreshSession(credentials, { signal } = {}) {
      const accountId = credentials?.accountId;
      const entry = accountId ? await vault.hydrate(accountId) : null;
      if (!entry) {
        if (fallback?.refreshSession) return fallback.refreshSession(credentials, signal);
        const err = fail('SESSION_COOKIE_MISSING', 'No browser session stored for this account; import one from the Admin Console', 401);
        err.permanentAuth = true;
        throw err;
      }
      return {
        ...credentials,
        cookieHeader: entry.cookieHeader,
        ...(entry.csrfToken ? { csrfToken: entry.csrfToken } : {}),
        // A fresh wsUrl (with a new `mbtc`) can only come from a new operator import; keeping the
        // stored one here means an expired token also forces one re-import cycle (§11.4.2).
        wsUrl: entry.wsUrl ?? credentials.wsUrl ?? null,
      };
    },

    async probeHealth(credentials, opts = {}) {
      const entry = credentials?.accountId ? await vault.get(credentials.accountId) : null;
      if (!entry) return { valid: false, tier: 'unknown', quota: null };
      const expired = typeof entry.expiresAt === 'number' && entry.expiresAt <= vault.now();
      if (expired) return { valid: false, tier: 'unknown', quota: null };
      if (fallback?.probeHealth) return fallback.probeHealth({ ...credentials, cookieHeader: entry.cookieHeader }, opts);
      return { valid: true, tier: 'unknown', quota: null };
    },
  };
}

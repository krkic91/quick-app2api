/**
 * Does this Chrome profile already hold a Google authentication session? (review R36)
 *
 * Why this exists: a *driven* browser (CDP endpoint open) cannot pass Google's fresh sign-in
 * challenge — `accounts.google.com` answers "This browser or app may not be secure". But a driven
 * browser CAN act on a session that already exists: re-auth of a live account only round-trips a
 * consent/redirect, and that is exactly the case where the single-phase `cdp-clean` path is useful.
 *
 * So the keeper asks this question *before* launching `cdp-clean` on a profile. If the answer is "no
 * Google session", it refuses with an actionable code instead of opening a browser that is guaranteed
 * to fail. That refusal is the guard rail that stops this bug from coming back a fourth time
 * (previously: a fresh profile + CDP, which the UI used to pick as the default).
 *
 * The check is deliberately FAIL-OPEN. A locked/absent database, a renamed cookie, a Chrome that keeps
 * cookies in a different file, or a runtime without `node:sqlite` must never block an operator who
 * knows what they are doing: we only refuse when we positively read the database and positively do not
 * find an auth cookie.
 *
 * Everything here is synchronous on purpose: the guard runs inside `requestRefresh()`, which is called
 * synchronously by the HTTP route and by the tests. Making it async would turn a clean refusal into a
 * 202-then-fail, which is exactly the "silent failure" shape this project keeps removing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/**
 * Which Google cookies actually prove an active sign-in?
 *
 * Two hosts matter, and they carry DIFFERENT auth cookies (verified against three real profiles on
 * this machine plus Google's own cookie documentation, review R38):
 *
 *  - `.google.com`          → `SID` / `HSID` / `SSID` / `APISID` / `SAPISID` and their `__Secure-*`
 *    successors. These are the signed records of "who is signed in and when".
 *  - `accounts.google.com`  → the `LSID` family: `LSID`, `__Host-1PLSID`, `__Host-3PLSID`. This is
 *    the SSO host that actually issues a Quick session, so a profile can be signed in with ONLY
 *    these (measured: `acc_28bb7386cd64` holds both families).
 *
 * Deliberately EXCLUDED — `__Host-GAPS` / `__Host-GAPSTS`. These are device-recognition cookies: they
 * let Google remember a returning browser (fewer "new device" prompts, 2SV trust), they PERSIST
 * ACROSS SIGN-OUT, and they are written just by visiting the sign-in page. Measured on this machine:
 * `acc_3c6a58d19cc2` holds `__Host-GAPS` + `OTZ` + `NID` and NO `SID`/`LSID` family cookie — i.e. it
 * visited `accounts.google.com` and never completed a sign-in. Adding `__Host-GAPS` to this list
 * would therefore turn the guard into a lie that opens `cdp-clean` on exactly the fresh profile the
 * guard exists to refuse (see HANDOFF §24.9-6, where the opposite was briefly believed).
 */
export const GOOGLE_AUTH_COOKIE_NAMES = Object.freeze([
  // `.google.com` — signed-in state for Google services.
  'SID',
  'HSID',
  'SSID',
  'APISID',
  'SAPISID',
  '__Secure-1PSID',
  '__Secure-3PSID',
  '__Secure-1PAPISID',
  '__Secure-3PAPISID',
  // `accounts.google.com` — the SSO session that Quick actually consumes. Missing this family was a
  // real false-negative: a profile signed in only via `accounts.google.com` looked like "no session".
  'LSID',
  '__Host-1PLSID',
  '__Host-3PLSID',
]);

/**
 * Which cookie `host_key` values may prove a Google session?
 *
 * Matched EXACTLY. The query used to be `host_key like '%google.com'`, which also matched
 * `fakegoogle.com` — and `LSID` is a generic name, so one cookie planted by a look-alike host made
 * `hasGoogleSession` true and let `cdp-clean` open a blank profile: the exact case this guard exists
 * to refuse (HANDOFF §23, §24.9-6). A `like` pattern cannot express "this host or a subdomain of it".
 *
 * Both spellings of the domain cookie are listed because Chrome writes a leading dot for cookies set
 * with `Domain=.google.com` and real profiles contain both; `accounts.google.com` is host-only. These
 * are the two hosts the comment above describes, so the code now reads the host it used to only talk
 * about.
 */
export const GOOGLE_HOST_KEYS = Object.freeze(['.google.com', 'google.com', 'accounts.google.com']);
const GOOGLE_HOST_SET = new Set(GOOGLE_HOST_KEYS);

/** Cookies that indicate Google was *visited*, never that a session exists. Logged as evidence only. */
export const GOOGLE_NON_AUTH_COOKIE_NAMES = Object.freeze([
  '__Host-GAPS',
  '__Host-GAPSTS',
  'OTZ',
  'NID',
  'ACCOUNT_CHOOSER',
]);

/**
 * The OTHER IdP a Quick account can use: **AWS Sign-in / AWS SSO** (`.signin.aws`, `*.sso.signin.aws`,
 * `*.aws.amazon.com`). Measured on this machine in profile `acc_1094cfbec688` (`alphajump`, the account
 * that never auto-relogged): persistent cookies `aws-usi-authn` (exp 2027-01 / 2027-03), `awsd2c-token-c`
 * and `awsd2c-token` (exp 2027-12). That is the exact same shape as the Google SSO family: a long-lived
 * IdP session that outlives the 12h Quick cookie, so clicking "Sign in" on quick.aws.com round-trips
 * through the IdP with nobody typing. The gate used to ask only "Google?" — which is why that profile
 * was skipped every tick for a whole day (HANDOFF §32 / C1-waiver).
 */
export const AWS_SIGNIN_AUTH_COOKIE_NAMES = Object.freeze(['aws-usi-authn', 'awsd2c-token-c', 'awsd2c-token']);
export const AWS_SIGNIN_HOST_SUFFIXES = Object.freeze(['signin.aws', 'aws.amazon.com']);
/** An AWS IdP session must outlive the re-login lead (30m) — a session cookie (expires 0) is not enough. */
export const AWS_SIGNIN_MIN_TTL_MS = 30 * 60_000;

/**
 * `host_key` is an AWS Sign-in host iff it IS the suffix or a proper subdomain of it, dot-anchored
 * (`.signin.aws` / `us-east-1.sso.signin.aws` / `.aws.amazon.com`), and never a look-alike such as
 * `evil-signin.aws` or `signin.aws.attacker.test`.
 */
export function isAwsSigninHost(hostKey) {
  const host = String(hostKey ?? '').trim().toLowerCase().replace(/^\./, '');
  if (!host) return false;
  return AWS_SIGNIN_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/** Open the cookie database read-only, or return `null` when that is impossible (fail-open). */
function openCookieDb(file) {
  try {
    const { DatabaseSync } = require('node:sqlite');
    return new DatabaseSync(file, { readOnly: true });
  } catch {
    return null;
  }
}

/**
 * Where a Chromium-family browser may keep the cookie database. Newer builds use
 * `Default/Network/Cookies`; older ones used `Default/Cookies`. Both are checked so a layout change
 * cannot silently turn "no session" into "unknown".
 */
export function cookieDbCandidates(profileDir) {
  return [
    path.join(profileDir, 'Default', 'Network', 'Cookies'),
    path.join(profileDir, 'Default', 'Cookies'),
  ];
}

/** Backwards-compatible single path (the modern one). */
export function cookieDbPath(profileDir) {
  return cookieDbCandidates(profileDir)[0];
}

/**
 * Is there a Google *authentication* cookie in this profile?
 *
 * The three answers are not interchangeable, and getting them backwards is how a guard rail becomes a
 * hole (Neon review R36-1):
 *  - `true`  — read the database and found an auth cookie. A driven browser can act on it.
 *  - `false` — read a database that exists and holds no auth cookie, OR the profile has no cookie
 *    database at all. An absent file is not "unknown": a profile that has never stored a cookie has
 *    certainly never signed in to Google. Treating ENOENT as "unknown" would let `cdp-clean` open a
 *    fresh profile through the exact hole this guard exists to close.
 *  - `null`  — the database exists but could not be read (locked by a running Chrome, corrupt,
 *    unreadable schema). Only this case fails open, because we genuinely do not know.
 *
 * @returns {{hasGoogleSession: boolean|null, names: string[], reason: string, dbState: string, dbPath: string|null}}
 */
export function detectGoogleSession(profileDir, { exists = fs.existsSync, open = openCookieDb } = {}) {
  if (!profileDir) {
    return {
      hasGoogleSession: null, names: [], reason: 'NO_PROFILE_DIR', dbState: 'missing', dbPath: null,
      hasAwsSigninSession: null, awsNames: [], awsExpiredNames: [], awsReason: 'NO_PROFILE_DIR',
    };
  }
  const file = cookieDbCandidates(profileDir).find((candidate) => exists(candidate)) ?? null;
  if (!file) {
    // No database anywhere in the profile. Google has never written an auth cookie here — this is a
    // FRESH profile, not an undetermined one. Report `false` so the guard refuses `cdp-clean`.
    return {
      hasGoogleSession: false, names: [], reason: 'COOKIE_DB_ABSENT', dbState: 'missing', dbPath: null,
      hasAwsSigninSession: false, awsNames: [], awsExpiredNames: [], awsReason: 'COOKIE_DB_ABSENT',
    };
  }
  const db = open(file);
  if (!db) {
    // The file is there but SQLite refused: locked mid-write, corrupt, or a different format. This is
    // the only genuinely undetermined case, and it must never block an operator.
    return {
      hasGoogleSession: null, names: [], reason: 'COOKIE_DB_UNREADABLE', dbState: 'unreadable', dbPath: file,
      hasAwsSigninSession: null, awsNames: [], awsExpiredNames: [], awsReason: 'COOKIE_DB_UNREADABLE',
    };
  }
  let rows;
  let expiredNames = [];
  try {
    rows = db
      .prepare('select host_key, name, cast(expires_utc as text) as expires_text, is_persistent from cookies')
      .all();
    // The filter below is what protects a real database, and it is applied again on every row on
    // purpose: this module is tested by injecting a fake `open()` that returns rows regardless of the
    // SQL, so the query is not the thing a test can verify. Both IdP families are filtered exactly
    // (Google hosts by a fixed set, AWS Sign-in hosts by a dot-anchored suffix) — no `like` alone.
    rows = rows.filter((row) => GOOGLE_HOST_SET.has(String(row?.host_key ?? '')) || isAwsSigninHost(row?.host_key));
    // Chrome stores expiry as microseconds since 1601-01-01. That value exceeds
    // `Number.MAX_SAFE_INTEGER`, so node:sqlite refuses to return it as a number — it is selected as
    // TEXT above and compared as BigInt. Getting this wrong made every real profile look "unreadable",
    // which is the fail-open branch, so it silently disabled the whole guard on this machine.
    const nowMicros = BigInt(Date.now() + 11_644_473_600_000) * 1_000n;
    const isAlive = (row) => {
      if (row?.expires_text === null || row?.expires_text === undefined) return true;
      let expires;
      try {
        expires = BigInt(row.expires_text);
      } catch {
        return true; // unparseable ⇒ do not claim it is dead
      }
      return expires === 0n || expires > nowMicros;
    };
    // An AWS Sign-in session is strict on purpose: it must be a PERSISTENT cookie with a real future
    // expiry beyond the re-login lead. A session cookie (expires 0) disappears when Chrome closes, so
    // it can never make the next `cdp-clean` launch succeed — counting it would be the same
    // "claim a session the driven browser cannot use" bug in a new place.
    const isAliveAwsIdp = (row) => {
      if (row?.is_persistent === 0 || row?.is_persistent === false || row?.is_persistent === '0') return false;
      if (row?.expires_text === null || row?.expires_text === undefined) return false;
      let expires;
      try {
        expires = BigInt(row.expires_text);
      } catch {
        return false;
      }
      return expires > nowMicros + BigInt(AWS_SIGNIN_MIN_TTL_MS) * 1_000n;
    };
    const googleRows = rows.filter((row) => GOOGLE_HOST_SET.has(String(row?.host_key ?? '')));
    const awsRows = rows.filter((row) => isAwsSigninHost(row?.host_key));
    const wanted = new Set(GOOGLE_AUTH_COOKIE_NAMES);
    const nonAuth = new Set(GOOGLE_NON_AUTH_COOKIE_NAMES);
    const auth = googleRows.filter((row) => wanted.has(row?.name));
    const alive = auth.filter(isAlive);
    expiredNames = [...new Set(auth.filter((row) => !isAlive(row)).map((row) => row.name))].sort();
    const names = [...new Set(alive.map((row) => row.name))].sort();
    // `visited` is published on purpose. If a refusal ever looks wrong, the next question is always
    // "was Google merely visited, or actually signed in?" — and the answer must come from the log, not
    // from guessing. It carries names only, and never changes `hasGoogleSession`.
    const visited = [...new Set(googleRows.filter((row) => nonAuth.has(row?.name)).map((row) => row.name))].sort();
    const awsWanted = new Set(AWS_SIGNIN_AUTH_COOKIE_NAMES);
    const awsAuth = awsRows.filter((row) => awsWanted.has(row?.name));
    const awsAlive = awsAuth.filter(isAliveAwsIdp);
    const awsExpiredNames = [...new Set(awsAuth.filter((row) => !isAliveAwsIdp(row)).map((row) => row.name))].sort();
    const awsNames = [...new Set(awsAlive.map((row) => row.name))].sort();
    const awsReason = awsNames.length > 0
      ? 'AWS_SIGNIN_SESSION_OK'
      : (awsAuth.length > 0 ? 'AWS_SIGNIN_SESSION_EXPIRED_OR_NOT_PERSISTENT' : 'NO_AWS_SIGNIN_COOKIE');
    return {
      hasGoogleSession: names.length > 0,
      names,
      expiredNames,
      visited,
      hasAwsSigninSession: awsNames.length > 0,
      awsNames,
      awsExpiredNames,
      awsReason,
      reason: names.length > 0 ? 'OK' : (expiredNames.length > 0 ? 'GOOGLE_AUTH_EXPIRED' : 'NO_GOOGLE_AUTH_COOKIE'),
      dbState: 'ok',
      dbPath: file,
    };
  } catch {
    return {
      hasGoogleSession: null, names: [], reason: 'COOKIE_DB_UNREADABLE', dbState: 'unreadable', dbPath: file,
      hasAwsSigninSession: null, awsNames: [], awsExpiredNames: [], awsReason: 'COOKIE_DB_UNREADABLE',
    };
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

/**
 * One question, both IdPs: does this profile hold a usable long-lived IdP session — Google SSO **or**
 * AWS Sign-in? That is what the keeper's auto re-login actually needs; asking "Google?" skipped every
 * AWS-Sign-in account (handoff §32 / C1-waiver). `null` = undetermined (DB unreadable), never "no".
 */
export function detectIdpSession(profileDir, deps = {}) {
  const g = detectGoogleSession(profileDir, deps);
  const google = g.hasGoogleSession === true;
  const aws = g.hasAwsSigninSession === true;
  const undetermined = g.hasGoogleSession === null || g.hasAwsSigninSession === null;
  return {
    hasIdpSession: google || aws ? true : (undetermined ? null : false),
    idp: google ? 'google' : (aws ? 'aws-signin' : null),
    names: google ? g.names : (aws ? g.awsNames : []),
    reason: google ? 'OK' : (aws ? 'AWS_SIGNIN_SESSION_OK'
      : (undetermined ? g.reason : (g.awsReason === 'AWS_SIGNIN_SESSION_EXPIRED_OR_NOT_PERSISTENT' ? g.awsReason : g.reason))),
    google: g.hasGoogleSession,
    awsSignin: g.hasAwsSigninSession,
    awsNames: g.awsNames ?? [],
    googleReason: g.reason,
    awsReason: g.awsReason,
    dbState: g.dbState,
    dbPath: g.dbPath,
  };
}

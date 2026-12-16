/**
 * Shared keeper configuration (gateway + sidecar).
 *
 * The gateway must never spawn Chrome, but it does need two things from the same source of truth:
 * the keeper's loopback URL and the shared Bearer token. The token is read from the environment or
 * from a 0600 file inside the private data directory, so `npm run keeper:init` can hand both sides
 * the same secret without copy/paste (and without ever putting it in state.json).
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_KEEPER_PORT = 18993;
export const KEEPER_TOKEN_FILE = 'keeper.token';
/** Directory name of the pre-R24 shared profile; reserved so cleanup can never eat a real account. */
export const LEGACY_PROFILE_DIRNAME = 'quick';
export const MIN_TOKEN_LENGTH = 24;

export function defaultDataDir(env = process.env, homedir = os.homedir()) {
  const configured = String(env.GATEWAY_DATA_DIR ?? '').trim();
  if (configured && configured !== 'none') return configured;
  return path.join(homedir, '.quick-app2api');
}

export function keeperTokenPath(dataDir = defaultDataDir()) {
  return path.join(dataDir, KEEPER_TOKEN_FILE);
}

/** Read the shared secret: `QUICK_KEEPER_TOKEN` wins, then the generated file. */
export function readKeeperToken({ env = process.env, dataDir = defaultDataDir(env) } = {}) {
  const fromEnv = String(env.QUICK_KEEPER_TOKEN ?? '').trim();
  if (fromEnv) return { token: fromEnv, source: 'env' };
  try {
    const raw = fs.readFileSync(keeperTokenPath(dataDir), 'utf8').trim();
    if (raw) return { token: raw, source: 'file' };
  } catch {
    /* not generated yet */
  }
  return { token: null, source: 'none' };
}

/** Create (or rotate) the shared token file with 0600 permissions. */
export async function writeKeeperToken({ dataDir = defaultDataDir(), token = null } = {}) {
  await fsp.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const secret = token ?? crypto.randomBytes(32).toString('base64url');
  const file = keeperTokenPath(dataDir);
  await fsp.writeFile(file, `${secret}\n`, { mode: 0o600 });
  try {
    await fsp.chmod(file, 0o600);
  } catch {
    /* Windows: ACLs from the parent directory apply */
  }
  return { token: secret, file };
}

/** Dedicated Chrome profile: never the daily browser profile (Neon R9-2). */
export function defaultProfileDir({
  env = process.env,
  platform = process.platform,
  homedir = os.homedir(),
  localAppData = env.LOCALAPPDATA,
} = {}) {
  const configured = String(env.QUICK_KEEPER_PROFILE ?? '').trim();
  if (configured) return path.resolve(configured);
  if (platform === 'win32') {
    const base = localAppData && localAppData.trim() ? localAppData : path.join(homedir, 'AppData', 'Local');
    return path.join(base, 'quick-app2api', 'profiles', 'quick');
  }
  return path.join(homedir, '.quick-app2api', 'chrome-profile');
}

export function keeperListenUrl(env = process.env) {
  const raw = String(env.QUICK_KEEPER_URL ?? '').trim();
  return raw || `http://127.0.0.1:${DEFAULT_KEEPER_PORT}`;
}

export function gatewayUrl(env = process.env) {
  const raw = String(env.QUICK_GATEWAY ?? '').trim();
  return raw || 'http://127.0.0.1:18990';
}

function positiveInt(value, fallback, { min = 1, max = 24 * 60 * 60 * 1000 } = {}) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) return fallback;
  return n;
}

/**
 * Lead time before `sessionExpiresAt` at which the gateway asks the keeper to auto re-login
 * (`needs: 'reauth_due'`). Shared by gateway /work and keeper config so the two cannot drift.
 */
export function reauthLeadMs(env = process.env) {
  return positiveInt(env.QUICK_KEEPER_REAUTH_LEAD_MS, 30 * 60_000, { min: 5 * 60_000, max: 4 * 60 * 60_000 });
}

/** Directory that CONTAINS one profile per account. */
export function keeperProfileRoot({
  env = process.env,
  platform = process.platform,
  homedir = os.homedir(),
  localAppData = env.LOCALAPPDATA,
} = {}) {
  const configured = String(env.QUICK_KEEPER_PROFILE ?? '').trim();
  if (configured) return path.resolve(configured);
  if (platform === 'win32') {
    const base = localAppData && localAppData.trim() ? localAppData : path.join(homedir, 'AppData', 'Local');
    return path.join(base, 'quick-app2api', 'profiles');
  }
  return path.join(homedir, '.quick-app2api', 'chrome-profiles');
}

/**
 * The single shared profile used before R24 (`<root>/quick`, or the legacy `%TEMP%\qs-cdp` for the
 * CLI). It still holds the first account's SSO cookies, so the keeper removes it once at startup
 * (review R24-C) to stop it from signing every new account in as the old one.
 */
export function legacySharedProfile({
  env = process.env,
  platform = process.platform,
  homedir = os.homedir(),
  localAppData = env.LOCALAPPDATA,
} = {}) {
  const configured = String(env.QUICK_KEEPER_PROFILE ?? '').trim();
  if (configured) return null; // an explicit root has no known legacy sibling
  if (platform === 'win32') {
    const base = localAppData && localAppData.trim() ? localAppData : path.join(homedir, 'AppData', 'Local');
    return path.join(base, 'quick-app2api', 'profiles', 'quick');
  }
  return path.join(homedir, '.quick-app2api', 'chrome-profile');
}

/**
 * One Chrome profile PER ACCOUNT (review R24-A).
 *
 * A single shared profile meant Chrome always reopened signed in as the first AWS account, so adding
 * a second account harvested the first one's cookies again and the gateway (correctly) refused the
 * duplicate. Per-account profiles also preserve the useful part: once an account has signed in (and
 * trusted the device), later refreshes of THAT account are silent.
 *
 * The account id is sanitized, never interpolated raw (review R24-D): ids come from the gateway, but
 * a single bad character would let a request escape the base directory.
 */
export function profileDirForAccount(baseDir, accountId) {
  const raw = String(accountId ?? '').trim();
  // `quick` is the pre-R24 shared profile path: using it as an account id would make the keeper's
  // legacy cleanup delete that account's live profile on every restart (review R25-B).
  if (raw.toLowerCase() === LEGACY_PROFILE_DIRNAME) {
    const err = new Error(`"${LEGACY_PROFILE_DIRNAME}" is reserved for the legacy shared Chrome profile`);
    err.code = 'KEEPER_PROFILE_ID_INVALID';
    throw err;
  }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(raw)) {
    const err = new Error(`Invalid account id for a Chrome profile: ${raw.slice(0, 32) || '(empty)'}`);
    err.code = 'KEEPER_PROFILE_ID_INVALID';
    throw err;
  }
  const dir = path.join(baseDir, raw);
  const base = path.resolve(baseDir);
  // Belt and braces: the resolved path must sit directly under the base directory.
  if (!path.resolve(dir).startsWith(base + path.sep)) {
    const err = new Error('Resolved profile path escaped the keeper profile root');
    err.code = 'KEEPER_PROFILE_ID_INVALID';
    throw err;
  }
  return dir;
}

/**
 * Full keeper config. `token` may be null: the HTTP server refuses to start without one, and the
 * gateway simply reports the keeper as "not configured".
 */
export function readKeeperConfig(env = process.env) {
  const token = readKeeperToken({ env });
  const modeRaw = String(env.QUICK_KEEPER_MODE ?? 'reactive').trim().toLowerCase();
  const mode = ['off', 'reactive'].includes(modeRaw) ? modeRaw : 'reactive';
  const maxLaunchesPerHour = positiveInt(env.QUICK_KEEPER_MAX_LAUNCHES, 10, { min: 1, max: 120 });
  const maxInteractiveLaunchesPerHour = positiveInt(env.QUICK_KEEPER_MAX_INTERACTIVE_LAUNCHES, 16, { min: 1, max: 120 });
  const configuredTotal = positiveInt(env.QUICK_KEEPER_MAX_TOTAL_LAUNCHES, 24, { min: 1, max: 240 });
  // The global ceiling is deliberately independent: configuring it below a sub-budget just makes
  // it bind earlier (valid policy, e.g. total 5/h with interactive 16/h for a quiet host).
  const maxTotalLaunchesPerHour = configuredTotal;
  const autoReloginFlag = String(env.QUICK_KEEPER_AUTO_RELOGIN ?? '1').trim().toLowerCase();
  const autoRelogin = !['0', 'false', 'off', 'no'].includes(autoReloginFlag);
  const leadMs = reauthLeadMs(env);
  const maxAutoReloginPerDay = positiveInt(env.QUICK_KEEPER_AUTO_RELOGIN_DAILY_CAP, 3, { min: 1, max: 20 });
  return {
    url: keeperListenUrl(env),
    gateway: gatewayUrl(env),
    token: token.token,
    tokenSource: token.source,
    // Root that holds one profile directory per account (`<root>/<accountId>`). Anything set via
    // QUICK_KEEPER_PROFILE is treated as the ROOT; the legacy single-profile path becomes one child.
    profileRoot: keeperProfileRoot(env),
    // The pre-R24 shared profile (one profile for every account). Cleaned up once at startup.
    legacyProfileDir: legacySharedProfile(env),
    chromePath: String(env.QUICK_KEEPER_CHROME ?? '').trim() || null,
    armed: String(env.QUICK_KEEPER_ARMED ?? '').trim() === '1',
    // Kill switch for locked-down hosts: only the boot env var may arm automation.
    disallowRuntimeArm: String(env.QUICK_KEEPER_DISALLOW_RUNTIME_ARM ?? '').trim() === '1',
    // Review R34 (Neon + QuickPro): `mode: 'login'` opens a CDP-driven Chrome, which is the state a
    // third-party IdP refuses. No UI surface can reach it any more, so it is off unless an operator
    // explicitly opts in for debugging / a non-Google IdP. Default OFF is the safe direction.
    allowCdpLogin: String(env.QUICK_KEEPER_ALLOW_CDP_LOGIN ?? '').trim() === '1',
    // Review R36: escape hatch for the guard that refuses `cdp-clean` on a profile without a Google
    // session. The check reads the cookie SQLite database and fails OPEN (a locked or renamed DB can
    // never block an operator), so this exists only for the day Google changes the cookie names and
    // produces a false positive. Default OFF: the guard rail is the whole point.
    allowCdpFreshLogin: String(env.QUICK_KEEPER_ALLOW_CDP_FRESH_LOGIN ?? '').trim() === '1',
    mode,
    pollMs: positiveInt(env.QUICK_KEEPER_POLL_MS, 20_000, { min: 5_000, max: 10 * 60_000 }),
    loginTimeoutMs: positiveInt(env.QUICK_KEEPER_LOGIN_TIMEOUT_MS, 5 * 60_000, { min: 30_000, max: 60 * 60_000 }),
    harvestTimeoutMs: positiveInt(env.QUICK_KEEPER_HARVEST_TIMEOUT_MS, 30_000, { min: 5_000, max: 5 * 60_000 }),
    maxLaunchesPerHour: maxLaunchesPerHour,
    maxInteractiveLaunchesPerHour,
    maxTotalLaunchesPerHour,
    maxInteractivePerAccountPerHour: positiveInt(env.QUICK_KEEPER_MAX_INTERACTIVE_PER_ACCOUNT, 4, { min: 1, max: 60 }),
    maxTotalPerAccountPerHour: positiveInt(env.QUICK_KEEPER_MAX_PER_ACCOUNT, 6, { min: 1, max: 120 }),
    cooldownMs: positiveInt(env.QUICK_KEEPER_COOLDOWN_MS, 60_000, { min: 5_000, max: 60 * 60_000 }),
    // Auto re-login for Google-SSO profiles (HANDOFF B7, unfrozen 2026-12-16). Default ON when
    // reactive; QUICK_KEEPER_AUTO_RELOGIN=0/off/false disables it without touching state.json.
    autoRelogin,
    reauthLeadMs: leadMs,
    maxAutoReloginPerDay,
  };
}

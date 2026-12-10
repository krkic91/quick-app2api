/**
 * Keeper state machine + launch governor (review R10-F).
 *
 * One place decides whether a browser may start, how failures back off, and what the Admin UI
 * shows. Kept pure (injected clock) because these are the rules that are expensive to get wrong:
 *  - an IdP redirect means "a human must sign in" — zero retries, never a surprise Chrome window;
 *  - transient failures back off 30s → 2m → 10m, then park in `stale`;
 *  - one browser at a time, at most one launch per minute, at most ten per hour (WAF protection).
 */

export const KEEPER_STATES = Object.freeze([
  'unconfigured',   // no Chrome/profile/token yet
  'waiting_login',  // headed window open, waiting for the human
  'live',           // a session was harvested successfully
  'refreshing',     // headless refresh in flight
  'stale',          // last attempt failed (transient) or the session is near expiry
  'needs_login',    // AWS Signin / SSO must be redone by a human
]);

export const KEEPER_MODES = Object.freeze(['off', 'reactive']);
export const DEFAULT_TRANSIENT_BACKOFF_MS = Object.freeze([30_000, 120_000, 600_000]);
/** Runtime arming window: long enough for a human + MFA, short enough that a forgotten arm expires. */
export const MIN_RUNTIME_ARM_MS = 60_000;
export const MAX_RUNTIME_ARM_MS = 15 * 60_000;

export class KeeperConflict extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'KeeperConflict';
    this.code = code;
    this.status = 409;
    Object.assign(this, extra);
  }
}

export function createKeeperState({
  now = Date.now,
  cooldownMs = 60_000,
  maxLaunchesPerHour = 10,
  transientBackoffMs = DEFAULT_TRANSIENT_BACKOFF_MS,
  mode = 'reactive',
  armed = false,
} = {}) {
  if (!KEEPER_MODES.includes(mode)) throw new TypeError(`Unknown keeper mode: ${mode}`);

  let state = armed ? 'stale' : 'unconfigured';
  let stateReason = armed ? 'ARMED_NO_SESSION' : 'NOT_ARMED';
  // Runtime arm (review R11-B): the UI can arm the keeper for one interactive sign-in without
  // restarting the sidecar. It expires on its own; `QUICK_KEEPER_ARMED=1` stays the "always armed"
  // switch for fully unattended setups.
  let armedUntil = 0;
  const isArmed = () => armed || now() < armedUntil;
  let busy = false;
  let activeAccountId = null;
  let activeMode = null;
  let lastAttemptAt = null;
  let lastSuccessAt = null;
  let lastError = null;
  let nextAttemptAt = null;
  let consecutiveFailures = 0;
  let launches = [];
  let lastSession = null; // {accountId, cookieCount, hasWsUrl, capturedAt} — metadata only

  const pruneLaunches = () => {
    const cutoff = now() - 60 * 60 * 1000;
    launches = launches.filter((at) => at > cutoff);
  };

  const clearBusy = () => {
    busy = false;
    activeAccountId = null;
    activeMode = null;
  };

  return {
    get armed() {
      return isArmed();
    },
    get mode() {
      return mode;
    },

    /**
     * Arm for a bounded window. Clamped so a bug (or a stale tab) cannot leave automation on.
     * @param {{ ttlMs?: number }} [opts]
     */
    arm({ ttlMs = MAX_RUNTIME_ARM_MS } = {}) {
      const ttl = Math.min(Math.max(Number(ttlMs) || MAX_RUNTIME_ARM_MS, MIN_RUNTIME_ARM_MS), MAX_RUNTIME_ARM_MS);
      armedUntil = Math.max(armedUntil, now() + ttl);
      if (state === 'unconfigured') {
        state = 'stale';
        stateReason = 'ARMED_NO_SESSION';
      }
      return this.snapshot();
    },

    /** Explicit disarm (used by tests and by `--disarm` on the CLI). */
    disarm() {
      armed = false;
      armedUntil = 0;
      if (state === 'stale' && !lastSuccessAt) {
        state = 'unconfigured';
        stateReason = 'NOT_ARMED';
      }
      return this.snapshot();
    },

    setMode(next) {
      if (!KEEPER_MODES.includes(next)) throw new TypeError(`Unknown keeper mode: ${next}`);
      mode = next;
      return this.snapshot();
    },

    snapshot() {
      return {
        state,
        reason: stateReason,
        mode,
        armed: isArmed(),
        armedUntil: armedUntil > now() ? armedUntil : null,
        busy,
        activeAccountId,
        activeMode,
        lastAttemptAt,
        lastSuccessAt,
        lastError,
        nextAttemptAt,
        consecutiveFailures,
        launchesLastHour: (pruneLaunches(), launches.length),
        lastSession,
      };
    },

    /** Would a launch be allowed right now? Never launches: the caller starts the browser. */
    canLaunch({ manual = false } = {}) {
      if (!isArmed()) {
        return {
          ok: false,
          code: 'KEEPER_NOT_ARMED',
          message: 'Keeper is not armed — arm it from the Admin UI ("Arm for 15 minutes") or start it with QUICK_KEEPER_ARMED=1',
        };
      }
      if (busy) return { ok: false, code: 'KEEPER_BUSY', message: 'A browser session is already in flight' };
      if (state === 'needs_login' && !manual) {
        return {
          ok: false,
          code: 'KEEPER_NEEDS_LOGIN',
          message: 'AWS sign-in expired — re-authenticate in the browser (automatic retries are disabled)',
        };
      }
      if (nextAttemptAt !== null && now() < nextAttemptAt && !manual) {
        return {
          ok: false,
          code: 'KEEPER_BACKOFF',
          message: `Backing off for ${Math.ceil((nextAttemptAt - now()) / 1000)}s after a failed attempt`,
          retryAfterMs: Math.max(0, nextAttemptAt - now()),
        };
      }
      const last = launches[launches.length - 1];
      if (!manual && last !== undefined && now() - last < cooldownMs) {
        return {
          ok: false,
          code: 'KEEPER_COOLDOWN',
          message: `One launch per ${Math.round(cooldownMs / 1000)}s`,
          retryAfterMs: Math.max(0, cooldownMs - (now() - last)),
        };
      }
      pruneLaunches();
      if (launches.length >= maxLaunchesPerHour) {
        return {
          ok: false,
          code: 'KEEPER_RATE_LIMITED',
          message: `More than ${maxLaunchesPerHour} browser launches in the last hour`,
        };
      }
      return { ok: true };
    },

    begin({ accountId, mode: opMode }) {
      const check = this.canLaunch({ manual: false });
      // `begin` is called right after the caller verified with `canLaunch`; re-check defensively so
      // two concurrent HTTP requests cannot both start Chrome.
      if (!check.ok && check.code === 'KEEPER_BUSY') throw new KeeperConflict(check.code, check.message);
      busy = true;
      activeAccountId = accountId ?? null;
      activeMode = opMode;
      lastAttemptAt = now();
      launches.push(lastAttemptAt);
      // `seed` is an interactive sign-in without a debug socket (Neon R31): a human is looking at a
      // Chrome window, so it belongs in the same "waiting for human" state as `login` rather than
      // reporting a refresh nobody can watch.
      // `cdp-clean` is a diagnosis run of an interactive sign-in: a human is looking at the window.
      const interactive = opMode === 'login' || opMode === 'seed' || opMode === 'cdp-clean';
      state = interactive ? 'waiting_login' : 'refreshing';
      stateReason = interactive ? 'WAITING_FOR_HUMAN' : 'REFRESHING';
      return this.snapshot();
    },

    succeed({ accountId = null, cookieNames = [], hasWsUrl = false, capturedAt = null } = {}) {
      clearBusy();
      state = 'live';
      stateReason = 'SESSION_HARVESTED';
      lastSuccessAt = now();
      lastError = null;
      nextAttemptAt = null;
      consecutiveFailures = 0;
      lastSession = {
        accountId,
        cookieCount: Array.isArray(cookieNames) ? cookieNames.length : 0,
        cookieNames: Array.isArray(cookieNames) ? [...cookieNames].sort() : [],
        hasWsUrl: Boolean(hasWsUrl),
        capturedAt: capturedAt ?? now(),
      };
      return this.snapshot();
    },

    /**
     * @param {{code: string, reason?: string, idp?: boolean, transient?: boolean}} failure
     */
    fail({ code, reason = null, idp = false } = {}) {
      clearBusy();
      lastError = { code, reason, at: now() };
      if (idp) {
        // Terminal until a human signs in: no retry storm against AWS Signin.
        state = 'needs_login';
        stateReason = reason ?? 'AWS_SIGNIN_REQUIRED';
        nextAttemptAt = null;
        consecutiveFailures = 0;
        return this.snapshot();
      }
      consecutiveFailures += 1;
      state = 'stale';
      stateReason = reason ?? code;
      const step = transientBackoffMs[Math.min(consecutiveFailures - 1, transientBackoffMs.length - 1)];
      nextAttemptAt = now() + step;
      return this.snapshot();
    },

    /** Operator cancelled (or the login window timed out without an IdP redirect). */
    cancel({ reason = 'CANCELLED' } = {}) {
      clearBusy();
      state = 'stale';
      stateReason = reason;
      lastError = { code: 'KEEPER_CANCELLED', reason, at: now() };
      nextAttemptAt = null;
      return this.snapshot();
    },

    /** Test/CLI affordance: forget the backoff window. */
    clearBackoff() {
      nextAttemptAt = null;
      consecutiveFailures = 0;
      if (state === 'stale') {
        state = lastSuccessAt ? 'live' : 'stale';
        stateReason = lastSuccessAt ? 'BACKOFF_CLEARED' : 'ARMED_NO_SESSION';
      }
      return this.snapshot();
    },
  };
}

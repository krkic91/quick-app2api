/**
 * Keeper state machine + launch governor (review R10-F; split budgets HANDOFF B 2026-12-15).
 *
 * One place decides whether a browser may start, how failures back off, and what the Admin UI
 * shows. Kept pure (injected clock) because these are the rules that are expensive to get wrong:
 *  - an IdP redirect means "a human must sign in" — zero retries, never a surprise Chrome window;
 *  - transient failures back off 30s → 2m → 10m, then park in `stale`;
 *  - one browser at a time, at most one automatic launch per minute;
 *  - automatic refresh storms and operator sign-ins have SEPARATE hourly budgets:
 *      * auto:        maxLaunchesPerHour (default 10/h)  — the R10-C WAF guard;
 *      * interactive: maxInteractiveLaunchesPerHour (16/h) — seed / cdp-clean / login + UI refresh;
 *      * total:       maxTotalLaunchesPerHour (24/h) — hard ceiling across both;
 *      * per-account: interactive 4/h and total 6/h, so one broken account cannot drain the pool.
 *    Every rejection carries `retryAfterMs` + the binding budget/count so the UI can say when.
 *
 * Why split: on 2026-12-15 three accounts = 10 launches (2 failed refreshes + 2 failed seeds +
 * 3 seed+refresh pairs), so the 4th sign-in hit the auto ceiling. A `seed` run is two launches
 * (clean Chrome, then the automatic harvest after the window closes); the second launch is part of
 * the same human transaction and is reserved by a single-use `seedTicket` so a successful sign-in
 * can never be stranded by the per-account cap.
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

const HOUR_MS = 60 * 60 * 1000;
/** How long a fresh `seed` may wait for its harvest refresh before the reservation lapses. */
export const SEED_TICKET_TTL_MS = 5 * 60 * 1000;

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
  maxInteractiveLaunchesPerHour = 16,
  maxTotalLaunchesPerHour = 24,
  maxInteractivePerAccountPerHour = 4,
  maxTotalPerAccountPerHour = 6,
  maxAutoReloginPerDay = 3,
  autoReloginWindowMs = 24 * 60 * 60 * 1000,
  transientBackoffMs = DEFAULT_TRANSIENT_BACKOFF_MS,
  mode = 'reactive',
  armed = false,
} = {}) {
  if (!KEEPER_MODES.includes(mode)) throw new TypeError(`Unknown keeper mode: ${mode}`);
  // Direct callers (tests, future config readers) must not be able to pass 0/NaN/negative and get
  // an infinite capacity or a NaN retryAfterMs; mirror config positiveInt's contract here.
  const safeLimit = (value, fallback) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 ? Math.min(n, 10_000) : fallback;
  };
  maxLaunchesPerHour = safeLimit(maxLaunchesPerHour, 10);
  maxInteractiveLaunchesPerHour = safeLimit(maxInteractiveLaunchesPerHour, 16);
  maxTotalLaunchesPerHour = safeLimit(maxTotalLaunchesPerHour, 24);
  maxInteractivePerAccountPerHour = safeLimit(maxInteractivePerAccountPerHour, 4);
  maxTotalPerAccountPerHour = safeLimit(maxTotalPerAccountPerHour, 6);
  maxAutoReloginPerDay = safeLimit(maxAutoReloginPerDay, 3);
  autoReloginWindowMs = (Number.isFinite(Number(autoReloginWindowMs)) && Number(autoReloginWindowMs) >= 60_000)
    ? Number(autoReloginWindowMs)
    : 24 * 60 * 60 * 1000;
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
  let autoLaunches = [];
  let interactiveLaunches = [];
  let totalLaunches = [];
  const perAccountLaunches = new Map(); // accountId -> [{ at, budget }]
  const seedTickets = new Map(); // accountId -> expiresAt (single-use post-seed harvest permit)
  const autoReloginAttempts = new Map(); // accountId -> [timestamps] over autoReloginWindowMs
  let lastSession = null; // {accountId, cookieCount, hasWsUrl, capturedAt} — metadata only

  const pruneAt = (ts) => {
    const cutoff = ts - HOUR_MS;
    autoLaunches = autoLaunches.filter((at) => at > cutoff);
    interactiveLaunches = interactiveLaunches.filter((at) => at > cutoff);
    totalLaunches = totalLaunches.filter((at) => at > cutoff);
    for (const [accountId, entries] of perAccountLaunches) {
      const kept = entries.filter((entry) => entry.at > cutoff);
      if (kept.length > 0) perAccountLaunches.set(accountId, kept);
      else perAccountLaunches.delete(accountId);
    }
    for (const [accountId, expiresAt] of seedTickets) {
      if (!(expiresAt > ts)) seedTickets.delete(accountId);
    }
    const reloginCutoff = ts - autoReloginWindowMs;
    for (const [accountId, attempts] of autoReloginAttempts) {
      const kept = attempts.filter((at) => at > reloginCutoff);
      if (kept.length > 0) autoReloginAttempts.set(accountId, kept);
      else autoReloginAttempts.delete(accountId);
    }
  };

  /**
   * How long until `entries + reservations` frees enough room for `need` new launches.
   * Each timestamp expires one hour after it was recorded; each ticket reservation expires at its
   * own deadline. Simulating the sorted expiry events is exact even when both kinds pile up.
   */
  const waitForCapacity = ({ entries, ticketExpirations = [], limit, need, ts }) => {
    const events = [
      ...entries.map((at) => at + HOUR_MS),
      ...ticketExpirations,
    ].sort((a, b) => a - b);
    const allowed = limit - need;
    if (events.length <= allowed) return 0;
    const index = events.length - allowed - 1;
    return Math.max(1000, Math.min(HOUR_MS, events[index] - ts));
  };

  const clearBusy = () => {
    busy = false;
    activeAccountId = null;
    activeMode = null;
  };

  const budgetLabel = (kind) => ({
    auto: 'Automatic',
    interactive: 'Interactive',
    total: 'Hourly total',
    'account-interactive': 'Per-account interactive',
    'account-total': 'Per-account',
    'auto-relogin-daily': 'Auto re-login daily',
  }[kind] ?? 'Browser');

  const stateApi = {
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
      const ts = now();
      pruneAt(ts);
      return {
        state,
        reason: stateReason,
        mode,
        armed: isArmed(),
        armedUntil: armedUntil > ts ? armedUntil : null,
        busy,
        activeAccountId,
        activeMode,
        lastAttemptAt,
        lastSuccessAt,
        lastError,
        nextAttemptAt,
        consecutiveFailures,
        // Legacy combined counter kept for the Admin UI/contract; the split is additive.
        launchesLastHour: totalLaunches.length,
        autoLaunchesLastHour: autoLaunches.length,
        interactiveLaunchesLastHour: interactiveLaunches.length,
        reservedInteractive: seedTickets.size,
        limits: {
          autoPerHour: maxLaunchesPerHour,
          interactivePerHour: maxInteractiveLaunchesPerHour,
          totalPerHour: maxTotalLaunchesPerHour,
          interactivePerAccountPerHour: maxInteractivePerAccountPerHour,
          totalPerAccountPerHour: maxTotalPerAccountPerHour,
          autoReloginPerDay: maxAutoReloginPerDay,
        },
        autoRelogin: {
          capPerDay: maxAutoReloginPerDay,
          windowMs: autoReloginWindowMs,
          attemptsByAccount: Object.fromEntries(
            [...autoReloginAttempts].map(([accountId, attempts]) => [accountId, attempts.length])
          ),
        },
        lastSession,
      };
    },

    /**
     * Would a launch be allowed right now? Never launches: the caller starts the browser.
     * `budget` is decided by the ENTRY POINT (poller = auto, operator/HTTP = interactive), never by
     * the request body. `ticket` marks the single post-seed harvest (already reserved at seed time).
     * `autoRelogin` marks a keeper-initiated background re-login (daily per-account cap + allowed
     * past the global needs_login gate, because one failed account must not starve the others).
     */
    canLaunch({
      manual = false,
      accountId = null,
      budget = null,
      ticket = false,
      reserveHarvest = false,
      autoRelogin = false,
    } = {}) {
      if (!isArmed()) {
        return {
          ok: false,
          code: 'KEEPER_NOT_ARMED',
          message: 'Keeper is not armed — arm it from the Admin UI ("Arm for 15 minutes") or start it with QUICK_KEEPER_ARMED=1',
        };
      }
      if (busy) return { ok: false, code: 'KEEPER_BUSY', message: 'A browser session is already in flight' };
      // Auto re-login may run after a previous headless failure parked the global state in
      // `needs_login`; per-account daily cap + sticky wrong-account block are its circuit breaker.
      if (state === 'needs_login' && !manual && !autoRelogin) {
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
      const ts = now();
      pruneAt(ts);
      const last = totalLaunches[totalLaunches.length - 1];
      if (!manual && last !== undefined && ts - last < cooldownMs) {
        return {
          ok: false,
          code: 'KEEPER_COOLDOWN',
          message: `One launch per ${Math.round(cooldownMs / 1000)}s`,
          retryAfterMs: Math.max(0, cooldownMs - (ts - last)),
        };
      }

      const resolvedBudget = budget ?? (manual ? 'interactive' : 'auto');
      // A valid post-seed ticket already reserved its slot at seed time; consuming it is guaranteed
      // so a completed interactive sign-in can never be stranded by the per-account/hour ceiling.
      if (ticket && accountId && seedTickets.has(accountId)) return { ok: true, ticket: true };

      // A `seed` run is followed by its harvest refresh, so it needs room for BOTH launches up front.
      const need = reserveHarvest ? 2 : 1;
      const failures = [];
      if (autoRelogin && accountId) {
        const attempts = autoReloginAttempts.get(accountId) ?? [];
        if (attempts.length >= maxAutoReloginPerDay) {
          const retryAfterMs = Math.max(
            1_000,
            Math.min(autoReloginWindowMs, attempts[0] + autoReloginWindowMs - ts),
          );
          failures.push({
            kind: 'auto-relogin-daily',
            used: attempts.length,
            limit: maxAutoReloginPerDay,
            retryAfterMs,
          });
        }
      }
      const evaluate = ({ entries, ticketExpirations = [], limit, kind }) => {
        const used = entries.length + ticketExpirations.length;
        if (used + need > limit) {
          failures.push({
            kind,
            used,
            limit,
            retryAfterMs: waitForCapacity({ entries, ticketExpirations, limit, need, ts }),
          });
        }
      };
      const allTicketExpirations = [...seedTickets.values()];

      if (resolvedBudget === 'interactive') {
        evaluate({
          entries: interactiveLaunches,
          ticketExpirations: allTicketExpirations,
          limit: maxInteractiveLaunchesPerHour,
          kind: 'interactive',
        });
        if (accountId) {
          const entries = (perAccountLaunches.get(accountId) ?? [])
            .filter((entry) => entry.budget === 'interactive')
            .map((entry) => entry.at);
          const ticketExpirations = seedTickets.has(accountId) ? [seedTickets.get(accountId)] : [];
          evaluate({
            entries,
            ticketExpirations,
            limit: maxInteractivePerAccountPerHour,
            kind: 'account-interactive',
          });
        }
      } else {
        evaluate({
          entries: autoLaunches,
          limit: maxLaunchesPerHour,
          kind: 'auto',
        });
      }
      evaluate({
        entries: totalLaunches,
        ticketExpirations: allTicketExpirations,
        limit: maxTotalLaunchesPerHour,
        kind: 'total',
      });
      if (accountId) {
        const entries = (perAccountLaunches.get(accountId) ?? []).map((entry) => entry.at);
        const ticketExpirations = seedTickets.has(accountId) ? [seedTickets.get(accountId)] : [];
        evaluate({
          entries,
          ticketExpirations,
          limit: maxTotalPerAccountPerHour,
          kind: 'account-total',
        });
      }

      if (failures.length > 0) {
        // All constraints must pass; the operator waits for the slowest one to free a slot.
        failures.sort((a, b) => b.retryAfterMs - a.retryAfterMs);
        const worst = failures[0];
        const minutes = Math.max(1, Math.ceil(worst.retryAfterMs / 60_000));
        return {
          ok: false,
          code: 'KEEPER_RATE_LIMITED',
          message: `${budgetLabel(worst.kind)} launch limit reached (${worst.used}/${worst.limit} in the last hour) `
            + `— try again in ${minutes} min`,
          retryAfterMs: worst.retryAfterMs,
          budget: worst.kind,
          used: worst.used,
          limit: worst.limit,
        };
      }
      return { ok: true };
    },

    begin({ accountId, mode: opMode, budget = null, ticket = false, autoRelogin = false } = {}) {
      const resolvedBudget = budget ?? (
        opMode === 'seed' || opMode === 'login' || opMode === 'cdp-clean' ? 'interactive' : 'auto'
      );
      // Atomic check + charge: callers may have pre-checked, but this re-check is authoritative so
      // two concurrent HTTP requests can never both spend the same slot.
      const check = this.canLaunch({
        manual: true,
        accountId,
        budget: resolvedBudget,
        ticket,
        reserveHarvest: opMode === 'seed',
        autoRelogin,
      });
      if (!check.ok) {
        throw new KeeperConflict(check.code, check.message, {
          retryAfterMs: check.retryAfterMs ?? null,
          budget: check.budget ?? null,
          used: check.used ?? null,
          limit: check.limit ?? null,
        });
      }
      const ts = now();
      pruneAt(ts);
      if (accountId && (ticket || opMode === 'seed')) seedTickets.delete(accountId);
      busy = true;
      activeAccountId = accountId ?? null;
      activeMode = opMode;
      lastAttemptAt = ts;
      totalLaunches.push(ts);
      if (resolvedBudget === 'interactive') interactiveLaunches.push(ts);
      else autoLaunches.push(ts);
      if (accountId) {
        const list = perAccountLaunches.get(accountId) ?? [];
        list.push({ at: ts, budget: resolvedBudget });
        perAccountLaunches.set(accountId, list);
        if (autoRelogin) {
          const attempts = autoReloginAttempts.get(accountId) ?? [];
          attempts.push(ts);
          autoReloginAttempts.set(accountId, attempts);
        }
      }
      // `seed` is an interactive sign-in without a debug socket (Neon R31): a human is looking at a
      // Chrome window, so it belongs in the same "waiting for human" state as `login` rather than
      // reporting a refresh nobody can watch.
      // `cdp-clean` is a diagnosis run of an interactive sign-in: a human is looking at the window.
      const interactive = opMode === 'login' || opMode === 'seed' || opMode === 'cdp-clean';
      state = interactive ? 'waiting_login' : 'refreshing';
      stateReason = interactive ? 'WAITING_FOR_HUMAN' : 'REFRESHING';
      return this.snapshot();
    },

    /**
     * A `seed` window closed (or timed out after sign-in): reserve the single harvest refresh slot.
     * The ticket is single-use, tied to this account, and expires after 5 minutes.
     */
    markSeedReady(accountId, { ttlMs = SEED_TICKET_TTL_MS } = {}) {
      const ts = now();
      pruneAt(ts);
      if (accountId) {
        const ttl = Math.max(1000, Number(ttlMs) || SEED_TICKET_TTL_MS);
        seedTickets.set(accountId, ts + ttl);
      }
      return this.snapshot();
    },

    hasSeedTicket(accountId) {
      if (!accountId) return false;
      pruneAt(now());
      return seedTickets.has(accountId);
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

  return stateApi;
}

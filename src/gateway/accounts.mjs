import crypto from 'node:crypto';
import { isPermanentAuthRefreshError } from '../quick-wire/auth-flow.mjs';
import {
  MAX_ACCOUNTS,
  MAX_API_KEYS,
  CANONICAL_MODELS,
  DEFAULT_SETTINGS,
  createAccountRecord,
  validateSettingsPatch,
} from './state.mjs';
import { validateProxyUrl, redactProxyUrl } from './outbound-proxy.mjs';
import { constantTimeEqual, hashApiKey, generateApiKeySecret } from './security.mjs';

/**
 * Manages account lifecycle, API keys, settings, single-flight session refreshes,
 * and backend-verified per-model states.
 */
export class AccountManager {
  constructor({
    stateStore = null,
    authFlow,
    refreshTimeoutMs = 15_000,
    onSettingsChange = null,
    // Optional: stamps the first auth failure per cookie into the sealed vault (review R32 / Neon P1-3).
    // Optional keeps every existing test and embedder working unchanged.
    sessionVault = null,
  } = {}) {
    if (!authFlow) throw new TypeError('AccountManager requires authFlow');
    this.stateStore = stateStore;
    this.sessionVault = sessionVault;
    this.authFlow = authFlow;
    this.refreshTimeoutMs = refreshTimeoutMs;
    this.onSettingsChange = onSettingsChange;
    /** @type {Map<string, ReturnType<typeof createAccountRecord>>} */
    this.accounts = new Map();
    /** @type {Array<{ id: string, label: string, hash: string, prefix: string, secret: string | null, createdAt: number, revokedAt: number | null }>} */
    this.apiKeys = [];
    /** @type {typeof DEFAULT_SETTINGS} */
    this.settings = { ...DEFAULT_SETTINGS };
    /** @type {Map<string, Promise<any>>} Single-flight refresh coalescing map (runtime-only) */
    this.inflightRefreshes = new Map();
  }

  async load() {
    if (!this.stateStore) return { reconciledOrphans: 0 };
    const loaded = await this.stateStore.load();
    this.accounts = loaded.accounts;
    this.apiKeys = loaded.apiKeys;
    this.settings = loaded.settings ?? { ...DEFAULT_SETTINGS };
    this.onSettingsChange?.(this.settings);
    return { reconciledOrphans: loaded.reconciledOrphans ?? 0 };
  }

  async persist() {
    if (!this.stateStore) return;
    await this.stateStore.save(this.accounts, this.apiKeys, this.settings);
  }

  async updateSettings(patch) {
    this.settings = validateSettingsPatch(patch, this.settings);
    await this.persist();
    this.onSettingsChange?.(this.settings);
    return { ...this.settings };
  }

  async addAccount(accountId, opts = {}) {
    if (!accountId || typeof accountId !== 'string') {
      throw new TypeError('accountId must be a non-empty string');
    }
    if (!this.accounts.has(accountId) && this.accounts.size >= MAX_ACCOUNTS) {
      const err = new Error(`Account limit reached (${MAX_ACCOUNTS})`);
      err.code = 'ACCOUNT_LIMIT';
      err.status = 409;
      throw err;
    }
    const record = createAccountRecord(accountId, opts);
    this.accounts.set(accountId, record);
    await this.persist();
    return record;
  }

  /**
   * Update mutable admin fields only. Strictly rejects attempts to spoof provider-verified states.
   */
  async updateAccount(accountId, patch = {}) {
    const record = this.accounts.get(accountId);
    if (!record) {
      const err = new Error(`Unknown account: ${accountId}`);
      err.code = 'ACCOUNT_NOT_FOUND';
      err.status = 404;
      throw err;
    }
    const FORBIDDEN_FIELDS = ['modelStates', 'subscription', 'quota', 'authState', 'verified'];
    for (const f of FORBIDDEN_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(patch, f)) {
        const err = new Error(`Provider state field cannot be mutated via PATCH: ${f}`);
        err.code = 'UNSUPPORTED_ACCOUNT_FIELD';
        err.status = 400;
        throw err;
      }
    }
    if (patch.label !== undefined) {
      if (typeof patch.label !== 'string' || !patch.label.trim()) {
        const err = new Error('label must be a non-empty string');
        err.code = 'INVALID_ACCOUNT_FIELD';
        err.status = 400;
        throw err;
      }
      record.label = patch.label.trim().slice(0, 128);
    }
    if (patch.enabled !== undefined) {
      if (typeof patch.enabled !== 'boolean') {
        const err = new Error('enabled must be a boolean');
        err.code = 'INVALID_ACCOUNT_FIELD';
        err.status = 400;
        throw err;
      }
      record.adminState = patch.enabled ? 'enabled' : 'disabled';
    }
    if (patch.proxyUrl !== undefined) {
      record.proxyUrl = validateProxyUrl(patch.proxyUrl);
    }
    if (patch.maxConcurrency !== undefined) {
      if (!Number.isInteger(patch.maxConcurrency) || patch.maxConcurrency < 1 || patch.maxConcurrency > 8) {
        const err = new Error('maxConcurrency must be an integer 1..8');
        err.code = 'INVALID_ACCOUNT_FIELD';
        err.status = 400;
        throw err;
      }
      record.maxConcurrency = patch.maxConcurrency;
    }
    await this.persist();
    return this.toSafeAccountView(record);
  }

  async deleteAccount(accountId) {
    if (!this.accounts.has(accountId)) {
      const err = new Error(`Unknown account: ${accountId}`);
      err.code = 'ACCOUNT_NOT_FOUND';
      err.status = 404;
      throw err;
    }
    this.accounts.delete(accountId);
    await this.persist();
    return { deleted: true, accountId };
  }

  getAccount(accountId) {
    return this.accounts.get(accountId) ?? null;
  }

  listAccounts() {
    return Array.from(this.accounts.values());
  }

  toSafeAccountView(record) {
    return {
      accountId: record.accountId,
      label: record.label,
      proxyUrl: redactProxyUrl(record.proxyUrl),
      maxConcurrency: record.maxConcurrency,
      adminState: record.adminState,
      authState: record.authState,
      modelStates: record.modelStates,
      subscription: record.subscription,
      quota: record.quota,
      // Live-socket readiness for the Admin UI. Booleans only — cookie/wsUrl stay in the vault.
      browserSession: Boolean(record.credentials?.cookieSession || record.credentials?.cookieHeader),
      hasWsUrl: Boolean(record.credentials?.wsUrl),
      // A live-mode account with no sealed session cannot serve a turn; the UI turns this into a
      // "No session — Sign in" action instead of leaving the operator with a silent dead account
      // (review R12-B). `authState` alone is not enough: new accounts start `signed_in`.
      hasSession: Boolean(record.credentials?.cookieSession || record.credentials?.cookieHeader),
      liveRequired: record.credentials?.liveRequired === true,
      inFlight: record.runtime?.inFlight ?? 0,
    };
  }

  listSafeAccounts() {
    return this.listAccounts().map((r) => this.toSafeAccountView(r));
  }

  // --- Client API Keys ---

  async createApiKey(label = 'Client Key') {
    if (this.apiKeys.length >= MAX_API_KEYS) {
      const err = new Error(`API key limit reached (${MAX_API_KEYS})`);
      err.code = 'KEY_LIMIT';
      err.status = 409;
      throw err;
    }
    const id = `key_${crypto.randomBytes(8).toString('hex')}`;
    const secret = generateApiKeySecret();
    const record = {
      id,
      label: String(label || 'Client Key').trim().slice(0, 64),
      hash: hashApiKey(secret),
      prefix: secret.slice(0, 14) + '...',
      secret,
      createdAt: Date.now(),
      revokedAt: null,
    };
    this.apiKeys.push(record);
    await this.persist();
    return { id: record.id, label: record.label, prefix: record.prefix, createdAt: record.createdAt, key: secret };
  }

  listActiveApiKeys() {
    return this.apiKeys
      .filter((k) => !k.revokedAt)
      .map((k) => ({
        id: k.id,
        label: k.label,
        prefix: k.prefix,
        createdAt: k.createdAt,
        revealable: Boolean(k.secret),
      }));
  }

  revealApiKey(keyId) {
    const found = this.apiKeys.find((k) => k.id === keyId && !k.revokedAt);
    if (!found) {
      const err = new Error(`Active API key not found: ${keyId}`);
      err.code = 'KEY_NOT_FOUND';
      err.status = 404;
      throw err;
    }
    if (!found.secret) {
      const err = new Error('Legacy hash-only key cannot be revealed');
      err.code = 'KEY_NOT_REVEALABLE';
      err.status = 409;
      throw err;
    }
    return { id: found.id, label: found.label, key: found.secret };
  }

  async revokeApiKey(keyId) {
    const found = this.apiKeys.find((k) => k.id === keyId && !k.revokedAt);
    if (!found) {
      const err = new Error(`Active API key not found: ${keyId}`);
      err.code = 'KEY_NOT_FOUND';
      err.status = 404;
      throw err;
    }
    found.revokedAt = Date.now();
    found.secret = null;
    await this.persist();
    return { revoked: true, id: keyId };
  }

  verifyApiKeySecret(providedSecret) {
    if (!providedSecret || typeof providedSecret !== 'string') return null;
    const providedHash = hashApiKey(providedSecret);
    for (const k of this.apiKeys) {
      if (k.revokedAt) continue;
      if (constantTimeEqual(k.hash, providedHash)) {
        return k.id;
      }
    }
    return null;
  }

  // --- Single-flight Auth Refresh & Backend Model Verification ---

  async refreshSingleFlight(accountId) {
    if (this.inflightRefreshes.has(accountId)) {
      return this.inflightRefreshes.get(accountId);
    }
    const record = this.accounts.get(accountId);
    if (!record) {
      const err = new Error(`Unknown account: ${accountId}`);
      err.code = 'ACCOUNT_NOT_FOUND';
      err.status = 404;
      throw err;
    }
    const priorAuthState = record.authState;
    record.authState = 'refreshing';

    const refreshPromise = (async () => {
      try {
        // Refresh inside the cross-process lock so a rotated refresh token is never
        // reused by a second process (IdP reuse-detection would revoke the whole family).
        const refreshOnce = async () => {
          const latest = (await this.stateStore?.loadCredentials?.(accountId)) ?? null;
          // Vault is the single source of truth for the expiry (C3); `latest` from credentials.json
          // never carries it. Read the vault metadata when available so an out-of-band re-login is
          // picked up instead of being masked by a stale RAM mirror.
          let vaultMeta = null;
          try {
            vaultMeta = this.sessionVault?.describe?.(accountId) ?? null;
          } catch {
            vaultMeta = null;
          }
          const vaultStored = vaultMeta?.stored === true;
          const numOrNull = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
          const vaultExpiry = vaultStored ? numOrNull(vaultMeta.sessionExpiresAt) : null;
          const ramExpiry = numOrNull(record.credentials?.sessionExpiresAt);
          const latestExpiry = numOrNull(latest?.sessionExpiresAt);
          // Precedence: value returned by the refresh itself, then vault, then disk latest, then RAM.
          const pickSessionExpiresAt = (explicit) => numOrNull(explicit)
            ?? vaultExpiry
            ?? latestExpiry
            ?? ramExpiry;

          if (latest?.refreshToken && latest.refreshToken !== record.credentials.refreshToken) {
            // Another process already rotated the token: adopt it instead of calling the IdP. The
            // expiry is still resolved from the vault/RAM because credentials.json strips it (C3).
            return {
              adopted: true,
              credentials: {
                ...record.credentials,
                ...latest,
                sessionExpiresAt: pickSessionExpiresAt(latest?.sessionExpiresAt),
              },
            };
          }
          const updated = await this.authFlow.refreshSession(latest ?? record.credentials, {
            signal: AbortSignal.timeout(this.refreshTimeoutMs),
          });
          // §34.12: a provider-token refresh replaces the *token*, not the browser session, so the
          // expiry must survive the spread. Dropping it would silently disable the §34.9 skip for every
          // account that ever refreshed a provider token (fail-OPEN — back to routing to a dead session).
          // 2026-12-16 regression: `latest` comes from credentials.json, where C3 strips
          // `sessionExpiresAt`; taking the expiry only from `latest` wrote `null` into the RAM
          // mirror and made an EXPIRED session look "unknown ⇒ eligible" in /ready. A refresh that
          // itself returns a newer expiry wins; otherwise the vault/RAM mirror is preserved.
          return {
            adopted: false,
            credentials: {
              ...(latest ?? record.credentials),
              ...updated,
              sessionExpiresAt: pickSessionExpiresAt(updated?.sessionExpiresAt),
              accountId,
            },
          };
        };

        const applyAndPersist = async () => {
          const outcome = await refreshOnce();
          record.credentials = { ...outcome.credentials, accountId };
          record.authState = 'signed_in';
          // Persist while still holding the lock: otherwise a second process could read the
          // old refresh token and trigger the provider's reuse detection.
          await this.persist();
          return record.credentials;
        };

        return this.stateStore?.withLock
          ? await this.stateStore.withLock(applyAndPersist)
          : await applyAndPersist();
      } catch (err) {
        if (isPermanentAuthRefreshError(err)) {
          record.authState = 'reauth_required';
          await this.persist();
        } else {
          record.authState = priorAuthState === 'refreshing' ? 'signed_in' : priorAuthState;
        }
        throw err;
      } finally {
        this.inflightRefreshes.delete(accountId);
      }
    })();

    this.inflightRefreshes.set(accountId, refreshPromise);
    return refreshPromise;
  }

  /**
   * Mark an account as needing a fresh browser session. Called when the live socket keeps failing
   * with `auth_expired` after the single refresh attempt, so the UI shows `Sign-in needed` instead
   * of routing more traffic at a dead session.
   */
  async markReauthRequired(accountId, code = 'UPSTREAM_SESSION_EXPIRED') {
    const record = this.accounts.get(accountId);
    if (!record) return false;
    if (record.authState === 'reauth_required' && record.credentials?.lastAuthErrorCode === code) return false;
    // Review R32 / Neon P1-3: stamp the FIRST auth failure since the current cookie. Written into the
    // vault (not credentials.json) because it is session metadata, and written exactly once so a retry
    // storm cannot move the upper bound of the TTL interval. Best effort: never blocks the auth path.
    this.sessionVault?.recordAuthFailure?.(accountId).catch(() => {});
    record.authState = 'reauth_required';
    // Review R19-B: evict the dead session from RAM as well. Leaving a cookie+wsUrl that AWS already
    // rejected is what makes a "reauth_required" account look usable and burn retries; the sealed
    // copy stays in the vault so the operator can still inspect/rotate it.
    record.credentials = {
      ...record.credentials,
      cookieHeader: undefined,
      csrfToken: undefined,
      wsUrl: undefined,
      // §34.12: AWS proved this session dead, so its expiry describes nothing. Leaving the old number
      // behind is stale in the fail-CLOSED direction (the marker already does the job, and the Sessions
      // warning would then contradict the account state).
      sessionExpiresAt: null,
      lastAuthErrorCode: code,
      // Review R20-A: also stamp WHEN. The vault still holds the dead session, so boot hydration
      // needs this to tell "operator re-imported after the failure" apart from "nobody touched it".
      lastAuthErrorAt: Date.now(),
    };
    await this.persist();
    return true;
  }

  async markModelVerified(accountId, modelId) {
    const record = this.accounts.get(accountId);
    if (!record || !CANONICAL_MODELS[modelId]) return;
    record.modelStates[modelId] = {
      state: 'verified',
      updatedAt: Date.now(),
      lastErrorCode: null,
    };
    await this.persist();
  }

  async markModelRejected(accountId, modelId, errorCode = 'UPSTREAM_REJECTED') {
    const record = this.accounts.get(accountId);
    if (!record || !CANONICAL_MODELS[modelId]) return;
    record.modelStates[modelId] = {
      state: 'rejected',
      updatedAt: Date.now(),
      lastErrorCode: String(errorCode),
    };
    await this.persist();
  }
}

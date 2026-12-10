import { planRetry } from './gateway/pool.mjs';
import { DEFAULT_STREAM_LIMITS } from './quick-wire/wire-codec.mjs';
import { ModelTelemetry } from './gateway/model-telemetry.mjs';
import { ImageAttachmentCache, uploadImagesForAccount } from './gateway/image-upload.mjs';
import { resolveEffectiveProxy } from './gateway/outbound-proxy.mjs';
import { QUICK_LIVE_INIT_KEY } from './quick-wire/quick-live.mjs';
import { canonicalModelTarget } from './gateway/state.mjs';

export const PREFIX_HOLD_BYTES = 2048;
export const CLEANUP_TIMEOUT_MS = 3000;
export const MAX_PENDING_CLEANUPS = 32;

/**
 * Quick direct provider:
 * - Full-history stateless replay per turn with bounded post-turn cleanup (`AbortSignal.timeout(3000)` + concurrency cap)
 * - 2,048-byte prefix hold before commit boundary (pre-commit failover without splicing)
 * - Early EOF flush (< 2,048 bytes clean completion)
 * - Post-commit error semantics (`incomplete` event, zero retry/failover)
 * - Strict model attribution verification and per-model backend verification recording
 * - Per-account ephemeral image attachment LRU cache + attempt-level in-memory telemetry (zero text stored)
 */
export class QuickProvider {
  constructor({
    pool,
    codec,
    conversationApi,
    fetchImpl = fetch,
    telemetry = null,
    imageCache = null,
    streamLimits = DEFAULT_STREAM_LIMITS,
    prefixHoldBytes = PREFIX_HOLD_BYTES,
    cleanupTimeoutMs = CLEANUP_TIMEOUT_MS,
    requireModelAttribution = true,
    modelMap = null,
    journal = null,
    // Review R32 / Neon P1-3: optional session-TTL recorder. Receives one event per *first* auth
    // failure since the current cookie; never receives prompt text, cookies or the wsUrl.
    ttlJournal = null,
  }) {
    if (!pool || !codec || !conversationApi) {
      throw new TypeError('QuickProvider requires pool, codec, and conversationApi');
    }
    this.pool = pool;
    this.codec = codec;
    this.conversationApi = conversationApi;
    this.fetch = fetchImpl;
    this.telemetry = telemetry ?? new ModelTelemetry();
    this.imageCache = imageCache ?? new ImageAttachmentCache();
    this.streamLimits = { ...DEFAULT_STREAM_LIMITS, ...streamLimits };
    this.prefixHoldBytes = prefixHoldBytes;
    this.cleanupTimeoutMs = cleanupTimeoutMs;
    this.requireModelAttribution = requireModelAttribution;
    // AWS reports its own `resolved_model_id` in `turn_usage`; this maps it onto the canonical
    // gateway id so an operator can keep strict attribution on for the live socket (review R2).
    this.modelMap = modelMap ?? null;
    // Metadata-only request journal (Admin Console → Requests). Never receives prompt text.
    this.journal = journal;
    this.journalSeq = 0;
    // Session TTL evidence. `lastSuccessAt` stays in MEMORY on purpose: writing it to the vault on
    // every successful turn would mean a disk write per request (Neon P1-3 regression warning).
    this.ttlJournal = ttlJournal;
    this.#lastSuccessAt = new Map();
    this.#pendingCleanups = 0;
  }

  #pendingCleanups;
  /** accountId → epoch ms of the last successful turn (in-memory only, never persisted). */
  #lastSuccessAt;

  get pendingCleanups() {
    return this.#pendingCleanups;
  }

  /** Remember that a turn just worked for this account (memory only — see `#lastSuccessAt`). */
  noteTurnSucceeded(accountId) {
    if (accountId) this.#lastSuccessAt.set(accountId, Date.now());
  }

  /** Last successful turn for an account, for the TTL interval's lower bound. */
  lastSuccessAt(accountId) {
    return this.#lastSuccessAt.get(accountId) ?? null;
  }

  /**
   * Record one TTL observation. Deliberately fire-and-forget: the session is already dead at this
   * point, and a failed measurement must never mask the auth error the caller is about to receive.
   */
  #recordTtlSample(accountId, lastError) {
    if (!this.ttlJournal || !accountId) return;
    let described = null;
    try {
      described = this.pool?.accounts?.sessionVault?.describe?.(accountId) ?? null;
    } catch {
      described = null;
    }
    const phase = lastError?.phase === 'ws' || lastError?.code === 'UPSTREAM_AUTH_EXPIRED' ? 'ws' : 'http';
    Promise.resolve()
      .then(() => this.ttlJournal.recordAuthFailure({
        accountId,
        phase,
        errorStatus: lastError?.status ?? lastError?.code ?? null,
        cookieHarvestedAt: described?.cookieHarvestedAt ?? null,
        wsUpdatedAt: described?.wsUpdatedAt ?? null,
        lastSuccessAt: this.lastSuccessAt(accountId),
        firstAuthErrorAt: described?.firstAuthErrorAt ?? null,
      }))
      .catch(() => {});
  }

  /** Translate an upstream model id into a canonical id, or keep it verbatim when unmapped. */
  mapResolvedModel(resolvedModel) {
    const raw = String(resolvedModel ?? '');
    if (!this.modelMap) return raw;
    const direct = this.modelMap[raw];
    if (direct) return direct;
    const lower = raw.toLowerCase();
    for (const [from, to] of Object.entries(this.modelMap)) {
      if (from.toLowerCase() === lower) return to;
    }
    return raw;
  }

  #scheduleCleanup(credentials, threadId) {
    if (!threadId || this.#pendingCleanups >= MAX_PENDING_CLEANUPS) return;
    this.#pendingCleanups += 1;
    this.conversationApi
      .deleteThread(credentials, threadId, {
        signal: AbortSignal.timeout(this.cleanupTimeoutMs),
      })
      .catch(() => {})
      .finally(() => {
        this.#pendingCleanups = Math.max(0, this.#pendingCleanups - 1);
      });
  }

  /**
   * Execute a chat completion turn.
   * Yields NormalizedStreamEvents ONLY after commit boundary is crossed.
   *
   * @param {Object} openAiReq
   * @param {{ signal?: AbortSignal, ephemeral?: boolean, sessionKey?: string, targetAccountId?: string }} [opts]
   * @returns {AsyncGenerator<import('./quick-wire/wire-codec.mjs').NormalizedStreamEvent>}
   */
  async *streamCompletion(openAiReq, opts = {}) {
    if (!this.pool.acquireAdmission()) {
      const busy = new Error('Gateway admission concurrency limit reached');
      busy.code = 'GATEWAY_BUSY';
      busy.status = 429;
      throw busy;
    }

    const requestedModel = openAiReq.model;
    // Attribution compares against the alias TARGET: `quick-research` and `quick-pro` resolve to the
    // same upstream backbone (`us.anthropic.claude-opus-5-5`), so a strict comparison against the
    // requested id would reject a correct turn (Neon review R41, Q1). Only the comparison changes —
    // the client still sees `requestedModel` in the response, exactly what it asked for.
    const attributedModel = canonicalModelTarget(requestedModel);
    const attemptedAccounts = new Set();
    const refreshedAccounts = new Set();
    let lastAccountId = null;
    let forcedAccountId = null;
    let lastError = null;
    let attempts = 0;
    let committed = false;

    try {
      while (true) {
        let plan;
        if (opts.targetAccountId) {
          // Direct single-account test mode (bypasses plan tier rule; still respects concurrency & auth)
          if (attempts >= 1 && !forcedAccountId && !(lastError?.category === 'auth_expired' && !refreshedAccounts.has(opts.targetAccountId))) {
            const err = new Error(lastError?.message ?? 'Single-account test failed');
            err.status = lastError?.status ?? 502;
            err.code = lastError?.code ?? 'ACCOUNT_TEST_FAILED';
            throw err;
          }
          const target = this.pool.accounts.getAccount(opts.targetAccountId);
          if (!target) {
            const err = new Error(`Account not found: ${opts.targetAccountId}`);
            err.status = 404;
            err.code = 'ACCOUNT_NOT_FOUND';
            throw err;
          }
          if (target.runtime.inFlight >= target.maxConcurrency) {
            const err = new Error('Target account concurrency limit reached');
            err.status = 409;
            err.code = 'ACCOUNT_BUSY';
            throw err;
          }
          if (lastError?.category === 'auth_expired' && !refreshedAccounts.has(target.accountId)) {
            plan = { action: 'refresh_and_retry', accountId: target.accountId, reason: 'auth_expired_single_flight_refresh' };
          } else {
            plan = { action: 'select', accountId: target.accountId, reason: forcedAccountId ? 'post_refresh_retry_same_account' : 'direct_account_test' };
          }
        } else {
          const candidates = this.pool.accounts.listAccounts();
          const stickyAccountId = opts.sessionKey
            ? this.pool.stickyStore.get(opts.sessionKey)
            : null;

          plan = planRetry({
            candidates,
            model: requestedModel,
            attemptedAccounts,
            refreshedAccounts,
            lastAccountId,
            forcedAccountId,
            stickyAccountId,
            committed,
            lastError,
            attempts,
            maxAttempts: this.pool.maxAttempts,
            allowlist: this.pool.allowlist,
          });
        }

        if (plan.action === 'abort') {
          if (lastError?.category === 'auth_expired' && lastAccountId) {
            // The refresh cycle already ran once for this account and it still cannot authenticate.
            await this.pool.accounts.markReauthRequired?.(lastAccountId, lastError.code ?? 'UPSTREAM_SESSION_EXPIRED');
            // Review R32 / Neon P1-3: this is the moment the session is PROVEN dead, so it is the
            // upper bound of the TTL interval. Recorded once per cookie, fire-and-forget so a journal
            // write can never delay or change the error the client receives.
            this.#recordTtlSample(lastAccountId, lastError);
          }
          const status = lastError?.status ?? (plan.reason === 'no_eligible_accounts_available' ? 503 : 502);
          const code = lastError?.code ?? (plan.reason === 'no_eligible_accounts_available' ? 'NO_AVAILABLE_ACCOUNTS' : 'GENERATION_FAILED');
          const err = new Error(lastError?.message ?? `Generation aborted: ${plan.reason}`);
          err.status = status;
          err.code = code;
          err.reason = plan.reason;
          err.cause = lastError;
          throw err;
        }

        if (plan.action === 'refresh_and_retry') {
          refreshedAccounts.add(plan.accountId);
          try {
            await this.pool.accounts.refreshSingleFlight(plan.accountId);
            attemptedAccounts.delete(plan.accountId);
            forcedAccountId = plan.accountId;
            lastError = null;
            continue;
          } catch (refreshErr) {
            attemptedAccounts.add(plan.accountId);
            forcedAccountId = null;
            lastError = {
              category: 'auth_expired',
              retryable: true,
              status: 401,
              code: refreshErr.code ?? 'AUTH_REFRESH_FAILED',
              message: refreshErr.message ?? 'Session refresh failed',
            };
            continue;
          }
        }

        const record = this.pool.accounts.getAccount(plan.accountId);
        if (!record) {
          attemptedAccounts.add(plan.accountId);
          continue;
        }

        const isPostRefreshRetry = plan.reason === 'post_refresh_retry_same_account';
        forcedAccountId = null;
        lastAccountId = record.accountId;
        attemptedAccounts.add(record.accountId);
        if (!isPostRefreshRetry) {
          attempts += 1;
        }
        record.runtime.inFlight += 1;
        record.runtime.lastUsedAt = Date.now();
        this.telemetry.recordAttempt(requestedModel, { isRetry: attempts > 1 || isPostRefreshRetry });

        let threadId = null;
        let emittedBytes = 0;
        const attemptStartedAt = Date.now();
        const journal = { firstByteMs: null, usage: null, status: 'error', code: null };

        try {
          const effectiveProxy = resolveEffectiveProxy(record, this.pool.accounts.settings?.defaultProxyUrl);
          const uploadedImages = await uploadImagesForAccount(openAiReq.images ?? [], {
            accountId: record.accountId,
            credentials: record.credentials,
            uploadAttachment: typeof this.conversationApi.uploadAttachment === 'function'
              ? (c, img, o) => this.conversationApi.uploadAttachment(c, img, o)
              : null,
            cache: this.imageCache,
            signal: opts.signal,
          });
          const attachmentIds = uploadedImages.map((u) => u.attachmentId);

          threadId = await this.conversationApi.createThread(record.credentials, {
            signal: opts.signal,
          });

          // Re-encode on every attempt: after `refresh_and_retry` the account credentials carry a
          // new wsUrl (fresh `mbtc`), so replaying the previous wire request would re-send a dead token.
          const wireReq = this.codec.encodeChatRequest(openAiReq, {
            threadId,
            credentials: record.credentials,
            attachmentIds,
            proxyUrl: effectiveProxy,
          });

          const res = await this.fetch(wireReq.url, {
            method: wireReq.method,
            headers: wireReq.headers,
            body: wireReq.body,
            signal: opts.signal,
            // Separate key (not `credentials`, which the Fetch standard owns) so a live transport
            // can hydrate cookie/wsUrl per account while native fetch never sees an unknown field.
            [QUICK_LIVE_INIT_KEY]: {
              cookieHeader: record.credentials?.cookieHeader ?? null,
              csrfToken: record.credentials?.csrfToken ?? null,
              wsUrl: record.credentials?.wsUrl ?? null,
            },
          });

          if (!res.ok || !res.body) {
            const errText = await res.text().catch(() => '');
            lastError = this.codec.classifyError(res.status, errText, res.headers);
            this.telemetry.recordFailure(requestedModel, lastError.code);
            if (lastError.category === 'invalid_request') {
              await this.pool.accounts.markModelRejected(record.accountId, requestedModel, lastError.code);
            }
            continue;
          }

          const prefixBuffer = [];
          let prefixBytes = 0;
          let resolvedModel = null;
          let turnError = null;
          let sawDone = false;

          try {
            for await (const event of this.codec.decodeEventStream(res.body, {
              ...this.streamLimits,
              signal: opts.signal,
            })) {
              if (event.type === 'meta' && event.resolvedModel) {
                resolvedModel = this.mapResolvedModel(event.resolvedModel);
                // Surface the upstream id in `modelStates` so the Admin UI can show what AWS served
                // even in relaxed mode (where it never equals the canonical id).
                const state = record.modelStates?.[requestedModel];
                if (state && state.lastResolvedModelId !== resolvedModel) {
                  record.modelStates[requestedModel] = { ...state, lastResolvedModelId: resolvedModel };
                }
                // Only a *strict* gateway treats a different upstream id as a downgrade. In relaxed
                // mode (live Quick: AWS reports its own id) the attribution is recorded, not fatal.
                if (this.requireModelAttribution && resolvedModel !== attributedModel) {
                  turnError = {
                    category: 'model_downgrade',
                    retryable: false,
                    status: 502,
                    code: 'MODEL_DOWNGRADE_REJECTED',
                    message: `Requested ${requestedModel} but upstream resolved ${resolvedModel}`,
                  };
                  break;
                }
                continue;
              }

              if (event.type === 'error') {
                turnError = event.error ?? {
                  category: 'upstream_transient',
                  retryable: true,
                  status: 502,
                  code: 'UPSTREAM_STREAM_ERROR',
                  message: 'Upstream stream error',
                };
                break;
              }

              if (event.type === 'done') {
                sawDone = true;
                if (!committed) {
                  if (this.requireModelAttribution && resolvedModel !== attributedModel) {
                    turnError = {
                      category: 'model_downgrade',
                      retryable: false,
                      status: 502,
                      code: 'MODEL_META_MISSING',
                      message: `Upstream completed without model attribution for ${requestedModel}`,
                    };
                    break;
                  }
                  if (prefixBuffer.length === 0) {
                    turnError = {
                      category: 'upstream_transient',
                      retryable: true,
                      status: 502,
                      code: 'EMPTY_UPSTREAM_RESPONSE',
                      message: 'Upstream returned an empty response',
                    };
                    break;
                  }
                  committed = true;
                  journal.firstByteMs ??= Date.now() - attemptStartedAt;
                  if (opts.sessionKey && !opts.targetAccountId) {
                    this.pool.stickyStore.set(opts.sessionKey, record.accountId);
                  }
                  for (const buffered of prefixBuffer) {
                    emittedBytes += Buffer.byteLength(buffered.text ?? '', 'utf8');
                    yield buffered;
                  }
                  prefixBuffer.length = 0;
                }
                yield { type: 'done' };
                break;
              }

              if (event.type === 'usage') {
                journal.usage = event.usage ?? null;
              }

              if (!committed) {
                prefixBuffer.push(event);
                prefixBytes += Buffer.byteLength(event.text ?? '', 'utf8');
                if (prefixBytes >= this.prefixHoldBytes) {
                  if (this.requireModelAttribution && resolvedModel !== attributedModel) {
                    turnError = {
                      category: 'model_downgrade',
                      retryable: false,
                      status: 502,
                      code: 'MODEL_META_MISSING',
                      message: `Upstream crossed commit threshold without model attribution for ${requestedModel}`,
                    };
                    break;
                  }
                  committed = true;
                  if (opts.sessionKey && !opts.targetAccountId) {
                    this.pool.stickyStore.set(opts.sessionKey, record.accountId);
                  }
                  for (const buffered of prefixBuffer) {
                    emittedBytes += Buffer.byteLength(buffered.text ?? '', 'utf8');
                    yield buffered;
                  }
                  prefixBuffer.length = 0;
                }
              } else {
                emittedBytes += Buffer.byteLength(event.text ?? '', 'utf8');
                yield event;
              }
            }
          } catch (streamErr) {
            turnError = {
              category: streamErr.category ?? 'upstream_transient',
              retryable: streamErr.retryable ?? (streamErr.code !== 'REQUEST_CANCELLED'),
              status: streamErr.status ?? 502,
              code: streamErr.code ?? 'UPSTREAM_STREAM_INTERRUPTED',
              message: streamErr.message ?? 'Upstream stream interrupted',
            };
          }

          if (committed && turnError) {
            this.telemetry.recordFailure(requestedModel, turnError.code);
            yield {
              type: 'incomplete',
              reason: turnError.code,
              error: turnError,
            };
            return;
          }

          if (!committed && turnError) {
            lastError = turnError;
            this.telemetry.recordFailure(requestedModel, turnError.code);
            if (turnError.category === 'model_downgrade') {
              await this.pool.accounts.markModelRejected(record.accountId, requestedModel, turnError.code);
            }
            continue;
          }

          if (!committed && !turnError) {
            if (this.requireModelAttribution && resolvedModel !== attributedModel) {
              lastError = {
                category: 'model_downgrade',
                retryable: false,
                status: 502,
                code: 'MODEL_META_MISSING',
                message: `Upstream reached EOF without model attribution for ${requestedModel}`,
              };
              this.telemetry.recordFailure(requestedModel, lastError.code);
              await this.pool.accounts.markModelRejected(record.accountId, requestedModel, lastError.code);
              continue;
            }
            if (prefixBuffer.length > 0) {
              committed = true;
              if (opts.sessionKey && !opts.targetAccountId) {
                this.pool.stickyStore.set(opts.sessionKey, record.accountId);
              }
              for (const buffered of prefixBuffer) {
                emittedBytes += Buffer.byteLength(buffered.text ?? '', 'utf8');
                yield buffered;
              }
              prefixBuffer.length = 0;
              yield { type: 'done' };
            } else {
              lastError = {
                category: 'upstream_transient',
                retryable: true,
                status: 502,
                code: 'EMPTY_UPSTREAM_RESPONSE',
                message: 'Upstream closed stream without output',
              };
              this.telemetry.recordFailure(requestedModel, lastError.code);
              continue;
            }
          } else if (committed && !sawDone && !turnError) {
            this.telemetry.recordFailure(requestedModel, 'UPSTREAM_EOF_WITHOUT_DONE');
            yield {
              type: 'incomplete',
              reason: 'UPSTREAM_EOF_WITHOUT_DONE',
            };
            return;
          }

          if (resolvedModel === attributedModel) {
            await this.pool.accounts.markModelVerified(record.accountId, requestedModel);
          }
          this.telemetry.recordSuccess(requestedModel, emittedBytes);
          // TTL lower bound: this account definitely had a live session at this instant (memory only).
          this.noteTurnSucceeded(record.accountId);
          journal.status = sawDone ? 'ok' : 'incomplete';
          if (!sawDone) journal.code = 'UPSTREAM_EOF_WITHOUT_DONE';
          return;
        } catch (err) {
          this.telemetry.recordFailure(requestedModel, err.code ?? 'UPSTREAM_REQUEST_FAILED');
          if (committed) {
            yield {
              type: 'incomplete',
              reason: err.code ?? 'UPSTREAM_INTERRUPTED',
              error: {
                category: err.category ?? 'upstream_transient',
                retryable: false,
                status: err.status ?? 502,
                code: err.code ?? 'UPSTREAM_INTERRUPTED',
                message: err.message ?? 'Upstream error after commit',
              },
            };
            return;
          }
          lastError = {
            category: err.category ?? 'upstream_transient',
            retryable: err.retryable ?? (err.code !== 'REQUEST_CANCELLED'),
            status: err.status ?? 502,
            code: err.code ?? 'UPSTREAM_REQUEST_FAILED',
            message: err.message ?? 'Upstream request failed',
          };
          continue;
        } finally {
          record.runtime.inFlight = Math.max(0, record.runtime.inFlight - 1);
          if (threadId && (opts.ephemeral ?? true)) {
            this.#scheduleCleanup(record.credentials, threadId);
          }
          if (this.journal) {
            if (journal.status === 'error' && lastError?.code) journal.code = lastError.code;
            this.journalSeq += 1;
            this.journal.record({
              id: `req_${process.pid.toString(36)}_${this.journalSeq.toString(36)}`,
              at: attemptStartedAt,
              endpoint: opts.journalContext?.endpoint ?? null,
              model: requestedModel,
              accountId: record.accountId,
              status: journal.status,
              code: journal.code,
              latencyMs: Date.now() - attemptStartedAt,
              firstByteMs: journal.firstByteMs,
              streaming: opts.journalContext?.streaming === true,
              attempts,
              usageSource: journal.usage ? 'upstream' : 'estimated',
              promptTokens: journal.usage?.promptTokens ?? null,
              completionTokens: journal.usage?.completionTokens ?? null,
              totalTokens: journal.usage?.totalTokens ?? null,
              cachedTokens: journal.usage?.cacheReadTokens ?? null,
              bytes: emittedBytes,
            });
          }
        }
      }
    } finally {
      this.pool.releaseAdmission();
    }
  }
}

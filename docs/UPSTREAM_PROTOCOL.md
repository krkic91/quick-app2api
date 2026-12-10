# Upstream Protocol Specification: `https://quick.aws.com/` (Phase 0 Template)

> **Status:** Pending live Phase 0 capture. Milestone M1 runs 100% offline against `src/quick-wire/synthetic-adapter.mjs`.

## 1. Go / No-Go Criteria (Phase 0 Gate)
- **GO:** Pure Node.js HTTPS/SSE (or EventStream) chat turn succeeds, session refresh works reliably via HTTP (or session lasts >= 1h without per-request interactive CAPTCHA), and error codes (`401` auth vs `403` WAF vs `429` quota) are distinguishable.
- **CONDITIONAL GO:** Requires periodic browser-assisted cookie/WAF token refresh (isolated outside core HTTP gateway).
- **NO-GO:** Every chat request requires interactive CAPTCHA or unreplicable browser attestation.

## 2. Capture Checklist (Sanitized — Never Commit Real Tokens/Cookies)
1. **Auth / OIDC / Session Lifecycle:** login entrypoint, token/cookie storage, silent refresh endpoint, TTL, CSRF / `x-amz-*` headers.
2. **Chat & Streaming Transport:** endpoint URL, framing (`text/event-stream` / `application/x-ndjson` / `application/vnd.amazon.eventstream`), request payload, delta/reasoning/done/error chunks, model attribution field.
3. **Thread Lifecycle & Cleanup:** thread creation and `DELETE` cleanup endpoint for ephemeral stateless turns.
4. **Attachments / Images:** multipart vs presigned S3 upload flow, size/MIME limits.
5. **Plan & Quota Endpoints:** read-only user tier and usage endpoints.
6. **Error Taxonomy Mapping:**

| Upstream Signal | Gateway Category | Retryable | Action |
|---|---|---|---|
| `401` / `TOKEN_EXPIRED` | `auth_expired` | Yes (after refresh) | Single-flight refresh, then retry same account |
| `403` WAF / CloudFront challenge | `waf_challenge` | Yes (failover) | Failover to another account/proxy (DO NOT refresh token) |
| `429` / `THROTTLED` | `quota` | Yes (failover) | Failover to another account |
| `400` / `413` / `422` | `invalid_request` | No | Return client error immediately |
| `500` / `502` / `503` / `504` | `upstream_transient` | Yes (failover) | Retry / failover within attempt budget |

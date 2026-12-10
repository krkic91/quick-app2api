# Phase 0 → live upstream: capture, classify, go live

`quick-app2api` ships with **two upstream modes**:

| Mode | What happens | How to select |
|---|---|---|
| `synthetic` (default) | 100% offline. An in-process adapter answers every request; no network at all. | nothing to do |
| `live` | Real HTTP calls to the captured upstream using a declarative **protocol profile**. | set `QUICK_PROTOCOL_PROFILE` to a profile JSON |

Nothing about the AWS Quick wire format is hardcoded, because it is not publicly documented.
Everything the capture proves goes into the profile; everything it does not prove stays a
`TODO:` and **blocks startup** instead of guessing.

---

## 1. Capture (about 3 minutes)

1. Chrome/Edge → `https://quick.aws.com/` → F12 → **Network**
2. Tick **Preserve log** and **Disable cache**
3. Sign in, send one message, optionally send an image and open the model picker
4. Right-click the request list → **Save all as HAR with content**

## 2. Sanitize (removes every secret)

```bash
npm run phase0:har -- "$HOME/Downloads/quick.har"
# → quick.sanitized.json
```

Dropped entirely: `authorization`, `cookie`, `set-cookie`, `x-csrf-token`, `x-api-key`,
`x-amz-security-token`, `aws-waf-token`, `proxy-authorization`.
Dropped from query strings: `code`, `state`, `token`, `access_token`, `id_token`,
`refresh_token`, `signature`, `sig`, `key`, `password`, `session`, `X-Amz-*`.
JSON bodies keep their **shape** with sensitive values replaced by `[redacted]`.

## 3. Classify (tells you which adapter path applies)

```bash
npm run phase0:classify -- quick.sanitized.json
```

```
auth family        : identity-center | cognito | external-idp-oidc | saml | social-login | bearer-token | cookie-session
stream transport   : sse | ndjson | aws-eventstream | websocket
recommended adapter: OAuth loopback | Browser session capture | Undetermined
```

## 4. Emit a profile skeleton

```bash
npm run phase0:emit-profile -- quick.sanitized.json
# → protocol.json (paths filled where the capture proved them, "TODO:" everywhere else)
```

## 5. Fill the remaining `TODO:` values

Only fields the capture actually proves. Anything left as `TODO:` makes the gateway refuse to
start with `PROFILE_UNRESOLVED` — that is intentional.

## 6. Run live

```bash
QUICK_PROTOCOL_PROFILE=/absolute/path/protocol.json npm start
```

`GET /admin/api/overview` then reports `"upstreamMode": "live"`, and the Accounts page shows a
teal banner with the profile name, auth mode and framing.

---

## Protocol profile schema

```json
{
  "version": 1,
  "name": "captured-2026-12",
  "baseUrl": "https://quick.aws.com",
  "auth": { "type": "bearer", "header": "authorization", "prefix": "Bearer " },
  "headers": { "x-client-version": "..." },
  "models": ["quick-standard", "quick-pro"],
  "endpoints": {
    "chatSend": {
      "method": "POST",
      "path": "/api/chat",
      "body": {
        "message": "{{prompt}}",
        "conversationId": "{{threadId}}",
        "attachments": "{{attachments}}",
        "model": "{{model}}"
      }
    },
    "threadCreate": { "method": "POST", "path": "/api/threads", "body": {}, "idPath": "data.thread.id" },
    "threadDelete": { "method": "DELETE", "path": "/api/threads/{{threadId}}" },
    "quota": { "method": "GET", "path": "/api/usage", "tierPath": "subscription.tier" },
    "upload": { "mode": "none" }
  },
  "stream": {
    "framing": "sse",
    "dataPrefix": "data:",
    "doneToken": "[DONE]",
    "paths": {
      "delta": "delta.text",
      "done": "done",
      "model": "model",
      "error": "error.code",
      "message": "error.message",
      "usage": "usage"
    }
  },
  "errors": [
    { "status": 401, "category": "auth_expired", "retryable": true },
    { "status": 403, "category": "waf_challenge", "retryable": true },
    { "status": 429, "category": "quota", "retryable": true },
    { "status": 400, "category": "invalid_request", "retryable": false }
  ]
}
```

### Template variables for `chatSend`

| Variable | Value |
|---|---|
| `{{prompt}}` | Canonical transcript: `SYSTEM: …\n\nUSER: …\n\nASSISTANT: …` |
| `{{messages}}` | The raw `[{role, content}]` array (use when the upstream accepts messages) |
| `{{system}}` | First system message, or `""` |
| `{{model}}` | Requested canonical model id |
| `{{threadId}}` | Thread id from `threadCreate` (empty when stateless) |
| `{{attachments}}` | `[{ id }]` for uploaded attachments |

A value that is exactly `{{x}}` is replaced by the raw value (array/number preserved); inside a
longer string it is JSON-stringified.

### Auth modes

| `auth.type` | Behaviour |
|---|---|
| `bearer` | `Authorization: <prefix><accessToken>` (header name configurable) |
| `cookie` | `Cookie: <sealed session cookie>` hydrated from the encrypted vault only for the request |
| `none` | no auth header |

### Upload modes

| `mode` | Behaviour |
|---|---|
| `none` | no attachment API; images become inline markers |
| `presigned` | `POST initPath` → `{uploadUrl, fileId}` → `PUT uploadUrl` with the bytes |
| `multipart` | one `multipart/form-data` POST to `initPath` |

### JSON path syntax

`a.b`, `a[0].b`, `a["weird key"][1].c`. Missing members resolve to `undefined`; the caller decides
whether that is fatal (ids, delta path) or skippable (usage).

---

## Fail-closed rules (why a bad profile cannot half-work)

| Condition | Error |
|---|---|
| Missing `baseUrl` / `chatSend` / `auth.header` / `stream` | `PROFILE_INVALID` |
| `stream.framing` is `eventstream` (binary AWS framing) | `PROFILE_FRAMING_UNSUPPORTED` |
| Any value still contains `TODO:` | `PROFILE_UNRESOLVED` (refuses to start) |
| Profile file is a symlink / not a regular file | `PROFILE_UNSAFE` |
| `baseUrl` is `http:` and not loopback | `PROFILE_INVALID` |
| `threadCreate.idPath` resolves to nothing | `PROFILE_THREAD_ID_MISSING` |
| Upload init response lacks url/id | `PROFILE_UPLOAD_SHAPE_MISSING` |
| Response `content-type: text/html` (WAF/login page) | `waf_challenge`, never streamed as text |
| Stream ends with no delta and no done marker | `EMPTY_UPSTREAM_RESPONSE` |
| Stream ends with deltas but no done marker | `incomplete: PROFILE_EOF_WITHOUT_DONE` |
| Parsed `stream.paths.model` differs from the requested model | `MODEL_DOWNGRADE_REJECTED` (from the provider) |

---

## Plan B: browser session capture

When `phase0:classify` reports `social-login` / `cookie-session`, there is no loopback OAuth.
Import the browser cookie instead:

```bash
# 1. Create the account (any placeholder token is fine; the cookie is the credential)
curl -X POST http://127.0.0.1:18990/admin/api/accounts \
  -H "Authorization: Bearer <admin-cookie-flow>" ...   # or use the Admin Console dialog

# 2. Import the sealed cookie (Admin Console → account drawer → Import session)
curl -X POST http://127.0.0.1:18990/admin/api/accounts/<id>/session \
  -H "Origin: http://127.0.0.1:18990" -H "X-CSRF-Token: <csrf>" -H 'content-type: application/json' \
  -d '{"cookieHeader":"sid=...; csrf=..."}'
```

Security properties:

- Cookie is sealed with **AES-256-GCM** in `sessions.enc.json` (0600) using a 32-byte key in
  `session.key` (0600, `O_EXCL` create, symlink refused). The plaintext never touches `state.json`.
- `GET /admin/api/accounts/:id/session` returns only names, expiry and timestamps.
- Expiry is parsed from `Expires` / `Max-Age`; an expired session is a **permanent** auth failure,
  so the account becomes `reauth_required` instead of silently retrying.
- `DELETE /admin/api/accounts/:id/session` wipes the sealed cookie and marks the account for re-auth.

---

## Not supported yet (deliberate)

- Binary **AWS EventStream** framing (needs a binary decoder, not a JSON profile).
- SigV4 request signing (would need an auth strategy plugin rather than static headers).
- Live-verification of models: `/v1/models` still publishes the canonical gateway ids; the profile
  `models` list documents what the capture observed.

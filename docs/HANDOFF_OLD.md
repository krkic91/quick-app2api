# HANDOFF_OLD — nhật ký điều tra R10 → R36 (LƯU TRỮ, không phải sự thật hiện hành)

> **File này là LỊCH SỬ.** Nó giữ nguyên những gì **đã tin đúng ở thời điểm đó**, kể cả những kết luận
> **sau này bị bác bỏ**. Không sửa nội dung ở đây; mọi đính chính nằm trong `HANDOFF.md` (bản chính).
>
> **Vì sao giữ lại thay vì xoá:** cùng một bug (Google "browser may not be secure") đã tái diễn **3 lần**
> vì mỗi vòng sửa đều dựa trên một phép đo sai. Ba kết luận sai đó — R31 "CDP là thủ phạm", R33 "sửa
> callsite là đủ", R35 "CDP vô hại" — chỉ có giá trị phòng ngừa nếu còn nguyên văn. Một phép đo **sai vì
> nhiễu** dạy nhiều hơn một dòng kết luận sạch.
>
> **Đọc file này khi nào:** chỉ khi cần *lịch sử vì sao* — "tại sao code có guard này", "vì sao không dùng
> cách X". Đừng đọc để biết trạng thái hệ thống; trạng thái nằm ở `HANDOFF.md` §0 + §24 + §25.
>
> **Đã tách ngày 2026-12-09** khi bản chính vượt 4135 dòng (ngưỡng archive tự đặt: 3500 dòng).
> Bản chính giữ: §0 (trạng thái), §23 (nguyên nhân gốc R36 — các guard đang tham chiếu tới nó),
> §24 (backlog đã đóng), §25 (kế hoạch đợt tới đã duyệt).
>
> **Mục lục file này:** §1 TL;DR · §2 Protocol AWS Quick · §3 Việc đã xong · §4 File inventory ·
> §5 Lệnh thường dùng · §6 Live transport · §7 3 giá trị operator · §8 Quyết định thiết kế ·
> §9 Nợ kỹ thuật · §10 Checklist · §11 Login/xác thực · §12 Session keeper (R10) · §13 R28 ·
> §14 R29 · §15 R30 · §16 Việc còn lại · §17 R31 · §18 R32 · §19 R33 · §20 R34/R35 · §21 Đề xuất sau R35 ·
> §22 Kế hoạch 4 việc (R35)

---

## 1. TL;DR — lịch sử 3 việc (đã đóng cả 3)

| # | Việc | Trạng thái |
|---|---|---|
| 1 | Nối `QuickLiveCodec` + `createQuickLiveFetch` + `QuickLiveConversationApi` vào `server.mjs` | ✅ `transport-registry.mjs` + `ws-endpoint.mjs` (§6) |
| 2 | `wsUrl` động (`mbtc`), không hardcode | ✅ seal trong `SessionVault` cạnh cookie, refresh trả lại |
| 3 | 3 giá trị thật (`cookie` / `csrf` / `wsUrl`) | ✅ đã test thật; `csrf` **không cần nhập** (tự lấy từ `mbtc`) |

Nghiệm thu thật: reply `"OK"`, `total_tokens 70 645`, `resolved_model_id us.anthropic.claude-opus-5-5`,
quota `586/600` phút, `/v1/chat/completions` non-stream **và** stream đều PASS — xem **§7.8**.

**Model attribution:** `overview.transport.modelAttribution` cho biết `relaxed` / `strict`.
Mặc định `relaxed` vì `turn_usage.resolved_model_id` là id của AWS. Muốn fail-closed: `QUICK_MODEL_MAP` + `QUICK_MODEL_STRICT=1`.

---

## 2. Protocol AWS Quick — ĐÃ GIẢI MÃ (verified từ capture thật)

### 2.1 Chuỗi transport

```
WebSocket binary frame
└─ AWS EventStream  (:event-type = rawInputEvent | rawOutputEvent,
                     :content-type = application/cbor,
                     :message-type = event)
   └─ CBOR map      { "payload": <byte string> }
      └─ UTF-8 JSON { type, payload, message_id?, thread_id?, turn_message_id?, scope? }
```

- Envelope EventStream: `u32be totalLen | u32be headersLen | u32be preludeCrc | headers | payload | u32be messageCrc`
  → đã verify CRC trên **472/472 frame thật**.
- CBOR body luôn là map 1 key: `payload` → **byte string** chứa JSON.

### 2.2 Kết nối

```
wss://quick.aws.com/sn/account/<accountId>/wsproxy/service/SpaceNeedleConversationService/operation/ChatBidirectionalStream
    ?wsproxy-protocol=rpc-v2-cbor
    &awsAccountId=<accountId>
    &surfaceType=WEB_EXPERIENCE
    &agentServiceType=UNIFIED_QUICK
    &outpostId=web0
    &workingSessionId=<sessionId>
    &mbtc=<short-lived-token>
```

Headers bắt buộc: `cookie` (session AWS Signin), `x-amzn-csrf-token`, `x-amzn-target`,
`x-amzn-web-client-version`, `origin: https://quick.aws.com`, `referer`.

> ⚠️ **ĐÍNH CHÍNH (HAR thật 2026-01):** subprotocol của WebSocket **KHÔNG** phải `rpc-v2-cbor`.
> `rpc-v2-cbor` chỉ là **query param** `wsproxy-protocol`. Handshake thật gửi:
>
> ```
> sec-websocket-protocol: subprotocol-json, %7B%22csrfToken%22%3A%22<token>%253D%22%7D
> ```
>
> tức `subprotocol-json` + **JSON `{"csrfToken":"<mbtc>"}` percent-encoded** (token bên trong vẫn giữ
> `%3D`, nên khi encode cả JSON thành `%253D`). Gửi sai subprotocol ⇒ AWS trả **HTTP 500** (không phải 401).
>
> Thêm nữa: **`mbtc` = `x-amzn-csrf-token`** (JS bundle: `(e ?? t.getCsrf())`), nó được dùng lại cho
> ~127 request HTTP 200 trong 1 HAR ⇒ **không** phải token một lần, **không** hết hạn vài phút.
>
> `permessage-deflate` **không** được gửi (client chưa implement giải nén).

Auth = **cookie**, không phải OAuth loopback.

### 2.3 Message gửi đi (verified)

| type | payload |
|---|---|
| **`user_message`** ← chat | `traceId` (uuid), `text`, `send_origin: "WEB_EXPERIENCE"`, `appVersion: "qbiz-web-bridge"`, `subtask_progress: true`, `external_agent_sign_in: true`, `message_id` (uuid), `thread_id`, `agent_mode?`, `thinking_effort?`, `user_timezone`, `user_locale`, `voice_id: null` |
| `session_connect` | `session_id`, `focus_only`, `appVersion`, `acp_first_text`, `user_notification`, `subtask_progress`, `external_agent_sign_in`, `recents_promotion`, `self_registering_connectors` |
| `ping` | `timestamp` (ms) |
| `getMigrationStatus`, `federate_status`, `flows_list_submitted_drafts`, `dock_state_sync` | không cần cho chat |

### 2.4 Message nhận về (verified)

| type | ý nghĩa | field |
|---|---|---|
| `message_start` | bắt đầu lượt | `payload.role`, `message_id`, `thread_id`, `scope` |
| **`text_delta`** | stream chữ | `payload.delta`, `message_id`, `thread_id`, `turn_message_id` |
| **`text_complete`** | kết thúc lượt | `payload.text` (**toàn bộ** text), ids |
| **`turn_usage`** | usage + model thật | `payload.input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `total_tokens`, `model`, `resolved_model_id`, `served_model_id`, `kernel_thread_id` |
| `title_generated` | tiêu đề hội thoại | `payload.conversation_id`, `title` |
| nhiễu (bỏ qua) | `keepalive`, `status`, `task_list_update`, `runs_updated`, `federate_auth_status`, `migrationStatus`, `flows_list_submitted_drafts_result`, `selected_spaces_list` | — |

### 2.5 HTTP API đi kèm (từ HAR)

| Mục đích | Endpoint |
|---|---|
| Agents | `POST /sn/account/{a}/qbsproxy/quicksight/v1/accounts/{a}/search/agents` → `agentSummaries[].internalAgentId` (`PUBLISHED-…`), `externalAgentId` (`SYSTEM`), name `Quick` |
| Spaces | `POST /sn/account/{a}/qbsproxy/quicksight/accounts/{a}/search/spaces` `{maxResults, searchFilters}` |
| Session messages | `POST …/invocations/store/sessions/{sid}/messages` |
| **Quota** | `GET …/qbsproxy/quicksight/agenticmetering/v1/get-available-entitlement-units` → `entitlements[0].numMinsAvailable / numMinsProvisioned` |

---

## 3. Việc đã xong

### 3.1 Lõi gateway (multi-account, fail-closed)
- `src/gateway/state.mjs` — `state.json` + `credentials.json` tách biệt, `0700/0600`, chặn symlink/hardlink, atomic write, stale-lock recovery chống TOCTOU, **lock tái nhập** (`#lockDepth`), `withLock`, `loadCredentials`.
- `src/gateway/accounts.mjs` — CRUD account, API keys (create/reveal/revoke/verify), settings, single-flight refresh **persist trong lock** (chống mất refresh token khi rotate), per-model `verified/rejected`.
- `src/gateway/pool.mjs` — `StickySessionStore` (LRU+TTL), `planRetry` pure (401→refresh kể cả `maxAttempts=1`, 403 WAF→đổi proxy, không refresh), admission, readiness.
- `src/quick-provider.mjs` — 2 KB prefix hold, early-EOF flush, post-commit `incomplete` (không failover sau commit), strict model attribution, cleanup có timeout+cap.
- `src/gateway/request-resumption.mjs` — share in-flight + cache 60s, abort producer khi vượt byte/timeout.
- `src/gateway/quota-refresh-jobs.mjs` — batch coalescing, throttle 30s/account.
- `src/gateway/security.mjs` — HttpOnly+SameSite cookie, exact Host/Origin, CSRF, rate limit login, `isLoopbackAddress`, `canBootstrapPasswordless` (chặn spoofed Host).
- `src/gateway/structured-output.mjs`, `src/prompt-tool-schema.mjs`, `src/tool-protocol.mjs`, `src/responses-tool-namespaces.mjs`, `src/image-input.mjs`, `src/image-url.mjs` (DNS pinning chống rebinding), `src/gateway/image-upload.mjs`.
- `src/gateway/mcp-core.mjs` + `bin/quick-gateway` — `POST /mcp` (JSON-RPC, LFI guard) + stdio bridge (drain on EOF, HTTPS bắt buộc ngoài loopback).

### 3.2 Transport / live
| File | Nội dung |
|---|---|
`src/quick-wire/cbor.mjs` | CBOR encode + decode **strict**, chặn `__proto__`, trần 100k item, tag/indefinite có budget |
`src/quick-wire/eventstream.mjs` | AWS EventStream: verify **2 CRC**, headers 10 kiểu, splitter chống O(n²), fail-closed khi `total_len` vô lý |
`src/quick-wire/ws-client.mjs` | WebSocket RFC 6455 tự viết (cần custom header), masking, fragment, ping/pong, `ws://` chỉ loopback, frame ≤ 16 MiB |
`src/quick-wire/quick-live.mjs` | **Protocol Quick**: `encodeQuickFrame`/`decodeQuickFrame`, `buildUserMessage`, `mapQuickMessage`, `createQuickLiveFetch` (WS→SSE, 1 socket = 1 turn), `QuickLiveCodec`, `QuickLiveConversationApi` |
`src/quick-wire/protocol-profile.mjs` + `live-wire.mjs` + `json-path.mjs` | Adapter **profile-driven** cho upstream JSON/SSE/NDJSON; loader fail-closed (`PROFILE_INVALID`, `PROFILE_UNRESOLVED` khi còn `TODO:`, `PROFILE_FRAMING_UNSUPPORTED`, `PROFILE_NOT_FOUND`, `PROFILE_UNSAFE`) |
`src/quick-wire/oauth-loopback.mjs` | OAuth PKCE loopback (dùng khi IdP cho phép redirect loopback), callback HTML escape + CSP sandbox, chống replay 410, refresh rotate an toàn |
`src/quick-wire/session-capture.mjs` | `SessionVault` AES-256-GCM (cookie không bao giờ lưu plaintext), parse expiry, hết hạn → `reauth_required` |

### 3.3 Admin UI (parity với `gemini-app2api`)

`styles.css` = **bản sao MD5-identical** của `gemini-app2api/src/admin-v2/styles.css`; `index.html` giống
từng dòng (chỉ khác branding + đường dẫn `/admin/*`). Mọi class dùng trong `app.js` đều có style
(106/106 class có trong CSS ⇒ không có phần tử "trần").

| Trang | gemini | quick | Ghi chú |
|---|---|---|---|
| Overview | ✅ | ✅ | transport đang dùng, capacity, sessions live-ready, telemetry |
| Accounts | ✅ | ✅ | + badge `Live` / `No wsUrl`, số phút quota thật, `upstream <model id>` |
| Sessions | ✅ | ✅ | bảng cookie/wsUrl/hạn/import — chỉ metadata, không bao giờ trả secret |
| Models | ✅ | ✅ | canonical + verified/rejected + upstream id + telemetry + snippet client |
| Keys / Settings / Playground | ✅ | ✅ | Settings có thêm panel **MCP** |
| Requests | ✅ | ✅ | **metadata-only** (không lưu prompt) — xem §3.3c |
| i18n / demo / star-prompt | ✅ | ❌ | đặc thù gemini, không cần |

Admin endpoint mới (đều read-only, không trả secret):

```
GET /admin/api/sessions  → { available, transportMode, stored, expired, sessions[] }
GET /admin/api/models    → { models[], modelAttribution, upstreamModelMap, accounts[], telemetry }
GET /admin/api/mcp       → { enabled, endpoint, protocol, supportedProtocolVersions, auth, tools[], stdio }
GET /admin/api/requests  → { size, capacity, recorded, dropped, ok, errors, incomplete, entries[] }  (metadata-only)
DELETE /admin/api/requests → { cleared }   (mutating ⇒ cần CSRF)
```

Panel **MCP** (trang Settings): trạng thái bật/tắt, endpoint `/mcp`, danh sách tool
(`ask_quick`, `quick_research`, `quick_quota`), nút copy config **HTTP** và **stdio**, ghi chú
"remote cần HTTPS ngoài loopback".

**Review vòng 8 (Neon) = PASS**, 3 điểm đã sửa:

1. `refresh()` không còn nuốt `401/403`: `optionalAdmin()` chỉ trả `null` cho lỗi 5xx,
   còn `401/403` được ném lại ⇒ UI về màn hình đăng nhập thay vì "chết lặng".
2. `/admin/api/sessions` bỏ field trùng: chỉ còn `cookieNames` (destructure `names` ra ngoài).
3. Thêm contract test: 4 endpoint admin mới **bắt buộc** có session (401 khi thiếu) + kiểm tra
   chính sách `Origin`.

Ghi chú còn lại: bảng Models/snippet MCP nằm trong `.table-wrap` và `<pre>` của CSS gốc nên đã có
scroll ngang; nếu thêm cột dài nữa thì cần `word-break` cho ô `upstream <id>`.

### 3.3d Không còn account dummy

Trước đây `startCliServer()` tự tạo `synthetic-acc-1` khi danh sách account rỗng — account đó **bị ghi
vào `state.json`** nên nằm lại vĩnh viễn và hiện lên UI như account thật.

Nay chỉ seed account demo khi chạy **ephemeral** (`GATEWAY_DATA_DIR=none`, không có state dir). Có state
dir ⇒ danh sách account đúng bằng những gì operator tạo.

Dọn dữ liệu cũ (đã làm cho máy này): xoá `synthetic-acc-1` + mọi account **không có credential dùng được**
(`accessToken`/`refreshToken`/`cookieHeader`/`cookieSession`/`wsUrl` đều rỗng), xoá luôn vault entry tương ứng,
backup `state.json`/`credentials.json`/`sessions.enc.json` vào `backup-<timestamp>/` trước khi xoá.
Cách làm đúng: qua `StateStore` + `AccountManager.deleteAccount()` (giữ lock + atomic write), **không** sửa tay JSON.

### 3.3e Quick connect + MCP config trong UI (giống gemini-app2api)

Trước đây phần MCP chỉ có backend (`POST /mcp`) + panel nhỏ trong Settings, nên operator không thấy
để copy config. Nay:

| Vị trí | Nội dung |
|---|---|
| **Overview → “Quick connect & keys”** (panel đầu tiên) | `preset-tabs`: **cURL · Python · JavaScript · MCP (HTTP) · MCP (stdio)** → `<pre class="deck-snippet">` + **Copy preset** + link `API keys` / `Full client setup` |
| **Models → “Quick connect & keys”** | cùng panel (dùng lại `quickConnectPanel()`) |
| **Settings → “MCP server”** | badge Enabled/Disabled · endpoint `/mcp` · protocol versions · `auth` · danh sách tool · **Copy HTTP config** / **Copy stdio config** · bảng tool + mô tả |

Snippet sinh từ `presetSnippet(preset)` (một nguồn duy nhất, dùng `location.origin`):

```json
{"mcpServers":{"quick-app":{"type":"http","url":"http://127.0.0.1:18990/mcp",
  "headers":{"Authorization":"Bearer ${QUICK_GATEWAY_KEY}"}}}}
```
```json
{"mcpServers":{"quick-app":{"command":"node","args":["<REPO>/bin/quick-gateway","mcp"],
  "env":{"QUICK_GATEWAY_URL":"http://127.0.0.1:18990","QUICK_GATEWAY_API_KEY":"${QUICK_GATEWAY_KEY}"}}}}
```

> ⚠️ **BUG ĐÃ SỬA (đừng lặp lại):** `panel(title, sub, content)` chỉ nhận **một** node content.
> Truyền nhiều `body(...)` liền nhau ⇒ phần thứ 2 trở thành `action`, phần thứ 3 thành `attrs`
> ⇒ các nút Copy/MCP **biến mất** dù code "có". Quy tắc: gộp vào `el('div', { class: 'form-stack' }, …)`.
> Đã sửa ở `quickConnectPanel()`, `mcpPanel()`, `sessionsPage()`.

Trạng thái MCP (đã kiểm chứng live): `initialize` → `2025-06-18` + `serverInfo quick-app2api/0.2.0`;
`tools/list` → 3 tool; `tools/call quick_quota` trả JSON pool; thiếu Bearer → **401**.
`ask_quick`/`quick_research` cần account đã import phiên (nếu chưa: `503 NO_AVAILABLE_ACCOUNTS`).

### 3.3c Requests page — metadata-only (theo gợi ý Neon R8)

`src/gateway/request-journal.mjs` = ring buffer **in-memory** (mặc định 200 entry, `QUICK_JOURNAL_CAPACITY`,
tối đa 1000) + `GET/DELETE /admin/api/requests`.

**Bảo đảm riêng tư ở tầng code, không chỉ ở tầng UI:** `sanitizeJournalEntry()` **whitelist** field
(`JOURNAL_FIELDS`) — caller truyền `prompt`/`messages`/`text`/`headers`/`cookie` thì bị **bỏ im lặng**.
Có test khẳng định điều này (`test/unit/request-journal.test.mjs`) và một contract test chạy turn thật rồi
`grep` response admin để chắc prompt không lọt.

Mỗi entry: `at · endpoint · model · accountId · status(ok|error|incomplete) · code · latencyMs ·
firstByteMs · streaming · attempts · usageSource(upstream|estimated) · promptTokens/completionTokens/
totalTokens/cachedTokens · bytes`.

UI: `/admin/` → **Requests** — badge `size/capacity · recorded · errors · incomplete · dropped`,
filter `All/OK/Errors/Incomplete`, nút **Refresh** và **Clear journal** (DELETE, cần CSRF).

### 3.3b Các lớp khác của Admin UI
CSS **copy nguyên văn** từ `gemini-app2api` (MD5 trùng), 88/89 class token trùng, drawer thật, toast, dialog, panel Upstream hiển thị mode/profile/framing/auth/vault.

### 3.4 Công cụ Phase 0 (offline, chỉ đọc input)
| Lệnh | Việc |
|---|---|
`npm run phase0:hosts` | liệt kê host trong HAR + đếm request (biết capture đủ chưa) |
`npm run phase0:har` | sanitize HAR → `*.sanitized.json` (xoá token/cookie/email, giữ shape + cờ `hadCookie/hadAuthorization/authScheme`) |
`npm run phase0:classify` | đoán IdP (`aws-signin`/`cognito`/`identity-center`/…), transport (`sse`/`ndjson`/**websocket**/`aws-eventstream`), in `wsproxy-protocol`, đề xuất adapter |
`npm run phase0:emit-profile` | sinh `protocol.json`, chỗ chưa chứng minh ghi `TODO:` |
`npm run phase0:ws` | sanitize **WebSocket frames** (CBOR/EventStream decode, redaction 2 tầng, bảng `protocol events`); hỗ trợ `--stdin`, `--clipboard`, `--verbose N`, `--out`, `--list-hosts` |
`scripts/phase0-ws-tap.js` | đoạn dán vào DevTools Console để ghi frame (idempotent, có `__qsSave()` tải file, không cần reload) |

### 3.5 Test
242 test offline (`node --test` dưới `scripts/offline-contract-network-guard.mjs` chặn mọi kết nối ngoài loopback) + 5 extension checks.
Bao gồm: full turn qua **WebSocket server thật** cho protocol Quick, EventStream CRC corruption, CBOR prototype pollution, session vault (secret không lên đĩa), OAuth PKCE end-to-end với fake IdP, admin security (CSRF/Origin/401), MCP LFI, image SSRF/DNS rebinding.

---

## 4. File inventory

```
src/quick-wire/   auth-flow · cbor · conversation-api · curl-capture · eventstream · json-path ·
                  live-wire · oauth-loopback · protocol-profile · quick-live · session-capture ·
                  synthetic-adapter · transport-registry · wire-codec · ws-client · ws-endpoint
src/gateway/      accounts · app · environment · image-download · image-upload · mcp-core ·
                  model-telemetry · outbound-proxy · pool · provider-state · quota* ·
                  request-identity · request-journal · request-resumption · request-timings ·
                  response-delivery · routing-policy · security · soft-error · state ·
                  structured-output · subscription*
src/http/         openai-mapper
src/admin-v2/     index.html · app.js · styles.css   (CSS = bản sao gemini-app2api, MD5 trùng)
                  pages: Overview · Accounts · Sessions · Models · Requests · Keys · Settings(+MCP) · Playground
extensions/       pi · opencode · openclaw · mcp · cli
src/keeper/       cdp · chrome · harvest · state · config · server    (session keeper sidecar, §12)
scripts/          keeper · keeper-init · har-sanitize · phase0-classify · phase0-emit-profile · phase0-ws · phase0-ws-tap.js ·
                  phase0-input · check-extensions · offline-contract-network-guard ·
                  live-acceptance · live-import · live-bind · mbtc-from-cdp · mbtc-scan ·
                  ws-handshake-audit · quick-ws-url-tap.js
test/             31 file (unit + contract), 242 test
docs/             PROTOCOL_PROFILE.md · WS_FRAME_CAPTURE.md · UPSTREAM_PROTOCOL.md · HANDOFF.md
```

---

## 5. Lệnh thường dùng

```powershell
cd D:\1_Project\gemini-app2api\quick-app2api

npm run test:prerelease          # lint + 242 test offline + 5 extension check
npm start                        # gateway 18990 + keeper 18993 (cùng nhau)
#   QUICK_PROTOCOL_PROFILE=.\protocol.json npm start   -> live theo profile
#   QUICK_LIVE=1|0                                       -> ép/tắt live WebSocket
#   QUICK_MODEL_MAP / QUICK_MODEL_STRICT                 -> model attribution
#   GATEWAY_DATA_DIR, GATEWAY_API_KEY, GATEWAY_ADMIN_PASSWORD, GATEWAY_ALLOW_REMOTE
#   QUICK_JOURNAL_CAPACITY                               -> số entry trang Requests (mặc định 200)

# --- MCP: kiểm tra đầu-cuối (auth → tool → pool → turn thật) ---
npm run mcp:smoke                                # exit 1/2/3/4/5 theo lỗi cụ thể
npm run mcp:smoke -- --no-turn                   # rẻ: không đốt quota
pi mcp list                                      # trạng thái server trong Pi (exit 1 nếu fail)

# --- phiên AWS Quick (login) ---
npm run keeper:init                              # token dùng chung gateway ↔ keeper (0600)
npm run keeper:armed              # sidecar riêng (npm start đã chạy kèm; lệnh này để chạy lẻ)
npm run keeper -- --status                       # armed? busy? lỗi cuối?
npm run live:bind -- --account main --create     # 0 lần copy (cần Chrome debug, profile riêng)
npm run live:bind -- --account main --dry-run    # chỉ xem, không gửi
npm run live:import -- --curl curl.txt --account main --create
npm run live:accept -- --curl curl.txt           # test 1 turn thật (redacted, in RESOLVED MODEL)

# --- chẩn đoán capture ---
npm run phase0:hosts             # capture có đủ request chưa
npm run phase0:har               # sanitize HAR
npm run phase0:classify          # IdP + transport + adapter đề xuất
npm run phase0:ws -- --verbose 3 # decode frame
npm run phase0:ws-audit -- quick.har    # header browser gửi mà client thiếu (✓/⚠)
npm run phase0:mbtc -- quick.har        # HAR có endpoint cấp mbtc không
```

Mở Admin: `http://127.0.0.1:18990/admin/` → tạo API key → dùng với Pi/Cursor/OpenAI SDK/MCP.

---

## 6. Việc #1 — live transport (ĐÃ XONG, mô tả kiến trúc thật)

### 6.1 Ba transport mode, chọn một lần lúc boot

`src/quick-wire/transport-registry.mjs` → `selectTransport()` trả `{mode, upstreamMode, transport, codec, conversationApi, fetchImpl}`:

| mode | khi nào | codec / fetch |
|---|---|---|
| `quick-live` | có **cookie + wsUrl** (vault) hoặc `QUICK_LIVE=1` | `QuickLiveCodec` + `createQuickLiveFetch` (WebSocket) |
| `live-profile` | có `protocol.json` hợp lệ, không có session | `LiveWireCodec` + `LiveConversationApi` (HTTP) |
| `synthetic` | mặc định | adapter offline, zero network |

Ưu tiên: `quick-live` > `live-profile` > `synthetic`. Env override:

- `QUICK_LIVE=1` → **bắt buộc** live-quick; thiếu cookie hoặc thiếu `wsUrl` ⇒ **refuse to boot**
  (`QUICK_LIVE_SESSION_MISSING`), không âm thầm fallback.
- `QUICK_LIVE=0` → tắt quick-live (rơi về profile/synthetic dù có cookie).
- Không set → tự nhận: có **cả** cookie và wsUrl thì live-quick, ngược lại theo profile/synthetic.

### 6.2 Cookie + wsUrl đi cùng nhau trong vault

`SessionVault.put({cookieHeader, csrfToken, wsUrl})` seal **cả 3** trong 1 payload AES-256-GCM.
Metadata ngoài plaintext chỉ có `hasWsUrl` + `wsUpdatedAt` (không lưu `workingSessionId`, không lưu `mbtc`).
`serializeCredentials()` bóc `cookieHeader`/`cookie`/`csrfToken`/`wsUrl` khỏi `credentials.json`
⇒ `mbtc` không bao giờ lên đĩa.

`wsUrl` được validate **2 lần**: lúc import (Admin) và **mỗi request** trước khi mở socket
(`validateQuickWsUrl`): `wss:` + host `quick.aws.com` + port 443 + path `/wsproxy/service/` +
có `mbtc` + `workingSessionId`, không userinfo, không `..`, tự thêm `wsproxy-protocol=rpc-v2-cbor`.
`ws://` loopback chỉ dùng cho test, phải opt-in `QUICK_LIVE_ALLOW_LOOPBACK=1`.

### 6.3 Credential theo từng request (1 factory, nhiều account)

`createQuickLiveFetch()` không bind cookie nữa. `QuickProvider` truyền
`init[QUICK_LIVE_INIT_KEY] = {cookieHeader, csrfToken, wsUrl}` của **account đang được chọn**
(không dùng `init.credentials` — đó là field chuẩn của Fetch). Nhờ vậy:
không lẫn cookie giữa account, và `mbtc` luôn là bản mới nhất của account đó.

### 6.4 Retry khi `mbtc` hết hạn (đã kiểm chứng bằng test)

```
upgrade 401 → classifySocketError → category auth_expired, retryable
  → planRetry: refresh_and_retry (1 lần / account / turn)
  → refreshSingleFlight → createCookieAuthFlow.refreshSession() → SessionVault.hydrate()
  → record.credentials có cookie + wsUrl mới
  → provider RE-ENCODE request (không replay body cũ) → socket mới
```
`403` lúc upgrade là WAF/bot challenge (`waf_challenge`) ⇒ **không** đốt lượt refresh, failover account/proxy.
Nếu vault vẫn chứa wsUrl cũ thì turn fail bằng `UPSTREAM_AUTH_EXPIRED` (fail-closed) và operator phải import lại.

### 6.4b Credential theo request ⇒ không cần restart khi đổi cookie/wsUrl

Transport chỉ được chọn **một lần** lúc boot, nhưng cookie/csrf/wsUrl được đọc lại **mỗi turn** từ
`record.credentials`. Nghĩa là: đang ở `quick-live` mà import cookie/wsUrl mới thì **có hiệu lực ngay**
(không cần restart). Chỉ trường hợp đang ở `synthetic` rồi mới import session lần đầu là cần restart
(API trả `restartRequired: true`).

### 6.5 Ràng buộc đã xử lý

1. `createThread()` trả `null`, `deleteThread()` no-op ⇒ không cleanup thread như profile mode.
2. 1 socket = 1 turn; stream `cancel()` **destroy socket ngay** (không rò FD khi client abort).
3. Account live bị **serialize về 1 turn đồng thời** vì mọi turn dùng chung `workingSessionId`
   (`record.runtime.maxConcurrencyOverride = 1` — **không** ghi đè `maxConcurrency` đã lưu).
4. Account ở live mode mà thiếu `wsUrl` bị loại khỏi routing (`isAccountEligible` check
   `credentials.liveRequired && !credentials.wsUrl`) ⇒ failover sang account khoẻ, không trả 400 mỗi turn.
5. `probeHealth` dùng accountId thật lấy từ path `/sn/account/<id>/` của wsUrl; thiếu ⇒ `unconfigured`,
   **không** gọi mạng (placeholder `-` đã bị bỏ).
6. Mọi message lỗi đi qua `redactSecrets()` (`mbtc=***`, `sessionid=***`).
7. Transport chọn lúc boot: nếu operator import session **sau khi** gateway đã chạy ở synthetic,
   response import trả `restartRequired: true` (không có chuyện im lặng ở lại synthetic).
8. `liveRequired` (routing hint) và `maxConcurrencyOverride` là **runtime-only** —
   `serializeCredentials()` bóc chúng ra, nên boot lại với `QUICK_LIVE=0` không làm account bị loại oan.
9. Path của `wsUrl` chặn cả `%2e%2e`/`%2f`/`%5c` (traversal encode) — review vòng 3.

## 7. Việc #3 — 3 giá trị cần lấy (operator)

Chỉ cần **3 giá trị**, lấy từ chính trình duyệt đang đăng nhập `https://quick.aws.com`.

### 7.1 Chuẩn bị (1 lần)

1. Chrome/Edge, đăng nhập https://quick.aws.com, mở một cuộc hội thoại bình thường.
2. `F12` → tab **Network** → tick **Preserve log** → `F5` reload.
   (Phải reload khi DevTools đang mở, nếu không sẽ không thấy request upgrade WebSocket.)

> Cookie của AWS Signin là **HttpOnly** ⇒ `document.cookie` trong Console **không** đọc được.
> Vì vậy phải lấy ở tab Application/Network như dưới đây (không phải lỗi).

### 7.2 `cookie`

**Cách A — chính xác nhất (khuyên dùng):** Network → ô filter gõ `qbsproxy` → click 1 request bất kỳ
→ panel **Headers** → **Request Headers** → copy giá trị của header `cookie`
(dạng `a=1; b=2; sessionid=…`).

Nếu DevTools ẩn header đó: chuột phải request → **Copy → Copy as cURL** → dán ra Notepad →
lấy đoạn sau `-H 'cookie: …'`.

**Cách B:** Application → Storage → **Cookies** → `https://quick.aws.com` → copy từng cặp `name=value`
của các cookie phiên (`sessionid`, `csrf`, …). Nhớ **không** bỏ `sessionid`.

### 7.3 `x-amzn-csrf-token`

Vẫn ở request `qbsproxy` đó → **Request Headers** → dòng `x-amzn-csrf-token`.
Không thấy thì `Ctrl+F` trong panel Network, search `csrf`, hoặc chọn request `POST` tới `/qbsproxy/`.

### 7.4 `wsUrl`

**Cách nhanh (khuyến nghị):** dán `scripts/quick-ws-url-tap.js` vào Console (context `quick.aws.com`),
rồi gửi 1 tin nhắn chat — **không reload**. URL tự vào clipboard (`window.__qsWsUrl` là bản dự phòng).

**Cách thủ công:** Network → filter **WS** → chọn request `ChatBidirectionalStream` (status `101`)
→ tab **Headers** → **Request URL** (hoặc chuột phải → **Copy → Copy URL**).

URL hợp lệ phải có đủ: `wsproxy-protocol=rpc-v2-cbor`, `workingSessionId=…`, `mbtc=…` (và thường có `awsAccountId=…`).
Gateway tự kiểm tra và báo đúng mã lỗi nếu thiếu (`WS_URL_MBTC_MISSING`, `WS_URL_SESSION_MISSING`, …).

> ⚠️ **`mbtc` chỉ sống vài phút.** Copy xong dán vào gateway ngay.
> Không thấy request WS: bật Preserve log + reload, hoặc gửi thử 1 tin nhắn mới.

### 7.5u Popup "Add account" có hướng dẫn ngay trong dialog

Bấm **+ Add account** là thấy hướng dẫn, không phải mở docs:

- **notice** cảnh báo: account không có phiên trình duyệt thì không chạy live.
- **Cách 1 (khuyến nghị, 1 lần copy)** — 4 bước: đăng nhập quick.aws.com → `F12` → Network →
  tick *Preserve log* → `F5` → filter `WS` → chuột phải `ChatBidirectionalStream` (101) →
  *Copy as cURL* → dán vào ô **“Dán cURL”** → **Create account**.
- **Cách 2 (dán tay)** — 3 bước: cookie từ request `qbsproxy` (**phải đầy đủ**, thiếu
  `aws-ds-access-token` ⇒ 302), `WebSocket URL` từ tab WS, **csrf để trống** (tự lấy từ `mbtc`).
- Ghi chú `302` / `500` + lệnh `npm run live:bind -- --account <id>` + nhắc **restart** nếu gateway
  đang `synthetic`.

Hành vi: `Create account` **tạo account + import phiên trong cùng 1 bước** (gửi `{curl}` hoặc
`{cookieHeader, wsUrl}` lên `POST /admin/api/accounts/:id/session`), rồi **tự mở drawer** của account đó.
Nếu lỗi (`CURL_PARSE_FAILED` / `CURL_COOKIE_MISSING` / `WS_URL_*`) thì dialog giữ nguyên và hiện lỗi
ngay trong dialog (không đóng, không mất dữ liệu đã dán).

Field trong dialog: `label`, `concurrency`, **`curl`**, **`cookie`**, **`wsUrl`**, `token` (chỉ cho
test/offline), `proxy`.

### 7.5v Dán tay trong UI: giờ chỉ cần **1 lần copy**

Trong drawer account → **Browser session (cookie)** có thêm ô đầu tiên:

> **Dán "Copy as cURL"** (DevTools → Network → Preserve log → F5 → filter WS → chuột phải
> `ChatBidirectionalStream` → Copy as cURL (bash)) → **Import session**.

Gateway tự bóc `cookie` + `wsUrl` + `csrf` từ khối đó (cùng parser với CLI, `src/quick-wire/curl-capture.mjs`).
Vẫn có 3 ô dán tay bên dưới nếu cần. Lỗi rõ ràng: `CURL_PARSE_FAILED` (không thấy URL),
`CURL_COOKIE_MISSING` (không thấy cookie — thường là copy nhầm request).

**So sánh 3 cách nhập phiên** (chọn theo hoàn cảnh):

| Cách | Số lần copy | Thời gian | Khi nào dùng |
|---|---|---|---|
| `npm run live:bind` | **0** | ~3s | có sẵn cửa sổ Chrome debug (profile riêng) — tiện nhất khi refresh nhiều lần/ngày |
| Dán cURL vào UI | **1** | ~10s | đang mở DevTools sẵn, không muốn bật cổng debug |
| `npm run live:import -- --curl` | 1 (lưu file) | ~10s | muốn kiểm tra trước bằng `live:accept`, hoặc làm script |
| Copy tay 3 ô | 2–3 | ~20s | khi chỉ có mỗi cookie/wsUrl trong tay (không có cURL) |

### 7.5w Nhanh nhất: `npm run live:bind` (0 lần copy) — khuyến nghị của Neon (review R9)

CDP đọc **toàn bộ cookie jar** (kể cả `HttpOnly`, thứ userscript không thấy) + bắt `wsUrl` mới, rồi tự
POST vào gateway:

```powershell
# 1 lần: mở Chrome với cổng debug + PROFILE RIÊNG (Neon R9-2: KHÔNG dùng profile hằng ngày,
#        vì bất kỳ process local nào chạm được 127.0.0.1:9222 đều đọc được mọi cookie)
& "$env:ProgramFiles\Google\Chrome\Application\chrome.exe" `
    --remote-debugging-port=9222 --user-data-dir="$env:TEMP\qs-cdp"
# đăng nhập quick.aws.com trong cửa sổ đó, rồi:
npm run live:bind -- --account main --create
npm run live:bind -- --account main --dry-run    # chỉ xem, không gửi
```

- Chỉ nói chuyện với **loopback** (`--cdp`, `--gateway` phải là 127.0.0.1), từ chối nếu
  `CHROME_PROFILE_IS_DAILY=1`, không in cookie/`mbtc`.
- Cảnh báo sẵn nếu thiếu `aws-ds-access-token` (nguyên nhân gây **302**).
- `--block` để chặn socket của browser (token chưa bị tiêu thụ), `--no-reload` để không reload trang.

**Tự phát hiện phiên chết:** wsproxy trả `301/302` ⇒ `classifySocketError` map thành
`UPSTREAM_SESSION_EXPIRED` (category `auth_expired`) ⇒ `refresh_and_retry` 1 lần; nếu vẫn chết thì
provider gọi `accounts.markReauthRequired()` ⇒ account hiện `Sign-in needed` và trang Sessions in sẵn
đúng lệnh cần chạy.

> Phương án đã bị loại (Neon R9): **userscript/bookmarklet** (cookie `HttpOnly` nên JS không đọc được,
> CORS cũng chặn POST), **đọc SQLite/DPAPI** (phải tắt Chrome, dễ vỡ, vẫn thiếu `wsUrl`),
> **extension Chrome** (nhanh nhất nhưng phải cài + inject vào trang AWS nên dễ bị phát hiện hơn).

### 7.5z Cách nhanh nhất thứ hai: 1 click "Copy as cURL" rồi import tự động

Không cần copy 3 giá trị nữa — request upgrade WS **đã chứa đủ** cookie + `mbtc` + header:

1. DevTools → **Network** → tick **Preserve log** → `F5` → filter **WS** → chuột phải
   `ChatBidirectionalStream` → **Copy → Copy as cURL (bash)** → dán vào `curl.txt`.
2. ```powershell
   npm run live:import -- --curl curl.txt --account main --create
   # lần sau (khi mbtc/cookie mới): bỏ --create
   ```
3. Script tự: bóc `wsUrl` + cookie + csrf từ cURL → kiểm tra wsUrl → tạo account nếu cần →
   POST `/admin/api/accounts/:id/session` → in kết quả **đã mask**
   (`hasWsUrl`, `cookieNames`, `transportMode`, `restartRequired`).

Kiểm chứng nhanh trước khi import (không cần gateway):

```powershell
npm run live:accept -- --curl curl.txt
```

Cả hai lệnh chỉ nói chuyện với **loopback** và không in cookie/`mbtc`.

### 7.5 Dán vào đâu

**Đường UI (khuyên dùng, mỗi account một bộ):**
`npm start` → http://127.0.0.1:18990/admin/ → chọn account → drawer →
**Browser session (cookie)** → dán *Cookie header* + *CSRF token* + **WebSocket URL** → **Import session**.

- Nếu gateway đang chạy mode `synthetic`, response trả `restartRequired: true` ⇒ **restart gateway**
  (transport được chọn lúc boot).
- Kiểm tra: `GET /admin/api/overview` → `"transport":{"mode":"quick-live","transport":"websocket"}`.

**Đường env (nhanh, 1 account, tiện test):**

```powershell
$env:QUICK_LIVE='1'
$env:QUICK_COOKIE='a=1; b=2; sessionid=…'
$env:QUICK_CSRF_TOKEN='…'
$env:QUICK_WS_URL='wss://quick.aws.com/sn/account/…/wsproxy/service/…/ChatBidirectionalStream?…&workingSessionId=…&mbtc=…'
npm start
```

Thiếu cookie **hoặc** wsUrl khi `QUICK_LIVE=1` ⇒ gateway **từ chối khởi động** (fail-closed).

### 7.4b P4 — HAR có endpoint cấp `mbtc` không? (rẻ nhất, làm trước)

Nếu `mbtc` nằm trong **response của một request HTTP** thì có endpoint cấp token ⇒ gateway tự mint được
(khỏi CDP, khỏi copy tay). Kiểm bằng 1 lệnh:

```powershell
# 1) Bắt HAR: DevTools → Network → tick Preserve log → F5 → mở hội thoại + gửi 1 tin nhắn
#    → chuột phải request bất kỳ → "Save all as HAR with content" → quick.har
# 2) Quét (KHÔNG sửa, KHÔNG ghi gì; token luôn bị mask ***):
npm run phase0:mbtc -- "$env:USERPROFILE\Downloads\quick.har"
#    thêm key khác nếu cần: --keys mbtc,workingSessionId
```

Kết quả chia 2 nhóm: **A)** WebSocket upgrade (bình thường) · **B)** HTTP request/response chứa key.
Exit code: `0` = có response HTTP chứa token ⇒ **mint được**; `2` = chỉ có trong URL socket ⇒
không có endpoint, chuyển sang §7.5a.

> HAR chứa cookie + token thật: đừng commit, đừng gửi lên mạng, xong thì xoá.

### 7.4c Soi handshake: browser gửi gì mà client không gửi — `npm run phase0:ws-audit`

Kết quả P4 + audit trên HAR 550 request (2026-01) **phủ định giả thuyết "token cũ"** và tìm ra
nguyên nhân thật:

- entry `GET …/ChatBidirectionalStream` có status **101** ⇒ **cùng URL/token đó browser handshake OK**.
- `mbtc` **chính là `x-amzn-csrf-token`** (`n[l]=…(e ?? t.getCsrf())`), dùng lại cho **127 request
  HTTP 200** ⇒ **không** single-use, **không** hết hạn nhanh (sống theo phiên CSRF).
- **Nguyên nhân 500:** subprotocol. Browser gửi
  `sec-websocket-protocol: subprotocol-json, %7B%22csrfToken%22%3A%22<mbtc>%253D%22%7D`,
  client của gateway gửi `rpc-v2-cbor` ⇒ wsproxy trả 500. Đã sửa: `buildQuickSubProtocols()`
  dựng đúng chuỗi trên (byte-for-byte, có test trong `test/unit/quick-live-transport.test.mjs`).
- Header phụ browser gửi thêm (`cache-control`, `pragma`, `accept-language`, `accept-encoding`) đã
  được mirror mặc định; `sec-websocket-extensions` **không** gửi (chưa có giải nén).

```powershell
# --out ghi ra file (0600) vì output dài, copy từ terminal dễ mất dòng
npm run phase0:ws-audit -- "$env:USERPROFILE\Downloads\quick.har" --out audit.txt
```

In ra: số lần/token được dùng lại (chứng minh single-use hay không), **toàn bộ header của request
upgrade** (đánh dấu ✓ = client đã gửi, ⚠ = chưa gửi), và **tên cookie** mà socket cần.

Bù phần thiếu mà không sửa code:

```powershell
$env:QUICK_WS_HEADERS = '{"x-amz-user-agent":"aws-sdk-js/3.700.0"}'
npm run live:accept -- --curl curl.txt
```

- `sec-websocket-extensions: permessage-deflate` **phải bỏ**: client chưa implement giải nén,
  gửi vào sẽ hỏng frame (hàm `sanitizeExtraHeaders()` tự loại header này).
- Thiếu **cookie phiên** (ví dụ `aws-waf-token`) cũng đủ gây 500 ⇒ import lại cookie đầy đủ
  theo đúng danh sách tên cookie mà audit in ra.

### 7.5a Lấy `mbtc` TƯƠI, chưa bị browser dùng — `npm run live:mbtc` (CDP)

`mbtc` là token opaque (~32 byte, **không** phải JWT nên không đọc được `exp`). Trang Quick giữ socket
rất lâu, nên URL của socket đang mở là token của lần load trước ⇒ AWS trả 500.

```powershell
# Chrome với cổng debug + profile RIÊNG (đừng dùng profile đang dùng hằng ngày)
& "$env:ProgramFiles\Google\Chrome\Application\chrome.exe" `
  --remote-debugging-port=9222 --user-data-dir="$env:TEMP\qs-cdp"
# đăng nhập https://quick.aws.com trong cửa sổ đó, rồi:

npm run live:mbtc -- --block --test                 # lấy token sạch + test 1 turn ngay
npm run live:mbtc -- --block --account acc-live     # đẩy wsUrl vào gateway (giữ cookie cũ)
```

- `--block` dùng `Network.setBlockedURLs` chặn socket của browser ⇒ browser **không** tiêu thụ token,
  nên token lấy được là token sạch (đây là cách phân biệt "token cũ" với "WAF/TLS fingerprint").
- Script chỉ nói chuyện với CDP/gateway ở **loopback**, không in/ghi token hay cookie (chỉ bản mask),
  tự gỡ block sau khi lấy xong. Nhớ tắt cửa sổ Chrome debug (đóng cổng 9222) khi xong.
- Nếu `--test` vẫn `500` với token sạch ⇒ **không phải** do token. Xem HANDOFF §9 (giả thuyết TLS/WAF).

### 7.5b Test nhanh bằng 1 lệnh (khuyến nghị) — `npm run live:accept`

**Đường nhanh nhất (1 click, khuyến nghị): Copy as cURL**

DevTools → **Network** → tick **Preserve log** → filter **WS** → `F5` reload → click request
`ChatBidirectionalStream` → chuột phải → **Copy → Copy as cURL (bash)** → dán vào file `curl.txt`:

```powershell
npm run live:accept -- --curl curl.txt
```

`--curl` tự lấy `wsUrl` (đổi `https://` → `wss://`), `cookie`, `x-amzn-csrf-token`,
`x-amzn-target`, `x-amzn-web-client-version` **đúng như browser gửi** — hết phải đoán header.

**Đường env:**

```powershell
# 1) lấy wsUrl TƯƠI: dán scripts/quick-ws-url-tap.js vào Console (context quick.aws.com),
#    rồi gửi 1 tin nhắn chat — KHÔNG reload (reload sẽ xoá patch)
#    URL tự vào clipboard + window.__qsWsUrl
$env:QUICK_WS_URL  = Get-Clipboard
$env:QUICK_COOKIE  = 'a=1; b=2; sessionid=…'
$env:QUICK_CSRF_TOKEN = '…'
npm run live:accept
```

> ⚠️ **Không dùng lại URL của socket đang mở.** Socket sống lâu, `this.url` của nó là token của
> lần load trang trước ⇒ đã cũ. Phải lấy từ **request upgrade mới** (reload trang với Network đang
> ghi). Đây là lý do snippet tap đôi khi trả về đúng URL cũ và AWS vẫn 500.

In ra (đã redact): account/session id, số ms tới byte đầu, text trả lời, **`RESOLVED MODEL`**
(chính là giá trị cần điền `QUICK_MODEL_MAP`), usage tokens, quota. Exit code 0 = PASS.

Nếu AWS trả `500` dù token mới: thử đổi 2 header đang là phỏng đoán —
`QUICK_TARGET='<x-amzn-target thật>'` và `QUICK_CLIENT_VERSION='<x-amzn-web-client-version thật>'`
(copy từ Request Headers của request WS trong DevTools).

> Vì sao 500 hay gặp: AWS validate `mbtc` **trước** khi kiểm tra cookie, nên token cũ hoặc
> sai đều trả trang HTML 500 chung chung (không phải 401). Đừng đoán cấu hình — lấy token mới rồi thử lại.

### 7.6 Khi `mbtc` hết hạn (vài phút sau)

Chỉ cần copy **wsUrl mới** rồi dán vào ô *WebSocket URL*, **để trống ô cookie** → **Import session**.
Cookie được giữ nguyên (đã hỗ trợ partial update, không phải dán lại cookie).
Triệu chứng khi hết hạn: turn trả `UPSTREAM_AUTH_EXPIRED`.

### 7.7 Bảo mật

- 3 giá trị này **là bearer credential**: đừng dán vào chat/issue/commit. Lộ thì
  sign-out `quick.aws.com` để huỷ session.
- Gateway seal AES-256-GCM trong `~/.quick-app2api/sessions.enc.json` (`session.key` 0600 hoặc
  `QUICK_VAULT_KEY` base64 32 byte); **không** ghi vào `state.json`, không log (`mbtc=***`).
- `npm run phase0:har` / `phase0:ws` **redact** token — dùng để verify protocol, **không** dùng để lấy 3 giá trị live.

### 7.8 Nghiệm thu THẬT (2026-01) — PASS

Đã chạy với session thật (account `469208186571`), kết quả:

| Hạng mục | Kết quả |
|---|---|
| `npm run live:accept` | **PASS** — `reply: "OK"`, HTTP 200, first byte ~1.3 s |
| `turn_usage` thật | `prompt_tokens 4 · completion_tokens 4 · total 70 645 · cache_read 69 205 · cache_write 1 429` |
| `resolved_model_id` | **`us.anthropic.claude-opus-5-5`** (`model: "smart"`, `served_model_id` trùng) |
| Quota probe | `valid: true` · `availableMinutes: 586 / 600` |
| `POST /v1/chat/completions` (non-stream) | **`"PONG"`** ✔ |
| `POST /v1/chat/completions` (stream) | SSE chunk thật: `delta.content: "Hello "` ✔ |

**Bài học bắt buộc nhớ:**

1. **Subprotocol**: `subprotocol-json` + `{"csrfToken":"<mbtc>"}` percent-encoded (KHÔNG phải `rpc-v2-cbor`).
2. **`mbtc` = csrf token** ⇒ nhập `wsUrl` là đủ, `x-amzn-csrf-token` tự suy ra (`createQuickLiveFetch`).
3. **Cookie phải ĐẦY ĐỦ**: thiếu `aws-ds-access-token` ⇒ wsproxy trả **302** về `/sn?account_alias=…`
   (301/302 = thiếu cookie; 500 = sai subprotocol). Đây là 2 mã lỗi phân biệt được nhu cầu sửa gì.
4. Mọi call `qbsproxy` phải có `?mbtc=` (quota probe đã sửa, trước đó luôn báo `invalid`).
5. `requireModelAttribution` phải áp cho **cả nhánh `meta`**, không chỉ lúc `done`/commit
   (nếu không turn thật bị chặn `MODEL_DOWNGRADE_REJECTED` dù đang ở chế độ relaxed).

**Review vòng 7 (Neon) = GO**, có 3 điểm đã sửa ngay:

1. `Number(null)`/`Number('')` = `0` ⇒ trước đó một field rỗng bị coi là "usage thật 0 token".
   Nay có `realNumber()` + `hasRealUsage()` (chỉ nhận number hoặc numeric string khác rỗng).
2. Header `X-Quick-Usage: upstream` giờ lấy từ **cùng một nguồn** `hasRealUsage()` với body
   (trước đó `Boolean(upstreamUsage)` có thể nói `upstream` trong khi body ghi `estimated: true`).
3. `cached_tokens` chuyển về đúng chuẩn OpenAI: `usage.prompt_tokens_details.cached_tokens`
   (bỏ key top-level để SDK strict-schema không kêu).

**Việc nên làm sau khi lên prod** (Neon P1/P2, đã ghi ở §9):
**Việc nên làm sau khi lên prod** (Neon P1/P2): **đã xong** hai việc đầu —
`stream_options.include_usage` cho SSE và `usage` thật cho `/v1/responses` (xem §7.9).
Còn lại (không chặn): alert theo tỷ lệ `X-Quick-Usage: estimated` ở non-stream.

**Model map gợi ý** (Neon khuyến nghị bật strict-with-map; hiện mặc định vẫn relaxed để không chặn
turn khi AWS trả id khác theo `agent_mode`):

```powershell
$env:QUICK_MODEL_MAP = '{"us.anthropic.claude-opus-5-5":"quick-pro"}'
$env:QUICK_MODEL_STRICT = '1'
```

**`usage` thật đã ra client** (đã plumb `QuickProvider` → `createGatewayServer` → `resolveUsage()` →
`buildChatCompletionJson` / `buildResponsesJson`) — số liệu dưới đây là bản **đã chuẩn hoá** theo §7.9:

```json
{"usage":{"prompt_tokens":70641,"completion_tokens":4,"total_tokens":70645,
          "prompt_tokens_details":{"cached_tokens":69205},"estimated":false}}
```

Header `X-Quick-Usage: upstream` (trước là `estimated`) chỉ xuất hiện ở response **non-stream**
(vì chỉ lúc đó mới biết chắc). Không có `turn_usage` (synthetic/profile) thì tự fallback về ước
lượng — `estimated: true`.

### 7.9 Usage chuẩn OpenAI — quy tắc chuẩn hoá (nợ §9 đã đóng)

`resolveUsage()` trong `src/http/openai-mapper.mjs` là **một nguồn duy nhất** cho mọi con số token:

| Hạng mục | Trước | Nay |
|---|---|---|
| `prompt_tokens` | `input_tokens` của AWS (`4`) | `input_tokens + cache_read + cache_write` — OpenAI tính cache **trong** prompt |
| `total_tokens` | pass-through AWS (`70645`) | `prompt + completion`, vẫn giữ tổng AWS khi lớn hơn (phần AWS không itemise được cộng vào prompt) |
| `cached_tokens` | key top-level | `usage.prompt_tokens_details.cached_tokens` (chuẩn OpenAI) |
| `/v1/responses` | luôn `estimated: true` | `input_tokens/output_tokens/total_tokens` thật + `input_tokens_details.cached_tokens` |
| streaming | không có usage | `stream_options.include_usage` ⇒ chunk cuối `choices: []` + `usage` thật |

Hệ quả phải nhớ: bất biến OpenAI **`total_tokens === prompt_tokens + completion_tokens`** luôn đúng,
nên `prompt_tokens` **không còn là 4** như bản ghi cũ ở §7.8 — đó là chủ ý (review R10-E), không phải lỗi.
`estimated: true/false` vẫn nằm trong `usage` như một field mở rộng của gateway (giữ nguyên cho chat,
nay có cả ở responses).

**Stream `include_usage` (`POST /v1/chat/completions`)**

- chỉ nhận `stream_options.include_usage` (boolean); `stream_options` mà thiếu `stream: true` ⇒
  `400 INVALID_STREAM_OPTIONS`; `include_usage` không phải boolean ⇒ `400` cùng mã.
- sub-key lạ trong `stream_options` (`include_obfuscation`, …) **được bỏ qua** vì SDK mới gửi kèm và
  chúng không đổi wire — fail-closed ở đây sẽ làm hỏng client mà không được gì.
- mọi chunk thường mang `usage: null`, rồi **một** chunk `{"object":"chat.completion.chunk","choices":[],"usage":{…}}`
  ngay trước `data: [DONE]`; `finish_reason` **vẫn** ở chunk trước đó (đặt vào chunk usage sẽ làm
  stream handler đóng sớm).
- stream lỗi giữa đường ⇒ chunk `incomplete` và **không** có chunk usage (usage không đáng tin).
- header `X-Quick-Usage: upstream|estimated` chỉ còn ở response **non-stream**; response **stream** bỏ
  header này vì chỉ biết chắc ở chunk cuối (header không được nói ngược với body — R7-B/R10-C).

Test: `test/unit/usage-plumbing.test.mjs` (9 test) + contract
`M3 Contract: stream_options.include_usage + /v1/responses report real upstream usage`
(chạy turn thật qua fake wsproxy, xác nhận `usage: null` từng chunk + chunk cuối + header).

**Review vòng 10 (Neon)** — áp dụng nguyên 4/5 điểm:

1. `stream_options` thiếu `stream: true` ⇒ 400; sub-key lạ bỏ qua (không fail-closed) ✔
2. chunk usage `choices: []`, không `finish_reason`; **mọi** chunk trước đó `usage: null` ✔
3. bỏ `X-Quick-Usage` ở response stream (header không được đoán) ✔
4. `prompt_tokens` **bao gồm** cache + bất biến `total = prompt + completion` ✔
5. ⚠️ **giữ** `usage.estimated` (Neon khuyên bỏ field phi chuẩn): đây là field đã ship cho chat và là
   **cách duy nhất** để client stream biết con số là thật hay ước lượng (header đã bị bỏ ở stream).
   Bỏ nó đi sẽ mất thông tin mà không đổi được gì về tương thích — nếu sau này cần strict-schema tuyệt
   đối thì đổi sang header riêng cho cả hai endpoint trong **một** lần bump version.

---

## 8. Quyết định thiết kế đáng nhớ (đừng làm lại)

1. **Không bịa endpoint AWS**: mọi thứ chưa chứng minh đều để `TODO:` và loader **từ chối khởi động**.
2. **1 socket = 1 turn**: đóng ngay khi `text_complete`; không giữ socket để tránh timeout im lặng.
3. **`text_complete.payload.text` là toàn bộ text** → không phát lại nếu đã có delta (nếu không sẽ gấp đôi).
4. **Không failover sau commit** (đã gửi byte cho client) — chỉ phát `incomplete`.
5. **Cookie không bao giờ lên đĩa plaintext**: `serializeCredentials()` bóc `cookieHeader`/`csrfToken`.
6. **EventStream phải verify cả 2 CRC** — 472 frame thật đã pass, đây là bằng chứng envelope đúng.
7. **Tool không bao giờ ghi/xoá ngoài thư mục input**: từng xoá mất `~/Downloads/qs-frames.json`
   của operator → từ đó mọi fixture test dùng `mkdtemp`.
8. **`wsUrl` là secret ngang cookie** (chứa `mbtc`) ⇒ seal trong vault, strip khỏi `credentials.json`,
   chỉ trả metadata redact. Cấm log nguyên URL: mọi error đi qua `redactSecrets()`.
9. **Không có "cookie nhưng thiếu wsUrl"**: account đó bị loại khỏi routing; `QUICK_LIVE=1` thiếu 1 trong 2 ⇒ refuse boot.
10. **1 account = 1 turn đồng thời** ở live mode (`maxConcurrency` clamp = 1) vì chung `workingSessionId`.
11. **Không relax bảo mật để test**: `ws://` loopback chỉ mở khi `QUICK_LIVE_ALLOW_LOOPBACK=1`.
12. **`panel(title, sub, content, action?)` chỉ có MỘT content node.** Nhiều `body(...)` liền nhau sẽ bị
    nuốt vào `action`/`attrs` ⇒ UI thiếu nút mà code vẫn "đúng". Luôn gộp: `el('div', {class:'form-stack'}, …)`.
13. **Snippet client/MCP sinh từ một hàm duy nhất** (`presetSnippet`) để không lệch giữa Overview/Models/Settings.

---

## 9. Nợ kỹ thuật đã biết

Đã đóng trong đợt này: turn thật, `mbtc`/csrf, subprotocol, quota probe (`?mbtc=`), model attribution
(relaxed có map), account dummy, session hết hạn (302 ⇒ `reauth_required`), UI parity + Requests.

Còn lại (không chặn vận hành):

- **Model attribution mặc định `relaxed`**: chưa điền `QUICK_MODEL_MAP` ⇒ nếu AWS âm thầm đổi model thì
  gateway vẫn trả turn (có ghi `modelStates[].lastResolvedModelId` để soi). Muốn fail-closed: map + `QUICK_MODEL_STRICT=1`.
- ~~Streaming chưa có usage thật~~ — **đã xong**: `stream_options.include_usage` cho SSE và `/v1/responses`
  dùng `usage` thật (chuẩn hoá theo §7.9). Chỉ còn thiếu alert theo tỷ lệ `X-Quick-Usage: estimated`.
- **Attachment/image upload** cho live mode: `QuickLiveConversationApi.uploadAttachment` trả **501**.
- **Phiên AWS ngắn hạn** (~30–60 phút): phải import lại (`live:bind` / dán cURL). Không tự mint được
  `mbtc` — đã kiểm tra HAR: nó **không** có endpoint cấp token riêng (xem §7.4c).
- **Multi-account**: mỗi account có **profile Chrome riêng** (§12.24) ⇒ thêm account thứ 2 hoạt động.
  Cái giá: mỗi AWS account phải đăng nhập/MFA một lần trong profile của nó.
- **`live:bind` cần Chrome debug trên profile riêng** (cổng 9222 = mọi process local đọc được cookie).
  Không có cách nào nhanh hơn mà an toàn (userscript bị HttpOnly/CORS chặn; đọc DPAPI dễ vỡ).
  → **đã có keeper** (§12) dùng `--remote-debugging-port=0` + `DevToolsActivePort`, không mở cổng cố định.
- **Auto-refresh chỉ ở mức `reactive`** (làm khi một turn chứng minh phiên chết). Proactive
  (T-10' + lọc theo traffic) **chưa làm** vì TTL thật của `mbtc`/phiên chưa đo được — cần
  `live:ttl-probe` (§12.7) rồi mới chọn ngưỡng, nếu không sẽ thành "reload mỗi 5 phút" = chữ ký bot.
- **Keeper chưa có Windows service** (chạy `npm run keeper` trong terminal/user session). Nếu chạy
  dưới user khác hoặc SYSTEM ⇒ **DPAPI/App-Bound Encryption** của Chrome làm cookie store không đọc được.
- **Log chỉ truncate lúc khởi động** (`truncateOversizedLogs`, >5 MB): gateway/keeper chạy liên tục vài
  tuần vẫn có thể phình. Muốn chặn hẳn thì cần rotate theo thời gian (hoặc chạy dưới NSSM/service có
  log rotation) — chưa làm, không chặn vận hành.
- **Profile Chrome cũ (tạo trước R26)** vẫn có `Default/Extensions` ~4 MB: cố ý **không** migrate vì
  sửa `Preferences`/`Secure Preferences` (HMAC) có thể khiến Chrome coi là hỏng và xoá phiên. Nút
  "Xoá profile Chrome" là đường thoát nếu cần sạch hoàn toàn.
- **Requests page là in-memory** (mất khi restart, capacity 200/`QUICK_JOURNAL_CAPACITY`).
  Chưa có export/persistence (cố ý: không lưu prompt).
- **Không có trang i18n / demo / latency chart** (đặc thù gemini-app2api, bỏ có chủ đích).
- Đo context window thật vẫn chưa làm (gửi prompt dài tăng dần).

---

## 10. Checklist tiếp tục

Đã xong (đợt này):
- [x] Nối quick-live vào `server.mjs` (transport registry + ws-endpoint)
- [x] Credential per-account, retry 401/302 dùng `wsUrl` mới, vault partial update
- [x] Sửa subprotocol đúng như browser (`subprotocol-json` + csrf JSON) — nguyên nhân 500
- [x] Quota probe có `?mbtc=` (từ `invalid` → `valid:true`)
- [x] Usage thật ra client: non-stream + **`stream_options.include_usage`** + **`/v1/responses`**,
      chuẩn hoá theo hợp đồng OpenAI (§7.9)
- [x] Header `X-Quick-Usage: upstream` (chỉ non-stream) + bỏ header ở stream để không nói ngược body
- [x] Admin UI: Overview / Sessions / Models / Requests (+ panel MCP), 106/106 class có style
- [x] Requests journal metadata-only (không lưu prompt, whitelist + test)
- [x] Xoá account dummy + chặn seed khi có state dir
- [x] Neon review vòng 1→9, sửa hết P0/P1 được nêu
- [x] MCP config trong UI: Quick connect (5 preset) + panel Settings + Copy; sửa bug `panel()` nhiều content

Việc còn lại:
- [ ] Import phiên thật (§0.3 bước 1) → chạy 1 turn → xác nhận `transport.mode = quick-live`
- [ ] Điền `QUICK_MODEL_MAP` + bật `QUICK_MODEL_STRICT=1`
- [x] `stream_options.include_usage` cho SSE; nối usage vào `/v1/responses` (§7.9)
- [ ] Upload attachment (cần capture frame có ảnh)
- [ ] Đo context window thật; kiểm tra hành vi khi 2 account cùng chạy (sticky/failover)
- [x] **Session keeper** (§12): sidecar sở hữu Chrome, harvest cookie+wsUrl qua CDP, tự refresh
      `reactive`, UI "Sign in & auto-import" + "Refresh with Chrome"
- [ ] Proactive refresh T-10' (sau khi đo TTL) + keeper như Windows service (cùng user)

---

## 11. Login / Xác thực tài khoản — trạng thái chi tiết

### 11.1 Ba đường đăng nhập (đều đã có backend + UI + test)

| # | Đường | Backend | UI | Dùng khi nào |
|---|---|---|---|---|
| 1 | **Paste token thủ công** | `POST /admin/api/accounts` (`accessToken`) | Dialog **+ Add account** | Test/synthetic, hoặc upstream dùng bearer token |
| 2 | **OAuth PKCE loopback** | `src/quick-wire/oauth-loopback.mjs` + `GET/POST /admin/api/accounts/login/{status,start}` + `GET …/login/pending` | Nút **Sign in with provider** (chỉ hiện khi `providerLogin.configured`) | IdP **cho phép** `redirect_uri` loopback (AWS Signin **không** cho → thực tế không dùng được cho Quick) |
| 3 | **Browser session cookie** ← dùng cho AWS Quick | `SessionVault` AES-256-GCM + `GET/POST/DELETE /admin/api/accounts/:id/session` + `GET /admin/api/sessions/stats` | **Drawer → “Browser session (cookie)”** và ô cookie trong dialog Add account | Mặc định cho `quick.aws.com` (đăng nhập AWS Signin/SSO trong trình duyệt rồi import cookie) |

### 11.2 UI vừa bổ sung (trước đây thiếu)

**Account drawer → mục “Browser session (cookie)”**
- Badge: `active` (teal) / `expired` (rose) / `none`
- Hiện tên cookie, hạn (`expiresAt` hoặc “session cookie”), thời điểm import
- Textarea **Cookie header** + ô `x-amzn-csrf-token` (optional) + nút **Import session**
- Nút **Delete session** (account chuyển `reauth_required`)
- Ghi chú trong UI: *“Stored AES-256-GCM encrypted; never written to state.json.”*
- Nếu thiếu `GATEWAY_DATA_DIR` → hiện `SESSION_VAULT_UNAVAILABLE`

**Dialog “Add account”**
- Thêm ô **Browser cookie (optional)** → tạo account + import cookie trong **1 bước**
- Ô token không còn `required` (cookie là credential chính)
- Tạo mà chưa có cookie → toast nhắc import trước khi go live

### 11.3 Bảo mật của đường cookie (đã kiểm chứng)

- `sessions.enc.json` (0600) + key 32 byte (`session.key` 0600 `O_EXCL`, chặn symlink) **hoặc** `QUICK_VAULT_KEY` base64
- Cookie **không bao giờ** ghi plaintext: `serializeCredentials()` bóc `cookieHeader`/`cookie`/`csrfToken`, chỉ giữ cờ `cookieSession: true`
- Hydrate vào RAM chỉ trong thời gian request
- `Expires`/`Max-Age` được parse → hết hạn ⇒ lỗi **permanent** ⇒ account `reauth_required` (không retry mù)
- Test: quét toàn bộ `~/.quick-app2api` sau khi import → **no plaintext cookie on disk**

Kiểm chứng live (gateway 18990):
```
GET  /admin/api/accounts/:id/session   → {"stored":false}
POST /admin/api/accounts/:id/session   → {"stored":true,"names":["sessionid","csrf"],"expired":false,…}
DELETE /admin/api/accounts/:id/session → 200
```

### 11.4 Hai điểm trước đây còn hở — ĐÃ XỬ LÝ

1. **Cookie giờ là credential của WebSocket live** — `transport-registry.selectTransport()` chọn
   `quick-live` khi vault có cookie + wsUrl; `QuickProvider` truyền credential của account đang chọn qua
   `QUICK_LIVE_INIT_KEY`. Import session là dùng được ngay (không cần cấu hình adapter tay).
2. **`mbtc` ngắn hạn** — `wsUrl` được seal trong vault cùng cookie, `refreshSession()` trả lại `wsUrl`,
   provider re-encode mỗi attempt ⇒ 401 lúc upgrade tự retry 1 lần với URL mới nhất trong vault.
   Không còn `QUICK_WS_URL` hardcode trong code (env chỉ là đường bootstrap tiện dụng).

**Còn lại (không tự động hoá được):** chính việc *lấy* `wsUrl` mới vẫn phải do operator copy từ DevTools
(không có endpoint công khai cấp `mbtc`). Gateway phát hiện + báo `UPSTREAM_AUTH_EXPIRED`/`reauth_required`.

### 11.5 Login KHÔNG thể tự động hoàn toàn với AWS Quick

`quick.aws.com` dùng **AWS Signin / IAM Identity Center** rồi phát session cookie. Không có client công khai +
loopback redirect cho phép đoán trước, nên bước đăng nhập **luôn do operator làm trong trình duyệt**; gateway chỉ
import + mã hoá cookie, theo dõi hạn và phát hiện `reauth_required`. Đó là mức hoàn thiện đúng cho kiến trúc này.

---

## 12. Tự động lấy phiên: session keeper (sidecar) — theo review R10 của Neon

Mục tiêu: bấm **Add account** là Chrome tự mở, bạn chỉ đăng nhập + MFA; và khi phiên chết thì tự
refresh — **không** phải "reload mỗi 5 phút".

### 12.1b Kiểm tra MCP đang hoạt động — `npm run mcp:smoke`

"connected" trong config client **không** phải bằng chứng. Bốn thứ thực sự hay hỏng, mỗi thứ một
bước và một exit code riêng:

```powershell
npm run mcp:smoke                 # dùng GATEWAY_API_KEY trong .env, hoặc key trong ~/.pi/agent/mcp.json
npm run mcp:smoke -- --no-turn    # chỉ kiểm tra auth + pool (không đốt quota)
npm run mcp:smoke -- --json       # kết quả máy đọc được (dùng cho CI/pre-flight)
```

| Bước | Bắt được lỗi gì |
|---|---|
| `gateway reachable` | gateway chưa chạy / sai port → **exit 1** |
| `anonymous request rejected` | `/mcp` trả 200 khi không có Bearer ⇒ **hổng bảo mật** → exit 2 |
| `initialize` | key sai/bị revoke → **exit 2** |
| `tools/list` | tool bị thiếu/đổi schema → **exit 3** |
| `account pool` (`quick_quota`) | phiên AWS hết hạn (`reauth>0`, `eligible=0`) → **exit 4** — không tốn 1 lượt generation |
| `ask_quick real turn` | cả chuỗi MCP → gateway → WebSocket → AWS; kỳ vọng đúng chữ `SMOKE-OK` → **exit 5** |

Đã chạy thật trên máy này: 6/6 ok, `ask_quick` trả `SMOKE-OK` trong 3.5s (acc `alpha`).
Ba kịch bản lỗi đã thử: sai key ⇒ exit 2, port sai ⇒ exit 1, `--no-turn` ⇒ OK không đốt quota.

### 12.1 Vì sao là sidecar riêng, không nhúng vào gateway

| | Trong gateway | **Sidecar (đã chọn)** |
|---|---|---|
| Blast radius | một lỗi admin-API/SSRF ⇒ đọc **mọi cookie** trong profile + spawn process | gateway vẫn zero child-process; chỉ gọi HTTP loopback có token |
| Quyền Chrome | gateway (server HTTP) giữ CDP | process riêng, dừng được độc lập |
| Test offline | phải giả lập cả gateway | inject launcher/CDP, không cần Chrome |

Neon R10-A: **bác** phương án nhúng. Kèm theo: `--remote-debugging-port=0` + file `DevToolsActivePort`
(không mở 9222 cố định), không `--remote-allow-origins`, không cờ anti-automation.

### 12.2 Chạy

```powershell
npm run keeper:init                     # sinh keeper.token (0600) dùng chung 2 phía
npm run keeper:armed     # sidecar: http://127.0.0.1:18993
npm run keeper -- --status              # hỏi sidecar đang làm gì
npm run keeper -- --once --account main --mode login     # 1 lần: mở Chrome headed để đăng nhập
npm run keeper -- --once --account main --mode refresh    # 1 lần: refresh headless
npm run keeper -- --status                                # armed? busy? lỗi cuối?
```

> Không muốn restart sidecar? Bấm **Arm for 15 minutes** trong Admin (Settings → Browser session
> automation) hoặc ở dialog "Chưa thể mở Chrome": `POST /admin/api/keeper/arm` ⇒ `POST /arm` của
> keeper, tự hết hạn sau 15 phút. Chặn hoàn toàn: `QUICK_KEEPER_DISALLOW_RUNTIME_ARM=1`.

Sau đó: **Admin → Settings → Browser session automation** (bảng trạng thái + chọn mode
`off`/`reactive`), **Accounts → + Add account → "Sign in & auto-import với Chrome"**,
**Sessions/Account drawer → "Refresh with Chrome" / "Sign in again"**.

### 12.3 Luồng "Add account" (headed, đúng biên giới)

```
UI: tạo account → POST /admin/api/keeper/refresh {mode:"login"}
  → gateway (Bearer nội bộ) → keeper
  → keeper: launch Chrome headed, profile RIÊNG, --remote-debugging-port=0
  → mở https://quick.aws.com/   ← người tự đăng nhập + MFA trong cửa sổ đó
  → poll mỗi 1.5s: URL quick.aws.com? có aws-ds-access-token chưa hết hạn? bắt được WS upgrade?
     • thấy signin.aws.amazon.com / *.awsapps.com ⇒ needs_login, DỪNG (0 retry)
     • đủ 3 ⇒ setBlockedURLs → Page.reload → bắt wsUrl tươi (token CHƯA bị browser tiêu)
  → POST /admin/api/keeper/session {cookieHeader, wsUrl, csrfToken}  (Bearer keeper token)
  → gateway seal AES-256-GCM vào vault, account signed_in, UI tự cập nhật
  → keeper đóng Chrome (Browser.close → 3s → taskkill /T /F nếu còn)
```

**Không bao giờ tự động:** nhập mật khẩu, MFA/TOTP/WebAuthn, consent IdP, lưu SSO credential.

### 12.4 Vòng refresh (thay cho "mỗi 5 phút")

| Cơ chế | Khi nào | Trạng thái |
|---|---|---|
| **Reactive** | keeper poll `GET /admin/api/keeper/work` (20s) → account `reauth_required`/`missing_ws` | ✅ MVP |
| **Manual** | nút "Refresh with Chrome" / "Sign in again" (bỏ qua cooldown, vẫn tính trần giờ) | ✅ |
| **Proactive T-10'** | khi TTL đo được + có traffic 15' gần nhất | ⏳ v2 (§9) |
| ~~fixed 5 phút~~ | — | ❌ bị loại: chữ ký bot cho WAF, đốt quota, xoay `mbtc` giữa stream |

Trần an toàn: **1 browser/lúc**, **1 launch/60s**, **≤10 launch/giờ**; lỗi tạm backoff
30s→2m→10m rồi `stale`; redirect IdP ⇒ `needs_login`, **không** retry.

### 12.5 State machine

`unconfigured → waiting_login → live → refreshing → stale → needs_login`

UI hiển thị `needs_login (SSO hết hạn)` + nút **Re-authenticate**; keeper **không** tự bật cửa sổ
Chrome ngầm để "sửa" SSO.

### 12.6 Bảo mật (đã làm, có test)

| Kiểm soát | Ở đâu |
|---|---|
| Gateway **không** spawn process | toàn bộ `src/server.mjs` (không import `child_process`) |
| Token riêng gateway ↔ keeper (0600, hoặc `QUICK_KEEPER_TOKEN`) | `src/keeper/config.mjs` |
| Keeper API: Bearer + loopback peer + loopback `Host` | `createKeeperServer()` |
| Gateway machine API: Bearer + loopback peer + loopback `Host` (chống DNS rebinding) | `authorizeKeeperMachine()` |
| `QUICK_KEEPER_ARMED=1` mới được mở Chrome | `createKeeperState().canLaunch()` |
| Profile riêng + `icacls /inheritance:r` (Windows) / `0700` | `ensureProfileDir()` |
| `wsUrl` validate lại ở gateway (`validateQuickWsUrl`) trước khi seal | `/admin/api/keeper/session` |
| Redaction: log chỉ code/reason/cookie **names**, không cookie/`mbtc`/path tuyệt đối | `status()`, `defaultLog()` |
| Không cờ né phát hiện (`AutomationControlled`, `--no-sandbox`, `remote-allow-origins`) | `chromeArgs()` + test |
| Token rotate không cần restart gateway | `readKeeper()` resolve lazily |

`sessionAutomation` mặc định **`off`**: sidecar không được tự mở browser sau lưng operator.

### 12.7 Đo TTL trước khi bật proactive (việc còn lại)

`mbtc` = CSRF token, không có `exp`; bằng chứng hiện có: phiên 21h ⇒ 302, còn §7.4c nói nó được
dùng lại cho ~127 request. Vì vậy **chưa** chọn ngưỡng proactive. Khi cần:

1. thêm `harvestedAt` + `firstAuthErrorAt` vào journal/session metadata (đã có `wsUpdatedAt`);
2. chạy keeper `reactive` vài ngày, xem phân bố `firstAuthErrorAt - wsUpdatedAt`;
3. chọn `T-10'` (hoặc bỏ proactive nếu TTL > 2h) rồi mới bật `mode: proactive`.

### 12.8 Disclaimer (nên dán vào README/UI)

> Personal, local development use only. Not affiliated with or endorsed by AWS. Captures **your own**
> authenticated browser session locally; do not share sessions across users, bypass MFA, or expose to
> a network. Use is subject to your organization's IT policies and AWS Terms of Service.

### 12.9 Review R11 — lỗi nút "Sign in & auto-import" và cách sửa

Tái hiện được trên máy: bấm nút ⇒ `409 KEEPER_NOT_ARMED`, dialog giữ nguyên, **account vẫn được
tạo nhưng không có phiên**; bấm lại ⇒ **tạo account trùng**; và sau khi đăng nhập xong UI **không**
tự đọc lại phiên. Năm sửa đổi:

| # | Lỗi | Sửa |
|---|---|---|
| A | Tạo account trước rồi mới hỏi keeper ⇒ account mồ côi khi bị từ chối | **Preflight trước khi tạo** (config/reachable/chrome/profile-lock/armed/busy); nếu keeper từ chối (không 202) ⇒ **rollback DELETE** account vừa tạo (chỉ rollback trước 202, sau 202 giữ account để Retry dùng lại) |
| B | `QUICK_KEEPER_ARMED` chỉ đọc lúc boot ⇒ nút "chết" tới khi restart sidecar | **Runtime arm**: `POST /arm {ttlMs}` (clamp 60s–15m, tự hết hạn, có audit log) + nút **Arm for 15 minutes**; kill switch `QUICK_KEEPER_DISALLOW_RUNTIME_ARM=1` |
| C1 | Trang AWS Signin/MFA bị coi là lỗi ⇒ dialog thoát sớm | `waitForSignIn({stopOnIdp:false})` cho luồng **interactive**; chỉ refresh **ngầm** mới coi IdP là `needs_login` (0 retry) |
| C2 | Profile Chrome đang bị cửa sổ khác giữ lock ⇒ lỗi ở lúc spawn | `profileLockState()` + preflight `KEEPER_PROFILE_LOCKED` (không xoá lock hộ, không spawn) |
| C3 | Không biết keeper đang đăng nhập **AWS account nào** ⇒ bind nhầm cookie | `upstreamAccountId` (lấy từ path `wsUrl`, **không** phải secret) lưu trong vault + hiện ở drawer |
| D | Đóng dialog giữa lúc chờ ⇒ Chrome mồ côi, `busy` kẹt, lần sau `409` | Dialog **polling 2s** theo đúng `accountId`, hiện state/busy/lastError, Retry tại chỗ; **Cancel/đóng dialog gửi `/cancel`** (kill Chrome); thoát khi keeper restart/`unreachable`/`stale`/quá budget |

Đã kiểm chứng live (gateway 18990 + keeper 18993, Chrome thật):
`preflight armed:false` → `create` → `refresh: 409 KEEPER_NOT_ARMED` → `arm` (200, `armedUntil`) →
`refresh: 202 waiting_login` → chờ 40s trên trang AWS Signin **vẫn `waiting_login`** (không thoát sớm)
→ `cancel` ⇒ **0 process Chrome mồ côi**, `busy:false` → `refresh` lại **202** (không `409 KEEPER_BUSY`)
→ kill keeper giữa lúc chờ ⇒ panel `KEEPER_UNREACHABLE` + hint → restart keeper ⇒ `reachable:true`.

### 12.10 Review R12 — 3 lỗi còn lại sau R11 (Neon), đã sửa

| # | Lỗi | Sửa | Test |
|---|---|---|---|
| 1 | POSIX `SingletonLock` là **symlink treo**: `existsSync`/`statSync` đi theo link ⇒ `ENOENT` ⇒ báo "không lock" trong khi Chrome đang chạy | `profileLockState()` dùng **`lstat`** (không bao giờ follow), vẫn không xoá lock hộ | `chrome: POSIX SingletonLock is a dangling symlink…` |
| 2 | `stale` sau timeout hiện Retry, bấm Retry lại bị `409 KEEPER_BACKOFF` | `requestRefresh()` là **manual**: bỏ qua **backoff + cooldown** (vẫn giữ `armed`/`busy`/trần giờ) và `clearBackoff()`; dialog phân biệt `cancelled`/`timeout`/`profile_locked`/`backoff` thay vì một câu chung | `keeper state: a manual retry clears the backoff gate…` + contract `Retry right after a timeout is accepted` |
| 3 | Poll 2s/chặng + `refresh()` 7 endpoint từ trong dialog; response trễ sau khi đóng dialog vẫn sửa UI | **chained `setTimeout` 3s** (không stack), `alive()` chặn poll sau khi dialog đóng, **không** gọi `refresh()` toàn cục khi lỗi — chỉ refresh đúng slot của drawer; `refresh()` chỉ ở trạng thái thành công/đóng | kiểm bằng live e2e bên dưới |

Neon cũng xác nhận (không cần sửa): arm **không cần timer** (so clock mỗi lần gọi) và `arm()` khi `busy`
chỉ đổi `armedUntil`, không phá job đang chạy; `upstreamAccountId` để cleartext trong vault là chấp nhận
được (không phải secret) — nhưng phải **validate** trước khi lưu (đã lấy qua `validateQuickWsUrl`).

Account không có phiên (tạo xong nhưng keeper chết giữa chừng, hoặc tab đóng giữa create và refresh)
giờ là **trạng thái hạng nhất** trên account card (`No session — Sign in`) + nút Delete, nên không ai bị
"kẹt" dù rollback phía client không chạy được (R12-B).

Kiểm chứng live lần cuối: `arm 200` → `create` → `refresh 202 waiting_login` → **park 36s trên trang AWS
Signin vẫn `waiting_login`** → `cancel 200` → `retry 202` (không 409) → `cancel` ⇒ **0 Chrome mồ côi**
→ dọn account test 200.

### 12.11 Review R13 — 3 lỗ cuối (Neon), đã sửa; R11/R12 = PASS

| # | Lỗ | Sửa |
|---|---|---|
| A | Auto-poll 20s vẫn gọi `begin()` khi đang có run ⇒ mỗi 20s ném `KEEPER_BUSY` (rác log, dễ hiểu sai là lỗi) | `tick()` **return sớm** khi `busy`/`waiting_login`/`refreshing`; `KeeperConflict` chỉ còn là lưới an toàn cho race |
| B | `POST /cancel` trả 200 trước khi Chrome thoát ⇒ bấm Retry ngay có thể dính `KEEPER_PROFILE_LOCKED`/`BUSY` | `cancel()` **await** `closeChrome()` (đã có kill-tree fallback) rồi mới trả; nếu browser vẫn sống ⇒ `KEEPER_CANCEL_INCOMPLETE` thay vì giả vờ thành công |
| C | Đóng tab/reload không bắn `close` của `<dialog>` ⇒ Chrome mồ côi | `pagehide` + `fetch(..., {keepalive:true})` gọi `/cancel` (chỉ request browser còn gửi được sau pagehide) |
| D | `armedUntil` hết hạn trong lúc dialog mở ⇒ Retry trả `KEEPER_NOT_ARMED` nhưng hiện câu chung | Thêm nhánh copy cho `KEEPER_NOT_ARMED` ("arm đã hết hạn — bấm Arm for 15 minutes") và `KEEPER_CANCEL_INCOMPLETE` |

Neon giữ nguyên khuyến nghị: manual retry **bỏ backoff + cooldown cũ**, nhưng `begin()` vẫn đóng dấu
launch mới ⇒ **auto-path vẫn chờ đủ 60s** (chống "burstiness" — tín hiệu WAF mạnh nhất).

Kiểm chứng live: `arm 200 → create → refresh 202 → park 25s` (auto-poll **không** launch thứ 2,
`launchesLastHour:1`, log **0** dòng `KEEPER_BUSY`) → `cancel 200` → `retry 202` → `cancel` ⇒
**0 Chrome mồ côi** → dọn account 200.

### 12.12 Review R14 — chống account trùng + phát hiện rebind AWS account

Tìm thấy trên máy thật: **2 account cùng label, cùng `hasSession:false`** (di chứng của luồng cũ
"tạo rồi mới hỏi keeper"). Sửa:

| Việc | Chi tiết |
|---|---|
| **Idempotent theo label** | Bấm "Sign in & auto-import" với label đã tồn tại ⇒ **dùng lại** account đó (nếu đã có phiên thì báo và mở drawer); chỉ tạo mới khi label chưa có |
| **Rollback có phạm vi** | Chỉ `DELETE` account do **chính lần bấm này** tạo; account dùng lại không bao giờ bị xoá bởi một retry thất bại |
| **`hasSession` / `liveRequired`** trong `toSafeAccountView` | Account chưa có phiên hiện rõ `No session — …` trên card thay vì trông như account bình thường (R12-B) |
| **Rebind AWS account** | `vault.put()` so `upstreamAccountId` **trước khi ghi đè**, trả `upstreamAccountChanged` + `previousUpstreamAccountId`; gateway trả cờ đó; UI toast cảnh báo khi phiên thuộc AWS account khác — không âm thầm đổi chủ |

### 12.13 Review R14 (Neon) = **READY TO SHIP** + 2 việc làm nốt

Neon xác nhận 4 fix R13 đóng đúng, không còn blocker cho luồng "Add account → Sign in & auto-import".
Hai việc khuyến nghị đã làm luôn:

| Việc | Chi tiết |
|---|---|
| **Label là natural key ở server** | `POST /admin/api/accounts`: label trim+lowercase trùng ⇒ `409 ACCOUNT_LABEL_EXISTS`, trừ khi gửi `reuseByLabel: true` ⇒ trả **200** `{created:false, reusedByLabel:true}` với account cũ. UI dùng cờ này nên 2 tab đua nhau vẫn chỉ có **1** record; rollback chỉ chạy khi `created === true` (server-authoritative, không phải "convenience" phía client) |
| **Rebind có log bền vững** | Ngoài toast, gateway `console.warn` một dòng: `session rebind: account X moved from AWS account A to B` (chỉ id, không cookie) — để soi lại khi attribution sai |

Neon cũng lưu ý (đã ghi nhận, **không** chặn): Rebind chỉ bắt *một* record đổi AWS account, **không** bắt
hai record khác nhau (Prod/Staging) cùng trỏ về một AWS account — chấp nhận được vì vault/router không
giả định 1:1.

Dọn dữ liệu thật trên máy: xoá 2 account trùng label + 1 account `ui-test` + 1 account test, còn lại
`alpha` (có phiên). Kiểm chứng live: `created:true` → lần 2 cùng label (khác hoa/thường + khoảng trắng)
⇒ `created:false, reused:true` cùng `accountId` → không cờ ⇒ **409**.

### 12.14 Review R15 — "Chrome mở lên một chút rồi tắt" (bug thật, đã tìm ra nguyên nhân)

**Triệu chứng**: bấm Sign in, Chrome mở rồi tự đóng sau vài giây. Log keeper:
`launch 17:28:01 → keeper.cancelled 17:28:05` (4 giây), không có `harvest_failed`.

**Nguyên nhân (không phải bug Chrome)**: dialog "Đăng nhập AWS Quick qua Chrome" dùng **chung**
`<dialog id="action-dialog">` với dialog Add account, và `HTMLDialogElement.close()` bắn sự kiện
`close` **bất đồng bộ**. Luồng cũ: `dialog.close()` (add-account) → `keeperWaitForSession()` mở **lại
cùng element** → sự kiện `close` cũ mới fire → handler "dismissed ⇒ cancel" chạy ⇒ gọi
`POST /keeper/cancel` ⇒ keepers giết Chrome sau ~4s. Người dùng thấy "Chrome tự tắt".

**Sửa (3 lớp)**:

| Lớp | Sửa |
|---|---|
| Element | **`<dialog id="keeper-dialog">` riêng** (CSS dùng selector `dialog` nên không phải sửa `styles.css`); `openDialog({dialogId})` nhận id, và `if (dialog.open) dialog.close()` trước `showModal()` (tránh double-open khi close còn xếp hàng) |
| Sự kiện | `close` của keeper-dialog **không còn cancel**: chỉ dừng polling. Huỷ Chrome là hành động **tường minh** (nút "Huỷ và tắt Chrome" trong panel, hoặc "Cancel run" ở Settings). Escape/backdrop bị `preventDefault()` và **hỏi lại** ("Đóng hộp thoại sẽ HUỶ và tắt Chrome — vẫn tiếp tục chờ?") |
| Audit | `keeper.cancel({requestedBy})` log `keeper.cancel_requested` kèm `requestedBy` (`http`/`shutdown`) + `accountId`; `cancel()` khi idle là **no-op** (không đổi state) nên close event lạc không phá gì |

**Kiểm chứng live sau sửa**: `launch 17:32:31 → session_imported 17:32:43` = **12 giây, Chrome sống
đủ để harvest 9 cookie + wsUrl rồi mới đóng**; poll 3s cho thấy `chromeProcs=8` → `keeper=live`,
phiên vào vault (`aws: 469208186571`, `hasWsUrl: true`).

> ⚠️ Ghi chú vận hành: khi dọn account test tôi đã xoá nhầm `alpha`. Khôi phục bằng cách tạo lại
> account cùng `accountId` (`alice` vẫn còn trong vault) ⇒ **session sealed vẫn còn**, không phải import
> lại. Bài học: **`deleteAccount()` không xoá vault entry**, nên "tạo lại cùng accountId" là cách khôi
> phục đúng; đừng xoá vault khi chưa chắc.

### 12.15 Review R16 — đóng **cả lớp lỗi** "sự kiện DOM cũ bắn vào nội dung mới"

Neon (R16-B) chỉ ra bản sửa R15 **vẫn còn hở**: `if (dialog.open) dialog.close(); showModal();` tự nó
tái tạo đúng bug — `close()` xếp event, `showModal()` mở lại ngay, rồi event cũ bắn vào listener mới
(`{once:true}` còn tệ hơn: nó bị "tiêu" bởi event cũ). Đã đóng bằng **3 lớp** trong `openDialog()`:

| Lớp | Cơ chế |
|---|---|
| **AbortController cho mỗi lần mở** | `dialog._ac?.abort()` đầu hàm ⇒ mọi listener/fetch của lần mở trước chết theo, không thể ghi vào nội dung mới |
| **Generation token** | `dialog._gen = (_gen\|\|0)+1`; `isCurrent()` gate mọi thao tác async (`poll`, `onConfirm`, `dialog.close()`) |
| **Kiểm tra trạng thái thật** | listener `close` `if (dialog.open || !isCurrent()) return;` — close thật luôn có `open === false` |

`openDialog()` trả `{dialog, signal, isCurrent, close}`; waiter dùng `onClose` callback thay vì tự
`addEventListener`. **Esc/backdrop = ẩn panel** (`preventDefault()`), không hỏi bằng `window.confirm()`
(Neon: confirm chặn main thread đúng lúc người dùng đang chuyển sang Chrome), không tắt Chrome.
Huỷ Chrome chỉ còn 2 đường **tường minh**: nút "Huỷ và tắt Chrome" trong panel, và "Cancel run" ở
Settings/banner.

**Banner thường trực** (`keeperRunBanner`): khi `status.busy`, mọi trang hiện dải
`<state> · <account> · <mode>` + **Xem trạng thái** + **Cancel run**; một poll 5s nhẹ giữ banner đúng
kể cả khi panel đã đóng.

**Test khoá lớp lỗi này** (`test/unit/admin-dialog-guard.test.mjs`, 3 test, offline):
1. mô hình `HTMLDialogElement` chứng minh code cũ bắn close **2 lần** cho 1 lần mở (bug tái hiện);
2. guard mới: event cũ bị bỏ, close thật vẫn fire đúng **1 lần**;
3. quét `app.js`/`index.html` để bảo đảm 3 guard còn nguyên, keeper-dialog tách riêng, `onClose`
   **không** gọi `/cancel`, không có `confirm()` blocking, Esc bị `preventDefault`.

Kiểm chứng live sau sửa: `refresh alpha` (headless) → `refreshing` 3→9s → `live` 12s, **không** bị
cancel sớm; trước đó cùng thao tác chết sau ~4s.

### 12.16 Review R17 — F5/reload cũng làm Chrome tắt (lỗi thứ hai của cùng triệu chứng)

Neon (R16) chỉ ra: **`pagehide` bắn cả khi F5/reload**, nên refresh trang Admin là đủ để giết Chrome
đang mở — đúng "mở lên một chút rồi tắt" nếu bạn refresh trong lúc đăng nhập.

| # | Lỗi | Sửa |
|---|---|---|
| 1 | `pagehide` ⇒ `POST /cancel` (F5 giết Chrome) | `pagehide` **chỉ** `stopPolling()`; run sống qua reload (kèm timeout 5 phút của keeper); banner tự re-attach sau khi load |
| 2 | Banner poll 5s có thể **stack** nếu mở/đóng panel nhiều lần | **Một** heartbeat toàn app (`keeperHeartbeatInFlight` guard), chỉ chạy khi `busy`, chỉ `render()` khi trạng thái **đổi** |
| 3 | Bấm "Xem trạng thái"/refresh 2 lần ⇒ gửi 2 lệnh ⇒ `409 KEEPER_BUSY` | `requestKeeperRefresh()` **re-attach** nếu đúng account đó đang chạy, không gọi HTTP lần hai |
| 4 | Poll trễ ghi vào UI đã đóng | `fetch(..., {signal: handle.signal})`, lỗi `AbortError` im lặng, `!alive() \|\| !isCurrent()` chặn trước mỗi lần paint |

**Kiểm chứng live cuối (sau tất cả sửa)**: `arm 200` → `login alpha 202` → `waiting_login/login busy`
ở 3s, 6s (Chrome 8 process) → `live` ở 9s, Chrome đóng sạch → keeper log
`launch 17:39:46 → session_imported 17:39:58` (12s) → phiên vào vault (`aws: 469208186571`, 9 cookie,
`hasWsUrl: true`) → **turn thật** qua `/admin/api/playground` trả `{"model":"quick-standard","text":"OK"}`
⇒ keeper lấy đúng phiên và gateway dùng được ngay, không cần restart.

### 12.17 Review R18/R19 — "thêm account là có lỗi": 6 lỗi thật, đã sửa hết

Người dùng báo "cứ add account mới là lại có lỗi". Tái hiện được **6 lỗi riêng biệt** trên máy thật:

| # | Lỗi (tái hiện được) | Sửa |
|---|---|---|
| 1 | Nút **Create account** (dán cURL / dán tay) trả **409 ACCOUNT_LABEL_EXISTS** nếu label đã tồn tại — do R14 thêm unique-label nhưng đường này không gửi `reuseByLabel` | Upsert-by-label là **mặc định**; `reuseByLabel: false` mới là strict create (dùng cho script). UI báo "Dùng lại account … (đã tồn tại)" thay vì lỗi đỏ |
| 2 | Dán cURL tốt bị **vứt bỏ** khi label trùng (409 xảy ra trước khi import) | Validate cURL **trước** khi chạm state; tạo-hoặc-dùng-lại rồi mới import; rollback `DELETE` **chỉ** khi `created === true` |
| 3 | Label rỗng/khoảng trắng **được chấp nhận** ⇒ account tên rác `acc_d693ea53b9a9` (thấy 2 cái) | Server trả **400 ACCOUNT_LABEL_REQUIRED**; UI chặn trước và focus ô tên |
| 4 | Live mode + account chưa có phiên vẫn hiện **`signed_in`** ⇒ turn nào cũng `400 WS_URL_REQUIRED` | Ở live mode, account mới không có cookie ⇒ `authState: 'reauth_required'` + `needsSession: true`; UI toast *"Account đã tạo nhưng CHƯA có phiên…"*. Synthetic/token-only vẫn `signed_in` (không phá test cũ) |
| 5 | **Restart gateway làm account có phiên bị hạ xuống `reauth_required`** ⇒ rơi khỏi routing, `/ready` sai, card hiện "Sign-in needed" oan. Nguyên nhân: `hasCred` chỉ xét `accessToken/refreshToken/cookieHeader`, **bỏ qua `cookieSession: true`** (dấu hiệu "secret nằm trong vault") | `hasCred` tính cả `cookieSession`; `hydrateStoredSessions()` **xoá marker cũ** khi phiên còn trong vault ⇒ về `signed_in` |
| 6 | Rác test cũ (3 account tên rác) nằm lại trong pool | Endpoint **`GET /admin/api/accounts/sessionless`** (xem trước) + **`POST …/sessionless/purge`** (bắt buộc `{confirm:true}`) + nút **"Dọn account thiếu phiên"** ở trang Accounts; **không bao giờ** xoá account có phiên sealed |

Kiểm chứng live sau sửa: label rỗng ⇒ **400**; tạo mới live-mode ⇒ `authState: reauth_required` +
`needsSession: true`; bấm lại cùng label ⇒ **HTTP 200** `created:false, reusedByLabel:true`; purge
liệt kê đúng 3 account thiếu phiên và xoá, còn `alpha` (có phiên) + 1 account có phiên; **restart
gateway** ⇒ cả 2 account có phiên trở lại `signed_in`, `/ready` `eligible: 2`; `npm run mcp:smoke`
PASS (`SMOKE-OK`).

### 12.18 Review R19 (Neon) — 2 sai sót trong chính bản sửa R18 + 3 edge, đã sửa

Neon bắt được **2 lỗi tôi vừa tạo ra**:

| # | Lỗi | Sửa |
|---|---|---|
| B | "Safety net" trong `isAccountEligible()` cho account `reauth_required` vẫn được route nếu RAM còn cookie+wsUrl ⇒ **che giấu 302 thật**, đốt retry thay vì failover | Bỏ override. `markReauthRequired()` giờ **xoá cookie/csrf/wsUrl khỏi RAM** (bản sealed vẫn trong vault để operator rotate), nên account chết không còn trông "dùng được" |
| A | Tin `authState` đã lưu là chân lý ⇒ lần restart sau lại hạ oan | `authState` chỉ còn là **hint**; `hydrateStoredSessions()` quyết định lại từ vault (có wsUrl ⇒ `signed_in`), và `hasCred` tính cả `cookieSession` (đó là marker "secret ở vault", không phải "thiếu credential") |

Ba edge Neon nêu, đã bịt:

| # | Edge | Sửa |
|---|---|---|
| C | Hai record local cùng trỏ một AWS account ⇒ attribution sai | `importBrowserSession()` trả **409 `AWS_ACCOUNT_ALREADY_BOUND`** kèm label/accountId đang giữ; re-import chính account đó vẫn OK (đường refresh) |
| D1 | Label không normalize ⇒ `"Prod"` vs `"prod "` tạo trùng | So sánh bằng `trim().toLowerCase()` ở **server** (đã có từ R14) + test khẳng định `"  BETA  "` reuse đúng record |
| D2 | Purge xoá account vừa tạo khi operator đang dán cURL | `createdAt` được lưu và serialize; purge **bỏ qua account < 5 phút** |
| D3 | (đã đúng) Create-or-reuse rồi import: nếu import fail trên account **mới** thì rollback, trên account **cũ** thì không | giữ nguyên, có test |

Kiểm chứng live đầy đủ sau sửa:

```
restart          → alpha vẫn signed_in, /ready eligible:1
add "beta"       → created:true, needsSession:true, auth:reauth_required
add "  BETA  "   → created:false, reused:true, CÙNG accountId
purge preview    → count:0 (beta vừa tạo được miễn trừ)
import trùng AWS → 409 AWS_ACCOUNT_ALREADY_BOUND (nêu rõ "alpha (acc_04bf…)" đang giữ)
turn thật        → {"text":"FINAL-OK"}
mcp:smoke        → ALL PASS
```

### 12.19 Review R20 (Neon) — lỗi hồi sinh phiên chết + 4 chỗ phải soát sau khi evict RAM

Neon soát 5 trạng thái và tìm ra **1 lỗi nghiêm trọng** do chính bản sửa R19 gây ra:

> **`session-expired-302` + restart = phiên chết được hồi sinh.**
> `markReauthRequired()` xoá RAM nhưng **vault vẫn giữ bản sealed cũ**; `hydrateStoredSessions()` lại
> coi "vault có wsUrl ⇒ `signed_in`". Sau khi restart, account chết hiện `signed_in`, `/ready` đếm nó
> là eligible, cho tới khi turn kế tiếp lại 302.

Sửa: `markReauthRequired()` ghi thêm **`lastAuthErrorAt`**; hydrate **so sánh** `vaultUpdatedAt >
lastAuthErrorAt` — chỉ khi operator import bản MỚI HƠN thì mới clear marker và hydrate vào RAM. Bản
sealed cũ nằm im (dormant), routing đóng, UI ghi "phiên đã hết hạn — re-auth" thay vì "chưa có phiên".
Thứ tự cũng được sửa: **quyết định trước, gán RAM sau** (bản trước gán cookie chết vào RAM rồi mới
`continue`).

4 chỗ Neon yêu cầu soát (đã kiểm, 2 chỗ phải sửa):

| Chỗ | Kết quả |
|---|---|
| Purge predicate | ✅ đã dựa vào **vault** (`describe().stored`), không dựa RAM ⇒ không xoá nhầm account vừa hết hạn |
| Keeper work queue | ✅ dựa `authState` + `described.hasWsUrl` (vault) ⇒ account bị evict vẫn vào queue `reauth` |
| Refresh/re-encode | ✅ `refreshSession()` **hydrate từ vault**, không đọc RAM; provider re-encode mỗi attempt |
| Admin UI | ⚠️ **đã sửa**: `stored:false` + `authState==='reauth_required'` giờ hiện *"Phiên đã hết hạn (302/401) — bấm Sign in again…"* thay vì *"No session stored"* |
| In-flight turn khi 302 đồng thời | ✅ provider chụp `credentials` vào object riêng cho mỗi attempt (`QUICK_LIVE_INIT_KEY`), không đọc lại giữa turn |

Kiểm chứng live (dùng account thật `alpha`): set marker 302 với `lastAuthErrorAt > vault` ⇒ restart ⇒
`authState: reauth_required`, `hasSession: true` (vault còn), `/ready` **eligible 0** (không route phiên
chết). Clear marker ⇒ restart ⇒ `signed_in`, `/ready eligible 1`, turn thật `ALLDONE`, `mcp:smoke` PASS.

### 12.20 Review R21 — "Chưa thể mở Chrome / chưa arm" hiện liên tục khi bấm Sign in

Triệu chứng: bấm **Sign in & auto-import** ⇒ luôn hiện dialog *"Keeper đang chạy nhưng chưa được arm"*,
và cả khi bấm **Arm for 15 minutes** thì vẫn lặp lại. Trạng thái thật lúc đó:
`{state:'live', armed:false, runtimeArmAllowed:true, chromeAvailable:true, busy:false}` — preflight
**đúng**, vấn đề nằm ở luồng quanh nó. Neon (R21) chỉ ra 2 nguyên nhân gốc:

| # | Nguyên nhân | Sửa |
|---|---|---|
| **1** | `keeperBlockedDialog()` render vào **cùng `#action-dialog`** với form Add account ⇒ **xoá sạch form** đang điền (label, proxy, concurrency, cURL), rồi `close()` ⇒ mất trắng. Mở lại thì arm có thể đã hết hạn ⇒ lặp vô hạn | `<dialog id="keeper-blocked-dialog">` **riêng**; arm không còn chạm vào form |
| **2** | `S.keeper` có thể **cũ tới 5 giây** (heartbeat), nên ngay sau khi arm thành công vẫn đọc `armed:false` ⇒ "phantom not armed" | `freshenKeeper()` đọc `GET /admin/api/keeper` **tại thời điểm click**; `armKeeper()` gán **status từ chính response của `/arm`** vào `S.keeper` (không chờ `refresh()` async) |
| 3 | Arm xong phải bấm lại từ đầu | `keeperBlockedDialog(preflight, {onRetry})` ⇒ arm/“Kiểm tra lại” thành công thì **resume** `runKeeperSignIn()` |
| 4 | Không thấy precondition khi chưa bấm | **Banner inline** trong form Add account (`#keeper-inline-banner`): thông báo + nút **Arm for 15 minutes** / **Kiểm tra lại**; khi `KEEPER_BUSY` thì tự poll 3s để banner tự hết |
| 5 | Armed hết hạn giữa lúc đang MFA | `armed` chỉ là **quyền BẮT ĐẦU**, kiểm 1 lần trước khi launch; run đang chạy không bị kill khi cửa sổ 15' hết hạn (có timeout đăng nhập riêng). Test khoá hành vi này |
| 6 | Double-click ⇒ 2 lệnh ⇒ `KEEPER_BUSY` | Nút disable ngay khi vào `runKeeperSignIn()`, có guard `if (keeperButton.disabled) return` |

Kiểm chứng live: preflight `armed:true` ⇒ tạo `gamma` ⇒ `POST /keeper/refresh` **202** ⇒
`state:waiting_login, busy:true, account:acc_db69…` (Chrome mở thật, không bị tắt) ⇒ `cancel 200`
⇒ **0 Chrome mồ côi** ⇒ xoá account test, còn `alpha`.

### 12.21 Review R22 — 4 lỗ còn lại sau R21, đã bịt

Neon (R22) chỉ ra 4 chỗ vẫn có thể tái hiện triệu chứng "chưa arm" / "treo im lặng":

| # | Lỗ | Sửa |
|---|---|---|
| A1 | `refresh()` (heartbeat) **đang bay** trước lúc arm, resolve **sau** ⇒ ghi đè `armed:true` bằng `armed:false` ⇒ phantom NOT_ARMED lần nữa | `keeperFetchedAt` (monotonic seq) + `applyKeeperPanel(panel,{seq})`; mọi assignment đi qua đó, snapshot cũ bị **drop** |
| A2 | Resume từ blocker gặp blocker khác ⇒ `showModal()` trên `<dialog>` đang mở ⇒ **InvalidStateError** | `handle.close()` **trước** `onRetry()`; `openDialog` chỉ gọi `showModal()` khi `!dialog.open` |
| A3 | `armKeeper()` fail (403/500) đóng dialog im lặng | Hiện panel **"Arm thất bại"** + notice đỏ, giữ dialog |
| B | Banner poll 3s cả khi chỉ chờ arm hết hạn (không cần, vì biết `armedUntil`) | Chỉ poll 3s cho `KEEPER_BUSY` (không biết khi nào xong); với `armed` dùng **một `setTimeout` đúng hạn** `armedUntil - now + 500` |
| C | `S.addDialogBannerRepaint` là hook global, có thể rò closure của DOM đã tháo | Hook **và** mọi timer được clear trong `close` của dialog (`{once:true}`) |
| D1 | Huỷ/timeout **sau 202** để lại account chưa xác thực, lần sau add trùng tên ⇒ lỗi khó hiểu | Card "No session" có nút **"Đăng nhập lại"**; message `AWS_ACCOUNT_ALREADY_BOUND` đổi thành câu người đọc hiểu + UI gợi ý mở account đang giữ phiên |
| D2 | Chrome mở **sau** cửa sổ admin, operator tưởng treo | Panel ghi rõ *"Chrome vừa mở trên máy này … chuyển sang cửa sổ Chrome đó"* |
| D3 | Operator đóng Chrome ngay khi thấy trang landing ⇒ harvest dở | Keeper trả `pageUrl`; khi URL về `quick.aws.com` UI đổi thành *"Đã đăng nhập — đang lưu phiên, ĐỪNG đóng Chrome (~10 giây)"* |

Test khoá (offline, `admin-dialog-guard.test.mjs` 6 test + `keeper-harvest` 8 test): seq guard không
còn assignment thô, không `showModal()` trên dialog đang mở, timer được track & clear, hook clear khi
close, `onTick` cấp URL cho UI.

### 12.22 Review R23 (Neon) — 2 điều kiện cuối, đã đóng

Neon đồng ý đóng R22 với 2 điều kiện, cả hai đã làm + có test:

| # | Điều kiện | Sửa |
|---|---|---|
| A | `keeperFetchedAt` phải **monotonic** và **arm phải tự đẩy high-water mark** trước khi ghi status; nếu không, một `refresh()` mint seq trước khi arm xong vẫn thắng | `armKeeper()` `keeperFetchedAt += 1` **trước** khi ghi `S.keeper`; `applyKeeperPanel` dùng `Math.max(...)` (chỉ tiến, không lùi); **test khẳng định counter không bao giờ bị reset** (`let keeperFetchedAt = 0;` xuất hiện đúng 1 lần, không assignment về 0) |
| B | `pageUrl` không được mang query/hash (redirect SSO có thể chứa `code`/`state`/token) | Keeper chỉ trả **`new URL(url).origin`**; UI cũng reduce về origin trước khi so sánh. Chỉ dùng cho login tương tác (headless giữ nhãn "refreshing" chung) |

Neon kết luận: *"Assuming the arm path bumps keeperFetchedAt and pageUrl strips query/hash, the flow is
clean and verified end-to-end — close R22."*

**Kiểm chứng live luồng đầy đủ đúng như operator làm** (sau tất cả sửa):

```
1) preflight        → armed:false, chrome:true, locked:false, busy:false  ⇒ banner inline + nút Arm
2) bấm Arm          → HTTP 200
3) banner tự cập nhật → armed:true                                        ⇒ banner "sẵn sàng"
4) Sign in          → keeper/refresh HTTP 202 → waiting_login, pageUrl: https://quick.aws.com (origin-only)
5) cancel           → 200, 0 Chrome mồ côi, account test đã xoá, còn alpha(signed_in)
6) mcp:smoke         → ALL PASS (SMOKE-OK)
```

### 12.24 Review R24 — KHÔNG THỂ THÊM ACCOUNT THỨ 2 (nguyên nhân: dùng chung 1 profile Chrome)

**Triệu chứng người dùng báo**: add account mới, bấm Sign in → lỗi

> `This browser session belongs to AWS account 469208186571, which is already imported as "alpha".
> Use that account (or delete it first) instead of adding a duplicate.`

**Nguyên nhân gốc**: keeper mở Chrome với **một** `--user-data-dir` cố định
(`%LOCALAPPDATA%\quick-app2api\profiles\quick`) cho **mọi** account. Profile đó giữ cookie SSO của
`alpha`, nên khi mở Chrome cho account thứ 2, Chrome **tự đăng nhập lại `alpha`** → keeper harvest lại
đúng phiên của `alpha` → gateway từ chối (đúng luật "1 AWS account = 1 record", R19-C). Guard đúng,
nhưng **luồng không dùng được cho multi-account**.

**Sửa (theo Neon R24)**:

| # | Việc | Chi tiết |
|---|---|---|
| A | **Một profile Chrome cho mỗi account** | `profileDirForAccount(profileRoot, accountId)` ⇒ `<root>/<accountId>`; `profileRoot` mặc định `%LOCALAPPDATA%\quick-app2api\profiles` (`QUICK_KEEPER_PROFILE` = root). Nhờ vậy account 2 mở profile **sạch**, không mang cookie account 1; còn refresh của chính account đó vẫn im lặng (SSO/device-trust còn trong profile của nó) |
| B | **Fast-fail trước khi harvest** | Gateway gửi kèm `expectedUpstreamAccountId` + `boundUpstreamAccountIds`; keeper đọc AWS account id từ path `wsUrl` rồi so **trước khi import** ⇒ `KEEPER_WRONG_AWS_ACCOUNT` với câu hướng dẫn, **không** còn 409 mù mờ sau khi harvest |
| C | **Dọn profile dùng chung cũ 1 lần** | `cleanupLegacyProfile()` chạy lúc keeper khởi động: nếu `profiles/quick` (pre-R24) tồn tại và không bị lock ⇒ xoá. Nếu không xoá, nó sẽ tiếp tục đăng nhập mọi account mới thành account đầu tiên. Phiên của `alpha` **không mất** (nằm trong vault, không nằm trong profile) |
| D | **An toàn filesystem** | `accountId` phải khớp `^[A-Za-z0-9_-]{1,64}$`, và `path.resolve(dir)` phải nằm ngay dưới root ⇒ chặn `../`; ACL + `profileLockState()` áp cho **từng** profile; `DevToolsActivePort` đọc đúng trong profile của run đó |
| E | **Hành động phục hồi** | `POST /admin/api/keeper/profile/reset {accountId}` ⇒ `POST /profile/reset` của keeper: xoá **đúng profile của account đó** (không đụng vault). UI: nút **"Xoá profile Chrome"** trong drawer + hint khi gặp `KEEPER_WRONG_AWS_ACCOUNT` |

**Kiểm chứng live trên máy này**:

```
keeper khởi động → removed the legacy shared Chrome profile (it signed every new account in as the first one)
profiles/ (trước)   : quick          ← profile dùng chung, chứa cookie alpha ⇒ ĐÃ XOÁ
profiles/ (sau khi sign-in account 2): acc_bd931c73ad94   ← profile riêng, sạch
keeper status → activeProfile: acc_bd931c73ad94, pageUrl: https://quick.aws.com
profile reset → {"ok":true,"removed":true} → thư mục biến mất, vault của alpha KHÔNG đổi
turn thật → {"text":"R24OK"}   ·  mcp:smoke → ALL PASS
```

**Việc operator cần biết**: mỗi AWS account cần đăng nhập (và MFA) **một lần** trong profile của nó.
Sau đó các lần refresh của account đó là im lặng. Nếu đăng nhập nhầm AWS account vào profile của
account khác, bấm **"Xoá profile Chrome"** rồi đăng nhập lại (đóng cửa sổ Chrome là **không đủ** — cookie
SSO nằm trong profile).

### 12.25 Review R25 (Neon) — 2 lỗ nhỏ còn lại của R24, đã đóng; **sign off**

| # | Lỗ | Sửa |
|---|---|---|
| B | Account có id `quick` sẽ **trùng** đường dẫn profile legacy ⇒ `cleanupLegacyProfile()` xoá profile sống của account đó **mỗi lần keeper restart** | `LEGACY_PROFILE_DIRNAME = 'quick'` là **tên dành riêng**: `profileDirForAccount()` từ chối (`KEEPER_PROFILE_ID_INVALID`, case-insensitive, có trim) |
| B' | So sánh `legacy === profileRoot` trên Windows: khác hoa/thường hoặc trailing slash ⇒ có thể xoá **cả root** | Normalize (`path.resolve` + bỏ `/`\ cuối + lowercase) trước khi so |
| C | Xoá account trong Admin để lại **profile mồ côi** trên đĩa | `DELETE /admin/api/accounts/:id` gọi best-effort `POST /profile/reset`; **không bao giờ fail** việc xoá account (keeper down/busy/locked ⇒ log `keeper profile cleanup skipped`, trả `profileCleanup.skipped`); UI vẫn xoá bình thường |
| A | (đã đúng từ R24) fast-fail phải đóng Chrome để profile được unlock trước khi user bấm "Xoá profile Chrome" | `runOnce()` đóng browser trong `finally` **trước khi** trả snapshot ⇒ profile luôn unlocked khi UI hiện nút reset |

Neon kết luận: *"Finished for a local, single-operator tool. **Ship it.**"* — kèm xác nhận 2 giới hạn kiến
trúc (1 browser/lúc, `armed` global) là **chấp nhận được** ở quy mô này.

Kiểm chứng: tạo account label `quick` ⇒ keeper từ chối tạo profile `quick` (reserved); xoá account ⇒
`{"deleted":true,…,"profileCleanup":{"removed":true}}`; còn lại `alpha`. **195/195 test + lint + 5 extension.**

### 12.26 Review R26 — "xoá profile sau khi đăng nhập?" → **compact 90%**, không xoá

**Câu hỏi của operator**: xoá profile Chrome sau khi đăng nhập xong để tiết kiệm đĩa?

**Trả lời: KHÔNG xoá cả profile** — profile là thứ duy nhất giữ `aws-ds-access-token` + **device-trust**
(`Local Storage`/`IndexedDB` của `*.awsapps.com`, KHÔNG nằm trong vault). Mất profile ⇒ mọi lần
refresh ngầm phải đăng nhập + MFA lại từ đầu, tức là mất luôn giá trị của keeper.

Nhưng profile phình vô lý — **đo thật trên máy này**:

| | Trước | Sau compact |
|---|---|---|
| Profile Chrome (headless, vừa đăng nhập) | **20 MB** | **4.9 MB** |
| Trong đó phần *thực sự cần* cho SSO | ~90 KB (`Cookies` 32K + `Preferences` 8K + `Local State` 8K + `Login Data` 40K) | giữ nguyên |
| Phần rác bị xoá | `Default/Cache`, `Code Cache`, `GPUCache`, `Service Worker/*Cache*`, `Web Applications`, `History*`, `Favicons*`, `ShaderCache`, `GrShaderCache`, `Crashpad*`, `optimization_guide_model_store`, `component_crx_cache` | 20 mục |

**Neon (R26) đã bác 2 phương án** (ghi lại để không ai thử lại):
- ❌ **Snapshot 90 KB rồi restore vào thư mục mới**: Chrome 127+ **App-Bound Encryption** gắn khoá với
  user + đường dẫn binary ⇒ copy sang path mới, `Cookies` DB không giải mã được ⇒ **Chrome tạo DB rỗng**,
  mất phiên, hỏng lặng lẽ.
- ❌ **Bơm cookie qua CDP `Network.setCookie` vào profile tạm**: thiếu cookie IdP (`x-amz-sso_authn`) +
  device-trust storage ⇒ vẫn MFA; đổi client hints mỗi lần ⇒ AWS dễ step-up MFA.

**Đã ship (đúng checklist của Neon):**

| # | Việc | Chi tiết |
|---|---|---|
| 1 | **Flags chống phình** | `--disable-extensions --disable-default-apps --disable-component-update --disable-background-networking --disk-cache-size=1048576 --media-cache-size=1048576` (chặn ~20–40 MB ngay từ đầu) |
| 2 | **Compact tự động** sau harvest **thành công** | `compactProfile(profileDir, {root})` chạy **sau khi Chrome đã thoát hẳn** (trong `finally`, sau `closeChrome`); run **thất bại không compact** (giữ profile để chẩn đoán) |
| 3 | **Danh sách trắng/đen rõ ràng** | `DISPOSABLE_PROFILE_ENTRIES` (20 mục) — **test khẳng định** không có `Network`, `Local Storage`, `IndexedDB`, `Preferences`, `Local State` trong danh sách |
| 4 | **Không xoá `Default/Extensions`** | Neon: xoá thư mục mà `Preferences` còn registry ⇒ Chrome coi là hỏng + tải lại; thay vào đó **không cho tạo** bằng `--disable-extensions` |
| 5 | **UI storage** | Drawer hiện `Profile: 4.9 MB` (endpoint `GET /admin/api/keeper/profile?accountId=…`), kèm nút **"Compact ngay"** (POST `/admin/api/keeper/profile/compact`) và **"Xoá profile Chrome"** (xoá hẳn) |
| 6 | **An toàn** | `compactProfile` từ chối path ngoài `profileRoot`, từ chối filesystem root (`C:`, `C:\\`, `/`, `D:/`); accountId vẫn qua bộ lọc regex |

**Dọn rác khác (đo được, đã làm):**

| Mục | Trước | Sau | Cách |
|---|---|---|---|
| `sessions.enc.json` orphan | 4 entry / 24 KB | 1 entry / **5.6 KB** | `deleteAccount()` xoá luôn vault entry + **prune orphan lúc boot** (guard: chỉ khi `state.json` load sạch, chạy **trước** khi bind HTTP) |
| `p0e2e/` (artifact test của tôi, có HAR + cờ `hadCookie`) | 12 KB | đã xoá | xoá tay |
| `backup-…17-46-07/` (cũ) | 17 KB | đã xoá | giữ bản **mới nhất** làm lưới an toàn |
| `*.stdout.log` | 12 KB | truncate khi > 5 MB lúc khởi động | `truncateOversizedLogs()` |
| **Tổng `~/.quick-app2api`** | **86 KB** | **41 KB** | |

**Kiểm chứng live**: sign-in account test ⇒ profile **20 MB**; bấm "Compact ngay" ⇒
`reclaimedMB 14.4, nowMB 4.7, removed 20`; **4 file SSO còn nguyên** (`Default/Network/Cookies`
SQLite header hợp lệ, `Local State`, `Default/Preferences`, `Default/Local Storage`); xoá account ⇒
`profileCleanup.removed: true`; `profiles/` trống; `mcp:smoke` PASS.

### 12.27 Review R27 (Neon) — sign off + 3 chỉnh, đã áp

Neon **approve** R26 và yêu cầu 3 điều chỉnh:

| # | Yêu cầu | Đã làm |
|---|---|---|
| A | Compact sau **mỗi** lần refresh headless sẽ xoá `Code Cache` + `ScriptCache` ⇒ V8 phải parse lại bundle mỗi lần (refresh chậm hơn để tiết kiệm vài MB) | **Ngưỡng**: login ⇒ **luôn** compact; refresh ⇒ chỉ khi profile **> 25 MB** (`COMPACT_THRESHOLD_BYTES`). Test khoá cả 2 nhánh |
| B | Đừng migration `Default/Extensions` trên profile cũ: sửa `Preferences`/`Secure Preferences` (Chrome HMAC) có thể bị coi là hỏng và **wipe session** | **Không làm gì** — với `--disable-extensions` thì folder + metadata đều inert, tốn 4 MB, chấp nhận |
| C1 | `profileSize()` cap 20k entry có thể **báo thiếu** size | `profileSizeDetailed()` trả `{bytes, truncated}`; `/profile` trả `truncated`; UI hiện `> X MB` |
| C2 | Truncate log chỉ chạy lúc boot ⇒ keeper chạy vài tuần vẫn phình | Ghi nhận là nợ nhỏ (xem §9), chưa làm — cần rotate theo thời gian chứ không chỉ lúc start |
| C3 | Thiếu vài thư mục rác: `BrowserMetrics*`, `Safe Browsing`, `Default/blob_storage` | **Đã thêm** vào `DISPOSABLE_PROFILE_ENTRIES` (25 mục) |

**Kiểm chứng live cuối**:
```
login thật (bị huỷ giữa lúc chờ MFA) → keeper: launch → cancel_requested (không compact — đúng luật:
                                        run không harvest được thì giữ profile để chẩn đoán)
nút "Compact ngay"                    → reclaimedMB 64.6 → profile còn 1 MB, removed 25 mục
xoá account                           → profileCleanup.removed true, profiles/ trống
~/.quick-app2api                      → 41 KB
```

### 12.28 Test

`test/unit/keeper-state.test.mjs` (9) · `test/unit/keeper-harvest.test.mjs` (7) ·
`test/unit/keeper-chrome.test.mjs` (7) · `test/contract/keeper-gateway.test.mjs` (13) · `test/unit/admin-dialog-guard.test.mjs` (7) — tổng **198 test**.
Không test nào cần Chrome/network thật: CDP được inject, Chrome được giả lập bằng `spawnFn` + file
`DevToolsActivePort` giả.

Đã thử **Chrome thật** (headless, profile mới): launch → CDP → phân loại `SESSION_COOKIE_MISSING`
→ đóng sạch (0 process mồ côi, ACL chỉ user).

---

## 13. Review R28 — "Sidecar keeper không chạy" (sự cố thật 2026-12-07)

Triệu chứng: operator không MFA được vì UI báo
`Sidecar keeper không chạy (hoặc không phản hồi ở 127.0.0.1:18993).`

### 13.1 Nguyên nhân gốc (không phải bug)

Tiến trình keeper **không tồn tại**: port 18993 trống, `keeper.stdout.log` dừng ở
`keeper.cancelled` (2026-12-06T20:18Z), gateway vẫn chạy. Keeper là sidecar **foreground**, không có
service/NSSM/Scheduled Task nào trong repo ⇒ đóng terminal hoặc reboot là chết, không gì khởi động
lại. Đây là nợ vận hành đã ghi ở §12/§9 — nhưng UI lại không nói được *cách sửa đúng* (xem 13.2).

### 13.2 Bug thật #1 — hướng dẫn tự dẫn operator vào lỗi (Neon R28-B)

Mọi hint trong **docs, README, `scripts/keeper-init.mjs` và Admin UI** dạy cú pháp POSIX:

```
QUICK_KEEPER_ARMED=1 npm run keeper
```

Trên **PowerShell** (shell mặc định của Windows, nơi project này chạy) lệnh đó **không chạy**:

```
PS> QUICK_KEEPER_ARMED=1 npm run keeper
QUICK_KEEPER_ARMED=1 : The term 'QUICK_KEEPER_ARMED=1' is not recognized as ...
```

⇒ Operator làm đúng theo UI, keeper không start, rồi UI báo "không chạy". **Hướng dẫn chính là cái bẫy.**

**Sửa**: script `scripts/keeper-armed.mjs` (`npm run keeper:armed`) — cross-shell, không thêm
dependency:

| Tình huống | Hành vi |
|---|---|
| keeper đang listen | `POST /arm` 15 phút, **không restart** (giữ state polling) |
| keeper chưa listen | set `QUICK_KEEPER_ARMED=1` cho **chỉ process con** rồi chạy `keeper.mjs` |
| keeper trả 401 | exit 3 + bảo rotate token, **không** start instance thứ hai (port đã bận) |
| `QUICK_KEEPER_DISALLOW_RUNTIME_ARM=1` | exit 4 + nói phải restart với env |

Đã thay chuỗi cũ ở: `README.md:36`, `docs/HANDOFF.md` (§0.5, §12.2), `src/admin-v2/app.js`
(7 chỗ trong `fix[]` + panel Settings), `scripts/keeper-init.mjs`. Thêm ví dụ PowerShell đúng cho
`QUICK_KEEPER_CHROME` (`$env:QUICK_KEEPER_CHROME="..."`).

### 13.3 Bug thật #2 — 401 bị báo thành "không chạy" (Neon R28-A, P0)

Keeper đang chạy nhưng **token lệch** ⇒ `keeperStatus()` throw `KEEPER_UNAUTHORIZED` (HTTP 401).
Code cũ map **mọi** lỗi thành `reachable:false` + hint `Start the sidecar: npm run keeper`.
Restart keeper với cùng token sai ⇒ 401 lại ⇒ **vòng lặp vô hạn**, và `error.code` không hiển thị
ở đâu trong preflight path.

**Sửa** (giữ `reachable` là boolean để không vỡ contract):

```js
// src/server.mjs — GET /admin/api/keeper
if (code === 'KEEPER_UNAUTHORIZED' || err.status === 401) {
  reachable = true;   // server ĐÃ trả lời ⇒ process đang sống
  authOk = false;     // chỉ token sai
}
// hint: '... run `npm run keeper:init -- --force`, then restart BOTH the gateway and the keeper.'
```

`src/admin-v2/app.js::keeperPreflight()` check `authOk === false` **trước** `!reachable` để hiện
message "Keeper đang chạy nhưng từ chối shared token" + fix đúng (rotate + restart **cả hai**),
thay vì "không chạy / start lại keeper".

Field mới trong response: `authOk: true|false|null` (`null` = không gọi được keeper nên chưa biết).

### 13.4 Hai việc Neon đồng ý để nguyên

- **Không** persist `armedUntil` xuống đĩa: in-memory là dead-man's switch **có chủ đích** — crash
  hoặc restart phải huỷ quyền mở browser. Persist sẽ phá tính fail-safe.
- **Không** thêm service ở bước này: sửa chẩn đoán trước (13.2/13.3) để lỗi báo đúng đã, rồi mới
  cân nhắc Scheduled Task chạy dưới **user hiện tại** (không phải `LocalSystem`: quyền quá cao cho
  sidecar giữ cookie AWS sống).

### 13.5 Ba giả thuyết khác đã loại trừ

| Giả thuyết | Kiểm chứng | Kết quả |
|---|---|---|
| IPv6 `::1` vs `127.0.0.1` | `readKeeperConfig().url` = `http://127.0.0.1:18993`, keeper bind cùng host | loại |
| Windows reserve port 18993 | `netsh interface ipv4 show excludedportrange` → chỉ 8733 | loại |
| `HTTP_PROXY` đẩy loopback ra proxy | env / User env / WinHTTP đều trống, `NODE_USE_ENV_PROXY` undefined | loại |

### 13.6 Test

`test/contract/keeper-gateway.test.mjs` +3:
- `keeper panel: a token mismatch reports "running, unauthorized" instead of "not running" (R28-A)`
- `keeper panel: a healthy keeper reports authOk true so the UI cannot misread it`
- `keeper panel: a bare 401 from something else on the port is NOT read as a token mismatch`

Tổng suite: **201/201 PASS** (198 + 3), lint + 5 extension check PASS.

### 13.6b Follow-up sau khi Neon review chính bản sửa

Neon chỉ ra 4 lỗ trong chính patch R28 — đã sửa hết:

| # | Lỗ | Sửa |
|---|---|---|
| 1 | `keeperAvailable()` chỉ check `reachable` ⇒ khi 401 nó vẫn bật nút, mà `status` là `null` ⇒ bấm vào là 409/TypeError | `keeperAvailable()` = `configured && reachable && authOk !== false`; nhãn hiện "unavailable" thay vì "unreachable" |
| 2 | Một process **khác** chiếm port 18993 cũng trả 401 ⇒ bị đọc thành "token lệch" | `keeper-client.mjs`: 401 mà **không** có envelope `{error:{code}}` của keeper ⇒ `KEEPER_IMPERSONATOR`. `server.mjs` chỉ coi `KEEPER_UNAUTHORIZED` là "đang chạy" |
| 3 | Windows không có SIGTERM thật; `child.kill('SIGTERM')` = `TerminateProcess` ⇒ Chrome mồ côi giữ lock profile | `keeper-armed.mjs` gọi `POST /cancel` trước (đường graceful của keeper: dừng polling + đóng Chrome), chỉ fallback signal sau; thêm cảnh báo chạy trực tiếp `node scripts/keeper-armed.mjs` (npm.cmd nuốt signal trên Windows) |
| 4 | TOCTOU: keeper chết giữa `/status` và `/arm` ⇒ `ECONNREFUSED` vô nghĩa | nhánh `KEEPER_UNREACHABLE` trong `catch` của `/arm` ⇒ **rơi xuống** nhánh cold-start thay vì exit 5 |

Neon cũng xác nhận: `authOk` là additive nên an toàn; thứ tự `authOk===false` trước `!reachable` đúng
(backend đảm bảo hai điều kiện xung khắc).

### 13.7 Kiểm chứng live (sau restart gateway)

```
npm run keeper:armed                → "Keeper already running — armed without restarting it"
                                    → armed until 2026-12-07T08:20:03Z · chrome available · profile free
GET /admin/api/keeper               → { configured:true, reachable:true, authOk:true, error:null, hint:null,
                                        state:"live", armed:true }
/v1/chat/completions (non-stream)   → 200 "POST_RESTART_OK" · usage upstream, total_tokens 69891
Keeper harvest (MFA thật)           → account acc_1094cfbec688 "alphajump" · 10 cookie · hasWsUrl
                                    → state.json authState signed_in · vault wsUpdatedAt 2026-12-07T08:02:41Z
                                    → /ready { ready:true, eligibleAccounts:1 }
```

### 13.8 Việc còn lại (vận hành, không phải code)

1. ✅ **ĐÃ LÀM (2026-12-07, duyệt 2a)** — `sessionAutomation = "reactive"`, keeper armed vĩnh viễn
   (`QUICK_KEEPER_ARMED=1`). `/admin/api/keeper/work` nay trả `{enabled:true, mode:"reactive"}`.
   Hệ quả đã chấp nhận: phiên chết lúc không có người ngồi máy ⇒ keeper tự bật Chrome. Muốn quay lại
   chế độ có người trực: `PATCH /admin/api/settings {"sessionAutomation":"off"}` rồi `npm run keeper:armed`.
2. ✅ **ĐÃ LÀM** — log keeper nay ghi đúng chỗ: `~/.quick-app2api/keeper.stdout.log` (rotate cũ giữ ở
   `.log.1`); `keeper.stderr.log` tồn tại và rỗng; KHÔNG còn ghi vào `%TEMP%`. `truncateOversizedLogs()`
   trong `server.mjs` (4 file trong dataDir) giờ thực sự áp được cho cả hai log.
3. Keeper **vẫn không autostart** — sau reboot phải chạy lại `npm run keeper:armed`. Nếu muốn tự
   động: Scheduled Task "At log on" dưới user hiện tại (xem 13.4). *(chưa duyệt)*
4. Model attribution vẫn `relaxed`. **Đo được: bật strict mà KHÔNG có map ⇒ fail-closed 502
   `MODEL_DOWNGRADE_REJECTED` cho MỌI request** (`quick-provider.mjs:296`), vì AWS trả
   `us.anthropic.claude-opus-5-5` ≠ `quick-standard`. Muốn bật phải đi cùng map:
   `QUICK_MODEL_MAP='{"us.anthropic.claude-opus-5-5":"quick-standard"}'` + `QUICK_MODEL_STRICT=1`
   và restart gateway. *(hoãn — P3)*
5. Attachment/image upload live mode: **measured** `POST /v1/chat/completions` với `image_url` ⇒
   `501 UPSTREAM_UPLOAD_UNSUPPORTED` (`quick-live.mjs:647`). *(hoãn — P3)*
6. Proactive refresh T-10': **chưa làm**, cần đo TTL thật của `mbtc`/phiên trước (§12.7). *(hoãn — P3)*

---

## 14. Review R29 — `npm start` chạy cả gateway + keeper (yêu cầu operator)

### 14.1 Vì sao không dùng autostart

Operator từ chối mọi phương án autostart (Scheduled Task / NSSM / Startup folder / HKCU\Run) và đề
xuất cách đơn giản hơn: **`npm start` tự chạy luôn keeper**. Đánh giá lại thì đây là lựa chọn đúng:

| | Scheduled Task | `npm start` (chọn) |
|---|---|---|
| Sống qua reboot | ✅ tự động | ❌ vẫn phải gõ 1 lệnh |
| Quyền cần | có thể cần (At startup) | **không** |
| Ai được mở Chrome | tự động, kể cả không có người | **chỉ khi operator vừa gõ lệnh** |
| Debug khi lỗi | log Task Scheduler | **console ngay trước mặt** |
| Code phải thêm | task XML + script + xử lý quyền | 1 script nhỏ |

Cái giá phải trả là gõ 1 lệnh sau reboot — và đổi lại "không có process nào tự mở browser khi
không có người ngồi máy", đúng tinh thần §13.4.

### 14.2 Thiết kế

`scripts/start-all.mjs` — gateway và keeper là **hai peer**, không phải cha–con:

- Gateway chết ⇒ cả hai dừng (cặp nửa sống vô dụng, keeper còn giữ lock profile).
- Keeper chết ⇒ **gateway vẫn chạy**, in cảnh báo. Live turn không cần keeper; chỉ mất auto-refresh.
  Coi keeper chết như một sự cố toàn hệ thống sẽ biến lỗi refresh thành outage.
- `QUICK_KEEPER_ARMED=1` chỉ inject cho **process con**, không leak vào shell operator (đúng R28-B).
- Nếu keeper đã listen sẵn (kể cả trả 401) ⇒ **không spawn thêm** (tránh EADDRINUSE).
- Log: tee ra console **và** `~/.quick-app2api/{gateway,keeper}.stdout.log` /
  `.stderr.log` — đúng 4 file mà `truncateOversizedLogs()` trong `server.mjs` rotate.
  Không bọc `cmd /c "… >> log"`: lớp `cmd` sẽ thành orphan khi supervisor bị kill.
- `npm run gateway` giữ nguyên entry cũ cho test / `mcp:smoke` / troubleshoot.

### 14.3 Kiểm chứng

```
npm start
  → gateway listening on http://127.0.0.1:18990
  → keeper  listening on http://127.0.0.1:18993 · armed: yes · mode: reactive
  → 18990 PID 14720 · 18993 PID 18048
  → /ready { ready:true, eligibleAccounts:1 }
  → /admin/api/keeper { reachable:true, authOk:true, automation:"reactive", enabled:true,
                        state:"stale", armed:true, armedUntil:null, consecutiveFailures:0 }
  → POST /v1/chat/completions 200 "ALL_GOOD" (3.9 s, usage upstream, estimated:false)

Keeper chết (kill thủ công):
  → "[start] keeper exited (code …) — gateway is still serving; restart the keeper with
     `npm run keeper:armed` when convenient."
  → gateway /health vẫn 200, turn thật vẫn 200 "STARTALL_OK"   ✅ đúng hành vi mong muốn
```

Lint PASS · **201/201 test PASS** · 5 extension PASS.

### 14.4 Ghi chú vận hành

- Sau reboot: `npm start` (một lệnh). Đóng terminal ⇒ cả hai dừng (đúng thiết kế).
- Muốn chạy nền thật sự thì dùng `nohup`/`start /b` như cũ — nhưng khi đó mất console, log vẫn còn
  trong data dir.
- **CHỐT (operator duyệt 2026-12-07): giữ `sessionAutomation = "reactive"` + armed vĩnh viễn.**
  Keeper sẽ tự mở Chrome khi có account cần reauth. Điều này đã xảy ra thật lúc 08:46–08:55
  (operator tự tạo 2 account test rồi xoá: 5 launch, `login_failed` ×3, `profile_reset` ×2,
  `consecutiveFailures` chạm 4). Không phải bug — nhưng nó chứng minh cơ chế hoạt động.

  3 lớp chặn chống "mở Chrome vô hạn" đã có sẵn (không cần thêm code):

  | Lớp | Điều kiện | Hành vi | Nguồn |
  |---|---|---|---|
  | 1 | Fail có IdP (`AWS_SIGNIN_REDIRECT`, `KEEPER_SIGNED_OUT`) | `state=needs_login`, `nextAttemptAt=null` ⇒ **dừng hẳn**, chờ người đăng nhập. Không retry storm vào AWS Signin. | `state.mjs:217-224` |
  | 2 | Fail transient (timeout, socket race) | backoff **30s → 2 phút → 10 phút** (ladder cố định) | `state.mjs:21` |
  | 3 | Trần cứng | **1 launch / 60 giây** (`KEEPER_COOLDOWN`) và **10 launch / giờ** (`KEEPER_RATE_LIMITED`). Chỉ launch **manual** mới bỏ qua. | `state.mjs:38-39, 160-176` |

  Đánh đổi đã chấp nhận: phiên chết lúc không có người ngồi máy ⇒ keeper mở Chrome, chạm lớp 1
  (`needs_login`) và **đứng yên** cho tới khi operator bấm Sign in. Nó không lặp vô hạn, nhưng cửa
  sổ Chrome vẫn xuất hiện một lần. Muốn tránh hoàn toàn: đổi `sessionAutomation` về `off`.

---

## 15. Review R30 — validate `mode` ở keeper API (Neon duyệt P-1)

### 15.1 Vấn đề

`POST /refresh` của keeper lấy `mode` **trực tiếp từ body**:

```js
// TRƯỚC (src/keeper/server.mjs)
const snapshot = keeper.requestRefresh({ accountId: body.accountId, mode: body.mode ?? 'refresh' });
```

`mode` quyết định Chrome **headed hay headless** (`runOnce`: `headless: mode !== 'login'`). Gateway có
normalize (`parsed?.mode === 'login' ? 'login' : 'refresh'`) nhưng keeper **tin tưởng input**. Một
script nội bộ truyền typo (`"Login"`, `"auto"`, `123`) sẽ rơi vào nhánh headed và **bật cửa sổ Chrome
không ai yêu cầu** — đúng thứ operator phàn nàn.

Mức nghiêm trọng thực tế: **Thấp** (keeper API chỉ loopback + Bearer 32 byte). Nhưng chi phí sửa
gần bằng 0 và đây là trust boundary đúng chỗ.

### 15.2 Sửa (P-1, Neon chốt)

```js
// SAU (src/keeper/server.mjs, route POST /refresh)
const rawMode = body?.mode;
if (rawMode !== undefined && rawMode !== 'refresh' && rawMode !== 'login') {
  return send(res, 400, { error: { code: 'INVALID_MODE', message: "mode must be 'refresh' or 'login'" } });
}
const snapshot = keeper.requestRefresh({ accountId: body.accountId, mode: rawMode ?? 'refresh' });
```

Whitelist, **không** coerce. `undefined` ⇒ `'refresh'` (headless), giữ nguyên hành vi cũ cho caller
không gửi `mode`.

### 15.3 Vì sao không chọn P-2/P-3

| | Phương án | Lý do loại |
|---|---|---|
| P-0 | Không làm gì | Bỏ qua vệ sinh input ở tầng nhận lệnh trực tiếp |
| **P-1** | **validate mode** | **CHỌN** — ~6 dòng, đóng đúng trust boundary |
| P-2 | thêm nonce riêng cho `login` | Over-engineering: kẻ đọc được keeper token thường đã có quyền OS để tự mở Chrome |
| P-3 | đổi `sessionAutomation` về `off` | Phá mục tiêu tự phục hồi phiên |

P-1 **không** chặn caller hợp pháp (hoặc kẻ chiếm token) chủ động gửi `{"mode":"login"}` — `'login'`
nằm trong whitelist. Đó là đánh đổi đã biết; P-2 mới chặn, nhưng không tương xứng threat model.

### 15.4 Neon xác nhận 3 "lỗ" trước đó KHÔNG phải lỗ

Tôi phản biện và Neon xác nhận đúng:

1. **Thiếu single-flight** — ĐÃ CÓ. `state.mjs:143` trả `KEEPER_BUSY` khi `busy`; `begin()`
   (`state.mjs:180-183`) re-check và throw. `begin()` là dòng đầu của `runOnce()`, không có `await`
   giữa check và set ⇒ không có khe TOCTOU trong Node single-threaded.
2. **Auto có thể gọi `mode:'login'`** — KHÔNG THỂ. `server.mjs:540` hardcode literal `'refresh'`.
   Grep toàn file: `runOnce` chỉ được gọi ở 2 chỗ (374 từ HTTP, 540 từ auto literal).
3. **UI tự gọi login** — chỉ từ `onClick` của button (4 chỗ, đều bọc `() => ...`). Không có
   `setInterval`/`setTimeout` nào gọi nó.

Cộng thêm 2 lớp guard độc lập: `state.mjs:144` (`needs_login` + `!manual` ⇒ `KEEPER_NEEDS_LOGIN`) và
`server.mjs:538` (`needs==='reauth' && state==='needs_login'` ⇒ return).

### 15.5 Test — `test/contract/keeper-gateway.test.mjs`, +1 test

`keeper API: /refresh rejects an unknown mode instead of falling into the headed branch (R30)`

Phủ: `'auto'`, `'headless'`, `'Login'`, `''`, `123`, `true`, `null`, `{}` ⇒ **400 `INVALID_MODE`** và
**không launch browser nào** (`launched` rỗng). Thiếu `mode` ⇒ 202 headless (`launched=[true]`).
`mode:'login'` ⇒ 202 headed (`launched=[true,false]`).

### 15.6 Kiểm chứng live

```
POST 127.0.0.1:18993/refresh  (Bearer keeper token)
  {"mode":"auto"}     → HTTP 400
  {"mode":"headless"} → HTTP 400
  {"mode":123}        → HTTP 400
  {"mode":null}       → HTTP 400
  {"mode":"refresh "} → HTTP 400
  (thiếu mode)        → HTTP 202 · activeMode:"refresh" · busy:true   ← đúng: mặc định headless

localhost:18990 /ready            → { ready:true, eligibleAccounts:1 }
POST /v1/chat/completions         → 200 "P1_DONE_R30" · usage upstream · estimated:false
0 Chrome mồ côi · profiles/ sạch (đã dọn profile rác do test tạo)
```

Lint PASS · **202/202 test PASS** · 5 extension PASS.

### 15.7 Trả lời cuối cho câu hỏi "reactive mà không cần Chrome"

| Câu hỏi | Kết luận |
|---|---|
| reactive có mở Chrome hiện cửa sổ không? | **Không.** Auto-refresh luôn `--headless=new` (log chứng minh: `launch mode:refresh headless:true`). Neon xác nhận headless không hiện cửa sổ/taskbar/tray trên Windows. |
| Cái cửa sổ tôi thấy là gì? | `mode: login` — từ nút **Sign in again**, hoặc lúc tạo account mới. |
| Tự lấy session không cần browser? | **Bất khả thi.** (a) `mbtc` là query param sinh từ JS, không nằm trong cookie store. (b) Chrome 127+ App-Bound Encryption gắn khoá với `chrome.exe` qua `IElevator` COM ⇒ process Node thường không giải mã được. |
| Cần sửa gì? | Chỉ validate `mode` (đã làm, §15.2). |

---

## 16. Việc cần làm cho lần tới (chưa làm — để đợt sau)

> Lập ngày **2026-12-07** sau khi Neon review. Trạng thái lúc lập: 202/202 test PASS, live
> 200 `"P1_DONE_R30"`, `npm start` chạy cả gateway + keeper, `sessionAutomation = "reactive"`,
> keeper armed vĩnh viễn, auto-refresh headless.
>
> **Không mục nào ở đây chặn việc dùng hằng ngày.** Đây là danh sách đã sắp ưu tiên, không phải
> danh sách phải làm hết.

### 16.1 P1 — ✅ ĐÃ XONG CẢ 3 (2026-12-07, review R32 — xem §18)

> Giữ nguyên nội dung gốc bên dưới để tham chiếu lịch sử. Trạng thái hiện tại:
> **P1-1 ✅ fail-fast · P1-2 ✅ `/ready` báo keeper · P1-3 ✅ TTL journal.**


**[P1-1] `CHEAP`: fail-fast khi bật `QUICK_MODEL_STRICT=1` mà thiếu `QUICK_MODEL_MAP`.**

Đã đo: bật strict mà không có map ⇒ **502 `MODEL_DOWNGRADE_REJECTED` cho MỌI request**, vì AWS trả
`us.anthropic.claude-opus-5-5` ≠ `quick-standard`. Hiện nó chỉ lộ ra lúc có traffic thật.

Sửa: trong `startCliServer()` (hoặc `readModelAttributionEnv`) — nếu `QUICK_MODEL_STRICT` bật và map
rỗng/invalid ⇒ **throw lúc boot** với message rõ, đừng để chạy rồi trả 502.
Nơi sửa: `src/server.mjs` (~1580-1625, chỗ parse `QUICK_MODEL_MAP`), test ở
`test/unit/m2-resilience.test.mjs`.

**[P1-2] `MEDIUM`: `/health` và `/ready` không phản ánh keeper đã chết.**

Đã kiểm chứng thật (giết keeper rồi gọi):

```
/health  → {"ok":true,"status":"alive"}          ← KHÔNG đổi
/ready   → {"ready":true,"eligibleAccounts":1}   ← KHÔNG đổi
```

Nghĩa là: keeper chết ⇒ mất auto-refresh, nhưng client/giám sát **không biết**. Chỉ `/admin/api/keeper`
mới nói sự thật.

Sửa: thêm field **additive** (không đổi `ok`/`ready` để không phá client cũ):
`/ready` → `keeper: { reachable, authOk }`; `/health` → `keeper: "up"|"down"|"unknown"`.
Hoặc thêm endpoint riêng `/ready?detail=1`. Test: `test/contract/keeper-gateway.test.mjs`.

**[P1-3] `HIGH RISK — cần đo trước khi code`: TTL thật của phiên/`mbtc`.**

Đây là **điều kiện tiên quyết** cho proactive refresh T-10' (§9, §12.7). Hiện chưa có số liệu:
- HAR cũ cho thấy cùng một `mbtc` dùng lại cho ~127 request HTTP 200 ⇒ **không** hết hạn vài phút.
- Nhưng đã quan sát phiên chết sau ~14h (alpha: `wsUpdatedAt` 2026-12-06T17:39 → 302 lúc 07:34 hôm sau).
- Chưa biết phân bố: 30 phút? 14h? 21h?

Việc cần làm: ghi lại `wsUpdatedAt` + thời điểm turn đầu tiên trả 302 cho **≥1 tuần** traffic thật
(hiện `keeper.stdout.log` đã có `session_imported` timestamp, và gateway trả `UPSTREAM_SESSION_EXPIRED`
kèm `lastAuthErrorAt`). Rồi mới chọn ngưỡng — hoặc **bỏ proactive** nếu TTL > 2h (không đáng).

**Không viết code trước khi có dữ liệu.** Chọn T-10' lúc này là đoán mò: quá sớm ⇒ đốt quota + tăng
chữ ký bot; quá muộn ⇒ vô dụng.

### 16.2 P2 — làm khi cần (không chặn vận hành)

**[P2-1] Windows: `Ctrl+C` / đóng terminal có thể để lại process con (Neon cảnh báo — CHƯA kiểm chứng).**

`scripts/start-all.mjs` có `process.on('SIGINT')` → `child.kill()` → `setTimeout(exit, 2500)`.
Windows không có SIGTERM thật (`kill()` = `TerminateProcess`), và `npm.cmd` có thể nuốt signal. Rủi ro:
keeper/Chrome sống sót giữ port hoặc khoá `profiles/<acc>`.

Lần tới: test thật bằng cách `Ctrl+C` trong terminal thật (không phải `nohup`), rồi kiểm
`Get-CimInstance Win32_Process | ? CommandLine -like '*keeper*'` và
`Get-Process chrome | ? ... quick-app2api`. Nếu có zombie: dùng **job object**
(`start /b`, hoặc `windowsHide` + `detached: false` + theo dõi `wmic`), hoặc chuyển sang
`/cancel` graceful (đã có trong `keeper-armed.mjs`) trước khi kill.

**[P2-2] `npm start` không respawn keeper khi keeper chết (chủ ý — đừng "sửa").**

Neon đồng ý: respawn tự động sẽ thành crash loop khi nguyên nhân là auth/Chrome. Chỉ cần **cảnh báo
rõ** (đã có). Việc còn lại là P1-2 (health phản ánh trạng thái).

**[P2-3] Log chỉ truncate lúc khởi động (5 MB), không rotate lúc chạy.**

`truncateOversizedLogs()` chạy một lần trong `startCliServer()`. Chạy liên tục vài tuần không restart
⇒ log vẫn phình. Không khẩn cấp (5 MB/ngày là khó đạt với traffic cá nhân), nhưng nếu để máy chạy 24/7
nên thêm kiểm tra định kỳ trong `start-all.mjs` (setInterval 1h, cùng ngưỡng).

### 16.3 P3 — chỉ ghi chú, KHÔNG NÊN LÀM (Neon: rủi ro > lợi ích)

| Mục | Vì sao không làm |
|---|---|
| **Chạy `start-all` trong Docker** | Container `node:22-slim` không có Chrome, không có `keeper.token`. Nhét Chrome vào image làm phình + không thể MFA headed. **Docker chỉ chạy gateway** (`CMD ["node","src/server.mjs"]` — giữ nguyên). Ghi rõ trong README. |
| **Hot-reload `keeper.token` sau `--force`** | Cần IPC/file-watcher, dễ race. `--force` hiếm dùng ⇒ restart tay cả hai an toàn hơn (đã ghi §15). |
| **Reverse-engineer image upload (501)** | Cần capture frame có ảnh + endpoint chưa thấy trong HAR; dễ gãy khi AWS đổi API. Chỉ làm nếu thật sự cần vision. |
| **Thêm nonce riêng cho `mode:login`** (P-2 ở §15.3) | Kẻ đọc được keeper token thường đã có quyền OS để tự mở Chrome. Không tương xứng threat model. |

### 16.4 P4 — cần dữ liệu/quyết định của operator

| Mục | Cần gì để bắt đầu |
|---|---|
| **Multi-account thật** | Tạo account thứ 2 (AWS account khác) + MFA một lần. Chưa test vì hiện chỉ có `alphajump`. Code đã sẵn (`profiles/<acc>` riêng, `AWS_ACCOUNT_ALREADY_BOUND` chặn trùng). |
| **Context window thật** | Canonical ghi `quick-standard 128k`, `pro/research 256k` — **chưa đo**. Cần gửi prompt dài tăng dần để tìm ngưỡng thật. Sai số sẽ làm client cắt context sai. |
| **Requests page persistence** | In-memory 200 entry, mất khi restart. Nếu cần export thì thêm `GET /admin/api/requests?format=ndjson`. Nhưng **cố ý** không lưu prompt (§3.3c). |

### 16.5 F3 — script phase0 cần HAR mới (chỉ ghi chú)

`npm run phase0:hosts|har|classify|emit-profile|ws|ws-audit|mbtc` đều cần file `.har` input.
Hiện repo **không có** `.har` nào ⇒ 7 script này không chạy được cho tới khi có capture mới.

**Không commit `.har`** (chứa cookie + token thật). Cách dùng lại: DevTools → Network → Preserve log →
F5 → *Save all as HAR with content* → chạy script với path đó. Đây là công cụ **một lần** (đã hoàn thành
nhiệm vụ giải mã protocol ở §2), không phải công cụ vận hành hằng ngày.

### 16.6 Bảng ưu tiên gộp (nếu chỉ có 1 buổi)

| # | Việc | Công sức | Vì sao |
|---|---|---|---|
| 1 | **Fail-fast `STRICT` thiếu map** (P1-1) | ~10 dòng + 2 test | Bảo vệ khỏi 502 toàn bộ, chi phí gần 0 |
| 2 | **`/ready` + `/health` báo keeper** (P1-2) | ~30 dòng + 2 test | Giám sát mù hiện tại là lỗ thật đã kiểm chứng |
| 3 | **Thu thập TTL ≥1 tuần** (P1-3) | 0 code, chỉ log | Không có số liệu thì proactive không làm được |

Còn lại: chờ dữ liệu hoặc chờ nhu cầu thật.

---

## 17. Review R31 — Google/SSO chặn browser bị điều khiển: mode `seed` (2026-12-07)

### 17.1 Triệu chứng thật

Account `ai.usage` (account thứ 2): bấm **Sign in again** → Chrome mở (headed, CDP) → AWS Signin →
"Sign in with Google" → Google trả:

> **"This browser or app may not be secure. Learn more / Try using a different browser."**

Log keeper: `launch mode:login headless:false 11:58:21` → `login_failed reason=AWS_SIGNIN_REDIRECT
timedOut:true 12:03:24` (kẹt ~5 phút trên trang Signin).

**Đối chứng quyết định**: cùng máy, cùng code, cùng `chromeArgs`, account `alphajump` đăng nhập Google
**thành công** trước đó. Tức là **không phải policy account** — mà là công cụ.

### 17.2 Đã loại trừ (kiểm tra code, không phải suy đoán)

| Giả thuyết | Kết quả |
|---|---|
| Keeper inject JS vào trang Google | **Không.** Không có `Runtime.*`, không `Page.addScriptToEvaluateOnNewDocument` |
| `Network.setBlockedURLs` phá script chống abuse của Google | **Không.** Chỉ chặn `*/ChatBidirectionalStream*`, và chỉ chạy trong `harvestSession()` (sau khi đã signed_in) |
| Lúc login keeper gửi CDP gì | Chỉ 3 lệnh **đọc**: `Page.getNavigationHistory`, `Page.getFrameTree`, `Network.getAllCookies` |
| Playwright/Puppeteer ⇒ `navigator.webdriver` | **Không.** CDP thô, không set UA, không `--enable-automation` |

### 17.3 Phương án bị BÁC: dùng profile hằng ngày của operator

Đề xuất của operator: "login ngay trên profile hiện tại bằng 1 cửa sổ nhỏ, clean".

| # | Lý do bác | Loại |
|---|---|---|
| 1 | **Chrome ≥ 136 (4/2025) BỎ QUA `--remote-debugging-port`/`--remote-debugging-pipe` khi `--user-data-dir` là default** (chống infostealer) ⇒ không harvest được trên máy này (Chrome **158.0.8127.108**) | Dữ kiện, quyết định |
| 2 | Không attach CDP vào Chrome đang chạy sẵn; cờ chỉ đọc **một lần** lúc process init ⇒ "attach muộn" bất khả thi | Dữ kiện |
| 3 | Blast radius: cookie ngân hàng/mail, mật khẩu lưu, session Google, mọi tab, extension quyền cao | Suy luận |
| 4 | Repo **đã có** guard chặn đúng việc này: `scripts/live-bind.mjs:48` (`CHROME_PROFILE_IS_DAILY=1`) | Dữ kiện |
| 5 | Nếu nguyên nhân là policy Workspace/CAA thì profile hằng ngày cũng bị chặn ⇒ không sửa được gì | Suy luận |

**Tuyệt đối không làm**: fake UA/fingerprint, `--no-sandbox`, `--disable-web-security`,
`--ignore-certificate-errors`, `--disable-blink-features=AutomationControlled`, patch CDP để che
automation, copy cookie Google giữa browser, mở debug port trên default profile.

### 17.4 Đã ship: mode `seed` (2 pha, cùng 1 profile riêng)

```
PHA A — seed          PHA B — harvest (tự chạy sau khi operator đóng cửa sổ)
--user-data-dir=<profiles>/<accountId>     --user-data-dir=<CÙNG profile>
--no-first-run                            --remote-debugging-port=0
--no-default-browser-check                + toàn bộ cờ chống phình R26
--window-size=1280,900                    https://quick.aws.com/
https://quick.aws.com/
✗ --remote-debugging-port                 → profile đã có cookie SSO ⇒ vào THẲNG
✗ --disable-sync/--disable-extensions       quick.aws.com, KHÔNG qua Google
✗ --disable-background-networking         → CDP bắt cookie + wsUrl
✗ --disable-component-update
✗ --disable-features
```

Điểm mấu chốt: **ở pha B keeper không đi qua Google nữa** (profile đã đăng nhập), nên CDP attach không
còn gì để làm hỏng.

| File | Thay đổi |
|---|---|
| `src/keeper/chrome.mjs` | `chromeArgs({mode:'seed'\|'harvest'})`; `defaultUserDataDirs()` + `isDefaultUserDataDir()` (normalize case + trailing slash); `launchChrome({mode})` trả `port:null` cho seed và **refuse** harvest trên default profile (`KEEPER_PROFILE_IS_DEFAULT`, fail trước khi spawn); `waitForChromeExit()`; `closeChrome` skip CDP khi `!handle.port` |
| `src/keeper/server.mjs` | nhánh `mode==='seed'` trong `runOnce` → `KEEPER_SEED_READY` + `nextAction:'refresh'`; route whitelist `'refresh'\|'login'\|'seed'` |
| `src/keeper/state.mjs` | `seed` ⇒ `waiting_login` / `WAITING_FOR_HUMAN` (không phải `refreshing`) |
| `src/server.mjs` | gateway forward `mode:'seed'` |
| `src/admin-v2/app.js` | nút **"Đăng nhập bằng Chrome sạch"** (primary) + **"Sign in (CDP)"** (quiet); `requestKeeperSeed()`; poll thấy `KEEPER_SEED_READY` thì **tự POST `mode:'refresh'`**; **sửa bug TDZ** trong `keeperWaitForSession`: `st` được khai báo **sau** chỗ dùng ⇒ `st.pageUrl` ném ReferenceError bị `catch` nuốt ⇒ message "đã đăng nhập, đang lưu phiên, ĐỪNG đóng Chrome" **chưa bao giờ hiện** (R22-D3 hỏng từ trước) |

Item 3 điều kiện của Neon, đã đáp ứng đủ:
1. ✅ Giữ nguyên guard `CHROME_PROFILE_IS_DAILY=1` **và** chặn cứng default user-data-dir ở tầng launch.
2. ✅ `seed` = `--user-data-dir=<profiles>/<accountId>` và **KHÔNG** `--remote-debugging-port`.
3. ✅ Keeper chỉ attach CDP sau khi process seed thoát (`waitForChromeExit` → kiểm `lockfile`).

### 17.5 Kiểm chứng live (2026-12-07 19:34–19:38, account `ai.usage`)

```
19:34:30  POST /refresh {"mode":"seed"}          → 202 waiting_login · WAITING_FOR_HUMAN
          chrome flags = --user-data-dir=...\profiles\acc_28bb7386cd64 --no-first-run
                         --no-default-browser-check --window-size=1280,900 https://quick.aws.com/
          (KHÔNG cờ debug, KHÔNG cờ chống telemetry)              ← operator đăng nhập Google THÀNH CÔNG
19:37:05  keeper.seed_finished reason=exit forced=false          → KEEPER_SEED_READY
19:37:33  auto/next POST /refresh {"mode":"refresh"}  → launch headless mode:refresh
19:37:51  keeper.session_imported cookies=9                      → 9 cookie + hasWsUrl
19:37:54  keeper.profile_compacted reclaimedMB=129.3 nowMB=16.2
```

Kết quả cuối:

```
state.json   : ai.usage → signed_in        (trước đó reauth_required)
/ready       : ready:true · eligibleAccounts:2
credentials.json : KHÔNG có cookieHeader/wsUrl/csrfToken (chỉ trong vault, AES-256-GCM)
mcp:smoke --no-turn : OK · signedIn=2 reauth=0 eligible=2
turn thật    : POST /v1/chat/completions → "SEED_TEST_OK"
               usage prompt_tokens 69883 · completion 12 · total 69895
                     prompt_tokens_details.cached_tokens 68435 · estimated:false
```

Cùng một account trước đó **không thể** đăng nhập qua keeper ⇒ **cùng account + mode `seed` ⇒ PASS**.

### 17.6 Test mới (200 → **206**)

```
✔ chrome: seed mode drops the debug socket and every anti-telemetry flag (R31)
✔ chrome: launchChrome refuses a DevTools port on the browser default profile (R31 + Chrome 136)
✔ chrome: a seed handle has no CDP endpoint, so closeChrome goes straight to the exit path (R31)
✔ keeper state: seed is an interactive run, so it waits for the human (R31)
✔ keeper sidecar: /refresh rejects an unknown mode… (+ `'seed'` ⇒ clean headed Chrome)
```

Lint PASS · **206/206** · 5 extension PASS.

### 17.7 Bài học / lưu ý vận hành

1. **UI**: dùng **"Đăng nhập bằng Chrome sạch"** cho Google/SSO. Nút **"Sign in (CDP)"** chỉ dành cho IdP
   chấp nhận browser bị điều khiển; với Google thì nó hỏng lại đúng như cũ.
2. **Đóng Chrome là tín hiệu "xong"** của pha A — keeper không có socket để đoán. Đừng đóng giữa lúc
   Google còn đang redirect.
3. Pha A **không** bị giới hạn 5 phút cứng theo cách cũ; budget = `QUICK_KEEPER_LOGIN_TIMEOUT_MS`
   (mặc định 5 phút, max 60 phút). Nếu MFA lâu, tăng biến đó.
4. Pha A **không** compact profile (run không harvest ⇒ giữ nguyên để chẩn đoán). Pha B compact: đo thật
   **158 MB → 16.2 MB** (reclaimed 129.3 MB) sau 1 lần login Google.
5. Nếu Google vẫn chặn ở pha A ⇒ nguyên nhân **không** phải keeper: kiểm tra `chrome://policy` của
   profile đó, hoặc dùng đường `Copy as cURL` (§7.5z) cho account ấy.

---

## 18. Review R32 — đóng cả 3 việc P1 (2026-12-07)

Neon review kế hoạch trước khi code, **đồng ý cả 3 nhưng kèm điều kiện** và **đổi thứ tự**:
`P1-1 → P1-3 → P1-2` (P1-2 lợi ích thấp nhất vì `/admin/api/keeper` đã nói thật; P1-1 nhỏ nhất và chặn
footgun ngay; P1-3 phải bắt đầu tích luỹ mẫu sớm vì TTL cần thời gian thực).

### 18.1 [P1-1] `QUICK_MODEL_STRICT=1` thiếu map ⇒ **chết lúc boot**

Đo được trước khi sửa: bật strict không map ⇒ **502 `MODEL_DOWNGRADE_REJECTED` cho MỌI request** (AWS
trả `us.anthropic.claude-opus-5-5` ≠ `quick-standard`). Phát hiện qua 502 của client thì trông y như
upstream hỏng.

| Việc | Chi tiết |
|---|---|
| Hàm mới | `assertModelAttributionUsable({map, strict}, {transportMode})` trong `src/server.mjs` |
| Gọi ở đâu | `startCliServer()`, **ngay sau** `readModelAttributionEnv()` và **trước** khi bind HTTP |
| Phạm vi | chỉ `transportMode === 'quick-live'`; `live-profile` giữ strict trên wire format riêng của nó (không liên quan AWS id) |
| Escape hatch | **KHÔNG có** — Neon bác `QUICK_ALLOW_EMPTY_MODEL_MAP`: *"thêm env rác để hợp thức hoá state chết là thừa"*. Muốn identity mapping thì khai thẳng trong `QUICK_MODEL_MAP` |
| `npm start` chết cả cặp? | **Đúng hành vi.** `scripts/start-all.mjs` đã có `gateway.on('exit') → shutdown()` (kiểm chứng: điều kiện tiên quyết của Neon đã sẵn có, không cần sửa) |

Kiểm chứng live:
```
QUICK_MODEL_STRICT=1 QUICK_LIVE=1 node src/server.mjs   → exit=1
  "QUICK_MODEL_STRICT is enabled but QUICK_MODEL_MAP is empty: AWS reports its own model ids
   (e.g. `us.anthropic.claude-opus-5-5`), so every live turn would be rejected with
   MODEL_DOWNGRADE_REJECTED. Either remove QUICK_MODEL_STRICT or set the mapping, e.g.
   QUICK_MODEL_MAP='{"us.anthropic.claude-opus-5-5":"quick-standard"}'."

+ map hợp lệ → "gateway listening on http://127.0.0.1:18999"  ✅
```

### 18.2 [P1-3] Bằng chứng TTL phiên — `cookieHarvestedAt` + `firstAuthErrorAt` + JSONL

Neon bác 2 cách làm ngây thơ, và đúng cả 2:

| Bị bác | Vì sao |
|---|---|
| Gộp `harvestedAt` vào `wsUpdatedAt` | Partial update chỉ đổi `wsUrl` (HANDOFF §7.6) ⇒ gộp lại **reset giả tuổi cookie** = chính con số cần đo |
| Chỉ lấy `firstAuthErrorAt - harvestedAt` | Đo nhầm thời gian máy **idle** (ngủ qua đêm) chứ không phải TTL |
| Ghi `lastSuccessAt` xuống vault mỗi request | **Disk write per request** trên Windows ⇒ hỏng file/race. Giữ **trong RAM** |

**Schema (đúng như Neon yêu cầu):**

```
t0      = cookieHarvestedAt        (chỉ reset khi import COOKIE mới, không reset khi chỉ đổi wsUrl)
tLastOk = lastSuccessAt            (RAM only — QuickProvider.#lastSuccessAt)
tFail   = firstAuthErrorAt         (ghi MỘT lần/cookie, vào vault)

ttlLowerMin  = tLastOk - t0
ttlUpperMin  = tFail   - t0
blindGapMin  = tFail   - tLastOk    → mẫu chỉ dùng khi ≤15 phút (lọc nhiễu idle)
phase        = 'ws' | 'http'        → tách lỗi mbtc khỏi lỗi cookie
errorStatus  = 302 / 401 / code
```

| Thay đổi | File |
|---|---|
| `cookieHarvestedAt` (riêng, không gộp) + `firstAuthErrorAt` trong vault entry | `src/quick-wire/session-capture.mjs` (`put`, `describe`) |
| `recordAuthFailure(accountId, {at})` — ghi 1 lần, không bao giờ throw | `src/quick-wire/session-capture.mjs` |
| `SessionVault` truyền vào `AccountManager` (`markReauthRequired` stamp `firstAuthErrorAt`) | `src/gateway/accounts.mjs` |
| `noteTurnSucceeded()` / `lastSuccessAt()` — RAM only, cập nhật ở nhánh turn thành công | `src/quick-provider.mjs` |
| `#recordTtlSample()` fire-and-forget khi `plan.action === 'abort'` + `auth_expired` | `src/quick-provider.mjs` |
| `createTtlJournal()` → `ttl-events.jsonl` (rotate 1 lần ở 2 MB) | `src/gateway/ttl-journal.mjs` (mới) |
| `sessionTtl` trong `GET /admin/api/models` | `src/server.mjs` |

**Vì sao JSONL chứ không phải stdout:** log bị truncate lúc boot (`truncateOversizedLogs`, >5 MB) — mẫu
sẽ biến mất đúng lúc có đủ mẫu để quyết định.

Kiểm chứng live trên máy thật:
```
vault (2 account thật):
  acc_1094cfbec688  cookieHarvestedAt 2026-12-07T08:02:41Z  age 376 min  firstAuthErrorAt null
  acc_28bb7386cd64  cookieHarvestedAt 2026-12-07T12:37:51Z  age 101 min  firstAuthErrorAt null

ghi thử 1 sample → ttl-events.jsonl:
{"event":"auth_failure","at":1796653138091,"accountId":"acc_28bb7386cd64","phase":"ws",
 "errorStatus":"302","cookieHarvestedAt":1796647078090,"wsUpdatedAt":1796647078090,
 "lastSuccessAt":1796652658090,"firstAuthErrorAt":1796653138091,
 "ttlLowerMin":93,"ttlUpperMin":101,"blindGapMin":8}

quét secret trong file: sessionid / aws-ds-access-token / mbtc / workingSessionId / wsproxy
                        / cookieHeader / wsUrl → TẤT CẢ KHÔNG CÓ ✅

GET /admin/api/models → sessionTtl {samples:1, usableSamples:1, p50Lower:93, p50Upper:101,
                                     enoughToDecide:false, recent:[…]}
```
(File thử đã xoá sau khi kiểm chứng để không lẫn dữ liệu giả vào TTL thật.)

**Ngưỡng để quyết proactive** (Neon): ≥**10 mẫu** có `blindGapMin ≤ 15`. `sessionTtl.enoughToDecide`
tự báo. Chưa đủ ⇒ **đừng** bật proactive.

### 18.3 [P1-2] `/ready` báo trạng thái keeper; `/health` vẫn thuần liveness

Neon bác 2 cách dễ: ăn theo heartbeat UI 5s (*"không mở Admin UI ⇒ cache mãi `unknown`"*) và nhét
keeper vào `/health` (*"`/health` là liveness của gateway"*).

| Endpoint | Trước | Nay |
|---|---|---|
| `GET /health` | `{ok:true,status:'alive'}` | **giữ nguyên byte-for-byte** — **0 network I/O** |
| `GET /ready` | `{ready, eligibleAccounts, …}` | thêm **additive** `keeper:{configured, reachable, authOk}`; `ready`/`ok` **không đổi** |

Ba quy tắc trong `keeperProbe()` (`src/server.mjs`):

1. **Không cấu hình keeper** ⇒ `{configured:false, reachable:null, authOk:null}` — *"không có sidecar"*
   khác *"sidecar chết"*, và phản ứng vận hành khác nhau.
2. **Single-flight cache 5 s** ⇒ 10 probe song song = **1** lời gọi keeper.
3. **Trần cứng 200 ms** (`AbortSignal.timeout`) ⇒ keeper treo không giữ response.
4. `authOk:false` **chỉ** khi 401 mang đúng envelope của keeper (`KEEPER_UNAUTHORIZED`) — một process
   khác chiếm port trả 401 thì là `KEEPER_IMPERSONATOR` ⇒ `reachable:false` (R28-A).

Kiểm chứng live:
```
/health  x5          → 6.2 / 6.1 / 6.0 / 5.9 / 5.9 ms      (không gọi keeper)
/ready   (keeper up) → {ready:true, eligibleAccounts:2, keeper:{configured:true,reachable:true,authOk:true}}
giết keeper          → /ready NGAY: keeper:{...,reachable:false,authOk:null}   · /health vẫn 6 ms, không đổi
10 × /ready song song→ tổng 617 ms, vẫn 1 lời gọi keeper
keeper sống lại      → trong ≤5 s: keeper:{...,reachable:true,authOk:true}
```

### 18.4 Test mới — `test/unit/p1-hardening.test.mjs` (6 test, 206 → **212**)

```
✔ P1-1: strict attribution without a map fails at boot, with the fix in the message
✔ P1-3: a wsUrl-only update must NOT reset the cookie age (the whole TTL decision hangs on it)
✔ P1-3: the first auth failure is recorded once per cookie and cleared by a new cookie
✔ P1-3: the TTL journal persists JSONL, records the interval and filters idle samples
✔ P1-2: /ready probes the keeper once per window and never blocks; /health stays pure liveness
✔ P1-2: a keeper that never answers cannot hold /ready open for long
```

Test P1-1 phủ cả 5 biến thể env chết + khẳng định message nêu `QUICK_MODEL_MAP` và `us.anthropic`.
Test P1-3 khẳng định journal **không chứa** `sessionid`/`mbtc`/`wsproxy`/`wsUrl`.
Test P1-2 khẳng định `/health` **deepStrictEqual** `{ok:true,status:'alive'}` (chống ai đó thêm field
sidecar vào) và `probes` không tăng khi gọi `/health`.

### 18.5 Hồi quy — đã kiểm chứng bằng turn thật sau khi sửa

```
POST /v1/chat/completions (non-stream) → "R32_OK"    usage total 70653 · estimated:false
POST /v1/chat/completions (stream+usage) → chunk cuối choices:[] usage thật → data: [DONE]
npm run mcp:smoke → ALL PASS · signedIn=2 reauth=0 eligible=2 · ask_quick "SMOKE-OK" 5073ms
```

Lint PASS · **212/212** · 5 extension PASS. *(sau P2-1 + lint coverage: **214/214** — §18.7/§18.8)*

### 18.6 Nợ còn lại (sau R32)

| Mục | Trạng thái |
|---|---|
| P1-1 / P1-2 / P1-3 | ✅ **XONG** |
| P2-1 Ctrl+C để lại process con trên Windows | ✅ **XONG** — xác nhận là lỗ thật, đã sửa + kiểm chứng (§18.7) |
| P2-3 log chỉ truncate lúc boot | chưa làm (không khẩn cấp) |
| Proactive refresh T-10' | ⏳ **bị chặn bởi dữ liệu**: cần ≥10 mẫu `blindGapMin ≤ 15` — nay đã tự động thu thập, xem `GET /admin/api/models` → `sessionTtl` |
| Image upload live mode (501) | cố ý không làm (Neon P3) |
| Context window thật | chưa đo |
| Requests page persistence | cố ý không làm (không lưu prompt) |

**Việc duy nhất còn lại để tiến hoá kiến trúc:** chạy vài ngày rồi mở
`GET /admin/api/models` → `sessionTtl`. Khi `enoughToDecide: true`, đọc `ttl.lowerMin.p50` /
`ttl.upperMin.p90` rồi mới chọn ngưỡng proactive (hoặc bỏ hẳn nếu TTL > 2 h).

### 18.7 [P2-1] Ctrl+C để lại Chrome mồ côi — ĐÃ SỬA (kiểm chứng thật)

Neon cảnh báo ở §16.2 P2-1 nhưng chưa ai kiểm chứng. Nay đã kiểm:

**Lỗ là thật.** `scripts/start-all.mjs::shutdown()` chỉ gọi `child.kill()`. Trên Windows `kill()` =
`TerminateProcess` ⇒ keeper chết ngay, **không chạy `finally`**, và Chrome nó spawn (cháu: keeper →
chrome → 9 renderer) **mồ côi**, giữ `profiles/<accountId>/lockfile`. Lần đăng nhập sau trả
`KEEPER_PROFILE_LOCKED` mà không ai thấy vì sao.

**Sửa:** hỏi keeper **trước** rồi mới signal.

```
shutdown()  →  askKeeperToStop()            POST /cancel  (await closeChrome → Browser.close → taskkill /T)
            →  child.kill()                 chỉ những gì còn sống
            →  process.exit(code)           sau 2.5 s
```

`askKeeperToStop({timeoutMs = 4_000})` — có trần cứng để keeper treo không chặn Ctrl+C. Lỗi cancel
(token lệch, keeper đã chết) **không fatal**: nhánh signal bên dưới là backstop.

**Kiểm chứng live trên máy này:**

```
Đo 1 — /cancel có thật sự kill cây không (không chỉ đóng cửa sổ):
  chrome procs trước : 10
  POST /cancel       : 1 583 ms          ← đủ lâu để chứng minh có await, không phải no-op
  chrome procs sau   : 0
  lockfile           : đã giải phóng ✅

Đo 2 — nhánh graceful của supervisor chạy thật (log nguyên văn):
  [quick-app2api] failed to start: Port 18990 on 127.0.0.1 is already in use.
  [start] gateway exited (code 1) — stopping both processes.
  [start] keeper asked to stop (browser closed, profile unlocked).   ← dòng của code mới

Đo 3 — nhánh xấu (keeper bị TerminateProcess, không kịp graceful):
  Junctions của Windows vẫn dọn được nhờ job-object mặc định của Chrome —
  chrome procs sau: 0, lock sạch. Tức là graceful là lớp thứ nhất, OS là lớp thứ hai.
```

Test khoá: `test/unit/p1-hardening.test.mjs` khẳng định (a) `keeperCancel` được import, (b) shutdown
**await** graceful stop, (c) `child.kill()` đứng **sau** `askKeeperToStop()` trong thân hàm, (d) trần
4 000 ms được truyền vào `/cancel`.

### 18.8 Lỗ phụ tìm được khi soát: `npm run lint` bỏ sót 5 file

Lint là **danh sách file tường minh**, nên file mới mặc định không được `node --check`. Khi thêm
`src/gateway/ttl-journal.mjs` tôi đã quên — và phát hiện thêm 4 file chưa bao giờ được check, trong đó
**`src/admin-v2/app.js` là file lớn nhất dự án (2 800 dòng)**:

| File | Trước |
|---|---|
| `src/admin-v2/app.js` | ❌ chưa bao giờ được lint |
| `src/gateway/ttl-journal.mjs` | ❌ (file mới của R32) |
| `scripts/check-extensions.mjs` | ❌ |
| `scripts/offline-contract-network-guard.mjs` | ❌ |
| `scripts/phase0-ws-tap.js` | ❌ |
| `scripts/quick-ws-url-tap.js` | ❌ |

Đã thêm hết (lint 64 → 69 file; chỉ miễn `scripts/.patch-ws.mjs` — dot-file scratch, không ship) +
**test khoá** `R32: every shipped source file is covered by npm run lint` để lỗ này không tái diễn.

Kết quả: **213 → 214 test**, tất cả xanh; turn thật sau cùng vẫn `"FINAL_OK"`.

---

## 19. Review R33 — lỗi "browser may not be secure" TÁI DIỄN (2026-12-07)

### 19.1 Vì sao R31 không đủ — lỗi của chính bản review đó

R31 thêm `mode:'seed'` và kiểm chứng **end-to-end thành công** với account `ai.usage`. Nhưng hôm sau,
khi operator tạo account **mới** qua dialog "Add account → Sign in & auto-import", Google chặn lại y
nguyên:

> "This browser or app may not be secure. Learn more / Try using a different browser."

**Nguyên nhân: `src/admin-v2/app.js` còn 3 chỗ hardcode `mode: 'login'`** — R31 chỉ sửa nút trong
*drawer account* và **không grep toàn repo** tìm mọi callsite:

| Chỗ | Luồng | Sửa thành |
|---|---|---|
| `runKeeperSignIn()` → `POST /keeper/refresh` | **Add account** ← entry point đầu tiên operator dùng | `UI_KEEPER_LOGIN_MODE` (`'seed'`) |
| `runKeeperSignIn()` → `keeperWaitForSession` | waiter của Add account | `UI_KEEPER_LOGIN_MODE` |
| `keeperWaitForSession` → Retry khi `needs_login` | Retry | **kế thừa `mode`** (xem 19.3) |

Log keeper xác nhận account mới chạy `keeper.login_failed` (= đường `login` có CDP), không phải `seed`.

**Neon gọi đây là lỗi `Incomplete Fix` và chỉ ra chỗ tôi review sai:** *"chỉ đọc diff cục bộ theo happy
path của drawer mà không `grep` toàn repo tìm mọi callsite gọi `/keeper/refresh` hoặc `mode:'login'`."*
Đúng. Đây là bài học, không phải lời bào chữa: **một tính năng đã sửa xong chỉ khi mọi entry point đều
grep được.**

### 19.2 Guard rail: mode chỉ được xuất hiện ở MỘT nơi

```js
// src/admin-v2/app.js — nguồn duy nhất cho mode đăng nhập tương tác của UI
const UI_KEEPER_LOGIN_MODE = 'seed';
```

`'refresh'` vẫn được viết tường minh ở những chỗ *phải* là harvest, đặc biệt **transition
seed → harvest** (dòng cuối pha A bắt buộc mở CDP, đó chính là mục đích pha B).

### 19.3 Retry phải KẾ THỪA mode, không chốt mode

Neon: *"Retry không nên hardcode `'seed'` hay `'login'`; phải kế thừa `opts.mode`."*

```js
// TRƯỚC (bug): một seed run bấm Retry bị âm thầm hạ xuống CDP run
data: { accountId, mode: 'login' }

// SAU: giữ đúng mode của lượt đang chạy
data: { accountId, mode }
```

Đây là lỗi tinh vi nhất: operator bấm Retry **trong một seed run** và nhận lại màn hình chặn của
Google, không có dấu hiệu nào cho biết mode đã bị đổi.

### 19.4 Test gate chống tái diễn — `test/unit/admin-keeper-mode.test.mjs` (4 test)

| Test | Khoá điều gì |
|---|---|
| `declares the keeper login mode exactly once` | `UI_KEEPER_LOGIN_MODE` khai báo đúng 1 lần; **không** còn `mode: 'login'`/`mode: 'seed'` literal nào trong `app.js` (bỏ comment trước khi quét) |
| `a Retry inherits the mode of the run it retries` | mọi `retry: async () => {…}` gọi `/keeper/refresh` phải forward `mode`; **cấm** `mode: '` literal; riêng retry của `needs_login` không được chứa `mode: 'login'` |
| `every interactive sign-in entry point uses the clean-Chrome path` | `runKeeperSignIn` phải request **và** wait cùng `UI_KEEPER_LOGIN_MODE`; `requestKeeperSeed` là wrapper duy nhất |
| `the backend keeps seed whitelisted` | keeper vẫn nhận `'seed'`, gateway forward `seed` (UI gửi đúng mà backend 400 thì cũng là cùng một bug) |

### 19.5 Kiểm chứng live theo đúng tiêu chí Neon (cmdline Chrome thật)

Tạo account `r33-probe` qua admin API rồi gọi keeper đúng như UI Add account bây giờ gửi (`seed`):

```
POST /keeper/refresh {"accountId":"acc_38b289bf3894","mode":"seed"}
  → state=waiting_login  activeMode=seed  busy=true

chrome.exe --user-data-dir=...\profiles\acc_38b289bf3894 --no-first-run
           --no-default-browser-check --window-size=1280,900 https://quick.aws.com/
```

Quét từng cờ xấu Neon liệt kê:

| Cờ | Kết quả |
|---|---|
| `--remote-debugging-port` | ✅ không có |
| `--disable-sync` | ✅ không có |
| `--disable-extensions` | ✅ không có |
| `--disable-background-networking` | ✅ không có |
| `--disable-component-update` | ✅ không có |
| `--enable-automation` | ✅ không có |
| `--no-sandbox` | ✅ không có |

Dọn sạch sau kiểm chứng: `cancel=200` (Chrome 0 process, lock giải phóng) → `DELETE` account test
`profileCleanup.removed:true`.

### 19.6 Về đề xuất bỏ hẳn `mode:'login'` khỏi UI

Neon: **nên bỏ khỏi UI, chỉ giữ cho CLI/debug**, vì Google chặn mạnh Chrome có cờ CDP/automation.
Rủi ro đã biết: mất khả năng bắt lỗi tự động qua CDP trên UI; operator buộc phải thao tác tay và chờ
`KEEPER_SEED_READY`.

**Chưa làm ở R33** (giữ nút "Sign in (CDP)" trong drawer cho IdP không-phải-Google, ví dụ SSO nội bộ).
Nếu về sau xác nhận không cần nữa: xoá nút đó + giữ `login` cho `scripts/`, và test gate ở 19.4 đã sẵn
sàng bắt nếu ai đó thêm lại.

### 19.7 Bài học cho codebase (Neon điểm 6)

Mọi chỗ **default phân mảnh giữa UI và backend** đều là bom nổ chậm. Đã rà các chỗ tương tự:

| Chỗ | Trạng thái |
|---|---|
| `mode` mặc định backend khi thiếu param | `POST /admin/api/keeper/refresh`: thiếu `mode` ⇒ `'refresh'` (headless). Đúng: đó là automation, không phải người |
| Keeper route whitelist | `rawMode !== undefined && …` — thiếu ⇒ `'refresh'`. Cùng lý do |
| `headless` suy ra từ mode | `mode === 'refresh'` — đã sửa ở R31 để `seed` không bị coi là headless |
| Đường dẫn profile Chrome | `profileDirForAccount()` bắt buộc regex + chặn escape (R24-D), không có default ngầm |
| Timeout/retry trong dialog khác | `budgetMs = mode === 'login' ? 10' : 3'` — nay `seed` cũng là lượt tương tác; đã kiểm là 10' áp cho `login`, còn `seed` dùng timeout của keeper (`QUICK_KEEPER_LOGIN_TIMEOUT_MS`, 5' ⇒ 60'). **Ghi nhận là khác biệt có chủ đích**, không phải lỗi |

### 19.8 Trạng thái sau R33

```
lint PASS · 218/218 test · 5 extension PASS
accounts: alphajump + ai.usage (cả hai signed_in) · eligibleAccounts: 2
ground truth: Chrome của luồng Add account KHÔNG còn cờ CDP/anti-telemetry nào
```

---

## 20. Review R34/R35 — vòng review thứ hai (Neon + QuickPro) + thí nghiệm tách biến (2026-12-07)

Sau R33 (đã sửa 3 chỗ hardcode `login`), operator hỏi thêm 2 vòng đánh giá trước khi xoá nút. Cả hai
đồng ý xoá, nhưng **QuickPro bắt được 4 điểm mà Neon và tôi đều bỏ sót** — và mọi điểm đều là lỗ thật.

### 20.1 [R34-A] Xoá nút `Sign in (CDP)` + khoá sau env flag

| Việc | Chi tiết |
|---|---|
| Xoá nút | drawer chỉ còn các đường an toàn |
| Gate `mode:'login'` | `QUICK_KEEPER_ALLOW_CDP_LOGIN=1` (default **off**), enforce ở **`requestRefresh()`** — nên HTTP route, CLI và test đều đi qua cùng một cửa |
| Gateway cũng chặn | trả `403 KEEPER_CDP_LOGIN_DISABLED` **trước khi** gọi sidecar (nếu không, 403 của keeper bị đọc là "keeper hỏng") |

Lý do đặt gate trong `requestRefresh` chứ không trong route: R34 bản đầu đặt ở `createKeeperServer`,
nơi **không có `config`** ⇒ `ReferenceError: config is not defined`. Test bắt được ngay. Sửa đúng chỗ.

### 20.2 [R34-B] Lỗ **entry point thứ 4** — test tự tìm ra

QuickPro cảnh báo chung *"Entry point phụ: toast, banner, quick-action ngoài drawer"*. Test
`R34: the Admin UI exposes no CDP sign-in button` quét toàn `app.js` và tìm ra:

```js
// src/admin-v2/app.js:464 — account card "No session" badge
btn('Đăng nhập lại', () => requestKeeperRefresh(a.accountId, 'login'))
```

Đây là **đường thứ 4** vẫn mở CDP Chrome (sau drawer, Add account, Retry). Đã sửa.

### 20.3 [R34-C] `waitForChromeExit` trả về ngay khi process exit — **lỗ thật của tôi**

QuickPro: *"cửa sổ đóng ≠ process thoát; background apps, crashpad, flush SQLite có thể trễ vài giây"*.
Code cũ:

```js
if (winner === 'exit') return { closed: true, ... reason: 'exit' };   // ← KHÔNG chờ lock
```

Hậu quả: harvest headless chạy ngay sau đó, đôi khi dính `KEEPER_PROFILE_LOCKED` — **intermittent,
chỉ trên máy nhanh**. Loại bug tệ nhất để tái hiện.

Sửa: sau `exit` vẫn poll `lockfile` (`lockGraceMs = 5s`), và nếu hết grace mà lock còn ⇒ trả
`closed: false` + `reason: 'lock-released'` (nói thật) thay vì hứa "đã đóng". UI dịch thành
`KEEPER_PROFILE_STILL_LOCKED`: *"Chrome đã đóng nhưng profile vẫn bị khoá… bạn KHÔNG phải đăng nhập lại."*

### 20.4 [R34-D] `seed` timeout làm mất công đăng nhập

QuickPro: *"Để cửa sổ mở mãi → keeper treo"*. Neon nói "treo vô hạn" — **không chính xác**: có timeout
5'. Nhưng QuickPro đúng ở chỗ quan trọng hơn: hết 5' thì keeper **bỏ luôn**, dù operator đã đăng nhập
xong. Sửa: timeout vẫn trả `seedReady: true` + `nextAction: 'refresh'` để harvest thử.

### 20.5 [R35] THÍ NGHIỆM TÁCH BIẾN — ~~kết quả quyết định~~ **ĐÃ BỊ BÁC BỎ (R36)**

> ### ⚠️ [ĐÍNH CHÍNH R36] Mục này SAI — đừng dùng kết luận bên dưới
> Phép đo ở đây bị **confounder**: lần `cdp-clean` "pass" chạy trên đúng profile mà lượt `seed` **trước
> đó đã đăng nhập Google**, nên Google không xác thực gì cả (chỉ consent). Dump trực tiếp Chrome
> `Cookies` DB: profile MỚI + `cdp-clean` ⇒ **bị chặn**; profile MỚI + `seed` ⇒ pass. Tức **CDP chính là
> biến quyết định**, không phải cờ `--disable-*`.
> **Kết luận hiện hành: §23.2. Trạng thái hiện tại: §0.**
> Bản ghi R35 dưới đây được giữ nguyên (không xoá) vì biết một phép đo sai *vì nhiễu* có giá trị phòng
> ngừa cao hơn — nó là lý do tồn tại của quy ước "n ≥ 5 mẫu, profile trắng" ở §24.1.

<details>
<summary>Bản ghi R35 gốc (đã bị bác bỏ — bấm để xem)</summary>

QuickPro: *"Chưa tách được biến: CDP hay các cờ `--disable-*`? `alphajump` login được bằng `login` là
phản chứng chưa giải thích."* Đây là điểm sắc nhất của cả 2 vòng review.

Thêm mode thứ 3 **`cdp-clean`**: headed + `--remote-debugging-port=0` nhưng **KHÔNG** cờ `--disable-*`.

```
chrome.exe --user-data-dir=...\profiles\acc_28bb7386cd64 --no-first-run
           --no-default-browser-check --remote-debugging-port=0
           --window-size=1280,900 https://quick.aws.com/
```

**Kết quả trên account `ai.usage` (account mà `login` đã bị Google chặn):**

```
17:36:23  keeper.launch       mode=cdp-clean headless=false
17:36:39  keeper.session_imported  cookies=8        ← operator đăng nhập Google THÀNH CÔNG
17:36:42  keeper.profile_compacted reclaimedMB=117.2 nowMB=21.1
state=live SESSION_HARVESTED · pageUrl=https://quick.aws.com

turn thật: "CDP_CLEAN_OK" · total_tokens 70665 · estimated:false
```

Cùng account, cùng profile, cùng máy:
| Mode | Cờ `--disable-*` | CDP | Google |
|---|---|---|---|
| `login` | ✅ có | ✅ có | ❌ **chặn** |
| `seed` | ❌ không | ❌ không | ✅ pass |
| **`cdp-clean`** | ❌ không | ✅ **có** | ✅ **pass** |

⇒ ~~**CDP KHÔNG phải nguyên nhân.** Thủ phạm nằm trong các cờ chống telemetry.~~
> ⚠️ **KẾT LUẬN TRÊN ĐÃ BỊ CHỨNG MINH LÀ SAI — xem §23 (R36).** Phép đo này bị **confounder**: lần
> `cdp-clean` "pass" chạy trên đúng profile `acc_28bb7386cd64` mà **lần `seed` trước đó đã đăng nhập
> Google**, nên Google không thực hiện xác thực nào — chỉ là một lượt consent/redirect. Dump trực tiếp
> Chrome `Cookies` DB: profile MỚI + `cdp-clean` ⇒ **bị chặn**; profile MỚI + `seed` ⇒ pass. Tức là
> **chính CDP mới là biến quyết định**, không phải các cờ `--disable-*`.

</details>

**Neon bác kết luận của tôi ở một điểm quan trọng:** *"n=1 chưa đủ. Google chặn theo tổng điểm rủi ro
cộng dồn, không phải công tắc 0/1. Bỏ cờ có thể chỉ kéo điểm xuống dưới ngưỡng."* Đúng — nên ghi là
**giả thuyết mạnh**, không phải định luật. Cần n≥5–10 mẫu đa dạng để chốt.

### 20.6 [R35] Đổi kiến trúc theo 2 reviewer — **ĐÃ BỊ ĐẢO NGƯỢC Ở R36**

> ⚠️ **Bảng "Đã làm" bên dưới KHÔNG còn đúng.** R36 đảo lại: mặc định là `seed`, `cdp-clean` là nút
> riêng có gate. Xem **§23.3** (bảng sửa) và **§0** (trạng thái hiện hành). Giữ mục này vì lý do quyết
> định (tách 1 profile vs 2, gate `login`) vẫn còn giá trị tham khảo.

| Quyết định | Neon | QuickPro | Đã làm |
|---|---|---|---|
| Đường chính | `cdp-clean` | `cdp-clean` | ✅ `UI_KEEPER_LOGIN_MODE = 'cdp-clean'` |
| `seed` | fallback, **giữ** | fallback, **giữ** | ✅ `UI_KEEPER_CLEAN_MODE = 'seed'` |
| Số nút | 1 chính + 1 cứu hộ (giấu) | — | ✅ 3 nút: Refresh / Đăng nhập (Chrome) / Chế độ an toàn |
| Bỏ hết cờ | — | Dung lượng 23 MB vs 17 MB: **bỏ qua được** | ✅ chấp nhận |
| Tách 2 profile | — | ❌ **GỘP 1**. Tách sẽ đứt device-binding/DBSC, Google đá nhanh hơn | ✅ gộp |
| Gate `login` | giữ | giữ | ✅ vẫn gate; `cdp-clean` **không** gate (là đường chính) |
| `waitForSignIn` | tách trước khi xoá | giữ | ✅ giữ nguyên |

Lợi ích UX của `cdp-clean` so với `seed`: **1 run thay vì 2**, operator **không phải đóng cửa sổ**.

`QuickPro` còn dặn: *"đừng attach CDP client trong lúc user đang tương tác với `accounts.google.com`,
chỉ attach sau khi redirect xong"* — hiện keeper chỉ `Network.getAllCookies`/`Page.getFrameTree` (đọc),
không `Runtime.enable`/inject, nên rủi ro thấp. Ghi nhận để không thêm gì xâm lấn.

### 20.7 [R35] Lỗ thứ 5 — phát hiện bằng live probing, không phải review

Gọi thử `mode:'cdn-nonsense'` (typo) → gateway trả **202** thay vì 400, vì code cũ gộp mọi giá trị lạ về
`'refresh'`. Hậu quả: operator yêu cầu đăng nhập, nhận một lượt harvest headless, thấy "đang chờ…" rồi
im lặng — **thất bại kiểu tệ nhất: im lặng và có đốt 1 launch**.

Sửa: whitelist nghiêm. Thiếu `mode` ⇒ `'refresh'` (đúng, đó là automation); giá trị lạ ⇒
**400 `INVALID_MODE`** và **không chạm keeper**.

Gate matrix sau khi sửa:
```
"cdn-nonsense"   400 INVALID_MODE
"Login"          400 INVALID_MODE
123              400 INVALID_MODE
"login"          403 KEEPER_CDP_LOGIN_DISABLED
"refresh|seed|cdp-clean"  → được chuyển tiếp
```

### 20.8 Test mới

| File | Test |
|---|---|
| `test/unit/r34-cdp-gate.test.mjs` (5) | UI không còn nút CDP + đúng 3 nút drawer · `login` gate ở 2 tầng · `waitForChromeExit` chờ lock · seed timeout vẫn harvest · **unknown mode = 400 không downgrade** |
| `test/unit/admin-keeper-mode.test.mjs` (4) | cập nhật cho `cdp-clean` là chính, `seed` là cứu hộ, một wrapper duy nhất `requestKeeperSignIn(accountId, mode)` |

**223/223 PASS** · lint (69 file) · 5 extension PASS.

### 20.9 Việc còn lại (không chặn)

1. **Chốt giả thuyết** "cờ `--disable-*` là thủ phạm": cần n≥5–10 lần `cdp-clean` thành công trên
   account/IB/profile khác nhau (Neon). Nếu 1 lần fail ⇒ giả thuyết sai, quay lại `seed` làm chính.
2. **Cookie session-only** (QuickPro ③a): chưa kiểm. Nếu `aws-ds-access-token` là session cookie thì
   `seed` sẽ chết ở bước harvest sau khi đóng Chrome. Log `expires` từng cookie lúc harvest để chốt.
3. Xoá hẳn `login` + `waitForSignIn` sau 1–2 tuần nếu không ai dùng (Neon: đừng để dead code).

---

## 21. ĐỀ XUẤT CHỜ OPERATOR CHỐT — rà soát sau R35 (2026-12-07)

> **Trạng thái: CHƯA LÀM GÌ. Mục này để operator đọc và quyết định.**
> Hai reviewer độc lập (QuickPro + Quick standard) đã cho ý kiến; Gemini/Neon không truy cập được lúc
> hỏi (`fetch failed`) nên **chưa có ý kiến của Neon cho §21** — cần hỏi lại khi Gemini hoạt động.

### 21.1 Bối cảnh

Sau R35, hệ thống đang ở trạng thái: **223/223 test PASS**, UI có 3 nút, `cdp-clean` là đường chính,
`seed` là cứu hộ. Không có lỗi đang mở. Dưới đây là 3 việc **nên cân nhắc** và 3 việc mà reviewer
cho là **đáng làm hơn**.

### 21.2 Ba việc đang cân nhắc

#### [A1] Log `expires` của từng cookie lúc harvest

**Vấn đề:** nút "Chế độ an toàn" (`seed`) hoạt động bằng cách: mở Chrome → operator đăng nhập → **đóng
cửa sổ** → keeper mở lại CÙNG profile để harvest. Nếu `aws-ds-access-token` là **session cookie** (Chrome
xoá khi đóng), thì harvest sẽ không thấy cookie và nút này **chết âm thầm**.

[Dữ kiện code] `src/keeper/harvest.mjs` chỉ dùng `session.expires` để **loại** cookie hết hạn; không
log ra cookie nào session-only. Vault có `parseCookieExpiry()` + `describe().expiresAt` nhưng chỉ trả
**một** mốc sớm nhất, không nói được cookie nào là session.

Đề xuất ban đầu: log tên cookie + bucket (`session` / `<1h` / `<1d` / `>1d`), **không** log giá trị.

| Reviewer | VERDICT | Lý do |
|---|---|---|
| QuickPro | **ĐÁNG nhưng làm bản rẻ trước** | Trả lời được câu "nút Chế độ an toàn có thật sự chạy không" |
| Quick standard | **HOÃN, đổi thành script một lần** | Chỉ cần trả lời 1 lần; đưa vào code thì phải nuôi mãi |

**Cả hai đồng ý: KHÔNG thêm log thường trực vào code ngay.** Làm script một lần trước.

Cách rẻ nhất (cả hai cùng đề xuất):
1. **Script chạy một lần** — CDP có sẵn cờ `session` (boolean) trong kết quả `Network.getAllCookies`,
   không phải suy ra từ `expires`. In `name` + `session`. (~10 phút)
2. Hoặc **kiểm chứng thật nhất**: đăng nhập bằng `seed` → đóng Chrome → bấm Refresh → gọi thử 1 request.
   Nếu chết ⇒ nút "Chế độ an toàn" hỏng thật, phải ghi cảnh báo vào A3.

Cách **không** nên: đọc sqlite `Cookies` (file bị khoá khi Chrome đang mở).

#### [A2] Rotate log lúc đang chạy

**Vấn đề:** `truncateOversizedLogs()` (`src/server.mjs:1732`) chỉ chạy **một lần** trong
`startCliServer()`. `tee()` trong `scripts/start-all.mjs` ghi liên tục. Máy chạy vài tuần không restart
→ log phình.

| Reviewer | VERDICT | Lý do |
|---|---|---|
| QuickPro | **HOÃN** + đổi cách làm | Chưa đo log tăng bao nhiêu MB/tuần. **Truncate từ `server.mjs` khi `tee()` ở `start-all.mjs` vẫn giữ file mở là rủi ro trên Windows** (sharing violation, hoặc offset cũ ⇒ file có byte NUL). Nếu làm thì rotate **ngay trong `tee()`** — tiến trình đang ghi file |
| Quick standard | **KHÔNG ĐÁNG lúc này** | Tool 1 người. Cách rẻ: `setInterval` 24h gọi `truncateOversizedLogs()`, ~3 dòng. **Đừng viết rotator thật** |

Cả hai: **đo trước, đừng code.** Nếu log < ~50 MB/tuần thì bỏ qua.

#### [A3] Viết lại §0.3 trong HANDOFF

**Vấn đề:** §0.3 vẫn hướng dẫn *"Admin → + Add account → dán khối Copy as cURL → Create account"* và
`npm run live:bind`, trong khi UI nay có **Đăng nhập (Chrome)** (`cdp-clean`) và **Chế độ an toàn**
(`seed`). Người đọc doc lần đầu sẽ đi đường cũ.

| Reviewer | VERDICT | Lý do |
|---|---|---|
| QuickPro | **ĐÁNG** | Doc lệch code; ~15 phút, không rủi ro |
| Quick standard | **ĐÁNG** | *"Doc sai đang chủ động dẫn người dùng đi sai"* |

Đây là việc **duy nhất cả hai đều nói ĐÁNG làm ngay**.

### 21.3 Ba việc mà reviewer cho là **ĐÁNG LÀM HƠN** cả A1/A2/A3

Đây là phần quan trọng nhất của §21. Cả hai reviewer độc lập cùng chỉ về một hướng.

#### [B1] Gom mọi entry point sign-in về **một** hàm duy nhất

> Quick standard: *"Bug tái diễn 2 lần vì sửa lệch giữa các chỗ. **Đây là nguyên nhân gốc.**"*
> QuickPro (R34): *"Entry point phụ: toast, banner, quick-action ngoài drawer"*.

**Hiện trạng:** R33 sửa 3 chỗ, R34 phát hiện **chỗ thứ 4** (`app.js:464` account card), R35 lại phát
hiện chỗ thứ 5 (unknown mode bị hạ cấp). Mỗi lần đều thêm test, nhưng test chỉ kiểm **chuỗi** trong
`app.js`, không kiểm **cấu trúc**.

**Đề xuất:** đã có `requestKeeperSignIn(accountId, mode)` làm wrapper duy nhất (R35). Việc còn lại là
**cấm** bất kỳ chỗ nào gọi `api('/admin/api/keeper/refresh')` trực tiếp — thêm test grep:
```
app.js không được chứa "keeper/refresh" ngoài đúng 1 wrapper
```
Ưu điểm so với test hiện tại: bắt được entry point **mới thêm** mà test cũ không biết.

#### [B2] Một **smoke test chạm Google/AWS Quick thật**, chạy tay

> QuickPro: *"223 test PASS không chứng minh luồng này chạy được."*
> Quick standard: *"223 test offline không bắt được đúng loại bug đã xảy ra."*

**Hiện trạng:** toàn bộ 223 test là offline (có `offline-contract-network-guard.mjs` chặn mọi kết nối
ngoài loopback). Bug Google chặn kéo dài 3 vòng review (R31→R34) mà **không test nào bắt được** — chỉ
operator phát hiện bằng tay.

**Đề xuất:** checklist tay 6 bước, ghi vào HANDOFF, chạy trước mỗi lần tin là "xong":
1. `npm start` → `/ready` `keeper.reachable:true`
2. Tạo account mới → **Đăng nhập (Chrome)** → login Google trong cửa sổ đó
3. Xác nhận `keeper.session_imported` trong log (không phải `login_failed`)
4. Turn thật qua `/v1/chat/completions` → nhận chữ
5. Xoá account test → `profileCleanup.removed:true`
6. `npm run mcp:smoke` → ALL PASS

Không đưa vào CI (cần Google thật + MFA). Đây là **quy trình**, không phải code.

#### [B3] Đưa lỗi harvest ra UI thay vì chỉ nằm trong log

> QuickPro: *"harvest fail hoặc cookie sắp hết hạn thì báo trên UI hoặc qua `/health`, đừng chỉ nằm
> trong log. Cách này giải quyết luôn phần 'chết âm thầm' của A1."*

**Hiện trạng:** harvest fail có ghi `keeper.harvest_failed` vào log, và `keeper.status.lastError` có
code — UI hiện `lastError` trong panel chờ. Nhưng nếu operator **đóng panel** thì chỉ còn banner
`busy`, và khi keeper rảnh thì lỗi biến mất khỏi màn hình.

**Đề xuất:** kiểm tra xem `/ready` đã đủ chưa. Hiện `/ready` trả `keeper:{configured, reachable, authOk}`
(R32) — **chưa** có thông tin phiên sắp/đã hỏng của từng account. Có thể thêm
`keeper.lastError: {code, at, accountId}` vào `/ready` (additive) để script/monitor thấy.

**Lưu ý:** đây là việc *lớn hơn A1* và bao trùm nó — nếu UI/health nói được "phiên account X đã hỏng"
thì không cần log từng cookie nữa.

### 21.4 Bảng chốt để operator quyết

| # | Việc | QuickPro | Quick standard | Công sức | Đề xuất của tôi |
|---|---|---|---|---|---|
| **A3** | Viết lại §0.3 HANDOFF | ĐÁNG | ĐÁNG | ~15 phút, 0 rủi ro | ✅ **làm ngay** |
| **B2** | Checklist smoke test tay (ghi vào doc) | — | **đáng hơn A1** | ~10 phút doc | ✅ **làm ngay** (rẻ, chặn đúng loại bug đã xảy ra 3 lần) |
| **A1-rẻ** | Script 1 lần đọc cờ `session` qua CDP | đáng (bản rẻ) | đáng (script) | ~10 phút, không thêm code | ✅ **làm** (chỉ để biết sự thật) |
| **B1** | Cấm gọi `/keeper/refresh` ngoài wrapper | đáng hơn | **nguyên nhân gốc** | ~20 phút + 1 test | ⚠️ cân nhắc — test hiện tại đã gần đủ |
| **B3** | `lastError` ra `/ready`/UI | đáng hơn A1 | — | ~30 phút | ⚠️ chỉ làm nếu thấy cần monitor |
| **A1-code** | Log bucket cookie thường trực | ⚠️ hại: thêm test phải nuôi, rủi ro log nhầm giá trị | HOÃN | — | ❌ **không làm** |
| **A2** | Rotate log runtime | ⚠️ hại: 2 process cùng đụng file trên Windows | KHÔNG ĐÁNG lúc này | — | ❌ **không làm** cho tới khi có số đo |

### 21.5 Nếu operator chọn "làm hết những gì đáng"

Thứ tự: **A3 → B2 → A1-rẻ → (đo log rồi mới quyết A2) → (B1/B3 tuỳ nhu cầu)**.

Kết quả mong đợi: doc khớp UI, có quy trình kiểm chứng tay chặn đúng loại bug đã xảy ra 3 lần, và biết
chắc nút "Chế độ an toàn" có hoạt động hay không — **không thêm state, không thêm test phải nuôi**.

### 21.6 Chưa có ý kiến của Neon

Neon (Gemini) trả `fetch failed` 4 lần khi hỏi §21. Khi Gemini hoạt động lại, cần hỏi lại đúng 6 câu ở
đầu §21 với `thinking_level: low` để có ý kiến thứ ba trước khi chốt B1/B3 (là 2 việc có rủi ro hơn).

### 21.7 Ý kiến của Neon (bổ sung — đã hỏi lại được)

Lần đầu hỏi Neon thất bại 5 lần (`fetch failed`). Nguyên nhân: **prompt quá dài** — khi tách mỗi việc
thành một câu hỏi ngắn (3 câu trả lời, ~350 token prompt), Neon trả đủ cả 5/5. Ghi lại để lần sau không
mất thời gian: **hỏi Neon một việc một lúc, giữ prompt dưới ~500 token**.

| Việc | Neon VERDICT | Ghi chú của Neon |
|---|---|---|
| **A1** log cookie expires | **SCRIPT 1 lần** (đồng ý 2 reviewer kia) | *"Việc cookie là session-only hay persistent là cấu hình phía AWS, rất ít đổi; chỉ cần xác minh 1 lần."* Cách rẻ nhất Neon đề xuất: **DevTools → Application → Cookies → xem cột `Expires / Max-Age` có ghi `Session` không** (10 giây, không cần script). Thay vì log `expires`, Neon khuyên: *"hãy check thiếu cookie bắt buộc ở run 2 rồi **throw lỗi rõ ràng**"* |
| **A2** rotate log runtime | **HOÃN** | *"Chỉ ĐÁNG nếu log phình vài trăm MB sau vài tuần."* Xác nhận cảnh báo của QuickPro là **đúng**: trên Windows `rename`/`unlink` file đang mở ⇒ `EBUSY`/`EPERM`; truncate ngang khi stream mở ⇒ **byte NUL ở offset cũ**. Cách đúng: **trong `tee()`** — `stream.end()` → `rename` → mở `createWriteStream` mới. Vẫn phải **đo 1–2 ngày trước** |
| **A3** viết lại §0.3 | **ĐÁNG** | *"Giữ doc cũ là tự tạo lại đúng lỗi đó."* Cấu trúc đề xuất: (a) thêm account → trỏ thẳng nút `Sign in & auto-import`, `Copy as cURL` xuống làm fallback; (b) bảng 3 dòng map đúng 3 nút drawer; (c) CLI ghi rõ là luồng phụ |
| **B1** cấm gọi `/keeper/refresh` ngoài wrapper | **ĐÁNG** | *"Test hiện tại chỉ bắt `mode` literal cũ, sẽ lọt nếu entry point mới gọi thẳng `keeper/refresh`."* Đề xuất chính xác: **đếm số lần xuất hiện `keeper/refresh` trong `app.js` phải đúng bằng 1**, và dòng đó phải nằm trong block `requestKeeperSignIn`. Giảm false positive: strip comment trước, hoặc chỉ match trong dấu nháy |
| **B3** `lastError` ra UI + `/ready` | **ĐÁNG** | *"Lỗi biến mất khi đóng panel là điểm mù lớn gây chết âm thầm."* Đặt **cả hai**: badge/banner dai dẳng trên UI (chỉ tắt khi harvest lại thành công) + `keeper.lastError` trong `/ready` (additive, **không** đổi `ready`/HTTP 200). **Bắt buộc**: tự xoá `lastError` khi harvest thành công lại, hoặc gắn TTL — nếu không sẽ báo lỗi cũ gây nhiễu |

### 21.8 Bảng chốt cuối (đủ 3 reviewer)

| # | Việc | QuickPro | Quick std | **Neon** | Kết luận |
|---|---|---|---|---|---|
| **A3** | Viết lại §0.3 | ĐÁNG | ĐÁNG | **ĐÁNG** | ✅ **3/3 ĐÁNG — làm** |
| **B1** | Cấm `keeper/refresh` ngoài wrapper | đáng hơn | nguyên nhân gốc | **ĐÁNG** | ✅ **3/3 — làm** |
| **B3** | `lastError` ra UI + `/ready` | đáng hơn A1 | — | **ĐÁNG** | ✅ **3/3 — làm** (kèm TTL/xoá khi thành công) |
| **A1** | Log expires cookie | script 1 lần | script 1 lần | **script/DevTools** | ⚠️ **KHÔNG code** — chỉ kiểm 1 lần bằng DevTools |
| **A2** | Rotate log runtime | HOÃN | KHÔNG ĐÁNG | **HOÃN** | ❌ **3/3 KHÔNG** — đo trước, và nếu làm thì trong `tee()` |

### 21.9 Thay đổi so với bảng §21.4 (do có ý kiến Neon)

- **B1 từ "cân nhắc" → "làm"**: Neon nêu tiêu chí kiểm chứng được (*đếm đúng 1 lần xuất hiện*), rẻ và bắt
  đúng kiểu lỗi đã lặp 3 lần.
- **B3 từ "tuỳ nhu cầu" → "làm"**: cả 3 reviewer đồng ý đây là điểm mù thật; điều kiện bắt buộc là
  `lastError` phải tự xoá/TTL khi harvest thành công.
- **A1 rẻ hơn nữa**: không cần viết script — mở **DevTools → Application → Cookies** xem cột
  `Expires / Max-Age` có chữ `Session` (10 giây). Nếu muốn tự động thì mới cần script CDP.
- **A2 chốt là KHÔNG**: nếu về sau log phình thật, làm **trong `tee()`**, không phải `setInterval` ở
  `start-all` như đề xuất ban đầu (rủi ro byte NUL / EBUSY).

### 21.10 Đề xuất cuối để operator chốt

**Làm (4 việc, ~1 giờ):** A3 + B1 + B3 + kiểm A1 bằng DevTools (10 giây)
**Không làm:** A2 (chờ số đo), A1-code (không cần log thường trực)

---

## 22. KẾ HOẠCH ĐÃ CHỐT — 4 VIỆC CHO LẦN SAU (operator duyệt 2026-12-07) — **A3 ĐÃ XONG, 3 VIỆC CÒN LẠI DỜI SANG §24**

> ⚠️ **Mục này đã bị §24 thay thế.** Trạng thái thật của 4 việc (không đọc phần dưới làm gì):
>
> | Việc | Trạng thái |
> |---|---|
> | **A3** viết lại §0.3 | ✅ **XONG** (2026-12-08) — §0.3 đã viết lại theo UI thật |
> | **B1** cấm `/keeper/refresh` ngoài wrapper | ⬜ **CHƯA** → nay là **§24.3-3** |
> | **B3** `lastError` ra `/ready` + badge | ⬜ **CHƯA** → nay là **§24.3-4** |
> | **A1** kiểm cookie session-only | ⬜ **CHƯA** → nay là **§24.2-1** (đổi sang P1 vì nó mở khoá 24.2-2) |
>
> Phần dưới giữ nguyên để tra cứu *lý do* từng quyết định (3 reviewer đồng ý ra sao).

> **Trạng thái: CHỐT, CHƯA LÀM. Đọc mục này đầu tiên khi quay lại.**
> Operator đã duyệt 4 việc dưới đây sau khi có ý kiến đủ 3 reviewer (QuickPro + Quick standard + Neon)
> — xem §21.7/§21.8 để biết lý do từng quyết định. **Không cần hỏi lại, chỉ cần làm.**

### 22.0 Điều kiện đầu vào (kiểm tra trước khi bắt đầu)

```
npm run test:prerelease     # phải xanh 233/233 + lint + 5 extension
curl -s http://127.0.0.1:18990/ready | grep keeper   # keeper reachable:true
```

Nếu không xanh: **dừng, sửa trước**. 4 việc này không sửa lỗi — chỉ giảm rủi ro tương lai.

### 22.1 [A3] Viết lại §0.3 trong HANDOFF — ~15 phút, 0 rủi ro

**Lý do (3/3 reviewer ĐÁNG):** §0.3 vẫn hướng dẫn *"Add account → dán khối Copy as cURL"* và
`npm run live:bind`, trong khi UI hiện có nút **Đăng nhập (Chrome)** (`cdp-clean`) và **Chế độ an toàn**
(`seed`). Neon: *"giữ doc cũ là tự tạo lại đúng lỗi đó"* (bug đã lặp 3 vòng vì sót entry point).

**Cấu trúc Neon đề xuất — thay toàn bộ §0.3 bằng 3 mục:**

```
1. Thêm account mới
   → Admin → + Add account → nhập tên → nút "Sign in & auto-import với Chrome"
   → (fallback) dán khối "Copy as cURL" nếu Chrome không mở được

2. Phiên hết hạn / cần đăng nhập lại (drawer account → Browser session)
   | Nút                    | Mode        | Khi nào dùng                                        |
   | Refresh with Chrome    | refresh     | chỉ harvest headless, giữ cookie đang có            |
   | Đăng nhập (Chrome)     | cdp-clean   | MẶC ĐỊNH: 1 run, keeper tự harvest, không đóng cửa sổ |
   | Chế độ an toàn         | seed        | IdP vẫn chặn Chrome có CDP; PHẢI đóng cửa sổ khi xong |

3. CLI (luồng phụ, cho script/debug)
   npm run live:bind / live:import / live:accept — ghi rõ "luồng thay thế, không phải mặc định"
```

**Định nghĩa hoàn thành:** đọc §0.3 thấy đúng 3 nút có thật trong UI; không còn câu nào hướng dẫn cURL
như đường chính.

### 22.2 [B1] Cấm gọi `/keeper/refresh` ngoài wrapper — ~20 phút + 1 test

**Lý do (3/3 ĐÁNG):** cùng bug Google sign-in tái diễn **3 vòng** (R31→R33→R34) vì mỗi lần chỉ sửa 1
trong N entry point. R34 phát hiện chỗ thứ 4 (`app.js:464` account card). R35 gom về
`requestKeeperSignIn(accountId, mode)` nhưng **chưa có gì cấm** entry point mới gọi thẳng.

**Tiêu chí kiểm chứng Neon đưa (rẻ, chính xác):**

```js
// test/unit/admin-keeper-mode.test.mjs — thêm test
// 1. strip comment trước khi đếm (tránh false positive vì comment nhắc tới URL)
// 2. đếm số lần xuất hiện chuỗi 'keeper/refresh' trong app.js → PHẢI ĐÚNG BẰNG 1
// 3. dòng đó phải nằm trong block `async function requestKeeperSignIn`
```

Vì sao đếm = 1 mạnh hơn test hiện tại: test R33/R34 chỉ kiểm `mode:` literal — nó **không biết** về một
entry point **mới thêm** gọi thẳng endpoint. Đếm = 1 thì mọi lần thêm nút mà quên wrapper đều **fail build**.

**Giảm false negative:** nếu ai nối chuỗi động (`'keeper/' + 'refresh'`) thì test không bắt — Neon nói
với tool 1 người dùng thì **không cần AST**, chấp nhận rủi ro này.

**Định nghĩa hoàn thành:** thêm 1 nút test gọi `api('/admin/api/keeper/refresh')` trực tiếp ⇒
`npm test` fail với message rõ.

### 22.3 [B3] `lastError` ra UI + `/ready` — ~30 phút + 2 test

**Lý do (3/3 ĐÁNG):** harvest fail ghi vào log và `keeper.status.lastError`, nhưng:
- Operator **đóng panel** ⇒ chỉ còn banner `busy`
- Keeper **rảnh** ⇒ lỗi biến mất khỏi màn hình hoàn toàn

Neon: *"lỗi biến mất khi đóng panel là điểm mù lớn gây chết âm thầm"*. QuickPro: *"cách này giải quyết
luôn phần 'chết âm thầm' của A1"* — tức **B3 bao trùm A1**, không cần log cookie expires nữa.

**Phần 1 — `/ready` (additive, KHÔNG đổi `ready`/HTTP 200):**

```json
{ "ready": true, "eligibleAccounts": 2,
  "keeper": { "configured": true, "reachable": true, "authOk": true,
              "lastError": { "code": "KEEPER_NOT_SIGNED_IN", "accountId": "acc_...", "at": 1796... } } }
```

**Phần 2 — UI badge dai dẳng:** hiện trong `keeperRunBanner()` (hoặc banner riêng), **chỉ tắt khi**
harvest thành công lại hoặc operator bấm bỏ qua.

**Điều kiện BẮT BUỘC của Neon:**
> *"phải tự động xoá `lastError` khi harvest thành công lại (hoặc gắn TTL) để tránh báo lỗi cũ (stale) gây nhiễu."*

Cách làm: `lastError` đã có `state.succeed()` xoá sẵn (`lastError = null`) — kiểm lại đường đó, và thêm
TTL ở phía gateway (ví dụ ẩn nếu `at` cũ hơn 1 giờ) để keeper restart không mang lỗi cũ sang.

**Định nghĩa hoàn thành:**
1. Harvest fail ⇒ `/ready` thấy `keeper.lastError`, HTTP vẫn 200, `ready` không đổi
2. Harvest thành công ⇒ `lastError` biến mất trong cùng phiên
3. Keeper restart ⇒ không mang lỗi cũ

### 22.4 [A1] Kiểm cookie session-only — **10 giây, KHÔNG code**

**Lý do (3/3 đều nói KHÔNG thêm vào code):**
- QuickPro: *"đưa vào code thì phải nuôi mãi"*
- Quick standard: *"chỉ cần trả lời 1 lần"*
- Neon: *"là cấu hình phía AWS, rất ít đổi; xác minh 1 lần là đủ"*

**Cách làm — KHÔNG viết script:**

```
1. Admin → account ai.usage → drawer → "Chế độ an toàn" (mode seed)
2. Chrome mở → đăng nhập Google + AWS Quick
3. TRƯỚC khi đóng Chrome: F12 → Application → Cookies → https://quick.aws.com
4. Nhìn cột "Expires / Max-Age":
   - Ghi "Session" ⇒ SESSION COOKIE ⇒ đóng Chrome là mất ⇒ nút "Chế độ an toàn" HỎNG
   - Có ngày cụ thể ⇒ PERSISTENT ⇒ nút đó hoạt động đúng như thiết kế
5. Đóng Chrome → keeper tự harvest → xác nhận `keeper.session_imported` trong log
```

**Nếu kết quả là SESSION COOKIE** (nút "Chế độ an toàn" hỏng):
- Neon khuyên: *"check thiếu cookie bắt buộc ở run 2 rồi **throw lỗi rõ ràng**"* thay vì log expires.
  Tức: trong `harvestSession()`, nếu thiếu `aws-ds-access-token` sau một `seed` run ⇒ lỗi
  `KEEPER_SEED_COOKIE_SESSION_ONLY` với message nói rõ *"cookie phiên bị Chrome xoá khi đóng — dùng
  Đăng nhập (Chrome) thay vì Chế độ an toàn"*, và **tắt nút đó** (hoặc gắn cảnh báo).
- Ghi kết quả vào HANDOFF §12.26 (chỗ nói về profile/device-trust).

**Nếu PERSISTENT:** ghi 1 dòng "đã kiểm 2026-12-XX: `aws-ds-access-token` persistent" vào §22.5, xong.

### 22.5 Không làm (chốt luôn, đừng bàn lại)

| Việc | Lý do 3 reviewer từ chối |
|---|---|
| **A2** rotate log runtime | Windows: `rename`/`unlink` file đang mở ⇒ `EBUSY`/`EPERM`; truncate ngang stream ⇒ **byte NUL**. Nếu sau này log phình thật (>50MB/tuần) thì làm **trong `tee()`**: `stream.end()` → `rename` → mở stream mới. **Đo trước.** |
| **A1-code** log expires thường trực | Rác log + nguy cơ lộ metadata; B3 đã bao trùm nhu cầu quan sát |
| Xoá `mode:'login'` + `waitForSignIn` | Hoãn 1–2 tuần nữa; hiện còn là đường debug (gate `QUICK_KEEPER_ALLOW_CDP_LOGIN=1`) |

### 22.6 Checklist khi hoàn thành 4 việc

```
[x] A3  §0.3 viết lại theo 3 mục (add account / drawer 3 nút / CLI phụ)          ← xong 2026-12-08
[ ] B1  test đếm 'keeper/refresh' trong app.js đúng 1 lần, nằm trong requestKeeperSignIn   → §24.3-3
[ ] B3  /ready có keeper.lastError (additive); UI badge dai dẳng; tự xoá khi thành công      → §24.3-4
[ ] A1  đã kiểm cookie session-only bằng DevTools; kết quả ghi vào §22.5 hoặc §12.26         → §24.2-1
[ ] npm run test:prerelease  → xanh (233 + số test mới)
[ ] turn thật qua /v1/chat/completions → nhận chữ
[ ] npm run mcp:smoke → ALL PASS
```

### 22.7 Bối cảnh cần nhớ khi quay lại (tóm tắt 3 dòng)

> ⚠️ **ĐÃ LỖI THỜI — xem §23.2 cho trạng thái hiện tại.** Mục này ghi lại quyết định của R35
> (`cdp-clean` là đường chính). R36 chứng minh kết luận đó sai vì confounder; nay **`seed` là mặc định**
> và `cdp-clean` bị chặn cứng trên profile chưa có phiên Google.
>
> (Bản gốc, giữ để tham chiếu lịch sử:) Hiện tại: **223/223 test**, UI có 3 nút (Refresh / Đăng nhập
> (Chrome) = `cdp-clean` / Chế độ an toàn = `seed`), `cdp-clean` là đường chính vì **đo được**: cùng
> account, cùng profile, cùng máy — `login` (có cờ `--disable-*`) bị Google chặn, `cdp-clean` (không
> cờ đó) **pass**. Giả thuyết "cờ là thủ phạm" **chưa đủ mẫu** (n=1) — nếu `cdp-clean` fail một lần thì
> quay lại `seed` làm chính (xem §20.9).

---


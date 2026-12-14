# HANDOFF — trạng thái hiện tại của `quick-app2api`

> Cập nhật cuối: **2026-12-13** · gateway OpenAI-compatible đứng trước AWS Quick web app · 0 dependency ·
> 1 operator · Windows. **Live mode đã chạy thật** (turn thật, usage thật, quota thật).
>
> **File này CỐ Ý NGẮN** (~150 dòng): chỉ **trạng thái hiện tại** + **việc đang dở** + **thứ không được
> tranh luận lại**. Toàn bộ lịch sử (R10 → đợt hôm nay, §1–§34) nằm trong
> [`HANDOFF_OLD.md`](HANDOFF_OLD.md).
>
> **Quy ước đọc:** mọi ký hiệu `§n` bạn thấy trong **code, test, commit message hoặc file này** đều trỏ về
> `HANDOFF_OLD.md` §n. Bảng tra nhanh ở **E**.

---

## A. TRẠNG THÁI HIỆN TẠI

### A.1 Đang có gì

| Hạng mục | Trạng thái |
|---|---|
| Transport | 3 mode chọn lúc boot: **`quick-live`** (WebSocket thật) > `live-profile` > `synthetic` |
| Protocol AWS Quick | EventStream + CBOR + JSON, verify CRC |
| OpenAI API | `/v1/chat/completions` (stream + non-stream), `/v1/responses`, `/v1/models` |
| MCP | `POST /mcp` (3 tool: `ask_quick`, `quick_research`, `quick_quota`) + stdio bridge |
| Model → tier | `quick-standard`→`balanced` · `quick-pro`→`smart` · `quick-research`→alias `quick-pro`. Đo thật: 3 tier = **sonnet / opus** và `fast`=haiku **không có đường qua API** (§27.6, §29.9) |
| Session | Cookie `aws-ds-access-token`, **TTL đúng 12.0h**. `sessionExpiresAt` persist trong vault + hiện ở trang Sessions |
| **Bảo vệ phiên** | `isAccountEligible()` **soft-skip** account có `sessionExpiresAt - now <= 15'` (env `QUICK_SESSION_SKEW_MS`). Nếu **cả pool** trong skew ⇒ **lượt 2** chọn account còn hạn xa nhất rồi mới bỏ cuộc (§34.9, §34.14) |
| Keeper | Sidecar riêng (`npm start` chạy cả gateway + keeper, **KHÔNG autostart**). `sessionAutomation = reactive` |
| Admin UI | 7 route + Playground. Sessions: cảnh báo **60'** trước khi phiên chết + **p99 latency**. Overview: badge đếm phiên sắp/đã hết hạn |
| Log/Test | `npm test` **309/309** (18–19 s) · `npm run lint` OK **79 file** · `npm run ui:smoke` PASSED |

### A.2 Máy này (đo 2026-12-13)

```
gateway   : ⚠️ ĐANG TẮT (port 18990 không có listener) — xem B1
data dir  : C:\Users\ciKrk\.quick-app2api
accounts  : 4 · authState "4 signed-in" nhưng SỰ THẬT chỉ 3 còn dùng được:
            acc_d7623d5b9cd7 (legend961)  → phiên ĐÃ HẾT HẠN 05:30Z  ← CẦN LOGIN
            acc_1094cfbec688 (alphajump)  → còn ~11h   · KHÔNG có Google SSO (dùng AWS directory session 30 ngày)
            acc_28bb7386cd64 (ai.usage)   → còn ~11h   · có Google SSO
            acc_dc68f3bce1c7 (hn96)       → còn ~11.5h · có Google SSO
git       : origin = github.com/krkic91/quick-app2api · main · b7f983b (2 commit CHƯA push)
test      : 309/309 · lint 79 file · flake đã hết đỏ nhưng NGUYÊN NHÂN OS CHƯA RÕ (xem B6)
```

> **Đừng tin `authState`/pool summary** để biết phiên còn sống hay không: nó chỉ đổi **sau khi** AWS trả
> 302/401. Nguồn sự thật là vault → `npm run login -- --status`.

### A.3 Lệnh thường dùng

```powershell
cd D:\1_Project\gemini-app2api\quick-app2api
npm start                                  # gateway 18990 + keeper 18993 (một lệnh, cả hai)
npm run gateway                            # chỉ gateway (test / mcp:smoke / troubleshoot)
npm test                                   # 309 test offline — chạy TRẦN, đừng pipe qua grep
npm run test:prerelease                    # lint + test + extension check
npm run ui:smoke                           # harness CDP: 9 route + Esc + export payload (~40 s, cần Chrome)
npm run lint                               # check-syntax từng file + dead-imports (79 file)

npm run login -- --status                  # ★ phiên nào sắp/đã hết hạn + gateway có đang chạy
npm run login -- --account <id>            # gateway UP: chụp từ Chrome debug port (delegate live:bind)
npm run login -- --account <id> --curl curl.txt   # UP hoặc DOWN: nhập từ cURL (DOWN: ghi vault + lock)
npm run live:accept -- --curl curl.txt     # test 1 turn thật (redacted)
npm run phase0:ws-audit -- quick.har       # browser gửi header gì mà client thiếu
```

### A.4 Bốn lỗi "kinh điển"

| Mã | Nghĩa | Sửa |
|---|---|---|
| **302** → `/sn?account_alias=…` | cookie thiếu/hết hạn (hay thiếu `aws-ds-access-token`) | `npm run login -- --account <id> --curl <file>` |
| **503 `NO_AVAILABLE_ACCOUNTS`** | không còn account hợp lệ (thường: cả pool đã hết hạn thật) | `npm run login -- --status` rồi login account cần |
| `WS_URL_*` | `wsUrl` sai dạng (thiếu `mbtc`/`workingSessionId`, dùng `https://`…) | copy URL từ tab **WS**, không phải thanh địa chỉ |
| **"browser or app may not be secure"** | Chrome bị CDP điều khiển khi Google cần xác thực **lần đầu** trên profile trắng | dùng **Đăng nhập (Chrome)** (`seed`), không dùng "Thử nhanh (CDP)". Keeper trả `409 KEEPER_CDP_NEEDS_GOOGLE_SESSION` — nguyên nhân gốc ở §23 |

---

## B. VIỆC ĐANG DỞ (chỉ danh sách này là "phải làm")

| # | Việc | Ai | Điều kiện xong |
|---|---|---|---|
| **B1** | **`npm start`** — gateway đang TẮT. (Lần bàn giao trước tôi đã kill một cây process **do chính tôi vô tình tạo** bằng backtick trong commit message — xem C7.) | operator | `curl 127.0.0.1:18990/health` = 200, và log boot có dòng `TTL journal writes disabled` |
| **B2** | **Login lại `acc_d7623d5b9cd7`** (legend961) — phiên hết hạn 05:30Z | operator | `npm run login -- --status` báo còn ~12h cho account đó |
| **B3** | **`sessionFallbackStats` lên Admin UI** — hiện chỉ đọc được từ code/test. `{events, byAccount}` là số quyết định skew/harvest có đúng không | dev | 1 dòng trong `src/server.mjs` (diagnostics) + 1 dòng UI. **Cần mở băng `server.mjs`** |
| **B4** | **Giãn giờ harvest ≥3h/account** (0 dòng code) — 3/4 phiên đang hết hạn trong cùng ~40 phút, nên "cả pool trong skew" là ca thật | operator | hạn 4 phiên rải đều trong ngày |
| **B5** | **Verify tier `legend961` / `hn96`** — vẫn `tier: unknown`, mọi `modelStates` `unverified` (§29.8) | operator | Admin → Models → test (cần `GATEWAY_ADMIN_PASSWORD`) |
| **B6** | **Nguyên nhân OS của flake suite** — đã hết đỏ (0/31 lần) nhưng bộ đếm ghi **3 retry/2 sự cố** ở lần chạy cuối ⇒ hiện tượng còn. Cần đo: `--test-concurrency` 4 vs 8, `TIME_WAIT`, WFP/Defender | dev | `retried=0` trong ~20 lần chạy liên tiếp |
| **B7** | **Keeper tự bấm "Sign in"** (§31.1 #5, ~20 dòng trong poll `signin_flow`) | **cần operator quyết** | ⛔ đang bị đóng băng `src/keeper/`. Council §34.9 chốt **CHỜ**: cần **≥10/10 mẫu thật**, **p95 < 240 s**, và **R10-F sửa bằng văn bản** |
| **B8** | **Push 2 commit local** (`b7f983b` CLI login · `b1e5d3c` tài liệu) | operator | `origin/main` = `b1e5d3c` |
| B9 | `npm run test:extensions` chỉ kiểm *entry file tồn tại*, **không chạy** extension (§29.7) | tuỳ chọn | — |

---

## C. KHÔNG LÀM LẠI / KHÔNG TRANH LUẬN LẠI

Đã chốt bằng phép đo hoặc bằng council. Mở lại = đốt thời gian.

| # | Điều đã chốt | Lý do (1 dòng) |
|---|---|---|
| C1 | **Không auto `cdp-clean`/proactive refresh** khi phiên hết hạn | Council §34.9: 11 s–**259 s**/lần, headed, R10-F chưa sửa; cần 10/10 mẫu + p95 trước |
| C2 | **Không dời việc chặn phiên sang `authState`** từ metadata | §34.9: đồng hồ lệch / vault cũ ⇒ tự khoá account còn sống. Chỉ **soft-skip** khi routing; `reauth_required` chỉ do AWS (302/401) |
| C3 | **Không lưu `sessionExpiresAt` vào `credentials.json`** | Vault là nguồn duy nhất; bản sao thứ hai sẽ lệch (§34.12) |
| C4 | **Không gộp `parseCookieExpiry` với `parseSessionCookieExpiry`** | Hàm đầu nuôi `hydrate()` → 401 (nhánh auth); hàm sau chỉ là metadata (§28.4) |
| C5 | **Không nới cửa sổ epoch của `sessionExpiresAt`** | Epoch **giây** lọt qua ⇒ cả pool bị skip vĩnh viễn = sự cố toàn hệ thống (§34.13) |
| C6 | **Không dọn 5 hàm ≥150 dòng / refactor `keeperWaitForSession`** | §31.1 #10: chưa có DOM test đủ mạnh; hàm đó là chỗ mong manh nhất repo |
| C7 | **Không `git commit -m "…`backtick`…"` qua bash** | Backtick trong `-m` bị bash thực thi: đợt này đã **vô tình chạy `npm start`** và tạo cây process thứ hai. Dùng `-F <file>` |
| C8 | **Không gate commit bằng `npm test \| grep`** | Pipe che exit code ⇒ đã commit khi suite đỏ (§30.8). Chạy trần |
| C9 | Non-goals đã đóng | `context_window` thật · Research ARN · account tier `free` · `fast`/haiku mặc định · image upload live · Docker chạy keeper (§24.5, §28.1, §29.5) |
| C10 | **Không mở rộng tokenizer `check-dead-imports` / telemetry keeper** | §29.4: đã trả xong câu hỏi; cần chính xác hơn thì dùng tool ngoài |

---

## D. ĐỢT 2026-12-13 ĐÃ LÀM GÌ (chi tiết: OLD §33, §34)

**14 commit** (12 đã push + 2 local: `b7f983b` CLI login, `b1e5d3c` tài liệu này). Ba nhóm việc:

| Nhóm | Kết quả | Chi tiết |
|---|---|---|
| §31.1 backlog | Đóng 4/11: flaky suite · nhãn `Test model:` · Esc guard · `export-diagnostics` (frontend-only) | §33 |
| Tài liệu | `HANDOFF.md` 2553 → 1132 dòng (§23–§26 sang OLD), sau đó **viết lại thành file ngắn này** | §33.5, §34 |
| **Phiên tự hết hạn** | Guard soft-skip + fallback lượt 2 + cảnh báo UI + `npm run login` CLI | §34 |

**Bằng chứng cuối:** `npm test` 309/309 · lint OK 79 file · `ui:smoke` PASSED · **mutation 21/21** bị bắt
(mỗi ca bị đúng assertion của nó) · trên đường đi phát hiện **2 bug thật đã ship** (`counts.requests` luôn
`null` vì đọc sai key journal; và `Number(null)=0` biến "không biết" thành "hết hạn 1970").

**Quy trình đã dùng và nên dùng lại:** mỗi thay đổi → 2 reviewer độc lập (Neon + Opus 5.5 qua MCP) → sửa →
mutation test. Đợt này reviewer bắt **10 lỗ thật** trên cây code đã xanh, trong đó **2 lỗ là sự cố toàn hệ
thống** (§34.12–13).

---

## E. BẢN ĐỒ TÀI LIỆU

| Cần gì | Ở đâu |
|---|---|
| Trạng thái + việc đang dở | **file này** (A, B) |
| Vì sao guard phiên hoạt động như hiện tại (đo, quyết định, council) | `HANDOFF_OLD.md` **§34.9–34.15** |
| Flaky suite: số đo, cái đã loại, vì sao retry có deadline | `HANDOFF_OLD.md` **§33.3** |
| UI parity với `gemini-app2api` | `HANDOFF_OLD.md` **§32** + [`UI_PARITY_PLAN.md`](UI_PARITY_PLAN.md) |
| Đóng băng code + 3 dấu hiệu mở lại | `HANDOFF_OLD.md` **§29.2, §29.4** |
| Ground truth `agent_mode` / 3 tier / model thật | `HANDOFF_OLD.md` **§27.2, §27.6, §29.9** |
| Nguyên nhân gốc bug Google "browser not secure" | `HANDOFF_OLD.md` **§23** |
| Hồi sinh account chết (3 mức, đo thật) | `HANDOFF_OLD.md` **§29.8** |
| Wire protocol, HAR, token | [`UPSTREAM_PROTOCOL.md`](UPSTREAM_PROTOCOL.md) · [`PROTOCOL_PROFILE.md`](PROTOCOL_PROFILE.md) · [`WS_FRAME_CAPTURE.md`](WS_FRAME_CAPTURE.md) |
| Lịch sử R10 → R40 | `HANDOFF_OLD.md` **§1–§26** (chỉ grep, đừng đọc tuần tự) |

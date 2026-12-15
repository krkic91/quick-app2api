# HANDOFF — trạng thái hiện tại của `quick-app2api`

> Cập nhật cuối: **2026-12-15** · gateway OpenAI-compatible đứng trước AWS Quick web app · 0 dependency ·
> 1 operator · Windows. **Live mode đã chạy thật** (turn thật, usage thật, quota thật).
>
> **File này CỐ Ý NGẮN** (~170 dòng): chỉ **trạng thái hiện tại** + **việc đang dở** + **thứ không được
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
| Model → tier | `quick-standard`→`balanced` · `quick-pro`→`smart` · `quick-research`→alias `quick-pro`. Đo thật: 3 tier = **sonnet / opus** và `fast`=haiku **không có đường qua API** (§27.6, §29.9). **2026-12-14: cả 4 account = `plus`** (`source: official`, đo qua quota API) |
| Session | Cookie `aws-ds-access-token`, **TTL đúng 12.0h**. `sessionExpiresAt` persist trong vault + hiện ở trang Sessions |
| **Bảo vệ phiên** | `isAccountEligible()` **soft-skip** account có `sessionExpiresAt - now <= 15'` (env `QUICK_SESSION_SKEW_MS`). Nếu **cả pool** trong skew ⇒ **lượt 2** chọn account còn hạn xa nhất rồi mới bỏ cuộc (§34.9, §34.14) |
| Keeper | Sidecar riêng (`npm start` chạy cả gateway + keeper, **KHÔNG autostart**). `sessionAutomation = reactive` |
| Admin UI | 7 route + Playground. Sessions: cảnh báo **60'** trước khi phiên chết + **p99 latency**. Overview: badge đếm phiên sắp/đã hết hạn |
| Log/Test | `npm test` **312/312** (18.5 s, có `--test-timeout=120000`: test treo ⇒ fail ngay) · `npm run lint` OK **79 file** · `npm run test:extensions` **5/5 chạy thật in-process** (B9, synthetic, offline) · `npm run ui:smoke` PASSED (đo 2026-12-14) |
| **Fallback phiên** | `sessionFallback {events, byAccount, skewMinutes}` trong `GET /admin/api/diagnostics` + panel **Settings → Advanced**; harness `ui:smoke` assert **cả panel trên trang** và **payload đã bỏ `byAccount`** (B3, đóng 2026-12-14) |

### A.2 Máy này (đo 2026-12-15 03:21–03:26Z)
```
gateway   : ✅ UP — `/health` 200 (18990) sau restart 2026-12-15 03:26Z (server pid 1416, cha `start-all.mjs` 3508);
            keeper 18993 : authOk=true, armed=true, mode=reactive (pid 14340)
data dir  : C:\Users\ciKrk\.quick-app2api
accounts  : 4 · **cả 4 tier = `plus`** (quota API 2026-12-14, `source: official`) · **CẢ 4 PHIÊN ĐÃ HẾT HẠN**:
            acc_d7623d5b9cd7 (legend961)  → hết hạn 2026-12-14 05:30Z
            acc_1094cfbec688 (alphajump)  → hết hạn 2026-12-14 20:17Z · KHÔNG có Google SSO (dùng AWS directory session 30 ngày)
            acc_28bb7386cd64 (ai.usage)   → hết hạn 2026-12-14 20:18Z · có Google SSO
            acc_dc68f3bce1c7 (hn96)       → hết hạn 2026-12-14 20:49Z · có Google SSO
            ⇒ `npm run login -- --status` báo **4 account cần login**; `/ready` ready=false, eligibleAccounts=0
            modelStates: cả 4 vẫn `unverified` — `.env` đã có `QUICK_MODEL_MAP` (B5 xong) nhưng cần
            1 turn thật thành công để `markModelVerified` chạy ⇒ chờ B2 login
process   : cặp thật = `scripts/start-all.mjs` → `src/server.mjs` + `scripts/keeper.mjs` (xem cây ở A.3);
            restart sạch 2026-12-15 03:26Z: 1 cây duy nhất, không còn `npm start` mồ côi;
            1 process `src/gateway-server.mjs` của **project KHÁC** (pid 6768) — ĐỪNG kill cái đó
git       : origin = github.com/krkic91/quick-app2api · main · commit đợt 2026-12-15 bên dưới (xem `git log -1`)
test      : 312/312 (18.5 s) · lint 79 file · test:extensions 5/5 · B6 vẫn xanh (20 lần chạy liên tiếp 2026-12-14)
```

> **Đừng tin `authState`/pool summary** để biết phiên còn sống hay không: nó chỉ đổi **sau khi** AWS trả
> 302/401. Nguồn sự thật là vault → `npm run login -- --status`. Số "còn ~Xh" ở trên **chỉ đúng lúc đo**
> (14:34–15:10Z) — hãy chạy lại lệnh đó thay vì tin file này.

### A.3 Lệnh thường dùng

```powershell
cd D:\1_Project\gemini-app2api\quick-app2api
npm start                                  # gateway 18990 + keeper 18993 (một lệnh, cả hai)
npm run gateway                            # chỉ gateway (test / mcp:smoke / troubleshoot)
npm test                                   # 312 test offline, có --test-timeout — chạy TRẦN, đừng pipe qua grep
npm run test:prerelease                    # lint + test + extension check
npm run ui:smoke                           # harness CDP: 9 route + Esc + export payload + panel B3 (~40 s, cần Chrome)
npm run lint                               # check-syntax từng file + dead-imports (79 file)

npm run login -- --status                  # ★ phiên nào sắp/đã hết hạn + gateway có đang chạy
npm run login -- --account <id>            # gateway UP: chụp từ Chrome debug port (delegate live:bind)
npm run login -- --account <id> --curl curl.txt   # UP hoặc DOWN: nhập từ cURL (DOWN: ghi vault + lock)
npm run live:accept -- --curl curl.txt     # test 1 turn thật (redacted)
npm run phase0:ws-audit -- quick.har       # browser gửi header gì mà client thiếu

# ai đang giữ port 18990 / cây process nào là thật (trước khi restart, xem B10):
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select ProcessId,ParentProcessId,CommandLine | Format-List"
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

> **Bắt đầu từ đâu (session sau):** đọc **A** (trạng thái máy) → làm **B** theo thứ tự rẻ→đắt:
> **Bắt đầu từ đâu (session sau):** đọc **A** (trạng thái máy) → **B2** login lại 4 account (rải ≥3h/account,
> B4) → chạy 1 turn thật mỗi account để `modelStates` tự chuyển `verified` (B5) → **B7** chỉ khi operator đã quyết
> (đóng băng `src/keeper/`). **Đừng làm lại** B1/B3/B5/B6/B8/B9/B10 (đã đóng, bằng chứng ở **D**).

| # | Việc | Ai | Điều kiện xong |
|---|---|---|---|
| **B2** | **Login lại cả 4 account** — sau 12h TTL, 2026-12-15 03:21Z `npm run login -- --status` báo **cả 4 EXPIRED** (xem A.2). Quota API vẫn trả lời nhưng WS đã chết ⇒ phải login mới. **Login cách nhau ≥3h/account** (B4) | operator | `npm run login -- --status` báo còn ~12h cho các account đã login |
| **B4** | **Giãn giờ harvest ≥3h/account** (0 dòng code) — 4 phiên hết hạn trong ~32 phút (20:17Z · 20:18Z · 20:49Z Dec 14), nên "cả pool trong skew" là ca thật; **B3 giờ đếm được số lần** nó xảy ra. Làm ngay khi login lại B2 | operator | hạn các phiên rải đều trong ngày |
| **B5** | ✅ **ENV XONG 2026-12-15** — `.env` (gitignored) đã có `QUICK_MODEL_MAP` (sonnet→quick-standard, opus→quick-pro), gateway đã restart nạp; `/admin/api/models.upstreamModelMap` đúng, `modelAttribution: relaxed`. `modelStates` còn `unverified` **chỉ vì cả 4 phiên hết hạn** (chưa có turn thật để `markModelVerified`) | operator (B2) | sau B2 login + 1 turn thật/account ⇒ Admin → Models hiện `verified` |
| **B7** | **Keeper tự bấm "Sign in"** (§31.1 #5, ~20 dòng trong poll `signin_flow`) | **cần operator quyết** | ⛔ đóng băng `src/keeper/`. Council §34.9 chốt **CHỜ**: ≥10/10 mẫu thật, p95 < 240 s, R10-F sửa bằng văn bản |
| **B10** | ✅ **ĐÓNG 2026-12-15 03:26Z** — cặp `start-all.mjs` restart sạch (nền), nạp `sessionFallback` + `QUICK_MODEL_MAP`. Kiểm chứng: `/health` 200 · `/ready` keeper authOk · `GET /admin/api/diagnostics.sessionFallback` = `{events:0, byAccount:{}, skewMinutes:15}` · keeper `armed/reactive`. Chỉ chạy lại: kill cây `start-all.mjs` rồi `Start-Process node scripts/start-all.mjs`; ĐỪNG kill `src/gateway-server.mjs` (project khác) | done | — |
| ~~B9~~ | ✅ **ĐÓNG 2026-12-15** — `scripts/check-extensions.mjs` giờ import + **chạy thật** cả 5 extension in-process (synthetic): pi stream · opencode/openclaw models · mcp `tools/list` · cli help+ask | done | — |

**Đã đóng đợt 2026-12-14** (bằng chứng ở **D**): **B1** (gateway + keeper UP) · **B3** (fallback stats lên diagnostics + panel + export) · **B6** (20 lần chạy, 0 retry) · **B8** (`origin/main` = `e8df440`).

**Đã đóng đợt 2026-12-15** (bằng chứng ở **D**): **B5** (`.env` + restart nạp map) · **B10** (restart sạch 03:26Z, diagnostics có `sessionFallback`) · **B9** (`test:extensions` chạy thật 5/5). **B2 vẫn mở**: cả 4 phiên đã hết hạn — cần operator login.
B6 đóng **kèm một ngoại lệ đã ghi**: 1 lần cả suite **treo >5 phút**; nếu tái hiện **lần thứ 2** ⇒ mở lại code theo §29.2-1 (hiện chỉ có `--test-timeout` che thiệt hại).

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

## D. CÁC ĐỢT ĐÃ LÀM GÌ (chi tiết: OLD §33, §34)

### Đợt 2026-12-15 — đóng B5, B10, B9

| Việc | Kết quả | Bằng chứng |
|---|---|---|
| **B5** | Tạo `.env` (gitignored) với `QUICK_MODEL_MAP='{"us.anthropic.claude-sonnet-5-5":"quick-standard","us.anthropic.claude-opus-5-5":"quick-pro"}'`; gateway restart nạp được | `GET /admin/api/models` → `upstreamModelMap` đúng 2 cặp, `modelAttribution: "relaxed"`. `modelStates` vẫn `unverified` vì **cả 4 phiên đã hết hạn** (không thể có turn thật để `markModelVerified` chạy) — sẽ tự `verified` sau khi B2 login + 1 turn thật/account |
| **B10** | Restart sạch cặp gateway+keeper lúc 03:26Z: `start-all.mjs` (pid 3508) → `src/server.mjs` (1416) + `scripts/keeper.mjs` (14340); không đụng process project khác (`gateway-server.mjs` pid 6768) | `/health` 200 · `/ready` keeper `{configured:true, reachable:true, authOk:true, lastError:null}` · `GET /admin/api/diagnostics.sessionFallback` = `{events:0, byAccount:{}, skewMinutes:15}` · keeper `armed:true, mode:reactive` |
| **B9** | `scripts/check-extensions.mjs` giờ **import + chạy thật** từng extension in-process với synthetic adapter (pi stream · opencode models · openclaw models · mcp `tools/list` · cli help+ask) thay vì chỉ kiểm entry file tồn tại | `npm run test:extensions` → 5 dòng `[ok] …` + `5/5 extensions loaded and ran in-process (synthetic, offline)` · `npm run lint` OK 79 file (78 import) · `npm test` 312/312 (18.5 s, 0 retry) |
| **B2 (đo lại)** | 2026-12-15 03:21Z `npm run login -- --status`: **cả 4 account EXPIRED** (05:30Z · 20:17Z · 20:18Z · 20:49Z ngày 2026-12-14) | Chưa login — cần operator (Chrome + Google SSO/AWS directory tương tác) |

### Đợt 2026-12-14 — đóng B1, B3, B6, B8

| Việc | Kết quả | Bằng chứng |
|---|---|---|
| **B3** | `sessionFallback {events, byAccount, skewMinutes}` trong `GET /admin/api/diagnostics`; panel **Session-expiry fallback** ở Settings → Advanced (bảng picks/account + đọc phòng thủ khi gateway cũ chưa có field); `export-diagnostics` **giữ con số, bỏ map `accountId`** | `test/unit/s34-fallback-diagnostics.test.mjs` — 3 ca: shape trước fallback · wiring sau một fallback thật · UI/export split · harness `ui:smoke` giờ assert **panel trên trang** (empty state *hoặc* picks table) + **payload** (giữ `events`, bỏ `byAccount`); mutation đã thử: gỡ panel ⇒ FAIL, export kèm map ⇒ FAIL |
| **B5** | **tier: đo xong, cả 4 account = `plus`** qua `POST /admin/api/accounts/:id/quota-refresh` (`source: official`) — kể cả `legend961` dù phiên WS đã chết, tức cookie còn dùng được cho quota API. **`modelStates` vẫn `unverified`**: 1 turn test thật (`Reply with OK`) trên `hn96` trả 200 nhưng ghi `lastResolvedModelId: us.anthropic.claude-sonnet-5-5` mà state không đổi, vì `markModelVerified` chỉ chạy khi `resolvedModel === attributedModel` (`quick-provider.mjs:519`) và `attributedModel` mặc định = `quick-standard`. Không phải bug chặn: cổng `quick-pro` (`minTier: plus`) nay đã thoả bằng tier thật, và relaxed mode không từ chối turn. **Fix = env, không sửa code (§29.2)**: `QUICK_MODEL_MAP='{"us.anthropic.claude-sonnet-5-5":"quick-standard","us.anthropic.claude-opus-5-5":"quick-pro"}'` trong `.env` (server đọc `<cwd>/.env` lúc boot) rồi restart | Admin → Models hiện `verified`; lưu ý `alphajump` được phục vụ **opus** cho `quick-standard` nên account đó sẽ *không* verify — đó là số đúng, không phải lỗi |
| **B6** | **20 lần chạy liên tiếp**: exit 0, `fail 0`, **0 dòng `fetchLoopback retried`**. `--test-concurrency` 4 vs 8 không khác nhau (~20 s cả hai) ⇒ không phải nghẽn song song. `TIME_WAIT` leo tới **~1360 rồi phẳng** (≪ 16384 port) ⇒ kiệt port không phải cơ chế. Hiện tượng **không tái hiện**; nguyên nhân OS vẫn chưa giải thích được, nhưng điều kiện "retried=0 trong ~20 lần" đã đạt. **Thêm 1 hiện tượng mới, đo được 1 lần**: chạy cả suite thì **treo >5 phút** (không phải `ETIMEDOUT`, chỉ in 59 dòng rồi đứng), hai lần chạy sau lại xanh — chưa đủ 2 lần để mở lại code theo §29.2-1. Giảm thiệt hại: `npm test` nay có **`--test-timeout=120000`** (mutation đã thử: test treo ⇒ `cancelled 1`, exit 1 ngay, thay vì đứng im). Lưu ý phạm vi: timeout chỉ bắt test treo **trong thân test**, không bắt treo ở teardown của file | 20 log `/tmp/b6-run-1..20.log` của phiên này |
| **B1 · B8** | gateway `/health` 200 + boot log có `TTL journal writes disabled`; keeper 18993 trả 401 (đang chạy). `origin/main` = `66953b1`, 0 commit chưa push trước đợt này | — |

Bằng chứng cuối đợt này: `npm test` **312/312** · `npm run lint` OK **79 file** · `npm run ui:smoke` PASSED (export vẫn 15 key) · `/admin/api/diagnostics` của process CŨ trả `sessionFallback: undefined` (đúng: cần restart, B10).

### Đợt 2026-12-13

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

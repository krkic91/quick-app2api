# HANDOFF — trạng thái dự án `quick-app2api` (để làm tiếp lần sau)

> Cập nhật cuối: **2026-12-10 (R43)** · **live mode ĐÃ CHẠY THẬT với AWS Quick** (turn thật, usage thật, quota thật).
> 🆕 **(2026-12-13) §32 — UI parity `quick` ← `gemini`: 3 quyết định ĐÃ CHỐT và ĐÃ THI CÔNG XONG**
> (plan + kết quả: [`UI_PARITY_PLAN.md`](UI_PARITY_PLAN.md) §9·§11). 275/275 test · lint OK · `npm run ui:smoke` PASS.
> **Bắt đầu phiên mới ⇒ đọc §31** (bàn giao R43: việc còn lại theo thứ tự, quyết định cần operator, bẫy).
>
> 🟢 **R42 (2026-12-10) — ĐỢT §25 ĐÓNG HẲN, VÀ CODE ĐƯỢC ĐÓNG BĂNG.** Operator restart (`npm start`) +
> harvest lại phiên thật ⇒ **D-rẻ nghiệm thu ĐẠT lần đầu tiên trên máy**: `sessionExpiresAt` =
> `2026-12-10T14:33:28.699Z` (còn **11.99h**, khớp đúng 12.0h dự đoán §25.10), `expiresAt` vẫn `null`
> (đúng thiết kế §26.3), floor guard **không** kích, `sessionExpiryRejected = null`. **1 turn thật PASS**
> qua code mới (`usage` thật: 70 625 prompt / 4 completion). Neon đánh giá lại toàn bộ việc còn dở ⇒
> **2 việc thành KHÔNG LÀM**, **proactive refresh bị HUỶ** (không phải "hoãn"), **đóng băng code** —
> xem **§29**. **`git init` ĐÃ LÀM 2026-12-10 — commit `23bc2df`, 133 file.** Còn lại: 1 test tuỳ chọn (§29.5).
> **Đợt §25 gần xong — đọc §26 để biết đã xong bước nào.** §25.1 là thứ tự đã duyệt
> (V2 → V1 → D-rẻ → V3 → V5, cố ý **không** chạm nhánh auth). **§24 đã đóng.**
> **5/5 việc ĐÃ XONG, V1 đã THI HÀNH** (V2 §26.1 · D-rẻ §26.3 · V3 §26.4 · V5 §26.5 · **V1 §27**:
> ground truth tự đo + mapping phương án A §27.6). **Lệnh `npm start` cuối cùng ĐÃ CHẠY 2026-12-10 (§29.1)**
> — dòng "chỉ còn 1 lệnh" ở đây là **lịch sử R41**, đừng chạy lại vì lý do đó. Test: **275/275 offline PASS** + lint OK + 5 extension check.
> `npm test` tự gom `test/**/*.test.mjs`.
> **R40b (2026-12-09) — D-rẻ + V3 + V5 xong.** Lại đúng bài học cũ: **lỗ thật nằm ở chỗ không ai nhìn** —
> `npm run lint` xưa nay chỉ kiểm **1 file** (`node --check a b c` bỏ qua `b`, `c`), nên "lint OK" là bằng
> chứng rỗng. Và lần thứ tư liên tiếp một *phép đo của chính mình* là chỗ sai (§26.4).
> **Neon review R40b (§26.6): bắt thêm 6 lỗi thật** — nặng nhất là `Path=/` làm `parseSessionCookieExpiry`
> trả `null` (tức là cả D-rẻ sẽ im lặng vô dụng với header dạng `Set-Cookie`), và **1 lỗi tôi tự tạo ra
> trong lúc sửa** (tokenizer phát cả token khoảng trắng ⇒ `export * from` không bị bắt, mà test vẫn xanh).
> 2 điểm Neon nói bị bác bỏ **bằng phép đo**, không bằng lý lẽ.
> **Vòng 2 (§26.7): thêm 3 lỗi thật** — nặng nhất là tokenizer hiểu regex `/['"]/` (repo CÓ dạng này)
> là mở string ⇒ nuốt phần còn lại của file, **bỏ sót đúng loại lỗi mà guard sinh ra để bắt**.
> Tổng: **9 lỗi thật** sau 2 vòng, và **2 tuyên bố "đã đo" của tôi bị bác bỏ**.
> **R40 (2026-12-09) — V2 xong:** Neon review **2 vòng**, bắt **2 lỗi thật** (xem §26.1):
> (a) tôi đo sai pattern cũ (`/gi` cho cả hai file) nên bỏ sót ca lọt THẬT của `phase0` — nó dùng
> `/g` **không `i`** ⇒ `MBTC=SECRET` đi qua nguyên vẹn; (b) pattern mới **bỏ sót token thứ hai** khi
> hai token dính nhau (`mbtc="A"mbtc="B"`) — sửa bằng lookbehind. Cả hai chỉ lộ ra khi **chạy**, không
> phải khi đọc. Đây là lần thứ ba liên tiếp "phép đo của chính mình" là chỗ sai.
> **§24.1-1 ĐÃ PASS** (operator chạy tay 2026-12-09) — **không** cần chạy lại 5 vòng.
> **R39 (2026-12-08/09):** hai vòng review độc lập tìm ra **4 lỗ thật** — xem **§24.10-5** + **§24.10-6**:
> (a) `redactSecrets` lọt `aws-ds-access-token` (cookie `harvest.mjs` **bắt buộc** phải có; thiếu ⇒ 302),
> (b) nháy chưa đóng `mbtc="abc`, (c) `live-acceptance.mjs` import **module không tồn tại** ⇒ lệnh nghiệm
> thu của §24.1 chết mà lint vẫn xanh, (d) `mode = 'login'` + `?? 'login'` — hai literal mà cả guard R33
> **và** R38 đều mù (`=` và `??`). Cùng **một** regex phải sửa **3 vòng** — bài học ở §24.10-6.
> **R38 (2026-12-08):** đóng hai việc cuối của §24 — `24.3-4` (`/ready` có `keeper.lastError`) và
> `24.3-3` (khoá entry point `/keeper/refresh` bằng test). Đính chính: `__Host-GAPS` **KHÔNG** phải lỗ —
> guard trả `false` cho `acc_3c6a58d19cc2` là **đúng**; cái thiếu thật là **họ `LSID`**. Xem §24.9-6.
> **R37 (2026-12-08):** `keeper.session_imported` có `hasWsUrl` + `profileState` ⇒ đếm "`seed` trên
> profile trắng" bằng 1 lệnh grep (§24.8-3).
> **`24.9-3` (A/B/C cho `lastSuccessAt`) không cần nữa** — lời giải là *đọc TTL thay vì đo*; xem **§25.4**.
> **R36 (2026-12-08):** đã tìm ra **nguyên nhân gốc thật** của lỗi Google "browser may not be secure"
> tái diễn 3 lần — xem **§23**. Mặc định đăng nhập nay là `seed` (Chrome sạch, không CDP).
> Việc còn lại **chỉ là vận hành**: refresh phiên trình duyệt khi hết hạn (code không còn nợ bắt buộc;
> usage/streaming/responses đã xong ở §7.9).

---

## 0. TRẠNG THÁI HIỆN TẠI (đọc mục này trước)

> ### 🔍 QUY ƯỚC ĐỌC — ĐỌC 1 FILE, TRA CỨU CÓ CHỈ DẪN
>
> **Mặc định: chỉ đọc file này.** §1–§22 đã tách sang [`HANDOFF_OLD.md`](HANDOFF_OLD.md) (2026-12-09).
> Đọc file cũ **chỉ khi** bảng tra cứu dưới đây bảo bạn đọc, và chỉ đọc đúng mục được chỉ.
>
> **"Sự thật hiện hành" = §0, **§28 (bàn giao mới nhất)**, §27 (V1 + mapping `agent_mode`), §26 (D-rẻ/V3/V5),
> §24 (backlog đã đóng), §25 (kế hoạch đã duyệt).** §23 giữ ở đây dù là lịch sử, vì nó là *nguyên nhân gốc*
> mà guard R36 / §24.9-6 / §25.3 tham chiếu trực tiếp.
>
> - **Bắt đầu phiên mới?** → **§28** (checklist còn lại + cách tự chạy, không cần operator).
> - **Đang tìm việc để làm?** → §28 trước, rồi §25 (kế hoạch đã duyệt), rồi §24 (backlog đã đóng — biết cái
>   gì **đừng** làm lại).
> - **Đang tìm trạng thái hệ thống?** → §0.
> - **Kết luận bị bác bỏ** luôn đánh dấu `⚠️ [ĐÍNH CHÍNH]` tại chỗ, giữ nguyên bản gốc (không xoá): biết
>   một phép đo **sai vì nhiễu** có giá trị phòng ngừa cao hơn dấu vết sạch.
> - **Deferred → §24.5 (Non-goals)** — việc đã chốt *không làm*, tách riêng để không ai tưởng "để đó làm sau".

> ### 📖 BẢNG TRA CỨU — cần biết gì thì mở `HANDOFF_OLD.md` §nào
>
> Đây là **lý do duy nhất** để mở file cũ. Không mở cả file; nhảy tới đúng mục.
>
> | Câu hỏi / tình huống | Mở `HANDOFF_OLD.md` |
> |---|---|
> | Giao thức AWS Quick hoạt động thế nào? (EventStream→CBOR→JSON, message types, endpoint) | **§2** |
> | 3 transport mode (`quick-live`/`live-profile`/`synthetic`) được chọn thế nào, ràng buộc gì | **§6** |
> | Phải lấy 3 giá trị gì từ trình duyệt (cookie / csrf / wsUrl), lấy ở đâu | **§7** |
> | Quyết định thiết kế nào **đừng làm lại** (và vì sao) | **§8** |
> | Phase 0 tools (`phase0:har`, `classify`, `emit-profile`, `ws`) dùng ra sao | **§3.4** |
> | Session keeper được thiết kế thế nào (R10), cửa sổ `armed`, rate limit | **§12** |
> | Vì sao `npm start` chạy cả gateway + keeper (R29) | **§14** |
> | **Vì sao `cdp-clean` KHÔNG phải mặc định** — 3 kết luận sai R31/R33/R35 | **§17–§19**, **§20** |
> | Đề xuất nào đã bị loại sau R35 (chống lặp lại) | **§21** |
> | Kế hoạch 4 việc R35 (A3 đã xong, 3 việc dời sang §24) | **§22** |
> | Admin UI parity với `gemini-app2api` (CSS MD5, 9 trang, endpoint) | **§3.3 / §3.3b–e** |
> | File inventory đầy đủ / lệnh thường dùng | **§4 / §5** |
>
> **Nếu câu hỏi không có trong bảng trên** ⇒ nhiều khả năng nó nằm ở file **này** (§0/§23/§24/§25). Nếu
> thật sự cần lịch sử mà bảng không chỉ ⇒ grep trong `HANDOFF_OLD.md`, **đừng** đọc tuần tự 2935 dòng.



### 0.1 Đang có gì

| Hạng mục | Trạng thái |
|---|---|
| Transport | 3 mode chọn lúc boot: **`quick-live`** (WebSocket thật) > `live-profile` > `synthetic` |
| Protocol AWS Quick | Giải mã + verify: EventStream + CBOR + JSON, CRC 472/472 frame |
| Handshake | `subprotocol-json` + `{"csrfToken":"<mbtc>"}` percent-encoded (**không** phải `rpc-v2-cbor`) |
| Credential | `cookie` + `wsUrl` seal **AES-256-GCM** trong vault; `mbtc` = `x-amzn-csrf-token` (tự suy ra) |
| OpenAI API | `/v1/chat/completions` (stream + non-stream), `/v1/responses`, `/v1/models` |
| MCP | `POST /mcp` (Streamable HTTP, 3 tool: `ask_quick`, `quick_research`, `quick_quota`) + stdio bridge |
| MCP trong UI | **Quick connect & keys** (Overview + Models): 5 preset `cURL · Python · JavaScript · MCP (HTTP) · MCP (stdio)` + Copy; **Settings → MCP server**: trạng thái/tool/Copy config (§3.3e) |
| Session keeper | **Sidecar riêng** (`npm run keeper`): mở/đóng Chrome, CDP, harvest cookie+wsUrl; gateway **không** spawn process (§12) |
| Session TTL | Vault persist **`sessionExpiresAt`** (hạn của riêng `aws-ds-access-token`, ≈12h) từ jar CDP của keeper; hiện ở Sessions/`/admin/api/sessions`; `null` = unknown (paste cURL) (§26.3) |
| TTL journal | `ttl-events.jsonl` **tắt ghi mặc định** (`QUICK_TTL_JOURNAL=1` để bật) — samples không dùng được tới khi `lastSuccessAt` persist (§26.5) |
| Lint | `npm run lint` = `check-syntax` (**từng** file: `node --check a b` chỉ kiểm `a`) + `check-dead-imports` (§26.4) |
| Admin UI | **7 route + Playground**: Overview · Accounts · Sessions · Models · Requests · Keys · Settings. ⚠️ **[ĐÍNH CHÍNH 2026-12-13]** câu cũ "9 trang ... + Diagnostics" **SAI sau §32**: `diagnostics` không còn là trang (gộp vào Settings → fold "Advanced", alias `#diagnostics`→`#settings`); route luôn-hiện chỉ còn 7, topbar = pill Base URL + **Client setup** (→ Models) + Playground. Xem **§32**. |
| Admin API | overview · diagnostics · sessions · models(+`sessionTtl`) · requests(+DELETE) · mcp · settings · accounts(+quota/test/session) · keys |
| Health | `/health` = liveness thuần (0 I/O) · `/ready` = additive `keeper:{configured,reachable,authOk,lastError}` — `lastError` = `{code,reason,at}` đã redact, `null` khi sạch (§18.3, §24.3-4) |
| Model attribution | strict-thiếu-map ⇒ **chết lúc boot** với message actionable (§18.1); so sánh theo **alias target** (`quick-research`→`quick-pro`) nên strict không giết oan request alias (§27.6) |
| **Model → `agent_mode`** | `quick-standard`→`balanced` · `quick-pro`→`smart` · `quick-research`→`smart` (alias). Đo thật: 3 tier = **haiku/sonnet/opus**, AWS echo `usage.model`; override `QUICK_AGENT_MODE_MAP`; `/v1/models` in `agent_mode`+`alias_of` (§27.6) |
| Requests page | **metadata-only** ring buffer (không lưu prompt; whitelist field, có test chứng minh) |
| Giao diện | `styles.css` là **subset** của `gemini-app2api` (thiếu đúng 9 dòng `.oauth-manual-*` — tính năng quick không có). ⚠️ Câu cũ "MD5-identical / 106/106 class" **SAI**, đính chính + số đo ở **§29.7** |
| Extensions | `npm run test:extensions` chỉ kiểm: `package-meta.json` có `type:"module"`, 0 dependency, **entry file tồn tại** — **không chạy** extension nào. "5 extension PASS" = *entry-only*; quick **không có** test extension (gemini có 10 file). Xem **§29.7** |
| Account dummy | **không còn** — chỉ seed `synthetic-acc-1` khi chạy ephemeral (`GATEWAY_DATA_DIR=none`) |
| **Trạng thái code (R42)** | 🔴 **ĐÓNG BĂNG** — chỉ mở lại khi có 1 trong 3 dấu hiệu ở **§29.2**. `git init` **đã làm** (`23bc2df`); còn 1 việc tuỳ chọn (§29.5). ⚠️ **[CẬP NHẬT 2026-12-13]** đã dùng **waiver §32**: chỉ mở `src/admin-v2/` (+ test pin chuỗi + 2 script mới). `src/server.mjs`, auth, `/admin/api/*`, `/v1`, `/mcp`, keeper sidecar **vẫn đóng băng**. |

### 0.2 Trạng thái máy này (lúc bàn giao)

```
gateway   : npm start · http://127.0.0.1:18990 (health 200) — npm start nay chạy CẢ gateway + keeper
            ✅ **R42 2026-12-10T02:18Z: ĐÃ restart bằng code mới** (log boot có `TTL journal writes disabled`),
            và phiên đã harvest lại 02:33Z ⇒ `sessionExpiresAt` có thật. Ghi chú cũ (process bản cũ) giữ ở
            §27.5 làm lịch sử: lúc đó `sessionExpiresAt` null **không phải bug code**, chỉ là process cũ.
data dir  : C:\Users\ciKrk\.quick-app2api
accounts  : **4** (đo lại 2026-12-10T08:35Z — con số "2" trước đây là SAI, xem §29.8)
            `alphajump` acc_1094cfbec688 · upstream 412913209427 · `plus` confirmed · KHÔNG Google SSO
                        phiên chết 2026-12-08 đã hồi sinh 08:08Z bằng `seed` (không mật khẩu: AWS directory
                        session 30 ngày tự mint) — §29.8
            `ai.usage`  acc_28bb7386cd64 · `plus` confirmed · có Google SSO (12)
            `legend961` acc_d7623d5b9cd7 · upstream 627634207349 · tier unknown · có Google SSO (12)
            `hn96`      acc_dc68f3bce1c7 · upstream 139625714546 · tier unknown · có Google SSO (12)
            ⚠️ `legend961`/`hn96` do **OPERATOR tự thêm**, KHÔNG phải "sót lại từ đợt verify R36"
               (doc cũ và tôi đều suy đoán sai từ giờ tạo — §29.8). Profile cả 2 còn Google SSO.
vault     : 4 bản ghi, cả 4 `hasWsUrl:true`. Hạn phiên đo 2026-12-10T08:35Z:
            alphajump 20:08:37Z (11.56h) · ai.usage 14:33:28Z (5.98h) ·
            legend961 20:32:54Z (11.97h) · hn96 20:34:08Z (11.99h)
            `expiresAt` vẫn `null` ở cả 4 — header `Cookie:` không mang attribute, đúng §26.3
ttl-events: 2 dòng (bằng chứng R32), md5 c5d4f817… — KHÔNG xoá, ghi đang TẮT từ V5
API keys  : key_59c04db2666f7a0a ("Client key", reveal được)
transport : `quick-live` · live turn thật PASS 2026-12-07: chat non-stream, SSE + `include_usage`,
            `/v1/responses`, MCP `ask_quick` + `quick_quota` — usage upstream (total ~69k, cache nặng)
backup    : backup-2026-12-07T07-35-18Z/ (alpha cũ) + backup-2026-12-05T18-02-06-404Z/
keeper    : `npm run keeper:armed` (foreground, **KHÔNG autostart** — xem §13.8) · 18993 · **armed vĩnh viễn**
            token: ~/.quick-app2api/keeper.token (0600) · profile: %LOCALAPPDATA%\quick-app2api\profiles\<accountId>
            log: ~/.quick-app2api/keeper.stdout.log (+ .stderr.log) — KHÔNG còn ghi vào %TEMP%
            sessionAutomation = **"reactive"** (duyệt 2a) ⇒ keeper tự nhận việc từ work queue
```

### 0.3 Việc tiếp theo (theo thứ tự)

> ✅ **ĐỌC §31 TRƯỚC** — bàn giao mới nhất (R43, 2026-12-10): danh sách việc còn lại + quyết định cần
> operator + bẫy phải nhớ. §29 giữ nguyên làm bối cảnh R42 (đóng băng code, 2 việc thành KHÔNG LÀM,
> proactive refresh **HUỶ**, `git init` đã làm).
> §24 là backlog đã đóng; §25 là kế hoạch đã duyệt và **đã hoàn thành 5/5 + đã nghiệm thu trên máy**.
> **Cụm R36 (A3) vẫn CHƯA nghiệm thu đủ:** §24.1 P0 đòi `seed` ≥5 lần trên profile trắng, đếm đúng là
> **0/5 sạch**. Nhưng R42 đã chốt **không chạy tiếp P0** trừ khi bug Google sign-in tái diễn (§29.2).
>
> **P1 (P1-1/P1-2/P1-3) ĐÃ XONG — xem §18.** Danh sách nợ còn lại ở §16.

> **ĐỌC MỤC NÀY, KHÔNG PHẢI bản cURL bên dưới** (review R36 / Neon A3). UI đã có nút đăng nhập bằng
> Chrome từ lâu; hướng dẫn cURL chỉ còn là **đường dự phòng**. Doc cũ chính là thứ khiến người đọc đi
> sai đường — và bug Google sign-in tái diễn 3 lần vì cùng một kiểu "sửa ở một chỗ, doc chỉ chỗ khác".

**1. Thêm account mới**

```
Admin → + Add account → nhập tên → nút "Sign in & auto-import với Chrome"
   → Chrome mở (sạch, KHÔNG cổng debug) → đăng nhập Google + AWS Quick
   → ĐÓNG cửa sổ Chrome → keeper tự mở lại profile, lấy cookie + wsUrl (~10 giây)
```

Dự phòng khi Chrome không mở được: dán khối **"Copy as cURL"** (DevTools → Network → Preserve log →
F5 → filter `WS` → chuột phải `ChatBidirectionalStream` → *Copy as cURL*) vào ô **Dán cURL** của dialog.

**2. Phiên hết hạn / cần đăng nhập lại** (drawer account → **Browser session**)

| Nút | Mode | Khi nào dùng |
|---|---|---|
| **Refresh with Chrome** | `refresh` | chỉ harvest headless, giữ cookie đang có |
| **Đăng nhập (Chrome)** | `seed` | **MẶC ĐỊNH**: Chrome sạch không cổng debug, 2 pha (đăng nhập → **đóng cửa sổ** → harvest) |
| **Thử nhanh (CDP)** | `cdp-clean` | 1 pha, **chỉ khi profile ĐÃ có phiên Google** (đăng nhập lại account đang sống) hoặc IdP không phải Google. Keeper trả `409 KEEPER_CDP_NEEDS_GOOGLE_SESSION` trên profile trắng |

**3. CLI — luồng phụ (script/debug), không phải mặc định**

```powershell
npm start                                          # gateway 18990 + keeper 18993
npm run live:accept -- --curl curl.txt             # test 1 turn thật (redacted)
npm run live:bind -- --account main                # refresh phiên, 0 lần copy (cần Chrome debug)
npm run live:import -- --curl curl.txt --account main --create
```

**4. (cũ, giữ tham chiếu)** Add account + import phiên bằng tay:
2. **Restart gateway 1 lần** nếu lúc add đang `synthetic` ⇒ chuyển `quick-live`.
3. **Chốt model attribution** (nợ duy nhất về chất lượng): AWS trả `us.anthropic.claude-opus-5-5` ⇒
   `QUICK_MODEL_MAP='{"us.anthropic.claude-opus-5-5":"quick-pro"}'` + `QUICK_MODEL_STRICT=1`.
4. ~~Plumb usage cho streaming~~ **ĐÃ XONG** — `stream_options.include_usage` + `/v1/responses` có
   `usage` thật, số liệu chuẩn hoá theo §7.9 (lưu ý `prompt_tokens` không còn là 4).
5. (tuỳ chọn) attachment/image upload cho live mode (hiện trả 501).
6. **Bật tự động refresh phiên** (§12): `npm run keeper:init` → `npm run keeper:armed`
   → Settings → Browser session automation → `reactive`. Sau đó nút **Sign in & auto-import** và
   **Refresh with Chrome** trong UI tự lấy phiên (0 lần copy).

### 0.4 Bốn lỗi "kinh điển" và nghĩa của chúng

| Mã | Nghĩa | Sửa |
|---|---|---|
| **302** → `/sn?account_alias=…` | cookie thiếu/hết hạn (hay thiếu `aws-ds-access-token`) | import lại cookie **đầy đủ** |
| **500** | sai subprotocol (đã fix) hoặc AWS lỗi tạm | cập nhật code / thử lại |
| `WS_URL_*` | `wsUrl` sai dạng (thiếu `mbtc`/`workingSessionId`, dùng `https://`…) | copy URL từ tab **WS**, không phải thanh địa chỉ |
| **"This browser or app may not be secure"** (trang Google) | Chrome đang bị điều khiển (CDP) khi Google cần **xác thực lần đầu** trên profile chưa có phiên | dùng **Đăng nhập (Chrome)** (`seed`), không dùng "Thử nhanh (CDP)". Keeper trả `409 KEEPER_CDP_NEEDS_GOOGLE_SESSION` nếu bạn thử sai — xem §23 |
### 0.5 Cheat sheet

```powershell
cd D:\1_Project\gemini-app2api\quick-app2api
npm start                                  # gateway 18990 + keeper 18993 (một lệnh, cả hai)
npm run gateway                            # chỉ gateway (test / mcp:smoke / troubleshoot)
npm run test:prerelease                    # 242 test + lint + 5 extension
npm run live:accept -- --curl curl.txt     # test 1 turn thật (redacted)
npm run live:bind -- --account main        # refresh phiên, 0 lần copy
npm run live:import -- --curl curl.txt --account main --create
npm run phase0:ws-audit -- quick.har       # browser gửi header gì mà client thiếu
npm run phase0:mbtc -- quick.har           # HAR có endpoint cấp token không
```

---

---

> **📦 §1–§22 nằm trong [`HANDOFF_OLD.md`](HANDOFF_OLD.md)** — bảng tra cứu ở §0 chỉ đúng mục cần mở.
> §23 ở dưới **giữ tại đây** dù là lịch sử, vì nó là *nguyên nhân gốc* mà guard R36, §24.9-6 và §25.3
> tham chiếu trực tiếp.

## 23. Review R36 — "browser may not be secure" lần thứ 3: NGUYÊN NHÂN GỐC THẬT (2026-12-08)

> Trạng thái: **đã sửa + kiểm chứng live.** 223/223 test · lint 70 file · 5 extension PASS.

### 23.1 Vì sao R31 và R35 đều sai

| Vòng | Kết luận | Vì sao sai |
|---|---|---|
| **R31** | "CDP là thủ phạm" → thêm `mode: seed` | Sửa **chỉ drawer**, còn 3 callsite `mode:'login'` (gồm **Add account** — entry point đầu tiên operator dùng) |
| **R33** | Sửa 3 callsite đó | Nhưng vẫn để **một mode có CDP làm mặc định** |
| **R35** | "CDP không phải thủ phạm, cờ `--disable-*` mới là" → đặt `cdp-clean` làm mặc định | **Confounder**: lần "pass" chạy trên profile **đã có Google session** từ lượt `seed` trước. Google không xác thực, chỉ consent. n=1 với điều kiện sai |

### 23.2 Bằng chứng (ground truth, không suy đoán)

Dump trực tiếp Chrome `Cookies` DB của cả 3 profile (chỉ `host_key`/`name`):

| Profile | Google auth cookie (`SID`/`__Secure-*PSID`/…) | Kết quả lần đó |
|---|---|---|
| `acc_1094cfbec688` (alphajump) | không có | chưa từng đi Google (SSO thẳng) |
| `acc_28bb7386cd64` run1 **12:37 `seed`** | không có (profile trắng) | ✅ **pass** → `session_imported cookies=9` |
| `acc_28bb7386cd64` run2 **17:36 `cdp-clean`** | **`SID` đã có sẵn** | ✅ pass — *nhưng không chứng minh gì* |
| `acc_3c6a58d19cc2` **profile mới** **18:01 `cdp-clean`** | **không có `SID`**, chỉ `__Host-GAPS` | ❌ **BỊ CHẶN** (`login_failed AWS_SIGNIN_REDIRECT`) |

⇒ **Profile mới + CDP = bị chặn. Profile mới + không CDP = pass.** CDP mới là biến quyết định.

### 23.3 Đã sửa

| # | Việc | File |
|---|---|---|
| **P1** | `UI_KEEPER_LOGIN_MODE = 'seed'` — mặc định cho **mọi** entry point; `cdp-clean` thành nút riêng "Thử nhanh (CDP)" (`UI_KEEPER_CDP_MODE`) | `src/admin-v2/app.js` |
| **P2** | Guard cứng: `requestRefresh` từ chối `cdp-clean` khi profile **không** có Google auth cookie còn hạn → `KEEPER_CDP_NEEDS_GOOGLE_SESSION` (409), message trỏ sang `seed`. Fail-**open** chỉ khi DB tồn tại mà không đọc được. Escape hatch `QUICK_KEEPER_ALLOW_CDP_FRESH_LOGIN=1` | `src/keeper/google-session.mjs` (mới) + `src/keeper/server.mjs` + `config.mjs` |
| **P5** | 6 test gate (default=seed · ENOENT=chặn · fail-open · expiry · fresh-vs-reused · không leak secret) | `test/unit/r36-google-signin-guard.test.mjs` |
| **P6** | Telemetry: `keeper.launch` có `fingerprint{chromeVersion, profileState:fresh\|reused, flags, debugPort}` + `googleSession{hasSession,names,reason}`; `keeper.signin_flow{transitions[origin+path], firstIdpAtMs, signedInAtMs, totalMs}` | `chrome.mjs`, `harvest.mjs`, `server.mjs` |
| **P4** | Sửa doc sai (§20.5 đính chính, §22.7 đánh dấu lỗi thời) | `docs/HANDOFF.md` |

### 23.4 Hai bug thật phát hiện trong quá trình sửa

1. **`node:sqlite` tràn số ⇒ guard bị vô hiệu âm thầm.** Chrome lưu `expires_utc` bằng micro-giây từ
   1601 (`13443732127000000` > `MAX_SAFE_INTEGER`) nên driver **ném lỗi**, và vì đó là nhánh fail-open,
   **mọi profile thật đều trả `null`** ⇒ guard không chặn gì cả. Sửa: `cast(expires_utc as text)` +
   so sánh `BigInt`. *Đây là lý do phải kiểm chứng bằng profile thật, không chỉ bằng test.*
2. **UX ngược chiều cho `seed`.** `budgetMs` cũ chỉ cho `login` 10 phút (seed chỉ 3 phút ⇒ timeout giữa
   lúc MFA), và notice dặn "ĐỪNG đóng Chrome" — với `seed` phải là **"ĐÓNG cửa sổ"** thì mới harvest được.

### 23.5 Kiểm chứng live (sau sửa)

```
cdp-clean / acc_3c6a58d19cc2 (không có Google session) → 409 KEEPER_CDP_NEEDS_GOOGLE_SESSION · 0 Chrome mở
cdp-clean / acc_28bb7386cd64 (đã có Google session)   → 202 waiting_login · Chrome mở (10 process)
cancel                                                → 0 Chrome mồ côi
seed / acc_3c6a58d19cc2 (profile trắng)               → 202 · cmdline KHÔNG có --remote-debugging-port
log launch → fingerprint{chromeVersion 158.0.8127.108, profileState reused, debugPort true,
                        flags[--user-data-dir=<profile>, …]} + googleSession{hasSession true, 9 names}
```

### 23.6 Việc còn lại (Neon: không chặn ship)

- **Session Google bị thu hồi server-side**: cookie còn hạn trên đĩa nhưng Google đã revoke ⇒ guard cho
  qua, `cdp-clean` vẫn bị đá về màn hình login. UX đã có message trỏ sang `seed` khi fail.
- **`expires_utc = 0` (session cookie) hiện coi là "alive"** — ưu tiên không chặn nhầm. Nếu gặp ca lọt
  guard mà mở lên vẫn phải login lại, siết thành: bắt buộc có ≥1 auth cookie `expires_utc > now`.
- **Cookie mới chưa flush WAL** (`Cookies-wal`): nếu Chrome vừa đóng, cookie mới có thể chưa vào file
  chính. Chưa gặp thực tế.
- **Tiêu chí nghiệm thu của Neon**: cần **n ≥ 3–5 lần `seed` thành công trên profile trắng** để tuyên bố
  "hết lỗi thật" — chưa chạy đủ (mới 1 profile trắng). Lần sau test thêm.

---

## 24. VIỆC CẦN LÀM CHO LẦN TỚI (backlog sau R36 — 2026-12-08)

> Lập sau khi R36 ship. Trạng thái: **223/223 test · lint 70 file · 5 extension · `/ready` keeper OK.**
> Không mục nào chặn dùng hằng ngày. Sắp theo thứ tự ưu tiên thực tế.
> **Đọc kèm §0** (quy ước: chỉ §0 + §24 là hiện hành). Nhãn `P0/P1/P2` = thứ tự làm, không phải mức
> nghiêm trọng của lỗi.

### 24.1 P0 — điều kiện nghiệm thu R36 (làm trước khi tin là "đã hết lỗi Google")

**[24.1-1] Chạy `seed` 5 lần trên profile TRẮNG** — *hiện mới đạt 1/5.*
> ⚠️ **[ĐÍNH CHÍNH R37]** con số "1/5" còn **lạc quan**: rà log thật (xem §24.8-4) thì **2** lần
> `session_imported` sau R36 đều `profileState=reused`, mà bảng PASS/FAIL dưới đây ghi rõ `reused`
> ⇒ **vòng đó không tính**. Nghĩa là đếm đúng thì **P0 = 0/5 sạch**. Chỉ **1** lần `seed` có
> `fingerprint` và đúng ca profile trắng. Từ R37 dòng `keeper.session_imported` đã có `hasWsUrl` +
> `profileState` nên lần chạy tới đếm được bằng **1 lệnh grep**, không phải suy luận.

Lý do tồn tại: R35 kết luận sai từ **n=1 có confounder**. Một bug đã tái diễn 3 lần thì không được
tuyên bố "hết" bằng một lần chạy.

```
mỗi vòng (KHÔNG dùng lại profile cũ):
  1. Admin → + Add account → tên mới (vd "r36-verify-1")
  2. nút "Đăng nhập (Chrome)"        ← phải là seed, không phải "Thử nhanh (CDP)"
  3. đăng nhập Google + AWS Quick trong cửa sổ vừa mở
  4. ĐÓNG cửa sổ Chrome               ← đây là tín hiệu "xong", không có socket để đoán
  5. chờ 10–20s → xác nhận drawer/trang Accounts hiện "Live" (có wsUrl)
  6. xoá account + profile (nút "Xoá profile Chrome") rồi sang vòng tiếp
```

**Định nghĩa PASS/FAIL (chốt trước, không diễn giải sau):**

| Hạng mục | PASS | FAIL |
|---|---|---|
| Số vòng | **5/5** thành công | bất kỳ 1 vòng fail ⇒ FAIL cả đợt |
| Bằng chứng trong log | `keeper.session_imported` (kèm `cookies=N`, `hasWsUrl:true`) | có `keeper.login_failed` hoặc `harvest_failed` |
| `fingerprint.profileState` | `"fresh"` ở mọi vòng (nếu `"reused"` ⇒ vòng đó **không tính**, chạy lại) | — |
| Thời gian | < 60s từ lúc đóng cửa sổ tới `session_imported` | > 3 phút ⇒ ghi nhận là chậm (không FAIL) |
| Không dùng chung profile | mỗi vòng 1 `accountId` mới ⇒ 1 `profiles/<id>` mới | dùng lại profile cũ ⇒ vòng đó **không tính** |

Nếu **1 vòng FAIL**: giả thuyết "CDP là thủ phạm" **chưa đủ**. Điều tra bằng chính telemetry mới
(`fingerprint` + `googleSession` trong `keeper.launch`) **trước khi** nghĩ tới việc thêm code. Ghi kết quả
vào §23.5 dạng bảng: `lần | ngày | profileState | googleSession.hasSession | session_imported? | ghi chú`.

**[24.1-2] Xác nhận telemetry đủ để không phải điều tra lại** — *2 phút, không code.*

Mở `~/.quick-app2api/keeper.stdout.log`, tìm dòng `keeper.launch` **gần nhất**. Phải có **cả hai**:

```json
{"message":"keeper.launch","accountId":"acc_…","mode":"seed","headless":false,
 "fingerprint":{"chromeVersion":"158.…","profile":"acc_…","profileState":"fresh|reused",
                "flags":["--user-data-dir=<profile>",…],"debugPort":false},
 "googleSession":{"hasSession":true|false|null,"names":[…],"reason":"OK"|…}}
```

Thiếu `fingerprint` hoặc `googleSession` ⇒ telemetry chưa chạy đúng, **sửa trước** khi cần dùng nó để
Thiếu `fingerprint` hoặc `googleSession` ⇒ telemetry chưa chạy đúng, **sửa trước** khi cần dùng nó để
điều tra (một log thiếu field đúng lúc cần là lúc tệ nhất để phát hiện).

**Dòng thứ hai cũng bắt buộc — `keeper.session_imported`.** §24.1-1 định nghĩa PASS bằng
`cookies=N` + `hasWsUrl:true`, nhưng trước R37 field `hasWsUrl` **chỉ có trong `state.succeed()`,
không bao giờ xuống đĩa** ⇒ không thể nghiệm thu từ log, đúng kiểu "phép đo không đọc lại được" đã để
bug Google sống 3 vòng. Nay dòng đó (và chỉ dòng đó) là thứ grep:

```json
{"message":"keeper.session_imported","accountId":"acc_…","cookies":9,"hasWsUrl":true,
 "mode":"harvest|seed","profileState":"fresh|reused|unknown","seedProfileState":"fresh"|null}
```

- `profileState` lấy từ **cùng** `launchFingerprint` của lượt đang chạy ⇒ đếm "5 lần trên profile trắng"
  bằng **1 lệnh grep**, không phải ghép timestamp với `keeper.launch` như trước.
- `"reused"` ⇒ **vòng đó không tính** theo bảng PASS/FAIL §24.1-1. Đây chính là confounder đã đánh lừa
  R35.
- `"unknown"` = caller chạy keeper không kèm profile (test) — **khác** `reused`, đừng gộp.
- `seedProfileState` chỉ khác `null` khi **chính lượt đó** vừa chạy `seed`; lượt `refresh` harvest lại
  không bao giờ được tự nhận là "đã chứng minh fresh".

Kiểm một lượt đã xong có tính không:

```powershell
grep '"keeper.session_imported"' ~/.quick-app2api/keeper.stdout.log | tail -5
```

### 24.2 P1 — lỗ đã biết, sửa khi gặp thực tế

| # | Việc | Vì sao chưa sửa | Cách sửa khi cần |
|---|---|---|---|
| **24.2-1** | **Cookie session-only của Google** — ✅ **ĐÃ TRẢ LỜI bằng ground truth, xem §24.9-1** | **Không** cần DevTools: đọc trực tiếp `.../<profile>/Default/Network/Cookies` (read-only, `node:sqlite`, nhớ `cast(expires_utc as text)`). Kết quả trên 3 profile thật | **`aws-ds-access-token` = persistent, TTL ~4 giờ** ← đây là ngưỡng thật của phiên AWS, không phải Google SSO. `aws-directoryUserInfo`/`cwr_u` 30 ngày · `qs-nonce` 1 giờ · **`JSESSIONID` là session-only** (`expires_utc=0`) · Google `SID`/`HSID`/`__Secure-*PSID` ~2 năm · `__Host-GAPS` ~2 năm (⚠️ §24.9-6) |
| **24.2-2** | **`expires_utc = 0` (session cookie) đang coi là "alive"** — 🟢 **KHÔNG CẦN SIẾT** (điều kiện "phải làm 24.2-1 trước" đã thoả) | 24.2-1 cho thấy các cookie guard dùng để quyết định (`SID`/`__Secure-*PSID`/`__Host-GAPS`) đều **persistent**; cookie session-only duy nhất là `JSESSIONID`, không nằm trong `GOOGLE_AUTH_COOKIE_NAMES` ⇒ nhánh `expires_utc=0` **không** tạo false positive | Giữ nguyên. **Chỉ** siết nếu 24.2-3 (Google revoke server-side) tái diễn nhiều lần |
| **24.2-3** | **Session Google bị revoke server-side** vẫn lọt guard: cookie còn hạn trên đĩa nhưng Google đã thu hồi ⇒ `cdp-clean` được cho qua rồi vẫn bị đá về trang login | Chỉ phát hiện được khi Google trả lời; đọc đĩa không biết được. **Runbook khi gặp:** xem §24.6 | Nếu tái diễn nhiều: **probe nhẹ** trước khi cho operator đăng nhập (mở `quick.aws.com` bằng `cdp-clean`, kiểm URL cuối có bị đá về `accounts.google.com` không) |
| **24.2-4** | **Cookie mới chưa flush WAL** (`Cookies-wal`): Chrome vừa đóng, cookie mới có thể chưa vào file chính ⇒ guard báo "không có session" oan | Chưa gặp thực tế; `harvest` chạy sau `waitForChromeExit` (đã chờ lock) nên thường an toàn. **Runbook khi gặp:** §24.6 | Đọc thêm `Cookies-wal` cùng `Cookies`, hoặc chờ `mtime` ổn định trước khi đọc |

### 24.3 P2 — cải thiện, làm khi có nhu cầu

| # | Việc | Ghi chú |
|---|---|---|
| **24.3-1** | **Proactive refresh T-10'** | **Bị chặn bởi dữ liệu**: cần ≥10 mẫu `blindGapMin ≤ 15` ở `GET /admin/api/models` → `sessionTtl`. Cơ chế thu mẫu đã tự chạy từ R32 — **đừng code trước khi `enoughToDecide: true`** |
| **24.3-2** | **Thu thập mẫu TTL** — 🟡 **[ĐÍNH CHÍNH LẦN 2] Cơ chế CHẠY; có 2 mẫu nhưng 0 usable. Xem §24.9-2.** | Sự thật cuối cùng (đã `cat` file): `~/.quick-app2api/ttl-events.jsonl` **CÓ tồn tại**, 2 dòng, bắt đúng 2 lần 401 thật hôm nay 03:11 và 03:13 UTC. Trước đó tôi nói "file không tồn tại" và "chưa từng có auth failure" — **cả hai đều sai**, vì tôi suy từ `grep -c auth_expired` trên gateway log mà gateway **không hề log auth failure**. Vấn đề thật: cả 2 mẫu `lastSuccessAt: null` ⇒ `blindGapMin: null` ⇒ `summarize()` cho `{"usableSamples":0,"enoughToDecide":false}`. Nguyên nhân: `#lastSuccessAt` là Map **in-memory**, reset mỗi lần restart gateway. **Cần operator/Neon chốt phương án A/B/C ở §24.9-3** trước khi code |
| **24.3-3** | **B1: cấm gọi `/keeper/refresh` ngoài wrapper** (§22.2) — 🟢 **TEST ĐÃ CÓ (R38)** | ⚠️ Mô tả cũ ("7 entry point", "đếm phải đúng 1") **SAI với kiến trúc** — xem §24.9-4. Sự thật đo được: 7 hit trong **4 hàm** — `keeperWaitForSession()` (4 hit, retry-loop **hợp lý, phải giữ**), `requestKeeperRefresh()` (1), `requestKeeperSignIn()` (1, có preflight 409), `openAddAccountDialog()` (1). Khoá bằng `test/unit/r38-keeper-refresh-entrypoints.test.mjs` (3 test): (a) mọi call phải thuộc đúng 4 owner đó, sai ⇒ đỏ; (b) `keeperWaitForSession` phải còn là top-level function declaration + 3 wrapper phải delegate vào nó; (c) `UI_KEEPER_LOGIN_MODE`/`UI_KEEPER_CDP_MODE` chỉ được dùng trong `requestKeeperSignIn`/`requestKeeperSignInPrimary`/`requestKeeperCdp` + `openAddAccountDialog` (dùng thật 2 lần — đo, không đoán) |
| **24.3-4** | **B3: `keeper.lastError` ra `/ready`** — 🟢 **XONG (R38)** | `/ready` nay trả `keeper.lastError` dạng **projection** `{code, reason, at}`; `reason` đi qua `redactSecrets()`; `lastError` **luôn có mặt** (`null` khi sạch, không phải `undefined` — `JSON.stringify` sẽ bỏ key và monitor báo "thiếu field" thay vì "đã hết lỗi"). Khi **probe fail**, `lastError` **mô tả chính lần probe đó** — không `null` (sẽ làm mù monitor đúng lúc cần nhất) và không replay lỗi cũ (sẽ thành "error never clears"). Tự xoá: `state.succeed()` đã reset `lastError` ⇒ probe kế tiếp trả `null`, không cần TTL. Ai đọc `/ready`: `scripts/mcp-smoke.mjs` + monitor ngoài — **additive**, `ready`/`ok` giữ nguyên nghĩa. Test: `test/unit/p1-hardening.test.mjs` (2 test R38 + 1 test `redactSecrets`) |
| **24.3-5** | **Model attribution strict** | `QUICK_MODEL_MAP='{"us.anthropic.claude-opus-5-5":"quick-standard"}'` + `QUICK_MODEL_STRICT=1` + restart. Đã **fail-fast lúc boot** nếu strict mà thiếu map (R32-P1-1) |
| **24.3-6** | **Context window thật** | `quick-standard 128k / pro 256k` mới là ghi chú, **chưa đo**. Cần gửi prompt dài tăng dần |
| **24.3-7** | **Multi-account thật** | Code đã sẵn (`profiles/<acc>` riêng, `AWS_ACCOUNT_ALREADY_BOUND`). Cần 1 AWS account thứ 2 + MFA một lần |
| **24.3-8** | **Xoá `mode:'login'` + `waitForSignIn`** | Legacy để debug, gate `QUICK_KEEPER_ALLOW_CDP_LOGIN=1`. **Mốc: sau 2026-12-22** nếu không ai dùng. Test gate ở `admin-keeper-mode.test.mjs` sẽ bắt nếu ai thêm lại |

### 24.4 P3 — vận hành (không phải code)

- **Keeper vẫn không autostart**: sau reboot phải `npm start` (chạy cả gateway + keeper) hoặc
  `npm run keeper:armed`. Operator đã từ chối Scheduled Task (§14.1).
- **Log chỉ truncate lúc boot** (>5 MB): máy chạy vài tuần không restart vẫn có thể phình.
- **Docker chỉ chạy gateway** (`CMD ["node","src/server.mjs"]`), không có Chrome ⇒ không có keeper.
- **Chrome debug port 9222 cho `live:bind`**: nhớ đóng cửa sổ đó khi xong. **Điều kiện an toàn:** cổng này
  bind `127.0.0.1` và chỉ dùng cho profile riêng (`CHROME_PROFILE_IS_DAILY=1` chặn profile hằng ngày).
  Nếu bind ra địa chỉ khác `127.0.0.1` ⇒ **P0 ngay**, vì bất kỳ process/máy nào chạm được cổng đều đọc
  được toàn bộ cookie trong profile.
- **Cắt archive**: ✅ **ĐÃ LÀM 2026-12-09.** §1–§22 (nhật ký R10 → R35) đã chuyển sang
  [`HANDOFF_OLD.md`](HANDOFF_OLD.md); bản chính còn **1239 dòng**, giữ §0 + §23 + §24 + §25.
  §23 được giữ lại dù là lịch sử, vì nó là *nguyên nhân gốc* mà guard R36 / §24.9-6 / §25.3 tham chiếu.
  **Ngưỡng cắt lần sau:** khi bản chính **> 1500 dòng** ⇒ chuyển tiếp phần đã đóng sang `HANDOFF_OLD.md`
  (cộng dồn, không tạo file thứ ba). Tên `HANDOFF_ARCHIVE.md` trong các ghi chú cũ chính là file này.

### 24.5 Non-goals — đã chốt KHÔNG làm (đừng bàn lại)

Tách riêng khỏi backlog để không ai đọc thành "để đó làm sau".

| Việc | Lý do kỹ thuật (không phải "vì ai đó khuyên") |
|---|---|
| **Rotate log lúc đang chạy** | Trên Windows, `rename`/`unlink` file đang mở ⇒ `EBUSY`/`EPERM`; truncate ngang khi stream còn mở ⇒ **byte NUL ở offset cũ**. Nếu buộc phải làm: `stream.end()` → `rename` → mở stream mới **trong `tee()`** của `start-all.mjs` (nơi đang giữ file), không phải `setInterval` ở process khác. **Chỉ làm khi đo được log > 50 MB/tuần** |
| **Image/attachment upload cho live mode** | Trả `501 UPSTREAM_UPLOAD_UNSUPPORTED`. Cần capture frame có ảnh (chưa có trong HAR) và endpoint có thể đổi bất kỳ lúc nào ⇒ code sẽ gãy lặng lẽ. Chỉ làm nếu thật sự cần vision |
| **Persistence cho trang Requests** | Cố ý **không lưu prompt** (privacy ở tầng code, `sanitizeJournalEntry` whitelist). Ghi ra đĩa là phá chính tính chất đó |
| **Nonce riêng cho `mode:'login'`** | Kẻ đọc được keeper token thường đã có quyền OS để tự mở Chrome ⇒ không tương xứng threat model |
| **Docker chạy cả keeper** | Image `node:22-slim` không có Chrome; nhét Chrome vào làm phình image + không thể MFA headed |
| **Log `expires` của từng cookie thường trực** | Rác log + nguy cơ lộ metadata; 24.2-1 (DevTools 10 giây) trả lời đúng câu đó một lần là đủ |

### 24.6 Runbook — khi phiên hỏng giữa chừng

Neon yêu cầu: có sự cố thì phải biết chạy đúng chuỗi lệnh, **không làm hỏng thêm profile**.

| Triệu chứng | Chẩn đoán | Làm gì (đúng thứ tự) |
|---|---|---|
| **Guard chặn oan** (`409 KEEPER_CDP_NEEDS_GOOGLE_SESSION` dù vừa đăng nhập xong) | Cookie chưa flush WAL, hoặc Chrome chưa thoát hẳn | 1. Đóng hết cửa sổ Chrome · 2. chờ 5s · 3. bấm **Đăng nhập (Chrome)** (seed) thay vì CDP — seed không cần guard này |
| **Đăng nhập xong nhưng keeper không harvest** | Cửa sổ chưa đóng, hoặc profile còn lock | 1. Đóng cửa sổ · 2. `npm run keeper -- --status` xem `busy`/`lastError` · 3. nếu `KEEPER_PROFILE_STILL_LOCKED` ⇒ đợi 5s, bấm **Retry** (**KHÔNG** đăng nhập lại) |
| **`login_failed` / bị đá về `accounts.google.com`** | Google từ chối phiên (revoke, hoặc đang dùng CDP cho fresh login) | 1. Xác nhận `mode` là `seed` · 2. nếu đã là seed vẫn fail ⇒ **xoá profile Chrome** rồi đăng nhập lại (đóng cửa sổ là chưa đủ: SSO nằm trong profile) |
| **`KEEPER_WRONG_AWS_ACCOUNT`** | Profile đang đăng nhập AWS account khác | 1. **Xoá profile Chrome** của account đó · 2. đăng nhập lại đúng account. Vault của account kia **không** bị ảnh hưởng |
| **Keeper chết / `KEEPER_UNREACHABLE`** | Sidecar không chạy (không autostart — §24.4) | `npm run keeper:armed` (nếu báo port đã bận ⇒ có process cũ: `npm run keeper -- --status` rồi `POST /cancel`) |
| **Chrome mồ côi giữ lock profile** | Ctrl+C / kill giữa lúc chạy | `taskkill /F /T /PID <chrome pid>` (hoặc `Task Manager`), rồi `npm run keeper -- --status` để xác nhận `busy:false` |

### 24.7 Bảng chốt nhanh — buổi ngắn (~1.5 giờ, CHỈ P0 + 2 việc rẻ: `24.1-1`, `24.1-2`, `24.2-1`, `24.3-3`+`24.3-4`)

> Phạm vi rõ ràng: bảng này **không** bao gồm P1/P2/P3. Đừng hiểu là cả §24 gói trong một buổi.

| # | Việc | Công sức | Vì sao chọn |
|---|---|---|---|
| 1 | **24.1-1** `seed` ×5 profile trắng | ~40 phút (5 lần đăng nhập) | Điều kiện **duy nhất** để tuyên bố hết lỗi |
| 2 | **24.1-2** đọc log kiểm telemetry | ~2 phút | Bảo đảm lần sau không phải điều tra lại |
| 3 | **24.2-1** DevTools xem cookie `Expires` | ~1 phút | Mở khoá quyết định cho 24.2-2 và 24.3-1 |
| 4 | **24.3-2 / 24.3-3** (B1 + B3) | ~50 phút + 3 test | Đóng nguyên nhân gốc của việc bug lặp 3 lần |

> **Cập nhật R38:** dòng 3 và 4 đã xong. `24.2-1` trả lời bằng đọc DB (§24.9-1). `24.3-3` xong với
> **3 test** (file mới, +3 ⇒ 236 → 239); `24.3-4` xong với **3 test** đã nằm trong `p1-hardening.test.mjs`
> từ trước khi đợt này bắt đầu (2 R38 + 1 `redactSecrets`), nên **không** làm con số tổng tăng — đừng
> cộng 3 + 3 ra 242. Xem §24.9-4, §24.9-5, §24.10. Việc 1 và 2 **vẫn còn** (chỉ operator làm được).

Còn lại: chờ dữ liệu (TTL — §24.3-1) hoặc chờ nhu cầu thật. Non-goals: §24.5.

---

### 24.8 R37 (2026-12-08) — `npm test` bỏ sót 6 test, và một test flaky thật sự

> Bắt đầu từ một câu hỏi đơn giản: "doc ghi 223, code ghi gì?" — đúng loại lệch đã gây ra bug Google
> tái diễn 3 lần (§23.1). Kết quả: **229**, không phải 223.

**[24.8-1] `npm test` liệt kê tay ⇒ thiếu `r36-google-signin-guard.test.mjs`.**

`package.json` → `test` là danh sách **28 đường dẫn viết cứng**, và file test của chính bản vá R36
**không có trong danh sách**. Nghĩa là 6 test gate chống tái diễn bug "browser may not be secure"
**chỉ chạy khi ai đó gọi tay**. Đây đúng là kiểu hỏng mà §23.1 mô tả: bản vá có, test có, nhưng dây
không nối. Cùng họ với lỗ "entry point thứ 4" ở §20.2.

Sửa: `"test": "node --import … --test \"test/**/*.test.mjs\""` ⇒ tự gom, thêm file mới **không cần**
sửa `package.json` nữa. Đã kiểm: glob của Node 22/24 nhận đúng 29 file (28 cũ + r36).

Số liệu thật sau khi nối dây: **229/229 PASS** (lúc đó), lint **73** file (không phải 70), 5 extension PASS. Sau R37 (§24.8-3, §24.8-5) thành **233/233**.

**[24.8-2] `oauth-loopback`: test "duplicate callback gets 410" flaky 17/20 → 0/40.**

Đây **không** phải flaky do máy chậm — là **race có thật trong test**, và nó che mất một hành vi thật:

```
1. first  = fetch(callback)          // KHÔNG await (cố ý)
2. await setTimeout(10)              // "chờ" lượt đầu còn in-flight — nhưng 10ms không bảo đảm gì
3. duplicate = await fetch(callback) // kỳ vọng 410
```

Trong `startLoopbackLogin`, sau khi `finish()` chạy thì `closeServerOnce()` gọi `server.closeAllConnections()`
**ngay** (chủ đích: không để socket treo). Nếu lượt trao đổi token xong **trước** khi `duplicate` tới
nơi, kết nối bị chặt ⇒ `fetch failed / ECONNRESET` thay vì `410`. Comment cũ ghi *"Slow token endpoint
keeps the first attempt in flight"* nhưng **fake provider không hề slow** (`tokenExchangeDelayMs` không
tồn tại) ⇒ kỳ vọng 410 chỉ đúng khi event loop tình cờ xếp lịch thuận. Trên Windows tỉ lệ hỏng ~85%.

Sửa (2 tầng, cả hai đều là "làm đúng điều comment đã hứa"):

1. `startFakeProvider({ tokenExchangeDelayMs = 0 })` — delay thật ở `/token`, để lượt đầu **thật sự**
   in-flight trong lúc lượt hai tới.
2. Bỏ `setTimeout(10)` mù, thay bằng **chờ đúng biến cố**: poll `seen.tokenCalls > 0`. `/token` chỉ được
   gọi **sau** `callbackConsumed = true`, nên khi nó đã bị hit thì lượt hai **chắc chắn** là replay ⇒ 410.
3. Thêm `assert.equal(seen.tokenCalls, 1, …)` — trước đây test **không hề** chứng minh "no second
   exchange" dù tên nói vậy; giờ nó chứng minh.

Đo lại: **0 lỗi / 40 lần** chạy riêng file, **0 lỗi / 15 lần** chạy cả suite (trước sửa: 1/6 → 1/8 → 1/20).

> Không sửa `closeServerOnce()`: đóng ngay là **đúng** cho production (không rò socket). Sai ở test,
> không sai ở code. Đây là ví dụ cho §23.4-1: *phải kiểm chứng bằng thứ thật, không chỉ bằng test* —
> và ngược lại, một test flaky cũng là "phép đo sai" cần ghi lại chứ không phải xoá.

**Còn nghi vấn (chưa xác định, ~1/20 lần):** một lần chạy cả suite báo 2 test `R26`
(`test/contract/keeper-gateway.test.mjs`) fail, nhưng chạy riêng file đó **0/10**. Cả hai test `R26` dùng
`startGateway()` nhiều lần trong cùng một test + `mkdtemp` + fake HTTP server. Giả thuyết: chồng lấn
sang cổng/temp dir khi nhiều test song song. **Chưa sửa** — cần bắt được log (`/tmp/full-fail.log`)
một lần nữa trước khi đụng vào, vì sửa mò sẽ tạo ra đúng loại "sửa ở một chỗ" của §23.1.

> 🟢 **ĐÃ BẮT ĐƯỢC LOG (R43, 2026-12-10)** — xem §30.8. Không còn là "nghi vấn": 1/6 lần chạy cả suite,
> **4** test đỏ (không phải 2), tất cả `fetch failed` / `connect ETIMEDOUT 127.0.0.1:<port>`. Port do
> `listen(0)` cấp nên **không** phải dải bị Windows loại trừ (`netsh … excludedportrange` chỉ có 8733).

**[24.8-3] R37 — vá telemetry `keeper.session_imported` (theo yêu cầu của Neon, làm trước P0).**

Vì sao làm việc này trước cả buổi `seed ×5`: chạy 4 vòng `seed` nữa trong khi dòng log nghiệm thu còn
**thiếu `hasWsUrl`** thì sinh ra 4 bằng chứng không khớp chính §24.1-2 ⇒ lúc nghiệm thu phải tự phá luật
châm chước hoặc bắt operator chạy lại. Neon: *"đợi 10 phút vá đúng log rồi hẵng thả P0"*.

| Trước | Sau |
|---|---|
| `{accountId, cookies}` — **không** có `hasWsUrl` dù §24.1-2 đòi nó | `{accountId, cookies, hasWsUrl, mode, profileState, seedProfileState}` |
| `profileState` chỉ có ở `keeper.launch` ⇒ phải ghép timestamp bằng tay | lấy từ **cùng** `launchFingerprint` của lượt đó ⇒ đếm bằng 1 grep |
| không phân biệt được "profile trắng" với "profile dùng lại" trên dòng nghiệm thu | `fresh` / `reused` / `unknown` (3 giá trị **khác nghĩa**, không gộp) |

`keeper.launch` **không bị sửa** (Neon: đã khớp spec). Bằng chứng sinh từ luồng thật (keeper server qua
HTTP `/refresh`, `defaultLog`):

```
{"at":"…","level":"info","message":"keeper.session_imported","accountId":"acc_r37_smoke",
 "cookies":3,"hasWsUrl":true,"mode":"harvest","profileState":"fresh","seedProfileState":null}
```

Test khoá payload: `test/contract/keeper-gateway.test.mjs` → *"R37: keeper.session_imported carries
hasWsUrl + profileState"* — assert `hasWsUrl === true` **và** `typeof === 'boolean'`, `profileState`
`fresh` rồi `reused` trên cùng một profile, `seedProfileState === null` cho lượt không chạy `seed`, và
`keeper.launch` giữ nguyên hình dạng. → **230/230 PASS**, lint 73 file, 5 extension.

**Ghi nhận từ Neon cho lượt sau (đã chốt, đừng bàn lại):** khi làm 24.3-2 thì
`noteTurnSucceeded` **chỉ giữ in-memory** (tuyệt đối không disk write per-request) và **loại cứng**
mọi mẫu `lastSuccessAt == null` khỏi tập usable.

---

#### ⚠️ [ĐÍNH CHÍNH R37] Ba khẳng định tôi đưa cho Neon là SAI — và cách phát hiện

Tôi đã báo Neon rằng "có 3 mắt xích đứt" trong TTL journal. **Hai trong ba sai, cái thứ ba chỉ đúng một
nửa.** Đây là ví dụ sống của đúng căn bệnh mà §23.1 mô tả, nên giữ nguyên tại chỗ:

| # | Tôi đã khẳng định | Sự thật (đã kiểm) | Tôi sai vì |
|---|---|---|---|
| 1 | `noteTurnSucceeded()` **không có caller nào** trong repo | **SAI.** Có caller: `src/quick-provider.mjs:518`, đặt đúng sau commit boundary, trong nhánh chỉ chạy khi stream có `done` | Tôi grep `markSuccess\|noteSuccess` — **sai tên hàm**, rồi đọc "0 kết quả" thành "không có caller". Tệ hơn: tôi **viết vào doc** như một phát hiện |
| 2 | `#recordTtlSample` chỉ gọi ở 1 nhánh (`abort`) nên nhánh reactive-refresh-thất-bại không ghi gì | **SAI.** Refresh thất bại trong `pool.mjs` khiến `planRetry` trả `abort` cho lượt kế, nên vẫn vào đúng nhánh đó | Suy luận từ tên nhánh thay vì đọc `planRetry` |
| 3 | `firstAuthErrorAt` rơi về `at` ⇒ `blindGapMin = 0` ⇒ mẫu rác **lọt** filter `<= 15`, bật `enoughToDecide` bằng dữ liệu giả | **SAI ở phần nguy hiểm.** Chạy thật: `lastSuccessAt=null` ⇒ `blindGapMin = null` (không phải 0), và `summarize()` lọc `typeof === 'number'` ⇒ 11 mẫu rác cho `usableSamples: 0`, `enoughToDecide: false`. Ngoài ra `markReauthRequired` được `await` **trước** khi đọc, nên `firstAuthErrorAt` đã có mặt — `blindGapMin` là khoảng thật | Tôi đọc `minutes()` thấy `null` trả về mà không kiểm `summarize()` lọc kiểu gì |

**Cách kiểm (để lần sau làm đúng ngay):** chạy code thật, đừng đọc code rồi suy ra.

```js
// (3) — 11 mẫu KHÔNG đo được phải KHÔNG bật được công tắc
const j = createTtlJournal({ dataDir: null, now: () => clock });
for (let i = 0; i < 11; i++) await j.recordAuthFailure({ accountId: `a${i}`, cookieHarvestedAt: clock - 3600_000, lastSuccessAt: null });
(await j.summarize()).enoughToDecide;   // => false  (KHÔNG phải true)
```

**Bài học (khớp §23.4-1, và lần này là tôi tự phạm):** "phải kiểm chứng bằng thứ thật, không chỉ bằng
test" áp dụng **cả cho việc đọc code**. Ba khẳng định trên đều nghe rất hợp lý, và cả ba đều sai —
vì tôi kiểm bằng *đọc* chứ không bằng *chạy*. Bài học thứ hai: **grep sai tên hàm cho ra "không có
caller"**, mà "không có caller" lại là kết luận nghe rất thuyết phục.

Việc đúng đã làm thay vì "sửa" theo chẩn đoán sai:

1. **Không đụng `noteTurnSucceeded`** — nó đã đúng chỗ.
2. **Không sửa `summarize()`** — nó đã đúng.
3. Thêm `test/unit/ttl-journal-wiring.test.mjs` (**3 test**) — thứ duy nhất thật sự thiếu: **chưa có
   test nào nối `QuickProvider` với `ttlJournal`**. Đó mới là lý do không ai phân biệt được "wiring
   hỏng" với "chưa từng xảy ra".
4. Kết luận đúng về 0 mẫu: **điều kiện đo chưa bao giờ xảy ra** (0 dòng `auth_expired` trong gateway
   log, cả 2 account `signed_in`), không phải code hỏng.

**[24.8-4] Rà lại log thật của máy này — vẫn 1/5, không phải 3/5.**

Dễ đọc sai: `grep -c session_imported` thấy 4 lần. Nhưng sau R36 chỉ có **2**, và **cả hai đều
`profileState=reused`** ⇒ theo bảng §24.1-1, **không vòng nào được tính**:

| Thời điểm | Account | cookies | profileState | Tính? |
|---|---|---|---|---|
| 2026-12-07T17:36 | acc_28bb7386cd64 | 8 | *(chưa có telemetry)* | không |
| 2026-12-07T17:41 | acc_28bb7386cd64 | 8 | *(chưa có telemetry)* | không |
| 2026-12-08T03:12 | acc_28bb7386cd64 | 9 | **reused** | **không** (bảng §24.1-1) |
| 2026-12-08T03:14 | acc_1094cfbec688 | 9 | **reused** | không |

`keeper.launch` mode `seed`: **7** lần, nhưng chỉ **1** có `fingerprint` (do R36 mới thêm) và lần đó
`profileState=fresh`, `googleSession.hasSession=false` — đúng ca "profile trắng". ⇒ **P0 vẫn 0/5 sạch**
(con số "1/5" cũ trong §24.1-1 còn lạc quan). Harvest lỗi: `SESSION_COOKIE_MISSING` ×16,
`AWS_SIGNIN_REDIRECT` ×4.

**[24.8-5] R37 — test end-to-end cho TTL journal (`test/unit/ttl-journal-wiring.test.mjs`, 3 test).**

Đây là thứ **thật sự** thiếu, và nó chỉ lộ ra sau khi tôi chẩn đoán sai 3 lần (xem đính chính ở trên):
grep toàn repo, **không có test nào** khởi tạo `QuickProvider` cùng `ttlJournal`. Nên "0 mẫu" không
phân biệt được với "wiring đứt" — và tôi đã chọn niềm tin sai.

| Test | Bảo vệ điều gì |
|---|---|
| turn OK → `lastSuccessAt` được đặt; **không** ghi dòng nào | lower bound của TTL tồn tại; journal không bị bẩn bởi turn thành công |
| session chết → **đúng 1** dòng, `blindGapMin`/`ttlLowerMin` là **số**, `ttlUpperMin >= ttlLowerMin` | mẫu **đo được**, không phải `null`; và test khẳng định file **không** chứa cookie |
| WAF 403 → **0** dòng | WAF không phải session chết; ghi vào là làm nhiễu bằng chứng TTL |
| stream bị cắt trước commit → `lastSuccessAt === null` | turn không có output **không** được tính là success (nếu không, TTL sẽ bị thổi dài) |

Lưu ý trung thực: `ttlUpperMin > ttlLowerMin` **không** assert được ở đây vì 2 lượt cách nhau vài ms nên
cả hai làm tròn về cùng 0.1 phút. Phép **toán** khoảng đã được kiểm tất định bằng clock tiêm vào ở
`test/unit/p1-hardening.test.mjs`; test này chỉ chứng minh **wiring**. Ghi rõ để lần sau không ai "sửa"
assert thành `>` rồi tự tạo flaky.

Kết quả: **233/233 PASS**, lint 73 file, 5 extension. **Không** sửa dòng code nào trong `src/` ở mục này
— đúng như đính chính: code vốn đã đúng.

---

### 24.9 TRẠNG THÁI §24 SAU R37/R38 (2026-12-08, đã kiểm chứng bằng máy thật)

> Mọi dòng dưới đây đều có **lệnh kiểm lại** — đừng tin phần "kết luận", hãy chạy lệnh.
> Đọc kèm §24.8 (R37) nếu cần biết *vì sao* mục nào bị đính chính 2 lần.

#### Bảng chốt

| Mục | Trạng thái | Việc tiếp theo | Ai làm |
|---|---|---|---|
| **24.1-1** `seed ×5` profile trắng | 🔴 **0/5 sạch** (đã đính chính 2 lần) | chạy 5 vòng trên profile trắng mới | operator |
| **24.1-2** telemetry đủ dùng | 🟢 **XONG** (R37: `hasWsUrl` + `profileState` đã xuống log) | — | — |
| **24.2-1** cookie Expires | 🟢 **XONG — trả lời bằng ground truth** (§24.9-1) | — | — |
| **24.2-2** `expires_utc=0` coi là alive | 🟢 **KHÔNG CẦN SIẾT** (24.2-1 cho thấy auth cookie là persistent) | chỉ siết nếu 24.2-3 tái diễn | — |
| **24.2-3** Google revoke server-side | 🟡 chưa gặp; runbook có ở §24.6 | — | — |
| **24.2-4** cookie chưa flush WAL | 🟡 chưa gặp; runbook §24.6 | — | — |
| **24.3-1** proactive refresh T-10' | ⛔ **BỊ CHẶN** — xem 24.3-2 (lý do mới, không phải "0 mẫu") | chờ ≥10 mẫu usable | — |
| **24.3-2** thu thập mẫu TTL | 🟡 **Cơ chế CHẠY. 2 mẫu. 0 usable** — đính chính lần 2 (§24.9-2) | xem §24.9-3 (in-memory reset) | cần quyết định |
| **24.3-3** B1 cấm `/keeper/refresh` ngoài wrapper | 🟢 **XONG (R38)** — 3 test khoá 4 owner (§24.9-4) | — | — |
| **24.3-4** B3 `lastError` ra `/ready` | 🟢 **XONG (R38)** — `{code,reason,at}` + redact, probe-fail tự mô tả (§24.9-5) | — | — |
| **24.3-5** model attribution strict | ⚪ chưa làm, rẻ | `QUICK_MODEL_MAP` + `STRICT=1` + restart | operator |
| **24.3-6** context window thật | ⚪ chưa đo | gửi prompt dài tăng dần | operator |
| **24.3-7** multi-account thật | ⚪ cần AWS account thứ 2 | — | operator |
| **24.3-8** xoá `mode:'login'` | ⚪ mốc **sau 2026-12-22** | — | sau |
| **R26 flaky** | 🟡 **không tái hiện**: 0/6 lần chạy lại hôm nay | chỉ điều tra khi bắt được log fail | dev |
| ~~`__Host-GAPS` không được tính là Google session~~ | ⚪ **ĐÃ ĐÍNH CHÍNH (R38): KHÔNG phải lỗ** — guard trả `false` là ĐÚNG. Lỗ thật là thiếu **họ `LSID`**, đã thêm (§24.9-6) | — | — |

---

**[24.9-1] 24.2-1 — ĐÁP ÁN: `aws-ds-access-token` là persistent, TTL ~4 giờ.**

Không cần DevTools: Chrome lưu cookie trong `.../<profile>/Default/Network/Cookies`, đọc được read-only.
Đọc cả 3 profile (ẩn danh, chỉ `name`/`expires_utc`):

| Cookie | Loại | Hạn | Ghi chú |
|---|---|---|---|
| **`aws-ds-access-token`** | **persistent** | **+4 giờ** kể từ lúc harvest | ⚠️ **đây là ngưỡng thật của phiên AWS** — ⚠️ **SAI SỐ ĐO, xem đính chính ngay dưới** |
| `aws-directoryUserInfo` | persistent | +30 ngày | |
| `cwr_u` | persistent | +30 ngày | |
| `qs-nonce` | persistent | +1 giờ | |
| `JSESSIONID` | **session-only** (`expires_utc=0`) | hết khi đóng Chrome | |
| Google `SID`/`HSID`/`SSID`/`APISID`/`SAPISID`/`__Secure-*PSID` | persistent | ~2 năm | |
| `__Host-GAPS` | persistent | ~2 năm | ⚠️ **device-recognition, KHÔNG phải auth** — xem §24.9-6 (đính chính R38) |


> ⚠️ **[ĐÍNH CHÍNH R40 (2026-12-09) — §25.4 việc #4] `+4 giờ` là SAI. TTL thật = 12.0h.**
>
> Số "+4 giờ" ở trên là *thời gian còn lại* của một cookie **đã rotate được ~8 giờ**, không phải TTL.
> Đo trên 4 profile (đọc `expires_utc` **và** `creation_utc`, read-only):
> ```
> aws-ds-access-token  created 2026-12-08T03:14:59Z → expires 2026-12-08T15:14:58Z   TTL = 12.0h  (×2 profile)
> qs-nonce  TTL 30 phút      cwr_s  TTL 30 phút      ← đây là cái bẫy "min toàn bộ cookie"
> ```
> Hệ quả: (a) §24.2-2 ("KHÔNG CẦN SIẾT") **càng được củng cố** — 12h dài gấp 3 lần 4h;
> (b) mọi thiết kế refresh phải lấy hạn của **riêng** `aws-ds-access-token`, lấy `min` ⇒ storm mỗi 30
> phút. Code: `sessionCookieExpiresAt` (`scripts/lib/cdp-cookies.mjs`) +
> `resolveSessionExpiresAt`/`parseSessionCookieExpiry` (`src/quick-wire/session-capture.mjs`) — xem §26.3.

**Hệ quả 1 (quan trọng nhất):** §12.26 hỏi "cookie sống ngắn?" — trả lời: **`aws-ds-access-token` sống
~4 giờ** (⚠️ đính chính R40 ở trên: **12.0h**), ngắn hơn nhiều so với 30 ngày của các cookie khác. Nên "phiên hết hạn" hầu như luôn là cookie
này, không phải Google SSO.

**Hệ quả 2:** 24.2-2 (`expires_utc=0` coi là alive) **không cần siết** — auth cookie quan trọng nhất là
persistent, và `JSESSIONID` (session-only) không phải thứ guard dùng để quyết định.

```powershell
# kiểm lại bất cứ lúc nào (read-only, không in giá trị cookie):
node --input-type=module -e "import {DatabaseSync} from 'node:sqlite';const db=new DatabaseSync(process.env.LOCALAPPDATA+'/quick-app2api/profiles/acc_1094cfbec688/Default/Network/Cookies',{readOnly:true});console.table(db.prepare(\"select name,cast(expires_utc as text) exp from cookies where name in ('aws-ds-access-token','JSESSIONID')\").all())"
```
> Phải `cast(... as text)`: `expires_utc` vượt `MAX_SAFE_INTEGER` ⇒ `node:sqlite` ném lỗi (đúng bug R36 §23.4-1).

---

**[24.9-2] 24.3-2 — ĐÍNH CHÍNH LẦN 2: file CÓ tồn tại, 2 mẫu, nhưng 0 usable.**

Tôi đã nói "file không tồn tại ⇒ 0 mẫu" (§24.8-3) rồi "điều kiện đo chưa bao giờ xảy ra". **Cả hai đều sai.**

```
$ cat ~/.quick-app2api/ttl-events.jsonl
{"event":"auth_failure","atIso":"2026-12-08T03:11:28.955Z","accountId":"acc_28bb7386cd64",
 "phase":"http","errorStatus":"401","cookieHarvestedAt":1796665301496,
 "lastSuccessAt":null,"firstAuthErrorAt":1796699488933,
 "ttlLowerMin":null,"ttlUpperMin":569.8,"blindGapMin":null}
{"event":"auth_failure","atIso":"2026-12-08T03:13:02.069Z","accountId":"acc_1094cfbec688",
 "phase":"http","errorStatus":"401","cookieHarvestedAt":1796630561322,
 "lastSuccessAt":null,"firstAuthErrorAt":1796699582050,
 "ttlLowerMin":null,"ttlUpperMin":1150.3,"blindGapMin":null}
```

⇒ Cơ chế **có chạy** (đã bắt đúng 2 lần 401 thật hôm nay). Vấn đề là **`lastSuccessAt: null` ở cả hai**
⇒ không có lower bound ⇒ `blindGapMin: null` ⇒ `summarize()` lọc đúng và cho:

```json
{"samples":2,"usableSamples":0,"excludedByGap":2,"enoughToDecide":false}
```

**Vì sao tôi sai lần 2:** tôi kết luận "chưa từng có auth failure" từ
`grep -c auth_expired ~/.quick-app2api/gateway.stdout.log` → `0`. Nhưng **gateway không hề log auth
failure** — log đó chỉ có 48 dòng, toàn dòng khởi động. Vắng mặt trong log **không** phải vắng mặt của
sự kiện, khi không có gì ghi nó. `ttl-events.jsonl` chính là bằng chứng ngược lại.

---

**[24.9-3] Vì sao `lastSuccessAt` luôn null — và đây là điều cần quyết định (chưa phải bug).**

`#lastSuccessAt` là **`Map` in-memory trên `QuickProvider`** (`src/quick-provider.mjs:61`), cố ý không
persist — vì "ghi vault mỗi request" là regression Neon P1-3 từng cảnh báo. Hệ quả:

> Mỗi lần **restart gateway**, lower bound bị xoá. Nếu gateway restart (hoặc chưa có turn thành công nào
> trong process hiện tại) trước khi session chết ⇒ `lastSuccessAt = null` ⇒ mẫu **vĩnh viễn không dùng được**.

Hai mẫu hôm nay đều null vì lần restart gần nhất sớm hơn 03:11 và không có turn thành công nào sau đó.

**Đây là quyết định thiết kế, không phải lỗi** — nhưng phải chọn:

| Phương án | Được | Mất |
|---|---|---|
| **A. Giữ nguyên** | không disk write per request (Neon P1-3 sạch) | `enoughToDecide` có thể **không bao giờ** thành true trên máy hay restart ⇒ 24.3-1 kẹt vĩnh viễn |
| **B. Persist `lastSuccessAt` theo account vào vault, ghi tối đa 1 lần/phút/account** | sống qua restart; vẫn không phải per-request | thêm 1 đường ghi vào vault (đúng thứ Neon cảnh báo) |
| **C. Ghi `lastSuccessAt` vào journal như một event riêng (`turn_ok`, coalesced)** | tách khỏi vault; append-only; `summarize()` tự ghép | phức tạp hơn; file to hơn |

**Khuyến nghị (chưa làm, cần Neon chốt):** **C** — vì `ttl-journal.mjs` đã là append-only, coalescing
30s/account là đủ, và nó **không** đụng vault (giữ đúng ranh giới Neon đặt). Nhưng **đừng làm trước khi
có ≥1 ca auth failure thật để so** — nếu không sẽ lại sửa mò.

---

**[24.9-4] 24.3-3 (B1) — mô tả trong doc SAI: không phải "7 entry point".**

```
$ grep -c "keeper/refresh" src/admin-v2/app.js   →  7
```
Nhưng 7 dòng đó nằm trong **4 hàm**, và kiến trúc thật đã có wrapper:

| Hàm | Số hit | Vai trò |
|---|---|---|
| `keeperWaitForSession()` | **4** (dòng 1425/1449/1471/1508) | vòng chờ + retry, dùng chung cho mọi nút |
| `requestKeeperRefresh()` | 1 (1576) | wrapper cho nút "Refresh with Chrome" |
| `requestKeeperSignIn()` | 1 (1633) | wrapper cho "Đăng nhập (Chrome)" — **có preflight guard 409** |
| `openAddAccountDialog()` | 1 (2177) | tạo account mới → gọi `keeperWaitForSession` |

⇒ Mục tiêu "đếm phải đúng 1" **không đúng với kiến trúc hiện tại**: 4 hit trong `keeperWaitForSession`
là retry-loop hợp lý. Test hiện có (`admin-keeper-mode.test.mjs`) chỉ kiểm `mode:` literal.

**Việc đúng nên làm:** assert rằng **mọi `fetch('/admin/api/keeper/refresh')` đều nằm trong
`keeperWaitForSession`** (1 hàm duy nhất), và `UI_KEEPER_LOGIN_MODE`/`UI_KEEPER_CDP_MODE` chỉ xuất hiện
trong 2 wrapper. Như vậy entry point mới thêm sẽ bị chặn, mà không phá retry-loop.

> ⚠️ **[ĐÍNH CHÍNH R38]** Câu trên vẫn **lệch một chỗ**, và chỗ đó là chỗ dễ lặp lại nhất: "mọi call đều
> nằm trong `keeperWaitForSession`" **không đúng** — đo lại thì **3 trong 7 hit nằm NGOÀI** hàm này:
> `requestKeeperRefresh()` (dòng **1576**), `requestKeeperSignIn()` (**1633**), `openAddAccountDialog()` (**2177**). Ba
> chỗ đó là **điểm KHỞI ĐỘNG** một lượt (POST rồi mới vào waiter), nên chúng không thể nằm trong waiter.
> Tiêu chí đúng, và là thứ test R38 thật sự assert:
>
> 1. **owner của mọi hit phải thuộc đúng 4 hàm** trên, waiter giữ **4** hit (retry), 3 wrapper mỗi cái
>    **1** hit. Thêm entry point thứ 4, hoặc mất một hit retry ⇒ test đỏ ngay.
> 2. `keeperWaitForSession` phải **còn tồn tại như top-level function declaration** và **còn** `retry:
>    async () =>`; cả 3 wrapper phải **delegate** `keeperWaitForSession(`.
>
> Hai assertion tách rời là cố ý: assertion (1) là "hành vi hiện tại", nếu ai đổi cách gọi (hoist URL,
> template literal, wrapper gọi wrapper) thì nó có thể **im lặng**; assertion (2) mới là thứ giữ test
> không trở thành no-op. Ràng buộc kỹ thuật (đã ghi trong comment của test): repo **không có AST tooling**,
> nên đây là phân tích **text**; cách đó có false-positive (brace trong string/template literal — đo được
> **446** dấu ngoặc nằm trong template literal của `app.js`) và false-negative (URL tách/ghép, wrapper mới
> gọi wrapper cũ). Đừng đọc "xanh" thành "không thể sai".

**Trạng thái: 🟢 XONG (R38).** `test/unit/r38-keeper-refresh-entrypoints.test.mjs`, **3 test**, đã kiểm
bằng cách cố tình phá `app.js` 4 kiểu (thêm wrapper thứ 4 / hoist URL ra constant / tách literal /
bỏ 1 retry) — cả 4 đều làm test **đỏ**, rồi `app.js` được trả lại nguyên MD5 `f057de68…`.

---

**[24.9-5] 24.3-4 (B3) — ĐÃ SỬA (R38). Trước khi sửa: xác nhận thiếu thật.**

```json
// GET /ready  (nguồn: src/server.mjs:371-385, TRƯỚC R38)
"keeper": { "configured": true, "reachable": true, "authOk": true }
```
Không có `lastError`, dù `src/keeper/state.mjs:126` **có** trả `lastError` trong `/status`.

**Yêu cầu bắt buộc khi làm** (Neon R35): field **phải tự xoá khi harvest thành công lại** — nếu không
nó báo lỗi cũ vĩnh viễn và trở thành nhiễu. Và phải là **additive** (`ready`/`ok` giữ nguyên nghĩa).
Ai đọc `/ready` hiện tại: `scripts/mcp-smoke.mjs` + monitor ngoài.

**Đã làm (R38)** — hình dạng hiện tại, đo bằng test chứ không bằng đọc code:

```json
// sau R38, mọi nhánh đều có `lastError` (null hoặc object — KHÔNG BAO GIỜ undefined)
"keeper": { "configured": true, "reachable": true, "authOk": true,
            "lastError": { "code": "KEEPER_SIGNED_OUT", "reason": "AWS_SIGNIN_REDIRECT", "at": 1700000000000 } }
```

| Quyết định | Vì sao (không phải sở thích) |
|---|---|
| **projection** `{code, reason, at}`, không passthrough | `/ready` là endpoint **không cần auth**; chỉ 3 field trả lời được "lượt trước fail không, vì sao". `deepEqual` trong test khoá **toàn bộ** object để một key mới (stack, path, cookie) không lọt vào mà không ai thấy |
| `reason` qua `redactSecrets()` | hôm nay `reason` là enum của `harvest.mjs`, nhưng một enum mai kia nội suy URL là đủ để lộ `mbtc`/cookie trên đúng cái endpoint không ai xác thực |
| `null` chứ không `undefined` khi sạch | `JSON.stringify` **bỏ** key `undefined` ⇒ monitor thấy "thiếu field" và alert, thay vì "lỗi đã hết" |
| probe fail ⇒ `lastError` **mô tả chính lần probe đó** | hai câu trả lời sai đều đã cân: `null` ⇒ **mù** đúng lúc sidecar chết; replay lỗi harvest cũ ⇒ **"error never clears"**, đúng cái bẫy §24.3-4 nêu tên |
| tự xoá, không TTL | `state.succeed()` đã reset `lastError` ⇒ probe kế tiếp tự trả `null`. Thêm TTL là thêm một chốt sai được |

Test: `test/unit/p1-hardening.test.mjs` → *"R38: `/ready` publishes the keeper lastError, redacted, and
clears it once the keeper recovers"*, *"R38: an unreachable keeper publishes the PROBE failure, never a
stale harvest failure"*, *"R38: `redactSecrets` covers the three shapes an `mbtc` token reaches a log in"*.

---

**[24.9-6] 🔴 LỖ THẬT MỚI: `__Host-GAPS` không được tính là Google session ⇒ guard R36 từ chối oan.**

> ⚠️ **[ĐÍNH CHÍNH R38] — KẾT LUẬN DƯỚI ĐÂY SAI.** `__Host-GAPS` **không** phải cookie auth, guard trả
> `false` cho `acc_3c6a58d19cc2` là **đúng**, và cách sửa đề xuất ở đây (thêm tên đó vào danh sách) sẽ
> **phá** guard. Lỗ thật là **thiếu họ `LSID`**. Đọc khối **"ĐÍNH CHÍNH R38"** ở **cuối mục này** trước
> khi dùng bất cứ điều gì bên dưới. Bản gốc giữ nguyên theo quy ước §0.

`GOOGLE_AUTH_COOKIE_NAMES` (`src/keeper/google-session.mjs:34`) có 9 tên nhưng **không có `__Host-GAPS`**
— trong khi Google dùng `__Host-GAPS` làm cookie auth (nó xuất hiện ở cả 2 profile, hạn ~2 năm).

Đo trên **DB thật**, hôm nay:

| Profile | Có `__Host-GAPS`? | `detectGoogleSession` | Kết quả |
|---|---|---|---|
| `acc_28bb7386cd64` | có **+ `SID`, `HSID`, `SSID`, `APISID`, `SAPISID`, `__Secure-*PSID`** | `hasGoogleSession: true`, `reason: "OK"`, 9 names | ✅ đúng |
| `acc_3c6a58d19cc2` | có `__Host-GAPS` (hạn 2028) | **`hasGoogleSession: false`**, `reason: "NO_GOOGLE_AUTH_COOKIE"`, `names: []` | ❌ **SAI** |
| `acc_1094cfbec688` | không có | `hasGoogleSession: false` | ✅ đúng |

⇒ Với profile chỉ có `__Host-GAPS`, guard R36 trả **`409 KEEPER_CDP_NEEDS_GOOGLE_SESSION`** dù profile
**đã** có Google session. Đây đúng loại lỗi đã làm bug Google tái diễn 3 lần: guard **fail-closed sai
chiều** ⇒ operator bị chặn oan và sẽ đi tìm nguyên nhân ở chỗ khác.

Chưa sửa vì: cần xác nhận `__Host-GAPS` một mình **đủ** để coi là "đã đăng nhập Google" hay không (nó là
cookie reauth gần đây, có thể tồn tại mà không có phiên dùng được). **Cách kiểm rẻ:** trên profile chỉ có
`__Host-GAPS`, mở Chrome bằng `cdp-clean` — nếu vào được `quick.aws.com` không phải login lại thì
`__Host-GAPS` đủ, và phải thêm vào danh sách + test.

```powershell
node --input-type=module -e "import {detectGoogleSession} from 'file:///D:/1_Project/gemini-app2api/quick-app2api/src/keeper/google-session.mjs';console.log(detectGoogleSession(process.env.LOCALAPPDATA+'/quick-app2api/profiles/acc_3c6a58d19cc2'))"
```

---

> ### ⚠️ [ĐÍNH CHÍNH R38] `__Host-GAPS` **KHÔNG** phải lỗ. Kết luận ở trên SAI ở cả 3 vế.
>
> Phần trên (bản gốc, giữ nguyên theo quy ước §0) nói: `__Host-GAPS` là cookie auth, guard trả `false`
> cho `acc_3c6a58d19cc2` là **sai**, và cách sửa là **thêm `__Host-GAPS` vào danh sách**. Cả ba đều
> không đúng. Đo lại **hôm nay** trên đúng 3 profile đó (lệnh ở cuối mục):
>
> | Profile | Cookie Google có thật (đọc từ `.../Default/Network/Cookies`) | `detectGoogleSession` | Đúng/Sai |
> |---|---|---|---|
> | `acc_1094cfbec688` | **không có cookie `google.com` nào** (0 dòng) | `false`, `NO_GOOGLE_AUTH_COOKIE` | ✅ đúng |
> | `acc_28bb7386cd64` | `.google.com`: `SID`/`HSID`/`SSID`/`APISID`/`SAPISID`/`__Secure-*PSID`; `accounts.google.com`: **`LSID`/`__Host-1PLSID`/`__Host-3PLSID`**; + `visited: ACCOUNT_CHOOSER, NID, OTZ, __Host-GAPS, __Host-GAPSTS` | `true`, `OK`, **12** auth names | ✅ đúng |
> | `acc_3c6a58d19cc2` | **chỉ** `NID` + `OTZ` + `__Host-GAPS` — **không một** cookie `SID`/`LSID` nào | `false`, `NO_GOOGLE_AUTH_COOKIE`, `visited: NID, OTZ, __Host-GAPS` | ✅ **đúng** |
>
> **Vì sao `__Host-GAPS` không phải bằng chứng đăng nhập** (tài liệu Google + đo được, khớp nhau):
> nó là **device-recognition** cookie — để Google nhớ "trình duyệt quen" (giảm prompt thiết bị mới, tin
> 2SV). Nó **tồn tại qua cả sign-out**, và được **ghi chỉ bằng việc ghé thăm** trang đăng nhập (`OTZ` đi
> kèm cũng là cookie "đã ghé", không phải "đã đăng nhập"). Auth thật là `SID`/`__Secure-*` (host
> `.google.com`) và **họ `LSID`** (host `accounts.google.com` — SSO host mà Quick thật sự tiêu thụ).
> `acc_3c6a58d19cc2` có `__Host-GAPS` hạn **2028** mà **không** có `SID`/`LSID`: đúng nghĩa "đã mở trang
> đăng nhập rồi bỏ đi". Thêm `__Host-GAPS` vào danh sách sẽ làm guard **cho qua đúng ca nó sinh ra để
> chặn** — biến guard thành lời nói dối, rồi bug Google quay lại lần thứ tư.
>
> **Lỗ THẬT thì có, nhưng ở chỗ khác: thiếu họ `LSID`.** Trước R38 danh sách có **9** tên, toàn bộ ở
> `.google.com`. Một profile đăng nhập **chỉ qua SSO host** (`LSID` + `__Host-*PLSID`, không có `SID`)
> bị coi là "chưa đăng nhập" ⇒ `cdp-clean` trả **409 `KEEPER_CDP_NEEDS_GOOGLE_SESSION`** oan. Đã sửa:
> `GOOGLE_AUTH_COOKIE_NAMES` nay **12** tên (`LSID`, `__Host-1PLSID`, `__Host-3PLSID` được thêm), và
> `GOOGLE_NON_AUTH_COOKIE_NAMES` (evidence-only, chỉ vào `visited`) **5** tên gồm `__Host-GAPS`,
> `__Host-GAPSTS`, `OTZ`, `NID`, `ACCOUNT_CHOOSER`. Test khoá cả hai chiều:
> `test/unit/r36-google-signin-guard.test.mjs` (6 test) — có ca "SSO-only ⇒ `true`" **và** ca "đúng bộ
> cookie của `acc_3c6a58d19cc2` ⇒ `false`".
>
> **Bài học (đắt hơn bản thân lỗi):** bản gốc kết luận "guard sai" từ một **tên cookie đơn lẻ** mà
> không đọc **host** đi kèm, rồi đề xuất sửa guard theo tên đó. Cùng một file `Cookies`: `__Host-GAPS`
> nằm ở `accounts.google.com` trong **cả** profile đã đăng nhập và profile chưa, nên nó **không phân
> biệt được gì** — đúng loại "phép đo không phân biệt được hai giả thuyết" đã gây ra 3 vòng lỗi Google
> (§23.1). Lần này nó được bắt bằng cách **chạy `detectGoogleSession` trên DB thật** thay vì đọc code.
>
> Kiểm lại (read-only, không in giá trị cookie):
>
> ```powershell
> node --input-type=module -e "import {detectGoogleSession} from 'file:///D:/1_Project/gemini-app2api/quick-app2api/src/keeper/google-session.mjs';import path from 'node:path';const b=path.join(process.env.LOCALAPPDATA,'quick-app2api','profiles');for(const id of ['acc_1094cfbec688','acc_28bb7386cd64','acc_3c6a58d19cc2'])console.log(id,JSON.stringify(detectGoogleSession(path.join(b,id))))"
> ```
>
> ```powershell
> # cookie Google nào thật sự có trên đĩa (chỉ host + name):
> node --input-type=module -e "import path from 'node:path';import {DatabaseSync} from 'node:sqlite';const b=path.join(process.env.LOCALAPPDATA,'quick-app2api','profiles','acc_3c6a58d19cc2','Default','Network','Cookies');const db=new DatabaseSync(b,{readOnly:true});console.table(db.prepare("select host_key,name from cookies where host_key like '%google%'").all())"
> ```

---

#### Checklist buổi ngắn (~40 phút, chỉ việc rẻ + không cần đăng nhập)

- [x] **24.9-6** `__Host-GAPS` — **đã trả lời bằng DB thật, KHÔNG phải lỗ**; lỗ thật (thiếu `LSID`) đã sửa
      + test (§24.9-6 đính chính R38). Không cần mở Chrome nữa.
- [x] **24.3-4** (B3) `lastError` ra `/ready` — xong, 3 test (§24.9-5)
- [x] **24.3-3** (B1) khoá entry point `/keeper/refresh` — xong, 3 test (§24.9-4)
- [ ] **24.3-5** model attribution strict (`QUICK_MODEL_MAP` + `QUICK_MODEL_STRICT=1`)

#### Việc cần operator (không ai khác làm được)

- [ ] **24.1-1** `seed ×5` trên profile trắng — đếm bằng:
  `grep '"keeper.session_imported"' ~/.quick-app2api/keeper.stdout.log`
  → chỉ tính dòng có `"hasWsUrl":true` **và** `"profileState":"fresh"`.
- [ ] **24.9-3** quyết định A/B/C cho `lastSuccessAt` (nên hỏi Neon trước khi code)

---

### 24.10 R38 (2026-12-08) — đóng 2 việc cuối của §24, và 2 lỗ thật (một do test bản vá, một do chạy trên DB thật)

> Đợt này **không thêm tính năng**, và phần còn lại của nó **không sửa một dòng `src/` nào**. Hai việc §24
> để lại (24.3-3, 24.3-4) + 3 đính chính tài liệu. Số liệu đo sau khi xong: **236 → 239 test**, lint **73**
> file (script khai 74 token vì `src/quick-wire/cbor.mjs` xuất hiện 2 lần), 5 extension OK.
>
> Phần `src/` của R38 (`summarizeKeeperLastError` trong `server.mjs`, `redactSecrets` trong
> `quick-live.mjs`, `GOOGLE_AUTH_COOKIE_NAMES` trong `google-session.mjs`) đã xong **trước** đợt này và
> nằm trong 236 test xanh lúc bắt đầu — ghi ở đây để không ai đọc "R38 xong" thành "cả đợt chỉ sửa doc".

**[24.10-1] Việc 1 — test khoá entry point `/keeper/refresh` (24.3-3).**

File mới: `test/unit/r38-keeper-refresh-entrypoints.test.mjs`, **3 test**. Nội dung và **giới hạn** đã
ghi ở §24.9-4. Điểm đáng ghi lại ở đây là *cách kiểm chứng test*: cố tình phá `app.js` 4 kiểu rồi chạy
lại, để biết test **thật sự** bắt được gì:

| Phá kiểu gì | Kết quả | Vì sao |
|---|---|---|
| thêm `rogueRefresh()` POST endpoint | 🔴 đỏ (8 hit) | đúng mục tiêu: entry point thứ 4 bị chặn |
| hoist URL ra `const REFRESH_URL` | 🔴 đỏ (owner đổi thành `REFRESH_URL`) | đổi cách gọi **bị** phát hiện |
| tách literal `'/admin/api/keeper' + '/refresh'` | 🔴 đỏ (**0 hit**) | precondition "đếm đúng 7" là thứ duy nhất cứu test khỏi no-op |
| bỏ 1 call retry trong waiter | 🔴 đỏ (6 hit) | retry-loop không bị xoá lặng lẽ |
| thêm call top-level **ngay sau** thân waiter | 🟡 **âm thầm lọt** nếu đồng thời bỏ 1 retry (đều 7 hit) | **giới hạn thật của phân tích text** — đã ghi trong comment test, không giấu |

`app.js` được trả lại nguyên MD5 `f057de68a858a08547f80979fbbc4f33` sau mỗi lần phá.

**[24.10-2] Việc 2 — `keeper.lastError` ra `/ready` (24.3-4).**

Chi tiết quyết định ở §24.9-5. Chỉ thêm đúng một field, **additive**: `ready`/`ok` giữ nguyên nghĩa,
`/health` vẫn 0 I/O.

**[24.10-3] Lỗ thật #1 — `redactSecrets` không khớp `mbtc=` ở 2 dạng phổ biến.**

Test của **chính bản vá này** tìm ra. `mbtc` tới log/HTTP theo **3** hình dạng, và pattern cũ chỉ xử lý
đúng dạng 1:

```
1. query string   "…?a=1&mbtc=abc123&b=2"      →  đã đúng
2. prose          "reason: mbtc=abc123"        →  token còn nguyên sau redact
3. JSON quoted    '{"reason":"mbtc=abc123"}'   →  pattern dừng ở dấu " đầu tiên, token lọt
```

Dạng 3 nguy hiểm nhất vì `keeper.lastError.reason` đi qua `JSON.stringify` trước khi tới `/ready` —
nghĩa là đường **mới thêm ở 24.3-4** sẽ publish token chưa redact lên endpoint **không cần auth**.
Sửa: value alternation **quotes-first** (`"[^"]*"|'[^']*'|[^&\s"']+`) + prefix `(^|[^A-Za-z0-9_])` để
`xmbtc=` (một tham số khác) không bị băm nát. Test khoá **7** dạng ở `p1-hardening.test.mjs`.

> Trung thực về bằng chứng: repo **không có git**, nên tôi **không** diff được pattern cũ. Điều khẳng
> định được là pattern **hiện tại** xử lý đúng cả 7 dạng (test chạy), và comment đầu `MBTC_PATTERN` ghi
> rõ dạng 3 từng lọt. Không suy thêm ra ngoài hai điều đó.

**[24.10-4] Lỗ thật #2 — `GOOGLE_AUTH_COOKIE_NAMES` thiếu họ `LSID`.**

Sửa thật ở `src/keeper/google-session.mjs`: **9 → 12** tên, thêm `LSID`, `__Host-1PLSID`,
`__Host-3PLSID`; tách riêng `GOOGLE_NON_AUTH_COOKIE_NAMES` (5 tên, evidence-only). Kèm đính chính
`__Host-GAPS` ở §24.9-6 — kết luận "lỗ mới" trước đó là **sai**, và điều tệ hơn là cách sửa nó đề xuất
sẽ **phá** guard.

> **Bài học của đợt R38 — đây là lý do mục này tồn tại:**
>
> **Test của chính bản vá tìm ra lỗ trong hàm redaction mà 3 vòng review trước đều bỏ qua.** Không phải
> vì 3 vòng trước kém: `redactSecrets` đã có từ lâu, được review nhiều lần, và **trông** đúng
> (`mbtc=***` xuất hiện trong output). Nó chỉ sai ở 2 dạng mà **không ai có lý do viết ra** cho tới khi
> 24.3-4 tạo ra một đường mới publish `reason` lên `/ready`. Viết test cho đường mới là việc **kéo theo**
> việc kiểm hàm cũ dưới một đầu vào mới.
>
> Giới hạn của bằng chứng (repo **không có git** nên không có diff): câu "test tìm ra" ở đây nghĩa là
> pattern cũ đỏ trên đúng 3 test đó, khi bản vá còn đang làm — pattern cũ không còn trên đĩa để đối
> chiếu, và tôi không dựng lại nó. Thứ kiểm được ngay bây giờ: **7 dạng `mbtc`** đi qua `redactSecrets`
> đều ra `mbtc=***`, và `xmbtc=` được giữ nguyên (prefix không băm nát tham số khác).
>
> Hệ quả thực hành: khi thêm một **đường ra** cho dữ liệu (một field mới trên endpoint công khai, một
> log line mới), phải chạy lại **hàm redaction** trên đúng hình dạng dữ liệu đường đó tạo ra — không
> phải tin rằng "hàm này đã được review rồi". Và: một hàm lọc **trông** đúng trên ví dụ duy nhất của nó
> là loại bằng chứng yếu nhất trong repo này (§23.4-1, §24.8 đính chính R37).
>
> Bài học thứ hai, lặp lại lần thứ tư: **"đọc code rồi suy ra" thua "chạy code"**. §24.9-6 sai vì suy
> từ **một tên cookie** mà không đọc **host**; §24.8 đính chính sai vì **grep sai tên hàm**; R38 đúng vì
> chạy `detectGoogleSession` trên **DB thật** của cả 3 profile.

---

**[24.10-5] Review độc lập (chỉ đọc file, không shell) — 3 P1 + các P2, và vì sao 5 vòng trước không thấy.**

> R38 ở trên khép lại với **239 test**. Sau đó một **review độc lập** — không chạy lệnh, không sửa file,
> chỉ đọc — tìm ra **3 P1** và một loạt **P2**. Cả ba P1 **có từ trước**, không phải do R38 tạo ra, nhưng
> R38 tự nhận "đã khoá entry point", "đã redact", "đã xong" ⇒ chúng thuộc phạm vi đợt này.
> Sau khi sửa: **239 → 242 test**, lint OK, 5 extension OK. Con số +3 là 3 test `R39` trong
> `test/unit/p1-hardening.test.mjs` (file đó nay **14** test).
>
> ⚠️ **Đừng đọc 242 như hệ quả của phép cộng ở §24.7.** §24.7 ghi "đừng cộng 3 + 3 ra 242" — câu đó vẫn
> đúng cho **số học của R38** (2 trong 3 test `24.3-4` vốn đã nằm trong `p1-hardening.test.mjs` từ trước).
> Con số 242 hôm nay đến từ **ba test khác** (R39). Trùng số, khác nguồn — đây đúng loại nhầm mà §0 dặn
> phải chặn.

**a) Ba P1**

1. **`redactSecrets` không che `aws-ds-access-token`** — `src/quick-wire/quick-live.mjs:262`.
   `COOKIE_PATTERN` cũ buộc tên cookie **bắt đầu** bằng `sessionid|session|auth|sid|token|jwt`, nên chỉ
   khớp được đúng những tên nó đã biết. Đo trên giá trị thật, cả 4 dạng dưới đây **lọt nguyên**:

   ```
   cookie: sessionid=a; aws-ds-access-token=S   →  …; aws-ds-access-token=S
   aws-ds-access-token=S                        →  unchanged
   x-amzn-csrf-token: S                         →  unchanged
   csrfToken=S   ·   JSESSIONID=S               →  unchanged
   ```

   `aws-ds-access-token` là session cookie mà `src/keeper/harvest.mjs:154` **BẮT BUỘC** phải có (thiếu ⇒
   `KEEPER_COOKIE_INCOMPLETE` ⇒ **302**, §0.4). Tức secret quan trọng nhất của hệ thống đúng là cái tên
   duy nhất pattern không biết. → Sửa: `SECRET_NAME` khớp **theo hậu tố** thay vì tiền tố (`(?:token|sid|
   session|jwt|auth)`, `{0,48}` hai bên, có chặn backtrack). Giá phải trả ghi rõ trong comment file:
   `tokens=5` đọc thành `tokens=***`, `author=x` thành `author=***` — chấp nhận, vì false positive chỉ làm
   mất một chữ vô nghĩa trong dòng lỗi, còn false negative làm mất một cookie sống vào log.

2. **`MBTC_PATTERN` đòi nháy đóng** — `quick-live.mjs:236`. Nhánh `"[^"]*"` đòi **cả** nháy đóng, còn
   nhánh bare (`[^&\s"']+`) không cho value bắt đầu bằng dấu nháy ⇒ `reason mbtc="abc123` (log bị cắt
   giữa dòng: process chết, `tee()` flush dở) đi qua hàm **nguyên token**. → Sửa: nháy đóng thành **tuỳ
   chọn** (`["'][^"'\\\n]*["']?`), giữ prefix `(^|[^A-Za-z0-9_])` để `xmbtc=` không bị băm nát.

3. **`scripts/live-acceptance.mjs` import module không tồn tại.** Dòng import trỏ
   `./lib/curl-parse.mjs`; file thật là `src/quick-wire/curl-capture.mjs`. Hệ quả: `npm run live:accept`
   chết ngay lúc import (`ERR_MODULE_NOT_FOUND`) — tức **lệnh nghiệm thu mà §0.5 và §24.1 khuyến nghị đang
   không chạy được**. Không ai thấy vì hai lớp cùng che: (i) `node --check` trong `npm run lint`
   **không resolve import**, chỉ parse cú pháp; (ii) **không test nào** import file đó (grep
   `live-acceptance` trong `test/`: **0 hit**). → Sửa: trỏ về `../src/quick-wire/curl-capture.mjs`;
   kiểm bằng `node --input-type=module -e "await import('./scripts/live-acceptance.mjs')"` → rơi vào
   nhánh "no wsUrl" thay vì ném lỗi.

**b) Đính chính về guard entry-point (§24.3-3)**

Test khoá đời đầu (`test/unit/admin-keeper-mode.test.mjs:51`) chỉ khớp `mode:\s*'(login|seed|cdp-clean)'`,
nên **mù** với hai dạng đã tồn tại thật trong `src/admin-v2/app.js`:

```
function keeperWaitForSession({ mode = 'login' })        // default-parameter: `=`, không phải `:`
mode: status.activeMode ?? 'login'                       // nullish fallback
```

Cả hai đều mang `'login'` — giá trị gateway **từ chối** bằng `403 KEEPER_CDP_LOGIN_DISABLED`
(`src/server.mjs:711`). Nhánh re-attach khi keeper không báo `activeMode` vì thế biến **Retry thành ngõ
cụt**: operator bấm Retry và nhận 403 thay vì một lượt `seed`. → Sửa: dùng `UI_KEEPER_LOGIN_MODE` ở cả
hai chỗ, và mở rộng regex của test (`r38-keeper-refresh-entrypoints.test.mjs:302`) bắt cả `mode[:=]` và
`?? '…'`. Ghi lại đúng giới hạn của bài học cũ: test khoá hành vi hiện tại **không** tự khoá *cách viết*
của hành vi đó.

**c) Các P2 đã sửa**

- `reason` của keeper không cap độ dài — nay `.slice(0, 200)` (`src/server.mjs:171`), cùng trần với nhánh
  probe-failure; `reason` là **free text duy nhất** một lượt keeper publish lên endpoint không cần auth.
- `at` kiểu `number|null` không nhất quán — nay **luôn** number (`src/server.mjs:174`: thiếu timestamp thì
  lấy giờ probe), để monitor age được lỗi mà không phải special-case "fail mà không có giờ".
- `src/keeper/google-session.mjs` dùng `host_key like '%google.com'` ⇒ khớp cả `fakegoogle.com`; và `LSID`
  là tên generic, nên một cookie do **host giả** đặt đủ mở `cdp-clean` trên profile trắng. → Sửa: khớp
  host **chính xác** (`GOOGLE_HOST_KEYS`: `.google.com`, `google.com`, `accounts.google.com`).
- 4 script vẫn tự viết redaction riêng: `scripts/quick-ws-url-tap.js`, `scripts/phase0-ws-tap.js`,
  `scripts/mbtc-scan.mjs`, `scripts/ws-handshake-audit.mjs` — **chưa** thống nhất về `redactSecrets`.
  2 file đầu là snippet dán DevTools Console (`window`/`WebSocket` của trang, không có `import`), nên
  **không** import được — đó là lý do chấp nhận; 2 file sau import được và vẫn còn nợ.
- `GET /admin/api/keeper` trả `error.message` **không redact** (`src/server.mjs:663`). Endpoint này **có**
  admin session (`security.assertAdminAuthorized`, dòng 634) nên khác mức với `/ready` (không auth) —
  ghi lại để không ai đọc "đã redact" thành "đã redact mọi endpoint".

> Đếm: liệt kê theo **mục** ở trên (3 P1 + 5 mục P2). Con số "3 P1 + 4 P2" và "bảy P2" lưu hành trong
> trao đổi của đợt này **không** khớp nhau; ở đây ghi theo mục đã kiểm được, không ghi theo tổng.

**d) Bài học (phần quan trọng nhất của mục này)**

§24.8 dạy: *đừng đọc code rồi suy ra — hãy chạy*. Đợt này lặp lại bài học đó **theo chiều ngược**: một
**review độc lập** (không shell, chỉ đọc file) tìm ra 3 lỗ thật mà **5 vòng review trước + tác giả + 242
test** đều bỏ qua. Lý do không phải "review trước kém": cả ba nằm ở **ranh giới** — một hàm redaction dùng
chung (đúng trên ví dụ duy nhất của nó), một import giữa hai thư mục (`node --check` không đi qua), một
regex chỉ khớp *một* trong *ba* cách viết cùng một quyết định. Ranh giới là chỗ mỗi người đọc một nửa.
Kết luận: **test xanh không chứng minh bất biến đúng; nó chỉ chứng minh *những gì test nhìn thấy* đúng.**
Câu hỏi phải hỏi sau mỗi lần xanh là "test này **không** nhìn thấy gì" — §24.10-1 đã ghi điều đó cho
riêng test entry-point, nay nó đúng cho cả đợt: ba lỗ này đều nằm ngoài vùng nhìn của một test xanh.

**e) Số liệu cuối (đo bằng lệnh, không bằng đọc)**

```powershell
npm test    # tests 242 · pass 242 · fail 0
npm run lint                                # OK
npm run test:extensions                     # 5/5 [ok] (pi · opencode · openclaw · mcp · cli)
ls test/**/*.test.mjs | wc -l                # 31 file
```

---

**[24.10-6] R39.2 — vòng review thứ hai bắt 2 lỗ trong CHÍNH bản vá `redactSecrets`, và một lỗ thứ ba do test tự bắt.**

Bản vá ở §24.10-5 khớp `COOKIE_PATTERN` theo **hậu tố tên**. Review vòng hai đo lại và tìm ra hai lỗ nữa, cả hai đều **đúng** khi verify:

| Lỗ | Đo trước khi sửa | Sửa |
|---|---|---|
| Hậu tố phụ lọt | `aws-ds-access-token-v2=S`, `sessionid.sig=S`, `X-Auth-Token-Value: S` → **nguyên vẹn** | thêm MỘT qualifier tail tường minh `(?:[._-](?:sig\|v[0-9]+\|value\|val\|hash\|raw\|data\|copy\|old\|new\|backup))?` — **không** wildcard, vì wildcard ăn lại `total_tokens_foo` |
| `Basic` rò credential | `Authorization: Basic Ym9iOnB3ZA==` → `Authorization: *** Ym9iOnB3ZA==` — che chữ "Basic", **để lộ base64**. Tệ nhất trong cả hai chiều | `(?:Bearer\|Basic\|Token\|Digest\|Bot)[ \t]+` giữ scheme, che giá trị; `[ \t]` thay `\s` để không nuốt field kế tiếp |

**Lỗ thứ ba — test của chính đợt này bắt được, không phải review:** `Digest` **không** đặt credential sau scheme mà ở field `response="…"`. Test `SECRET16` fail ⇒ thêm `response|nonce` vào needle list.

**Đo cuối (ma trận, không phải cảm nhận):** 14 secret bị che / 8 field chẩn đoán giữ nguyên / 0 issue.
- Che: `aws-ds-access-token`, `…-v2`, `sessionid`, `sessionid.sig`, `JSESSIONID`, `SID`, `csrfToken`, `x-amzn-csrf-token`, `__Host-next-auth.csrf-token`, `X-Auth-Token-Value`, `Bearer`, `Basic`, `Token`, `Digest response`
- Giữ: `prompt_tokens`, `completion_tokens`, `total_tokens`, `cache_read_tokens`, `tokens`, `tokensPerSec`, `accountId`, `latencyMs`, `authState`, `author`, `model`

**Hai điểm report-only còn lại (chấp nhận, có lý do):**
1. `response=ok` bị che nhầm thành `response=***`. Kiểm `grep -rn "response=" src/ | grep -i "log\|message\|reason"` → **không có chỗ nào** log field này, nên đây là rủi ro lý thuyết. Nếu một ngày có, siết `response` thành `response="` (chỉ khi có nháy).
2. `Proxy-Authorization` **đã** được che (needle `authorization` khớp hậu tố) — verify: `Proxy-Authorization: Bearer S → Proxy-Authorization: Bearer ***`. Không cần sửa.

**Bài học (nối tiếp §24.10-5, và nó lại đúng):** cùng **một** regex, **ba** vòng sửa, mỗi vòng đều xanh trước khi vòng sau bắt lỗi. Vòng 1 (needle giữa tên) phá `total_tokens`; vòng 2 (needle ở cuối) lọt `.sig`/`Basic`; vòng 3 mới đúng. Không vòng nào bị bắt bởi 242 test — vòng 2 và 3 bị bắt bởi **review**, vòng 3 một phần bởi **test mới viết cho chính bản vá**. Kết luận đã ghi ở §24.10-5 giữ nguyên và nay có thêm bằng chứng: *một guard chỉ đáng tin bằng đúng tập đầu vào mà nó đã được đo.*

**Trạng thái:** `npm test` 242/242 · lint OK · 5 extension OK · harness độc lập (viết trước khi xem code) ALL PASS.

---

## 25. ĐỢT TỚI — PHƯƠNG ÁN A ĐÃ CHỐT (operator duyệt 2026-12-09)

> **Đọc mục này trước khi làm bất cứ gì.** Đây là kế hoạch đã được operator duyệt, **không phải** đề xuất.
> Bối cảnh: §24 đã đóng (code hết nợ). Đợt này là **V1/V2/V3/V5 + D-rẻ**, tổng **~1h55**, và **cố ý
> không chạm nhánh auth** (lý do ở §25.6).

### 25.1 Thứ tự đã chốt — làm đúng thứ tự này

| # | Việc | Ước lượng | Vì sao đúng thứ tự này |
|---|---|---|---|
| 1 | **V2** — vá redact 2 script tap · 🟢 **XONG (R40, §26.1)** | 15' → thực tế ~70' (2 vòng review) | Rẻ, độc lập. Output của chúng là thứ người ta dán vào issue/chat |
| 2 | **V1** — 3 model canonical gửi wire giống hệt nhau · 🟢 **XONG (R41, §27.6)**: `agent_mode=fast/balanced/smart`, turn thật xác nhận 3 model khác nhau | 45' → ~3h | Lỗi **logic**, nặng nhất trong danh sách (§25.2) |
| 3 | **D-rẻ** — persist `sessionExpiresAt` + đính chính §24.9-1 · 🟢 **XONG (R40, §26.3)** | 35' → thực tế ~60' | Nền dữ liệu đúng trước khi thiết kế proactive refresh |
| 4 | **V3** — lint bắt được import chết · 🟢 **XONG (R40, §26.4)** — kèm 1 lỗi lớn hơn phát hiện thêm | 20' → ~50' | Rẻ, chặn lỗi âm ỉ dài hạn |
| 5 | **V5** — tắt luồng ghi `ttl-events.jsonl` rác · 🟢 **XONG (R40, §26.5)** | 5' → ~15' | Gộp vào D-rẻ |

**Không làm đợt này:** V4 (keeper autostart — operator đã từ chối Scheduled Task), V6 (`attachmentIds`
rỗng — chờ tính năng upload). Ghi làm "giới hạn đã biết", đừng "sửa nhầm".

### 25.2 [1] V2 — hai script còn tự viết redaction

`scripts/phase0-ws-tap.js` và `scripts/quick-ws-url-tap.js` dùng regex riêng `mbtc=[^&]+`, nên **lọt
đúng 2 dạng vừa vá ở R39**: `mbtc="…"` (JSON) và `mbtc=abc` (prose).

**Không import được `redactSecrets`** — đây là snippet dán vào DevTools Console, chạy trong context
`quick.aws.com`, không có module system. Nên **copy regex đã đo** từ `src/quick-wire/quick-live.mjs`
(`MBTC_PATTERN`), kèm comment ghi rõ: *"bản sao của MBTC_PATTERN — snippet trình duyệt không import
được; nếu sửa một bên phải sửa cả hai"*.

Verify: dán thử output chứa `mbtc="abc"` và `mbtc=abc` → cả hai phải ra `mbtc=***`.

> ⚠️ **[ĐÍNH CHÍNH R40 — đo lại, xem §26.1]** Tiền đề "cả hai đều lọt 2 dạng của R39" **sai cơ chế**:
> `[^&]+` tham lam tới `&`/hết dòng nên nuốt trọn token ở cả 4 dạng đó; lỗi thật của nó là che **quá tay**
> (`{"reason":"mbtc=S"}` mất `"}`). Nhưng kết luận "có lọt" vẫn đúng — ở một cơ chế không ai gọi tên:
> `phase0-ws-tap.js` dùng `/mbtc=[^&]+/g` **không có cờ `i`** ⇒ `MBTC=SECRET` đi qua nguyên vẹn.
> `quick-ws-url-tap.js` có `i` nên **không** lọt. Việc 1 đã xong; chi tiết + 2 lỗi review bắt được ở §26.1.

### 25.3 [2] V1 — ba model canonical gửi wire GIỐNG HỆT NHAU (lỗi logic)

**Đo được:**
```
quick-standard / quick-pro / quick-research
  → {"text":"USER: x","threadId":"t","attachmentIds":[]}     ← giống hệt nhau
```
`grep agent_mode` toàn repo = **0 mapping**. `state.json` ghi `lastResolvedModelId:
"us.anthropic.claude-opus-5-5"` cho **cả 3** model ⇒ AWS cũng không phân biệt.

**Nhưng `minTier` CÓ enforce** (`src/gateway/state.mjs:186`) ⇒ user tier `free` bị **chặn** khỏi
`quick-pro`/`quick-research` vì một khác biệt **không tồn tại trên wire**.

**Bước 1 — ĐIỀU TRA trước, chưa sửa (20'):**
1. `agent_mode` chỉ xuất hiện trong doc (§2.3), **không có capture nào trong repo** để đối chiếu.
   `find . -name "*protocol*.json"` = rỗng. Nên không có ground truth sẵn.
2. Cần: bật WS tap (`scripts/phase0-ws-tap.js`) trên một turn thật, gửi câu hỏi, xem `user_message`
   có field nào mang ý "chọn agent" không (`agent_mode`? `agent_type`? field khác?).
3. So sánh `turn_usage.resolved_model_id` giữa 3 model — nếu **giống nhau** ⇒ xác nhận AWS không
   phân biệt.

**Bước 2 — quyết định theo kết quả, KHÔNG đoán trước:**
- Nếu tìm được field đúng ⇒ làm nó hoạt động thật (mapping model → field).
- Nếu **không** có field nào ⇒ **gỡ `minTier`** cho `quick-pro`/`quick-research` (hoặc gộp thành alias),
  và sửa `CANONICAL_MODELS` để không quảng cáo `contextWindow: 256_000` cho model không tồn tại.

**Ràng buộc:** đây là chỗ **dễ sửa mò nhất** trong cả danh sách. §24.9-3 đã dạy: *"đừng sửa trước khi
có dữ liệu để so"*. Báo operator kết quả điều tra **trước khi** đổi hành vi chặn/cho phép model.

### 25.4 [3] D-rẻ — persist `sessionExpiresAt` (chỉ #1+#2, KHÔNG proactive)

**Tiền đề đã sửa (quan trọng):** tôi từng nói "lấy nguyên mẫu từ `gemini-app2api`" — **chỉ đúng một nửa**:

| | `gemini-app2api` | `quick-app2api` |
|---|---|---|
| Nguồn TTL | `tokens.expires_in` (issuer) | Chrome `expires_utc` (mỗi cookie) |
| Persist `expiresAt` | **KHÔNG** (`accounts.mjs:690` chỉ RAM) | — |
| Refresh token | **CÓ** ⇒ `expiresAt` tái tạo được | **KHÔNG** ⇒ hết cookie phải mở Chrome harvest lại |

⇒ Nguyên tắc "**đọc `expires_in` thay vì đo TTL từ `lastSuccessAt`**" chuyển được. Nhưng "không cần
persist" **không** chuyển được: quick không có refresh token nên `sessionExpiresAt` **phải** persist.

**Việc phải làm:**
1. `parseCookieExpiry` (`src/quick-wire/session-capture.mjs:35`) **đã có sẵn** — thêm nhánh lấy
   **riêng** `aws-ds-access-token`, **không** lấy `min` toàn bộ cookie.
2. `SessionVault.put` + `describe` thêm field `sessionExpiresAt` (metadata **plaintext** cạnh
   `hasWsUrl` — không phải secret, Admin UI đã in `expiresAt`).
3. Hiển thị ở `/admin/api/sessions` (đã có cột `Expires`).
4. **Đính chính §24.9-1:** `+4 giờ` → **12.0h**. Đo 2 profile:
   `created 03:13:14Z → expires 15:13:13Z`, TTL = **12.0h**. "+4h" là *remaining* của cookie đã rotate.
   Hệ quả cho §24.2-2 ("KHÔNG CẦN SIẾT"): **càng được củng cố** (12h dài gấp 3 lần 4h).

**⚠️ Rào chắn bắt buộc — `min` toàn bộ cookie là SAI (đã đo):**
```
qs-nonce              TTL 30 phút   ← nonce cấp mới mỗi request
cwr_s                 TTL 30 phút
aws-ds-access-token   TTL 12.0h     ← cái thực sự quyết định socket
```
Lấy `min` ⇒ **refresh storm mỗi 30 phút**. Dùng **allowlist** `['aws-ds-access-token']`, và thêm
**floor guard**: bỏ qua + cảnh báo nếu TTL < 1h (chặn storm nếu AWS đổi hành vi).

### 25.5 [4] V3 — lint không bắt được import chết

**Bằng chứng:** `scripts/live-acceptance.mjs` import `./lib/curl-parse.mjs` (không tồn tại) ⇒
`npm run live:accept` chết ngay lúc import — lệnh mà **chính §24.1 khuyến nghị để nghiệm thu** — trong
khi `npm test` + `npm run lint` **đều xanh**, vì `node --check` chỉ parse, **không resolve import**.
(Đã vá ở R39, nhưng cơ chế kiểm tra vẫn mù ⇒ sẽ tái diễn.)

**Đề xuất của reviewer bị BÁC BỎ bằng phép đo:**
```
import.meta.resolve('./scripts/lib/curl-parse.mjs')  → trả URL, KHÔNG throw
import('./scripts/lib/curl-parse.mjs')               → throw ERR_MODULE_NOT_FOUND
```
⇒ `resolve()` **không kiểm tồn tại file**, nên nó bỏ sót đúng lỗi cần bắt. `import()` thật thì bắt
được nhưng **gây side-effect** (gọi mạng, ghi file, `process.exit`).

**Cách đúng (thuần tĩnh, không side-effect):** đọc từng `scripts/*.mjs`, regex lấy mọi
`from '<spec>'` / `import('<spec>')` với spec bắt đầu bằng `.`, resolve thủ công so với vị trí file
(`path.resolve(dirname, spec)`), rồi `fs.existsSync` + thử cả biến thể không có đuôi `.mjs`. Assert
danh sách rỗng.

### 25.6 [3+] D phần #3/#4/#5 — CỐ Ý HOÃN, đừng gộp vào đợt này

Proactive refresh (check `sessionExpiresAt - now < 10'` trước turn), reactive 401 ⇒ ép
`sessionExpiresAt = 0`, và bật §24.3-1. **~1h50, không có mẫu tham chiếu.**

Ba lý do hoãn (Neon đồng ý):
1. Không còn `gemini-app2api` làm mẫu — nó refresh on-demand bằng refresh token, quick không có.
   Đây là **thiết kế mới**, không phải copy.
2. #4 chạm đúng nhánh auth **đã gây bug Google 3 lần** và vừa nhận **4 bản vá** trong cùng phiên.
   Nhồi thêm thay đổi vào cùng nhánh ⇒ mất khả năng khoanh vùng nguyên nhân khi hồi quy.
3. `ttl-events.jsonl` hiện **2 mẫu, 0 usable**. Làm proactive ngay là "sửa mò" — đúng thứ §24.9-3 cấm.

**Điều kiện mở lại:** có **≥5 mẫu TTL usable** để đối chiếu 12h với thực tế (hoặc ≥1 ca AWS cắt phiên
sớm hơn 12h). Đếm bằng `GET /admin/api/models` → `sessionTtl.enoughToDecide`.

### 25.7 [5] V5 — `ttl-events.jsonl` đang tích luỹ dữ liệu vô dụng

`lastSuccessAt` là `Map` in-memory, reset mỗi restart ⇒ `blindGapMin: null` ⇒ `summarize()` cho
`usableSamples: 0` **vĩnh viễn**. File đang lớn dần với dữ liệu không đọc được.

**Việc:** tắt (hoặc gate bằng env) luồng ghi này cho tới khi #3/#4/#5 mở lại, để không tích rác trên
đĩa. **Không** xoá file đã có (2 mẫu là bằng chứng lịch sử). Ghi lý do trong code.

### 25.8 Giới hạn đã biết — ĐỪNG "sửa nhầm"

| # | Giới hạn | Vì sao giữ nguyên |
|---|---|---|
| **V4** | Keeper **không autostart** ⇒ reboot là mất auto-refresh, phải `npm start` | Operator đã **từ chối** Scheduled Task (§14.1). Đây là quyết định, không phải thiếu sót |
| **V6** | `attachmentIds: []` luôn rỗng, `uploadAttachment()` trả 501 | Cần capture frame có ảnh (chưa có) + endpoint có thể đổi bất kỳ lúc nào ⇒ code sẽ gãy lặng lẽ (§24.5) |
| — | `response=ok` bị redact nhầm thành `response=***` | `grep -rn "response=" src/ \| grep -i "log\|message\|reason"` = rỗng ⇒ rủi ro lý thuyết. Nếu một ngày có, siết `response` thành `response="` |
| — | Keeper log chỉ truncate lúc boot (>5 MB) | Rotate lúc chạy = `EBUSY`/`EPERM` trên Windows (§24.5) |

### 25.9 Định nghĩa "xong" của đợt này

- V2: dán output chứa `mbtc="abc"` và `mbtc=abc` vào console snippet → cả hai ra `mbtc=***`
- V1: **có kết quả điều tra bằng capture thật**, và quyết định (gộp alias hay làm field thật) được
  operator duyệt **trước khi** đổi `minTier`
- D-rẻ: `/admin/api/sessions` hiện `sessionExpiresAt` đúng 12h cho 2 account thật; §24.9-1 đã đính chính
- V3: cố tình tạo 1 import chết trong `scripts/*.mjs` → test mới **phải đỏ**; xoá → xanh
- V5: không còn dòng mới trong `ttl-events.jsonl` sau một turn
- **Toàn bộ:** `npm test` xanh, lint OK, 5 extension OK, và **không** đụng `src/quick-provider.mjs`,
  `src/gateway/pool.mjs`, `src/server.mjs` phần auth

### 25.10 Bằng chứng đo được (đừng đo lại, chỉ cần biết)

```
# TTL thật của cookie phiên (3 profile, node:sqlite read-only, cast(expires_utc as text))
acc_1094cfbec688  created 2026-12-08T03:14:59Z  expires 2026-12-08T15:14:58Z  TTL=12.0h
acc_28bb7386cd64  created 2026-12-08T03:13:14Z  expires 2026-12-08T15:13:13Z  TTL=12.0h

# Không phải mọi cookie đều sống 12h — đây là cái bẫy "min"
qs-nonce   TTL 30'   cwr_s  TTL 30'   aws-ds-access-token  TTL 12.0h

# Ba model gửi wire y hệt
quick-standard / quick-pro / quick-research → {"text":…,"threadId":"t","attachmentIds":[]}

# resolve() không kiểm tồn tại file
import.meta.resolve('<path không tồn tại>')  → trả URL      (KHÔNG dùng để check)
await import('<path không tồn tại>')          → ERR_MODULE_NOT_FOUND   (nhưng có side-effect)
```

---

## 26. R40 — THỰC THI §25 (đợt đã duyệt), bắt đầu 2026-12-09

> Nhật ký **theo từng bước** của đợt §25. Mỗi bước: làm → **Neon review độc lập** → sửa theo review →
> ghi ở đây. Bước nào chưa có mục ở đây là **chưa làm**, đừng đọc §25.1 thành "xong cả đợt".
> Trạng thái: **V2 🟢 xong (review 2 vòng, approved)** · **D-rẻ 🟢 xong (§26.3)** · V1 🔴 chờ operator
> (đã đo, không đổi hành vi) · **V3 🟢 xong (§26.4)** · **V5 🟢 xong (§26.5)**.
> **Đợt §25 còn đúng MỘT việc: V1 — chờ operator** (2 phút: chọn Pro/Research trên quick.aws.com +
> dán tap). Test: **262/262**.

### 26.1 V2 — hai script tap dùng chung `MBTC_PATTERN` (xong, 248/248 test)

**Đã đổi (3 file + 1 test mới):**

| File | Thay đổi |
|---|---|
| `src/quick-wire/quick-live.mjs` | `MBTC_PATTERN` nay **`export`** (để test import canonical thay vì parse text) và đổi `(^\|[^A-Za-z0-9_])` → **lookbehind** `(?<![A-Za-z0-9_])`; `.replace(…, '$1mbtc=***')` → `'mbtc=***'` |
| `scripts/phase0-ws-tap.js` | `scrub()` dùng bản sao `MBTC_PATTERN`; `mbtc=[redacted]` → `mbtc=***` (khớp verify §25.2). `workingSessionId`/`awsAccountId` **giữ nguyên** `[redacted]` (Neon: đổi là scope creep) |
| `scripts/quick-ws-url-tap.js` | 2 chỗ dùng (`masked`, nhánh "tap đã bật") chuyển sang bản sao `MBTC_PATTERN` |
| `test/unit/v2-tap-script-redaction.test.mjs` | **6 test mới** (242 → **248**) |

**Đo lại tiền đề §25.2 — kế hoạch ĐÚNG kết luận, SAI cơ chế:**

| File | pattern cũ | dạng | kết quả |
|---|---|---|---|
| `phase0-ws-tap.js` | `/mbtc=[^&]+/g` (**không `i`**) | `MBTC=SECRET` / `Mbtc=SECRET` | 🔴 **LỌT thật** |
| `quick-ws-url-tap.js` | `/mbtc=[^&]+/gi` | `MBTC=SECRET` | 🟢 ok |
| cả hai | | query · prose · JSON quoted · nháy chưa đóng | 🟢 ok — nhưng **che quá tay** (`{"reason":"mbtc=S"}` → mất `"}`) |

⇒ Cơ chế thật của lỗ là **thiếu cờ `i`** ở `phase0`, không phải "hai dạng của R39". Ghi lại vì đây là
lần thứ ba liên tiếp một *phép đo của chính mình* là chỗ sai (xem §24.8 đính chính R37, §24.9-6).

**Neon review vòng 1 — 2 lỗi thật, cả hai đều của TÔI:**

1. **Tôi đo sai chính cái mình vừa báo cáo**: đo pattern cũ bằng `/gi` cho **cả hai** file, trong khi
   `phase0` là `/g`. Nếu giữ nguyên báo cáo đó thì "phase0 không lọt" sai và ca lọt thật mất dấu.
2. **Pattern MỚI bỏ sót token thứ hai khi hai token dính nhau**:
   `mbtc="A"mbtc="B"` → `mbtc=***mbtc="B"` (token 2 nguyên vẹn), vì nhánh quote nuốt luôn dấu `"` đóng nên
   vị trí kế tiếp không còn ký tự phân cách để khớp `(^|[^A-Za-z0-9_])`. Sửa: **lookbehind** (zero-width,
   không tiêu thụ ký tự) ⇒ `$1` biến mất, replacement còn `mbtc=***`. Yêu cầu ES2018+ (Chrome 62+/Edge 79+).

**Mutation matrix — test chỉ đáng tin bằng đúng tập đầu vào nó đã đo.** Mỗi lần phá → chạy → khôi phục
(MD5 khớp lại):

| Phá kiểu gì | Kết quả | Ghi chú |
|---|---|---|
| revert pattern về capture `(^\|…)` + `$1` ở cả 3 file | 🔴 đỏ | "two quoted tokens glued: token leaked through" |
| bỏ cờ `i` ở canonical | 🔴 đỏ | flags drifted + shape test |
| đổi pattern ở **1** snippet (drift) | 🔴 đỏ | pattern drifted — fix ALL THREE |
| đưa `$1` lại vào replacement của canonical | 🟡 **XANH ở bản test đầu** → 🔴 sau khi siết | đây là lỗ của **test**, không phải của code: mọi assert cũ build `scrub()` từ pattern rồi chỉ kiểm "không còn token", nên `$1` group-less sống thành chữ `$1` mà token vẫn biến mất. Đã thêm assert **chuỗi chính xác** + 1 test gọi thẳng `redactSecrets` |

**Verify ngoài repo (chạy THẬT, không chỉ đọc):** harness `node:vm` với `window`/`WebSocket`/`copy`/`Blob`/
`document` giả, nạp nguyên văn 2 snippet, **11/11 PASS**:
- log của `quick-ws-url-tap` không chứa token và có `mbtc=***`; **clipboard vẫn nhận URL THẬT** (redaction
  không phá mục đích của tap).
- `phase0`: frame `attach` có `url` đã che; `MBTC=SECRET` (hoa) bị che — đúng ca lọt cũ; body frame còn nguyên.
- `__qsSave()`: **bắt được Blob**, `JSON.parse(parts.join(''))` là **mảng frame đã che**, không chứa token
  ⇒ nội dung file tải về không phải một nguồn raw khác. (Đây là điểm Neon nói tôi *chưa có bằng chứng*.)

> ⚠️ Harness `node:vm` đó **không nằm trong repo** ⇒ phần *execution* của snippet vẫn **không được test
> bảo vệ**; file test chỉ khoá **pattern**. Ghi rõ để lần sau không ai đọc "có 11/11 PASS" thành "có test".

**Giới hạn đã biết (không sửa, có lý do):**
- Cờ `m` trong `/gim` nay **inert** (pattern không còn `^`/`$`). Vô hại; giữ để 3 bản sao giống nhau từng ký tự.
- Nhánh không nháy `[^&\s"']+` vẫn nuốt `}`, `]`, `,` khi token không có nháy (`{mbtc=S}` → `{mbtc=***`).
  Fail-**closed**, chấp nhận.
- **ReDoS: chưa đo.** Lý luận: không quantifier lồng nhau, hai nhánh sau `mbtc=` phân biệt ngay ký tự đầu
  ⇒ tuyến tính. Chưa có phép đo, đừng trích dẫn như đã đo.
- `phase0` in `mbtc=***` cạnh `workingSessionId=[redacted]` (lệch tông trong cùng dòng). Neon: giữ nguyên,
  đổi 2 tham số kia là scope creep.

**Neon review vòng 2:** *"Approved — ship V2."* (lookbehind không rủi ro tương thích; 2 điểm còn lại
`m`-inert và over-redaction nhánh không nháy là chấp nhận được.)

**Số liệu đo, không suy đoán:** `npm test` **248/248 pass** · `npm run lint` OK · 6 test mới · 31 file test.

### 26.2 V1 — điều tra: 3 model canonical gửi wire giống hệt nhau (xong phần ĐO, **chờ operator duyệt**)

> ⛔ **KHÔNG sửa gì ở bước này.** §25.3 yêu cầu: điều tra trước, và **không đổi hành vi chặn/cho phép
> model** trước khi operator duyệt. Mục này chỉ ghi phép đo + 3 phương án.

**Đo 1 — wire giống hệt nhau (gọi chính codec, 3 model khác nhau):**
```
QuickLiveCodec.encodeChatRequest({ model: 'quick-standard' | 'quick-pro' | 'quick-research' })
  → body '"{\"text\":\"USER: x\",\"threadId\":\"t\",\"attachmentIds\":[]}"'  ×3  ⇒ distinct bodies: 1
```
`encodeChatRequest` (`quick-live.mjs:596`) **không đọc** `openAiReq.model`. Kiểm thêm 3 đường còn lại để
kết luận kín: `session_connect` payload không mang model (và nhánh đó chỉ chạy khi `body.sessionId` có,
mà codec không bao giờ set); `QuickLiveConversationApi.createThread()` **return null** (không gọi mạng);
`url` = `credentials.wsUrl` nguyên văn ⇒ không có tham số model.

**Đo 2 — dữ liệu thật trên máy này** (`~/.quick-app2api/state.json`, chỉ đọc field model):
```
account 0 · tier plus · confirmed     : quick-standard/pro/research → lastResolvedModelId us.anthropic.claude-opus-5-5
account 1 · tier plus · confirmed     : cả 3 → us.anthropic.claude-opus-5-5
account 2,3 · tier unknown · unconfirmed : cả 3 → (none)   ← ⚠️ [ĐÍNH CHÍNH §29.8] đây KHÔNG phải
                                                            "sót lại từ verify R36": operator tự thêm
                                                            `legend961` + `hn96` (upstream 627634207349 /
                                                            139625714546). Giờ tạo 17:50/18:02Z chỉ TRÙNG
                                                            cửa sổ §23.5 — account bị chặn ở §23.5 là
                                                            `acc_3c6a58d19cc2`, id KHÁC và đã không còn.
```
⇒ Với 2 account thật, AWS trả **cùng một** id cho cả 3 model. Đứng riêng thì yếu, ghép với Đo 1 thì đủ:
gateway không gửi gì khác biệt ⇒ AWS trả cùng id là hệ quả tất yếu.

**Đo 3 — `agent_mode` có reachable không** (dựng `createQuickLiveFetch` với `wsFactory` giả, decode frame
gửi đi bằng `decodeQuickFrame`):
```
không set gì                                      → agent_mode: null      · thinking_effort: null
createQuickLiveFetch({ agentMode: 'quick-pro' })   → agent_mode: "quick-pro"
init.body.agentMode = 'quick-pro' (per-request)    → agent_mode: "quick-pro"
createQuickLiveFetch({ thinkingEffort: 2 })        → thinking_effort: 2
```
⇒ `buildUserMessage` + `createQuickLiveFetch` **đã plumb đúng**. Thiếu đúng **2 chỗ nối dây**:
(i) `encodeChatRequest` không đưa `agentMode`/`thinkingEffort` vào `body`; (ii) `transport-registry.mjs:80`
không truyền chúng vào factory. §25.3 ghi "0 mapping" **đúng về hành vi, sai về mức độ** — plumbing có sẵn.

> ✅ **[ĐÍNH CHÍNH R41 — đã tự giải được, xem §27]** Điểm chặn dưới đây **không còn**: profile còn Google SSO
> ⇒ keeper `cdp-clean` + bấm "Sign in" là AWS tự mint lại cookie (không cần mật khẩu/MFA); sau đó tự bơm tap
> qua CDP và bấm đổi tier trong UI. **Giá trị thật: `agent_mode = fast | balanced | smart`**,
> `thinking_effort = "off"` (string), agent = `chat_agent_id` ARN. Đoạn dưới giữ nguyên làm lịch sử.

**Điểm chặn (không tự giải được):** **giá trị hợp lệ của `agent_mode`**. `grep agent_mode` toàn repo chỉ có
3 dòng: 1 comment protocol (`HANDOFF_OLD` §2.3 ghi `agent_mode?` là field **đã verify** từ HAR 473 frame,
**không ghi value**) + 2 dòng code plumbing. Không có `*.har`, không fixture frame. Phiên AWS trên máy đã hết
hạn (`aws-ds-access-token` TTL 12h, harvest cuối 2026-12-08) ⇒ **không thể tự tạo turn thật để capture**.

**Ba phương án (Neon đồng ý thứ tự D → A):**

| # | Việc | Cần ai | Đổi hành vi? |
|---|---|---|---|
| **D** (khuyến nghị) | Operator chọn chế độ Pro/Research trên web app `quick.aws.com`, dán `scripts/phase0-ws-tap.js`, gửi 1 tin ⇒ đọc `payload.agent_mode` + `turn_usage`. **Đừng chỉ so `resolved_model_id`** — Pro/Research có thể dùng chung backbone, khác `thinking_effort` / vòng tool-use / search phía server (Neon cảnh báo) | operator (~2') | không |
| **A** (fallback) | Gỡ `minTier` cho pro/research (hoặc biến chúng thành **alias** của standard) + sửa `CANONICAL_MODELS` để không quảng cáo `256_000` chưa đo | dev, sau khi operator duyệt | **có** |
| **C** | Không làm gì, ghi "giới hạn đã biết" | — | không |

**Nếu sau này map `agent_mode`:** default hardcode + override bằng env (`QUICK_AGENT_MODE_MAP`, cùng hình
dạng `QUICK_MODEL_MAP`). Cảnh báo "gãy lặng lẽ" áp dụng rõ: đây là field private protocol, AWS đổi enum thì
server nhiều khả năng **silent-fallback** về mode mặc định thay vì báo lỗi ⇒ comment phải ghi **ngày capture**.

**[Ghi chú tách riêng — không thuộc V1]** `isAccountEligible` (`state.mjs:186`) gate bằng
`if (modelSpec && …)`: model id **lạ** (không có trong `CANONICAL_MODELS`) đi qua **không bị gate** ⇒ cùng họ
fail-open với lỗi mà V1 đang bàn. Cần operator quyết chính sách (400 hay fallback về default) — **đừng gộp
vào V1** (Neon).

### 26.3 D-rẻ — persist `sessionExpiresAt` (xong, 253/253 test)

**Đã đổi (9 file + 1 test mới):**

| File | Thay đổi |
|---|---|
| `scripts/lib/cdp-cookies.mjs` | thêm `SESSION_COOKIE_NAME` + `sessionCookieExpiresAt(cookies,{domain,name,now})` — **chỉ** `aws-ds-access-token`, bỏ qua cookie chết/domain khác, trả `null` khi session-only |
| `src/quick-wire/session-capture.mjs` | thêm `parseSessionCookieExpiry` (attribute thuộc cookie nó **đi sau**), `resolveSessionExpiresAt` (floor guard + luật giữ/không giữ), field `sessionExpiresAt` + `sessionExpired` ở `put`/`get`/`describe` |
| `src/keeper/harvest.mjs` | trả `sessionExpiresAt` lấy từ **jar CDP** (nguồn duy nhất thật: header `Cookie:` không có attribute) |
| `src/keeper/server.mjs` | `pushSession` + `keeper.session_imported` mang `sessionExpiresAt` |
| `src/server.mjs` | `readSessionExpiresAt` (chặn `Number(null)=0`), `importBrowserSession` nhận field, 2 endpoint (`/keeper/session`, `/accounts/:id/session`) truyền xuống vault, response trả `sessionExpiresAt` |
| `scripts/live-bind.mjs` | gửi `sessionExpiresAt` từ jar; in ra khi xong |
| `src/admin-v2/app.js` | cột **Expires** ưu tiên `sessionExpiresAt` (kèm `title` giải thích); drawer thêm dòng **Session expires** |
| `test/unit/d-rate-session-expiry.test.mjs` | **5 test mới** (248 → **253**) |

**Ba quyết định phải ghi lại (dễ "sửa nhầm" lần sau):**

1. **Không có expiry trong header ⇒ `null`, không đoán.** `Cookie:` header thật **không mang** `Expires=`;
   nên đường paste cURL luôn cho `sessionExpiresAt: null` (= "unknown"). Giá trị 12h chỉ đến từ jar CDP
   của keeper. Đã ghi rõ trong code + UI (`unknown`, không phải `session cookie`).
2. **Floor guard 1 giờ, nhưng KHÔNG cắt giá trị đã hết hạn.** `<1h` ⇒ bỏ + `console.warn`
   (`SESSION_EXPIRY_BELOW_FLOOR`) vì đó là cookie nonce, không phải phiên. Giá trị **đã ở quá khứ** thì giữ:
   "phiên này chết" là thông tin thật và không thể gây storm.
3. **`wsUrl`-only update giữ giá trị cũ; cookie mới ⇒ thay (kể cả `null`).** Cùng luật với
   `cookieHarvestedAt` (§7.6): giá trị cũ mô tả **cookie cũ**, không được thừa hưởng.

**Lệch so với kế hoạch §25.4 (cố ý, 1 chỗ):** kế hoạch nói "thêm nhánh `aws-ds-access-token` vào
`parseCookieExpiry`". Tôi **không sửa** hàm đó mà viết `parseSessionCookieExpiry` riêng, vì `parseCookieExpiry`
nuôi `expiresAt`, mà `expiresAt` lại là cổng cứng trong `hydrate()` (⇒ 401 `SESSION_COOKIE_EXPIRED`) và trong
`stats().expired`. Đổi nó là **đổi hành vi auth** — đúng thứ §25.4/§25.6 cấm trong đợt này. Hai hàm trả lời
hai câu hỏi khác nhau ("có gì đó trong header chết chưa?" vs "phiên AWS chết khi nào?") và **cả hai vẫn tồn
tại**; đừng gộp lại.

**Bằng chứng đo trên dữ liệu thật** (4 profile, `node:sqlite` read-only — chỉ đọc `name`/`expires_utc`):

```
aws-ds-access-token TTL = 12.0h  (×4 profile, khớp §25.10)
đánh giá helper tại "now = hạn token − 11h" (tức 1h sau khi mint):
  sessionCookieExpiresAt → 11.00h còn lại        ← đúng
  min toàn bộ cookie     → −0.50h (coi như ĐÃ CHẾT sau 30 phút)   ← cái bẫy §25.4
```
Lưu ý phép đo: Chrome trên Windows để `cookies.value` **rỗng** (giá trị nằm ở `encrypted_value`), nên khi
đọc DB trực tiếp phải thay bằng marker; helper thật chạy trên object CDP (đã decrypt) nên không bị ảnh hưởng.

**Giới hạn đã biết (CỐ Ý không sửa ở bước này):**
- `stats().expired`, `describe().expired` và `hydrate()` (⇒ 401 `SESSION_COOKIE_EXPIRED`) **vẫn** dựa trên
  `expiresAt` (hạn sớm nhất trong header), không phải `sessionExpiresAt`. Đổi chỗ này là **đổi hành vi auth**
  — §25.4 chỉ cho phép persist + hiển thị. Đây là việc của đợt proactive (#3/#4/#5), cần operator duyệt.
- Máy này hiện **không** hiển thị được 12h: phiên harvest 2026-12-08 đã chết, và vault cũ chưa có field ⇒
  `/admin/api/sessions` sẽ in `unknown` cho tới lần harvest kế tiếp. Đó là "chưa có dữ liệu", **không**
  phải "code sai" — đừng "sửa" bằng cách bịa giá trị.
- Chưa test end-to-end qua HTTP thật (spawn gateway): phần nối dây được khoá ở mức unit
  (`put/describe`, `harvestSession`) + đọc code cho 2 endpoint. Nếu muốn cứng hơn, thêm một test khởi động
  gateway trong `test/unit` là đủ.

**Số liệu:** `npm test` **253/253 pass** · `npm run lint` OK · 5 extension OK · 33 file test.

---

### 26.4 V3 — lint bắt được import chết (xong) — **và một lỗ lớn hơn lộ ra**

**Đã đổi (3 file code + 1 test mới + `package.json`):**

| File | Thay đổi |
|---|---|
| `scripts/check-dead-imports.mjs` | **mới**: quét tĩnh `scripts/ src/ extensions/ bin/`, lấy specifier tương đối từ `from '…'`/`import('…')`, resolve tay + `existsSync`, in danh sách + `exitCode = 1` |
| `scripts/check-syntax.mjs` | **mới**: `CHECKED_FILES` (75 file) + spawn `node --check` **từng file**, pool 8 luồng (~3.7s) |
| `package.json` | `lint` = `check-syntax && check-dead-imports`; thêm `lint:syntax`, `lint:imports` |
| `test/unit/p1-hardening.test.mjs` | test R32 cũ đọc danh sách từ **chuỗi** `lint` trong `package.json` ⇒ nay đọc `CHECKED_FILES` (giữ nguyên ý định) |
| `test/unit/v3-lint-guards.test.mjs` | **5 test mới** (253 → 258) |

**🔴 Lỗ thật phát hiện khi nối dây (không có trong kế hoạch): `npm run lint` chỉ kiểm TRA 1 FILE.**

```
$ node --check ok.mjs bad.mjs   # bad.mjs = "const = ;"
exit 0                          ← im lặng
```
Node coi positional đầu là entry point, các tên sau thành `process.argv`. Nên danh sách 75 file trong
`scripts.lint` xưa nay chỉ có tác dụng với **`bin/quick-gateway`**; 74 file còn lại **chưa từng** được
syntax-check, dù test R32 (đếm "đủ file trong danh sách") vẫn xanh — nó chỉ kiểm *danh sách*, không kiểm
*node có đọc danh sách hay không*. Đây đúng họ lỗi của R39: **phép đo xanh vì nó không nhìn gì cả**. Đã đo
từng file một: **cả 75 file parse OK** ⇒ bật kiểm thật không làm đỏ gì hôm nay.

**Vì sao không dùng `import.meta.resolve()` hay `import()`** — đo lại lần nữa, đúng như §25.5:
`resolve()` trả URL cho path **không tồn tại** (bỏ sót đúng lỗi cần bắt); `import()` bắt đúng nhưng **chạy
module** (mạng, ghi file, `process.exit`) ⇒ không dùng được trong lint.

**Bẫy thứ hai, phải xử lý mới dùng được:** bản quét thô báo **chính nó** là 4 import chết, vì header của
file mô tả pattern (`from './x.mjs'`). Nên `check-dead-imports.mjs` **bóc comment** trước khi khớp
(`stripComments`, tôn trọng `'…'`/`"…"`/`` `…` ``). Có test riêng cho ca "comment trông như import".

**Nghiệm thu "phải đỏ" (chạy thật, không mô tả):**
```
$ cat > scripts/__tmp_dead_import.mjs  <<< "import { parseCurl } from './lib/curl-parse.mjs';"   # đúng hình dạng R39
$ npm run lint ; echo exit=$?
[dead-imports] 1 dead relative import(s):
  scripts\__tmp_dead_import.mjs: './lib/curl-parse.mjs' → scripts\lib\curl-parse.mjs does not exist
exit=1
$ rm scripts/__tmp_dead_import.mjs && npm run lint ; echo exit=$?      → exit=0
```

**Số liệu:** `npm test` **258/258 pass** · `npm run lint` OK (75 file + 74 import) · 34 file test.

---

### 26.5 V5 — tắt luồng ghi `ttl-events.jsonl` (xong)

| File | Thay đổi |
|---|---|
| `src/gateway/ttl-journal.mjs` | option `enabled` + `disabledReason`: `enabled=false` ⇒ **không append, không rotate, không stat**; sample vẫn vào RAM; `summarize()` thêm `writeEnabled`/`writeDisabledReason` |
| `src/server.mjs` | `readTtlJournalOptions(env)` (**export** để test) — mặc định **TẮT**, chỉ bật khi `QUICK_TTL_JOURNAL` ∈ `1/on/true/yes` (không phân biệt hoa thường) |
| `.env.example` | ghi `QUICK_TTL_JOURNAL=1` kèm lý do |
| `test/unit/v5-ttl-journal-off.test.mjs` | **3 test mới** (258 → 261) |

**Ba điều cố ý KHÔNG làm:**
1. **Không xoá file** `~/.quick-app2api/ttl-events.jsonl` (2 dòng) — đó là bằng chứng lịch sử; md5 trước và
   sau đợt này **giống nhau** (`c5d4f817…`), đã kiểm bằng tay.
2. **Không xoá code ghi** — chỉ gate. `enabled=true` vẫn ghi (có test), nên khi #3/#4/#5 mở lại thì bật
   bằng 1 biến môi trường, không phải viết lại.
3. **Không sửa nguyên nhân gốc** (`lastSuccessAt` là Map in-RAM). Đó là việc của đợt proactive: persist nó
   thì `blindGapMin` mới có nghĩa, và **chỉ khi đó** `usableSamples` mới > 0.

**Giới hạn:** `/admin/api/models → sessionTtl.writeEnabled` chỉ kiểm được ở mức unit — máy này có
`GATEWAY_ADMIN_PASSWORD` nên 2 endpoint admin trả `ADMIN_UNAUTHORIZED` khi tôi thử bằng curl. Đã boot thật
gateway (port 18991) để chắc `/health` 200 và file journal **không** đổi, rồi tắt; `state.json` cũng không
đổi (md5 giữ nguyên).

**Số liệu cuối đợt (sau vòng Neon):** `npm test` **262/262 pass** · `npm run lint` OK · 5 extension OK · 35 file test.

---

### 26.6 Neon review R40b — 6 lỗi thật, trong đó **1 lỗi tôi tự tạo ra khi sửa lỗi Neon bắt được**

Review độc lập (Neon) trên diff D-rẻ + V3 + V5. Kết quả: **6 điểm đúng** (đã sửa), **2 điểm bác bỏ bằng
phép đo**, 1 điểm "không đủ dữ liệu".

| # | Neon nói | Phán quyết | Bằng chứng / cách sửa |
|---|---|---|---|
| 1 | `aws-ds-access-token=T; Path=/; Expires=…` ⇒ `parseSessionCookieExpiry` trả `null` vì `Path` bị hiểu là "cookie mới" | 🔴 **ĐÚNG, bug thật** | Đo trước khi sửa: `Path=/` → `null`, `Domain=…` → `null`. Sửa: `COOKIE_ATTRIBUTES` (path/domain/samesite/secure/httponly/…) **không** đặt lại tên cookie. Test mới: Path+Domain+Secure+HttpOnly+SameSite xen giữa ⇒ vẫn ra đúng `Expires` |
| 2 | Floor guard nuốt phiên thật 1–59 phút ⇒ mất thông tin | 🟡 **ĐÚNG một nửa** | Giá trị vẫn **không lưu** (đó là ý §25.4: chặn storm). Nhưng nay **ghi lại lý do**: `sessionExpiryRejected: {code, remainingMin, at}` trong vault + `describe()` + drawer UI in `unknown (saw 45 min — refused as implausible)`. "Đã thấy 45 phút" ≠ "không biết gì" |
| 3 | `resolveSessionExpiresAt` không chặn `candidate <= now` | ⚪ **BÁC BỎ (cố ý)** | Giá trị đã ở quá khứ **không thể** gây storm, và nó là sự thật cần hiện: `sessionExpired` dùng nó để UI nói "expired". Thêm nữa `sessionCookieExpiresAt` **không bao giờ** trả giá trị quá khứ (`ms <= now` bị loại) ⇒ đường harvest không sinh ra ca này |
| 4 | Keeper bản cũ (không gửi `sessionExpiresAt`) sẽ **xoá** giá trị đúng trong vault | 🟡 **ĐÚNG, đã xử lý bằng cảnh báo** | Không "giữ giá trị cũ" vì giá trị đó mô tả **cookie cũ** — giữ lại là lạc quan sai. Thay vào đó: endpoint `/admin/api/keeper/session` **warn** khi thiếu field (`restart the keeper …`), và §26.3 đã ghi rõ `null` = unknown. Đo lại luật: `resolveSessionExpiresAt({explicit:null, cookieWasProvided:true, previous:future})` → `null` (đúng như thiết kế) |
| 5 | `expired` (cũ) và `sessionExpired` (mới) lệch nhau ⇒ monitor báo hết hạn giả mỗi 30 phút | ⚪ **BÁC BỎ bằng phép đo** | `expiresAt` = `min` các attribute **trong header**, mà header `Cookie:` thật **không có** attribute nào ⇒ đo trên 2 account thật: `expiresAt = null`, `expired = false`. Ca Neon mô tả cần một header có `Expires=` — không tồn tại trên máy này. Vẫn giữ 2 field và ghi rõ nghĩa từng field (§26.3) |
| 6 | Regex quét import bắt nhầm chuỗi/template chứa `from './…'` | 🔴 **ĐÚNG, đã thay cách làm** | Bỏ `stripComments + regex`, viết **tokenizer** (`word`/`string`/`punct`): chỉ `from` + STRING hoặc `import(` + STRING mới tính. Probe: log line, object key `from:`, method call `x.from('./y')`, template — **0 false positive** |
| 7 | `bin/quick-gateway` (không đuôi) không được quét | 🔴 **ĐÚNG** | Thêm `EXTRA_FILES = ['bin/quick-gateway']` — đây đúng là file mà import chết làm chết process lúc khởi động |
| 8 | Sửa test R32 sang `CHECKED_FILES` làm **nới lỏng** guard nếu không kiểm dây nối | 🔴 **ĐÚNG** | Thêm test: `package.json` `lint` **phải** gọi cả `check-syntax.mjs` và `check-dead-imports.mjs`, và **không** được quay lại dạng `node --check a b` |
| 9 | Tắt journal im lặng ⇒ mất dấu vết khi điều tra | 🟡 **ĐÚNG** | Thêm 1 dòng log lúc boot: `TTL journal writes disabled — <reason>`. Không hứa giữ được sample trong RAM qua restart (đó là bản chất, không phải bug) |
| — | Cần `domainMatches` để kết luận edge case dấu chấm | ⚪ Hỏi thêm | `scripts/lib/cdp-cookies.mjs`: bỏ `.` đầu rồi so `===` hoặc `endsWith('.'+target)` — `.quick.aws.com` khớp `quick.aws.com`, `evil.example` không |

**🔴 Lỗi tôi tự tạo khi sửa #6 (đáng ghi nhất):** bản tokenizer đầu tiên **phát ra cả token khoảng trắng**,
nên `export * from './x.mjs'` **không** bị bắt (`from` bị một token space chen giữa) trong khi fixture test
"1 import chết" lại dùng `import { x } from …` và **vẫn xanh** — vì tôi chỉ thử `import {…} from`, không thử
`export * from`. Phát hiện nhờ **probe tay** (chạy 6 dạng câu lệnh), không phải nhờ test. Bài học lặp lại
lần thứ năm: *test xanh chỉ đúng với đúng tập đầu vào tôi đã nghĩ tới*. Nay probe đó thành khẳng định:
1 test có cả `export * from`, `import('…')`, `import '…'`, và 4 dạng "trông như import nhưng không phải".

**Số liệu sau vòng review:** `npm test` **262/262 pass** (+1 test dây nối lint) · lint OK · 5 extension OK ·
`node scripts/check-dead-imports.mjs` = 75 file (đã gồm `bin/quick-gateway`).

---

### 26.7 Neon vòng 2 — 4 lỗi thật nữa, và một tuyên bố của tôi bị bác bỏ

Vòng 2 chỉ review phần vừa sửa. Kết quả: **4 điểm đúng (đã sửa)**, **1 điểm bác bỏ có phép đo**, **1 điểm
chấp nhận làm giới hạn**.

| # | Neon nói | Phán quyết | Bằng chứng |
|---|---|---|---|
| 1 | Regex literal chứa nháy (`/['"]/`) làm tokenizer hiểu là mở string ⇒ nuốt phần còn lại của file, **bỏ sót import chết phía sau** | 🔴 **ĐÚNG — bug thật, nặng nhất vòng này** | Repo **có** dạng này: `src/quick-wire/curl-capture.mjs:15-19`. Probe trước khi sửa: file có `/['"]/g` rồi `import … from './missing-after-regex.mjs'` ⇒ **0 phát hiện** (đáng lẽ 1). Sửa: `regexAllowed()` + `skipRegex()` (phân biệt `/` chia vs `/` regex theo token trước; tôn trọng `\\` và `[...]`, không bao giờ ăn hết file khi gặp `\n`). Test: regex + phép chia `10 / 2 / 5` + import chết phía sau |
| 2 | Tagged template `` from`./x` `` bị bắt nhầm là import | 🟡 **ĐÚNG (false positive)** | Tokenizer nay phát `type:'template'` riêng; `specifiersOf` chỉ nhận `type:'string'`. Đổi lại: `import(\`./x\`)` (hợp lệ) sẽ **không** được kiểm — ghi vào "giới hạn đã biết" |
| 3 | `Max-Age=` (giá trị rỗng) ⇒ `Number('') === 0` ⇒ "hết hạn 1970" | 🔴 **ĐÚNG** | Nay `value === ''` ⇒ bỏ qua attribute. Test riêng |
| 4 | RFC 6265 §5.3: `Max-Age` phải **thắng** `Expires`, không phải "cái nào sau thì lấy" | 🔴 **ĐÚNG** | Tách `foundMaxAge` / `found`, ưu tiên `Max-Age`. Test cả hai thứ tự |
| 5 | Lưu `sessionExpiryRejected` mà chỉ có `remainingMin` + `at` ⇒ 2 ngày sau UI in "saw 45 min" như đang đếm ngược | 🟡 **ĐÚNG về khả năng đọc sai** | UI nay in kèm mốc thời gian: `saw 45 min at <date> — refused`. Không thêm timestamp tuyệt đối của token vì đó là suy diễn (đã có `at` + `remainingMin` là đủ để tính lại) |
| 6 | Chuỗi nhiều `Set-Cookie` nối bằng `,` (khi lấy từ `headers.get('set-cookie')`) sẽ gộp cookie | ⚪ **BÁC BỎ bằng phép đo** | `Expires=Wed, 21 Oct 2026 07:28:00 GMT` **có dấu phẩy trong giá trị**. Tách theo `,` sẽ cắt đôi ngày ⇒ mất hạn hoàn toàn — tệ hơn lỗi đang bàn. Và không đường nào trong repo sinh ra chuỗi nối bằng `,`: paste cURL là 1 `Cookie:` header, keeper tự ghép bằng `; `. Đã thêm test **khoá** ca "dấu phẩy trong `Expires` phải parse đúng" để lần sau không ai "sửa" thành split(`,`) |
| 7 | Chưa đo `Max-Age` + `Expires` cùng tồn tại, `Max-Age` rỗng, `Expires` có dấu phẩy | 🔴 **ĐÚNG — tuyên bố cũ của tôi không đứng vững** | Cả 3 ca nay có test. Đây là lần thứ **sáu** liên tiếp "phép đo của chính mình" là chỗ sai: tôi từng khẳng định "regex literal chỉ là punct + word" — sai, vì regex chứa nháy mở luôn string |

**Giới hạn đã biết (ghi lại, không sửa):**
- Template literal lồng backtick trong `${}` (`` `${`x`}` ``) sẽ đóng token sớm ⇒ mất đồng bộ **phần còn lại
  của file đó**, tức có thể **bỏ sót** import chết. Hướng sai là "bỏ sót", không phải "báo nhầm" ⇒ không chặn
  ship, nhưng đừng tin tuyệt đối một file có template phức tạp.
- `import(\`./x\`)` không được kiểm (template ≠ string).
- Windows `existsSync` không phân biệt hoa/thường ⇒ import sai case lọt ở máy này, chết trên Linux.

**Số liệu:** `npm test` **262/262 pass** (test cũ được siết thêm khẳng định, không tăng số lượng) · lint OK ·
5 extension OK.

---

## 27. R41 — V1 ĐÃ CÓ GROUND TRUTH (2026-12-09, đo thật trên web app)

> **Câu hỏi §25.3 đã trả lời được, không cần operator.** Không đoán, không suy từ doc: mở `quick.aws.com`
> bằng chính profile đã đăng nhập, bơm `scripts/phase0-ws-tap.js` qua CDP `Runtime.evaluate`, bấm đổi chế độ
> trong UI, gửi **3 turn thật** (`smart`, `fast`, `balanced`), giải mã frame bằng `decodeQuickFrame` của repo.

### 27.1 Cách làm (để lần sau không phải mò lại)

```
1. keeper /refresh (headless)  → thất bại: SESSION_COOKIE_MISSING (AWS không mint lại cookie headless)
2. keeper /refresh mode=cdp-clean → Chrome thật mở quick.aws.com, chờ người đăng nhập
3. NHƯNG profile còn Google SSO ⇒ tự bấm link "Sign in" (href = profile.aws.amazon.com/#/discovery/
   quicksight?autologin=true) là AWS tự phát auth code ⇒ về quick.aws.com/sn/account/<id>/start, cookie
   `aws-ds-access-token` mint mới. Không nhập mật khẩu, không MFA (phiên Google còn sống).
4. Chrome của keeper tự harvest xong (state=live) ⇒ gateway có phiên thật.
5. Tự mở Chrome thứ hai trên cùng profile (`launchChrome` mode=harvest), inject tap, click chọn tier, gõ
   prompt, bấm "Send message"; đọc `window.__qsFrames` → base64 → `decodeQuickFrame`.
```
**Bài học nhỏ:** mọi thứ trên làm được **bằng script**, không cần người. Chỉ bước *mật khẩu/MFA* mới cần
người — và lần này không cần vì Google SSO còn hạn.

### 27.2 Payload THẬT của `user_message` (25 field, nguyên văn)

```json
{"type":"user_message","payload":{
  "traceId":"…","text":"Reply with exactly: ok","send_origin":"composer","had_physical_input":true,
  "appVersion":"qbiz-web-bridge","acp_first_text":1,"user_notification":1,"subtask_progress":1,
  "external_agent_sign_in":1,"recents_promotion":1,"self_registering_connectors":1,
  "message_id":"msg-e4199078","thread_id":"a40a2e14-…",
  "agent_mode":"balanced","thinking_effort":"off",
  "user_timezone":"Asia/Bangkok","user_locale":"en-US","custom_prompt":null,
  "chat_agent_id":"arn:aws:quicksight:us-east-1:412913209427:agent/SYSTEM",
  "auto_routing":false,"web_search_enabled":true,"direct_chat":false,
  "voice_mode":false,"voice_id":"matthew","tts_speed":1.1}}
```

**Ba tier đo được bằng cách bấm đúng 3 mục trong dropdown "effort" của UI:**

| UI | `agent_mode` | `thinking_effort` |
|---|---|---|
| Fast — "Quickest for everyday work (Haiku, GPT Luna, or similar)" | **`fast`** | `"off"` |
| Balanced — "A mix of speed and depth (Sonnet, GPT Terra…)" | **`balanced`** | `"off"` |
| Smart — "Deeper reasoning (Opus, GPT Sol…)" | **`smart`** | `"off"` |

### 27.3 Bốn kết luận (và ba điều KHÔNG được kết luận)

1. **`agent_mode` là enum tier, không phải tên model.** Giá trị thật: `fast` / `balanced` / `smart`
   (chữ thường). `quick-standard / quick-pro / quick-research` **không tồn tại trên wire** — đúng như §25.3
   nghi, nhưng cơ chế thì khác: không phải "không có field", mà là **field có, giá trị khác**.
2. **`thinking_effort` là STRING** (`"off"`), không phải số. Code ta đang plumb `thinkingEffort: 2`
   (§26.2 đo được `thinking_effort: 2`) ⇒ nếu ai bật, wire sẽ sai kiểu. **Đừng bật** cho tới khi capture
   được giá trị khác `"off"` (cần bật "Thinking: On" trong menu — chưa làm).
3. **Chọn agent ("Quick" mặc định) đi qua `chat_agent_id`** = ARN `arn:aws:quicksight:<region>:<awsAccountId>:
   agent/SYSTEM`. ARN **chứa AWS account id** ⇒ không hardcode được, phải suy từ `wsUrl`/session.
4. **Client thật gửi nhiều field ta không gửi**: `send_origin:"composer"` (ta gửi `"WEB_EXPERIENCE"`),
   `had_physical_input`, `acp_first_text`, `user_notification`, `recents_promotion`,
   `self_registering_connectors`, `custom_prompt`, `auto_routing:false`, `web_search_enabled:true`,
   `direct_chat:false`, `voice_mode:false`, `voice_id:"matthew"`, `tts_speed:1.1`. Ta gửi
   `subtask_progress:true`/`external_agent_sign_in:true` (kiểu boolean) — bản thật là `1`.

**KHÔNG kết luận được (đừng trích dẫn như đã đo):**
- **AWS có trả model khác nhau cho 3 tier hay không.** 3 turn 1 câu này **không** chứa `turn_usage` /
  `resolved_model_id` (không thấy `opus|claude|sonnet|haiku` trong 77 message đã giải mã). Muốn chốt phải
  có turn dài hơn hoặc bắt đúng loại frame — §25.3 đã cảnh báo đúng chỗ này.
- **"research" là gì.** Không có trong dropdown effort. Gần như chắc chắn là **agent khác** trong
  "Browse all agents" (§27.2: cơ chế `chat_agent_id`), tức là một *đường khác* chứ không phải `agent_mode`.
  Chưa mở danh sách đó ⇒ chưa biết ARN/điều kiện.
- **`thinking_effort` nhận những giá trị nào.** Mới thấy `"off"`.

### 27.4 Đề xuất mapping — **CHỜ OPERATOR DUYỆT, chưa đổi code**

`grep agent_mode` toàn repo vẫn = 0 mapping ⇒ hành vi hôm nay không đổi (đúng ràng buộc §25.3).

| Canonical | Đề xuất `agent_mode` | Ghi chú |
|---|---|---|
| `quick-standard` | `balanced` | "mix of speed and depth" — đúng nghĩa "standard" |
| `quick-pro` | `smart` | "deeper reasoning" — đúng nghĩa "pro" |
| `quick-research` | **bỏ** (hoặc alias `smart` + `web_search_enabled`) | **không có tier tương ứng**; quảng cáo nó là nói dối trừ khi tìm được agent Research thật |

Kèm theo (cùng một quyết định): sửa `CANONICAL_MODELS.contextWindow` — `256_000` cho pro/research là số
**chưa từng đo**; và quyết `minTier` (pro/research đang bị chặn khỏi tier `free` vì một khác biệt mà trước
đây tưởng không tồn tại — nay **có** tồn tại, nên câu hỏi là *map đúng* chứ không phải *gỡ*).

### 27.5 Phát hiện vận hành: `sessionExpiresAt` = null sau harvest thật

Harvest thật lúc 08:30Z ghi vault với **`sessionExpiresAt: null`** dù code mới đã có. Nguyên nhân **không**
phải bug: gateway + keeper đang chạy là **process cũ** (start 14:04, code sửa 14:15–15:05) ⇒ keeper cũ không
gửi field ⇒ gateway cũ bỏ qua. Đây đúng là ca "unit test không thấy được" — và là lý do §26.3 ghi "chưa test
end-to-end". Nay đã có **3 test contract** khoá đúng đường đó (`test/contract/keeper-gateway.test.mjs`):
push keeper → `/admin/api/sessions` hiện đúng 12h; giá trị <1h bị từ chối kèm lý do; endpoint operator cũng nhận.

**Việc operator cần làm (1 lệnh, vì tôi không có `GATEWAY_ADMIN_PASSWORD` của bạn):** `Ctrl+C` ở cửa sổ
`npm start` rồi chạy lại `npm start`; sau đó bấm **Refresh** một lần cho `ai.usage` ⇒ Sessions sẽ hiện
`Session expires` ≈ 12h. Phiên hiện tại vẫn dùng được ngay (cookie mint 08:30Z, hạn 20:30Z).

---

### 27.6 PHƯƠNG ÁN A ĐÃ THI HÀNH (2026-12-09) — và **turn thật chứng minh mapping có tác dụng**

> Operator duyệt A. Đây là phần **đổi hành vi** duy nhất của đợt; mọi thứ khác vẫn nguyên.

**Mapping đã chốt (đo được, không đoán):**

| Canonical | `agent_mode` | `minTier` | `context_window` |
|---|---|---|---|
| `quick-standard` | **`balanced`** | `free` | **`null`** (chưa từng đo) |
| `quick-pro` | **`smart`** | `plus` | **`null`** |
| `quick-research` | **`smart`** + `aliasOf: 'quick-pro'` | `plus` | **`null`** |

**🔴 Bằng chứng mạnh nhất — 3 turn THẬT qua code mới (không qua web UI), cookie+wsUrl thật:**

```
wire body: {"text":"USER: …","threadId":"","attachmentIds":[],"agentMode":"balanced"}
agentMode=fast      → usage.model="fast"     → resolvedModelId=us.anthropic.claude-haiku-5-5
agentMode=balanced  → usage.model="balanced" → resolvedModelId=us.anthropic.claude-sonnet-5-5
agentMode=smart     → usage.model="smart"    → resolvedModelId=us.anthropic.claude-opus-5-5
```
Hai điều được chứng minh cùng lúc: (a) field **được chấp nhận** và **có tác dụng** (AWS còn echo lại
`usage.model` = tier); (b) **`resolved_model_id` KHÁC NHAU theo tier** — đúng câu §27.3 để ngỏ, nay đã đo.
(`us.anthropic.claude-*-5-5` là id AWS tự báo; ghi ngày đo vì id upstream có thể đổi.)

**Đã sửa (7 file code):**

| File | Thay đổi |
|---|---|
| `quick-wire/quick-live.mjs` | `AGENT_MODES` + `AGENT_MODE_BY_MODEL` + `resolveAgentMode` (override chỉ nhận value thuộc enum) + `normalizeThinkingEffort` (chỉ nhận **string**); `QuickLiveCodec({agentModeMap})` thêm `agentMode` vào body; `createQuickLiveFetch` mặc định `thinkingEffort='off'` (giá trị client thật luôn gửi) và **cảnh báo silent fallback** khi `turn_usage.payload.model ≠ agent_mode` đã gửi |
| `gateway/state.mjs` | `CANONICAL_MODELS` theo bảng trên + `canonicalModelTarget()` (alias → target) |
| `quick-provider.mjs` | so sánh attribution dùng `canonicalModelTarget(requestedModel)` ⇒ `quick-research` không bị `QUICK_MODEL_STRICT` giết oan. **Chỉ 5 chỗ so sánh, không chạm nhánh auth** |
| `transport-registry.mjs` | nhận `agentModeMap`, truyền vào codec |
| `server.mjs` | `readAgentModeMap(env)` (`QUICK_AGENT_MODE_MAP`): JSON hỏng ⇒ **throw lúc boot**; value ngoài enum ⇒ **warn + DROP** |
| `http/openai-mapper.mjs` | `/v1/models` thêm `agent_mode`, `alias_of`; `context_window: null` |
| `.env.example` | ghi rõ mapping + id upstream đo được + cảnh báo alias/strict |

**Neon vòng 3 — 5 câu, và chỗ tôi KHÔNG làm theo:**

| # | Neon | Phán quyết |
|---|---|---|
| Q1 | Alias + strict sẽ giết request `quick-research` ⇒ sửa so sánh theo alias target | ✅ **LÀM THEO** (đúng, và chỉ 1 helper + 5 chỗ so sánh) |
| Q2 | Nên gửi `thinking_effort:"off"` mặc định | ✅ **LÀM THEO** — bỏ trống = để AWS tự đổi default |
| Q3 | Hạ `minTier` về `free` vì chưa đo account free | ⚠️ **KHÔNG làm theo** — `isAccountEligible` đã có **escape hatch**: account được coi là eligible ngay khi model đó `verified` trên nó (Admin → Models → test). Giữ `plus` = vẫn có rào (guard R2) mà **không chặn cứng** thứ chưa đo. Hạ về `free` sẽ bỏ luôn guard đó và để account free bắn turn có thể fail |
| Q4 | `context_window` 128k chưa đo ⇒ bỏ/null | ✅ **LÀM THEO** — `null` (giữ key, không nói dối) |
| Q5 | Log khi upstream echo khác tier đã gửi | ✅ **LÀM THEO** — warn 1 lần/turn, đặt trong `quickLiveFetch` (cùng file, không đụng provider/auth) |

**Mutation matrix — mỗi bản vá bị phá thì test phải đỏ (đã chạy, rồi khôi phục md5):**

| Phá gì | Kết quả |
|---|---|
| bỏ alias-aware attribution ở provider | 🔴 đỏ: "strict attribution accepts quick-research" |
| bỏ default `thinking_effort='off'` | 🔴 đỏ: frame không còn `thinking_effort` |
| bỏ `agentMode` khỏi body codec | 🔴 đỏ **4 test** (unit + E2E + fallback detector) |

**Số liệu:** `npm test` **275/275 pass** (+10 test mới cho V1) · lint OK · 5 extension OK.

**Còn lại (ghi rõ, không giả vờ đã xong):**
- `context_window` thật của từng tier: **chưa đo** (giờ trả `null`, trung thực).
- Account tier `free` có dùng được `smart` không: **chưa đo** (máy này chỉ có 1 account `plus`). Cách đo khi có account
  free: Admin → Models → test, hoặc gửi 1 turn `quick-pro` trên account free.
- `thinking_effort` ngoài `"off"`: **chưa capture** (cần bật "Thinking: On" trong menu effort).
- Code mới **chưa có hiệu lực trên máy** cho tới khi `npm start` lại (§27.5).

---

## 28. BÀN GIAO R41 — ĐỌC MỤC NÀY TRƯỚC KHI LÀM GÌ (2026-12-09)

> **⚠️ MỤC NÀY ĐÃ BỊ §29 THAY THẾ (R42, 2026-12-10)** — giữ nguyên làm lịch sử: nó là danh sách đầy đủ
> lúc bàn giao R41, và §29 là phán quyết trên chính danh sách đó. Đừng đọc §28.1 như việc phải làm.
> **Trạng thái lúc R41:** đợt §25 xong **5/5**; V1 đã thi hành theo **phương án A** (§27.6).
> **Code không còn nợ.** Test: **275/275** · lint OK · 5 extension OK · repo không có file rác.
### 28.1 Việc còn lại, theo đúng thứ tự nên làm

| # | Việc | Phán quyết **R42** | Ghi chú |
|---|---|---|---|
| **1** | Restart gateway+keeper + harvest lại phiên | ✅ **XONG 2026-12-10** | Restart 02:18Z (log có `TTL journal writes disabled`) · harvest `cdp-clean` 02:33Z **tự động, không cần bấm gì** (keeper tự bấm luồng "Sign in", Google SSO còn sống) · `sessionExpiresAt` = `2026-12-10T14:33:28.699Z` (11.99h) · 1 turn thật PASS 02:34Z. **Nghiệm thu D-rẻ ĐẠT** |
| **2** | Capture `thinking_effort` khác `"off"` | 🟡 **LÀM KHI CẦN** | Không phải nợ. Chỉ làm nếu hằng ngày thật sự cần extended thinking qua API. Recipe sẵn ở §28.3. **Không được đoán giá trị** — enum lạ ⇒ AWS silent-fallback |
| **3** | "Research" thật là gì (`chat_agent_id` ARN) | ⛔ **KHÔNG LÀM** | Giữ `quick-research` = alias của `quick-pro` (quyết định R42: **không** đổi hành vi API khi chưa có nhu cầu). Đi đào ARN của một agent có thể đổi bất kỳ lúc nào là đốt thời gian; nếu cần thật thì đó là *việc mới*, mở bằng `chat_agent_id` chứ không phải `agent_mode` |
| **4** | `context_window` thật | ⛔ **KHÔNG LÀM** | `/v1/models` trả `null` là **trung thực**. 1 user: gặp 400 thì cắt prompt là đủ; AWS đổi limit âm thầm nên số đo sẽ mục. Ghi thành giới hạn đã biết |
| **5** | Account tier `free` có dùng `smart`? | ⛔ **KHÔNG LÀM** | Máy chỉ có 1 account `plus`; `minTier:'plus'` + escape hatch `verified` đã đủ. Tạo account phụ để đo một nhánh không ai dùng = bảo trì vô ích |
| **6** | Đưa harness `node:vm` vào repo thành test | 🟡 **TUỲ CHỌN** (~45') | Giá trị **chỉ** xuất hiện khi sửa 1 trong 2 snippet tap. Hiện tại test khoá *pattern*, phần *execution* không có test — nêu rõ là **lỗ test duy nhất**, không phải lỗi tính năng |

### 28.2 Đợt proactive refresh — 🔴 **ĐÃ HUỶ ở R42** (trước đây là "cố ý hoãn", §25.6)

> 🔴 **[R42 — ĐỔI TỪ "HOÃN" SANG "HUỶ"]** Neon (review R42, §29) kết luận đợt này **không nên làm**, và lý do
> không phải "chưa có thời gian":
>
> 1. **Điều kiện mở lại cũ là một VÒNG LẶP CHẾT.** "≥5 mẫu TTL usable" đòi `lastSuccessAt` persist, mà
>    persist `lastSuccessAt` **chính là** #4 của đợt đang bị hoãn. Đo lại: `blindGapMin` lấy từ `Map`
>    in-RAM ⇒ reset mỗi restart ⇒ `usableSamples: 0` **vĩnh viễn**. Đề xuất "chỉ ghi `lastSuccessAt` lúc
>    401" của tôi **cũng không phá được** vòng: gateway restart *trước* khi gặp 401 là chuyện thường với
>    app local Windows, RAM đã trắng nên tại lúc 401 không có mốc thành công nào để ghi. Nếu ai đó vẫn
>    muốn phá vòng: persist ở nhánh **200 OK** với **throttle 10 phút** (≤6 lần ghi/giờ, sai số vô nghĩa
>    so với TTL 12h) — nhưng chỉ để **quan sát**, không cần auto-refresh.
> 2. **Lợi ích thật ≈ 0.** Không có refresh token ⇒ hết hạn đằng nào cũng phải mở Chrome. Biết trước 10
>    phút không giảm một bước thao tác nào, và nếu lúc đó đang họp/ngủ thì cảnh báo trôi vào hư vô.
> 3. **Chi phí thật > 0 và rơi đúng chỗ nguy hiểm:** chạm nhánh auth đã gây bug Google 3 lần.
>
> ⇒ **Giải pháp đúng: chấp nhận fail-rồi-harvest.** 401 là báo lỗi rõ + 1 lệnh harvest (~10 giây, §28.3).
> Chỉ trả chi phí đúng lúc cần dùng. **Mở lại đợt này chỉ khi** có bằng chứng §29.2-1 (cùng một lỗi auth
> chặn việc ≥2 lần) hoặc §29.2-3 (AWS cắt phiên sớm hơn 12h, đo được).

### 28.3 Recipe "tự chạy" — lái web app bằng CDP (đã dùng thật ở §27.1)

Không cần operator nếu profile **còn Google SSO**. Kiểm tra trước:

```powershell
node --input-type=module -e "import {detectGoogleSession} from './src/keeper/google-session.mjs';import path from 'node:path';console.log(detectGoogleSession(path.join(process.env.LOCALAPPDATA,'quick-app2api','profiles','acc_28bb7386cd64')).hasGoogleSession)"
```

Nếu `true` (hoặc `null` = không đọc được DB, được phép thử):

```powershell
# 0) token keeper + trạng thái
$t = Get-Content ~/.quick-app2api/keeper.token
curl -s -H "authorization: Bearer $t" http://127.0.0.1:18993/status

# 1) headless refresh thường KHÔNG mint lại được cookie (đo rồi: SESSION_COOKIE_MISSING)
curl -s -X POST -H "authorization: Bearer $t" -H "content-type: application/json" `
     -d '{"accountId":"acc_28bb7386cd64","mode":"cdp-clean"}' http://127.0.0.1:18993/refresh

# 2) keeper mở Chrome ở https://quick.aws.com (trang marketing, chưa đăng nhập).
#    Đọc port từ: $env:LOCALAPPDATA\quick-app2api\profiles\<accountId>\DevToolsActivePort
#    Rồi attach CDP và bấm link "Sign in" (href = profile.aws.amazon.com/#/discovery/quicksight?autologin=true)
#    ⇒ Google SSO còn sống thì AWS tự mint cookie mới, KHÔNG cần mật khẩu/MFA.
#    Keeper tự phát hiện và harvest (state=live).

# 3) Tự mở Chrome thứ hai trên CÙNG profile khi cần đổi tier/gửi tin:
#    dùng launchChrome() + CdpConnection của repo (src/keeper/chrome.mjs, src/keeper/cdp.mjs),
#    bơm scripts/phase0-ws-tap.js bằng Runtime.evaluate, đọc window.__qsFrames (base64)
#    → decodeQuickFrame() để lấy payload thật.
```

**Bẫy đã gặp (đừng mất thời gian lại):**
- Script chạy `process.exit()` ⇒ Chrome con bị kill luôn. Muốn Chrome sống thì giữ process (setInterval).
- Node trên Windows: `/tmp/x` = `<ổ hiện tại>:\tmp\x` — dùng đường dẫn tuyệt đối.
- Frame đi ra là **binary EventStream** (opcode 0x2), không phải text: phải `decodeQuickFrame`.
- `agent_mode` **chữ thường**; `thinking_effort` là **string**; `quick-*` **không tồn tại** trên wire.

### 28.4 Bẫy trong repo — đừng "sửa nhầm"

| Đừng làm | Vì sao |
|---|---|
| Gộp `parseCookieExpiry` với `parseSessionCookieExpiry` | hàm đầu nuôi `expiresAt` → `hydrate()` → **401** (nhánh auth). Hàm sau chỉ là metadata (§26.3) |
| Đổi `stats().expired`/`hydrate()` sang `sessionExpiresAt` | đổi hành vi auth; để đợt proactive |
| Điền lại `context_window` 128k/256k | **chưa từng đo**; client thật cắt/nén prompt theo số đó (§27.6) |
| Tách `parseSessionCookieExpiry` theo dấu `,` | `Expires=Wed, 21 Oct 2026 …` **có dấu phẩy**; đã có test khoá |
| Quay lại `"lint": "node --check a b c"` | Node chỉ kiểm **file đầu**; đã có test chặn |
| Bỏ `AGENT_MODE_MAP` validation (cho giá trị lạ đi qua) | AWS silent-fallback ⇒ "đổi mà không đổi" |
| Tin `sample.everything` xanh khi chưa chạy mutation | đã 6 lần "phép đo của chính mình" là chỗ sai (§26.4, §26.6, §26.7) |

### 28.5 Bản đồ tài liệu của đợt này

| Cần gì | Mục |
|---|---|
| V1: ground truth `agent_mode` + payload 25 field + 3 model thật | **§27.2, §27.6** |
| V1: recipe CDP để tự capture | **§27.1, §28.3** |
| D-rẻ: `sessionExpiresAt`, floor guard, luật giữ/không giữ | **§26.3** |
| V3: lint mới + lỗ "`node --check` chỉ kiểm 1 file" | **§26.4** |
| V5: tại sao journal tắt mặc định | **§26.5** |
| Neon review 2 vòng (9 lỗi thật, 2 điểm bị bác bỏ bằng phép đo) | **§26.6, §26.7** |
| Việc đã chốt **không** làm | **§24.5, §25.6, §28.2** |

---

## 29. R42 — REVIEW CỦA NEON: PHẦN LỚN "VIỆC CÒN DỞ" **KHÔNG CẦN LÀM** (2026-12-10)

> Đây là mục **hiện hành** thay cho §28.1. §28 giữ nguyên làm lịch sử (danh sách đầy đủ lúc R41); §29 là
> phán quyết trên chính danh sách đó. **Đọc mục này trước khi mở IDE.**
>
> Bối cảnh: toàn bộ §24/§25 xong, 275/275 test, và **hai người (operator + reviewer) đều nghi ngờ** rằng
> phần còn lại là "nợ" trong khi thực tế phần lớn là **việc tự tạo**. Câu hỏi đặt cho Neon không phải
> "làm thế nào" mà **"có cần làm không, và nếu bỏ thì rủi ro gì"**.

### 29.1 Nghiệm thu đã chạy thật (đừng đo lại)

| Bằng chứng | Giá trị đo được |
|---|---|
| Restart code mới | `2026-12-10T02:18Z`, log boot có `TTL journal writes disabled — QUICK_TTL_JOURNAL is not enabled` (§26.5 có hiệu lực) |
| `keeper.launch` | `mode:"cdp-clean"`, `profileState:"reused"`, `googleSession.hasSession:true` (12 tên), `debugPort:true` |
| `keeper.signin_flow` | 2 transition: `/sn` (3.1s) → `/sn/account/412913209427/start` (10.9s) · `firstIdpAtMs: null` ⇒ **không đi qua IdP** (Google SSO tự mint, không mật khẩu/MFA) |
| `keeper.session_imported` | `2026-12-10T02:33:45Z`, `cookies:10`, `hasWsUrl:true`, **`sessionExpiresAt:1796913208699`** |
| `SessionVault.describe()` | `sessionExpiresAt` = `2026-12-10T14:33:28.699Z` (**còn 11.99h**) · `expiresAt:null` · `sessionExpired:false` · `sessionExpiryRejected:null` |
| Turn thật qua gateway | `quick-standard` → `"ok"` · `usage: 70625 prompt / 4 completion` (`cached_tokens: 33569`) · **không** có warn "upstream echo khác tier" ⇒ `agent_mode:"balanced"` được chấp nhận |
| Keeper sau khi xong | `state:"live"`, `busy:false`, Chrome đã thoát (port CDP đóng), `profile_compacted` thu hồi 106.5 MB |

**Ba điều được chứng minh cùng lúc:** (a) D-rẻ hoạt động **end-to-end** trên máy thật (đây là ca "unit
test không thấy được" mà §26.3/§27.5 đã cảnh báo); (b) `expiresAt` vẫn `null` **đúng thiết kế** (header
`Cookie:` không mang `Expires=`) ⇒ 2 field không hề mâu thuẫn; (c) **harvest hoàn toàn tự động** — operator
không phải bấm gì, chỉ cần Google SSO còn sống. Đây là lý do **proactive refresh càng không cần**.

### 29.2 Ba dấu hiệu DUY NHẤT được phép mở lại code

Ghi vào đây để lần sau không quay lại theo cảm hứng. Đếm bằng tay trong 1 file text, không cần tool.

1. **Cùng một lỗi chặn việc lặp ≥ 2 lần** và mỗi lần tốn > 5 phút xử lý (không tính edge case tự nghĩ ra).
2. **Ma sát vận hành vượt ngưỡng đo được:** (harvest + xử lý tay) làm đứt mạch **≥ 3 lần/tuần** hoặc
   **> 5 phút/ngày** — đếm thật, không ước lượng.
3. **Vỡ hợp đồng ngoài hoặc lộ bí mật:** AWS/Google đổi cơ chế làm gateway **chết hẳn**, **hoặc** kiểm log
   thật thấy token/secret lọt ra ngoài.

Ngoài 3 dấu hiệu trên ⇒ **không sửa code**. Sửa doc thì được (ghi một dòng vào mục này).

### 29.3 Ba quan sát về môi trường (Neon: nghiêm trọng hơn mọi việc trong backlog)

1. ~~**Repo KHÔNG có git**~~ → **ĐÃ SỬA 2026-12-10 (R42): commit đầu `23bc2df`, 133 file, `main`.**
   Bối cảnh: trước đó 32k dòng JS, 275 test, 6 vòng review mà **không có VCS**; thủ tục "mutation testing"
   là sửa tay → chạy → khôi phục → **so md5**. Nay vòng đó là `git diff` + `git restore` (đã thử, §29.5).
   `.gitignore` chặn: `.env`, `curl*.txt`, `*.har`, `*.log`, `.pi/`, `docs/.backup/`, `node_modules/`.
   Đã kiểm trước khi commit: quét `aws-ds-access-token=`, `mbtc=`, `AKIA…`, private key = **0 hit thật**
   (chỉ placeholder trong doc/test) và vault (`~/.quick-app2api`) **nằm ngoài repo**.
2. **Phiên chết mỗi 12 giờ** ⇒ đây là **nhịp vận hành hằng ngày**, không phải sự cố. Với Google SSO còn
   sống thì chi phí ~10 giây và **tự động** (§29.1); khi SSO hết hạn mới cần mật khẩu/MFA.
3. **Mọi nghiệm thu dựa trên 1 account `plus` trên 1 máy**, không CI, không môi trường thứ hai. Vì thế
   "275/275 PASS" là bằng chứng về **đơn vị**, không phải về **hệ thống** — đúng loại ảo giác đã gây 6 lần
   "phép đo của chính mình sai".

### 29.4 Đóng băng cái gì, giữ cái gì

**Tiêu chí (Neon):** *thiệt hại khi sai có chạm bí mật/tiền/dữ liệu không, hay chỉ tốn 10 giây chạy lại?*

| Hạng mục | Phán quyết | Ghi chú |
|---|---|---|
| Tokenizer `check-dead-imports.mjs` | 🧊 **ĐÓNG BĂNG** (không mở rộng; **không xoá**) | Đã bắt được lỗ thật (`/['"]/` nuốt file) nên **không** xoá; nhưng đừng thêm tính năng. Nếu cần chính xác hơn thì dùng `eslint`/`knip`, đừng tự viết tiếp |
| Telemetry `keeper.launch` / `signin_flow` | 🧊 **ĐÓNG BĂNG** | Đã trả xong câu hỏi "CDP có phải thủ phạm" (§23); observability cho 1 khán giả thì không mở rộng thêm |
| Test "3 bản sao `MBTC_PATTERN` giống nhau từng ký tự" | 🧊 **ĐÓNG BĂNG** | Giữ (nó là guard thật), nhưng đừng đi tiếp hướng "test để đồng bộ bản sao" — nếu đụng snippet thì thay bằng harness chạy thật (§29.5) |
| `detectGoogleSession` đọc SQLite `Cookies` của Chrome | 🧊 **ĐÓNG BĂNG** | Đánh cược schema nội bộ + phải `cast(expires_utc as text)` vì tràn số. Nó fail-open **đúng chủ ý**; đừng "siết" nó thành cổng cứng |
| Lõi `MBTC_PATTERN` + `redactSecrets` | 🟢 **GIỮ, được phép sửa** | Chặn lộ secret ra log/file — đây là lý do chính đáng để phức tạp |
| Tách `parseCookieExpiry` (cổng 401) vs `parseSessionCookieExpiry` (metadata) | 🟢 **GIỮ nguyên ranh giới** | Tách "dữ liệu điều khiển auth" khỏi "số hiển thị" là kỷ luật đúng. **Đừng gộp** kể cả khi trông trùng lặp |
| `Handoff.md` | 🔴 **NGỪNG mở rộng** | 1882 dòng ⇒ mục đích "nhật ký review từng dòng" đã hoàn thành nhiệm vụ. Từ nay: chỉ §0 + §29 + mục mới khi có quyết định |

### 29.5 Việc còn lại — ⚠️ **ĐÃ BỊ §31 THAY THẾ** (giữ làm lịch sử R42: `git init` đã xong)

| # | Việc | Vì sao | Công |
|---|---|---|---|
| ~~1~~ | ~~`git init` + commit snapshot~~ | ✅ **XONG 2026-12-10** — commit **`23bc2df`**, 133 file, nhánh `main`, identity `krkic`. Đã thử vòng lặp thay thế md5: sửa 1 file → `git diff --stat` (thấy đúng 1 dòng) → `git restore` → `git status` sạch. `.pi/` + `docs/.backup/` nằm trong ignored, vault **ngoài** repo | 5' |
| 2 | Harness `node:vm` → `test/unit` | **Tuỳ chọn**: chỉ đáng khi sửa 1 trong 2 snippet tap. Lỗ *test* duy nhất, không phải lỗi tính năng | ~45' |

**Đã bị loại khỏi backlog ở R42:** đo `context_window` · test account tier `free` · đào `chat_agent_id`
ARN của "Research" · proactive refresh (§28.2). **Giữ alias `quick-research` → `quick-pro`** — operator
quyết định **không** xoá: đó là thay đổi hành vi API, và hiện **không có nhu cầu thật** (Neon đề nghị xoá;
phán quyết R42: ghi chú thay vì đổi hành vi).

### 29.6 Câu trả lời của Neon, nguyên văn phần quan trọng

> *"32k dòng JS, 1882 dòng handoff, tokenizer tự viết và 6 lần tự đo sai liên tiếp là dấu hiệu rõ của bệnh
> xây hạ tầng để né dùng thật. Bạn đang tối ưu cho nỗi sợ tưởng tượng thay vì ma sát thực tế."*

> *"Cảnh báo trước 10 phút cho 1 người dùng là cảm giác an toàn giả tạo."*

> *"Điều kiện ≥5 mẫu TTL usable là vòng lặp chết."*

Được ghi lại vì các kết luận này **đã bị bác bỏ/đồng ý bằng lập luận + phép đo**, không phải bằng uy tín —
đúng quy ước của file này.

---

### 29.7 Đối chiếu Admin UI với `gemini-app2api` (2026-12-10) — 3 nguồn review, và 3 chỗ **tôi** sai

> Cách làm: đo bằng script (2 repo cùng máy), rồi đưa Neon và **quick-pro** (qua gateway của chính dự án —
> dogfood) phán quyết độc lập. Script đo là tạm, đã xoá; số liệu nằm ở đây.
> **Bài học lặp lại lần thứ 7:** cả hai reviewer đều đúng ở chỗ tôi tưởng mình đúng.

**Số đo:**

| | gemini-app2api | quick-app2api |
|---|---|---|
| `index.html` | 22 dòng | 29 (thêm `keeper-dialog` + `keeper-blocked-dialog`) |
| `app.js` | 2374 dòng · 220 hàm | 2990 dòng · 110 hàm |
| Phân phối độ dài hàm | p50 **7** · p90 **32** · max **86** · **0** hàm ≥150 | p50 **20** · p90 **77** · max **357** · **5** hàm ≥150 · 2 ≥250 |
| Hàm dài nhất | `renderAccountDrawer` 86 | `keeperWaitForSession` **357**, `openAddAccountDialog` 255, `loadSessionStatus` 219 |
| `styles.css` | 2692 dòng · 259 class | 2683 dòng · 256 class (diff: 9 dòng `.oauth-manual-*`) |
| Class dùng / không dùng | 238 / 5 (`compact-*`, `drawer-model-telemetry`…) | **124 / 136 (53%)** — chỉ ~30 thuộc tính năng gemini-only |
| Test DOM | 16 spec Playwright | **0** |

**Bảng phán quyết (ai đúng):**

| # | Tuyên bố | Phán quyết | Bằng chứng |
|---|---|---|---|
| 1 | `styles.css` **MD5-identical** (doc quick tự khẳng định) | 🔴 **DOC SAI** | `9bb5fb2d…` vs `1d71998a…`; khác đúng 9 dòng `.oauth-manual-callback/.oauth-manual-body/.oauth-callback-row` — tính năng quick **không dùng** (grep = 0). Đã sửa §0.1 |
| 2 | "skip-link chết" (Neon) | ⚪ **Neon SAI** | `.skip` + **`.skip:focus{top:8px}`** có đủ (styles.css:366); đích `#main` **có thật** và có `tabindex="-1"` ở cả 2 view (app.js:327, 2822) ⇒ hoạt động thuần CSS/HTML. *(quick-pro đúng khi đòi kiểm đích — nay đã kiểm.)* Ghi chú: `id="main"` **trùng ở 2 view** (loại trừ nhau, nhưng nếu cùng mount là sai) |
| 3 | "chỉ 1 handler Escape ⇒ đóng nhầm lớp" (Neon) | 🟡 **Neon SAI một phần, quick-pro ĐÚNG** | Handler toàn cục chỉ `closeAccountDrawer()`; 2 dialog dùng native `cancel` + `preventDefault` + `close()` + guard `isCurrent()`/`AbortSignal` (R16-A/R17-3). **Nhưng** Esc vẫn bắn `keydown` lên `document` ⇒ đóng **cả** drawer phía sau, và **không hề có** backdrop-click handler ⇒ comment *"Esc/backdrop behave exactly like Close"* **nói quá** |
| 4 | "+26% dòng nhưng nửa số hàm ⇒ God-function" (Neon) | 🟢 **Kết luận ĐÚNG, cách chứng minh SAI** | Trung bình dòng/hàm là metric vô nghĩa (tôi đo 10.3→23.9 = 2.3×, Neon 13.6→40.4 = 3×, **cả hai sai**). Phân phối mới là bằng chứng: quick có **5 hàm ≥150 dòng, max 357**; gemini **0** |
| 5 | "hơn nửa CSS chết do bê nguyên" (Neon) | 🟢 **ĐÚNG** | 136/256 = 53%. Cách chia nhóm của tôi (~30 thuộc tính năng gemini, ~106 chết thật) **không bác bỏ** "bê nguyên" — quick-pro đúng: cả 136 đều đến từ file bê sang. Grep tĩnh bỏ sót class dựng động, nhưng chỉ có **7** template `class:`…`${}` nên sai số nhỏ |
| 6 | Đổi asset `/admin/styles.css` → `./styles.css` (Neon khuyến nghị, **tôi đã đồng ý**) | 🔴 **CẢ HAI SAI** | Server phục vụ **đúng** `/admin` (không trailing slash, **không** redirect — `server.mjs:65`). `./styles.css` resolve thành `/styles.css` ⇒ **404** ⇒ sửa theo Neon là **tự tay làm sập console**. quick-pro cảnh báo đúng. Muốn relative thì phải thêm redirect `/admin` → `/admin/` **trước** (2 dòng `server.mjs`, không làm khi đóng băng) |
| 7 | `body.drawer-open` toggle chết (Neon) | 🟢 **ĐÚNG** | app.js:2724/2419 toggle, **không CSS nào** định nghĩa (cả 2 repo) ⇒ không scroll lock |
| 8 | Esc trong keeper dialog **giữ run** là đúng? | 🟢 **ĐÚNG, có điều kiện** | Tiêu chí (quick-pro): Esc rẻ/dễ bấm nhầm nên **không bao giờ** gây tác dụng không đảo ngược; kill Chrome phải là nút riêng. Điều kiện "run vẫn thấy và mở lại được" — đã có `keeper-run-banner` (R17-3: `pagehide` không kill Chrome) |

**Đã sửa ở lượt này (`styles.css`, 2 dòng + comment):**
```css
html { scrollbar-gutter: stable; }        /* không nhảy layout khi scrollbar biến mất */
body.drawer-open { overflow: hidden; }    /* nối dây cho toggle đã có sẵn trong app.js */
```
Chỉ **một** chỗ gỡ class (`closeAccountDrawer`) ⇒ không thể kẹt scroll lock.

**Giới hạn đã biết — KHÔNG sửa khi đóng băng (ghi kèm patch nếu cần):**
- Esc khi dialog modal đang mở cũng đóng drawer phía sau ⇒ `closeAccountDrawer({restoreFocus})` có thể trả focus về card **sau** modal. Patch 1 dòng: `if (document.querySelector('dialog[open]')) return;` trong handler `keydown` (app.js:2986).
- Không có backdrop-click để đóng dialog (comment nói có).
- `id="main"` trùng ở 2 view.
- 136/256 class CSS không dùng + 5 hàm ≥150 dòng trong `app.js`: dọn/refactor cần **DOM test trước** — đây là món đáng mượn từ gemini (Playwright) hơn là mượn tính năng.
- Không có `export-diagnostics` / `export-requests` / `localStorage` cho filter ⇒ F5 mất filter, và tự debug phải copy tay.
- **Extensions:** `test:extensions` chỉ kiểm `package-meta.json` + entry file tồn tại, **không chạy** extension. "5 extension PASS" = *entry-only*; quick **không có** test extension nào (gemini có 10 file `*-extension.test.mjs` / `*-package-build.test.mjs`).

**Quan sát vận hành phát sinh (đáng nhớ):** một request `quick-pro` fail `UPSTREAM_SESSION_EXPIRED` **không phải vì phiên `ai.usage` chết** — pool chọn `acc_1094cfbec688` (alphajump, cookie `signed_in` nhưng đã cũ từ 2026-12-08) vì nó có `lastUsedAt` cũ nhất; AWS trả 302. Sau đó gateway ghi `authState: reauth_required`, keeper auto_refresh đúng và báo `SESSION_COOKIE_MISSING` (profile không còn Google SSO), và **request lần hai đi đúng account sống** ⇒ `isAccountEligible` (state.mjs:212) loại `reauth_required` nên hệ thống **tự lành sau 1 request**. Giá phải trả: **1 request hỏng mỗi account chết chưa bị đánh dấu**. Máy này có **4 account** trong `state.json`. ⚠️ **[ĐÍNH CHÍNH §29.8] câu "2 account còn lại là sót lại từ đợt verify R36" là SAI** — `legend961` (`acc_d7623d5b9cd7`) và `hn96` (`acc_dc68f3bce1c7`) do **operator tự thêm**; giờ tạo chỉ trùng cửa sổ §23.5 nên tôi suy đoán sai từ tương quan thời gian (đúng loại lỗi "phép đo của chính mình" lần thứ 8). Cả 2 **đã hồi sinh 08:32–08:34Z** và đang `live` ⇒ **không xoá**; chỉ còn hạn chế là tier chưa verify.

### 29.8 Hồi sinh account chết: 3 mức, và **keeper KHÔNG tự bấm "Sign in"** (2026-12-10)

> Bối cảnh: operator hỏi "2 account `legend961`/`hn96` có tự chạy lại được không". Trả lời ngắn: **được, và
> đã làm xong trong 3 phút** — nhưng phải thêm **1 bước CDP click** mà keeper không có. Đồng thời 2 câu
> trong doc bị đính chính (§0.2 số account, §26.2 "sót lại từ R36").

**Trước khi sửa: đo cái gì quyết định đường đi** (`detectGoogleSession` trên 4 profile — chỉ đọc):

| profile | Google SSO | cookie DB mtime |
|---|---|---|
| `alphajump` acc_1094cfbec688 | ❌ `NO_GOOGLE_AUTH_COOKIE` | 08:11Z |
| `ai.usage` acc_28bb7386cd64 | ✅ 12 tên | 02:33Z |
| `legend961` acc_d7623d5b9cd7 | ✅ 12 tên | 08:28Z |
| `hn96` acc_dc68f3bce1c7 | ✅ 12 tên | 08:28Z |

**Ba mức hồi sinh — đo thật, không suy đoán:**

| Mức | Điều kiện | Cần ai | Kết quả đo |
|---|---|---|---|
| **A. headless `refresh`** | AWS còn mint được không cần UI | không ai | ❌ **FAIL cả 2**: `KEEPER_NOT_SIGNED_IN / SESSION_COOKIE_MISSING` (08:28Z). Headless không đi hết luồng `/sn` → `/sn/account/<id>/start` |
| **B. `cdp-clean` + Google SSO** | profile còn `SID`/`__Secure-*PSID` | **1 CDP click** vào link "Sign in" (không cần mật khẩu/MFA) | ✅ `legend961`: `signedInAtMs 259220` (bị kẹt 4 phút chờ tới khi tôi click) · `hn96`: `38203` (38s) |
| **B′. `seed`** | Google SSO **mất** nhưng **AWS directory session còn** (`aws-directoryUserInfo`/`cwr_u` TTL 30 ngày) | **mở + đóng cửa sổ Chrome** (0 click web) | ✅ `alphajump` 08:08→08:11Z: cookie mint tại **08:08:37** (32s sau khi mở), không mật khẩu |
| **C. `seed`** | cả hai đều mất | **mật khẩu + MFA** | chưa gặp trên máy này |

**🔴 Phát hiện mới (đáng làm khi mở băng): keeper chỉ *quan sát* URL, không hề click.**
`grep "\.click()\|querySelector" src/keeper/*.mjs` = **0**. `keeper.signin_flow` chỉ ghi `transitions` —
nghĩa là keeper chờ trang **tự** redirect. Với `ai.usage` (02:33Z) trang tự đi (`signedInAtMs 10973`), nên
tưởng là "tự động hoàn toàn". Với `legend961`/`hn96` trang **đứng yên ở `quick.aws.com/sn`** (marketing
page có link `Sign in` → `profile.aws.amazon.com/#/discovery/quicksight?autologin=true`) ⇒ keeper chờ tới
hết `budgetMs` rồi báo `waiting_login`.

Cách tôi đã dùng (script tạm 25 dòng, **đã xoá**): attach CDP qua `DevToolsActivePort`, rồi
```js
Array.from(document.querySelectorAll('a'))
  .find(a => a.innerText.trim() === 'Sign in' && /profile\.aws\.amazon\.com/.test(a.href))?.click();
```
Chỉ cần vậy: `profile.aws.amazon.com` → Google SSO tự chọn → quay về `quick.aws.com/sn/account/<id>/start`
→ cookie `aws-ds-access-token` mint mới → keeper harvest (`cookies:10`, `hasWsUrl:true`).

**Đề xuất khi mở băng (1 hàm, ~20 dòng, không chạm nhánh auth):** trong vòng poll của `signin_flow`, nếu
URL vẫn là `quick.aws.com/sn` sau ~5s **và** tìm thấy anchor khớp `profile.aws.amazon.com`, thì click nó.
Điều kiện "chỉ khi trang marketing và có link" ⇒ không thể click bừa; và **không** bao giờ điền form/OTP.

**Kết quả sau hồi sinh (đo 08:35Z):**

| account | cookies | hasWsUrl | `sessionExpiresAt` | còn |
|---|---|---|---|---|
| alphajump | 9 | ✅ | 2026-12-10T20:08:37Z | 11.56h |
| ai.usage | 10 | ✅ | 2026-12-10T14:33:28Z | 5.98h |
| legend961 | 10 | ✅ | 2026-12-10T20:32:54Z | 11.97h |
| hn96 | 10 | ✅ | 2026-12-10T20:34:08Z | 11.99h |

5 turn thật `quick-standard` sau đó: **5/5 PASS**, không lỗi trong gateway log. ⚠️ **Không chứng minh được
account nào phục vụ từng turn** — `/admin/api/requests` và `/admin/api/accounts` cần `GATEWAY_ADMIN_PASSWORD`
(operator không đưa), `state.json` không lưu `lastUsedAt`. Theo logic pool (`sort` theo `lastUsedAt` **in-RAM**,
reset mỗi restart ⇒ ban đầu bằng 0, hoà thì theo thứ tự mảng) thì 3 turn đầu đi alphajump → ai.usage →
legend961, nhưng đó là **suy luận**, ghi rõ để lần sau không trích dẫn như phép đo.

**Việc còn lại của 2 account này (không phải lỗi):** `tier: unknown`, `confirmed: false`, mọi
`modelStates.state = unverified`. Vì `isAccountEligible` chỉ áp cổng tier khi `confirmed === true`, account
chưa xác nhận **đi qua mọi model** — đó là fail-open đã biết (§26.2 ghi chú cuối). Muốn chắc chắn:
Admin → Models → **test** từng model (cần `GATEWAY_ADMIN_PASSWORD`).

### 29.9 Model mạnh nhất dùng được trên **từng** account (2026-12-10, đo thật)

> Vì sao phải đo kiểu này: `POST /admin/api/accounts/:id/test` (nút "test" trong Admin → Models) cần
> `GATEWAY_ADMIN_PASSWORD`; và đi qua gateway thì **pool tự chọn account**, không biết account nào phục vụ.
> Nên probe gọi **thẳng wire** bằng chính code của gateway (`QuickLiveCodec` + `createQuickLiveFetch`),
> credentials lấy từ vault theo từng accountId ⇒ mỗi dòng dưới đây là "**account này** đạt được gì".
> Script tạm, đã xoá. Tổng **12 turn thật**, prompt `Reply with exactly: ok`.

| account | model | `agent_mode` gửi | wire | `usage.model` (AWS echo) | `resolved_model_id` | latency |
|---|---|---|---|---|---|---|
| alphajump | quick-standard | `balanced` | ✅ OK | `balanced` | `us.anthropic.claude-sonnet-5-5` | 3727ms |
| alphajump | **quick-pro** | `smart` | ✅ OK | `smart` | **`us.anthropic.claude-opus-5-5`** | 4032ms |
| alphajump | quick-research | `smart` | ✅ OK | `smart` | `us.anthropic.claude-opus-5-5` | 3440ms |
| ai.usage | quick-standard | `balanced` | ✅ OK | `balanced` | `us.anthropic.claude-sonnet-5-5` | 4090ms |
| ai.usage | **quick-pro** | `smart` | ✅ OK | `smart` | **`us.anthropic.claude-opus-5-5`** | 3651ms |
| ai.usage | quick-research | `smart` | ✅ OK | `smart` | `us.anthropic.claude-opus-5-5` | 3568ms |
| legend961 | quick-standard | `balanced` | ✅ OK | `balanced` | `us.anthropic.claude-sonnet-5-5` | 4349ms |
| legend961 | **quick-pro** | `smart` | ✅ OK | `smart` | **`us.anthropic.claude-opus-5-5`** | 4804ms |
| legend961 | quick-research | `smart` | ✅ OK | `smart` | `us.anthropic.claude-opus-5-5` | 3330ms |
| hn96 | quick-standard | `balanced` | ✅ OK | `balanced` | `us.anthropic.claude-sonnet-5-5` | 4089ms |
| hn96 | **quick-pro** | `smart` | ✅ OK | `smart` | **`us.anthropic.claude-opus-5-5`** | 4087ms |
| hn96 | quick-research | `smart` | ✅ OK | `smart` | `us.anthropic.claude-opus-5-5` | 3320ms |

**Kết luận đo được:**
1. **Model mạnh nhất hiện dùng được = `quick-pro` → `smart` → `us.anthropic.claude-opus-5-5`, và cả 4
   account đều lên được** — kể cả `legend961`/`hn96` có `tier: unknown`. Không account nào trả lỗi tier.
   ⇒ Trên máy này **không account nào là "free"** ở góc nhìn `minTier`; câu hỏi §28.1-5 vẫn chưa trả lời được
   (vẫn chưa có account free thật để thử), nhưng **không còn account nào bị chặn oan**.
2. `quick-research` = **cùng** `smart`/opus như `quick-pro` ⇒ đúng như thiết kế alias (§27.4). Nó **không**
   bật web search nhiều hơn; "Research" thật vẫn là câu hỏi mở (§28.1-3, đã chốt KHÔNG LÀM).
3. **`fast` (haiku) KHÔNG có đường nào qua API.** `AGENT_MODES = [fast, balanced, smart]` nhưng
   `AGENT_MODE_BY_MODEL` chỉ map `balanced`/`smart` ⇒ `grep` model nào → `fast` = **rỗng**. Model id lạ
   (`fast`) không gửi `agent_mode` ⇒ AWS tự dùng mặc định. Muốn haiku phải override env:
   `QUICK_AGENT_MODE_MAP='{"quick-standard":"fast"}'` + restart, và khi đó `quick-standard` **thành haiku**
   (mất sonnet). Đây là *sửa cấu hình*, không phải bug — nhưng nên biết: **rẻ nhất mà API mở ra là sonnet**.
4. Latency 3.3–4.8s/turn với prompt 1 dòng; `usage` trả về chỉ có `4` ở vế input (field khác tên so với
   OpenAI: `usage.model` là tier, `resolved_model_id` mới là model thật). Đừng đọc `usage.inputTokens` như
   `prompt_tokens` của OpenAI.

---

## 30. R43 — BUG UI THẬT: combobox "Search accounts" XOÁ TRANG (2026-12-10)

> Operator báo: *"từ `quick-standard` chuyển qua options khác thì lại bị lỗi"*. Đây là **bug thật, tái hiện
> được 100%**, và nguyên nhân là một dòng. Đáng ghi vì nó thuộc đúng họ lỗi của repo: **code có, đường dây
> không nối**, và **không có test nào chạm DOM** ⇒ 275/275 test vẫn xanh.

### 30.1 Triệu chứng (đo, không đoán)

Đổi combobox `#account-test-model` trên trang Accounts ⇒ **toàn bộ nội dung trang biến thành chữ**:

```
#page-content.innerText = "[object HTMLDivElement],,[object HTMLElement],[object HTMLElement],…"
select còn trong DOM: KHÔNG · #accounts-results: KHÔNG · banner #page-error: hidden (không phải lỗi API)
```

⇒ Không phải "lỗi mạng", không phải 401. Trang **bị stringify**.

### 30.2 Nguyên nhân gốc (một dòng)

```js
// app.js:2805 — SAI
function updateContent() {
  const container = $('page-content');
  if (container) container.replaceChildren(renderPage());
}
```

`Element.replaceChildren()` nhận **node**, không nhận **array**. Mà `renderPage()` trả về kết quả của hàm
trang, và **một nửa số hàm trang trả ARRAY**: `accountsPage()` (`return [ … ]`), `keysPage()`,
`renderDiagnostics()`. Truyền array vào ⇒ bị `String(array)` ⇒ `"[object HTMLDivElement],…"` thành **một text
node**, và mọi node thật bị bỏ.

Đường render chính **không** dính lỗi vì nó đi qua `el('div', {…}, renderPage())`, mà `el()` có
`children.flat(Infinity)` + bỏ `null`/`false`. Chỉ `updateContent()` đi tắt.

**4 đường dẫn tới lỗi** (`grep updateContent`):
| # | Nơi gọi | Trang bị phá |
|---|---|---|
| 1 | `#account-status` (combobox "All accounts / Enabled / Disabled / Sign-in needed") | Accounts |
| 2 | `#account-test-model` (combobox model) ← **ca operator báo** | Accounts |
| 3 | preset buttons trang **API keys** (cURL/Python/JavaScript/MCP) | Keys |
| 4 | nút **Refresh** trang **Diagnostics** (`refreshDiagnostics` → `updateContent` khi route=diagnostics) | Diagnostics |

### 30.3 Cách tái hiện **không cần mật khẩu admin** (recipe đáng giữ)

Operator giữ `GATEWAY_ADMIN_PASSWORD`; `.env.example` không có gì để đoán. Cách đã dùng (script tạm, **đã
xoá**):

```
1. copy ~/.quick-app2api/{credentials.json,state.json,sessions.enc.json,session.key} → ~/.quick-app2api-uitest
2. GATEWAY_DATA_DIR=~/.quick-app2api-uitest GATEWAY_PORT=18992 GATEWAY_ADMIN_PASSWORD=uitest \
   QUICK_TRANSPORT=synthetic node src/server.mjs        # gateway phụ, không chạm AWS
3. launchChrome({ mode:'harvest', headless:false, startUrl:'http://127.0.0.1:18992/admin/' })
4. qua CDP: điền #admin-password=uitest → requestSubmit() → goto #accounts
5. đặt select.value + dispatchEvent(new Event('change',{bubbles:true})) → dump #page-content.innerText
```

⚠️ **Bẫy đã gặp:** Chrome giữ **HTTP cache** của `app.js` giữa các lần chạy cùng profile ⇒ sửa file mà test
vẫn chạy code cũ. Phải `rm -rf ~/.chrome-uitest` trước mỗi lần, nếu không mutation test sẽ cho kết quả **sai
theo hướng "đã sửa"**.

### 30.4 Sửa (4 dòng, `src/admin-v2/app.js`)

```js
function updateContent() {
  const container = $('page-content');
  if (!container) return;
  // replaceChildren() accepts NODES, never an array …
  const nodes = [renderPage()].flat(Infinity).filter((n) => n !== null && n !== undefined && n !== false);
  container.replaceChildren(...nodes.map((n) => (n instanceof Node ? n : document.createTextNode(String(n)))));
}
```
Dùng đúng luật của `el()` (flatten + bỏ `null`/`false`) nên **một chỗ sửa khoá cả 4 đường**.

### 30.5 Mutation test (chạy thật, không mô tả)

| Trạng thái | Accounts (combobox) | Diagnostics (Refresh) |
|---|---|---|
| **Bản cũ** (`replaceChildren(renderPage())`) | 🔴 `[object HTMLDivElement],…`, select mất | 🔴 `[object HTMLElement],…`, grid mất |
| **Bản sửa** | 🟢 `selects: [account-status=, account-test-model=quick-pro]`, `.accounts-command` + `#accounts-results` còn | 🟢 `.pulse-grid` còn, không có `[object` |

Kiểm thêm 2 đường còn lại trên bản sửa: `#account-status` → trang Accounts còn nguyên · preset trang Keys →
còn nguyên. `npm run lint` OK · `npm test` **275/275**.

### 30.6 Combobox đó **có nghĩa là gì** (câu hỏi của operator)

`#account-test-model` **không phải filter tìm kiếm**. Nó là **model dùng cho nút "Test" của từng account**
(Admin → Accounts → card → Test):

- Gửi `POST /admin/api/accounts/:id/test` với body `{ model: S.testModel }` (`app.js:2382`) ⇒ server chạy **1
  turn thật** trên account đó và trả `{model, sampleLength}`; kết quả ghi `modelStates[model].state =
  verified|unverified` + `lastResolvedModelId`.
- Nó **cũng đổi màu thanh Pool pulse**: `poolPulseGrid()` tô `var(--teal)` nếu
  `a.modelStates?.[S.testModel]?.state === 'verified'`, ngược lại `var(--accent)` (app.js:352) ⇒ chọn model
  nào thì thanh trên đầu trang phản ánh trạng thái verify **của model đó**.
- Hai combobox cạnh nhau trong khu "Search accounts": `#account-status` = **filter** thật (All / Enabled /
  Disabled / Sign-in needed); `#account-test-model` = **chọn model để test**, không lọc danh sách.

**Việc nên làm khi mở băng:** đổi nhãn cho rõ (`Test model:`) + thêm `aria-label`, vì hiện tại nó nằm ngay
cạnh ô search nên rất dễ bị đọc thành "filter theo model" — chính là điều operator vừa hiểu nhầm.

### 30.7 Review R43 (Neon/quick-pro) — refactor, và **bug thứ hai: 4/7 nav link chết**

**Neon review bản vá đầu (5 điểm). Kết quả:**

| # | Neon nói | Phán quyết | Đã làm |
|---|---|---|---|
| 1 | Fix đúng nhưng **logic bị nhân đôi** với `el()` ⇒ sẽ lệch nhau | ✅ **ĐÚNG** | Tách `toNodes(...children)` (value language: `Node | string | number | false|null|undefined` + array lồng) và `renderInto(container, ...children)`. `el()` nay dùng `node.append(...toNodes(children))`; `updateContent()` dùng `renderInto($('page-content'), renderPage())`. **Một** luật, **một** chỗ |
| 2 | Grep mới chỉ `replaceChildren`; phải soi `append/prepend/replaceWith/before/after/appendChild/insertBefore`, mọi nhánh `return` của `accountResults()`, và `innerHTML`/`textContent` gán node | ✅ **ĐÚNG — đã audit, kết quả sạch** | `.append(` toàn bộ là node/string; `accountResults()` **cả 2 nhánh** đều `return el(...)`; `innerHTML/textContent` chỉ gán string. Không tìm thấy ca thứ 2 ngoài `updateContent` |
| 3 | Nên cấm thẳng API native bằng lint (`no-restricted-syntax`) | 🟡 **ĐÚNG về ý, KHÔNG làm được** | Dự án **zero-dependency** (`package.json` không có devDependency) ⇒ không có eslint; đã ghi lý do + dùng `renderInto()` làm **đường duy nhất được phép** (comment ghi rõ trong code) |
| 4 | `String(non-node)` sẽ in `0`/`true`/`[object Object]` ⇒ nên `throw` hoặc `console.error` | ✅ **ĐÚNG** | `toNodes` chỉ nhận `Node|string|number`; còn lại **drop + `console.error('[admin-ui] non-renderable child dropped:')`**. Chọn `console.error` thay vì `throw` **có chủ ý**: console admin 1 người dùng, trắng trang vì một child hỏng còn tệ hơn một dòng đỏ trong DevTools |
| 5 | Phải có DOM test (jsdom/happy-dom) hoặc nói thẳng là không test được | 🟡 **ĐÚNG — chưa làm** | Thêm dependency là đổi bản chất dự án. Ghi thành **việc mở băng #1**: test DOM tối thiểu assert `#page-content.textContent` không chứa `"[object "` cho từng route. Smoke CDP đã dùng thì giữ làm script chạy tay |
| + | `updateContent` làm mất **focus** của select vừa đổi | ✅ **ĐÚNG — đã sửa** | `updateContent({ focusId })` + 2 combobox truyền id của chính nó. Đo lại: `document.activeElement.id` = `account-test-model` / `account-status` sau khi đổi |
| + | `updateContent` không cập nhật attribute của `main`/`#page-content` ⇒ có thể lệch | ⚪ **không áp dụng** | `updateContent` chỉ chạy khi **route không đổi** (route đổi thì `goto()`→`render()`). `data-page`/`aria-busy` giữ nguyên là đúng |

**🔴 Bug thứ hai phát hiện khi verify (nặng hơn bug operator báo): 4/7 nav link KHÔNG hoạt động.**
`ROUTES = [overview, accounts, sessions, models, requests, keys, settings]` (nav render đủ 7), nhưng
`goto()` và handler `hashchange` đều **gate bằng `DESCRIPTIONS[route]`**, và `DESCRIPTIONS` chỉ có **5** key
(thiếu `overview`/`sessions`/`models`/`requests`) ⇒ click vào 4 mục đó **không làm gì**, trang vẫn là Accounts.
Map tiêu đề `#page-title` cũng thiếu 4 route ⇒ nếu vào được thì tiêu đề là `undefined`.

Đo trước khi sửa (click từng nav link, đọc `#page-title` + `#page-content`):

```
overview  → title "Accounts"  hash #overview   head "Live upstream: AWS Quick WebSocket proto…"   ← SAI
sessions  → title "Accounts"  hash #sessions   head "Live upstream: …"                            ← SAI
models    → title "Accounts"  hash #models     head "Live upstream: …"                            ← SAI
requests  → title "Accounts"  hash #requests   head "Live upstream: …"                            ← SAI
keys/settings/playground/diagnostics → đúng
```

Sau khi thêm 4 mô tả + 4 tiêu đề: **9/9 route đúng** (`Overview · Accounts · Sessions · Models · Requests ·
API keys · Settings · Playground · Diagnostics`), nội dung mỗi trang khác nhau đúng như doc §0.1 tuyên bố.

**Mutation test cho bản vá routing:** bỏ lại key `overview` → link Overview chết lại đúng như cũ; khôi phục →
sống. Đã chạy, không mô tả.

**Verify lại 4 caller của `updateContent` sau refactor (Chrome thật, gateway phụ 18992):**

| Caller | Kết quả |
|---|---|
| `#account-test-model` (ca operator) | 🟢 `literal:false`, select còn (`quick-pro`), `.accounts-command`+`#accounts-results` còn, **focus giữ ở select** |
| `#account-status` | 🟢 như trên, focus giữ ở `account-status` |
| preset **Overview** (5 tab) | 🟢 5 tab render, click `python` → `aria-pressed=python`, snippet đổi sang code Python, không `[object` |
| **Refresh** trang Diagnostics | 🟢 `.pulse-grid` còn, không `[object` |

`npm run lint` OK (75 file) · `npm test` **275/275** · không còn file tạm, gateway phụ đã tắt, `git status` sạch.

**Bài học (lần thứ 9 của họ này):** bug operator báo chỉ là **triệu chứng dễ thấy nhất** của một lớp lỗi —
"object/array đi vào API DOM native". Cả hai bug (stringify array; allow-list thiếu key) đều **im lặng**:
không exception, không banner, test xanh. Cách duy nhất bắt được là **lái UI thật rồi đọc DOM**, đúng như
Neon nói ở điểm 5.

### 30.8 Flaky suite bắt được log (và một lỗi quy trình của tôi)

Repo đã ghi "nghi vấn ~1/20 lần, 2 test `R26` đỏ, chưa sửa vì chưa bắt được log" (§24.8). Hôm nay bắt được.

**Cách lộ ra:** tôi chạy `npm test 2>&1 | grep -E "^. (pass|fail)"` trong chuỗi `&&` trước khi commit. Lần
chạy đó in ra `pass 273 · fail 2`, **nhưng pipeline exit code = 0** (exit code là của `grep`), nên commit vẫn
đi tiếp. Đây là lỗi quy trình của tôi, đúng họ "phép đo của chính mình": **không bao giờ gate commit bằng
`npm test | grep`** — pipe che exit code. Lần sau: chạy `npm test` trần, hoặc `npm test; echo exit=$?`.

**Sau đó chạy lại 6 lần liên tiếp** (`npm test > /tmp/runN.log`), kết quả:

```
run1 275/0 · run2 275/0 · run3 275/0 · run4 275/0 · run5 271/4 ✖ · run6 275/0
```

⇒ tần suất thực **~1/6**, không phải 1/20 — và **4** test đỏ, không phải 2:

| Test | File | Lỗi |
|---|---|---|
| D-rẻ: keeper-pushed session expiry reaches `/admin/api/sessions` (12h) | `test/contract/keeper-gateway.test.mjs` | `TypeError: fetch failed` → `connect ETIMEDOUT 127.0.0.1:60069` |
| R38: `/ready` publishes the keeper lastError… | `test/unit/p1-hardening.test.mjs` | `…ETIMEDOUT 127.0.0.1:59940` |
| R38: an unreachable keeper publishes the PROBE failure… | `test/unit/p1-hardening.test.mjs` | `…ETIMEDOUT 127.0.0.1:60073` |
| R39: keeper reason on `/ready` capped at 200 chars… | `test/unit/p1-hardening.test.mjs` | `…ETIMEDOUT 127.0.0.1:60075` |

Thời gian chờ 310ms / 3167ms / 5465ms ⇒ **SYN bị drop rồi timeout**, khác hẳn `ECONNREFUSED` (cổng đóng
thì Windows từ chối ngay). Log đầy đủ ở `/tmp/run5.log` (máy này; nội dung đã trích ở trên nên không cần giữ).

**Đã loại 2 giả thuyết bằng phép đo:**
1. **Dải port bị Windows/Hyper-V loại trừ** — `netsh int ipv4 show excludedportrange protocol=tcp` chỉ có
   **8733**; các port lỗi là 59940–60075. Không khớp.
2. **Port cố định/trùng** — cả 3 helper đều `server.listen(0, '127.0.0.1')` (p1-hardening:257/327/391) ⇒ OS
   cấp port. Không phải hardcode.

**Giả thuyết còn lại (chưa chứng minh):** khi cả suite chạy song song, một trong hai phía (fake keeper hoặc
gateway vừa `listen`) chưa kịp ở trạng thái accept, và backlog bị tràn ⇒ SYN bị drop thay vì bị từ chối.
Khớp với dữ kiện "chạy riêng file: 0/10".

**Đề xuất sửa (khi mở băng, KHÔNG sửa mò):** trong helper, sau `listen(0)` chạy **vòng chờ accept** (connect
lại tối đa ~2s) trước khi đưa URL cho test; và cho `fetch` **retry 1 lần** khi gặp `ETIMEDOUT`. Nếu vẫn tái
diễn ⇒ mới đụng tới `startGateway()`. **Không** tăng timeout mù: 5.4s đã là timeout, tăng nữa chỉ làm suite
chậm.

**Trạng thái commit `58cbc71`:** phát biểu "275/275" trong message là đúng với lần chạy ngay trước/sau đó,
nhưng **lần chạy dùng để gate đã đỏ** — ghi ở đây thay vì sửa lịch sử commit.

---

## 31. BÀN GIAO R43 → ĐỢT SAU (2026-12-10) — **ĐỌC MỤC NÀY TRƯỚC**

> Trạng thái: đợt §25 đóng (5/5) · R42 đóng băng code + `git init` · **R43 sửa 2 bug UI thật** và **bắt được
> log flaky**. Test: **275/275** · lint OK (75 file) · 4 account đều `live` · git sạch (`a1657ca`).
> Mục này thay §29.5 (danh sách việc còn lại cũ đã lỗi thời).

### 31.1 Việc phải làm, theo đúng thứ tự

| # | Việc | Ai | Vì sao / điều kiện xong | Công |
|---|---|---|---|---|
| **1** | **Restart `npm start`** | **operator** | Code R43 (`app.js` sửa 16:28) **chưa lên process** đang chạy (boot 02:18Z). Xong khi: nav bấm được `Overview/Sessions/Models/Requests`, và đổi combobox ở Accounts **không** xoá trang | 1 lệnh |
| **2** | **Harvest lại 4 account** | **operator/tự động** | Hạn phiên đo 10:05Z: `ai.usage` **14:33Z (4.5h)**, `alphajump` 20:08Z, `legend961` 20:32Z, `hn96` 20:34Z ⇒ **hôm nay sẽ chết cả 4**. Recipe §29.8 (mức A/B/B′) | ~1' |
| **3** | **Sửa flaky suite** (4 test) | dev | Đã có log (§30.8). Điều kiện xong: chạy **10 lần liền** cả suite, 0 đỏ. Cách: chờ accept sau `listen(0)` + retry 1 lần khi `ETIMEDOUT`. **Không** tăng timeout | ~40' |
| **4** | **UI smoke test (thay DOM test)** | dev | Neon nói cần DOM test; thêm jsdom **phá zero-dependency**. Đề xuất không phá: `scripts/ui-smoke.mjs` dùng **CDP + gateway phụ** như §30.3, assert cho từng route: `#page-content` có con, `innerText` **không** chứa `"[object "`, `#page-title` khớp route, và 4 caller của `updateContent` (2 combobox + preset + diagnostics refresh). Chạy tay trước mỗi release | ~1h |
| **5** | **Keeper tự bấm "Sign in"** | dev | Hôm nay phải click hộ 2 lần (§29.8). ~20 dòng trong vòng poll `signin_flow`: URL vẫn `quick.aws.com/sn` sau ~5s **và** có anchor `profile.aws.amazon.com` ⇒ click. **Không** bao giờ điền form/OTP | ~30' |
| **6** | Nhãn combobox | dev | `#account-test-model` đang nằm cạnh ô search và **bị hiểu là filter** (§30.6). Đổi label thành `Test model:` + `aria-label`. 2 dòng | 5' |
| **7** | Esc guard | dev | Esc khi dialog modal mở cũng đóng drawer phía sau ⇒ focus nhảy ra sau modal. 1 dòng: `if (document.querySelector('dialog[open]')) return;` (app.js handler `keydown`) | 5' |
| **8** | Verify tier 2 account mới | **operator** | `legend961`/`hn96` vẫn `tier: unknown`, `modelStates` **unverified** (dù opus đã đo được, §29.9). Cần `GATEWAY_ADMIN_PASSWORD`: Admin → Models → **test** | 3' |
| **9** | `export-diagnostics` | dev/optional | Gap thật duy nhất Neon nêu khi so UI với `gemini-app2api`: tự debug phải copy tay. Cần quyết định trước | ~30' |
| **10** | Dọn CSS/JS chết | dev/optional | 136/256 class CSS không dùng; 5 hàm ≥150 dòng (`keeperWaitForSession` 357). **Chỉ làm SAU #4** — không có test DOM mà refactor là đổi rủi ro thật lấy code đẹp | ~2h |
| **11** | Cắt `HANDOFF.md` | dev | File **2365 dòng** (ngưỡng tự đặt: >1500). Chuyển §23–§26 (đã đóng) sang `HANDOFF_OLD.md`; **giữ** §0, §27–§31. Cẩn thận: §27/§29/§30 tham chiếu §23/§26 khá nhiều — cắt xong phải grep lại mọi `§2x` | ~30' |

### 31.2 Quyết định cần operator (chặn việc #4, #9)

1. **DOM test**: thêm `jsdom`/`happy-dom` làm devDependency (phá zero-dep, đổi bản chất dự án) **hay** dùng
   harness CDP như #4 (không dependency nhưng cần Chrome + gateway phụ, chậm hơn)? Tôi nghiêng **harness CDP**.
2. **`fast`/haiku**: hiện **không có đường nào** qua API (§29.9-3). Có cần không? Nếu cần: `QUICK_AGENT_MODE_MAP`
   + restart, nhưng `quick-standard` **thành** haiku (mất sonnet) vì chỉ có 3 model canonical.
3. **Proactive refresh**: vẫn **HUỶ** (§28.2). Mở lại chỉ khi có 1 trong 3 dấu hiệu §29.2.

### 31.3 Quy ước đóng băng (đã có tiền lệ R43)

Code đóng băng (§29.2), **nhưng** R43 đã sửa 2 bug trong lúc đóng băng ⇒ tiêu chí dùng lại được:

> Sửa được khi: (a) **mất chức năng/dữ liệu hiển thị** (không phải thẩm mỹ), (b) diff ≤ ~10 dòng *hoặc* là
> một chỗ sửa khoá nhiều đường, (c) có **repro đo được** + **mutation test** chứng minh bản cũ đỏ/bản mới
> xanh, (d) **không** chạm `src/quick-provider.mjs`, `src/gateway/pool.mjs`, `src/server.mjs` phần auth.

Ngoài tiêu chí đó ⇒ chỉ sửa doc.

### 31.4 Bẫy phải nhớ (đã trả giá)

- **Chrome cache `app.js`** giữa các lần chạy cùng profile ⇒ mutation test báo sai "đã sửa". Xoá profile
  (`~/.chrome-uitest`) trước mỗi lần. (§30.3)
- **Không gate commit bằng `npm test | grep`** — pipe che exit code, và suite có flaky ~1/6. Chạy trần.
  (§30.8 — chính tôi đã commit khi suite đỏ vì lỗi này)
- **`hashchange`/`goto` gate bằng `DESCRIPTIONS`** ⇒ thêm route vào `ROUTES` **phải** thêm vào
  `DESCRIPTIONS` **và** map tiêu đề trong `render()`. (§30.7)
- **`replaceChildren`/`append` không nhận array** ⇒ chỉ dùng `renderInto()`/`el()`. (§30.4)
- Node trên Windows: `/tmp/x` = `<ổ hiện tại>:\tmp\x` — dùng đường dẫn tuyệt đối trong script tạm.
- Script tạm đặt ở `scripts/tmp-*.mjs` **và phải xoá**; doc này đã 2 lần phải dọn.

### 31.5 Trạng thái máy lúc bàn giao (đo 2026-12-10T10:05Z)

```
gateway   : 18990 alive, nhưng process = code TRƯỚC R43  → việc #1
keeper    : 18993 live · armed · busy:false · 4 profile có Google SSO trừ alphajump
accounts  : 4 (alphajump/ai.usage = plus confirmed; legend961/hn96 = unknown)
sessions  : ai.usage 14:33Z · alphajump 20:08Z · legend961 20:32Z · hn96 20:34Z (đều 10 cookies/9 cookies + wsUrl)
model     : cả 4 account đạt `quick-pro` → smart → us.anthropic.claude-opus-5-5 (§29.9)
git       : a1657ca · sạch · 133 file tracked · không có remote (chưa backup ngoài máy)
test      : 275/275 · lint 75 file · extension check = entry-only (không chạy extension)
temp      : 0 file tạm, gateway phụ 18992 đã tắt, ~/.quick-app2api-uitest đã xoá
```

### 31.6 Đừng làm lại

`§24.5` (non-goals) · `§25.6` + `§28.2` (proactive refresh) · `§28.1` #3/#4/#5 (context_window, account free,
Research ARN — đã chốt **KHÔNG LÀM**) · `§29.4` (bảng đóng băng: tokenizer, telemetry, `detectGoogleSession`
— không mở rộng) · `§30` (2 bug đã sửa — đừng "sửa" lại theo hướng cũ).

### 31.7 Bản đồ mục cho đợt này

| Cần gì | Mục |
|---|---|
| 2 bug UI vừa sửa + cách repro không cần mật khẩu | **§30.1–§30.5** |
| Nghĩa của combobox "Search accounts" | **§30.6** |
| Review Neon + 4 route chết + refactor `toNodes` | **§30.7** |
| Flaky suite: log, 2 giả thuyết bị loại, cách sửa | **§30.8** |
| Hồi sinh account chết (3 mức) | **§29.8** |
| Model mạnh nhất theo từng account | **§29.9** |
| Quyết định đóng băng + 3 dấu hiệu mở lại | **§29.2, §29.4** |

---

## 32. UI PARITY `gemini-app2api` → `quick-app2api` — CHỐT + ĐÃ THI CÔNG (2026-12-13)

> Kế hoạch đầy đủ + kết quả thi công: [`UI_PARITY_PLAN.md`](UI_PARITY_PLAN.md). Mục này ghi **quyết định**
> để phiên sau không mở lại tranh luận.
>
> ✅ **ĐÃ THI CÔNG XONG bước 0–8** (2026-12-13): `npm test` **275/275**, `npm run lint` OK (77 file),
> `npm run ui:smoke` **PASSED 0 failure**, CSS chết **−212 selector / −25.4 KB** (0 dependency mới).
> Gate mới: `scripts/ui-smoke.mjs` (CDP) + `scripts/prune-dead-css.mjs`. Chi tiết + 4 đính chính số liệu
> (26 chuỗi chứ không phải 21; `keeperPanel` chỉ 1 lần; `section-fold` được giữ; 2 test pin chuỗi đã cập nhật)
> ở plan **§11**. Test cũ pin nhãn tiếng Việt đã sửa theo D1, guard hình dạng không bị nới.
>
> Nguồn: 3 vòng thảo luận độc lập — **Neon** (Gemini, lens product/UX) + **Opus** (AWS Quick, lens code/IA),
> cả hai nhận cùng một gói bằng chứng đo từ source. Ba lần "sự thật" ban đầu của tôi **bị chính phép đo bác bỏ**
> và đã đính chính trong plan §6 — đừng dùng lại các con số cũ (141 class CSS chết, 7 nhãn VI, "Diagnostics tách request").

### 32.0 TRẠNG THÁI THI CÔNG (2026-12-13) — bước 0–8 XONG

> Kế hoạch gốc: `UI_PARITY_PLAN.md` §7 · Kết quả chi tiết + đính chính: `UI_PARITY_PLAN.md` **§11**.
> Nguyên tắc đã giữ: **bước 0 (harness CDP) làm trước**, và mỗi bước có một phép đo riêng. Không thêm
> dependency nào (`dependencies` vẫn `{}`).

#### Cổng kiểm chứng đã chạy (đo, không suy đoán)

| Gate | Kết quả |
|---|---|
| `npm test` | **275/275 PASS** (0 fail, 18.4 s) |
| `npm run lint` | OK — **77 file** (`check-syntax` từng file + `check-dead-imports`) |
| `npm run ui:smoke` | **PASSED — 0 failure** (9 route + alias `#diagnostics` + 3 fold + 3 caller `updateContent`, 0 console error) |
| Mutation test của harness | Trả lại `$('page-content').replaceChildren(renderPage())` ⇒ harness **ĐỎ** đúng 2 đường (`accounts · status combobox`, `models · client setup tabs`) với `[object HTMLDivElement]`; revert ⇒ xanh. Harness **không** phải đồ trang trí |
| `npm run css:prune` | **−212 selector / −25.4 KB** (72 876 → 47 426 B); chạy lần 2 = **0 removed** (idempotent) |

#### Đã thay đổi gì (theo bề mặt)

| Bề mặt | Trước | Sau |
|---|---|---|
| Topbar | pill Base URL + Playground + **Diagnostics** | pill Base URL + Playground + **Client setup** (→ Models) |
| Overview | 5 panel phẳng, có `quickConnectPanel` | Gateway · 3 tile sức khoẻ · **Recent requests (5 dòng, kèm count + `All requests →`)** · Model telemetry · **fold "Status details & monitoring"** (upstream details + 3 tile còn lại) |
| Models | `quickConnectPanel` **và** panel "Client setup" (2 khối) | **1 panel `Client setup`** canonical (URL + Copy + preset tabs + Copy example + link Keys) · canonical models · **fold** per-account verification |
| Keys | strip + pointer | strip + `Client setup →` |
| Settings | `mcpPanel` có Copy HTTP/stdio config | status + tool list + pointer `Client config →` · **fold "Advanced"** { Runtime facts · Refresh diagnostics · `#diagnostics-body` } |
| `#diagnostics` | route ẩn + dump thô | **alias → `#settings`** (mở sẵn Advanced, hash canonical hoá) |
| Accounts dialog | `addAccountGuide` luôn mở | **fold** "How to get a session without the keeper" |
| Chuỗi UI | EN + 26 chuỗi VI ở vị trí chrome | **EN cho chrome/label**, VI cho prose (quy ước D1 §32.1) |
| CSS | 2 691 dòng, nhiều block chết | 1 731 dòng |

#### File/thành phần mới (đã vào `CHECKED_FILES` của lint)

- `scripts/ui-smoke.mjs` → `npm run ui:smoke`. Gateway **phụ** ephemeral (`GATEWAY_DATA_DIR=none`,
  `QUICK_TRANSPORT=synthetic`, port ngẫu nhiên) + Chrome profile tạm (`--headful` để xem). Không chạm
  AWS/credential; `Network.setCacheDisabled` để không bị bẫy cache `app.js` (§30.3).
- `scripts/prune-dead-css.mjs` → `npm run css:prune` (`--write` để áp dụng). Xoá theo **selector**, chỉ
  xoá rule khi **mọi** selector chết; phần sống giữ nguyên từng byte.
- Trong `app.js`: `gatewayOrigin()/gatewayBaseUrl()/gatewayMcpUrl()` · `fold()` + `S.folds` ·
  `ROUTE_ALIASES` + `resolveRoute()` · `requestRows()` · `recentRequestsPanel()` · `clientSetupPanel()` ·
  `diagnosticsContent()`.

#### Còn lại / chưa làm (không chặn)

1. **2 endpoint mồ côi** `GET /admin/api/accounts/login/status`, `GET /admin/api/sessions/stats` — **chưa xoá**
   (đúng D3: việc backend, ngoài waiver). Ghi ở plan §11.4; xoá khi mở băng `server.mjs`.
2. Drawer chưa được harness test vì pool synthetic rỗng (không có row để click) ⇒ chỉ ghi chú, không fail.
   Muốn test thật: seed 1 account vào data dir tạm.
3. `#diagnostics` không còn trong `DESCRIPTIONS` ⇒ harness ghi chú "alias unreachable before it resolves";
   alias vẫn được assert riêng.
4. **Chưa commit** (thời điểm ghi): 7 file sửa + 3 file mới trong working tree.

### 32.1 Ba quyết định (cả hai reviewer đồng thuận)

| # | Quyết định | Chốt | Đo được |
|---|---|---|---|
| D1 | **Ngôn ngữ** | **Quy ước tách, KHÔNG dịch 148 dòng**: chrome/label (button, heading, label, `<option>`, nav, badge) = **English**; prose (help, lỗi, hướng dẫn sửa, thân dialog, toast) = **tiếng Việt**. Chỉ sửa **21 chuỗi literal** ở vị trí chrome (danh sách + bản dịch ở plan §9.1) | 148 dòng có dấu VI; 21 chuỗi ở vị trí chrome (9 button · 6 heading · 4 label · 2 option) |
| D2 | **Progressive disclosure** | **(b)**: port `fold()` (~12 dòng, CSS `.section-fold` đã có sẵn) + fold **đúng 3 chỗ** (Overview "Upstream details" · Models "per-account verification" · Accounts "addAccountGuide") + "Recent requests" 5 dòng **bắt buộc kèm count + link "All requests →"** | ≈47 dòng frontend, 0 dòng backend, 0 request mới |
| D3 | **2 endpoint mồ côi** (`GET /admin/api/accounts/login/status`, `GET /admin/api/sessions/stats`) | **Ghi tài liệu ngay, xoá ở commit backend riêng khi hết đóng băng. KHÔNG viết test pin** (pin dead code = upkeep vĩnh viễn + biến việc xoá thành "phá hợp đồng") | 0 consumer ở `src/`, `test/`, `scripts/`, `bin/`; cả hai nằm sau `security.assertAdminAuthorized` (`server.mjs:695`) ⇒ không phải lỗ bảo mật |

### 32.2 Điều kiện tiên quyết (cả hai cùng từ chối nếu thiếu)

**Bước 0 của plan (script `scripts/ui-smoke.mjs`, CDP, không thêm dependency) là điều kiện tiên quyết**
— ✅ **đã có và đã chạy** (§32.0). Giữ nguyên hiệu lực cho mọi đợt sửa UI sau này: chưa có harness thì đừng
chạm fold/dialog keeper.
Opus từ chối fold `addAccountGuide` khi chưa có assertion; Neon từ chối "full parity/setup journey".
Không có bước 0 ⇒ không chạm bước 5–7. Opus cũng cắt: **không sửa chuỗi nào bên trong
`keeperWaitForSession` / `keeperPreflight`** (53/148 dòng, code mong manh nhất — và theo D1 chúng vốn đã đúng).

### 32.3 Ranh giới đóng băng cho đợt này

Chỉ mở `src/admin-v2/`. **Vẫn đóng băng**: `src/server.mjs` (kể cả 2 endpoint known-dead), mọi hợp đồng
`/admin/api/*`, `/v1`, `/mcp`, auth, keeper sidecar, timer/polling, và ~128 dòng prose tiếng Việt trong luồng
keeper/OAuth. Đây là **thay đổi phạm vi do operator chủ động**, KHÔNG phải nới tiêu chí §31.3 — nếu chưa muốn
mở băng thì chỉ làm **bước 0–2 + bước 8** (harness, helper URL, 21 chuỗi, CSS chết): không đổi hành vi nào.

### 32.4 Bẫy riêng của đợt này

- `ROUTES` ↔ `DESCRIPTIONS` ↔ map tiêu đề trong `render()` là **3 chỗ phải khớp**; xoá `diagnostics` mà quên alias `#diagnostics` → `goto`/`hashchange` **render nhầm trang, im lặng** (§30.7).
- Panel render 2 lần ⇒ **trùng `id` + trùng listener**. Gate bắt buộc: `rg -o 'id[=:] ?"\w+' | sort | uniq -d` phải rỗng.
- Đừng xoá `section-fold`/`journey-steps` ở bước 8 nếu bước 7 chưa xong — chúng **sống lại** khi port `fold()`.
- `segmented` **có** dùng (3 lần) dù nằm trong danh sách "chết" của phép grep ngây thơ.

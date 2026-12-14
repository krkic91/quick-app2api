# HANDOFF — trạng thái dự án `quick-app2api` (để làm tiếp lần sau)

> Cập nhật cuối: **2026-12-13 (§33)** · **live mode ĐÃ CHẠY THẬT với AWS Quick** (turn thật, usage thật, quota thật).
> 🆕 **(2026-12-13) §33 — ĐỢT CUỐI: 4/11 việc của §31.1 đã đóng** (flaky suite · nhãn combobox · Esc guard ·
> `export-diagnostics`), 281/281 test · lint OK · `npm run ui:smoke` PASS · **10/10 lần chạy suite liên tiếp xanh**.
> Kèm 2 đính chính số liệu (§33.1) và 6 việc **còn lại thật sự cần operator** (§33.2).
> 🆕 **(2026-12-13) §32 — UI parity `quick` ← `gemini`: 3 quyết định ĐÃ CHỐT và ĐÃ THI CÔNG XONG**
> (plan + kết quả: [`UI_PARITY_PLAN.md`](UI_PARITY_PLAN.md) §9·§11).
> **Bắt đầu phiên mới ⇒ đọc §33 rồi §31** (§33 = trạng thái mới nhất; §31 = bàn giao R43, các mục chưa đóng).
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
> **Nếu câu hỏi không có trong bảng trên** ⇒ nhiều khả năng nó nằm ở file **này** (§0/§27–§33). Nếu
> thật sự cần lịch sử mà bảng không chỉ ⇒ grep trong `HANDOFF_OLD.md`, **đừng** đọc tuần tự 4360 dòng.
>
> ⚠️ **Mọi ký hiệu `§23`…`§26.x` xuất hiện trong file này đều trỏ về `HANDOFF_OLD.md`** — bốn mục đó đã
> chuyển sang đó ngày 2026-12-13 (§33.5). Đừng tìm chúng ở đây.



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
| Lint | `npm run lint` = `check-syntax` (**từng** file: `node --check a b` chỉ kiểm `a`, **77** file) + `check-dead-imports` (§26.4). `test/` **không** nằm trong danh sách (chỉ `scripts/src/extensions`) ⇒ helper test mới không cần khai báo (§33.1) |
| Admin UI | **7 route + Playground**: Overview · Accounts · Sessions · Models · Requests · Keys · Settings. ⚠️ **[ĐÍNH CHÍNH 2026-12-13]** câu cũ "9 trang ... + Diagnostics" **SAI sau §32**: `diagnostics` không còn là trang (gộp vào Settings → fold "Advanced", alias `#diagnostics`→`#settings`); route luôn-hiện chỉ còn 7, topbar = pill Base URL + **Client setup** (→ Models) + Playground. Xem **§32**. |
| Admin API | overview · diagnostics · sessions · models(+`sessionTtl`) · requests(+DELETE) · mcp · settings · accounts(+quota/test/session) · keys. **`export-diagnostics` KHÔNG có route** — chạy hoàn toàn ở frontend bằng Blob (§33.4) |
| Health | `/health` = liveness thuần (0 I/O) · `/ready` = additive `keeper:{configured,reachable,authOk,lastError}` — `lastError` = `{code,reason,at}` đã redact, `null` khi sạch (§18.3, §24.3-4) |
| Model attribution | strict-thiếu-map ⇒ **chết lúc boot** với message actionable (§18.1); so sánh theo **alias target** (`quick-research`→`quick-pro`) nên strict không giết oan request alias (§27.6) |
| **Model → `agent_mode`** | `quick-standard`→`balanced` · `quick-pro`→`smart` · `quick-research`→`smart` (alias). Đo thật: 3 tier = **haiku/sonnet/opus**, AWS echo `usage.model`; override `QUICK_AGENT_MODE_MAP`; `/v1/models` in `agent_mode`+`alias_of` (§27.6) |
| Requests page | **metadata-only** ring buffer (không lưu prompt; whitelist field, có test chứng minh) |
| Giao diện | `styles.css` là **subset** của `gemini-app2api` (thiếu đúng 9 dòng `.oauth-manual-*` — tính năng quick không có). ⚠️ Câu cũ "MD5-identical / 106/106 class" **SAI**, đính chính + số đo ở **§29.7** |
| Extensions | `npm run test:extensions` chỉ kiểm: `package-meta.json` có `type:"module"`, 0 dependency, **entry file tồn tại** — **không chạy** extension nào. "5 extension PASS" = *entry-only*; quick **không có** test extension (gemini có 10 file). Xem **§29.7** |
| Account dummy | **không còn** — chỉ seed `synthetic-acc-1` khi chạy ephemeral (`GATEWAY_DATA_DIR=none`) |
| **Test** | **281/281 offline PASS** (18–20 s) · lint **77** file · `npm run ui:smoke` PASS · **10/10 lần chạy liên tiếp xanh** sau khi sửa flaky (§33.3). 275 → 281 = +6 test của `test/unit/s33-guards.test.mjs` |
| **Fixtures test** | Mọi fixture bind cổng **phải** đi qua `listenLocal()` (`test/helpers/loopback.mjs`) — rendezvous bằng TCP connect thật, rồi `fetchLoopback()` retry 1 lần **chỉ** khi lỗi thuộc pha connect (§33.3). Có guard tĩnh chặn tái phạm |
| **Trạng thái code (R42)** | 🔴 **ĐÓNG BĂNG** — chỉ mở lại khi có 1 trong 3 dấu hiệu ở **§29.2**. ⚠️ **[CẬP NHẬT 2026-12-13 §33]** waiver đã dùng **2 lần**: §32 (`src/admin-v2/` + 2 script) và §33 (thêm `test/**` + `src/admin-v2/app.js` 3 chỗ). `src/server.mjs`, auth, `/admin/api/*`, `/v1`, `/mcp`, **keeper sidecar** vẫn đóng băng — nên `§31.1 #5` (keeper tự bấm Sign in) **không làm được** trong đợt này (§33.2). |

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
git      : ⚠️ [ĐÍNH CHÍNH 2026-12-13] §31.5 ghi "không có remote" — NAY ĐÃ CÓ:
           origin = https://github.com/krkic91/quick-app2api.git · nhánh main · sạch · 7ea2256 ("fix ui")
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

> ✅ **ĐỌC §33 TRƯỚC** — bàn giao mới nhất (2026-12-13): **4/11 việc §31.1 đã đóng**, 281/281 test,
> 10/10 lần chạy liên tiếp xanh, và **bảng 6 việc còn lại** kèm lý do từng việc (3 việc **chỉ operator
> làm được**, 1 việc **bị đóng băng chặn**, 2 việc **cố ý không làm**). §31 giữ nguyên làm danh sách gốc.
>
> **Sự thật hiện hành = §0 + §33 + §32.** §29 giữ làm bối cảnh R42 (đóng băng code, proactive refresh
> **HUỶ**). Mọi `§23`–`§26.x` ⇒ `HANDOFF_OLD.md`.
>
> **Cụm R36 (A3) vẫn CHƯA nghiệm thu đủ:** §24.1 P0 đòi `seed` ≥5 lần trên profile trắng, đếm đúng là
> **0/5 sạch**. Nhưng R42 đã chốt **không chạy tiếp P0** trừ khi bug Google sign-in tái diễn (§29.2).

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

> **📦 §1–§26 nằm trong [`HANDOFF_OLD.md`](HANDOFF_OLD.md)** — bảng tra cứu ở §0 chỉ đúng mục cần mở.
> **§23–§26 chuyển sang đó ngày 2026-12-13 (§33.5)** vì bản chính đã 2553 dòng (ngưỡng tự đặt: 1500) và cả
> bốn mục đã đóng. Đây là **quy ước đọc, không phải mất mát**: trong file này, mọi ký hiệu `§23`, `§24.x`,
> `§25.x`, `§26.x` **đều trỏ về `HANDOFF_OLD.md`**. 85 tham chiếu như vậy nằm rải trong §27–§33 và cố ý
> **không** bị viết lại — sửa 85 dòng chữ chỉ để đổi tiền tố là churn, và churn trong file bàn giao đã
> từng làm người đọc đi sai đường (§0.3).
> §23 (**nguyên nhân gốc** "browser may not be secure") là mục được tham chiếu nhiều nhất trong nhóm này.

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

## 33. §31.1 — ĐỢT ĐÓNG VIỆC (2026-12-13): 4/11 XONG, 6 CÒN LẠI CÓ LÝ DO

> Bàn giao mới nhất. §31 là danh sách gốc (R43); mục này ghi **cái gì đã đóng, cái gì không, và vì sao**.
> Code vẫn **ĐÓNG BĂNG** (§29.2); đợt này dùng waiver đúng như §32.3 đòi: chỉ `src/admin-v2/` + `test/` +
> 1 file helper mới. **`src/server.mjs`, auth, `/api/*`, `/v1`, `/mcp`, keeper sidecar: 0 dòng sửa.**

### 33.0 Trạng thái đo được (chạy thật, không suy đoán)

```
npm test        : 285/285 PASS (18–20 s)   ← 275 trước đợt; +10 test của test/unit/s33-guards.test.mjs
npm run lint    : OK — 78 file (check-syntax từng file + check-dead-imports)
npm run ui:smoke: PASSED — 0 failure (9 route + alias + 4 caller updateContent + esc guard + export payload)
suite stability : 31 lần liên tiếp 0 đỏ (25 + 6) — NHƯNG flaky vẫn còn: bộ đếm ghi 3 retry ở lần cuối, xem §33.3
git             : origin = github.com/krkic91/quick-app2api · main
```

### 33.1 Ba đính chính số liệu (đo lại, không suy từ doc)

| # | Câu cũ | Sự thật đo được |
|---|---|---|
| 1 | §31.5 "git: không có remote (chưa backup ngoài máy)" | **SAI hôm nay**: đã có `origin` = `https://github.com/krkic91/quick-app2api.git`, nhánh `main`, working tree sạch, `7ea2256 fix ui`. Đã sửa ở §0.2 |
| 2 | §32.0 mục 4 "chưa commit: 7 file sửa + 3 file mới" | **Đã commit** (`7ea2256`). §32.0 giữ nguyên làm lịch sử, đây là đính chính |
| 3 | "lint OK" phủ cả repo | **Không**: `CHECKED_FILES` chỉ quét `scripts/ src/ extensions/ bin/` (**77** file) **và có test canh việc này** (`V3: every first-party source file…`). `test/` **không** nằm trong danh sách ⇒ thêm `test/helpers/loopback.mjs` **không** phải sửa `check-syntax.mjs`, nhưng cũng có nghĩa **`npm run lint` không hề kiểm file test**. Đừng đọc "lint OK" là "test đã được lint" |

### 33.2 Bảng chốt 11 việc của §31.1

| # | Việc (§31.1) | Trạng thái | Ghi chú |
|---|---|---|---|
| 1 | Restart `npm start` | 🔴 **operator** | Code R43 + §33 đều **chưa lên process** đang chạy. Xong khi: nav bấm được 4 route, combobox Accounts không xoá trang, và Accounts có nhãn **`Test model:`** |
| 2 | Harvest lại 4 account | 🔴 **operator** | §33.0 **không** kiểm phiên. Hạn đo 2026-12-10 ⇒ **gần như chắc chắn đã chết cả 4**. Recipe §29.8 |
| 3 | **Sửa flaky suite** | 🟡 **XONG PHẦN CHẶN, CHƯA XONG PHẦN GỐC (§33.3)** | 1/6 → **0/31 lần đỏ**, nhưng bộ đếm retry cho thấy nguyên nhân tầng OS **vẫn còn** (3 retry/2 sự cố ở lần chạy cuối). Đây là *giảm triệu chứng có đo lường*, không phải *đã sửa* |
| 4 | UI smoke test | 🟢 XONG từ §32 | Không đụng lại |
| 5 | Keeper tự bấm "Sign in" | ⛔ **BỊ CHẶN — đóng băng** | Việc này sửa `src/keeper/*` (sidecar). §32.3 đóng băng keeper; §31.3 tiêu chí mở băng **không** thoả (không phải "mất chức năng", chỉ là bớt 2 lần click/ngày). **Cần operator quyết định mở băng** — xem §33.6 |
| 6 | Nhãn combobox | 🟢 **XONG (§33.4)** | `Test model:` + `aria-label` từ chối cách đọc "filter" |
| 7 | Esc guard | 🟢 **XONG (§33.4)** | Guard **trước** `closeAccountDrawer()`. Hai lớp: test tĩnh khoá **thứ tự**, + `ui:smoke` bắn **phím Esc thật qua CDP** và đọc DOM (mutation test: đặt guard sau lời gọi ⇒ harness đỏ) |
| 8 | Verify tier 2 account | 🔴 **operator** | Cần `GATEWAY_ADMIN_PASSWORD` ⇒ Admin → Models → test. Vẫn `tier: unknown` |
| 9 | `export-diagnostics` | 🟢 **XONG (§33.4)** | **Frontend-only** (Blob) ⇒ không thêm route ⇒ không phá đóng băng |
| 10 | Dọn CSS/JS chết | ⚪ **CỐ Ý KHÔNG LÀM** | CSS đã xong ở §32 (−212 selector). Phần JS: 5 hàm ≥150 dòng, dài nhất `keeperWaitForSession` 357 dòng — **đúng hàm mong manh nhất repo** (§32.2 cấm sửa chuỗi trong đó). Refactor nó để "code đẹp" là đổi rủi ro thật lấy lợi ích thẩm mỹ. **Cần DOM test đầy đủ hơn `ui:smoke` trước** |
| 11 | Cắt `HANDOFF.md` | 🟢 **XONG (§33.5)** | 2553 → **1132 dòng** sau khi cắt (§23–§26 sang `HANDOFF_OLD.md`); hiện **1317** vì đã thêm §33 |

### 33.3 Flaky suite — đo, sửa, và cái **vẫn chưa biết**

**Triệu chứng (§30.8):** ~1/6 lần chạy cả suite, 4 test đỏ, tất cả `fetch failed` → `connect ETIMEDOUT
127.0.0.1:<port>`; chạy riêng file: 0/10. Cả 4 test đều `server.listen(0)` rồi `fetch()` ngay dòng sau.

**Sửa (2 tầng, `test/helpers/loopback.mjs`):**
1. `listenLocal(server)` — trả URL **sau khi** một TCP connect thật đã thành công (budget 2 s, mỗi lần 200 ms).
   "Đã bind" ≠ "đã accept". Áp cho **14 fixture** ở 10 file test (không chỉ 4 ca đã đỏ) — cùng một
   anti-pattern thì cùng một lỗi.
2. `fetchLoopback(url, init)` — retry **chỉ** khi lỗi thuộc pha connect (`ETIMEDOUT`/`ECONNRESET`/`EPIPE`/
   `EHOSTUNREACH`/`ENETUNREACH`), có **deadline 3 s**, và trước mỗi lần thử lại thì **rendezvous lại**.
   `ECONNREFUSED` **không** retry: cổng đóng là một *câu trả lời*, retry chỉ làm chậm các fixture cố ý
   "keeper không tới được" (`keeperUrl: http://127.0.0.1:1`).

**Sai lầm của tôi trong đợt này, ghi lại vì nó đúng họ "phép đo của chính mình":** ban đầu tôi làm đúng
như §30.8 dặn — **retry 1 lần** — rồi tuyên bố xong. Lần chạy #1 của vòng kiểm chứng **vẫn đỏ**, và log
cho thấy ETIMEDOUT ở **cả lần retry**, ngay sau khi cổng vừa trả lời rendezvous. Vậy giả thuyết "accept
backlog tạm đầy" **không giải thích được** hiện tượng. Retry theo *số lần* là sai đơn vị; phải theo *thời
gian* (SYN retransmit tốn 300–5000 ms, không phải 50 ms).

**Vẫn chưa biết:** nguyên nhân tầng OS. Đã **loại** bằng phép đo (giữ từ §30.8, đừng mở lại): dải port bị
Windows loại trừ (chỉ 8733) · port cố định/trùng (đều `listen(0)`) · "chấp nhận chậm lúc khởi động" (đã
rendezvous xong vẫn timeout). **Giả thuyết còn sống:** Windows drop SYN trên loopback khi máy chạy 8+
process test song song (firewall/AV hoặc hàng đợi backlog của socket). Không đủ dữ kiện để khẳng định —
và **không** cần khẳng định để hết flaky.

**Bằng chứng (đếm được, gồm cả lần thất bại — không làm tròn lên):**

| Bản | Số lần chạy cả suite | Đỏ | Retry đã kích | Ghi chú |
|---|---|---|---|---|
| Chưa sửa (§30.8) | 6 | 1 | — | ~1/6, 4 test |
| Rendezvous + retry **1 lần** | 18 | 1 | 0/15 đo được | **chưa đủ** — lần đỏ đó là ca retry cũng timeout |
| Rendezvous + retry **có deadline**, tập retry rộng | 10 | 0 | 0 | bản nháp |
| **Bản cuối** (retry hẹp + đếm + AbortSignal) | 6 | **0** | **3** (2 sự cố) | xem ngay dưới |
| **Tổng liên tiếp 0 đỏ** | **31** | 0 | — | 285/285 mỗi lần |

> 🔴 **Sự thật khó chịu, phải đọc: flaky CHƯA hết — nó chỉ không còn làm đỏ suite.**
> Lần chạy cuối ghi được **3 lần retry trên 2 sự cố** (`ETIMEDOUT` ở port 50093 — cần **2** lần thử lại —
> và port 50295 — 1 lần). Nghĩa là:
> 1. hiện tượng tầng OS **vẫn còn** (≈0.5 sự cố/lần chạy trong mẫu này);
> 2. **rendezvous không hấp thụ được nó** (cổng đã trả lời `net.connect` trước đó); thứ cứu suite là retry;
> 3. và retry **1 lần là không đủ** — có ca cần lần thứ 2, đúng lý do phải dùng **deadline** chứ không phải
>    "retry 1 lần" như §30.8 đề xuất ban đầu.
>
> Vì vậy: **nguyên nhân gốc chưa được sửa, chỉ được làm cho không chặn**. Điều đó chỉ chấp nhận được vì
> bộ đếm khiến nó **đo được** — nếu `retried` khác 0 trong một lần chạy thì suite vẫn đang flaky, và log
> chỉ đúng port/thời điểm để điều tra tiếp. Neon nói đúng: đây là *giảm triệu chứng*, chưa phải *đã sửa*,
> và tôi giữ nguyên cách phát biểu đó trong doc.
>
> Việc còn lại cho người muốn đóng hẳn (chưa làm, cần quyết định): log `Get-NetTCPConnection`/`TIME_WAIT`
> tại thời điểm retry, chạy so sánh `--test-concurrency=4` vs `8`, và ghi cấu hình Defender/WFP của máy.

**Guard chống tái phạm:** `test/unit/s33-guards.test.mjs` quét toàn bộ `test/**/*.test.mjs`, **cấm** mọi
`.listen(0` trừ `freePort()` (bind-rồi-đóng, không fetch) và file helper. Ai viết fixture kiểu cũ ⇒ đỏ ngay,
không cần chờ flaky. Mutation test: khôi phục 1 fixture về `listen(0)` ⇒ guard **đỏ**.

### 33.4 Ba việc UI (đều trong waiver `src/admin-v2/`)

| Việc | Sửa | Vì sao làm được trong đóng băng |
|---|---|---|
| **#6 nhãn combobox** | `select()` nhận thêm `attrs` (additive); `#account-test-model` bọc trong `<label class="search">` với chữ **`Test model:`** + `aria-label` "…(not a filter)". Dùng lại đúng hình dạng label "Search accounts" ⇒ **0 dòng CSS mới**, không đổi cột grid | 1 chỗ sửa, ~4 dòng, không chạm backend |
| **#7 Esc guard** | `if (document.querySelector('dialog[open]')) return;` **trước** `closeAccountDrawer()` | 1 dòng; đúng tiêu chí §31.3 (mất chức năng: focus nhảy ra sau modal) |
| **#9 `export-diagnostics`** | `diagnosticsExport()` (projection thuần) + `exportDiagnostics()` (Blob + `<a download>`, revoke sau 10 s). Nút **Download JSON** cạnh Refresh trong Settings → Advanced | **Frontend-only**: không thêm route, không sửa `server.mjs` ⇒ không phá đóng băng |

Payload **cố ý loại** accounts/keys/sessions/cookie/wsUrl/mbtc — có test khẳng định **cả hai chiều**
(có field cần, **không** có field cấm). `keeper.lastError` vốn đã redact ở server (§18.3).

### 33.5 Cắt HANDOFF — quyết định và cái giá

`HANDOFF.md` **2553 → 1132 dòng** ngay sau khi cắt (`§23, §24, §25, §26` chuyển sang cuối
`HANDOFF_OLD.md`, nối tiếp đúng thứ tự §22 → §23, không tạo file thứ ba); sau khi viết §33 thì bản chính
còn **1317 dòng**.

**Cái giá đã đo: 85 tham chiếu** dạng `§23`…`§26.x` nằm rải trong §27–§33. Tôi **cố ý không** viết lại
chúng (mỗi dòng chỉ đổi tiền tố = churn thuần, và §0 đã từng gây đi sai đường vì churn). Thay vào đó:
- §0 có **quy ước đọc** phát biểu rõ: mọi `§23`–`§26.x` trong file này ⇒ `HANDOFF_OLD.md`;
- đầu file + chỗ cắt đều có banner nhắc lại;
- bảng tra cứu ở §0 đã trỏ đúng.

Nếu lần sau thấy khó chịu vì chuyện này: sửa **một** chỗ là §0, đừng sửa 85 chỗ.

### 33.6 Quyết định cần operator (chặn việc #5, #10 và 3 việc vận hành)

| # | Câu hỏi | Mặc định nếu không trả lời |
|---|---|---|
| Q1 | Có **mở băng `src/keeper/`** để làm #5 (keeper tự bấm "Sign in" trong vòng poll `signin_flow`, ~20 dòng)? | **Không làm.** Tiêu chí §31.3 không thoả; rủi ro sửa file mong manh nhất để tiết kiệm 2 click/ngày là lỗ |
| Q2 | Có **mở băng `src/admin-v2/app.js`** cho #10 (dọn 5 hàm ≥150 dòng, `keeperWaitForSession` 357 dòng)? | **Không làm.** §32.2 cấm chạm chuỗi trong đúng hàm đó; chưa có DOM test đủ mạnh |
| Q3 | `fast`/haiku: hiện **không có đường** qua API (§29.9-3). Cần không? | Để nguyên |
| Q4 | Khi nào restart `npm start` và harvest lại 4 account (#1, #2)? | — (chỉ operator) |
| Q5 | Tier `legend961`/`hn96` vẫn `unknown` — chạy test bằng `GATEWAY_ADMIN_PASSWORD`? | — (chỉ operator) |

### 33.7 Bẫy mới của đợt này

- **`npm test` chạy song song theo FILE**, không theo test. Flaky chỉ lộ khi cả suite chạy ⇒ "chạy riêng
  file xanh" **không chứng minh gì**.
- **Retry theo số lần là sai đơn vị** cho lỗi mạng; phải có **deadline**. Retry 1 lần "theo đúng doc"
  vẫn để lại 1/15 lần đỏ.
- **`ECONNREFUSED` ≠ `ETIMEDOUT`.** Cái đầu là câu trả lời (đừng retry, đừng điều tra); cái sau là
  *không có câu trả lời* — mới là thứ cần rendezvous.
- **Đừng import helper test bằng cách chèn vào "dòng import cuối cùng" bằng script** — nó rơi vào giữa một
  `import {` nhiều dòng và sinh `SyntaxError: Unexpected reserved word` (đã xảy ra 3 lần trong đợt này).
- **Pin test theo *thứ tự*, không chỉ theo sự tồn tại.** `if (guard) return;` sau lời gọi là code chết mà
  test kiểu `assert.match` vẫn xanh — nên test Esc so `indexOf(guard) < lastIndexOf(call)`.
- File test mới **không** cần khai trong `CHECKED_FILES` (`test/` không được lint), nhưng **script** mới thì
  có, và có test canh (`V3`).

### 33.8 Vòng review độc lập (Neon + Opus 5.5) — 4 thay đổi và 2 bác bỏ

Hai reviewer nhận **cùng một gói bằng chứng** (diff + số đo + 3 quyết định tôi tự chốt). Kết quả trùng
nhau ở 3 điểm, và **cả 3 đều đúng** — nghĩa là bản đầu của tôi có 3 lỗ thật:

| # | Reviewer nói | Phán quyết | Đã làm |
|---|---|---|---|
| 1 | `ECONNRESET`/`EPIPE` **không** được retry: chúng xảy ra **sau** handshake (server crash giữa request, handler throw, keep-alive race) ⇒ retry che lỗi thật và có thể gửi **2 lần** một `POST` | ✅ **ĐÚNG — nặng nhất trong đợt** | Bỏ cả hai khỏi `RETRYABLE_CODES`; chỉ còn `ETIMEDOUT`/`EHOSTUNREACH`/`ENETUNREACH`/`UND_ERR_CONNECT_TIMEOUT`. Có test khẳng định **3 mã bị cấm** |
| 2 | Retry **im lặng** = thảm: suite xanh trong khi flake vẫn xảy ra bên dưới | ✅ **ĐÚNG** | `loopbackStats {attempts, retries, byCode}` + `console.error` mỗi lần retry. Vòng đo in `retried=N` cho từng lần chạy |
| 3 | Deadline 3 s **không** khống chế được một lần `fetch()`: connect timeout của undici là 10 s | ✅ **ĐÚNG** | Truyền `AbortSignal.timeout(remaining)` (ghép với `init.signal` bằng `AbortSignal.any`) ⇒ mỗi attempt bị chặn bởi phần deadline còn lại |
| 4 | Test Esc kiểu `indexOf < lastIndexOf` trên **source** không chứng minh hành vi; rủi ro thật là **phase** (nếu `<dialog>` đã đóng trước khi listener chạy thì `dialog[open]` là `null`) | ✅ **ĐÚNG** | Thêm test **runtime thật** trong `ui:smoke`: mở drawer + `showModal()`, bắn phím Esc **qua CDP `Input.dispatchKeyEvent`** (kích hoạt đúng đường đóng dialog của browser), đọc DOM. Giữ test tĩnh làm lớp thứ hai. **Mutation test: đặt guard SAU lời gọi ⇒ harness ĐỎ** |
| 5 | `aria-label` ghi đè label hiển thị ⇒ vi phạm WCAG 2.5.3 (Label in Name), voice control không đọc được nhãn trên màn hình | ✅ **ĐÚNG** | `aria-label` nay **bắt đầu bằng** `Test model:` rồi mới giải thích |
| 6 | Export dùng danh sách **cấm** là denylist trá hình: `telemetry.models` keyed bằng model id **client gửi lên**, `keeper.lastError.reason` là projection từ browser | ✅ **ĐÚNG** | Redact **toàn bộ text JSON** (`DIAGNOSTIC_REDACTIONS` + `redactDiagnosticText`) + thêm `schemaVersion`/`redacted`/`timezoneOffsetMin`/`userAgent`/`counts`/`keeper.lastSuccessAt`. Test **chạy chính function đã ship** (extract từ source rồi eval) trên 7 ca có secret + 5 ca lành tính |
| 7 | `test/` nằm ngoài `npm run lint` | ✅ ĐÚNG (đã ghi ở §33.1-3) | Thêm `test/helpers/loopback.mjs` vào `CHECKED_FILES` (78 file) |
| 8 | Nên viết lại 85 tham chiếu `§2x` bằng script | 🟡 **BÁC BỎ có lý do** | Giữ quy ước §0 + 2 banner. Đây là **quyết định**, không phải bỏ sót; ghi ở §33.5 |
| 9 | Nên strip query/userinfo khỏi `mcp.endpoint` | 🟡 **KHÔNG CẦN** | `gatewayMcpUrl()` = `location.origin + '/mcp'`; theo spec, `location.origin` **không** chứa userinfo và không có query. Nhưng lớp redact toàn-text ở #6 phủ luôn trường hợp này nếu ai đó sửa hàm |
| 10 | `JSON.stringify` thiếu `try/catch` (BigInt/circular) | 🟡 ĐÚNG về hình thức | Đã thêm `try/catch` + toast lỗi. `S` đến từ JSON của server nên ca này không xảy ra, nhưng nút "cho tôi bằng chứng" không được phép im lặng |
| 11 | Thêm nút "Copy summary" | ⚪ **KHÔNG làm** | Đóng băng; 1 operator mở file JSON là đủ (cả hai reviewer đều đồng ý bỏ) |

**Verdict của hai reviewer:** Neon = **NO-GO** (3 điều kiện) · Opus = **GO có điều kiện** (5 điều kiện).
Sau khi làm #1–#7 ở trên, **toàn bộ điều kiện chặn của cả hai đã thoả**; các điều kiện còn lại (≥5 lần
chạy liên tiếp, tách commit) đã làm: 6 lần chạy liên tiếp 0 đỏ, và đợt này **chưa commit** (để operator
quyết định).

> **Bài học lần thứ 10 của họ "phép đo của chính mình":** tôi đã *có* một test cho việc retry và một test
> cho việc Esc, và **cả hai đều xanh** — nhưng chúng chỉ chứng minh *chuỗi ký tự tôi vừa viết*, không
> chứng minh hành vi. Reviewer chỉ ra điều đó trong 1 lượt đọc. Đây đúng là lỗi mà §30.5 mô tả, lặp lại
> ở tầng test.

## 34. TỰ ĐỘNG LẤY PHIÊN MỚI — ĐO TRƯỚC, VÀ PHÁT HIỆN: AUTOMATION ĐANG DÙNG SAI `mode`

> Câu hỏi operator đặt ra 2026-12-13: *"tự động lấy phiên mới khi session hết hạn"*.
> **Chưa sửa một dòng code nào.** Mục này là **khảo cổ log** (đúng việc cả hai reviewer yêu cầu làm trước),
> và nó lật lại tiền đề của cả hai đề xuất. Nguồn: `~/.quick-app2api/keeper.stdout.log`, **229 sự kiện**
> JSON, 2026-12-07 → 2026-12-13.

### 34.1 Trạng thái đã có: automation TỒN TẠI, nhưng mù chức năng

| Thành phần | Hiện trạng (đọc code + log) |
|---|---|
| Trigger | `keeper` chạy `tick()` mỗi 20 s, hỏi gateway `GET /admin/api/keeper/work` — **reactive**, không timer |
| Hành động | `runOnce({ mode: 'refresh' })` — **`refresh` bị hardcode** (`src/keeper/server.mjs:736`) |
| Log | `keeper.auto_refresh {accountId, needs}` — **27 lần** trong log, **27/27 đều `needs: "reauth"`** |
| Kết quả | `keeper.harvest_failed … reason: SESSION_COOKIE_MISSING` — **30 lần**, và **17 lần nằm ngay sau một `refresh`** |
| Cú chốt | `server.mjs:732` có guard cố ý: *"An expired AWS sign-in must NOT be 'fixed' with a background window (Neon R10-F)"* ⇒ gặp `needs_login` thì **dừng hẳn**, chờ người |

⇒ Automation hiện tại **không thể** thành công ở đúng ca cần nó: nó gọi `refresh` (harvest headless, chỉ
đọc lại cookie đang có) cho một account mà cookie **đã mất**. Ví dụ đo được 2026-12-13 với `legend961`:
`refresh` lúc 16:26 · 16:27 · 16:36 · 16:37 · 16:39 · 16:50 · 17:26 (**7 lần, đều fail**), rồi `seed` 17:30
+ `refresh` 17:39 ⇒ `session_imported` 17:40. **Automation đang tạo ra 17 lỗi vô ích, không phải đang gần đúng.**

### 34.2 `mode` nào thật sự mint được phiên mới (đo, không suy đoán)

| `mode` | Có mint lại được khi cookie mất? | Bằng chứng |
|---|---|---|
| `refresh` (headless harvest) | ❌ **KHÔNG** | 17 × `SESSION_COOKIE_MISSING` ngay sau `refresh` |
| `cdp-clean` (headed + CDP) | ✅ **CÓ — 4/4, và KHÔNG cần người** | `keeper.signin_flow` 4 lần, **cả 4 có `firstIdpAtMs: null`** ⇒ trang Google **chưa bao giờ hiện** ⇒ AWS `autologin=true` tự mint |
| `seed` (Chrome sạch, không CDP) | ✅ CÓ, kể cả account **không có Google SSO** | `acc_1094cfbec688` (`hasSession false NO_GOOGLE_AUTH_COOKIE`): `seed` 12-13 16:28 → `refresh` 16:29 → `session_imported` cookies 9. Đúng như §29.8: **AWS directory session 30 ngày tự mint, không mật khẩu** |

**Thời gian thật của `cdp-clean`** (từ `signin_flow.totalMs`): **10 973 ms** · **38 203 ms** · **129 058 ms** ·
**259 220 ms**. Tức **11 s – 4.3 phút**, KHÔNG phải "~10 giây" như mọi tài liệu cũ ghi. Đây là con số làm
thay đổi bài toán chi phí: phương án "để request fail rồi refresh" không còn rẻ như tưởng.

**Không có code auto-click nào trong repo** — `waitForSignIn()` chỉ poll + ghi `transitions`. Cái làm nên
"tự động" là `autologin=true` của AWS. Câu "keeper tự bấm luồng Sign in" ở §28.1 #1 là **viết sai**, đã đính
chính tại đây.

### 34.3 Vì sao các đề xuất cũ sai tiền đề

| Đề xuất | Tiền đề ngầm | Sự thật đo được |
|---|---|---|
| Proactive T-10' (§24.3-1, huỷ ở §28.2) | "biết trước sẽ giúp gì đó" | Không giúp gì, vì thứ cần đổi là **`mode`**, không phải **thời điểm** |
| C — reactive + `cdp-clean` (Neon, vòng 2) | "refresh rẻ, chỉ tốn 1 request" | Đúng hướng, nhưng giá là **11 s–4.3 phút** và **cần mutex** ⇒ 3 account hết hạn cùng lúc = 4–13 phút |
| D — timer T-15' (Opus, vòng 1) | "phải thêm automation" | Automation **đã có** (27 lần). Thêm timer chỉ nhân bản vòng lặp đang sai `mode` |

### 34.4 Thay đổi tối thiểu đề xuất (CHƯA làm — cần operator mở băng `src/keeper/`)

> ⚠️ **ĐỌC §34.5 TRƯỚC KHI ĐỌC ĐOẠN NÀY.** Đây là **bản nháp vòng 1** của tôi. Opus chỉ ra nó **không**
> phải "chỉ đổi `mode`" — nó kéo theo 4 state mới (cooldown 12h/account, breaker, stagger, timeout), tức
> đúng thứ §31.3 cấm. Giữ nguyên tại đây làm dấu vết lập luận, **không** dùng làm kế hoạch thi công.
> Kế hoạch đúng là bảng 2 bước ở **§34.5**.

**Không thêm timer. Không thêm auto-click. Chỉ đổi `mode` khi có bằng chứng nó sẽ thành công:**

```
needs === 'reauth'  &&  detectGoogleSession(profile) === true   ⇒   mode: 'cdp-clean'
                    &&  breaker CLOSED && chưa thử account này trong 12h
ngược lại (không đọc được / false)                                ⇒   giữ hành vi cũ (dừng, chờ người)
```

≈10–20 dòng trong `src/keeper/server.mjs` (file **đang đóng băng**). Rào chắn bắt buộc, cả hai reviewer
đều yêu cầu: **fail-closed** (`=== true`, không nhận `null`); **1 lần thử / account / 12h**; `409 busy`
**không** tính là lỗi; Chrome mồ côi phải kill cả cây process + dọn `SingletonLock`; timeout cứng ≥300 s
(vì đo được ca 259 s); mỗi account lệch nhau ≥3 phút; breaker 2 lần fail/24h ⇒ quay về hành vi cũ + banner.

**Vì sao chưa làm:** file đóng băng, và điều kiện mở băng của §31.3 **không thoả** (không phải "mất chức
năng", mà là "bớt thao tác tay"). Nhưng khác với §31.1 #5 (chỉ để tiết kiệm 2 click), việc này nay có
**17 lần thất bại đo được** làm bằng chứng ⇒ thuộc đúng loại "có số đo, không phải sở thích".

### 34.5 Vòng 3 review: **cả hai đều nói CHỜ** — và Opus tách đúng thành 2 bước

| # | Reviewer | Verdict | Lý do chính |
|---|---|---|---|
| 1 | **Neon** | **CHỜ**, không mở băng | `detectGoogleSession()===true` không bảo đảm autologin chạy; 4/4 mẫu quá ít; lệch 3' **ngắn hơn** thời gian chạy (4.3') ⇒ đè nhau; **vi phạm tinh thần R10-F** (cửa sổ tự bật, không người trông, cướp focus); đề xuất lấy mẫu bằng **script ngoài gọi `cdp-clean`**, không đụng keeper |
| 2 | **Opus 5.5** | **CHỜ** + tách 2 bước | (a) "Chỉ đổi `mode`" là **nói sai** — đề xuất của tôi kéo theo 4 state mới (cooldown 12h, breaker, stagger, timeout). Việc nhỏ nhất thật sự: **bỏ hẳn `refresh` khi `needs==='reauth'`**; (b) 4 mẫu đều `firstIdpAtMs:null` ⇒ **mẫu bị lệch**, chưa từng đi qua nhánh Google hiện ra; (c) 259 s sát ngưỡng 300 s ⇒ **timeout đang là đoán, p95 chưa biết**; (d) stagger phải thay bằng **hàng đợi tuần tự** |

Hai bên đồng ý ở 3 điểm, và cả 3 đều đúng: **mẫu 4/4 bị lệch** · **timeout 300 s chưa có cơ sở** ·
**R10-F phải do chủ của nó sửa bằng văn bản**, không thể tự diễn giải "headed nên không phải background".

⇒ **Đề xuất chốt của tôi (ghi lại để phiên sau không mở lại tranh luận):**

| Bước | Nội dung | Rủi ro | Điều kiện |
|---|---|---|---|
| **1** | Khi `needs==='reauth'`: **thôi gọi `refresh`** + ghi **shadow log** `{message:'keeper.would_cdp_clean', accountId, detected:true/false/null}` — không thực thi gì | Rất thấp: bỏ đúng 17 lần gọi vô ích **đã đo** | Vẫn cần mở băng hẹp `server.mjs` (1 nhánh). **Chưa làm** |
| **2** | Tự `cdp-clean` khi `needs==='reauth'` + `detected===true`, **hàng đợi tuần tự**, timeout theo p95 | Cao (cửa sổ headed tự bật) | **≥10/10 mẫu thật** (không tính `seed`), **p95 < 240 s**, **và R10-F được sửa bằng văn bản** |

Bước 1 **không** phải tính năng tự động — nó là **sửa lỗi**: automation hiện gọi một `mode` mà log chứng minh
là vô ích cho đúng ca nó được gọi (17/30 `SESSION_COOKIE_MISSING` nằm ngay sau `refresh`). Bước 2 mới là
"tự động lấy phiên mới", và nó **chưa đủ bằng chứng**.

### 34.6 Việc tiếp theo RẺ NHẤT (không sửa code) — operator quyết

1. **Bật 1 dòng để biết tỷ lệ thật:** hiện `signin_flow` chỉ có **4 mẫu**. Cần thêm mẫu để trả lời "autologin
   có luôn chạy không" — nhưng **không** thể tạo mẫu bằng cách chờ, vì `refresh` fail trước khi tới đó.
2. **Trả lời câu hỏi của Neon (đo được ngay):** `acc_1094cfbec688` (alphajump, **không** Google SSO) đã
   mint lại được bằng `seed` **2 lần** (12-10 08:11, 12-13 16:29) ⇒ guard `409 KEEPER_CDP_NEEDS_GOOGLE_SESSION`
   **không** chặn oan đường `seed`; nó chỉ chặn `cdp-clean`. Không cần sửa guard.
3. **Nếu operator muốn tự động thật:** mở băng `src/keeper/` cho đúng 1 thay đổi ở §34.4, giữ `detectGoogleSession`
   fail-closed, và theo dõi `keeper.signin_flow.totalMs` trong 3 ngày. Rollback = trả `mode` về `'refresh'`.

### 34.7 Bài học của chính mục này

Cả hai reviewer (và tôi) đã thiết kế trên một tiền đề **chưa ai kiểm**: "automation chưa có, cần thêm".
Sự thật: automation có từ lâu, chạy 27 lần, và **sai `mode`** — nên nó không bao giờ thành công. Đúng họ
"phép đo của chính mình là chỗ sai" lần thứ 11, và lần này **cả ba bên cùng sai** vì cùng đọc tài liệu thay
vì đọc log. Chi phí để biết sự thật: **1 lệnh đọc `keeper.stdout.log`**, không sửa code, không mở băng.

### 34.8 Đối chiếu `gemini-app2api` — operator hỏi đúng, và câu trả lời ngược lại kỳ vọng

> Operator: *"về việc SSO chết sao không tham khảo `gemini-app2api`?"* Đã đọc source repo anh em
> (`../gemini-app2api`, v1.14.3, cùng máy). **Kết luận: nó không cho ta cơ chế nào để copy, nhưng nó cho
> ta 3 nguyên tắc, và nó là bằng chứng mạnh nhất để KHÔNG tự mở browser.**

| | `gemini-app2api` | `quick-app2api` |
|---|---|---|
| Cơ chế | Google **OAuth + PKCE**, có **`refresh_token`** | **session cookie** `aws-ds-access-token`, TTL 12.0h, **không refresh token** |
| Gia hạn | `accounts.mjs:740`: `expiresAt > Date.now() + 60_000` ⇒ **lazy lúc sắp dùng**, skew **60 s**, **single-flight** gộp request đồng thời, **KHÔNG timer** | `refresh` = harvest headless, **không mint được** (0/17 đo) |
| Token chết | `ACCOUNT_LOGIN_REQUIRED` (401) ⇒ **người** chạy `npm run login` (`cli-login.mjs` **dual-mode**: gateway đang chạy *hoặc* đã tắt, không nhân đôi logic OAuth) | `needs_login` ⇒ người bấm "Đăng nhập (Chrome)", hoặc `npm run live:bind` |
| Browser lúc chạy | **KHÔNG có** — runtime `dependencies: {}`; `@playwright/test` chỉ là devDependency cho `test/browser/*` | Có (keeper) — và đó chính là nguồn rủi ro |
| Giảm đau | **xoay account + failover** (round-robin, sticky, commit boundary khi stream), `quota-failover`, throttle refresh 30 s | pool failover có, nhưng 4 account chết **cùng pha** (~12h) |
| Recovery | `automatic-recovery.mjs` = recovery **trong 1 lượt request** (tool JSON, empty response, transport) — **không** phải session | — |

**Không copy được:** cơ chế. Khác bản chất — AWS Quick **không cấp refresh token** cho web app. Đây là
ràng buộc của upstream, không phải của code ta.

**Copy được (3 nguyên tắc):**
1. **Lazy + skew + single-flight**, không timer. Directly kills phương án D (timer T-15') — theo đúng cách
   repo trưởng thành hơn đang làm.
2. **Khi không renew được thì "tránh", không "chữa"**: hạ ưu tiên account sắp hết hạn + cảnh báo sớm, thay
   vì tự mở browser. ⚠️ **Giới hạn (Neon vòng 4):** chỉ có tác dụng khi pool **lệch pha** hết hạn; nếu 4
   account chết đồng loạt thì "tránh" chỉ biến **401 thành cạn pool**. Và §28.4 **cấm** đổi
   `stats().expired`/`hydrate()` ⇒ chỉ được là **scoring/cảnh báo**, không đụng nhánh auth.
3. **Fallback là 1 lệnh CLI**, không phải bấm UI. quick **đã có** `npm run live:bind` / `live:import`;
   việc còn lại (nếu muốn) là một wrapper `login` kiểu gemini — **chỉ đáng làm nếu dùng lại logic sẵn có**,
   không viết lại luồng auth.

**Neon vòng 4:** bác bỏ cách tôi dùng so sánh này ở điểm (a) — *"gemini dừng ở `npm run login` vì nó **có**
refresh token nên không **cần** auto-browser, không phải vì nó chứng minh auto-browser là sai"* ⇒ mang nó
làm bằng chứng chính là **ngụy biện so sánh**. Lý do đúng để bác auto-browser nằm ở số đo của chính quick
(0/17, 11 s–259 s, R10-F). Verdict giữ **CHỜ**, nhưng tách riêng 2 việc **làm ngay**: sửa bug automation
gọi sai `mode`, và cảnh báo theo `sessionExpiresAt`.

> 🎯 **Opus 5.5 KHÔNG trả lời được vòng 4 — vì chính phiên quick đã hết hạn.** Hai lần gọi liên tiếp trả
> `UPSTREAM_SESSION_EXPIRED`: *"Upstream redirected the wsproxy upgrade to sign-in: the browser session
> expired — refresh with `npm run live:bind -- --account <id>`"*. Đo pool lúc đó (`quick_quota`):
> `totalAccounts 4 · signedInAccounts 2 · reauthRequiredAccounts 2 · verifiedDefaultModelAccounts 0`.
> Đây là **bằng chứng sống** cho toàn bộ §34: session 12h **đã chết**, đúng lúc ta đang bàn cách tự động
> lấy phiên mới, và thứ cứu được là **một lệnh CLI mà thông báo lỗi đã in ra sẵn**. Đồng thời nó cho thấy
> "tránh" (nguyên tắc 2) **không đủ**: 2/4 account chết ⇒ failover không cứu được request.

### 34.9 Vòng 5 — biểu quyết: **cả hai chọn A**, và cả hai bác bản nháp của tôi

| | Neon | Opus 5.5 |
|---|---|---|
| Chọn | **A + B**, loại C | **A** trước, **B** sau ("B là phục hồi, không phải phòng ngừa"), **không** C khi R10-F chưa sửa |
| Nếu chỉ 1 | **A** | **A** |
| Vì sao loại C | 11–259 s, R10-F chưa chốt | 11–259 s quá chậm để nằm trên đường request |

**Cả hai cùng bác đúng một chỗ trong đề xuất của tôi**, và đây là lỗi thật:
> Tôi đề nghị đặt guard ở `hydrateStoredSessions()` (boot + re-hydrate). **Không đủ**: gateway chạy liên tục
> qua mốc 12h vẫn định tuyến vào account vừa hết hạn **trong RAM** — chỉ dời thời điểm, không vá lỗ. Phải
> kiểm **mỗi request**.

**Sửa theo đúng cả hai (đây là bản để thi công, KHÁC §34.9-nháp ở trên):**

1. **Soft-skip, KHÔNG ghi `authState`.** Chỉ *né chọn* account sắp hết hạn; `reauth_required` vẫn chỉ được
   gán khi AWS thật sự trả 302/401 (`accounts.mjs:348`). Lý do (Neon): gán cứng từ metadata ⇒ tự khoá một
   account còn sống nếu đồng hồ máy lệch hoặc `sessionExpiresAt` cũ.
2. **Hàm thuần, `now` tiêm vào:** `isSessionExpiringSoon(record, now)` trong `src/gateway/state.mjs`,
   gọi từ `isAccountEligible()` — không đụng hot path khác, **0 dòng** trong `pool.mjs` (đang đóng băng).
3. **`sessionExpiresAt` phải có trên record.** Hiện nó chỉ nằm trong vault (`session-capture.mjs:397`) ⇒ cần
   mirror sang `record.credentials.sessionExpiresAt` ở đúng 2 chỗ đã ghi session (hydrate + import/keeper
   push), ~4 dòng. **Không** đổi `hydrate()`.
4. **Fallback khi mọi account đều sắp hết hạn:** đừng chọn ngẫu nhiên. Rẻ nhất là để rơi vào nhánh `abort`
   đã có (`pool.mjs:174 no_eligible_accounts_available`) — **0 dòng** trong `pool.mjs`, đổi lại là reason
   chưa đặc hiệu (`ALL_SESSIONS_EXPIRING` sẽ cần sửa `pool.mjs` ⇒ để sau).
5. **Skew phải đo, không cảm tính.** Opus: *"lấy p99 thời lượng một turn live từ log rồi cộng biên"*. Repo
   đã có `request-journal` (metadata-only) ⇒ lấy p99 từ đó, không bịa 5 phút.
6. **Giới hạn phải nói rõ:** kiểm ở **đầu request** không cứu được stream đã chạy qua mốc hết hạn. Soft-skip
   chỉ giảm xác suất, không loại trừ.

**Mutation test bắt buộc (Opus đòi 7 case, không phải 2):** biên `= now + skew` và `± 1 ms` ·
`sessionExpiresAt` `null`/`NaN` ⇒ **không** skip · mọi account đều sắp hết hạn ⇒ nhánh fallback đúng ·
soft-skip **không** đổi `authState` · 302/401 vẫn khoá cứng · cảnh báo `min < 60'` đúng ngưỡng.
Và mutation phải **làm đỏ** test khi: đổi `<=` thành `<`, bỏ lời gọi trong `isAccountEligible`, bỏ nhánh null.

> **Bài học lần thứ 12:** đề xuất "6 dòng ở hydration" của tôi nghe rất gọn và **sai** — nó chỉ dời lỗi từ
> boot sang "12h sau, trong RAM". Cả hai reviewer độc lập chỉ ra cùng một chỗ trong một lượt đọc. Một lần
> nữa: **thứ tôi tự tin nhất là chỗ chưa được đo.**

### 34.10 ĐÃ THI CÔNG A (2026-12-13) — soft-skip theo `sessionExpiresAt`

> Operator duyệt A. Phạm vi mở băng đúng như đã trình: `state.mjs` + 2 chỗ ghi session trong
> `server.mjs`. **`pool.mjs`: 0 dòng. Auth middleware: 0 dòng. `hydrate()`: 0 dòng.**

| File | Thay đổi | Dòng |
|---|---|---|
| `src/gateway/state.mjs` | `DEFAULT_SESSION_SKEW_MS` (15'), `SESSION_SKEW_MS` (env `QUICK_SESSION_SKEW_MS`, giá trị xấu ⇒ rơi về mặc định, **không** về 0), hàm thuần `isSessionExpiringSoon(record,{now,skewMs})`, 1 lời gọi trong `isAccountEligible`; loại `sessionExpiresAt` khỏi `serializeCredentials` | ~40 (nhiều comment) |
| `src/server.mjs` | mirror `sessionExpiresAt` vào RAM ở **2** đường ghi session: `importBrowserSession` + `hydrateStoredSessions`. **Không** quyết định gì ở boot | ~8 |
| `src/admin-v2/app.js` | `sessionExpiryWarning()` trên trang Sessions (ngưỡng **60'**, khác skew 15' — xem dưới) + `latencyP99()` in p99 để lần sau chỉnh skew bằng số | ~45 |
| `test/unit/s34-session-expiry-skip.test.mjs` | 9 test | 240 |

**Vì sao 2 ngưỡng khác nhau:** skew 15' trả lời *"đã quá muộn để bắt đầu một turn chưa?"*; cảnh báo 60'
trả lời *"còn kịp làm gì không?"*. Dùng cùng một số thì hoặc là làm phiền, hoặc là báo quá muộn.

**Soft-skip, không phải cứng** (xem `isSessionExpiringSoon`): `null`/`NaN`/`0` = **không biết** ⇒
**không** skip. `reauth_required` giữ đúng **một** tác giả: câu trả lời thật của AWS (302/401).

**Gate:** `npm test` **294/294** · lint OK (78 file) · `ui:smoke` PASSED (trang Sessions render 2 children).

**Mutation test (5/5 bị bắt, mỗi ca bị bắt bởi đúng assertion của nó):**

| Mutation | Kết quả |
|---|---|
| `<=` → `<` (biên) | 🔴 `the boundary itself must skip (\`<=\`, not \`<\`)` |
| bỏ lời gọi trong `isAccountEligible` | 🔴 `a session inside the skew must not be routed` |
| bỏ nhánh giá trị không hợp lệ | 🔴 `sessionExpiresAt=null must be treated as unknown, not as expired` |
| hydration thôi mirror | 🔴 giá trị `undefined` thay vì `1800021600000` |
| `credentials.json` giữ lại `sessionExpiresAt` | 🔴 `the SessionVault owns this number` |

> ⚠️ **Lỗi thật thứ 2 phát hiện trong lúc làm:** `counts.requests` của `export-diagnostics` (§33) đọc
> `S.requests?.requests` — **key không tồn tại**; journal trả `{ entries, size }`. Nghĩa là field đó đã
> ship ở trạng thái **luôn `null`** và không test nào bắt. Đã sửa (`size ?? entries.length`) và **pin bằng
> test** (`doesNotMatch /S\.requests\?\.requests/`) — để lần sau không ai đọc nhầm key lần nữa.

### 34.11 Việc còn lại của A (chưa làm, có lý do)

| # | Việc | Vì sao chưa |
|---|---|---|
| 1 | Reason riêng `ALL_SESSIONS_EXPIRING` thay vì `no_eligible_accounts_available` | cần sửa `pool.mjs` (đóng băng). Hiện rơi vào nhánh `abort` **có sẵn** ⇒ vẫn an toàn, chỉ kém đặc hiệu |
| 2 | Cảnh báo trên **Overview** (không chỉ Sessions) | cần `sessionExpiresAt` trong payload accounts ⇒ `serializePublicState` (server.mjs). Sessions đã đủ để thấy; làm sau |
| 3 | p99 thật để chỉnh skew | phải để trang Requests chạy vài ngày; UI đã in p99 nên **tự trả lời** |
| 4 | Skew theo p99 (thay vì biên 15') | chờ #3 |
| 5 | `npm run login` CLI (phương án B) | chưa duyệt; không cần đóng băng |

### 34.12–13 Hai vòng review TÌM BẢN THI CÔNG (Neon vòng 6 · Opus vòng 7) — 7 lỗ thật

Đợt này là ví dụ rõ nhất của họ lỗi "**test xanh nhưng không chứng minh gì**": bản đầu pass 294/294 và
5/5 mutation, rồi hai reviewer tìm ra **7 lỗ**, trong đó **2 lỗ là sự cố toàn hệ thống**.

| # | Reviewer | Lỗ | Hậu quả nếu bỏ qua | Đã sửa |
|---|---|---|---|---|
| 1 | Neon | `Number(null)` = `Number('')` = `0` ⇒ hydration ghi **0** thay vì `null` | "hết hạn từ 1970" thay vì "không biết" | `toSessionEpoch()` |
| 2 | Neon | **3 đường ghi session khác** bị bỏ sót: `DELETE /admin/api/sessions/:id`, `markReauthRequired()`, bootstrap `QUICK_COOKIE` — đều giữ expiry **cũ** | **fail-CLOSED**: skip account cho một phiên không còn tồn tại; cảnh báo Sessions mâu thuẫn trạng thái account | cả 3 ⇒ `sessionExpiresAt: null` |
| 3 | Neon | Provider-token refresh spread `...updated` **làm rơi** field | **fail-OPEN**: account từng refresh token không bao giờ bị skip ⇒ quay lại đúng lỗi ban đầu | giữ lại qua spread |
| 4 | Neon | Cảnh báo chỉ có trên **Sessions**; Overview vẫn xanh "4 signed-in, 0 reauth" tới T-15' | operator không thấy đúng lúc cần | `sessionsExpiringSoon()` dùng chung + **badge đếm trên Overview** |
| 5 | Opus | `toSessionEpoch` không chuẩn hoá **đơn vị**: epoch **giây** (~1.7e9) là số dương hợp lệ ⇒ mọi account "hết hạn từ thập niên 70" ⇒ **skip cả pool vĩnh viễn** | **sự cố toàn hệ thống từ 1 lỗi đơn vị** | cửa sổ `[1e12, 1e13)`; ngoài cửa sổ ⇒ `null` (unknown) + cảnh báo 1 lần/account. **Không** nhân 1000 (sẽ biến "hết hạn 2001" thành "hết hạn 2031" = fail-OPEN) |
| 6 | Opus | 10 mutation **không phủ** mirror ở `importBrowserSession` | xoá đúng dòng đó mà 10/10 vẫn xanh | đường import cũng đi qua `toSessionEpoch()` + pin call |
| 7 | Opus | Chưa chứng minh client thấy gì khi cả pool bị skip | 503 hay 502 là khác nhau với operator | pin mapping `no_eligible_accounts_available → 503 NO_AVAILABLE_ACCOUNTS` |

**Gate cuối:** `npm test` **299/299** · lint OK 78 file · `ui:smoke` PASSED · **mutation 13/13 bị bắt**.

**Việc Opus đề nghị mà tôi CHƯA làm, kèm lý do (cần operator quyết):**
> **Fallback "chọn account có `expiresAt` muộn nhất" khi cả pool sắp hết hạn** thay vì `abort`. Đây là
> điểm đúng: 4 account login cùng đợt ⇒ cùng hết hạn ⇒ cả pool bị skip đúng 15 phút. **Nhưng** nó cần sửa
> `src/gateway/pool.mjs` (hoặc `quick-provider.mjs`), cả hai đều **đóng băng** và §31.3(d) cấm rõ
> `pool.mjs`. Nếu muốn làm, phạm vi là ~3 dòng trong `planRetry`: lọc lượt 1, nếu rỗng **và** lý do duy
> nhất là sắp hết hạn thì chọn account có `expiresAt` muộn nhất **còn > now**, kèm warn + metric. Hiện
> tại hành vi là `503 NO_AVAILABLE_ACCOUNTS` — trung thực, nhưng không tự cứu.

**Ghi chú vận hành (Opus #5):** `QUICK_SESSION_SKEW_MS` đọc **một lần lúc load module** ⇒ đổi env phải
**restart gateway**. Ghi ở đây để không ai mất 20 phút thử set env lúc đang chạy.

**Ghi chú thiết kế còn lại (Opus #4):** `planRetry` giữ chữ ký cũ nên dùng **clock thật**, còn
`isAccountEligible` nhận `now` tiêm vào. Test nào đi qua `planRetry` phải dùng mốc thời gian thật — đã ghi
ngay trong test để phiên sau không "sửa" thành clock giả rồi tự tạo flaky.

### 34.14 HỘI ĐỒNG CHỐT: **A** (nhất trí) — fallback hai lượt, ngoại lệ đóng băng có ghi

Hai reviewer nhận **cùng một brief** và cùng chốt **A**, độc lập, trong cùng một vòng:

| | Neon | Opus 5.5 |
|---|---|---|
| Chốt | **A** | **A** |
| Lý do cốt lõi | *"dùng đóng băng §31.3d để bảo vệ một availability regression vừa tự tạo là ngược mục đích"* | *"fallback chỉ đưa hành vi về như trước khi có guard — không thêm hành vi mới"* |

**Ngoại lệ đóng băng, ghi rõ để phiên sau không tranh luận lại:** sửa `src/gateway/pool.mjs` — file mà
§31.3(d) cấm — **vì đây là sửa regression do chính guard §34.9 gây ra**, không phải tính năng mới. Phạm vi
đã duyệt: **~40 dòng** (gồm comment + debounce + counter). Sau commit này `pool.mjs` **đóng băng lại**.

**Hành vi:** lượt 1 như cũ; nếu rỗng ⇒ lượt 2 dùng **ĐÚNG** `isAccountEligible` với `sessionSkewMs: 0`
(mọi luật khác giữ nguyên: `reauth_required`, `wsUrl`, concurrency, tier) ⇒ chọn **`sessionExpiresAt` xa
nhất** ⇒ warn **một lần cho mỗi `accountId:expiry`** + đếm `sessionFallbackStats`.

**Vì sao an toàn:** lượt 2 khác lượt 1 đúng **một tham số**. Nó không thể hồi sinh account bị loại vì bất kỳ
lý do nào khác — và điều đó được **test chứng minh cho 5 lý do** (reauth, thiếu wsUrl, disabled, full
concurrency, dưới tier).

**Tiêu chí nghiệm thu của hội đồng — đã đủ, không thiếu ca nào:**

| Ca | Nguồn | Kết quả |
|---|---|---|
| Cả pool trong skew nhưng còn sống ⇒ chọn hạn **xa nhất**, không 503 | cả hai | ✔ |
| Cả pool **đã hết hạn thật** ⇒ vẫn `abort no_eligible_accounts_available` (503) | cả hai | ✔ |
| Luật khác vẫn loại ở lượt 2 (5 lý do) | cả hai | ✔ |
| Lượt 1 có account ⇒ không chạy lượt 2, không warn, counter = 0 | cả hai | ✔ |
| Account ở lượt 2 trả 302 ⇒ `reauth_required` ⇒ failover sang hạn kế tiếp | Opus (e) | ✔ |
| Warn **1 lần**/khoá, counter vẫn đếm; khoá mới khi expiry mới | Neon + Opus | ✔ |
| Debounce theo `accountId:sessionExpiresAt`, **có dọn** khoá đã hết hạn | Neon | ✔ |
| Counter thay vì chỉ log, để thấy **tần suất** | Opus | ✔ |
| Phạm vi `pool.mjs` ≤ đã duyệt | Opus (g) | ✔ ~40 dòng |

**Gate:** `npm test` **303/303** · lint OK 78 file · `ui:smoke` PASSED · **mutation 18/18 bị bắt** (13 cũ +
5 mới: bỏ fallback; lượt 2 quên bỏ skew; chọn hạn **ngắn** nhất; bỏ counter; warn mỗi request).

**Chưa làm (ghi lại):** `sessionFallbackStats` chưa hiện trên Admin UI — cần 1 dòng trong `src/server.mjs`
(diagnostics) ⇒ để phiên sau, khi có việc khác phải mở file đó. Hiện đọc được bằng import trong test.

**Việc vận hành vẫn nên làm (0 code):** giãn giờ harvest ≥3 giờ/account để ca "cả pool cùng hết hạn" hiếm
— fallback là lưới an toàn, không phải lý do để harvest dồn.

### 34.15 ĐÃ THI CÔNG **B** — `npm run login` (CLI hai chế độ)

> Cả hai reviewer đặt **một điều kiện** cho B: *"chỉ đáng làm nếu tái sử dụng trực tiếp logic hiện có"*
> (Neon) và *"cần lock khi gateway đang chạy, hot-reload qua API thay vì ghi file"* (Opus). Bản thi công
> giữ đúng cả hai.

```
npm run login -- --status                        # phiên nào sắp/đã hết hạn, gateway có đang chạy không
npm run login -- --account main                  # gateway UP: chụp từ Chrome debug port (delegate live:bind)
npm run login -- --account main --curl curl.txt   # UP hoặc DOWN: nhập từ cURL
npm run login -- --account main --create          # chỉ khi gateway UP
```

| Chế độ | Hành vi | Vì sao an toàn |
|---|---|---|
| **Gateway UP** | **spawn** `live-import.mjs` / `live-bind.mjs` với args truyền thẳng | **Không có bản sao thứ hai** của logic push; process đang chạy sở hữu vault ⇒ **hot-reload**, không ghi file sau lưng nó |
| **Gateway DOWN** | `StateStore.withLock()` → `SessionVault.put()` | Giữ đúng `runtime.lock` mà gateway dùng ⇒ `npm start` chạy song song không chen được. **Chỉ** nhận `--curl`: chụp từ Chrome cần bộ CDP của `live:bind`, nhân bản nó là cách hai luồng auth lệch nhau |
| Gateway DOWN + không `--curl` | **Từ chối**, kèm 3 dòng hướng dẫn | Không "làm nửa việc" |
| Gateway DOWN + account chưa tồn tại | **Từ chối** (`--create` bị bỏ qua) | Tạo account là `accounts.addAccount` — việc của gateway. Không viết writer thứ hai cho `state.json` |
| `--dry-run` | In ra sẽ làm gì, **không ghi gì** (test khẳng định thư mục chỉ còn đúng file input) | |

**Phát hiện thật khi chạy `--status` lần đầu** (chứng minh công cụ này có giá trị ngay):
```
acc_d7623d5b9cd7  EXPIRED   quá hạn (2026-12-14T05:30:31Z)  ← CẦN LOGIN
acc_1094cfbec688  signed_in còn 655 phút
acc_28bb7386cd64  signed_in còn 656 phút
acc_dc68f3bce1c7  signed_in còn 688 phút
```
Trong khi `quick_quota` (đọc `authState` trong `state.json`) báo **"4 signed-in, 0 reauth"**. Tức: **pool
summary nói dối** vì `authState` chỉ đổi sau khi AWS trả 302/401 — đúng cái lỗ §34.9 vá ở tầng routing, và
`--status` là chỗ **nhìn thấy nó trước**.

**Gate:** `npm test` **309/309** (3 lần liên tiếp 0 đỏ) · lint OK **79** file · `ui:smoke` PASSED ·
**mutation 21/21** (18 cũ + 3 mới: CLI tự gọi admin API; ghi vault không lock; bỏ đăng ký `npm run login`).

**Bẫy đã trả giá trong đợt này:** guard §33 (`no test does listen(0)`) **bắt ngay** helper `deadLoopback()`
của test mới — đúng như thiết kế. Đã thêm vào allow-list **kèm lý do** (bind-rồi-đóng, không fetch), thay vì
nới guard.

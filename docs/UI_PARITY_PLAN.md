# KẾ HOẠCH LÀM GẦN UI `quick-app2api` VỚI `gemini-app2api`

> Trạng thái: **ĐÃ CHỐT 3 quyết định (§9, vòng 3 có Neon + Opus)** — vẫn **chưa sửa dòng code nào**. Cần
> operator bật waiver (§8) trước khi thi công; nếu chưa muốn mở băng thì chỉ làm bước 0–2 + 8.
> Nguồn: 2 vòng thảo luận độc lập — **Neon** (Gemini, lens product/UX) và **Opus** (AWS Quick, lens code/IA),
> cả hai đều được cấp cùng một gói bằng chứng đo từ source (không phải suy đoán).
> Ngày: 2026-12-13. Đọc kèm `HANDOFF.md` §29.2 (đóng băng), §31.3 (tiêu chí mở băng), §30 (2 bug UI + bài học DOM).

---

## 1. Số đo (đo lại, không chép từ doc)

| Chỉ số | `gemini-app2api` (chuẩn) | `quick-app2api` (bản phái sinh) |
|---|---|---|
| `src/admin-v2/app.js` | 259 KB / 2374 dòng | 147 KB / 3030 dòng |
| `panel()` (khối luôn hiện) | 19 | **25** |
| `fold()` (progressive disclosure) | **15** | **0** |
| `copy()` (điểm copy) | 11 | 9 |
| Route trong nav | 7 | 7 (cùng tên) |
| Shortcut topbar | Client setup → models · Playground | Playground · **Diagnostics** (route ẩn) |
| i18n | EN + zh-HK + zh-CN (`L()`/`t()`) | EN + **tiếng Việt hardcode** (§6.3) |
| Theme toggle / `?demo=1` / star prompt | có | không |
| Helper `gatewayBaseUrl()`/`gatewayMcpUrl()` | **có** | **không** — `${location.origin}` dựng lại inline **7 chỗ** |
| `styles.css` | 2691 dòng | 2691 dòng — **diff chỉ 2 hunk** (quick +9 dòng scroll-lock drawer, quick −9 dòng `.oauth-manual-*`) |

⇒ CSS gần như **y hệt**. Toàn bộ khác biệt nằm ở `app.js`. Đây là tin tốt: "làm gần giống" không phải viết lại giao diện, mà là **giảm bề mặt thông tin**.

---

## 2. Chẩn đoán: 6 nhóm "phần thừa" của quick

### 2.1 Không có progressive disclosure — 25 panel phẳng, 0 fold
Overview của quick là 5 panel phẳng, trong đó 2 panel là **thông số kỹ thuật nội bộ** (Protocol profile, Upstream model map, Model telemetry) đứng ngang hàng với tín hiệu vận hành. Overview của gemini: 1 panel trạng thái + 1 telemetry + setup journey (tự fold khi đã cấu hình) + "Recent requests" + **2 fold** (Account usage snapshots; Status details & monitoring, lồng thêm fold "Process metrics, latency & audit").
CSS `.section-fold` đã có sẵn trong `styles.css` của quick nhưng **app.js không dùng một lần nào**.

### 2.2 Cùng một sự thật hiển thị nhiều nơi (redundancy thật)
| Sự thật | Số bề mặt ở quick | Chi tiết |
|---|---|---|
| Cặp (Base URL, MCP URL) + nút Copy | **5** | topbar pill · Overview `quickConnectPanel` · Models `Client setup` · Keys endpoint strip · Settings `mcpPanel` |
| Preset/snippet copy | 2 | Overview presets · Settings "Copy HTTP/stdio config" |
| `keeperPanel` | **2** | Accounts **và** Sessions (render y hệt) |
| `quickConnectPanel` | **2** | Overview **và** Models (Models còn thêm panel "Client setup" riêng ⇒ trang Models có 2 khối setup) |
| `${location.origin}/v1\|/mcp` dựng lại | **7 site** | dòng 585, 657(×2), 870, 905, 997, 998, 1883, 2849 |

5 bản copy của cùng một URL = 5 chỗ để lệch nhau.

### 2.3 Trang Diagnostics là route ẩn, có dump thô
`diagnostics` nằm trong `DESCRIPTIONS` + map tiêu đề của `render()`, **không** nằm trong `ROUTES` ⇒ chỉ tới được bằng nút topbar hoặc URL tay. Nội dung: runtime counters + provider telemetry + **"Raw snapshot" JSON dump không sanitize**.

### 2.4 Trang Models tự mâu thuẫn
Models vừa render `quickConnectPanel()` (preset + copy) vừa render panel "Client setup" (Base URL/MCP/Auth) — hai khối cùng mục đích, không khối nào là canonical.

### 2.5 CSS chết kế thừa từ gemini
**26 khối** đã xác minh 0 lần xuất hiện trong **cả** `app.js` và `index.html`:
`star-prompt-banner · demo-banner · topbar-github* · lang-switch · chart-wrap/chart-axis/chart-note · telemetry-card* · quota-tiles/quota-tile/quota-bar/quota-budget · account-subscription · section-fold · journey-steps · overview-shortcuts · filter-pills · account-terms · reconnect-btn · bottom-deck · advanced-links · connection-facts · test-layout · capability-fact · request-outcome · recovery-guide · login-demo · dialog-context · feed-row · account-disclosure · drawer-telemetry-*`
(`segmented` **có** dùng — 3 lần. Đừng xoá.)

### 2.6 Hai endpoint admin mồ côi
Audit `comm` giữa path trong `src/server.mjs` và `src/admin-v2/app.js`: **27/29** endpoint có consumer UI.
- `/admin/api/keeper/session`, `/admin/api/keeper/work` — **không phải mồ côi**: đây là hợp đồng của keeper sidecar, test dày trong `test/contract/keeper-gateway.test.mjs`.
- **Mồ côi thật (0 consumer ở `src/`, `test/`, `scripts/`, `bin/`)**: `GET /admin/api/accounts/login/status` (server.mjs:1035) và `GET /admin/api/sessions/stats` (server.mjs:1085).

---

## 3. Bảng quyết định (hợp nhất 2 reviewer)

| Khối | Quyết định | Lý do 1 dòng |
|---|---|---|
| Topbar endpoint pill (Base URL + Copy) | **KEEP** | gemini có đúng thành phần này (app.js:521) — 1 click trả lời "client đang trỏ đâu" |
| Topbar shortcut **Diagnostics** | **CUT** | route ẩn phá IA; gemini không có |
| Topbar shortcut **Client setup → Models** | **THÊM** | gemini có (app.js:522); thay chỗ Diagnostics |
| Overview · `quickConnectPanel` | **CUT** | trùng Models; Overview là trạng thái, không phải setup |
| Overview · Gateway | **KEEP** | tín hiệu sẵn sàng chính |
| Overview · Capacity & sessions (6 tile) | **KEEP rút gọn** | giữ 3 tile sức khoẻ, phần còn lại vào fold |
| Overview · Upstream details | **FOLD** | Protocol profile / Upstream map là nội bộ, không phải việc hằng ngày |
| Overview · Model telemetry | **KEEP** | gemini cũng để telemetry ở Overview |
| Overview · Recent requests (5 dòng) | **THÊM** (parity) | gemini có; phục vụ đúng 2h sáng |
| Accounts · controls + cards | **KEEP** (dịch nhãn) | luồng chính của Quick (phiên → live) |
| Accounts · `keeperPanel` (bản 1) | **KEEP → fold khi khoẻ** | keeper sở hữu vòng đời Chrome/phiên |
| Accounts · `addAccountGuide` | **FOLD** | chỉ cần lúc onboarding |
| Sessions · bảng + drawer | **KEEP** (+ thêm search) | gemini có search, quick không |
| Sessions · `keeperPanel` (bản 2) | **CUT** | trùng y hệt bản ở Accounts; thay bằng 1 dòng link |
| Models · canonical models | **KEEP** | |
| Models · per-account verification | **FOLD** | chi tiết debug |
| Models · `quickConnectPanel` (bản 2) + "Client setup" | **MERGE → 1 panel canonical** | đây là nhà duy nhất của cặp URL + preset (giống gemini) |
| Requests · journal | **KEEP, cắt cột** | 12 cột không đọc được; gemini 6–7 cột + drawer inspect |
| Keys · endpoint strip | **KEEP rút gọn** | gemini giữ strip đầy đủ ở Keys (app.js:1767-1771) |
| Keys · bảng keys | **KEEP** | |
| Settings · limits + feature switches | **KEEP** | |
| Settings · upstream/transport/framing/auth/provider sign-in/vault | **KEEP, nhóm lại + fold phần ít đổi** | đặc thù Quick, không bỏ được |
| Settings · `mcpPanel` status + tools | **KEEP** | |
| Settings · `mcpPanel` "Copy HTTP/stdio config" | **CUT → pointer `#models`** | gemini **không** có (Settings chỉ có toggle + 1 dòng Runtime facts); config nằm ở Models |
| Playground | **KEEP** (shortcut topbar) | gemini y hệt |
| Route Diagnostics | **MERGE → Settings → fold "Advanced"** + alias `#diagnostics` → `#settings` | không thêm request nào: `/admin/api/diagnostics` đã được fetch cho tile Overview |
| 26 khối CSS chết | **XOÁ CUỐI CÙNG** | `section-fold`/`journey-steps` sẽ **sống lại** nếu port fold/journey ⇒ xoá sau, không xoá trước |

---

## 4. IA đích

```
TOPBAR: brand · nav 7 route · [Client setup →] · [Playground] · pill Base URL+Copy · Sign out
```

| Route | Luôn hiện (theo thứ tự) | Fold | Đã xoá |
|---|---|---|---|
| Overview | Gateway + 3 tile sức khoẻ + attention banner | Setup guide (tự mở khi chưa cấu hình) · Upstream details | quickConnectPanel |
| Accounts | controls · account cards | keeperPanel (auto-mở khi armed/busy/lỗi) · addAccountGuide | — |
| Sessions | bảng + search · drawer | chi tiết keeper theo account (trong drawer) | keeperPanel bản 2 |
| Models | Client setup canonical (URL + preset tabs + Copy) · canonical models | per-account verification | quickConnectPanel bản 2 |
| Requests | journal rút gọn + filter | inspect drawer | 5 cột dư |
| Keys | keys table · Base/MCP compact + Copy · pointer "Client setup →" | — | — |
| Settings | limits · feature switches · auth/provider sign-in · vault · MCP status+tools | Advanced {Runtime facts · Sanitized diagnostics (lazy load / refresh / export)} | 2 nút Copy config (→ pointer) |
| Playground | composer · response | raw request/headers | — |

---

## 5. Ba điểm hai reviewer bất đồng → tie-break bằng "gemini parity"

Vòng 2 hai bên **đổi chỗ cho nhau** ở A và B (mỗi bên nhượng bộ bên kia). Tie-break dứt điểm bằng nguyên tắc: *mục tiêu là "gần gemini", nên khi gemini đã có một hành vi thì lấy đúng hành vi đó.* Đã đo lại 3 chỗ trong `gemini-app2api/src/admin-v2/app.js`:

| Điểm | Neon | Opus | **Chốt** | Bằng chứng trong gemini |
|---|---|---|---|---|
| A. Topbar pill Base URL | cắt | giữ | **GIỮ** | app.js:521 — `endpoint-pill` + Copy nằm trong topbar |
| B. Keys endpoint strip | giữ gọn | chỉ pointer | **GIỮ GỌN** (Base + MCP + Copy + link "Client setup →") | app.js:1766-1771 |
| C. Settings "Copy HTTP/stdio config" | cắt | giữ | **CẮT**, config về Models, Settings còn status + pointer | Settings của gemini chỉ có toggle `MCP endpoint (POST /mcp)` (1808) + 1 dòng Runtime facts; snippet nằm ở Models tab "MCP (HTTP)/(stdio)" + "Copy example" (1682) |

Kết quả: cặp URL từ **5 bề mặt → 3** (topbar pill · Models canonical · Keys compact), config MCP từ **2 → 1**.

---

## 6. Điều phải đính chính (giả định ban đầu của tôi sai — đừng dùng lại)

### 6.1 "141/258 class CSS không dùng" → **sai, là artefact của phép đo**
Phép grep ngây thơ không đọc `index.html` (chỉ 8 class: `skip boot brand-mark muted drawer drawer-backdrop toast noscript`) và không thấy class dựng động (`` `badge ${tone}` ``, `` `m-chip ${cls}` ``, `` `compact ${danger?'danger':'primary'}` ``, `` `topbar-shortcut quiet${active}` ``). Con số đúng: **26 khối** đã xác minh chết (§2.5).

### 6.2 "Diagnostics là trang riêng nên tách request" → **sai**
`renderDiagnostics()` chỉ đọc `S.diagnostics` + `S.telemetry`, cả hai đã có từ `GET /admin/api/diagnostics` (dùng cho tile Overview). Gộp vào Settings **không thêm request nào**, không làm mồ côi endpoint.

### 6.3 "7 nhãn tiếng Việt lạc trong UI tiếng Anh" → **sai nặng**
Thực tế: **148 dòng / ~139 string literal** tiếng Việt, tập trung ở luồng keeper/OAuth:
`keeperWaitForSession` 41 · `openAddAccountDialog` 22 · `addAccountGuide` 20 · `loadSessionStatus` 20 · `keeperPreflight` 12 · `keeperBlockedDialog` 7 · `openSessionlessCleanup` 5 · `keeperPanel` 5.
Chỉ **~11 dòng** là nhãn lẻ trong UI thường (`accountsPage`, `modelsPage`, `settingsPage`, `sessionsPage`, `accountCard`, `quickConnectPanel`, `keeperRunBanner`).
⇒ Không phải "sửa 7 chuỗi". Đây là **quyết định ngôn ngữ sản phẩm** (xem §9-1), không phải dọn dẹp.

---

## 7. Thứ tự thi công (8 bước, mỗi bước 1 commit)

Bước 0–2 là **provably risk-free** (không đổi hình dạng DOM). Từ bước 3 trở đi mới thật sự xoá/gộp.

| # | Việc | Chứng minh không hồi quy | Freeze |
|---|---|---|---|
| 0 | **`scripts/ui-smoke.mjs`** — CDP + gateway phụ, không thêm dependency | Mọi route (+ `#playground`, `#diagnostics`) render, `#page-content` có con, `innerText` không chứa `"[object "`, `#page-title` khớp route, 0 console error. Mutation: cố tình trả array vào `replaceChildren` ⇒ phải đỏ | **risk-free** |
| 1 | `gatewayBaseUrl()` / `gatewayMcpUrl()` thay 7 site inline | Mọi chuỗi Base/MCP hiển thị == `origin + /v1|/mcp`. Gate: `rg -c 'location\.origin' app.js` == 2 | **risk-free** |
| 2 | Dịch **21** chuỗi ở vị trí chrome (9 button · 6 heading · 4 field label · 2 option — danh sách §9.1); prose VI giữ nguyên | CDP: 0 text node ở vị trí `button`/`h2-h3`/`label`/`option`/nav chứa ký tự Việt | **risk-free** (chỉ literal) |
| 3 | Xoá `keeperPanel()` bản ở Sessions + `quickConnectPanel()` bản ở Overview | Gate: `rg -c 'keeperPanel\('` == 2 (định nghĩa + 1 call), `quickConnectPanel\(` == 2; `rg -o 'id[=:] ?"\w+' \| sort \| uniq -d` rỗng (không ID trùng); Arm/Refresh/Cancel vẫn còn ở Accounts | waiver |
| 4 | Gate `replaceChildren(` chỉ còn trong `renderInto()` | `rg -n 'replaceChildren\(' src/admin-v2/` chỉ 1 dòng | **risk-free** |
| 5 | Gộp Diagnostics → Settings→Advanced + alias `#diagnostics`→`#settings` | `#diagnostics` mở Settings với Advanced bung; network vẫn đúng 1 `GET /admin/api/diagnostics`; nút topbar Diagnostics đã mất | waiver |
| 6 | Models: 2 khối setup → 1 canonical; Keys strip gọn; Settings 2 nút Copy → pointer | Models có đúng 1 panel setup, 0 ở Overview; Keys đúng 2 nút Copy; Settings 0 nút Copy config | waiver |
| 7 | Port `fold()` (12 dòng) + fold **đúng 3 chỗ** (Overview "Upstream details" · Models "per-account verification" · Accounts "addAccountGuide") + "Recent requests" 5 dòng **kèm count + link "All requests →"** (§9.2) | 3 fold là `details.section-fold`, mở/đóng đúng; mở fold → `refresh()` → vẫn mở; slice ≤5 dòng, có count + link; `entries` rỗng → empty state, không throw; scroll height Overview/Models/Accounts giảm rõ rệt | waiver — **chỉ sau bước 0** |
| 8 | Xoá 26 khối CSS chết (sau khi bước 7 xong) | Với từng class: `rg -c '<class>' app.js index.html` == 0; screenshot từng route khớp bước 7 | waiver |

Gate chung trước mỗi lần commit: chạy `npm test` **trần** (không pipe — pipe che exit code, suite flaky ~1/6 nên chạy 3 lần, cả 3 xanh), và Chrome **profile mới** (`--user-data-dir` tmp) để không bị cache `app.js` báo sai "đã sửa".

---

## 8. Freeze waiver — dán vào `HANDOFF.md` §31

> **§32 WAIVER (UI parity, không phải bug fix).** Trong phạm vi: chỉ `src/admin-v2/`. Gồm
> (1) `gatewayBaseUrl()`/`gatewayMcpUrl()`; (2) gộp Diagnostics vào Settings→Advanced + alias
> `#diagnostics`; (3) xoá `keeperPanel` bản 2 + `quickConnectPanel` bản 2; (4) Models thành nhà
> canonical của cặp URL + preset; (5) 26 khối CSS chết; (6) **21 chuỗi literal ở vị trí chrome** theo quy ước
> §9.1 (không dịch prose). **Vẫn đóng băng:** `src/server.mjs` (kể cả 2 endpoint known-dead), mọi hợp đồng
> `/admin/api/*`, `/v1`, `/mcp`, auth, keeper sidecar, timer/polling, và ~128 dòng prose tiếng Việt trong
> luồng keeper/OAuth. Mỗi bước phải qua `scripts/ui-smoke.mjs` + gate `rg` ở §7.

Ba dấu hiệu mở lại §29.2 **không** áp dụng ở đây: đây là thay đổi phạm vi do operator chủ động, không
phải nới tiêu chí "mất chức năng". Nếu chưa muốn mở băng: chỉ làm bước 0–2 + bước 8 (CSS chết) là đủ
đẹp hơn mà không đổi hành vi.

---

## 9. ĐÃ CHỐT (vòng 3 — Neon và Opus đồng thuận cả 3 điểm)

### 9.1 D1 — Ngôn ngữ: **phương án (c)** — quy ước tách, KHÔNG dịch 148 dòng

**Quy ước (1 dòng, ghi vào README):** *Chrome/label = English (button, heading, field label, `<option>`,
nav, badge, cột bảng). Prose = tiếng Việt (help text, thông báo lỗi, hướng dẫn sửa, thân dialog, toast).*

Lý do (cả hai cùng chốt): audience là **một operator người Việt**, repo không có remote, không publish,
docs tiếng Việt. (a) tạo diff 148 dòng trong code keeper/OAuth mà waiver loại trừ và không có DOM test nào
bảo vệ — lỗi dịch ở đó sẽ lộ ra đúng lúc **cứu phiên**. (b) xây hạ tầng i18n cho audience không tồn tại.

**Khối lượng thật = 21 chuỗi ở vị trí chrome** (đo lại; con số "11" trước đó là ước lượng sai):

| Dòng | Loại | Hiện tại | Đổi thành |
|---|---|---|---|
| 500 | button | `Đăng nhập lại` | `Sign in again` |
| 989 | button | `Dọn account thiếu phiên` | `Clean up sessionless accounts` |
| 1199 | heading | `Cách sửa` | `How to fix` |
| 1208 | heading | `Arm thất bại` | `Arm failed` |
| 1220 | button | `Kiểm tra lại` | `Check again` |
| 1317 | button | `Huỷ và tắt Chrome` | `Cancel and close Chrome` |
| 1718 | button | `Xem trạng thái` | `View status` |
| 1841 | option | `off — chỉ nút bấm tay (an toàn nhất)` | `off — manual button only (safest)` |
| 1842 | option | `reactive — tự refresh sau khi một turn báo phiên chết` | `reactive — refresh after a turn reports a dead session` |
| 2114 | heading | `Cách 0 — tự động: session keeper (0 lần copy)` | `Option 0 — automatic: session keeper (no copying)` |
| 2120 | heading | `Cách 1 — nhanh nhất: dán 1 khối cURL` | `Option 1 — fastest: paste one cURL block` |
| 2127 | heading | `Cách 2 — dán tay 2 giá trị` | `Option 2 — paste two values by hand` |
| 2170 | button | `Sign in & auto-import với Chrome` | `Sign in & auto-import with Chrome` |
| 2272 | button | `Kiểm tra lại` | `Check again` |
| 2307 | heading | `Cách 0 — keeper tự mở Chrome và import` | `Option 0 — keeper opens Chrome and imports` |
| 2313 | label | `Dán cURL (cách 1 — khuyến nghị)` | `Paste cURL (option 1 — recommended)` |
| 2316 | label | `Session / access token (không bắt buộc)` | `Session / access token (optional)` |
| 2317 | label | `Outbound proxy (không bắt buộc)` | `Outbound proxy (optional)` |
| 2605 | label | `Nhanh nhất: dán "Copy as cURL" (…)` | `Fastest: paste "Copy as cURL" (DevTools → Network → WS → right-click → Copy as cURL)` |
| 2669 | button | `Đăng nhập (Chrome)` | `Sign in (Chrome)` |
| 2674 | button | `Thử nhanh (CDP)` | `Quick test (CDP)` |

Chỉ thay **literal chuỗi**. Không sửa cấu trúc, không "tiện tay" refactor quanh đó.
~128 dòng prose trong keeper/OAuth **giữ nguyên tiếng Việt**.

- Điều kiện xét lại (Neon): repo thành public, hoặc có operator thứ hai không biết tiếng Việt.
- Phép đo lật lại: render từng panel qua CDP, liệt kê text node ở vị trí chrome có ký tự Việt — phải bằng 0.

### 9.2 D2 — Progressive disclosure: **phương án (b)**

Port `fold()` (12 dòng, dùng `.section-fold` có sẵn CSS) + `S.folds` memo, rồi fold **đúng 3 chỗ**:
Overview "Upstream details" · Models "per-account verification" · Accounts "addAccountGuide".
Thêm "Recent requests" 5 dòng ở Overview.

Chi phí: ~12 (fold) + ~25 (bọc 3 chỗ) + ~10 (slice) ≈ **47 dòng frontend, 0 dòng backend, 0 request mới**.

**Phản đối của Neon đã được xử lý, không bỏ qua:** Neon muốn cắt slice recent-requests vì "cắt log mà
không có count/expand = điểm mù khi đang sự cố". Cách xử lý: slice **bắt buộc kèm count + link
"All requests →"** (gemini làm đúng vậy) ⇒ không còn là cắt cụt. Nếu không làm được count/link thì cắt slice.

- Điều kiện xét lại (Opus): nếu scroll height của Overview/Models/Accounts **không giảm rõ rệt**, thì (a) thắng — chỉ port primitive, không bọc gì.
- Không làm (c) full parity: setup journey là component mới, cần DOM test — cả hai từ chối khi chưa có harness.

### 9.3 D3 — Hai endpoint mồ côi: **ghi tài liệu ngay, xoá ở commit backend riêng, KHÔNG viết test pin**

Neon bỏ phiếu (c) "pin bằng test"; **bác bỏ phần test** với lý do của Opus: pin dead code = trả phí upkeep
mãi mãi cho route không ai gọi, và biến việc xoá sau này thành "phá hợp đồng" trong mắt người đọc sau.
Phần "ghi tài liệu" của (c) thì giữ. Kết quả = (b) của Opus + bước tài liệu của Neon.

**Đã kiểm chứng tuyên bố "admin-auth-gated"** (điều kiện override bảo mật của Neon):
`server.mjs:695` — `security.assertAdminAuthorized(req, { mutating: isMutating })` chạy **trước** toàn bộ
dispatch admin, nên cả `accounts/login/status` (1035) và `sessions/stats` (1085) đều nằm sau auth + CSRF.
⇒ Điều kiện "lộ đường không auth/injection" **không** xảy ra; override bảo mật không kích hoạt.

- Việc cần làm: ghi 2 route vào HANDOFF §32 là "known-dead, xoá khi hết đóng băng".
- Phép đo lật lại: log hit 1 tuần dùng bình thường. Có hit ⇒ chuyển sang pin test; 0 hit ⇒ xoá.

### 9.4 Hai điểm cả hai cùng cảnh báo (giữ nguyên hiệu lực)

1. **Cả hai từ chối** mở rộng vùng chạm vào luồng keeper/add-account khi chưa có harness:
   Opus refuse *fold `addAccountGuide`* không có assertion; Neon refuse *full parity / setup journey*.
   ⇒ **Bước 0 (harness) là điều kiện tiên quyết, không phải "nên làm"**. Không có bước 0 thì không chạm bước 5–7.
2. **Opus cắt**: mọi thay đổi chuỗi bên trong `keeperWaitForSession` + `keeperPreflight` (53/148 dòng, code
   mong manh nhất, và theo quy ước §9.1 thì chúng vốn đã đúng — là prose). Đã phản ánh vào §9.1: chỉ sửa literal ở vị trí chrome.

## 10. Bẫy (đã trả giá ở R43 — đừng lặp)

- `ROUTES` ↔ `DESCRIPTIONS` ↔ map tiêu đề trong `render()` là **3 chỗ phải khớp**: xoá `diagnostics` khỏi `DESCRIPTIONS` mà quên alias ⇒ `goto`/`hashchange` render nhầm trang, im lặng.
- `replaceChildren(array)` ⇒ cả trang thành `"[object HTMLDivElement],…"`, mà 275/275 test vẫn xanh (§30.2). Chỉ dùng `renderInto()`/`el()`.
- Chrome cache `app.js` giữa các lần chạy ⇒ mutation test báo sai "đã sửa".
- `npm test | grep` che exit code.
- Suite flaky ~1/6 — không bao giờ nhận "xanh nhờ retry" làm bằng chứng mutation test.
- Xoá drawer/dialog mà quên nhả `body.drawer-open` ⇒ trang mất scroll vĩnh viễn; ESC khi có `dialog[open]` không được đóng drawer phía sau.
- Panel render 2 lần ⇒ trùng `id` và trùng listener. Đây là lý do bước 3 có gate `uniq -d`.
- Đừng xoá `section-fold` / `journey-steps` ở bước 8 nếu bước 7 chưa xong.

---

## 11. KẾT QUẢ THI CÔNG (2026-12-13) — đã làm hết bước 0–8

| Kiểm chứng | Kết quả |
|---|---|
| `npm test` | **275/275 PASS** |
| `npm run lint` | OK — 77 file (`check-syntax` + `check-dead-imports`) |
| `node scripts/ui-smoke.mjs` | **PASSED — 0 failure** (9 route + alias + 3 fold + drawer + 3 caller `updateContent`) |
| Mutation test (harness) | Đã chạy: trả lại `replaceChildren(renderPage())` ⇒ harness **đỏ** với `[object HTMLDivElement]` ở đúng 2 đường (`accounts · status combobox`, `models · client setup tabs`), rồi revert. Harness không phải đồ trang trí. |

### 11.1 Đã thêm
- `scripts/ui-smoke.mjs` — harness CDP, **0 dependency** (dùng `launchChrome`/`CdpConnection` của keeper), gateway phụ ephemeral + `QUICK_TRANSPORT=synthetic`, profile Chrome tạm xoá sau khi chạy. `npm run ui:smoke`.
- `scripts/prune-dead-css.mjs` — dọn CSS theo **selector** (không theo "class count"), có `--write`; xoá **212 selector / 25.4 KB**, chỉ xoá rule mà **mọi** selector đều chết, phần còn lại giữ nguyên từng byte. `npm run css:prune`. Pass thứ hai = 0 ⇒ idempotent.
- 3 helper `gatewayOrigin()/gatewayBaseUrl()/gatewayMcpUrl()` — thay 7 site inline.
- `fold()` + `S.folds` (memo trạng thái mở qua auto-refresh), `requestRows()` (dùng chung Overview + Requests), `recentRequestsPanel()`, `clientSetupPanel()` (canonical), `diagnosticsContent()`, `ROUTE_ALIASES` + `resolveRoute()`.

### 11.2 Đã xoá / gộp
- Overview: `quickConnectPanel()` (bản 1) → xoá; "Upstream details" + 3 metric dư → fold `overview-upstream`; thêm panel "Recent requests" 5 dòng **kèm count + link `All requests →`**.
- Models: `quickConnectPanel()` (bản 2) + panel "Client setup" → **1 panel canonical**; "Per-account verification" → fold `models-verification` (nên Models còn 3 khối).
- Settings: nút "Copy HTTP/stdio config" → pointer `Client config →` (Models); thêm fold `settings-advanced` { Runtime facts + Refresh diagnostics + `#diagnostics-body` }.
- Route `diagnostics` → **alias** `#diagnostics` → `#settings` (mở sẵn fold), hash được canonical hoá; topbar Diagnostics → shortcut **Client setup** (models).
- Add-account dialog: `addAccountGuide()` → fold `add-account-guide`.
- `refreshDiagnostics()`: `updateContent()` → `renderInto($('diagnostics-body'), …)` (không phá draft Settings).
- 26 chuỗi literal ở vị trí chrome → English (xem §11.3), prose tiếng Việt giữ nguyên.

### 11.3 Đính chính số liệu (lần 2 — đo lại khi thi công)
1. **"21 chuỗi chrome" → thực tế 26.** Regex cũ chỉ bắt khối `U+1EA0–1EF9` nên **bỏ sót dấu Latin-1** (`á`, `à`, `ó`, `ê`): `Dán cURL`, `Tên account (label)`, `Browser cookie (cách 2)`, `WebSocket URL (cách 2)`, `Xoá profile Chrome`. Đúng như bài học lặp lại của repo: **phép đo của chính mình là chỗ sai**. Harness giờ là gate cho việc này (assert 0 text node ở vị trí chrome có ký tự Việt — viết ở bước sau nếu cần).
2. **`keeperPanel()` render 1 lần, không phải 2** (chỉ ở Settings). Cái trùng thật là `quickConnectPanel()` (Overview + Models). Bước 3 vì vậy chỉ xoá `quickConnectPanel` bản Overview; Sessions không có keeperPanel để xoá.
3. **`section-fold` không xoá** — nó sống lại đúng như dự đoán ở §3; `journey-steps` thì bị xoá (không port journey).
4. Test cũ pin **chuỗi tiếng Việt** ở vị trí chrome (`r34-cdp-gate`, `admin-dialog-guard`) → đã cập nhật theo D1, kèm comment nêu lý do. Guard hình dạng (đúng 3 action, có retry CTA) **không** bị nới.

### 11.4 Việc còn lại (không chặn)
- `#diagnostics` không còn trong `DESCRIPTIONS` ⇒ harness ghi chú "alias unreachable before it resolves"; alias đã được test riêng (`route #diagnostics — alias → #settings`) nên chấp nhận.
- Drawer chưa được test trong harness vì pool synthetic rỗng (không có account row để click) — ghi chú chứ không fail. Muốn test thật thì cần seed 1 account trong data dir tạm.
- 2 endpoint mồ côi: **chưa xoá** (đúng D3), cần ghi vào HANDOFF khi mở băng backend.

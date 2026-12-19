# HANDOFF — trạng thái hiện tại của `quick-app2api`

> Cập nhật cuối: **2026-12-16** · gateway OpenAI-compatible đứng trước AWS Quick web app · 0 dependency ·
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
| Session | Cookie `aws-ds-access-token`, **TTL đúng 12.0h**. `sessionExpiresAt` persist trong vault; `describe()` trả `sessionState` (`unknown\|live\|expiring\|expired`) + `effectiveExpiresAt`, dùng chung cho UI/API/`/ready` (HANDOFF A, 2026-12-15) |
| **Bảo vệ phiên** | `isAccountEligible()` **soft-skip** account có `sessionExpiresAt - now <= 15'` (env `QUICK_SESSION_SKEW_MS`). Nếu **cả pool** trong skew ⇒ **lượt 2** chọn account còn hạn xa nhất rồi mới bỏ cuộc (§34.9, §34.14) |
| Keeper | Sidecar riêng (`npm start` chạy cả gateway + keeper, **KHÔNG autostart**). `sessionAutomation = reactive`. Budgets tách: auto 10/h · interactive 16/h (sign-in + harvest sau seed) · total 24/h · per-account 4/6/h; seed cấp ticket 5' cho harvest; `.env` tới được keeper (HANDOFF B, 2026-12-15). **Auto re-login B7** (2026-12-16): reactive+armed tự `cdp-clean` + bấm "Sign in" cho profile có phiên IdP bền khi còn ≤30' (`QUICK_KEEPER_AUTO_RELOGIN=0` tắt), cap 3/account/24h. **C1-waiver (2026-12-19)**: `detectIdpSession` nhận **cả Google SSO lẫn AWS Sign-in** (`aws-usi-authn`/`awsd2c-token*` persistent, exp 2027) ⇒ `alphajump` hết bị skip, vào cùng đường auto |
| Admin UI | 7 route + Playground. Sessions: cảnh báo **60'** + p99 latency; bảng/card dùng `sessionState` nên phiên hết hạn hiện **Session expired** (khác "Sign-in needed" của AWS 302/401), có filter **Session expired**; unknown hiện "Expiry unknown" (không teal Live) |
| Log/Test | `npm test` **346/346** (có `--test-timeout=120000`) · `npm run lint` OK **81 file** (80 import) · `npm run test:extensions` **5/5 chạy thật in-process** · `npm run ui:smoke` **PASSED 2026-12-16** |
| **Fallback phiên** | `sessionFallback {events, byAccount, skewMinutes}` trong `GET /admin/api/diagnostics` + panel **Settings → Advanced**; harness `ui:smoke` assert **cả panel trên trang** và **payload đã bỏ `byAccount`** (B3, đóng 2026-12-14) |

### A.2 Máy này (đo 2026-12-16 04:45Z)
```
gateway   : ✅ UP — `/health` 200 (18990), server pid 22992 (cha `start-all.mjs` 19328)
            keeper 18993 : authOk=true, armed=true, mode=reactive, state=live (pid 6476) · launchesLastHour=3
            limits    : auto 10/h · interactive 16/h · total 24/h · per-account 4/6/h
            auto-relogin: enabled · lead 30m · cap 3/account/24h · blocked {} · outcomes ai.usage/legend961/hn96 = success
data dir  : C:\Users\ciKrk\.quick-app2api
accounts  : 4 · **cả 4 tier = `plus`** · **cả 4 signed_in + live**:
            acc_1094cfbec688 (alphajump) live — login tay 03:12Z, hết hạn 2026-12-16 15:10:31Z (IdP **AWS Sign-in**, KHÔNG phải Google — từ 2026-12-19 đủ điều kiện auto re-login qua `detectIdpSession`)
            acc_28bb7386cd64 (ai.usage)  live — auto re-login 04:41:12Z (30.9s), hết hạn 16:40:54Z
            acc_d7623d5b9cd7 (legend961) live — auto re-login 04:42:37Z (35.5s), hết hạn 16:42:13Z
            acc_dc68f3bce1c7 (hn96)      live — auto re-login 04:43:53Z (31.7s), hết hạn 16:43:35Z
            `/ready`: ready=true, eligibleAccounts=4, verifiedAccounts=4, upstreamVerified=true
            `sessionState`: 4 live (`effectiveExpired:0`, `expiringSoon:0`, `unknownExpiry:0`); authState `signed_in`
            modelStates: cả 4 verified quick-standard + quick-pro; quick-research unverified (alias của quick-pro — đúng thiết kế)
            `npm run login -- --status`: tất cả còn dùng được (alphajump ~626', 3 còn lại ~717–719')
process   : cặp thật = `scripts/start-all.mjs` (19328) → `src/server.mjs` (22992) + `scripts/keeper.mjs` (6476);
            1 process `src/gateway-server.mjs` của **project KHÁC** (pid 20348) — ĐỪNG kill cái đó
git       : origin = github.com/krkic91/quick-app2api · main = commit auto re-login B7 + docs này (xem `git log -1`)
test      : 340/340 (19 s) · lint 81 file (80 import) · test:extensions 5/5 · ui:smoke PASSED 2026-12-16
> **Đừng tin `authState`/pool summary** để biết phiên còn sống hay không: nó chỉ đổi **sau khi** AWS trả
> 302/401. Nguồn sự thật là vault → `npm run login -- --status`. Số "còn ~Xh" ở trên **chỉ đúng lúc đo**
> (14:34–15:10Z) — hãy chạy lại lệnh đó thay vì tin file này.

### A.3 Lệnh thường dùng

```powershell
cd D:\1_Project\gemini-app2api\quick-app2api
npm start                                  # gateway 18990 + keeper 18993 (một lệnh, cả hai)
npm run gateway                            # chỉ gateway (test / mcp:smoke / troubleshoot)
npm test                                   # 340 test offline, có --test-timeout — chạy TRẦN, đừng pipe qua grep
npm run test:prerelease                    # lint + test + extension check
npm run ui:smoke                           # harness CDP: 9 route + Esc + export payload + panel B3 (~40 s, cần Chrome)
npm run lint                               # check-syntax từng file + dead-imports (81 file / 80 import)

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

> **Bắt đầu từ đâu (session sau):** đọc **A** → chỉ còn **B4** (rải ≥3h/account; hiện các phiên auto re-login
> cách nhau ~60s theo cooldown keeper nên vẫn cùng cụm). **B2** và **B7** đã đóng 2026-12-16. **Đừng làm lại**
> HANDOFF A/B + B1/B3/B5/B6/B8/B9/B10 (đã đóng, bằng chứng ở **D**).

| # | Việc | Ai | Điều kiện xong |
|---|---|---|---|
| ~~B2~~ | ✅ **ĐÓNG 2026-12-16** — `alphajump` login tay 03:12Z; 3 profile Google-SSO được keeper tự re-login (`cdp-clean` + auto-click `quick.aws.com/sn`) 04:41–04:43Z (30.9s / 35.5s / 31.7s). `login -- --status`: cả 4 `signed_in` (~626' / ~717–719'), `/ready` 4/4 live | done | — |
| **B4** | **Giãn giờ harvest ≥3h/account** (0 dòng code) — các phiên hiện vẫn cùng cụm (auto re-login B7 cách nhau ~60s theo cooldown keeper, hết hạn 16:40–16:43Z; alphajump 15:10Z). Operator có thể chủ động login tay lệch giờ vài account; **B3 giờ đếm được số lần** cả pool vào skew | operator | hạn các phiên rải đều trong ngày |
| ~~B5~~ | ✅ **ĐÓNG 2026-12-15** — `.env` có `QUICK_MODEL_MAP`; **cả 4 account** đã `verified` quick-standard + quick-pro; `quick-research` vẫn `unverified` (alias của quick-pro — đúng thiết kế); `/ready verifiedAccounts=4` | done | — |
| ~~B7~~ | ✅ **ĐÓNG 2026-12-16** — **auto re-login cho profile Google-SSO** (`cdp-clean` + auto-click nghiêm ngặt), mở băng có giới hạn (C1): chỉ khi reactive+armed, lead 30m, cap 3/account/24h, `alphajump` không Google SSO bị skip (login tay `seed`); 3/3 ca thật thành công 30.9–35.5s; alphajump live tay | done | — |
| **B10** | ✅ **ĐÓNG 2026-12-15 04:26Z** — restart sạch nạp HANDOFF A+B (sessionFallback + `QUICK_MODEL_MAP` + keeper budgets): `start-all.mjs` 7700 → server 5356 + keeper 14200. `/health` 200 · `/ready` keeper authOk · `sessionFallback` có trên diagnostics · keeper `armed/reactive` + `limits` mới. Chỉ chạy lại: kill cây `start-all.mjs` rồi `Start-Process node scripts/start-all.mjs`; ĐỪNG kill `src/gateway-server.mjs` (project khác) | done | — |
| ~~B9~~ | ✅ **ĐÓNG 2026-12-15** — `scripts/check-extensions.mjs` giờ import + **chạy thật** cả 5 extension in-process (synthetic): pi stream · opencode/openclaw models · mcp `tools/list` · cli help+ask | done | — |

**Đã đóng đợt 2026-12-14** (bằng chứng ở **D**): **B1** (gateway + keeper UP) · **B3** (fallback stats lên diagnostics + panel + export) · **B6** (20 lần chạy, 0 retry) · **B8** (`origin/main` = `e8df440`).

**Đã đóng đợt 2026-12-15** (bằng chứng ở **D**): **HANDOFF A** (session state thống nhất + fix mirror 2026-12-16) · **HANDOFF B** (keeper budgets auto 10 / interactive 16 / total 24 / per-account 4-6 + seed ticket + `.env` loader tới keeper) · **B5** (`modelStates` verified cả 4 account quick-standard + quick-pro) · **B9** (`test:extensions` chạy thật 5/5) · **B10** (restart sạch).
**Đã đóng đợt 2026-12-16**: **B2** (cả 4 phiên live) và **B7** (auto re-login Google-SSO). Còn mở duy nhất: **B4** (rải giờ login).
B6 đóng **kèm một ngoại lệ đã ghi**: 1 lần cả suite **treo >5 phút**; nếu tái hiện **lần thứ 2** ⇒ mở lại code theo §29.2-1 (hiện chỉ có `--test-timeout` che thiệt hại).

---

## C. KHÔNG LÀM LẠI / KHÔNG TRANH LUẬN LẠI

Đã chốt bằng phép đo hoặc bằng council. Mở lại = đốt thời gian.

| # | Điều đã chốt | Lý do (1 dòng) |
|---|---|---|
| C1 | **Mở băng B7 có giới hạn (2026-12-16)** — chỉ auto re-login cho profile **Google-SSO** (cdp-clean + auto-click nghiêm ngặt, reactive+armed, lead 30m, cap 3/account/24h, block no-extension/wrong-account). ⚠️ **[WAIVER 2026-12-19]** mở rộng sang **AWS Sign-in** (IdP của `alphajump`) — cùng bản chất: cookie IdP persistent exp 2027; detector `detectIdpSession` thay `detectGoogleSession===true` ở tick + guard `cdp-clean`; **vẫn KHÔNG proactive headless refresh để gia hạn** | Đo thật 3 ca: 30.9/35.5/31.7s (p95 35.5s < 240s); proactive refresh chỉ đọc cookie cũ nên vô ích; council gate giữ là tiêu chí đánh giá khi đổi default, không chặn mở băng có allowlist |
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

### Đợt 2026-12-15 (tiếp) — HANDOFF A + B: session truth + keeper launch budgets

| Việc | Kết quả | Bằng chứng |
|---|---|---|
| **A — session truth** | `src/quick-wire/session-status.mjs` (`resolveSessionStatus`: epoch-ms 1e12..1e13, `effectiveExpiresAt = min(valid)`, state `unknown/live/expiring/expired` boundary inclusive). Vault `describe()` thêm `sessionState/effectiveExpiresAt/expirySource`; `stats()` thêm `effectiveExpired/expiringSoon/unknownExpiry` (legacy `expired` giữ nguyên); `hydrate()` không đổi (C4). `/admin/api/sessions` + `/admin/api/accounts` join metadata read-only (`sessionStored/sessionState/...`), `authState` không đổi (C2), không persist (C3). `isSessionExpiringSoon` dùng chung predicate; UI đọc `sessionState` (expired/expiring/unknown/live), card hiện **Session expired** (khác "Sign-in needed"), thêm filter **Session expired**, bỏ `Date.now` khỏi warning helper | `test/unit/session-state-display.test.mjs` (6 test). Runtime 04:26Z: hn96 `sessionState:"expired"`, `effectiveExpired:1`, legacy `expired:0`, `authState:"signed_in"`, `/ready eligibleAccounts=3` · `ui:smoke PASSED` · mutation `<=`→`<` và account join trả `'live'` ⇒ test FAIL |
| **B — keeper budgets** | `src/keeper/state.mjs`: bucket auto 10/h (`QUICK_KEEPER_MAX_LAUNCHES`), interactive 16/h (`QUICK_KEEPER_MAX_INTERACTIVE_LAUNCHES`), total 24/h (`QUICK_KEEPER_MAX_TOTAL_LAUNCHES`), per-account interactive 4 / total 6 (`QUICK_KEEPER_MAX_INTERACTIVE_PER_ACCOUNT`, `QUICK_KEEPER_MAX_PER_ACCOUNT`); seed reserve 2 slot + `seedTicket` single-use 5' cho harvest; `requestRefresh` (HTTP/UI/CLI) = interactive, `tick()` = auto; `retryAfterMs` + budget/used/limit + message phút; gateway trả `retryAfterMs` + header `Retry-After` giây; UI toast có giờ thử lại. `src/env-loader.mjs` dùng chung cho `server.mjs`/`start-all.mjs`/`scripts/keeper.mjs` (process.env thắng). Invalid env/limits fallback về default | `test/unit/keeper-launch-budgets.test.mjs` (9 test); keeper status sau restart: limits đúng, `launchesLastHour=0`; mutation: `reserveHarvest` need 2→1, tắt ticket bypass, `requestRefresh` budget interactive→auto, `.env` override `process.env` ⇒ cả 4 bị test bắt |
| **Key audit** | Quét tracked files: **không có key/token/mật khẩu thật hardcode**. Chỉ có generator `qk_live_` (`security.mjs`), fixture dummy trong test (`password: 'a-very-long-admin-password'`, `AKIAIOSFODNN7EXAMPLE` cho test redaction), placeholder trong `.env.example`; không track `.env`/curl/HAR/cookie. `.env` local (gitignored) chỉ có `QUICK_MODEL_MAP`; vault + credentials ở ngoài repo `~/.quick-app2api` | `git ls-files` + grep patterns secret |
| **Review** | Neon + Opus 5.5 review cả proposal và implementation; đã xử lý: shared predicate + no browser clock, ticket single-use + reserve harvest, invalid limits clamp (0/NaN/negative), global cap không bị clamp lên, `Retry-After` giây, ticket vẫn qua armed/busy, `waitForCapacity` tính đủ `need` slot | ghi ở trên |

Bằng chứng cuối đợt: `npm test` **327/327** (18.2 s) · `npm run lint` OK **81 file** (80 import) · `npm run test:extensions` **5/5** · `npm run ui:smoke` **PASSED** 2026-12-15 · gateway/keeper chạy code mới (restart 04:26Z, 3 phiên live, hn96 hiện **Session expired** đúng).

**Cập nhật 2026-12-15 09:42Z:** operator đã login `hn96` lúc ~06:02Z (seed + harvest; lúc đó keeper `launchesLastHour:2`, hiện `0`, `state:live`). **Cả 4 account `signed_in`**, `/ready` `eligibleAccounts:4, verifiedAccounts:4`, `sessionState` 4 live (`effectiveExpired:0`), modelStates cả 4 `verified` quick-standard + quick-pro, `quick-research` unverified (alias). **B2 đóng**; chỉ còn **B4** và **B7**.

**Cập nhật 2026-12-16 02:00Z — fix lỗi RAM expiry mirror (báo cáo "hết session nhưng hiện live"):**
- Nguyên nhân: `refreshSingleFlight()` (`src/gateway/accounts.mjs`) lấy `latest` từ `credentials.json` (C3 đã strip `sessionExpiresAt`) rồi gán `sessionExpiresAt: ... ?? null` → account expired thành "unknown" ⇒ `isAccountEligible` cho qua. Journal 01:50:07/09Z ghi 2 request `UPSTREAM_SESSION_EXPIRED` trên `alphajump` (nút Test phiên hết hạn) kích hoạt refresh ⇒ `/ready` báo `ready:true eligibleAccounts:1` trong khi vault báo 4 expired (Overview Routing xanh "1 eligible / ready"). Ngoài ra tab browser mở từ trước deploy có thể còn giữ `app.js` cũ trong bộ nhớ → cần F5.
- Fix (sau review Neon): `refreshSingleFlight` resolve expiry theo thứ tự `updated.sessionExpiresAt → vault describe → latest → RAM mirror` ở cả nhánh refresh và adopted-rotation (Neon bắt: bản đầu clobber `updated.sessionExpiresAt` và không thấy vault mới hơn khi re-login ngoài luồng). Regression tests thêm vào `test/unit/session-state-display.test.mjs` (8 test) + cập nhật pin §34.12. Restart: `/ready ready=false eligibleAccounts=0`, sessions/accounts 4 expired, `login --status` 4 EXPIRED. `npm test` **329/329**, lint 81 file. Neon cũng lưu ý `sessionExpiresAt=null` là "unknown" fail-open có chủ đích (C2/§34.9, phiên cURL dán tay phải routable) — giữ nguyên; forced Test trên phiên hết hạn là hành động operator, có thể bỏ qua refreshSingleFlight ở đợt sau.
- **Cập nhật 02:20Z — fix UI vẫn hiện "Live" dù F5:** UI `refresh()` lấy `S.accounts` từ `/admin/api/overview.accounts`; endpoint đó vẫn trả `accounts.listSafeAccounts()` chưa enrich (chỉ `/admin/api/accounts` được enrich) ⇒ `sessionStored/sessionState` undefined, `showLive` rơi về nhánh cũ ⇒ cả 4 card hiện **Live** bất chấp API sessions đã đúng `expired`. Fix: helper `accountsWithSessionState()` dùng chung cho cả `/admin/api/overview` và `/admin/api/accounts`; test contract so khớp hai endpoint. Bằng chứng headless Chrome trên gateway thật: DOM `#accounts` có **4 `Session expired`, 0 `Live`**; `#sessions` có 4 badge `expired`.


### Đợt 2026-12-19 — C1-waiver: auto re-login cho AWS Sign-in (`alphajump`)

Câu hỏi của operator: *"3 account kia mở browser là tự login, `alphajump` cũng mở browser là tự get session mới — sao không tự động?"* → **đúng**; câu "không Google SSO" trước đây là **chẩn đoán thiếu**, không phải giới hạn của IdP.

| Việc | Kết quả | Bằng chứng |
|---|---|---|
| **Đo thật cookie DB** (host/tên/expiry, không đọc value) | `acc_1094cfbec688`: `.signin.aws aws-usi-authn` (exp **2027-01-06 & 2027-03-07**), `.us-east-1.sso.signin.aws awsd2c-token-c` + `.us-east-1.signin.aws awsd2c-token-c` (exp **2027-12-07**), `.aws.amazon.com awsd2c-token` (exp **2027-12-07**), `persist=1`. 3 profile Google có `accounts.google.com LSID` / `.google.com SID…` exp 2028 | IdP session **sống hàng tháng–năm**, lâu hơn cookie Quick 12h — đúng hình dạng Google-SSO |
| **Detector** | `src/keeper/google-session.mjs`: thêm `AWS_SIGNIN_AUTH_COOKIE_NAMES` + `isAwsSigninHost` (dot-anchored, loại look-alike) + `awsNames`/`awsReason` trong `detectGoogleSession`; export mới **`detectIdpSession`** = Google SSO **hoặc** AWS Sign-in (`hasIdpSession`, `idp`); AWS phải persistent + expires > now+30m (session cookie `expires=0` **không** tính) | chạy trên profile thật: alphajump → `{hasIdpSession:true, idp:'aws-signin'}`; google → `{idp:'google'}` |
| **2 gate của keeper** | `src/keeper/server.mjs`: tick `probeGoogleSession` → `probeIdpSession` (cache `idpSessionCache`, same TTL 10m/1m), skip log `NO_IDP_SESSION_*` / `IDP_SESSION_UNKNOWN_*`; guard `cdp-clean` dùng `rawIdpProbe` (`hasIdpSession===false` mới refuse — fail-open giữ nguyên); launch log `googleSession: idpSession` (kèm `idp`, `awsNames`) | `node --check` OK |
| **Không đổi** | auto-click **chỉ** `quick.aws.com` + `waiting_login` (không click trang IdP); `stopOnIdp:false` nên redirect qua `signin.aws` chờ quay lại; wrong-account sticky, NO_EXTENSION, cap 3/24h, lead 30m, budgets giữ nguyên | |
| **Test mới** | `test/unit/idp-session-aws.test.mjs` (host match/look-alike, persistent vs session cookie, expired, <30m, fail-open null) · `keeper-auto-relogin.test.mjs`: tick auto-launch cho `idp:'aws-signin'`, skip `NO_IDP_SESSION` · `r36-google-signin-guard.test.mjs` R45: `cdp-clean` **được** với profile AWS-Sign-in, **từ chối** look-alike/expired/session-cookie | `npm test` **346/346** · `npm run lint` OK 81 file (80 import) |

> **Việc cần operator sau khi merge**: restart cặp `npm start` (keeper 18993 đang chạy code cũ) rồi để tick tự bắt `reauth_due` (≤30m trước exp) — hoặc bấm **"Quick test (CDP)"** ở drawer `alphajump` để kiểm một lần: mong đợi `signed_in` ~30–40s + `aws-ds-access-token` exp mới +12h. Nếu IdP lại hỏi password/MFA ⇒ sticky/không thành công, quay về `seed` tay (khi đó mới kết luận phải manual).

### Đợt 2026-12-16 — mở băng B7: auto re-login cho Google-SSO profiles

Operator quyết định mở băng **B7** có giới hạn (đồng ý waive 10s cancel + khoá/idle guard; giữ `alphajump` manual).
Thiết kế và implementation đều qua **2 vòng review Neon + Opus 5.5**.

| Việc | Kết quả | Bằng chứng |
|---|---|---|
| **Gateway trigger** | `/admin/api/keeper/work`: `authState=reauth_required → 'reauth'`; signed_in + `sessionExpiresAt − now ≤ lead` (`QUICK_KEEPER_REAUTH_LEAD_MS`, default 30m, 5m–4h) → `'reauth_due'`; `missing_ws`; `authState` không đổi (C2), không persist (C3) | `test/contract/keeper-gateway.test.mjs` test `metadata expiry becomes reauth_due without changing authState (B7)` |
| **Config / state** | `QUICK_KEEPER_AUTO_RELOGIN` default ON khi reactive+armed (`0/false/off/no` tắt); `QUICK_KEEPER_AUTO_RELOGIN_DAILY_CAP` default 3 (1..20), rolling 24h; `canLaunch/begin autoRelogin` bypass **global** `needs_login` (failure auto đặt `idp:false`), vẫn charge budget auto + per-account, rejection `KEEPER_RATE_LIMITED` budget `auto-relogin-daily` và **không** ghi counter | `test/unit/keeper-launch-budgets.test.mjs` (defaults/env + rejection không charge + daily cap/bypass) |
| **Keeper tick** | `missing_ws` headless refresh chạy trước; `reauth/reauth_due` chỉ `cdp-clean` khi config bật + không block + `detectGoogleSession===true` + canLaunch; profile non-Google/unknown skip (cache 10m/1m); `alphajump` skip; giữ single-flight/busy/cooldown | `test/unit/keeper-auto-relogin.test.mjs` (5 test: chỉ Google-SSO, skip manual; missing_ws trước; non-Google/unknown/disabled không launch; wrong-account sticky + không push vault; no-extension block) |
| **Auto-click an toàn** | Chỉ `quick.aws.com` + `waiting_login` (không IdP); primary anchor đúng host `profile.aws.amazon.com` + text/autologin; fallback exact text NFC (allowlist sign in/log in/đăng nhập), loại out/switch/another/đăng xuất; visible/disabled/aria/pointer-events; **đúng 1 candidate** mới click; tối đa 3 click/run; cooldown 4s; cùng URL thử lại sau 8s | `test/unit/keeper-harvest.test.mjs` auto-click tests |
| **Chặn lặp / lỗi** | Sau success nếu vẫn `reauth_due/reauth` (kể cả expiry null hoặc TTL < lead) → block `NO_EXTENSION` theo expiry; wrong-account sticky; block/outcomes/google cache clear khi manual refresh; outcome fail clear cache; log `keeper.auto_relogin_start/result/skipped/blocked` + status `outcomes` + UI row hiển thị | test no-extension + review vòng 2 |
| **Review vòng 2 (Neon + Opus)** | Xử lý: NO_EXTENSION với `reauth`/null và TTL ngắn hơn lead; `missing_ws` không bị starve; hourly rejection không charge daily; click visibility/disabled/NFC/primary text; retry cùng URL sau 8s; clear google cache khi fail; hiển thị last outcome | các fix trên |
| **Live verify (04:40–04:44Z)** | Restart cặp: `start-all.mjs` 19328 → server 22992 + keeper 6476. Keeper tự bấm Sign in (`quick.aws.com/sn`, outcome `clicked`, candidates 1) và re-login 3 profile Google-SSO: `ai.usage` 04:41:12Z (**30.9s**), `legend961` 04:42:37Z (**35.5s**), `hn96` 04:43:53Z (**31.7s**). `alphajump` live tay từ 03:12Z. `/ready` 4/4, `login -- --status` all signed_in, keeper `launchesLastHour=3`, outcomes success, blocked `{}` | keeper stdout logs + `/ready` + `/status` + login status |

Bằng chứng cuối đợt: `npm test` **340/340** (19 s) · `npm run lint` OK 81 file (80 import) ·
`npm run test:extensions` **5/5** · `npm run ui:smoke` **PASSED** 2026-12-16. Mutation: `workLeadMs→0`,
bỏ `!isIdpUrl`, tắt daily cap, click key thêm query ⇒ test FAIL rồi revert.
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

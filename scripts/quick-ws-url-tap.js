/* quick-app2api — lấy wsUrl TƯƠI (chứa mbtc) và copy vào clipboard.
 *
 * Vì sao cần: `mbtc` chỉ sống vài phút, copy tay từ tab Network thường chậm hơn tuổi thọ token
 * ⇒ AWS trả 500. Script này bắt URL ngay khi trang dùng socket.
 *
 * QUAN TRỌNG: KHÔNG cần reload. Bản trước yêu cầu F5 nhưng reload sẽ xoá đoạn patch này.
 * Bản này hook `WebSocket.prototype.send` nên bắt được cả socket ĐANG SỐNG.
 *
 * Cách dùng (Chrome/Edge, đang đăng nhập quick.aws.com):
 *   1. F12 → tab Console → chọn context `quick.aws.com` (dropdown góc trên trái).
 *   2. Dán TOÀN BỘ file này → Enter.
 *   3. Bấm gửi 1 tin nhắn bất kỳ trong khung chat (không reload).
 *   4. Console in "ĐÃ BẮT ĐƯỢC wsUrl" → URL nằm ở clipboard và ở `window.__qsWsUrl`.
 *      Dán vào terminal:
 *        PowerShell: $env:QUICK_WS_URL = Get-Clipboard
 *        bash/zsh  : export QUICK_WS_URL="$(pbpaste)"
 *      rồi: npm run live:accept
 *
 * ⚠️ URL này là bearer credential — đừng dán vào chat/issue/commit. Snippet không gửi gì đi đâu.
 *
 * Che token: đoạn này KHÔNG import được `redactSecrets` từ `src/quick-wire/quick-live.mjs` — nó là
 * snippet dán vào DevTools Console, chạy trong context của trang `quick.aws.com`, không có module
 * system. Nên `MBTC_PATTERN` dưới đây là **bản sao nguyên văn** của pattern trong file đó, và
 * `test/unit/v2-tap-script-redaction.test.mjs` so ba bản sao (quick-live.mjs + 2 snippet) để chúng
 * không trôi khỏi nhau: **sửa một bên phải sửa cả ba**, nếu không test đỏ.
 *
 * ⚠️ [ĐÍNH CHÍNH §25.2 — đo 2026-12-09] Kế hoạch (§25.2) nói pattern cũ `mbtc=[^&]+` ở đây **lọt**
 * token ở 2 dạng vừa vá hồi R39 (`mbtc="abc"` trong JSON, `mbtc=abc` trong prose). Đo lại: **KHÔNG
 * tái hiện**. `[^&]+` tham lam tới `&` hoặc hết dòng nên nuốt trọn token ở cả 4 dạng; lỗi thật của nó
 * là ngược lại — che quá tay: `{"reason":"mbtc=SECRET"}` thành JSON hỏng vì mất luôn `"}`.
 * ⇒ Đây **KHÔNG** phải bản vá bảo mật. Cái nó mua được (đã đo): một quy tắc che duy nhất thay vì ba
 * bản trôi khỏi nhau + test khoá chúng giống nhau; `xmbtc=` (tham số khác) không bị băm nát; dấu câu
 * phía sau được giữ nguyên. Bảng đo: HANDOFF §26.1.
 *
 * 4 dạng token tới được log/clipboard (giữ đủ vì `redactSecrets` phủ đúng 4 dạng này — một quy tắc):
 *   1. `…?a=1&mbtc=SECRET&b=2`   (query)
 *   2. `reason: mbtc=SECRET`      (prose)
 *   3. `{"reason":"mbtc=SECRET"}` / `mbtc="SECRET"` / `mbtc='SECRET'`  (JSON, có nháy)
 *   4. `reason mbtc="SECRET`       (nháy CHƯA đóng — dòng log bị cắt giữa lúc ghi)
 * Nhánh có nháy coi nháy ĐÓNG là tuỳ chọn: chỉ riêng việc có nháy MỞ đã đủ chứng minh token bắt đầu
 * ở đó. Prefix `(^|[^A-Za-z0-9_])` là thứ giữ `xmbtc=` nguyên vẹn.
 */
(() => {
  // Bản sao nguyên văn của `MBTC_PATTERN` (src/quick-wire/quick-live.mjs) — xem đầu file để biết vì sao.
  const MBTC_PATTERN = /(?<![A-Za-z0-9_])mbtc=(?:\\?["'][^"'\\\n]*\\?["']?|[^&\s"']+)/gim;
  const PREFER = /ChatBidirectionalStream/i;
  let best = null;

  const save = (url) => {
    const text = String(url || '');
    if (!/^wss?:\/\//i.test(text)) return;
    // Keep the ChatBidirectionalStream socket if we saw it; otherwise accept any candidate.
    if (best && PREFER.test(best) && !PREFER.test(text)) return;
    if (best === text) return;
    best = text;
    window.__qsWsUrl = text;
    let copied = false;
    try {
      copy(text);
      copied = true;
    } catch {
      copied = false;
    }
    const masked = text
      .replace(MBTC_PATTERN, 'mbtc=***')
      .replace(/workingSessionId=[^&]+/gi, 'workingSessionId=***')
      .replace(/awsAccountId=[^&]+/gi, 'awsAccountId=***');
    console.log('%c[quick-app2api] ĐÃ BẮT ĐƯỢC wsUrl' + (copied ? ' (đã copy vào clipboard)' : ' (copy tự động thất bại — chạy: copy(window.__qsWsUrl))'), 'color:#0a0;font-weight:bold');
    console.log(masked);
    console.log('%c→ chạy ngay: npm run live:accept', 'color:#08f');
  };

  if (window.__qsUrlTap) {
    console.log('[quick-app2api] tap đã bật. Chỉ cần gửi 1 tin nhắn chat. URL hiện tại:',
      window.__qsWsUrl ? String(window.__qsWsUrl).replace(MBTC_PATTERN, 'mbtc=***') : '(chưa bắt được)');
    return;
  }
  window.__qsUrlTap = true;

  // Only one hook is needed: every chat turn calls `send()` on its socket, and `this.url` is the
  // full URL. Wrapping the constructor is riskier (some SPAs check `new.target`/statics) and adds
  // nothing, because the hook below also catches sockets created after this snippet runs.
  const NativeWebSocket = window.WebSocket;
  const origSend = NativeWebSocket.prototype.send;
  NativeWebSocket.prototype.send = function tappedSend(...args) {
    try {
      save(this.url);
    } catch {
      /* ignore */
    }
    return origSend.apply(this, args);
  };

  console.log('%c[quick-app2api] đã bật tap. Giờ bấm gửi 1 tin nhắn trong khung chat (KHÔNG cần reload).', 'color:#08f;font-weight:bold');
})();

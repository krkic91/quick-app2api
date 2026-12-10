/* quick-app2api — Phase 0 WebSocket tap (paste into DevTools Console)
 *
 * Why this version: the previous snippet had to run BEFORE the page created its socket,
 * so "paste → reload" wiped the patch and produced zero frames. This version also
 * hooks WebSocket.prototype.send, which lets it attach to a socket that already exists,
 * so you can paste it at any time and simply send a message.
 *
 * What it records: outgoing frames, incoming frames (text or base64 binary), open/close.
 * What it removes: the mbtc token and workingSessionId are redacted from the recorded URL.
 *
 * Redaction of `mbtc` is NOT `redactSecrets` — this is a console snippet running in the page's
 * context, so it has no module system and cannot import `src/quick-wire/quick-live.mjs`. `MBTC_PATTERN`
 * below is a verbatim COPY of the pattern in that file; `test/unit/v2-tap-script-redaction.test.mjs`
 * compares the three copies (quick-live.mjs + both snippets) so they cannot drift apart — change one,
 * you must change all three or the test goes red.
 *
 * ⚠️ [ĐÍNH CHÍNH §25.2 — measured 2026-12-09] The plan behind this change (§25.2) said the old
 * `mbtc=[^&]+` here LEAKED the two shapes fixed in R39 (`mbtc="abc"` in JSON, `mbtc=abc` in prose).
 * That does NOT reproduce: `[^&]+` is greedy up to `&` or end-of-line, so it swallows the whole token on
 * all four shapes below. Its real flaw is the opposite — over-redaction: `{"reason":"mbtc=SECRET"}`
 * came out as invalid JSON with the closing `"}` eaten by the pattern.
 * So this is NOT a security fix. What it buys, measured: one redaction rule instead of three drifting
 * variants + a test that keeps them identical; `xmbtc=` (a different parameter) left intact; and
 * trailing punctuation preserved. Table of record: HANDOFF §26.1.
 *
 * Shapes the pattern covers (kept because they are what `redactSecrets` covers — one rule, not four):
 *   1. `…?a=1&mbtc=SECRET&b=2`   (query)
 *   2. `reason: mbtc=SECRET`      (prose)
 *   3. `{"reason":"mbtc=SECRET"}` / `mbtc="SECRET"` / `mbtc='SECRET'`  (JSON, quoted)
 *   4. `reason mbtc="SECRET`       (quote never closed — a log line cut mid-write)
 * The quoted branch treats the CLOSING quote as optional: an opening quote already proves a token
 * starts there. The `(^|[^A-Za-z0-9_])` prefix is what keeps `xmbtc=` intact.
 */
(() => {
  // Verbatim copy of `MBTC_PATTERN` (src/quick-wire/quick-live.mjs) — see the file header for why.
  const MBTC_PATTERN = /(?<![A-Za-z0-9_])mbtc=(?:\\?["'][^"'\\\n]*\\?["']?|[^&\s"']+)/gim;

  // Reuse the buffer from a previous paste so frames already recorded are not lost.
  const frames = window.__qsFrames || (window.__qsFrames = []);
  const t0 = window.__qsT0 || (window.__qsT0 = Date.now());
  const MAX = 8000;

  const b64 = (u8) => {
    let out = '';
    for (let i = 0; i < u8.length; i += 8192) {
      out += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
    }
    return btoa(out);
  };

  const scrub = (url) => String(url)
    .replace(MBTC_PATTERN, 'mbtc=***')
    .replace(/workingSessionId=[^&]+/g, 'workingSessionId=[redacted]')
    .replace(/awsAccountId=[^&]+/g, 'awsAccountId=[redacted]');

  const push = (entry) => {
    if (frames.length < 4000) frames.push({ t: Date.now() - t0, ...entry });
  };

  const recordText = (dir, text) => {
    if (typeof text === 'string') {
      push({ dir, text: text.length > MAX ? `${text.slice(0, MAX)}…` : text });
      return;
    }
    const u8 = text instanceof ArrayBuffer ? new Uint8Array(text) : new Uint8Array(text?.buffer ?? text ?? []);
    push({ dir, binary: true, b64: b64(u8) });
  };

  const attach = (socket) => {
    if (!socket || socket.__qsTapped) return;
    socket.__qsTapped = true;
    push({ dir: 'attach', url: scrub(socket.url), protocol: socket.protocol || null, readyState: socket.readyState });
    socket.addEventListener('message', (event) => recordText('in', event.data));
    socket.addEventListener('close', (event) => push({ dir: 'close', code: event.code, reason: String(event.reason || '') }));
    socket.addEventListener('error', () => push({ dir: 'error' }));
  };

  // 1) sockets created from now on
  if (!window.__qsOrigWebSocket) {
    window.__qsOrigWebSocket = window.WebSocket;
    const Orig = window.__qsOrigWebSocket;
    window.WebSocket = class TappedWebSocket extends Orig {
      constructor(url, protocols) {
        super(url, protocols);
        push({ dir: 'open', url: scrub(url), protocols: protocols || null });
        attach(this);
      }
    };
    window.WebSocket.prototype = Orig.prototype;
  }

  // 2) sockets that already exist: capture them on their next send
  if (!window.__qsOrigSend) {
    window.__qsOrigSend = window.__qsOrigWebSocket.prototype.send;
    window.__qsOrigWebSocket.prototype.send = function tappedSend(payload) {
      attach(this);
      recordText('out', payload);
      return window.__qsOrigSend.call(this, payload);
    };
  }

  window.__qsFrames = frames;

  /** Frames as a JSON string (use this if copy() is unavailable or the clipboard is unreliable). */
  window.__qsFramesJson = () => JSON.stringify(frames);

  /** Save straight to the Downloads folder — no clipboard involved. Returns the filename. */
  window.__qsSave = () => {
    const blob = new Blob([JSON.stringify(frames, null, 0)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'qs-frames.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    console.log(`[tap] saved qs-frames.json (${frames.length} frames) to your Downloads folder`);
    return `qs-frames.json (${frames.length} frames)`;
  };

  window.__qsStop = () => {
    if (window.__qsOrigSend) window.__qsOrigWebSocket.prototype.send = window.__qsOrigSend;
    if (window.__qsOrigWebSocket) window.WebSocket = window.__qsOrigWebSocket;
    delete window.__qsOrigSend;
    delete window.__qsOrigWebSocket;
    console.log('[tap] stopped. Frames kept in window.__qsFrames:', frames.length);
  };

  console.log(
    `%c[tap] armed. Frames so far: ${frames.length}.\n` +
      'Now: click "+ New chat" (or just send a message) — no reload needed.\n' +
      'Check progress: window.__qsFrames.length\n' +
      'Export when done: __qsSave()   (downloads qs-frames.json — recommended)\n' +
      'Already recorded frames are kept when you re-paste.\n' +
      'Or: copy(__qsFramesJson())      (returns undefined on purpose; data is in the clipboard)',
    'color:#38bdf8;font-weight:bold'
  );
})();

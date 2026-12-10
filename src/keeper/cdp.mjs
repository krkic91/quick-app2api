/**
 * Minimal Chrome DevTools Protocol client for the session keeper sidecar.
 *
 * Why hand-rolled: the gateway stays child-process free (review R10-A), so every byte of CDP lives
 * in the keeper. We only need five methods, so a small client beats a dependency — and it lets the
 * tests inject a fake transport instead of spawning a real browser.
 *
 * Loopback only: CDP exposes every cookie in the profile, so a non-loopback endpoint is never
 * acceptable, and the WebSocket handshake deliberately sends no `Origin` header (Chrome 111+
 * rejects foreign origins unless `--remote-allow-origins` is widened, which we refuse to do).
 */
import { WebSocketClient } from '../quick-wire/ws-client.mjs';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function keeperError(code, message, extra = {}) {
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

/** Parse and enforce a loopback http:// base URL (CDP or gateway). */
export function assertLoopbackHttp(raw, { code = 'KEEPER_NOT_LOOPBACK', what = 'URL' } = {}) {
  let url;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch {
    throw keeperError(code, `${what} is not a valid absolute URL`);
  }
  if (url.protocol !== 'http:') {
    throw keeperError(code, `${what} must use http:// on loopback (received ${url.protocol})`);
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw keeperError(code, `${what} must point at 127.0.0.1/localhost (received ${url.hostname})`);
  }
  return url;
}

/** `GET /json/list` — page targets currently open in the browser. */
export async function cdpListTargets(cdpBase, { fetchImpl = fetch, timeoutMs = 5_000 } = {}) {
  const base = assertLoopbackHttp(cdpBase, { code: 'KEEPER_CDP_NOT_LOOPBACK', what: 'CDP endpoint' });
  let res;
  try {
    res = await fetchImpl(new URL('/json/list', base), { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw keeperError('KEEPER_CDP_UNREACHABLE', `Cannot reach CDP at ${base.origin}: ${err.message}`);
  }
  if (!res.ok) {
    throw keeperError('KEEPER_CDP_UNREACHABLE', `CDP /json/list returned HTTP ${res.status}`);
  }
  const list = await res.json().catch(() => null);
  return Array.isArray(list) ? list.filter((t) => t && typeof t.webSocketDebuggerUrl === 'string') : [];
}

export function pickPageTarget(targets, { hostPattern = /quick\.aws\.com/i } = {}) {
  const pages = (Array.isArray(targets) ? targets : []).filter((t) => t.type === 'page' || !t.type);
  return pages.find((t) => hostPattern.test(String(t.url ?? ''))) ?? pages[0] ?? null;
}

export class CdpConnection {
  #ws;
  #nextId = 1;
  #pending = new Map();
  #handlers = new Map();
  #closed = false;

  constructor(ws) {
    this.#ws = ws;
    ws.on('message', (msg) => this.#onMessage(msg));
    ws.on('close', () => this.#failAll(keeperError('KEEPER_CDP_CLOSED', 'CDP socket closed')));
    ws.on('error', (err) => this.#failAll(err));
  }

  /**
   * @param {string} wsUrl `ws://127.0.0.1:<port>/devtools/page/<id>` or the browser target
   * @param {{ timeoutMs?: number, wsFactory?: (url: string) => Promise<any> }} [opts]
   */
  static async open(wsUrl, { timeoutMs = 10_000, wsFactory = null } = {}) {
    const parsed = new URL(String(wsUrl));
    if (parsed.protocol !== 'ws:' || !LOOPBACK_HOSTS.has(parsed.hostname)) {
      throw keeperError('KEEPER_CDP_NOT_LOOPBACK', 'CDP WebSocket must be plain ws:// on loopback');
    }
    const ws = typeof wsFactory === 'function'
      ? await wsFactory(wsUrl)
      : await WebSocketClient.connect(wsUrl, { timeoutMs });
    return new CdpConnection(ws);
  }

  get closed() {
    return this.#closed;
  }

  send(method, params = {}, { timeoutMs = 15_000 } = {}) {
    if (this.#closed) return Promise.reject(keeperError('KEEPER_CDP_CLOSED', 'CDP socket is closed'));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(keeperError('KEEPER_CDP_TIMEOUT', `CDP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
      this.#pending.set(id, { resolve, reject, timer, method });
      try {
        this.#ws.sendText(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(keeperError('KEEPER_CDP_WRITE_FAILED', `CDP ${method} failed to send: ${err.message}`));
      }
    });
  }

  /** Subscribe to a CDP event. Returns an unsubscribe function. */
  on(method, handler) {
    const set = this.#handlers.get(method) ?? new Set();
    set.add(handler);
    this.#handlers.set(method, set);
    return () => set.delete(handler);
  }

  /** Resolve on the first event whose params satisfy `predicate`. */
  waitFor(method, predicate, { timeoutMs = 30_000, what = method } = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        unsubscribe();
        reject(keeperError('KEEPER_CDP_EVENT_TIMEOUT', `Timed out waiting for ${what}`));
      }, timeoutMs);
      timer.unref?.();
      const unsubscribe = this.on(method, (params) => {
        let matched = false;
        try {
          matched = predicate(params);
        } catch {
          matched = false;
        }
        if (!matched) return;
        clearTimeout(timer);
        unsubscribe();
        resolve(params);
      });
      if (this.#closed) {
        clearTimeout(timer);
        unsubscribe();
        reject(keeperError('KEEPER_CDP_CLOSED', 'CDP socket closed while waiting'));
      }
    });
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#failAll(keeperError('KEEPER_CDP_CLOSED', 'CDP connection closed'));
    try {
      this.#ws.close();
    } catch {
      /* already gone */
    }
  }

  #onMessage(msg) {
    const text = typeof msg?.data === 'string' ? msg.data : msg?.data?.toString?.('utf8');
    if (!text) return;
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      return;
    }
    if (payload.id && this.#pending.has(payload.id)) {
      const entry = this.#pending.get(payload.id);
      this.#pending.delete(payload.id);
      clearTimeout(entry.timer);
      if (payload.error) {
        entry.reject(keeperError('KEEPER_CDP_ERROR', `${entry.method}: ${payload.error.message ?? 'CDP error'}`));
      } else {
        entry.resolve(payload.result ?? {});
      }
      return;
    }
    if (typeof payload.method === 'string') {
      const set = this.#handlers.get(payload.method);
      if (!set) return;
      for (const handler of [...set]) {
        try {
          handler(payload.params ?? {});
        } catch {
          /* a broken observer must not kill the connection */
        }
      }
    }
  }

  #failAll(err) {
    this.#closed = true;
    for (const [, entry] of this.#pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.#pending.clear();
  }
}

/** Current top-level URL without touching the page (no JS execution in the site context). */
export async function currentPageUrl(cdp) {
  try {
    const history = await cdp.send('Page.getNavigationHistory', {}, { timeoutMs: 5_000 });
    const entry = history?.entries?.[history.currentIndex ?? 0];
    if (entry?.url) return String(entry.url);
  } catch {
    /* Page domain may not be enabled yet */
  }
  try {
    const tree = await cdp.send('Page.getFrameTree', {}, { timeoutMs: 5_000 });
    return String(tree?.frameTree?.frame?.url ?? '');
  } catch {
    return '';
  }
}

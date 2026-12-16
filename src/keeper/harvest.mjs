/**
 * Harvest an AWS Quick session from a Chrome profile via CDP (review R10-D).
 *
 * "Signed in" is decided from three independent signals, never from DOM scraping:
 *   1. the active page is `quick.aws.com`, not an AWS Signin / IdP interstitial;
 *   2. the profile holds a non-expired `aws-ds-access-token` (the cookie whose absence causes 302);
 *   3. a fresh `ChatBidirectionalStream` upgrade actually happened with a valid `wsUrl` + `mbtc`.
 *
 * The socket is blocked first (`Network.setBlockedURLs`) so the browser never spends the token we
 * capture — the same trick `scripts/live-bind.mjs` uses, kept in one place so the CLI and the
 * keeper cannot drift.
 */
import { buildCookieHeaderFromCdp, sessionCookieExpiresAt } from '../../scripts/lib/cdp-cookies.mjs';
import { validateQuickWsUrl } from '../quick-wire/ws-endpoint.mjs';
import { currentPageUrl } from './cdp.mjs';

export const QUICK_ORIGIN = 'https://quick.aws.com';
export const QUICK_COOKIE_DOMAIN = 'quick.aws.com';
export const SESSION_COOKIE_NAME = 'aws-ds-access-token';

const IDP_PATTERNS = [
  /^https:\/\/signin\.aws\.amazon\.com(\/|$)/i,
  /^https:\/\/[^/]*\.awsapps\.com(\/|$)/i,
  /^https:\/\/[^/]*\.amazon\.com\/.*\b(signin|login|ap\/signin)\b/i,
  /^https:\/\/login\.microsoftonline\.com(\/|$)/i,
  /^https:\/\/accounts\.google\.com(\/|$)/i,
  /^https:\/\/[^/]*\.okta\.com(\/|$)/i,
  /^https:\/\/[^/]*\.auth0\.com(\/|$)/i,
];

export function isQuickUrl(url) {
  return /^https:\/\/quick\.aws\.com(\/|$)/i.test(String(url ?? ''));
}

export function isIdpUrl(url) {
  const href = String(url ?? '');
  return IDP_PATTERNS.some((re) => re.test(href));
}

/**
 * Classify what the browser is showing.
 * @returns {{ state: 'signed_in'|'waiting_login'|'needs_login', reason: string }}
 */
export function classifyQuickPage({ url = '', cookies = [], now = Date.now() } = {}) {
  const href = String(url ?? '');
  if (isIdpUrl(href)) return { state: 'needs_login', reason: 'AWS_SIGNIN_REDIRECT' };
  if (!isQuickUrl(href)) {
    return href ? { state: 'waiting_login', reason: 'NOT_ON_QUICK' } : { state: 'waiting_login', reason: 'NO_ACTIVE_PAGE' };
  }
  const session = (Array.isArray(cookies) ? cookies : []).find(
    (cookie) => cookie?.name === SESSION_COOKIE_NAME && typeof cookie.value === 'string' && cookie.value.length > 0
  );
  if (!session) return { state: 'waiting_login', reason: 'SESSION_COOKIE_MISSING' };
  const expires = Number(session.expires);
  if (Number.isFinite(expires) && expires > 0 && expires * 1000 <= now) {
    return { state: 'needs_login', reason: 'SESSION_COOKIE_EXPIRED' };
  }
  return { state: 'signed_in', reason: 'OK' };
}

export async function readCookies(cdp) {
  const result = await cdp.send('Network.getAllCookies').catch(() => cdp.send('Storage.getCookies'));
  return Array.isArray(result?.cookies) ? result.cookies : [];
}

/**
 * Wait until the freshly launched tab has a URL. A new target reports an empty navigation history
 * for a few hundred ms, and treating that as "not signed in" would make every refresh look failed.
 */
export async function waitForPageUrl(cdp, {
  timeoutMs = 15_000,
  pollMs = 250,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const deadline = now() + timeoutMs;
  let url = '';
  while (now() <= deadline) {
    url = await currentPageUrl(cdp).catch(() => '');
    if (url) return url;
    await sleep(pollMs);
  }
  return url;
}

export async function inspectPage(cdp, { now = Date.now } = {}) {
  const url = await currentPageUrl(cdp);
  const cookies = await readCookies(cdp);
  return { url, cookies, verdict: classifyQuickPage({ url, cookies, now: now() }) };
}

/**
 * Capture a fresh `cookie` + `wsUrl` pair. Never returns secrets in `code`/`message`, and clears the
 * block list in `finally` so a failed harvest cannot leave the browser unable to open sockets.
 */
export async function harvestSession({
  cdp,
  timeoutMs = 30_000,
  reload = true,
  now = Date.now,
  cookieDomain = QUICK_COOKIE_DOMAIN,
} = {}) {
  if (!cdp) throw new TypeError('harvestSession requires a CDP connection');
  await cdp.send('Network.enable').catch(() => {});
  const inspected = await inspectPage(cdp, { now });
  if (inspected.verdict.state === 'needs_login') {
    return { ok: false, code: 'KEEPER_SIGNED_OUT', reason: inspected.verdict.reason, cookieNames: summarize(inspected.cookies) };
  }
  if (inspected.verdict.state !== 'signed_in') {
    return { ok: false, code: 'KEEPER_NOT_SIGNED_IN', reason: inspected.verdict.reason, cookieNames: summarize(inspected.cookies) };
  }

  let unsubscribe = () => {};
  const captured = new Promise((resolve) => {
    unsubscribe = cdp.on('Network.webSocketCreated', (params) => {
      const url = String(params?.url ?? '');
      if (/ChatBidirectionalStream/i.test(url)) resolve(url);
    });
  });

  await cdp.send('Network.setBlockedURLs', { urls: ['*/ChatBidirectionalStream*'] });
  try {
    if (reload) {
      await cdp.send('Page.enable').catch(() => {});
      await cdp.send('Page.reload', { ignoreCache: false });
    }
    const wsUrl = await Promise.race([
      captured,
      new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    if (!wsUrl) {
      // Neon R10 top-risk #3: if Quick ever mints `mbtc` through an XHR prefetch instead of the WS
      // upgrade, this is the exact place that goes quiet — report it instead of guessing.
      const after = await inspectPage(cdp, { now }).catch(() => null);
      return {
        ok: false,
        code: 'KEEPER_WS_URL_TIMEOUT',
        reason: after?.verdict?.state === 'signed_in' ? 'NO_SOCKET_AFTER_RELOAD' : (after?.verdict?.reason ?? 'NO_SOCKET_AFTER_RELOAD'),
        cookieNames: summarize(after?.cookies ?? inspected.cookies),
      };
    }

    const checked = validateQuickWsUrl(wsUrl, { allowInsecureLoopback: false });
    if (!checked.ok) {
      return { ok: false, code: 'KEEPER_WS_URL_INVALID', reason: checked.code, detail: checked.message };
    }

    // Re-read the jar after the reload: the login flow may have rotated cookies.
    const cookies = await readCookies(cdp);
    const built = buildCookieHeaderFromCdp(cookies, { domain: cookieDomain, now: now() });
    if (!built.header) {
      return { ok: false, code: 'KEEPER_COOKIE_MISSING', reason: 'COOKIE_HEADER_EMPTY' };
    }
    if (!built.names.includes(SESSION_COOKIE_NAME)) {
      // The socket capture above proves the browser could connect, but the gateway needs the cookie
      // to authenticate itself; without `aws-ds-access-token` the next turn answers 302.
      return { ok: false, code: 'KEEPER_COOKIE_INCOMPLETE', reason: 'SESSION_COOKIE_MISSING', cookieNames: built.names };
    }

    // `mbtc` IS the CSRF token (HANDOFF §7.4c), so the gateway can derive it from the URL alone.
    let csrfToken = null;
    try {
      csrfToken = checked.url.searchParams.get('mbtc');
    } catch {
      csrfToken = null;
    }

    return {
      ok: true,
      cookieHeader: built.header,
      cookieNames: built.names,
      wsUrl,
      csrfToken,
      // §25.4 (D-rẻ): the CDP jar is the ONLY place the real session expiry exists — the built
      // `Cookie:` header has no attributes. `null` when the token is session-only (`expires: -1`).
      sessionExpiresAt: sessionCookieExpiresAt(cookies, {
        domain: cookieDomain,
        name: SESSION_COOKIE_NAME,
        now: now(),
      }),
      capturedAt: now(),
    };
  } finally {
    unsubscribe();
    await cdp.send('Network.setBlockedURLs', { urls: [] }).catch(() => {});
  }
}

/**
 * Evaluated in the page only for `autoClickSignIn` (background auto re-login on Google-SSO
 * profiles). Deliberately strict: main-frame origin must be quick.aws.com; the primary signal is
 * an anchor whose exact host is `profile.aws.amazon.com`; text fallback only accepts an exact
 * "Sign in"/"Đăng nhập" label and refuses out/switch/another variants; it clicks only when there
 * is EXACTLY ONE candidate. Returns {outcome:'clicked'|'none'|'ambiguous'|'wrong-origin'|'error'}.
 */
const AUTO_SIGNIN_EXPRESSION = `(() => {
  try {
    if (location.origin !== 'https://quick.aws.com') return { outcome: 'wrong-origin' };
    const norm = (value) => String(value || '').normalize('NFC').replace(/\\s+/g, ' ').trim().toLowerCase();
    const visible = (el) => {
      if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true'
        || el.getAttribute('aria-hidden') === 'true') return false;
      const rects = el.getClientRects();
      if (!rects.length) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const bad = /\\b(sign out|log out|switch|another|different)\\b|đăng xuất|tài khoản khác/;
    const signTextPattern = /\\b(sign in|signin|log in|login)\\b|đăng nhập/;
    const anchors = Array.from(document.querySelectorAll('a[href]')).filter(visible);
    const byHost = anchors.filter((a) => {
      try {
        const url = new URL(a.href, location.href);
        if (url.hostname !== 'profile.aws.amazon.com') return false;
        if (/autologin/i.test(url.href)) return true;
        const label = norm((a.textContent || '') + ' ' + (a.getAttribute('aria-label') || ''));
        return signTextPattern.test(label) && !bad.test(label);
      } catch { return false; }
    });
    const exact = new Set(['sign in', 'signin', 'log in', 'login', 'đăng nhập']);
    const byText = Array.from(document.querySelectorAll('a,button,[role="button"]'))
      .filter(visible)
      .filter((el) => {
        const text = norm(el.textContent);
        const aria = norm(el.getAttribute('aria-label'));
        if ((!exact.has(text) && !exact.has(aria)) || bad.test(text + ' ' + aria)) return false;
        const href = el.getAttribute && el.getAttribute('href');
        if (href) {
          try {
            const url = new URL(href, location.href);
            if (url.hostname === 'accounts.google.com' || url.hostname === 'signin.aws.amazon.com') return false;
          } catch { return false; }
        }
        return true;
      });
    const candidates = byHost.length > 0 ? byHost : byText;
    if (candidates.length !== 1) {
      return { outcome: candidates.length === 0 ? 'none' : 'ambiguous', count: candidates.length };
    }
    candidates[0].click();
    return { outcome: 'clicked', count: 1 };
  } catch (err) {
    return { outcome: 'error' };
  }
})()`;

const AUTO_SIGNIN_MAX_CLICKS = 3;
const AUTO_SIGNIN_COOLDOWN_MS = 4_000;
const AUTO_SIGNIN_RETRY_MS = 8_000;


/**
 * Poll (headed login flow) until the profile looks signed in.
 * @returns {Promise<{ state: string, reason: string, waitedMs: number }>}
 */
export async function waitForSignIn(cdp, {
  timeoutMs = 300_000,
  pollMs = 1_500,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  // Review R11-C: during an interactive sign-in the IdP page is EXPECTED, not a failure. Only a
  // background (headless) probe treats "redirected to AWS Signin" as a terminal `needs_login`.
  stopOnIdp = true,
  onTick = null,
  // Review R36 — evidence for the next investigation, not behaviour. R31 and R35 both reached a wrong
  // root cause because nobody recorded *where the flow actually went*. This collects the navigation
  // chain (origin + path only: a callback can carry `code`/`state` in the query and those must never
  // reach a log) and the per-phase timings, then hands them to `onFlow`.
  onFlow = null,
  autoClickSignIn = false,
  onAutoClick = null,
  maxTransitions = 20,
} = {}) {
  const startedAt = now();
  let last = { state: 'waiting_login', reason: 'NO_ACTIVE_PAGE' };
  const transitions = [];
  let firstIdpAt = null;
  let signedInAt = null;
  const clickedAtByKey = new Map();
  let lastAutoClickAttemptAt = -Infinity;
  let autoClicks = 0;
  const clickUrlKey = (url) => {
    try {
      const parsed = new URL(String(url ?? ''));
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return null;
    }
  };
  const recordUrl = (url) => {
    const cleaned = sanitizeUrlForLog(url);
    if (!cleaned) return;
    const prev = transitions[transitions.length - 1];
    if (prev && prev.url === cleaned) return;
    if (transitions.length >= maxTransitions) return;
    transitions.push({ at: now() - startedAt, url: cleaned });
    if (!firstIdpAt && isIdpUrl(String(url ?? ''))) firstIdpAt = now() - startedAt;
  };
  while (now() - startedAt <= timeoutMs) {
    const inspected = await inspectPage(cdp, { now }).catch(() => null);
    if (inspected) {
      last = inspected.verdict;
      recordUrl(inspected.url);
      if (typeof onTick === 'function') {
        try { onTick(inspected.url); } catch { /* observation only */ }
      }
      if (last.state === 'signed_in' || (last.state === 'needs_login' && stopOnIdp)) {
        signedInAt = now() - startedAt;
        const result = { ...last, waitedMs: signedInAt, cookies: inspected.cookies };
        emitFlow();
        return result;
      }
      if (autoClickSignIn && last.state === 'waiting_login' && isQuickUrl(inspected.url) && !isIdpUrl(inspected.url)) {
        const key = clickUrlKey(inspected.url);
        const lastClickedAt = clickedAtByKey.get(key) ?? -Infinity;
        if (key && autoClicks < AUTO_SIGNIN_MAX_CLICKS
          && now() - lastAutoClickAttemptAt >= AUTO_SIGNIN_COOLDOWN_MS
          && now() - lastClickedAt >= AUTO_SIGNIN_RETRY_MS) {
          lastAutoClickAttemptAt = now();
          let outcome = 'error';
          let candidates = null;
          try {
            const res = await cdp.send('Runtime.evaluate', {
              expression: AUTO_SIGNIN_EXPRESSION,
              returnByValue: true,
              awaitPromise: false,
              userGesture: true,
            });
            const value = res?.result?.value ?? res?.value ?? null;
            if (value && typeof value === 'object') {
              outcome = String(value.outcome ?? 'error');
              candidates = Number.isFinite(Number(value.count)) ? Number(value.count) : null;
            }
          } catch {
            outcome = 'error';
          }
          if (outcome === 'clicked') {
            autoClicks += 1;
            clickedAtByKey.set(key, now());
          }
          if (outcome !== 'none' && typeof onAutoClick === 'function') {
            try {
              onAutoClick({ url: sanitizeUrlForLog(inspected.url), outcome, candidates });
            } catch { /* observation only */ }
          }
        }
      }
    }
    await sleep(pollMs);
  }
  emitFlow();
  return { ...last, waitedMs: now() - startedAt, cookies: null, timedOut: true };

  function emitFlow() {
    if (typeof onFlow !== 'function') return;
    try {
      onFlow({
        transitions,
        firstIdpAtMs: firstIdpAt,
        signedInAtMs: signedInAt,
        totalMs: now() - startedAt,
        polls: transitions.length,
      });
    } catch { /* observation only */ }
  }
}

/**
 * Reduce a URL to `scheme://host/path`: the query and hash are where `code`, `state`, `mbtc` and
 * session tokens travel, and a transition log must never be the thing that leaks them (review R23-B
 * already made this mistake once with `pageUrl`).
 */
export function sanitizeUrlForLog(url) {
  try {
    const parsed = new URL(String(url ?? ''));
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`.slice(0, 200);
  } catch {
    return null;
  }
}

function summarize(cookies) {
  const names = new Set();
  for (const cookie of Array.isArray(cookies) ? cookies : []) {
    if (typeof cookie?.name === 'string' && cookie.name) names.add(cookie.name);
  }
  return [...names].sort();
}

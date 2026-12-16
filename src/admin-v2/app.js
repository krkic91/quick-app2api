/* Quick App2API — Operations Console.
 * Renders the exact same DOM structures and class names as gemini-app2api's
 * admin-v2 so both consoles share one design system (styles.css is a verbatim copy).
 * Only the gateway API surface differs. */

/* ---------- Micro DOM helpers (same contract as gemini-app2api) ---------- */

const $ = (id) => document.getElementById(id);

/**
 * The value language this console renders: `Node | string | number | false | null | undefined`,
 * plus arbitrarily nested arrays of those. `false`/`null`/`undefined` are skipped so the common
 * `condition && el(...)` idiom works.
 *
 * Everything else is a call-site bug. It used to be stringified, which is how the Accounts page
 * turned into the literal text "[object HTMLDivElement],…" when a page function's array was handed
 * to `Element.replaceChildren()` (HANDOFF §30). Now it is dropped and reported instead of rendered.
 */
function toNodes(...children) {
  const out = [];
  for (const child of children.flat(Infinity)) {
    if (child === false || child === null || child === undefined) continue;
    if (child instanceof Node) out.push(child);
    else if (typeof child === 'string' || typeof child === 'number') out.push(document.createTextNode(String(child)));
    else console.error('[admin-ui] non-renderable child dropped:', child);
  }
  return out;
}

/** The only sanctioned way to replace a container's children. `replaceChildren()` takes nodes, never arrays. */
function renderInto(container, ...children) {
  if (!container) return;
  container.replaceChildren(...toNodes(children));
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (['value', 'checked', 'disabled', 'hidden'].includes(key)) node[key] = value;
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  node.append(...toNodes(children));
  return node;
}

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
  children.forEach((child) => node.append(child));
  return node;
}

const PATHS = {
  accounts: 'M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4Zm0 2c-4 0-7 2-7 4.5V21h14v-2.5C19 16 16 14 12 14Z',
  keys: 'M14 7a4 4 0 1 0-3.9 5H11l-1 1H8v2H6v2H4l-1.5 1.5V21H7l7-7a4 4 0 0 0 0-7Z',
  settings: 'M12 15.5A3.5 3.5 0 1 0 12 8.5a3.5 3.5 0 0 0 0 7Zm8-3.5a8 8 0 0 0-.2-1.7l2-1.5-2-3.5-2.4 1a8 8 0 0 0-2.9-1.7L14 1h-4l-.5 2.6a8 8 0 0 0-2.9 1.7l-2.4-1-2 3.5 2 1.5a8 8 0 0 0 0 3.4l-2 1.5 2 3.5 2.4-1a8 8 0 0 0 2.9 1.7L10 23h4l.5-2.6a8 8 0 0 0 2.9-1.7l2.4 1 2-3.5-2-1.5A8 8 0 0 0 20 12Z',
  playground: 'M4 4h16l-6 8v6l-4 2v-8L4 4Z',
  requests: 'M4 5h16M4 12h16M4 19h10',
  models: 'M12 3 4 7v10l8 4 8-4V7l-8-4Zm0 2.3L18 8l-6 2.7L6 8l6-2.7Z',
  copy: 'M9 9h10v12H9zM5 15H4V3h11v1',
  eye: 'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Zm10 2.5A2.5 2.5 0 1 0 12 9.5a2.5 2.5 0 0 0 0 5Z',
  eyeOff: 'M3 3l18 18M10.6 6.2A9.9 9.9 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3 3.4M6.3 8.3A17 17 0 0 0 2 12s3.6 6 10 6a9.6 9.6 0 0 0 3.3-.6',
  trash: 'M4 7h16M9 7V5h6v2M6 7l1 14h10l1-14M10 11v6M14 11v6',
  plus: 'M12 5v14M5 12h14',
  refresh: 'M21 12a9 9 0 1 1-3-6.7M21 4v5h-5',
  play: 'M7 4l13 8-13 8V4Z',
  stop: 'M6 6h12v12H6z',
  logout: 'M15 12H3m0 0 4-4m-4 4 4 4M13 4h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 5 5',
  overview: 'M4 13h6V4H4v9Zm10 7h6V11h-6v9ZM4 20h6v-4H4v4Zm10-13h6V4h-6v3Z',
  sessions: 'M3 12h4l3-8 4 16 3-8h4',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5z',
  arrow: 'M5 12h14m0 0-6-6m6 6-6 6',
};

const icon = (name) => svg(
  'svg',
  { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
  svg('path', { d: PATHS[name] || PATHS.overview })
);

const btn = (text, action, attrs = {}) => el('button', { type: 'button', onClick: action, ...attrs }, text);
const link = (route, text, attrs = {}) => el('a', { href: `#${route}`, ...attrs }, text);
const badge = (text, tone = '', dot = false, attrs = {}) => el('span', { class: `badge ${tone}`.trim(), ...attrs }, dot && el('span', { class: 'dot', 'aria-hidden': true }), text);
const notice = (text, tone = '', attrs = {}) => el('div', { class: `notice ${tone}`.trim(), ...attrs }, text);
const mono = (text) => el('span', { class: 'mono' }, text ?? '—');
const body = (...nodes) => el('div', { class: 'panel-body' }, nodes);

function panel(title, sub, content, action = null, attrs = {}) {
  return el('section', { class: 'panel', ...attrs },
    el('header', { class: 'panel-head' }, el('div', {}, el('h2', {}, title), sub && el('p', {}, sub)), action),
    content);
}

/**
 * Progressive disclosure (ported from gemini-app2api, plan §9.2). `details`/`summary` needs no JS to
 * work; the open state is memoised in `S.folds` so an auto-refresh (a full re-render) cannot yank a
 * panel the operator just opened. `.section-fold` was already in styles.css, unused, before this.
 */
function fold(id, title, content, initiallyOpen = false, attrs = {}) {
  const open = S.folds[id] ?? initiallyOpen;
  return el('details', { id, class: 'panel section-fold', ...attrs, open,
    onToggle: (event) => { if (event.currentTarget.isConnected) S.folds[id] = event.currentTarget.open; } },
    // `summary` + a direct child is the shape pre-existing `.section-fold` CSS already styles
    // (`.section-fold > summary`, `> .stack`, `> .panel-body`) — no new CSS needed for the fold.
    el('summary', {}, title),
    content);
}

function empty(title, description) {
  return el('div', { class: 'empty' }, icon('requests'), el('strong', {}, title), el('p', {}, description ?? ''));
}

function table(headers, rows, caption) {
  if (!rows.length) return empty('Nothing to show');
  return el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': caption },
    el('table', {},
      el('caption', { class: 'sr-only' }, caption),
      el('thead', {}, el('tr', {}, headers.map((h) => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, rows.map((row) => el('tr', {}, row.map((cell, index) => el('td', { 'data-label': String(headers[index] ?? '') }, cell)))))));
}

/**
 * `attrs` is additive and optional. It exists because §33 needed one select (`#account-test-model`) to
 * carry an `aria-label`: that control sits next to the search box and an operator read it as a filter
 * (§30.6). Changing the shared signature once is cheaper than a special case at the call site.
 */
function select(id, options, value, action, attrs = {}) {
  const node = el('select', { id, onChange: (event) => action(event.target.value), ...attrs },
    options.map(([v, label]) => el('option', { value: v }, label)));
  node.value = String(value ?? '');
  return node;
}

/* The two URLs the operator copies. Single source of truth: they used to be re-derived inline at
 * seven sites (HANDOFF §32 plan step 1), which is seven chances for the UI to disagree with itself. */
const gatewayOrigin = () => location.origin;
const gatewayBaseUrl = () => `${gatewayOrigin()}/v1`;
const gatewayMcpUrl = () => `${gatewayOrigin()}/mcp`;
const date = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(+d) ? '—' : new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(d);
};
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? new Intl.NumberFormat('en').format(value) : '—');

function toast(message, tone = '') {
  const target = $('toast');
  if (!target) return;
  target.textContent = message;
  // Tone is optional; keep the shared toast element but tint it like a notice.
  target.style.color = tone === 'rose' ? 'var(--rose)' : tone === 'amber' ? 'var(--amber)' : tone === 'teal' ? 'var(--teal)' : '';
  target.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { target.hidden = true; }, tone === 'rose' ? 8000 : 5000);
}

async function copy(value, message = 'Copied to clipboard.') {
  try {
    await navigator.clipboard.writeText(value);
    toast(message);
    return true;
  } catch {
    toast('Clipboard unavailable — select the text and copy manually.');
    return false;
  }
}

/* ---------- State ---------- */

const S = {
  csrf: null,
  authenticated: false,
  authRequired: false,
  route: 'accounts',
  loading: false,
  error: '',
  loginError: '',
  drawerAccountId: null,
  accounts: [],
  keys: [],
  settings: null,
  upstreamMode: 'synthetic',
  transport: null,
  providerLogin: null,
  protocolProfile: null,
  browserSessions: null,
  sessions: null,
  models: null,
  requests: null,
  requestFilter: 'all',
  preset: 'curl',
  mcp: null,
  keeper: null,
  keeperBusy: false,
  keeperRunAccountId: null,
  keeperRunVisible: false,
  readiness: null,
  telemetry: null,
  diagnostics: null,
  accountQuery: '',
  accountStatus: '',
  testModel: 'quick-standard',
  playgroundBusy: false,
  playgroundController: null,
  playgroundResult: '',
  // Open/closed state of every <details> fold, keyed by id. Survives a re-render (auto-refresh).
  folds: {},
};

const MODELS = ['quick-standard', 'quick-pro', 'quick-research'];
const ROUTES = ['overview', 'accounts', 'sessions', 'models', 'requests', 'keys', 'settings'];

/**
 * Route descriptions. This object is ALSO the router's allow-list: `goto()` and the `hashchange`
 * handler both refuse a route that has no entry here, so a missing key silently makes a nav link
 * dead. It had no entries for `overview`/`sessions`/`models`/`requests` while `ROUTES` listed all
 * seven, which is why four of the seven nav links rendered the Accounts page (HANDOFF §30.7).
 * Anything added to `ROUTES` must be added here too — and to the title map in `render()`.
 */
const DESCRIPTIONS = {
  overview: 'Pool pulse, transport mode and a client quick-start — the first screen after sign-in.',
  accounts: 'Manage the AWS Quick account pool: admin switch, auth grant, read-only tier snapshot and per-model verification.',
  sessions: 'Sealed browser sessions per account: cookie/wsUrl presence, expiry and keeper actions.',
  models: 'Canonical models, the upstream id AWS actually served, and per-account verification state.',
  requests: 'Metadata-only request journal: no prompts, responses or credentials are retained.',
  keys: 'Bearer keys authenticate /v1/* and /mcp client requests. Admin cookies never work there.',
  settings: 'Bounded gateway settings. Unknown keys and continuation: true are rejected before anything is written.',
  playground: 'Send one direct provider request. The UI caps input at 32,000 characters.',
};

/**
 * Retired route kept alive for old bookmarks: `#diagnostics` now lives inside Settings → fold
 * "Advanced" (plan step 5). Resolving through ONE function is the point — bootstrap(), the
 * `hashchange` listener and `goto()` each had their own copy of the allow-list check, which is how
 * four nav links once rendered the Accounts page (HANDOFF §30.7).
 */
const ROUTE_ALIASES = { diagnostics: 'settings' };

/** @returns {string|null} the canonical route, or null when the hash addresses nothing. */
function resolveRoute(raw) {
  const route = String(raw ?? '').replace(/^#/, '');
  if (ROUTE_ALIASES[route]) {
    // Land on the content the retired route used to show, not on a bare Settings page.
    S.folds['settings-advanced'] = true;
    return ROUTE_ALIASES[route];
  }
  return DESCRIPTIONS[route] ? route : null;
}

/* ---------- API ---------- */

async function api(path, { method = 'GET', data, signal } = {}) {
  const headers = {};
  if (data !== undefined) headers['content-type'] = 'application/json';
  if (S.csrf && method !== 'GET') headers['x-csrf-token'] = S.csrf;
  const res = await fetch(path, {
    method,
    headers,
    body: data === undefined ? undefined : JSON.stringify(data),
    credentials: 'same-origin',
    signal,
  });
  let payload = null;
  try { payload = await res.json(); } catch { payload = null; }
  if (!res.ok) {
    const err = new Error(payload?.error?.message ?? `HTTP ${res.status}`);
    err.status = res.status;
    err.code = payload?.error?.code ?? null;
    if (Number.isFinite(payload?.error?.retryAfterMs)) err.retryAfterMs = payload.error.retryAfterMs;
    if (payload?.error?.budget) err.budget = payload.error.budget;
    if (Number.isFinite(payload?.error?.used)) err.used = payload.error.used;
    if (Number.isFinite(payload?.error?.limit)) err.limit = payload.error.limit;
    throw err;
  }
  return payload;
}

/* ---------- Shared chrome ---------- */

function brandMark() {
  return el('span', { class: 'brand-mark', 'aria-hidden': 'true' },
    svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
      svg('path', { d: 'M12 3.5L19.5 7.75V16.25L12 20.5L4.5 16.25V7.75L12 3.5Z' }),
      svg('path', { d: 'M12 8.2L15.6 10.3V14.5L12 16.6L8.4 14.5V10.3L12 8.2Z', fill: 'currentColor', stroke: 'none' })));
}

function brand(compact = false) {
  return el('div', { class: 'brand' }, brandMark(),
    el('div', {}, el('strong', {}, 'Quick App2API'), !compact && el('small', {}, 'AWS Quick Gateway')),
    el('span', { class: 'version-pill' }, 'v0.2.0'));
}

function navLink(route) {
  const label = {
    overview: 'Overview',
    accounts: 'Accounts',
    sessions: 'Sessions',
    models: 'Models',
    requests: 'Requests',
    keys: 'API keys',
    settings: 'Settings',
  }[route];
  return link(route, [icon(route), el('span', {}, label)], {
    'data-route': route,
    'aria-current': S.route === route ? 'page' : null,
  });
}

function desktopNavigation() {
  return el('nav', { class: 'daily-nav', 'aria-label': 'Main navigation' }, ROUTES.map(navLink));
}

function goto(route) {
  const target = resolveRoute(route);
  if (!target) return;
  S.route = target;
  location.hash = target;
  render();
}

function routeActions() {
  if (S.route === 'accounts') {
    return [
      btn([icon('refresh'), 'Refresh all quota'], async () => {
        try {
          const batch = await api('/admin/api/accounts/quota-refresh', { method: 'POST', data: {} });
          const ok = (batch.results ?? []).filter((r) => r.ok).length;
          toast(batch.reused ? 'Batch already running — joined it.' : `Quota refreshed: ${ok}/${batch.total} ok.`);
          await refresh();
        } catch (err) { toast(err.message); }
      }, { id: 'refresh-all', class: 'compact' }),
      S.providerLogin?.configured
        ? btn([icon('lock'), 'Sign in with provider'], () => startProviderLogin(), { id: 'provider-login', class: 'compact primary' })
        : null,
      btn([icon('plus'), S.providerLogin?.configured ? 'Add manually' : 'Add account'], () => openAddAccountDialog(), {
        id: 'add-account',
        class: S.providerLogin?.configured ? 'compact' : 'compact primary',
      }),
    ];
  }
  if (S.route === 'keys') {
    return btn([icon('plus'), 'Create key'], () => createKey(), { id: 'create-key', class: 'compact primary' });
  }
  if (S.route === 'settings') {
    return btn([icon('refresh'), 'Refresh'], () => refresh(), { class: 'compact quiet' });
  }
  return [];
}

/* ---------- Login ---------- */

function renderLogin() {
  const password = el('input', { id: 'admin-password', type: 'password', name: 'password', required: true, autocomplete: 'current-password', maxlength: '1024' });
  const error = notice(S.loginError || '', 'rose', { id: 'login-error', role: 'alert', 'aria-live': 'assertive', hidden: !S.loginError });
  const submit = el('button', { type: 'submit', class: 'primary', id: 'login-submit' }, 'Sign in to workspace', icon('arrow'));

  const form = el('form', {
    id: 'login-form',
    onSubmit: async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      password.readOnly = true;
      submit.replaceChildren('Signing in…');
      error.hidden = true;
      try {
        const result = await api('/admin/api/login', { method: 'POST', data: { password: password.value } });
        if (!result.csrfToken) throw Object.assign(new Error('Login response was incomplete.'), { code: 'INVALID_RESPONSE' });
        S.loginError = '';
        password.value = '';
        S.csrf = result.csrfToken;
        S.authRequired = true;
        S.authenticated = true;
        render();
        await refresh();
      } catch (err) {
        S.loginError = err.code === 'LOGIN_RATE_LIMITED' ? 'Too many attempts. Wait a minute and retry.' : err.message;
        error.textContent = S.loginError;
        error.hidden = false;
        password.focus();
      } finally {
        submit.disabled = false;
        password.readOnly = false;
        submit.replaceChildren('Sign in to workspace', icon('arrow'));
      }
    },
  },
    el('label', { for: 'admin-password' }, 'Admin password', password),
    submit);

  $('app').replaceChildren(el('div', { class: 'login-shell' },
    el('aside', { class: 'login-story' },
      brand(),
      el('div', {},
        el('div', { class: 'eyebrow' }, 'YOUR GATEWAY. YOUR CONTROL.'),
        el('h1', {}, 'A clear view of', el('br'), el('em', {}, 'every account.')),
        el('p', { class: 'intro' }, 'One workspace for your AWS Quick gateway. Manage the account pool, follow routing eligibility, and connect your tools with confidence.'),
        el('div', { class: 'login-principles' },
          el('div', {}, el('span', {}, 'Transport'), mono('synthetic · live adapter pending')),
          el('div', {}, el('span', {}, 'Tool protocol'), el('span', {}, 'Prompt-based · caller-executed')),
          el('div', {}, el('span', {}, 'Access'), el('span', {}, 'Session-protected administration')))),
      el('footer', { class: 'login-foot' }, el('span', {}, 'Quick App2API'), el('span', {}, 'Self-hosted. Independently operated.'))),
    el('main', { class: 'login-area', id: 'main', tabindex: '-1' },
      el('div', { class: 'toolbar login-tools' }),
      el('div', { class: 'login-form' },
        el('p', { class: 'eyebrow' }, 'PRIVATE WORKSPACE'),
        el('h2', {}, 'Welcome back.'),
        el('p', { class: 'muted' }, 'Sign in with the admin password configured on your gateway. This is not your AWS password.'),
        error,
        form,
        el('p', { class: 'login-security' }, icon('lock'), 'Protected by an HttpOnly session. Use HTTPS when accessing remotely.')))));
  password.focus();
}

/* ---------- Pulse grid (identical markup to gemini-app2api) ---------- */

function poolPulseGrid() {
  const accounts = S.accounts ?? [];
  const readiness = S.readiness ?? {};
  const diagnostics = S.diagnostics ?? {};

  const total = accounts.length;
  const enabled = accounts.filter((a) => a.adminState === 'enabled').length;
  // Auth problems come from AWS (302/401); an expired session is a metadata forecast kept visibly
  // distinct (HANDOFF A) — both deserve attention, neither may overwrite `authState` (C2).
  const NEEDS_ATTENTION = (a) => a.authState === 'reauth_required' || a.authState === 'auth_error'
    || a.sessionState === 'expired';

  const segments = total
    ? accounts.map((a) => el('span', {
        style: `width:${100 / total}%;background:${NEEDS_ATTENTION(a) ? 'var(--amber)' : a.adminState !== 'enabled' ? 'var(--subtle)' : a.modelStates?.[S.testModel]?.state === 'verified' ? 'var(--teal)' : 'var(--accent)'}`,
      }))
    : el('span', { style: 'width:100%;background:var(--border)' });

  const tierSegments = total
    ? accounts.map((a) => el('span', {
        style: `width:${100 / total}%;background:${a.subscription?.confirmed ? 'var(--teal)' : 'var(--subtle)'}`,
      }))
    : el('span', { style: 'width:100%;background:var(--border)' });

  const inFlight = diagnostics.globalInFlight ?? 0;
  const cap = S.settings?.maxConcurrent ?? 0;

  return el('section', { class: 'pulse-grid', id: 'pool-pulse', 'aria-label': 'Pool pulse summary' },
    el('article', { class: 'pulse-card' },
      el('div', { class: 'pulse-head' }, el('span', {}, 'Accounts'), badge(`${enabled}/${total}`, enabled ? 'teal' : 'amber')),
      el('div', { class: 'pulse-main' },
        el('span', { class: 'pulse-value' }, String(total), el('small', {}, ' in pool')),
        el('span', { class: 'pulse-sub' }, `${enabled} enabled`)),
      el('div', { class: 'segmented-bar', 'aria-hidden': true }, segments)),
    el('article', { class: 'pulse-card' },
      el('div', { class: 'pulse-head' }, el('span', {}, 'Plan tiers')),
      el('div', { class: 'pulse-main' },
        el('span', { class: 'pulse-value' }, String(accounts.filter((a) => a.subscription?.confirmed).length), el('small', {}, ' confirmed')),
        el('span', { class: 'pulse-sub' }, 'read-only snapshots')),
      el('div', { class: 'segmented-bar', 'aria-hidden': true }, tierSegments)),
    el('article', { class: 'pulse-card' },
      el('div', { class: 'pulse-head' }, el('span', {}, 'Routing')),
      el('div', { class: 'pulse-main' },
        el('span', { class: 'pulse-value' }, String(readiness.eligibleAccounts ?? 0), el('small', {}, ' eligible')),
        el('span', { class: 'pulse-sub' }, readiness.ready ? 'ready' : 'not ready')),
      el('div', { class: 'pulse-sub' }, `${readiness.verifiedAccounts ?? 0} verified · probes off`)),
    el('article', { class: 'pulse-card' },
      el('div', { class: 'pulse-head' }, el('span', {}, 'In-flight')),
      el('div', { class: 'pulse-main' },
        el('span', { class: 'pulse-value' }, String(inFlight), el('small', {}, ` / ${cap || '—'}`)),
        el('span', { class: 'pulse-sub' }, `${diagnostics.stickySessions ?? 0} sticky`)),
      el('div', { class: 'segmented-bar', 'aria-hidden': true },
        el('span', { style: `width:${cap ? Math.min(100, (inFlight / cap) * 100) : 0}%;background:var(--accent)` }))));
}

/* ---------- Accounts page ---------- */

function filteredAccounts() {
  const query = S.accountQuery.trim().toLowerCase();
  return (S.accounts ?? []).filter((a) => {
    if (S.accountStatus === 'enabled' && a.adminState !== 'enabled') return false;
    if (S.accountStatus === 'disabled' && a.adminState === 'enabled') return false;
    if (S.accountStatus === 'login_required' && a.authState === 'signed_in') return false;
    // Keep `login_required` auth-only (C2); expired-session metadata gets its own filter.
    if (S.accountStatus === 'session_expired' && a.sessionState !== 'expired') return false;
    if (!query) return true;
    return `${a.label ?? ''} ${a.accountId ?? ''}`.toLowerCase().includes(query);
  });
}

function modelChips(a) {
  return el('div', { class: 'model-chips', 'aria-label': 'Model verification summary' }, MODELS.map((model) => {
    const state = a.modelStates?.[model]?.state ?? 'unverified';
    const cls = state === 'verified' ? 'ok' : ['rejected', 'blocked'].includes(state) ? 'rejected' : 'unavailable';
    return el('span', { class: `m-chip ${cls}`.trim(), title: `${model}: ${state}`, 'data-model-chip': model },
      el('i', { 'aria-hidden': true }), model.replace('quick-', ''));
  }));
}

/**
 * Live Quick reports minutes, not a percentage: `quota.summary = {availableMinutes, provisionedMinutes}`
 * after a `quota-refresh` (the entitlement endpoint needs `?mbtc=`, fixed in the live transport).
 */
function quotaMinutesCard(a) {
  const summary = a.quota?.summary ?? {};
  const available = Number(summary.availableMinutes);
  const provisioned = Number(summary.provisionedMinutes);
  const known = Number.isFinite(available) && Number.isFinite(provisioned) && provisioned > 0;
  return el('div', { class: 'drawer-quota-card' },
    el('span', { class: 'muted small' }, 'Minutes'),
    el('span', { class: 'daily-value' },
      known ? String(Math.round(available)) : '—',
      el('small', {}, known ? `/ ${Math.round(provisioned)}` : 'run quota refresh')));
}

function accountCard(a, index) {
  const needsSignIn = a.authState === 'reauth_required' || a.authState === 'auth_error';
  const sessionExpired = a.sessionStored === true && a.sessionState === 'expired';
  const sessionExpiring = a.sessionStored === true && a.sessionState === 'expiring';
  const sessionUnknown = a.sessionStored === true && a.sessionState === 'unknown';
  // Teal "Live" is only truthful for a session whose state the backend actually knows is usable.
  const showLive = a.browserSession && a.hasWsUrl && !sessionExpired && !sessionExpiring && !sessionUnknown;
  const tier = a.subscription?.confirmed ? a.subscription.tier : null;
  const inFlight = a.inFlight ?? 0;
  const cap = a.maxConcurrency ?? 2;

  return el('article', {
    class: 'account-card panel daily-account',
    id: `account-card-${a.accountId}`,
    tabindex: '-1',
    'data-account-card': a.accountId,
    style: `--account-stagger:${Math.min(index, 5) * 24}ms`,
    'aria-label': a.label || a.accountId,
  },
    el('div', { class: 'daily-account-main' },
      el('div', { class: 'daily-identity' },
        el('div', { class: 'identity-row' },
          el('span', { class: 'avatar', 'aria-hidden': true }, (a.label || a.accountId).slice(0, 2).toUpperCase()),
          el('div', { class: 'identity-copy' },
            el('h2', {}, btn(a.label || a.accountId, () => openAccountDetails(a), { class: 'identity-title-btn', 'aria-haspopup': 'dialog', 'aria-controls': 'account-drawer' })),
            el('div', { class: 'daily-identity-meta' },
              tier && el('span', { class: 'plan-pill' }, tier),
              needsSignIn && el('small', { class: 'identity-flag amber' }, 'Sign-in needed'),
              // Metadata forecast from the vault (aws-ds-access-token TTL), NOT an AWS 302/401: keep
              // the wording distinct so it can never be confused with `Sign-in needed` (C2).
              sessionExpired && el('small', {
                class: 'identity-flag amber',
                title: 'Phiên đã quá hạn theo metadata cookie (aws-ds-access-token). Chưa phải AWS 302/401; routing đã soft-skip account này.',
              }, 'Session expired'),
              sessionExpiring && el('small', {
                class: 'identity-flag amber',
                title: 'Phiên sắp hết hạn (≤ 60 phút) theo metadata cookie.',
              }, 'Expiring soon'),
              sessionUnknown && el('small', {
                class: 'identity-flag muted',
                title: 'Có phiên trong vault nhưng không có timestamp hết hạn hợp lệ — không hiển thị là Live.',
              }, 'Expiry unknown'),
        // Review R12-B: a sessionless account (created but never imported, or a keeper run that died
        // between create and 202) is a first-class state with its own action, not a dead end.
        !needsSignIn && a.hasSession === false
          ? el('span', { class: 'row', style: 'gap:8px;align-items:center' },
            el('small', { class: 'identity-flag amber', title: 'Account chưa có phiên trình duyệt nên chưa chạy live được' },
              'No session'),
            // Review R22-D1: a run cancelled/timed out after the account was created leaves an
            // unauthenticated record. Give the operator the recovery action right here instead of a
            // duplicate-name error when they try to add it again.
            // Review R34: this account-card shortcut was the fourth hardcoded CDP entry point — a
            // "No session" badge with a button that opened exactly the browser Google refuses. It now
            // uses the same clean-Chrome path as the drawer.
            S.keeper?.configured
              ? btn('Sign in again', () => requestKeeperSignInPrimary(a.accountId), { class: 'compact primary' })
              : btn('Paste cURL', () => openAccountDetails(a), { class: 'compact quiet' }))
          : false,
              showLive && el('small', { class: 'identity-flag', style: 'color:var(--teal)' }, 'Live'),
              a.browserSession && !a.hasWsUrl && el('small', { class: 'identity-flag amber' }, 'No wsUrl'),
              a.adminState !== 'enabled' && el('small', { class: 'identity-flag muted' }, 'Disabled'),
              el('span', { class: 'mono subtle' }, a.accountId)),
            modelChips(a)))),
      btn(null, () => toggleAccount(a), {
        class: 'enabled-switch',
        role: 'switch',
        'aria-checked': String(a.adminState === 'enabled'),
        'aria-label': `${a.adminState === 'enabled' ? 'Disable' : 'Enable'} ${a.label || a.accountId}`,
      }),
      el('div', { class: 'daily-quota' },
        el('div', { class: 'daily-slot' },
          el('h3', {}, 'Model evidence'),
          el('span', { class: 'daily-value' },
            MODELS.filter((m) => a.modelStates?.[m]?.state === 'verified').length,
            el('small', {}, `/ ${MODELS.length} verified`)),
          el('span', { class: 'daily-window' }, a.subscription?.observedAt ? `tier observed ${date(a.subscription.observedAt)}` : 'tier never checked')),
        el('div', { class: 'daily-slot' },
          el('h3', {}, 'Concurrency'),
          el('span', { class: 'daily-value' }, String(inFlight), el('small', {}, `/ ${cap}`)),
          el('div', { class: 'daily-bar' }, el('span', { style: `width:${cap ? Math.min(100, (inFlight / cap) * 100) : 0}%` })),
          el('span', { class: 'daily-window' }, a.proxyUrl ? `proxy ${a.proxyUrl}` : 'no dedicated proxy'))),
      el('div', { class: 'daily-test' },
        btn('Test', () => testAccount(a), { class: 'compact' }),
        el('small', {}, 'Uses quota'))));
}

function accountResults() {
  const all = S.accounts ?? [];
  const filtered = filteredAccounts();
  if (!filtered.length) {
    return el('div', { class: 'account-list' },
      el('div', { class: 'panel' }, empty(
        all.length ? 'No matching accounts' : 'No accounts connected',
        all.length ? 'Try another search or clear the filters.' : 'Add an AWS Quick account to start routing.'
      )));
  }
  return el('div', {},
    el('p', { class: 'account-count', role: 'status' }, `${filtered.length} of ${all.length} accounts`),
    el('div', { class: 'account-list' }, filtered.map((a, i) => accountCard(a, i))));
}

/* ---------- Overview / Sessions / Models (parity with gemini-app2api's admin) ---------- */

const transportLabel = (mode) => ({
  'quick-live': 'Quick live (WebSocket)',
  'live-profile': 'Live (protocol profile)',
  synthetic: 'Synthetic (offline)',
}[mode] ?? mode ?? 'unknown');

/**
 * Same markup gemini-app2api uses inside `.metrics` (`.metric > .metric-label/.metric-value/.metric-note`,
 * so the shared stylesheet lays it out correctly — `.attention-tile` would not).
 */
function metric(label, value, note, symbol = null, unit = '') {
  return el('article', { class: 'metric' },
    el('div', { class: 'metric-label' }, label, symbol ? icon(symbol) : null),
    el('div', { class: 'metric-value' }, String(value), unit ? el('span', { class: 'unit' }, unit) : null),
    el('div', { class: 'metric-note' }, note ?? ''));
}

function isSessionUsable(entry) {
  if (!entry?.stored || !entry?.hasWsUrl) return false;
  if (entry.sessionState) return entry.sessionState === 'live' || entry.sessionState === 'expiring';
  return !entry.expired; // older gateway payload without sessionState
}

function sessionStateLabel(entry) {
  if (!entry.stored) return ['none', 'amber'];
  if (entry.sessionState === 'expired') return ['expired', 'rose'];
  if (entry.sessionState === 'expiring') return ['expiring', 'amber'];
  if (entry.sessionState === 'unknown') return ['expiry unknown', ''];
  if (entry.sessionState === 'live') return ['live', 'teal'];
  // Legacy fallback only when the gateway does not send `sessionState` (old process during a deploy).
  if (entry.expired) return ['expired', 'rose'];
  if (entry.hasWsUrl) return ['live', 'teal'];
  return ['cookie only', 'amber'];
}

/* ---------- Quick connect presets (same pattern as gemini-app2api: tabs + copy) ---------- */

const PRESETS = [
  ['curl', 'cURL'],
  ['python', 'Python'],
  ['javascript', 'JavaScript'],
  ['mcp-http', 'MCP (HTTP)'],
  ['mcp-stdio', 'MCP (stdio)'],
];

const snippetModel = () => 'quick-standard';

function presetSnippet(preset = S.preset ?? 'curl') {
  const base = gatewayBaseUrl();
  const origin = gatewayOrigin();
  const model = snippetModel();
  const keyVar = 'QUICK_GATEWAY_KEY';
  if (preset === 'python') {
    return [
      'import os',
      'from openai import OpenAI',
      '',
      'client = OpenAI(',
      `    base_url="${base}",`,
      `    api_key=os.environ["${keyVar}"],`,
      ')',
      'response = client.chat.completions.create(',
      `    model="${model}",`,
      '    messages=[{"role": "user", "content": "Hello"}],',
      ')',
      'print(response.choices[0].message.content)',
    ].join('\n');
  }
  if (preset === 'javascript') {
    return [
      'import OpenAI from "openai";',
      '',
      'const client = new OpenAI({',
      `  baseURL: "${base}",`,
      `  apiKey: process.env.${keyVar},`,
      '});',
      'const response = await client.chat.completions.create({',
      `  model: "${model}",`,
      '  messages: [{ role: "user", content: "Hello" }],',
      '});',
      'console.log(response.choices[0].message.content);',
    ].join('\n');
  }
  if (preset === 'mcp-http') {
    return JSON.stringify({
      mcpServers: {
        'quick-app': {
          type: 'http',
          url: `${origin}/mcp`,
          headers: { Authorization: 'Bearer ${QUICK_GATEWAY_KEY}' },
        },
      },
    }, null, 2);
  }
  if (preset === 'mcp-stdio') {
    return JSON.stringify({
      mcpServers: {
        'quick-app': {
          command: 'node',
          args: ['<REPO>/bin/quick-gateway', 'mcp'],
          env: { QUICK_GATEWAY_URL: origin, QUICK_GATEWAY_API_KEY: '${QUICK_GATEWAY_KEY}' },
        },
      },
    }, null, 2);
  }
  return [
    `curl "${base}/chat/completions" \\`,
    `  -H "Authorization: Bearer $${keyVar}" \\`,
    '  -H "Content-Type: application/json" \\',
    `  -d '{"model":"${model}","messages":[{"role":"user","content":"Hello"}]}'`,
  ].join('\n');
}

/** The canonical Client setup panel (models page). See the block comment below for why it is single. */
/**
 * The ONE canonical home of the endpoint triple + a copy-paste preset (plan §9.2 step 6).
 * Before this, the same (Base URL, MCP URL) pair was rendered in five places — topbar pill, an
 * Overview panel, this page twice, the Keys strip and the Settings MCP panel — so five copies could
 * disagree. It now lives here and in the topbar pill; Keys keeps a compact reminder and Settings only
 * points here.
 */
function clientSetupPanel() {
  const mcpOff = S.mcp && S.mcp.enabled === false;
  const isMcp = String(S.preset ?? '').startsWith('mcp');
  const snippetText = presetSnippet();
  // NOTE: panel(title, sub, content) takes ONE content node — several body() arguments would be
  // swallowed as `action`/`attrs` (that is why the copy button was invisible).
  return panel('Client setup', 'The OpenAI-compatible endpoint, the MCP endpoint and a copy-paste example.',
    el('div', { class: 'form-stack' },
      body(el('dl', { class: 'definition' },
        [['Base URL', gatewayBaseUrl()],
          ['MCP endpoint', mcpOff ? `${gatewayMcpUrl()} · disabled in Settings` : gatewayMcpUrl()],
          ['Auth', 'Authorization: Bearer <gateway API key>']]
          .map(([key, value]) => [el('dt', {}, key), el('dd', { class: 'mono' }, value)]))),
      body(el('div', { class: 'row' },
        btn([icon('copy'), 'Copy Base URL'], () => copy(gatewayBaseUrl()), { class: 'compact' }),
        btn([icon('copy'), 'Copy MCP URL'], () => copy(gatewayMcpUrl()), { class: 'compact quiet' }),
        link('keys', 'API keys →', { class: 'button compact quiet' }))),
      body(el('div', { class: 'row' },
        el('span', { class: 'muted', style: 'font-size:11.5px;font-weight:560' }, 'Preset:'),
        el('div', { class: 'preset-tabs', role: 'group', 'aria-label': 'Client preset' },
          PRESETS.map(([key, label]) => btn(label, () => { S.preset = key; updateContent(); }, {
            class: 'preset-tab',
            'data-preset': key,
            'aria-pressed': String((S.preset ?? 'curl') === key),
          }))))),
      isMcp && mcpOff
        ? body(el('p', { class: 'help' }, badge('MCP disabled', 'amber'), ' Turn it on in ', link('settings', 'Settings'), ' → Feature switches.'))
        : null,
      body(el('pre', { class: 'deck-snippet', tabindex: '0', 'aria-label': 'Client connection example' }, snippetText)),
      body(el('div', { class: 'row' },
        btn([icon('copy'), 'Copy example'], () => { copy(snippetText); toast('Example copied.', 'teal'); }, { class: 'compact primary' }))),
      isMcp
        ? body(el('p', { class: 'help' },
          'Paste into ', mono('mcpServers'), ' of Claude Desktop / Cursor / VS Code — no field-by-field copying.',
          S.mcp?.tools?.length ? el('span', {}, ' Tools: ', mono(S.mcp.tools.map((t) => t.name).join(', '))) : null))
        : null));
}

function overviewPage() {
  const accounts = S.accounts ?? [];
  const transport = S.transport ?? { mode: S.upstreamMode };
  const sessions = S.sessions?.sessions ?? [];
  const liveReady = sessions.filter((entry) => isSessionUsable(entry)).length;
  const enabled = accounts.filter((a) => a.adminState === 'enabled').length;
  const readiness = S.readiness ?? {};
  const diag = S.diagnostics ?? {};
  const telemetry = S.telemetry ?? {};

  return [
    panel('Gateway', 'Where requests go right now — one transport is chosen at boot.',
      body(el('div', { class: 'overview-status', id: 'overview-status' },
        badge(transportLabel(transport.mode), transport.mode === 'synthetic' ? 'amber' : 'teal'),
        el('span', {}, `${readiness.eligibleAccounts ?? 0} routable account(s)`),
        el('span', {}, `${enabled}/${accounts.length} enabled · ${liveReady} live-ready`),
        // §34.12 (Neon round 6): the routing guard silently drops accounts out of the pool 15 minutes
        // before expiry, so the first screen must say so BEFORE the pool looks empty.
        overviewExpiryBadge())),
      el('div', { class: 'row' },
        link('playground', [icon('playground'), 'Test request'], { class: 'button primary' }),
        link('accounts', [icon('accounts'), 'Manage accounts'], { class: 'button' }),
        link('sessions', [icon('sessions'), 'Sessions'], { class: 'button quiet' }))),

    panel('Capacity & sessions', 'The three numbers that decide whether a turn can start right now.',
      body(el('div', { class: 'metrics', id: 'overview-metrics' },
        metric('Accounts', accounts.length, `${enabled} enabled`, 'accounts'),
        metric('Live sessions', liveReady, 'cookie + wsUrl sealed', 'sessions'),
        metric('In flight', diag.globalInFlight ?? 0, `max ${S.settings?.maxConcurrent ?? '—'}`, 'refresh')))),

    recentRequestsPanel(),


    // Folded (plan §9.2): protocol internals and the remaining counters are not a daily decision.
    fold('overview-upstream', 'Status details & monitoring',
      el('div', { class: 'stack' },
        el('p', { class: 'help' }, 'Live Quick reports its own `resolved_model_id`; strict attribution makes a mismatch visible below.'),
        el('div', { class: 'metrics' },
          metric('Sticky sessions', diag.stickySessions ?? 0, 'affinity map', 'csrf'),
          metric('API keys', (S.keys ?? []).length, 'active', 'keys'),
          metric('Pending cleanup', diag.pendingCleanups ?? 0, 'thread deletion', 'trash')),
        el('dl', { class: 'definition' },
        [['Transport', `${transport.transport ?? '—'} · ${transport.mode ?? '—'}`],
          ['Model attribution', transport.modelAttribution ?? '—'],
          ['Protocol profile', S.protocolProfile?.configured ? S.protocolProfile.name : 'not configured'],
          ['Upstream model map', S.models?.upstreamModelMap
            ? Object.entries(S.models.upstreamModelMap).map(([from, to]) => `${from} → ${to}`).join(', ')
            : 'not set (QUICK_MODEL_MAP)']]
          .map(([key, value]) => [el('dt', {}, key), el('dd', { class: 'mono' }, String(value))])))),

    panel('Model telemetry', 'Attempts recorded in memory since boot — no prompt text is stored.',
      body(telemetry.models && Object.keys(telemetry.models).length
        ? table(
          ['Model', 'Attempts', 'Success', 'Failures', 'Avg bytes'],
          Object.entries(telemetry.models).map(([model, m]) => [
            el('span', { class: 'mono' }, model),
            String(m.attempts ?? 0),
            String(m.successes ?? 0),
            String(m.failures ?? 0),
            String(m.avgBytes ?? 0),
          ]),
          'Per-model telemetry'
        )
        : empty('No attempts yet', 'Send a request from the playground to populate telemetry.'))),
  ];
}

/**
 * §34.9 (A) — the warning half of the change. The routing half (soft-skip in `isAccountEligible`) stops
 * a new request from landing on a session that is about to die; this makes the same fact visible BEFORE
 * it happens, so the operator can renew at a moment of their choosing instead of at 401.
 *
 * Why 60 minutes and not the 15-minute routing skew: they answer different questions. The skew asks
 * "is it already too late to start a turn?", the warning asks "do I have time to do something about
 * it?". Same number for both would either nag or arrive too late.
 *
 * The p99 line exists because the skew is a documented BOUND, not a measurement: the request journal is
 * in memory behind admin auth, so nobody could measure a real turn duration while writing §34.9. Once
 * this page has run for a while, the number on screen decides whether 15 minutes is right.
 */
const SESSION_WARNING_WINDOW_MS = 60 * 60_000;

function latencyP99() {
  // The journal endpoint returns `entries` (+ `snapshot()` fields), never `requests` — reading the
  // wrong key here would silently produce "no samples" forever, which is how §33's counts.requests
  // shipped as permanently null. Asserted by a test now.
  const samples = (S.requests?.entries ?? [])
    .map((row) => Number(row?.latencyMs))
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
  if (samples.length === 0) return null;
  // Nearest-rank on the visible sample, not an interpolation: with a few dozen rows a made-up
  // percentile is worse than "the slowest one we actually saw".
  return samples[Math.min(samples.length - 1, Math.ceil(samples.length * 0.99) - 1)];
}

/**
 * The sessions inside the warning window, soonest first. Extracted because TWO surfaces need the same
 * answer: the Sessions page banner and the Overview badge. Neon's round-6 review made the point that a
 * warning only on Sessions is a warning nobody sees — Overview stays green ("4 signed-in, 0 reauth")
 * right up to T-15', which is exactly the moment the operator stops looking.
 */
function sessionsExpiringSoon() {
  return (S.sessions?.sessions ?? [])
    .filter((entry) => entry.sessionState === 'expired' || entry.sessionState === 'expiring')
    .map((entry) => ({
      entry,
      expired: entry.sessionState === 'expired',
      expiresAt: Number(entry.effectiveExpiresAt ?? entry.sessionExpiresAt),
    }))
    .sort((a, b) => {
      const av = Number.isFinite(a.expiresAt) ? a.expiresAt : Number.POSITIVE_INFINITY;
      const bv = Number.isFinite(b.expiresAt) ? b.expiresAt : Number.POSITIVE_INFINITY;
      return av - bv;
    });
}

function sessionExpiryWarning() {
  const soon = sessionsExpiringSoon();
  const p99 = latencyP99();
  const p99Text = p99 === null ? 'chưa có mẫu request' : `${num(p99)} ms`;
  if (soon.length === 0) return null;
  const dead = soon.filter(({ expired }) => expired);
  const expiring = soon.filter(({ expired }) => !expired);
  const labelOf = ({ entry }) => entry.label || entry.accountId;
  const dateText = ({ entry, expiresAt }) => {
    const at = Number.isFinite(expiresAt) ? expiresAt : entry.effectiveExpiresAt;
    return `${labelOf({ entry })}${Number.isFinite(Number(at)) ? ` (${date(Number(at))})` : ''}`;
  };
  return notice(
    [
      dead.length
        ? `${dead.length} phiên ĐÃ hết hạn theo metadata: ${dead.map(labelOf).join(', ')}. `
        : '',
      expiring.length
        ? `Sắp hết hạn trong ≤ 60 phút: ${expiring.map(dateText).join(' · ')}. `
        : '',
      ` Gateway đã ngừng dùng account sắp hết hạn (skew 15 phút), nên sẽ failover trước khi turn lỗi.`,
      ` p99 latency 1 turn: ${p99Text} — dùng số này để chỉnh QUICK_SESSION_SKEW_MS nếu cần.`,
      ` Làm mới: npm run live:bind -- --account <id>.`,
    ].join(''),
    dead.length > 0 ? 'rose' : 'amber',
    { id: 'session-expiry-warning', role: 'status' },
  );
}

/** Overview counterpart of `sessionExpiryWarning()`: a count, because the first screen has no room. */
function overviewExpiryBadge() {
  const soon = sessionsExpiringSoon();
  if (soon.length === 0) return null;
  const dead = soon.filter(({ expired }) => expired).length;
  const text = dead === soon.length
    ? `${dead} session(s) expired`
    : (dead
      ? `${soon.length - dead} session(s) expiring · ${dead} already dead`
      : `${soon.length} session(s) expiring`);
  return badge(text, dead ? 'rose' : 'amber', true, { id: 'overview-session-warning' });
}

function sessionsPage() {
  const data = S.sessions;
  if (!data) return [panel('Sessions', null, body(el('p', { class: 'muted small' }, 'Session vault is unavailable — start the gateway with GATEWAY_DATA_DIR.')))];
  const rows = (data.sessions ?? []).map((entry) => {
    const [label, tone] = sessionStateLabel(entry);
    return [
      el('div', {},
        el('strong', {}, entry.label || entry.accountId),
        el('br'),
        el('span', { class: 'mono subtle' }, entry.accountId)),
      badge(label, tone),
      el('span', { class: 'mono' }, (entry.cookieNames ?? []).join(', ') || '—'),
      badge(entry.hasWsUrl ? 'sealed' : 'missing', entry.hasWsUrl ? 'teal' : 'amber'),
      // §25.4: `sessionExpiresAt` is the number that matters (aws-ds-access-token, ≈12h). `expiresAt` is
      // only the earliest expiry anywhere in the pasted header — on a real header that is a 30-minute
      // nonce, so it is a fallback, not the headline.
      el('span', {
        class: 'quota-time',
        title: 'aws-ds-access-token expiry (measured ≈12h). Unknown for a session pasted as cURL: a '
          + 'Cookie header carries no expiry attributes.',
      }, entry.sessionExpiresAt
        ? date(entry.sessionExpiresAt)
        : (entry.expiresAt ? date(entry.expiresAt) : 'session cookie')),
      el('span', { class: 'quota-time' }, entry.updatedAt ? date(entry.updatedAt) : '—'),
      // The session entry is a summary: open the drawer with the full account view.
      el('div', { class: 'row' },
        keeperAvailable()
          ? btn('Refresh', () => requestKeeperRefresh(entry.accountId, 'refresh'), { class: 'compact quiet' })
          : false,
        btn('Open', () => {
          const account = (S.accounts ?? []).find((item) => item.accountId === entry.accountId);
          if (account) openAccountDetails(account);
          else goto('accounts');
        }, { class: 'compact quiet' })),
    ];
  });

  return [
    sessionExpiryWarning(),
    panel('Browser sessions', 'Cookie and wsUrl are sealed together (AES-256-GCM) — only names and timestamps are shown.',
      el('div', { class: 'form-stack' },
        body(el('p', { class: 'help' },
          'Làm mới phiên bằng 1 lệnh (không copy tay): ',
          mono('npm run live:bind -- --account <id>'),
          ' — cần cửa sổ Chrome debug (profile riêng) đang đăng nhập quick.aws.com.')),
        body(el('p', { class: 'help' },
          'Hoặc copy tay: DevTools → Network → Preserve log → F5 → filter WS → chuột phải ChatBidirectionalStream → Copy as cURL → ',
          mono('npm run live:import -- --curl curl.txt --account <id>'))),
        body(el('div', { class: 'overview-status', id: 'sessions-overview' },
          badge(transportLabel(data.transportMode), data.transportMode === 'quick-live' ? 'teal' : 'amber'),
          el('span', {}, `${data.stored ?? 0} stored`),
          el('span', {}, `${data.effectiveExpired ?? data.expired ?? 0} expired`),
          data.expiringSoon ? el('span', {}, `${data.expiringSoon} expiring soon`) : false,
          el('span', {}, `${(data.sessions ?? []).filter((e) => e.hasWsUrl).length} with wsUrl`),
          badge(`keeper ${keeperStateLabel(S.keeper?.status?.state)}`, keeperTone(S.keeper?.status?.state), true)))),
      el('div', { class: 'row' },
        btn([icon('refresh'), 'Refresh'], () => refresh(), { class: 'compact quiet' }))),

    panel('Per account', data.available ? 'Expired cookie ⇒ 401/302 on the live socket; import a fresh cookie.' : null,
      body(data.sessions?.length
        ? table(['Account', 'State', 'Cookies', 'wsUrl', 'Expires', 'Imported', 'Actions'], rows, 'Browser sessions per account')
        : empty('No accounts yet', 'Add an account, then import its browser session.'))),
  ];
}

/**
 * Requests page — metadata only. The backend journal whitelists fields and never stores prompt or
 * completion text (review R8, D), so this table is safe to leave open on a shared screen.
 */
/** One row of the request journal. Extracted so the Overview preview and the Requests page cannot drift. */
function requestRows(entries) {
  return entries.map((entry) => [
    el('span', { class: 'quota-time' }, date(entry.at)),
    el('span', { class: 'mono' }, entry.endpoint ?? '—'),
    el('span', { class: 'mono' }, entry.model ?? '—'),
    el('span', { class: 'mono subtle' }, entry.accountId ?? '—'),
    badge(entry.status, entry.status === 'ok' ? 'teal' : entry.status === 'incomplete' ? 'amber' : 'rose'),
    el('span', { class: 'mono' }, entry.code ?? '—'),
    el('span', { class: 'quota-time' }, entry.latencyMs === null ? '—' : `${entry.latencyMs} ms`),
    el('span', { class: 'quota-time' }, entry.firstByteMs === null ? '—' : `${entry.firstByteMs} ms`),
    el('span', { class: 'mono' },
      `${entry.promptTokens ?? '—'} / ${entry.completionTokens ?? '—'} / ${entry.totalTokens ?? '—'}`),
    badge(entry.usageSource ?? '—', entry.usageSource === 'upstream' ? 'teal' : ''),
    entry.streaming ? badge('stream', '') : el('span', { class: 'muted small' }, 'json'),
  ]);
}

/**
 * Overview preview (plan §9.2). Deliberately NOT a bare truncation: the count and the "All requests →"
 * link are part of it, because five rows with no total is a blind spot exactly when an operator is
 * triaging an incident (Neon's objection to the slice, resolved this way).
 */
function recentRequestsPanel() {
  const data = S.requests;
  if (!data) return panel('Recent requests', null, body(el('p', { class: 'muted small' }, 'Request journal unavailable — refresh the page.')));
  const entries = (data.entries ?? []).slice(0, 5);
  const total = data.size ?? (data.entries ?? []).length;
  return panel('Recent requests', `Newest 5 of ${total} · metadata only, no prompt or completion text.`,
    body(entries.length
      ? table(['Time', 'Endpoint', 'Model', 'Account', 'Status', 'Code', 'Latency', 'First byte', 'Tokens in/out/total', 'Usage', 'Mode'], requestRows(entries), 'Recent requests')
      : empty('No requests yet', 'Send a request from the playground or a client to populate the journal.')),
    el('div', { class: 'row' }, link('requests', 'All requests →', { class: 'button compact quiet' })));
}

function requestsPage() {
  const data = S.requests;
  if (!data) {
    return [panel('Requests', null, body(el('p', { class: 'muted small' }, 'Request journal unavailable — refresh the page.')))];
  }
  const filter = S.requestFilter ?? 'all';
  const entries = (data.entries ?? []).filter((entry) => filter === 'all' || entry.status === filter);
  const rows = requestRows(entries);

  const filterBtn = (value, label) => btn(label, () => { S.requestFilter = value; render(); }, {
    class: `compact ${filter === value ? 'primary' : 'quiet'}`,
  });

  return [
    panel('Request journal', data.note ?? 'Metadata only — no prompt or completion text is stored.',
      body(el('div', { class: 'overview-status', id: 'requests-status' },
        badge(`${data.size ?? 0}/${data.capacity ?? 0}`, 'teal'),
        el('span', {}, `${data.recorded ?? 0} recorded`),
        el('span', {}, `${data.errors ?? 0} errors`),
        el('span', {}, `${data.incomplete ?? 0} incomplete`),
        el('span', {}, `${data.dropped ?? 0} dropped`))),
      el('div', { class: 'row' },
        btn([icon('refresh'), 'Refresh'], () => refresh(), { class: 'compact quiet' }),
        btn([icon('trash'), 'Clear journal'], async () => {
          try {
            await api('/admin/api/requests', { method: 'DELETE' });
            toast('Request journal cleared.');
            await refresh();
          } catch (err) { toast(`${err.code ?? 'JOURNAL'} · ${err.message}`); }
        }, { class: 'compact danger' }))),

    panel('Recent requests', 'Newest first · in-memory ring buffer, resets when the process restarts.',
      body(el('div', { class: 'row' },
        filterBtn('all', `All (${data.size ?? 0})`),
        filterBtn('ok', `OK (${data.ok ?? 0})`),
        filterBtn('error', `Errors (${data.errors ?? 0})`),
        filterBtn('incomplete', `Incomplete (${data.incomplete ?? 0})`))),
      body(rows.length
        ? table(
          ['Time', 'Endpoint', 'Model', 'Account', 'Status', 'Code', 'Latency', 'First byte', 'Tokens in/out/total', 'Usage', 'Mode'],
          rows,
          'Request journal'
        )
        : empty('No requests yet', 'Send a request from the playground or a client to populate the journal.'))),
  ];
}

function modelsPage() {
  const data = S.models;
  const models = data?.models ?? [];
  const accountsTable = (data?.accounts ?? []).map((account) => [
    el('div', {}, el('strong', {}, account.label || account.accountId), el('br'), el('span', { class: 'mono subtle' }, account.accountId)),
    badge(account.tier ?? 'unknown', account.tier === 'unknown' ? '' : 'teal'),
    ...models.map((model) => {
      const state = account.states?.[model.id] ?? {};
      const tone = state.state === 'verified' ? 'teal' : state.state === 'rejected' ? 'rose' : '';
      return el('div', {},
        badge(state.state ?? 'unverified', tone),
        state.lastResolvedModelId
          ? el('div', { class: 'mono subtle' }, `upstream ${state.lastResolvedModelId}`)
          : null);
    }),
  ]);

  return [
    clientSetupPanel(),

    panel('Canonical models', 'The gateway publishes these ids; AWS decides what it actually serves.',
      body(table(['Model', 'Context window', 'Min tier', 'Attribution'],
        models.map((model) => [
          el('span', { class: 'mono' }, model.id),
          model.contextWindow ? `${Math.round(model.contextWindow / 1000)}k` : '—',
          model.minTier ?? '—',
          badge(data?.modelAttribution ?? '—', data?.modelAttribution === 'strict' ? 'teal' : 'amber'),
        ]),
        'Canonical models'))),

    // Folded (plan §9.2): a verification matrix is debug evidence, not a daily decision.
    fold('models-verification', 'Per-account verification',
      body(accountsTable.length
        ? table(['Account', 'Tier', ...models.map((m) => m.id)], accountsTable, 'Per-account model state')
        : empty('No accounts', 'Add an account to see model verification.'))),
  ];
}

/**
 * Review R18-E: records with no sealed session can never serve a turn in live mode, and old tool
 * runs left a few behind. Offer a preview-then-confirm cleanup instead of hand-deleting each one.
 */
async function openSessionlessCleanup() {
  let data;
  try {
    data = await api('/admin/api/accounts/sessionless');
  } catch (err) {
    toast(`${err.code ?? 'ERROR'} · ${err.message}`, 'rose');
    return;
  }
  if (!data.count) {
    toast('Không có account nào thiếu phiên (sessionless = chưa có sealed session trong vault). '
      + 'Account đã hết hạn vẫn có phiên trong vault nên KHÔNG bị dọn — dùng bộ lọc "Session expired" để xem.', 'teal');
    return;
  }
  openDialog({
    title: `Dọn ${data.count} account thiếu phiên (chưa có sealed session)`,
    description: 'Các account dưới đây chưa có cookie/wsUrl sealed trong vault nên không thể chạy turn. '
      + 'Account đã có phiên trong vault (kể cả phiên đã hết hạn) KHÔNG bị xoá. '
      + 'Muốn xoá account đã hết hạn, mở drawer account đó rồi bấm Delete.',
    confirmLabel: 'Xoá các account này',
    danger: true,
    content: [
      el('div', { class: 'form-stack' },
        table(['Label', 'Account', 'Auth state'], data.accounts.map((a) => [
          el('span', {}, a.label ?? '—'),
          el('span', { class: 'mono subtle' }, a.accountId),
          badge(a.authState, a.authState === 'reauth_required' ? 'amber' : ''),
        ]), 'Accounts without a sealed session')),
    ],
    onConfirm: async () => {
      const out = await api('/admin/api/accounts/sessionless/purge', { method: 'POST', data: { confirm: true } });
      toast(`Đã xoá ${out.count} account thiếu phiên.`, 'teal');
      await refresh();
    },
  });
}

function accountsPage() {
  return [
    S.transport?.mode === 'quick-live'
      ? notice('Live upstream: AWS Quick WebSocket protocol (cookie + wsUrl from the sealed vault).', 'teal', { id: 'upstream-mode-notice' })
      : S.upstreamMode === 'live'
        ? notice(`Live upstream: ${S.protocolProfile?.name ?? 'protocol profile'} · ${S.protocolProfile?.authType ?? 'auth'} · ${S.protocolProfile?.framing ?? 'framing'}`, 'teal', { id: 'upstream-mode-notice' })
        : notice('Upstream is the offline synthetic adapter. Accounts are stored and routed locally, but no request reaches quick.aws.com yet. Import a browser session (cookie + WebSocket URL) in an account drawer, or run npm run phase0:har → phase0:classify → phase0:emit-profile and set QUICK_PROTOCOL_PROFILE.', 'amber', { id: 'upstream-mode-notice' }),
    S.providerLogin && !S.providerLogin.configured && S.upstreamMode === 'synthetic'
      ? el('p', { class: 'notice', id: 'provider-login-hint' },
          el('span', {}, 'Provider sign-in is not configured. '),
          el('code', {}, (S.providerLogin.missing ?? []).join(', ') || 'QUICK_OAUTH_*'))
      : null,
    poolPulseGrid(),
    el('section', { class: 'accounts-command', 'aria-label': 'Account controls' },
      el('div', { class: 'refresh-strip' },
        el('p', { id: 'bulk-status', class: 'help', role: 'status', 'aria-live': 'polite', 'data-state': 'idle' },
          'Read-only quota check · no model generation'),
        el('label', { class: 'check-label auto-refresh' },
          el('input', { id: 'auto-refresh', type: 'checkbox', role: 'switch', checked: true }),
          'Auto refresh every 5 min')),
      el('div', { class: 'daily-filters' },
        el('label', { class: 'search' }, 'Search accounts',
          el('span', { class: 'search-input-wrap' }, icon('search'),
            el('input', {
              id: 'account-search', type: 'search', value: S.accountQuery, placeholder: 'Name or account id',
              onInput: (event) => {
                S.accountQuery = event.target.value;
                $('accounts-results').replaceChildren(accountResults());
              },
            }))),
        select('account-status', [
          ['', 'All accounts'],
          ['enabled', 'Enabled'],
          ['disabled', 'Disabled'],
          ['login_required', 'Sign-in needed'],
          ['session_expired', 'Session expired'],
        ], S.accountStatus, (value) => { S.accountStatus = value; updateContent({ focusId: 'account-status' }); }),
        // §33 / §30.6: this is NOT a filter. It picks the model the per-account "Test" button sends, and
        // it sits right next to the search box, so an operator read it as "filter by model". Visible label
        // (same shape as the "Search accounts" label, no new CSS) + aria-label for the same reason.
        el('label', { class: 'search' }, 'Test model:',
          select('account-test-model', MODELS.map((m) => [m, m]), S.testModel,
            (value) => { S.testModel = value; updateContent({ focusId: 'account-test-model' }); },
            // The accessible name must CONTAIN the visible label verbatim (WCAG 2.5.3 "Label in
            // Name"): overriding a visible label with a different `aria-label` makes voice control
            // unable to say what is on screen. So it starts with "Test model:" and then explains.
            { 'aria-label': 'Test model: the model the per-account Test button sends (not a filter)' })),
        // Review R18-E: sessionless records can never serve a turn; offer a preview-then-confirm purge.
        btn('Clean up sessionless accounts', () => openSessionlessCleanup(), {
          class: 'compact quiet',
          id: 'cleanup-sessionless',
          title: 'Chỉ dọn account chưa có sealed session trong vault — account có phiên (kể cả đã hết hạn) không bị xoá',
        }))),
    el('div', { id: 'accounts-results' }, accountResults()),
  ];
}

/* ---------- Keys page ---------- */

function keysPage() {
  const base = gatewayBaseUrl();
  const mcpUrl = gatewayMcpUrl();
  const mcpOn = S.settings?.mcpEnabled !== false;

  const endpointStrip = el('section', { class: 'panel endpoint-strip' },
    el('div', { class: 'endpoint-strip-main' },
      el('div', { class: 'endpoint-strip-group' },
        el('div', { class: 'endpoint-strip-copy' },
          el('span', { class: 'eyebrow' }, 'OPENAI-COMPATIBLE ENDPOINT'),
          el('div', { class: 'endpoint-url-row' }, mono(base), btn([icon('copy'), 'Copy Base URL'], () => copy(base), { class: 'compact' }))),
        el('div', { class: 'endpoint-strip-copy' },
          el('span', { class: 'eyebrow' }, 'MCP STREAMABLE HTTP ENDPOINT'),
          el('div', { class: 'endpoint-url-row' }, mono(mcpUrl),
            btn([icon('copy'), 'Copy MCP URL'], () => copy(mcpUrl), { class: 'compact' }),
            badge(mcpOn ? 'Enabled' : 'Disabled', mcpOn ? 'teal' : 'amber')))),
      el('div', { class: 'endpoint-strip-aside' },
        el('span', { class: 'help' }, 'Bearer keys authenticate both /v1/* and /mcp client requests.'),
        link('models', 'Client setup →', { class: 'button compact quiet', id: 'keys-client-setup' }))));

  const keys = S.keys ?? [];
  return [
    endpointStrip,
    panel('Gateway API keys',
      'Only active keys are listed. Revoked keys stop working immediately and are removed from this list.',
      body(keys.length
        ? table(['Label', 'API key', 'Created', 'Actions'], keys.map((k) => {
            const secretCell = el('div', { class: 'key-secret-cell' },
              el('code', { class: 'mono key-preview' }, k.prefix ?? '—'),
              btn([icon('eye'), 'Reveal'], () => revealKey(k), { class: 'compact quiet' }));
            const actionCell = el('div', { class: 'row key-actions' },
              btn([icon('copy'), 'Copy key'], () => revealKey(k), { class: 'compact' }),
              btn('Revoke', () => revokeKey(k), { class: 'compact danger' }));
            return [k.label || '—', secretCell, date(k.createdAt), actionCell];
          }), 'API keys')
        : empty('No active API keys', 'Create a separate key for each client so you can copy or revoke it independently.'))),
  ];
}

/* ---------- Settings page ---------- */

/* ---------- Session keeper (sidecar) ---------- */

// A 401 (authOk === false) leaves `status` null and every keeper action would be rejected, so
// 'available' must mean 'usable', not merely 'the port answers' (review R28-A follow-up).
const keeperAvailable = () => Boolean(S.keeper?.configured && S.keeper?.reachable && S.keeper?.authOk !== false);

const KEEPER_STATE_LABEL = {
  live: 'live',
  refreshing: 'refreshing (headless)',
  waiting_login: 'waiting for sign-in',
  stale: 'stale',
  needs_login: 'needs sign-in',
  unconfigured: 'not configured',
};

const keeperStateLabel = (state) => KEEPER_STATE_LABEL[state] ?? (state || 'unknown');
const keeperTone = (state) => (state === 'live' ? 'teal' : state === 'needs_login' ? 'rose' : 'amber');

/**
 * Everything the keeper button needs to know BEFORE an account is created (review R11-A).
 * Ordering matters: a blocked preflight must not leave a sessionless account behind.
 */
/** Human-readable keeper error incl. the rate-limit wait (HANDOFF B). */
function keeperErrText(err) {
  const code = err?.code ?? 'KEEPER';
  const message = err?.message ?? 'unknown error';
  const retryMs = Number(err?.retryAfterMs);
  if (code === 'KEEPER_RATE_LIMITED' && Number.isFinite(retryMs) && retryMs > 0) {
    return `${code} · ${message} (retry after ${date(Date.now() + retryMs)})`;
  }
  return `${code} · ${message}`;
}

/**
 * Everything the keeper button needs to know BEFORE an account is created (review R11-A).
 * Ordering matters: a blocked preflight must not leave a sessionless account behind.
 */
function keeperPreflight() {
  const keeper = S.keeper;
  if (!keeper?.configured) {
    return {
      ok: false,
      code: 'KEEPER_NOT_CONFIGURED',
      message: 'Session keeper chưa được cấu hình trên gateway này.',
      fix: ['npm run keeper:init', 'npm run keeper:armed'],
    };
  }
  // A 401 from the keeper proves the process is UP: restarting it (what the unreachable branch used
  // to advise) cannot fix a mismatched shared token and loops forever (review R28-A).
  if (keeper.authOk === false || keeper.error?.code === 'KEEPER_UNAUTHORIZED') {
    return {
      ok: false,
      code: 'KEEPER_UNAUTHORIZED',
      message: 'Keeper đang chạy nhưng từ chối shared token (token lệch giữa gateway và keeper).',
      fix: [
        'npm run keeper:init -- --force',
        'restart CẢ gateway và keeper (cả hai đọc keeper.token)',
      ],
    };
  }
  if (!keeper.reachable) {
    return {
      ok: false,
      code: 'KEEPER_UNREACHABLE',
      message: 'Sidecar keeper không chạy (hoặc không phản hồi ở 127.0.0.1:18993).',
      fix: ['npm run keeper:armed'],
    };
  }
  const status = keeper.status ?? null;
  if (!status?.chromeAvailable) {
    return {
      ok: false,
      code: 'KEEPER_CHROME_NOT_FOUND',
      message: 'Keeper không tìm thấy Chrome/Edge/Brave trên máy này.',
      fix: ['$env:QUICK_KEEPER_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe"'],
    };
  }
  if (status?.profileLocked) {
    return {
      ok: false,
      code: 'KEEPER_PROFILE_LOCKED',
      message: 'Profile Chrome của keeper đang bị một cửa sổ Chrome khác giữ lock.',
      fix: ['Đóng cửa sổ Chrome dùng profile đó', 'hoặc đặt QUICK_KEEPER_PROFILE sang thư mục khác rồi restart keeper'],
    };
  }
  if (!status?.armed) {
    return {
      ok: false,
      code: 'KEEPER_NOT_ARMED',
      message: 'Keeper đang chạy nhưng chưa được “arm” nên không được mở Chrome.',
      fix: [
        'Bấm “Arm for 15 minutes” bên dưới (không cần restart keeper)',
        'hoặc chạy npm run keeper:armed (tự arm 15 phút, cross-shell)',
      ],
      canArm: status?.runtimeArmAllowed !== false,
    };
  }
  if (status?.busy) {
    return {
      ok: false,
      code: 'KEEPER_BUSY',
      message: `Keeper đang bận (${status.activeMode ?? 'unknown'} · ${status.activeAccountId ?? '—'}).`,
      fix: ['Đợi cửa sổ Chrome hiện tại xong, hoặc bấm Cancel trong panel Settings.'],
    };
  }
  return { ok: true };
}

/** Arm the sidecar for one interactive sign-in (bounded + expiring, review R11-B). */
async function armKeeper(ttlMs = 15 * 60 * 1000) {
  try {
    // The arm response carries the authoritative keeper status: assign it synchronously, because
    // `refresh()` is async and any code reading `S.keeper` on the next line would still see the old
    // (unarmed) snapshot — that produced a phantom "not armed" right after a successful arm.
    // `keeperSeq` guards against a slow, older fetch resolving afterwards and clobbering this with
    // `armed:false` (review R22-A1).
    const out = await api('/admin/api/keeper/arm', { method: 'POST', data: { ttlMs } });
    // Advance the high-water mark PAST every seq already minted, so a fetch that started before the
    // arm can never overwrite `armed:true` when it finally resolves (review R23-A).
    keeperFetchedAt += 1;
    if (S.keeper) S.keeper = { ...S.keeper, status: { ...(S.keeper.status ?? {}), ...out } };
    toast(`Keeper đã arm đến ${date(out.armedUntil)} — mở Chrome được trong 15 phút.`, 'teal');
    refresh().catch(() => {});
    return true;
  } catch (err) {
    toast(`${keeperErrText(err)}`, 'rose');
    return false;
  }
}

/**
 * Monotonic counter for keeper snapshots. A slow fetch that started BEFORE an arm must not overwrite
 * the armed state when it finally resolves (review R22-A1).
 */
/**
 * Monotonic high-water mark for keeper snapshots. Invariants (review R23-A):
 *  - a fetch mints its seq at request START (`++keeperFetchedAt`), so an older request always has a
 *    smaller seq;
 *  - `armKeeper()` advances the mark past every minted seq before writing the authoritative status,
 *    so a pre-arm fetch cannot win afterwards;
 *  - it is never reset for the lifetime of the page (a reset would let a pre-close fetch collide with
 *    a post-reopen one).
 */
let keeperFetchedAt = 0;

/** Apply a keeper panel snapshot unless a newer authoritative one already landed. */
function applyKeeperPanel(panel, { seq = null } = {}) {
  if (!panel) return;
  if (seq !== null && seq < keeperFetchedAt) return;
  if (seq !== null) keeperFetchedAt = Math.max(keeperFetchedAt, seq);
  S.keeper = panel;
}

/** Read the keeper fresh at click time: `S.keeper` can be up to 5s stale (heartbeat). */
async function freshenKeeper() {
  const seq = ++keeperFetchedAt;
  try {
    const panel = await optionalAdmin('/admin/api/keeper');
    applyKeeperPanel(panel, { seq });
  } catch {
    /* keep the cached snapshot; the preflight will report unreachable */
  }
  return S.keeper;
}

/** Blocked preflight: explain exactly what to run, and offer the runtime arm. */
function keeperBlockedDialog(preflight, { onRetry = null } = {}) {
  const handle = openDialog({
    title: 'Chưa thể mở Chrome',
    description: preflight.message,
    confirmLabel: 'Close',
    // Own element: rendering this must never replace the Add-account form the operator is filling
    // (that destroyed their input and made the flow a dead end).
    dialogId: 'keeper-blocked-dialog',
    content: [
      el('section', { class: 'form-stack' },
        notice(preflight.message, 'amber'),
        el('div', { class: 'form-stack' },
          el('div', { class: 'drawer-section-title' }, 'How to fix'),
          el('ul', { class: 'help' }, (preflight.fix ?? []).map((line) => el('li', {}, mono(line))))),
        el('div', { class: 'row' },
          preflight.canArm
            ? btn('Arm for 15 minutes', async () => {
              const ok = await armKeeper();
              if (!ok) {
                // Surface the arm failure inline instead of silently closing (review R22-A3).
                handle.dialog.replaceChildren(
                  el('h2', {}, 'Arm failed'),
                  notice('Không arm được keeper — xem thông báo toast rồi thử lại.', 'rose'),
                  el('div', { class: 'dialog-actions' }, btn('Close', () => handle.close(), { class: 'compact' })));
                return;
              }
              // Close BEFORE resuming: a resumed run can open this same dialog again for a different
              // blocker, and `showModal()` on an already-open <dialog> throws InvalidStateError
              // (review R22-A2).
              handle.close();
              if (onRetry) await onRetry();
            }, { class: 'compact primary' })
            : false,
          btn('Check again', async () => {
            await freshenKeeper();
            const again = keeperPreflight();
            handle.close();
            if (again.ok && onRetry) await onRetry();
            else if (!again.ok) keeperBlockedDialog(again, { onRetry });
          }, { class: 'compact quiet' })),
        el('p', { class: 'help' },
          'Keeper chỉ nói chuyện với 127.0.0.1, cần token riêng và profile Chrome tách biệt; '
          + 'đăng nhập/MFA luôn do bạn làm trong cửa sổ Chrome.')),
    ],
    onConfirm: async () => {},
  });
  return handle;
}

/**
 * Waiting panel: polls the keeper, scoped to THIS account, until the session lands.
 * Review R11-C: never treat the IdP page as a failure during an interactive sign-in, and never
 * spin forever if the sidecar restarts or drops back to idle.
 */
function keeperWaitForSession({ accountId, mode = UI_KEEPER_LOGIN_MODE, label = '' }) {
  const status = el('div', { class: 'form-stack' });
  const startedAt = Date.now();
  // Which run owns the browser right now — used by the close handler so a stale dialog event from a
  // different dialog can never cancel this one.
  S.keeperRunAccountId = accountId;
  // Review R36: `seed` is now the DEFAULT interactive path, and it is strictly slower than the old
  // default — the operator signs in, closes the window, and only then does the keeper harvest. Giving
  // it the old 3-minute "automation" budget would time the dialog out mid-MFA and tell the operator to
  // press Retry while a perfectly good sign-in was still in progress. Every interactive mode gets the
  // same generous budget; only the headless harvest keeps the short one.
  const interactive = mode === 'login' || mode === 'seed' || mode === 'cdp-clean';
  const budgetMs = interactive ? 10 * 60_000 : 3 * 60_000;
  let timer = null;
  let settled = false;
  let refreshing = false;

  const stopPolling = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const paint = (rows, noticeLine = null) => {
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    status.replaceChildren(
      el('div', { class: 'row' },
        badge(keeperStateLabel(S.keeper?.status?.state), keeperTone(S.keeper?.status?.state), true),
        el('span', { class: 'muted small' }, `${label || accountId} · ${seconds}s`)),
      noticeLine ? notice(noticeLine.text, noticeLine.kind ?? '') : false,
      // Review R36: every interactive mode opens a real Chrome window on this machine, and `seed` (the
      // new default) REQUIRES the operator to close it when finished — so the instruction cannot stay
      // gated on `mode === 'login'`, which is no longer the path anyone takes.
      interactive && !settled
        ? el('p', { class: 'help' },
          mode === 'seed'
            ? 'Chrome vừa mở trên máy này (cửa sổ riêng của keeper) — chuyển sang cửa sổ đó để đăng nhập. '
              + 'Đăng nhập xong thì ĐÓNG cửa sổ Chrome: keeper sẽ tự mở lại profile để lấy phiên (~10 giây).'
            : 'Chrome vừa mở trên máy này (cửa sổ riêng của keeper) — nếu không thấy, hãy chuyển sang cửa sổ Chrome đó. '
              + 'Đừng đóng Chrome khi đã đăng nhập xong: keeper cần ~10 giây để lưu phiên.')
        : false,
      el('dl', { class: 'definition' }, rows.map(([key, value]) => [el('dt', {}, key), el('dd', {}, value)])),
      settled ? false : el('div', { class: 'row' }, cancelRunButton));
  };

  S.keeperRunVisible = true;
  const handle = openDialog({
    title: interactive ? 'Đăng nhập AWS Quick qua Chrome' : 'Refresh phiên qua Chrome',
    description: mode === 'seed'
      ? 'Keeper đang mở một cửa sổ Chrome SẠCH (không cổng debug). Đăng nhập + MFA trong cửa sổ đó, '
        + 'rồi ĐÓNG cửa sổ khi xong: keeper sẽ tự mở lại profile để lấy cookie + wsUrl.'
      : 'Keeper đang điều khiển một cửa sổ Chrome riêng. Đăng nhập + MFA trong cửa sổ đó; '
        + 'keeper tự bắt cookie + wsUrl và import vào vault khi xong.',
    confirmLabel: 'Giữ chạy ngầm',
    content: [status],
    // "Close" deliberately means "hide the panel, keep the run": the keeper keeps waiting and the
    // banner/badge reports progress. Killing the browser is a separate, explicit action.
    onConfirm: async () => {},
    dialogId: 'keeper-dialog',
    // Only a GENUINE close of this run reaches here (openDialog filters stale queued events).
    onClose: () => {
      stopPolling();
      S.keeperRunVisible = false;
      render();
    },
  });

  const dialog = handle.dialog;
  const isCurrent = handle.isCurrent;
  const cancelKeeper = async () => {
    try {
      await api('/admin/api/keeper/cancel', { method: 'POST', data: {} });
    } catch {
      /* keeper may already be idle */
    }
  };
  // Explicit, unambiguous cancel: the only thing that actually kills the browser.
  const cancelRunButton = btn('Cancel and close Chrome', async () => {
    settled = true;
    S.keeperRunAccountId = null;
    stopPolling();
    await cancelKeeper();
    toast('Đã huỷ lượt đăng nhập và tắt Chrome.', 'amber');
    await refresh();
    dialog?.close();
  }, { class: 'compact danger' });

  // Dismissing the modal must release the browser: otherwise `busy` stays set and the next click
  // answers 409 KEEPER_BUSY while a hidden Chrome keeps the profile lock (review R11-D).
  // Guard: only a close of THIS run (same account, still unsettled) may cancel the browser.


  // Esc / backdrop behave exactly like Close: hide the panel, keep the run. No blocking
  // `window.confirm()` (it stalls timers/focus while the operator is switching to Chrome), and no
  // accidental teardown of a session the human is about to authenticate in (review R16-A).
  dialog?.addEventListener('cancel', (event) => {
    event.preventDefault();
    dialog.close();
  });

  // Review R17-3: `pagehide` ALSO fires on F5/reload, so cancelling there killed an active Chrome
  // session whenever the operator refreshed the admin page. The run now survives a reload: the
  // keeper keeps waiting (its own 5-minute login timeout bounds it) and the ambient banner
  // re-attaches after load. Killing Chrome is only ever the explicit button.
  const onPageHide = () => {
    S.keeperRunVisible = false;
    stopPolling();
  };
  window.addEventListener('pagehide', onPageHide, { once: true });

  const fail = async ({ message, kind = 'rose', retry = null }) => {
    if (settled) return;
    settled = true;
    S.keeperRunAccountId = null;
    stopPolling();
    paint([
      ['Kết quả', 'Chưa lấy được phiên'],
      ['Lý do', S.keeper?.status?.lastError?.code ?? '—'],
      ['Chi tiết', S.keeper?.status?.lastError?.reason ?? message],
    ], { text: message, kind });
    const code = S.keeper?.status?.lastError?.code ?? '';
    status.append(noticeLine ? '' : '');
    if (code === 'KEEPER_WRONG_AWS_ACCOUNT') {
      status.append(el('p', { class: 'help' },
        'Chrome vẫn đang đăng nhập AWS account khác (profile Chrome nhớ phiên SSO). '
        + 'Bấm "Xoá profile Chrome" trong drawer của account này rồi đăng nhập lại bằng đúng account.'));
    }
    if (code === 'AWS_ACCOUNT_ALREADY_BOUND') {
      // Review R22-D: the session is fine, it just belongs to an account that already exists —
      // point the operator at it instead of leaving a bare error code.
      status.append(el('p', { class: 'help' },
        'Phiên này thuộc về một AWS account đã có trong danh sách. Mở account đó để dùng, '
        + 'hoặc xoá nó nếu muốn thay bằng account mới.'));
    }
    status.append(el('div', { class: 'row' },
      retry ? btn('Retry', retry, { class: 'compact primary' }) : false,
      btn('Close', () => dialog?.close(), { class: 'compact quiet' })));
    // Only the drawer slot needs to know; the full dashboard refresh happens on success or when the
    // operator closes the dialog (review R12-4: 7 endpoints per poll tick is wasteful).
    await refreshDrawerSession(accountId);
  };

  const succeed = async () => {
    if (settled) return;
    settled = true;
    S.keeperRunAccountId = null;
    stopPolling();
    toast(`Đã lấy phiên cho ${label || accountId} — account đã chuyển sang live.`, 'teal');
    // If the keeper profile was signed into another AWS account, say it out loud (non-secret ids).
    const stored = await optionalAdmin(`/admin/api/sessions`).catch(() => null);
    const entry = (stored?.sessions ?? []).find((row) => row.accountId === accountId);
    if (entry?.upstreamAccountId) {
      toast(`Phiên thuộc AWS account ${entry.upstreamAccountId}.`, 'teal');
    }
    await refresh();
    await refreshDrawerSession(accountId);
    dialog?.close();
    const account = (S.accounts ?? []).find((a) => a.accountId === accountId);
    if (account) openAccountDetails(account);
  };

  // Review R12-3: a late poll must never touch the UI after the dialog is gone.
  const alive = () => Boolean(dialog) && dialog.open === true;

  const poll = async () => {
    if (settled || refreshing || !alive() || !isCurrent()) return;
    refreshing = true;
    try {
      const seq = ++keeperFetchedAt;
      const panel = await api('/admin/api/keeper', { signal: handle.signal }).catch(() => null);
      applyKeeperPanel(panel, { seq });
      const live = S.keeper?.status?.state === 'live' && S.keeper?.status?.lastSession?.accountId === accountId;
      // Review R31: `st` must be read BEFORE the paint/URL checks below — it used to be declared
      // after them, so `st.pageUrl` threw a TDZ ReferenceError that was swallowed by the catch and
      // the "signed in, saving" message never appeared.
      const st = S.keeper?.status ?? {};
      paint([
        ['Keeper', S.keeper?.reachable ? keeperStateLabel(st.state) : 'unreachable'],
        ['Account', label || accountId],
        ['Mode', mode === 'seed' ? 'seed (Chrome sạch, không CDP)' : mode],
        ['Last error', st.lastError
          ? `${st.lastError.code}${st.lastError.reason ? ` · ${st.lastError.reason}` : ''}`
          : '—'],
      ], interactive
        ? { text: 'Đang chờ bạn đăng nhập trong cửa sổ Chrome (kể cả trang AWS Signin/MFA).', kind: '' }
        : { text: 'Đang refresh headless — không cần làm gì.', kind: '' });

      // Review R22-D3: once the keeper reports the page is back on quick.aws.com the human is done.
      // Review R36: the advice is the OPPOSITE for `seed` — there is no debug socket, so the keeper
      // cannot read the cookies while the window is open. The operator must CLOSE it to trigger the
      // harvest. Telling a `seed` operator "don't close Chrome" is exactly backwards and would leave
      // them waiting on a window that never finishes.
      const pageOrigin = (() => {
        try { return new URL(String(st.pageUrl ?? '')).origin; } catch { return ''; }
      })();
      if (interactive && pageOrigin === 'https://quick.aws.com') {
        paint([
          ['Keeper', keeperStateLabel(st.state)],
          ['Account', label || accountId],
          ['Mode', mode],
          ['Last error', '—'],
        ], {
          text: mode === 'seed'
            ? 'Đã đăng nhập xong — ĐÓNG cửa sổ Chrome ngay bây giờ để keeper lấy phiên.'
            : 'Đã đăng nhập — đang lưu phiên, ĐỪNG đóng Chrome (~10 giây).',
          kind: 'teal',
        });
      }

      if (!alive() || !isCurrent()) return;
      if (live) {
        await succeed();
        return;
      }
      if (!S.keeper?.reachable) {
        await fail({ message: 'Keeper mất kết nối giữa chừng — kiểm tra sidecar rồi bấm Retry.' });
        return;
      }
      // Review R34 (QuickPro): Chrome exited but the profile is still locked — a background app or an
      // AV scan holds `lockfile`. Firing the harvest now would fail with KEEPER_PROFILE_LOCKED and look
      // like a sign-in problem. Say what to do instead, and offer Retry (the sign-in is not lost).
      if (mode === 'seed' && st.lastError?.code === 'KEEPER_PROFILE_STILL_LOCKED') {
        await fail({
          message: 'Chrome đã đóng nhưng profile vẫn bị khoá (ứng dụng nền hoặc antivirus đang giữ). '
            + 'Đóng hết cửa sổ Chrome rồi bấm Retry — bạn KHÔNG phải đăng nhập lại.',
          retry: async () => {
            try {
              await api('/admin/api/keeper/refresh', { method: 'POST', data: { accountId, mode } });
              settled = false;
              startPolling();
            } catch (err) {
              toast(`${keeperErrText(err)}`, 'rose');
            }
          },
        });
        return;
      }

      // Neon R31: a `seed` run ends with `KEEPER_SEED_READY` (the operator closed the clean Chrome).
      // That is expected, not a failure — immediately start the harvest run on the same profile.
      // R34: a seed TIMEOUT now also reports `seedReady` when a harvest is still worth attempting
      // (the operator left the window open after signing in), so both cases share this branch.
      if (mode === 'seed' && st.lastError?.code === 'KEEPER_SEED_READY') {
        if (settled || !alive() || !isCurrent()) return;
        paint([
          ['Keeper', keeperStateLabel(st.state)],
          ['Account', label || accountId],
          ['Mode', 'harvest (đang lấy cookie + wsUrl)'],
          ['Last error', '—'],
        ], { text: 'Đã đóng cửa sổ đăng nhập — đang mở lại profile để lấy phiên (~10 giây).', kind: 'teal' });
        try {
          await api('/admin/api/keeper/refresh', { method: 'POST', data: { accountId, mode: 'refresh' } });
        } catch (err) {
          await fail({ message: `${keeperErrText(err)}` });
          return;
        }
        mode = 'refresh';
        return;
      }
      if (!st.busy) {
        // The keeper only reports `live` after a successful import, so "not busy" plus anything
        // other than live/waiting means the run ended without a session.
        if (st.state === 'needs_login') {
          await fail({
            message: 'AWS Signin đã hết hạn với một lượt refresh ngầm (hoặc profile đang đăng nhập IdP khác). '
              + 'Bấm Re-authenticate để mở cửa sổ Chrome và đăng nhập lại — MFA vẫn do bạn làm.',
            retry: async () => {
              // Review R33 / Neon: a Retry must INHERIT the mode of the run it is retrying. The old
              // hardcoded `'login'` silently downgraded a clean-Chrome (seed) run to a CDP-driven one,
              // which is exactly the state the IdP refuses — the operator pressed Retry and got the
              // "browser may not be secure" screen again with no visible reason.
              const ok = await (async () => {
                try {
                  await api('/admin/api/keeper/refresh', { method: 'POST', data: { accountId, mode } });
                  return true;
                } catch (err) {
                  toast(`${keeperErrText(err)}`, 'rose');
                  return false;
                }
              })();
              if (ok) {
                settled = false;
                startPolling();
              }
            },
          });
          return;
        }
        if (st.state === 'stale' || st.state === 'unconfigured') {
          const errCode = st.lastError?.code ?? '';
          const reason = st.lastError?.reason ?? '';
          // Review R12-2: `stale` covers four very different endings — say which one happened
          // instead of one generic message (and Retry always bypasses backoff on the sidecar).
          const message = errCode === 'KEEPER_NOT_ARMED'
            ? 'Cửa sổ arm 15 phút đã hết hạn nên keeper không được mở Chrome nữa. Bấm Arm for 15 minutes rồi Retry.'
            : errCode === 'KEEPER_CANCEL_INCOMPLETE'
              ? 'Đã yêu cầu huỷ nhưng Chrome chưa thoát — đóng cửa sổ Chrome của keeper rồi Retry.'
              : errCode === 'KEEPER_CANCELLED'
            ? 'Lượt này đã bị huỷ nên chưa có phiên. Bấm Retry để mở lại cửa sổ Chrome.'
            : (reason === 'LOGIN_TIMEOUT' || errCode === 'KEEPER_LOGIN_TIMEOUT')
              ? 'Hết thời gian chờ đăng nhập (5 phút). Bấm Retry để mở lại cửa sổ Chrome.'
              : errCode === 'KEEPER_PROFILE_LOCKED'
                ? 'Profile Chrome đang bị cửa sổ khác giữ lock — đóng cửa sổ đó rồi bấm Retry.'
                : errCode === 'KEEPER_BACKOFF' || st.nextAttemptAt
                  ? 'Keeper đang trong thời gian chờ sau lỗi trước đó. Bấm Retry (bỏ qua backoff) hoặc đợi.'
                  : 'Keeper kết thúc mà chưa lấy được phiên (xem Last error ở trên).';
          await fail({
            message,
            retry: async () => {
              try {
                await api('/admin/api/keeper/refresh', { method: 'POST', data: { accountId, mode } });
                settled = false;
                startPolling();
              } catch (err) {
                toast(`${keeperErrText(err)}`, 'rose');
              }
            },
          });
          return;
        }
        if (Date.now() - startedAt > budgetMs) {
          await fail({
            message: `Quá ${Math.round(budgetMs / 60_000)} phút chưa xong — bấm Retry hoặc Cancel.`,
            retry: async () => {
              settled = false;
              startPolling();
            },
          });
        }
      }
    } finally {
      refreshing = false;
    }
  };

  const startPolling = () => {
    stopPolling();
    // Chained setTimeout: a slow response can never stack up behind the next tick (review R12-4).
    const tickFn = () => {
      if (settled || !alive()) return;
      poll()
        .catch(() => {})
        .finally(() => {
          if (settled || !alive()) return;
          timer = setTimeout(tickFn, 3000);
        });
    };
    timer = setTimeout(tickFn, 0);
  };

  paint([['Keeper', keeperStateLabel(S.keeper?.status?.state)], ['Account', label || accountId]], {
    text: 'Đang mở Chrome…',
    kind: '',
  });
  startPolling();
}

/** Re-run the drawer's session section in place (render() does not rebuild an open drawer). */
async function refreshDrawerSession(accountId) {
  const slot = document.getElementById(`session-status-${accountId}`);
  if (!slot || S.drawerAccountId !== accountId) return;
  await loadSessionStatus(accountId, slot);
}

/** Button helper: refresh through the keeper, then re-read the drawer slot it came from. */
async function requestKeeperRefresh(accountId, mode = 'refresh') {
  // Double-click / double-attach protection: openDialog bumps the generation, but we must not even
  // fire the HTTP call twice (the second would answer KEEPER_BUSY and look like an error).
  if (S.keeperRunAccountId === accountId && S.keeper?.status?.busy) {
    keeperWaitForSession({ accountId, mode, label: (S.accounts ?? []).find((a) => a.accountId === accountId)?.label });
    return true;
  }
  const preflight = keeperPreflight();
  if (!preflight.ok) {
    keeperBlockedDialog(preflight);
    return false;
  }
  try {
    await api('/admin/api/keeper/refresh', { method: 'POST', data: { accountId, mode } });
    keeperWaitForSession({ accountId, mode });
    return true;
  } catch (err) {
    toast(`${keeperErrText(err)}`, 'rose');
    return false;
  }
}

/**
 * Review R33 / Neon: the interactive UI only ever opens a "clean" Chrome (`seed`).
 *
 * R31 fixed the account drawer but left three hardcoded `mode: 'login'` call sites — the Add-account
 * flow, its waiter, and the Retry inside the waiter. The Add-account flow is the FIRST thing a new
 * operator uses, so the idP block reappeared exactly where it hurts most. Root cause was an
 * incomplete fix (one entry point patched, the rest not grepped), not a missing feature.
 *
 * Guard rail: this constant is the only place the UI's mode string may appear. A test
 * (`test/unit/admin-keeper-mode.test.mjs`) fails the build if `app.js` hardcodes a keeper mode again.
 */
// Review R36 (corrected root cause): the earlier R35 conclusion — "a driven Chrome WITHOUT the
// anti-telemetry flags signs in to Google, so CDP is fine and `cdp-clean` is the primary path" — was
// wrong. The run it was based on reused a profile that ALREADY held Google auth cookies from an
// earlier `seed` sign-in, so Google never performed an authentication: it only consented. Dumped from
// the Chrome `Cookies` DB on this machine: a FRESH profile + `cdp-clean` is refused, while a fresh
// profile + `seed` passes. n=1 with a confounder, exactly the mistake we must not repeat.
//
// So the default for every interactive entry point is `seed`: the operator signs in on a browser that
// looks hand-launched (no debug socket), then closes the window and the keeper harvests in a separate
// run, by which point the IdP is no longer in the loop.
const UI_KEEPER_LOGIN_MODE = 'seed';
// Kept for a profile that ALREADY has a Google session (re-auth of a live account does not round-trip
// Google's challenge), and for non-Google IdPs that accept a driven browser. The keeper refuses it on
// a profile without Google auth cookies (`KEEPER_CDP_NEEDS_GOOGLE_SESSION`), so it cannot be used to
// sign in fresh again — that is what made this bug come back twice.
const UI_KEEPER_CDP_MODE = 'cdp-clean';

/**
 * Start an interactive sign-in through the keeper. One wrapper for every entry point so no button can
 * pick its own Chrome flavour (reviews R33/R35 — the repeated bug was always "a call site that was not
 * updated").
 *
 * @param {string} accountId
 * @param {'seed'|'cdp-clean'} [mode] omitted ⇒ the primary path (`seed`, clean Chrome)
 */
async function requestKeeperSignIn(accountId, mode = UI_KEEPER_LOGIN_MODE) {
  const label = (S.accounts ?? []).find((a) => a.accountId === accountId)?.label;
  if (S.keeperRunAccountId === accountId && S.keeper?.status?.busy) {
    keeperWaitForSession({ accountId, mode, label });
    return true;
  }
  const preflight = keeperPreflight();
  if (!preflight.ok) {
    keeperBlockedDialog(preflight, { onRetry: () => requestKeeperSignIn(accountId, mode) });
    return false;
  }
  try {
    await api('/admin/api/keeper/refresh', { method: 'POST', data: { accountId, mode } });
    keeperWaitForSession({ accountId, mode, label });
    return true;
  } catch (err) {
    toast(`${keeperErrText(err)}`, 'rose');
    return false;
  }
}

/**
 * Primary path: clean Chrome with no debug socket (review R36). Two phases — the operator signs in and
 * closes the window, then the keeper harvests on the same profile. This is the only shape Google
 * accepts for a FRESH sign-in.
 */
function requestKeeperSignInPrimary(accountId) {
  return requestKeeperSignIn(accountId, UI_KEEPER_LOGIN_MODE);
}

/**
 * Faster single-phase path for a profile that ALREADY holds a Google session (re-auth of a live
 * account) or for a non-Google IdP. The keeper refuses it when the profile has no Google auth cookies,
 * because a driven browser cannot pass Google's fresh-sign-in challenge (review R36).
 */
function requestKeeperCdp(accountId) {
  return requestKeeperSignIn(accountId, UI_KEEPER_CDP_MODE);
}
/**
 * Ambient reminder that a Chrome run is alive behind a closed panel (review R16-A): without it the
 * operator loses sight of an open browser holding the keeper lock.
 */
/**
 * Ambient reminder that a Chrome run is alive behind a closed panel (review R16-A): without it the
 * operator loses sight of an open browser holding the keeper lock.
 */
function keeperRunBanner() {
  const status = S.keeper?.status;
  if (!status?.busy) return null;
  const accountId = S.keeperRunAccountId ?? status.activeAccountId;
  const label = (S.accounts ?? []).find((a) => a.accountId === accountId)?.label ?? accountId ?? '—';
  return el('div', { class: 'notice amber', id: 'keeper-run-banner', role: 'status' },
    el('strong', {}, keeperStateLabel(status.state)),
    ` · ${label} · ${status.activeMode ?? 'run'}`,
    el('span', { class: 'row', style: 'margin-left:auto;gap:8px;display:inline-flex' },
      btn('View status', () => {
        // Re-attach only: never start a second run (that would 409 KEEPER_BUSY).
        // Review R38 (P1-1): `?? 'login'` was a second home for the interactive-mode decision, and it
        // was the DANGEROUS value: when the keeper reported no `activeMode` this re-attached the waiter
        // with mode `login`, which the gateway refuses with 403 KEEPER_CDP_LOGIN_DISABLED (§23.1).
        // Fall back to the same constant every other entry point uses.
        if (accountId) keeperWaitForSession({ accountId, mode: status.activeMode ?? UI_KEEPER_LOGIN_MODE, label });
      }, { class: 'compact quiet' }),
      btn('Cancel run', async () => {
        try {
          await api('/admin/api/keeper/cancel', { method: 'POST', data: {} });
          toast('Đã huỷ lượt keeper và tắt Chrome.', 'amber');
        } catch (err) { toast(`${keeperErrText(err)}`, 'rose'); }
        S.keeperRunAccountId = null;
        S.keeperRunVisible = false;
        await refresh();
      }, { class: 'compact danger' })));
}

function keeperPanel() {
  const keeper = S.keeper;
  const status = keeper?.status ?? null;
  const rows = [
    ['Keeper token', keeper?.configured ? `configured (${keeper.tokenSource ?? 'file'})` : 'not configured — npm run keeper:init'],
    ['Sidecar', keeper?.reachable
      ? `reachable · ${keeperStateLabel(status?.state)}`
      : (keeper?.error?.message ?? 'not running — npm run keeper')],
    ['Chrome', status?.chromeAvailable ? `available (${status.chromeName})` : 'not found — set QUICK_KEEPER_CHROME'],
    ['Profile', status?.profileHint ? `${status.profileHint} · dedicated` : '—'],
    ['Armed', status?.armed
      ? (status.armedUntil ? `yes · until ${date(status.armedUntil)}` : 'yes (QUICK_KEEPER_ARMED=1)')
      : (status?.runtimeArmAllowed === false ? 'NO — and runtime arm is disabled on this host' : 'NO — arm for 15 minutes or set QUICK_KEEPER_ARMED=1')],
    ['Automation', keeper?.automation ?? 'off'],
    ['Busy', status?.busy ? `${status.activeMode ?? 'busy'} · ${status.activeAccountId ?? '—'}` : 'idle'],
    ['Last success', status?.lastSuccessAt ? date(status.lastSuccessAt) : '—'],
    ['Last error', status?.lastError ? `${status.lastError.code} · ${date(status.lastError.at)}` : '—'],
    ['Launches last hour', status
      ? `${status.launchesLastHour ?? 0} (auto ${status.autoLaunchesLastHour ?? 0} · interactive ${status.interactiveLaunchesLastHour ?? 0}${status.reservedInteractive ? ` · reserved ${status.reservedInteractive}` : ''})`
      : '—'],
    ['Launch limits', status?.limits
      ? `auto ${status.limits.autoPerHour}/h · interactive ${status.limits.interactivePerHour}/h · total ${status.limits.totalPerHour}/h`
      : '—'],
    ['Auto re-login', status?.autoRelogin
      ? `${status.autoRelogin.enabled ? 'enabled' : 'disabled'} · lead ${Math.round((status.autoRelogin.reauthLeadMs ?? 0) / 60_000)}m · cap ${status.autoRelogin.capPerDay ?? '—'}/account/day · Google-SSO profiles only`
        + (Object.keys(status.autoRelogin.blocked ?? {}).length
          ? ` · blocked: ${Object.entries(status.autoRelogin.blocked).map(([id, block]) => `${id}=${block.reason}`).join(', ')}`
          : '')
        + (Object.keys(status.autoRelogin.outcomes ?? {}).length
          ? ` · last: ${Object.entries(status.autoRelogin.outcomes).map(([id, o]) => `${id}=${o.outcome}${o.consecutiveFailures ? `(x${o.consecutiveFailures})` : ''}`).join(', ')}`
          : '')
      : '—'],
  ];
  return panel('Browser session automation', 'Sidecar riêng sở hữu Chrome (gateway không spawn process). Neon R10: reactive refresh, không "mỗi 5 phút".',
    el('div', { class: 'form-stack' },
      body(el('p', { class: 'help' },
        'Bật: ', mono('npm run keeper:init'), ' → ', mono('npm run keeper:armed'),
        ' → chọn mode "reactive" trong Gateway settings. Đăng nhập/MFA vẫn do bạn làm trong cửa sổ Chrome. '
        + 'Đóng panel KHÔNG tắt Chrome — dùng nút "Cancel run" ở trên nếu muốn huỷ.')),
      body(el('dl', { class: 'definition' }, rows.map(([key, value]) => [el('dt', {}, key), el('dd', {}, value)]))),
      keeper?.hint ? body(notice(keeper.hint, 'amber')) : false,
      body(el('div', { class: 'row' },
        badge(keeperStateLabel(status?.state), keeperTone(status?.state), true),
        keeper?.reachable && !status?.armed && status?.runtimeArmAllowed !== false
          ? btn('Arm for 15 minutes', () => armKeeper(), { class: 'compact primary' })
          : false,
        keeper?.reachable && status?.busy
          ? btn('Cancel run', async () => {
            try {
              await api('/admin/api/keeper/cancel', { method: 'POST', data: {} });
              toast('Đã huỷ lượt keeper hiện tại.');
              await refresh();
            } catch (err) { toast(`${keeperErrText(err)}`, 'rose'); }
          }, { class: 'compact danger' })
          : false,
        btn([icon('refresh'), 'Refresh status'], () => refresh(), { class: 'compact quiet' })))));
}

function settingsPage() {
  const settings = S.settings ?? {};
  const save = btn('Save settings', null, { class: 'compact primary', id: 'save-settings' });
  const numberField = (id, label, value, { min = 0, max = 2147483647, help } = {}) =>
    el('label', {}, label,
      el('input', { id, type: 'number', min: String(min), max: String(max), step: '1', value: String(value ?? '') }),
      help && el('span', { class: 'help' }, help));

  const form = el('form', {
    id: 'settings-form',
    class: 'form-stack',
    onSubmit: async (event) => {
      event.preventDefault();
      save.disabled = true;
      try {
        const out = await api('/admin/api/settings', {
          method: 'PATCH',
          data: {
            maxConcurrent: Number($('setting-maxConcurrent').value),
            timeoutMs: Number($('setting-timeoutMs').value),
            maxPromptBytes: Number($('setting-maxPromptBytes').value),
            defaultProxyUrl: $('setting-defaultProxyUrl').value.trim() || null,
            mcpEnabled: $('setting-mcpEnabled').checked,
            allowRemoteImages: $('setting-allowRemoteImages').checked,
            allowAutomaticRecovery: $('setting-allowAutomaticRecovery').checked,
            allowQuotaFailover: $('setting-allowQuotaFailover').checked,
            sessionAutomation: $('setting-sessionAutomation').value,
          },
        });
        S.settings = out.settings;
        toast('Settings saved.');
        render();
      } catch (err) {
        toast(`${err.code ?? 'SETTINGS'} · ${err.message}`);
      } finally {
        save.disabled = false;
      }
    },
  },
    el('fieldset', {},
      el('legend', {}, 'Request limits'),
      el('div', { class: 'form-grid' },
        numberField('setting-maxConcurrent', 'Max concurrent generations', settings.maxConcurrent, { min: 1, max: 64 }),
        numberField('setting-timeoutMs', 'Request timeout (ms)', settings.timeoutMs, { min: 1000, max: 600000 }),
        numberField('setting-maxPromptBytes', 'Max prompt bytes (0 = disabled)', settings.maxPromptBytes),
        el('label', {}, 'Default outbound proxy',
          el('input', { id: 'setting-defaultProxyUrl', type: 'text', value: settings.defaultProxyUrl ?? '', placeholder: 'http://host:8080' }),
          el('span', { class: 'help' }, 'Credentials in a proxy URL are redacted in every admin response.')))),
    el('fieldset', {},
      el('legend', {}, 'Feature switches'),
      el('div', { class: 'form-grid' },
        el('label', { class: 'check-label' }, el('input', { id: 'setting-mcpEnabled', type: 'checkbox', role: 'switch', checked: Boolean(settings.mcpEnabled) }), 'Enable POST /mcp'),
        el('label', { class: 'check-label' }, el('input', { id: 'setting-allowRemoteImages', type: 'checkbox', role: 'switch', checked: Boolean(settings.allowRemoteImages) }), 'Allow remote image URLs'),
        el('label', { class: 'check-label' }, el('input', { id: 'setting-allowAutomaticRecovery', type: 'checkbox', role: 'switch', checked: Boolean(settings.allowAutomaticRecovery) }), 'Automatic recovery & resumption'),
        el('label', { class: 'check-label' }, el('input', { id: 'setting-allowQuotaFailover', type: 'checkbox', role: 'switch', checked: Boolean(settings.allowQuotaFailover) }), 'Quota failover'))),
    el('fieldset', {},
      el('legend', {}, 'Browser session automation'),
      el('div', { class: 'form-grid' },
        el('label', {}, 'Automatic refresh',
          select('setting-sessionAutomation', [
            ['off', 'off — manual button only (safest)'],
            ['reactive', 'reactive — refresh after a turn reports a dead session'],
          ], settings.sessionAutomation ?? 'off', () => {}),
          el('span', { class: 'help' }, 'Cần sidecar: npm run keeper:init → npm run keeper:armed. Không có "mỗi 5 phút" vì WAF + quota (HANDOFF §12).')))),
    el('div', { class: 'row' }, el('span', { class: 'help' }, 'Unknown keys and continuation: true are rejected.'), save));

  const upstreamRows = [
    ['Upstream mode', S.transport?.mode === 'quick-live'
      ? 'live (AWS Quick WebSocket protocol)'
      : S.upstreamMode === 'live' ? 'live (protocol profile)' : 'synthetic (offline)'],
    ['Transport', S.transport?.transport ?? 'offline'],
    ['Protocol profile', S.protocolProfile?.configured
      ? `${S.protocolProfile.name} · ${S.protocolProfile.baseUrl}`
      : 'not found — run npm run phase0:emit-profile'],
    ['Stream framing', S.protocolProfile?.framing ?? '—'],
    ['Auth mode', S.protocolProfile?.authType ?? (S.providerLogin?.configured ? 'oauth' : 'none')],
    ['Provider sign-in', S.providerLogin?.configured
      ? `configured · ${S.providerLogin.authorizeHost ?? ''} · PKCE ${S.providerLogin.pkce ? 'on' : 'off'}`
      : `not configured (${(S.providerLogin?.missing ?? []).join(', ') || 'QUICK_OAUTH_*'})`],
    ['Browser session vault', S.browserSessions?.available
      ? 'available (AES-256-GCM, cookie never stored in clear text)'
      : 'unavailable — needs GATEWAY_DATA_DIR'],
  ];

  return [
    panel('Upstream', 'Where requests actually go. Switch to live by pointing QUICK_PROTOCOL_PROFILE at a captured profile.',
      body(el('dl', { class: 'definition' }, upstreamRows.map(([key, value]) => [el('dt', {}, key), el('dd', {}, value)])))),
    mcpPanel(),
    keeperPanel(),
    panel('Gateway settings', 'Applied to the next accepted request. Bounded values only.', body(form)),

    /**
     * The retired `#diagnostics` route lives here now (plan step 5). Same data, same single request —
     * it only stops being a separate destination in the topbar, because a 2am operator triages in
     * Requests and Accounts, and reaches counters last.
     */
    fold('settings-advanced', 'Advanced',
      el('div', { class: 'stack' },
        panel('Runtime facts', 'Read-only. These are the values the process actually started with.',
          body(el('dl', { class: 'definition' },
            [['Transport', `${transportLabel(S.transport?.mode ?? S.upstreamMode)} · ${S.transport?.transport ?? '—'}`],
              ['Protocol profile', S.protocolProfile?.configured ? S.protocolProfile.name : 'not configured'],
              ['Model attribution', S.transport?.modelAttribution ?? '—'],
              ['MCP endpoint', S.settings?.mcpEnabled === false ? 'Disabled' : gatewayMcpUrl()],
              ['Keeper', `${keeperStateLabel(S.keeper?.status?.state)} · ${S.keeper?.reachable ? 'reachable' : 'not running'}`]]
              .map(([key, value]) => [el('dt', {}, key), el('dd', { class: 'mono' }, String(value))])))),
        el('div', { class: 'row' },
          btn([icon('refresh'), 'Refresh diagnostics'], () => refreshDiagnostics(), {
            class: 'compact quiet', id: 'refresh-diagnostics', 'data-action': 'refresh-diagnostics',
          }),
          btn([icon('arrow'), 'Download JSON'], () => exportDiagnostics(), {
            class: 'compact quiet', id: 'export-diagnostics', 'data-action': 'export-diagnostics',
            title: 'Save the same snapshot as a .json file (no request; nothing leaves the browser)',
          }),
          el('span', { class: 'help' }, 'Attempt-level counters only — no prompts, responses or credentials are retained.')),
        el('div', { id: 'diagnostics-body' }, diagnosticsContent()))),
  ];
}

/**
 * MCP surface (Streamable HTTP + stdio bridge). Mirrors gemini-app2api: same endpoint, bearer auth,
 * copyable client config for both transports, and the live tool list from `buildMcpToolDefinitions()`.
 */
function mcpPanel() {
  const mcp = S.mcp;
  if (!mcp) {
    return panel('MCP server', null, body(el('p', { class: 'muted small' }, 'MCP status unavailable — refresh the page.')));
  }

  return panel('MCP server', 'POST /mcp (JSON-RPC) for Claude/Cursor, plus a stdio bridge for local clients.',
    el('div', { class: 'form-stack' },
      body(el('div', { class: 'overview-status', id: 'mcp-status' },
        badge(mcp.enabled ? 'Enabled' : 'Disabled', mcp.enabled ? 'teal' : 'amber'),
        el('span', { class: 'mono' }, mcp.endpoint),
        el('span', {}, mcp.protocol),
        el('span', {}, mcp.auth))),
      body(el('dl', { class: 'definition' },
        [['Protocol versions', (mcp.supportedProtocolVersions ?? []).join(', ') || '—'],
          ['Remote access', mcp.remoteRequiresHttps ? 'requires HTTPS outside loopback' : 'loopback allowed'],
          ['Tools', (mcp.tools ?? []).map((tool) => tool.name).join(', ') || '—']]
          .map(([key, value]) => [el('dt', {}, key), el('dd', { class: 'mono' }, String(value))]))),
      // The client config snippets live in Models → Client setup (plan §9.2 step 6). Settings shows the
      // live status and points there, so the same JSON cannot drift in two places.
      body(el('div', { class: 'row' },
        link('models', 'Client config →', { class: 'button compact quiet' }),
        el('span', { class: 'help' }, 'The MCP client JSON (HTTP and stdio) is on ', mono('Models'), '.')),
      ),
      body(mcp.tools?.length
        ? table(['Tool', 'Purpose'], mcp.tools.map((tool) => [
          el('span', { class: 'mono' }, tool.name),
          el('span', { class: 'muted small' }, tool.description ?? ''),
        ]), 'MCP tools')
        : empty('No tools registered'))));
}

/* ---------- Playground ---------- */

function playgroundPage() {
  const out = el('pre', { id: 'playground-output' }, S.playgroundResult || '—');
  const run = btn([icon('play'), 'Run'], null, { class: 'compact primary', id: 'playground-run' });
  const stop = btn([icon('stop'), 'Cancel'], () => S.playgroundController?.abort(), { class: 'compact', id: 'playground-cancel', disabled: true });

  const form = el('form', {
    class: 'form-stack',
    onSubmit: async (event) => {
      event.preventDefault();
      const prompt = $('playground-prompt').value;
      if (!prompt.trim()) { toast('Enter a prompt first.'); return; }
      S.playgroundController = new AbortController();
      run.disabled = true;
      stop.disabled = false;
      out.textContent = 'Running…';
      try {
        const res = await api('/admin/api/playground', {
          method: 'POST',
          data: { model: $('playground-model').value, prompt },
          signal: S.playgroundController.signal,
        });
        S.playgroundResult = res.text || '(empty response)';
        out.textContent = S.playgroundResult;
      } catch (err) {
        out.textContent = err.name === 'AbortError' ? 'Cancelled.' : `Error: ${err.message}`;
      } finally {
        S.playgroundController = null;
        run.disabled = false;
        stop.disabled = true;
      }
    },
  },
    el('div', { class: 'form-grid' },
      el('label', {}, 'Model',
        select('playground-model', MODELS.map((m) => [m, m]), 'quick-standard', () => {})),
      el('div', { class: 'row', style: 'align-items:flex-end;gap:8px' }, run, stop)),
    el('label', {}, 'Prompt',
      el('textarea', { id: 'playground-prompt', rows: '3', maxlength: '32000', placeholder: 'Enter a test prompt…' })),
    out);

  return [panel('Playground', 'One direct provider request. The UI caps input at 32,000 characters.', body(form))];
}

/* ---------- Diagnostics (now rendered inside Settings → fold "Advanced") ---------- */

/**
 * Counters, provider telemetry and the raw snapshot. It is a plain array of nodes because two callers
 * need it: the Settings fold on first paint, and refreshDiagnostics() to repaint just #diagnostics-body.
 */
function diagnosticsContent() {
  const diagnostics = S.diagnostics ?? {};
  const telemetry = S.telemetry ?? {};
  const models = Object.entries(telemetry.models ?? {});

  return [
    el('section', { class: 'pulse-grid', 'aria-label': 'Runtime counters' },
      el('article', { class: 'pulse-card' },
        el('div', { class: 'pulse-head' }, el('span', {}, 'In-flight')),
        el('div', { class: 'pulse-main' }, el('span', { class: 'pulse-value' }, String(diagnostics.globalInFlight ?? 0), el('small', {}, ` / ${S.settings?.maxConcurrent ?? '—'}`)))),
      el('article', { class: 'pulse-card' },
        el('div', { class: 'pulse-head' }, el('span', {}, 'Sticky sessions')),
        el('div', { class: 'pulse-main' }, el('span', { class: 'pulse-value' }, String(diagnostics.stickySessions ?? 0)))),
      el('article', { class: 'pulse-card' },
        el('div', { class: 'pulse-head' }, el('span', {}, 'Resumption cache')),
        el('div', { class: 'pulse-main' }, el('span', { class: 'pulse-value' }, String(diagnostics.resumption?.entries ?? 0), el('small', {}, ` · ${num(diagnostics.resumption?.bytes ?? 0)} B`)))),
      el('article', { class: 'pulse-card' },
        el('div', { class: 'pulse-head' }, el('span', {}, 'Pending cleanups')),
        el('div', { class: 'pulse-main' }, el('span', { class: 'pulse-value' }, String(diagnostics.pendingCleanups ?? 0))))),
    sessionFallbackPanel(diagnostics),
    panel('Provider attempts', 'Aggregate counters only. No prompt or response text is stored.',
      body(models.length
        ? table(['Model', 'Attempts', 'OK', 'Failed', 'Retries', 'Output bytes'], models.map(([modelId, row]) => [
            el('span', { class: 'mono' }, modelId),
            num(row.requests), num(row.successes), num(row.failures), num(row.retries), num(row.outputBytes),
          ]), 'Provider telemetry')
        : empty('No provider attempts yet', 'Counters are in-memory and reset when the gateway restarts.'))),
    panel('Raw snapshot', 'Uptime and runtime diagnostics.',
      body(el('pre', {}, JSON.stringify({ uptimeMs: telemetry.uptimeMs ?? null, models: telemetry.models ?? {}, runtime: diagnostics }, null, 2)))),
  ];
}

/**
 * HANDOFF B3 / §34.15 — the session-expiry fallback counter, on screen.
 *
 * `planRetry` counts every request where EVERY eligible account was inside the 15-minute session skew
 * and the pool therefore overruled the guard and used the longest-lived session instead (§34.14). Before
 * this panel that number lived only in `sessionFallbackStats` and could be read only from a test, so the
 * evidence for "is the skew wrong, or is the harvest schedule wrong?" never reached the operator.
 *
 * Two readings matter and this panel keeps them apart:
 *  - `events` is the FREQUENCY (0 after a healthy day, non-zero after a bad one);
 *  - `byAccount` is the CONCENTRATION. Every pick landing on one account means that account is being
 *    harvested last; picks spread over the pool means the harvest schedule is the problem (HANDOFF B4).
 * The session clock itself is NOT repeated here — Sessions owns that number (one source of truth).
 *
 * Everything is read defensively (`?? 0`, `?? {}`): the panel must render against an older gateway that
 * does not send `sessionFallback` yet, because the UI can be open across a restart.
 */
function sessionFallbackPanel(diagnostics) {
  const fallback = diagnostics.sessionFallback ?? {};
  const events = Number(fallback.events ?? 0);
  const skew = Number(fallback.skewMinutes ?? 0);
  const picks = Object.entries(fallback.byAccount ?? {}).sort((a, b) => b[1] - a[1]);
  const skewText = skew ? `${skew}-minute` : 'session';

  return panel('Session-expiry fallback', events === 0
    ? `No fallback since boot · guard: ${skew ? `${skew} min` : 'unchanged'}.`
    : `${num(events)} request${events === 1 ? '' : 's'} served by the longest-lived session — the whole pool was inside the ${skewText} skew.`,
  body(
    picks.length
      ? table(['Account', 'Fallback picks'], picks.map(([accountId, count]) => {
        const label = (S.accounts ?? []).find((acc) => acc.accountId === accountId)?.label;
        return [label ? el('span', {}, label, el('small', { class: 'muted' }, ` · ${accountId}`)) : mono(accountId), num(count)];
      }), 'Session-expiry fallback picks per account')
      : empty('No fallback needed', 'Every routed request found an account with more than the skew left on its session.'),
    el('p', { class: 'muted' }, events > 0
      ? 'Picks concentrated on one account mean that account is harvested last; picks spread across the pool mean the harvest schedule itself has to be spread out (HANDOFF B4).'
      : 'A non-zero counter here — not a log line — is what decides whether the skew or the harvest schedule changes.'),
  ));
}

/**
 * §31.1 item 9 — `export-diagnostics`. Neon's one real parity gap: after a failure the operator had to
 * copy the panel by hand, so the evidence usually died in a chat window.
 *
 * Frontend-only ON PURPOSE. The obvious implementation is `GET /admin/api/diagnostics/export`, but that
 * is `src/server.mjs` — frozen (§32.3) — and it would add a second shape of the same data to keep in
 * sync. This projects only what is ALREADY on screen (runtime facts, keeper status, counters, telemetry)
 * and downloads it with a Blob, so there is no request, no new endpoint and no new contract.
 *
 * What is deliberately NOT in the payload: accounts, keys, session cookies, wsUrl, prompts, responses.
 * The rule is the same one the Requests ring buffer follows — a diagnostic bundle that can leak a
 * credential is worse than no bundle. `keeper.lastError` is already redacted server-side (§18.3).
 */
/**
 * Belt-and-braces for the export: the payload is already an allow-list of hand-picked fields, but two
 * of them are DATA, not our own literals — `telemetry.models` is keyed by the model id the CLIENT sent
 * (a client may send anything), and `keeper.lastError.reason` is a projection of a browser session.
 * Reviews §33.8 asked for redaction rather than trust, so the final JSON *text* is scrubbed too: that
 * way a leak has to get past a regex, not just past my field selection.
 *
 * Patterns are shapes, never bare words: `token=` needs the `=` so a field called `timeoutMs` or
 * `stickySessions` is untouched.
 */
const DIAGNOSTIC_REDACTIONS = [
  [/((?<![\w-])(?:token|key|apikey|secret|password|passwd|cookie|csrf|mbtc|sessionid|session_id|authorization|code|signature)=)[^&\s"',}]+/gi, '$1***'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer ***'],
  [/\bsk-[A-Za-z0-9_-]{8,}/g, 'sk-***'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AKIA***'],
  [/(\/\/)[^/@\s]+@/g, '$1***@'],
];

function redactDiagnosticText(text) {
  return DIAGNOSTIC_REDACTIONS.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), text);
}

/** Counts only — the useful half of "what was on fire" with none of the content. */
function diagnosticCounts() {
  return {
    accounts: S.accounts?.length ?? null,
    keys: S.keys?.length ?? null,
    sessions: S.sessions?.sessions?.length ?? null,
    requests: S.requests?.size ?? S.requests?.entries?.length ?? null,
  };
}

function diagnosticsExport() {
  const telemetry = S.telemetry ?? {};
  return {
    schemaVersion: 1,
    redacted: true,
    exportedAt: new Date().toISOString(),
    timezoneOffsetMin: -new Date().getTimezoneOffset(),
    userAgent: navigator.userAgent,
    gateway: gatewayOrigin(),
    transport: {
      mode: S.transport?.mode ?? S.upstreamMode ?? null,
      transport: S.transport?.transport ?? null,
      modelAttribution: S.transport?.modelAttribution ?? null,
    },
    protocolProfile: S.protocolProfile?.configured ? S.protocolProfile.name : null,
    mcp: {
      enabled: S.mcp?.enabled ?? null,
      endpoint: gatewayMcpUrl(),
      protocol: S.mcp?.protocol ?? null,
      tools: (S.mcp?.tools ?? []).map((tool) => tool.name),
    },
    keeper: {
      state: S.keeper?.status?.state ?? null,
      reachable: S.keeper?.reachable ?? null,
      lastSuccessAt: S.keeper?.status?.lastSuccessAt ?? null,
      lastError: S.keeper?.status?.lastError ?? null,
    },
    settings: {
      maxConcurrent: S.settings?.maxConcurrent ?? null,
      sessionAutomation: S.settings?.sessionAutomation ?? null,
      mcpEnabled: S.settings?.mcpEnabled ?? null,
    },
    counts: diagnosticCounts(),
    uptimeMs: telemetry.uptimeMs ?? null,
    telemetry,
    /**
     * HANDOFF B3 — `sessionFallback` is the one diagnostics field keyed by `accountId`, and an accountId
     * resolves straight to an operator identity in the vault. A bundle like this gets pasted into a chat
     * window, so the export keeps the NUMBER (and how many accounts it touched) and drops the map — the
     * same allow-list rule the rest of this payload follows.
     */
    diagnostics: {
      ...(S.diagnostics ?? {}),
      sessionFallback: {
        events: S.diagnostics?.sessionFallback?.events ?? null,
        skewMinutes: S.diagnostics?.sessionFallback?.skewMinutes ?? null,
        accountsTouched: Object.keys(S.diagnostics?.sessionFallback?.byAccount ?? {}).length,
      },
    },
  };
}

function exportDiagnostics() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let text;
  try {
    text = redactDiagnosticText(JSON.stringify(diagnosticsExport(), null, 2));
  } catch (error) {
    // `S` is filled from JSON responses, so a cycle or a BigInt would be a bug elsewhere — but the
    // operator should not get a silent no-op on the one control whose job is "give me the evidence".
    toast('Diagnostics export failed: ' + (error?.message ?? 'unknown error'), 'rose');
    return;
  }
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = el('a', { href: url, download: `quick-app2api-diagnostics-${stamp}.json` });
  // A detached anchor is enough in Chrome, but Firefox needs it in the document to honour `download`.
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Revoking immediately can cancel the download in some builds; 10 s is long enough and still bounded.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/* ---------- Dialogs ---------- */

/**
 * Open the shared modal.
 *
 * Review R16-B: `dialog.close()` queues its `close` event, so a reused element can deliver a STALE
 * close to the *new* content (`if (dialog.open) dialog.close(); showModal();` reproduces exactly
 * that bug — the stale event fires on the next tick and hits the fresh listener). Three guards:
 *   1. a per-open `AbortController` drops every listener/report from a previous use;
 *   2. a generation token lets async work check `isCurrent()` before touching the DOM;
 *   3. every close listener ignores the event while `dialog.open === true` (a genuine close always
 *      leaves it false).
 *
 * @returns {{dialog: HTMLDialogElement, signal: AbortSignal, isCurrent: () => boolean, close: () => void}}
 */
function openDialog({ title, description = '', content = [], confirmLabel = 'Confirm', danger = false, onConfirm, dialogId = 'action-dialog', onClose = null }) {
  const dialog = $(dialogId);
  dialog._ac?.abort();
  const ac = new AbortController();
  dialog._ac = ac;
  const gen = (dialog._gen = (dialog._gen || 0) + 1);
  const isCurrent = () => dialog._gen === gen;

  const confirm = btn(confirmLabel, null, { class: `compact ${danger ? 'danger' : 'primary'}` });
  const cancel = btn('Cancel', () => dialog.close(), { class: 'compact' });
  const errorBox = el('p', { class: 'notice rose', hidden: true });

  confirm.addEventListener('click', async () => {
    confirm.disabled = true;
    errorBox.hidden = true;
    try {
      await onConfirm?.();
      if (isCurrent()) dialog.close();
    } catch (err) {
      if (!isCurrent()) return;
      errorBox.textContent = err.message;
      errorBox.hidden = false;
    } finally {
      confirm.disabled = false;
    }
  }, { signal: ac.signal });

  dialog.replaceChildren(
    el('h2', { id: dialogId === 'keeper-dialog' ? 'keeper-dialog-title' : 'dialog-title' }, title),
    el('p', { id: dialogId === 'keeper-dialog' ? 'keeper-dialog-description' : 'dialog-description' }, description),
    ...content,
    errorBox,
    el('div', { class: 'dialog-actions' }, cancel, confirm));

  if (dialog.open) dialog.close();
  // `showModal()` throws InvalidStateError if the element is still open after a queued close.
  if (!dialog.open) dialog.showModal();

  dialog.addEventListener('close', () => {
    // A queued close from the previous use arrives while the dialog is already open again.
    if (dialog.open || !isCurrent()) return;
    ac.abort();
    onClose?.();
  }, { signal: ac.signal });

  return { dialog, signal: ac.signal, isCurrent, close: () => { if (isCurrent()) dialog.close(); } };
}

async function startProviderLogin() {
  let started;
  try {
    started = await api('/admin/api/accounts/login/start', { method: 'POST', data: {} });
  } catch (err) {
    toast(`${err.code ?? 'OAUTH'} · ${err.message}`);
    return;
  }

  const popup = window.open(started.authorizeUrl, 'quick-provider-login', 'width=560,height=720');
  toast('Complete the sign-in in the opened window…');

  const deadline = Date.now() + (started.expiresInMs ?? 600000);
  const poll = async () => {
    if (Date.now() > deadline) { toast('Sign-in timed out.'); return; }
    try {
      const state = await api(`/admin/api/accounts/login/pending?state=${encodeURIComponent(started.state)}`);
      if (state.status === 'pending') { setTimeout(poll, 1200); return; }
      if (state.status === 'error') { toast(`${state.code}: ${state.message}`); return; }
      try { popup?.close(); } catch { /* cross-origin popup may already be closed */ }
      toast(`Account added: ${state.account.label}`);
      await refresh();
    } catch (err) {
      if (err.status === 404) { toast('Sign-in attempt expired.'); return; }
      setTimeout(poll, 2000);
    }
  };
  setTimeout(poll, 800);
}

/**
 * Add-account dialog. The point of this dialog is that a new AWS Quick account is useless without
 * its browser session, so the "how to get it" guide lives right here (two paths: one-paste cURL, or
 * cookie + WebSocket URL by hand). Creating with a cURL does account + session in one confirm.
 */
function addAccountGuide() {
  const step = (index, title, detail) => el('li', {},
    el('strong', {}, `${index}. ${title}`),
    detail ? el('span', { class: 'help' }, detail) : null);

  return el('section', { class: 'form-stack', id: 'add-account-guide' },
    notice('AWS Quick cần phiên trình duyệt (cookie + WebSocket URL). Không có phiên thì account tạo ra sẽ không chạy live.', 'amber'),
    el('div', { class: 'form-stack' },
      el('div', { class: 'drawer-section-title' }, 'Option 0 — automatic: session keeper (no copying)'),
      el('p', { class: 'help' },
        'Cần sidecar: ', mono('npm run keeper:init'), ' → ', mono('npm run keeper:armed'),
        '. Keeper mở Chrome profile riêng, bạn đăng nhập + MFA, keeper tự bắt cookie + wsUrl tươi rồi import. '
        + 'Nếu keeper chưa chạy, dùng Cách 1 hoặc 2 bên dưới.')),
    el('div', { class: 'form-stack' },
      el('div', { class: 'drawer-section-title' }, 'Option 1 — fastest: paste one cURL block'),
      el('ol', { class: 'help' },
        step(1, 'Đăng nhập quick.aws.com', ' mở một cuộc hội thoại bình thường.'),
        step(2, 'F12 → tab Network → tick “Preserve log” → F5', ' phải reload khi DevTools đang mở, nếu không sẽ không thấy request WebSocket.'),
        step(3, 'Filter gõ “WS” → chuột phải dòng ChatBidirectionalStream (status 101)', ' → Copy → Copy as cURL (bash).'),
        step(4, 'Dán vào ô “Dán cURL” bên dưới → Create account', ' gateway tự bóc cookie + wsUrl + csrf và mã hoá vào vault.'))),
    el('div', { class: 'form-stack' },
      el('div', { class: 'drawer-section-title' }, 'Option 2 — paste two values by hand'),
      el('ol', { class: 'help' },
        step(1, 'Cookie', ' filter “qbsproxy” → click 1 request → Headers → Request Headers → copy giá trị header “cookie”. Phải ĐẦY ĐỦ: thiếu aws-ds-access-token sẽ bị AWS trả 302.'),
        step(2, 'WebSocket URL', ' filter “WS” → chuột phải ChatBidirectionalStream → Copy → Copy URL. URL phải có “workingSessionId=” và “mbtc=”.'),
        step(3, 'CSRF token: để trống', ' gateway tự lấy từ mbtc (hai giá trị này bằng nhau).'))),
    el('p', { class: 'help' },
      'Lưu ý: phiên AWS sống theo cookie (thường 30–60 phút). Hết hạn → ',
      mono('302'),
      ' khi gọi (thiếu/hết cookie) hoặc ',
      mono('500'),
      ' (lỗi protocol). Import lại bằng nút “Import session” trong drawer của account, hoặc ',
      mono('npm run live:bind -- --account <id>'),
      ' nếu muốn 0 lần copy.'),
    el('p', { class: 'help' },
      'Sau khi tạo mà gateway đang chạy mode ',
      mono('synthetic'),
      ', cần restart gateway 1 lần để chuyển sang live (transport chọn lúc boot).'));
}

function openAddAccountDialog() {
  const label = el('input', { id: 'new-account-label', type: 'text', placeholder: 'main', required: true });
  const curl = el('textarea', {
    id: 'new-account-curl',
    rows: '4',
    placeholder: 'Dán nguyên khối "Copy as cURL (bash)" của request ChatBidirectionalStream (cách 1)',
    spellcheck: 'false',
  });
  const cookie = el('textarea', {
    id: 'new-account-cookie',
    rows: '3',
    placeholder: 'sessionid=…; aws-ds-access-token=…; …   (cách 2, phải đầy đủ)',
    spellcheck: 'false',
  });
  const wsUrl = el('textarea', {
    id: 'new-account-wsurl',
    rows: '2',
    placeholder: 'wss://quick.aws.com/sn/account/…/wsproxy/service/…/ChatBidirectionalStream?…&workingSessionId=…&mbtc=…',
    spellcheck: 'false',
  });
  const token = el('input', { id: 'new-account-token', type: 'password', autocomplete: 'off', placeholder: 'Chỉ khi KHÔNG dùng phiên trình duyệt (test/offline)' });
  const proxy = el('input', { id: 'new-account-proxy', type: 'text', placeholder: 'http://user:pass@host:8080' });
  const concurrency = el('input', { id: 'new-account-concurrency', type: 'number', min: '1', max: '8', value: '2' });

  const keeperButton = btn('Sign in & auto-import with Chrome', () => runKeeperSignIn(), { class: 'compact primary' });

  /**
   * The whole keeper sign-in flow, kept as a named function so a blocker dialog can RESUME it after
   * arming (review R21-A) instead of making the operator click again and lose their input.
   */
  async function runKeeperSignIn() {
    const name = label.value.trim();
    if (!name) {
      toast('Nhập tên account trước — đây là tên hiển thị ở mọi nơi.', 'rose');
      label.focus();
      return;
    }
    if (keeperButton.disabled) return; // double-click guard: a second run would answer KEEPER_BUSY
    keeperButton.disabled = true;
    try {
      // Fresh read at click time: the cached snapshot can be up to 5s stale, which produced a
      // phantom "not armed" right after a successful arm (review R21-B).
      await freshenKeeper();
      const preflight = keeperPreflight();
      if (!preflight.ok) {
        keeperBlockedDialog(preflight, { onRetry: () => runKeeperSignIn() });
        return;
      }
      let accountId = null;
      let accepted = false;
      // The gateway owns label uniqueness (`reuseByLabel`), so two tabs racing still end up on ONE
      // record instead of two identical sessionless accounts (review R12-A / R14-A).
      const created = await api('/admin/api/accounts', {
        method: 'POST',
        data: {
          label: name,
          // Upsert by label is the server default; kept explicit so the intent is readable.
          reuseByLabel: true,
          accessToken: 'cookie-session',
          proxyUrl: proxy.value.trim() || null,
          maxConcurrency: Number(concurrency.value) || 2,
        },
      });
      const existing = created?.created === false;
      accountId = created?.account?.accountId;
      if (existing && created?.account?.hasSession) {
        toast(`Account "${created.account.label}" đã có phiên — mở drawer để refresh nếu cần.`, 'amber');
        $('action-dialog')?.close();
        const account = (S.accounts ?? []).find((a) => a.accountId === accountId);
        if (account) openAccountDetails(account);
        await refresh();
        return;
      }
      if (existing) toast(`Dùng lại account "${created?.account?.label ?? name}" (chưa có phiên).`, 'amber');
      try {
        // Add-account is an interactive human sign-in, so it must use the clean Chrome too: this is
        // where R31's incomplete fix made the Google block come straight back (review R33).
        await api('/admin/api/keeper/refresh', { method: 'POST', data: { accountId, mode: UI_KEEPER_LOGIN_MODE } });
        accepted = true;
      } catch (err) {
        // Rollback only when THIS click created the account; a reused account from an earlier
        // attempt must never be deleted by a failed retry (review R11-A / R12-A).
        if (!existing) {
          await api(`/admin/api/accounts/${encodeURIComponent(accountId)}`, { method: 'DELETE' }).catch(() => {});
        }
        throw err;
      }
      $('action-dialog')?.close();
      await refresh();
      keeperWaitForSession({ accountId, mode: UI_KEEPER_LOGIN_MODE, label: name });
    } catch (err) {
      if (accountId && !accepted) {
        // The rollback above may have failed; tell the operator how to recover instead of guessing.
        toast(`${keeperErrText(err)} — account ${accountId} chưa có phiên, xoá hoặc dùng "Sign in again".`, 'rose');
      } else {
        toast(`${keeperErrText(err)}`, 'rose');
      }
      await refresh();
    } finally {
      keeperButton.disabled = false;
    }
  }

  // Inline precondition banner (review R21-A/D): arming is a precondition, not an error, so it
  // belongs in the form — never in a modal that replaces it. It re-renders whenever S.keeper changes.
  const keeperBannerSlot = el('div', { class: 'form-stack', id: 'keeper-inline-banner' });
  const keeperBannerTimers = [];
  const paintKeeperBanner = () => {
    if (!keeperBannerSlot.isConnected) return;
    const preflight = keeperPreflight();
    keeperBannerSlot.replaceChildren();
    if (preflight.ok) {
      keeperBannerSlot.append(el('p', { class: 'help' },
        'Keeper sẵn sàng: bấm nút bên dưới để mở Chrome, đăng nhập + MFA, và tự import phiên.'));
      return;
    }
    keeperBannerSlot.append(notice(`${preflight.message}`, 'amber'));
    const canArm = preflight.code === 'KEEPER_NOT_ARMED' && preflight.canArm;
    const retryable = ['KEEPER_BUSY', 'KEEPER_PROFILE_LOCKED', 'KEEPER_CHROME_NOT_FOUND', 'KEEPER_UNREACHABLE', 'KEEPER_NOT_CONFIGURED'].includes(preflight.code);
    keeperBannerSlot.append(el('div', { class: 'row' },
      canArm
        ? btn('Arm for 15 minutes', async () => {
          if (await armKeeper()) paintKeeperBanner();
        }, { class: 'compact primary', id: 'inline-arm' })
        : false,
      retryable
        ? btn('Check again', async () => {
          await freshenKeeper();
          paintKeeperBanner();
        }, { class: 'compact quiet', id: 'inline-recheck' })
        : false));
    if (preflight.code === 'KEEPER_BUSY') {
      // Busy has no known end time, so a short poll is the only way to clear it by itself.
      const t = setInterval(async () => {
        if (!keeperBannerSlot.isConnected) { clearInterval(t); return; }
        await freshenKeeper();
        paintKeeperBanner();
      }, 3000);
      keeperBannerTimers.push(t);
    } else if (preflight.ok) {
      // Arming HAS a known end time: one exact timer at expiry + 500ms instead of polling forever
      // (review R22-B). The 5s heartbeat is the fallback if this timer is missed.
      const until = Number(S.keeper?.status?.armedUntil ?? 0);
      if (until > Date.now()) {
        const t = setTimeout(async () => {
          if (!keeperBannerSlot.isConnected) return;
          await freshenKeeper();
          paintKeeperBanner();
        }, Math.max(500, until - Date.now() + 500));
        keeperBannerTimers.push(t);
      }
    }
  };

  const addDialog = openDialog({
    title: 'Thêm account AWS Quick',
    description: 'Account chỉ chạy được live khi có phiên trình duyệt. Có keeper thì 1 nút; không thì dán cURL (1 lần copy).',
    confirmLabel: 'Create account',
    content: [
      // Folded (plan §9.2): the manual walkthrough is onboarding help, not part of the form.
      fold('add-account-guide', 'How to get a session without the keeper', addAccountGuide()),
      el('section', { class: 'form-stack' },
        el('div', { class: 'drawer-section-title' }, 'Option 0 — keeper opens Chrome and imports'),
        keeperBannerSlot,
        keeperButton),
      el('div', { class: 'form-grid' },
        el('label', {}, 'Account name (label)', label),
        el('label', {}, 'Per-account concurrency (1–8)', concurrency),
        el('label', {}, 'Paste cURL (option 1 — recommended)', curl),
        el('label', {}, 'Browser cookie (option 2)', cookie),
        el('label', {}, 'WebSocket URL (option 2)', wsUrl),
        el('label', {}, 'Session / access token (optional)', token),
        el('label', {}, 'Outbound proxy (optional)', proxy)),
    ],
    onConfirm: async () => {
      const pastedCurl = curl.value.trim();
      const cookieHeader = cookie.value.trim();
      const socketUrl = wsUrl.value.trim();

      // Review R18-C: a blank name used to become a random `acc_…` id that looked like a broken
      // account. Ask for a name instead of inventing one.
      const name = label.value.trim();
      if (!name) {
        toast('Nhập tên account (label) — đây là tên hiển thị ở mọi nơi.', 'rose');
        label.focus();
        return;
      }

      // Review R18-B: validate the pasted cURL BEFORE touching account state, so a bad paste never
      // creates a half-account and a good paste is never discarded by a label collision.
      if (pastedCurl && !/^\s*curl\s/i.test(pastedCurl)) {
        toast('Khối dán không giống "Copy as cURL" — cần bắt đầu bằng `curl`.', 'rose');
        return;
      }

      const created = await api('/admin/api/accounts', {
        method: 'POST',
        data: {
          label: name,
          proxyUrl: proxy.value.trim() || null,
          maxConcurrency: Number(concurrency.value) || 2,
          // The browser session is the real credential; a token is only for offline/synthetic runs.
          ...(token.value ? { accessToken: token.value } : {}),
          ...(token.value || cookieHeader || pastedCurl ? { accessToken: token.value || 'cookie-session' } : {}),
        },
      });
      const accountId = created?.account?.accountId;
      if (created?.created === false) {
        toast(`Dùng lại account "${created.account.label}" (đã tồn tại) — không tạo trùng.`, 'amber');
      } else if (created?.needsSession) {
        // Review R18-D: live mode needs a browser session; say it instead of letting the operator
        // discover it later as a `400 WS_URL_REQUIRED` on every turn.
        toast('Account đã tạo nhưng CHƯA có phiên — mở drawer và bấm "Sign in again" (hoặc dán cURL).', 'amber');
      }

      if (pastedCurl || cookieHeader) {
        try {
          const out = await api(`/admin/api/accounts/${encodeURIComponent(accountId)}/session`, {
            method: 'POST',
            data: pastedCurl
              ? { curl: pastedCurl }
              : { cookieHeader, ...(socketUrl ? { wsUrl: socketUrl } : {}) },
          });
          const cookies = (out.cookieNames ?? []).length;
          toast(
            out.restartRequired
              ? `Đã lưu phiên (${cookies} cookie) · restart gateway để chuyển sang live.`
              : `Đã lưu phiên (${cookies} cookie, wsUrl: ${out.session?.hasWsUrl ? 'có' : 'chưa'}).`,
            'teal'
          );
        } catch (err) {
          toast(`${err.code ?? 'SESSION'} · ${err.message}`, 'rose');
          throw err;
        }
      } else if (!socketUrl) {
        toast('Account created. Chưa có phiên — mở drawer → Import session trước khi chạy live.');
      }
      await refresh();
      const created2 = (S.accounts ?? []).find((a) => a.accountId === accountId);
      if (created2) openAccountDetails(created2);
    },
  });
  paintKeeperBanner();
  // Keep the inline banner truthful while the dialog is open (heartbeat updates S.keeper).
  S.addDialogBannerRepaint = paintKeeperBanner;
  // Review R22-C: clear the hook AND every timer the banner scheduled when this dialog closes,
  // so a detached banner can never keep polling or repaint itself.
  addDialog.addEventListener('close', () => {
    S.addDialogBannerRepaint = null;
    for (const t of keeperBannerTimers) { clearTimeout(t); clearInterval(t); }
    keeperBannerTimers.length = 0;
  }, { once: true });
}

/* ---------- Actions ---------- */

async function toggleAccount(a) {
  try {
    await api(`/admin/api/accounts/${encodeURIComponent(a.accountId)}`, {
      method: 'PATCH',
      data: { enabled: a.adminState !== 'enabled' },
    });
    await refresh();
  } catch (err) { toast(err.message); }
}

async function testAccount(a) {
  try {
    const out = await api(`/admin/api/accounts/${encodeURIComponent(a.accountId)}/test`, {
      method: 'POST',
      data: { model: S.testModel },
    });
    toast(`Test OK · ${out.model} · ${out.sampleLength} chars`);
    await refresh();
  } catch (err) { toast(`Test failed: ${err.message}`); }
}

async function refreshQuota(a) {
  try {
    await api(`/admin/api/accounts/${encodeURIComponent(a.accountId)}/quota-refresh`, { method: 'POST', data: {} });
    toast('Quota snapshot refreshed.');
    await refresh();
  } catch (err) {
    toast(err.code === 'QUOTA_REFRESH_THROTTLED' ? 'Throttled: one refresh per account per 30s.' : err.message);
  }
}

function deleteAccount(a) {
  openDialog({
    title: 'Delete account',
    description: `${a.label || a.accountId} and its stored credentials will be removed. This cannot be undone.`,
    confirmLabel: 'Delete account',
    danger: true,
    onConfirm: async () => {
      await api(`/admin/api/accounts/${encodeURIComponent(a.accountId)}`, { method: 'DELETE' });
      toast('Account deleted.');
      await refresh();
    },
  });
}

function closeAccountDrawer({ restoreFocus = true } = {}) {
  const drawer = $('account-drawer');
  const backdrop = $('drawer-backdrop');
  if (!drawer || drawer.hidden) return;
  drawer.hidden = true;
  if (backdrop) backdrop.hidden = true;
  document.body.classList.remove('drawer-open');
  if (restoreFocus) {
    const card = S.drawerAccountId ? $(`account-card-${S.drawerAccountId}`) : null;
    card?.focus?.({ preventScroll: true });
  }
  S.drawerAccountId = null;
}

function drawerSection(title, rows, extra = null) {
  return el('section', { class: 'drawer-section' },
    el('div', { class: 'drawer-section-title' }, title),
    el('dl', { class: 'definition' }, rows.map(([key, value]) => [el('dt', {}, key), el('dd', {}, value)])),
    extra);
}

/** Drawer section: import / inspect / clear the browser session cookie for one account. */
function sessionSection(account) {
  const statusSlot = el('div', { class: 'form-stack', id: `session-status-${account.accountId}` },
    el('span', { class: 'muted small' }, 'Reading stored session…'));
  const section = el('section', { class: 'drawer-section', id: `session-section-${account.accountId}` },
    el('div', { class: 'drawer-section-title' },
      el('span', {}, 'Browser session (cookie)'),
      el('span', { class: 'mono small', id: `session-badge-${account.accountId}` }, '—')),
    statusSlot);
  loadSessionStatus(account.accountId, statusSlot);
  return section;
}

async function loadSessionStatus(accountId, slot) {
  const badge = $(`session-badge-${accountId}`);
  const paint = (state) => {
    slot.replaceChildren();
    if (!state || state.stored === false) {
      if (badge) badge.textContent = 'none';
      slot.append(el('p', { class: 'muted small' },
        account.authState === 'reauth_required'
          // Review R20-B4: after a 302 the RAM copy is evicted but the sealed entry may still be
          // there — say "expired / re-authenticate", not "never had a session".
          ? 'Phiên đã hết hạn (AWS trả 302/401) — bấm "Sign in again" hoặc dán cURL mới để làm mới. Bản sealed cũ vẫn nằm trong vault, không bị xoá.'
          : 'No session stored. Sign-in for AWS Quick is cookie based — copy the Cookie header from DevTools and import it below.'));
    } else {
      const cookieExpired = state.expired === true;
      const sessionState = state.sessionState
        ?? (state.sessionExpired ? 'expired' : (cookieExpired ? 'expired' : 'unknown'));
      if (badge) {
        badge.textContent = sessionState === 'live' ? 'active' : sessionState;
        badge.style.color = sessionState === 'live'
          ? 'var(--teal)'
          : (sessionState === 'expired' ? 'var(--rose)' : 'var(--amber)');
      }
      slot.append(el('dl', { class: 'definition' },
        el('dt', {}, 'Cookies'),
        el('dd', { class: 'mono' }, (state.names ?? []).join(', ') || '—'),
        el('dt', {}, 'Expires'),
        el('dd', {}, cookieExpired ? `expired ${date(state.expiresAt)}` : (state.expiresAt ? date(state.expiresAt) : 'session cookie')),
        el('dt', {}, 'Session expires'),
        // §25.4: this is `aws-ds-access-token`, the cookie that actually ends the AWS session (≈12h).
        // "unknown" is a real answer: a session pasted as cURL carries no expiry at all.
        el('dd', {}, state.sessionExpired
          ? `expired ${date(state.sessionExpiresAt)}`
          : (state.sessionExpiresAt
            ? date(state.sessionExpiresAt)
            // "saw 45 min and refused it" is not the same fact as "no expiry in this session".
            : (state.sessionExpiryRejected
              // The timestamp is printed WITH the number: "saw 45 min" alone would read as a live
              // countdown two days later, and `remainingMin` is only meaningful next to `at`.
              ? `unknown (saw ${state.sessionExpiryRejected.remainingMin} min at `
                + `${date(state.sessionExpiryRejected.at)} — refused as implausible)`
              : 'unknown'))),
        el('dt', {}, 'Session state'),
        el('dd', {}, sessionState),
        el('dt', {}, 'Imported'),
        el('dd', {}, date(state.updatedAt)),
        el('dt', {}, 'WebSocket URL'),
        el('dd', { class: 'mono' }, state.hasWsUrl
          ? `sealed (${state.wsUpdatedAt ? date(state.wsUpdatedAt) : 'stored'})`
          : 'missing — live mode needs it'),
        // Review R11-C: show which AWS account the sealed socket points at, so a keeper profile
        // that is signed into a different AWS account is visible instead of silently binding.
        el('dt', {}, 'AWS account'),
        el('dd', { class: 'mono' }, state.upstreamAccountId || '—')));


      if (state.stored) {
        slot.append(el('div', { class: 'row' },
          btn('Delete session', async () => {
            try {
              await api(`/admin/api/accounts/${encodeURIComponent(accountId)}/session`, { method: 'DELETE' });
              toast('Session deleted. The account now needs a fresh cookie.');
              await refresh();
            } catch (err) { toast(err.message); }
          }, { class: 'compact danger' })));
      }
    }

    const cookieField = el('textarea', {
      id: `session-cookie-${accountId}`,
      rows: '3',
      placeholder: 'sessionid=…; other=…   (Cookie header from DevTools → Network → any qbsproxy request)',
      spellcheck: 'false',
    });
    const csrfField = el('input', {
      id: `session-csrf-${accountId}`,
      type: 'text',
      placeholder: 'x-amzn-csrf-token (optional)',
    });
    const curlField = el('textarea', {
      id: `session-curl-${accountId}`,
      rows: '4',
      placeholder: 'Dán nguyên khối "Copy as cURL (bash)" của request ChatBidirectionalStream — gateway tự bóc cookie + wsUrl + csrf',
      spellcheck: 'false',
    });
    const wsUrlField = el('textarea', {
      id: `session-wsurl-${accountId}`,
      rows: '2',
      placeholder: 'wss://quick.aws.com/sn/account/…/wsproxy/service/…/ChatBidirectionalStream?…&workingSessionId=…&mbtc=…',
      spellcheck: 'false',
    });
    const importBtn = btn('Import session', async () => {
      const cookieHeader = cookieField.value.trim();
      if (!cookieHeader && !curlField.value.trim()) {
        toast('Dán khối "Copy as cURL" (nhanh nhất) hoặc Cookie header.');
        return;
      }
      importBtn.disabled = true;
      try {
        const pastedCurl = curlField.value.trim();
        const out = await api(`/admin/api/accounts/${encodeURIComponent(accountId)}/session`, {
          method: 'POST',
          // One paste of "Copy as cURL" beats copying three values by hand; the gateway extracts
          // cookie + wsUrl + csrf with the same parser the CLI uses.
          data: pastedCurl
            ? { curl: pastedCurl }
            : {
              cookieHeader,
              csrfToken: csrfField.value.trim() || null,
              wsUrl: wsUrlField.value.trim() || null,
            },
        });
        toast(`Session stored · ${(out.cookieNames ?? []).length} cookie(s)`, 'teal');
        if (out.upstreamAccountChanged) {
          // Review R11-C: never silently rebind a record to another AWS account.
          toast(`Cảnh báo: phiên thuộc AWS account ${out.upstreamAccountId}, khác ${out.previousUpstreamAccountId} trước đó.`, 'rose');
        }
        cookieField.value = '';
        csrfField.value = '';
        wsUrlField.value = '';
        curlField.value = '';
        await loadSessionStatus(accountId, slot);
        await refresh();
      } catch (err) {
        toast(`${err.code ?? 'SESSION'} · ${err.message}`);
      } finally {
        importBtn.disabled = false;
      }
    }, { class: 'compact primary' });

    slot.append(
      el('div', { class: 'form-stack' },
        el('label', {}, 'Fastest: paste "Copy as cURL" (DevTools → Network → WS → right-click → Copy as cURL)', curlField),
        el('span', { class: 'help' }, 'Chỉ cần 1 lần copy: cookie + wsUrl + csrf đều được bóc ra. Thiếu ô này thì dán tay bên dưới.'),
        el('label', {}, 'Cookie header', cookieField),
        el('label', {}, 'CSRF token (optional)', csrfField),
        el('label', {}, 'WebSocket URL (required for live turns)', wsUrlField),
        el('div', { class: 'row' },
          el('span', { class: 'muted small' }, 'Stored AES-256-GCM encrypted (cookie + wsUrl with its mbtc token); never written to state.json.'),
          importBtn)));

    const paintProfileSize = async () => {
      const node = document.getElementById(`profile-size-${accountId}`);
      if (!node) return;
      try {
        const info = await api(`/admin/api/keeper/profile?accountId=${encodeURIComponent(accountId)}`);
        node.textContent = info.exists
          ? `Profile: ${info.truncated ? '> ' : ''}${info.megabytes} MB`
          : 'Profile: chưa có (sẽ tạo khi đăng nhập)';
      } catch {
        node.textContent = 'Profile: —';
      }
    };

    if (S.keeper?.configured) {
      slot.append(el('div', { class: 'form-stack' },
        // Review R24-E: the recovery action when this account's Chrome profile is stuck signed into
        // a different AWS account (closing the window is not enough — the SSO cookies live there).
        el('div', { class: 'row' },
          el('span', { class: 'muted small', id: `profile-size-${accountId}` }, 'Profile: …'),
          btn('Compact ngay', async () => {
            try {
              const out = await api('/admin/api/keeper/profile/compact', { method: 'POST', data: { accountId } });
              toast(
                out.reclaimedBytes > 0
                  ? `Đã giải phóng ${(out.reclaimedBytes / 1024 / 1024).toFixed(1)} MB — profile còn ${out.megabytes} MB. Phiên SSO giữ nguyên.`
                  : `Profile đã gọn (${out.megabytes} MB) — không có gì để xoá.`,
                'teal'
              );
              paintProfileSize();
            } catch (err) {
              toast(`${keeperErrText(err)}`, 'rose');
            }
          }, { class: 'compact quiet', title: 'Xoá cache/shader/crash data, giữ lại cookie SSO + device trust' }),
          btn('Delete Chrome profile', async () => {
            try {
              await api('/admin/api/keeper/profile/reset', { method: 'POST', data: { accountId } });
              toast('Đã xoá profile Chrome của account này — lần đăng nhập sau sẽ bắt đầu sạch.', 'teal');
              await loadSessionStatus(accountId, slot);
            } catch (err) {
              toast(`${keeperErrText(err)}`, 'rose');
            }
          }, { class: 'compact quiet', title: 'Dùng khi Chrome đang đăng nhập nhầm AWS account' }),
          el('span', { class: 'muted small' }, 'Phiên đã lưu trong vault KHÔNG bị ảnh hưởng.')),
        el('div', { class: 'row' },
          el('span', { class: 'muted small' },
            keeperAvailable()
              ? `Keeper: ${keeperStateLabel(S.keeper?.status?.state)}${S.keeper?.status?.armed ? '' : ' (not armed)'}`
              : 'Keeper không chạy — bật sidecar để refresh tự động.'),
          keeperAvailable()
            ? btn('Refresh with Chrome', () => requestKeeperRefresh(accountId, 'refresh'), { class: 'compact quiet' })
            : false,
          keeperAvailable()
            // Review R36: the primary sign-in is `seed` — a clean Chrome with NO debug socket, because
            // that is the only shape Google accepts for a fresh authentication. Two phases: sign in,
            // close the window, keeper harvests on the same profile.
            ? btn('Sign in (Chrome)', () => requestKeeperSignInPrimary(accountId), { class: 'compact primary' })
            : false,
          keeperAvailable()
            // Single-phase re-auth for a profile that already holds a Google session (or a non-Google
            // IdP). The keeper refuses it on a fresh profile, so it can no longer cause the block.
            ? btn('Quick test (CDP)', () => requestKeeperCdp(accountId), { class: 'compact quiet' })
            : false),
        el('span', { class: 'help' },
          'Đăng nhập (Chrome): keeper mở Chrome sạch (không cổng debug) — bạn login + MFA, ĐÓNG cửa sổ '
          + 'khi xong, keeper tự mở lại profile để lấy cookie + wsUrl (~10 giây). '
          + '"Thử nhanh (CDP)" chỉ dùng được khi profile ĐÃ có phiên Google (đăng nhập lại account đang sống) '
          + 'hoặc với IdP không phải Google.')));
    }
  };

  try {
    const state = await api(`/admin/api/accounts/${encodeURIComponent(accountId)}/session`);
    paint(state);
    // Storage row is loaded lazily: it hits the keeper, and the drawer must render even if the
    // keeper is down (review R26: show bytes so the operator can decide about disk usage).
    setTimeout(() => { paintProfileSize(); }, 0);
  } catch (err) {
    slot.replaceChildren(el('p', { class: 'notice rose' },
      err.code === 'SESSION_VAULT_UNAVAILABLE'
        ? 'Session vault unavailable — start the gateway with GATEWAY_DATA_DIR so cookies can be encrypted at rest.'
        : `Could not read session: ${err.message}`));
    paint(null);
  }
}

function openAccountDetails(a) {
  const drawer = $('account-drawer');
  const backdrop = $('drawer-backdrop');
  if (!drawer) return;

  S.drawerAccountId = a.accountId;

  const modelRows = MODELS.map((model) => {
    const info = a.modelStates?.[model] ?? {};
    const state = info.state ?? 'unverified';
    const cls = state === 'verified' ? 'ok' : ['rejected', 'blocked'].includes(state) ? 'rejected' : 'unavailable';
    return el('div', { class: 'row' },
      el('span', { class: 'm-chip ' + cls }, el('i', { 'aria-hidden': true }), model),
      el('span', { class: 'muted small' },
        state,
        info.lastResolvedModelId ? el('span', { class: 'mono subtle' }, ` · upstream ${info.lastResolvedModelId}`) : null));
  });

  drawer.replaceChildren(
    el('div', { class: 'drawer-head' },
      el('div', {},
        el('h2', { id: 'drawer-title' }, a.label || a.accountId),
        el('p', { class: 'muted small' }, a.accountId)),
      btn('Close', () => closeAccountDrawer(), { class: 'compact quiet', 'aria-label': 'Close account details' })),
    el('div', { class: 'drawer-body' },
      drawerSection('Identity & access', [
        ['Admin state', a.adminState],
        ['Auth state', a.authState],
        ['Subscription tier', a.subscription?.confirmed ? a.subscription.tier : 'unknown (never checked)'],
        ['Tier observed', date(a.subscription?.observedAt)],
        ['Outbound proxy', a.proxyUrl || 'gateway default'],
      ]),
      el('section', { class: 'drawer-section' },
        el('div', { class: 'drawer-section-title' }, 'Model verification'),
        el('div', { class: 'form-stack' }, modelRows)),
      el('section', { class: 'drawer-section' },
        el('div', { class: 'drawer-section-title' }, 'Quota & concurrency'),
        el('div', { class: 'drawer-quota-grid' },
          el('div', { class: 'drawer-quota-card' },
            el('span', { class: 'muted small' }, 'In-flight'),
            el('span', { class: 'daily-value' }, String(a.inFlight ?? 0), el('small', {}, `/ ${a.maxConcurrency ?? 2}`))),
          el('div', { class: 'drawer-quota-card' },
            el('span', { class: 'muted small' }, 'Quota observed'),
            el('span', { class: 'daily-window' }, date(a.quota?.observedAt))),
          quotaMinutesCard(a))),
      sessionSection(a),
      el('section', { class: 'drawer-section' },
        el('div', { class: 'drawer-section-title' }, 'Actions'),
        el('div', { class: 'row' },
          btn('Test', () => testAccount(a), { class: 'compact' }),
          btn('Refresh quota', () => refreshQuota(a), { class: 'compact' })),
        el('div', { class: 'row' },
          btn(a.adminState === 'enabled' ? 'Disable' : 'Enable', async () => { await toggleAccount(a); closeAccountDrawer({ restoreFocus: false }); }, { class: 'compact' }),
          btn('Delete', () => { closeAccountDrawer({ restoreFocus: false }); deleteAccount(a); }, { class: 'compact danger' }))),
      el('div', { class: 'subtle small' }, 'Read-only snapshot. Only the backend can change verification or tier evidence.')));

  drawer.hidden = false;
  if (backdrop) backdrop.hidden = false;
  document.body.classList.add('drawer-open');
  drawer.focus?.({ preventScroll: true });
  drawer.setAttribute('tabindex', '-1');
}

async function revealKey(k) {
  try {
    const out = await api(`/admin/api/keys/${encodeURIComponent(k.id)}/reveal`, { method: 'POST', data: {} });
    const field = el('input', { type: 'text', readOnly: true, value: out.key, class: 'mono' });
    openDialog({
      title: 'Client API key',
      description: 'This key authenticates /v1/* and /mcp. It never authenticates the admin API.',
      content: [field],
      confirmLabel: 'Copy key',
      onConfirm: async () => { await copy(out.key, 'API key copied to clipboard.'); },
    });
    setTimeout(() => { field.focus(); field.select(); }, 40);
  } catch (err) { toast(err.message); }
}

function revokeKey(k) {
  openDialog({
    title: 'Revoke client key',
    description: `${k.label || k.id} stops working immediately for /v1/* and /mcp.`,
    confirmLabel: 'Revoke key',
    danger: true,
    onConfirm: async () => {
      await api(`/admin/api/keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' });
      toast('Key revoked.');
      await refresh();
    },
  });
}

async function createKey() {
  const label = el('input', { type: 'text', placeholder: 'Pi / Cursor / CI', value: 'Client key' });
  openDialog({
    title: 'Create client API key',
    description: 'Give each client its own key so you can revoke it independently.',
    content: [el('label', {}, 'Label', label)],
    confirmLabel: 'Create key',
    onConfirm: async () => {
      const created = await api('/admin/api/keys', { method: 'POST', data: { label: label.value.trim() || 'Client key' } });
      const field = el('input', { type: 'text', readOnly: true, value: created.key, class: 'mono' });
      openDialog({
        title: 'New client API key',
        description: 'This secret is shown once. Store it in your client configuration now.',
        content: [field],
        confirmLabel: 'Copy key',
        onConfirm: async () => { await copy(created.key, 'API key copied to clipboard.'); },
      });
      setTimeout(() => { field.focus(); field.select(); }, 40);
      await refresh();
    },
  });
}

async function logout() {
  try { await api('/admin/api/logout', { method: 'POST', data: {} }); } catch { /* already gone */ }
  S.csrf = null;
  S.authenticated = false;
  render();
}

/* ---------- Render ---------- */

function renderPage() {
  if (S.loading && !S.accounts.length) return el('div', { class: 'panel loading', 'aria-busy': 'true' }, brandMark(), el('p', { role: 'status' }, 'Loading gateway snapshot…'));
  if (S.route === 'overview') return overviewPage();
  if (S.route === 'accounts') return accountsPage();
  if (S.route === 'sessions') return sessionsPage();
  if (S.route === 'models') return modelsPage();
  if (S.route === 'requests') return requestsPage();
  if (S.route === 'keys') return keysPage();
  if (S.route === 'settings') return settingsPage();
  if (S.route === 'playground') return playgroundPage();
  return overviewPage();
}

/**
 * Re-render the current page in place. Optional `focusId` restores focus after the rebuild — the
 * combobox that triggered the change is destroyed by it, so without this the operator has to click
 * a second time to keep going.
 */
function updateContent({ focusId = null } = {}) {
  renderInto($('page-content'), renderPage());
  if (focusId) $(focusId)?.focus?.();
}

function render() {
  if (!S.authenticated) { renderLogin(); return; }

  const base = gatewayBaseUrl();
  const topbar = el('header', { class: 'topbar' }, brand(true), desktopNavigation(),
    el('div', { class: 'toolbar' },
      el('div', { class: 'endpoint-pill', id: 'topbar-endpoint' },
        el('span', { class: 'live-dot', 'aria-hidden': true }),
        mono(base),
        btn('Copy', () => copy(base), { class: 'compact quiet' })),
      btn([icon('playground'), 'Playground'], () => goto('playground'), { class: `topbar-shortcut quiet${S.route === 'playground' ? ' is-active' : ''}` }),
      btn([icon('models'), 'Client setup'], () => goto('models'), { id: 'shortcut-models', class: `topbar-shortcut quiet${S.route === 'models' ? ' is-active' : ''}` }),
      S.authRequired && btn(icon('logout'), logout, { class: 'icon-button quiet', 'aria-label': 'Sign out' })));

  const main = el('main', { id: 'main', class: 'main', tabindex: '-1' },
    el('div', { class: 'page-heading' },
      el('div', {}, el('h1', { id: 'page-title', tabindex: '-1' }, {
        overview: 'Overview', accounts: 'Accounts', sessions: 'Sessions', models: 'Models',
        requests: 'Requests', keys: 'API keys', settings: 'Settings', playground: 'Playground',
      }[S.route]), el('p', {}, DESCRIPTIONS[S.route])),
      el('div', { class: 'actions' }, routeActions())),
    el('div', { id: 'page-error', hidden: !S.error, role: 'alert', class: 'notice rose page-error' },
      el('span', {}, S.error),
      btn('Retry', () => refresh(), { class: 'compact' })),
    // Sticky reminder while a Chrome run is alive behind a closed panel.
    keeperRunBanner(),
    el('div', { id: 'page-content', 'data-page': S.route, 'aria-busy': String(S.loading) }, renderPage()));

  $('app').replaceChildren(el('div', { class: 'shell' }, el('div', { class: 'workspace' }, topbar, main)));
}

/* ---------- Data flow ---------- */

/**
 * Optional panel data: a 5xx must not blank the whole UI, but an expired admin session must NOT be
 * swallowed — 401/403 is re-thrown so `refresh()` routes to the login screen (review R8, C.1).
 */
function optionalAdmin(path) {
  return api(path).catch((err) => {
    if (err?.status === 401 || err?.status === 403) throw err;
    return null;
  });
}

async function refresh() {
  S.loading = true;
  S.error = '';
  try {
    const [overview, diagnostics, sessions, models, requests, mcp, keeper] = await Promise.all([
      api('/admin/api/overview'),
      api('/admin/api/diagnostics'),
      optionalAdmin('/admin/api/sessions'),
      optionalAdmin('/admin/api/models'),
      optionalAdmin('/admin/api/requests'),
      optionalAdmin('/admin/api/mcp'),
      optionalAdmin('/admin/api/keeper'),
    ]);
    S.upstreamMode = overview.upstreamMode ?? 'synthetic';
    S.transport = overview.transport ?? null;
    S.providerLogin = overview.providerLogin ?? null;
    S.protocolProfile = overview.protocolProfile ?? null;
    S.browserSessions = overview.browserSessions ?? null;
    S.readiness = overview.readiness;
    S.settings = overview.settings;
    S.accounts = overview.accounts ?? [];
    S.keys = overview.apiKeys ?? [];
    S.telemetry = overview.modelTelemetry;
    S.diagnostics = diagnostics;
    S.sessions = sessions;
    S.models = models;
    S.requests = requests;
    S.mcp = mcp;
    applyKeeperPanel(keeper, { seq: ++keeperFetchedAt });
    if (typeof S.addDialogBannerRepaint === 'function') {
      try { S.addDialogBannerRepaint(); } catch { /* dialog may be gone */ }
    }
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      S.authenticated = false;
      S.csrf = null;
      render();
      return;
    }
    S.error = err.message;
  } finally {
    S.loading = false;
    render();
  }
}

async function refreshDiagnostics() {
  try {
    const diagnostics = await api('/admin/api/diagnostics');
    S.diagnostics = diagnostics;
    S.telemetry = diagnostics.modelTelemetry ?? S.telemetry;
    // Repaint only the diagnostics block: a full updateContent() would rebuild the settings form and
    // throw away an unsaved draft (the reason this was a page of its own once).
    renderInto($('diagnostics-body'), diagnosticsContent());
  } catch (err) { toast(err.message); }
}

/* ---------- Session ---------- */

async function bootstrap() {
  const route = resolveRoute(location.hash);
  if (route) S.route = route;

  let session = null;
  try {
    session = await api('/admin/api/session');
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      S.authRequired = true;
      S.authenticated = false;
      render();
      return;
    }
    S.error = err.message;
    render();
    return;
  }

  S.authenticated = true;
  S.authRequired = false;
  S.csrf = session.csrfToken ?? null;
  await refresh();
}

window.addEventListener('hashchange', () => {
  const raw = (location.hash || '').replace('#', '');
  const route = resolveRoute(raw);
  if (!route) return;
  const changed = route !== S.route;
  S.route = route;
  // Canonicalise a retired hash so a bookmark does not keep re-resolving on every reload.
  if (location.hash !== `#${route}`) location.hash = route;
  if (changed || ROUTE_ALIASES[raw]) render();
});

// While a keeper run is alive, a light poll keeps the banner truthful even if the operator closed
// the panel (review R16-A). Stops by itself when the run ends.
setInterval(() => {
  if (!S.authenticated || document.hidden || S.loading) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  refreshDiagnostics();
}, 5 * 60 * 1000);

/**
 * Single ambient keeper heartbeat (review R17-1): one timer for the whole app, never one per open
 * panel. It only does work while a run is busy, and stops rendering when nothing changed, so
 * reopening "Xem trạng thái" N times cannot stack N intervals.
 */
let keeperHeartbeatInFlight = false;
setInterval(async () => {
  if (!S.authenticated || document.hidden || S.loading || keeperHeartbeatInFlight) return;
  if (!S.keeper?.status?.busy) return;
  keeperHeartbeatInFlight = true;
  try {
    const keeper = await optionalAdmin('/admin/api/keeper');
    if (!keeper) return;
    const wasBusy = S.keeper?.status?.busy === true;
    applyKeeperPanel(keeper, { seq: ++keeperFetchedAt });
    // An open Add-account dialog shows the keeper precondition inline; keep it in sync so the
    // operator sees "armed" the moment it happens (review R21-D).
    if (typeof S.addDialogBannerRepaint === 'function') {
      try { S.addDialogBannerRepaint(); } catch { /* dialog may be gone */ }
    }
    if (!keeper.status?.busy) {
      // The run ended while the panel was closed: drop the ownership marker and repaint once.
      S.keeperRunAccountId = null;
      S.keeperRunVisible = false;
      if (wasBusy) render();
    }
  } catch {
    /* keeper may be restarting; the banner is refreshed by the next tick */
  } finally {
    keeperHeartbeatInFlight = false;
  }
}, 5000);

for (const target of [document.getElementById('drawer-backdrop')]) {
  target?.addEventListener('click', () => closeAccountDrawer());
}
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  /**
   * §33 / §31.1 item 7: a modal `<dialog>` closes itself on Esc. Without this early return the SAME
   * keypress also ran `closeAccountDrawer()`, so the drawer behind the modal closed too and focus
   * landed on a page that had already moved. The guard must stay FIRST — after the close call it
   * would be dead code (the order is pinned by a test, not by this comment).
   */
  if (document.querySelector('dialog[open]')) return;
  closeAccountDrawer();
});

bootstrap();

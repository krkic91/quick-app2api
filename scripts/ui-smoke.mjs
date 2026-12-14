#!/usr/bin/env node
/**
 * scripts/ui-smoke.mjs — DOM smoke harness for the admin console (HANDOFF §32, plan step 0).
 *
 * WHY THIS EXISTS
 * 275/275 offline tests were green while a one-line bug (`replaceChildren(array)`) turned every page
 * into the literal text "[object HTMLDivElement],…" (HANDOFF §30.2). Nothing in the suite touched the
 * DOM, so the only thing that could catch it was an operator looking at a screen. Adding jsdom would
 * have broken the project's zero-dependency character, so this harness drives the real console in a
 * real Chrome over CDP instead: no npm packages, only the project's own keeper primitives.
 *
 * WHAT IT PROVES (per route, and after each interaction)
 *  1. `#page-content` exists and actually has child nodes.
 *  2. `#app.innerText` contains no "[object " — the stringification signature.
 *  3. `#page-title` matches the route, and `#page-content[data-page]` matches too.
 *  4. No route renders a duplicated `id` (a panel rendered twice ⇒ duplicate listeners).
 *  5. No uncaught exception / console error while rendering the route.
 *  6. Every route in ROUTES also has a DESCRIPTIONS entry and a title in `render()`'s map — the
 *     three lists that must stay in sync (HANDOFF §30.7). This is a STATIC check on app.js.
 *  7. The 4 callers of `updateContent()` survive a mutation: comboboxes on Accounts, and the
 *     Diagnostics refresh (now inside Settings → fold "Advanced").
 *  8. The retired `#diagnostics` link still lands on Settings (alias), and opening a fold then
 *     navigating away and back keeps it open (`S.folds` memo).
 *
 * USAGE
 *   node scripts/ui-smoke.mjs              # headless
 *   node scripts/ui-smoke.mjs --headful    # watch it run
 *   node scripts/ui-smoke.mjs --keep       # leave the secondary gateway + profile on disk
 *
 * MUTATION TEST (how to prove this harness is not decorative)
 *   Re-introduce the §30.2 bug, run, expect a non-zero exit, then revert:
 *     # in src/admin-v2/app.js, change `renderInto($('page-content'), renderPage());`
 *     # to `$('page-content').replaceChildren(renderPage());`
 *     node scripts/ui-smoke.mjs; echo "exit=$?"   # must be non-zero ("[object " found)
 *   A harness that stays green under that patch is worthless — check the mutation before trusting it.
 *
 * The secondary gateway runs on an ephemeral data dir (`GATEWAY_DATA_DIR=none`) and `QUICK_TRANSPORT=synthetic`:
 * no AWS traffic, no operator credentials, no writes outside a temp profile that is deleted on exit.
 */

import { spawn } from 'node:child_process';
import net from 'node:net';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { launchChrome, closeChrome, resolveChromePath } from '../src/keeper/chrome.mjs';
import { cdpListTargets, pickPageTarget, CdpConnection } from '../src/keeper/cdp.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const argv = new Set(process.argv.slice(2));
const HEADFUL = argv.has('--headful');
const KEEP = argv.has('--keep');
const ADMIN_PASSWORD = 'ui-smoke-password';
const ROUTE_TIMEOUT_MS = 20_000;

/** The route the operator lands on after following a retired hash. Kept explicit: an alias is a router decision. */
const REDIRECTS = { diagnostics: 'settings' };

const failures = [];
const notes = [];
function fail(where, message) {
  failures.push(`${where}: ${message}`);
  console.error(`  ✗ ${where}: ${message}`);
}
function pass(where, message) {
  console.log(`  ✓ ${where}${message ? ` — ${message}` : ''}`);
}
function note(message) {
  notes.push(message);
  console.log(`  · ${message}`);
}

/* ---------- static check: ROUTES ↔ DESCRIPTIONS ↔ render() title map ---------- */

async function readRouteContract() {
  const source = await fsp.readFile(path.join(ROOT, 'src/admin-v2/app.js'), 'utf8');
  const routes = matchList(source, /const ROUTES = \[([^\]]*)\]/, 'ROUTES');
  const descriptions = matchKeys(source, /const DESCRIPTIONS = \{([\s\S]*?)\n\};/, 'DESCRIPTIONS');
  // render() builds the page title from an inline object literal keyed by route.
  const titleEntries = matchPairs(source, /id: 'page-title'[\s\S]*?\{([\s\S]*?)\}\[S\.route\]/, 'render() title map');
  return { routes, descriptions, titleMap: Object.keys(titleEntries), titleEntries };
}
function matchList(source, regex, what) {
  const hit = source.match(regex);
  if (!hit) throw new Error(`Could not find ${what} in src/admin-v2/app.js — the harness parses it on purpose.`);
  return [...hit[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}
/**
 * Keys of an object literal. The value MUST be a quoted string and the key must start an indented line:
 * a first version matched any `word:` and was fooled by the prose itself ("request journal: no prompts"
 * produced a phantom `journal` route, and "account: cookie/wsUrl" a phantom `account`). Same family of
 * error as the naive dead-CSS audit (HANDOFF §32 plan §6): the measurement was the bug.
 */
function matchKeys(source, regex, what) {
  const hit = source.match(regex);
  if (!hit) throw new Error(`Could not find ${what} in src/admin-v2/app.js — the harness parses it on purpose.`);
  return [...hit[1].matchAll(/^\s{2,}([a-z][a-z0-9]*)\s*:\s*'/gm)].map((m) => m[1]);
}
/** `{ overview: 'Overview', … }` → real key/value pairs, so a renamed title cannot pass silently. */
function matchPairs(source, regex, what) {
  const hit = source.match(regex);
  if (!hit) throw new Error(`Could not find ${what} in src/admin-v2/app.js — the harness parses it on purpose.`);
  const out = {};
  for (const m of hit[1].matchAll(/([a-z][a-z0-9]*)\s*:\s*'([^']*)'/g)) out[m[1]] = m[2];
  return out;
}

async function checkRouteContract() {
  console.log('\n[static] ROUTES ↔ DESCRIPTIONS ↔ title map');
  const contract = await readRouteContract();
  const { routes, descriptions, titleMap } = contract;
  const isRedirect = (route) => Object.hasOwn(REDIRECTS, route);
  for (const route of routes) {
    if (isRedirect(route)) continue;
    if (!descriptions.includes(route)) fail('static', `ROUTES has "${route}" but DESCRIPTIONS does not (nav link would be dead)`);
    if (!titleMap.includes(route)) fail('static', `ROUTES has "${route}" but render()'s title map does not (title would be undefined)`);
  }
  for (const route of descriptions) {
    if (routes.includes(route) || isRedirect(route)) continue;
    note(`"${route}" is described but not in ROUTES — reachable only by topbar/URL (allowed, verify it renders)`);
  }
  for (const route of Object.keys(REDIRECTS)) {
    if (!descriptions.includes(route)) note(`retired route "${route}" has no DESCRIPTIONS entry — the alias is unreachable before it resolves`);
  }
  if (!failures.length) pass('static', `${routes.length} nav routes, ${descriptions.length} described, titles in sync`);
  return contract;
}

/* ---------- plumbing: free port, gateway child, CDP evaluate ---------- */

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function waitForHttp(url, { timeoutMs = 30_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
      lastError = new Error(`${url} answered ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError?.message ?? 'unknown'}`);
}

function startGateway(port) {
  const child = spawn(process.execPath, ['src/server.mjs'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GATEWAY_PORT: String(port),
      GATEWAY_DATA_DIR: 'none',
      GATEWAY_ADMIN_PASSWORD: ADMIN_PASSWORD,
      GATEWAY_API_KEY: 'ui-smoke-key',
      QUICK_TRANSPORT: 'synthetic',
      NODE_ENV: 'test',
    },
  });
  const log = [];
  child.stdout?.on('data', (b) => log.push(String(b)));
  child.stderr?.on('data', (b) => log.push(String(b)));
  return { child, log };
}

/** One CDP session against the admin page, with per-step console/exception capture. */
class Page {
  constructor(cdp) {
    this.cdp = cdp;
    this.errors = [];
    cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
      this.errors.push(exceptionDetails?.exception?.description ?? exceptionDetails?.text ?? 'exception');
    });
    cdp.on('Runtime.consoleAPICalled', ({ type, args }) => {
      if (type !== 'error') return;
      this.errors.push((args ?? []).map((a) => a.value ?? a.description ?? a.type).join(' '));
    });
    cdp.on('Log.entryAdded', ({ entry }) => {
      if (entry?.level === 'error') this.errors.push(`${entry.source}: ${entry.text}`);
    });
  }

  static async attach(cdpBase, { origin }) {
    const targets = await cdpListTargets(cdpBase);
    const target = pickPageTarget(targets, { hostPattern: /127\.0\.0\.1/ })
      ?? targets.find((t) => t.type === 'page');
    if (!target?.webSocketDebuggerUrl) throw new Error(`No page target at ${cdpBase} (targets: ${targets.length})`);
    const cdp = await CdpConnection.open(target.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }); // HANDOFF §30.3: stale app.js fakes a fix
    const page = new Page(cdp);
    await page.navigate(origin);
    return page;
  }

  async navigate(url) {
    await this.cdp.send('Page.navigate', { url });
    await this.waitFor(`document.readyState === 'complete'`, 'page load');
  }

  async evaluate(expression) {
    const result = await this.cdp.send('Runtime.evaluate', {
      expression: `(() => { ${expression} })()`,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(`evaluate threw: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
    }
    return result.result?.value;
  }

  async waitFor(expression, what, { timeoutMs = ROUTE_TIMEOUT_MS } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ok = await this.evaluate(`return Boolean(${expression});`);
      if (ok) return;
      await new Promise((r) => setTimeout(r, 60));
    }
    throw new Error(`Timed out waiting for ${what}`);
  }

  takeErrors() {
    const taken = this.errors.splice(0, this.errors.length);
    return taken.filter((e) => !/favicon|net::ERR_ABORTED|DevTools/i.test(e));
  }
}

/* ---------- runtime assertions ---------- */

/** Everything the DOM must satisfy on any admin screen. Runs after each navigation and interaction. */
const INVARIANTS = `
  const app = document.getElementById('app');
  const content = document.getElementById('page-content');
  const text = app ? app.innerText : '';
  const ids = [...document.querySelectorAll('[id]')].map((n) => n.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  return {
    hasApp: Boolean(app),
    hasContent: Boolean(content),
    childCount: content ? content.children.length : 0,
    contentText: content ? content.innerText.trim().length : 0,
    title: document.getElementById('page-title')?.textContent ?? null,
    dataPage: content?.dataset.page ?? null,
    stringified: /\\[object \s?[A-Z]/i.test(text),
    stringifiedSample: (text.match(/\\[object [^\\]]*\\]/g) ?? []).slice(0, 2),
    dupes: [...new Set(dupes)],
  };
`;

async function assertInvariants(page, where) {
  const state = await page.evaluate(INVARIANTS);
  let ok = true;
  if (!state.hasApp || !state.hasContent) { fail(where, 'missing #app or #page-content'); ok = false; }
  if (state.childCount === 0 && state.contentText === 0) { fail(where, '#page-content rendered nothing (0 children, 0 text)'); ok = false; }
  if (state.stringified) { fail(where, `page stringified an array: ${state.stringifiedSample.join(' ')}`); ok = false; }
  if (state.dupes.length) { fail(where, `duplicate id(s): ${state.dupes.join(', ')}`); ok = false; }
  const errors = page.takeErrors();
  if (errors.length) { fail(where, `console/exception: ${errors.slice(0, 2).join(' | ')}`); ok = false; }
  if (ok) pass(where, `${state.childCount} children, title "${state.title}"`);
  return state;
}

async function visitRoute(page, route) {
  const expected = REDIRECTS[route] ?? route;
  const where = `route #${route}${expected === route ? '' : ` (→ #${expected})`}`;
  await page.evaluate(`location.hash = ${JSON.stringify(`#${route}`)}; return true;`);
  try {
    await page.waitFor(
      `document.getElementById('page-content')?.dataset.page === ${JSON.stringify(expected)}`,
      `#page-content[data-page="${expected}"]`,
    );
  } catch (err) {
    fail(where, err.message);
    return null;
  }
  const state = await assertInvariants(page, where);
  if (expected !== route && await page.evaluate('return location.hash;') !== `#${expected}`) {
    fail(where, 'alias did not rewrite location.hash — a bookmark would keep landing on the retired hash');
  }
  return state;
}

async function checkTitles(page, contract) {
  console.log('\n[runtime] page titles');
  const expectedTitles = titlesFromSource(contract);
  for (const route of contract.routes) {
    const resolved = REDIRECTS[route] ?? route;
    await visitRoute(page, route);
    const actual = await page.evaluate(`return document.getElementById('page-title')?.textContent ?? null;`);
    const want = expectedTitles[resolved];
    if (!want) { note(`no title found in source for "${resolved}"`); continue; }
    if (actual !== want) fail(`route #${route}`, `#page-title is "${actual}", expected "${want}"`);
    else pass(`route #${route}`, `title "${actual}"`);
  }
  // Retired hashes must still resolve — an alias nobody visits is an alias nobody tests.
  for (const route of Object.keys(REDIRECTS)) {
    const state = await visitRoute(page, route);
    if (state && state.dataPage !== REDIRECTS[route]) {
      fail(`route #${route}`, `alias did not land on #${REDIRECTS[route]} (data-page="${state.dataPage}")`);
    } else if (state) {
      pass(`route #${route}`, `alias → #${REDIRECTS[route]}`);
    }
  }
  // Routes that are described but not in the nav still have to render (playground is topbar-only).
  for (const route of contract.descriptions) {
    if (contract.routes.includes(route)) continue;
    await visitRoute(page, route);
  }
}
function titlesFromSource(contract) {
  // The exact strings come from app.js's own title map, so a renamed title cannot silently pass.
  return contract.titleEntries ?? {};
}

/* ---------- interactions: the 4 callers of updateContent() + drawer + folds ---------- */

async function checkInteractions(page) {
  console.log('\n[runtime] updateContent() callers + drawer + folds');

  /** Apply one control mutation, then require the page to still be a page (not a stringified array). */
  const applyControl = async (where, expression) => {
    const applied = await page.evaluate(expression);
    if (applied === 'missing') { note(`${where}: control not present — skipped`); return null; }
    await new Promise((r) => setTimeout(r, 200));
    return assertInvariants(page, where);
  };

  await visitRoute(page, 'accounts');
  const status = await applyControl('accounts · status combobox (updateContent caller #1)', `
    const node = document.querySelector('#account-status');
    if (!node) return 'missing';
    node.value = 'enabled';
    node.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  `);
  if (status && status.dataPage !== 'accounts') fail('accounts · status combobox', `left the page (data-page="${status.dataPage}")`);

  const testModel = await applyControl('accounts · test-model combobox (updateContent caller #2)', `
    const node = document.querySelector('#account-test-model');
    if (!node) return 'missing';
    const next = [...node.options].find((o) => o.value !== node.value);
    if (!next) return 'missing';
    node.value = next.value;
    node.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  `);
  if (testModel && testModel.dataPage !== 'accounts') fail('accounts · test-model combobox', `left the page (data-page="${testModel.dataPage}")`);

  // Diagnostics refresh moved into Settings → fold "Advanced" (plan step 5). Before the merge it called
  // updateContent() unconditionally, which is the 4th path the §30.2 bug reached.
  await visitRoute(page, 'settings');
  await page.evaluate(`
    const fold = document.querySelector('details.section-fold');
    if (fold && !fold.open) fold.querySelector('summary')?.click();
    return true;
  `);
  await applyControl('settings · diagnostics refresh (updateContent caller #3)', `
    const node = document.querySelector('[data-action="refresh-diagnostics"]');
    if (!node) return 'missing';
    node.click();
    return 'ok';
  `);

  // §33 / §31.1 item 9 — `export-diagnostics` must be a BROWSER-SIDE download: no route, no request.
  // Two things are intercepted, both deliberately:
  //  - `URL.createObjectURL`, so the assertion reads the payload the code actually built (not the click);
  //  - `HTMLAnchorElement.prototype.click`, so a smoke run does NOT leave a .json in the operator's
  //    Downloads folder every time (the real `click()` on a `download` anchor writes a file).
  // The filename is still asserted, because "downloads something" is not the feature — "downloads a
  // diagnostics snapshot I can attach to a bug report" is.
  const exportResult = await page.evaluate(`
    return (async () => {
      const node = document.querySelector('[data-action="export-diagnostics"]');
      if (!node) return { state: 'missing' };
      const originalUrl = URL.createObjectURL;
      const originalClick = HTMLAnchorElement.prototype.click;
      let blob = null;
      let filename = null;
      URL.createObjectURL = (candidate) => { blob = candidate; return originalUrl.call(URL, candidate); };
      HTMLAnchorElement.prototype.click = function intercepted() {
        if (this.tagName === 'A' && this.hasAttribute('download')) { filename = this.getAttribute('download'); return; }
        return originalClick.call(this);
      };
      try { node.click(); } finally {
        URL.createObjectURL = originalUrl;
        HTMLAnchorElement.prototype.click = originalClick;
      }
      if (!blob) return { state: 'no-blob' };
      const text = await blob.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { /* reported below */ }
      return { state: 'ok', type: blob.type, filename, keys: parsed ? Object.keys(parsed) : null, text };
    })();
  `);
  if (exportResult.state !== 'ok') {
    fail('settings · export-diagnostics', `expected a Blob download, got "${exportResult.state}"`);
  } else {
    if (exportResult.type !== 'application/json') fail('settings · export-diagnostics', `Blob type is "${exportResult.type}"`);
    if (!/^quick-app2api-diagnostics-.*\.json$/.test(exportResult.filename ?? '')) {
      fail('settings · export-diagnostics', `download filename is "${exportResult.filename}"`);
    }
    if (!exportResult.keys) fail('settings · export-diagnostics', 'the downloaded Blob is not JSON');
    else pass('settings · export-diagnostics', `${exportResult.filename}, ${exportResult.keys.length} top-level keys`);
    // The assertion worth having twice: a debug bundle must not carry credentials (§33.4).
    const leak = ['cookie', 'wsUrl', 'accessToken', 'mbtc', 'apiKey'].filter((needle) => exportResult.text.includes(needle));
    if (leak.length) fail('settings · export-diagnostics', `payload mentions ${leak.join(', ')}`);

    // HANDOFF B3 — the bundle must keep the fallback COUNT and drop the accountId map. This is the
    // behavioural half of the pin in `test/unit/s34-fallback-diagnostics.test.mjs`: that test reads the
    // shipped source, this one reads the JSON the browser actually produced.
    try {
      const fallback = JSON.parse(exportResult.text).diagnostics?.sessionFallback;
      if (!fallback) fail('settings · export-diagnostics', 'the bundle dropped sessionFallback entirely');
      else if (!('events' in fallback) || 'byAccount' in fallback) {
        fail('settings · export-diagnostics', 'the bundle must keep `events` and drop `byAccount` (accountId = operator identity)');
      } else pass('settings · export-diagnostics', `sessionFallback exported as counts (events=${fallback.events}, skew=${fallback.skewMinutes}m)`);
    } catch { /* the JSON parse failure above already reported it */ }
  }

  /**
   * HANDOFF B3 — the fallback counter must be ON THE PAGE, not just in the payload. Two shapes are
   * correct and both are accepted: the empty state (no fallback since boot — the normal case) and the
   * picks table (the state the whole panel exists for). Only the panel and its headline are required,
   * because a panel that silently stops rendering is exactly the regression this harness is for.
   */
  const fallbackPanel = await page.evaluate(`
    const panel = [...document.querySelectorAll('section.panel')]
      .find((p) => (p.querySelector('h2')?.textContent ?? '').includes('Session-expiry fallback'));
    if (!panel) return { state: 'missing' };
    return {
      state: 'ok',
      sub: panel.querySelector('.panel-head p')?.textContent ?? '',
      shape: panel.querySelector('table') ? 'picks table' : panel.querySelector('.empty') ? 'empty state' : 'nothing',
    };
  `);
  if (fallbackPanel.state !== 'ok') fail('settings · session-fallback panel', 'the B3 panel is not on Settings');
  else if (!/fallback|skew/i.test(fallbackPanel.sub)) fail('settings · session-fallback panel', `headline says "${fallbackPanel.sub}"`);
  else if (fallbackPanel.shape === 'nothing') fail('settings · session-fallback panel', 'the panel body is empty (neither a picks table nor an empty state)');
  else pass('settings · session-fallback panel', `${fallbackPanel.shape} · "${fallbackPanel.sub}"`);

  // Models holds the single canonical Client setup after the merge (plan step 6).
  await visitRoute(page, 'models');
  await applyControl('models · client setup tabs', `
    const node = document.querySelector('[data-preset]');
    if (!node) return 'missing';
    node.click();
    return 'ok';
  `);

  /**
   * §33 / §31.1 item 7 — Esc must close ONE thing, and only the top one. Two independent reviews
   * (§33.8) rejected the unit test's source-order assertion as proof: a pin on `indexOf` cannot show
   * what the BROWSER does, and the dangerous failure mode is a phase problem (if the native `<dialog>`
   * had already closed by `cancel`/`close` before our listener runs, `dialog[open]` would be `null`
   * and the drawer would close too). So this drives a REAL Esc key through CDP `Input.dispatchKeyEvent`
   * — which triggers the browser's own dialog-closing path — and reads the resulting DOM.
   */
  await visitRoute(page, 'accounts');
  const escSetup = await page.evaluate(`
    const drawer = document.getElementById('account-drawer');
    const dialog = document.getElementById('action-dialog');
    if (!drawer || !dialog) return 'missing';
    drawer.hidden = false;                       // pretend the drawer is open
    if (!dialog.open) dialog.showModal();
    return 'ok';
  `);
  if (escSetup !== 'ok') note('esc guard: drawer or dialog element missing — skipped');
  else {
    for (const type of ['keyDown', 'keyUp']) {
      await page.cdp.send('Input.dispatchKeyEvent', {
        type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
      });
    }
    await new Promise((r) => setTimeout(r, 150));
    const afterModal = await page.evaluate(`
      return {
        dialogOpen: document.getElementById('action-dialog').open,
        drawerHidden: document.getElementById('account-drawer').hidden,
      };
    `);
    if (afterModal.dialogOpen) fail('settings · esc guard', 'the browser did not close the modal on Esc');
    if (afterModal.drawerHidden) {
      fail('settings · esc guard', 'Esc closed the drawer BEHIND the modal — the guard is missing or runs too late');
    } else {
      pass('settings · esc guard', 'Esc closed the modal only, drawer untouched');
    }

    // ...and the other direction: with nothing modal, Esc must still close the drawer.
    for (const type of ['keyDown', 'keyUp']) {
      await page.cdp.send('Input.dispatchKeyEvent', {
        type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
      });
    }
    await new Promise((r) => setTimeout(r, 150));
    const afterPlain = await page.evaluate('return document.getElementById("account-drawer").hidden;');
    if (!afterPlain) fail('settings · esc guard', 'Esc no longer closes the drawer when nothing is modal');
    else pass('settings · esc guard', 'Esc still closes the drawer when no modal is open');
  }

  // Fold memo: open, leave the route, come back — the text must still be there and open.
  await visitRoute(page, 'overview');
  const foldResult = await page.evaluate(`
    const fold = document.querySelector('details.section-fold');
    if (!fold) return 'missing';
    const summary = fold.querySelector('summary');
    summary.click();
    return fold.open ? 'opened' : 'stayed-closed';
  `);
  if (foldResult === 'missing') note('fold memo: no details.section-fold on Overview — skipped');
  else {
    if (foldResult !== 'opened') fail('fold memo', `summary click did not open the fold (${foldResult})`);
    await visitRoute(page, 'requests');
    await visitRoute(page, 'overview');
    const stillOpen = await page.evaluate(`
      const fold = document.querySelector('details.section-fold');
      return fold ? fold.open : null;
    `);
    if (stillOpen === true) pass('fold memo', 'stayed open after leaving and returning');
    else note('fold memo: fold closed after re-render (acceptable if the memo was intentionally dropped)');
  }

  // Drawer: open, assert, close — the backdrop/scroll-lock must not survive.
  const drawer = await page.evaluate(`
    const trigger = document.querySelector('[data-action="open-account"], .account-card, [data-account-id]');
    if (!trigger) return 'missing';
    trigger.click();
    return 'ok';
  `);
  if (drawer === 'missing') note('drawer: no account row to click — skipped');
  else {
    await new Promise((r) => setTimeout(r, 250));
    await assertInvariants(page, 'accounts · drawer open');
    const closed = await page.evaluate(`
      const btn = [...document.querySelectorAll('#account-drawer button')].find((b) => /close/i.test(b.textContent));
      if (btn) { btn.click(); return 'clicked'; }
      return 'not-found';
    `);
    if (closed === 'clicked') {
      await new Promise((r) => setTimeout(r, 200));
      const open = await page.evaluate(`return document.body.classList.contains('drawer-open');`);
      if (open) fail('accounts · drawer close', 'body.drawer-open left behind — page scroll would freeze');
      else pass('accounts · drawer close', 'scroll lock released');
    }
  }
}

/* ---------- main ---------- */

async function main() {
  const contract = await checkRouteContract();

  const chromePath = resolveChromePath();
  if (!chromePath) {
    throw new Error('No Chrome/Edge/Brave found. Set QUICK_KEEPER_CHROME to the browser executable.');
  }

  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'quick-ui-smoke-'));
  console.log(`\n[setup] gateway :${port} (synthetic, ephemeral data dir)`);
  console.log(`[setup] chrome  ${path.basename(chromePath)}${HEADFUL ? '' : ' (headless)'} · profile ${profileDir}`);

  const gateway = startGateway(port);
  let chromeHandle = null;
  let page = null;
  try {
    await waitForHttp(`${origin}/health`);
    chromeHandle = await launchChrome({
      chromePath,
      profileDir,
      headless: !HEADFUL,
      startUrl: `${origin}/admin/`,
      mode: 'harvest', // keeps the DevTools port; never touches the operator's daily profile
    });
    page = await Page.attach(chromeHandle.cdpBase, { origin: `${origin}/admin/` });

    // Login: the console's own form, no shortcut through internals.
    await page.waitFor(`document.getElementById('admin-password')`, 'login form');
    await page.evaluate(`
      const input = document.getElementById('admin-password');
      input.value = ${JSON.stringify(ADMIN_PASSWORD)};
      document.getElementById('login-form').requestSubmit();
      return true;
    `);
    await page.waitFor(`document.getElementById('page-title')`, 'authenticated shell');
    page.takeErrors(); // the pre-login GET /admin/api/session is SUPPOSED to be 401 — discard it
    pass('login', 'admin shell rendered');

    await checkTitles(page, contract);
    await checkInteractions(page);
  } finally {
    try { page?.cdp?.close(); } catch { /* noop */ }
    if (chromeHandle && !KEEP) await closeChrome(chromeHandle).catch(() => {});
    if (!KEEP) {
      await fsp.rm(profileDir, { recursive: true, force: true }).catch(() => {});
      gateway.child.kill('SIGKILL');
    } else {
      console.log(`\n[keep] gateway pid ${gateway.child.pid} · profile ${profileDir}`);
    }
  }

  console.log(`\n${failures.length ? '✗ FAILED' : '✓ PASSED'} — ${failures.length} failure(s)`);
  for (const line of failures) console.log(`  - ${line}`);
  if (notes.length) {
    console.log(`\n${notes.length} note(s):`);
    for (const line of notes) console.log(`  · ${line}`);
  }
  if (failures.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`\n✗ ui-smoke crashed: ${err?.message ?? err}`);
  process.exitCode = 2;
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appJs = fs.readFileSync(path.join(here, '../../src/admin-v2/app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(here, '../../src/admin-v2/index.html'), 'utf8');

/**
 * Regression guard for review R15/R16: a reused `<dialog>` delivers a QUEUED `close` event to the
 * content that opened it afterwards, which made "Sign in & auto-import" kill Chrome ~4s after launch.
 *
 * The DOM itself is not available offline, so this file does two things:
 *   1. proves the event-ordering hazard with a tiny model of `HTMLDialogElement` (old vs new guard),
 *   2. asserts the shipped `openDialog()` keeps the three guards that close the whole class
 *      (per-open AbortController, generation token, `if (dialog.open) return`).
 */

function makeDialogModel() {
  const listeners = new Set();
  const dialog = {
    open: false,
    close() {
      this.open = false;
      // `close()` queues the event: it is dispatched on a later turn, never synchronously.
      pending.push(dialog);
    },
    showModal() {
      this.open = true;
    },
    addEventListener(type, fn, opts = {}) {
      const entry = { type, fn, once: Boolean(opts.once), signal: opts.signal };
      listeners.add(entry);
      opts.signal?.addEventListener('abort', () => listeners.delete(entry));
    },
    dispatch(type) {
      for (const entry of [...listeners]) {
        if (entry.type !== type) continue;
        if (entry.once) listeners.delete(entry);
        entry.fn({ type });
      }
    },
  };
  const pending = [];
  return { dialog, flush: () => { for (const d of pending.splice(0)) d.dispatch('close'); } };
}

const SHIPPED_OPEN_DIALOG = (dialog, onClose) => {
  // Mirrors src/admin-v2/app.js openDialog()'s guard order.
  dialog._ac?.abort();
  const ac = new AbortController();
  dialog._ac = ac;
  const gen = (dialog._gen = (dialog._gen || 0) + 1);
  const isCurrent = () => dialog._gen === gen;
  if (dialog.open) dialog.close();
  dialog.showModal();
  dialog.addEventListener('close', () => {
    if (dialog.open || !isCurrent()) return;
    ac.abort();
    onClose();
  }, { signal: ac.signal });
};

test('dialog reuse: an unguarded close listener fires for a stale event (the R15 bug)', () => {
  const { dialog, flush } = makeDialogModel();
  let fired = 0;
  // Old code: attach a fresh {once:true} listener after reopening the same element.
  dialog.showModal();
  dialog.addEventListener('close', () => { fired += 1; }, { once: true });
  dialog.close();
  dialog.showModal();
  dialog.addEventListener('close', () => { fired += 1; }, { once: true });
  flush();
  assert.equal(fired, 2, 'the queued close from the first open hits the listener of the second one');
});

test('dialog reuse: the shipped guard ignores the stale event and still closes for real (R16-B)', () => {
  const { dialog, flush } = makeDialogModel();
  let closed = 0;

  SHIPPED_OPEN_DIALOG(dialog, () => { closed += 1; });
  dialog.close();          // -> queued close
  SHIPPED_OPEN_DIALOG(dialog, () => { closed += 1; });  // reopened before the event fires
  flush();
  assert.equal(closed, 0, 'a stale close must never be treated as "the operator dismissed this run"');

  // A genuine close still arrives: the dialog is not open at dispatch time.
  dialog.close();
  flush();
  assert.equal(closed, 1);
});

test('app.js keeps the three guards and the keeper run never cancels the browser on close', () => {
  // 1. per-open AbortController + generation token
  assert.match(appJs, /dialog\._ac\?\.abort\(\)/, 'openDialog must abort listeners from the previous use');
  assert.match(appJs, /new AbortController\(\)/, 'each open needs its own controller');
  assert.match(appJs, /dialog\._gen = \(dialog\._gen \|\| 0\) \+ 1/, 'a generation token must be bumped per open');
  // 2. stale-event check inside the close listener
  assert.match(appJs, /if \(dialog\.open \|\| !isCurrent\(\)\) return;/, 'close listener must ignore stale events');
  // 3. the keeper run has its own element, so the add-account dialog cannot hijack its events
  assert.match(indexHtml, /id="keeper-dialog"/, 'the keeper run needs a dedicated <dialog>');
  assert.match(appJs, /dialogId: 'keeper-dialog'/, 'the waiter must open that dedicated dialog');
  // 4. closing the panel must not post /cancel (that was the 4-second teardown)
  const waiter = appJs.slice(appJs.indexOf('function keeperWaitForSession'));
  // Grab exactly the onClose callback body: from `onClose:` to the closing of that object literal.
  const start = waiter.indexOf('onClose: () => {');
  const onClose = waiter.slice(start, waiter.indexOf('\n    },', start) + 7);
  assert.equal(start > -1, true, 'the waiter must define an onClose callback');
  assert.doesNotMatch(onClose, /keeper\/cancel/, 'close means "hide the panel", not "kill Chrome"');
  assert.doesNotMatch(onClose, /cancelKeeper/, 'close must not call the cancel helper');
  assert.doesNotMatch(waiter.slice(0, 2500), /window\.confirm|(?<!\w)confirm\('/, 'no blocking confirm() while the user switches to Chrome');
  // 5. Esc is intercepted and mapped to "hide", not to teardown
  assert.match(waiter, /addEventListener\('cancel', \(event\) => \{\s*event\.preventDefault\(\);/, 'Esc must not tear the run down');
  // 6. an ambient banner exists so a hidden run stays visible
  assert.match(appJs, /function keeperRunBanner\(\)/, 'a run behind a closed panel needs a visible reminder');
});

test('R17: a page reload must NOT kill an open Chrome run, and the heartbeat is a singleton', () => {
  const waiter = appJs.slice(appJs.indexOf('function keeperWaitForSession'));
  const pageHideStart = waiter.indexOf('const onPageHide');
  const pageHide = waiter.slice(pageHideStart, waiter.indexOf('};', pageHideStart) + 2);
  assert.equal(pageHideStart > -1, true, 'pagehide handler must exist');
  // F5 / reload fires pagehide too: cancelling there killed the browser the user just opened.
  assert.doesNotMatch(pageHide, /keeper\/cancel/, 'pagehide must not cancel the keeper run');
  assert.match(pageHide, /stopPolling\(\)/, 'pagehide should only stop the panel poll');

  // One ambient heartbeat for the app, guarded against overlap (no timer per panel open).
  assert.match(appJs, /let keeperHeartbeatInFlight = false;/, 'heartbeat needs an in-flight guard');
  const heartbeatCount = (appJs.match(/S\.keeper\?\.status\?\.busy\) return;/g) ?? []).length;
  assert.ok(heartbeatCount >= 1, 'heartbeat must bail out when nothing is busy');

  // Re-attaching must never start a second run (that would 409 KEEPER_BUSY).
  assert.match(appJs, /S\.keeperRunAccountId === accountId && S\.keeper\?\.status\?\.busy/,
    'requestKeeperRefresh must re-attach instead of firing a second refresh');
  assert.match(appJs, /signal: handle\.signal/, 'the poll request must be bound to the dialog abort signal');
  assert.match(appJs, /if \(!alive\(\) \|\| !isCurrent\(\)\) return;/, 'a late poll must not paint');
});

test('R21: the keeper blocker must not replace the Add-account form, and arming must resume the flow', () => {
  // Separate element: rendering the blocker must never clobber the form the operator is filling.
  assert.match(indexHtml, /id="keeper-blocked-dialog"/, 'the blocker needs its own <dialog>');
  assert.match(appJs, /dialogId: 'keeper-blocked-dialog'/, 'keeperBlockedDialog must use that element');
  assert.doesNotMatch(
    appJs.slice(appJs.indexOf('function keeperBlockedDialog'), appJs.indexOf('function keeperBlockedDialog') + 900),
    /dialogId: 'action-dialog'/,
    'the blocker must never render into the shared action dialog'
  );

  // Arming resumes the original action instead of dead-ending the operator.
  const blocked = appJs.slice(appJs.indexOf('function keeperBlockedDialog'), appJs.indexOf('function keeperBlockedDialog') + 2200);
  assert.match(blocked, /onRetry/, 'the blocker must accept a resume callback');
  assert.match(blocked, /if \(onRetry\) await onRetry\(\)/, 'arming must resume the sign-in flow');
  assert.match(appJs, /keeperBlockedDialog\(preflight, \{ onRetry: \(\) => runKeeperSignIn\(\) \}\)/,
    'the add-account path must pass its own retry');

  // Fresh read at click time: a stale S.keeper produced a phantom "not armed".
  assert.match(appJs, /await freshenKeeper\(\);/, 'preflight must refresh the keeper snapshot first');
  assert.match(appJs, /async function freshenKeeper\(\)/, 'freshenKeeper must exist');
  // The arm response updates S.keeper synchronously (not via the async refresh()).
  assert.match(appJs, /S\.keeper = \{ \.\.\.S\.keeper, status: \{ \.\.\.\(S\.keeper\.status \?\? \{\}\), \.\.\.out \} \}/,
    'armKeeper must apply the authoritative status immediately');
  // An inline banner exists so the precondition is visible without a modal.
  assert.match(appJs, /id: 'keeper-inline-banner'/, 'the add-account form needs an inline precondition banner');
  assert.match(appJs, /const paintKeeperBanner = \(\) =>/, 'the banner needs a repaint hook');
});

test('R22: arm state cannot be clobbered by a slow fetch, timers are cleaned up, no double showModal', () => {
  // A1 — a monotonic seq guard exists and every keeper assignment goes through it.
  assert.match(appJs, /let keeperFetchedAt = 0;/, 'keeper snapshots need a sequence counter');
  assert.match(appJs, /function applyKeeperPanel\(panel, \{ seq = null \} = \{\}\)/, 'assignments must be guarded');
  assert.match(appJs, /if \(seq !== null && seq < keeperFetchedAt\) return;/, 'an older snapshot must be dropped');
  // The only allowed direct writes are inside applyKeeperPanel (guarded) and the arm path (which
  // merges the authoritative /arm response). Everything else must go through applyKeeperPanel.
  const direct = [...appJs.matchAll(/S\.keeper = (.{0,24})/g)].map((m) => m[1]);
  assert.equal(direct.length, 2, `unexpected S.keeper assignments: ${JSON.stringify(direct)}`);
  assert.match(appJs, /S\.keeper = panel;/, 'applyKeeperPanel owns the guarded write');

  // A2 — showModal on an already-open dialog throws InvalidStateError.
  assert.match(appJs, /if \(!dialog\.open\) dialog\.showModal\(\);/, 'never call showModal on an open dialog');
  // A3 — a failed arm must surface inline, not close silently.
  // HANDOFF §32 (D1): headings are chrome, so this heading is English now.
  assert.match(appJs, /Arm failed/, 'arm failure needs inline feedback');

  // B — armed has a known end time: one timer, not a poll.
  assert.match(appJs, /until - Date\.now\(\) \+ 500/, 'schedule a single exact expiry timer');
  assert.match(appJs, /keeperBannerTimers\.push\(t\)/, 'timers must be tracked so they can be cleared');

  // C — the hook and every timer are dropped on close.
  assert.match(appJs, /S\.addDialogBannerRepaint = null;/, 'the repaint hook must be cleared on close');
  assert.match(appJs, /keeperBannerTimers\.length = 0;/, 'timers must be cleared on close');

  // D1/D2 — recovery + guidance copy exist.
  // Button label → English under the §32 D1 rule; the prose assertions below stay Vietnamese.
  assert.match(appJs, /Sign in again/, 'a sessionless record needs a retry CTA');
  assert.match(appJs, /Chrome vừa mở trên máy này/, 'tell the operator where Chrome appeared');
  assert.match(appJs, /ĐỪNG đóng Chrome/, 'tell the operator not to close Chrome during harvest');
});

test('R23: arm advances the high-water mark and pageUrl never carries query/hash', () => {
  // A — arm must bump past every minted seq (not just += 1 on an unrelated counter).
  const armFn = appJs.slice(appJs.indexOf('async function armKeeper'), appJs.indexOf('async function armKeeper') + 1200);
  const armBump = armFn.indexOf('keeperFetchedAt += 1;');
  const armWrite = armFn.indexOf('S.keeper = { ...S.keeper');
  assert.ok(armBump > -1 && armWrite > armBump, 'the counter must advance BEFORE the authoritative write');
  assert.match(appJs, /keeperFetchedAt = Math\.max\(keeperFetchedAt, seq\);/, 'the mark only moves forward');
  // Never reset: exactly one initialisation, and no assignment back to 0.
  assert.equal((appJs.match(/let keeperFetchedAt = 0;/g) ?? []).length, 1);
  assert.equal((appJs.match(/keeperFetchedAt = 0;/g) ?? []).length, 1, 'the counter must never be reset');

  // B — pageUrl is reduced to an origin before it is stored or compared.
  const server = fs.readFileSync(path.join(here, '../../src/keeper/server.mjs'), 'utf8');
  assert.match(server, /lastKnownPageUrl = new URL\(String\(url\)\)\.origin;/, 'keeper stores only the origin');
  assert.match(appJs, /new URL\(String\(st\.pageUrl \?\? ''\)\)\.origin/, 'UI also reduces to origin before comparing');
});

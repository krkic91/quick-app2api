/**
 * HANDOFF B3 — `sessionFallbackStats` must reach the operator, not just a test.
 *
 * WHY THIS FILE EXISTS
 * §34.14 added a second routing pass: when EVERY eligible account is inside the 15-minute session skew,
 * the pool uses the longest-lived session instead of answering `503 NO_AVAILABLE_ACCOUNTS`. That is the
 * right behaviour, but it is also the one number that decides whether the skew or the harvest schedule
 * (HANDOFF B4) has to change — and it was reachable only by reading `src/gateway/pool.mjs` or a unit
 * test. A counter nobody can see is a counter that cannot inform a decision.
 *
 * WHAT IS PINNED, and why these three cases:
 *  1. the endpoint shape BEFORE any fallback — a missing field must not be indistinguishable from
 *     "zero events" in the UI, so `events: 0`, `byAccount: {}` and the live skew (`skewMinutes`) are
 *     asserted, not just "the key exists";
 *  2. the wiring AFTER a real fallback — `planRetry` bumps the counter and the NEXT diagnostics read
 *     shows it, keyed by the account that was actually picked. This is the assertion that catches a
 *     copy of the stats object instead of the object itself;
 *  3. the UI/export split — the panel shows the per-account map, the exported bundle must not (an
 *     accountId resolves to an operator identity in the vault, and the bundle gets pasted into chats).
 *     `app.js` is a browser module and cannot be imported here, so — like `test/unit/s33-guards.test.mjs`
 *     — the shipped source is read and pinned.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool, planRetry, resetSessionFallbackState } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { AdminSecurity } from '../../src/gateway/security.mjs';
import { createGatewayServer } from '../../src/server.mjs';
import { createSyntheticQuickSuite } from '../../src/quick-wire/synthetic-adapter.mjs';
import { createAccountRecord, DEFAULT_SESSION_SKEW_MS } from '../../src/gateway/state.mjs';
import { listenLocal, fetchLoopback } from '../helpers/loopback.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const appJs = (await fsp.readFile(path.join(repoRoot, 'src/admin-v2/app.js'), 'utf8')).replace(/\r\n?/g, '\n');

/** The smallest gateway that serves the admin API: passwordless loopback bootstrap, no vault, no keeper. */
async function startGateway() {
  const synthetic = createSyntheticQuickSuite();
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-a', { label: 'account A', credentials: { accessToken: 'tok-a' } });
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });
  const server = createGatewayServer({
    provider,
    pool,
    apiKeys: ['static-key-1'],
    adminSecurity: new AdminSecurity({ adminPassword: '', allowRemote: false }),
    sessionVault: null,
  });
  const { url } = await listenLocal(server);
  const session = await fetchLoopback(`${url}/admin/api/session`);
  assert.equal(session.status, 200, 'passwordless loopback bootstrap must work for this fixture');
  const cookie = session.headers.get('set-cookie').split(';')[0];
  return {
    url,
    get: (route) => fetchLoopback(`${url}${route}`, { headers: { Cookie: cookie, Origin: url } }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** A candidate the routing predicate actually reads (same shape `createAccountRecord` ships). */
function candidate(accountId, expiresInMs) {
  const base = createAccountRecord(accountId, { label: accountId });
  return {
    ...base,
    authState: 'signed_in',
    credentials: {
      ...base.credentials,
      cookieSession: true,
      wsUrl: 'wss://quick.aws.com/x',
      sessionExpiresAt: Date.now() + expiresInMs,
    },
    runtime: { ...base.runtime, inFlight: 0 },
  };
}

test('HANDOFF B3: /admin/api/diagnostics exposes the fallback counter, the map and the live skew', async () => {
  resetSessionFallbackState();
  const gw = await startGateway();
  try {
    const res = await gw.get('/admin/api/diagnostics');
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.ok(body.sessionFallback, 'the endpoint must carry the fallback block, not just the pool module');
    assert.equal(body.sessionFallback.events, 0, 'a fresh process has not overruled the skew yet');
    assert.deepEqual(body.sessionFallback.byAccount, {}, 'no picks, no map — not `null` and not missing');
    assert.equal(
      body.sessionFallback.skewMinutes,
      Math.round(DEFAULT_SESSION_SKEW_MS / 60_000),
      'the number is only interpretable next to the skew it overruled',
    );
    // The rest of the diagnostics block must survive: this is an additive field, not a rewrite.
    assert.equal(typeof body.globalInFlight, 'number');
    assert.ok(body.requestJournal, 'the pre-existing diagnostics fields must still be there');
  } finally {
    await gw.close();
  }
});

test('HANDOFF B3: a real fallback shows up on the next diagnostics read, keyed by the picked account', async () => {
  resetSessionFallbackState();
  const gw = await startGateway();
  try {
    // Two accounts, both inside the skew, different remaining lifetimes: pass 2 must pick the longer one.
    const candidates = [candidate('acc-short', 2 * 60_000), candidate('acc-long', 9 * 60_000)];
    const plan = planRetry({ candidates, model: 'quick-standard', attemptedAccounts: new Set() });
    assert.equal(plan.action, 'select', 'this fixture is only meaningful if the fallback actually served');
    assert.equal(plan.accountId, 'acc-long');

    const body = await (await gw.get('/admin/api/diagnostics')).json();
    assert.equal(body.sessionFallback.events, 1, 'a read that copies the stats at boot would still show 0');
    assert.equal(body.sessionFallback.byAccount['acc-long'], 1);
    assert.equal(body.sessionFallback.byAccount['acc-short'], undefined, 'only the account that was used is counted');
  } finally {
    resetSessionFallbackState();
    await gw.close();
  }
});

test('HANDOFF B3: the Settings fold renders the panel, and the export keeps the count but drops the map', () => {
  // 1. The panel is wired into the diagnostics content (a function that is never called renders nothing).
  assert.match(appJs, /^\s*sessionFallbackPanel\(diagnostics\),$/m, 'diagnosticsContent must render the fallback panel');
  assert.match(appJs, /function sessionFallbackPanel\(diagnostics\) \{/, 'one named builder, so the pin has a target');
  const panelStart = appJs.indexOf('function sessionFallbackPanel(diagnostics) {');
  const panelBody = appJs.slice(panelStart, appJs.indexOf('\n}\n', panelStart));
  assert.match(panelBody, /diagnostics\.sessionFallback \?\? \{\}/, 'the panel reads the field the server now sends');
  assert.match(panelBody, /byAccount \?\? \{\}/, 'the concentration reading (per-account picks) must be on screen');

  // 2. The export is the one path that leaves the machine: count only, never the accountId map.
  const exportStart = appJs.indexOf('function diagnosticsExport(');
  assert.ok(exportStart > -1, 'the export payload builder must still exist');
  const exportBody = appJs.slice(exportStart, appJs.indexOf('\n}', exportStart) + 2);
  assert.match(exportBody, /accountsTouched: Object\.keys\(/, 'the bundle keeps HOW MANY accounts were touched');
  assert.doesNotMatch(
    exportBody,
    /sessionFallback:\s*S\.diagnostics\?\.sessionFallback\b/,
    'the bundle must not embed the raw map — an accountId identifies the operator in the vault',
  );
});

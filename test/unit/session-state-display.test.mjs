import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveSessionStatus, toUsableEpochMs } from '../../src/quick-wire/session-status.mjs';
import { SessionVault } from '../../src/quick-wire/session-capture.mjs';
import { createAccountRecord, serializeCredentials, isAccountEligible } from '../../src/gateway/state.mjs';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { AdminSecurity } from '../../src/gateway/security.mjs';
import { createGatewayServer } from '../../src/server.mjs';
import { createSyntheticQuickSuite } from '../../src/quick-wire/synthetic-adapter.mjs';
import { listenLocal, fetchLoopback } from '../helpers/loopback.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const NOW = 1_800_000_000_000;
const MIN = 60_000;
const HOUR = 60 * MIN;

test('HANDOFF A: resolveSessionStatus keeps inclusive boundaries and validates epoch-ms', () => {
  const at = (delta, extra = {}) => resolveSessionStatus(
    { sessionExpiresAt: NOW + delta, ...extra },
    { now: NOW, soonMs: HOUR },
  );
  assert.equal(at(-1).state, 'expired', 'already expired');
  assert.equal(at(0).state, 'expired', 'the boundary is inclusive (`<= now`)');
  assert.equal(at(1).state, 'expiring');
  assert.equal(at(HOUR).state, 'expiring', 'the warning boundary is inclusive');
  assert.equal(at(HOUR + 1).state, 'live');
  assert.equal(at(12 * HOUR).state, 'live');

  for (const value of [null, undefined, '', NaN, 0, -1, 'soon', {}, [], 1_800_000_000, 1.8e16, 1.8e9]) {
    const out = resolveSessionStatus({ sessionExpiresAt: value }, { now: NOW });
    assert.equal(out.state, 'unknown', `value ${String(value)} must be unknown, never expired/live`);
    assert.equal(out.effectiveExpiresAt, null);
    assert.equal(out.expirySource, null);
  }
  assert.equal(toUsableEpochMs(NOW), NOW);
  // Numeric strings (a JSON round-trip) are still usable once, never as seconds.
  assert.equal(toUsableEpochMs(String(NOW)), NOW);
  assert.equal(toUsableEpochMs(1_800_000_000), null);
});

test('HANDOFF A: resolveSessionStatus combines the two expiry sources with the earlier one winning', () => {
  const fromSession = resolveSessionStatus(
    { expiresAt: NOW + 2 * HOUR, sessionExpiresAt: NOW + HOUR },
    { now: NOW, soonMs: HOUR / 2 },
  );
  assert.equal(fromSession.effectiveExpiresAt, NOW + HOUR);
  assert.equal(fromSession.expirySource, 'session');
  assert.equal(fromSession.state, 'live');

  const fromCookie = resolveSessionStatus(
    { expiresAt: NOW - 1, sessionExpiresAt: NOW + 2 * HOUR },
    { now: NOW, soonMs: HOUR },
  );
  assert.equal(fromCookie.effectiveExpiresAt, NOW - 1);
  assert.equal(fromCookie.expirySource, 'cookie');
  assert.equal(fromCookie.state, 'expired');

  // Only one source present is the common keeper case (`expiresAt` is null for harvested cookies).
  const onlySession = resolveSessionStatus({ expiresAt: null, sessionExpiresAt: NOW + 20 * MIN }, { now: NOW });
  assert.equal(onlySession.state, 'expiring');
  assert.equal(onlySession.expirySource, 'session');
});

test('HANDOFF A: vault describe()/stats() report expired/expiring/unknown without changing hydrate()', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-session-state-'));
  const warn = console.warn;
  console.warn = () => {};
  try {
    let current = NOW;
    const vault = new SessionVault({ dataDir: dir, now: () => current });
    const cookie = 'aws-ds-access-token=SECRET; qs-nonce=N1';

    await vault.put('acc-live', { cookieHeader: cookie, sessionExpiresAt: NOW + 6 * HOUR });
    await vault.put('acc-expiring', { cookieHeader: cookie, sessionExpiresAt: NOW + 2 * HOUR });
    // Expired keeper-harvested session: cookie-header expiry is null, only sessionExpiresAt says dead.
    const expired = await vault.put('acc-expired', { cookieHeader: cookie, sessionExpiresAt: NOW - HOUR });
    await vault.put('acc-unknown', { cookieHeader: cookie });
    // Move the clock 90 minutes: acc-expiring (2h from t0) now has 30 minutes left.
    current = NOW + 90 * MIN;
    assert.equal(expired.sessionState, 'expired');
    assert.equal(expired.effectiveExpiresAt, NOW - HOUR);
    assert.equal(expired.expirySource, 'session');
    assert.equal(expired.sessionExpired, true);
    assert.equal(expired.expired, false, 'the legacy cookie-header field stays untouched (null expiresAt)');

    const stats = await vault.stats();
    assert.equal(stats.stored, 4);
    assert.equal(stats.expired, 0, 'legacy count is unchanged for compatibility');
    assert.equal(stats.effectiveExpired, 1, 'effective count catches the keeper-harvested expired session');
    assert.equal(stats.expiringSoon, 1);
    assert.equal(stats.unknownExpiry, 1);

    // C4 remains intact: hydrate() still rejects only the cookie-header expiry branch, so an
    // expired-by-metadata entry is still hydratable (routing soft-skip decides, not auth).
    const hydrated = await vault.hydrate('acc-expired');
    assert.equal(hydrated.sessionExpiresAt, NOW - HOUR);
    assert.equal((await vault.describe('acc-expired')).sessionState, 'expired');
  } finally {
    console.warn = warn;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('HANDOFF A: expired session metadata never persists into credentials serialization', () => {
  const rec = createAccountRecord('acc-1', { label: 'one' });
  rec.credentials = {
    ...rec.credentials,
    cookieSession: true,
    cookieHeader: 'a=b',
    wsUrl: 'wss://quick.aws.com/x',
    sessionExpiresAt: NOW + HOUR,
  };
  const serialized = serializeCredentials(new Map([['acc-1', rec]]));
  assert.equal(JSON.stringify(serialized).includes('sessionExpiresAt'), false,
    'C3: the RAM mirror must never reach credentials.json');
});

test('HANDOFF A: accounts + sessions APIs expose sessionState, keep authState AWS-owned, and /ready excludes expired', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-session-api-'));
  const synthetic = createSyntheticQuickSuite();
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-live', { label: 'live', credentials: { accessToken: 't1' } });
  await accounts.addAccount('acc-expired', { label: 'expired', credentials: { accessToken: 't2' } });
  await accounts.addAccount('acc-none', { label: 'none', credentials: { accessToken: 't3' } });
  // Simulate the RAM mirror hydrateStoredSessions writes at boot (memory-only).
  accounts.getAccount('acc-live').credentials.sessionExpiresAt = Date.now() + 6 * HOUR;
  accounts.getAccount('acc-expired').credentials.sessionExpiresAt = Date.now() - HOUR;
  accounts.getAccount('acc-none').credentials.liveRequired = true; // sessionless, excluded from routing

  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });
  const sessionVault = new SessionVault({ dataDir });
  const warn = console.warn;
  console.warn = () => {};
  try {
    // Vault records are written with real timestamps because the HTTP handlers read the vault clock.
    const now = Date.now();
    await sessionVault.put('acc-live', {
      cookieHeader: 'aws-ds-access-token=SECRET; qs-nonce=N',
      sessionExpiresAt: now + 6 * HOUR,
    });
    await sessionVault.put('acc-expired', {
      cookieHeader: 'aws-ds-access-token=SECRET; qs-nonce=N',
      sessionExpiresAt: now - HOUR,
    });

    const server = createGatewayServer({
      provider,
      pool,
      apiKeys: ['static-key'],
      adminSecurity: new AdminSecurity({ adminPassword: '', allowRemote: false }),
      sessionVault,
    });
    const { url: baseUrl } = await listenLocal(server);
    const sessionRes = await fetchLoopback(`${baseUrl}/admin/api/session`, { headers: { origin: baseUrl } });
    const setCookie = String(sessionRes.headers.get('set-cookie') ?? '').split(';')[0];
    const admin = (pathname) => fetchLoopback(`${baseUrl}${pathname}`, {
      headers: { cookie: setCookie, origin: baseUrl },
    });

    try {
      const sessions = await (await admin('/admin/api/sessions')).json();
      const byId = Object.fromEntries(sessions.sessions.map((row) => [row.accountId, row]));
      assert.equal(sessions.effectiveExpired, 1);
      assert.equal(byId['acc-expired'].sessionState, 'expired');
      assert.equal(byId['acc-live'].sessionState, 'live');
      assert.equal('sessionState' in byId['acc-none'], false, 'no vault entry -> stored:false, no state');

      const accountsBody = await (await admin('/admin/api/accounts')).json();
      const accountsById = Object.fromEntries(accountsBody.accounts.map((row) => [row.accountId, row]));
      assert.equal(accountsById['acc-expired'].sessionState, 'expired');
      assert.equal(accountsById['acc-expired'].sessionStored, true);
      assert.equal(accountsById['acc-expired'].authState, 'signed_in',
        'C2: metadata expiry never mutates authState; only AWS 302/401 does');
      assert.equal(accountsById['acc-none'].sessionStored, false);
      assert.equal(accountsById['acc-none'].sessionState, null);
      assert.equal(accountsById['acc-live'].sessionState, 'live');

      // The Admin UI assigns S.accounts from /admin/api/overview (not /accounts); both must carry
      // the vault session metadata or the cards fall back to the old presence booleans ("Live").
      const overviewBody = await (await admin('/admin/api/overview')).json();
      const overviewById = Object.fromEntries(overviewBody.accounts.map((row) => [row.accountId, row]));
      for (const id of ['acc-live', 'acc-expired', 'acc-none']) {
        assert.equal(overviewById[id].sessionState, accountsById[id].sessionState, `/overview sessionState for ${id}`);
        assert.equal(overviewById[id].sessionStored, accountsById[id].sessionStored, `/overview sessionStored for ${id}`);
        assert.equal(overviewById[id].effectiveExpiresAt, accountsById[id].effectiveExpiresAt, `/overview expiry for ${id}`);
      }

      const readiness = await (await fetchLoopback(`${baseUrl}/ready`)).json();
      assert.equal(readiness.eligibleAccounts, 1, 'expired metadata session is soft-skipped, sessionless is not routable');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    console.warn = warn;
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('HANDOFF A: Admin UI renders sessionState instead of the legacy cookie-header boolean', async () => {
  const appJs = (await fs.readFile(path.join(repoRoot, 'src/admin-v2/app.js'), 'utf8')).replace(/\r\n?/g, '\n');
  assert.match(appJs, /if \(entry\.sessionState === 'expired'\) return \['expired', 'rose'\]/);
  assert.match(appJs, /if \(entry\.sessionState === 'expiring'\) return \['expiring', 'amber'\]/);
  assert.match(appJs, /if \(entry\.sessionState === 'unknown'\) return \['expiry unknown', ''\]/);
  assert.match(appJs, /entry\.sessionState === 'expired' \|\| entry\.sessionState === 'expiring'/);
  assert.match(appJs, /\$\{data\.effectiveExpired \?\? data\.expired \?\? 0\} expired/);
  assert.doesNotMatch(appJs, /entry\.stored && entry\.hasWsUrl && !entry\.expired/,
    'the expired-inclusive liveReady expression is gone');
  assert.match(appJs, /\['session_expired', 'Session expired'\]/);
  assert.match(appJs, /S\.accountStatus === 'session_expired' && a\.sessionState !== 'expired'\) return false/, 'session_expired filter');
  assert.match(appJs, /sessionExpired && el\('small'/, 'account card shows Session expired');
  assert.doesNotMatch(appJs, /a\.browserSession && a\.hasWsUrl && el\('small', \{ class: 'identity-flag', style: 'color:var\(--teal\)' \}, 'Live'\)/,
    'teal Live is no longer rendered directly from presence booleans');
  assert.match(appJs, /const showLive = a\.browserSession && a\.hasWsUrl && !sessionExpired && !sessionExpiring && !sessionUnknown/);
});

test('HANDOFF A regression 2026-12-16: refreshSingleFlight preserves the RAM expiry mirror', async () => {
  // credentials.json never stores sessionExpiresAt (C3). Before the fix, refreshSingleFlight built
  // the new credentials from `latest` (the on-disk copy) and wrote `sessionExpiresAt: null` back
  // into RAM — turning an expired session into "unknown" so /ready reported 1 eligible/ready.
  let saved = 0;
  const stateStore = {
    loadCredentials: async (accountId) => ({ accountId, accessToken: 'old', cookieSession: true }),
    save: async () => { saved += 1; },
  };
  const mgr = new AccountManager({
    stateStore,
    authFlow: {
      refreshSession: async (creds) => ({ ...creds, accessToken: 'rotated', cookieHeader: 'a=b' }),
    },
  });
  await mgr.addAccount('acc-1', {
    label: 'expired',
    credentials: {
      accessToken: 'old',
      cookieSession: true,
      cookieHeader: 'a=b',
      wsUrl: 'wss://quick.aws.com/x',
      sessionExpiresAt: NOW - HOUR,
    },
  });
  const record = mgr.getAccount('acc-1');
  record.authState = 'signed_in';

  const out = await mgr.refreshSingleFlight('acc-1');
  assert.equal(out.accessToken, 'rotated');
  assert.equal(out.sessionExpiresAt, NOW - HOUR, 'the expiry mirror must survive a credentials.json round-trip');
  assert.equal(record.credentials.sessionExpiresAt, NOW - HOUR);
  assert.equal(isAccountEligible(record, { now: NOW }), false, 'an expired session must stay ineligible after refresh');
  assert.ok(saved >= 1);

  // The adopted-rotation branch must keep it too.
  const mgr2 = new AccountManager({
    stateStore: {
      loadCredentials: async (accountId) => ({ accountId, accessToken: 'newer', refreshToken: 'rotated-rt' }),
      save: async () => {},
    },
    authFlow: { refreshSession: async () => { throw new Error('must not call IdP when adopting'); } },
  });
  await mgr2.addAccount('acc-2', {
    label: 'adopt',
    credentials: {
      accessToken: 'old',
      refreshToken: 'old-rt',
      cookieSession: true,
      cookieHeader: 'a=b',
      wsUrl: 'wss://quick.aws.com/x',
      sessionExpiresAt: NOW - HOUR,
    },
  });
  const adopted = await mgr2.refreshSingleFlight('acc-2');
  assert.equal(adopted.accessToken, 'newer');
  assert.equal(adopted.sessionExpiresAt, NOW - HOUR);
});

test('HANDOFF A regression 2026-12-16 (Neon): refresh-provided expiry wins and a newer vault expiry beats stale RAM', async () => {
  // (a) authFlow returns a fresh expiry: it must not be clobbered by the old RAM value.
  const mgrNew = new AccountManager({
    authFlow: {
      refreshSession: async (creds) => ({ ...creds, accessToken: 'rotated', sessionExpiresAt: NOW + 2 * HOUR }),
    },
  });
  await mgrNew.addAccount('acc-new', {
    label: 'new',
    credentials: { accessToken: 'old', cookieSession: true, sessionExpiresAt: NOW - HOUR },
  });
  const fresh = await mgrNew.refreshSingleFlight('acc-new');
  assert.equal(fresh.sessionExpiresAt, NOW + 2 * HOUR, 'a refreshed sessionExpiresAt must win over the stale mirror');

  // (b) The vault has a newer expiry than RAM (e.g. out-of-band re-login while gateway is up):
  // both the adopted-rotation branch and the normal refresh branch must pick the vault value.
  const vaultNewer = {
    describe: (id) => (id === 'acc-adopt' || id === 'acc-refresh'
      ? { stored: true, sessionExpiresAt: NOW - HOUR / 2 }
      : { stored: false }),
  };
  const mgrAdopt = new AccountManager({
    sessionVault: vaultNewer,
    stateStore: {
      loadCredentials: async (accountId) => ({ accountId, accessToken: 'newer', refreshToken: 'rotated-rt' }),
      save: async () => {},
    },
    authFlow: { refreshSession: async () => { throw new Error('must not call IdP when adopting'); } },
  });
  await mgrAdopt.addAccount('acc-adopt', {
    label: 'adopt',
    credentials: {
      accessToken: 'old',
      refreshToken: 'old-rt',
      cookieSession: true,
      sessionExpiresAt: NOW - 2 * HOUR,
    },
  });
  const adopted = await mgrAdopt.refreshSingleFlight('acc-adopt');
  assert.equal(adopted.sessionExpiresAt, NOW - HOUR / 2, 'adopted branch must prefer the newer vault expiry');

  const mgrRefresh = new AccountManager({
    sessionVault: vaultNewer,
    stateStore: {
      loadCredentials: async (accountId) => ({ accountId, accessToken: 'old', cookieSession: true }),
      save: async () => {},
    },
    authFlow: { refreshSession: async (creds) => ({ ...creds, accessToken: 'rotated' }) },
  });
  await mgrRefresh.addAccount('acc-refresh', {
    label: 'refresh',
    credentials: { accessToken: 'old', cookieSession: true, sessionExpiresAt: NOW - 2 * HOUR },
  });
  const refreshed = await mgrRefresh.refreshSingleFlight('acc-refresh');
  assert.equal(refreshed.sessionExpiresAt, NOW - HOUR / 2, 'refresh branch must prefer the newer vault expiry');
});

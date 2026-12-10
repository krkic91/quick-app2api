import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { StateStore } from '../../src/gateway/state.mjs';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { createSyntheticQuickSuite } from '../../src/quick-wire/synthetic-adapter.mjs';

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'quick-app2api-test-'));
}

test('StateStore separates state.json & credentials.json and NEVER persists runtime.inFlight', async () => {
  const dir = await makeTempDir();
  try {
    const dataDir = path.join(dir, 'data');
    const store = new StateStore({ dataDir });
    const synthetic = createSyntheticQuickSuite();
    const mgr = new AccountManager({ stateStore: store, authFlow: synthetic.authFlow });

    const rec = await mgr.addAccount('acc-1', {
      label: 'Primary',
      credentials: { accessToken: 'secret-token-xyz', refreshToken: 'secret-refresh-abc' },
    });
    // Simulate active in-flight load during a crash
    rec.runtime.inFlight = 2;
    await mgr.persist();

    const rawState = JSON.parse(await fs.readFile(path.join(dataDir, 'state.json'), 'utf8'));
    const rawCreds = JSON.parse(await fs.readFile(path.join(dataDir, 'credentials.json'), 'utf8'));

    assert.equal(rawState.accounts.length, 1);
    assert.equal(rawState.accounts[0].credentials, undefined);
    assert.equal(rawState.accounts[0].runtime, undefined);
    assert.equal(rawState.accounts[0].inFlight, undefined);
    assert.equal(rawCreds.credentials['acc-1'].accessToken, 'secret-token-xyz');

    // Reload into fresh manager: inFlight must be 0
    const mgr2 = new AccountManager({ stateStore: store, authFlow: synthetic.authFlow });
    await mgr2.load();
    const reloaded = mgr2.getAccount('acc-1');
    assert.equal(reloaded.runtime.inFlight, 0);
    assert.equal(reloaded.credentials.accessToken, 'secret-token-xyz');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('StateStore recovers from stale runtime.lock left by dead PID', async () => {
  const dir = await makeTempDir();
  try {
    const dataDir = path.join(dir, 'data');
    await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
    // Write a lockfile owned by a non-existent PID
    await fs.writeFile(
      path.join(dataDir, 'runtime.lock'),
      JSON.stringify({ pid: 99999999, createdAt: Date.now() }),
      { mode: 0o600 }
    );

    const store = new StateStore({ dataDir });
    const synthetic = createSyntheticQuickSuite();
    const mgr = new AccountManager({ stateStore: store, authFlow: synthetic.authFlow });
    await mgr.addAccount('acc-1', { credentials: { accessToken: 'tok-1' } });
    assert.equal(mgr.listAccounts().length, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('AccountManager.refreshSingleFlight coalesces concurrent refreshes into 1 call', async () => {
  let calls = 0;
  const synthetic = createSyntheticQuickSuite({
    refreshScripts: {
      'acc-1': async (creds) => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 40));
        return { ...creds, accessToken: 'new-token-single-flight' };
      },
    },
  });
  const mgr = new AccountManager({ authFlow: synthetic.authFlow });
  await mgr.addAccount('acc-1', { credentials: { accessToken: 'old-token' } });

  const [r1, r2, r3] = await Promise.all([
    mgr.refreshSingleFlight('acc-1'),
    mgr.refreshSingleFlight('acc-1'),
    mgr.refreshSingleFlight('acc-1'),
  ]);
  assert.equal(calls, 1);
  assert.equal(r1.accessToken, 'new-token-single-flight');
  assert.equal(r2.accessToken, 'new-token-single-flight');
  assert.equal(r3.accessToken, 'new-token-single-flight');
  assert.equal(mgr.getAccount('acc-1').authState, 'signed_in');
});

test('AccountManager.refreshSingleFlight preserves signed_in on transient 503, marks reauth_required on 401/invalid_grant', async () => {
  const synthetic = createSyntheticQuickSuite({
    refreshScripts: {
      'acc-1': [
        async () => {
          const err = new Error('Upstream 503');
          err.status = 503;
          throw err;
        },
        async () => {
          const err = new Error('invalid_grant');
          err.status = 400;
          err.code = 'invalid_grant';
          throw err;
        },
      ],
    },
  });
  const mgr = new AccountManager({ authFlow: synthetic.authFlow });
  await mgr.addAccount('acc-1', { credentials: { accessToken: 'tok' } });

  // Transient 503 must NOT kill the account
  await assert.rejects(() => mgr.refreshSingleFlight('acc-1'), /503/);
  assert.equal(mgr.getAccount('acc-1').authState, 'signed_in');

  // Permanent invalid_grant MUST mark reauth_required
  await assert.rejects(() => mgr.refreshSingleFlight('acc-1'), /invalid_grant/);
  assert.equal(mgr.getAccount('acc-1').authState, 'reauth_required');
});

test('state: a live account whose secrets live in the vault is NOT downgraded on load (R19)', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { StateStore } = await import('../../src/gateway/state.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'state-live-'));
  try {
    const store = new StateStore({ dataDir: dir });
    // Exactly what the gateway writes for a live account: no plaintext cookie, only the marker.
    const accounts = new Map([['acc-live', {
      accountId: 'acc-live',
      label: 'live',
      proxyUrl: null,
      maxConcurrency: 1,
      adminState: 'enabled',
      authState: 'signed_in',
      modelStates: {},
      subscription: { tier: 'unknown', confirmed: false, observedAt: null },
      quota: { observedAt: null, summary: null },
      credentials: { accountId: 'acc-live', accessToken: 'cookie-session', cookieSession: true },
    }]]);
    await store.save(accounts, [], {});
    const reloaded = await store.load();
    const record = reloaded.accounts.get('acc-live');
    assert.equal(record.authState, 'signed_in', 'cookieSession:true is a real credential, not a missing one');

    // A genuinely credential-less account is still downgraded (that behaviour must not regress).
    const store2 = new StateStore({ dataDir: await fs.mkdtemp(path.join(os.tmpdir(), 'state-empty-')) });
    const empty = new Map([['acc-empty', {
      ...JSON.parse(JSON.stringify(accounts.get('acc-live'))),
      accountId: 'acc-empty',
      credentials: { accountId: 'acc-empty', accessToken: '' },
    }]]);
    await store2.save(empty, [], {});
    const reloaded2 = await store2.load();
    assert.equal(reloaded2.accounts.get('acc-empty').authState, 'reauth_required');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('state: a 302 must not be resurrected by a restart (R20-A)', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { StateStore } = await import('../../src/gateway/state.mjs');
  const { AccountManager } = await import('../../src/gateway/accounts.mjs');
  const { hydrateStoredSessions } = await import('../../src/server.mjs');
  const { SessionVault } = await import('../../src/quick-wire/session-capture.mjs');
  const { createSyntheticQuickSuite } = await import('../../src/quick-wire/synthetic-adapter.mjs');
  const synthetic = createSyntheticQuickSuite();

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'state-302-'));
  const WS = 'wss://quick.aws.com/sn/account/123/wsproxy/service/x/operation/ChatBidirectionalStream'
    + '?wsproxy-protocol=rpc-v2-cbor&workingSessionId=S1&mbtc=TOK%3D';
  try {
    const vault = new SessionVault({ dataDir: dir });
    await vault.put('acc-1', { cookieHeader: 'sessionid=a; aws-ds-access-token=b', wsUrl: WS, upstreamAccountId: '123' });

    const store = new StateStore({ dataDir: dir });
    const accounts = new AccountManager({ stateStore: store, authFlow: synthetic.authFlow });
    await accounts.addAccount('acc-1', {
      label: 'alpha',
      credentials: { accessToken: 'cookie-session', cookieSession: true },
    });
    // Simulate a session that was imported and working.
    const live = accounts.getAccount('acc-1');
    live.credentials.cookieHeader = 'sessionid=a; aws-ds-access-token=b';
    live.credentials.wsUrl = WS;
    live.authState = 'signed_in';
    await accounts.persist();

    // AWS rejects the session: RAM evicted, marker stamped with a timestamp.
    await accounts.markReauthRequired('acc-1', 'UPSTREAM_SESSION_EXPIRED');
    const marked = accounts.getAccount('acc-1');
    assert.equal(marked.authState, 'reauth_required');
    assert.equal(marked.credentials.cookieHeader, undefined, 'dead session must leave RAM');
    assert.ok(marked.credentials.lastAuthErrorAt > 0, 'failure time must be recorded');
    await accounts.persist();

    // Restart: same vault (unchanged), so hydration must NOT hand back a `signed_in` account.
    const store2 = new StateStore({ dataDir: dir });
    const accounts2 = new AccountManager({ stateStore: store2, authFlow: synthetic.authFlow });
    await accounts2.load();
    const hydrated = await hydrateStoredSessions({ sessionVault: vault, accounts: accounts2 });
    const after = accounts2.getAccount('acc-1');
    assert.equal(after.authState, 'reauth_required', 'a 302 must survive a restart');
    assert.equal(after.credentials.cookieHeader, undefined, 'and stay out of RAM');
    assert.equal(hydrated.hydrated, 0, 'nothing was re-hydrated from the stale vault copy');

    // Only a genuinely NEWER vault entry (operator re-imported) brings it back.
    await new Promise((r) => setTimeout(r, 10));
    await vault.put('acc-1', { cookieHeader: 'sessionid=n; aws-ds-access-token=m', wsUrl: WS.replace('S1', 'S2') });
    const hydrated2 = await hydrateStoredSessions({ sessionVault: vault, accounts: accounts2 });
    const back = accounts2.getAccount('acc-1');
    assert.equal(hydrated2.hydrated, 1);
    assert.equal(back.authState, 'signed_in', 'a fresh import re-enables the account');
    assert.ok(back.credentials.wsUrl, 'and the session is back in RAM');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

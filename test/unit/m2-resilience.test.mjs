import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { RequestResumption, computeResumptionKey } from '../../src/gateway/request-resumption.mjs';
import { QuotaRefreshJobs } from '../../src/gateway/quota-refresh-jobs.mjs';
import { StateStore } from '../../src/gateway/state.mjs';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { validateProxyUrl, redactProxyUrl } from '../../src/gateway/outbound-proxy.mjs';
import { createSyntheticQuickSuite } from '../../src/quick-wire/synthetic-adapter.mjs';

test('RequestResumption shares in-flight turn across subscribers, detaches cleanly, and caches completed output', async () => {
  const resumption = new RequestResumption({ completedTtlMs: 5000 });
  const key = computeResumptionKey({ owner: 'k1', sessionKey: 's1', endpoint: '/v1/chat/completions', bodyHash: 'h1' });
  let producerCalls = 0;

  const producer = async function* () {
    producerCalls += 1;
    yield { type: 'delta', text: 'chunk-1-' };
    await new Promise((r) => setTimeout(r, 30));
    yield { type: 'delta', text: 'chunk-2' };
    yield { type: 'done' };
  };

  const collect = async (sig) => {
    const out = [];
    for await (const ev of resumption.subscribe(key, producer, { signal: sig })) out.push(ev);
    return out;
  };

  // Two concurrent subscribers share 1 producer; subscriber 1 aborts early without killing subscriber 2
  const ac1 = new AbortController();
  const p1 = (async () => {
    const got = [];
    for await (const ev of resumption.subscribe(key, producer, { signal: ac1.signal })) {
      got.push(ev);
      ac1.abort();
    }
    return got;
  })();
  const p2 = collect();

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(producerCalls, 1);
  assert.equal(r1.length, 1);
  assert.equal(r2.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'chunk-1-chunk-2');

  // Third subscriber within TTL hits RAM cache (still 1 producer call)
  const r3 = await collect();
  assert.equal(producerCalls, 1);
  assert.equal(r3.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'chunk-1-chunk-2');
});

test('RequestResumption immediately evicts failed and incomplete turns (zero negative caching)', async () => {
  const resumption = new RequestResumption();
  const key = computeResumptionKey({ owner: 'k1', sessionKey: 's1', endpoint: '/v1/chat/completions', bodyHash: 'h2' });
  let calls = 0;

  const failing = async function* () {
    calls += 1;
    throw Object.assign(new Error('boom'), { status: 502 });
  };

  await assert.rejects(async () => {
    for await (const _ of resumption.subscribe(key, failing)) {}
  }, /boom/);
  assert.equal(resumption.size, 0);

  // Next call is allowed immediately
  await assert.rejects(async () => {
    for await (const _ of resumption.subscribe(key, failing)) {}
  }, /boom/);
  assert.equal(calls, 2);

  // Incomplete turn is also evicted immediately
  const incKey = computeResumptionKey({ owner: 'k1', sessionKey: 's1', endpoint: '/v1/chat/completions', bodyHash: 'h3' });
  for await (const _ of resumption.subscribe(incKey, async function* () {
    yield { type: 'delta', text: 'partial' };
    yield { type: 'incomplete', reason: 'DROP' };
  })) {}
  assert.equal(resumption.size, 0);
});

test('QuotaRefreshJobs coalesces concurrent refreshAll batches and enforces 30s throttle', async () => {
  let now = 1_000_000;
  const synthetic = createSyntheticQuickSuite({
    probeScripts: {
      'acc-1': async () => {
        await new Promise((r) => setTimeout(r, 35));
        return { valid: true, tier: 'max', quota: { usedPct: 25 } };
      },
      'acc-2': async () => {
        await new Promise((r) => setTimeout(r, 35));
        return { valid: true, tier: 'free', quota: { usedPct: 80 } };
      },
    },
  });
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { credentials: { accessToken: 't1' } });
  await accounts.addAccount('acc-2', { credentials: { accessToken: 't2' } });

  const jobs = new QuotaRefreshJobs({ accounts, throttleMs: 30_000, now: () => now });
  const [b1, b2] = await Promise.all([jobs.refreshAll(), jobs.refreshAll()]);
  assert.equal(b1.reused, false);
  assert.equal(b2.reused, true);
  assert.equal(synthetic.stats.probeCalls.length, 2);
  assert.equal(accounts.getAccount('acc-1').subscription.tier, 'max');
  assert.equal(accounts.getAccount('acc-1').subscription.confirmed, true);

  // Immediate re-probe within 30s is throttled
  await assert.rejects(() => jobs.refreshOne('acc-1'), (err) => err.code === 'QUOTA_REFRESH_THROTTLED' && err.status === 429);
  now += 31_000;
  const r3 = await jobs.refreshOne('acc-1');
  assert.equal(r3.ok, true);
});

test('StateStore.load() reconciles orphaned credentials and downgrades missing credentials to reauth_required', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-reconcile-'));
  try {
    const dataDir = path.join(dir, 'data');
    await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(
      path.join(dataDir, 'state.json'),
      JSON.stringify({
        schemaVersion: 2,
        accounts: [
          { accountId: 'acc-ok', label: 'OK', adminState: 'enabled', authState: 'signed_in' },
          { accountId: 'acc-missing-cred', label: 'Missing', adminState: 'enabled', authState: 'signed_in' },
        ],
        apiKeys: [],
      }),
      { mode: 0o600 }
    );
    await fs.writeFile(
      path.join(dataDir, 'credentials.json'),
      JSON.stringify({
        schemaVersion: 2,
        credentials: {
          'acc-ok': { accountId: 'acc-ok', accessToken: 'valid' },
          'acc-orphan': { accountId: 'acc-orphan', accessToken: 'should-be-pruned' },
        },
      }),
      { mode: 0o600 }
    );

    const store = new StateStore({ dataDir });
    const loaded = await store.load();
    assert.equal(loaded.reconciledOrphans, 1);
    assert.equal(loaded.accounts.get('acc-ok').authState, 'signed_in');
    assert.equal(loaded.accounts.get('acc-missing-cred').authState, 'reauth_required');

    const savedCreds = JSON.parse(await fs.readFile(path.join(dataDir, 'credentials.json'), 'utf8'));
    assert.equal(savedCreds.credentials['acc-orphan'], undefined);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('outbound-proxy validates protocols and redacts embedded credentials', () => {
  assert.equal(validateProxyUrl('http://user:secret@proxy.example.com:8080'), 'http://user:secret@proxy.example.com:8080/');
  assert.equal(redactProxyUrl('http://user:secret@proxy.example.com:8080'), 'http://***:***@proxy.example.com:8080/');
  assert.throws(() => validateProxyUrl('ftp://proxy.example.com'), (err) => err.code === 'INVALID_PROXY_URL');
});

test('offline-contract-network-guard blocks outbound non-loopback fetch', async () => {
  await assert.rejects(() => fetch('https://quick.aws.com/'), /OFFLINE_NETWORK_GUARD/);
});

test('RequestResumption aborts producer immediately on maxEntryBytes overflow and timeoutMs deadline', async () => {
  const resumption = new RequestResumption({ maxEntryBytes: 64 });
  const key1 = computeResumptionKey({ owner: 'k1', sessionKey: 's1', endpoint: '/v1/chat/completions', bodyHash: 'overflow' });
  let producerAbortedOnOverflow = false;

  await assert.rejects(async () => {
    for await (const _ of resumption.subscribe(
      key1,
      async function* (signal) {
        signal.addEventListener('abort', () => { producerAbortedOnOverflow = true; });
        yield { type: 'delta', text: 'X'.repeat(200) };
      }
    )) {}
  }, (err) => err.code === 'RESUMABLE_OUTPUT_LIMIT');
  assert.equal(producerAbortedOnOverflow, true);
  assert.equal(resumption.size, 0);

  // Timeout deadline aborts hung producer
  const key2 = computeResumptionKey({ owner: 'k1', sessionKey: 's1', endpoint: '/v1/chat/completions', bodyHash: 'timeout' });
  let producerAbortedOnTimeout = false;
  await assert.rejects(async () => {
    for await (const _ of resumption.subscribe(
      key2,
      async function* (signal) {
        await new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            producerAbortedOnTimeout = true;
            reject(Object.assign(new Error('Producer timed out'), { code: 'PRODUCER_TIMEOUT', status: 504 }));
          });
        });
      },
      { timeoutMs: 40 }
    )) {}
  }, (err) => err.code === 'PRODUCER_TIMEOUT');
  assert.equal(producerAbortedOnTimeout, true);
  assert.equal(resumption.size, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { createSyntheticQuickSuite, makeSseResponse } from '../../src/quick-wire/synthetic-adapter.mjs';
import { SessionVault } from '../../src/quick-wire/session-capture.mjs';
import { createTtlJournal } from '../../src/gateway/ttl-journal.mjs';

/**
 * Review R37 / Neon 24.3-2 — the TTL journal had ZERO samples on a machine that had been running
 * live for days. No test wired `QuickProvider` to a `ttlJournal` at all, so nobody could tell
 * "the wiring is broken" from "it never happened to fire". These tests close that gap by driving
 * the REAL provider loop and asserting the file actually grows.
 *
 * What is asserted, and why each one matters:
 *  - a successful turn sets the lower bound (`lastSuccessAt`) => the sample is measurable at all;
 *  - a proven-dead session writes ONE line with a real `blindGapMin`, not an unmeasurable one;
 *  - a WAF 403 (which is NOT an auth failure) writes nothing, so the journal is not polluted;
 *  - an interrupted stream never counts as a success, so the lower bound cannot be inflated.
 */

async function collect(gen) {
  const events = [];
  for await (const ev of gen) events.push(ev);
  return events;
}

async function readJournal(dataDir) {
  const raw = await fsp.readFile(path.join(dataDir, 'ttl-events.jsonl'), 'utf8').catch(() => '');
  return raw.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

/** Use the shared helper so the framing matches what the synthetic codec really parses. */
const sse = (events) => makeSseResponse(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).concat('data: [DONE]\n\n'));

const okTurn = () => sse([
  { type: 'meta', resolvedModel: 'quick-standard' },
  { type: 'delta', text: 'hello-from-acc-1' },
]);

function makeProvider({ dataDir, scripts, refreshScripts }) {
  const synthetic = createSyntheticQuickSuite({ accountScripts: scripts, refreshScripts });
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  const pool = new AccountPool({ accounts });
  const ttlJournal = createTtlJournal({ dataDir });
  const sessionVault = new SessionVault({ dataDir });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
    ttlJournal,
  });
  // `QuickProvider` keeps its own reference to the vault via the pool in production; wiring it here
  // keeps this test honest about which object `#recordTtlSample` reads `cookieHarvestedAt` from.
  pool.accounts.sessionVault = sessionVault;
  return { synthetic, accounts, pool, provider, ttlJournal, sessionVault };
}

test('TTL journal: a live turn sets the lower bound, and a proven-dead session writes ONE measurable line', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ttl-e2e-'));
  try {
    // Turn 1 succeeds, then the session dies for good: the refresh itself fails with a permanent
    // auth error, so the provider aborts with `auth_expired` -> that is the upper bound.
    const { accounts, provider, sessionVault } = makeProvider({
      dataDir,
      scripts: {
        'acc-1': [
          okTurn,
          () => new Response('unauthorized', { status: 401 }),
        ],
      },
      refreshScripts: {
        'acc-1': () => {
          const err = new Error('refresh token revoked');
          err.code = 'invalid_grant';
          err.category = 'auth_expired';
          throw err;
        },
      },
    });

    await accounts.addAccount('acc-1', { credentials: { accessToken: 'tok-1' } });
    // A real session exists, so `cookieHarvestedAt` is a real timestamp and the interval is real.
    await sessionVault.put('acc-1', { cookieHeader: 'sessionid=abc; aws-ds-access-token=def', wsUrl: null });

    // ---- turn 1: succeeds => lower bound must be recorded -------------------
    const first = await collect(provider.streamCompletion({
      model: 'quick-standard',
      messages: [{ role: 'user', content: 'hi' }],
    }));
    assert.ok(first.some((e) => e.type === 'delta'));
    assert.ok(provider.lastSuccessAt('acc-1'), 'a successful turn must set lastSuccessAt (TTL lower bound)');
    assert.deepEqual(await readJournal(dataDir), [], 'a healthy turn must not write a sample');

    // ---- turn 2: dies => exactly one measurable sample ---------------------
    await assert.rejects(() => collect(provider.streamCompletion({
      model: 'quick-standard',
      messages: [{ role: 'user', content: 'again' }],
    })));

    // Fire-and-forget: give the journal a tick to flush (it is deliberately off the request path).
    let rows = [];
    for (let i = 0; i < 60 && rows.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 25));
      rows = await readJournal(dataDir);
    }
    assert.equal(rows.length, 1, 'a proven-dead session must write exactly one sample');
    const [sample] = rows;

    assert.equal(sample.event, 'auth_failure');
    assert.equal(sample.accountId, 'acc-1');
    assert.equal(sample.phase, 'http');
    // THE point of the whole exercise: the sample must be MEASURABLE, not a blind 0-minute gap.
    assert.equal(typeof sample.blindGapMin, 'number', 'blindGapMin must be a number, not null');
    assert.equal(typeof sample.ttlLowerMin, 'number', 'ttlLowerMin needs a real lastSuccessAt');
    // Both turns happen within milliseconds of each other in a test, so lower and upper round to the
    // same 0.1-minute value. The interval MATH is covered deterministically with an injected clock in
    // `p1-hardening.test.mjs`; what this test proves is the WIRING — that a real turn produced a real
    // lower bound and a real upper bound instead of nulls.
    assert.ok(sample.ttlUpperMin >= sample.ttlLowerMin, 'upper bound must never precede the lower bound');
    // No secrets, ever.
    const raw = await fsp.readFile(path.join(dataDir, 'ttl-events.jsonl'), 'utf8');
    assert.ok(!raw.includes('sessionid=abc'), 'the journal must never contain the cookie');
    assert.ok(!raw.includes('aws-ds-access-token'), 'the journal must never contain cookie values');

    // And the summary the admin UI shows must now have something to decide with.
    const summary = await provider.ttlJournal.summarize();
    assert.equal(summary.samples, 1);
    assert.equal(summary.usableSamples, 1, 'the sample must survive the blind-gap filter');
    assert.equal(summary.enoughToDecide, false, 'one sample is nowhere near enough to pick a threshold');
  } finally {
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('TTL journal: a WAF 403 is NOT an auth failure and must not write a sample', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ttl-waf-'));
  try {
    const { accounts, provider } = makeProvider({
      dataDir,
      scripts: {
        'acc-1': [() => new Response('<html>CloudFront AWS WAF Challenge</html>', {
          status: 403,
          headers: { 'x-amzn-waf-action': 'challenge' },
        })],
        'acc-2': [() => sse([
          { type: 'meta', resolvedModel: 'quick-standard' },
          { type: 'delta', text: 'served-by-acc-2' },
        ])],
      },
    });
    await accounts.addAccount('acc-1', { credentials: { accessToken: 't1' } });
    await accounts.addAccount('acc-2', { credentials: { accessToken: 't2' } });

    const events = await collect(provider.streamCompletion({
      model: 'quick-standard',
      messages: [{ role: 'user', content: 'waf' }],
    }));
    assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'served-by-acc-2');

    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(await readJournal(dataDir), [],
      'a WAF challenge is not a dead session — writing it would poison the TTL evidence');
  } finally {
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

test('TTL journal: an interrupted (uncommitted) stream must not be counted as a success', async () => {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ttl-abort-'));
  try {
    // The upstream throws before any byte is committed -> the provider fails over/aborts, and the
    // account's session was never proven alive. Recording it would inflate the lower bound and make
    // the eventual TTL look longer than it is.
    const { accounts, provider } = makeProvider({
      dataDir,
      scripts: {
        'acc-1': [() => { throw new Error('socket hang up'); }],
      },
    });
    await accounts.addAccount('acc-1', { credentials: { accessToken: 't1' } });

    await assert.rejects(() => collect(provider.streamCompletion({
      model: 'quick-standard',
      messages: [{ role: 'user', content: 'boom' }],
    })));
    assert.equal(provider.lastSuccessAt('acc-1'), null,
      'a turn that never produced output is not a success — it must not move the lower bound');
  } finally {
    await fsp.rm(dataDir, { recursive: true, force: true });
  }
});

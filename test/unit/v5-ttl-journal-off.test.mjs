/**
 * §25.7 (V5) — the TTL journal must stop accumulating rows nothing can read, and must not eat the
 * rows already on disk.
 *
 * The reason the write path is off by default: `summarize()` keeps a sample only when `blindGapMin` is
 * a number, and `blindGapMin` needs `lastSuccessAt`, which is an in-memory `Map` reset on every restart.
 * So every row written to disk has `blindGapMin: null` ⇒ `usableSamples: 0` forever. Growing a file
 * that provably cannot answer its own question is the definition of waste (§25.7).
 *
 * What is asserted:
 *   1. the default wiring (`readTtlJournalOptions`) says OFF, and only an explicit opt-in turns it on;
 *   2. a disabled journal writes NOTHING, while a pre-existing file stays readable (historical rows);
 *   3. an enabled journal still writes — the mechanism was gated, not deleted.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createTtlJournal, TTL_JOURNAL_FILE } from '../../src/gateway/ttl-journal.mjs';
import { readTtlJournalOptions } from '../../src/server.mjs';

const failureEvent = (overrides = {}) => ({
  accountId: 'acc-1',
  phase: 'http',
  errorStatus: 401,
  cookieHarvestedAt: Date.now() - 60_000,
  lastSuccessAt: null,          // the real-world value after any restart: gone
  firstAuthErrorAt: Date.now(),
  ...overrides,
});

test('V5: the journal is OFF unless QUICK_TTL_JOURNAL explicitly enables it', () => {
  for (const env of [{}, { QUICK_TTL_JOURNAL: '' }, { QUICK_TTL_JOURNAL: '0' }, { QUICK_TTL_JOURNAL: 'off' }]) {
    const options = readTtlJournalOptions(env);
    assert.equal(options.enabled, false, `must stay off for ${JSON.stringify(env)}`);
    assert.match(String(options.disabledReason), /§25\.7/);
  }
  for (const value of ['1', 'on', 'true', 'yes', ' TRUE ']) {
    assert.equal(readTtlJournalOptions({ QUICK_TTL_JOURNAL: value }).enabled, true, `value ${value} must enable it`);
  }
  // Case-insensitive, because env files are written by humans.
  assert.equal(readTtlJournalOptions({ QUICK_TTL_JOURNAL: 'On' }).enabled, true);
});

test('V5: a disabled journal writes nothing, and leaves the existing file untouched', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-ttl-off-'));
  const file = path.join(dir, TTL_JOURNAL_FILE);
  try {
    // Historical evidence from R32: two real samples that must survive this change.
    const history = '{"event":"auth_failure","blindGapMin":null}\n{"event":"auth_failure","blindGapMin":null}\n';
    await fs.writeFile(file, history);

    const journal = createTtlJournal({ dataDir: dir, ...readTtlJournalOptions({}) });
    const result = await journal.recordAuthFailure(failureEvent());
    assert.equal(result.written, false, 'a disabled journal must not append');
    assert.equal(await fs.readFile(file, 'utf8'), history, 'the rows already on disk are evidence, not garbage');

    const summary = await journal.summarize();
    assert.equal(summary.writeEnabled, false);
    assert.match(String(summary.writeDisabledReason), /§25\.7/);
    assert.equal(summary.writes, 0);
    assert.equal(summary.samples, 2, 'existing rows are still summarised');
    assert.equal(summary.usableSamples, 0, 'this is exactly why the write path was switched off');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('V5: enabling the journal still writes (the mechanism was gated, not deleted)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-ttl-on-'));
  const file = path.join(dir, TTL_JOURNAL_FILE);
  try {
    const journal = createTtlJournal({ dataDir: dir, ...readTtlJournalOptions({ QUICK_TTL_JOURNAL: '1' }) });
    const result = await journal.recordAuthFailure(failureEvent());
    assert.equal(result.written, true);
    const raw = await fs.readFile(file, 'utf8');
    assert.equal(raw.trim().split('\n').length, 1);
    assert.equal(JSON.parse(raw.trim()).accountId, 'acc-1');
    assert.equal((await journal.summarize()).writeEnabled, true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

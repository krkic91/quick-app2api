import test from 'node:test';
import assert from 'node:assert/strict';
import { RequestJournal, sanitizeJournalEntry, JOURNAL_FIELDS } from '../../src/gateway/request-journal.mjs';

test('journal: whitelists fields so prompt/completion text can never be stored', () => {
  const entry = sanitizeJournalEntry({
    model: 'quick-standard',
    status: 'ok',
    // A careless caller passes the transcript — it must be dropped.
    prompt: 'TOP SECRET PROMPT',
    messages: [{ role: 'user', content: 'TOP SECRET PROMPT' }],
    text: 'TOP SECRET COMPLETION',
    headers: { authorization: 'Bearer secret' },
    cookie: 'sessionid=abc',
    unknownFutureField: 'x',
  });
  const serialized = JSON.stringify(entry);
  assert.ok(!serialized.includes('TOP SECRET'));
  assert.ok(!serialized.toLowerCase().includes('bearer'));
  assert.ok(!serialized.includes('sessionid'));
  for (const key of Object.keys(entry)) assert.ok(JOURNAL_FIELDS.includes(key), `unexpected field ${key}`);
});

test('journal: ring buffer evicts oldest and counts drops', () => {
  const journal = new RequestJournal({ capacity: 3, now: () => 1000 });
  for (let i = 0; i < 5; i += 1) journal.record({ model: 'm', status: 'ok', latencyMs: i });
  assert.equal(journal.snapshot().size, 3);
  assert.equal(journal.snapshot().recorded, 5);
  assert.equal(journal.snapshot().dropped, 2);
  // Newest first
  assert.deepEqual(journal.list().map((e) => e.latencyMs), [4, 3, 2]);
});

test('journal: filters and bounded limit', () => {
  const journal = new RequestJournal({ capacity: 10 });
  journal.record({ status: 'ok', model: 'quick-standard', accountId: 'a1' });
  journal.record({ status: 'error', model: 'quick-pro', code: 'UPSTREAM_AUTH_EXPIRED', accountId: 'a2' });
  journal.record({ status: 'incomplete', model: 'quick-standard', code: 'UPSTREAM_EOF_WITHOUT_DONE', accountId: 'a1' });

  assert.equal(journal.list({ status: 'ok' }).length, 1);
  assert.equal(journal.list({ model: 'quick-standard' }).length, 2);
  assert.equal(journal.list({ accountId: 'a2' })[0].code, 'UPSTREAM_AUTH_EXPIRED');
  assert.equal(journal.list({ limit: 2 }).length, 2);
  assert.equal(journal.list({ limit: 9999 }).length, 3, 'limit is bounded by capacity');

  const snap = journal.snapshot();
  assert.deepEqual({ ok: snap.ok, errors: snap.errors, incomplete: snap.incomplete }, { ok: 1, errors: 1, incomplete: 1 });
  assert.equal(journal.clear(), 3);
  assert.equal(journal.snapshot().size, 0);
});

test('journal: numeric coercion rejects junk instead of writing NaN', () => {
  const entry = sanitizeJournalEntry({ totalTokens: 'abc', promptTokens: '', latencyMs: '12', bytes: null });
  assert.equal(entry.totalTokens, null);
  assert.equal(entry.promptTokens, null);
  assert.equal(entry.latencyMs, 12);
  assert.equal(entry.bytes, null);
  const entry2 = sanitizeJournalEntry({ status: 'weird', usageSource: 'made-up' });
  assert.equal(entry2.status, 'error');
  assert.equal(entry2.usageSource, null);
});

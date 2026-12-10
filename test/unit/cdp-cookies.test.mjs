import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCookieHeaderFromCdp } from '../../scripts/lib/cdp-cookies.mjs';

const NOW = Date.UTC(2026, 0, 1);

test('cdp-cookies: keeps quick.aws.com cookies (including HttpOnly) and drops foreign domains', () => {
  const { header, names, skipped } = buildCookieHeaderFromCdp([
    { name: 'sessionid', value: 'S', domain: '.quick.aws.com', httpOnly: true, expires: -1 },
    { name: 'aws-ds-access-token', value: 'A', domain: 'quick.aws.com', httpOnly: true, expires: -1 },
    { name: 'qs_lang', value: 'vi', domain: 'quick.aws.com', expires: -1 },
    { name: 'SSO_TOKEN', value: 'bank', domain: '.amazon.com' },
    { name: 'evil', value: 'x', domain: '.notquick.aws.com' },
  ], { now: NOW });

  assert.deepEqual(names, ['aws-ds-access-token', 'qs_lang', 'sessionid']);
  assert.equal(header, 'aws-ds-access-token=A; qs_lang=vi; sessionid=S');
  assert.equal(skipped, 2, 'foreign domains are counted, never included');
  assert.ok(!header.includes('bank'));
});

test('cdp-cookies: expired cookies are dropped, session cookies are kept', () => {
  const past = Math.floor(NOW / 1000) - 60;
  const future = Math.floor(NOW / 1000) + 600;
  const { names } = buildCookieHeaderFromCdp([
    { name: 'stale', value: 'x', domain: 'quick.aws.com', expires: past },
    { name: 'fresh', value: 'y', domain: 'quick.aws.com', expires: future },
    { name: 'session', value: 'z', domain: 'quick.aws.com', expires: -1 },
  ], { now: NOW });
  assert.deepEqual(names, ['fresh', 'session']);
});

test('cdp-cookies: duplicates collapse by name and junk entries are skipped', () => {
  const { header, names, skipped } = buildCookieHeaderFromCdp([
    { name: 'dup', value: 'short', domain: 'quick.aws.com', path: '/' },
    { name: 'dup', value: 'longer-value', domain: 'quick.aws.com', path: '/sn' },
    { name: '', value: 'no-name', domain: 'quick.aws.com' },
    { name: 'novalue', domain: 'quick.aws.com' },
    null,
  ], { now: NOW });
  assert.deepEqual(names, ['dup']);
  assert.equal(header, 'dup=longer-value');
  assert.equal(skipped, 3);
});

test('cdp-cookies: empty input yields an empty header, not "undefined"', () => {
  for (const input of [[], null, undefined, 'nope']) {
    const out = buildCookieHeaderFromCdp(input);
    assert.equal(out.header, '');
    assert.deepEqual(out.names, []);
  }
});

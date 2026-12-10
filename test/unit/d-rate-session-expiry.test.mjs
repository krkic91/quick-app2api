/**
 * §25.4 D-rẻ — persist `sessionExpiresAt` (the ONE cookie that ends the AWS session).
 *
 * What these tests protect, in the order the plan was written:
 *  1. the value comes from `aws-ds-access-token` alone — never `min` over the whole cookie jar
 *     (measured: `qs-nonce` / `cwr_s` live 30 minutes, the session token lives 12.0h ⇒ `min` would
 *     mean a refresh every half hour);
 *  2. the floor guard refuses anything under an hour instead of scheduling a storm;
 *  3. the value survives a `wsUrl`-only partial update but is NOT carried over onto a fresh cookie;
 *  4. the CDP jar — the only real source, since a `Cookie:` header carries no attributes — reaches
 *     the vault through the keeper harvest path.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { sessionCookieExpiresAt, SESSION_COOKIE_NAME as CDP_SESSION_COOKIE } from '../../scripts/lib/cdp-cookies.mjs';
import {
  parseSessionCookieExpiry,
  resolveSessionExpiresAt,
  SessionVault,
  SESSION_COOKIE_NAME,
} from '../../src/quick-wire/session-capture.mjs';
import { harvestSession } from '../../src/keeper/harvest.mjs';

const HOUR = 60 * 60 * 1000;
const now = Date.now();

const jarCookie = (name, value, expires, domain = '.quick.aws.com') => ({ name, value, domain, expires });

/** A jar shaped like the real one: the session token plus two 30-minute nonces. */
function realJar({ sessionExpiresIn = 12 * HOUR } = {}) {
  const seconds = (ms) => Math.floor(ms / 1000);
  return [
    jarCookie('aws-ds-access-token', 'SESSION-TOKEN', seconds(now + sessionExpiresIn)),
    jarCookie('qs-nonce', 'NONCE', seconds(now + 30 * 60 * 1000)),
    jarCookie('cwr_s', 'CWR', seconds(now + 30 * 60 * 1000)),
    jarCookie('aws-ds-access-token', 'OTHER-DOMAIN', seconds(now + HOUR), 'evil.example'),
  ];
}

test('D-rẻ: the session expiry comes from aws-ds-access-token alone, not the minimum of the jar', () => {
  const jar = realJar();
  assert.equal(CDP_SESSION_COOKIE, SESSION_COOKIE_NAME, 'both helpers must name the same cookie');

  const expiry = sessionCookieExpiresAt(jar, { now });
  assert.equal(expiry, Math.floor((now + 12 * HOUR) / 1000) * 1000);
  // The wrong answer this guards against: `min` over the jar would be ~30 minutes.
  assert.ok(expiry - now > 11 * HOUR, `expected ~12h, got ${((expiry - now) / HOUR).toFixed(1)}h`);

  // A stale duplicate (same name, already dead) must not win, and an empty jar has no answer.
  assert.equal(sessionCookieExpiresAt([jarCookie('aws-ds-access-token', 'x', Math.floor((now - HOUR) / 1000))], { now }), null);
  assert.equal(sessionCookieExpiresAt([jarCookie('aws-ds-access-token', 'x', -1)], { now }), null, 'session-only cookie');
  assert.equal(sessionCookieExpiresAt([], { now }), null);
});

test('D-rẻ: a Set-Cookie-shaped header attributes Expires to the cookie it trails', () => {
  const sessionExpiry = Date.parse('2026-12-09T15:13:13Z');
  const nonceExpiry = Date.parse('2026-12-09T04:13:13Z');

  // Nonce first, session second: the session's own Expires must win, not the earlier one.
  const mixed = `qs-nonce=N1; Expires=${new Date(nonceExpiry).toUTCString()}; `
    + `aws-ds-access-token=T1; Expires=${new Date(sessionExpiry).toUTCString()}`;
  assert.equal(parseSessionCookieExpiry(mixed, now), sessionExpiry);

  // Order reversed must give the same answer (the attribute follows its own cookie).
  const reversed = `aws-ds-access-token=T1; Expires=${new Date(sessionExpiry).toUTCString()}; `
    + `qs-nonce=N1; Expires=${new Date(nonceExpiry).toUTCString()}`;
  assert.equal(parseSessionCookieExpiry(reversed, now), sessionExpiry);

  // `Max-Age` belongs to the same cookie.
  assert.equal(parseSessionCookieExpiry('aws-ds-access-token=T1; Max-Age=43200', now), now + 43_200 * 1000);

  // Regression (Neon review R40b): `Path=` / `Domain=` / `SameSite=` sit BETWEEN the cookie and its
  // `Expires`. Reading them as "a new cookie starts here" made the parse return null — measured on
  // the pre-fix code with `aws-ds-access-token=T; Path=/; Expires=…`.
  const withAttributes = `aws-ds-access-token=T1; Path=/sn/account/1; Domain=.quick.aws.com; `
    + `Secure; HttpOnly; SameSite=Lax; Expires=${new Date(sessionExpiry).toUTCString()}`;
  assert.equal(parseSessionCookieExpiry(withAttributes, now), sessionExpiry, 'attributes must not reset the cookie name');
  assert.equal(
    parseSessionCookieExpiry(`aws-ds-access-token=T1; Path=/; Max-Age=43200`, now),
    now + 43_200 * 1000,
    'Max-Age behind other attributes still belongs to the session cookie',
  );

  // Round 2 (Neon): a comma inside `Expires=` is a DATE separator, not a cookie separator — this is
  // why the parser splits on ';' only. Splitting on ',' would cut the date and lose the expiry.
  const commaDate = 'Wed, 21 Oct 2026 07:28:00 GMT';
  assert.equal(parseSessionCookieExpiry(`aws-ds-access-token=T1; Expires=${commaDate}`, now), Date.parse(commaDate));

  // `Max-Age=` with an empty value must be ignored, not become `Number('') === 0` (expired now).
  assert.equal(parseSessionCookieExpiry('aws-ds-access-token=T1; Max-Age=', now), null);
  // RFC 6265 §5.3: Max-Age wins over Expires, whichever appears first.
  assert.equal(
    parseSessionCookieExpiry(`aws-ds-access-token=T1; Max-Age=43200; Expires=${commaDate}`, now),
    now + 43_200 * 1000,
  );
  assert.equal(
    parseSessionCookieExpiry(`aws-ds-access-token=T1; Expires=${commaDate}; Max-Age=3600`, now),
    now + 3_600 * 1000,
  );

  // A real pasted `Cookie:` header has NO attributes ⇒ "unknown", not a guess.
  assert.equal(parseSessionCookieExpiry('aws-ds-access-token=T1; qs-nonce=N1', now), null);
  // An Expires that belongs to another cookie is never borrowed.
  assert.equal(parseSessionCookieExpiry(`qs-nonce=N1; Expires=${new Date(nonceExpiry).toUTCString()}`, now), null);
});

test('D-rẻ: the floor guard refuses a sub-hour value instead of scheduling a storm', () => {
  const warn = console.warn;
  const warnings = [];
  console.warn = (line) => warnings.push(String(line));
  try {
    const tooShort = resolveSessionExpiresAt({ explicit: now + 30 * 60 * 1000, cookieWasProvided: true, now });
    assert.equal(tooShort.value, null);
    assert.equal(tooShort.ignored.code, 'SESSION_EXPIRY_BELOW_FLOOR');
    assert.equal(tooShort.ignored.remainingMin, 30);
    // The number is refused, not forgotten (Neon review R40b): "saw 30 min" ≠ "know nothing".
    assert.equal(tooShort.rejected.remainingMin, 30);
    assert.equal(tooShort.rejected.at, now);

    // ~12h is accepted untouched.
    const good = resolveSessionExpiresAt({ explicit: now + 12 * HOUR, cookieWasProvided: true, now });
    assert.equal(good.value, now + 12 * HOUR);
    assert.equal(good.ignored, null);
    assert.equal(good.rejected, null);

    // Already expired is real information, not a storm risk: keep it so the UI can say "expired".
    assert.equal(resolveSessionExpiresAt({ explicit: now - HOUR, cookieWasProvided: true, now }).value, now - HOUR);

    // A partial update (no cookie) keeps what was stored; a fresh cookie without info clears it.
    assert.equal(resolveSessionExpiresAt({ explicit: null, previous: now + 5 * HOUR, cookieWasProvided: false, now }).value, now + 5 * HOUR);
    assert.equal(resolveSessionExpiresAt({ explicit: null, previous: now + 5 * HOUR, cookieWasProvided: true, now }).value, null);
  } finally {
    console.warn = warn;
  }
});

test('D-rẻ: the vault persists sessionExpiresAt and keeps it across a wsUrl-only update', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-vault-drate-'));
  const warn = console.warn;
  console.warn = () => {};
  try {
    const vault = new SessionVault({ dataDir: dir });
    const expiry = now + 12 * HOUR;

    const first = await vault.put('acc-1', {
      cookieHeader: 'aws-ds-access-token=SECRET; qs-nonce=N1',
      sessionExpiresAt: expiry,
    });
    assert.equal(first.sessionExpiresAt, expiry, 'describe() must expose it (this is what /admin/api/sessions spreads)');
    assert.equal(first.sessionExpired, false);
    assert.equal(await vault.get('acc-1').then((entry) => entry.sessionExpiresAt), expiry);

    // The seal must not leak the token, and the timestamp is deliberately plaintext metadata.
    const vaultFile = await fs.readFile(path.join(dir, 'sessions.enc.json'), 'utf8');
    assert.ok(!vaultFile.includes('SECRET'), 'the cookie value must stay sealed');
    assert.ok(vaultFile.includes('sessionExpiresAt'), 'the expiry is metadata, not a secret');

    // A partial update re-imports only the wsUrl (HANDOFF §7.6): the expiry must survive.
    const partial = await vault.put('acc-1', {
      wsUrl: 'wss://quick.aws.com/sn/account/1/wsproxy/service/S/operation/ChatBidirectionalStream'
        + '?awsAccountId=1&workingSessionId=S1&mbtc=T',
    });
    assert.equal(partial.sessionExpiresAt, expiry, 'a wsUrl-only update must not forget the session expiry');

    // A fresh cookie that says nothing replaces it: the old value described the OLD cookie.
    const reimported = await vault.put('acc-1', { cookieHeader: 'aws-ds-access-token=SECRET2' });
    assert.equal(reimported.sessionExpiresAt, null);

    // A 30-minute value is dropped with a warning instead of being stored.
    const shortLived = await vault.put('acc-1', {
      cookieHeader: 'aws-ds-access-token=SECRET3',
      sessionExpiresAt: Date.now() + 30 * 60 * 1000,
    });
    assert.equal(shortLived.sessionExpiresAt, null);
    // ...and the reason survives, so the UI can distinguish "refused" from "unknown".
    assert.equal(shortLived.sessionExpiryRejected.remainingMin, 30);
    assert.equal(shortLived.sessionExpiryRejected.code, 'SESSION_EXPIRY_BELOW_FLOOR');
  } finally {
    console.warn = warn;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('D-rẻ: the keeper harvest carries the CDP session expiry to the vault payload', async () => {
  const VALID_WS_URL =
    'wss://quick.aws.com/sn/account/123/wsproxy/service/SpaceNeedleConversationService/operation/ChatBidirectionalStream'
    + '?wsproxy-protocol=rpc-v2-cbor&awsAccountId=123&workingSessionId=S1&mbtc=TOK%3D';
  const sessionExpires = Math.floor((Date.now() + 12 * HOUR) / 1000);

  const cdp = {
    on: () => () => {},
    send: async (method) => {
      switch (method) {
        case 'Page.getNavigationHistory':
          return { currentIndex: 0, entries: [{ url: 'https://quick.aws.com/' }] };
        case 'Network.getAllCookies':
        case 'Storage.getCookies':
          return {
            cookies: [
              { name: 'aws-ds-access-token', value: 'TOKEN', domain: '.quick.aws.com', expires: sessionExpires },
              { name: 'qs-nonce', value: 'N', domain: '.quick.aws.com', expires: Math.floor((Date.now() + 30 * 60 * 1000) / 1000) },
            ],
          };
        case 'Page.reload':
          setTimeout(() => cdp.emit('Network.webSocketCreated', { url: VALID_WS_URL }), 5);
          return {};
        default:
          return {};
      }
    },
    emit(method, params) {
      if (method === 'Network.webSocketCreated') this.socket?.(params);
    },
  };
  // `on` must hand the socket handler back to the fake, so the harvest can observe the upgrade.
  cdp.on = (method, handler) => {
    if (method === 'Network.webSocketCreated') cdp.socket = handler;
    return () => {};
  };

  const result = await harvestSession({ cdp, timeoutMs: 500 });
  assert.equal(result.ok, true, result.code ?? 'harvest failed');
  assert.equal(result.sessionExpiresAt, sessionExpires * 1000);
  assert.ok(result.sessionExpiresAt - Date.now() > 11 * HOUR, 'must be the session token, not the 30-minute nonce');
});

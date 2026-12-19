import test from 'node:test';
import assert from 'node:assert/strict';
import { detectGoogleSession, detectIdpSession, isAwsSigninHost } from '../../src/keeper/google-session.mjs';

/**
 * HANDOFF §32 / C1-waiver: `alphajump` never auto-relogged because the keeper asked "does this profile
 * hold a *Google* session?". Measured on this machine: that profile's IdP is **AWS Sign-in** and it holds
 * persistent `aws-usi-authn` / `awsd2c-token` / `awsd2c-token-c` cookies expiring in 2027 — the same
 * long-lived shape as the Google SSO family. These tests pin the widened detector.
 */

const CHROME_EPOCH_OFFSET_MICROS = 11_644_473_600_000_000n;
const futureMicros = (ms = 90 * 24 * 60 * 60_000) => (BigInt(Date.now() + ms) * 1_000n + CHROME_EPOCH_OFFSET_MICROS).toString();
const pastMicros = (ms = 60 * 60_000) => (BigInt(Date.now() - ms) * 1_000n + CHROME_EPOCH_OFFSET_MICROS).toString();
const fake = (rows) => () => ({ prepare: () => ({ all: () => rows }), close: () => {} });
const probe = (rows, fn = detectIdpSession) => fn('/p', { exists: () => true, open: fake(rows) });

test('AWS Sign-in host matching is dot-anchored: real hosts pass, look-alikes never do', () => {
  for (const host of ['signin.aws', '.signin.aws', '.us-east-1.sso.signin.aws', 'us-east-1.signin.aws', '.aws.amazon.com', 'aws.amazon.com', 'profile.aws.amazon.com']) {
    assert.equal(isAwsSigninHost(host), true, `${host} is an AWS Sign-in host`);
  }
  for (const host of ['evil-signin.aws', 'signin.aws.attacker.test', 'fakeaws.amazon.com', 'notsignin.aws', '.google.com', '', null]) {
    assert.equal(isAwsSigninHost(host), false, `${String(host)} must not pass`);
  }
});

test('an AWS Sign-in profile (alphajump shape) counts as a usable IdP session', () => {
  const rows = [
    { host_key: '.signin.aws', name: 'aws-usi-authn', expires_text: futureMicros(), is_persistent: 1 },
    { host_key: '.us-east-1.sso.signin.aws', name: 'awsd2c-token-c', expires_text: futureMicros(), is_persistent: 1 },
    { host_key: '.aws.amazon.com', name: 'awsd2c-token', expires_text: futureMicros(), is_persistent: 1 },
    // device-y cookies and quick's own 12h token must never be mistaken for the IdP session
    { host_key: 'profile.aws.amazon.com', name: 'aws-user-profile-ubid', expires_text: futureMicros(), is_persistent: 1 },
    { host_key: '.quick.aws.com', name: 'aws-ds-access-token', expires_text: futureMicros(), is_persistent: 1 },
    // the google family is absent in this profile
    { host_key: '.google.com', name: 'NID', expires_text: futureMicros(), is_persistent: 1 },
  ];

  const g = probe(rows, detectGoogleSession);
  assert.equal(g.hasGoogleSession, false, 'the Google detector keeps its own meaning');
  assert.equal(g.hasAwsSigninSession, true);
  assert.deepEqual(g.awsNames, ['aws-usi-authn', 'awsd2c-token', 'awsd2c-token-c']);
  assert.equal(g.awsReason, 'AWS_SIGNIN_SESSION_OK');

  const idp = probe(rows);
  assert.equal(idp.hasIdpSession, true);
  assert.equal(idp.idp, 'aws-signin');
  assert.equal(idp.reason, 'AWS_SIGNIN_SESSION_OK');
});

test('AWS session cookie / expired / look-alike host is NOT a usable session', () => {
  const sessionCookieRows = [
    { host_key: '.signin.aws', name: 'aws-usi-authn', expires_text: '0', is_persistent: 0 },
  ];
  assert.equal(probe(sessionCookieRows, detectGoogleSession).hasAwsSigninSession, false,
    'a session cookie dies with the browser — no durable IdP login');
  assert.equal(probe(sessionCookieRows).hasIdpSession, false);

  const expiredRows = [
    { host_key: '.us-east-1.sso.signin.aws', name: 'awsd2c-token-c', expires_text: pastMicros(), is_persistent: 1 },
  ];
  assert.equal(probe(expiredRows, detectGoogleSession).hasAwsSigninSession, false);
  assert.equal(probe(expiredRows).hasIdpSession, false);
  assert.match(probe(expiredRows).awsReason, /AWS_SIGNIN_SESSION_EXPIRED/);

  const soonRows = [
    { host_key: '.signin.aws', name: 'aws-usi-authn', expires_text: futureMicros(10 * 60_000), is_persistent: 1 },
  ];
  assert.equal(probe(soonRows, detectGoogleSession).hasAwsSigninSession, false, 'shorter than the 30m re-login lead is not usable');

  const lookalikeRows = [
    { host_key: 'evil-signin.aws', name: 'aws-usi-authn', expires_text: futureMicros(), is_persistent: 1 },
  ];
  assert.equal(probe(lookalikeRows, detectGoogleSession).hasAwsSigninSession, false, 'a look-alike host must not satisfy the guard');
  assert.equal(probe(lookalikeRows).hasIdpSession, false);

  const nonPersistentRows = [
    { host_key: '.signin.aws', name: 'aws-usi-authn', expires_text: futureMicros(), is_persistent: 0 },
  ];
  assert.equal(probe(nonPersistentRows, detectGoogleSession).hasAwsSigninSession, false, 'is_persistent=0 cannot outlive a Chrome launch');
});

test('detectIdpSession keeps the fail-open contract: absent => false, unreadable => null', () => {
  assert.equal(detectIdpSession('/p', { exists: () => false }).hasIdpSession, false);
  assert.equal(detectIdpSession('/p', { exists: () => false }).idp, null);
  const unreadable = detectIdpSession('/p', { exists: () => true, open: () => null });
  assert.equal(unreadable.hasIdpSession, null, 'unreadable DB must stay undetermined, never "no"');
  assert.equal(unreadable.reason, 'COOKIE_DB_UNREADABLE');

  const googleProfile = probe([{ host_key: '.google.com', name: 'SID' }, { host_key: 'accounts.google.com', name: 'LSID' }]);
  assert.equal(googleProfile.hasIdpSession, true);
  assert.equal(googleProfile.idp, 'google');
  assert.equal(googleProfile.reason, 'OK');

  const empty = probe([{ host_key: '.google.com', name: 'NID' }]);
  assert.equal(empty.hasIdpSession, false);
  assert.equal(empty.idp, null);
});

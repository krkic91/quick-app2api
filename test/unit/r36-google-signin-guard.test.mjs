/**
 * Review R36 — the "This browser or app may not be secure" block, third occurrence, real root cause.
 *
 * History of the wrong answers, kept here because the guards below exist to stop a fourth one:
 *  - R31 attributed the block to CDP, then fixed only the account drawer and left three
 *    `mode: 'login'` call sites (Add account among them), so the block came straight back.
 *  - R33 fixed those call sites but kept a CDP mode as the default.
 *  - R35 "proved" CDP was harmless by signing in to Google with a driven browser — on a profile that
 *    ALREADY held Google auth cookies from an earlier `seed` run. Google performed no authentication,
 *    only a consent redirect, so the experiment never tested what it claimed to test. It then promoted
 *    `cdp-clean` to the default path, and the block returned for every fresh profile.
 *
 * Ground truth (dumped from the Chrome `Cookies` DB on this machine): a fresh profile + CDP is refused
 * by Google; a fresh profile without CDP (`seed`) is accepted. So:
 *  A. the default for interactive sign-in is `seed`;
 *  B. `cdp-clean` is refused when the profile holds no Google session — a guard rail, because a
 *     warning is something an operator clicks past;
 *  C. that check must FAIL OPEN: an unreadable cookie database must never block the operator;
 *  D. the launch log must record enough evidence (profile state, flags, Google-session answer) that the
 *     next investigation cannot repeat the R35 confounder;
 *  E. none of that telemetry may contain a secret.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '../..');

/* ------------------------------------- A: the guard decides on real profiles ---- */

test('R36: detectGoogleSession reads the real cookie DB and reports names only', async () => {
  const { detectGoogleSession } = await import('../../src/keeper/google-session.mjs');
  const fake = (rows) => () => ({
    prepare: () => ({ all: () => rows }),
    close: () => {},
  });

  const withSession = detectGoogleSession('/p', {
    exists: () => true,
    open: fake([
      { host_key: '.google.com', name: 'SID' },
      { host_key: '.google.com', name: 'NID' },
      { host_key: '.quick.aws.com', name: 'sessionid' },
    ]),
  });
  assert.equal(withSession.hasGoogleSession, true);
  assert.deepEqual(withSession.names, ['SID'], 'only auth cookies, never every google cookie');
  assert.equal(withSession.reason, 'OK');

  // The modern `__Secure-*` family must count too: Google is migrating away from plain `SID`, and a
  // check hardcoded to `SID` would produce false negatives the day it disappears.
  const modern = detectGoogleSession('/p', {
    exists: () => true,
    open: fake([{ host_key: '.google.com', name: '__Secure-1PSID' }]),
  });
  assert.equal(modern.hasGoogleSession, true);
  assert.deepEqual(modern.names, ['__Secure-1PSID']);

  // A working database that genuinely has no auth cookie is the only "false" — and it is what a fresh
  // profile looks like. `__Host-GAPS` is the trap here: it is a device-recognition cookie that
  // persists across sign-out and is written merely by visiting the sign-in page, so it must NOT count
  // as authentication (review R38 — HANDOFF §24.9-6 briefly claimed the opposite).
  const fresh = detectGoogleSession('/p', {
    exists: () => true,
    open: fake([{ host_key: 'accounts.google.com', name: '__Host-GAPS' }, { host_key: '.google.com', name: 'NID' }]),
  });
  assert.equal(fresh.hasGoogleSession, false);
  assert.equal(fresh.reason, 'NO_GOOGLE_AUTH_COOKIE');
  // ...but the evidence is published, so a refusal can be diagnosed instead of argued about.
  assert.deepEqual(fresh.visited, ['NID', '__Host-GAPS']);

  // The `accounts.google.com` SSO family (`LSID`) IS authentication, and it is on a DIFFERENT host
  // than `SID`. Missing it was a real false-negative: a profile signed in through the SSO host alone
  // looks like "no session" and gets a spurious 409 (review R38).
  const ssoOnly = detectGoogleSession('/p', {
    exists: () => true,
    open: fake([
      { host_key: 'accounts.google.com', name: 'LSID' },
      { host_key: 'accounts.google.com', name: '__Host-GAPS' },
    ]),
  });
  assert.equal(ssoOnly.hasGoogleSession, true, 'LSID is an auth cookie even without SID');
  assert.deepEqual(ssoOnly.names, ['LSID'], 'the value never enters `names`; only the cookie name does');
  assert.equal(ssoOnly.reason, 'OK');

  // The three real profiles measured on this machine, as a regression pin:
  //  - signed in:  SID + SID-family + LSID family        -> true
  //  - fresh:      __Host-GAPS + OTZ + NID only          -> false  (this is `acc_3c6a58d19cc2`)
  //  - SSO only:   LSID without SID                      -> true   (the case the old list missed)
  const measuredFresh = detectGoogleSession('/p', {
    exists: () => true,
    open: fake([
      { host_key: 'accounts.google.com', name: '__Host-GAPS' },
      { host_key: 'accounts.google.com', name: 'OTZ' },
      { host_key: 'accounts.google.com', name: '__Host-GAPSTS' },
      { host_key: '.google.com', name: 'NID' },
    ]),
  });
  assert.equal(measuredFresh.hasGoogleSession, false, 'a visited-but-never-signed-in profile stays refused');
  assert.deepEqual(measuredFresh.visited, ['NID', 'OTZ', '__Host-GAPS', '__Host-GAPSTS']);
});

/* ---------------------------------------- B: fail-open, never block on doubt ---- */

test('R36: a MISSING cookie DB is "no session", only an UNREADABLE one fails open', async () => {
  const { detectGoogleSession } = await import('../../src/keeper/google-session.mjs');

  // Neon review R36-1: an absent file is not "unknown". A profile that has never written a cookie has
  // certainly never signed in to Google, so this must be `false` (the guard refuses `cdp-clean`).
  // Returning `null` here would let a FRESH profile through the exact hole the guard closes.
  const missing = detectGoogleSession('/p', { exists: () => false });
  assert.equal(missing.hasGoogleSession, false);
  assert.equal(missing.reason, 'COOKIE_DB_ABSENT');
  assert.equal(missing.dbState, 'missing');
  // Present but SQLite could not open it (locked by a running Chrome, moved, corrupted).
  assert.equal(
    detectGoogleSession('/p', { exists: () => true, open: () => null }).hasGoogleSession,
    null,
  );
  // Opened, but the query threw (schema change, mid-write database).
  const throwing = () => ({
    prepare: () => {
      throw new Error('no such table: cookies');
    },
    close: () => {},
  });
  assert.equal(
    detectGoogleSession('/p', { exists: () => true, open: throwing }).hasGoogleSession,
    null,
  );
});

/* ---------------------------- C: the keeper refuses cdp-clean on a fresh profile ---- */

test('R36: the keeper refuses cdp-clean without a Google session, and allows it with one', async () => {
  const { createKeeper } = await import('../../src/keeper/server.mjs');
  const { readKeeperConfig } = await import('../../src/keeper/config.mjs');

  const profileRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'r36-'));
  const freshProfile = path.join(profileRoot, 'acc-fresh');
  await fsp.mkdir(path.join(freshProfile, 'Default', 'Network'), { recursive: true });

  const makeKeeper = (allowCdpFreshLogin) => createKeeper({
    config: {
      ...readKeeperConfig({ QUICK_KEEPER_TOKEN: 'x'.repeat(32) }),
      url: 'http://127.0.0.1:0',
      gateway: 'http://127.0.0.1:1',
      token: 'x'.repeat(32),
      tokenSource: 'test',
      profileRoot,
      legacyProfileDir: null,
      chromePath: '/fake/chrome',
      armed: true,
      mode: 'reactive',
      pollMs: 20_000,
      loginTimeoutMs: 1_000,
      harvestTimeoutMs: 1_000,
      maxLaunchesPerHour: 10,
      cooldownMs: 0,
      allowCdpLogin: true,
      allowCdpFreshLogin,
    },
    deps: { log: () => {}, platform: 'linux' },
  });

  // Neon review R36-1: a profile with no cookie database at all is a FRESH profile, so `cdp-clean`
  // must be refused — this is exactly the scenario that produced the Google block three times.
  const { DatabaseSync } = await import('node:sqlite');
  const dbFile = path.join(freshProfile, 'Default', 'Network', 'Cookies');
  assert.throws(
    () => makeKeeper(false).requestRefresh({ accountId: 'acc-fresh', mode: 'cdp-clean' }),
    (err) => {
      assert.equal(err.code, 'KEEPER_CDP_NEEDS_GOOGLE_SESSION');
      assert.equal(err.status, 409);
      // The message has to name the path that works, or the operator just retries the same button.
      assert.match(err.message, /seed/, 'the refusal must point at the mode that works');
      assert.match(err.message, /Đăng nhập \(Chrome\)/);
      assert.match(err.message, /QUICK_KEEPER_ALLOW_CDP_FRESH_LOGIN=1/, 'the escape hatch must be documented');
      return true;
    },
    'no cookie database = never signed in to Google = refuse the driven browser',
  );



  // A readable database that holds only non-auth Google cookies (`__Host-GAPS`, `NID`) is still a
  // fresh sign-in: no authentication has happened here.
  const db = new DatabaseSync(dbFile);
  db.exec('create table cookies (host_key text, name text, value text, is_persistent int, expires_utc int)');
  db.prepare('insert into cookies (host_key, name, value, expires_utc) values (?, ?, ?, ?)')
    .run('accounts.google.com', '__Host-GAPS', 'not-an-auth-cookie', 0);
  db.close();

  const keeper = makeKeeper(false);
  assert.throws(
    () => keeper.requestRefresh({ accountId: 'acc-fresh', mode: 'cdp-clean' }),
    (err) => {
      assert.equal(err.code, 'KEEPER_CDP_NEEDS_GOOGLE_SESSION');
      assert.equal(err.status, 409);
      // The message has to name the path that works, or the operator just retries the same button.
      assert.match(err.message, /seed/, 'the refusal must point at the mode that works');
      assert.match(err.message, /Đăng nhập \(Chrome\)/);
      assert.match(err.message, /QUICK_KEEPER_ALLOW_CDP_FRESH_LOGIN=1/, 'the escape hatch must be documented');
      return true;
    },
    'non-auth Google cookies only = still a fresh sign-in',
  );

  // The same profile WITH a Google auth cookie is a legitimate re-auth: single-phase CDP is allowed.
  const db2 = new DatabaseSync(dbFile);
  db2.prepare('insert into cookies (host_key, name, value, expires_utc) values (?, ?, ?, ?)')
    .run('.google.com', 'SID', 'redacted', 0);
  db2.close();
  assert.doesNotThrow(() => makeKeeper(false).requestRefresh({ accountId: 'acc-fresh', mode: 'cdp-clean' }),
    'a profile that already holds a Google session may use the single-phase path');
  await makeKeeper(false).cancel();

  // Neon review R36-2: an EXPIRED auth cookie is not a usable session. Letting it through would send
  // the operator to a driven browser that Google refuses anyway — the same symptom, a worse diagnosis.
  const db3 = new DatabaseSync(dbFile);
  db3.prepare('delete from cookies where name = ?').run('SID');
  // Chrome stores expiry as microseconds since 1601-01-01, i.e. `unixMs * 1000 + 11644473600000000`.
  // The test uses a REAL-shaped value (a time one hour in the past) rather than a sentinel like `1`:
  // a sentinel passes even if the unit (ms vs µs) or the epoch offset is wrong, which is exactly the
  // bug that silently disabled this guard once already (Neon review R36 follow-up).
  const CHROME_EPOCH_OFFSET_MICROS = 11_644_473_600_000_000n;
  const oneHourAgoMicros = BigInt(Date.now() - 3_600_000) * 1_000n + CHROME_EPOCH_OFFSET_MICROS;
  db3.prepare('insert into cookies (host_key, name, value, expires_utc) values (?, ?, ?, ?)')
    .run('.google.com', 'SID', 'expired', oneHourAgoMicros.toString());
  // (No second, live cookie here: one live auth cookie would make the guard allow the run, which is
  // correct — the point of this case is the profile whose ONLY auth cookie has expired.)
  db3.close();
  assert.throws(() => makeKeeper(false).requestRefresh({ accountId: 'acc-fresh', mode: 'cdp-clean' }),
    (err) => err.code === 'KEEPER_CDP_NEEDS_GOOGLE_SESSION',
    'an expired Google session must not be mistaken for one that can authenticate');

  // And the escape hatch lets an operator past the guard when Google renames the cookies.
  assert.doesNotThrow(() => makeKeeper(true).requestRefresh({ accountId: 'acc-fresh', mode: 'cdp-clean' }));
});

test('R45: cdp-clean is allowed for an AWS Sign-in profile (alphajump), refused on a look-alike/expired/session cookie', async () => {
  const { createKeeper } = await import('../../src/keeper/server.mjs');
  const { readKeeperConfig } = await import('../../src/keeper/config.mjs');
  const { DatabaseSync } = await import('node:sqlite');

  const profileRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'r45-'));
  const profile = path.join(profileRoot, 'acc-alphajump');
  await fsp.mkdir(path.join(profile, 'Default', 'Network'), { recursive: true });
  const dbFile = path.join(profile, 'Default', 'Network', 'Cookies');

  const makeKeeper = (allowCdpFreshLogin) => createKeeper({
    config: {
      ...readKeeperConfig({ QUICK_KEEPER_TOKEN: 'x'.repeat(32) }),
      url: 'http://127.0.0.1:0',
      gateway: 'http://127.0.0.1:1',
      token: 'x'.repeat(32),
      tokenSource: 'test',
      profileRoot,
      legacyProfileDir: null,
      chromePath: '/fake/chrome',
      armed: true,
      mode: 'reactive',
      pollMs: 20_000,
      loginTimeoutMs: 1_000,
      harvestTimeoutMs: 1_000,
      maxLaunchesPerHour: 10,
      cooldownMs: 0,
      allowCdpLogin: true,
      allowCdpFreshLogin,
    },
    deps: { log: () => {}, platform: 'linux' },
  });

  const CHROME_EPOCH_OFFSET_MICROS = 11_644_473_600_000_000n;
  const futureMicros = () => (BigInt(Date.now() + 86_400_000) * 1_000n + CHROME_EPOCH_OFFSET_MICROS).toString();
  const pastMicros = () => (BigInt(Date.now() - 3_600_000) * 1_000n + CHROME_EPOCH_OFFSET_MICROS).toString();

  const reset = (rows) => {
    const db = new DatabaseSync(dbFile);
    db.exec('drop table if exists cookies');
    db.exec('create table cookies (host_key text, name text, value text, is_persistent int, expires_utc int)');
    const ins = db.prepare('insert into cookies (host_key, name, value, is_persistent, expires_utc) values (?, ?, ?, ?, ?)');
    for (const row of rows) ins.run(row.host, row.name, 'redacted', row.persistent, row.expires);
    db.close();
  };

  // The measured alphajump shape: persistent AWS Sign-in cookies on .signin.aws / *.signin.aws.
  reset([
    { host: '.signin.aws', name: 'aws-usi-authn', persistent: 1, expires: futureMicros() },
    { host: '.us-east-1.sso.signin.aws', name: 'awsd2c-token-c', persistent: 1, expires: futureMicros() },
  ]);
  assert.doesNotThrow(
    () => makeKeeper(false).requestRefresh({ accountId: 'acc-alphajump', mode: 'cdp-clean' }),
    'an AWS Sign-in profile holds a long-lived IdP session, so cdp-clean is legitimate',
  );
  await makeKeeper(false).cancel();

  // A look-alike host is not an IdP session, even with a matching cookie name.
  reset([{ host: 'evil-signin.aws', name: 'aws-usi-authn', persistent: 1, expires: futureMicros() }]);
  assert.throws(
    () => makeKeeper(false).requestRefresh({ accountId: 'acc-alphajump', mode: 'cdp-clean' }),
    (err) => err.code === 'KEEPER_CDP_NEEDS_GOOGLE_SESSION' && err.status === 409,
    'a look-alike host must not satisfy the guard',
  );

  // Expired AWS session => refuse.
  reset([{ host: '.signin.aws', name: 'aws-usi-authn', persistent: 1, expires: pastMicros() }]);
  assert.throws(
    () => makeKeeper(false).requestRefresh({ accountId: 'acc-alphajump', mode: 'cdp-clean' }),
    (err) => err.code === 'KEEPER_CDP_NEEDS_GOOGLE_SESSION',
    'an expired AWS IdP session must not be mistaken for a usable one',
  );

  // Session cookie (expires 0 / non-persistent) disappears with Chrome => refuse.
  reset([{ host: '.signin.aws', name: 'aws-usi-authn', persistent: 0, expires: '0' }]);
  assert.throws(
    () => makeKeeper(false).requestRefresh({ accountId: 'acc-alphajump', mode: 'cdp-clean' }),
    (err) => err.code === 'KEEPER_CDP_NEEDS_GOOGLE_SESSION',
    'a session cookie cannot outlive a Chrome launch',
  );

  await fsp.rm(profileRoot, { recursive: true, force: true });
});

/* ----------------- D: the launch log carries the evidence, not just a verdict ---- */

test('R36: launchFingerprint records the confounder that broke R35 (fresh vs reused)', async () => {
  const { launchFingerprint, chromeVersion } = await import('../../src/keeper/chrome.mjs');

  const fresh = launchFingerprint({
    mode: 'cdp-clean',
    profileDir: path.join(os.tmpdir(), 'r36-no-such-profile'),
    headless: false,
    startUrl: 'https://quick.aws.com/',
    probeVersion: false,
  });
  assert.equal(fresh.profileState, 'fresh', 'a profile with no Default/ has never run');
  assert.equal(fresh.debugPort, true, 'cdp-clean must be visibly a debug-port launch');
  // The exact flag set is the evidence the old reviews guessed from memory. An absolute path must not
  // appear: `--user-data-dir` and the start URL are the only inputs we replace with markers.
  assert.deepEqual(fresh.flags, [
    '--user-data-dir=<profile>',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    '--window-size=1280,900',
    '<startUrl>',
  ]);

  const seed = launchFingerprint({ mode: 'seed', startUrl: 'https://quick.aws.com/', probeVersion: false });
  assert.equal(seed.debugPort, false, '`seed` must show no debug socket');

  // No absolute path may reach the log: only the profile basename.
  assert.ok(!JSON.stringify(fresh).includes(os.tmpdir()), 'the full profile path must never be logged');

  // Version comes from the on-disk layout (a GUI `--version` spawn can open a window on Windows).
  const fakeRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'r36-ver-'));
  await fsp.mkdir(path.join(fakeRoot, '158.0.8127.108'), { recursive: true });
  await fsp.mkdir(path.join(fakeRoot, '100.0.1000.1'), { recursive: true });
  await fsp.writeFile(path.join(fakeRoot, 'chrome.exe'), '');
  assert.equal(
    chromeVersion(path.join(fakeRoot, 'chrome.exe'), { platform: 'win32' }),
    '158.0.8127.108',
    'the highest versioned sibling directory wins',
  );
});

/* ------------------------------------------- E: telemetry contains no secret ---- */

test('R36: the sign-in flow log strips query/hash so tokens cannot leak', async () => {
  const { sanitizeUrlForLog } = await import('../../src/keeper/harvest.mjs');

  // A callback URL is exactly where `code`, `state` and AWS tokens travel.
  assert.equal(
    sanitizeUrlForLog('https://quick.aws.com/sn?mbtc=SECRET#access_token=ALSO_SECRET'),
    'https://quick.aws.com/sn',
  );
  assert.equal(
    sanitizeUrlForLog('https://accounts.google.com/o/oauth2/v2/auth?client_id=x&code=SECRET'),
    'https://accounts.google.com/o/oauth2/v2/auth',
  );
  assert.equal(sanitizeUrlForLog('not a url'), null);
  assert.equal(sanitizeUrlForLog(''), null);
});

test('R36: waitForSignIn reports the navigation chain and phase timings to onFlow', async () => {
  const { waitForSignIn } = await import('../../src/keeper/harvest.mjs');

  const pages = [
    'https://accounts.google.com/o/oauth2/v2/auth?code=SECRET',
    'https://signin.aws.amazon.com/signin?state=SECRET',
    'https://quick.aws.com/?mbtc=SECRET',
  ];
  let index = 0;
  const flows = [];
  // A stub CDP: `currentPageUrl` reads Page.getNavigationHistory, `readCookies` reads
  // Network.getAllCookies. Driving them through the real inspectors keeps the test honest about the
  // shape the keeper actually sees.
  const cdp = {
    send: async (method) => {
      if (method === 'Page.getNavigationHistory') {
        const url = pages[Math.min(index, pages.length - 1)];
        index += 1;
        return { currentIndex: 0, entries: [{ url }] };
      }
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { url: pages[Math.min(index, pages.length - 1)] } } };
      if (method === 'Network.getAllCookies' || method === 'Storage.getCookies') {
        return { cookies: [{ name: 'aws-ds-access-token', value: 'SECRET', expires: -1 }] };
      }
      return {};
    },
    on: () => () => {},
  };

  const result = await waitForSignIn(cdp, {
    timeoutMs: 60_000,
    pollMs: 0,
    sleep: async () => {},
    stopOnIdp: false,
    onFlow: (flow) => flows.push(flow),
  });

  assert.equal(result.state, 'signed_in');
  assert.equal(flows.length, 1, 'the flow is reported exactly once');
  const flow = flows[0];
  assert.ok(flow.transitions.length >= 2, 'the chain must show more than the landing page');
  assert.match(flow.transitions[0].url, /^https:\/\/accounts\.google\.com/);
  assert.ok(flow.firstIdpAtMs !== null, 'the IdP hop is the interesting moment');
  assert.ok(flow.signedInAtMs !== null);
  // The whole point: no secret may appear anywhere in the emitted evidence.
  const serialized = JSON.stringify(flow);
  assert.ok(!serialized.includes('SECRET'), `a token leaked into the flow log: ${serialized}`);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  chromeArgs,
  closeChrome,
  launchChrome,
  profileLockState,
  readDevToolsActivePort,
  resolveChromePath,
} from '../../src/keeper/chrome.mjs';

async function tempProfile() {
  return fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-chrome-'));
}

function fakeChild() {
  const child = new EventEmitter();
  child.pid = 4242;
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    child.emit('exit', null, 'SIGKILL');
  };
  return child;
}

test('chrome: finds a browser, honours QUICK_KEEPER_CHROME, and never assumes a path exists', () => {
  const env = { PROGRAMFILES: 'C:\\PF', 'PROGRAMFILES(X86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' };
  const found = resolveChromePath({
    env,
    platform: 'win32',
    exists: (p) => p === 'C:\\PF\\Microsoft\\Edge\\Application\\msedge.exe',
  });
  assert.equal(found, 'C:\\PF\\Microsoft\\Edge\\Application\\msedge.exe');

  assert.equal(
    resolveChromePath({ env: { ...env, QUICK_KEEPER_CHROME: 'D:\\chrome.exe' }, platform: 'win32', exists: () => false }),
    null,
    'an explicit but missing path must not silently fall back to another browser'
  );
  assert.equal(
    resolveChromePath({ env: { ...env, QUICK_KEEPER_CHROME: 'D:\\chrome.exe' }, platform: 'win32', exists: () => true }),
    'D:\\chrome.exe'
  );
});

test('chrome: launch args use an ephemeral DevTools port and no automation-evasion flags', () => {
  const args = chromeArgs({ profileDir: 'C:\\profile', headless: true, startUrl: 'https://quick.aws.com/' });
  assert.ok(args.includes('--user-data-dir=C:\\profile'));
  assert.ok(args.includes('--remote-debugging-port=0'), 'ephemeral port: no fixed 9222 to be guessed');
  assert.ok(args.includes('--headless=new'));
  assert.equal(args.at(-1), 'https://quick.aws.com/');
  const joined = args.join(' ');
  for (const forbidden of ['remote-allow-origins', 'AutomationControlled', '--no-sandbox', 'disable-web-security']) {
    assert.equal(joined.includes(forbidden), false, `must not use ${forbidden}`);
  }
});

test('chrome: DevToolsActivePort is parsed, and a stale file is ignored', async () => {
  const dir = await tempProfile();
  const file = path.join(dir, 'DevToolsActivePort');
  const startedAt = Date.now();
  await fsp.writeFile(file, '51234\n/devtools/browser/abc-123\n');

  const parsed = await readDevToolsActivePort(dir, { timeoutMs: 500, startedAt });
  assert.deepEqual(parsed, { port: 51234, browserPath: '/devtools/browser/abc-123' });

  // Simulate a file left over from a crashed run: older than the launch timestamp.
  const stale = await readDevToolsActivePort(dir, {
    timeoutMs: 30,
    pollMs: 5,
    startedAt: startedAt + 60_000,
  }).catch((err) => err);
  assert.equal(stale.code, 'KEEPER_DEVTOOLS_PORT_TIMEOUT');
  await fsp.rm(dir, { recursive: true, force: true });
});

test('chrome: launch waits for the port file and reports an early exit', async () => {
  const dir = await tempProfile();
  const child = fakeChild();
  const spawnFn = (binary, args) => {
    assert.ok(args.includes('--remote-debugging-port=0'));
    fs.writeFileSync(path.join(dir, 'DevToolsActivePort'), '52000\n/devtools/browser/xyz\n');
    return child;
  };

  const handle = await launchChrome({
    chromePath: '/usr/bin/google-chrome',
    profileDir: dir,
    spawnFn,
    prepare: false,
    platform: 'linux',
    timeoutMs: 2_000,
  });
  assert.equal(handle.port, 52000);
  assert.equal(handle.cdpBase, 'http://127.0.0.1:52000');
  assert.equal(handle.pid, 4242);

  // A browser that dies before exposing a port must fail fast instead of hanging the keeper.
  const child2 = fakeChild();
  const exitDir = await tempProfile();
  const failing = launchChrome({
    chromePath: '/usr/bin/google-chrome',
    profileDir: exitDir,
    prepare: false,
    platform: 'linux',
    timeoutMs: 2_000,
    spawnFn: () => {
      setTimeout(() => child2.emit('exit', 1, null), 5);
      return child2;
    },
  });
  await assert.rejects(failing, (err) => err.code === 'KEEPER_CHROME_EXITED');

  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.rm(exitDir, { recursive: true, force: true });
});

test('chrome: close asks CDP first and falls back to killing the process tree', async () => {
  let killed = null;
  const graceful = {
    pid: 1,
    port: 5000,
    browserPath: '/devtools/browser/a',
    exited: Promise.resolve({ code: 0, signal: null }),
  };
  const sent = [];
  const openCdp = async () => ({
    send: async (method) => {
      sent.push(method);
      return {};
    },
    close: () => {},
  });
  const ok = await closeChrome(graceful, { openCdp, graceMs: 50 });
  assert.deepEqual(ok, { closed: true, forced: false });
  assert.deepEqual(sent, ['Browser.close']);

  let exitedResolve;
  const stuck = {
    pid: 777,
    port: 5001,
    browserPath: '/devtools/browser/b',
    exited: new Promise((resolve) => {
      exitedResolve = resolve;
    }),
  };
  const forced = await closeChrome(stuck, {
    openCdp: async () => {
      throw new Error('CDP gone');
    },
    platform: 'win32',
    killTree: (pid) => {
      killed = pid;
      exitedResolve({ code: null, signal: 'SIGKILL' });
    },
    graceMs: 20,
  });
  assert.equal(killed, 777, 'Windows orphans must be killed with /T /F');
  assert.equal(forced.forced, true);
});

test('chrome: a profile held by another browser fails before spawning (R11-C)', async () => {
  const dir = await tempProfile();
  // Windows uses `lockfile`, POSIX uses `SingletonLock`.
  fs.writeFileSync(path.join(dir, 'lockfile'), 'held');
  assert.deepEqual(profileLockState(dir, { platform: 'win32' }), {
    locked: true,
    lockPath: path.join(dir, 'lockfile'),
  });
  assert.equal(profileLockState(dir, { platform: 'linux' }).locked, false);

  let spawned = false;
  await assert.rejects(
    () => launchChrome({
      chromePath: '/fake/chrome',
      profileDir: dir,
      prepare: false,
      platform: 'win32',
      spawnFn: () => {
        spawned = true;
        return fakeChild();
      },
    }),
    (err) => err.code === 'KEEPER_PROFILE_LOCKED' && /Close that Chrome window/.test(err.message)
  );
  assert.equal(spawned, false, 'never spawn against a locked profile');
  await fsp.rm(dir, { recursive: true, force: true });
});

test('chrome: POSIX SingletonLock is a dangling symlink — lstat must still report it as locked (R12-1)', () => {
  const fsReal = fs;
  // Simulate Linux/macOS Chrome: `SingletonLock` is a symlink to `<hostname>-<pid>` that no longer
  // resolves. `existsSync`/`statSync` follow it (ENOENT) and would wrongly report "not locked".
  const lstat = (p) => {
    if (p.endsWith('SingletonLock')) return { isSymbolicLink: () => true };
    const err = new Error(`ENOENT: ${p}`);
    err.code = 'ENOENT';
    throw err;
  };
  const posixState = profileLockState('/home/u/.quick-app2api/chrome-profile', { platform: 'linux', lstat });
  assert.equal(posixState.locked, true);
  assert.equal(path.basename(posixState.lockPath), 'SingletonLock');
  // The old, buggy implementation for contrast: following the symlink reports "unlocked".
  assert.equal(fsReal.existsSync('/nonexistent/SingletonLock'), false);

  // A genuinely unlocked profile (no lock entry at all) stays unlocked.
  const empty = () => {
    const err = new Error('ENOENT');
    err.code = 'ENOENT';
    throw err;
  };
  assert.equal(profileLockState('/p', { platform: 'linux', lstat: empty }).locked, false);
});

test('R24: one Chrome profile per account, with no path escape', async () => {
  const { profileDirForAccount, keeperProfileRoot, legacySharedProfile } = await import('../../src/keeper/config.mjs');
  const root = keeperProfileRoot({ env: { QUICK_KEEPER_PROFILE: 'C:\\profiles' }, platform: 'win32' });
  assert.equal(root, 'C:\\profiles');

  const a = profileDirForAccount(root, 'acc_04bfce52e32f');
  const b = profileDirForAccount(root, 'acc_5127b16f838d');
  assert.notEqual(a, b, 'two accounts must never share one profile (that is the R24 bug)');
  assert.equal(path.dirname(a), path.dirname(b));

  // Anything that could escape the root is refused, not sanitised into something surprising.
  for (const bad of ['../evil', '..\\evil', 'a/b', 'a\\b', '', '   ', 'x'.repeat(65), 'acc id']) {
    assert.throws(() => profileDirForAccount(root, bad), (err) => err.code === 'KEEPER_PROFILE_ID_INVALID', `must refuse ${JSON.stringify(bad)}`);
  }

  // Legacy shared profile is a real sibling of the per-account dirs (so it can be cleaned up once).
  const legacy = legacySharedProfile({ env: {}, platform: 'win32', localAppData: 'C:\\AppData\\Local' });
  assert.equal(legacy, path.join('C:\\AppData\\Local', 'quick-app2api', 'profiles', 'quick'));
  assert.equal(legacySharedProfile({ env: { QUICK_KEEPER_PROFILE: 'D:\\mine' }, platform: 'win32' }), null,
    'an explicit root has no known legacy sibling to delete');
});

test('R25: the legacy profile directory name is reserved, so cleanup can never eat a live account', async () => {
  const { profileDirForAccount, keeperProfileRoot, LEGACY_PROFILE_DIRNAME } = await import('../../src/keeper/config.mjs');
  const root = keeperProfileRoot({ env: { QUICK_KEEPER_PROFILE: 'C:\\p' }, platform: 'win32' });
  // An account literally named "quick" would collide with the pre-R24 shared profile path, and the
  // startup cleanup would delete that account's live profile on every restart.
  for (const reserved of ['quick', 'QUICK', ' Quick ']) {
    assert.throws(() => profileDirForAccount(root, reserved), (err) => err.code === 'KEEPER_PROFILE_ID_INVALID',
      `"${reserved}" must be refused`);
  }
  assert.equal(LEGACY_PROFILE_DIRNAME, 'quick');
  // A normal id still works.
  assert.equal(path.basename(profileDirForAccount(root, 'quick2')), 'quick2');
});

test('R26: disposable-only compaction keeps the SSO files and never escapes the profile', async () => {
  const { compactProfile, profileSize, DISPOSABLE_PROFILE_ENTRIES, chromeArgs } = await import('../../src/keeper/chrome.mjs');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-compact-root-'));
  const profile = path.join(root, 'acc-1');
  await fsp.mkdir(path.join(profile, 'Default', 'Cache'), { recursive: true });
  await fsp.mkdir(path.join(profile, 'Default', 'Network'), { recursive: true });
  await fsp.mkdir(path.join(profile, 'Default', 'Local Storage'), { recursive: true });
  await fsp.mkdir(path.join(profile, 'ShaderCache'), { recursive: true });
  await fsp.mkdir(path.join(profile, 'Crashpad'), { recursive: true });
  // The files that carry the session (must survive) …
  await fsp.writeFile(path.join(profile, 'Default', 'Network', 'Cookies'), Buffer.alloc(32 * 1024));
  await fsp.writeFile(path.join(profile, 'Local State'), Buffer.alloc(8 * 1024));
  await fsp.writeFile(path.join(profile, 'Default', 'Preferences'), Buffer.alloc(8 * 1024));
  await fsp.writeFile(path.join(profile, 'Default', 'Local Storage', 'leveldb'), Buffer.alloc(4 * 1024));
  // … and the junk that must go.
  await fsp.writeFile(path.join(profile, 'Default', 'Cache', 'blob'), Buffer.alloc(3 * 1024 * 1024));
  await fsp.writeFile(path.join(profile, 'ShaderCache', 'shader'), Buffer.alloc(1024 * 1024));
  await fsp.writeFile(path.join(profile, 'Crashpad', 'dump'), Buffer.alloc(512 * 1024));

  const before = await profileSize(profile);
  assert.ok(before > 4 * 1024 * 1024, `expected >4MB before compaction, got ${before}`);

  const out = await compactProfile(profile, { root });
  assert.ok(out.reclaimedBytes > 4 * 1024 * 1024, 'at least the 4.5 MB of junk is reclaimed');
  assert.equal(out.removed.includes('Default/Cache'), true);
  assert.equal(out.removed.includes('ShaderCache'), true);

  // The session-bearing files are untouched.
  for (const keep of ['Default/Network/Cookies', 'Local State', 'Default/Preferences', 'Default/Local Storage/leveldb']) {
    await fsp.access(path.join(profile, keep));
  }
  // ~90 KB left instead of megabytes.
  assert.ok(out.afterBytes < 200 * 1024, `after compaction the profile should be tiny, got ${out.afterBytes}`);

  // A path outside the root is refused.
  const other = await fsp.mkdtemp(path.join(os.tmpdir(), 'keeper-other-'));
  await assert.rejects(() => compactProfile(other, { root }), /outside the keeper profile root/);
  // A filesystem root is refused.
  await assert.rejects(() => compactProfile('C:', { root: null }), /filesystem root/);

  // Launch flags prevent most of the bloat from being written in the first place.
  const args = chromeArgs({ profileDir: profile, headless: true }).join(' ');
  for (const flag of ['--disable-extensions', '--disable-default-apps', '--disable-component-update', '--disk-cache-size=1048576']) {
    assert.ok(args.includes(flag), `missing anti-bloat flag ${flag}`);
  }
  assert.ok(DISPOSABLE_PROFILE_ENTRIES.includes('Default/Cache'));
  assert.equal(DISPOSABLE_PROFILE_ENTRIES.some((e) => /Network|Local Storage|IndexedDB|Preferences|Local State/.test(e)), false,
    'never list a session-bearing path as disposable');

  await fsp.rm(root, { recursive: true, force: true });
  await fsp.rm(other, { recursive: true, force: true });
});

/**
 * Neon R31 — `seed` mode: sign in through a third-party IdP with a Chrome that looks hand-launched.
 *
 * The whole point is what is ABSENT from the command line, so these assertions are negative by
 * design: a future "helpful" flag addition would silently break Google/SSO sign-in otherwise.
 */
test('chrome: seed mode drops the debug socket and every anti-telemetry flag (R31)', async () => {
  const { chromeArgs, isDefaultUserDataDir, defaultUserDataDirs } = await import('../../src/keeper/chrome.mjs');
  const profileDir = path.join(os.tmpdir(), 'keeper-seed-profile');

  const seed = chromeArgs({ profileDir, startUrl: 'https://quick.aws.com/', mode: 'seed' });
  const harvest = chromeArgs({ profileDir, startUrl: 'https://quick.aws.com/', mode: 'harvest' });
  // Default is the harvest profile: unchanged behaviour for every existing caller.
  assert.deepEqual(
    chromeArgs({ profileDir, mode: 'harvest', startUrl: 'https://quick.aws.com/' }).slice(-1),
    ['https://quick.aws.com/'],
    'the start URL is always the last argument',
  );
  assert.deepEqual(
    chromeArgs({ profileDir, mode: 'seed', startUrl: 'https://quick.aws.com/' }).slice(-1),
    ['https://quick.aws.com/'],
  );
  // An explicit `mode` is required to change the flags: `mbtc`-era callers keep the CDP profile.
  assert.deepEqual(chromeArgs({ profileDir }).slice(0, 3), [
    `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check',
  ]);

  // The debug socket is the one thing a driven browser cannot hide.
  assert.ok(!seed.some((flag) => flag.startsWith('--remote-debugging')), 'seed must not open a DevTools endpoint');
  assert.ok(harvest.some((flag) => flag === '--remote-debugging-port=0'), 'harvest still drives Chrome');

  // An IdP weighs these signals; a hand-launched Chrome has them off.
  for (const flag of ['--disable-sync', '--disable-background-networking', '--disable-component-update',
    '--disable-extensions', '--disable-default-apps', '--disable-features=Translate,MediaRouter',
    '--disk-cache-size=1048576', '--media-cache-size=1048576']) {
    assert.equal(seed.includes(flag), false, `seed must not send ${flag}`);
    assert.equal(harvest.includes(flag), true, `harvest keeps ${flag}`);
  }

  // What must stay: the profile is ours, and no automation-evasion flag ever appears.
  assert.ok(seed.includes(`--user-data-dir=${profileDir}`));
  for (const forbidden of ['--no-sandbox', '--remote-allow-origins', '--disable-web-security',
    '--ignore-certificate-errors', '--enable-automation', '--disable-blink-features=AutomationControlled']) {
    assert.equal(seed.includes(forbidden), false, `seed must never send ${forbidden}`);
    assert.equal(harvest.includes(forbidden), false, `harvest must never send ${forbidden}`);
  }

  // seed is headed-only by contract; headless is only allowed if a caller explicitly asks.
  assert.equal(chromeArgs({ profileDir, mode: 'seed', headless: true }).includes('--headless=new'), true);
});

test('chrome: launchChrome refuses a DevTools port on the browser default profile (R31 + Chrome 136)', async () => {
  const { isDefaultUserDataDir, defaultUserDataDirs } = await import('../../src/keeper/chrome.mjs');
  const env = { LOCALAPPDATA: 'C:\\Users\\someone\\AppData\\Local', USERPROFILE: 'C:\\Users\\someone' };
  const defaults = defaultUserDataDirs({ env, platform: 'win32' });
  assert.ok(defaults.length >= 1);
  assert.ok(defaults.some((dir) => /Google[\\/]Chrome[\\/]User Data$/.test(dir)));

  // Trailing separator and case must not slip past: Windows treats them as the same directory.
  assert.equal(isDefaultUserDataDir(defaults[0], { env, platform: 'win32' }), true);
  assert.equal(isDefaultUserDataDir(`${defaults[0].toUpperCase()}\\`, { env, platform: 'win32' }), true);
  assert.equal(isDefaultUserDataDir('C:\\Users\\someone\\AppData\\Local\\quick-app2api\\profiles\\acc_1', { env, platform: 'win32' }), false);

  // A harvest launch on the default profile fails BEFORE spawning anything (no 15 s port timeout).
  let spawned = false;
  await assert.rejects(
    () => launchChrome({
      chromePath: 'C:\\chrome.exe',
      profileDir: defaults[0],
      env,
      platform: 'win32',
      spawnFn: () => { spawned = true; return fakeChild(); },
    }),
    (err) => err.code === 'KEEPER_PROFILE_IS_DEFAULT',
  );
  assert.equal(spawned, false, 'must refuse without starting a browser');

  // seed mode has no debug socket, so the same directory is not a security problem there.
  const profile = await tempProfile();
  const child = fakeChild();
  const handle = await launchChrome({
    chromePath: 'C:\\chrome.exe',
    profileDir: profile,
    mode: 'seed',
    spawnFn: () => child,
    prepare: false,
    platform: 'win32',
  });
  assert.equal(handle.port, null);
  assert.equal(handle.mode, 'seed');
  await fsp.rm(profile, { recursive: true, force: true });
});

test('chrome: a seed handle has no CDP endpoint, so closeChrome goes straight to the exit path (R31)', async () => {
  const { launchChrome, closeChrome, waitForChromeExit } = await import('../../src/keeper/chrome.mjs');
  const profile = await tempProfile();
  const child = fakeChild();
  const handle = await launchChrome({
    chromePath: 'C:\\chrome.exe',
    profileDir: profile,
    mode: 'seed',
    spawnFn: () => child,
    prepare: false,
  });
  assert.equal(handle.port, null);

  // No socket to close, so the handle must not wait 3 s for one that cannot exist.
  let openCalls = 0;
  const closed = await closeChrome(handle, {
    openCdp: async () => { openCalls += 1; throw new Error('should not be called'); },
    sleep: async () => {},
    platform: 'win32',
  });
  assert.equal(openCalls, 0, 'seed handles never open a CDP connection');
  assert.equal(closed.forced, true, 'no exit event yet, so the tree is killed');

  // waitForChromeExit resolves on the process exit, which is the only signal a seed run has.
  const child2 = fakeChild();
  const handle2 = await launchChrome({
    chromePath: 'C:\\chrome.exe',
    profileDir: profile,
    mode: 'seed',
    spawnFn: () => child2,
    prepare: false,
  });
  const waiting = waitForChromeExit(handle2, { sleep: (ms) => new Promise((r) => setTimeout(r, ms)), pollMs: 5 });
  child2.emit('exit', 0, null);
  const outcome = await waiting;
  assert.equal(outcome.reason, 'exit');
  assert.equal(outcome.forced, false);

  await fsp.rm(profile, { recursive: true, force: true });
});

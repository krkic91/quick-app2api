/**
 * Review R34 — second round of independent review (Neon + QuickPro) on the Google sign-in block.
 *
 * Three decisions, each with a guard so it cannot silently regress:
 *  A. the Admin UI offers ONE sign-in path (`seed`); the CDP one is gone from every button;
 *  B. `mode: 'login'` is refused unless the keeper opted in (`QUICK_KEEPER_ALLOW_CDP_LOGIN=1`),
 *     at the gateway AND inside `requestRefresh` (so no caller bypasses it);
 *  C. `waitForChromeExit` must wait for the PROFILE LOCK to clear, not merely for the process to
 *     exit — on Windows those are different moments, and returning early makes the next headless
 *     harvest fail intermittently with KEEPER_PROFILE_LOCKED.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '../..');

/* --------------------------------------------------- A: one UI entry point ---- */

test('R34: the Admin UI exposes no CDP sign-in button (only the clean-Chrome one)', async () => {
  const source = await fsp.readFile(path.join(repoRoot, 'src/admin-v2/app.js'), 'utf8');
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

  // No button (or any other surface) may request the CDP path.
  assert.doesNotMatch(code, /'Sign in \(CDP\)'/, 'the CDP button must stay deleted');
  assert.doesNotMatch(
    code,
    /requestKeeperRefresh\(\s*[A-Za-z0-9_.]+,\s*'login'/,
    'nothing may call requestKeeperRefresh with the CDP mode',
  );

  // Both supported paths stay reachable, and both route through the single wrapper.
  assert.match(code, /requestKeeperSignInPrimary\(/, 'the primary sign-in wrapper must exist');
  assert.match(code, /function requestKeeperCdp\(/, 'the CDP re-auth wrapper must exist');
  assert.match(code, /function requestKeeperSignIn\(/, 'both must funnel through one implementation');

  // Review R36 (corrected root cause): the default is `seed` — clean Chrome, no debug socket. R35 had
  // made `cdp-clean` primary from a measurement taken on a profile that already held a Google session,
  // so Google never authenticated and the conclusion was void. A fresh profile + CDP is refused.
  assert.match(code, /const UI_KEEPER_LOGIN_MODE = 'seed'/);
  assert.match(code, /const UI_KEEPER_CDP_MODE = 'cdp-clean'/);

  // Exactly three keeper actions remain in the drawer: harvest + primary sign-in + CDP re-auth.
  const drawerStart = code.indexOf("'Phiên đã lưu trong vault KHÔNG bị ảnh hưởng.'");
  // Scope the slice to the keeper action row itself, so a button added later (the drawer's "Close")
  // cannot make this assertion fail for an unrelated reason.
  const rowStart = code.indexOf("'Phiên đã lưu trong vault KHÔNG bị ảnh hưởng.'");
  const rowEnd = code.indexOf('el(\'span\', { class: \'help\' }', rowStart);
  assert.ok(rowEnd > rowStart, 'the keeper action row must end at its help text');
  const drawer = code.slice(rowStart, rowEnd);
  const labels = [...drawer.matchAll(/btn\('([^']+)'/g)].map((m) => m[1]);
  // HANDOFF §32 (D1): the UI-language rule is "English chrome/labels, Vietnamese prose". These are
  // button labels, so they are English now — the guard is the three-actions-only shape, not the words.
  assert.deepEqual(labels, ['Refresh with Chrome', 'Sign in (Chrome)', 'Quick test (CDP)']);
});

/* ------------------------------------------------ B: login is opt-in only ---- */

test('R34: mode "login" is refused unless the keeper opted in, at BOTH boundaries', async () => {
  const { createKeeper } = await import('../../src/keeper/server.mjs');
  const { readKeeperConfig } = await import('../../src/keeper/config.mjs');

  // Config default: off. `readKeeperConfig(env)` takes the env object itself, not `{ env }`.
  assert.equal(readKeeperConfig({ QUICK_KEEPER_TOKEN: 'x'.repeat(32) }).allowCdpLogin, false);
  assert.equal(
    readKeeperConfig({ QUICK_KEEPER_TOKEN: 'x'.repeat(32), QUICK_KEEPER_ALLOW_CDP_LOGIN: '1' }).allowCdpLogin,
    true,
  );
  // Anything other than the documented '1' stays off (no accidental truthiness).
  assert.equal(
    readKeeperConfig({ QUICK_KEEPER_TOKEN: 'x'.repeat(32), QUICK_KEEPER_ALLOW_CDP_LOGIN: 'true' }).allowCdpLogin,
    false,
  );

  // The gate lives in `requestRefresh`, so the HTTP route, the CLI and tests all pass through it.
  const keeper = createKeeper({
    config: {
      url: 'http://127.0.0.1:0',
      gateway: 'http://127.0.0.1:1',
      token: 'x'.repeat(32),
      tokenSource: 'test',
      profileRoot: await fsp.mkdtemp(path.join(os.tmpdir(), 'r34-')),
      legacyProfileDir: null,
      chromePath: '/fake/chrome',
      armed: true,
      mode: 'reactive',
      pollMs: 20_000,
      loginTimeoutMs: 1_000,
      harvestTimeoutMs: 1_000,
      maxLaunchesPerHour: 10,
      cooldownMs: 0,
      allowCdpLogin: false,
    },
    deps: { log: () => {}, platform: 'linux' },
  });

  assert.throws(
    () => keeper.requestRefresh({ accountId: 'acc-1', mode: 'login' }),
    (err) => {
      assert.equal(err.code, 'KEEPER_CDP_LOGIN_DISABLED');
      assert.equal(err.status, 403);
      // The message must point at the mode that DOES work.
      assert.match(err.message, /seed/);
      assert.match(err.message, /QUICK_KEEPER_ALLOW_CDP_LOGIN/);
      return true;
    },
  );

  // `seed` is unaffected by the gate (this is the whole point: one supported path).
  assert.doesNotThrow(() => keeper.requestRefresh({ accountId: 'acc-1', mode: 'seed' }));

  // The gateway refuses it too, before bothering the sidecar.
  const gateway = await fsp.readFile(path.join(repoRoot, 'src/server.mjs'), 'utf8');
  assert.match(gateway, /KEEPER_CDP_LOGIN_DISABLED/, 'the gateway must answer with the same code');
});

/* ------------------------------------- C: exit is not the same as unlocked ---- */

test('R34: waitForChromeExit keeps waiting for the profile lock after the process exits', async () => {
  const { waitForChromeExit } = await import('../../src/keeper/chrome.mjs');
  const fspLocal = await import('node:fs/promises');
  const profileDir = await fspLocal.mkdtemp(path.join(os.tmpdir(), 'r34-lock-'));
  // Windows marker name; the function picks it from `platform`.
  const lockPath = path.join(profileDir, 'lockfile');
  await fspLocal.writeFile(lockPath, '');

  const exited = Promise.resolve({ code: 0, signal: null });
  let sleepCalls = 0;
  const handle = {
    exited,
    pid: 4242,
    profileDir,
    child: { kill: () => {} },
  };

  // Phase 1: process already exited, but the lock is held. The function must NOT claim "closed"
  // immediately — it must keep polling until the grace window, then report the truth.
  const outcome = await waitForChromeExit(handle, {
    timeoutMs: 60_000,
    pollMs: 1,
    lockGraceMs: 25,
    platform: 'win32',
    sleep: async () => { sleepCalls += 1; },
    now: () => Date.now(),
  });
  assert.ok(sleepCalls >= 2, 'it must wait, not return on the exit event alone');
  assert.equal(outcome.closed, false, 'a held lock means the profile is NOT usable yet');
  assert.equal(outcome.reason, 'lock-released', 'report the real reason so the UI can say what to do');
  assert.ok(outcome.lockWaitMs > 0, 'the wait is measured so it lands in the log');

  // Phase 2: lock is released → a clean "exit" with the wait recorded.
  await fspLocal.rm(lockPath, { force: true });
  const ok = await waitForChromeExit({ ...handle, exited: Promise.resolve({}) }, {
    timeoutMs: 5_000,
    pollMs: 1,
    lockGraceMs: 5_000,
    platform: 'win32',
    sleep: async () => {},
    now: () => Date.now(),
  });
  assert.equal(ok.closed, true);
  assert.equal(ok.forced, false);
  // Either signal proves the profile is usable; when the lock is already gone before the exit event
  // is observed, `lock-released` is the honest reason.
  assert.ok(['exit', 'lock-released'].includes(ok.reason), `unexpected reason: ${ok.reason}`);

  await fspLocal.rm(profileDir, { recursive: true, force: true });
});

test('R34: a seed timeout still offers a harvest instead of discarding a completed sign-in', async () => {
  const source = await fsp.readFile(path.join(repoRoot, 'src/keeper/server.mjs'), 'utf8');
  // The seed branch ends where the harvest launch begins (the second `handle = await launch`).
  const seedStart = source.indexOf("if (mode === 'seed')");
  const seedBlock = source.slice(seedStart, source.indexOf('return {', source.indexOf('KEEPER_SEED_READY')) + 400);

  // The timeout branch must point at the harvest rather than being a dead end.
  assert.match(seedBlock, /KEEPER_SEED_TIMEOUT/);
  assert.match(seedBlock, /seedReady: true/, 'a timeout still allows a harvest attempt');
  assert.match(seedBlock, /nextAction: 'refresh'/);

  // And the locked-profile case is its own, actionable outcome.
  assert.match(seedBlock, /KEEPER_PROFILE_STILL_LOCKED/);
  assert.match(seedBlock, /lockWaitMs/);

  // The Admin UI must translate that code instead of showing a bare error.
  const app = await fsp.readFile(path.join(repoRoot, 'src/admin-v2/app.js'), 'utf8');
  assert.match(app, /KEEPER_PROFILE_STILL_LOCKED/);
  assert.match(app, /KHÔNG phải đăng nhập lại/);
});

test('R35: an unknown keeper mode is a 400, not a silent downgrade to headless refresh', async () => {
  // Found by live probing: `mode: 'cdn-nonsense'` used to answer 202 because the gateway collapsed
  // anything unknown to 'refresh'. The operator asked for a sign-in, got a headless harvest, and saw
  // "waiting…" with no error — the worst failure shape (silent, and it burns a launch).
  const { createGatewayServer } = await import('../../src/server.mjs');
  const { AccountManager } = await import('../../src/gateway/accounts.mjs');
  const { AccountPool } = await import('../../src/gateway/pool.mjs');
  const { QuickProvider } = await import('../../src/quick-provider.mjs');
  const { createSyntheticQuickSuite } = await import('../../src/quick-wire/synthetic-adapter.mjs');

  const synthetic = createSyntheticQuickSuite();
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { label: 'one', credentials: { accessToken: 't' } });
  const pool = new AccountPool({ accounts, maxConcurrent: 1 });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    requireModelAttribution: false,
  });

  const forwarded = [];
  // The keeper is not running in this test; a 400 must happen BEFORE any forward attempt.
  const server = createGatewayServer({
    provider,
    pool,
    apiKeys: ['k'],
    allowUnauthenticatedLocal: true,
    keeperEndpoint: () => {
      forwarded.push(Date.now());
      return { configured: true, token: 'x'.repeat(32), tokenSource: 'test', url: new URL('http://127.0.0.1:1') };
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const session = await fetch(`${base}/admin/api/session`, { headers: { origin: base } });
  const cookie = (session.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  const { csrfToken } = await session.json();
  const post = (mode) => fetch(`${base}/admin/api/keeper/refresh`, {
    method: 'POST',
    headers: { origin: base, cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: 'acc-1', mode }),
  });

  try {
    for (const bad of ['cdn-nonsense', 'Login', 'CDP-CLEAN', 123, true, {}]) {
      const res = await post(bad);
      assert.equal(res.status, 400, `mode ${JSON.stringify(bad)} must be rejected`);
      assert.equal((await res.json()).error.code, 'INVALID_MODE');
    }
    assert.deepEqual(forwarded, [], 'a rejected mode must never reach the keeper');

    // The documented modes still work (the keeper is unreachable here, so any non-400 proves the
    // gateway accepted the value and tried to forward it).
    for (const good of ['refresh', 'seed', 'cdp-clean']) {
      const res = await post(good);
      assert.notEqual(res.status, 400, `mode '${good}' must be accepted`);
    }
    // `login` is the one gated mode.
    const login = await post('login');
    assert.equal(login.status, 403);
    assert.equal((await login.json()).error.code, 'KEEPER_CDP_LOGIN_DISABLED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

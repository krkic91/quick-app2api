/**
 * Chrome lifecycle for the session keeper (review R10-B).
 *
 * Two decisions worth remembering:
 *  - `--remote-debugging-port=0` + Chrome's `DevToolsActivePort` file instead of a fixed 9222:
 *    an ephemeral port cannot be guessed by another local process, and the file lives inside the
 *    hardened profile directory.
 *  - `--headless=new` for background refreshes (same cookie store + DPAPI as the headed window),
 *    headed only for the interactive sign-in, never both against the same profile at once.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from 'node:child_process';
import { keeperError, CdpConnection } from './cdp.mjs';

const DEFAULT_SLEEP = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Locate a Chromium-family binary. An explicit path wins; otherwise probe the usual install
 * locations so the operator does not have to configure anything on a normal Windows box.
 */
export function resolveChromePath({ env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  const explicit = String(env.QUICK_KEEPER_CHROME ?? '').trim();
  if (explicit) return exists(explicit) ? explicit : null;
  const win = (base) => [
    base && path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    base && path.join(base, 'Google', 'Chrome Beta', 'Application', 'chrome.exe'),
    base && path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    base && path.join(base, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
  ];
  const candidates = platform === 'win32'
    ? [
      ...win(env.PROGRAMFILES || 'C:\\Program Files'),
      ...win(env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'),
      ...win(env.LOCALAPPDATA || ''),
    ]
    : platform === 'darwin'
      ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
      ]
      : [
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/snap/bin/chromium',
      ];
  return candidates.filter(Boolean).find((candidate) => exists(candidate)) ?? null;
}

/**
 * Default `--user-data-dir` locations that Chrome has refused to open a DevTools endpoint on since
 * Chrome 136 (April 2025): the remote-debugging flags are silently ignored there to blunt
 * infostealers. Opening a debug port on the operator's daily profile was never allowed by this
 * project anyway (`CHROME_PROFILE_IS_DAILY=1` in `scripts/live-bind.mjs`), so this is a second,
 * mechanical line of defence rather than the first one (Neon R31-A #1).
 */
export function defaultUserDataDirs({ env = process.env, homedir = null, platform = process.platform } = {}) {
  const home = homedir ?? env.USERPROFILE ?? env.HOME ?? '';
  const dirs = [];
  if (platform === 'win32') {
    if (env.LOCALAPPDATA) dirs.push(path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data'));
    if (env.LOCALAPPDATA) dirs.push(path.join(env.LOCALAPPDATA, 'Microsoft', 'Edge', 'User Data'));
    if (env.LOCALAPPDATA) dirs.push(path.join(env.LOCALAPPDATA, 'BraveSoftware', 'Brave-Browser', 'User Data'));
  } else if (platform === 'darwin') {
    if (home) dirs.push(path.join(home, 'Library', 'Application Support', 'Google', 'Chrome'));
    if (home) dirs.push(path.join(home, 'Library', 'Application Support', 'Microsoft Edge'));
  } else {
    if (home) dirs.push(path.join(home, '.config', 'google-chrome'));
    if (home) dirs.push(path.join(home, '.config', 'chromium'));
    if (home) dirs.push(path.join(home, '.config', 'microsoft-edge'));
  }
  return dirs.filter(Boolean);
}

/**
 * Is this path one of the browser's *default* profile directories? Compared after `path.resolve`
 * plus case-folding and trailing-separator removal, because on Windows `C:\X\User Data\` and
 * `c:\x\user data` are the same directory (Neon R25-B learned this the hard way for `quick`).
 */
export function isDefaultUserDataDir(profileDir, opts = {}) {
  if (!profileDir) return false;
  const normalize = (p) => {
    const resolved = path.resolve(String(p));
    return (resolved.endsWith(path.sep) ? resolved.slice(0, -1) : resolved).toLowerCase();
  };
  const target = normalize(profileDir);
  return defaultUserDataDirs(opts).some((candidate) => normalize(candidate) === target);
}

/**
 * Keep renderer children from holding the profile lock after the parent dies, and stay honest:
 * no `--remote-allow-origins`, no automation-evasion flags (Neon R10-E).
 *
 * Two profiles of flags, because they answer different questions (Neon R31):
 *
 *  - `mode: 'harvest'` (default) — we only need cookies, so we open a debug port and suppress every
 *    cache/timer that would bloat or slow the profile. Chrome is driven by CDP from the first
 *    millisecond.
 *  - `mode: 'seed'` — the operator is going to authenticate through a third-party IdP (Google, SSO).
 *    No debug port at all (`DevToolsActivePort` would never appear anyway once Chrome >= 136 sees a
 *    default profile, and a *non*-default profile with a debug socket is one more signal the IdP can
 *    weigh), and the anti-bloat anti-telemetry flags are dropped so the browser looks exactly like a
 *    hand-launched one. The session is harvested later in a separate `harvest` run on the same
 *    profile, by which point the IdP is no longer in the loop.
 */
export function chromeArgs({ profileDir, headless = false, startUrl = 'about:blank', mode = 'harvest' }) {
  const base = [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];
  if (mode === 'seed') {
    return [
      ...base,
      // Deliberately NOT present: --remote-debugging-port, --disable-sync,
      // --disable-background-networking, --disable-component-update, --disable-extensions,
      // --disable-default-apps, --disable-features=Translate,MediaRouter.
      ...(headless ? ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio'] : []),
      '--window-size=1280,900',
      startUrl,
    ];
  }
  if (mode === 'cdp-clean') {
    // Review R34 / QuickPro #4: the "which variable actually trips the IdP" experiment.
    //
    // R31 attributed the Google block to CDP, but that was never isolated: `alphajump` once signed in
    // successfully WITH CDP enabled, which contradicts the conclusion. This mode has the debug socket
    // but NONE of the anti-telemetry/anti-bloat flags, so a successful sign-in here proves the flags
    // were the problem (and CDP is fine), while a failure proves CDP itself is the trigger.
    //
    // Diagnosis only: it still opens a driven browser, so it is gated exactly like `login`.
    return [
      ...base,
      '--remote-debugging-port=0',
      ...(headless ? ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio'] : []),
      '--window-size=1280,900',
      startUrl,
    ];
  }
  return [
    ...base,
    '--remote-debugging-port=0',
    '--disable-sync',
    '--disable-background-networking',
    // Anti-bloat flags (review R26-A): a default profile reaches 64–300 MB of caches, shader
    // caches, tflite models and default extensions we never use. Preventing them from being written
    // is cheaper than deleting them, and deleting `Default/Extensions` while `Preferences` still
    // references it makes Chrome treat the extension state as corrupt.
    '--disable-extensions',
    '--disable-default-apps',
    '--disable-component-update',
    '--disk-cache-size=1048576',
    '--media-cache-size=1048576',
    '--disable-features=Translate,MediaRouter',
    '--window-size=1280,900',
    ...(headless ? ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio'] : []),
    startUrl,
  ];
}
/**
 * Review R36 — the evidence needed to settle a sign-in failure without re-running an experiment.
 *
 * The last two "root cause" conclusions in this project (R31, R35) were both wrong, and both were
 * wrong for the same avoidable reason: the run that "proved" them reused state nobody recorded. R35
 * "proved" CDP was harmless using a profile that already held a Google session from an earlier `seed`
 * sign-in — a detail that only surfaced days later by dumping the cookie database by hand.
 *
 * So every launch records the three facts that would have settled it on the spot:
 *  - the Chrome binary version (a Google policy change is version-correlated),
 *  - the exact flag set (the old conclusions were about flags, guessed from memory),
 *  - whether the profile was FRESH or reused, and the Google session it carried (the confounder).
 *
 * No URLs, no cookie values, no paths outside the profile basename. Cheap enough to log every run.
 *
 * @returns {{mode: string, headless: boolean, chromeVersion: string|null, profile: string|null, profileState: 'fresh'|'reused'|'unknown', flags: string[], debugPort: boolean}}
 */
export function launchFingerprint({
  chromePath = null,
  profileDir = null,
  headless = false,
  startUrl = 'about:blank',
  mode = 'harvest',
  probeVersion = true,
  run = nodeSpawnSync,
} = {}) {
  const flags = chromeArgs({ profileDir: profileDir ?? '<profile>', headless, startUrl: '<start>', mode });
  // The two inputs above are placeholders so no absolute path lands in the log; the flags themselves
  // are the evidence. Replace placeholders with markers the reader can tell apart from real values.
  // Flag values that can carry a credential or a tenant identifier. `chromeArgs()` only ever emits the
  // `--name=value` form, but both shapes are handled so a future two-token flag cannot leak: the name
  // is the evidence, the value never reaches the log (Neon review R36-3).
  const SECRET_FLAG = /^--(proxy-server|proxy-pac-url|host-resolver-rules|auth-server-allowlist)$/;
  const sanitized = [];
  for (let i = 0; i < flags.length; i += 1) {
    const flag = flags[i];
    if (flag.startsWith('--user-data-dir=')) { sanitized.push('--user-data-dir=<profile>'); continue; }
    if (flag === '<start>') { sanitized.push('<startUrl>'); continue; }
    const eq = flag.indexOf('=');
    const name = eq === -1 ? flag : flag.slice(0, eq);
    if (SECRET_FLAG.test(name)) {
      sanitized.push(`${name}=<redacted>`);
      // Two-token form: the value is the NEXT array entry, so drop it as well.
      if (eq === -1 && i + 1 < flags.length) i += 1;
      continue;
    }
    sanitized.push(flag);
  }
  let profileState = 'unknown';
  if (profileDir) {
    try {
      // A profile with no `Default` directory has never completed a first run: that is what "fresh"
      // means here, and it is the exact condition that made `cdp-clean` fail.
      profileState = fs.existsSync(path.join(profileDir, 'Default')) ? 'reused' : 'fresh';
    } catch {
      profileState = 'unknown';
    }
  }
  return {
    mode,
    headless: Boolean(headless),
    chromeVersion: probeVersion && chromePath ? chromeVersion(chromePath, { run }) : null,
    profile: profileDir ? path.basename(profileDir) : null,
    profileState,
    flags: sanitized,
    debugPort: sanitized.some((flag) => flag.startsWith('--remote-debugging-port=')),
  };
}

/**
/**
 * Chrome's version, for correlating a policy change with a build (review R36).
 *
 * On Windows `chrome.exe` is a GUI binary: spawning it with `--version` can open a window, so the
 * on-disk layout is used instead. The versioned directory sits BESIDE the launcher
 * (`.../Chrome/Application/<version>/` next to `.../Chrome/Application/chrome.exe`), and a macOS
 * bundle embeds it in `Contents/Info.plist`-adjacent paths; only a POSIX single binary needs the
 * harmless `--version` probe. Never throws; `null` means "unknown", because this is telemetry.
 */
export function chromeVersion(chromePath, {
  run = nodeSpawnSync,
  timeoutMs = 5_000,
  platform = process.platform,
  readdir = fs.readdirSync,
} = {}) {
  try {
    if (!chromePath) return null;
    const applicationDir = path.dirname(String(chromePath));
    // `<version>` directories live next to the launcher. Pick the highest one, because a Chrome
    // update leaves the previous build behind until the next cleanup pass.
    const versions = readdir(applicationDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^\d+\.\d+\.\d+\.\d+$/.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => {
        const pa = a.split('.').map(Number);
        const pb = b.split('.').map(Number);
        for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
          if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
        }
        return 0;
      });
    if (versions.length > 0) return versions[versions.length - 1];
    if (platform === 'win32') return null;
    const res = run(chromePath, ['--version'], { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'] });
    const raw = String(res?.stdout ?? res?.stderr ?? '').trim();
    const match = raw.match(/(\d+\.\d+\.\d+\.\d+)/);
    return match ? match[1] : (raw || null);
  } catch {
    return null;
  }
}




/**
 * Subtrees that are pure cache/crash/reporting data, safe to delete while Chrome is CLOSED.
 * Everything NOT in this list is preserved — in particular `Local State`, `Default/Preferences`,
 * `Default/Network/`, `Default/Local Storage/`, `Default/IndexedDB/` and `Default/Session Storage/`,
 * which carry the AWS SSO session AND the "trusted device" state that keeps MFA away (review R26-A).
 */
export const DISPOSABLE_PROFILE_ENTRIES = Object.freeze([
  'Crashpad',
  'CrashpadMetrics-active.pma',
  'ShaderCache',
  'GrShaderCache',
  'GraphiteDawnCache',
  'optimization_guide_model_store',
  'component_crx_cache',
  'Default/Cache',
  'Default/Code Cache',
  'Default/GPUCache',
  'Default/DawnCache',
  'Default/DawnGraphiteCache',
  'Default/DawnWebGPUCache',
  'Default/Service Worker/CacheStorage',
  'Default/Service Worker/ScriptCache',
  'Default/Web Applications',
  'Default/History',
  'Default/History-journal',
  'Default/Favicons',
  'Default/Favicons-journal',
  // Review R26-C3: also pure cache/reporting, and can be tens of MB after an interactive login.
  'BrowserMetrics',
  'BrowserMetrics-spare.pma',
  'Safe Browsing',
  'Default/Safe Browsing',
  'Default/blob_storage',
]);

/** Filesystem roots, so a bad accountId can never turn into "compact C:\\". */
const FILESYSTEM_ROOT = /^[a-zA-Z]:\\?$|^\\$|^\/$/;

/**
 * Delete the disposable subtrees of one profile and report how much was reclaimed.
 * Refuses to touch a path that is not inside the profile root (defence in depth).
 * @returns {Promise<{removed: string[], reclaimedBytes: number, beforeBytes: number, afterBytes: number}>}
 */
export async function compactProfile(profileDir, {
  root = null,
  entries = DISPOSABLE_PROFILE_ENTRIES,
  fsp = fsPromises,
  size = profileSize,
} = {}) {
  if (!profileDir) return { removed: [], reclaimedBytes: 0, beforeBytes: 0, afterBytes: 0 };
  const target = path.resolve(profileDir);
  if (FILESYSTEM_ROOT.test(target) || /^[a-zA-Z]:\\?$/.test(target)) {
    throw new Error('Refusing to compact a filesystem root');
  }
  if (root && !target.startsWith(path.resolve(root) + path.sep)) {
    throw new Error('Refusing to compact a profile outside the keeper profile root');
  }
  const beforeBytes = await size(target).catch(() => 0);
  const removed = [];
  for (const entry of entries) {
    const abs = path.join(target, entry);
    if (!path.resolve(abs).startsWith(target + path.sep)) continue; // never escape the profile
    try {
      await fsp.rm(abs, { recursive: true, force: true });
      removed.push(entry);
    } catch {
      /* locked or already gone: compaction is best effort */
    }
  }
  const afterBytes = await size(target).catch(() => 0);
  return {
    removed,
    beforeBytes,
    afterBytes,
    reclaimedBytes: Math.max(0, beforeBytes - afterBytes),
  };
}

/** Recursive byte size of a directory (0 when absent). Stops early on permission errors. */
export async function profileSize(dir, {
  fsPromises: fsp = fsPromises,
  maxEntries = 20000,
} = {}) {
  const stats = await profileSizeDetailed(dir, { fsPromises: fsp, maxEntries });
  return stats.bytes;
}

/**
 * Same walk, but reports whether the entry cap was hit so the UI can render "> X MB" instead of a
 * misleadingly small number on a pathological profile (review R26-C1).
 * @returns {Promise<{bytes: number, truncated: boolean}>}
 */
export async function profileSizeDetailed(dir, {
  fsPromises: fsp = fsPromises,
  maxEntries = 20000,
} = {}) {
  let total = 0;
  let seen = 0;
  let truncated = false;
  const walk = async (current) => {
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (seen++ > maxEntries) {
        truncated = true;
        return;
      }
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(abs);
        continue;
      }
      try {
        const stat = await fsp.lstat(abs);
        if (stat.isFile()) total += stat.size;
      } catch {
        /* vanished */
      }
    }
  };
  await walk(path.resolve(dir));
  return { bytes: total, truncated };
}

/**
 * Windows ignores POSIX modes, so remove ACL inheritance and grant only the current user
 * (Neon R10-E: any local account that can read this directory reads every AWS cookie).
 */
/**
 * Can this profile be driven right now? Chrome refuses to start on a `user-data-dir` another
 * instance already holds (`SingletonLock`/`lockfile`), and the failure would only show up at spawn
 * time (Neon R11-C). A stale lock from a crashed run is NOT deleted here — the keeper reports it and
 * the operator decides, because deleting it under a live browser corrupts that profile.
 */
export function profileLockState(profileDir, { platform = process.platform, lstat = fs.lstatSync } = {}) {
  const marker = platform === 'win32' ? 'lockfile' : 'SingletonLock';
  const lockPath = path.join(profileDir, marker);
  // POSIX Chrome writes `SingletonLock` as a SYMLINK to `<hostname>-<pid>`. `existsSync`/`statSync`
  // follow it, get ENOENT once the target is gone, and would report "not locked" while Chrome is
  // very much running (review R12-1). `lstat` never follows.
  try {
    lstat(lockPath);
    return { locked: true, lockPath };
  } catch {
    return { locked: false, lockPath };
  }
}

export async function ensureProfileDir(profileDir, {
  platform = process.platform,
  env = process.env,
  run = nodeSpawnSync,
  exists = fs.existsSync,
  markerName = '.keeper-acl',
} = {}) {
  await fsp.mkdir(profileDir, { recursive: true, mode: 0o700 });
  const marker = path.join(profileDir, markerName);
  if (platform === 'win32') {
    if (exists(marker)) return { hardened: true, cached: true };
    const who = env.USERNAME || env.USER;
    if (!who) return { hardened: false, reason: 'NO_USERNAME' };
    const res = run('icacls', [profileDir, '/inheritance:r', '/grant:r', `${who}:(OI)(CI)F`], { windowsHide: true, stdio: 'ignore' });
    if (res?.status !== 0) return { hardened: false, reason: 'ICACLS_FAILED' };
    await fsp.writeFile(marker, `${new Date().toISOString()}\n`, { mode: 0o600 });
    return { hardened: true, cached: false };
  }
  return { hardened: true };
}

/**
 * Chrome writes `<profile>/DevToolsActivePort` as `<port>\n<browser ws path>\n` once the endpoint is
 * up. The file from a previous run must not be trusted, so it is deleted before launch and its
 * mtime must be at or after the launch timestamp.
 */
export async function readDevToolsActivePort(profileDir, {
  timeoutMs = 15_000,
  pollMs = 100,
  sleep = DEFAULT_SLEEP,
  startedAt = Date.now(),
  stat = (p) => fs.promises.stat(p),
  read = (p) => fs.promises.readFile(p, 'utf8'),
} = {}) {
  const file = path.join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    try {
      const info = await stat(file);
      if (info.mtimeMs + 1000 >= startedAt) {
        const raw = String(await read(file));
        const [portLine, wsPath] = raw.split(/\r?\n/);
        const port = Number(portLine);
        if (Number.isInteger(port) && port > 0 && port < 65_536) {
          return { port, browserPath: (wsPath || '').trim() || '/devtools/browser' };
        }
      }
    } catch {
      /* not written yet */
    }
    await sleep(pollMs);
  }
  throw keeperError('KEEPER_DEVTOOLS_PORT_TIMEOUT',
    `Chrome did not expose a DevTools port within ${timeoutMs}ms (profile ${path.basename(profileDir)})`);
}

/**
 * Spawn Chrome and wait for its DevTools endpoint.
 *
 * `mode: 'seed'` launches a browser that deliberately has NO debug socket (`chromeArgs` drops the
 * flag), so there is no endpoint to wait for. In that mode this returns as soon as the process is
 * alive and the caller is responsible for waiting until the operator closes the window — see
 * `waitForChromeExit()`. Any caller that gets `port: null` back must not try to open a CDP
 * connection.
 *
 * @returns {Promise<{child: any, pid: number|null, port: number|null, cdpBase: string|null, browserPath: string|null, exited: Promise<{code: number|null, signal: string|null}>, headless: boolean, mode: 'harvest'|'seed'}>}
 */
export async function launchChrome({
  chromePath,
  profileDir,
  headless = false,
  startUrl = 'about:blank',
  spawnFn = nodeSpawn,
  timeoutMs = 15_000,
  env = process.env,
  platform = process.platform,
  prepare = true,
  mode = 'harvest',
}) {
  if (!chromePath) {
    throw keeperError('KEEPER_CHROME_NOT_FOUND',
      'No Chrome/Edge/Brave binary found — set QUICK_KEEPER_CHROME to the executable path');
  }
  if (!profileDir) throw keeperError('KEEPER_PROFILE_REQUIRED', 'A dedicated Chrome profile directory is required');
  if (mode !== 'harvest' && mode !== 'seed' && mode !== 'cdp-clean') {
    throw keeperError('KEEPER_LAUNCH_MODE_INVALID', `Unknown Chrome launch mode: ${String(mode)}`);
  }
  // Chrome >= 136 ignores `--remote-debugging-port` on a default `user-data-dir`, so a harvest run
  // would wait 15 s for a `DevToolsActivePort` file that can never appear. Fail with the real reason
  // instead, and never let the keeper touch the operator's daily profile (Neon R31-A #1).
  if (mode === 'harvest' && isDefaultUserDataDir(profileDir, { env, platform })) {
    throw keeperError('KEEPER_PROFILE_IS_DEFAULT',
      'Refusing to open a DevTools port on the browser default profile directory '
      + '(Chrome >= 136 ignores it, and it would expose every cookie on this machine). '
      + 'Use a dedicated profile directory under the keeper profile root.');
  }
  if (prepare) await ensureProfileDir(profileDir, { platform, env });

  const lock = profileLockState(profileDir, { platform });
  if (lock.locked) {
    throw keeperError('KEEPER_PROFILE_LOCKED',
      `Chrome profile is in use by another browser (${path.basename(lock.lockPath)}). Close that Chrome window `
      + '— or pick another QUICK_KEEPER_PROFILE — then retry.');
  }

  // A stale port file from a crashed run would make us talk to a port nobody listens on.
  await fsp.rm(path.join(profileDir, 'DevToolsActivePort'), { force: true }).catch(() => {});
  const startedAt = Date.now();

  const child = spawnFn(chromePath, chromeArgs({ profileDir, headless, startUrl, mode }), {
    stdio: 'ignore',
    detached: false,
    windowsHide: headless,
    env,
  });
  const exited = new Promise((resolve) => {
    if (!child || typeof child.once !== 'function') resolve({ code: null, signal: null });
    else child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  // `error` (ENOENT/EACCES) must not hang the launch promise.
  const spawnError = new Promise((resolve) => {
    if (!child || typeof child.once !== 'function') return;
    child.once('error', (err) => resolve(err));
  });

  if (mode === 'seed') {
    // Prove the process actually started (a missing binary fails here, not 30 minutes later when
    // the operator wonders why no window appeared) without waiting for a socket that will not exist.
    const early = await Promise.race([
      spawnError.then((err) => ({ err })),
      exited.then(({ code, signal }) => ({ code, signal, gone: true })),
      DEFAULT_SLEEP(250).then(() => null),
    ]);
    if (early?.err) {
      throw keeperError('KEEPER_CHROME_SPAWN_FAILED', `Could not start ${path.basename(String(chromePath))}: ${early.err?.message ?? 'unknown'}`);
    }
    if (early?.gone) {
      throw keeperError('KEEPER_CHROME_EXITED',
        `Chrome exited (code ${early.code ?? 'null'}${early.signal ? `, ${early.signal}` : ''}) right after launch`);
    }
    return { child, pid: child?.pid ?? null, port: null, cdpBase: null, browserPath: null, exited, headless, mode };
  }

  const outcome = await Promise.race([
    readDevToolsActivePort(profileDir, { timeoutMs, startedAt }),
    exited.then(({ code, signal }) => {
      throw keeperError('KEEPER_CHROME_EXITED',
        `Chrome exited (code ${code ?? 'null'}${signal ? `, ${signal}` : ''}) before exposing a DevTools port`);
    }),
    spawnError.then((err) => {
      throw keeperError('KEEPER_CHROME_SPAWN_FAILED', `Could not start ${path.basename(String(chromePath))}: ${err?.message ?? 'unknown'}`);
    }),
  ]);

  return {
    child,
    pid: child?.pid ?? null,
    port: outcome.port,
    cdpBase: `http://127.0.0.1:${outcome.port}`,
    browserPath: outcome.browserPath,
    exited,
    headless,
    mode,
  };
}

/**
 * Wait for a browser that has no CDP endpoint to be closed by the operator, then make sure the
 * profile lock is really released before the next run touches it.
 *
 * Three signals, because on Windows "the window closed", "the process exited" and "the profile is
 * unlocked" are three different moments (QuickPro review R34):
 *
 *  - a closed window is NOT an exited process: background apps, crashpad and the SQLite flush can lag
 *    by seconds, and only the LAST `chrome.exe` of that profile releases `lockfile`;
 *  - so after `exit` we still poll the lockfile briefly (`lockGraceMs`) instead of returning at once.
 *    Returning early is what makes the very next headless harvest die with KEEPER_PROFILE_LOCKED —
 *    intermittently, on a fast machine, which is the worst kind of bug to reproduce;
 *  - the lockfile also covers the case where our launcher process is reparented and its `exit` never
 *    reaches us at all.
 *
 * @returns {Promise<{closed: boolean, forced: boolean, reason: 'exit'|'lock-released'|'timeout'|'cancel', lockWaitMs: number}>}
 */
export async function waitForChromeExit(handle, {
  timeoutMs = 30 * 60_000,
  pollMs = 500,
  // How long to keep waiting for the profile lock AFTER the launcher process exited. Chrome flushes
  // SQLite and releases the lock in the same shutdown path, so this is short but not zero.
  lockGraceMs = 5_000,
  platform = process.platform,
  sleep = DEFAULT_SLEEP,
  now = Date.now,
  killTree = (pid) => nodeSpawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }),
  isCancelled = () => false,
} = {}) {
  if (!handle) return { closed: true, forced: false, reason: 'exit', lockWaitMs: 0 };
  const deadline = now() + timeoutMs;
  const exited = Promise.resolve(handle.exited).then(() => 'exit').catch(() => 'exit');
  let exitedAt = null;

  while (now() <= deadline) {
    if (isCancelled()) return { ...(await forceClose()), reason: 'cancel' };
    const winner = await Promise.race([
      exited,
      sleep(pollMs).then(() => null),
    ]);

    const lockReleased = !handle.profileDir
      || !profileLockState(handle.profileDir, { platform }).locked;

    if (winner === 'exit' || exitedAt !== null) {
      if (exitedAt === null) exitedAt = now();
      // The process is gone; wait for the lock to actually clear before declaring the profile usable.
      if (lockReleased) {
        return { closed: true, forced: false, reason: 'exit', lockWaitMs: now() - exitedAt };
      }
      if (now() - exitedAt > lockGraceMs) {
        // The browser process is gone but something still holds the lock (a background app, an
        // antivirus scan, a second Chrome). Reporting "closed" here would make the next harvest fail
        // with KEEPER_PROFILE_LOCKED; report the truth instead and let the caller decide.
        return { closed: false, forced: false, reason: 'lock-released', lockWaitMs: now() - exitedAt };
      }
      continue;
    }

    // Launcher never delivered `exit`: the lockfile is the only evidence we have.
    if (lockReleased) {
      return { closed: true, forced: false, reason: 'lock-released', lockWaitMs: 0 };
    }
    if (isCancelled()) return { ...(await forceClose()), reason: 'cancel' };
  }
  return { ...(await forceClose()), reason: 'timeout' };

  async function forceClose() {
    try {
      if (platform === 'win32' && handle.pid) killTree(handle.pid);
      else handle.child?.kill?.('SIGKILL');
    } catch {
      /* best effort */
    }
    const done = await Promise.race([
      Promise.resolve(handle.exited).then(() => true).catch(() => true),
      sleep(2_000).then(() => false),
    ]);
    // Even after a kill, do not claim the profile is free until the lock is actually gone.
    const lockReleased = !handle.profileDir
      || !profileLockState(handle.profileDir, { platform }).locked;
    return { closed: done && lockReleased, forced: true, lockWaitMs: 0 };
  }
}

/**
 * Close the browser: ask CDP first, then kill the whole tree (Windows orphans otherwise keep the
 * profile locked and every later refresh fails — Neon R10 top-risk #2).
 */
export async function closeChrome(handle, {
  platform = process.platform,
  sleep = DEFAULT_SLEEP,
  killTree = (pid) => nodeSpawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }),
  openCdp = CdpConnection.open,
  graceMs = 3_000,
} = {}) {
  if (!handle) return { closed: true, forced: false };
  // A `seed` handle has no debug endpoint at all (Neon R31), so there is nothing to ask: skip
  // straight to the exit-or-kill path instead of waiting 3 s for a socket that does not exist.
  if (handle.port) {
    try {
      const browser = await openCdp(`ws://127.0.0.1:${handle.port}${handle.browserPath ?? '/devtools/browser'}`, { timeoutMs: 3_000 });
      await browser.send('Browser.close', {}, { timeoutMs: 2_000 }).catch(() => {});
      browser.close();
    } catch {
      /* endpoint already gone or never came up */
    }
  }

  const exitedEarly = await Promise.race([
    Promise.resolve(handle.exited).then(() => true).catch(() => true),
    sleep(graceMs).then(() => false),
  ]);
  if (exitedEarly) return { closed: true, forced: false };

  try {
    if (platform === 'win32' && handle.pid) killTree(handle.pid);
    else handle.child?.kill?.('SIGKILL');
  } catch {
    /* best effort */
  }
  const exitedAfterKill = await Promise.race([
    Promise.resolve(handle.exited).then(() => true).catch(() => true),
    sleep(2_000).then(() => false),
  ]);
  return { closed: exitedAfterKill, forced: true };
}

/**
 * §34.15 (option B) — `npm run login`, the dual-mode CLI.
 *
 * WHY THE TESTS LOOK LIKE THIS
 * The command has two completely different bodies (gateway up ⇒ delegate to the existing import
 * scripts; gateway down ⇒ write the vault directly under the lock), and the interesting property is
 * not "does it print the right words" but "which body ran, and did it touch anything it shouldn't".
 * So the tests spawn the real CLI with `GATEWAY_DATA_DIR` pointed at a temp directory and assert on
 * exit codes and on the filesystem, and the reuse contract is pinned statically — the one thing both
 * reviewers insisted on was that this command must NOT grow a second copy of the import logic.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const CLI = path.join(repoRoot, 'scripts/login.mjs');

/** A loopback port nobody listens on: the DOWN path, without pretending the real gateway is off. */
async function deadLoopback() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

function run(args, { dataDir, env = {} } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, GATEWAY_DATA_DIR: dataDir, ...env },
  });
}

const CURL_FIXTURE = `curl 'https://quick.aws.com/sn/account/123/wsproxy/service/SpaceNeedleConversationService/operation/ChatBidirectionalStream?wsproxy-protocol=rpc-v2-cbor&awsAccountId=123&workingSessionId=S1&mbtc=TOK%3D' \\
  -H 'cookie: sessionid=abc; aws-ds-access-token=def' \\
  --compressed`;

test('§34.15: `--status` reads the vault and says nothing when there is none', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'login-status-'));
  try {
    const result = run(['--status', '--gateway', await deadLoopback()], { dataDir: dir });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /gateway\s*: DOWN/, 'the probe must report the mode it chose');
    assert.match(result.stdout, /không có phiên nào trong vault/);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('§34.15: a missing --account is refused with the two commands that work', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'login-noaccount-'));
  try {
    const result = run(['--gateway', await deadLoopback()], { dataDir: dir });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /thiếu --account/);
    assert.match(result.stderr, /--status/, 'the refusal must point at a command that works');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('§34.15: gateway down without --curl is refused instead of half-working', async () => {
  // The DOWN path deliberately offers only the cURL route: capturing from Chrome needs the CDP plumbing
  // that `live:bind` owns, and a second copy of it is how two auth flows drift apart.
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'login-nocurl-'));
  try {
    const result = run(['--account', 'main', '--gateway', await deadLoopback()], { dataDir: dir });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /chỉ nhập được từ cURL/);
    // It must not have created a vault as a side effect of refusing.
    await assert.rejects(fsp.access(path.join(dir, 'sessions.enc.json')));
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('§34.15: --dry-run on the DOWN path writes nothing at all', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'login-dry-'));
  const curlPath = path.join(dir, 'curl.txt');
  try {
    await fsp.writeFile(curlPath, CURL_FIXTURE, 'utf8');
    const result = run(['--account', 'main', '--curl', curlPath, '--dry-run', '--gateway', await deadLoopback()], { dataDir: dir });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /dry-run/);
    assert.match(result.stdout, /mbtc=\*\*\*/, 'secrets must stay masked even in a dry run');
    assert.equal(result.stdout.includes('aws-ds-access-token=def'), false, 'the cookie VALUE must never be printed');
    // Nothing but the input file: no vault, no key, no state.
    const files = await fsp.readdir(dir);
    assert.deepEqual(files, ['curl.txt'], `dry-run created files: ${files.join(', ')}`);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('§34.15: the DOWN path refuses an account the gateway does not know', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'login-noacct-'));
  const curlPath = path.join(dir, 'curl.txt');
  try {
    await fsp.writeFile(curlPath, CURL_FIXTURE, 'utf8');
    const result = run(['--account', 'main', '--curl', curlPath, '--gateway', await deadLoopback()], { dataDir: dir });
    assert.equal(result.status, 1);
    // Creating an account is `accounts.addAccount`, i.e. the gateway's job: this command must say so
    // rather than inventing a second writer for state.json.
    assert.match(result.stderr, /chưa tồn tại trong gateway/);
    assert.match(result.stderr, /tạo account là việc của gateway/);
    await assert.rejects(fsp.access(path.join(dir, 'sessions.enc.json')), 'a rejected import must not write the vault');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('§34.15: the UP path DELEGATES — no second copy of the import logic', async () => {
  // This is the requirement both reviewers attached to option B ("chỉ đáng làm nếu tái sử dụng trực
  // tiếp logic hiện có"). A source pin is the honest way to state it: the script may not talk to the
  // admin API itself.
  const source = await fsp.readFile(CLI, 'utf8');
  assert.match(source, /runScript\('live-import\.mjs'/, 'the cURL path must delegate to live-import');
  assert.match(source, /runScript\('live-bind\.mjs'/, 'the CDP path must delegate to live-bind');
  assert.doesNotMatch(source, /\/admin\/api\//, 'the CLI must never speak the admin API itself — that is how copies drift');
  // ...and the lock is real: the direct write must happen inside StateStore.withLock.
  assert.match(source, /store\.withLock\(/, 'the direct vault write must hold the gateway state lock');
  // And it must be a first-party checked file, or `npm run lint` would silently skip it.
  const { CHECKED_FILES } = await import('../../scripts/check-syntax.mjs');
  assert.equal(CHECKED_FILES.includes('scripts/login.mjs'), true, 'scripts/login.mjs must be in CHECKED_FILES');
  const pkg = JSON.parse(await fsp.readFile(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.login, 'node scripts/login.mjs');
});

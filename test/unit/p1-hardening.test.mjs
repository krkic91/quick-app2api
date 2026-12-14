/**
 * Review R32 — the three P1 items Neon approved (with conditions):
 *  P1-1 strict model attribution without a map must fail at boot, not on the first client request;
 *  P1-2 `/ready` must report the sidecar through a bounded, single-flight, non-blocking probe, and
 *       `/health` must never touch the network at all;
 *  P1-3 session-TTL evidence: the cookie's age must not be reset by a wsUrl-only update, the first
 *       auth failure must be written once per cookie, and the journal must persist as JSONL.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { listenLocal, fetchLoopback } from '../helpers/loopback.mjs';

/* ---------------------------------------------------------------- P1-1 ---- */

test('P1-1: strict attribution without a map fails at boot, with the fix in the message', async () => {
  const { readModelAttributionEnv, assertModelAttributionUsable } = await import('../../src/server.mjs');

  // Relaxed stays untouched: no map is a perfectly valid configuration there.
  const relaxed = readModelAttributionEnv({});
  assert.deepEqual(relaxed, { map: null, strict: false });
  assert.doesNotThrow(() => assertModelAttributionUsable(relaxed, { transportMode: 'quick-live' }));

  // Strict + map is the supported combination.
  const mapped = readModelAttributionEnv({
    QUICK_MODEL_MAP: '{"us.anthropic.claude-opus-5-5":"quick-standard"}',
    QUICK_MODEL_STRICT: '1',
  });
  assert.equal(mapped.strict, true);
  assert.equal(mapped.map['us.anthropic.claude-opus-5-5'], 'quick-standard');
  assert.doesNotThrow(() => assertModelAttributionUsable(mapped, { transportMode: 'quick-live' }));

  // The dead configuration: strict, no map, live socket. Must throw with actionable text.
  for (const env of [
    { QUICK_MODEL_STRICT: '1' },
    { QUICK_MODEL_STRICT: 'true' },
    { QUICK_MODEL_STRICT: 'strict' },
    { QUICK_MODEL_STRICT: '1', QUICK_MODEL_MAP: '' },
    // A map that parses but yields no usable pair is just as dead.
    { QUICK_MODEL_STRICT: '1', QUICK_MODEL_MAP: '{"a":1}' },
  ]) {
    const parsed = readModelAttributionEnv(env);
    assert.equal(parsed.strict, true);
    assert.throws(
      () => assertModelAttributionUsable(parsed, { transportMode: 'quick-live' }),
      (err) => {
        assert.match(err.message, /QUICK_MODEL_STRICT/);
        assert.match(err.message, /QUICK_MODEL_MAP/);
        // The message must name a concrete mapping so the operator does not have to read the docs.
        assert.match(err.message, /us\.anthropic/);
        return true;
      },
      `env ${JSON.stringify(env)} must fail fast`,
    );
  }

  // HTTP profiles compare their own wire model ids, so they are not affected by the missing map.
  assert.doesNotThrow(() => assertModelAttributionUsable(
    { map: null, strict: true },
    { transportMode: 'live-profile' },
  ));
  // A malformed map is still a hard error at parse time (unchanged behaviour).
  assert.throws(() => readModelAttributionEnv({ QUICK_MODEL_MAP: 'not json' }), /QUICK_MODEL_MAP/);
});

/* ---------------------------------------------------------------- P1-3 ---- */

async function vaultFixture() {
  const { SessionVault } = await import('../../src/quick-wire/session-capture.mjs');
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ttl-vault-'));
  let clock = 1_700_000_000_000;
  const vault = new SessionVault({ dataDir, now: () => clock, allowLoopbackWs: true });
  return {
    dataDir,
    vault,
    advance: (ms) => { clock += ms; return clock; },
    now: () => clock,
    cleanup: () => fsp.rm(dataDir, { recursive: true, force: true }),
  };
}

const COOKIE = 'sessionid=abc; aws-ds-access-token=xyz';
const WS = 'ws://127.0.0.1:9/sn/account/123/wsproxy/service/SpaceNeedleConversationService/operation/ChatBidirectionalStream'
  + '?wsproxy-protocol=rpc-v2-cbor&workingSessionId=s1&mbtc=t1';

test('P1-3: a wsUrl-only update must NOT reset the cookie age (the whole TTL decision hangs on it)', async () => {
  const { vault, dataDir, advance, now, cleanup } = await vaultFixture();
  const t0 = now();
  await vault.put('acc-1', { cookieHeader: COOKIE, wsUrl: WS });

  const first = vault.describe('acc-1');
  assert.equal(first.cookieHarvestedAt, t0, 'cookie age starts at the import');
  assert.equal(first.wsUpdatedAt, t0);
  assert.equal(first.firstAuthErrorAt, null);

  // `mbtc` rotates every few minutes, so the operator re-imports only the wsUrl (HANDOFF §7.6).
  const t1 = advance(30 * 60_000);
  await vault.put('acc-1', { wsUrl: WS, cookie: null, cookieHeader: null });
  const afterWs = vault.describe('acc-1');
  assert.equal(afterWs.wsUpdatedAt, t1, 'the socket timestamp moved');
  assert.equal(afterWs.cookieHarvestedAt, t0, 'the COOKIE age must stay put — otherwise TTL reads 0');

  // A real cookie re-import is the only thing that resets it.
  const t2 = advance(60_000);
  await vault.put('acc-1', { cookieHeader: `${COOKIE}; fresh=1`, wsUrl: WS });
  assert.equal(vault.describe('acc-1').cookieHarvestedAt, t2);

  await cleanup();
});

test('P1-3: the first auth failure is recorded once per cookie and cleared by a new cookie', async () => {
  const { vault, advance, now, cleanup } = await vaultFixture();
  await vault.put('acc-1', { cookieHeader: COOKIE, wsUrl: WS });

  const tFail = advance(14 * 60 * 60_000); // 14 h later: the observed real-world case
  const firstRecord = await vault.recordAuthFailure('acc-1', { at: tFail });
  assert.equal(firstRecord.recorded, true);
  assert.equal(firstRecord.firstAuthErrorAt, tFail);

  // A retry storm must not move the upper bound of the interval.
  const later = advance(5 * 60_000);
  const secondRecord = await vault.recordAuthFailure('acc-1', { at: later });
  assert.equal(secondRecord.recorded, false, 'written exactly once per cookie');
  assert.equal(vault.describe('acc-1').firstAuthErrorAt, tFail, 'timestamp did not drift');

  // An unknown account is a no-op, never a throw (this runs on the auth error path).
  const missing = await vault.recordAuthFailure('acc-unknown');
  assert.deepEqual(missing, { stored: false, recorded: false });

  // Importing a fresh cookie clears the marker for the new interval.
  advance(1_000);
  await vault.put('acc-1', { cookieHeader: `${COOKIE}; v=2`, wsUrl: WS });
  assert.equal(vault.describe('acc-1').firstAuthErrorAt, null);

  await cleanup();
});

test('P1-3: the TTL journal persists JSONL, records the interval and filters idle samples', async () => {
  const { createTtlJournal } = await import('../../src/gateway/ttl-journal.mjs');
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ttl-journal-'));
  let clock = 1_700_000_000_000;
  const journal = createTtlJournal({ dataDir, now: () => clock });

  const t0 = clock;
  const lastOk = t0 + 60 * 60_000;        // last successful turn: 1 h after harvest
  const failAt = t0 + 62 * 60_000;        // proven dead 2 min later (small blind gap)

  const { written, sample } = await journal.recordAuthFailure({
    accountId: 'acc-1',
    phase: 'ws',
    errorStatus: 302,
    cookieHarvestedAt: t0,
    wsUpdatedAt: t0,
    lastSuccessAt: lastOk,
    firstAuthErrorAt: failAt,
  });
  assert.equal(written, true);
  assert.equal(sample.ttlLowerMin, 60);
  assert.equal(sample.ttlUpperMin, 62);
  assert.equal(sample.blindGapMin, 2);

  // Nothing secret may reach the journal.
  const raw = await fsp.readFile(path.join(dataDir, 'ttl-events.jsonl'), 'utf8');
  for (const forbidden of ['sessionid', 'aws-ds-access-token', 'mbtc', 'workingSessionId', 'wsproxy']) {
    assert.equal(raw.includes(forbidden), false, `journal must not contain ${forbidden}`);
  }
  assert.equal(raw.trim().split('\n').length, 1, 'one JSON object per line');

  // An "idle overnight" sample: 10 h of blind gap ⇒ must be excluded from the TTL evidence.
  clock = failAt + 60 * 60_000;
  await journal.recordAuthFailure({
    accountId: 'acc-2',
    phase: 'http',
    errorStatus: 302,
    cookieHarvestedAt: t0,
    lastSuccessAt: t0 + 30 * 60_000,
    firstAuthErrorAt: t0 + 40 * 60 * 60_000,
  });

  const summary = await journal.summarize({ maxBlindGapMin: 15 });
  assert.equal(summary.samples, 2);
  assert.equal(summary.usableSamples, 1, 'the 10-hour blind gap is not evidence of a TTL');
  assert.equal(summary.excludedByGap, 1);
  assert.equal(summary.ttl.lowerMin.p50, 60);
  assert.equal(summary.enoughToDecide, false, '1 sample is nowhere near the 10-sample bar');
  assert.equal(summary.file, 'ttl-events.jsonl');

  // No data dir ⇒ in-memory only, still usable (ephemeral runs and tests).
  const memoryOnly = createTtlJournal({ dataDir: null, now: () => clock });
  const out = await memoryOnly.recordAuthFailure({ accountId: 'acc-3', cookieHarvestedAt: 0, lastSuccessAt: 60_000 });
  assert.equal(out.written, false);
  assert.equal((await memoryOnly.summarize()).samples, 1);

  await fsp.rm(dataDir, { recursive: true, force: true });
});

/* ---------------------------------------------------------------- P1-2 ---- */

test('P1-2: /ready probes the keeper once per window and never blocks; /health stays pure liveness', async () => {
  const { createGatewayServer } = await import('../../src/server.mjs');
  const { AccountManager } = await import('../../src/gateway/accounts.mjs');
  const { AccountPool } = await import('../../src/gateway/pool.mjs');
  const { QuickProvider } = await import('../../src/quick-provider.mjs');
  const { createSyntheticQuickSuite } = await import('../../src/quick-wire/synthetic-adapter.mjs');

  const synthetic = createSyntheticQuickSuite();
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', {
    label: 'one',
    credentials: { accessToken: 'token-1' },
  });
  const pool = new AccountPool({ accounts, maxConcurrent: 1 });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    requireModelAttribution: false,
  });

  let probes = 0;
  let probeDelayMs = 0;
  const keeperEndpoint = () => ({
    configured: true,
    token: 'x'.repeat(32),
    tokenSource: 'test',
    url: new URL('http://127.0.0.1:18993'),
  });
  // The server imports keeperStatus at module scope, so drive it through fetchImpl instead: a fake
  // fetch that models a slow keeper. `keeperCall` aborts at `timeoutMs`.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('127.0.0.1:18993')) {
      probes += 1;
      if (probeDelayMs > 0) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, probeDelayMs);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          });
        });
      }
      return new Response(JSON.stringify({ ok: true, state: 'live' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(input, init);
  };

  const server = createGatewayServer({
    provider,
    pool,
    apiKeys: ['test-key'],
    allowUnauthenticatedLocal: true,
    keeperEndpoint,
  });
  // §33: rendezvous, not just `listening` — the §30.8 flake was `listen(0)` + `fetch` on the next line.
  const { url: base } = await listenLocal(server);

  try {
    // /health: liveness only, and it must not spend a single keeper call.
    const before = probes;
    const health = await fetchLoopback(`${base}/health`);
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.deepEqual(healthBody, { ok: true, status: 'alive' }, '/health stays byte-identical (no sidecar field)');
    assert.equal(probes, before, '/health must never call the keeper');

    // /ready: reports the sidecar and keeps `ready` semantics unchanged.
    const ready = await fetchLoopback(`${base}/ready`);
    assert.equal(ready.status, 200);
    const readyBody = await ready.json();
    assert.equal(readyBody.ready, true, 'keeper health never changes `ready`');
    // Full `deepEqual` on purpose (R38 / Neon §24.3-4): a partial-field assert would let a new key
    // (a stack trace, an internal path, a cookie) leak into this unauthenticated document unnoticed.
    assert.deepEqual(readyBody.keeper, { configured: true, reachable: true, authOk: true, lastError: null });

    // Single-flight: 8 concurrent probes inside the 5 s window must not multiply keeper calls.
    const afterFirst = probes;
    await Promise.all(Array.from({ length: 8 }, () => fetchLoopback(`${base}/ready`).then((r) => r.json())));
    assert.equal(probes, afterFirst, 'the 5 s cache coalesces concurrent probes');
  } finally {
    globalThis.fetch = realFetch;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('P1-2: a keeper that never answers cannot hold /ready open for long', async () => {
  const { createGatewayServer } = await import('../../src/server.mjs');
  const { AccountManager } = await import('../../src/gateway/accounts.mjs');
  const { AccountPool } = await import('../../src/gateway/pool.mjs');
  const { QuickProvider } = await import('../../src/quick-provider.mjs');
  const { createSyntheticQuickSuite } = await import('../../src/quick-wire/synthetic-adapter.mjs');

  const synthetic = createSyntheticQuickSuite();
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { label: 'one', credentials: { accessToken: 'token-1' } });
  const pool = new AccountPool({ accounts, maxConcurrent: 1 });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    requireModelAttribution: false,
  });

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes('127.0.0.1:18993')) {
      // A wedged keeper: never resolves on its own, only on abort.
      await new Promise((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
      return new Response('{}');
    }
    return realFetch(input, init);
  };

  const server = createGatewayServer({
    provider,
    pool,
    apiKeys: ['test-key'],
    allowUnauthenticatedLocal: true,
    keeperEndpoint: () => ({
      configured: true, token: 'x'.repeat(32), tokenSource: 'test', url: new URL('http://127.0.0.1:18993'),
    }),
  });
  // §33: rendezvous before the first request (see test/helpers/loopback.mjs).
  const { url: base } = await listenLocal(server);

  try {
    const startedAt = Date.now();
    const ready = await fetchLoopback(`${base}/ready`);
    const elapsed = Date.now() - startedAt;
    const body = await ready.json();
    assert.ok(elapsed < 1_000, `a wedged keeper must not stall /ready (took ${elapsed} ms)`);
    assert.equal(body.ready, true, 'serving capability is unaffected by the sidecar');
    assert.equal(body.keeper.reachable, false);
    assert.equal(body.keeper.authOk, null);
  } finally {
    globalThis.fetch = realFetch;
    await new Promise((resolve) => server.close(resolve));
  }
});

/* ------------------------------------------------- R38 / §24.3-4 lastError ---- */

/**
 * `/ready` carries the keeper's `lastError` (review R38 / Neon §24.3-4).
 *
 * Why this test exists at all: the field's absence was invisible for weeks — `src/keeper/state.mjs`
 * has always returned `lastError` from `/status`, and the Admin UI reads it, but `/ready` (the one
 * document an external monitor sees) dropped it. A failed harvest therefore vanished the moment the
 * operator closed the panel. These tests pin the three properties that make the field trustworthy:
 * it is present on every branch, it is a projection (never free text from a browser session), and it
 * clears itself when the keeper recovers instead of reporting a stale failure forever.
 */
async function startReadyFixture({ statusResponse }) {
  const { createGatewayServer } = await import('../../src/server.mjs');
  const { AccountManager } = await import('../../src/gateway/accounts.mjs');
  const { AccountPool } = await import('../../src/gateway/pool.mjs');
  const { QuickProvider } = await import('../../src/quick-provider.mjs');
  const { createSyntheticQuickSuite } = await import('../../src/quick-wire/synthetic-adapter.mjs');

  const synthetic = createSyntheticQuickSuite();
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { label: 'one', credentials: { accessToken: 'token-1' } });
  const pool = new AccountPool({ accounts, maxConcurrent: 1 });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    requireModelAttribution: false,
  });

  const realFetch = globalThis.fetch;
  // The keeper client uses global fetch; intercept only the sidecar's loopback port.
  globalThis.fetch = async (input, init) => {
    if (String(input).includes('127.0.0.1:18993')) return statusResponse();
    return realFetch(input, init);
  };

  const server = createGatewayServer({
    provider,
    pool,
    apiKeys: ['test-key'],
    allowUnauthenticatedLocal: true,
    keeperEndpoint: () => ({
      configured: true, token: 'x'.repeat(32), tokenSource: 'test', url: new URL('http://127.0.0.1:18993'),
    }),
  });
  // §33: rendezvous before the first request (see test/helpers/loopback.mjs).
  const { url: base } = await listenLocal(server);
  return {
    base,
    close: async () => {
      globalThis.fetch = realFetch;
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test('R38: /ready publishes the keeper lastError, redacted, and clears it once the keeper recovers', async () => {
  let lastError = {
    code: 'KEEPER_SIGNED_OUT',
    // A reason that interpolates a secret must never reach an unauthenticated document.
    reason: 'AWS_SIGNIN_REDIRECT sessionid=deadbeef mbtc=abc123',
    at: 1_700_000_000_000,
  };
  const fixture = await startReadyFixture({
    statusResponse: () => new Response(
      JSON.stringify({ ok: true, state: 'needs_login', lastError }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  });
  try {
    const body = await (await fetchLoopback(`${fixture.base}/ready`)).json();
    assert.deepEqual(body.keeper, {
      configured: true,
      reachable: true,
      authOk: true,
      lastError: {
        code: 'KEEPER_SIGNED_OUT',
        reason: body.keeper.lastError.reason,
        at: 1_700_000_000_000,
      },
    });
    // Projection, not passthrough: the secret is gone but the actionable part survived.
    assert.equal(body.keeper.lastError.reason.includes('deadbeef'), false, 'cookie value must be redacted');
    assert.equal(body.keeper.lastError.reason.includes('abc123'), false, 'mbtc must be redacted');
    assert.match(body.keeper.lastError.reason, /AWS_SIGNIN_REDIRECT/, 'the reason itself must survive');

    // Recovery: `state.succeed()` nulls `lastError` keeper-side, and /ready must follow within its
    // 5 s probe window — this is the "error that never clears" trap §24.3-4 calls out.
    lastError = null;
    await new Promise((resolve) => setTimeout(resolve, 5_100));
    const recovered = await (await fetchLoopback(`${fixture.base}/ready`)).json();
    assert.equal(recovered.keeper.lastError, null, 'a recovered keeper must not keep reporting the old failure');
    assert.equal(recovered.keeper.reachable, true);
  } finally {
    await fixture.close();
  }
});

test('R38: an unreachable keeper publishes the PROBE failure, never a stale harvest failure', async () => {
  // Neon R38 point 5: hard-coding `lastError: null` here would make `/ready` go blind exactly when the
  // sidecar is broken — the one moment a monitor needs an answer. But replaying the previous probe's
  // error would report a stale failure as current. So the field describes the probe that just failed.
  const fixture = await startReadyFixture({
    statusResponse: () => new Response(
      // The keeper answered 500 with its own envelope (an impersonator or a broken sidecar).
      JSON.stringify({ error: { code: 'KEEPER_IMPERSONATOR', message: 'nope' } }),
      { status: 500, headers: { 'content-type': 'application/json' } },
    ),
  });
  try {
    const body = await (await fetchLoopback(`${fixture.base}/ready`)).json();
    assert.equal(body.keeper.reachable, false);
    assert.equal(body.keeper.authOk, null, 'an unreachable keeper never claims a verified token');
    assert.ok(body.keeper.lastError, 'a broken sidecar must NOT report null — that is the blind spot');
    assert.ok('lastError' in body.keeper, 'the key must exist — JSON.stringify drops undefined');
    // The code names the probe failure, not a fabricated harvest failure.
    assert.equal(typeof body.keeper.lastError.code, 'string');
    assert.ok(body.keeper.lastError.code.length > 0);
    // `at` is the probe time (this process), not a keeper-side timestamp: the keeper never answered,
    // so there is no keeper clock to trust. It must be a number so a monitor can age the error.
    assert.equal(typeof body.keeper.lastError.at, 'number');
  } finally {
    await fixture.close();
  }
});

test('R38: redactSecrets covers the three shapes an mbtc token reaches a log in', async () => {
  const { redactSecrets } = await import('../../src/quick-wire/quick-live.mjs');

  // 1. URL query (the original case).
  assert.equal(
    redactSecrets('failed wss://quick.aws.com/x?a=1&mbtc=SECRET&b=2'),
    'failed wss://quick.aws.com/x?a=1&mbtc=***&b=2',
  );
  // 2. Bare prose — this is what a keeper `reason` looks like, and what the old pattern missed.
  assert.equal(redactSecrets('reason: mbtc=SECRET'), 'reason: mbtc=***');
  // 3. Quoted in JSON — Neon R38 point 5b: the old value class stopped at the first quote and leaked.
  assert.equal(redactSecrets('{"reason":"mbtc=SECRET"}'), '{"reason":"mbtc=***"}');
  assert.equal(redactSecrets("mbtc='SECRET'"), 'mbtc=***');
  assert.equal(redactSecrets('mbtc="SECRET"'), 'mbtc=***');
  // A different parameter that merely ends in `mbtc` must be left alone (no corrupting unrelated text).
  assert.equal(redactSecrets('xmbtc=SECRET'), 'xmbtc=SECRET');
  // The token at the very start of the string is still a token.
  assert.equal(redactSecrets('mbtc=SECRET'), 'mbtc=***');
  // And ordinary text is untouched.
  assert.equal(redactSecrets('no secrets here'), 'no secrets here');
});

test('R39: every name that actually carries this system\'s credentials is redacted, harmless text is not', async () => {
  const { redactSecrets } = await import('../../src/quick-wire/quick-live.mjs');

  // The names below are read out of this repo, not invented:
  //   aws-ds-access-token   src/keeper/harvest.mjs:157 — REQUIRED, its absence is the 302 in §0.4
  //   sessionid             the AWS Signin session cookie
  //   x-amzn-csrf-token     handshake header whose value IS the `mbtc` token
  //   csrfToken             the field name in the subprotocol JSON / `{"csrfToken": …}`
  // Every one of these leaked before R39, because COOKIE_PATTERN anchored each needle at the START of
  // the name (`sessionid|session|auth|sid|token|jwt`), so only a name it already knew could ever match
  // — and the single most important secret in the system, `aws-ds-access-token`, was exactly the one
  // it did not know. The pattern now matches by what the name CONTAINS.
  const leaks = [
    'cookie: sessionid=SECRET1; aws-ds-access-token=SECRET2',
    'aws-ds-access-token=SECRET3',
    'x-amzn-csrf-token: SECRET4',
    'csrfToken=SECRET5',
    '__Host-next-auth.csrf-token=SECRET6',
    'JSESSIONID=SECRET7',
    '__Host-1PLSID=SECRET8',
  ];
  for (const input of leaks) {
    const out = redactSecrets(input);
    assert.equal(/SECRET\d/.test(out), false, `secret survived redaction: ${input} -> ${out}`);
  }

  // Several cookies on one line each get their own match, and a cookie that is NOT a secret stays
  // readable — redaction must never degrade into "mask the rest of the line".
  assert.equal(
    redactSecrets('cookie: sessionid=SECRET1; aws-ds-access-token=SECRET2; cwr_u=4f2a'),
    'cookie: sessionid=***; aws-ds-access-token=***; cwr_u=4f2a',
  );

  // Harmless text is untouched: a log line that says nothing about a credential must survive verbatim,
  // otherwise every error message in the project becomes unreadable.
  assert.equal(redactSecrets('no secrets here'), 'no secrets here');
  assert.equal(redactSecrets('AWS_SIGNIN_REDIRECT'), 'AWS_SIGNIN_REDIRECT');
  assert.equal(redactSecrets('SESSION_COOKIE_MISSING'), 'SESSION_COOKIE_MISSING');

  // An UNCLOSED quote used to match nothing: the quoted branch demanded a closing quote and the bare
  // branch refused to start on the opening one, so a log line cut mid-write published the token whole.
  assert.equal(redactSecrets('reason mbtc="SECRET9'), 'reason mbtc=***');
  assert.equal(redactSecrets("reason mbtc='SECRET9"), 'reason mbtc=***');
  // `xmbtc=` is a different parameter and is still left alone.
  assert.equal(redactSecrets('xmbtc=SECRET9'), 'xmbtc=SECRET9');

  // R39 review — the FIRST version of this fix matched the needle anywhere inside the name, and the
  // measurement that caught it was the project's own diagnostic output:
  //   `turn_usage prompt_tokens=70641 completion_tokens=4 total_tokens=70645`
  //   → `prompt_tokens=*** completion_tokens=*** total_tokens=***`
  // That destroys exactly the numbers §7.9 exists to publish, and `accountId=acc_…` became `***` too —
  // the field §24.9 tells an operator to grep. The needle must END the name: `aws-ds-access-token` ends
  // in `token` (redacted), `total_tokens` ends in `tokens` (a different wording, untouched).
  for (const keep of [
    'turn_usage prompt_tokens=70641 completion_tokens=4 total_tokens=70645 cache_read_tokens=69205',
    'tokens=5',
    'tokensPerSec=12',
    'accountId=acc_1094cfbec688',
    'model=quick-pro latencyMs=42',
    'authState=reauth_required',
  ]) {
    assert.equal(redactSecrets(keep), keep, `diagnostic field was mangled: ${keep}`);
  }
  // A name that merely CONTAINS a secret word is not a secret once the needle has to END the name:
  // `author` does not end in `auth`, so it stays readable. That is stricter than the first version
  // (which masked it) and it is the right direction — the suffix rule is what keeps `total_tokens`
  // readable, and this is the same rule applied to harmless prose.
  assert.equal(redactSecrets('author=x'), 'author=x');

  // R39 review round 2 — the SUFFIX rule alone was still too strict, and the counter-examples are not
  // exotic: `.sig` is how Express/Koa sign a cookie, `-v2` is how a rotated secret is named, `-Value` is
  // how a header suffix reads. All three leaked. ONE explicit qualifier tail is now allowed; a wildcard
  // there would swallow `total_tokens_*` again, which is exactly what the previous round fixed.
  for (const leak of [
    'aws-ds-access-token-v2=SECRET11',
    'sessionid.sig=SECRET12',
    'X-Auth-Token-Value: SECRET13',
  ]) {
    assert.equal(redactSecrets(leak).includes('SECRET1'), false, `suffixed secret survived: ${leak}`);
  }
  // ...and the fix must not re-open the hole it closed: a counted field is not a secret.
  assert.equal(redactSecrets('total_tokens=70645'), 'total_tokens=70645');

  // R39 review round 2, the worse half: `Authorization: Basic <base64>` used to come out as
  // `Authorization: *** Ym9iOnB3ZA==` — it masked the word "Basic" and PUBLISHED the credential. The
  // scheme list must cover every scheme an operator's gateway might forward, and `[ \t]+` (not `\s+`)
  // keeps the match on one line so the value cannot eat the next log field.
  assert.equal(redactSecrets('authorization: Bearer SECRET14'), 'authorization: Bearer ***');
  assert.equal(redactSecrets('Authorization: Basic Ym9iOnB3ZA=='), 'Authorization: Basic ***');
  assert.equal(redactSecrets('Authorization: Token SECRET15'), 'Authorization: Token ***');
  // `Digest` carries several comma-separated fields; the value class stops at the comma, so the first
  // field is masked and the rest are masked individually as further `name=…` pairs. The property that
  // matters is the one the old code failed: the credential must not survive, and the scheme must.
  const digest = redactSecrets('Authorization: Digest username="u", response="SECRET16"');
  assert.equal(digest.includes('SECRET16'), false, `Digest credential leaked: ${digest}`);
  assert.match(digest, /^Authorization: Digest /, 'the scheme must stay readable for diagnosis');
});

test('R39: a look-alike host cannot satisfy the Google-session guard', async () => {
  const { detectGoogleSession } = await import('../../src/keeper/google-session.mjs');
  const fake = (rows) => () => ({ prepare: () => ({ all: () => rows }), close: () => {} });

  // Mutation proof for the P2 fix: the query used to be `host_key like '%google.com'`, which matches
  // `fakegoogle.com`. `LSID` is a generic name, so one cookie from a look-alike host made
  // `hasGoogleSession` true and let `cdp-clean` open a blank Google profile — the exact case §23 and
  // §24.9-6 say this guard exists to refuse. Hosts are now matched exactly.
  const fakeHost = detectGoogleSession('/p', {
    exists: () => true,
    open: fake([{ host_key: 'fakegoogle.com', name: 'LSID' }]),
  });
  assert.equal(fakeHost.hasGoogleSession, false, 'a host that merely ends in google.com is not Google');
  assert.deepEqual(fakeHost.names, []);

  const fakeSid = detectGoogleSession('/p', {
    exists: () => true,
    open: fake([{ host_key: 'notgoogle.com', name: 'SID' }]),
  });
  assert.equal(fakeSid.hasGoogleSession, false);

  // The real hosts still count, in both spellings Chrome writes for a domain cookie, plus the SSO host.
  for (const host_key of ['.google.com', 'google.com']) {
    const real = detectGoogleSession('/p', { exists: () => true, open: fake([{ host_key, name: 'SID' }]) });
    assert.equal(real.hasGoogleSession, true, `${host_key} must still prove a session`);
  }
  const sso = detectGoogleSession('/p', {
    exists: () => true,
    open: fake([{ host_key: 'accounts.google.com', name: 'LSID' }]),
  });
  assert.equal(sso.hasGoogleSession, true, 'the LSID family on the SSO host still counts');
});

test('R39: the keeper reason on /ready is capped at 200 chars and `at` is always a number', async () => {
  // `/ready` requires no authentication, so `reason` is the only free text a keeper run publishes to
  // anyone who can reach the port. The probe-failure branch has always capped it at 200; the keeper
  // branch did not, so a stack line or an interpolated redirect URL went out in full. `at` was
  // `number | null`, which forced every monitor to special-case "failure with no time" — a shape
  // nothing else in /ready produces.
  const fixture = await startReadyFixture({
    statusResponse: () => new Response(
      JSON.stringify({
        ok: true,
        state: 'needs_login',
        lastError: { code: 'KEEPER_SIGNED_OUT', reason: `AWS_SIGNIN_REDIRECT ${'detail '.repeat(100)}`, at: null },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  });
  try {
    const before = Date.now();
    const body = await (await fetchLoopback(`${fixture.base}/ready`)).json();
    const lastError = body.keeper.lastError;
    assert.equal(lastError.reason.length, 200, 'the cap is part of the shape, not a cosmetic limit');
    assert.ok(lastError.reason.startsWith('AWS_SIGNIN_REDIRECT'), 'truncation must not eat the actionable prefix');
    assert.equal(typeof lastError.at, 'number', 'a monitor must be able to age the error');
    assert.ok(lastError.at >= before && lastError.at <= Date.now(), 'a missing keeper timestamp falls back to probe time');
  } finally {
    await fixture.close();
  }
});

/* ------------------------------------------------------- lint coverage ---- */

test('R32: every shipped source file is covered by `npm run lint`', async () => {
  // The lint script is an explicit file list, so a new module silently escapes `node --check` until
  // someone remembers to add it — `src/gateway/ttl-journal.mjs` was written and missed exactly that
  // way, and `src/admin-v2/app.js` (the largest file in the project) had never been checked at all.
  //
  // §25.5 (V3): the list moved from the `lint` string into `scripts/check-syntax.mjs`, because
  // `node --check a b c` only checks `a` (the rest arrive as `process.argv`). Same intent, one source
  // of truth: read the list from the module that actually uses it.
  const { CHECKED_FILES } = await import('../../scripts/check-syntax.mjs');
  const repoRoot = path.resolve(import.meta.dirname, '../..');
  const listed = new Set(CHECKED_FILES);
  const walk = async (dir, out = []) => {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') await walk(abs, out);
      } else if (/\.(mjs|js)$/.test(entry.name)) {
        out.push(path.relative(repoRoot, abs).replaceAll('\\', '/'));
      }
    }
    return out;
  };
  const files = [
    ...await walk(path.join(repoRoot, 'src')),
    ...await walk(path.join(repoRoot, 'scripts')),
    ...await walk(path.join(repoRoot, 'extensions')),
    ...await walk(path.join(repoRoot, 'bin')),
  ];
  // Scratch helpers that are not shipped code (dot-files are local one-off patches).
  const exempt = new Set(['scripts/.patch-ws.mjs']);
  const missing = files.filter((file) => !listed.has(file) && !exempt.has(file));
  assert.deepEqual(missing, [], `these files are not syntax-checked by \`npm run lint\`: ${missing.join(', ')}`);
});

/* -------------------------------------------------- P2-1 shutdown path ---- */

test('P2-1: the supervisor asks the keeper to stop before signalling (Windows kills Chrome otherwise)', async () => {
  // `child.kill()` is TerminateProcess on Windows: the keeper dies instantly and the Chrome it spawned
  // survives holding `profiles/<account>/lockfile`. The supervisor must therefore call /cancel first.
  const repoRoot = path.resolve(import.meta.dirname, '../..');
  const source = await fsp.readFile(path.join(repoRoot, 'scripts/start-all.mjs'), 'utf8');

  assert.match(source, /keeperCancel/, 'the supervisor must import the keeper cancel call');
  assert.match(source, /async function askKeeperToStop/, 'and wrap it so a wedged keeper cannot block Ctrl+C');
  assert.match(source, /await askKeeperToStop\(\)/, 'shutdown must await the graceful stop');

  // Ordering matters: the cancel happens BEFORE any child.kill() in the shutdown path.
  const shutdownStart = source.indexOf('async function finishShutdown');
  assert.ok(shutdownStart > 0, 'finishShutdown must exist');
  const shutdownBody = source.slice(shutdownStart, source.indexOf('const gateway = start('));
  const cancelAt = shutdownBody.indexOf('await askKeeperToStop()');
  const killAt = shutdownBody.indexOf('child.kill()');
  assert.ok(cancelAt > 0 && killAt > cancelAt, 'graceful cancel must precede the hard kill');
  // The bounded timeout lives in `askKeeperToStop` (a wedged keeper must not block Ctrl+C forever).
  const helperStart = source.indexOf('async function askKeeperToStop');
  const helperBody = source.slice(helperStart, source.indexOf('let exiting'));
  assert.match(helperBody, /timeoutMs = 4_000|timeoutMs: 4_000/, 'the graceful stop must be bounded');
  assert.match(helperBody, /keeperCancel\(endpoint, \{ timeoutMs \}\)/, 'and it must pass that bound to /cancel');
});

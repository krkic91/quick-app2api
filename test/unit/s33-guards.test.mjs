/**
 * §33 guards — the three things this batch fixed, pinned so they cannot come back silently.
 *
 * Every bug in this repo's history that cost more than an hour had the same shape: a class of mistake
 * with no test able to see it (HANDOFF §30.5 "test xanh" while every page was white). So the three
 * fixes get a guard each, and each guard fails for the reason it exists, not because a string moved:
 *
 *  1. **The §30.8 flake.** `server.listen(0)` followed by `fetch()` on the next line is a race, not a
 *     handshake. The offline suite has no DOM and no browser here — but it has a *source tree*, and
 *     "no test may do a bare listen+fetch again" is a static property. This is the assertion that
 *     would have failed the day the flake was introduced.
 *  2. **Esc closing the drawer behind a modal** (§31.1 item 7). The guard is one line and the ONLY
 *     thing that matters is its position: after `closeAccountDrawer()` it is dead code. Asserted by
 *     index, not by presence — a pin on presence alone would pass on the broken version.
 *  3. **`export-diagnostics` payload** (§31.1 item 9). A diagnostic bundle is the easiest place in the
 *     project to leak a credential by accident, because it is assembled from whatever `S` happens to
 *     hold. The allow-list is asserted from the other side too: accounts/sessions/keys must be ABSENT.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');

const normalizeEol = (raw) => raw.replace(/\r\n?/g, '\n');

const appJs = normalizeEol(await fsp.readFile(path.join(repoRoot, 'src/admin-v2/app.js'), 'utf8'));

/* ------------------------------------------------------- 1. no bare listen ---- */

/** Top-level declarations, so a hit can be attributed to the function that contains it. */
const SCOPE_START = /^(?:async\s+)?(?:function\s+([A-Za-z0-9_$]+)\s*\(|(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=)/;

function ownerAt(code, lineNumber) {
  let owner = '<top-level>';
  code.split('\n').slice(0, lineNumber + 1).forEach((line) => {
    const match = SCOPE_START.exec(line);
    if (match) owner = match[1] ?? match[2];
  });
  return owner;
}

/**
 * The legitimate exceptions, and both are the same shape: bind a port, close it immediately, never fetch
 * it — so there is nothing to rendezvous WITH.
 *   - `freePort()`  → "give me a number the OS says is free" (oauth-loopback's redirect port).
 *   - `deadLoopback()` → the deliberate inverse: a loopback URL nobody listens on, used by the §34.15
 *     CLI tests to force the "gateway is down" branch without stopping the real gateway.
 * Everything else must go through `listenLocal()` (test/helpers/loopback.mjs), which does not return
 * until a real TCP connect succeeded.
 */
const ALLOWED_OWNERS = new Set(['freePort', 'deadLoopback']);

test('§33: no test does `listen(0)` then fetches — every fixture goes through listenLocal()', async () => {
  const offenders = [];
  const files = (await fsp.readdir(path.join(repoRoot, 'test/unit'))).map((f) => `test/unit/${f}`)
    .concat((await fsp.readdir(path.join(repoRoot, 'test/contract'))).map((f) => `test/contract/${f}`));
  for (const rel of files) {
    if (!rel.endsWith('.test.mjs')) continue;
    const code = normalizeEol(await fsp.readFile(path.join(repoRoot, rel), 'utf8'));
    code.split('\n').forEach((line, i) => {
      // `listen(0` — the ephemeral-port bind that made §30.8 possible.
      if (!/\.listen\(0\b/.test(line) || line.trimStart().startsWith('*')) return;
      const owner = ownerAt(code, i);
      if (!ALLOWED_OWNERS.has(owner)) offenders.push(`${rel}:${i + 1} (in ${owner})`);
    });
  }
  assert.deepEqual(offenders, [],
    'a fixture took the ephemeral port again instead of `listenLocal()` — that is exactly the §30.8 flake: '
    + '`listening` means "bound", not "accepting", and the SYN can be dropped for seconds');
});

test('§33: listenLocal() really waits for an accept, and fetchLoopback() only retries connect failures', async () => {
  const source = normalizeEol(await fsp.readFile(path.join(repoRoot, 'test/helpers/loopback.mjs'), 'utf8'));
  // The rendezvous is a real socket connect, not `server.address()` plus hope.
  assert.match(source, /net\.connect\(/, 'the helper must probe with a real TCP connect');
  assert.match(source, /await waitForAccepting\(port, host/, 'listenLocal must await the rendezvous before returning a URL');
  // The retry must be limited to errors that prove the request never reached the server; retrying a
  // generic failure would turn a real red test into a pass.
  assert.match(source, /const RETRYABLE_CODES = new Set\(\[/, 'the retry allow-list must be explicit');
  assert.match(source, /if \(!RETRYABLE_CODES\.has\(code\)\) throw error;/, 'a non-retryable error must never be retried');

  // Three exclusions, each with a reason that survived review (§33.8):
  //  - ECONNREFUSED is an ANSWER (nothing listening) — retrying cannot make a closed port open;
  //  - ECONNRESET / EPIPE arrive AFTER the handshake — retrying them hides a crashed handler and can
  //    deliver a POST twice. They were in the first draft and were removed on two independent reviews.
  const retryable = /const RETRYABLE_CODES = new Set\(\[([^\]]*)\]/.exec(source)[1];
  for (const banned of ['ECONNREFUSED', 'ECONNRESET', 'EPIPE']) {
    assert.equal(retryable.includes(banned), false, `${banned} must NOT be retried — see the comment in loopback.mjs`);
  }
  // A retry loop without a deadline is an infinite hang waiting for a CI machine to find it, and the
  // deadline has to cap ONE attempt too (undici's own connect timeout is 10 s).
  assert.match(source, /deadlineMs = 3_000/, 'the retry must be bounded by time, not by attempt count');
  assert.match(source, /AbortSignal\.timeout\(remaining\)/, 'each attempt must be capped by the remaining deadline');
  // A silent retry is a rug: the suite goes green while the flake still happens underneath.
  assert.match(source, /export const loopbackStats = \{ attempts: 0, retries: 0/, 'every retry must be counted');
  assert.match(source, /console\.error\(`\[test\] fetchLoopback retried/, 'a retry must leave a trace in the log');
});

/* ------------------------------------------------------------ 2. Esc guard ---- */

test('§33: the Esc handler returns BEFORE closeAccountDrawer() while a modal dialog is open', () => {
  const start = appJs.indexOf("document.addEventListener('keydown'");
  assert.ok(start > -1, 'the Esc handler must exist');
  const handler = appJs.slice(start, appJs.indexOf('});', start) + 3);

  assert.match(handler, /event\.key !== 'Escape'/, 'the handler must filter for Escape first');
  const guard = handler.indexOf("document.querySelector('dialog[open]')");
  // `lastIndexOf`, not `indexOf`: the comment above the guard names the function, and a guard that
  // counts its own documentation as the call site would pass on the broken version.
  const close = handler.lastIndexOf('closeAccountDrawer()');
  assert.ok(guard > -1, 'Esc must not reach the drawer while a <dialog> is open (§31.1 item 7)');
  assert.ok(close > -1, 'the handler must still close the drawer when nothing is modal');
  // Position is the whole fix: a guard placed after the close call is dead code that still "exists".
  assert.ok(guard < close, 'the dialog guard must come BEFORE closeAccountDrawer() — after it, it is dead code');
});

/* ------------------------------------------------------ 3. export payload ---- */

test('§33: the diagnostics export carries no account, key, cookie or session material', () => {
  const start = appJs.indexOf('function diagnosticsExport(');
  assert.ok(start > -1, 'export-diagnostics must have a single payload builder (the button uses it)');
  const body = appJs.slice(start, appJs.indexOf('\n}', start) + 2);

  // Present: the things an operator needs to debug without a screenshot.
  const REQUIRED = ['exportedAt', 'transport', 'protocolProfile', 'mcp', 'keeper', 'settings', 'uptimeMs', 'telemetry', 'diagnostics'];
  const missing = REQUIRED.filter((key) => !new RegExp(`\\b${key}\\b`).test(body));
  assert.deepEqual(missing, [], 'the export must contain the on-screen runtime facts');

  // Absent: anything that could authenticate as the operator. This is the assertion that matters.
  const FORBIDDEN = ['S.accounts', 'S.sessions', 'S.keys', 'S.apiKeys', 'cookie', 'wsUrl', 'csrf', 'accessToken', 'mbtc'];
  const leaked = FORBIDDEN.filter((needle) => body.includes(needle));
  assert.deepEqual(leaked, [], 'a diagnostic bundle that can leak a credential is worse than no bundle');
});

test('§33: the export is frontend-only — no endpoint was added for it', async () => {
  const server = normalizeEol(await fsp.readFile(path.join(repoRoot, 'src/server.mjs'), 'utf8'));
  assert.doesNotMatch(server, /diagnostics\/export/, 'the export must not grow a server route (src/server.mjs is frozen, §32.3)');
  assert.match(appJs, /URL\.createObjectURL\(blob\)/, 'the download must be built from the in-memory snapshot');
  assert.match(appJs, /'data-action': 'export-diagnostics'/, 'the button must be addressable for the UI smoke harness');
});

test('§33: the test-mode model select is labelled as a control, not as a filter', () => {
  // One loopback string search is enough here: the operator misread it as a filter (§30.6), so both the
  // visible label and the accessible name have to say what the control does.
  assert.match(appJs, /'Test model:'/, 'the select needs a visible label');
  // WCAG 2.5.3 "Label in Name": an aria-label that does not contain the visible label makes voice
  // control unable to say what is on screen (review §33.8). So the accessible name must START with it.
  const ariaLabel = /'aria-label': '(Test model:[^']*)'/.exec(appJs);
  assert.ok(ariaLabel, 'the select needs an accessible name that starts with its visible label');
  assert.match(ariaLabel[1], /not a filter/, 'the accessible name must deny the filter reading explicitly');
  assert.match(appJs, /function select\(id, options, value, action, attrs = \{\}\)/, 'select() must accept extra attributes for this');
});

/* ------------------------------------------- 4. the redaction actually runs ---- */

/**
 * `redactDiagnosticText()` cannot be imported (app.js is a browser module that touches `document` at
 * load time), so this test does the next best thing: it extracts the SHIPPED function and runs it.
 * The difference matters — a pin that only matches the source text proves nothing about behaviour,
 * and this particular function is the only thing between a browser session and a credential in a
 * file the operator is about to paste into a chat window.
 */
function shippedRedactor() {
  const start = appJs.indexOf('const DIAGNOSTIC_REDACTIONS = [');
  assert.ok(start > -1, 'the redaction table must exist');
  const arrayEnd = appJs.indexOf('\n];', start) + 3;
  const fnStart = appJs.indexOf('function redactDiagnosticText(text) {');
  assert.ok(fnStart > -1, 'the redaction function must exist');
  const fnEnd = appJs.indexOf('\n}', fnStart) + 2;
  const source = `${appJs.slice(start, arrayEnd)}\n${appJs.slice(fnStart, fnEnd)}\nreturn redactDiagnosticText;`;
  return new Function(source)();
}

test('§33: redactDiagnosticText masks the shapes a secret actually reaches a bundle in', () => {
  const redact = shippedRedactor();

  assert.equal(redact('"url": "wss://x/y?mbtc=SECRET&b=2"'), '"url": "wss://x/y?mbtc=***&b=2"');
  assert.equal(redact('sessionid=deadbeef'), 'sessionid=***');
  // A JSON key is not `key=value`, so the assignment pattern correctly stays out of it and the
  // token-shaped pattern does the work. Asserting the real output keeps this honest.
  assert.equal(redact('{"authorization":"Bearer abc.def-ghi"}'), '{"authorization":"Bearer ***"}');
  assert.equal(redact('Authorization: Bearer abc.def-ghi'), 'Authorization: Bearer ***');
  assert.equal(redact('{"apiKey":"sk-abcdefgh12345678"}'), '{"apiKey":"sk-***"}');
  assert.equal(redact('AKIAIOSFODNN7EXAMPLE'), 'AKIA***');
  assert.equal(redact('https://user:pass@example.test/mcp'), 'https://***@example.test/mcp');

  // The other half of a redaction table: it must NOT mangle ordinary diagnostics, or the bundle
  // becomes unreadable and the operator stops attaching it.
  for (const benign of ['"timeoutMs": 3000', '"stickySessions": 4', '"maxConcurrent": 2',
    '"sessionAutomation": "reactive"', '"model": "us.anthropic.claude-opus-5-5"']) {
    assert.equal(redact(benign), benign, `redaction must not touch ${benign}`);
  }
});

test('§33: the export scrubs the whole JSON text, not just the fields I remembered', () => {
  // Field-by-field selection is a denylist in disguise: `telemetry.models` is keyed by the model id
  // the CLIENT sent and `keeper.lastError.reason` is a browser projection. Both are data, not literals.
  assert.match(appJs, /redactDiagnosticText\(JSON\.stringify\(diagnosticsExport\(\), null, 2\)\)/,
    'the download must be the redacted serialisation, not the raw payload');
  assert.match(appJs, /redacted: true/, 'the bundle must say it was redacted');
  assert.match(appJs, /counts: diagnosticCounts\(\)/, 'counts only — never the rows themselves');
});

/* ------------------------------------------------ 5. the helper's own behaviour ---- */

test('§33: fetchLoopback fails fast on a refused port and never retries it', async () => {
  const { fetchLoopback, loopbackStats } = await import('../helpers/loopback.mjs');
  // Bind then close: the port is provably closed, and a connect gets `ECONNREFUSED` (an answer).
  const { createServer } = await import('node:http');
  const probe = createServer();
  const { listenLocal } = await import('../helpers/loopback.mjs');
  const { port } = await listenLocal(probe);
  await new Promise((resolve) => probe.close(resolve));

  const before = loopbackStats.retries;
  const started = Date.now();
  await assert.rejects(fetchLoopback(`http://127.0.0.1:${port}/ready`), /fetch failed|ECONNREFUSED/);
  const elapsed = Date.now() - started;

  assert.equal(loopbackStats.retries, before, 'a refused port is an answer, not a race — no retry');
  assert.ok(elapsed < 1_000, `a dead fixture must fail fast (took ${elapsed} ms) — the deadline is for flakes, not for hanging`);
});

test('§33: listenLocal + fetchLoopback is a working pair with zero retries', async () => {
  const { createServer } = await import('node:http');
  const { listenLocal, fetchLoopback, loopbackStats } = await import('../helpers/loopback.mjs');
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, path: req.url }));
  });
  const { url } = await listenLocal(server);
  try {
    const before = loopbackStats.retries;
    const body = await (await fetchLoopback(`${url}/health`)).json();
    assert.deepEqual(body, { ok: true, path: '/health' });
    assert.equal(loopbackStats.retries, before, 'a healthy fixture must need zero retries');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

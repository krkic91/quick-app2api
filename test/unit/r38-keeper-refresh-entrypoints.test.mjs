/**
 * Review R38 — B1 (§22.2 / §24.3-3): a keeper refresh may only start where the UI says it does.
 *
 * The problem this guards is old and specific. The Google sign-in block came back twice (§23.1) because
 * `src/admin-v2/app.js` grew call sites for `/admin/api/keeper/refresh` that were not updated when the
 * default mode changed. §19.2 named the general cure: a mode string must have exactly ONE home, and a
 * test must fail the build when a new call site appears.
 *
 * §24.9-4 corrected the older description of this task. It is NOT "7 entry points" and the goal is NOT
 * "exactly one call": measured on this tree, the 7 literal hits live in 4 functions, and that shape is
 * correct —
 *
 *   keeperWaitForSession()    4 hits  the polling loop's retries (they must NOT be removed)
 *   requestKeeperRefresh()    1 hit   starts a run for the "Refresh with Chrome" button
 *   requestKeeperSignIn()     1 hit   starts a run for "Sign in (Chrome)" / CDP re-auth
 *   openAddAccountDialog()    1 hit   starts a run for the Add-account flow
 *
 * So the invariant worth locking is: the only functions that may POST the refresh endpoint are the
 * waiter (retries) plus these three start-wrappers. A fourth start-wrapper, or a stray call anywhere
 * else, is a new entry point and must fail this test until someone decides what mode it uses.
 *
 * ---------------------------------------------------------------------------------------------
 * HOW THIS IS CHECKED, AND WHAT THE CHECK CANNOT SEE (read before "fixing" a failure here)
 *
 * The repo has no AST tooling: zero dependencies, `node --check` plus `node --test` only. Everything
 * below is therefore TEXT analysis, in two steps:
 *
 *   1. comments are stripped with the same two regexes `test/unit/admin-keeper-mode.test.mjs` uses
 *      (so prose *about* the endpoint does not count as a call), and CRLF is normalised because this
 *      file is mixed-terminator;
 *   2. an occurrence is attributed to the function it sits in by "the nearest preceding line that
 *      starts a top-level `function`/`async function`/`const`/`let`/`var`/`class` declaration".
 *
 * Step 2 deliberately does NOT count braces, and this is measured, not a matter of taste. In `app.js`
 * today 446 of the `{`/`}` characters sit inside template literals, and the file is mixed-terminator
 * (2844 of 2964 lines end CRLF) so only 3 lines are a bare `}` until the EOLs are normalised. A brace
 * counter therefore reads the end of a function in the wrong place in both directions: false positive
 * (a `{` in a string/template/regex shifts the depth, so a later call lands in the wrong owner) and
 * false negative (a body that under-counts looks closed early, so every later call looks top-level).
 * It also cannot express arrow-function bodies at all.
 *
 * The technique used instead has its own known blind spots — these are the reason the assertions are
 * split (see the next paragraph), and both were provoked on a scratch copy of `app.js` while writing
 * this file, not reasoned about:
 *  - FALSE NEGATIVE (measured) — a call at top level, placed AFTER the waiter's body and inside a
 *    statement that is not one of the recognised declarations, is attributed to the waiter (the
 *    preceding declaration). Same for an assignment like `S.refresh = async () => …` or an IIFE. The
 *    line list in the failure message shows the extra site, but the counts still match if another
 *    waiter site disappeared in the same change.
 *  - FALSE NEGATIVE — a nested (indented) `function` declared inside the waiter is attributed to the
 *    waiter. That does match "inside the waiter's body", so it is acceptable, but it means the counts
 *    are call *sites*, not distinct code paths.
 *  - SILENT WEAKENING (measured) — the endpoint spelled another way is invisible: hoisting it
 *    (`const REFRESH_URL = '/admin/api/keeper/refresh'; api(REFRESH_URL)`) drops every real call site
 *    from the tally and moves one hit onto the constant; splitting the literal
 *    (`'/admin/api/keeper' + '/refresh'`) makes the tally ZERO. Both make the first test fail loudly, and
 *    that is the only reason the "7 hits" precondition is an assertion and not a comment. A wrapper that
 *    calls an existing wrapper is NOT caught by this test at all — it adds no new hit; the delegation
 *    check in test (b) is what keeps that from silently disconnecting the waiter.
 *  - FALSE NEGATIVE (of the stripper) — a `/*` or a `//` inside a string literal would be mistaken for a
 *    comment. Neither exists in `app.js` today; the hit-count precondition surfaces it if that changes.
 *
 * Therefore each guarantee is asserted twice:
 *   (a) HARD — the current behaviour, exactly as measured. This test file must be updated on purpose,
 *       not by accident, when the shape of the UI really changes;
 *   (b) EXISTENCE — `keeperWaitForSession` is still a top-level function declaration that still offers
 *       Retry, and the three start-wrappers still delegate to it. This is what keeps the suite meaningful
 *       when a call is rewritten into a form step 1 cannot see: (a) could go quiet, (b) still fails.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '../..');

/** The endpoint under guard. Spelled once here so the assertions read as prose. */
const REFRESH_ENDPOINT = '/admin/api/keeper/refresh';
/** The single waiter that every interactive flow shares (retry loop lives in its body). */
const WAITER = 'keeperWaitForSession';
/**
 * Functions allowed to POST the refresh endpoint themselves, i.e. to START a run. Each must appear
 * exactly once; the waiter keeps its own (retry) calls on top of these.
 */
const START_WRAPPERS = Object.freeze(['requestKeeperRefresh', 'requestKeeperSignIn', 'openAddAccountDialog']);

/** Same comment stripper as `admin-keeper-mode.test.mjs`: one spelling of "ignore prose" in this repo. */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** This file mixes CRLF and LF; line-based attribution needs one terminator. */
function normalizeEol(source) {
  return source.replace(/\r\n?/g, '\n');
}

async function readAppCode() {
  const raw = await fsp.readFile(path.join(repoRoot, 'src/admin-v2/app.js'), 'utf8');
  return stripComments(normalizeEol(raw));
}

/**
 * Lines that begin a new top-level scope. A scope runs until the next one, so indented code (nested
 * functions, arrow bodies inside a declaration) stays attributed to its enclosing declaration — which
 * is what "the call is inside that function" means for the purpose of this test.
 */
const SCOPE_STARTS = [
  /^(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/,
  /^(?:export\s+)?(?:const|let|var|class)\s+([A-Za-z0-9_$]+)/,
];

function scopeIndex(code) {
  const index = [];
  code.split('\n').forEach((line, i) => {
    for (const pattern of SCOPE_STARTS) {
      const match = pattern.exec(line);
      if (!match) continue;
      index.push({ line: i, name: match[1] });
      return;
    }
  });
  return index;
}

function ownerAtLine(index, lineNumber) {
  let owner = '<top-level>';
  for (const entry of index) {
    if (entry.line > lineNumber) break;
    owner = entry.name;
  }
  return owner;
}

/**
 * Every occurrence of `needle`, grouped by the enclosing declaration name. Occurrences are counted per
 * line (not per match) because what matters is "this call site exists here", not how many times the
 * endpoint is written on one line.
 */
function occurrencesByOwner(code, needle) {
  const index = scopeIndex(code);
  const byOwner = new Map();
  let total = 0;
  code.split('\n').forEach((line, i) => {
    if (!line.includes(needle)) return;
    total += 1;
    const owner = ownerAtLine(index, i);
    const lines = byOwner.get(owner) ?? [];
    lines.push(i + 1);
    byOwner.set(owner, lines);
  });
  return { total, byOwner };
}

/** How many top-level `function <name>(` declarations exist (0 ⇒ it was renamed or nested). */
function countFunctionDeclarations(code, name) {
  const pattern = new RegExp(`^(?:async\\s+)?function\\s+${name}\\s*\\(`, 'gm');
  return [...code.matchAll(pattern)].length;
}

/** The source of one top-level declaration, from its line to the next scope start (exclusive). */
function declarationSource(code, name) {
  const index = scopeIndex(code);
  const position = index.findIndex((entry) => entry.name === name);
  if (position < 0) return null;
  const startLine = index[position].line;
  const endLine = index[position + 1]?.line ?? code.split('\n').length;
  return code.split('\n').slice(startLine, endLine).join('\n');
}

/** `['fn@12,14']` — a diff-friendly rendering for assertion messages. */
function describeByOwner({ byOwner }) {
  return [...byOwner.entries()].map(([owner, lines]) => `${owner}@${lines.join(',')}`).join(' ');
}

/* ------------------------------------------- (a) the hard, measured invariant ---- */

test('R38: only the waiter and the three start-wrappers POST /admin/api/keeper/refresh', async () => {
  const code = await readAppCode();
  const occurrences = occurrencesByOwner(code, REFRESH_ENDPOINT);

  // Precondition: if this drops to zero (or below the known shape) the analyser is the thing that
  // broke — usually the endpoint was hoisted into a constant or split across a concatenation. Both of
  // those hide EVERY call site from this test, so failing here is the only thing keeping it honest.
  assert.equal(
    occurrences.total,
    7,
    `expected the 7 known refresh call sites in app.js, saw ${occurrences.total} — if the endpoint was `
    + `moved into a constant / template literal, this test can no longer see it. Re-read HANDOFF §24.9-4. `
    + `Found: ${describeByOwner(occurrences)}`,
  );

  // The waiter keeps its retry calls (4 today); each start-wrapper starts exactly one run. Any other
  // owner is a NEW entry point: it must pick a mode deliberately, so the build stops here.
  const expected = new Map([
    [WAITER, 4],
    ...START_WRAPPERS.map((name) => [name, 1]),
  ]);
  assert.deepEqual(
    Object.fromEntries([...occurrences.byOwner].map(([owner, lines]) => [owner, lines.length])),
    Object.fromEntries(expected),
    'a keeper refresh call appeared outside the known owners (or one disappeared). '
    + 'Every interactive run must go through keeperWaitForSession() so a Retry inherits its mode; '
    + 'only the start-wrappers may POST the endpoint. See HANDOFF §24.9-4 before updating this test.\n'
    + `measured: ${describeByOwner(occurrences)}`,
  );
});

/* ------------------------------------------------------- (b) the structure ---- */

test('R38: keeperWaitForSession still exists and every start-wrapper still delegates to it', async () => {
  const code = await readAppCode();

  // Existence, declared once, at top level. If a call is rewritten into a form the text analyser
  // cannot attribute, the hard test above goes quiet — this one still fails, so the guard is not
  // silently replaced by a no-op.
  assert.equal(
    countFunctionDeclarations(code, WAITER),
    1,
    `${WAITER} must exist exactly once as a top-level function declaration — it is the single waiter `
    + 'every interactive keeper run shares (HANDOFF §24.9-4)',
  );

  for (const wrapper of START_WRAPPERS) {
    const source = declarationSource(code, wrapper);
    assert.ok(source, `${wrapper} must exist as a top-level declaration`);
    assert.match(
      source,
      new RegExp(`${WAITER}\\(`),
      `${wrapper} must delegate the wait to ${WAITER}() instead of polling on its own`,
    );
  }

  // The retry loop is the other half of the invariant: a start-wrapper that stops handing off to the
  // waiter would make the 4 calls inside it dead weight and a Retry impossible.
  const waiterSource = declarationSource(code, WAITER);
  assert.match(
    waiterSource,
    /retry:\s*async\s*\(\)\s*=>/,
    `${WAITER} must keep offering Retry actions — a retry inherits the run's mode (§19.3)`,
  );
});

/* -------------------------------------- the mode constants have one home ---- */

test('R38: UI_KEEPER_LOGIN_MODE / UI_KEEPER_CDP_MODE are declared once and used only by the wrappers', async () => {
  const code = await readAppCode();

  // Declarations: exactly once each, with the values §23 and the §0.3 button table depend on. `seed` is the clean
  // Chrome Google accepts for a fresh sign-in; `cdp-clean` is the re-auth-only path.
  for (const [name, expected] of [['UI_KEEPER_LOGIN_MODE', 'seed'], ['UI_KEEPER_CDP_MODE', 'cdp-clean']]) {
    const declarations = [...code.matchAll(new RegExp(`const\\s+${name}\\s*=\\s*'([^']+)'`, 'g'))];
    assert.equal(declarations.length, 1, `${name} must be declared exactly once`);
    assert.equal(declarations[0][1], expected);
  }

  // Uses — measured, not assumed. The split is deliberate and asymmetric:
  //  - LOGIN_MODE is the DEFAULT PARAMETER of `requestKeeperSignIn`, re-passed by the primary wrapper,
  //    and ALSO used twice by the Add-account dialog, which creates the account first and therefore
  //    starts its own run instead of calling the wrapper;
  //  - CDP_MODE is only reached through `requestKeeperCdp`.
  // `requestKeeperRefresh` uses neither: it posts `mode: 'refresh'`, the headless harvest.
  const expectedOwners = new Map([
    // Review R38 (P1-1): `keeperWaitForSession` and `keeperRunBanner` joined this list when the two
    // remaining `'login'` literals were replaced by the constant. That is the point of the assertion —
    // every place that decides a Chrome flavour is now visible, instead of one of them hiding behind a
    // hardcoded string.
    ['UI_KEEPER_LOGIN_MODE', [
      'keeperRunBanner',
      'keeperWaitForSession',
      'openAddAccountDialog',
      'requestKeeperSignIn',
      'requestKeeperSignInPrimary',
    ]],
    ['UI_KEEPER_CDP_MODE', ['requestKeeperCdp']],
  ]);

  for (const [constant, owners] of expectedOwners) {
    const occurrences = occurrencesByOwner(code, constant);
    // The declaration line owns the name itself and is not a "use" — drop it from the tally.
    const uses = [...occurrences.byOwner.entries()].filter(([owner]) => owner !== constant);
    assert.deepEqual(
      uses.map(([owner]) => owner).sort(),
      [...owners].sort(),
      `${constant} must stay inside its wrappers; a new user means a new place that decides a Chrome `
      + `flavour, which is exactly how R31/R33/R35 regressed (§19.2).\nmeasured: ${describeByOwner({ byOwner: new Map(uses) })}`,
    );
  }

  // A hardcoded interactive mode is a second home for the same decision (R33's guard, restated here so
  // a new call site cannot dodge the constants while still passing the assertions above).
  //
  // Review R38 (P1-1) — this assertion used to be `mode:\s*'(…)'` only, and it was BLIND to the two
  // forms that actually existed in the file:
  //   `function keeperWaitForSession({ mode = 'login' })`   the default-parameter form (`=`, not `:`)
  //   `mode: status.activeMode ?? 'login'`                  the nullish-fallback form
  // Both were real, both were the dangerous `'login'` value, and both passed. `'login'` is refused by the
  // gateway (403 KEEPER_CDP_LOGIN_DISABLED), so a fallback to it turns a Retry into a dead end — the
  // exact class of bug that produced this test. Widened to cover `=` and `??`, and to accept double
  // quotes: `mode: "seed"` is equally hardcoded even though the whitelist behind it accepts the value.
  const literalPattern = /(?:mode\s*[:=]|mode:\s*[^,}]*?\?\?)\s*["'](login|seed|cdp-clean)["']/g;
  const literals = [...code.matchAll(literalPattern)].map((match) => match[0].trim());
  assert.deepEqual(
    literals,
    [],
    'hardcoded keeper mode(s) in app.js — use UI_KEEPER_LOGIN_MODE / UI_KEEPER_CDP_MODE. '
    + 'This includes the default-parameter form (`mode = \'…\'`) and the nullish fallback (`?? \'…\'`), '
    + `because both decide a Chrome flavour outside the two constants (HANDOFF §19.2, §23.1): ${literals.join(', ')}`,
  );
});

/**
 * Review R33 — guard against the "incomplete fix" that made the Google sign-in block come back.
 *
 * What happened: review R31 gave the account drawer a clean-Chrome (`seed`) button and verified it
 * end-to-end. It looked done. But `src/admin-v2/app.js` still had THREE hardcoded `mode: 'login'`
 * call sites, and one of them was the **Add account** flow — the very first thing a new operator
 * touches. So the IdP showed "This browser or app may not be secure" again, and the earlier fix
 * looked like it had never worked.
 *
 * The lesson is not "remember to change 'login' to 'seed'"; it is that a UI mode string must have
 * exactly ONE home. These tests fail the build if that invariant is broken again:
 *  1. no keeper `mode` literal may appear in `app.js` outside the single constant;
 *  2. `keeperWaitForSession` must INHERIT its retry mode instead of hardcoding one;
 *  3. every interactive entry point must route through the clean-Chrome path;
 *  4. the backend must keep `seed` whitelisted (a UI that sends it into a 400 is the same bug).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '../..');

/** Strip comments so explanatory prose about the old bug does not trip the guards. */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

async function readApp() {
  return fsp.readFile(path.join(repoRoot, 'src/admin-v2/app.js'), 'utf8');
}

test('R33: the Admin UI declares the keeper login mode exactly once', async () => {
  const code = stripComments(await readApp());

  // The single source of truth must exist and be 'seed' (the clean-Chrome path).
  const declarations = [...code.matchAll(/const\s+UI_KEEPER_LOGIN_MODE\s*=\s*'([^']+)'/g)];
  assert.equal(declarations.length, 1, 'UI_KEEPER_LOGIN_MODE must be declared exactly once');
  // Review R36 (corrected root cause): the default is `seed` — clean Chrome with no debug socket,
  // because that is the only shape Google accepts for a FRESH sign-in. R35's opposite conclusion came
  // from a run on a profile that already held a Google session (confounder), not from flags.
  assert.equal(declarations[0][1], 'seed');
  const cdp = [...code.matchAll(/const\s+UI_KEEPER_CDP_MODE\s*=\s*'([^']+)'/g)];
  assert.equal(cdp.length, 1);
  assert.equal(cdp[0][1], 'cdp-clean');

  // No call site may reintroduce a literal mode. `'refresh'` is the automation path and stays
  // explicit, so only the interactive modes are policed here.
  const literals = [...code.matchAll(/mode:\s*'(login|seed|cdp-clean)'/g)].map((m) => m[0]);
  assert.deepEqual(
    literals,
    [],
    'hardcoded keeper mode(s) found in app.js — use UI_KEEPER_LOGIN_MODE / the caller\'s mode: '
    + literals.join(', '),
  );
});

test('R33: a Retry inherits the mode of the run it retries instead of forcing one', async () => {
  const code = stripComments(await readApp());

  // Inside keeperWaitForSession the retry must forward `mode` (the function parameter).
  const start = code.indexOf('function keeperWaitForSession');
  assert.ok(start > 0, 'keeperWaitForSession must exist');
  // The waiter is long and contains nested arrow functions, so slice generously and rely on the
  // specific call pattern below rather than on a function-boundary heuristic.
  const body = code.slice(start, start + 14_000);

  // Only the RETRY paths are policed. The seed→harvest transition legitimately pins 'refresh'
  // (it must be a CDP harvest, that is the whole point of the second phase), so find the retries
  // by their surrounding context: they live inside a `retry: async () => {` block.
  const retries = [...body.matchAll(/retry:\s*async\s*\(\)\s*=>\s*\{[\s\S]{0,700}?\n\s{14,}\}/g)]
    .map((m) => m[0]);
  assert.ok(retries.length > 0, 'keeperWaitForSession must expose at least one Retry action');

  for (const retry of retries) {
    const call = retry.match(/keeper\/refresh'[\s\S]{0,160}?\}\s*\)/)?.[0];
    if (!call) continue; // a retry that only restarts polling never touches the keeper
    assert.match(
      call,
      /mode(?::\s*mode\s*[,}]|\s*[,}])/,
      `a Retry must forward the run's own mode (never pin one), got: ${call}`,
    );
    assert.doesNotMatch(
      call,
      /mode:\s*'/,
      `a Retry must never pin a literal mode — that is how a seed run silently became a CDP run: ${call}`,
    );
  }

  // The specific regression R33 fixed: the needs_login retry no longer forces 'login'.
  const needsLogin = body.slice(body.indexOf("st.state === 'needs_login'"));
  const needsLoginRetry = needsLogin.slice(0, needsLogin.indexOf('if (st.state === \'stale\''));
  assert.doesNotMatch(
    needsLoginRetry,
    /mode:\s*'login'/,
    'the needs_login Retry must not force a CDP run (that is the exact regression of R33)',
  );
});

test('R33: every interactive sign-in entry point uses the clean-Chrome path', async () => {
  const code = stripComments(await readApp());

  // The Add-account flow (runKeeperSignIn) is the entry point R31 missed.
  const signInStart = code.indexOf('async function runKeeperSignIn');
  assert.ok(signInStart > 0, 'runKeeperSignIn must exist');
  const signInBody = code.slice(signInStart, code.indexOf('// Inline precondition banner', signInStart));
  assert.match(signInBody, /UI_KEEPER_LOGIN_MODE/, 'Add account must request the primary mode');
  assert.match(
    signInBody,
    /keeperWaitForSession\(\{[^}]*mode:\s*UI_KEEPER_LOGIN_MODE/,
    'Add account must wait in the same mode it requested',
  );

  // Review R35: every sign-in goes through ONE wrapper, which takes the mode as a parameter, so a new
  // button cannot invent its own Chrome flavour (that is exactly how R31 and R34 both regressed).
  assert.match(code, /async function requestKeeperSignIn\(accountId, mode = UI_KEEPER_LOGIN_MODE\)/,
    'requestKeeperSignIn must be the single implementation with a mode parameter');
  assert.match(code, /function requestKeeperSignInPrimary\(accountId\)/, 'the primary wrapper must exist');
  assert.match(code, /function requestKeeperCdp\(accountId\)/, 'the CDP re-auth wrapper must exist');
  assert.match(code, /requestKeeperSignIn\(accountId, UI_KEEPER_CDP_MODE\)/,
    'the CDP wrapper must pass the CDP mode, not a literal');
});

test('R33: the backend keeps `seed` whitelisted so the UI cannot be rejected with 400', async () => {
  const keeper = await fsp.readFile(path.join(repoRoot, 'src/keeper/server.mjs'), 'utf8');
  // The keeper whitelists by explicit `!==` comparisons (do not coerce), so assert the shape that
  // actually exists: every non-whitelisted value is rejected, and 'seed' is one of the allowed ones.
  assert.match(keeper, /rawMode !== 'login'/, "'login' must stay whitelisted");
  assert.match(keeper, /rawMode !== 'seed'/, "'seed' must be whitelisted (a 400 here is the same bug)");
  assert.match(keeper, /mode must be 'refresh', 'login', 'seed' or 'cdp-clean'/, 'the error message must name all modes');
  // Review R36: `cdp-clean` stays whitelisted (re-auth of a live profile, non-Google IdPs) but is
  // gated on the profile actually holding a Google session — a guard rail, not a mode ban.
  assert.match(keeper, /if \(mode === 'login' && !config\.allowCdpLogin\)/,
    'the flag-heavy CDP mode still requires the debug opt-in');
  assert.match(keeper, /if \(mode === 'cdp-clean' && !config\.allowCdpFreshLogin\)/,
    'cdp-clean must be gated on a Google session (R36)');
  assert.match(keeper, /KEEPER_CDP_NEEDS_GOOGLE_SESSION/, 'the refusal must have its own code');

  const gateway = await fsp.readFile(path.join(repoRoot, 'src/server.mjs'), 'utf8');
  assert.match(
    gateway,
    /\['login', 'seed', 'cdp-clean'\]\.includes\(rawMode\)/,
    'the gateway must forward every interactive mode instead of collapsing it to refresh',
  );
});

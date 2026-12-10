/**
 * V2 (HANDOFF §25.2, review R40) — the two DevTools console snippets (`scripts/phase0-ws-tap.js`,
 * `scripts/quick-ws-url-tap.js`) carry a verbatim COPY of `MBTC_PATTERN` from
 * `src/quick-wire/quick-live.mjs`, because a snippet pasted into the page context has no module
 * system. A copy without a guard is a future bug, and this repo has already paid for that lesson
 * (§24.10-6: "*a guard is only worth the inputs it was measured on*"). So this file:
 *
 *   1. compares the THREE copies — the canonical one is IMPORTED (so text formatting there cannot
 *      fool the comparison), the two snippets are read as text and must be single-line literals
 *      (a console paste needs that). Change one, this goes red;
 *   2. runs the pattern over every measured token shape, including the two that DID leak and the two
 *      that only ever over-redacted;
 *   3. fails if the old single-shape `mbtc=[^&]+` comes back;
 *   4. keeps neutral text untouched (an `xmbtc=` parameter must not be mangled).
 *
 * ⚠️ [ĐÍNH CHÍNH §25.2 — measured 2026-12-09] The plan said the old `mbtc=[^&]+` leaked "the two
 * shapes fixed in R39" (`mbtc="abc"` in JSON and `mbtc=abc` in prose). **That mechanism does not
 * reproduce** — `[^&]+` is greedy to `&`/EOL, so it swallows the whole token in all four of those
 * shapes. But the plan's CONCLUSION "both snippets leak" was right for a reason nobody named, and the
 * first version of this very test file missed it because it measured `/gi` for both scripts:
 *
 *   | file             | old pattern        | case          | result |
 *   |------------------|--------------------|---------------|--------|
 *   | phase0-ws-tap.js | `/mbtc=[^&]+/g`    | `MBTC=SECRET` | LEAKED |
 *   | quick-ws-url-tap.js | `/mbtc=[^&]+/gi` | `MBTC=SECRET` | ok   |
 *
 * `phase0` had no `i` flag, so an upper-cased parameter name went through untouched. The old pattern's
 * other real flaw is the opposite direction — over-redaction: `{"reason":"mbtc=S"}` lost its closing
 * `"}` and became invalid JSON in a log line. Both are covered by the cases below.
 *
 * LIMIT, stated rather than hidden (same discipline as `r38-keeper-refresh-entrypoints.test.mjs`):
 * this file is text analysis plus a direct regex run; it does not execute the snippets. A one-off
 * `node:vm` harness (fake `window`/`WebSocket`/`copy`/`document`) did execute both snippets — 8/8 —
 * including that the clipboard still receives the REAL url while the logged line is redacted. That
 * harness is not in the repo, so treat snippet *execution* as unguarded and this file as guarding the
 * pattern only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MBTC_PATTERN, redactSecrets } from '../../src/quick-wire/quick-live.mjs';

const SNIPPETS = ['../../scripts/phase0-ws-tap.js', '../../scripts/quick-ws-url-tap.js'];
const canonical = { source: MBTC_PATTERN.source, flags: MBTC_PATTERN.flags };

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const scrub = (text) => text.replace(new RegExp(canonical.source, canonical.flags), 'mbtc=***');

/** Pull the one `const MBTC_PATTERN = /…/flags;` literal out of a file as source + flags. */
function extractPattern(text, label) {
  const hits = text.split(/\r?\n/).filter((line) => line.includes('const MBTC_PATTERN ='));
  assert.equal(hits.length, 1, `${label}: expected exactly 1 MBTC_PATTERN literal, found ${hits.length}`);
  const match = /const MBTC_PATTERN = \/(.*)\/([a-z]+);$/.exec(hits[0].trim());
  // No `/` inside the pattern is what makes this greedy match safe; if the pattern grows a slash,
  // fix the extractor instead of loosening the assertion.
  assert.ok(match, `${label}: MBTC_PATTERN is no longer a single-line regex literal — update this test`);
  return { source: match[1], flags: match[2] };
}

test('V2: both snippets carry the SAME MBTC pattern as the canonical one', () => {
  for (const rel of SNIPPETS) {
    const copy = extractPattern(read(rel), rel);
    assert.equal(copy.flags, canonical.flags, `${rel}: flags drifted from src/quick-wire/quick-live.mjs`);
    assert.equal(
      copy.source,
      canonical.source,
      `${rel}: pattern drifted from src/quick-wire/quick-live.mjs — fix ALL THREE copies`,
    );
  }
  // `g` is required (every token on a line must go), `i` is the flag whose absence leaked `MBTC=`
  // in phase0 (§25.2 correction above), and `m` is inert here but part of the copied contract.
  assert.equal(canonical.flags, 'gim');
});

test('V2: every measured token shape is redacted', () => {
  const SECRET = 'SECRET-TOKEN-1234567890';
  const shapes = [
    [`https://quick.aws.com/x?workingSessionId=sess-1&mbtc=${SECRET}&b=2`, 'query string'],
    [`reason: mbtc=${SECRET}`, 'prose'],
    [`{"reason":"mbtc=${SECRET}"}`, 'JSON quoted'],
    [`mbtc="${SECRET}"`, 'double-quoted'],
    [`mbtc='${SECRET}'`, 'single-quoted'],
    [`reason mbtc="${SECRET}`, 'quote never closed'],
    // The two that the §25.2 plan did not name, both measured: the case leak phase0 really had, and
    // the second-token miss the `(^|[^…])` capture version had (HANDOFF §26.1, V2 review).
    [`https://quick.aws.com/x?MBTC=${SECRET}&b=2`, 'parameter name upper-cased'],
    [`mbtc="${SECRET}"mbtc="${SECRET}"`, 'two quoted tokens glued together'],
  ];

  for (const [input, label] of shapes) {
    const out = scrub(input);
    assert.ok(!out.includes(SECRET), `${label}: token leaked through — ${out}`);
    assert.match(out, /mbtc=\*\*\*/, `${label}: token was not replaced with mbtc=*** — ${out}`);
  }

  // Redaction must not eat the neighbouring query parameters — the tap exists to hand over a usable URL.
  const query = scrub(`https://quick.aws.com/x?workingSessionId=sess-1&mbtc=${SECRET}&b=2`);
  assert.match(query, /workingSessionId=sess-1/);
  assert.match(query, /&b=2$/);
});

test('V2: neutral text survives (no over-redaction on names that only look similar)', () => {
  // `xmbtc` is a different parameter; the lookbehind exists precisely so it is left alone.
  assert.equal(scrub('xmbtc=KEEPME'), 'xmbtc=KEEPME');
  assert.equal(scrub('https://x/y?xmbtc=KEEPME'), 'https://x/y?xmbtc=KEEPME');
  // Usage counters share no shape with a token and must stay readable.
  assert.equal(scrub('total_tokens=70645'), 'total_tokens=70645');
  assert.equal(scrub('prompt_tokens=4'), 'prompt_tokens=4');
});

test('V2: the old single-shape pattern is gone from both snippets', () => {
  for (const rel of SNIPPETS) {
    const text = read(rel);
    // The needle carries the leading `/` on purpose: a regex LITERAL always has one, while both
    // headers mention the old shape in PROSE (the §25.2 correction) and must not trip their own
    // regression guard. Caught by this very test on its first run.
    assert.ok(
      !text.includes('/mbtc=[^&]+'),
      `${rel}: the old 'mbtc=[^&]+' pattern is back — it has no 'i' flag (leaks MBTC=) and over-redacts ('{"reason":"mbtc=S"}' loses its closing quote)`,
    );
    // Declaration alone is not enough: the snippet must actually route through the shared pattern.
    const uses = text.split('MBTC_PATTERN').length - 1;
    assert.ok(uses >= 2, `${rel}: MBTC_PATTERN is declared but never used (${uses - 1} usages)`);
  }
});

test('V2: redaction output is EXACT — no separator eaten, no `$1` residue', () => {
  // The weaker "no token remains" assertion above cannot see two regressions that were actually
  // introduced and caught only by hand during review (R40 mutation checks):
  //   - keeping the lookbehind but putting `$1` back in the replacement injects a literal `$1`
  //     (a group-less replace leaves `$1` untouched) while still removing the token;
  //   - reverting the pattern to the `(^|[^…])` CAPTURE form makes the separator part of the match,
  //     so `&mbtc=…` quietly loses its `&` and the URL stops being usable.
  // Exact strings are the only assertion that sees either of them.
  const SECRET = 'SECRET-TOKEN-1234567890';
  assert.equal(scrub(`reason: mbtc=${SECRET}`), 'reason: mbtc=***');
  assert.equal(scrub(`mbtc="${SECRET}"`), 'mbtc=***');
  assert.equal(scrub(`{"reason":"mbtc=${SECRET}"}`), '{"reason":"mbtc=***"}');
  assert.equal(
    scrub(`https://quick.aws.com/x?a=1&mbtc=${SECRET}&b=2`),
    'https://quick.aws.com/x?a=1&mbtc=***&b=2',
  );
  assert.equal(
    scrub(`mbtc=${SECRET} mbtc=${SECRET}`),
    'mbtc=*** mbtc=***',
    'both tokens on one line must go (the `g` flag), and the space must survive',
  );
});

test('V2: the canonical `redactSecrets` itself yields the exact strings', () => {
  // Why this test exists: everything above builds its own `scrub()` from `MBTC_PATTERN`, so a bug in
  // `redactSecrets`' REPLACEMENT string is invisible to it. Measured during the R40 mutation checks:
  // putting `$1` back into the canonical `.replace()` left every other test green (a group-less
  // `$1` survives as literal text while the token is still removed). This asserts the real function.
  const SECRET = 'SECRET-TOKEN-1234567890';
  assert.equal(redactSecrets(`reason: mbtc=${SECRET}`), 'reason: mbtc=***');
  assert.equal(
    redactSecrets(`https://quick.aws.com/x?a=1&mbtc=${SECRET}&b=2`),
    'https://quick.aws.com/x?a=1&mbtc=***&b=2',
  );
  assert.equal(redactSecrets(`mbtc="${SECRET}"mbtc="${SECRET}"`), 'mbtc=***mbtc=***');
  assert.equal(redactSecrets('no secrets here'), 'no secrets here');
});

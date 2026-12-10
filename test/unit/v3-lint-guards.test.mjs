/**
 * §25.5 (V3) — the lint must catch a DEAD relative import, and must be green on a healthy tree.
 *
 * Background: `scripts/live-acceptance.mjs` imported `./lib/curl-parse.mjs`, which does not exist.
 * `npm test` and `npm run lint` were both green, because `node --check` only parses (it never resolves
 * a specifier). These tests exist so that "green" means "resolved", not "parsed".
 *
 * Two guard rails are checked here:
 *   1. `scripts/check-dead-imports.mjs` finds dead relative imports — and stays quiet on comments;
 *   2. `scripts/check-syntax.mjs` actually checks EVERY file: `node --check a b` exits 0 even when `b`
 *      is broken (Node treats the extra names as script arguments), so the old long one-liner only
 *      ever validated its first file.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { scanDeadImports } from '../../scripts/check-dead-imports.mjs';
import { checkSyntax, CHECKED_FILES } from '../../scripts/check-syntax.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

test('V3: the repo has no dead relative imports', () => {
  assert.deepEqual(scanDeadImports(ROOT), []);
});

test('V3: a dead relative import is reported, a live one is not, and comments are ignored', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-dead-imports-'));
  try {
    await write(path.join(dir, 'scripts', 'lib', 'present.mjs'), 'export const x = 1;\n');
    await write(path.join(dir, 'scripts', 'good.mjs'), [
      "import { x } from './lib/present.mjs';",
      "export * from './lib/present.mjs';",
      "import './lib/present.mjs';",
      "const lazy = () => import('./lib/present.mjs');",
      "import fs from 'node:fs';",          // bare specifier: the loader's job, not ours
      "export default lazy;",
    ].join('\n'));
    // Anything that only LOOKS like an import must not count. Four shapes, all measured to be
    // false-positive traps for a naive regex scan:
    await write(path.join(dir, 'scripts', 'looks-like.mjs'), [
      "/** usage: `import x from './lib/nope.mjs'` */",        // comment
      "// import y from './lib/also-nope.mjs'",                 // line comment
      "console.log(\"pattern is from './lib/log-line.mjs'\");",  // string inside code
      "const o = { from: './lib/object-key.mjs' };",            // object key, no statement
      "o.from('./lib/method-call.mjs');",                       // method call
      "const t = \`import x from './lib/template.mjs'\`;",     // template literal
      "export const ok = true;",
    ].join('\n'));

    // Round 2 (Neon): a regex literal containing a quote — `/['"]/`, which this repo really has
    // (`src/quick-wire/curl-capture.mjs`) — used to open a STRING in the tokenizer and swallow the rest
    // of the file, hiding every import after it. Division must stay division, and a tagged template
    // `from\`./x\`` is not a module load.
    const tricky = path.join(dir, 'scripts', 'tricky.mjs');
    await write(tricky, [
      'const Q = /[\'"]/g;',
      'const D = 10 / 2 / 5;',
      'const t = from`./lib/tagged-template.mjs`;',
      'export default [Q, D, t];',
    ].join('\n'));
    assert.deepEqual(scanDeadImports(dir), [], 'regex/division/tagged template must not confuse the scanner');

    await write(tricky, 'const Q = /[\'"]/g;\nimport { x } from \'./lib/after-regex.mjs\';\nexport default Q;\n');
    assert.deepEqual(scanDeadImports(dir).map((entry) => entry.spec), ['./lib/after-regex.mjs'],
      'an import AFTER a quote-containing regex must still be checked');
    await write(tricky, 'export default 1;\n');

    assert.deepEqual(scanDeadImports(dir), [], 'healthy tree, comments and look-alikes must be clean');

    // Every statement form that can really load a module must be caught — `export * from` was
    // invisible to the first tokenizer version (whitespace tokens), so it is pinned here.
    await write(path.join(dir, 'scripts', 'broken.mjs'), [
      "import { x } from './lib/missing.mjs';",
      "export * from './lib/missing-star.mjs';",
      "export { y } from './lib/missing-re.mjs';",
      "import('./lib/missing-dynamic.mjs');",
      "import './lib/missing-side.mjs';",
      "export default x;",
    ].join('\n'));
    const dead = scanDeadImports(dir);
    assert.deepEqual(
      dead.map((entry) => entry.spec).sort(),
      ['./lib/missing-dynamic.mjs', './lib/missing-re.mjs', './lib/missing-side.mjs',
        './lib/missing-star.mjs', './lib/missing.mjs'],
    );
    assert.equal(dead[0].file, path.join('scripts', 'broken.mjs'));

    // The behaviour that matters: the real CLI exits non-zero, not just the pure function.
    const cli = path.join(ROOT, 'scripts', 'check-dead-imports.mjs');
    const failure = await execFileAsync(process.execPath, [cli, dir]).then(() => null, (err) => err);
    assert.ok(failure, 'the guard must FAIL (non-zero) on a dead import');
    assert.equal(failure.code, 1);
    assert.match(String(failure.stderr), /missing\.mjs does not exist/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('V3: "node --check" with several files only checks the first one — hence the per-file runner', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-syntax-trap-'));
  try {
    const good = path.join(dir, 'good.mjs');
    const bad = path.join(dir, 'bad.mjs');
    await fs.writeFile(good, 'const a = 1;\n');
    await fs.writeFile(bad, 'const = ;\n');

    // The trap, measured: the broken file is silently ignored when it is not first.
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', good, bad], { stdio: 'pipe' }));
    // ...and it IS caught when checked alone, which is what `scripts/check-syntax.mjs` does.
    assert.throws(() => execFileSync(process.execPath, ['--check', bad], { stdio: 'pipe' }));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('V3: every first-party source file is in the syntax-check list', async () => {
  const listed = new Set(CHECKED_FILES);
  const walk = async (dir) => {
    const out = [];
    for (const entry of await fs.readdir(path.join(ROOT, dir), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...await walk(rel));
      else if (/\.(mjs|js)$/.test(entry.name)) out.push(rel);
    }
    return out;
  };
  const missing = [];
  for (const dir of ['scripts', 'src', 'extensions']) {
    for (const rel of await walk(dir)) if (!listed.has(rel)) missing.push(rel);
  }
  assert.deepEqual(missing, [], 'a new source file must be added to CHECKED_FILES, otherwise lint ignores it');
});

test('V3: the repo itself passes the per-file syntax check', async () => {
  assert.deepEqual(await checkSyntax(ROOT), []);
});


test('V3: `npm run lint` actually calls both runners (Neon review R40b)', async () => {
  // The R32 test above only proves the file LIST is complete. If `package.json` stops invoking the
  // runner, a complete list protects nothing — this is the wiring, and it is asserted separately so
  // neither guard can be dropped without a red test.
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
  const lint = String(pkg.scripts?.lint ?? '');
  assert.match(lint, /check-syntax\.mjs/, 'lint must run the per-file syntax checker');
  assert.match(lint, /check-dead-imports\.mjs/, 'lint must run the dead-import checker');
  // The trap the runner exists for must not come back: a bare multi-file `node --check` one-liner.
  assert.doesNotMatch(lint, /node\s+--check\s+\S+\s+\S+/, '`node --check a b` silently checks only `a`');
});

#!/usr/bin/env node
/**
 * §25.5 (V3) — fail the build on a DEAD relative import.
 *
 * Why this exists: `scripts/live-acceptance.mjs` imported `./lib/curl-parse.mjs`, a file that does not
 * exist. `npm run lint` stayed GREEN and so did `npm test`, because `node --check` only parses a file
 * (it never resolves a specifier) and the failing module was never loaded by any test. The command
 * that HANDOFF §24.1 recommends for acceptance died instantly at import time, and nobody could see it.
 *
 * Why not `import.meta.resolve()`: measured — it returns a URL for a path that does not exist, so it
 * misses exactly the bug we need to catch. Why not `await import()`: it resolves correctly, but it
 * RUNS the module (network calls, file writes, `process.exit`) — unusable in a lint step.
 *
 * So: a static scan driven by a tiny TOKENIZER, not by regexes over raw text. Regexes were tried
 * first and are wrong twice over (Neon review R40b):
 *   - a comment that documents the pattern (`from './x.mjs'`) reported the guard itself as dead;
 *   - a log line or fixture string containing `from './x.mjs'` would be reported as a real import.
 * Tokenizing removes both classes instead of patching around them: only a `from` token followed by a
 * STRING token, or `import(` + string, can be an import.
 *
 * Run: `node scripts/check-dead-imports.mjs [root]` (wired into `npm run lint`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Directories worth guarding. `test/` is excluded: the test runner loads every file, so a dead
 *  import there fails loudly on its own instead of silently, and fixtures use deliberate stubs. */
const SCAN_DIRS = ['scripts', 'src', 'extensions', 'bin'];
const SOURCE_EXT = /\.(mjs|js)$/;
/** `bin/quick-gateway` has no extension, so the extension filter would silently skip the CLI entry
 *  point — the one file whose dead import crashes the process at startup. */
const EXTRA_FILES = ['bin/quick-gateway'];

const WORD_CHAR = /[A-Za-z0-9_$]/;
const REGEX_FLAGS = /[a-z]/;
/** After these tokens a `/` starts a REGEX, not a division (`= /x/`, `(/x/)`, `return /x/`). */
const REGEX_AFTER_WORD = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'case', 'do', 'else',
  'yield', 'await', 'throw',
]);
const NO_REGEX_AFTER_PUNCT = new Set([')', ']', '}']);

/**
 * `a / b` is division, `/re/` is a regex. Getting this wrong is not cosmetic: a regex literal that
 * contains a quote — `/['"]/`, which this repo really has (`src/quick-wire/curl-capture.mjs`) — was
 * read as the START OF A STRING, so the tokenizer swallowed the rest of the file and a dead import
 * after it was never checked (measured: such a file reported 0 dead imports instead of 1).
 */
function regexAllowed(previous) {
  if (!previous) return true;
  if (previous.type === 'punct') return !NO_REGEX_AFTER_PUNCT.has(previous.value);
  if (previous.type === 'word') return REGEX_AFTER_WORD.has(previous.value);
  return false; // a string, template or regex before it means division
}

/** Consume a regex literal starting at `i`, returning the index after its flags. */
function skipRegex(text, i) {
  let inClass = false;
  i += 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) {
      i += 1;
      while (i < text.length && REGEX_FLAGS.test(text[i])) i += 1;
      return i;
    } else if (ch === '\n') {
      return i; // an unterminated "regex" is really a division; never eat the rest of the file
    }
    i += 1;
  }
  return i;
}

function listFiles(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, out);
    else if (SOURCE_EXT.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * Split source into `{type:'word'|'string'|'punct', value}` tokens, dropping comments.
 *
 * Deliberately shallow: no `${}` interpolation inside templates (a specifier inside a template is
 * meaningless), and escapes are kept as raw characters because a path never contains one.
 */
function tokenize(text) {
  const tokens = [];
  for (let i = 0; i < text.length;) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === '/' && regexAllowed(tokens[tokens.length - 1])) {
      const end = skipRegex(text, i);
      if (end > i + 1) {
        tokens.push({ type: 'regex', value: '' });
        i = end;
        continue;
      }
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch;
      let value = '';
      i += 1;
      while (i < text.length) {
        const c = text[i];
        if (c === '\\') {
          value += text[i + 1] ?? '';
          i += 2;
          continue;
        }
        if (c === quote) {
          i += 1;
          break;
        }
        value += c;
        i += 1;
      }
      // Templates are NOT import specifiers: `from\`./x\`` is a tagged template call, not a
      // module load (Kept apart so that shape cannot be reported as a dead import).
      tokens.push({ type: quote === '`' ? 'template' : 'string', value });
      continue;
    }
    // Whitespace is not a token: `from` must be followed IMMEDIATELY by its string. Emitting a space
    // token is what made `export * from './x.mjs'` invisible to the first version of this scanner.
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (WORD_CHAR.test(ch)) {
      let word = '';
      while (i < text.length && WORD_CHAR.test(text[i])) {
        word += text[i];
        i += 1;
      }
      tokens.push({ type: 'word', value: word });
      continue;
    }
    tokens.push({ type: 'punct', value: ch });
    i += 1;
  }
  return tokens;
}

/** Every relative specifier an import/export statement could reference. */
function specifiersOf(tokens) {
  const specs = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.type !== 'word') continue;
    const after = tokens[i + 1];
    if (token.value === 'from' && after?.type === 'string') {
      // `import … from '…'` and `export … from '…'` (both end up here).
      specs.push(after.value);
    } else if (token.value === 'import' && after?.value === '(' && tokens[i + 2]?.type === 'string') {
      specs.push(tokens[i + 2].value);
    } else if (token.value === 'import' && after?.type === 'string') {
      // Bare side-effect import: `import './x.mjs'`.
      specs.push(after.value);
    }
  }
  return specs;
}

/**
 * @param {string} root project root
 * @returns {{ file: string, spec: string, resolved: string }[]} one entry per dead specifier
 */
export function scanDeadImports(root = ROOT) {
  const files = [];
  for (const dir of SCAN_DIRS) files.push(...listFiles(path.join(root, dir)));
  for (const rel of EXTRA_FILES) {
    const full = path.join(root, rel);
    if (fs.existsSync(full) && !files.includes(full)) files.push(full);
  }

  const dead = [];
  for (const file of files) {
    for (const spec of specifiersOf(tokenize(fs.readFileSync(file, 'utf8')))) {
      // Bare specifiers (`node:fs`, `#internal/x`, `pi`) are resolved by the loader, not by us; a URL
      // is never a dead-file question. Only relative paths can be checked statically.
      if (!spec.startsWith('.')) continue;
      const resolved = path.resolve(path.dirname(file), spec);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) continue;
      dead.push({ file: path.relative(root, file), spec, resolved: path.relative(root, resolved) });
    }
  }
  return dead;
}

// Only run the CLI when invoked directly, so the test can import the pure function.
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  // Optional root argument: the regression test points the real CLI at a fixture tree and requires
  // exit code 1. Without this, "the guard is red when it should be" could only be checked by hand.
  const root = process.argv[2] ? path.resolve(process.argv[2]) : ROOT;
  const dead = scanDeadImports(root);
  if (dead.length === 0) {
    const scanned = SCAN_DIRS.reduce((sum, dir) => sum + listFiles(path.join(root, dir)).length, 0)
      + EXTRA_FILES.filter((rel) => fs.existsSync(path.join(root, rel))).length;
    console.log(`[dead-imports] OK — ${scanned} files in ${SCAN_DIRS.join('/')} resolve every relative import`);
  } else {
    console.error(`[dead-imports] ${dead.length} dead relative import(s):`);
    for (const entry of dead) {
      console.error(`  ${entry.file}: '${entry.spec}' → ${entry.resolved} does not exist`);
    }
    console.error('[dead-imports] A relative import that does not resolve compiles (node --check) but throws at runtime.');
    process.exitCode = 1;
  }
}

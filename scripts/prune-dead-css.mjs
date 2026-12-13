#!/usr/bin/env node
/**
 * scripts/prune-dead-css.mjs — remove CSS rules whose classes the admin UI never renders.
 *
 * WHY A SCRIPT AND NOT A HAND EDIT: the first attempt at this count ("141 of 258 classes unused")
 * was wrong twice over (HANDOFF §32 plan §6.1): it never looked at index.html and it could not see
 * classes built from templates (`badge ${tone}`). Doing the deletion by hand on top of a wrong count
 * is how you delete a rule that IS used. So this tool decides per SELECTOR, against every place a
 * class name can appear, and it prints what it would remove before touching the file.
 *
 * A selector is dead when every class it mentions is absent from src/admin-v2/app.js and
 * src/admin-v2/index.html. A rule dies when all of its selectors are dead. `@media`/`@supports`
 * bodies are processed recursively; anything the parser does not understand is left byte-for-byte.
 *
 *   node scripts/prune-dead-css.mjs            # report only
 *   node scripts/prune-dead-css.mjs --write    # rewrite styles.css
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(import.meta.dirname, '..');
const CSS = path.join(ROOT, 'src/admin-v2/styles.css');
const SOURCES = [path.join(ROOT, 'src/admin-v2/app.js'), path.join(ROOT, 'src/admin-v2/index.html')];
const WRITE = new Set(process.argv.slice(2)).has('--write');

/** Every class name that can possibly appear in the rendered DOM. */
async function usedClasses() {
  const used = new Set();
  const scss = (await Promise.all(SOURCES.map((p) => fs.readFile(p, 'utf8')))).join('\n');
  // 1a. Plain strings: `class: 'a b c'` / `class="a b"`.
  for (const m of scss.matchAll(/class(?:Name)?\s*[:=]\s*(['"])([^'"]*)\1/g)) {
    for (const cls of m[2].split(/\s+/)) if (cls) used.add(cls);
  }
  // 1b. Template literals. A single quote inside `${…}` used to abort the whole match, which
  //     silently marked used classes (`topbar-shortcut`) as dead — the exact failure mode this tool
  //     exists to avoid. Scan to the closing backtick, then take the literal tokens plus any quoted
  //     token inside the interpolations (`'danger'`, `'is-active'`, …).
  for (const m of scss.matchAll(/class(?:Name)?\s*[:=]\s*`([^`]*)`/g)) {
    const body = m[1];
    for (const cls of body.replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)) if (cls) used.add(cls);
    for (const q of body.matchAll(/(['"])([^'"]+)\1/g)) {
      for (const cls of q[2].split(/\s+/)) if (cls) used.add(cls);
    }
  }
  // 2. `classList.add/remove/toggle/contains('x')`.
  for (const m of scss.matchAll(/classList\s*\.\s*\w+\s*\(\s*(['"`])([^'"`]+)\1/g)) used.add(m[2]);
  // 3. Any selector-ish string literal in JS (querySelector('.x'), closest('.x'), etc.).
  for (const m of scss.matchAll(/querySelector(?:All)?\s*\(\s*(['"`])([^'"`]+)\1/g)) {
    for (const cls of m[2].matchAll(/\.([\w-]+)/g)) used.add(cls[1]);
  }
  return used;
}

/** Split a CSS body into nodes: {kind:'rule'|'at'|'text', selector, body, raw}. */
function parse(css) {
  const nodes = [];
  let i = 0;
  let textStart = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open === -1) break;
    // Selector = everything from the end of the previous node to this brace.
    const selector = css.slice(textStart, open);
    // Find the matching close brace.
    let depth = 0;
    let j = open;
    for (; j < css.length; j++) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') { depth--; if (depth === 0) break; }
    }
    if (depth !== 0) { // unbalanced: bail out, keep the rest verbatim
      nodes.push({ kind: 'text', raw: css.slice(textStart) });
      return nodes;
    }
    const body = css.slice(open + 1, j);
    const isAt = /^\s*@/.test(selector);
    nodes.push({ kind: isAt ? 'at' : 'rule', selector, body, raw: css.slice(textStart, j + 1) });
    i = j + 1;
    textStart = i;
  }
  if (textStart < css.length) nodes.push({ kind: 'text', raw: css.slice(textStart) });
  return nodes;
}

/** A selector is dead when it mentions at least one class and none of them is used. */
function selectorIsDead(selector, used) {
  const classes = [...selector.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]);
  if (!classes.length) return false; // element/attribute-only selectors are never pruned
  return classes.every((cls) => !used.has(cls));
}

function isDeadSelector(selector, used) {
  // Comments are carried around with selectors ("/* Bottom Deck */.bottom-deck"): strip them before
  // deciding, or every commented rule looks alive.
  const bare = selector.replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
  if (!bare) return false;
  const classes = [...bare.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]);
  if (!classes.length) return false;              // element/attribute selectors are never pruned
  return classes.every((cls) => !used.has(cls));  // needs ALL classes absent, never just one
}

/**
 * Removes only rules whose EVERY selector is dead, and leaves every surviving rule byte-for-byte
 * untouched. Rewriting selector lists to drop just the dead half would have reformatted 2691 lines of
 * hand-tuned CSS to save a handful of declarations — not a trade this refactor should make.
 */
function prune(css, used, removed) {
  const out = [];
  for (const node of parse(css)) {
    if (node.kind === 'text') { out.push(node.raw); continue; }
    if (node.kind === 'at') {
      if (/^@(media|supports|layer|container)\b/.test(node.selector.trim())) {
        const inner = prune(node.body, used, removed);
        if (inner.trim()) out.push(`${node.selector}{${inner}}`);
        else removed.push(`${node.selector.trim()} (emptied)`);
        continue;
      }
      out.push(node.raw); // @keyframes / @font-face / @charset: never touched
      continue;
    }
    const selectors = node.selector.split(',').map((s) => s.trim()).filter(Boolean);
    if (selectors.length && selectors.every((sel) => isDeadSelector(sel, used))) {
      for (const sel of selectors) removed.push(sel.replace(/\/\*[\s\S]*?\*\//g, '').trim());
      continue; // drop the whole node, trailing comment included
    }
    out.push(node.raw);
  }
  return out.join('');
}

const used = await usedClasses();
const css = await fs.readFile(CSS, 'utf8');
const removed = [];
const next = prune(css, used, removed);

console.log(`classes referenced by the UI : ${used.size}`);
console.log(`selectors removed            : ${removed.length}`);
for (const sel of removed) console.log(`  - ${sel}`);
const before = css.length;
const after = next.length;
console.log(`bytes                        : ${before} -> ${after} (${before - after} removed)`);

if (WRITE) {
  await fs.writeFile(CSS, next, 'utf8');
  console.log('\nwritten.');
} else {
  console.log('\nreport only — pass --write to apply.');
}

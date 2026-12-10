import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SEARCH_ROOTS = () => [
  process.cwd(),
  path.join(os.homedir(), 'Downloads'),
  path.join(os.homedir(), 'Desktop'),
  path.join(os.homedir(), 'Documents'),
  os.homedir(),
];

function listMatches(patterns, exclude = []) {
  const found = [];
  for (const root of SEARCH_ROOTS()) {
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const name = entry.name.toLowerCase();
      if (exclude.some((re) => re.test(name))) continue;
      if (!patterns.some((re) => re.test(name))) continue;
      const full = path.join(root, entry.name);
      if (found.includes(full)) continue;
      found.push(full);
    }
    if (found.length > 0) break; // first root that has anything wins
  }
  return found;
}

/**
 * Resolve an input file without forcing the operator to remember npm's `--` separator.
 * Order: explicit argv → env var → unique auto-discovery → actionable error.
 */
export function resolveInputPath(argv, { patterns, envVar, label, usage, exclude = [], example = 'quick.har', probe = null }) {
  const positional = argv.filter((a) => !a.startsWith('--'));

  if (positional.length > 0) {
    const candidate = path.resolve(positional[0]);
    if (!fs.existsSync(candidate)) {
      throw new Error(`${label} not found: ${candidate}`);
    }
    return candidate;
  }

  if (envVar && process.env[envVar]) {
    const candidate = path.resolve(process.env[envVar]);
    if (!fs.existsSync(candidate)) throw new Error(`${envVar} points at a missing file: ${candidate}`);
    return candidate;
  }

  // Patterns are ordered by preference: a unique match of the first pattern wins.
  for (const pattern of patterns) {
    const matches = listMatches([pattern], exclude);
    if (matches.length === 1) {
      console.log(`(no argument given — using ${matches[0]})`);
      return matches[0];
    }
  }

  if (probe) {
    const byContent = listMatches([/\.json$/], []).filter((file) => {
      try {
        return probe(file);
      } catch {
        return false;
      }
    });
    if (byContent.length === 1) {
      console.log(`(no filename match — using ${byContent[0]} because its content matches)`);
      return byContent[0];
    }
  }

  const matches = listMatches(patterns, exclude);
  if (matches.length > 1) {
    throw new Error(
      `${matches.length} candidate files found; pass one explicitly:\n${matches
        .map((m) => `  npm run ${usage} -- "${m}"`)
        .join('\n')}`
    );
  }

  const nearby = [];
  for (const root of SEARCH_ROOTS()) {
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isFile() || !/\.json$/i.test(entry.name)) continue;
        const stat = fs.statSync(path.join(root, entry.name));
        nearby.push(`${(stat.size / 1024).toFixed(0)} KB  ${path.join(root, entry.name)}`);
      }
    } catch {
      /* unreadable root */
    }
    if (nearby.length >= 8) break;
  }

  throw new Error(
    `No ${label} found.\n\n` +
      `Options:\n` +
      `  1) Pass the path (note the \`--\` before it — npm needs it to forward arguments):\n` +
      `       npm run ${usage} -- "${path.join(os.homedir(), 'Downloads', example)}"\n` +
      `  2) Paste the JSON straight from the clipboard (no file needed):\n` +
      `       npm run ${usage} -- --clipboard\n` +
      `  3) Pipe it in, or paste then press Ctrl+Z and Enter:\n` +
      `       npm run ${usage} -- --stdin\n` +
      (nearby.length ? `\nJSON files that do exist:\n  ${nearby.join('\n  ')}\n` : '\nNo JSON files in the searched folders.\n') +
      `\nSearched: ${SEARCH_ROOTS().join(', ')}`
  );
}

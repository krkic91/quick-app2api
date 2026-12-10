/**
 * Zero-dependency JSON path resolver used by the protocol profile.
 *
 * Grammar:  a.b  ·  a[0].b  ·  a.b[2][1]  ·  a["weird key"]
 * Missing members resolve to `undefined` (never throw) so framing checks stay simple;
 * callers decide whether a missing value is fatal (ids) or skippable (deltas).
 */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function resolvePath(root, path) {
  if (path === undefined || path === null || path === '') return root;
  if (typeof path !== 'string') return undefined;

  const tokens = tokenize(path);
  if (!tokens) return undefined;

  let current = root;
  for (const token of tokens) {
    if (current === null || current === undefined) return undefined;
    if (typeof token === 'number') {
      if (!Array.isArray(current)) return undefined;
      current = current[token];
      continue;
    }
    if (FORBIDDEN_KEYS.has(token)) return undefined;
    if (typeof current !== 'object') return undefined;
    // Own properties only: never walk the prototype chain of an upstream payload.
    if (!Object.hasOwn(current, token)) return undefined;
    current = current[token];
  }
  return current;
}

function tokenize(path) {
  const tokens = [];
  let i = 0;
  while (i < path.length) {
    const ch = path[i];
    if (ch === '.') { i += 1; continue; }
    if (ch === '[') {
      const close = path.indexOf(']', i);
      if (close === -1) return null;
      const inner = path.slice(i + 1, close).trim();
      if (inner === '') return null;
      if ((inner.startsWith('"') && inner.endsWith('"')) || (inner.startsWith("'") && inner.endsWith("'"))) {
        tokens.push(inner.slice(1, -1));
      } else {
        const index = Number(inner);
        if (!Number.isInteger(index) || index < 0) return null;
        tokens.push(index);
      }
      i = close + 1;
      continue;
    }
    let end = i;
    while (end < path.length && path[end] !== '.' && path[end] !== '[') end += 1;
    const key = path.slice(i, end).trim();
    if (key === '') return null;
    tokens.push(key);
    i = end;
  }
  return tokens.length > 0 ? tokens : null;
}

/** True when the value is a usable leaf (not undefined/null/NaN). */
export function hasValue(value) {
  return value !== undefined && value !== null && !(typeof value === 'number' && Number.isNaN(value));
}

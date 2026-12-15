/**
 * Repo-local `.env` loader shared by the gateway, the keeper and the start-all supervisor.
 *
 * Before 2026-12-15 only `src/server.mjs` read `.env`, so `QUICK_KEEPER_MAX_LAUNCHES` written in
 * `.env` silently never reached the keeper (HANDOFF B). One loader = one rule: an existing
 * `process.env` entry always wins, so a shell override still beats the file.
 */
import fs from 'node:fs';
import path from 'node:path';

export function loadLocalEnvFile(cwd = process.cwd(), { env = process.env } = {}) {
  const envPath = path.join(cwd, '.env');
  let stat;
  try {
    stat = fs.lstatSync(envPath);
  } catch {
    return;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (env[key] !== undefined) continue;
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
}

#!/usr/bin/env node
/**
 * `npm run keeper:init` — generate the shared Bearer token used by the gateway ↔ keeper channel.
 *
 * The token lives in the private state directory (0600), never in state.json and never in the
 * Chrome profile. Rotating it only requires re-running with `--force` and restarting both sides.
 */
import { defaultDataDir, keeperTokenPath, readKeeperToken, writeKeeperToken } from '../src/keeper/config.mjs';

const force = process.argv.includes('--force');
const dataDir = defaultDataDir();
const existing = readKeeperToken({ env: process.env, dataDir });

if (existing.token && !force) {
  console.log('[keeper:init] A keeper token already exists — reusing it.');
  console.log(`             source: ${existing.source === 'env' ? 'QUICK_KEEPER_TOKEN' : keeperTokenPath(dataDir)}`);
  console.log('             rotate with: npm run keeper:init -- --force');
} else {
  const { file } = await writeKeeperToken({ dataDir });
  console.log('[keeper:init] Shared keeper token written.');
  console.log(`             file: ${file} (0600)`);
}

console.log('');
console.log('Next steps:');
console.log('  1) gateway:  npm start                       (reads the same token file)');
console.log('  2) keeper:   npm run keeper:armed');
console.log('  3) Admin → Settings → Browser session automation → mode "reactive"');
console.log('');
console.log('The keeper only speaks to 127.0.0.1, needs `QUICK_KEEPER_ARMED=1` to start a browser, and');
console.log('refuses to run against your daily Chrome profile (set QUICK_KEEPER_PROFILE to a dedicated dir).');

#!/usr/bin/env node
/**
 * §25.5 (V3, defect found while wiring it) — syntax-check EVERY file, not just the first one.
 *
 * Measured: `node --check a.mjs b.mjs` exits 0 even when `b.mjs` is a syntax error, because Node takes
 * the first positional as the entry point and passes the rest to it as `process.argv`. The old
 * `npm run lint` was therefore a long list of filenames that only ever checked `bin/quick-gateway`;
 * "lint OK" said nothing about the other 74 files. Proved with:
 *
 *     node --check ok.mjs bad.mjs   → exit 0
 *
 * So this runner spawns one `node --check` per file and reports every failure. Static file list (not
 * a glob) on purpose: adding a new file must be a deliberate edit, and a typo in a path here would
 * otherwise silently check nothing — the same class of "green because it looked at nothing" bug.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const CHECKED_FILES = [
  'bin/quick-gateway',
  'src/server.mjs',
  'src/admin-v2/app.js',
  'src/quick-provider.mjs',
  'src/prompt-tool-schema.mjs',
  'src/responses-tool-namespaces.mjs',
  'src/tool-protocol.mjs',
  'src/image-input.mjs',
  'src/image-url.mjs',
  'src/http/openai-mapper.mjs',
  'src/quick-wire/json-path.mjs',
  'src/quick-wire/protocol-profile.mjs',
  'src/quick-wire/live-wire.mjs',
  'src/quick-wire/session-capture.mjs',
  'src/quick-wire/session-status.mjs',
  'src/env-loader.mjs',
  'src/quick-wire/cbor.mjs',
  'src/quick-wire/eventstream.mjs',
  'src/quick-wire/ws-client.mjs',
  'src/quick-wire/quick-live.mjs',
  'src/quick-wire/ws-endpoint.mjs',
  'src/quick-wire/curl-capture.mjs',
  'src/quick-wire/transport-registry.mjs',
  'src/quick-wire/auth-flow.mjs',
  'src/quick-wire/wire-codec.mjs',
  'src/quick-wire/conversation-api.mjs',
  'src/quick-wire/synthetic-adapter.mjs',
  'src/quick-wire/oauth-loopback.mjs',
  'src/gateway/state.mjs',
  'src/gateway/accounts.mjs',
  'src/gateway/pool.mjs',
  'src/gateway/outbound-proxy.mjs',
  'src/gateway/model-telemetry.mjs',
  'src/gateway/request-resumption.mjs',
  'src/gateway/quota-refresh-jobs.mjs',
  'src/gateway/request-journal.mjs',
  'src/gateway/ttl-journal.mjs',
  'src/gateway/security.mjs',
  'src/gateway/structured-output.mjs',
  'src/gateway/image-upload.mjs',
  'src/gateway/mcp-core.mjs',
  'src/gateway/keeper-client.mjs',
  'src/keeper/cdp.mjs',
  'src/keeper/chrome.mjs',
  'src/keeper/harvest.mjs',
  'src/keeper/state.mjs',
  'src/keeper/config.mjs',
  'src/keeper/server.mjs',
  'src/keeper/google-session.mjs',
  'extensions/pi/index.js',
  'extensions/opencode/index.js',
  'extensions/openclaw/index.js',
  'extensions/mcp/server.js',
  'extensions/cli/cli.js',
  'scripts/har-sanitize.mjs',
  'scripts/phase0-classify.mjs',
  'scripts/phase0-emit-profile.mjs',
  'scripts/phase0-ws.mjs',
  'scripts/phase0-input.mjs',
  'scripts/phase0-ws-tap.js',
  'scripts/quick-ws-url-tap.js',
  'scripts/live-acceptance.mjs',
  'scripts/live-bind.mjs',
  'scripts/live-import.mjs',
  // §34.15: the dual-mode login CLI. It writes the vault when the gateway is down, which makes it a
  // first-party source file by any measure — and the V3 test fails if a new script is not listed here.
  'scripts/login.mjs',
  'scripts/lib/cdp-cookies.mjs',
  'scripts/mbtc-from-cdp.mjs',
  'scripts/mbtc-scan.mjs',
  'scripts/ws-handshake-audit.mjs',
  'scripts/keeper.mjs',
  'scripts/keeper-armed.mjs',
  'scripts/keeper-init.mjs',
  'scripts/start-all.mjs',
  // HANDOFF §32: the DOM smoke harness and the dead-CSS pruner are first-party source files too —
  // a new file left out of this list is a file `npm run lint` silently ignores (the V3 test asserts it).
  'scripts/ui-smoke.mjs',
  'scripts/prune-dead-css.mjs',
  'scripts/mcp-smoke.mjs',
  'scripts/check-extensions.mjs',
  'scripts/check-dead-imports.mjs',
  'scripts/check-syntax.mjs',
  'scripts/offline-contract-network-guard.mjs',
  // §33: shared test helpers are CODE every fixture depends on, and `test/` is otherwise invisible to
  // `npm run lint` (the completeness test only walks scripts/src/extensions). A broken helper would
  // fail 10 files at once with a message that points at the fixture, not at the helper.
  'test/helpers/loopback.mjs',
];

/** @returns {Promise<{ file: string, message: string }[]>} */
export async function checkSyntax(root = ROOT, { concurrency = 8 } = {}) {
  const failures = [];
  // Sequential would be ~9s (75 spawns); a small worker pool keeps `npm run lint` usable in a loop.
  let cursor = 0;
  const worker = async () => {
    while (cursor < CHECKED_FILES.length) {
      const rel = CHECKED_FILES[cursor];
      cursor += 1;
      try {
        await execFileAsync(process.execPath, ['--check', path.join(root, rel)]);
      } catch (err) {
        const message = String(err.stderr ?? err.message ?? '').trim().split('\n').slice(0, 4).join('\n');
        failures.push({ file: rel, message });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, CHECKED_FILES.length) }, worker));
  return failures.sort((a, b) => a.file.localeCompare(b.file));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const failures = await checkSyntax(ROOT);
  if (failures.length === 0) {
    console.log(`[syntax] OK — ${CHECKED_FILES.length} files parsed individually (node --check takes ONE file)`);
  } else {
    console.error(`[syntax] ${failures.length}/${CHECKED_FILES.length} file(s) failed:`);
    for (const failure of failures) console.error(`  ${failure.file}\n${failure.message}`);
    process.exitCode = 1;
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../scripts/mbtc-scan.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function run(args) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
    return { code: 0, stdout };
  } catch (err) {
    return { code: err.status ?? 1, stdout: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

function withHar(name, payload) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mbtc-scan-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof payload === 'string' ? payload : JSON.stringify(payload));
  return { file, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const WS_ENTRY = {
  request: {
    method: 'GET',
    url: 'https://quick.aws.com/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream?wsproxy-protocol=rpc-v2-cbor&workingSessionId=sess-1&mbtc=WS-TOKEN-VALUE',
  },
  response: { status: 101, content: { mimeType: 'x-unknown' } },
};

test('mbtc-scan: an HTTP response carrying the token is reported as a mint candidate', () => {
  const { file, cleanup } = withHar('quick.har', {
    log: {
      entries: [
        WS_ENTRY,
        {
          request: { method: 'POST', url: 'https://quick.aws.com/qbsproxy/quicksight/chat/session' },
          response: {
            status: 200,
            content: { mimeType: 'application/json', text: '{"session":{"mbtc":"MINTED-TOKEN-VALUE","workingSessionId":"sess-1"}}' },
          },
        },
      ],
    },
  });
  try {
    const { code, stdout } = run([file]);
    assert.equal(code, 0, 'exit 0 = token can be minted');
    assert.match(stdout, /CÓ THỂ tự mint token/);
    assert.match(stdout, /qbsproxy\/quicksight\/chat\/session/);
    assert.ok(!stdout.includes('MINTED-TOKEN-VALUE'), 'the token value must never be printed');
    assert.ok(!stdout.includes('WS-TOKEN-VALUE'), 'the ws token must never be printed');
    assert.ok(!stdout.includes('SECRETCOOKIE'));
    assert.match(stdout, /mbtc=\*\*\*/);
  } finally {
    cleanup();
  }
});

test('mbtc-scan: token only in the WebSocket URL means no mint endpoint (exit 2)', () => {
  const { file, cleanup } = withHar('ws-only.har', { log: { entries: [WS_ENTRY] } });
  try {
    const { code, stdout } = run([file]);
    assert.equal(code, 2);
    assert.match(stdout, /không có endpoint cấp token/);
    assert.match(stdout, /npm run live:mbtc/);
  } finally {
    cleanup();
  }
});

test('mbtc-scan: base64 response bodies are decoded before searching', () => {
  const body = Buffer.from('{"token":"mbtc=INBODY-TOKEN-VALUE-LONG"}', 'utf8').toString('base64');
  const { file, cleanup } = withHar('b64.har', {
    log: {
      entries: [
        {
          request: { method: 'GET', url: 'https://quick.aws.com/api/session' },
          response: { status: 200, content: { mimeType: 'application/json', encoding: 'base64', text: body } },
        },
      ],
    },
  });
  try {
    const { code, stdout } = run([file]);
    assert.equal(code, 0);
    assert.match(stdout, /base64/);
    assert.ok(!stdout.includes('INBODY-TOKEN-VALUE-LONG'));
  } finally {
    cleanup();
  }
});

test('mbtc-scan: a non-HAR file fails loudly with exit 1', () => {
  const { file, cleanup } = withHar('bad.json', { nope: true });
  try {
    const { code, stdout } = run([file]);
    assert.equal(code, 1);
    assert.match(stdout, /thiếu log.entries/);
  } finally {
    cleanup();
  }
});

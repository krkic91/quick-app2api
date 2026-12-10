import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCurl, readCurlFile, normalizeWsUrl, MAX_CURL_BYTES } from '../../src/quick-wire/curl-capture.mjs';

const WS_PATH = 'wss://quick.aws.com/sn/account/42/wsproxy/service/x/operation/ChatBidirectionalStream';

test('curl-parse: Chrome "Copy as cURL (bash)" for a WS upgrade', () => {
  const text = `curl 'https://quick.aws.com/sn/account/42/wsproxy/service/x/operation/ChatBidirectionalStream?wsproxy-protocol=rpc-v2-cbor&workingSessionId=S1&mbtc=FRESH%2BTOKEN%3D' \\
  -H 'accept-encoding: gzip, deflate, br, zstd' \\
  -H 'cookie: sessionid=COOKIEVAL; other=1' \\
  -H 'origin: https://quick.aws.com' \\
  -H 'sec-websocket-protocol: rpc-v2-cbor' \\
  -H 'x-amzn-csrf-token: CSRFVAL' \\
  -H 'x-amzn-target: com.amazon.quick.space.sessions#UserMessage' \\
  -H 'x-amzn-web-client-version: 2.4.1' \\
  --compressed`;

  const parsed = parseCurl(text);
  assert.equal(parsed.url.startsWith('wss://'), true, 'https:// is normalised to wss://');
  assert.ok(parsed.url.includes('mbtc=FRESH%2BTOKEN%3D'), 'the short-lived token survives untouched');
  assert.ok(parsed.url.includes('workingSessionId=S1'));
  assert.equal(parsed.headers.cookie, 'sessionid=COOKIEVAL; other=1');
  assert.equal(parsed.headers['x-amzn-csrf-token'], 'CSRFVAL');
  assert.equal(parsed.headers['x-amzn-target'], 'com.amazon.quick.space.sessions#UserMessage');
  assert.equal(parsed.headers['x-amzn-web-client-version'], '2.4.1');
  assert.deepEqual(parsed.warnings, []);
});

test('curl-parse: double quotes and --header (Edge/Safari shapes)', () => {
  const text = `curl "${WS_PATH}?workingSessionId=S&mbtc=T" --header "cookie: a=1; b=2" --header "x-amzn-csrf-token: C"`;
  const parsed = parseCurl(text);
  assert.equal(parsed.url, `${WS_PATH}?workingSessionId=S&mbtc=T`);
  assert.equal(parsed.headers.cookie, 'a=1; b=2');
  assert.equal(parsed.headers['x-amzn-csrf-token'], 'C');
});

test('curl-parse: -b/--cookie shorthand is picked up (Neon review R4)', () => {
  assert.equal(parseCurl(`curl '${WS_PATH}?a=1' -b 'cookie: sid=VALUE'`).headers.cookie, 'sid=VALUE');
  assert.equal(parseCurl(`curl '${WS_PATH}?a=1' --cookie "sid=VALUE2"`).headers.cookie, 'sid=VALUE2');
  const parsed = parseCurl(`curl '${WS_PATH}?a=1' -b 'sid=VALUE3'`);
  assert.equal(parsed.headers.cookie, 'sid=VALUE3');
  assert.ok(parsed.warnings.some((w) => w.includes('-b/--cookie')));
});

test('curl-parse: missing pieces are reported, never guessed', () => {
  const none = parseCurl('curl -H "accept: */*" https://example.com/');
  assert.ok(none.url === null || none.url.startsWith('wss://'));
  const noCookie = parseCurl(`curl '${WS_PATH}?a=1'`);
  assert.equal(noCookie.headers.cookie, undefined, 'a missing cookie must stay missing');
  assert.ok(noCookie.warnings.some((w) => w.includes('no cookie')));
  assert.equal(normalizeWsUrl('http://127.0.0.1:9/x'), 'ws://127.0.0.1:9/x');
  assert.equal(normalizeWsUrl(null), null);
});

test('curl-parse: readCurlFile refuses directories and oversized files (R4)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'curl-parse-'));
  try {
    const file = path.join(dir, 'ok.txt');
    fs.writeFileSync(file, `curl '${WS_PATH}?a=1'`);
    assert.ok(readCurlFile(fs, file).includes('ChatBidirectionalStream'));

    assert.throws(() => readCurlFile(fs, dir), (err) => err.code === 'CURL_FILE_INVALID');

    const big = path.join(dir, 'big.txt');
    fs.writeFileSync(big, 'x'.repeat(MAX_CURL_BYTES + 1));
    assert.throws(() => readCurlFile(fs, big), (err) => err.code === 'CURL_FILE_TOO_LARGE');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

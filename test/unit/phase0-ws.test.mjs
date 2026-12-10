import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeFrames } from '../../scripts/phase0-ws.mjs';
import { encodeCbor as encodeCborTop } from '../../src/quick-wire/cbor.mjs';

const enc = (v) => {
  if (typeof v === 'number') return v < 24 ? Buffer.from([v]) : Buffer.from([0x18, v]);
  if (typeof v === 'string') {
    const b = Buffer.from(v, 'utf8');
    return b.length < 24 ? Buffer.concat([Buffer.from([0x60 | b.length]), b]) : Buffer.concat([Buffer.from([0x78, b.length]), b]);
  }
  if (Array.isArray(v)) return Buffer.concat([Buffer.from([0x80 | v.length]), ...v.map(enc)]);
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    return Buffer.concat([Buffer.from([0xa0 | keys.length]), ...keys.flatMap((k) => [enc(k), enc(v[k])])]);
  }
  return Buffer.from([0xf6]);
};

const PAYLOAD = enc({ 1: 7, 2: 'hi', 3: { 1: 'Hel', 2: 'lo' } });

function framesWith(buffer) {
  const b64 = buffer.toString('base64');
  return [
    { t: 0, dir: 'attach', url: 'wss://x/ChatBidirectionalStream?mbtc=[redacted]' },
    { t: 5, dir: 'out', binary: true, b64 },
    { t: 9, dir: 'in', binary: true, b64 },
    { t: 12, dir: 'in', binary: true, b64 },
  ];
}

test('phase0-ws: detects the binary envelope instead of returning a bogus CBOR integer', () => {
  const cases = [
    ['raw cbor', PAYLOAD, 'raw-cbor'],
    ['u32 big-endian length prefix', Buffer.concat([Buffer.from([0, 0, 0, PAYLOAD.length]), PAYLOAD]), 'skip4'],
    ['1-byte type + u32 length', Buffer.concat([Buffer.from([0x01, 0, 0, 0, PAYLOAD.length]), PAYLOAD]), 'skip5'],
  ];

  for (const [name, buffer, expected] of cases) {
    const artifact = sanitizeFrames(framesWith(buffer));
    const decoded = artifact.events.filter((e) => e.decoded).map((e) => e.decoded);
    assert.ok(decoded.length >= 3, `${name}: frames should decode`);
    for (const frame of decoded) {
      assert.equal(frame.kind, 'cbor', `${name}: should decode as CBOR`);
      assert.equal(frame.envelope, expected, `${name}: envelope ${frame.envelope}`);
      assert.equal(frame.offset, expected === 'raw-cbor' ? 0 : Number(expected.replace('skip', '')), `${name}: offset`);
      assert.deepEqual(frame.shape, { 1: 7, 2: 'hi', 3: { 1: 'Hel', 2: 'lo' } }, `${name}: shape`);
      assert.ok(frame.hexPrefix.length > 0, `${name}: hex prefix is always reported`);
    }
  }
});

test('phase0-ws: undecodable binary keeps raw hex so the envelope can be diagnosed by hand', () => {
  const artifact = sanitizeFrames([
    { t: 0, dir: 'attach', url: 'wss://x/y' },
    { t: 5, dir: 'in', binary: true, b64: Buffer.from([0xff, 0xfe, 0xfd, 0xfc, 0xfb]).toString('base64') },
  ]);
  const frame = artifact.events[1].decoded;
  assert.equal(frame.kind, 'unknown');
  assert.equal(frame.hexPrefix, 'fffefdfcfb');
  assert.ok(Array.isArray(frame.attempts));
});

test('phase0-ws: secrets inside decoded CBOR are redacted, structure preserved', () => {
  const artifact = sanitizeFrames(framesWith(enc({ text: 'hello', accessToken: 'SECRET-VALUE', nested: { cookie: 'SECRET-COOKIE' } })));
  const serialized = JSON.stringify(artifact);
  assert.ok(!serialized.includes('SECRET-VALUE'));
  assert.ok(!serialized.includes('SECRET-COOKIE'));
  const shape = artifact.events[1].decoded.shape;
  assert.equal(shape.text, 'hello');
  assert.equal(shape.accessToken, '[redacted]');
  assert.equal(shape.nested.cookie, '[redacted]');
});

test('phase0-ws: long lowercase prose is NOT redacted (over-redaction guard)', () => {
  const prose = 'thisisaverylonglowercaseidentifierwithoutanydigitsoruppercaseletters';
  const frame = encodeCborTop({ 2: prose }).toString('base64');
  const artifact = sanitizeFrames([
    { t: 0, dir: 'attach', url: 'wss://x/y' },
    { t: 5, dir: 'in', binary: true, b64: frame },
    { t: 6, dir: 'in', binary: true, b64: frame },
    { t: 7, dir: 'in', binary: true, b64: frame },
  ]);
  assert.equal(artifact.events[1].decoded.shape['2'], prose, 'plain lowercase text survives');
});

test('phase0-ws: AWS EventStream frames are decoded and value-level secrets redacted', async () => {
  const { encodeEventStreamMessage } = await import('../../src/quick-wire/eventstream.mjs');
  const { encodeCbor } = await import('../../src/quick-wire/cbor.mjs');

  const outFrame = encodeEventStreamMessage(
    { ':message-type': 'event', ':event-type': 'ChatRequest', ':content-type': 'application/cbor' },
    encodeCbor({ 1: { 1: 'conv-1' }, 2: 'hi', 3: { 1: 'arn:aws:quicksight:us-east-1:123456789012:agent/SYSTEM' } })
  );
  const inFrame = encodeEventStreamMessage(
    { ':message-type': 'event', ':event-type': 'ChatResponse', ':content-type': 'application/cbor' },
    encodeCbor({ 4: { 1: 'Hel' }, 9: 'Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zBc7dEf0g' })
  );

  const artifact = sanitizeFrames([
    { t: 0, dir: 'attach', url: 'wss://x/y' },
    { t: 5, dir: 'out', binary: true, b64: outFrame.toString('base64') },
    { t: 9, dir: 'in', binary: true, b64: inFrame.toString('base64') },
    { t: 12, dir: 'in', binary: true, b64: inFrame.toString('base64') },
  ]);

  assert.equal(artifact.summary.kinds.includes('eventstream'), true);

  const decodedOut = artifact.events[1].decoded;
  assert.equal(decodedOut.kind, 'eventstream');
  assert.equal(decodedOut.eventHeaders[':event-type'], 'ChatRequest');
  assert.equal(decodedOut.shape['2'], 'hi', 'plain text survives');
  assert.equal(decodedOut.shape['3']['1'], '[redacted]', 'ARN is redacted even though the CBOR key is numeric');

  const decodedIn = artifact.events[2].decoded;
  assert.equal(decodedIn.shape['4']['1'], 'Hel', 'delta text survives');
  assert.equal(decodedIn.shape['9'], '[redacted]', 'long opaque token is redacted');

  const serialized = JSON.stringify(artifact);
  assert.ok(!serialized.includes('arn:aws:quicksight'), 'no ARN leaks');
  assert.ok(!serialized.includes('Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zBc7dEf0g'), 'no long token leaks');
  assert.ok(!serialized.includes('AKIA'), 'no AWS key id leaks');
});

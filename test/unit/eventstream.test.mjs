import test from 'node:test';
import assert from 'node:assert/strict';
import {
  crc32,
  isEventStreamMessage,
  decodeEventStreamMessage,
  encodeEventStreamMessage,
  createEventStreamSplitter,
} from '../../src/quick-wire/eventstream.mjs';
import { encodeCbor, decodeCbor, tryDecodeCbor, countTextLeaves, collectPaths } from '../../src/quick-wire/cbor.mjs';

test('cbor: encode/decode round-trips maps, arrays, ints, floats, strings, bytes, bools, null', () => {
  const value = {
    1: 7,
    text: 'hello',
    nested: { a: [1, 2, 3], b: true, c: false, d: null },
    negative: -42,
    float: 1.5,
    bytes: Buffer.from([1, 2, 3]),
  };
  const encoded = encodeCbor(value);
  const { value: back, offset } = decodeCbor(encoded);
  assert.equal(offset, encoded.length);
  assert.equal(back.text, 'hello');
  assert.deepEqual(back.nested.a, [1, 2, 3]);
  assert.equal(back.nested.b, true);
  assert.equal(back.negative, -42);
  assert.equal(back.float, 1.5);
  assert.ok(Buffer.isBuffer(back.bytes));
});

test('cbor: strict decode rejects trailing bytes and non-structural roots', () => {
  const good = encodeCbor({ a: 1 });
  assert.equal(tryDecodeCbor(good).ok, true);
  assert.equal(tryDecodeCbor(Buffer.concat([good, Buffer.from([0x00])])).ok, false, 'trailing byte rejected');
  assert.equal(tryDecodeCbor(encodeCbor(7)).ok, false, 'scalar root rejected');
  assert.equal(tryDecodeCbor(Buffer.from([0xff])).ok, false);
});

test('eventstream: CRC32 matches the reference vector', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('eventstream: encode → decode round-trip preserves headers and CBOR payload', () => {
  const payload = encodeCbor({ 2: 'hi', 4: { 1: 'Hel', 2: 'lo' } });
  const message = encodeEventStreamMessage(
    { ':message-type': 'event', ':event-type': 'ChatResponse', ':content-type': 'application/cbor' },
    payload
  );

  assert.equal(message.readUInt32BE(0), message.length, 'declared length equals buffer length');
  assert.ok(isEventStreamMessage(message), 'both CRCs validate');

  const { headers, payload: out } = decodeEventStreamMessage(message);
  assert.equal(headers[':message-type'], 'event');
  assert.equal(headers[':event-type'], 'ChatResponse');
  assert.equal(headers[':content-type'], 'application/cbor');

  const inner = tryDecodeCbor(out);
  assert.equal(inner.ok, true);
  assert.deepEqual(inner.value, { 2: 'hi', 4: { 1: 'Hel', 2: 'lo' } });
  assert.equal(countTextLeaves(inner.value), 3);
  assert.ok(collectPaths(inner.value).has('4.1'));
});

test('eventstream: corrupted CRCs and truncated frames are rejected, never half-parsed', () => {
  const message = encodeEventStreamMessage({ ':event-type': 'x' }, encodeCbor({ a: 'b' }));

  const badPrelude = Buffer.from(message);
  badPrelude[8] ^= 0xff;
  assert.equal(isEventStreamMessage(badPrelude), false);
  assert.throws(() => decodeEventStreamMessage(badPrelude), (err) => err.code === 'EVENTSTREAM_PRELUDE_CRC');

  const badMessage = Buffer.from(message);
  badMessage[badMessage.length - 1] ^= 0xff;
  assert.throws(() => decodeEventStreamMessage(badMessage), (err) => err.code === 'EVENTSTREAM_MESSAGE_CRC');

  const truncated = message.subarray(0, message.length - 2);
  assert.throws(() => decodeEventStreamMessage(truncated), (err) => err.code === 'EVENTSTREAM_LENGTH_MISMATCH');
});

test('eventstream: splitter reassembles messages across arbitrary chunk boundaries', () => {
  const a = encodeEventStreamMessage({ ':event-type': 'A' }, encodeCbor({ t: 'one' }));
  const b = encodeEventStreamMessage({ ':event-type': 'B' }, encodeCbor({ t: 'two' }));
  const stream = Buffer.concat([a, b]);

  const splitter = createEventStreamSplitter();
  const messages = [];
  for (let i = 0; i < stream.length; i += 5) {
    messages.push(...splitter.push(stream.subarray(i, Math.min(i + 5, stream.length))));
  }
  assert.equal(messages.length, 2);
  assert.equal(messages[0].headers[':event-type'], 'A');
  assert.equal(messages[1].headers[':event-type'], 'B');
  assert.equal(splitter.pending, 0);
});

test('eventstream: splitter refuses an impossible declared length instead of buffering forever', () => {
  const junk = Buffer.alloc(16);
  junk.writeUInt32BE(0xffffffff, 0);
  const splitter = createEventStreamSplitter({ maxMessageBytes: 1024 });
  assert.throws(() => splitter.push(junk), (err) => err.code === 'EVENTSTREAM_TOO_LARGE');
});

test('eventstream: rejects empty header names and truncated typed header values', async () => {
  const { EventStreamError } = await import('../../src/quick-wire/eventstream.mjs');
  // hand-build a message with a zero-length header name
  const payload = Buffer.alloc(0);
  const entry = Buffer.from([0x00, 0x07, 0x00, 0x00]); // nameLen=0, type=string, valueLen=0
  const total = 12 + entry.length + payload.length + 4;
  const prelude = Buffer.alloc(12);
  prelude.writeUInt32BE(total, 0);
  prelude.writeUInt32BE(entry.length, 4);
  prelude.writeUInt32BE(crc32(prelude.subarray(0, 8)), 8);
  const body = Buffer.concat([prelude, entry, payload]);
  const trailer = Buffer.alloc(4);
  trailer.writeUInt32BE(crc32(body), 0);
  const message = Buffer.concat([body, trailer]);

  assert.throws(
    () => decodeEventStreamMessage(message),
    (err) => err instanceof EventStreamError && err.code === 'EVENTSTREAM_EMPTY_HEADER_NAME'
  );

  // int32 header with only 2 bytes of value
  const shortEntry = Buffer.concat([Buffer.from([0x01, 0x78, 0x04, 0x00, 0x02]), Buffer.from([0x00, 0x01])]);
  const total2 = 12 + shortEntry.length + 4;
  const p2 = Buffer.alloc(12);
  p2.writeUInt32BE(total2, 0);
  p2.writeUInt32BE(shortEntry.length, 4);
  p2.writeUInt32BE(crc32(p2.subarray(0, 8)), 8);
  const b2 = Buffer.concat([p2, shortEntry]);
  const t2 = Buffer.alloc(4);
  t2.writeUInt32BE(crc32(b2), 0);
  assert.throws(
    () => decodeEventStreamMessage(Buffer.concat([b2, t2])),
    (err) => err.code === 'EVENTSTREAM_HEADER_VALUE_TRUNCATED'
  );
});

test('eventstream: splitter ignores empty chunks and joins without O(n^2) buffering', () => {
  const message = encodeEventStreamMessage({ ':event-type': 'X' }, encodeCbor({ a: 1 }));
  const splitter = createEventStreamSplitter();
  assert.deepEqual(splitter.push(Buffer.alloc(0)), []);
  assert.equal(splitter.pending, 0);
  const out = [];
  for (const byte of message) out.push(...splitter.push(Buffer.from([byte])));
  assert.equal(out.length, 1);
  assert.equal(out[0].headers[':event-type'], 'X');
});

test('cbor: forbidden keys cannot poison the prototype', () => {
  const text = (s) => {
    const b = Buffer.from(s, 'utf8');
    return Buffer.concat([Buffer.from([0x60 | b.length]), b]);
  };
  const malicious = Buffer.concat([
    Buffer.from([0xa3]),
    text('__proto__'), Buffer.from([0xa1]), text('x'), Buffer.from([0x01]),
    text('constructor'), Buffer.from([0x01]),
    text('safe'), Buffer.from([0x02]),
  ]);
  const { value } = decodeCbor(malicious);
  assert.equal(value.safe, 2);
  assert.equal(Object.prototype.x, undefined, 'prototype untouched');
  assert.equal(Object.getPrototypeOf(value), Object.prototype, 'plain object prototype preserved');
});

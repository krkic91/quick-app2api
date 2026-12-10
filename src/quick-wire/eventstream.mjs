/**
 * AWS EventStream binary framing (the format used by Kinesis, Transcribe, Bedrock and —
 * per the captured frames — AWS Quick's `wsproxy` chat stream).
 *
 * Wire layout of one message:
 *
 *   [0..4)   total length   uint32 BE (includes the 4-byte CRC at the end)
 *   [4..8)   headers length uint32 BE
 *   [8..12)  prelude CRC    uint32 BE over bytes [0..8)
 *   [12..)   headers        (headers length bytes)
 *   ...      payload        (total length - headers length - 16 bytes)
 *   [end-4)  message CRC    uint32 BE over bytes [0..end-4)
 *
 * Header entries are: 1-byte name length, name, 1-byte value type, 2-byte value length, value.
 * Value types: 0=true, 1=false, 2=byte, 3=short, 4=integer, 5=long, 6=byte array,
 * 7=string, 8=timestamp(ms), 9=uuid.
 *
 * Everything is bounds-checked and CRC-verified: a frame that fails validation is rejected
 * rather than partially parsed, so a wrong envelope can never desync the stream.
 */

export class EventStreamError extends Error {
  constructor(message, code = 'EVENTSTREAM_INVALID') {
    super(message);
    this.name = 'EventStreamError';
    this.code = code;
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const PRELUDE_BYTES = 12;
const TRAILER_BYTES = 4;
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;

/** Cheap structural probe: does this buffer look like one complete EventStream message? */
export function isEventStreamMessage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < PRELUDE_BYTES + TRAILER_BYTES) return false;
  const total = buf.readUInt32BE(0);
  if (total !== buf.length) return false;
  if (total > MAX_MESSAGE_BYTES) return false;
  const headersLength = buf.readUInt32BE(4);
  if (headersLength + PRELUDE_BYTES + TRAILER_BYTES > total) return false;
  if (crc32(buf.subarray(0, 8)) !== buf.readUInt32BE(8)) return false;
  return crc32(buf.subarray(0, total - TRAILER_BYTES)) === buf.readUInt32BE(total - TRAILER_BYTES);
}

function readHeaders(buf, offset, end) {
  const headers = {};
  while (offset < end) {
    if (offset + 1 > end) throw new EventStreamError('header name length truncated');
    const nameLength = buf[offset];
    offset += 1;
    if (nameLength === 0) throw new EventStreamError('header name must not be empty', 'EVENTSTREAM_EMPTY_HEADER_NAME');
    if (offset + nameLength > end) throw new EventStreamError('header name truncated');
    const name = buf.subarray(offset, offset + nameLength).toString('utf8');
    offset += nameLength;

    if (offset + 1 > end) throw new EventStreamError('header value type truncated');
    const type = buf[offset];
    offset += 1;
    if (offset + 2 > end) throw new EventStreamError('header value length truncated');
    const valueLength = buf.readUInt16BE(offset);
    offset += 2;
    if (offset + valueLength > end) throw new EventStreamError('header value truncated');
    const raw = buf.subarray(offset, offset + valueLength);
    offset += valueLength;

    const need = { 2: 1, 3: 2, 4: 4, 5: 8, 8: 8, 9: 16 }[type] ?? 0;
    if (need > 0 && raw.length < need) {
      throw new EventStreamError(`header "${name}" declares type ${type} but has ${raw.length} byte(s)`, 'EVENTSTREAM_HEADER_VALUE_TRUNCATED');
    }

    switch (type) {
      case 0: headers[name] = true; break;
      case 1: headers[name] = false; break;
      case 2: headers[name] = raw.readInt8(0); break;
      case 3: headers[name] = raw.readInt16BE(0); break;
      case 4: headers[name] = raw.readInt32BE(0); break;
      case 5: headers[name] = Number(raw.readBigInt64BE(0)); break;
      case 6: headers[name] = { bytes: raw.length, hex: raw.subarray(0, 24).toString('hex') }; break;
      case 7: headers[name] = raw.toString('utf8'); break;
      case 8: headers[name] = new Date(Number(raw.readBigInt64BE(0))).toISOString(); break;
      case 9: {
        const hex = raw.toString('hex');
        headers[name] = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        break;
      }
      default: headers[name] = { type, bytes: raw.length }; break;
    }
  }
  return headers;
}

/**
 * Decode one complete EventStream message.
 * @returns {{ headers: Record<string, any>, payload: Buffer, totalLength: number }}
 */
export function decodeEventStreamMessage(buf, { verify = true } = {}) {
  if (!Buffer.isBuffer(buf)) throw new EventStreamError('message must be a Buffer');
  if (buf.length < PRELUDE_BYTES + TRAILER_BYTES) {
    throw new EventStreamError(`message too short (${buf.length} bytes)`);
  }
  const totalLength = buf.readUInt32BE(0);
  const headersLength = buf.readUInt32BE(4);

  if (totalLength !== buf.length) {
    throw new EventStreamError(`declared length ${totalLength} != received ${buf.length}`, 'EVENTSTREAM_LENGTH_MISMATCH');
  }
  if (totalLength > MAX_MESSAGE_BYTES) {
    throw new EventStreamError(`message exceeds ${MAX_MESSAGE_BYTES} bytes`, 'EVENTSTREAM_TOO_LARGE');
  }
  if (PRELUDE_BYTES + headersLength + TRAILER_BYTES > totalLength) {
    throw new EventStreamError('headers length exceeds message length', 'EVENTSTREAM_HEADERS_OVERFLOW');
  }
  if (verify) {
    if (crc32(buf.subarray(0, 8)) !== buf.readUInt32BE(8)) {
      throw new EventStreamError('prelude CRC mismatch', 'EVENTSTREAM_PRELUDE_CRC');
    }
    if (crc32(buf.subarray(0, totalLength - TRAILER_BYTES)) !== buf.readUInt32BE(totalLength - TRAILER_BYTES)) {
      throw new EventStreamError('message CRC mismatch', 'EVENTSTREAM_MESSAGE_CRC');
    }
  }

  const headersEnd = PRELUDE_BYTES + headersLength;
  const headers = readHeaders(buf, PRELUDE_BYTES, headersEnd);
  const payload = buf.subarray(headersEnd, totalLength - TRAILER_BYTES);
  return { headers, payload, totalLength };
}

function encodeHeaderEntry(name, value) {
  const nameBuf = Buffer.from(name, 'utf8');
  let type;
  let valueBuf;
  if (value === true) { type = 0; valueBuf = Buffer.alloc(0); }
  else if (value === false) { type = 1; valueBuf = Buffer.alloc(0); }
  else if (Buffer.isBuffer(value) || value instanceof Uint8Array) { type = 6; valueBuf = Buffer.from(value); }
  else { type = 7; valueBuf = Buffer.from(String(value), 'utf8'); }

  const head = Buffer.alloc(1 + nameBuf.length + 1 + 2);
  head[0] = nameBuf.length;
  nameBuf.copy(head, 1);
  head[1 + nameBuf.length] = type;
  head.writeUInt16BE(valueBuf.length, 2 + nameBuf.length);
  return Buffer.concat([head, valueBuf]);
}

/** Build one EventStream message (used to send the chat request frame). */
export function encodeEventStreamMessage(headers = {}, payload = Buffer.alloc(0)) {
  const headerBufs = Object.entries(headers)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => encodeHeaderEntry(k, v));
  const headersBuf = Buffer.concat(headerBufs);
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const totalLength = PRELUDE_BYTES + headersBuf.length + body.length + TRAILER_BYTES;

  const prelude = Buffer.alloc(PRELUDE_BYTES);
  prelude.writeUInt32BE(totalLength, 0);
  prelude.writeUInt32BE(headersBuf.length, 4);
  prelude.writeUInt32BE(crc32(prelude.subarray(0, 8)), 8);

  const withoutTrailer = Buffer.concat([prelude, headersBuf, body]);
  const trailer = Buffer.alloc(TRAILER_BYTES);
  trailer.writeUInt32BE(crc32(withoutTrailer), 0);
  return Buffer.concat([withoutTrailer, trailer]);
}

/**
 * Incremental splitter for a byte stream: yields complete EventStream messages.
 * Rejects a stream whose declared length is impossible, so desync is detected early.
 */
export function createEventStreamSplitter({ maxMessageBytes = MAX_MESSAGE_BYTES } = {}) {
  // Keep chunks in an array and join once per parse round: repeated Buffer.concat is O(n^2).
  let chunks = [];
  let buffered = 0;
  const take = (n) => {
    const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks.slice());
    const head = all.subarray(0, n);
    const rest = all.subarray(n);
    chunks = rest.length ? [rest] : [];
    buffered = rest.length;
    return head;
  };
  return {
    push(chunk) {
      if (!chunk || chunk.length === 0) return [];
      chunks.push(Buffer.from(chunk));
      buffered += chunk.length;
      const messages = [];
      // Peek the prelude without materialising the whole buffer when it is still incomplete.
      const peek = () => {
        if (chunks.length === 1 && chunks[0].length >= PRELUDE_BYTES) return chunks[0];
        const parts = [];
        let have = 0;
        for (const part of chunks) {
          parts.push(part);
          have += part.length;
          if (have >= PRELUDE_BYTES) break;
        }
        return Buffer.concat(parts);
      };
      while (buffered >= PRELUDE_BYTES) {
        const totalLength = peek().readUInt32BE(0);
        if (totalLength > maxMessageBytes) {
          throw new EventStreamError(`declared message length ${totalLength} exceeds limit`, 'EVENTSTREAM_TOO_LARGE');
        }
        if (totalLength < PRELUDE_BYTES + TRAILER_BYTES) {
          throw new EventStreamError(`declared message length ${totalLength} is impossible`, 'EVENTSTREAM_BAD_PRELUDE');
        }
        if (buffered < totalLength) break;
        messages.push(decodeEventStreamMessage(take(totalLength)));
      }
      return messages;
    },
    get pending() {
      return buffered;
    },
  };
}

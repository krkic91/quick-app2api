/**
 * Minimal CBOR (RFC 8949) encoder + decoder, zero dependencies.
 *
 * Decoding is strict by default: the entire buffer must be consumed and the root must be a
 * map/array/tag, so a wrong envelope offset cannot silently "succeed" with a bogus value.
 */

export class CborError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CborError';
    this.code = 'CBOR_INVALID';
  }
}

const MAX_DEPTH = 24;
const MAX_ITEMS = 100_000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/* ---------------- decode ---------------- */

function readLength(buf, offset, info, allowIndefinite) {
  if (info < 24) return { value: info, offset };
  if (info === 24) return { value: buf[offset], offset: offset + 1 };
  if (info === 25) return { value: buf.readUInt16BE(offset), offset: offset + 2 };
  if (info === 26) return { value: buf.readUInt32BE(offset), offset: offset + 4 };
  if (info === 27) {
    const big = buf.readBigUInt64BE(offset);
    return {
      value: big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big,
      offset: offset + 8,
    };
  }
  if (info === 31 && allowIndefinite) return { value: null, offset };
  throw new CborError(`unsupported CBOR additional info ${info}`);
}

function halfToNumber(bits) {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

export function decodeCbor(buf, offset = 0, depth = 0, budget = { items: 0 }) {
  if (depth > MAX_DEPTH) throw new CborError('CBOR nesting too deep');
  if (offset >= buf.length) throw new CborError('CBOR truncated');

  const initial = buf[offset];
  offset += 1;
  const major = initial >> 5;
  const info = initial & 0x1f;

  switch (major) {
    case 0: {
      const r = readLength(buf, offset, info, false);
      return { value: r.value, offset: r.offset };
    }
    case 1: {
      const r = readLength(buf, offset, info, false);
      const v = typeof r.value === 'bigint' ? -1n - r.value : -1 - r.value;
      return { value: v, offset: r.offset };
    }
    case 2:
    case 3: {
      const r = readLength(buf, offset, info, true);
      offset = r.offset;
      if (r.value === null) {
        const parts = [];
        while (buf[offset] !== 0xff) {
          if (offset >= buf.length) throw new CborError('CBOR indefinite string not terminated');
          const chunk = decodeCbor(buf, offset, depth + 1, budget);
          parts.push(chunk.value);
          offset = chunk.offset;
          if ((budget.items += 1) > MAX_ITEMS) throw new CborError('CBOR too many items');
        }
        offset += 1;
        const joined = parts.map((p) => (Buffer.isBuffer(p) ? p.toString('utf8') : String(p))).join('');
        return { value: major === 2 ? Buffer.from(joined, 'utf8') : joined, offset };
      }
      const end = offset + r.value;
      if (end > buf.length) throw new CborError('CBOR string exceeds buffer');
      const slice = buf.subarray(offset, end);
      return { value: major === 2 ? Buffer.from(slice) : slice.toString('utf8'), offset: end };
    }
    case 4: {
      const r = readLength(buf, offset, info, true);
      offset = r.offset;
      const out = [];
      if (r.value === null) {
        while (buf[offset] !== 0xff) {
          if (offset >= buf.length) throw new CborError('CBOR indefinite array not terminated');
          const item = decodeCbor(buf, offset, depth + 1, budget);
          out.push(item.value);
          offset = item.offset;
          if ((budget.items += 1) > MAX_ITEMS) throw new CborError('CBOR too many items');
        }
        return { value: out, offset: offset + 1 };
      }
      for (let i = 0; i < r.value; i += 1) {
        const item = decodeCbor(buf, offset, depth + 1, budget);
        out.push(item.value);
        offset = item.offset;
        if ((budget.items += 1) > MAX_ITEMS) throw new CborError('CBOR too many items');
      }
      return { value: out, offset };
    }
    case 5: {
      const r = readLength(buf, offset, info, true);
      offset = r.offset;
      const out = {};
      const readPair = () => {
        const key = decodeCbor(buf, offset, depth + 1, budget);
        offset = key.offset;
        const val = decodeCbor(buf, offset, depth + 1, budget);
        offset = val.offset;
        const name = String(key.value);
        // A CBOR map must never be able to poison Object.prototype.
        if (!FORBIDDEN_KEYS.has(name)) out[name] = val.value;
        if ((budget.items += 1) > MAX_ITEMS) throw new CborError('CBOR too many items');
      };
      if (r.value === null) {
        while (buf[offset] !== 0xff) {
          if (offset >= buf.length) throw new CborError('CBOR indefinite map not terminated');
          readPair();
        }
        return { value: out, offset: offset + 1 };
      }
      for (let i = 0; i < r.value; i += 1) readPair();
      return { value: out, offset };
    }
    case 6: {
      const r = readLength(buf, offset, info, false);
      if ((budget.items += 1) > MAX_ITEMS) throw new CborError('CBOR too many items');
      const inner = decodeCbor(buf, r.offset, depth + 1, budget);
      return { value: inner.value, offset: inner.offset };
    }
    case 7: {
      if (info === 20) return { value: false, offset };
      if (info === 21) return { value: true, offset };
      if (info === 22 || info === 23) return { value: null, offset };
      if (info === 25) return { value: halfToNumber(buf.readUInt16BE(offset)), offset: offset + 2 };
      if (info === 26) return { value: buf.readFloatBE(offset), offset: offset + 4 };
      if (info === 27) return { value: buf.readDoubleBE(offset), offset: offset + 8 };
      if (info === 31) throw new CborError('unexpected CBOR break');
      throw new CborError(`unsupported CBOR simple value ${info}`);
    }
    default:
      throw new CborError(`unsupported CBOR major type ${major}`);
  }
}

/**
 * Strict decode: the whole buffer must be consumed and the root must be a structure.
 * Returns `{ ok, value, consumed }` instead of throwing, so callers can score candidates.
 */
export function tryDecodeCbor(buf, offset = 0) {
  try {
    const { value, offset: end } = decodeCbor(buf, offset);
    const structural = value !== null && typeof value === 'object';
    return { ok: structural && end === buf.length, value, consumed: end };
  } catch (err) {
    return { ok: false, error: err.message, consumed: 0 };
  }
}

/* ---------------- encode ---------------- */

function encodeHead(major, length) {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 0x100) return Buffer.from([(major << 5) | 24, length]);
  if (length < 0x10000) {
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(length, 1);
    return b;
  }
  if (length < 0x100000000) {
    const b = Buffer.alloc(5);
    b[0] = (major << 5) | 26;
    b.writeUInt32BE(length, 1);
    return b;
  }
  const b = Buffer.alloc(9);
  b[0] = (major << 5) | 27;
  b.writeBigUInt64BE(BigInt(length), 1);
  return b;
}

export function encodeCbor(value) {
  if (value === null || value === undefined) return Buffer.from([0xf6]);
  if (value === true) return Buffer.from([0xf5]);
  if (value === false) return Buffer.from([0xf4]);
  if (typeof value === 'number') {
    if (Number.isInteger(value)) {
      return value >= 0 ? encodeHead(0, value) : encodeHead(1, -1 - value);
    }
    const b = Buffer.alloc(9);
    b[0] = 0xfb;
    b.writeDoubleBE(value, 1);
    return b;
  }
  if (typeof value === 'bigint') {
    return value >= 0n ? encodeHead(0, value) : encodeHead(1, -1n - value);
  }
  if (typeof value === 'string') {
    const body = Buffer.from(value, 'utf8');
    return Buffer.concat([encodeHead(3, body.length), body]);
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    const body = Buffer.from(value);
    return Buffer.concat([encodeHead(2, body.length), body]);
  }
  if (Array.isArray(value)) {
    return Buffer.concat([encodeHead(4, value.length), ...value.map((item) => encodeCbor(item))]);
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    return Buffer.concat([
      encodeHead(5, entries.length),
      ...entries.flatMap(([k, v]) => [encodeCbor(k), encodeCbor(v)]),
    ]);
  }
  throw new CborError(`cannot CBOR-encode ${typeof value}`);
}

/* ---------------- helpers ---------------- */

export function countTextLeaves(value, depth = 0) {
  if (depth > 12) return 0;
  if (typeof value === 'string') return value.trim() ? 1 : 0;
  if (Array.isArray(value)) return value.reduce((n, v) => n + countTextLeaves(v, depth + 1), 0);
  if (value && typeof value === 'object') {
    return Object.values(value).reduce((n, v) => n + countTextLeaves(v, depth + 1), 0);
  }
  return 0;
}

/** Every distinct key path in a decoded structure — useful to spot the text-carrying field. */
export function collectPaths(value, prefix = '', out = new Map(), depth = 0) {
  if (depth > 10) return out;
  if (Array.isArray(value)) {
    value.slice(0, 5).forEach((item, i) => collectPaths(item, `${prefix}[${i}]`, out, depth + 1));
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'string') out.set(path, (out.get(path) ?? 0) + 1);
      else collectPaths(v, path, out, depth + 1);
    }
  }
  return out;
}

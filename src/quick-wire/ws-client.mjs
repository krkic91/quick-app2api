/**
 * Minimal RFC 6455 WebSocket client over node:http, zero dependencies.
 *
 * Node's global WebSocket cannot send custom headers, and the AWS Quick `wsproxy` endpoint
 * requires a session cookie plus `x-amzn-csrf-token` / `x-amzn-target`, so the handshake is
 * done by hand. Client frames are masked, incoming frames are reassembled across fragments,
 * pings are answered, and every buffer is bounded.
 */
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

export const WS_MAX_FRAME_BYTES = 16 * 1024 * 1024;

export class WebSocketError extends Error {
  constructor(message, code = 'WS_ERROR') {
    super(message);
    this.name = 'WebSocketError';
    this.code = code;
  }
}

function acceptKey(key) {
  return crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
}

function buildFrame({ opcode, payload, mask = true, fin = true }) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload ?? '');
  const length = body.length;
  const headerParts = [];
  headerParts.push(Buffer.from([(fin ? 0x80 : 0x00) | opcode]));

  const maskBit = mask ? 0x80 : 0x00;
  if (length < 126) {
    headerParts.push(Buffer.from([maskBit | length]));
  } else if (length < 0x10000) {
    const b = Buffer.alloc(3);
    b[0] = maskBit | 126;
    b.writeUInt16BE(length, 1);
    headerParts.push(b);
  } else {
    const b = Buffer.alloc(9);
    b[0] = maskBit | 127;
    b.writeBigUInt64BE(BigInt(length), 1);
    headerParts.push(b);
  }

  if (!mask) return Buffer.concat([...headerParts, body]);

  const key = crypto.randomBytes(4);
  const masked = Buffer.alloc(length);
  for (let i = 0; i < length; i += 1) masked[i] = body[i] ^ key[i & 3];
  return Buffer.concat([...headerParts, key, masked]);
}

export class WebSocketClient extends EventEmitter {
  #socket = null;
  #buffer = Buffer.alloc(0);
  #fragments = [];
  #fragmentOpcode = null;
  #closed = false;

  constructor({ maxFrameBytes = WS_MAX_FRAME_BYTES } = {}) {
    super();
    this.maxFrameBytes = maxFrameBytes;
    this.open = false;
  }

  static connect(url, { headers = {}, protocols = [], timeoutMs = 20_000, maxFrameBytes } = {}) {
    const client = new WebSocketClient({ maxFrameBytes });
    try {
      return client.#handshake(url, headers, protocols, timeoutMs);
    } catch (err) {
      // Scheme/policy rejections are synchronous; surface them as a rejected promise.
      return Promise.reject(err);
    }
  }

  #handshake(rawUrl, headers, protocols, timeoutMs) {
    const url = new URL(rawUrl);
    if (url.protocol !== 'wss:' && url.protocol !== 'ws:') {
      throw new WebSocketError(`unsupported scheme ${url.protocol}`, 'WS_BAD_SCHEME');
    }
    if (url.protocol === 'ws:' && !['127.0.0.1', '::1', 'localhost'].includes(url.hostname)) {
      throw new WebSocketError('plain ws:// is only allowed for loopback test servers', 'WS_INSECURE');
    }

    const key = crypto.randomBytes(16).toString('base64');
    const mod = url.protocol === 'wss:' ? https : http;

    return new Promise((resolve, reject) => {
      const req = mod.request({
        host: url.hostname,
        port: url.port || (url.protocol === 'wss:' ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: {
          ...headers,
          connection: 'Upgrade',
          upgrade: 'websocket',
          'sec-websocket-version': '13',
          'sec-websocket-key': key,
          ...(protocols.length ? { 'sec-websocket-protocol': protocols.join(', ') } : {}),
        },
        timeout: timeoutMs,
      });

      req.on('upgrade', (res, socket, head) => {
        if (String(res.headers.upgrade || '').toLowerCase() !== 'websocket') {
          reject(new WebSocketError('server did not upgrade to websocket', 'WS_NO_UPGRADE'));
          socket.destroy();
          return;
        }
        const expected = acceptKey(key);
        if (res.headers['sec-websocket-accept'] !== expected) {
          reject(new WebSocketError('websocket accept key mismatch', 'WS_BAD_ACCEPT'));
          socket.destroy();
          return;
        }
        this.#socket = socket;
        this.open = true;
        socket.on('data', (chunk) => this.#onData(chunk));
        socket.on('close', () => this.#onClose(1006, 'socket closed'));
        socket.on('error', (err) => {
          this.emit('error', new WebSocketError(`socket error: ${err.message}`, 'WS_SOCKET_ERROR'));
          this.#onClose(1006, 'socket error');
        });
        if (head && head.length) this.#onData(head);
        this.protocol = res.headers['sec-websocket-protocol'] ?? null;
        resolve(this);
      });

      req.on('response', (res) => {
        // Carry the status code: a 401/403 here means the session/mbtc token expired, which is a
        // retryable auth failure, not a generic transport error (docs/HANDOFF.md §6.4).
        const rejected = new WebSocketError(`expected 101, got ${res.statusCode}`, 'WS_HANDSHAKE_FAILED');
        rejected.status = res.statusCode;
        // A 302 here means the wsproxy redirected (expired/stale session) — knowing where is the
        // difference between "import a fresh session" and "the URL is wrong".
        rejected.location = typeof res.headers.location === 'string' ? res.headers.location : null;
        reject(rejected);
        res.resume();
      });
      req.on('timeout', () => req.destroy(new WebSocketError('websocket handshake timed out', 'WS_TIMEOUT')));
      req.on('error', (err) => reject(new WebSocketError(`handshake failed: ${err.message}`, 'WS_HANDSHAKE_FAILED')));
      req.end();
    });
  }

  #onClose(code, reason) {
    if (this.#closed) return;
    this.#closed = true;
    this.open = false;
    this.emit('close', { code, reason });
  }

  #onData(chunk) {
    this.#buffer = this.#buffer.length ? Buffer.concat([this.#buffer, chunk]) : chunk;

    while (this.#buffer.length >= 2) {
      const b0 = this.#buffer[0];
      const b1 = this.#buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let length = b1 & 0x7f;
      let offset = 2;

      if (length === 126) {
        if (this.#buffer.length < 4) return;
        length = this.#buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.#buffer.length < 10) return;
        const big = this.#buffer.readBigUInt64BE(2);
        if (big > BigInt(this.maxFrameBytes)) {
          this.emit('error', new WebSocketError(`frame exceeds ${this.maxFrameBytes} bytes`, 'WS_FRAME_TOO_LARGE'));
          this.destroy();
          return;
        }
        length = Number(big);
        offset = 10;
      }
      if (length > this.maxFrameBytes) {
        this.emit('error', new WebSocketError('frame too large', 'WS_FRAME_TOO_LARGE'));
        this.destroy();
        return;
      }

      let maskKey = null;
      if (masked) {
        if (this.#buffer.length < offset + 4) return;
        maskKey = this.#buffer.subarray(offset, offset + 4);
        offset += 4;
      }
      if (this.#buffer.length < offset + length) return;

      let payload = this.#buffer.subarray(offset, offset + length);
      if (maskKey) {
        const out = Buffer.alloc(length);
        for (let i = 0; i < length; i += 1) out[i] = payload[i] ^ maskKey[i & 3];
        payload = out;
      } else {
        payload = Buffer.from(payload);
      }
      this.#buffer = this.#buffer.subarray(offset + length);

      if (opcode === 0x0) {
        this.#fragments.push(payload);
        if (fin) {
          const whole = Buffer.concat(this.#fragments);
          const fragmentOpcode = this.#fragmentOpcode;
          this.#fragments = [];
          this.#fragmentOpcode = null;
          this.#deliver(fragmentOpcode, whole);
        }
        continue;
      }
      if (opcode === 0x8) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        this.#closeFrame(code);
        return;
      }
      if (opcode === 0x9) {
        this.#raw(buildFrame({ opcode: 0xa, payload }));
        continue;
      }
      if (opcode === 0xa) continue;

      if (!fin) {
        this.#fragmentOpcode = opcode;
        this.#fragments = [payload];
        continue;
      }
      this.#deliver(opcode, payload);
    }
  }

  #deliver(opcode, payload) {
    if (opcode === 0x1) this.emit('message', { type: 'text', data: payload.toString('utf8') });
    else if (opcode === 0x2) this.emit('message', { type: 'binary', data: payload });
  }

  #raw(buf) {
    if (!this.#socket || this.#socket.destroyed) return;
    try {
      this.#socket.write(buf);
    } catch (err) {
      this.emit('error', new WebSocketError(`write failed: ${err.message}`, 'WS_WRITE_FAILED'));
    }
  }

  sendText(text) {
    this.#raw(buildFrame({ opcode: 0x1, payload: text }));
  }

  sendBinary(buf) {
    this.#raw(buildFrame({ opcode: 0x2, payload: buf }));
  }

  ping(payload = Buffer.alloc(0)) {
    this.#raw(buildFrame({ opcode: 0x9, payload }));
  }

  #closeFrame(code = 1000) {
    const body = Buffer.alloc(2);
    body.writeUInt16BE(code, 0);
    this.#raw(buildFrame({ opcode: 0x8, payload: body }));
    this.#onClose(code, 'closed by peer');
    this.#socket?.end();
  }

  close(code = 1000) {
    if (this.#closed) return;
    this.#closeFrame(code);
  }

  destroy() {
    this.#closed = true;
    this.open = false;
    try {
      this.#socket?.destroy();
    } catch {
      /* already gone */
    }
  }
}

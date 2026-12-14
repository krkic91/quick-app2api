import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketClient } from '../../src/quick-wire/ws-client.mjs';
import { listenLocal } from '../helpers/loopback.mjs';
import {
  encodeQuickFrame,
  decodeQuickFrame,
  buildUserMessage,
  mapQuickMessage,
  QuickLiveCodec,
  createQuickLiveFetch,
} from '../../src/quick-wire/quick-live.mjs';

/* ---------- helpers: a tiny server-side frame codec (unmasked) for a real socket test ---------- */

function serverFrame(opcode, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload ?? '');
  const len = body.length;
  let header;
  if (len < 126) header = Buffer.from([0x80 | opcode, len]);
  else if (len < 0x10000) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, body]);
}

function parseClientFrames(state, chunk) {
  state.buffer = state.buffer.length ? Buffer.concat([state.buffer, chunk]) : chunk;
  const frames = [];
  while (state.buffer.length >= 2) {
    const b0 = state.buffer[0];
    const b1 = state.buffer[1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let off = 2;
    if (len === 126) {
      if (state.buffer.length < 4) break;
      len = state.buffer.readUInt16BE(2);
      off = 4;
    } else if (len === 127) {
      if (state.buffer.length < 10) break;
      len = Number(state.buffer.readBigUInt64BE(2));
      off = 10;
    }
    const maskLen = masked ? 4 : 0;
    if (state.buffer.length < off + maskLen + len) break;
    const key = masked ? state.buffer.subarray(off, off + 4) : null;
    const payload = state.buffer.subarray(off + maskLen, off + maskLen + len);
    const out = Buffer.alloc(len);
    for (let i = 0; i < len; i += 1) out[i] = key ? payload[i] ^ key[i & 3] : payload[i];
    state.buffer = state.buffer.subarray(off + maskLen + len);
    frames.push({ opcode, payload: out });
  }
  return frames;
}

async function startFakeQuickServer({ reply = ['Hel', 'lo'] } = {}) {
  const received = [];
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    res.writeHead(426).end();
  });

  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const accept = crypto
      .createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        'Sec-WebSocket-Protocol: rpc-v2-cbor',
        '',
        '',
      ].join('\r\n')
    );

    const state = { buffer: Buffer.alloc(0) };

    const sendJson = (eventType, json) => socket.write(serverFrame(0x2, encodeQuickFrame(json, { eventType })));

    socket.on('data', (chunk) => {
      for (const frame of parseClientFrames(state, chunk)) {
        if (frame.opcode !== 0x2) continue;
        for (const decoded of decodeQuickFrame(frame.payload)) {
          received.push(decoded.json);
          if (decoded.json.type === 'user_message') {
            // Simulate the AWS Quick reply sequence.
            sendJson('rawOutputEvent', { type: 'message_start', payload: { role: 'assistant' }, message_id: 'm1', thread_id: 't1', scope: 'chat' });
            for (const piece of reply) {
              sendJson('rawOutputEvent', { type: 'text_delta', payload: { delta: piece }, message_id: 'm1', thread_id: 't1' });
            }
            sendJson('rawOutputEvent', { type: 'task_list_update', payload: { tasks: [] }, thread_id: 't1' });
            sendJson('rawOutputEvent', { type: 'turn_usage', payload: { input_tokens: 5, output_tokens: 2, total_tokens: 7, resolved_model_id: 'quick-standard' }, message_id: 'm1', thread_id: 't1' });
            sendJson('rawOutputEvent', { type: 'text_complete', payload: { text: reply.join('') }, message_id: 'm1', thread_id: 't1' });
          }
        }
      }
    });

    socket.on('error', () => {});
  });

  const { port } = await listenLocal(server); // §33: rendezvous, not just `listening` (§30.8)
  return {
    url: `ws://127.0.0.1:${port}/sn/account/1/wsproxy/service/SpaceNeedleConversationService/operation/ChatBidirectionalStream?wsproxy-protocol=rpc-v2-cbor&mbtc=test`,
    received,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        sockets.clear();
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  };
}

/* ---------- tests ---------- */

test('quick-live: frame codec round-trips the verified wire shape (EventStream + CBOR + JSON)', () => {
  const json = { type: 'text_delta', payload: { delta: 'Hel' }, message_id: 'm1', thread_id: 't1' };
  const frame = encodeQuickFrame(json);

  // outer EventStream prelude must be a real AWS EventStream message
  assert.equal(frame.readUInt32BE(0), frame.length);
  const decoded = decodeQuickFrame(frame);
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0].eventType, 'rawInputEvent');
  assert.equal(decoded[0].headers[':content-type'], 'application/cbor');
  assert.deepEqual(decoded[0].json, json);
});

test('quick-live: user_message carries the verified fields (text, ids, effort)', () => {
  const msg = buildUserMessage({ text: 'hi', threadId: 't9', messageId: 'm9', thinkingEffort: 2 });
  assert.equal(msg.type, 'user_message');
  assert.equal(msg.payload.text, 'hi');
  assert.equal(msg.payload.thread_id, 't9');
  assert.equal(msg.payload.message_id, 'm9');
  assert.equal(msg.payload.thinking_effort, 2);
  assert.equal(msg.payload.send_origin, 'WEB_EXPERIENCE');
  assert.match(msg.payload.traceId, /^[0-9a-f-]{36}$/);
});

test('quick-live: turns map to delta/done/usage and liveness noise is dropped', () => {
  assert.deepEqual(mapQuickMessage({ type: 'keepalive' }), []);
  assert.deepEqual(mapQuickMessage({ type: 'task_list_update', payload: {} }), []);
  assert.deepEqual(mapQuickMessage({ type: 'status', payload: { status: 'pong' } }), []);
  assert.deepEqual(mapQuickMessage({ type: 'federate_auth_status', payload: { user: {} } }), []);

  const delta = mapQuickMessage({ type: 'text_delta', payload: { delta: 'Hel' }, message_id: 'm1' });
  assert.deepEqual(delta, [{ type: 'delta', text: 'Hel', messageId: 'm1', threadId: null, turnMessageId: null }]);

  const complete = mapQuickMessage({ type: 'text_complete', payload: { text: 'Hello' }, message_id: 'm1' });
  assert.equal(complete.at(-1).type, 'done');
  assert.equal(complete[0].text, 'Hello');

  const usage = mapQuickMessage({ type: 'turn_usage', payload: { input_tokens: 5, output_tokens: 2, resolved_model_id: 'quick-standard' } });
  assert.equal(usage[0].type, 'usage');
  assert.equal(usage[0].usage.resolvedModelId, 'quick-standard');

  const err = mapQuickMessage({ type: 'error', payload: { code: 'X', message: 'boom' } });
  assert.equal(err[0].error.code, 'X');
});

test('quick-live: full turn over a real WebSocket against a fake wsproxy', async () => {
  const server = await startFakeQuickServer({ reply: ['Hel', 'lo ', 'world'] });
  try {
    const fetchImpl = createQuickLiveFetch({
      cookie: 'sessionid=test',
      csrfToken: 'csrf-test',
      // The fake wsproxy is a loopback server: plain ws:// must be opted into explicitly.
      allowInsecureLoopback: true,
      wsFactory: (url, opts) => WebSocketClient.connect(url, opts),
    });

    const codec = new QuickLiveCodec();
    const encoded = codec.encodeChatRequest(
      { model: 'quick-standard', messages: [{ role: 'user', content: 'hi' }] },
      { credentials: { wsUrl: server.url } }
    );

    const res = await fetchImpl(server.url, { body: encoded.body });
    assert.equal(res.status, 200);

    const events = [];
    for await (const event of codec.decodeEventStream(res.body)) events.push(event);

    const text = events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
    assert.equal(text, 'Hello world', 'text_complete must not duplicate the streamed deltas');
    assert.ok(events.some((e) => e.type === 'done'), 'text_complete ends the turn');
    const meta = events.find((e) => e.type === 'meta');
    assert.equal(meta.resolvedModel, 'quick-standard', 'model attribution from turn_usage');
    const usage = events.find((e) => e.type === 'usage');
    assert.equal(usage.usage.totalTokens, 7);

    // the request that reached the server must be a well-formed user_message
    const sent = server.received.find((m) => m.type === 'user_message');
    assert.ok(sent, 'server received user_message');
    assert.match(sent.payload.text, /USER: hi/);
    assert.equal(sent.payload.send_origin, 'WEB_EXPERIENCE');
  } finally {
    await server.close();
  }
});

test('quick-live: a socket that closes with no output fails closed', async () => {
  const server = http.createServer((req, res) => res.writeHead(426).end());
  server.on('upgrade', (req, socket) => {
    const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const state = { buffer: Buffer.alloc(0) };
    let answered = false;
    socket.on('data', (chunk) => {
      parseClientFrames(state, chunk);
      if (answered) return;
      answered = true;
      // close immediately without replying, exactly once
      socket.end(serverFrame(0x8, Buffer.from([0x03, 0xe8])));
    });
  });
  const { port } = await listenLocal(server); // §33: rendezvous, not just `listening` (§30.8)

  try {
    const fetchImpl = createQuickLiveFetch({ cookie: 'sessionid=test', allowInsecureLoopback: true });
    // Real wsUrls always carry `mbtc`; it is also what the handshake subprotocol embeds.
    const url = `ws://127.0.0.1:${port}/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream?mbtc=test`;
    const res = await fetchImpl(url, { body: JSON.stringify({ text: 'hi' }) });
    const codec = new QuickLiveCodec();
    const events = [];
    for await (const event of codec.decodeEventStream(res.body)) events.push(event);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'error');
    assert.equal(events[0].error.code, 'EMPTY_UPSTREAM_RESPONSE');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('quick-live: insecure ws:// to a non-loopback host is refused', async () => {
  await assert.rejects(
    () => WebSocketClient.connect('ws://evil.example.com/socket', {}),
    (err) => err.code === 'WS_INSECURE'
  );
});

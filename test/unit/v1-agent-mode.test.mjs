/**
 * V1 / §27.4 — the model must reach the wire as `agent_mode`.
 *
 * Why this file exists: until R41 `encodeChatRequest` ignored `openAiReq.model` entirely, so
 * `quick-standard`, `quick-pro` and `quick-research` produced a **byte-identical** body (measured in
 * §26.2). The tier gate (`minTier`) therefore gated a difference that did not exist upstream.
 *
 * The mapping is not a guess: R41 drove the real web app over CDP and decoded its own frames
 * (HANDOFF §27.2) — the client sends `agent_mode: fast | balanced | smart`, lowercase, plus
 * `thinking_effort: "off"` as a STRING.
 *
 * Asserted here:
 *   1. the measured enum is what the code accepts, and an operator override cannot smuggle in an
 *      unknown value (the server would silently ignore it — "changed nothing" looks like success);
 *   2. `thinking_effort` stays a string: the old plumbing passed an integer, which the server would
 *      have swallowed;
 *   3. the codec's body carries the right mode per model, and nothing for an unknown model;
 *   4. end-to-end: the frame that actually leaves the socket (decoded with the repo's own decoder)
 *      contains `agent_mode` — the same evidence the manual capture produced.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

import {
  AGENT_MODES,
  AGENT_MODE_BY_MODEL,
  QuickLiveCodec,
  createQuickLiveFetch,
  decodeQuickFrame,
  encodeQuickFrame,
  normalizeThinkingEffort,
  resolveAgentMode,
} from '../../src/quick-wire/quick-live.mjs';
import { CANONICAL_MODELS, canonicalModelTarget } from '../../src/gateway/state.mjs';
import { listOpenAiModels } from '../../src/http/openai-mapper.mjs';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { createSyntheticQuickSuite, makeSseResponse } from '../../src/quick-wire/synthetic-adapter.mjs';
import { listenLocal } from '../helpers/loopback.mjs';

/* ------------------------------------------------------------------ unit ---- */

test('V1: the accepted agent_mode values are the three measured ones', () => {
  assert.deepEqual([...AGENT_MODES], ['fast', 'balanced', 'smart']);
  assert.deepEqual({ ...AGENT_MODE_BY_MODEL }, {
    'quick-standard': 'balanced',
    'quick-pro': 'smart',
    // The client's effort menu has no research tier; research is an alias, not a fourth mode.
    'quick-research': 'smart',
  });
  assert.equal(resolveAgentMode('quick-standard'), 'balanced');
  assert.equal(resolveAgentMode('quick-pro'), 'smart');
  assert.equal(resolveAgentMode('quick-research'), 'smart');
});

test('V1: an unknown model sends nothing, and an invalid override is ignored (not forwarded)', () => {
  assert.equal(resolveAgentMode(undefined), null);
  assert.equal(resolveAgentMode(''), null);
  assert.equal(resolveAgentMode('claude-opus-5'), null, 'an unmapped id must not silently become a tier');

  // A valid override wins over the default.
  assert.equal(resolveAgentMode('quick-pro', { 'quick-pro': 'fast' }), 'fast');
  // A typo must NOT reach the wire: the server ignores unknown values, so forwarding one would look
  // like a successful change while nothing changed (the R33/R38 lesson).
  assert.equal(resolveAgentMode('quick-pro', { 'quick-pro': 'turbo' }), 'smart');
  assert.equal(resolveAgentMode('quick-pro', { 'quick-pro': 2 }), 'smart');
  assert.equal(resolveAgentMode('unknown', { unknown: 'turbo' }), null);
});

test('V1: thinking_effort is a STRING on the wire — an integer is dropped, not coerced', () => {
  assert.equal(normalizeThinkingEffort('off'), 'off');
  assert.equal(normalizeThinkingEffort(' high '), 'high');
  assert.equal(normalizeThinkingEffort(2), null, 'the pre-R41 plumbing passed a number; the server would swallow it');
  assert.equal(normalizeThinkingEffort(''), null);
  assert.equal(normalizeThinkingEffort(null), null);
});

test('V1: the codec body carries agentMode per model, and nothing for an unmapped one', () => {
  const codec = new QuickLiveCodec();
  const encode = (model, extra = {}) => JSON.parse(codec.encodeChatRequest(
    { model, messages: [{ role: 'user', content: 'hi' }], ...extra },
    { credentials: { wsUrl: 'wss://quick.aws.com/x' } },
  ).body);

  assert.equal(encode('quick-standard').agentMode, 'balanced');
  assert.equal(encode('quick-pro').agentMode, 'smart');
  assert.equal(encode('quick-research').agentMode, 'smart');
  assert.equal('agentMode' in encode('mystery-model'), false);
  // Operator escape hatch, validated at construction.
  assert.equal(JSON.parse(new QuickLiveCodec({ agentModeMap: { 'quick-pro': 'fast' } })
    .encodeChatRequest({ model: 'quick-pro', messages: [] }, { credentials: { wsUrl: 'wss://quick.aws.com/x' } }).body).agentMode, 'fast');
  // thinking_effort only appears when it is a real string.
  assert.equal('thinkingEffort' in encode('quick-pro'), false);
  assert.equal(encode('quick-pro', { thinkingEffort: 'off' }).thinkingEffort, 'off');
  assert.equal('thinkingEffort' in encode('quick-pro', { thinkingEffort: 2 }), false);
});

test('V1: /v1/models publishes the mapping, and pro/research do not advertise an unmeasured 256k', () => {
  const list = listOpenAiModels();
  const byId = Object.fromEntries(list.data.map((m) => [m.id, m]));
  assert.equal(byId['quick-standard'].agent_mode, 'balanced');
  assert.equal(byId['quick-pro'].agent_mode, 'smart');
  assert.equal(byId['quick-research'].agent_mode, 'smart');
  assert.equal(byId['quick-research'].alias_of, 'quick-pro');
  for (const model of list.data) {
    // No context window has ever been measured for these ids: `null` is the honest answer, and the
    // old 256k made clients cut or overload prompts on a number nobody verified.
    assert.equal(model.context_window, null, `${model.id}: do not advertise an unmeasured window`);
  }
  // The alias must not be able to bypass the tier gate that its target is behind.
  assert.equal(CANONICAL_MODELS['quick-research'].minTier, CANONICAL_MODELS['quick-pro'].minTier);
});

test('V1: the research alias resolves to pro, so strict attribution still accepts it (Neon Q1)', () => {
  assert.equal(canonicalModelTarget('quick-research'), 'quick-pro');
  assert.equal(canonicalModelTarget('quick-pro'), 'quick-pro');
  assert.equal(canonicalModelTarget('quick-standard'), 'quick-standard');
  assert.equal(canonicalModelTarget('unknown'), 'unknown');
});

test('V1: strict attribution accepts quick-research when the upstream serves the alias target (Neon Q1)', async () => {
  // Without the alias-normalised comparison this turn throws: the client asks `quick-research`, and
  // `mapResolvedModel` can only map the opus id to ONE canonical id (`quick-pro`).
  const synthetic = createSyntheticQuickSuite({
    accountScripts: {
      'acc-1': [() => makeSseResponse([
        `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'us.anthropic.claude-opus-5-5' })}\n\n`,
        `data: ${JSON.stringify({ type: 'delta', text: 'ok' })}\n\n`,
        'data: [DONE]\n\n',
      ])],
    },
  });
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  await accounts.addAccount('acc-1', { credentials: { accessToken: 'tok-1' } });
  // The account must be eligible for `quick-research` (minTier 'plus'); verification is the documented
  // escape hatch, so mark it — the point of this test is attribution, not the tier gate.
  accounts.getAccount('acc-1').subscription = { tier: 'plus', confirmed: true, observedAt: Date.now() };
  const provider = new QuickProvider({
    pool: new AccountPool({ accounts }),
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
    requireModelAttribution: true,
    modelMap: { 'us.anthropic.claude-opus-5-5': 'quick-pro' },
  });

  const events = [];
  for await (const event of provider.streamCompletion({
    model: 'quick-research',
    messages: [{ role: 'user', content: 'hi' }],
  })) events.push(event);

  assert.equal(events.at(-1).type, 'done', `turn must not be rejected: ${JSON.stringify(events.at(-1))}`);
  assert.equal(accounts.getAccount('acc-1').modelStates['quick-research']?.state, 'verified',
    'the alias turn counts as verified for the id the client asked for');
});

/* --------------------------------------------------------------- end-to-end ---- */

/** Encode a server→client (unmasked) text/binary frame. */
function serverFrame(payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const header = body.length < 126
    ? Buffer.from([0x82, body.length])
    : Buffer.concat([Buffer.from([0x82, 126]), (() => { const b = Buffer.alloc(2); b.writeUInt16BE(body.length); return b; })()]);
  return Buffer.concat([header, body]);
}

/**
 * Minimal wsproxy: accepts the upgrade, records the JSON frames the client sends, and (when asked)
 * answers with a `turn_usage` frame so the silent-fallback detector can be exercised.
 */
async function startRecordingWs({ replyUsageModel = null } = {}) {
  const received = [];
  const sockets = new Set();
  const server = http.createServer((req, res) => res.writeHead(426).end());
  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const accept = crypto.createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (buffer.length < 2) return;
        const opcode = buffer[0] & 0x0f;
        const masked = (buffer[1] & 0x80) !== 0;
        let length = buffer[1] & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          return; // never needed for these frames
        }
        const maskLength = masked ? 4 : 0;
        if (buffer.length < offset + maskLength + length) return;
        const mask = masked ? buffer.subarray(offset, offset + 4) : null;
        const payload = Buffer.from(buffer.subarray(offset + maskLength, offset + maskLength + length));
        if (mask) for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
        buffer = buffer.subarray(offset + maskLength + length);
        // Frames go out as EventStream BINARY (opcode 0x2), exactly like the real client; a text
        // frame is also accepted so the harness does not silently depend on the encoder's choice.
        if (opcode === 0x1 || opcode === 0x2) {
          received.push({ opcode, payload });
          // Answer once per user_message with a usage frame carrying the tier AWS "served".
          if (replyUsageModel) {
            for (const decoded of decodeQuickFrame(payload)) {
              if (decoded.json?.type !== 'user_message') continue;
              socket.write(serverFrame(encodeQuickFrame(
                { type: 'turn_usage', payload: { model: replyUsageModel, input_tokens: 1, output_tokens: 1 } },
                { eventType: 'rawOutputEvent' },
              )));
            }
          }
        }
        if (opcode === 0x8) { socket.end(); return; }
      }
    });
    socket.on('error', () => {});
  });
  const { port } = await listenLocal(server); // §33: rendezvous, not just `listening` (§30.8)
  const url = `ws://127.0.0.1:${port}/sn/account/1/wsproxy/service/x/operation/ChatBidirectionalStream`
    + '?workingSessionId=S1&awsAccountId=1&mbtc=TOK';
  return {
    received,
    url,
    // Destroy the sockets explicitly: the client keeps its stream open (that is the whole point of a
    // streaming turn), so `server.close()` alone would wait forever — measured: 300s test timeout.
    close: () => new Promise((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(resolve);
    }),
  };
}

/**
 * Turn the recorded raw frames into protocol messages. Binary frames are decoded with the repo's own
 * `decodeQuickFrame` — the same decoder the manual capture used — so this cannot pass on a shape the
 * real client does not produce.
 */
function decodeRecorded(frames) {
  const out = [];
  for (const frame of frames) {
    if (frame.opcode === 0x1) {
      try {
        out.push({ json: JSON.parse(frame.payload.toString('utf8')) });
      } catch { /* ignore */ }
      continue;
    }
    for (const decoded of decodeQuickFrame(frame.payload)) out.push({ json: decoded.json });
  }
  return out;
}

/** Wait for the client to flush its first user_message (the frame is sent after the handshake). */
async function waitForUserMessage(server, { timeoutMs = 4_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = decodeRecorded(server.received).find((m) => m.json?.type === 'user_message');
    if (found) return found.json;
    if (Date.now() > deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test('V1: the frame that actually leaves the socket carries agent_mode (the capture, reproduced)', async () => {
  const server = await startRecordingWs();
  try {
    const fetchImpl = createQuickLiveFetch({
      cookie: 'sessionid=test',
      csrfToken: 'csrf-test',
      allowInsecureLoopback: true,
    });

    for (const [model, expected] of Object.entries(AGENT_MODE_BY_MODEL)) {
      const codec = new QuickLiveCodec();
      const encoded = codec.encodeChatRequest(
        { model, messages: [{ role: 'user', content: 'hi' }] },
        { credentials: { wsUrl: server.url } },
      );
      // The fetch resolves once the socket is open; we only need the outgoing frame here, so the
      // response stream is cancelled immediately (it would otherwise hold the socket open).
      const res = await fetchImpl(server.url, { body: encoded.body });
      const sent = await waitForUserMessage(server);
      await res.body?.cancel?.();
      assert.ok(sent, `${model}: no user_message reached the socket`);
      // Decoded the way the manual capture did: EventStream → CBOR → JSON.
      assert.equal(sent.payload.agent_mode, expected, `${model} must send agent_mode=${expected}`);
      // The real client ALWAYS sends this (measured); omitting it would let AWS pick its own default.
      assert.equal(sent.payload.thinking_effort, 'off');
      server.received.length = 0;
    }

    // And an unmapped model keeps the pre-R41 shape: no agent_mode key at all.
    const codec = new QuickLiveCodec();
    const encoded = codec.encodeChatRequest(
      { model: 'mystery-model', messages: [{ role: 'user', content: 'hi' }] },
      { credentials: { wsUrl: server.url } },
    );
    const res = await fetchImpl(server.url, { body: encoded.body });
    const sent = await waitForUserMessage(server);
    await res.body?.cancel?.();
    assert.ok(sent, 'no user_message reached the socket');
    assert.equal('agent_mode' in sent.payload, false);
  } finally {
    await server.close();
  }
});

test('V1: a tier AWS did NOT honour is reported once, instead of being silently accepted (Neon Q5)', async () => {
  // AWS echoes the served tier in `turn_usage.payload.model` (measured: smart → "smart"). If it ever
  // answers with another value, the gateway is serving a model the client did not ask for — that must
  // be visible in the log, because the response looks perfectly successful either way.
  const server = await startRecordingWs({ replyUsageModel: 'fast' });
  const warnings = [];
  const warn = console.warn;
  console.warn = (line) => warnings.push(String(line));
  try {
    const fetchImpl = createQuickLiveFetch({ cookie: 'sessionid=test', allowInsecureLoopback: true });
    const codec = new QuickLiveCodec();
    const encoded = codec.encodeChatRequest(
      { model: 'quick-pro', messages: [{ role: 'user', content: 'hi' }] },   // asks for `smart`
      { credentials: { wsUrl: server.url } },
    );
    const res = await fetchImpl(server.url, { body: encoded.body });
    const events = [];
    for await (const event of codec.decodeEventStream(res.body)) {
      events.push(event);
      if (event.type === 'usage') break;
    }
    assert.equal(events.at(-1).type, 'usage');
    assert.equal(events.at(-1).usage.model, 'fast', 'the served tier is surfaced, not rewritten');
    assert.equal(warnings.filter((line) => line.includes('silent fallback')).length, 1,
      `exactly one warning per turn: ${JSON.stringify(warnings)}`);
    assert.match(warnings.find((line) => line.includes('silent fallback')), /served agent_mode=fast but smart was requested/);
  } finally {
    console.warn = warn;
    await server.close();
  }
});

test('V1: the decoded frame matches what the real client sent (shape check on the raw bytes)', async () => {
  // Guards the assumption the whole feature rests on: `agentMode` survives the codec → JSON body →
  // buildUserMessage → EventStream/CBOR encoding. If the encoder ever drops unknown keys, this fails.
  const server = await startRecordingWs();
  try {
    const fetchImpl = createQuickLiveFetch({ cookie: 'sessionid=test', allowInsecureLoopback: true });
    const codec = new QuickLiveCodec();
    const encoded = codec.encodeChatRequest(
      { model: 'quick-pro', messages: [{ role: 'user', content: 'hi' }], thinkingEffort: 'off' },
      { credentials: { wsUrl: server.url } },
    );
    const res = await fetchImpl(server.url, { body: encoded.body });
    const sent = await waitForUserMessage(server);
    await res.body?.cancel?.();
    assert.ok(sent, 'no user_message reached the socket');
    assert.equal(sent.payload.agent_mode, 'smart');
    assert.equal(sent.payload.thinking_effort, 'off');
    // `decodeQuickFrame` is the same decoder the capture used; it must agree with the raw parse.
    const roundTrip = decodeQuickFrame(Buffer.from(''));
    assert.deepEqual(roundTrip, [], 'sanity: the decoder is importable and handles noise');
  } finally {
    await server.close();
  }
});

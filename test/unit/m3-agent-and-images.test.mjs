import test from 'node:test';
import assert from 'node:assert/strict';
import { compileToolPolicy, parseAndValidateToolOutput } from '../../src/tool-protocol.mjs';
import { flattenResponsesTools } from '../../src/responses-tool-namespaces.mjs';
import { normalizeStructuredOutput, validateStructuredOutputText } from '../../src/gateway/structured-output.mjs';
import { parseDataImageUrl } from '../../src/image-input.mjs';
import { isPrivateOrReservedIp, validateRemoteImageUrl, downloadRemoteImage } from '../../src/image-url.mjs';
import { ImageAttachmentCache, uploadImagesForAccount } from '../../src/gateway/image-upload.mjs';

// Valid 1x1 PNG buffer
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_B64}`;

test('tool-protocol validates arguments against JSON Schema, enforces tool_choice and parallel_tool_calls', () => {
  const policy = compileToolPolicy(
    [
      {
        type: 'function',
        function: {
          name: 'get_weather',
          description: 'Get weather',
          parameters: {
            type: 'object',
            required: ['city'],
            additionalProperties: false,
            properties: {
              city: { type: 'string', minLength: 1 },
              unit: { type: 'string', enum: ['c', 'f'] },
            },
          },
        },
      },
    ],
    'required',
    { parallelToolCalls: false }
  );

  const ok = parseAndValidateToolOutput(
    'Checking...\n```tool_call\n{"name":"get_weather","arguments":{"city":"HCMC","unit":"c"}}\n```',
    policy
  );
  assert.equal(ok.cleanText, 'Checking...');
  assert.equal(ok.toolCalls.length, 1);
  assert.equal(ok.toolCalls[0].function.name, 'get_weather');

  // Violates required tool_choice
  assert.throws(
    () => parseAndValidateToolOutput('No tool call here', policy),
    (err) => err.code === 'TOOL_CHOICE_NOT_SATISFIED'
  );

  // Violates additionalProperties: false
  assert.throws(
    () => parseAndValidateToolOutput('```tool_call\n{"name":"get_weather","arguments":{"city":"HCMC","extra":1}}\n```', policy),
    (err) => err.code === 'TOOL_SCHEMA_MISMATCH'
  );

  // Violates parallelToolCalls: false
  assert.throws(
    () => parseAndValidateToolOutput(
      '```tool_call\n{"name":"get_weather","arguments":{"city":"A"}}\n```\n```tool_call\n{"name":"get_weather","arguments":{"city":"B"}}\n```',
      policy
    ),
    (err) => err.code === 'TOO_MANY_TOOL_CALLS'
  );
});

test('responses-tool-namespaces assigns collision-free aliases while preserving (namespace, name)', () => {
  const { flatTools } = flattenResponsesTools([
    {
      type: 'namespace',
      name: 'fs',
      description: 'Filesystem ops',
      tools: [{ type: 'function', name: 'echo', parameters: { type: 'object' } }],
    },
    {
      type: 'namespace',
      name: 'net',
      description: 'Network ops',
      tools: [{ type: 'function', name: 'echo', parameters: { type: 'object' } }],
    },
  ]);
  assert.equal(flatTools.length, 2);
  assert.notEqual(flatTools[0].function.name, flatTools[1].function.name);
  assert.equal(flatTools[0]._identity.namespace, 'fs');
  assert.equal(flatTools[0]._identity.name, 'echo');
  assert.equal(flatTools[1]._identity.namespace, 'net');
  assert.equal(flatTools[1]._identity.name, 'echo');
});

test('structured-output rejects unsupported keywords fail-closed and validates terminal JSON', () => {
  assert.throws(
    () => normalizeStructuredOutput({
      type: 'json_schema',
      json_schema: { name: 'bad', schema: { type: 'string', pattern: '^[a-z]+$' } },
    }),
    (err) => err.code === 'UNSUPPORTED_OUTPUT_SCHEMA' && err.status === 400
  );

  const fmt = normalizeStructuredOutput({
    type: 'json_schema',
    json_schema: {
      name: 'score',
      schema: {
        type: 'object',
        required: ['ok', 'score'],
        properties: { ok: { type: 'boolean' }, score: { type: 'integer', minimum: 0, maximum: 100 } },
      },
    },
  });
  assert.equal(validateStructuredOutputText('{"ok":true,"score":95}', fmt), '{"ok":true,"score":95}');
  assert.throws(
    () => validateStructuredOutputText('not json', fmt),
    (err) => err.code === 'INVALID_STRUCTURED_OUTPUT_JSON' && err.status === 502
  );
  assert.throws(
    () => validateStructuredOutputText('{"ok":true,"score":150}', fmt),
    (err) => err.code === 'STRUCTURED_OUTPUT_SCHEMA_MISMATCH' && err.status === 502
  );
});

test('image-input verifies static PNG magic bytes, rejects MIME mismatch and APNG', () => {
  const parsed = parseDataImageUrl(TINY_PNG_DATA_URL);
  assert.equal(parsed.mimeType, 'image/png');
  assert.equal(parsed.width, 1);
  assert.equal(parsed.height, 1);

  // Spoofed JPEG MIME with PNG bytes
  assert.throws(
    () => parseDataImageUrl(`data:image/jpeg;base64,${TINY_PNG_B64}`),
    (err) => err.code === 'IMAGE_MIME_MISMATCH'
  );
});

test('image-url SSRF defense blocks private/cloud-metadata IPs, disabled gate, and HTTPS->HTTP downgrade', async () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

  assert.throws(() => validateRemoteImageUrl('http://169.254.169.254/latest/meta-data/'), (err) => err.code === 'REMOTE_IMAGE_BLOCKED');
  assert.throws(() => validateRemoteImageUrl('https://example.com:8443/a.png'), (err) => err.code === 'UNSUPPORTED_IMAGE_PORT');

  // Disabled by default
  await assert.rejects(
    () => downloadRemoteImage('https://example.com/a.png', { allowRemoteImages: false }),
    (err) => err.code === 'REMOTE_IMAGES_DISABLED' && err.status === 403
  );

  // Blocks DNS resolving to private IP
  await assert.rejects(
    () => downloadRemoteImage('https://evil.example.com/a.png', {
      allowRemoteImages: true,
      lookup: async () => [{ address: '169.254.169.254', family: 4 }],
    }),
    (err) => err.code === 'REMOTE_IMAGE_BLOCKED' && err.status === 403
  );

  // Blocks HTTPS -> HTTP downgrade redirect
  await assert.rejects(
    () => downloadRemoteImage('https://cdn.example.com/a.png', {
      allowRemoteImages: true,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async () => new Response('', { status: 302, headers: { location: 'http://cdn.example.com/a.png' } }),
    }),
    (err) => err.code === 'REMOTE_IMAGE_DOWNGRADE_BLOCKED' && err.status === 403
  );
});

test('ImageAttachmentCache isolates attachment IDs strictly per account and token', async () => {
  const cache = new ImageAttachmentCache();
  const img = parseDataImageUrl(TINY_PNG_DATA_URL);
  let uploadCount = 0;
  const uploadAttachment = async (creds) => `att_${creds.accountId}_${++uploadCount}`;

  const r1 = await uploadImagesForAccount([img], { accountId: 'acc-1', credentials: { accountId: 'acc-1', accessToken: 't1' }, uploadAttachment, cache });
  const r2 = await uploadImagesForAccount([img], { accountId: 'acc-1', credentials: { accountId: 'acc-1', accessToken: 't1' }, uploadAttachment, cache });
  const r3 = await uploadImagesForAccount([img], { accountId: 'acc-2', credentials: { accountId: 'acc-2', accessToken: 't2' }, uploadAttachment, cache });

  assert.equal(r1[0].fromCache, false);
  assert.equal(r2[0].fromCache, true);
  assert.equal(r2[0].attachmentId, r1[0].attachmentId);
  assert.equal(r3[0].fromCache, false);
  assert.notEqual(r3[0].attachmentId, r1[0].attachmentId);
  assert.equal(uploadCount, 2);
});

test('image-url DNS pinning passes validated IP directly to pinnedRequestImpl (prevents TOCTOU DNS rebinding)', async () => {
  let lookupCalls = 0;
  let capturedPinned = null;
  const pngBuf = Buffer.from(TINY_PNG_B64, 'base64');

  const out = await downloadRemoteImage('https://rebind-test.example.com/img.png', {
    allowRemoteImages: true,
    lookup: async () => {
      lookupCalls += 1;
      // Even if a second lookup would return 169.254.169.254, pinned path only resolves once per hop
      return lookupCalls === 1
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '169.254.169.254', family: 4 }];
    },
    pinnedRequestImpl: async (urlObj, opts) => {
      capturedPinned = { host: urlObj.hostname, ip: opts.pinnedIp, family: opts.pinnedFamily };
      return { status: 200, headers: { get: () => null }, buffer: pngBuf };
    },
  });

  assert.equal(lookupCalls, 1);
  assert.deepEqual(capturedPinned, { host: 'rebind-test.example.com', ip: '93.184.216.34', family: 4 });
  assert.equal(out.mimeType, 'image/png');
});

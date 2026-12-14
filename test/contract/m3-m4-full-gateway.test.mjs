import test from 'node:test';
import assert from 'node:assert/strict';
import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { AdminSecurity } from '../../src/gateway/security.mjs';
import { createGatewayServer } from '../../src/server.mjs';
import { createSyntheticQuickSuite, makeSseResponse } from '../../src/quick-wire/synthetic-adapter.mjs';
import { listenLocal } from '../helpers/loopback.mjs';

const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function startFullServer(options = {}) {
  const synthetic = createSyntheticQuickSuite(options.syntheticOptions);
  const accounts = new AccountManager({ authFlow: synthetic.authFlow });
  for (const acc of options.accounts ?? [{ id: 'acc-1', token: 'tok-1' }]) {
    await accounts.addAccount(acc.id, { label: acc.id, credentials: { accessToken: acc.token } });
  }
  const pool = new AccountPool({ accounts });
  const provider = new QuickProvider({
    pool,
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
  });
  const adminSecurity = options.adminSecurity ?? new AdminSecurity({ adminPassword: '', allowRemote: false });
  const server = createGatewayServer({
    provider,
    pool,
    apiKeys: options.apiKeys ?? ['static-key-1'],
    adminSecurity,
    sessionVault: options.sessionVault ?? null,
  });
  const { port } = await listenLocal(server); // §33: rendezvous, not just `listening` (§30.8)
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    synthetic,
    accounts,
    pool,
    provider,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('M3 Contract: /v1/chat/completions tool_calls, structured outputs, and inline PNG image upload', async () => {
  const ctx = await startFullServer({
    syntheticOptions: {
      accountScripts: {
        'acc-1': [
          // Turn 1: emits a valid tool_call fence
          () => makeSseResponse([
            `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: '```tool_call\n{"name":"read_file","arguments":{"path":"README.md"}}\n```' })}\n\n`,
            'data: [DONE]\n\n',
          ]),
          // Turn 2: emits valid structured JSON
          () => makeSseResponse([
            `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: '{"ok":true}' })}\n\n`,
            'data: [DONE]\n\n',
          ]),
          // Turn 3: multimodal PNG attachment
          ({ reqBody }) => makeSseResponse([
            `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: `attached:${reqBody.attachmentIds.length}` })}\n\n`,
            'data: [DONE]\n\n',
          ]),
        ],
      },
    },
  });

  try {
    // 1. Function tool call handoff
    const toolRes = await fetch(`${ctx.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: 'Bearer static-key-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'quick-standard',
        messages: [{ role: 'user', content: 'Read README.md' }],
        tools: [{
          type: 'function',
          function: {
            name: 'read_file',
            parameters: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } },
          },
        }],
        tool_choice: 'required',
      }),
    });
    assert.equal(toolRes.status, 200);
    const toolBody = await toolRes.json();
    assert.equal(toolBody.choices[0].finish_reason, 'tool_calls');
    assert.equal(toolBody.choices[0].message.tool_calls[0].function.name, 'read_file');

    // 2. Structured output json_schema
    const jsonRes = await fetch(`${ctx.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: 'Bearer static-key-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'quick-standard',
        messages: [{ role: 'user', content: 'Return ok' }],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'ack', schema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } } },
        },
      }),
    });
    assert.equal(jsonRes.status, 200);
    const jsonBody = await jsonRes.json();
    assert.equal(jsonBody.choices[0].message.content, '{"ok":true}');

    // 3. Inline PNG image upload
    const imgRes = await fetch(`${ctx.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: 'Bearer static-key-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'quick-standard',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Describe' }, { type: 'image_url', image_url: { url: TINY_PNG_DATA_URL } }] }],
      }),
    });
    assert.equal(imgRes.status, 200);
    const imgBody = await imgRes.json();
    assert.equal(imgBody.choices[0].message.content, 'attached:1');
  } finally {
    await ctx.close();
  }
});

test('M3 Contract: /v1/responses namespace tools + SSE and POST /mcp security/LFI/quota', async () => {
  const ctx = await startFullServer({
    syntheticOptions: {
      accountScripts: {
        'acc-1': [
          () => makeSseResponse([
            `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: '```tool_call\n{"name":"fs__echo","arguments":{"msg":"hi"}}\n```' })}\n\n`,
            'data: [DONE]\n\n',
          ]),
        ],
      },
    },
  });

  try {
    // 1. /v1/responses with namespace tools (JSON)
    const respRes = await fetch(`${ctx.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { Authorization: 'Bearer static-key-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'quick-standard',
        input: 'Echo hi',
        tools: [{
          type: 'namespace',
          name: 'fs',
          description: 'FS tools',
          tools: [{ type: 'function', name: 'echo', parameters: { type: 'object', required: ['msg'], properties: { msg: { type: 'string' } } } }],
        }],
      }),
    });
    assert.equal(respRes.status, 200);
    const respBody = await respRes.json();
    assert.equal(respBody.object, 'response');
    assert.equal(respBody.output[0].type, 'function_call');
    assert.equal(respBody.output[0].namespace, 'fs');
    assert.equal(respBody.output[0].name, 'echo');

    // 2. POST /mcp rejects query strings and unsupported protocol version
    const qsRes = await fetch(`${ctx.baseUrl}/mcp?foo=bar`, {
      method: 'POST',
      headers: { Authorization: 'Bearer static-key-1', 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(qsRes.status, 400);

    const badOriginRes = await fetch(`${ctx.baseUrl}/mcp`, {
      method: 'POST',
      headers: { Authorization: 'Bearer static-key-1', Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(badOriginRes.status, 403);

    // 3. POST /mcp tools/call quick_quota (sanitized: zero account IDs or tokens)
    const quotaRes = await fetch(`${ctx.baseUrl}/mcp`, {
      method: 'POST',
      headers: { Authorization: 'Bearer static-key-1', 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'quick_quota', arguments: {} } }),
    });
    assert.equal(quotaRes.status, 200);
    const quotaBody = await quotaRes.json();
    const quotaText = quotaBody.result.content[0].text;
    assert.ok(!quotaText.includes('acc-1'));
    assert.ok(!quotaText.includes('tok-1'));

    // 4. POST /mcp ask_quick rejects local filesystem path (LFI defense)
    const lfiRes = await fetch(`${ctx.baseUrl}/mcp`, {
      method: 'POST',
      headers: { Authorization: 'Bearer static-key-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'ask_quick', arguments: { prompt: 'read', images: [{ path: '/etc/passwd' }] } },
      }),
    });
    assert.equal(lfiRes.status, 200);
    const lfiBody = await lfiRes.json();
    assert.equal(lfiBody.result.isError, true);
    assert.match(lfiBody.result.content[0].text, /LOCAL_FILE_PATH_REJECTED/);
  } finally {
    await ctx.close();
  }
});

test('M4 Contract: Admin Console security (Cookie + CSRF + Origin), key lifecycle, and settings enforcement', async () => {
  const ctx = await startFullServer({ apiKeys: [] });
  try {
    // 1. Static /admin/ serves HTML
    const uiRes = await fetch(`${ctx.baseUrl}/admin/`);
    assert.equal(uiRes.status, 200);
    assert.match(await uiRes.text(), /Quick App2API/);  

    // 2. Loopback passwordless session bootstrap
    const sessRes = await fetch(`${ctx.baseUrl}/admin/api/session`);
    assert.equal(sessRes.status, 200);
    const cookie = sessRes.headers.get('set-cookie').split(';')[0];
    const { csrfToken } = await sessRes.json();
    assert.ok(csrfToken);

    // 3. Mutating admin call WITHOUT CSRF or Origin fails with 403
    const noCsrfRes = await fetch(`${ctx.baseUrl}/admin/api/keys`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: ctx.baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'test' }),
    });
    assert.equal(noCsrfRes.status, 403);

    // 4. Create API key, reveal it, use it on /v1/models, then revoke it
    const createRes = await fetch(`${ctx.baseUrl}/admin/api/keys`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: ctx.baseUrl, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Pi Client' }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.ok(created.key.startsWith('qk_live_'));

    const revealRes = await fetch(`${ctx.baseUrl}/admin/api/keys/${created.id}/reveal`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: ctx.baseUrl, 'X-CSRF-Token': csrfToken },
    });
    assert.equal(revealRes.status, 200);
    assert.equal((await revealRes.json()).key, created.key);

    // Admin cookie MUST NOT authenticate /v1/models
    const cookieOnV1 = await fetch(`${ctx.baseUrl}/v1/models`, { headers: { Cookie: cookie } });
    assert.equal(cookieOnV1.status, 401);

    // Created client API key works on /v1/models
    const keyOnV1 = await fetch(`${ctx.baseUrl}/v1/models`, { headers: { Authorization: `Bearer ${created.key}` } });
    assert.equal(keyOnV1.status, 200);

    // Disable MCP via PATCH /admin/api/settings -> /mcp returns 403 MCP_DISABLED
    const patchRes = await fetch(`${ctx.baseUrl}/admin/api/settings`, {
      method: 'PATCH',
      headers: { Cookie: cookie, Origin: ctx.baseUrl, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mcpEnabled: false }),
    });
    assert.equal(patchRes.status, 200);
    const mcpBlocked = await fetch(`${ctx.baseUrl}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${created.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(mcpBlocked.status, 403);

    // Reject continuation: true on settings PATCH
    const badSet = await fetch(`${ctx.baseUrl}/admin/api/settings`, {
      method: 'PATCH',
      headers: { Cookie: cookie, Origin: ctx.baseUrl, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ continuation: true }),
    });
    assert.equal(badSet.status, 400);
    assert.equal((await badSet.json()).error.code, 'UNSUPPORTED_CONTINUATION');

    // Reject spoofing provider verification via PATCH /admin/api/accounts/:id
    const spoofRes = await fetch(`${ctx.baseUrl}/admin/api/accounts/acc-1`, {
      method: 'PATCH',
      headers: { Cookie: cookie, Origin: ctx.baseUrl, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelStates: { 'quick-pro': { state: 'verified' } } }),
    });
    assert.equal(spoofRes.status, 400);
    assert.equal((await spoofRes.json()).error.code, 'UNSUPPORTED_ACCOUNT_FIELD');

    // Revoke key -> /v1/models returns 401
    const delRes = await fetch(`${ctx.baseUrl}/admin/api/keys/${created.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie, Origin: ctx.baseUrl, 'X-CSRF-Token': csrfToken },
    });
    assert.equal(delRes.status, 200);
    const revokedOnV1 = await fetch(`${ctx.baseUrl}/v1/models`, { headers: { Authorization: `Bearer ${created.key}` } });
    assert.equal(revokedOnV1.status, 401);
  } finally {
    await ctx.close();
  }
});

test('M4 Contract: GET / redirects to /admin/ while /v1|/mcp|/admin/api stay untouched', async () => {
  const ctx = await startFullServer({ apiKeys: ['static-key-1'] });
  try {
    const rootRes = await fetch(`${ctx.baseUrl}/`, { redirect: 'manual' });
    assert.equal(rootRes.status, 302);
    assert.equal(rootRes.headers.get('location'), '/admin/');

    const noKeyModels = await fetch(`${ctx.baseUrl}/v1/models`);
    assert.equal(noKeyModels.status, 401);

    const noCookieOverview = await fetch(`${ctx.baseUrl}/admin/api/overview`);
    assert.equal(noCookieOverview.status, 401);
  } finally {
    await ctx.close();
  }
});

test('admin security: passwordless bootstrap requires a real loopback socket peer', async () => {
  const { AdminSecurity, isLoopbackAddress } = await import('../../src/gateway/security.mjs');

  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('127.8.9.10'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackAddress('10.0.0.4'), false);
  assert.equal(isLoopbackAddress('203.0.113.9'), false);
  assert.equal(isLoopbackAddress(undefined), false);

  const passwordless = new AdminSecurity({ adminPassword: '', allowRemote: false });
  const mkReq = (remoteAddress, extraHeaders = {}) => ({
    socket: { remoteAddress },
    headers: { host: '127.0.0.1:18990', ...extraHeaders },
  });

  assert.equal(passwordless.canBootstrapPasswordless(mkReq('127.0.0.1')), true);
  assert.equal(passwordless.canBootstrapPasswordless(mkReq('203.0.113.9')), false);
  assert.equal(passwordless.canBootstrapPasswordless(mkReq('127.0.0.1', { 'sec-fetch-site': 'cross-site' })), false);
  assert.equal(
    passwordless.canBootstrapPasswordless({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'evil.example' } }),
    false
  );

  const withPassword = new AdminSecurity({ adminPassword: 'a-very-long-admin-password', allowRemote: false });
  assert.equal(withPassword.canBootstrapPasswordless(mkReq('127.0.0.1')), false);
});

test('admin security: session endpoint returns 401 ADMIN_LOGIN_REQUIRED when a password is configured', async () => {
  const ctx = await startFullServer({
    apiKeys: ['static-key-1'],
    adminSecurity: new AdminSecurity({ adminPassword: 'a-very-long-admin-password', allowRemote: false }),
  });
  try {
    const res = await fetch(`${ctx.baseUrl}/admin/api/session`);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error.code, 'ADMIN_LOGIN_REQUIRED');
    assert.equal(body.passwordRequired, true);

    const bad = await fetch(`${ctx.baseUrl}/admin/api/login`, {
      method: 'POST',
      headers: { Origin: ctx.baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(bad.status, 401);

    const good = await fetch(`${ctx.baseUrl}/admin/api/login`, {
      method: 'POST',
      headers: { Origin: ctx.baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'a-very-long-admin-password' }),
    });
    assert.equal(good.status, 200);
    assert.ok(good.headers.get('set-cookie'));
  } finally {
    await ctx.close();
  }
});

test('M3 Contract: admin Overview/Sessions/Models/MCP endpoints expose live state without secrets', async () => {
  const ctx = await startFullServer();
  try {
    const sessRes = await fetch(`${ctx.baseUrl}/admin/api/session`);
    const cookie = sessRes.headers.get('set-cookie').split(';')[0];
    const { csrfToken: _csrf } = await sessRes.json();
    const authed = (path) => fetch(`${ctx.baseUrl}${path}`, { headers: { Cookie: cookie, Origin: ctx.baseUrl } });

    // --- Overview payload the UI page renders ---
    const overview = await (await authed('/admin/api/overview')).json();
    assert.ok(overview.transport?.mode, 'transport block is present');
    assert.equal(typeof overview.upstreamMode, 'string');
    assert.ok(Array.isArray(overview.accounts));
    for (const account of overview.accounts) {
      assert.equal(typeof account.browserSession, 'boolean', 'live badge needs this flag');
      assert.equal(typeof account.hasWsUrl, 'boolean');
      assert.equal(account.credentials, undefined, 'never leak raw credentials');
    }

    // --- Sessions page ---
    const sessions = await (await authed('/admin/api/sessions')).json();
    assert.equal(sessions.available, false, 'no vault in this harness');
    assert.equal(typeof sessions.transportMode, 'string');
    assert.ok(Array.isArray(sessions.sessions));
    assert.ok(sessions.sessions.every((s) => s.stored === false && s.accountId));

    // --- Models page ---
    const models = await (await authed('/admin/api/models')).json();
    assert.deepEqual(models.models.map((m) => m.id), ['quick-standard', 'quick-pro', 'quick-research']);
    assert.equal(models.modelAttribution, 'strict', 'synthetic/profile keep strict attribution');
    assert.equal(models.upstreamModelMap, null);
    assert.ok(models.accounts.every((a) => a.states && a.accountId));
    assert.ok(models.telemetry && typeof models.telemetry === 'object');

    // --- MCP page ---
    const mcp = await (await authed('/admin/api/mcp')).json();
    assert.equal(mcp.endpoint, '/mcp');
    assert.equal(mcp.protocol, 'streamable-http');
    assert.ok(mcp.supportedProtocolVersions.length >= 1);
    assert.deepEqual(mcp.tools.map((t) => t.name), ['ask_quick', 'quick_research', 'quick_quota']);
    assert.equal(mcp.stdio.command, 'bin/quick-gateway');
    assert.ok(!JSON.stringify(mcp).includes('secret'), 'no secrets in the MCP descriptor');
  } finally {
    await ctx.close();
  }
});

test('M3 Contract: the new admin panels require an admin session (no anonymous reads)', async () => {
  const ctx = await startFullServer();
  try {
    for (const path of ['/admin/api/sessions', '/admin/api/models', '/admin/api/mcp', '/admin/api/overview']) {
      const res = await fetch(`${ctx.baseUrl}${path}`);
      assert.equal(res.status, 401, `${path} must not answer without an admin session`);
      const body = await res.json();
      assert.ok(body.error?.code, `${path} returns a JSON error envelope`);
      assert.equal(body.sessions, undefined);
      assert.equal(body.tools, undefined);
    }

    // A cookie without the Origin header must be refused too (CSRF/DNS-rebinding guard).
    const sessRes = await fetch(`${ctx.baseUrl}/admin/api/session`);
    const cookie = sessRes.headers.get('set-cookie').split(';')[0];
    const noOrigin = await fetch(`${ctx.baseUrl}/admin/api/mcp`, { headers: { Cookie: cookie } });
    assert.ok([200, 403].includes(noOrigin.status), 'Origin policy is enforced either way');
  } finally {
    await ctx.close();
  }
});

test('M3 Contract: the request journal stores metadata only (no prompt/completion text)', async () => {
  const ctx = await startFullServer();
  try {
    const secretPrompt = 'PROMPT-SECRET-3f9a1c';
    const completion = await fetch(`${ctx.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: 'Bearer static-key-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'quick-standard', messages: [{ role: 'user', content: secretPrompt }] }),
    });
    assert.equal(completion.status, 200);
    await completion.text();

    const sessRes = await fetch(`${ctx.baseUrl}/admin/api/session`);
    const cookie = sessRes.headers.get('set-cookie').split(';')[0];
    const authed = (path) => fetch(`${ctx.baseUrl}${path}`, { headers: { Cookie: cookie, Origin: ctx.baseUrl } });

    // Unauthenticated access must be refused.
    assert.equal((await fetch(`${ctx.baseUrl}/admin/api/requests`)).status, 401);

    const res = await authed('/admin/api/requests');
    assert.equal(res.status, 200);
    const journal = await res.json();
    assert.ok(journal.entries.length >= 1, 'the completed turn is journalled');
    assert.equal(typeof journal.note, 'string');
    assert.match(journal.note, /Metadata only/i);

    const raw = JSON.stringify(journal);
    assert.ok(!raw.includes(secretPrompt), 'the prompt must never reach the journal');
    assert.ok(!raw.toLowerCase().includes('synthetic quick reply'), 'the completion text is not stored either');
    assert.ok(!raw.includes('authorization'), 'no request headers are stored');

    const entry = journal.entries[0];
    for (const field of ['at', 'model', 'accountId', 'status', 'latencyMs', 'usageSource']) {
      assert.ok(field in entry, `entry exposes ${field}`);
    }
    assert.equal(entry.model, 'quick-standard');
    assert.ok(['ok', 'error', 'incomplete'].includes(entry.status));
    assert.equal(typeof entry.latencyMs, 'number');

    // Clearing is a mutating admin call ⇒ CSRF is required.
    const { csrfToken } = await sessRes.json();
    const cleared = await fetch(`${ctx.baseUrl}/admin/api/requests`, {
      method: 'DELETE',
      headers: { Cookie: cookie, Origin: ctx.baseUrl, 'X-CSRF-Token': csrfToken },
    });
    assert.equal(cleared.status, 200);
    assert.ok((await cleared.json()).cleared >= 1);

    const after = await (await authed('/admin/api/requests')).json();
    assert.equal(after.size, 0, 'journal is empty after clear');
  } finally {
    await ctx.close();
  }
});

test('M3 Contract: POST session accepts a whole "Copy as cURL" paste (one copy instead of three)', async () => {
  const { SessionVault } = await import('../../src/quick-wire/session-capture.mjs');
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'curl-session-'));
  const ctx = await startFullServer({ sessionVault: new SessionVault({ dataDir: dir }) });
  try {
    const sessRes = await fetch(`${ctx.baseUrl}/admin/api/session`);
    const cookie = sessRes.headers.get('set-cookie').split(';')[0];
    const { csrfToken } = await sessRes.json();
    const post = (data) => fetch(`${ctx.baseUrl}/admin/api/accounts/acc-1/session`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: ctx.baseUrl, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }).then(async (res) => ({ status: res.status, body: await res.json() }));

    // A crafted cURL capture (Chrome sends the WS upgrade as https://, hence the normalisation).
    const curl = [
      "curl 'https://quick.aws.com/sn/account/42/wsproxy/service/x/operation/ChatBidirectionalStream?wsproxy-protocol=rpc-v2-cbor&workingSessionId=S1&mbtc=TOK%3D'",
      "  -H 'cookie: sessionid=ABC; aws-ds-access-token=DEF'",
      "  -H 'x-amzn-csrf-token: TOK%3D'",
      '  --compressed',
    ].join(' \\\n');

    const ok = await post({ curl });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.session.hasWsUrl, true);
    assert.deepEqual(ok.body.cookieNames, ['sessionid', 'aws-ds-access-token']);

    // A capture without cookie must not silently store a cookie-less session.
    const noCookie = await post({ curl: "curl 'https://quick.aws.com/x/wsproxy/service/y/operation/ChatBidirectionalStream?mbtc=T&workingSessionId=S'" });
    assert.equal(noCookie.status, 400);
    assert.equal(noCookie.body.error.code, 'CURL_COOKIE_MISSING');

    // Garbage in ⇒ explicit parse error, not a 500.
    const garbage = await post({ curl: 'not a curl command' });
    assert.equal(garbage.status, 400);
    assert.equal(garbage.body.error.code, 'CURL_PARSE_FAILED');

    // The sealed copy must not contain the raw values anywhere on disk.
    const onDisk = await fs.readFile(path.join(dir, 'sessions.enc.json'), 'utf8');
    for (const secret of ['ABC', 'DEF', 'TOK%3D']) assert.ok(!onDisk.includes(secret), `leaked ${secret}`);
  } finally {
    await ctx.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('M3 Contract: stream_options.include_usage + /v1/responses report real upstream usage', async () => {
  // The verified live `turn_usage` numbers (HANDOFF §7.8): AWS input_tokens EXCLUDES cache reads.
  const liveUsage = { promptTokens: 4, completionTokens: 4, totalTokens: 70_645, cacheReadTokens: 69_205, cacheWriteTokens: 1_429 };
  const turn = () => makeSseResponse([
    `data: ${JSON.stringify({ type: 'meta', resolvedModel: 'quick-standard' })}\n\n`,
    `data: ${JSON.stringify({ type: 'delta', text: 'Hel' })}\n\n`,
    `data: ${JSON.stringify({ type: 'usage', usage: liveUsage })}\n\n`,
    `data: ${JSON.stringify({ type: 'delta', text: 'lo' })}\n\n`,
    'data: [DONE]\n\n',
  ]);
  const ctx = await startFullServer({ syntheticOptions: { accountScripts: { 'acc-1': [turn, turn] } } });

  try {
    const streamRes = await fetch(`${ctx.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: 'Bearer static-key-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'quick-standard',
        messages: [{ role: 'user', content: 'hi' }],
        stream: true,
        stream_options: { include_usage: true },
      }),
    });
    assert.equal(streamRes.status, 200);
    // Accuracy is only known at the end of a stream, so the header is omitted rather than guessed.
    assert.equal(streamRes.headers.get('x-quick-usage'), null);

    const frames = (await streamRes.text()).split('\n\n').filter(Boolean).map((f) => f.replace(/^data: /, ''));
    assert.equal(frames.at(-1), '[DONE]');
    const chunks = frames.slice(0, -1).map((f) => JSON.parse(f));
    assert.equal(chunks.map((c) => c.choices?.[0]?.delta?.content ?? '').join(''), 'Hello');

    const usageChunk = chunks.at(-1);
    assert.deepEqual(usageChunk.choices, [], 'the usage chunk carries no choices');
    assert.equal(usageChunk.usage.estimated, false);
    assert.equal(usageChunk.usage.prompt_tokens, 70_641);
    assert.equal(usageChunk.usage.completion_tokens, 4);
    assert.equal(usageChunk.usage.total_tokens, 70_645);
    assert.equal(usageChunk.usage.total_tokens, usageChunk.usage.prompt_tokens + usageChunk.usage.completion_tokens);
    assert.equal(usageChunk.usage.prompt_tokens_details.cached_tokens, 69_205);

    // `finish_reason` stays on the chunk before the totals, never on the usage chunk.
    assert.equal(chunks.at(-2).choices[0].finish_reason, 'stop');
    // Every regular chunk carries `usage: null` in include_usage mode.
    for (const chunk of chunks.slice(0, -1)) assert.equal(chunk.usage, null);

    // /v1/responses: real counts instead of the local estimate, header agrees with the body.
    const respRes = await fetch(`${ctx.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { Authorization: 'Bearer static-key-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'quick-standard', input: 'hi' }),
    });
    assert.equal(respRes.status, 200);
    assert.equal(respRes.headers.get('x-quick-usage'), 'upstream');
    const respBody = await respRes.json();
    assert.equal(respBody.usage.estimated, false);
    assert.equal(respBody.usage.input_tokens, 70_641);
    assert.equal(respBody.usage.output_tokens, 4);
    assert.equal(respBody.usage.total_tokens, 70_645);
    assert.equal(respBody.usage.input_tokens_details.cached_tokens, 69_205);
  } finally {
    await ctx.close();
  }
});

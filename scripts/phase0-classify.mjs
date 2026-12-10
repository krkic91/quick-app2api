#!/usr/bin/env node
/**
 * Phase 0 classifier: read a sanitized capture (or a raw HAR) and decide which
 * upstream adapter path quick-app2api must implement.
 *
 *   node scripts/phase0-classify.mjs quick.sanitized.json
 *   node scripts/phase0-classify.mjs quick.har          (sanitizes in memory first)
 *
 * It prints: auth family, stream transport, endpoint map, and the concrete next step
 * (OAuth loopback env vars vs cookie-session capture). No network access.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveInputPath } from './phase0-input.mjs';
import { sanitizeHar } from './har-sanitize.mjs';

const AUTH_SIGNALS = [
  { family: 'cognito', test: (h, p) => /amazoncognito\.com$/.test(h) || /^cognito-idp\./.test(h) || /\/oauth2\/(authorize|token)$/.test(p) && /cognito/.test(h) },
  { family: 'identity-center', test: (h, p) => /\.awsapps\.com$/.test(h) || /^portal\.sso\./.test(h) || /^oidc\.[a-z0-9-]+\.amazonaws\.com$/.test(h) || /\/start\/?$/.test(p) && /awsapps/.test(h) },
  { family: 'external-idp-oidc', test: (h, p) => /login\.microsoftonline\.com$/.test(h) || /\.okta\.com$/.test(h) || /\.pingidentity\.com$/.test(h) || /\.auth0\.com$/.test(h) || /\/oauth2?\/v1\/(authorize|token)$/.test(p) },
  { family: 'saml', test: (_h, _p, body) => /SAMLResponse/.test(body ?? '') },
  // AWS-native sign-in surfaces used by quick.aws.com
  { family: 'aws-signin', test: (h) => /(^|\.)signin\.aws$/.test(h) || /^us-[a-z]+-\d\.sso\.signin\.aws$/.test(h) },
  { family: 'aws-signin', test: (h) => /^profile\.aws\.amazon\.com$/.test(h) },
];

const SOCIAL = [
  [/accounts\.google\.com/, 'Google'],
  [/appleid\.apple\.com/, 'Apple'],
  [/github\.com\/login/, 'GitHub'],
  [/www\.amazon\.com\/ap\/signin/, 'Amazon'],
];

function classifyAuth(artifact) {
  const hits = new Set();
  const evidence = [];

  for (const e of artifact.endpoints) {
    const full = `${e.host}${e.path}`;
    const body = JSON.stringify(e.requestBody ?? '') + JSON.stringify(e.responseBody ?? '');
    for (const signal of AUTH_SIGNALS) {
      if (signal.test(e.host, e.path, body)) {
        hits.add(signal.family);
        evidence.push(`${signal.family}: ${e.method} ${full}`.slice(0, 110));
      }
    }
    for (const [re, name] of SOCIAL) {
      if (re.test(full)) {
        hits.add('social-login');
        evidence.push(`social-login(${name}): ${e.method} ${full}`.slice(0, 110));
      }
    }
    const signals = e.authSignals ?? {};
    if (signals.hadCookie) { hits.add('cookie-session'); if (!evidence.some((x) => x.startsWith('cookie-session'))) evidence.push(`cookie-session: ${e.method} ${full}`.slice(0, 110)); }
    if (signals.hadAuthorization) {
      hits.add('bearer-token');
      if (signals.authScheme === 'bearer' && !evidence.some((x) => x.startsWith('bearer-token'))) {
        evidence.push(`bearer-token: ${e.method} ${full}`.slice(0, 110));
      }
    }
  }

  // The sign-in host is often filtered out of the endpoint list but still recorded in hostsSeen.
  for (const host of artifact.hostsSeen ?? []) {
    for (const [re, name] of SOCIAL) {
      if (re.test(host)) {
        hits.add('social-login');
        evidence.push(`social-login(${name}): ${host}`.slice(0, 110));
      }
    }
    for (const signal of AUTH_SIGNALS) {
      if (signal.family !== 'saml' && signal.test(host, '/', '')) {
        hits.add(signal.family);
        evidence.push(`${signal.family}: ${host}`.slice(0, 110));
      }
    }
  }

  const order = ['cognito', 'identity-center', 'aws-signin', 'external-idp-oidc', 'saml', 'social-login', 'bearer-token', 'cookie-session'];
  const families = order.filter((f) => hits.has(f));
  return { families, evidence: evidence.slice(0, 10) };
}

function classifyTransport(artifact) {
  const kinds = new Set();
  for (const e of artifact.endpoints) {
    const mime = String(e.mimeType ?? '').toLowerCase();
    if (mime.includes('event-stream')) kinds.add('sse');
    if (mime.includes('ndjson') || mime.includes('jsonl')) kinds.add('ndjson');
    if (mime.includes('eventstream') || mime.includes('vnd.amazon.eventstream')) kinds.add('aws-eventstream');
    if (mime.includes('websocket') || /wss?:/i.test(e.host ?? '')) kinds.add('websocket');
    if (e.responseBody?.kind === 'sse') kinds.add('sse');
    // HTTP 101 Switching Protocols is how Chrome records a WebSocket upgrade.
    if (e.status === 101) kinds.add('websocket');
    if (/wsproxy|websocket/i.test(e.path ?? '')) kinds.add('websocket');
  }
  return [...kinds];
}

const ENDPOINT_HINTS = [
  ['auth', /(auth|login|token|session|sso|oauth|identity)/i],
  ['chat', /(chat|message|conversation|completion|generate|agent|ask)/i],
  ['thread', /(thread|conversation|session)/i],
  ['upload', /(upload|attachment|attachmentUrl|media)/i],
  ['quota/plan', /(usage|quota|subscription|plan|entitle|billing)/i],
  ['model', /(model|models|capabilit)/i],
];

function mapEndpoints(artifact) {
  const map = new Map();
  for (const e of artifact.endpoints) {
    const key = `${e.method} ${e.host}${e.path}`;
    const roles = ENDPOINT_HINTS.filter(([, re]) => re.test(e.path)).map(([role]) => role);
    map.set(key, { method: e.method, path: e.path, host: e.host, status: e.status, mime: e.mimeType, roles });
  }
  return [...map.values()];
}

function recommend(auth, transport) {
  const has = (f) => auth.families.includes(f);
  if (has('cognito') || has('identity-center') || has('external-idp-oidc')) {
    return {
      path: 'OAuth loopback (already implemented)',
      steps: [
        'Fill QUICK_OAUTH_AUTHORIZE_URL / QUICK_OAUTH_TOKEN_URL / QUICK_OAUTH_CLIENT_ID from the authorize+token entries',
        'Confirm the app\'s registered redirect URI allows http://127.0.0.1:<port>/oauth/callback; otherwise fall back to cookie session capture',
        'Set QUICK_OAUTH_EXTRA_*_PARAMS for provider-specific params seen in the capture',
        'Implement wire-codec + conversation-api from the chat/thread/upload entries',
      ],
    };
  }
  if (has('aws-signin') || has('social-login') || has('cookie-session')) {
    return {
      path: 'Browser session capture (Plan B)',
      steps: [
        'No loopback OAuth: the web app authenticates with AWS Signin/SSO and session cookies',
        'Implement src/quick-wire/session-capture.mjs: encrypted cookie/session import, expiry tracking, reauth_required on 401/302-to-login',
        'Implement wire-codec + conversation-api using the captured Cookie/Bearer exactly as the browser sends it',
        'Keep the manual "Add account" dialog as the entry point; provider sign-in stays disabled',
      ],
    };
  }
  return {
    path: 'Undetermined',
    steps: [
      'No auth signal found in the capture: re-export the HAR including the sign-in requests (Preserve log + Disable cache)',
      'Include at least one redirect chain (3xx) so the IdP host is visible',
    ],
  };
}

async function loadArtifact(file) {
  const raw = await fs.readFile(file, 'utf8');
  const data = JSON.parse(raw);
  if (data?.artifact?.includes('sanitized')) return data;
  if (data?.log?.entries) return sanitizeHar(data, { hosts: ['aws.com', 'amazonaws.com', 'amazoncognito.com', 'awsapps.com'] });
  throw new Error('Unrecognized file: expected a sanitized artifact or a HAR export');
}

function printReport(artifact) {
  const auth = classifyAuth(artifact);
  const transport = classifyTransport(artifact);
  const endpoints = mapEndpoints(artifact);
  const plan = recommend(auth, transport);

  console.log('=== Phase 0 classification ===');
  console.log(`endpoints analysed : ${artifact.endpointCount}`);
  console.log(`hosts seen         : ${(artifact.hostsSeen ?? []).join(', ') || '—'}`);
  console.log(`auth family        : ${auth.families.join(', ') || 'unknown'}`);
  for (const line of auth.evidence) console.log(`  · ${line}`);
  console.log(`stream transport   : ${transport.join(', ') || 'not observed (single JSON responses)'}`);
  const wsProtocol = (artifact.endpoints ?? []).map((e) => e.query?.['wsproxy-protocol']).find(Boolean);
  if (wsProtocol) console.log(`wsproxy sub-protocol : ${wsProtocol}`);
  const csrf = (artifact.endpoints ?? []).find((e) => e.authSignals?.hadCsrfHeader);
  if (csrf) console.log('api auth shape      : session cookies + x-amzn-csrf-token + x-amzn-target');
  console.log('\nendpoint map:');
  for (const e of endpoints.slice(0, 40)) {
    console.log(`  ${e.method.padEnd(6)} ${(e.host + e.path).slice(0, 74).padEnd(76)} ${String(e.status).padEnd(5)} ${(e.mime ?? '').split(';')[0].padEnd(24)} ${e.roles.join(',')}`);
  }
  if (endpoints.length > 40) console.log(`  … ${endpoints.length - 40} more`);
  console.log(`\nrecommended adapter: ${plan.path}`);
  for (const step of plan.steps) console.log(`  - ${step}`);
  console.log('\nReminder: this report never prints credentials; the artifact already had them redacted.');
}

async function main() {
  const file = resolveInputPath(process.argv.slice(2), {
    patterns: [/\.sanitized\.json$/, /\.har$/],
    envVar: 'QUICK_CAPTURE',
    label: 'sanitized capture',
    usage: 'phase0:classify',
    example: 'quick.sanitized.json',
  });
  const artifact = await loadArtifact(path.resolve(file));
  printReport(artifact);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith('phase0-classify.mjs');
if (isMain) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

export { classifyAuth, classifyTransport, mapEndpoints, recommend };

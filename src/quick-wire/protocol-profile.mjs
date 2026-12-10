/**
 * Protocol profile: the single declarative file that turns the synthetic gateway into a
 * live adapter for whatever upstream wire format the operator captured in Phase 0.
 *
 * Loading is fail-closed: an incomplete or malformed profile never silently degrades into
 * a half-working adapter, it throws with a precise code so the Admin UI can explain itself.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const FRAMINGS = ['sse', 'ndjson'];
export const AUTH_TYPES = ['bearer', 'cookie', 'none'];
export const UPLOAD_MODES = ['none', 'presigned', 'multipart'];

export const DEFAULT_PROFILE_PATH = path.join(os.homedir(), '.quick-app2api', 'protocol.json');

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  err.status = 400;
  return err;
}

function requireString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw fail('PROFILE_INVALID', `Protocol profile is missing "${field}"`);
  }
  return value.trim();
}

function requireEndpoint(profile, field) {
  const endpoint = profile?.endpoints?.[field];
  if (!endpoint || typeof endpoint !== 'object') {
    throw fail('PROFILE_INVALID', `Protocol profile is missing endpoints.${field}`);
  }
  requireString(endpoint.path, `endpoints.${field}.path`);
  return endpoint;
}

/** Collect every placeholder the capture script left behind, so loading fails closed. */
function findUnresolved(value, trail = '', out = []) {
  if (typeof value === 'string') {
    if (value.startsWith('TODO:') || value.includes('TODO:')) out.push(trail || '(root)');
    return out;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => findUnresolved(item, `${trail}[${index}]`, out));
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === '_unresolved') continue;
      findUnresolved(item, trail ? `${trail}.${key}` : key, out);
    }
  }
  return out;
}

function isLoopbackUrl(url) {
  const host = url.hostname.toLowerCase();
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

/** Validate and normalise a raw profile object. Throws `PROFILE_INVALID` on any gap. */
export function normalizeProfile(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw fail('PROFILE_INVALID', 'Protocol profile must be a JSON object');
  }

  const baseUrlRaw = requireString(raw.baseUrl, 'baseUrl');
  let baseUrl;
  try {
    baseUrl = new URL(baseUrlRaw);
  } catch {
    throw fail('PROFILE_INVALID', 'Protocol profile baseUrl is not a valid URL');
  }
  if (baseUrl.protocol !== 'https:' && !(baseUrl.protocol === 'http:' && isLoopbackUrl(baseUrl))) {
    throw fail('PROFILE_INVALID', 'baseUrl must be https (http is only allowed for loopback test servers)');
  }

  const unresolved = findUnresolved(raw);
  if (unresolved.length > 0) {
    throw fail(
      'PROFILE_UNRESOLVED',
      `Protocol profile still contains TODO placeholders: ${unresolved.slice(0, 8).join(', ')}${unresolved.length > 8 ? ` (+ ${unresolved.length - 8} more)` : ''}`
    );
  }

  const authRaw = raw.auth ?? { type: 'none' };
  const authType = String(authRaw.type ?? '').toLowerCase();
  if (!AUTH_TYPES.includes(authType)) {
    throw fail('PROFILE_INVALID', `auth.type must be one of ${AUTH_TYPES.join(', ')}`);
  }
  const auth = {
    type: authType,
    header: typeof authRaw.header === 'string' && authRaw.header.trim() ? authRaw.header.trim() : null,
    prefix: typeof authRaw.prefix === 'string' ? authRaw.prefix : '',
    cookieName: typeof authRaw.cookieName === 'string' ? authRaw.cookieName : null,
  };
  if (authType === 'bearer' && !auth.header) {
    throw fail('PROFILE_INVALID', 'auth.header is required for bearer auth');
  }

  const streamRaw = raw.stream;
  if (!streamRaw || typeof streamRaw !== 'object') {
    throw fail('PROFILE_INVALID', 'Protocol profile is missing "stream"');
  }
  const framing = String(streamRaw.framing ?? '').toLowerCase();
  if (!FRAMINGS.includes(framing)) {
    throw fail(
      'PROFILE_FRAMING_UNSUPPORTED',
      `stream.framing "${streamRaw.framing ?? ''}" is not supported yet (supported: ${FRAMINGS.join(', ')}). Binary AWS EventStream needs a dedicated decoder.`
    );
  }
  const paths = streamRaw.paths ?? {};
  const stream = {
    framing,
    dataPrefix: typeof streamRaw.dataPrefix === 'string' ? streamRaw.dataPrefix : 'data:',
    doneToken: typeof streamRaw.doneToken === 'string' ? streamRaw.doneToken : '[DONE]',
    deltaPath: typeof paths.delta === 'string' ? paths.delta : null,
    donePath: typeof paths.done === 'string' ? paths.done : null,
    errorPath: typeof paths.error === 'string' ? paths.error : null,
    messagePath: typeof paths.message === 'string' ? paths.message : null,
    modelPath: typeof paths.model === 'string' ? paths.model : null,
    usagePath: typeof paths.usage === 'string' ? paths.usage : null,
  };
  if (!stream.deltaPath && !stream.donePath) {
    throw fail('PROFILE_INVALID', 'stream.paths must declare at least "delta" or "done"');
  }

  const chatSend = requireEndpoint(raw, 'chatSend');
  const threadCreate = raw.endpoints?.threadCreate ? requireEndpoint(raw, 'threadCreate') : null;
  const threadDelete = raw.endpoints?.threadDelete ? requireEndpoint(raw, 'threadDelete') : null;
  const quota = raw.endpoints?.quota ? requireEndpoint(raw, 'quota') : null;

  const uploadRaw = raw.endpoints?.upload ?? { mode: 'none' };
  const uploadMode = String(uploadRaw.mode ?? 'none').toLowerCase();
  if (!UPLOAD_MODES.includes(uploadMode)) {
    throw fail('PROFILE_INVALID', `endpoints.upload.mode must be one of ${UPLOAD_MODES.join(', ')}`);
  }
  if (uploadMode !== 'none') {
    requireString(uploadRaw.initPath, 'endpoints.upload.initPath');
  }

  const errors = Array.isArray(raw.errors)
    ? raw.errors
        .filter((e) => e && typeof e === 'object')
        .map((e) => ({
          status: Number.isInteger(e.status) ? e.status : null,
          bodyRegex: typeof e.bodyRegex === 'string' ? e.bodyRegex : null,
          header: typeof e.header === 'string' ? e.header.toLowerCase() : null,
          category: typeof e.category === 'string' ? e.category : 'upstream_transient',
          code: typeof e.code === 'string' ? e.code : null,
          retryable: e.retryable !== false,
        }))
    : [];

  return {
    version: Number.isInteger(raw.version) ? raw.version : 1,
    name: typeof raw.name === 'string' ? raw.name : 'captured-upstream',
    baseUrl: baseUrl.toString().replace(/\/$/, ''),
    auth,
    headers: raw.headers && typeof raw.headers === 'object' ? { ...raw.headers } : {},
    models: Array.isArray(raw.models) ? raw.models.filter((m) => typeof m === 'string' && m.trim()) : [],
    endpoints: {
      chatSend,
      threadCreate,
      threadDelete,
      quota,
      upload: {
        mode: uploadMode,
        initPath: uploadMode === 'none' ? null : String(uploadRaw.initPath),
        fileField: typeof uploadRaw.fileField === 'string' ? uploadRaw.fileField : 'file',
        putUrlPath: typeof uploadRaw.putUrlPath === 'string' ? uploadRaw.putUrlPath : null,
        idPath: typeof uploadRaw.idPath === 'string' ? uploadRaw.idPath : null,
        method: typeof uploadRaw.method === 'string' ? uploadRaw.method.toUpperCase() : 'POST',
      },
    },
    stream,
    errors,
  };
}

/** Redacted description for the Admin UI / diagnostics (never prints secrets). */
export function describeProfile(profile) {
  if (!profile) {
    return {
      configured: false,
      searchedPath: process.env.QUICK_PROTOCOL_PROFILE || DEFAULT_PROFILE_PATH,
      hint: 'Capture Phase 0, run `npm run phase0:emit-profile`, then set QUICK_PROTOCOL_PROFILE to switch the gateway from synthetic to live.',
    };
  }
  return {
    configured: true,
    name: profile.name,
    baseUrl: profile.baseUrl,
    authType: profile.auth.type,
    authHeader: profile.auth.header,
    framing: profile.stream.framing,
    models: profile.models,
    endpoints: Object.fromEntries(
      Object.entries(profile.endpoints)
        .filter(([, value]) => value && value.path)
        .map(([key, value]) => [key, `${value.method ?? 'POST'} ${value.path}`])
    ),
    uploadMode: profile.endpoints.upload.mode,
    publishedModels: (profile.models.length ? profile.models : []).slice(0, 8),
  };
}

/** Load the profile from disk. Returns null when the file simply does not exist. */
export function loadProtocolProfile(explicitPath = null) {
  const configured = explicitPath || process.env.QUICK_PROTOCOL_PROFILE || null;
  const file = configured || DEFAULT_PROFILE_PATH;
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (err) {
    if (err.code === 'ENOENT') {
      // An explicitly requested profile that does not exist must never silently fall back
      // to the synthetic adapter: the operator asked for live.
      if (configured) {
        throw fail('PROFILE_NOT_FOUND', `Protocol profile not found at ${file}; refusing to fall back to the synthetic adapter`);
      }
      return null;
    }
    throw fail('PROFILE_UNREADABLE', `Cannot stat protocol profile: ${err.message}`);
  }
  if (stat.isSymbolicLink()) throw fail('PROFILE_UNSAFE', 'Protocol profile must not be a symlink');

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw fail('PROFILE_INVALID_JSON', `Protocol profile is not valid JSON: ${err.message}`);
  }

  const profile = normalizeProfile(raw);
  profile.sourceFile = file;
  return profile;
}

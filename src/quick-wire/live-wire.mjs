/**
 * Live wire codec + conversation API driven entirely by a protocol profile.
 * No upstream path, field name, or framing is hardcoded: Phase 0 data lands in the profile file.
 *
 * Fail-closed rules (deliberate, from the security review):
 *  - a missing thread/upload id aborts the turn instead of sending an empty id upstream
 *  - an HTML response body is classified as a WAF/challenge, never streamed as text
 *  - model attribution mismatch becomes `model_downgrade` before anything reaches the client
 *  - a stream that ends without the done marker and without any delta is `upstream_transient`
 */
import { readBoundedLines } from './wire-codec.mjs';
import { resolvePath, hasValue } from './json-path.mjs';
import net from 'node:net';
import { isPrivateOrReservedIp } from '../image-url.mjs';

const DEFAULT_HEADERS = { accept: 'application/json, text/event-stream' };

function substitute(value, vars) {
  if (typeof value === 'string') {
    const sole = value.match(/^\{\{(\w+)\}\}$/);
    if (sole) {
      const key = sole[1];
      return key in vars ? vars[key] : value;
    }
    return value.replace(/\{\{(\w+)\}\}/g, (_, key) => {
      const replacement = vars[key];
      if (replacement === undefined || replacement === null) return '';
      return typeof replacement === 'string' ? replacement : JSON.stringify(replacement);
    });
  }
  if (Array.isArray(value)) return value.map((item) => substitute(item, vars));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, vars)]));
  }
  return value;
}

function transcriptText(messages) {
  return (messages ?? [])
    .map((m) => `${String(m.role ?? 'user').toUpperCase()}: ${m.content ?? ''}`)
    .join('\n\n');
}

/** Presigned URLs are attacker-influenced: allow https (or loopback for tests) and public IPs only. */
function assertSafeUploadUrl(rawUrl, baseUrl) {
  let url;
  try {
    url = new URL(String(rawUrl));
  } catch {
    const err = new Error('Upstream returned an unparsable upload URL');
    err.code = 'PROFILE_UPLOAD_URL_INVALID';
    err.status = 502;
    throw err;
  }
  const base = new URL(baseUrl);
  const loopback = url.hostname === '127.0.0.1' || url.hostname === '::1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    const err = new Error(`Upload URL must be https (got ${url.protocol})`);
    err.code = 'PROFILE_UPLOAD_URL_INSECURE';
    err.status = 502;
    throw err;
  }
  if (net.isIP(url.hostname) && isPrivateOrReservedIp(url.hostname)) {
    const err = new Error(`Upload URL points at a private/reserved address: ${url.hostname}`);
    err.code = 'PROFILE_UPLOAD_URL_BLOCKED';
    err.status = 502;
    throw err;
  }
  return { url, sameOrigin: url.origin === base.origin };
}

export class LiveWireCodec {
  constructor(profile) {
    if (!profile) throw new TypeError('LiveWireCodec requires a protocol profile');
    this.profile = profile;
  }

  baseHeaders(credentials, extra = {}) {
    const headers = { ...DEFAULT_HEADERS, ...this.profile.headers, ...extra };
    const { auth } = this.profile;
    if (auth.type === 'bearer') {
      const token = credentials?.accessToken ?? '';
      headers[auth.header] = `${auth.prefix || ''}${token}`;
    } else if (auth.type === 'cookie') {
      headers.cookie = credentials?.cookieHeader ?? credentials?.cookie ?? '';
    }
    if (credentials?.csrfToken && !headers['x-csrf-token']) headers['x-csrf-token'] = String(credentials.csrfToken);
    return headers;
  }

  /** Encode the OpenAI-shaped turn into the captured upstream request. */
  encodeChatRequest(openAiReq, { threadId = null, credentials = {}, attachmentIds = [], proxyUrl = null } = {}) {
    const endpoint = this.profile.endpoints.chatSend;
    const attachments = attachmentIds.map((id) => ({ id }));
    const vars = {
      model: openAiReq.model,
      prompt: transcriptText(openAiReq.messages),
      messages: openAiReq.messages ?? [],
      system: (openAiReq.messages ?? []).find((m) => m.role === 'system')?.content ?? '',
      threadId: threadId ?? '',
      attachments,
      attachmentIds,
      stream: true,
    };

    const body = endpoint.body ? substitute(endpoint.body, vars) : { ...vars };

    return {
      url: `${this.profile.baseUrl}${substitute(endpoint.path, vars)}`,
      method: (endpoint.method ?? 'POST').toUpperCase(),
      headers: this.baseHeaders(credentials, {
        'content-type': 'application/json',
        ...(proxyUrl ? { 'x-quick-effective-proxy': proxyUrl } : {}),
      }),
      body: JSON.stringify(body),
      threadId,
      attachmentIds,
    };
  }

  /** Decode the captured stream framing into NormalizedStreamEvents. */
  async *decodeEventStream(bodyStream, opts = {}) {
    const { framing, dataPrefix, doneToken } = this.profile.stream;
    const paths = this.profile.stream;
    let sawDelta = false;
    let sawDone = false;

    const emit = (payload) => {
      const delta = paths.deltaPath ? resolvePath(payload, paths.deltaPath) : undefined;
      const model = paths.modelPath ? resolvePath(payload, paths.modelPath) : undefined;
      const errorValue = paths.errorPath ? resolvePath(payload, paths.errorPath) : undefined;

      if (hasValue(model)) {
        // Surface attribution once, before any text, so the provider can fail closed.
        if (!sawDelta) return [{ type: 'meta', resolvedModel: String(model) }, modelAware(delta)];
        return [modelAware(delta)];
      }

      if (hasValue(errorValue)) {
        return [{ type: 'error', error: this.streamError(payload, errorValue) }];
      }

      if (paths.donePath && hasValue(resolvePath(payload, paths.donePath))) {
        sawDone = true;
        return [{ type: 'done' }];
      }

      function modelAware(value) {
        if (hasValue(value) && String(value).length > 0) {
          sawDelta = true;
          return { type: 'delta', text: String(value) };
        }
        return null;
      }

      return [];
    };

    for await (const line of readBoundedLines(bodyStream, opts)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(':')) continue;

      let payload = null;
      if (framing === 'sse') {
        if (!trimmed.startsWith(dataPrefix)) continue;
        const raw = trimmed.slice(dataPrefix.length).trim();
        if (!raw) continue;
        if (raw === doneToken) {
          sawDone = true;
          yield { type: 'done' };
          break;
        }
        try {
          payload = JSON.parse(raw);
        } catch {
          yield {
            type: 'error',
            error: {
              category: 'upstream_transient',
              retryable: true,
              status: 502,
              code: 'MALFORMED_STREAM_JSON',
              message: 'Upstream emitted a non-JSON data frame',
            },
          };
          return;
        }
      } else {
        try {
          payload = JSON.parse(trimmed);
        } catch {
          continue;
        }
      }

      const events = emit(payload);
      let stop = false;
      for (const event of events) {
        if (!event) continue;
        if (event.type === 'done') {
          sawDone = true;
          yield event;
          stop = true;
          break;
        }
        yield event;
      }
      if (stop) break;
    }

    if (!sawDone) {
      if (!sawDelta) {
        yield {
          type: 'error',
          error: {
            category: 'upstream_transient',
            retryable: true,
            status: 502,
            code: 'EMPTY_UPSTREAM_RESPONSE',
            message: 'Upstream closed the stream without any delta or done marker',
          },
        };
      } else {
        yield { type: 'incomplete', reason: 'PROFILE_EOF_WITHOUT_DONE' };
      }
    }
  }

  streamError(payload, errorValue) {
    const message = this.profile.stream.messagePath
      ? String(resolvePath(payload, this.profile.stream.messagePath) ?? errorValue)
      : String(errorValue);
    const code = typeof errorValue === 'string' ? errorValue : 'UPSTREAM_STREAM_ERROR';
    return { category: 'upstream_transient', retryable: true, status: 502, code, message };
  }

  /**
   * Classify an HTTP error strictly from the profile's error table, then fall back to a
   * conservative status mapping. An HTML body is always treated as a challenge, never text.
   */
  classifyError(status, rawBody = '', headers = null) {
    const body = String(rawBody ?? '');
    const bodyLower = body.toLowerCase();
    const contentType = typeof headers?.get === 'function'
      ? String(headers.get('content-type') ?? '')
      : String(headers?.['content-type'] ?? '');

    for (const rule of this.profile.errors) {
      if (rule.status !== null && rule.status !== status) continue;
      if (rule.bodyRegex) {
        let re;
        try {
          re = new RegExp(rule.bodyRegex, 'i');
        } catch {
          continue;
        }
        if (!re.test(body)) continue;
      }
      if (rule.header) {
        const value = typeof headers?.get === 'function' ? headers.get(rule.header) : headers?.[rule.header];
        if (!value) continue;
      }
      return {
        category: rule.category,
        retryable: rule.retryable,
        status,
        code: rule.code ?? `UPSTREAM_HTTP_${status}`,
        message: body.slice(0, 240) || `Upstream HTTP ${status}`,
      };
    }

    if (contentType.includes('text/html') || bodyLower.includes('<html')) {
      return {
        category: 'waf_challenge',
        retryable: true,
        status: status || 403,
        code: 'UPSTREAM_CHALLENGE_HTML',
        message: 'Upstream returned an HTML challenge/block page instead of an API response',
      };
    }
    if (status === 401) {
      return { category: 'auth_expired', retryable: true, status, code: 'UPSTREAM_AUTH_EXPIRED', message: 'Upstream session expired' };
    }
    if (status === 429) {
      return { category: 'quota', retryable: true, status, code: 'UPSTREAM_QUOTA_EXHAUSTED', message: 'Upstream rate limited' };
    }
    if (status === 403) {
      return { category: 'waf_challenge', retryable: true, status, code: 'UPSTREAM_FORBIDDEN', message: 'Upstream refused the request' };
    }
    if (status >= 400 && status < 500) {
      return { category: 'invalid_request', retryable: false, status, code: 'UPSTREAM_INVALID_REQUEST', message: body.slice(0, 240) || `Upstream HTTP ${status}` };
    }
    return { category: 'upstream_transient', retryable: true, status: status || 502, code: 'UPSTREAM_TRANSIENT_ERROR', message: `Upstream HTTP ${status || 502}` };
  }
}

export class LiveConversationApi {
  constructor(profile, { fetchImpl = fetch } = {}) {
    if (!profile) throw new TypeError('LiveConversationApi requires a protocol profile');
    this.profile = profile;
    this.fetch = fetchImpl;
    this.codec = new LiveWireCodec(profile);
  }

  async createThread(credentials, { signal } = {}) {
    const endpoint = this.profile.endpoints.threadCreate;
    if (!endpoint) return null; // upstream is stateless: no thread to create

    const res = await this.fetch(`${this.profile.baseUrl}${endpoint.path}`, {
      method: (endpoint.method ?? 'POST').toUpperCase(),
      headers: this.codec.baseHeaders(credentials, { 'content-type': 'application/json' }),
      body: endpoint.body ? JSON.stringify(endpoint.body) : undefined,
      signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`Thread creation failed (HTTP ${res.status})`);
      Object.assign(err, this.codec.classifyError(res.status, text, res.headers));
      throw err;
    }
    const payload = await res.json().catch(() => null);
    const id = endpoint.idPath ? resolvePath(payload, endpoint.idPath) : payload?.id;
    if (!hasValue(id) || String(id) === '') {
      const err = new Error(`Protocol profile could not extract a thread id via "${endpoint.idPath ?? 'id'}"`);
      err.code = 'PROFILE_THREAD_ID_MISSING';
      err.status = 502;
      throw err;
    }
    return String(id);
  }

  async deleteThread(credentials, threadId, { signal } = {}) {
    const endpoint = this.profile.endpoints.threadDelete;
    if (!endpoint || !threadId) return false;
    const url = `${this.profile.baseUrl}${substitute(endpoint.path, { threadId })}`;
    const res = await this.fetch(url, {
      method: (endpoint.method ?? 'DELETE').toUpperCase(),
      headers: this.codec.baseHeaders(credentials),
      signal,
    });
    return res.ok;
  }

  async uploadAttachment(credentials, image, { signal } = {}) {
    const upload = this.profile.endpoints.upload;
    if (!upload || upload.mode === 'none') {
      // Upstream has no attachment API: hand back a stable local reference.
      return `inline_${image.sha256.slice(0, 16)}`;
    }

    if (upload.mode === 'presigned') {
      const initRes = await this.fetch(`${this.profile.baseUrl}${upload.initPath}`, {
        method: upload.method,
        headers: this.codec.baseHeaders(credentials, { 'content-type': 'application/json' }),
        body: JSON.stringify({ filename: `image.${image.mimeType.split('/')[1] ?? 'bin'}`, contentType: image.mimeType, size: image.bytes }),
        signal,
      });
      if (!initRes.ok) {
        const err = new Error(`Attachment init failed (HTTP ${initRes.status})`);
        err.status = initRes.status;
        err.code = 'UPSTREAM_UPLOAD_INIT_FAILED';
        throw err;
      }
      const init = await initRes.json().catch(() => null);
      const putUrl = upload.putUrlPath ? resolvePath(init, upload.putUrlPath) : init?.uploadUrl;
      const id = upload.idPath ? resolvePath(init, upload.idPath) : init?.fileId;
      if (!hasValue(putUrl) || !hasValue(id)) {
        const err = new Error('Protocol profile could not extract uploadUrl/id from the init response');
        err.code = 'PROFILE_UPLOAD_SHAPE_MISSING';
        err.status = 502;
        throw err;
      }
      // Never forward credentials to a foreign origin (S3 presign) and never follow redirects.
      const { url: targetUrl, sameOrigin } = assertSafeUploadUrl(putUrl, this.profile.baseUrl);
      const put = await this.fetch(targetUrl.toString(), {
        method: 'PUT',
        headers: {
          'content-type': image.mimeType,
          ...(sameOrigin ? this.codec.baseHeaders(credentials) : {}),
        },
        body: image.buffer,
        redirect: 'error',
        signal,
      });
      if (!put.ok) {
        const err = new Error(`Attachment upload failed (HTTP ${put.status})`);
        err.status = put.status;
        err.code = 'UPSTREAM_UPLOAD_FAILED';
        throw err;
      }
      return String(id);
    }

    // multipart
    const form = new FormData();
    form.set(upload.fileField, new Blob([image.buffer], { type: image.mimeType }), `image.${image.mimeType.split('/')[1] ?? 'bin'}`);
    const res = await this.fetch(`${this.profile.baseUrl}${upload.initPath}`, {
      method: upload.method,
      headers: this.codec.baseHeaders(credentials),
      body: form,
      signal,
    });
    if (!res.ok) {
      const err = new Error(`Attachment upload failed (HTTP ${res.status})`);
      err.status = res.status;
      err.code = 'UPSTREAM_UPLOAD_FAILED';
      throw err;
    }
    const payload = await res.json().catch(() => null);
    const id = upload.idPath ? resolvePath(payload, upload.idPath) : payload?.id;
    if (!hasValue(id)) {
      const err = new Error('Protocol profile could not extract an attachment id from the upload response');
      err.code = 'PROFILE_UPLOAD_SHAPE_MISSING';
      err.status = 502;
      throw err;
    }
    return String(id);
  }

  async probeHealth(credentials, { signal } = {}) {
    const endpoint = this.profile.endpoints.quota;
    if (!endpoint) return { valid: Boolean(credentials?.accessToken || credentials?.cookieHeader), tier: 'unknown', quota: null };
    const res = await this.fetch(`${this.profile.baseUrl}${endpoint.path}`, {
      method: (endpoint.method ?? 'GET').toUpperCase(),
      headers: this.codec.baseHeaders(credentials),
      signal,
    });
    if (!res.ok) return { valid: false, tier: 'unknown', quota: null };
    const payload = await res.json().catch(() => null);
    const tier = endpoint.tierPath ? resolvePath(payload, endpoint.tierPath) : payload?.tier;
    return { valid: true, tier: hasValue(tier) ? String(tier) : 'unknown', quota: payload ?? null };
  }
}

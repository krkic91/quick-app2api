/**
 * Base wire codec, error taxonomy classifier, and bounded stream reader.
 * Strictly separates 401 Auth vs 403 WAF vs 429 Quota and enforces hard
 * memory/frame/timeout limits on upstream streams.
 */

export const DEFAULT_STREAM_LIMITS = Object.freeze({
  maxFrameBytes: 1024 * 1024,       // 1 MiB per frame
  maxBufferBytes: 8 * 1024 * 1024,  // 8 MiB unread buffer
  maxFramesPerTurn: 4096,           // 4,096 frames per turn
  maxTotalBytes: 256 * 1024 * 1024, // 256 MiB total per turn
  firstByteTimeoutMs: 30_000,
  idleTimeoutMs: 30_000,
});

/**
 * @typedef {Object} ClassifiedError
 * @property {'auth_expired'|'waf_challenge'|'quota'|'invalid_request'|'upstream_transient'|'model_downgrade'|'stream_limit'|'timeout'|'fatal'} category
 * @property {boolean} retryable
 * @property {number} status
 * @property {string} code
 * @property {string} message
 * @property {number} [retryAfterMs]
 */

/**
 * @typedef {Object} NormalizedStreamEvent
 * @property {'meta'|'delta'|'reasoning'|'usage'|'error'|'done'|'incomplete'} type
 * @property {string} [text]
 * @property {string} [resolvedModel]
 * @property {{ promptTokens: number, completionTokens: number }} [usage]
 * @property {ClassifiedError} [error]
 * @property {string} [reason]
 */

export function makeWireError(code, message, extra = {}) {
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

/**
 * Parse Retry-After header (seconds or HTTP-date) into bounded milliseconds.
 * @param {Headers | Record<string, string> | null | undefined} headers
 * @returns {number | undefined}
 */
export function parseRetryAfterMs(headers) {
  if (!headers) return undefined;
  const raw = typeof headers.get === 'function'
    ? headers.get('retry-after')
    : headers['retry-after'] ?? headers['Retry-After'];
  if (!raw) return undefined;
  const sec = Number(raw);
  if (Number.isFinite(sec) && sec >= 0) {
    return Math.min(Math.round(sec * 1000), 300_000);
  }
  const parsed = Date.parse(raw);
  if (Number.isFinite(parsed)) {
    return Math.min(Math.max(0, parsed - Date.now()), 300_000);
  }
  return undefined;
}

/**
 * Read a ReadableStream<Uint8Array> line-by-line with strict byte, frame,
 * first-byte timeout, and idle timeout guards.
 *
 * @param {ReadableStream<Uint8Array>} bodyStream
 * @param {Partial<typeof DEFAULT_STREAM_LIMITS> & { signal?: AbortSignal }} [opts]
 * @returns {AsyncGenerator<string>}
 */
export async function* readBoundedLines(bodyStream, opts = {}) {
  const limits = {
    ...DEFAULT_STREAM_LIMITS,
    ...opts,
  };
  const reader = bodyStream.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let buffer = '';
  let bufferBytes = 0;
  let totalBytes = 0;
  let frameCount = 0;
  let receivedFirstChunk = false;

  const readWithTimeout = async (timeoutMs, timeoutCode) => {
    if (opts.signal?.aborted) {
      throw makeWireError('REQUEST_CANCELLED', 'Upstream stream cancelled', {
        category: 'fatal',
        retryable: false,
        status: 499,
      });
    }
    let timer;
    let onAbort;
    const racers = [reader.read()];

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      racers.push(
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(
              makeWireError(timeoutCode, `Upstream stream timed out (${timeoutCode})`, {
                category: 'timeout',
                retryable: true,
                status: 504,
              })
            );
          }, timeoutMs);
          timer.unref?.();
        })
      );
    }

    if (opts.signal) {
      racers.push(
        new Promise((_, reject) => {
          onAbort = () => {
            reject(
              makeWireError('REQUEST_CANCELLED', 'Upstream stream cancelled', {
                category: 'fatal',
                retryable: false,
                status: 499,
              })
            );
          };
          opts.signal.addEventListener('abort', onAbort, { once: true });
        })
      );
    }

    try {
      return await Promise.race(racers);
    } finally {
      if (timer) clearTimeout(timer);
      if (onAbort && opts.signal) opts.signal.removeEventListener('abort', onAbort);
    }
  };

  try {
    while (true) {
      const timeoutMs = receivedFirstChunk ? limits.idleTimeoutMs : limits.firstByteTimeoutMs;
      const timeoutCode = receivedFirstChunk ? 'STREAM_IDLE_TIMEOUT' : 'STREAM_FIRST_BYTE_TIMEOUT';
      const { value, done } = await readWithTimeout(timeoutMs, timeoutCode);

      if (done) break;
      if (!value || value.byteLength === 0) continue;

      receivedFirstChunk = true;
      totalBytes += value.byteLength;
      if (totalBytes > limits.maxTotalBytes) {
        throw makeWireError('STREAM_TOTAL_LIMIT', 'Upstream stream exceeded maxTotalBytes', {
          category: 'stream_limit',
          retryable: false,
          status: 502,
        });
      }

      bufferBytes += value.byteLength;
      if (bufferBytes > limits.maxBufferBytes) {
        throw makeWireError('STREAM_BUFFER_LIMIT', 'Upstream unread buffer exceeded maxBufferBytes', {
          category: 'stream_limit',
          retryable: false,
          status: 502,
        });
      }

      buffer += decoder.decode(value, { stream: true });

      let nlIndex;
      while ((nlIndex = buffer.indexOf('\n')) !== -1) {
        let line = buffer.slice(0, nlIndex);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        buffer = buffer.slice(nlIndex + 1);
        bufferBytes = Buffer.byteLength(buffer, 'utf8');

        const lineBytes = Buffer.byteLength(line, 'utf8');
        if (lineBytes > limits.maxFrameBytes) {
          throw makeWireError('STREAM_FRAME_LIMIT', 'Upstream frame exceeded maxFrameBytes', {
            category: 'stream_limit',
            retryable: false,
            status: 502,
          });
        }
        frameCount += 1;
        if (frameCount > limits.maxFramesPerTurn) {
          throw makeWireError('STREAM_FRAME_COUNT_LIMIT', 'Upstream exceeded maxFramesPerTurn', {
            category: 'stream_limit',
            retryable: false,
            status: 502,
          });
        }
        yield line;
      }
    }

    const tail = buffer + decoder.decode();
    if (tail.length > 0) {
      const tailBytes = Buffer.byteLength(tail, 'utf8');
      if (tailBytes > limits.maxFrameBytes) {
        throw makeWireError('STREAM_FRAME_LIMIT', 'Upstream trailing frame exceeded maxFrameBytes', {
          category: 'stream_limit',
          retryable: false,
          status: 502,
        });
      }
      frameCount += 1;
      if (frameCount > limits.maxFramesPerTurn) {
        throw makeWireError('STREAM_FRAME_COUNT_LIMIT', 'Upstream exceeded maxFramesPerTurn', {
          category: 'stream_limit',
          retryable: false,
          status: 502,
        });
      }
      yield tail.endsWith('\r') ? tail.slice(0, -1) : tail;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore cancellation error on already-closed stream
    }
  }
}

export class WireCodec {
  /**
   * Encode normalized OpenAI chat request into upstream wire request.
   * @param {Object} _openAiReq
   * @param {{ threadId?: string, credentials: Object, attachmentIds?: string[] }} _context
   * @returns {{ url: string, method: string, headers: Record<string, string>, body: string }}
   */
  encodeChatRequest(_openAiReq, _context) {
    throw new Error('NotImplementedError: encodeChatRequest');
  }

  /**
   * Decode upstream response stream into NormalizedStreamEvents with hard bounds.
   * @param {ReadableStream<Uint8Array>} _bodyStream
   * @param {Partial<typeof DEFAULT_STREAM_LIMITS> & { signal?: AbortSignal }} [_opts]
   * @returns {AsyncGenerator<NormalizedStreamEvent>}
   */
  async *decodeEventStream(_bodyStream, _opts = {}) {
    throw new Error('NotImplementedError: decodeEventStream');
  }

  /**
   * Strictly classify upstream HTTP errors.
   * - 401: auth_expired (triggers single-flight refresh)
   * - 403 / 202 WAF challenge: waf_challenge (failover to another account/proxy; NEVER refreshes token)
   * - 429: quota (failover)
   * - 4xx (other): invalid_request (non-retryable)
   * - 5xx: upstream_transient (retryable failover)
   *
   * @param {number} status
   * @param {string} rawBody
   * @param {Headers | Record<string, string> | null} [headers]
   * @returns {ClassifiedError}
   */
  classifyError(status, rawBody = '', headers = null) {
    const bodyLower = String(rawBody ?? '').toLowerCase();
    const wafAction = typeof headers?.get === 'function'
      ? headers.get('x-amzn-waf-action')
      : headers?.['x-amzn-waf-action'];

    if (
      wafAction ||
      status === 202 ||
      (status === 403 &&
        (
          bodyLower.includes('aws-waf') ||
          bodyLower.includes('cloudfront') ||
          bodyLower.includes('captcha') ||
          bodyLower.includes('challenge') ||
          bodyLower.includes('<html') ||
          !bodyLower.includes('token_expired')
        ))
    ) {
      return {
        category: 'waf_challenge',
        retryable: true,
        status: status || 403,
        code: 'UPSTREAM_WAF_CHALLENGE',
        message: 'Upstream blocked or challenged request (WAF/CloudFront/Forbidden)',
      };
    }

    if (status === 401) {
      return {
        category: 'auth_expired',
        retryable: true,
        status: 401,
        code: 'UPSTREAM_AUTH_EXPIRED',
        message: 'Upstream session unauthorized or expired',
      };
    }

    if (status === 429) {
      return {
        category: 'quota',
        retryable: true,
        status: 429,
        code: 'UPSTREAM_QUOTA_EXHAUSTED',
        retryAfterMs: parseRetryAfterMs(headers) ?? 30_000,
        message: 'Upstream rate limit or quota exceeded',
      };
    }

    if (status >= 400 && status < 500) {
      return {
        category: 'invalid_request',
        retryable: false,
        status,
        code: 'UPSTREAM_INVALID_REQUEST',
        message: String(rawBody || `Upstream client error ${status}`).slice(0, 240),
      };
    }

    return {
      category: 'upstream_transient',
      retryable: true,
      status: status || 502,
      code: 'UPSTREAM_TRANSIENT_ERROR',
      message: `Upstream transient HTTP ${status || 502}`,
    };
  }
}

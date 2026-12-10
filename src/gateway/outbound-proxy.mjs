/**
 * Global & per-account outbound proxy validation and secret-redacted display.
 * Ensures credentials embedded in proxy URLs are never leaked in logs, telemetry, or Admin APIs.
 */

const ALLOWED_PROXY_PROTOCOLS = new Set(['http:', 'https:', 'socks5:', 'socks5h:']);

export function validateProxyUrl(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw !== 'string') {
    const err = new Error('Proxy URL must be a string');
    err.code = 'INVALID_PROXY_URL';
    err.status = 400;
    throw err;
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 2048) {
    const err = new Error('Proxy URL exceeds maximum length (2048)');
    err.code = 'INVALID_PROXY_URL';
    err.status = 400;
    throw err;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    const err = new Error('Malformed proxy URL');
    err.code = 'INVALID_PROXY_URL';
    err.status = 400;
    throw err;
  }
  if (!ALLOWED_PROXY_PROTOCOLS.has(parsed.protocol)) {
    const err = new Error(`Unsupported proxy protocol: ${parsed.protocol}`);
    err.code = 'INVALID_PROXY_URL';
    err.status = 400;
    throw err;
  }
  if (!parsed.hostname) {
    const err = new Error('Proxy URL must include a hostname');
    err.code = 'INVALID_PROXY_URL';
    err.status = 400;
    throw err;
  }
  return parsed.toString();
}

export function redactProxyUrl(raw) {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) {
      parsed.username = parsed.username ? '***' : '';
      parsed.password = parsed.password ? '***' : '';
    }
    return parsed.toString();
  } catch {
    return '[invalid-proxy-url]';
  }
}

export function resolveEffectiveProxy(accountRecord, defaultProxyUrl = null) {
  return accountRecord?.proxyUrl || defaultProxyUrl || null;
}

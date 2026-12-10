import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { IMAGE_LIMITS, validateStaticImageBuffer } from './image-input.mjs';

const MAX_URL_BYTES = 8192;
const MAX_REDIRECTS = 3;
const DOWNLOAD_DEADLINE_MS = 30_000;

function makeUrlError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

/**
 * Check whether an IPv4 or IPv6 address belongs to a private, loopback, link-local,
 * cloud-metadata (169.254.169.254), multicast, or reserved range.
 */
export function isPrivateOrReservedIp(ip) {
  const normalized = String(ip || '').trim().toLowerCase();
  if (!normalized) return true;

  // Unwrap IPv4-mapped IPv6 ::ffff:a.b.c.d
  if (normalized.startsWith('::ffff:')) {
    const v4 = normalized.slice(7);
    if (net.isIP(v4) === 4) return isPrivateOrReservedIp(v4);
  }

  const kind = net.isIP(normalized);
  if (kind === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true;           // Link-local / Cloud Metadata
    if (a === 172 && b >= 16 && b <= 31) return true;  // RFC1918
    if (a === 192 && b === 168) return true;           // RFC1918
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;                         // Multicast / Reserved
    return false;
  }

  if (kind === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) return true; // Link-local
    if (normalized.startsWith('ff')) return true; // Multicast
    return false;
  }

  return true;
}

/**
 * Parse and strictly validate a public remote image URL (SSRF defense).
 */
export function validateRemoteImageUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || Buffer.byteLength(rawUrl, 'utf8') > MAX_URL_BYTES) {
    throw makeUrlError(400, 'INVALID_IMAGE_URL', 'Remote image URL is missing or exceeds 8 KiB');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw makeUrlError(400, 'INVALID_IMAGE_URL', 'Malformed remote image URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw makeUrlError(400, 'UNSUPPORTED_IMAGE_SCHEME', `Unsupported URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw makeUrlError(400, 'INVALID_IMAGE_URL', 'Remote image URL must not contain credentials or fragments');
  }
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw makeUrlError(400, 'UNSUPPORTED_IMAGE_PORT', 'Only standard ports 80 and 443 are allowed for remote images');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw makeUrlError(403, 'REMOTE_IMAGE_BLOCKED', `Blocked internal hostname: ${host}`);
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    throw makeUrlError(403, 'REMOTE_IMAGE_BLOCKED', `Blocked private/reserved IP: ${host}`);
  }
  return parsed;
}

/**
 * Issue a single HTTP/HTTPS GET pinned strictly to a pre-validated IP address.
 * Prevents DNS rebinding (TOCTOU) by bypassing a second OS DNS lookup while preserving
 * the original `Host` header and TLS SNI `servername`.
 */
export function pinnedHttpGet(urlObj, { pinnedIp, pinnedFamily, signal, maxBytes = IMAGE_LIMITS.maxImageBytes } = {}) {
  return new Promise((resolve, reject) => {
    const isHttps = urlObj.protocol === 'https:';
    const mod = isHttps ? https : http;
    const port = urlObj.port ? Number(urlObj.port) : (isHttps ? 443 : 80);

    const reqOpts = {
      protocol: urlObj.protocol,
      hostname: urlObj.hostname,
      port,
      path: `${urlObj.pathname}${urlObj.search}`,
      method: 'GET',
      headers: {
        host: urlObj.host,
        'user-agent': 'quick-app2api/0.2.0',
      },
      signal,
      ...(isHttps ? { servername: urlObj.hostname, rejectUnauthorized: true } : {}),
      lookup(_hostname, opts, cb) {
        const callback = typeof opts === 'function' ? opts : cb;
        if (typeof opts === 'object' && opts?.all) {
          callback(null, [{ address: pinnedIp, family: pinnedFamily }]);
          return;
        }
        callback(null, pinnedIp, pinnedFamily);
      },
    };

    const req = mod.request(reqOpts, (res) => {
      const status = res.statusCode ?? 0;
      const headers = {
        get(name) {
          const val = res.headers[String(name).toLowerCase()];
          return Array.isArray(val) ? val.join(', ') : (val ?? null);
        },
      };

      if (status >= 300 && status < 400) {
        res.resume();
        resolve({ status, headers, buffer: null });
        return;
      }

      if (status < 200 || status >= 300) {
        res.resume();
        resolve({ status, headers, buffer: null });
        return;
      }

      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.byteLength;
        if (total > maxBytes) {
          req.destroy(makeUrlError(413, 'IMAGE_SIZE_LIMIT', `Remote image exceeded ${maxBytes} bytes`));
          return;
        }
        chunks.push(Buffer.from(chunk));
      });
      res.on('end', () => {
        resolve({ status, headers, buffer: Buffer.concat(chunks) });
      });
      res.on('error', reject);
    });

    req.on('error', reject);
    req.end();
  });
}

/**
 * Download a remote image with opt-in gate, DNS pinning (no TOCTOU rebinding),
 * redirect revalidation per hop, HTTPS->HTTP downgrade prevention, and size/format verification.
 */
export async function downloadRemoteImage(rawUrl, {
  allowRemoteImages = false,
  lookup = dns.lookup,
  fetchImpl = null,
  pinnedRequestImpl = pinnedHttpGet,
  deadlineMs = DOWNLOAD_DEADLINE_MS,
} = {}) {
  if (!allowRemoteImages) {
    throw makeUrlError(403, 'REMOTE_IMAGES_DISABLED', 'Remote image URLs are disabled in gateway settings');
  }

  let currentUrl = validateRemoteImageUrl(rawUrl);
  const signal = AbortSignal.timeout(deadlineMs);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const hostname = currentUrl.hostname;
    let pinnedIp = hostname;
    let pinnedFamily = net.isIP(hostname);

    if (!pinnedFamily) {
      const records = await lookup(hostname, { all: true });
      if (!Array.isArray(records) || records.length === 0) {
        throw makeUrlError(502, 'REMOTE_IMAGE_DNS_FAILED', `Could not resolve hostname: ${hostname}`);
      }
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
          throw makeUrlError(403, 'REMOTE_IMAGE_BLOCKED', `Hostname ${hostname} resolved to blocked IP ${rec.address}`);
        }
      }
      pinnedIp = records[0].address;
      pinnedFamily = records[0].family || net.isIP(pinnedIp) || 4;
    }

    let status;
    let headers;
    let bodyBuffer = null;

    if (typeof fetchImpl === 'function') {
      // Test-injected fetch path (receives pinnedIp metadata for assertion)
      const res = await fetchImpl(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal,
        pinnedIp,
        pinnedFamily,
      });
      status = res.status;
      headers = res.headers;
      if (status >= 200 && status < 300 && res.body) {
        const chunks = [];
        let total = 0;
        for await (const chunk of res.body) {
          total += chunk.byteLength;
          if (total > IMAGE_LIMITS.maxImageBytes) {
            throw makeUrlError(413, 'IMAGE_SIZE_LIMIT', `Remote image exceeded ${IMAGE_LIMITS.maxImageBytes} bytes`);
          }
          chunks.push(Buffer.from(chunk));
        }
        bodyBuffer = Buffer.concat(chunks);
      }
    } else {
      // Production zero-dep path: pinned node:http/https connection with custom lookup (zero DNS rebinding)
      const out = await pinnedRequestImpl(currentUrl, {
        pinnedIp,
        pinnedFamily,
        signal,
        maxBytes: IMAGE_LIMITS.maxImageBytes,
      });
      status = out.status;
      headers = out.headers;
      bodyBuffer = out.buffer;
    }

    if (status >= 300 && status < 400) {
      const loc = headers?.get?.('location');
      if (!loc || hop === MAX_REDIRECTS) {
        throw makeUrlError(502, 'REMOTE_IMAGE_REDIRECT_LIMIT', 'Too many or invalid redirects while fetching remote image');
      }
      const nextUrl = validateRemoteImageUrl(new URL(loc, currentUrl).toString());
      if (currentUrl.protocol === 'https:' && nextUrl.protocol === 'http:') {
        throw makeUrlError(403, 'REMOTE_IMAGE_DOWNGRADE_BLOCKED', 'HTTPS to HTTP redirect downgrade is forbidden');
      }
      currentUrl = nextUrl;
      continue;
    }

    if (status < 200 || status >= 300 || !bodyBuffer) {
      throw makeUrlError(502, 'REMOTE_IMAGE_FETCH_FAILED', `Remote image HTTP ${status}`);
    }

    return validateStaticImageBuffer(bodyBuffer);
  }

  throw makeUrlError(502, 'REMOTE_IMAGE_REDIRECT_LIMIT', 'Remote image redirect limit exceeded');
}

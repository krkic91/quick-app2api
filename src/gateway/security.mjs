import crypto from 'node:crypto';

export const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
export const ADMIN_MAX_SESSIONS = 256;
export const LOGIN_RATE_WINDOW_MS = 60_000;
export const LOGIN_RATE_MAX_ATTEMPTS = 8;
export const ADMIN_COOKIE_NAME = 'quick_gateway_admin_session';

export function constantTimeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ''), 'utf8');
  const bufB = Buffer.from(String(b ?? ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function isLoopbackHost(host) {
  if (!host) return false;
  const h = String(host).toLowerCase().trim();
  return h === '127.0.0.1' || h === '::1' || h === '[::1]' || h === 'localhost';
}

/**
 * True only for real loopback peer addresses (127.0.0.0/8 or ::1), including
 * IPv4-mapped IPv6. Used to gate the passwordless admin bootstrap on the
 * actual socket peer rather than a spoofable Host header.
 */
export function isLoopbackAddress(address) {
  if (!address || typeof address !== 'string') return false;
  const addr = address.toLowerCase().trim();
  if (addr === '::1' || addr === '0:0:0:0:0:0:0:1') return true;
  if (addr.startsWith('::ffff:')) {
    const v4 = addr.slice('::ffff:'.length);
    return v4.startsWith('127.');
  }
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(addr);
}

export function hashApiKey(secret) {
  return crypto.createHash('sha256').update(String(secret), 'utf8').digest('hex');
}

export function generateApiKeySecret() {
  return `qk_live_${crypto.randomBytes(24).toString('base64url')}`;
}

/**
 * Admin & Gateway security boundary:
 * - Separate HttpOnly + SameSite=Strict session cookies for `/admin/api/*` (never accepted on `/v1/*` or `/mcp`).
 * - Exact Host & Origin verification + X-CSRF-Token checks on all mutating `/admin/api/*` requests.
 * - Loopback passwordless bootstrap when adminPassword is empty and listener is loopback-only.
 * - Login rate limiting (8 attempts / 60s / IP -> 429 LOGIN_RATE_LIMITED).
 */
export class AdminSecurity {
  constructor({
    adminPassword = '',
    allowRemote = false,
    publicOrigin = null,
    now = () => Date.now(),
  } = {}) {
    if (allowRemote && (!adminPassword || adminPassword.length < 12)) {
      throw new Error('Remote admin listener requires GATEWAY_ADMIN_PASSWORD with >= 12 characters');
    }
    this.adminPassword = adminPassword;
    this.allowRemote = allowRemote;
    this.publicOrigin = publicOrigin ? new URL(publicOrigin).origin : null;
    this.now = now;
    /** @type {Map<string, { id: string, csrfToken: string, expiresAt: number }>} */
    this.#sessions = new Map();
    /** @type {Map<string, number[]>} ip -> attempt timestamps */
    this.#loginAttempts = new Map();
  }

  #sessions;
  #loginAttempts;

  get passwordRequired() {
    return Boolean(this.adminPassword) || this.allowRemote;
  }

  #pruneSessions() {
    const t = this.now();
    for (const [id, sess] of this.#sessions.entries()) {
      if (t >= sess.expiresAt) this.#sessions.delete(id);
    }
  }

  createSession() {
    this.#pruneSessions();
    if (this.#sessions.size >= ADMIN_MAX_SESSIONS) {
      const oldest = this.#sessions.keys().next().value;
      if (oldest) this.#sessions.delete(oldest);
    }
    const id = crypto.randomBytes(24).toString('base64url');
    const csrfToken = crypto.randomBytes(24).toString('base64url');
    const session = { id, csrfToken, expiresAt: this.now() + ADMIN_SESSION_TTL_MS };
    this.#sessions.set(id, session);
    return session;
  }

  getSessionFromRequest(req) {
    this.#pruneSessions();
    const cookies = parseCookies(req.headers.cookie);
    const id = cookies[ADMIN_COOKIE_NAME];
    if (!id) return null;
    const session = this.#sessions.get(id);
    if (!session) return null;
    if (this.now() >= session.expiresAt) {
      this.#sessions.delete(id);
      return null;
    }
    return session;
  }

  destroySession(req) {
    const cookies = parseCookies(req.headers.cookie);
    const id = cookies[ADMIN_COOKIE_NAME];
    if (id) this.#sessions.delete(id);
  }

  buildSessionCookieHeader(session, { secure = false } = {}) {
    const parts = [
      `${ADMIN_COOKIE_NAME}=${encodeURIComponent(session.id)}`,
      'HttpOnly',
      'SameSite=Strict',
      'Path=/admin',
      `Max-Age=${Math.floor(ADMIN_SESSION_TTL_MS / 1000)}`,
    ];
    if (secure) parts.push('Secure');
    return parts.join('; ');
  }

  buildClearCookieHeader() {
    return `${ADMIN_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=0`;
  }

  verifyLogin(ip, password) {
    const key = String(ip || 'unknown');
    const t = this.now();
    const recent = (this.#loginAttempts.get(key) ?? []).filter((ts) => t - ts < LOGIN_RATE_WINDOW_MS);
    if (recent.length >= LOGIN_RATE_MAX_ATTEMPTS) {
      this.#loginAttempts.set(key, recent);
      const err = new Error('Too many admin login attempts; try again later');
      err.code = 'LOGIN_RATE_LIMITED';
      err.status = 429;
      throw err;
    }
    recent.push(t);
    this.#loginAttempts.set(key, recent);

    if (!this.passwordRequired) {
      return this.createSession();
    }
    if (!constantTimeEqual(password, this.adminPassword)) {
      const err = new Error('Invalid admin password');
      err.code = 'INVALID_ADMIN_PASSWORD';
      err.status = 401;
      throw err;
    }
    return this.createSession();
  }

  /**
   * Check Host & Origin headers against allowed loopback or configured publicOrigin.
   * Prevents DNS rebinding and cross-site request forgery.
   */
  assertAllowedOrigin(req, { requireOrigin = false } = {}) {
    const hostHeader = req.headers.host;
    if (!hostHeader || typeof hostHeader !== 'string' || hostHeader.includes(',')) {
      const err = new Error('Invalid or missing Host header');
      err.code = 'ORIGIN_REJECTED';
      err.status = 403;
      throw err;
    }

    let expectedHostOrigin;
    try {
      const scheme = this.publicOrigin ? new URL(this.publicOrigin).protocol : 'http:';
      expectedHostOrigin = new URL(`${scheme}//${hostHeader}`).origin;
    } catch {
      const err = new Error('Malformed Host header');
      err.code = 'ORIGIN_REJECTED';
      err.status = 403;
      throw err;
    }

    const hostName = new URL(expectedHostOrigin).hostname;
    if (!this.allowRemote && !isLoopbackHost(hostName)) {
      const err = new Error(`Non-loopback Host rejected: ${hostName}`);
      err.code = 'ORIGIN_REJECTED';
      err.status = 403;
      throw err;
    }

    const originHeader = req.headers.origin;
    if (!originHeader) {
      if (requireOrigin) {
        const err = new Error('Missing Origin header on sensitive request');
        err.code = 'ORIGIN_REJECTED';
        err.status = 403;
        throw err;
      }
      return;
    }

    const allowed = new Set([expectedHostOrigin]);
    if (this.publicOrigin) allowed.add(this.publicOrigin);
    if (!allowed.has(originHeader)) {
      const err = new Error(`Origin rejected: ${originHeader}`);
      err.code = 'ORIGIN_REJECTED';
      err.status = 403;
      throw err;
    }
  }
  /**
   * Passwordless loopback bootstrap guard (same intent as gemini-app2api):
   * - no admin password configured,
   * - the real socket peer is loopback (Host header alone is spoofable),
   * - Host/Origin pass the standard checks,
   * - the request is not a cross-site navigation/fetch.
   */
  canBootstrapPasswordless(req) {
    if (this.passwordRequired) return false;
    if (!isLoopbackAddress(req.socket?.remoteAddress)) return false;
    try {
      this.assertAllowedOrigin(req, { requireOrigin: false });
    } catch {
      return false;
    }
    const site = req.headers?.['sec-fetch-site'];
    if (site && site === 'cross-site') return false;
    if (site && !['same-origin', 'same-site', 'none'].includes(String(site))) return false;
    return true;
  }


  assertAdminAuthorized(req, { mutating = false } = {}) {
    this.assertAllowedOrigin(req, { requireOrigin: mutating });
    const session = this.getSessionFromRequest(req);
    if (!session) {
      const err = new Error('Admin session required');
      err.code = 'ADMIN_UNAUTHORIZED';
      err.status = 401;
      throw err;
    }
    if (mutating) {
      const csrf = req.headers['x-csrf-token'];
      if (!csrf || !constantTimeEqual(csrf, session.csrfToken)) {
        const err = new Error('Invalid or missing X-CSRF-Token');
        err.code = 'CSRF_REJECTED';
        err.status = 403;
        throw err;
      }
    }
    return session;
  }
}

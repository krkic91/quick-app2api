/**
 * Base contract for AWS Quick authentication and session refresh.
 * Concrete live adapters or offline synthetic adapters implement this interface.
 */

/**
 * @typedef {Object} SessionCredentials
 * @property {string} accountId
 * @property {string} [accessToken]
 * @property {string} [refreshToken]
 * @property {string} [cookieHeader]
 * @property {string} [csrfToken]
 * @property {number} [expiresAt]
 */

/**
 * Classify whether an error returned by the auth/OIDC refresh endpoint is a
 * permanent credential failure (requiring interactive re-authentication)
 * versus a transient network/5xx/timeout failure.
 *
 * @param {any} err
 * @returns {boolean}
 */
export function isPermanentAuthRefreshError(err) {
  if (!err) return false;
  if (err.permanentAuth === true) return true;
  if (err.permanentAuth === false) return false;

  const status = Number(err.status ?? err.statusCode ?? 0);
  const code = String(err.code ?? '').toLowerCase();
  const body = String(err.body ?? err.message ?? '').toLowerCase();

  if (status === 401 || status === 403) {
    return true;
  }
  if (
    status === 400 &&
    (
      code === 'invalid_grant' ||
      code === 'unauthorized_client' ||
      body.includes('invalid_grant') ||
      body.includes('refresh token') ||
      body.includes('revoked')
    )
  ) {
    return true;
  }
  if (code === 'invalid_grant' || code === 'refresh_token_revoked') {
    return true;
  }
  return false;
}

export class AuthFlow {
  /**
   * @param {{ fetchImpl?: typeof fetch, baseUrl?: string }} [deps]
   */
  constructor({ fetchImpl = fetch, baseUrl = 'https://quick.aws.com' } = {}) {
    this.fetch = fetchImpl;
    this.baseUrl = baseUrl;
  }

  /**
   * Refresh credentials for an account.
   * Throw an Error with `{ status, code, permanentAuth }` on failure.
   * @param {SessionCredentials} _creds
   * @param {{ signal?: AbortSignal }} [_opts]
   * @returns {Promise<SessionCredentials>}
   */
  async refreshSession(_creds, _opts = {}) {
    throw new Error('NotImplementedError: refreshSession must be implemented by concrete or synthetic adapter');
  }

  /**
   * Read-only session/plan check (never triggers generation).
   * @param {SessionCredentials} _creds
   * @param {{ signal?: AbortSignal }} [_opts]
   * @returns {Promise<{ valid: boolean, tier?: string, quota?: Object | null }>}
   */
  async probeHealth(_creds, _opts = {}) {
    throw new Error('NotImplementedError: probeHealth must be implemented by concrete or synthetic adapter');
  }
}

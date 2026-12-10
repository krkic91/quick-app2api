/**
 * Base contract for ephemeral thread/conversation lifecycle on AWS Quick.
 */
export class ConversationApi {
  /**
   * @param {{ fetchImpl?: typeof fetch, baseUrl?: string }} [deps]
   */
  constructor({ fetchImpl = fetch, baseUrl = 'https://quick.aws.com' } = {}) {
    this.fetch = fetchImpl;
    this.baseUrl = baseUrl;
  }

  /**
   * Create a fresh conversation/thread for stateless full-history replay.
   * @param {import('./auth-flow.mjs').SessionCredentials} _creds
   * @param {{ signal?: AbortSignal }} [_opts]
   * @returns {Promise<string>}
   */
  async createThread(_creds, _opts = {}) {
    throw new Error('NotImplementedError: createThread');
  }

  /**
   * Best-effort cleanup of an ephemeral thread. Callers MUST pass an AbortSignal
   * (e.g., AbortSignal.timeout(3000)) so cleanup never hangs sockets.
   * @param {import('./auth-flow.mjs').SessionCredentials} _creds
   * @param {string} _threadId
   * @param {{ signal?: AbortSignal }} [_opts]
   * @returns {Promise<boolean>}
   */
  async deleteThread(_creds, _threadId, _opts = {}) {
    throw new Error('NotImplementedError: deleteThread');
  }
}

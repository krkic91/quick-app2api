import { AccountManager } from '../../src/gateway/accounts.mjs';
import { AccountPool } from '../../src/gateway/pool.mjs';
import { QuickProvider } from '../../src/quick-provider.mjs';
import { CANONICAL_MODELS } from '../../src/gateway/state.mjs';
import { createSyntheticQuickSuite } from '../../src/quick-wire/synthetic-adapter.mjs';

/**
 * Standalone in-process Pi extension (`pi-quick-app`).
 * Runs directly inside Pi without requiring a separate HTTP gateway server.
 */
export function createPiQuickExtension({ suite = createSyntheticQuickSuite(), account = null } = {}) {
  const accounts = new AccountManager({ authFlow: suite.authFlow });
  let initialized = false;

  const ensureAccount = async () => {
    if (initialized) return;
    initialized = true;
    await accounts.addAccount(account?.accountId ?? 'pi-local-account', {
      label: account?.label ?? 'Pi Local Account',
      credentials: account?.credentials ?? { accessToken: 'pi-local-token' },
    });
  };

  const pool = new AccountPool({ accounts, maxConcurrent: 4 });
  const provider = new QuickProvider({
    pool,
    codec: suite.codec,
    conversationApi: suite.conversationApi,
    fetchImpl: suite.fetchImpl,
  });

  return {
    id: 'quick-app',
    name: 'AWS Quick (In-Process)',
    models: Object.values(CANONICAL_MODELS).map((m) => ({
      id: m.id,
      contextWindow: m.contextWindow,
    })),
    async *stream({ model = 'quick-standard', messages, images = [], signal } = {}) {
      await ensureAccount();
      yield* provider.streamCompletion({ model, messages, images }, { signal, ephemeral: true });
    },
    async quota() {
      await ensureAccount();
      return pool.getReadiness();
    },
  };
}

export default createPiQuickExtension;

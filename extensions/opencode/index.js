import { createPiQuickExtension } from '../pi/index.js';

/**
 * Standalone OpenCode plugin (`opencode-quick-app`, V1/V2 compatible).
 */
export function createOpenCodePlugin(opts = {}) {
  const core = createPiQuickExtension(opts);
  return {
    name: 'opencode-quick-app',
    providerId: 'quick-app',
    models: core.models,
    stream: core.stream,
    quota: core.quota,
  };
}

export default createOpenCodePlugin;

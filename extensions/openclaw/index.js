import { createPiQuickExtension } from '../pi/index.js';

/**
 * Standalone OpenClaw plugin (`openclaw-quick-app`).
 */
export function createOpenClawPlugin(opts = {}) {
  const core = createPiQuickExtension(opts);
  return {
    id: 'openclaw-quick-app',
    provider: 'quick-app',
    listModels: () => core.models,
    stream: core.stream,
    usage: core.quota,
  };
}

export default createOpenClawPlugin;

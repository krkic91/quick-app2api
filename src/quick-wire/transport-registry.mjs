/**
 * Transport selection for the gateway.
 *
 * Three modes, highest priority first:
 *   1. `quick-live`  — verified AWS Quick WebSocket protocol (cookie + wsUrl from the vault).
 *   2. `live-profile`— profile-driven JSON/SSE/NDJSON upstream from a captured `protocol.json`.
 *   3. `synthetic`   — deterministic offline adapter (default; zero network).
 *
 * Precedence rules (fail-closed, no silent downgrade):
 *   - `QUICK_LIVE=1` forces quick-live and *refuses to boot* without a cookie → no hidden fallback.
 *   - `QUICK_LIVE=0` disables quick-live even when a cookie exists (profile/synthetic still apply).
 *   - unset: quick-live when a browser session exists, else profile when configured, else synthetic.
 */
import { createSyntheticQuickSuite } from './synthetic-adapter.mjs';
import { createQuickLiveFetch, QuickLiveCodec, QuickLiveConversationApi } from './quick-live.mjs';
import { LiveWireCodec, LiveConversationApi } from './live-wire.mjs';

export const TRANSPORT_MODES = Object.freeze(['quick-live', 'live-profile', 'synthetic']);

function transportError(code, message, status = 503) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

/**
 * @param {Object} input
 * @param {object|null} [input.protocolProfile] accepted profile (from `loadProtocolProfile`)
 * @param {Error|null} [input.protocolProfileError]
 * @param {string|null} [input.cookieHeader] any cookie available at boot (drives auto-detect)
 * @param {string|null} [input.wsUrl]
 * @param {string|undefined} [input.quickLiveEnv] raw `QUICK_LIVE` value
 * @param {() => object} [input.createSynthetic]
 * @param {Function} [input.fetchImpl] native fetch used by the HTTP transports
 */
export function selectTransport({
  protocolProfile = null,
  protocolProfileError = null,
  cookieHeader = null,
  wsUrl = null,
  quickLiveEnv = undefined,
  createSynthetic = () => createSyntheticQuickSuite(),
  fetchImpl = fetch,
  quickLiveFetchOptions = {},
  // §27.4: model → `agent_mode` overrides (`QUICK_AGENT_MODE_MAP`). Resolved at boot, validated
  // against `AGENT_MODES` inside `QuickLiveCodec`, so an unknown value can never reach the wire.
  agentModeMap = null,
} = {}) {
  if (protocolProfileError) {
    throw transportError(
      'TRANSPORT_PROFILE_REJECTED',
      `Protocol profile rejected: ${protocolProfileError.code} — ${protocolProfileError.message}`
    );
  }

  const forced = String(quickLiveEnv ?? '').trim();
  const hasSession = Boolean(cookieHeader);
  let mode;
  if (forced === '1' || forced.toLowerCase() === 'true') {
    // Both halves of a live session are mandatory: a cookie alone still fails every turn, so the
    // gateway refuses to boot instead of accepting traffic it cannot serve (review R2, P1-1).
    if (!hasSession || !wsUrl) {
      throw transportError(
        'QUICK_LIVE_SESSION_MISSING',
        'QUICK_LIVE=1 requires an imported browser session: cookie AND the ChatBidirectionalStream wsUrl (Admin Console → account → Import session)'
      );
    }
    mode = 'quick-live';
  } else if (forced === '0' || forced.toLowerCase() === 'false') {
    mode = protocolProfile ? 'live-profile' : 'synthetic';
  } else if (hasSession && wsUrl) {
    // Auto-detect also needs both halves: a cookie without a wsUrl cannot open a socket, so picking
    // quick-live would turn every request into a failed turn instead of an honest offline mode.
    mode = 'quick-live';
  } else {
    mode = protocolProfile ? 'live-profile' : 'synthetic';
  }

  if (mode === 'quick-live') {
    // One factory for every account: credentials arrive per request via QUICK_LIVE_INIT_KEY,
    // so the bound cookie is only a fallback for a single-account setup.
    const fetchQuick = createQuickLiveFetch({
      cookie: cookieHeader,
      ...quickLiveFetchOptions,
    });
    return {
      mode,
      upstreamMode: 'live',
      transport: 'websocket',
      codec: new QuickLiveCodec({ agentModeMap }),
      conversationApi: new QuickLiveConversationApi({ fetchImpl }),
      fetchImpl: fetchQuick,
      wsUrl,
      cleanupThreads: false,
    };
  }

  if (mode === 'live-profile') {
    return {
      mode,
      upstreamMode: 'live',
      transport: 'http',
      codec: new LiveWireCodec(protocolProfile),
      conversationApi: new LiveConversationApi(protocolProfile),
      fetchImpl,
      wsUrl: null,
      cleanupThreads: true,
    };
  }

  const synthetic = createSynthetic();
  return {
    mode: 'synthetic',
    upstreamMode: 'synthetic',
    transport: 'offline',
    codec: synthetic.codec,
    conversationApi: synthetic.conversationApi,
    fetchImpl: synthetic.fetchImpl,
    wsUrl: null,
    cleanupThreads: true,
    synthetic,
  };
}

/** Redacted summary for `GET /admin/api/overview` and the Admin UI banner. */
export function describeTransport(selection, { protocolProfile = null } = {}) {
  if (!selection) return { mode: 'synthetic', upstreamMode: 'synthetic', transport: 'offline' };
  return {
    mode: selection.mode,
    upstreamMode: selection.upstreamMode,
    transport: selection.transport,
    protocolProfile: protocolProfile
      ? { configured: true, name: protocolProfile.name ?? 'protocol profile' }
      : { configured: false },
  };
}

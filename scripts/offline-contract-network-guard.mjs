import net from 'node:net';
import http from 'node:http';
import https from 'node:https';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost', '::ffff:127.0.0.1']);

function isLoopbackHost(host) {
  if (!host) return true;
  return LOOPBACK_HOSTS.has(String(host).toLowerCase());
}

/**
 * Preloadable network guard for offline tests: refuses any outbound TCP/HTTP(S)
 * connection to non-loopback hosts so tests are guaranteed 100% offline & deterministic.
 */
export function installOfflineNetworkGuard() {
  const origConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    let host = '127.0.0.1';
    if (typeof args[0] === 'object' && args[0] !== null) {
      host = args[0].host ?? args[0].hostname ?? (args[0].path ? '127.0.0.1' : '127.0.0.1');
    } else if (typeof args[1] === 'string') {
      host = args[1];
    }
    if (!isLoopbackHost(host)) {
      throw new Error(`[OFFLINE_NETWORK_GUARD] Blocked outbound TCP connection to ${host}`);
    }
    return origConnect.apply(this, args);
  };

  const wrapRequest = (origFn, label) =>
    function guardedRequest(input, ...rest) {
      let hostname = '127.0.0.1';
      if (typeof input === 'string' || input instanceof URL) {
        hostname = new URL(String(input)).hostname;
      } else if (input && typeof input === 'object') {
        hostname = input.hostname ?? input.host ?? '127.0.0.1';
      }
      if (!isLoopbackHost(hostname)) {
        throw new Error(`[OFFLINE_NETWORK_GUARD] Blocked outbound ${label} request to ${hostname}`);
      }
      return origFn.call(this, input, ...rest);
    };

  http.request = wrapRequest(http.request, 'HTTP');
  https.request = wrapRequest(https.request, 'HTTPS');

  if (typeof globalThis.fetch === 'function') {
    const origFetch = globalThis.fetch;
    globalThis.fetch = function guardedFetch(input, init) {
      const urlStr = typeof input === 'string' ? input : input?.url ?? '';
      if (urlStr) {
        const parsed = new URL(urlStr, 'http://127.0.0.1');
        if (!isLoopbackHost(parsed.hostname)) {
          return Promise.reject(
            new Error(`[OFFLINE_NETWORK_GUARD] Blocked outbound fetch to ${parsed.hostname}`)
          );
        }
      }
      return origFetch.call(this, input, init);
    };
  }
}

// Auto-install when loaded via `node --import ./scripts/offline-contract-network-guard.mjs`
if (process.env.QUICK_OFFLINE_GUARD !== '0') {
  installOfflineNetworkGuard();
}

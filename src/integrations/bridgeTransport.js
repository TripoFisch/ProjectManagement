/**
 * Co-Installed Inter-App Bridge Transports for Bigfin Squid <-> TuskFish <-> Bay Scallop.
 *
 * Mounts silently on app startup with ZERO visible UI:
 *   1) Direct Global API: `window.__BIGFIN_SQUID_API__` + `window.__BIGFIN_SQUID_STATE__`
 *   2) Cross-Window / Iframe RPC: `window.postMessage` (`channel: 'tripo-bridge-v1'`),
 *      guarded by strict origin allowlist (`isTrustedOrigin`)
 *   3) Same-Origin Multi-Tab / Local Co-Install Bus: `BroadcastChannel('tripofisch-building-bridge-v1')`
 *   4) Silent Outbound Hook Events: `window.__TUSKFISH_HOOKS__` + DOM `CustomEvent('tuskfish:*')`
 */

import {
  API_VERSION,
  APP_ID,
  BRIDGE_CHANNEL,
  BROADCAST_CHANNEL_NAME,
  dispatchTuskFishHook,
  isTrustedOrigin,
} from './tuskfishContract.js';
import { createBigfinSquidApi } from './tuskfishApi.js';

export function mountBigfinSquidBridge({
  onDataChanged = null,
  onNavigate = null,
  getSettings = null,
} = {}) {
  const api = createBigfinSquidApi({ onDataChanged, onNavigate, getSettings });

  if (typeof window === 'undefined') {
    return { api, publishSnapshot: async () => api.getProjectSnapshot(), unmount: () => {} };
  }

  // 1. Expose global callable API
  window.__BIGFIN_SQUID_API__ = api;

  // 2. Cross-window / iframe JSON-RPC listener (`postMessage`)
  const handlePostMessage = async (event) => {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.channel !== BRIDGE_CHANNEL) return;
    if (msg.target && msg.target !== APP_ID && msg.target !== '*') return;
    if (msg.type === 'response' || msg.source === APP_ID) return;

    // Enforce trusted origin allowlist
    if (!isTrustedOrigin(event.origin)) {
      return;
    }

    const replyTarget = event.source;
    const replyOrigin = event.origin && event.origin !== 'null' ? event.origin : '*';
    const reply = (payload) => {
      if (replyTarget && typeof replyTarget.postMessage === 'function') {
        try {
          replyTarget.postMessage(
            {
              channel: BRIDGE_CHANNEL,
              type: 'response',
              source: APP_ID,
              apiVersion: API_VERSION,
              id: msg.id ?? null,
              ...payload,
            },
            replyOrigin
          );
        } catch (_) {
          // Ignore closed window/iframe
        }
      }
    };

    if (msg.type === 'ping' || msg.method === 'ping') {
      reply({ ok: true, result: api.ping() });
      return;
    }

    if (typeof msg.method !== 'string') return;

    try {
      const result = await api.invoke(msg.method, msg.params);
      reply({ ok: true, result });
    } catch (err) {
      reply({ ok: false, error: err?.message || String(err) });
    }
  };

  window.addEventListener('message', handlePostMessage);

  // 3. Same-origin BroadcastChannel (co-installed PWA tabs / localhost / unified host)
  let bc = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      bc.onmessage = async (event) => {
        const msg = event?.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.channel !== BRIDGE_CHANNEL || msg.source === APP_ID) return;
        if (msg.type === 'response') return;
        if (msg.target && msg.target !== APP_ID && msg.target !== '*') return;

        // Respond to discovery pings
        if (msg.type === 'ping' || msg.method === 'ping') {
          bc.postMessage({
            channel: BRIDGE_CHANNEL,
            type: 'response',
            source: APP_ID,
            target: msg.source || '*',
            apiVersion: API_VERSION,
            id: msg.id ?? null,
            ok: true,
            result: api.ping(),
          });
          return;
        }

        // Handle RPC requests over BroadcastChannel
        if (typeof msg.method === 'string') {
          try {
            const result = await api.invoke(msg.method, msg.params);
            bc.postMessage({
              channel: BRIDGE_CHANNEL,
              type: 'response',
              source: APP_ID,
              target: msg.source || '*',
              apiVersion: API_VERSION,
              id: msg.id ?? null,
              ok: true,
              result,
            });
          } catch (err) {
            bc.postMessage({
              channel: BRIDGE_CHANNEL,
              type: 'response',
              source: APP_ID,
              target: msg.source || '*',
              apiVersion: API_VERSION,
              id: msg.id ?? null,
              ok: false,
              error: err?.message || String(err),
            });
          }
        }
      };
    } catch (_) {
      bc = null;
    }
  }

  // Publish initial snapshot & announce readiness silently
  const publishSnapshot = async () => {
    try {
      const snapshot = await api.getProjectSnapshot();
      dispatchTuskFishHook('project-updated', { snapshot });
      if (bc) {
        try {
          bc.postMessage({
            channel: BRIDGE_CHANNEL,
            type: 'event',
            source: APP_ID,
            event: 'project-updated',
            detail: { project: snapshot.project },
          });
        } catch (_) {}
      }
      return snapshot;
    } catch (_) {
      return null;
    }
  };

  dispatchTuskFishHook('squid-ready', { ping: api.ping() });
  if (bc) {
    try {
      bc.postMessage({
        channel: BRIDGE_CHANNEL,
        type: 'event',
        source: APP_ID,
        event: 'squid-ready',
        detail: api.ping(),
      });
    } catch (_) {}
  }

  const unmount = () => {
    window.removeEventListener('message', handlePostMessage);
    if (bc) {
      try {
        bc.close();
      } catch (_) {}
      bc = null;
    }
    if (window.__BIGFIN_SQUID_API__ === api) {
      delete window.__BIGFIN_SQUID_API__;
    }
  };

  return { api, publishSnapshot, unmount };
}

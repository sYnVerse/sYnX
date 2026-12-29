import { X_SYNX_CLIENT_ID_HEADER } from '@synx/shared';

let tabClientId: string | null = null;

function createTabClientId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Returns a stable per-tab client identifier so ListSyncDO can skip echoing
 * mutations back to the tab that issued them.
 */
export function getWebSyncClientId(): string {
  if (!tabClientId) {
    tabClientId = createTabClientId();
  }
  return tabClientId;
}

const SYNC_FETCH_INSTALLED_KEY = Symbol.for('synx.syncFetchInstalled');

type SyncFetchWindow = Window & {
  [SYNC_FETCH_INSTALLED_KEY]?: boolean;
};

/**
 * Installs a lightweight same-origin mutating fetch wrapper so React Router
 * fetcher/form submissions and API calls automatically include `X-sYnX-Client-Id`.
 */
export function installWebSyncFetchHeader(): void {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  const g: SyncFetchWindow = window;
  if (g[SYNC_FETCH_INSTALLED_KEY]) return;
  g[SYNC_FETCH_INSTALLED_KEY] = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const resolved = new URL(rawUrl, window.location.href);
      const method = (
        init?.method ?? (input instanceof Request ? input.method : 'GET')
      ).toUpperCase();
      const isMutating =
        method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';

      if (resolved.origin === window.location.origin && isMutating) {
        const headers = new Headers(
          init?.headers ?? (input instanceof Request ? input.headers : undefined),
        );
        if (!headers.has(X_SYNX_CLIENT_ID_HEADER)) {
          headers.set(X_SYNX_CLIENT_ID_HEADER, getWebSyncClientId());
        }
        return originalFetch(input, { ...init, headers });
      }
    } catch {
      // Fall through to original fetch on malformed URL/request
    }
    return originalFetch(input, init);
  };
}

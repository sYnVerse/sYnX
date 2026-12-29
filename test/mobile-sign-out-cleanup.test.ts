import { describe, it, expect, vi, beforeEach } from 'vitest';
import authContextSource from '../mobile/src/context/AuthContext.tsx?raw';

// Exercises mobile/src/services/signOutCleanup.ts with the real query cache
// (storage.ts) and widget preferences, against an in-memory AsyncStorage.

const mocks = vi.hoisted(() => {
  const storage = new Map<string, string>();
  const asyncStorage = {
    default: {
      getItem: vi.fn(async (k: string) => storage.get(k) ?? null),
      setItem: async (k: string, v: string) => {
        storage.set(k, v);
      },
      removeItem: async (k: string) => {
        storage.delete(k);
      },
      multiRemove: async (keys: string[]) => {
        for (const k of keys) storage.delete(k);
      },
      getAllKeys: async () => Array.from(storage.keys()),
    },
  };
  return {
    storage,
    asyncStorage,
    client: {
      revokeMobileSession: vi.fn(async () => {}),
      secureSessionStore: { clearSessionTokens: vi.fn(async () => {}) },
    },
    notifications: { releasePushTokenForSignOut: vi.fn(async () => {}) },
    widgetSync: { resetWidgetsLoggedOut: vi.fn(() => {}) },
    wearSync: { clearWearTasksLoggedOut: vi.fn(async () => true) },
  };
});
vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../mobile/src/api/client', () => mocks.client);
vi.mock('../mobile/src/services/notifications', () => mocks.notifications);
vi.mock('../mobile/src/services/widgetSync', () => mocks.widgetSync);
vi.mock('../mobile/src/services/wearSync', () => mocks.wearSync);

import {
  QUERY_CACHE_STORAGE_KEY,
  asyncStoragePersister,
  clearPersistedQueryCache,
  queryClient,
} from '../mobile/src/services/storage';
import {
  PINNED_WIDGET_UNPINNED_SENTINEL,
  STORAGE_KEY_LAST_ACTIVE_LIST_ID,
  STORAGE_KEY_PINNED_WIDGET_CONFIG,
  clearAllPinnedWidgetConfigs,
  clearPinnedWidgetConfigForUser,
  getPinnedWidgetConfig,
  getPinnedWidgetConfigState,
  setPinnedWidgetConfig,
} from '../mobile/src/services/widgetPreferences';
import { STORAGE_KEY_SNOOZE_MINUTES } from '../mobile/src/services/snoozePreferences';

// signOutCleanup imports widgetSync, which pulls in the widget components.
// Those only type-check under the mobile app's own config (Mobile typecheck),
// not this test config, so load the module through a non-literal specifier
// that tsc doesn't follow. Vitest still resolves it with the mocks above.
const SIGN_OUT_CLEANUP_MODULE = '../mobile/src/services/signOutCleanup';
type SignOutCleanupModule = {
  clearSignedOutDeviceData: (options?: {
    signedOutUserId?: string;
    allAccountsPush?: boolean;
  }) => Promise<void>;
};
function isSignOutCleanupModule(value: unknown): value is SignOutCleanupModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'clearSignedOutDeviceData' in value &&
    typeof value.clearSignedOutDeviceData === 'function'
  );
}
async function loadSignOutCleanup(): Promise<SignOutCleanupModule> {
  const mod: unknown = await import(/* @vite-ignore */ SIGN_OUT_CLEANUP_MODULE);
  if (!isSignOutCleanupModule(mod)) {
    throw new Error('signOutCleanup module did not export clearSignedOutDeviceData');
  }
  return mod;
}

// The persister's default key. Changing it would orphan existing caches.
const QUERY_CACHE_KEY = 'REACT_QUERY_OFFLINE_CACHE';

describe('mobile sign-out cleanup', () => {
  beforeEach(() => {
    mocks.storage.clear();
    vi.clearAllMocks();
  });

  it('clears the query cache, widget preferences and widgets', async () => {
    queryClient.setQueryData(['todos', 'list-1'], [{ id: 't1', text: 'Private task' }]);
    mocks.storage.set(QUERY_CACHE_KEY, '{"clientState":{}}');
    mocks.storage.set(STORAGE_KEY_LAST_ACTIVE_LIST_ID, 'list-1');
    mocks.storage.set(`${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-1`, '{"listId":"list-1"}');
    mocks.storage.set(`${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-2`, '{"listId":"list-2"}');
    mocks.storage.set(STORAGE_KEY_SNOOZE_MINUTES, '30');
    mocks.storage.set('unrelated_key', 'kept');

    const { clearSignedOutDeviceData } = await loadSignOutCleanup();
    await clearSignedOutDeviceData({ signedOutUserId: 'user-1' });

    expect(queryClient.getQueryData(['todos', 'list-1'])).toBeUndefined();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(mocks.storage.has(QUERY_CACHE_KEY)).toBe(false);
    expect(mocks.storage.has(STORAGE_KEY_LAST_ACTIVE_LIST_ID)).toBe(false);
    expect(mocks.storage.has(`${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-1`)).toBe(false);
    expect(mocks.storage.has(`${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-2`)).toBe(true);
    await clearPinnedWidgetConfigForUser('user-2');
    expect(mocks.storage.has(`${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-2`)).toBe(false);
    mocks.storage.set(STORAGE_KEY_PINNED_WIDGET_CONFIG, '{"listId":"list-legacy"}');
    mocks.storage.set(`${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-3`, '{"listId":"list-3"}');
    await clearAllPinnedWidgetConfigs();
    expect(mocks.storage.has(STORAGE_KEY_PINNED_WIDGET_CONFIG)).toBe(false);
    expect(mocks.storage.has(`${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-3`)).toBe(false);
    expect(mocks.storage.has(STORAGE_KEY_SNOOZE_MINUTES)).toBe(false);
    expect(mocks.storage.get('unrelated_key')).toBe('kept');
    expect(mocks.widgetSync.resetWidgetsLoggedOut).toHaveBeenCalledTimes(1);
    expect(mocks.wearSync.clearWearTasksLoggedOut).toHaveBeenCalledTimes(1);
    expect(mocks.notifications.releasePushTokenForSignOut).toHaveBeenCalledTimes(1);
    expect(mocks.client.revokeMobileSession).toHaveBeenCalledTimes(1);
    expect(mocks.client.secureSessionStore.clearSessionTokens).toHaveBeenCalledTimes(1);
    const pushOrder = mocks.notifications.releasePushTokenForSignOut.mock.invocationCallOrder[0];
    const revokeOrder = mocks.client.revokeMobileSession.mock.invocationCallOrder[0];
    const clearOrder =
      mocks.client.secureSessionStore.clearSessionTokens.mock.invocationCallOrder[0];
    expect(pushOrder).toBeLessThan(revokeOrder);
    expect(revokeOrder).toBeLessThan(clearOrder);
  });

  it('logs and removes the cache key directly when the persister cleanup fails', async () => {
    expect(QUERY_CACHE_STORAGE_KEY).toBe(QUERY_CACHE_KEY);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const removeClient = vi
      .spyOn(asyncStoragePersister, 'removeClient')
      .mockRejectedValueOnce(new Error('storage busy'));
    queryClient.setQueryData(['todos', 'list-1'], [{ id: 't1' }]);
    mocks.storage.set(QUERY_CACHE_KEY, '{"clientState":{}}');

    await expect(clearPersistedQueryCache()).resolves.toBeUndefined();

    expect(removeClient).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(['todos', 'list-1'])).toBeUndefined();
    expect(mocks.storage.has(QUERY_CACHE_KEY)).toBe(false);
    removeClient.mockRestore();
    warn.mockRestore();
  });

  it('is used by both manual logout and clearLocalSessionState', () => {
    const body = (name: string) => {
      const start = authContextSource.indexOf(`const ${name} = useCallback(`);
      expect(start).toBeGreaterThan(-1);
      const end = authContextSource.indexOf('}, [', start);
      return authContextSource.slice(start, end);
    };
    expect(body('logout')).toContain('await clearSignedOutDeviceData({ signedOutUserId:');
    expect(body('clearLocalSessionState')).toContain(
      'await clearSignedOutDeviceData({ signedOutUserId:',
    );
  });

  it('persists an explicit unpinned sentinel on setPinnedWidgetConfig(null) while keeping cold-start misses distinct', async () => {
    expect(await getPinnedWidgetConfigState('user-1')).toEqual({ status: 'missing' });
    expect(await getPinnedWidgetConfig('user-1')).toBeNull();

    await setPinnedWidgetConfig({ mode: 'list', listId: 'list-1' }, 'user-1');
    expect(await getPinnedWidgetConfigState('user-1')).toEqual({
      status: 'pinned',
      config: { mode: 'list', listId: 'list-1' },
    });

    await setPinnedWidgetConfig(null, 'user-1');
    expect(mocks.storage.get(`${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-1`)).toBe(
      PINNED_WIDGET_UNPINNED_SENTINEL,
    );
    expect(await getPinnedWidgetConfigState('user-1')).toEqual({ status: 'unpinned' });
    expect(await getPinnedWidgetConfig('user-1')).toBeNull();
  });

  it("returns { status: 'error' } when AsyncStorage.getItem rejects (#355)", async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.asyncStorage.default.getItem.mockRejectedValueOnce(new Error('AsyncStorage read failed'));

    try {
      expect(await getPinnedWidgetConfigState('user-1')).toEqual({ status: 'error' });
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
    }
  });
});

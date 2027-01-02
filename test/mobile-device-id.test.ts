import { describe, it, expect, vi, beforeEach } from 'vitest';
import { X_SYNX_DEVICE_ID_HEADER } from '../mobile/src/shared';

const mocks = vi.hoisted(() => {
  const secureMap = new Map<string, string>();
  const asyncMap = new Map<string, string>();
  let failSecureGetOnce = false;
  let failSecureGetAlways = false;
  let failSecureSetOnce = false;

  const secureStore = {
    getItemAsync: vi.fn(async (key: string) => {
      if (failSecureGetAlways || failSecureGetOnce) {
        failSecureGetOnce = false;
        throw new Error('Keystore locked');
      }
      return secureMap.get(key) ?? null;
    }),
    setItemAsync: vi.fn(async (key: string, val: string) => {
      if (failSecureSetOnce) {
        failSecureSetOnce = false;
        throw new Error('Keystore write failed');
      }
      secureMap.set(key, val);
    }),
    deleteItemAsync: vi.fn(async (key: string) => {
      secureMap.delete(key);
    }),
  };

  const asyncStorage = {
    default: {
      getItem: vi.fn(async (k: string) => asyncMap.get(k) ?? null),
      setItem: vi.fn(async (k: string, v: string) => {
        asyncMap.set(k, v);
      }),
      removeItem: vi.fn(async (k: string) => {
        asyncMap.delete(k);
      }),
    },
  };

  const reactNative = {
    Platform: { OS: 'android' },
    Linking: { openSettings: vi.fn(async () => {}) },
    AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
  };

  const expoUpdates = {
    runtimeVersion: '1.0.0',
    channel: 'production',
    updateId: null,
    isEmergencyLaunch: false,
  };

  const expoApplication = {
    nativeApplicationVersion: '1.0.0',
    nativeBuildVersion: '1',
  };

  const expoConstants = {
    default: { expoConfig: { version: '1.0.0' } },
  };

  const notifications = {
    AndroidImportance: { DEFAULT: 3, HIGH: 4, NONE: 0 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
    setNotificationHandler: vi.fn(),
    setNotificationChannelAsync: vi.fn(async () => ({})),
    setNotificationCategoriesAsync: vi.fn(async () => {}),
    getPermissionsAsync: vi.fn(async () => ({ status: 'granted', canAskAgain: true })),
    getNotificationChannelAsync: vi.fn(async () => ({ importance: 4 })),
    getDevicePushTokenAsync: vi.fn(async () => ({ data: 'fcm-device-token-123' })),
    addNotificationResponseReceivedListener: vi.fn(() => ({ remove: vi.fn() })),
  };

  const taskManager = {
    defineTask: vi.fn(),
  };

  return {
    secureMap,
    asyncMap,
    setFailSecureGetOnce: (val: boolean) => {
      failSecureGetOnce = val;
    },
    setFailSecureGetAlways: (val: boolean) => {
      failSecureGetAlways = val;
    },
    setFailSecureSetOnce: (val: boolean) => {
      failSecureSetOnce = val;
    },
    secureStore,
    asyncStorage,
    reactNative,
    expoUpdates,
    expoApplication,
    expoConstants,
    notifications,
    taskManager,
  };
});

vi.mock('expo-secure-store', () => mocks.secureStore);
vi.mock('../node_modules/expo-secure-store', () => mocks.secureStore);
vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('expo-updates', () => mocks.expoUpdates);
vi.mock('../node_modules/expo-updates', () => mocks.expoUpdates);
vi.mock('expo-application', () => mocks.expoApplication);
vi.mock('../node_modules/expo-application', () => mocks.expoApplication);
vi.mock('expo-constants', () => mocks.expoConstants);
vi.mock('../node_modules/expo-constants', () => mocks.expoConstants);
vi.mock('expo-notifications', () => mocks.notifications);
vi.mock('../node_modules/expo-notifications', () => mocks.notifications);
vi.mock('expo-task-manager', () => mocks.taskManager);
vi.mock('../node_modules/expo-task-manager', () => mocks.taskManager);
vi.mock('../mobile/src/services/calendar', () => ({}));
vi.mock('../mobile/src/services/widgetSync', () => ({}));
vi.mock('../mobile/src/services/listNames', () => ({}));
vi.mock('../mobile/src/services/storage', () => ({
  QUERY_CACHE_STORAGE_KEY: 'REACT_QUERY_OFFLINE_CACHE',
}));

async function loadMobileModules() {
  vi.resetModules();
  const client = await import('../mobile/src/api/client');
  const notifications = await import('../mobile/src/services/notifications');
  return { ...client, ...notifications };
}

describe('mobile device ID lifecycle and push registration', () => {
  beforeEach(() => {
    mocks.secureMap.clear();
    mocks.asyncMap.clear();
    mocks.setFailSecureGetOnce(false);
    mocks.setFailSecureGetAlways(false);
    mocks.setFailSecureSetOnce(false);
    vi.clearAllMocks();
  });

  it('generates a stable UUID once across concurrent callers and simulated app restarts', async () => {
    const firstBoot = await loadMobileModules();
    const [first, second, third] = await Promise.all([
      firstBoot.getOrCreateDeviceId(),
      firstBoot.getOrCreateDeviceId(),
      firstBoot.getOrCreateDeviceId(),
    ]);

    expect(first).toBeTruthy();
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(mocks.secureStore.setItemAsync).toHaveBeenCalledTimes(1);
    expect(mocks.secureStore.setItemAsync).toHaveBeenCalledWith(firstBoot.DEVICE_ID_KEY, first);

    // Simulate cold app restart via module reload (in-memory cache gone, SecureStore retained)
    const secondBoot = await loadMobileModules();
    const afterRestart = await secondBoot.getOrCreateDeviceId();
    expect(afterRestart).toBe(first);
    expect(mocks.secureStore.setItemAsync).toHaveBeenCalledTimes(1);
  });

  it('returns null on SecureStore read failure without overwriting stored ID and recovers on retry', async () => {
    const mod = await loadMobileModules();
    mocks.secureMap.set(mod.DEVICE_ID_KEY, 'persisted-device-id');
    mocks.setFailSecureGetOnce(true);

    const failed = await mod.getOrCreateDeviceId();
    expect(failed).toBeNull();
    expect(mocks.secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(mocks.secureMap.get(mod.DEVICE_ID_KEY)).toBe('persisted-device-id');

    // Next call retries SecureStore instead of caching null
    const recovered = await mod.getOrCreateDeviceId();
    expect(recovered).toBe('persisted-device-id');
    expect(mocks.secureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('keeps and reuses the generated in-memory ID when SecureStore.setItemAsync fails', async () => {
    const mod = await loadMobileModules();
    mocks.setFailSecureSetOnce(true);

    const first = await mod.getOrCreateDeviceId();
    expect(first).toBeTruthy();
    expect(mocks.secureStore.setItemAsync).toHaveBeenCalledTimes(1);
    expect(mocks.secureMap.has(mod.DEVICE_ID_KEY)).toBe(false);

    // Subsequent call within the same session returns the cached ID without hitting SecureStore again
    mocks.secureStore.getItemAsync.mockClear();
    const second = await mod.getOrCreateDeviceId();
    expect(second).toBe(first);
    expect(mocks.secureStore.getItemAsync).not.toHaveBeenCalled();
  });

  it('sets X-sYnX-Device-Id header in the Axios request interceptor and omits it when unavailable', async () => {
    const firstMod = await loadMobileModules();
    mocks.secureMap.set(firstMod.DEVICE_ID_KEY, 'header-device-1');
    let capturedHeaders: Record<string, unknown> | undefined;
    firstMod.apiClient.defaults.adapter = async (config) => {
      capturedHeaders = { ...(config.headers as Record<string, unknown>) };
      return {
        data: { ok: true },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    await firstMod.apiClient.get('/api/v1/todos', {
      headers: { Authorization: 'Bearer test-token' },
    });
    expect(capturedHeaders?.[X_SYNX_DEVICE_ID_HEADER]).toBe('header-device-1');

    // When SecureStore.getItemAsync fails on cold boot, X-sYnX-Device-Id must be omitted
    const secondMod = await loadMobileModules();
    mocks.setFailSecureGetAlways(true);
    capturedHeaders = undefined;
    secondMod.apiClient.defaults.adapter = async (config) => {
      capturedHeaders = { ...(config.headers as Record<string, unknown>) };
      return {
        data: { ok: true },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    await secondMod.apiClient.get('/api/v1/todos', {
      headers: { Authorization: 'Bearer test-token' },
    });
    expect(capturedHeaders?.[X_SYNX_DEVICE_ID_HEADER]).toBeUndefined();
  });

  it('sends deviceId from registerPushTokenIfPermitted and omits it when unavailable', async () => {
    const firstMod = await loadMobileModules();
    const postSpy = vi
      .spyOn(firstMod.apiClient, 'post')
      .mockResolvedValue({ data: { success: true } });

    mocks.secureMap.set(firstMod.DEVICE_ID_KEY, 'device-xyz-789');
    await firstMod.registerPushTokenIfPermitted({ respectUserOptOut: false });
    expect(postSpy).toHaveBeenCalledWith('/api/v1/devices', {
      token: 'fcm-device-token-123',
      platform: 'android',
      deviceId: 'device-xyz-789',
    });

    const secondMod = await loadMobileModules();
    const postSpy2 = vi
      .spyOn(secondMod.apiClient, 'post')
      .mockResolvedValue({ data: { success: true } });
    mocks.setFailSecureGetAlways(true);
    await secondMod.registerPushTokenIfPermitted({ respectUserOptOut: false });
    expect(postSpy2).toHaveBeenCalledWith('/api/v1/devices', {
      token: 'fcm-device-token-123',
      platform: 'android',
    });
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const platform = { OS: 'android' as string };
  const secureStore = {
    isAvailableAsync: vi.fn(async () => true),
    canUseDeviceCredentialsAuthentication: vi.fn(() => true),
    canUseBiometricAuthentication: vi.fn(() => false),
    setItemAsync: vi.fn(async () => {}),
    getItemAsync: vi.fn(async () => 'secret-value'),
    deleteItemAsync: vi.fn(async () => {}),
  };
  const updates = {
    UpdatesLogEntryCode: { NONE: 'None', UPDATE_SERVER_UNREACHABLE: 'UpdateServerUnreachable' },
    UpdatesLogEntryLevel: {
      TRACE: 'trace',
      DEBUG: 'debug',
      INFO: 'info',
      WARN: 'warn',
      ERROR: 'error',
      FATAL: 'fatal',
    },
    isEnabled: true,
    isEmergencyLaunch: false,
    isEmbeddedLaunch: true,
    runtimeVersion: '1.0.0',
    updateId: null,
    channel: 'preview',
    latestContext: undefined,
    addUpdatesStateChangeListener: vi.fn(() => ({ remove: vi.fn() })),
    readLogEntriesAsync: vi.fn(async () => [
      { timestamp: 1, level: 'info', code: 'None', message: 'routine startup' },
      {
        timestamp: 2,
        level: 'error',
        code: 'UpdateServerUnreachable',
        key: 'remote.checkUnreachable',
        message: 'sensitive-looking url https://example.com/?token=123',
      },
    ]),
  };
  const notifications = {
    setNotificationHandler: vi.fn(),
    setNotificationCategoriesAsync: vi.fn(async () => {}),
    getBadgeCountAsync: vi.fn(async () => 4),
    setBadgeCountAsync: vi.fn(async () => true),
    AndroidImportance: { DEFAULT: 3, HIGH: 4, NONE: 0 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    BackgroundNotificationTaskResult: { NewData: 0, NoData: 1, Failed: 2 },
    DEFAULT_ACTION_IDENTIFIER: 'default',
  };
  return {
    platform,
    secureStore,
    updates,
    notifications,
    reactNative: {
      Platform: platform,
      AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
      Linking: { openSettings: vi.fn(async () => {}) },
    },
    asyncStorage: {
      default: {
        getItem: vi.fn(async () => null),
        setItem: vi.fn(async () => {}),
        removeItem: vi.fn(async () => {}),
      },
    },
  };
});

vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('expo-secure-store', () => mocks.secureStore);
vi.mock('../node_modules/expo-secure-store', () => mocks.secureStore);
vi.mock('expo-updates', () => mocks.updates);
vi.mock('../node_modules/expo-updates', () => mocks.updates);
vi.mock('expo-notifications', () => mocks.notifications);
vi.mock('../node_modules/expo-notifications', () => mocks.notifications);
vi.mock('expo-application', () => ({
  nativeApplicationVersion: '5.11.3',
  nativeBuildVersion: '100',
}));
vi.mock('../node_modules/expo-application', () => ({
  nativeApplicationVersion: '5.11.3',
  nativeBuildVersion: '100',
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '5.11.3' } } }));
vi.mock('../node_modules/expo-constants', () => ({
  default: { expoConfig: { version: '5.11.3' } },
}));
vi.mock('expo-task-manager', () => ({ defineTask: vi.fn() }));
vi.mock('../node_modules/expo-task-manager', () => ({ defineTask: vi.fn() }));
vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn(async () => true),
  getStringAsync: vi.fn(async () => ''),
}));
vi.mock('../node_modules/expo-clipboard', () => ({
  setStringAsync: vi.fn(async () => true),
  getStringAsync: vi.fn(async () => ''),
}));
vi.mock('expo-device', () => ({
  manufacturer: 'Google',
  modelName: 'Pixel 10',
  osName: 'Android',
  osVersion: '16',
}));
vi.mock('../node_modules/expo-device', () => ({
  manufacturer: 'Google',
  modelName: 'Pixel 10',
  osName: 'Android',
  osVersion: '16',
}));
vi.mock('expo-haptics', () => ({
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));
vi.mock('../node_modules/expo-haptics', () => ({
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));
vi.mock('@expo/ui/jetpack-compose', () => ({}));
vi.mock('../node_modules/@expo/ui/jetpack-compose', () => ({}));
vi.mock('@expo/ui/jetpack-compose/modifiers', () => ({}));
vi.mock('../node_modules/@expo/ui/jetpack-compose/modifiers', () => ({}));
vi.mock('expo-widgets', () => ({
  createWidget: vi.fn((_name: string, _layout: unknown, initial: unknown) => ({
    updateSnapshot: vi.fn(),
    getSnapshot: vi.fn(() => initial ?? null),
    reload: vi.fn(),
  })),
  addUserInteractionListener: vi.fn(() => ({ remove: vi.fn() })),
}));
vi.mock('../node_modules/expo-widgets', () => ({
  createWidget: vi.fn((_name: string, _layout: unknown, initial: unknown) => ({
    updateSnapshot: vi.fn(),
    getSnapshot: vi.fn(() => initial ?? null),
    reload: vi.fn(),
  })),
  addUserInteractionListener: vi.fn(() => ({ remove: vi.fn() })),
}));
vi.mock('expo-calendar', () => ({
  Calendar: {
    getPermissions: vi.fn(async () => ({
      status: 'undetermined',
      granted: false,
      canAskAgain: true,
    })),
    requestPermissions: vi.fn(async () => ({
      status: 'granted',
      granted: true,
      canAskAgain: true,
    })),
    getAll: vi.fn(async () => []),
    create: vi.fn(async () => null),
    get: vi.fn(async () => null),
    getSourcesSync: vi.fn(() => []),
  },
  CalendarEvent: { get: vi.fn(async () => null) },
  EntityTypes: { EVENT: 'event' },
  SourceType: { LOCAL: 'local' },
  CalendarAccessLevel: {
    OWNER: 'owner',
    EDITOR: 'editor',
    CONTRIBUTOR: 'contributor',
    ROOT: 'root',
  },
  Frequency: { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' },
}));
vi.mock('../node_modules/expo-calendar', () => ({
  Calendar: {
    getPermissions: vi.fn(async () => ({
      status: 'undetermined',
      granted: false,
      canAskAgain: true,
    })),
    requestPermissions: vi.fn(async () => ({
      status: 'granted',
      granted: true,
      canAskAgain: true,
    })),
    getAll: vi.fn(async () => []),
    create: vi.fn(async () => null),
    get: vi.fn(async () => null),
    getSourcesSync: vi.fn(() => []),
  },
  CalendarEvent: { get: vi.fn(async () => null) },
  EntityTypes: { EVENT: 'event' },
  SourceType: { LOCAL: 'local' },
  CalendarAccessLevel: {
    OWNER: 'owner',
    EDITOR: 'editor',
    CONTRIBUTOR: 'contributor',
    ROOT: 'root',
  },
  Frequency: { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' },
}));

import {
  buildDeviceCredentialSecureStoreOptions,
  classifySecureStoreAuthError,
  deleteProtectedItemAsync,
  getProtectedItemAsync,
  getProtectedItemWithResultAsync,
  getSecureStoreAuthCapability,
  setProtectedItemAsync,
  setProtectedItemWithResultAsync,
} from '../mobile/src/services/secureStoreAuth';
import { readUpdateLogDiagnostics } from '../mobile/src/services/updates';
import { formatAppDiagnostics } from '../mobile/src/utils/clipboard';
import {
  getNotificationBadgeCountAsync,
  setNotificationBadgeCountAsync,
} from '../mobile/src/services/notifications';

describe('expo-secure-store deviceCredentials wrapper (SDK 59)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.secureStore.isAvailableAsync.mockResolvedValue(true);
    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
    mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);
  });

  it('builds deviceCredentials options for PIN/pattern/password-only devices', () => {
    expect(
      buildDeviceCredentialSecureStoreOptions({
        authenticationPrompt: 'Unlock sYnX',
        keychainService: 'synx',
      }),
    ).toEqual({
      requireAuthentication: 'deviceCredentials',
      authenticationPrompt: 'Unlock sYnX',
      keychainService: 'synx',
    });
  });

  it('allows protected reads/writes when device credentials are available without biometrics', async () => {
    const cap = await getSecureStoreAuthCapability();
    expect(cap).toEqual({
      available: true,
      canUseDeviceCredentials: true,
      canUseBiometrics: false,
    });

    const saved = await setProtectedItemAsync('tok', 'abc', { authenticationPrompt: 'Save' });
    expect(saved).toBe(true);
    expect(mocks.secureStore.setItemAsync).toHaveBeenCalledWith('tok', 'abc', {
      requireAuthentication: 'deviceCredentials',
      authenticationPrompt: 'Save',
    });

    const value = await getProtectedItemAsync('tok');
    expect(value).toBe('secret-value');
  });

  it('gracefully returns false/null when device credentials are unavailable', async () => {
    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(false);
    expect(await setProtectedItemAsync('tok', 'abc')).toBe(false);
    expect(await getProtectedItemAsync('tok')).toBeNull();
    expect(mocks.secureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('classifies cancellation, non-English code: 5 cancel, lockout, key invalidation, and generic errors', () => {
    expect(classifySecureStoreAuthError(new Error('User canceled the authentication'))).toEqual({
      kind: 'cancelled',
      message: 'User canceled the authentication',
    });
    expect(classifySecureStoreAuthError(new Error('BiometricPrompt failed (code: 5)'))).toEqual({
      kind: 'cancelled',
      message: 'BiometricPrompt failed (code: 5)',
    });
    expect(classifySecureStoreAuthError(new Error('Unknown error (code: 50)'))).toEqual({
      kind: 'error',
      message: 'Unknown error (code: 50)',
    });
    expect(classifySecureStoreAuthError(new Error('Too many attempts. Try again later.'))).toEqual({
      kind: 'lockout',
      message: 'Too many attempts. Try again later.',
    });
    expect(
      classifySecureStoreAuthError(new Error('KeyPermanentlyInvalidatedException: key changed')),
    ).toEqual({
      kind: 'invalidated',
      message: 'KeyPermanentlyInvalidatedException: key changed',
    });
    expect(classifySecureStoreAuthError(new Error('Unexpected keystore failure'))).toEqual({
      kind: 'error',
      message: 'Unexpected keystore failure',
    });
  });

  it('reports unavailable when device credentials or SecureStore are unavailable', async () => {
    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValueOnce(false);
    expect(await setProtectedItemWithResultAsync('tok', 'abc')).toEqual({
      ok: false,
      kind: 'unavailable',
    });

    mocks.secureStore.isAvailableAsync.mockResolvedValueOnce(false);
    expect(await getProtectedItemWithResultAsync('tok')).toEqual({
      ok: false,
      kind: 'unavailable',
    });
  });

  it('reports classified outcomes for protected reads/writes and supports deletion', async () => {
    mocks.secureStore.setItemAsync.mockRejectedValueOnce(new Error('User canceled the operation.'));
    expect(await setProtectedItemWithResultAsync('tok', 'abc')).toEqual({
      ok: false,
      kind: 'cancelled',
      message: 'User canceled the operation.',
    });

    mocks.secureStore.getItemAsync.mockRejectedValueOnce(
      new Error('KeyPermanentlyInvalidatedException'),
    );
    expect(await getProtectedItemWithResultAsync('tok')).toEqual({
      ok: false,
      kind: 'invalidated',
      message: 'KeyPermanentlyInvalidatedException',
    });

    expect(await deleteProtectedItemAsync('tok', { keychainService: 'synx' })).toBe(true);
    expect(mocks.secureStore.deleteItemAsync).toHaveBeenCalledWith('tok', {
      requireAuthentication: 'deviceCredentials',
      keychainService: 'synx',
    });

    mocks.secureStore.isAvailableAsync.mockResolvedValueOnce(false);
    expect(await deleteProtectedItemAsync('tok')).toBe(false);

    mocks.secureStore.deleteItemAsync.mockRejectedValueOnce(new Error('Keystore delete failed'));
    expect(await deleteProtectedItemAsync('tok')).toBe(false);
  });
});

describe('expo-updates structured log diagnostics (SDK 59)', () => {
  beforeEach(() => {
    mocks.platform.OS = 'android';
  });

  it('extracts structured code and key without leaking raw message URLs', async () => {
    const logs = await readUpdateLogDiagnostics();
    expect(logs).toEqual([
      {
        timestamp: 2,
        level: 'error',
        code: 'UpdateServerUnreachable',
        key: 'remote.checkUnreachable',
      },
    ]);

    const formatted = formatAppDiagnostics({
      appVersion: '5.11.3',
      isEmbeddedLaunch: true,
      updateLogs: logs,
    });
    expect(formatted).toContain(
      'Update Logs: [error] UpdateServerUnreachable (remote.checkUnreachable)',
    );
    expect(formatted).not.toContain('token=123');
  });
});

describe('expo-notifications Android badge guards (SDK 59)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 0 and false on Android after ShortcutBadger removal', async () => {
    mocks.platform.OS = 'android';
    expect(await getNotificationBadgeCountAsync()).toBe(0);
    expect(await setNotificationBadgeCountAsync(5)).toBe(false);
    expect(mocks.notifications.getBadgeCountAsync).not.toHaveBeenCalled();
    expect(mocks.notifications.setBadgeCountAsync).not.toHaveBeenCalled();
  });

  it('delegates to native badge methods on iOS', async () => {
    mocks.platform.OS = 'ios';
    expect(await getNotificationBadgeCountAsync()).toBe(4);
    expect(await setNotificationBadgeCountAsync(2)).toBe(true);
    expect(mocks.notifications.getBadgeCountAsync).toHaveBeenCalledTimes(1);
    expect(mocks.notifications.setBadgeCountAsync).toHaveBeenCalledWith(2);
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { type El, findFirst, collectText } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  const storage = new Map<string, string>();
  const asyncStorage = {
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      storage.set(key, val);
    }),
  };

  const localAuth = {
    SecurityLevel: {
      NONE: 0,
      SECRET: 1,
      BIOMETRIC_WEAK: 2,
      BIOMETRIC_STRONG: 3,
    },
    hasHardwareAsync: vi.fn().mockResolvedValue(true),
    isEnrolledAsync: vi.fn().mockResolvedValue(true),
    getEnrolledLevelAsync: vi.fn().mockResolvedValue(3),
    authenticateAsync: vi.fn().mockResolvedValue({ success: true }),
  };

  const secureStorage = new Map<string, string>();
  const secureStore = {
    isAvailableAsync: vi.fn(async () => true),
    canUseDeviceCredentialsAuthentication: vi.fn(() => true),
    canUseBiometricAuthentication: vi.fn(() => true),
    setItemAsync: vi.fn(async (key: string, val: string) => {
      secureStorage.set(key, val);
    }),
    getItemAsync: vi.fn(async (key: string) => secureStorage.get(key) ?? null),
    deleteItemAsync: vi.fn(async (key: string) => {
      secureStorage.delete(key);
    }),
  };

  let hookStates: unknown[] = [];
  let effectDeps: Array<readonly unknown[] | undefined> = [];
  const refStates = new Map<number, { current: unknown }>();
  let hookIndex = 0;
  let pendingEffects: Array<() => void | (() => void)> = [];
  let effectCleanups: Array<() => void> = [];
  let effectsEnabled = false;

  const resetHookState = () => {
    for (const cleanup of effectCleanups) {
      cleanup();
    }
    effectCleanups = [];
    pendingEffects = [];
    effectsEnabled = false;
    hookStates = [];
    effectDeps = [];
    refStates.clear();
    hookIndex = 0;
  };
  const beginRender = () => {
    hookIndex = 0;
    pendingEffects = [];
  };
  const enableEffects = () => {
    effectsEnabled = true;
  };
  const flushEffects = () => {
    const effects = pendingEffects;
    pendingEffects = [];
    for (const effect of effects) {
      const cleanup = effect();
      if (typeof cleanup === 'function') {
        effectCleanups.push(cleanup);
      }
    }
  };
  const flushMicrotasks = async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const isZeroArgFn = (value: unknown): value is () => unknown => typeof value === 'function';
  const isUnaryFn = (value: unknown): value is (arg: unknown) => unknown =>
    typeof value === 'function';
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: (initial: unknown) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = isZeroArgFn(initial) ? initial() : initial;
      }
      const setState = (next: unknown) => {
        hookStates[idx] = isUnaryFn(next) ? next(hookStates[idx]) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookIndex++;
      if (!effectsEnabled) return;
      const prevDeps = effectDeps[idx];
      const changed =
        !deps ||
        !prevDeps ||
        deps.length !== prevDeps.length ||
        deps.some((dep, i) => !Object.is(dep, prevDeps[i]));
      if (changed) {
        effectDeps[idx] = deps;
        pendingEffects.push(effect);
      }
    },
    useCallback: <T>(fn: T) => fn,
    useRef: (initial: unknown) => {
      const idx = hookIndex++;
      const existing = refStates.get(idx);
      if (existing) return existing;
      const created = { current: initial };
      refStates.set(idx, created);
      return created;
    },
  };
  react.default = react;

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TextInput = function TextInput() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const Image = function Image() {
    return null;
  };
  const Switch = function Switch() {
    return null;
  };
  const Modal = function Modal() {
    return null;
  };
  const IconMock = function IconMock() {
    return null;
  };

  const showToast = vi.fn();
  const showError = vi.fn();
  const showSuccess = vi.fn();

  const appStateListeners = new Set<(state: string) => void>();
  const emitAppState = (state: string) => {
    for (const listener of appStateListeners) {
      listener(state);
    }
  };

  const reactNative = {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ActivityIndicator,
    Image,
    Switch,
    Modal,
    Alert: { alert: vi.fn() },
    AppState: {
      addEventListener: vi.fn((_event: string, listener: (state: string) => void) => {
        appStateListeners.add(listener);
        return {
          remove: vi.fn(() => {
            appStateListeners.delete(listener);
          }),
        };
      }),
    },
    Platform: { OS: 'android' as 'android' | 'ios' | 'web' },
    StyleSheet: {
      create: <T>(styles: T) => styles,
    },
  };

  const expoHaptics = {
    ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
    impactAsync: vi.fn().mockResolvedValue(undefined),
  };

  const lucideIcons = {
    Lock: IconMock,
    Globe: IconMock,
    LogOut: IconMock,
    User: IconMock,
  };

  const handleToggleAppLock = vi.fn().mockResolvedValue(undefined);
  const accountSettingsState = {
    user: { userId: 'u1', email: 'user@example.com' },
    accounts: [],
    displayName: 'Test User',
    handleChangeDisplayName: vi.fn(),
    avatarUrl: null,
    failedAvatarUrl: null,
    setFailedAvatarUrl: vi.fn(),
    accountInitials: 'TU',
    suggestedName: null,
    suggestionBusy: false,
    handleSuggestion: vi.fn(),
    homeTimeZone: 'America/Los_Angeles',
    deviceTimeZone: 'America/Los_Angeles',
    homeTimeZoneBusy: false,
    handleUseDeviceTimeZone: vi.fn(),
    switchingUserId: null,
    handleSwitchAccount: vi.fn(),
    handleAddAccountPress: vi.fn(),
    handleAddTestAccountPress: vi.fn(),
    confirmLogout: vi.fn(),
    confirmLogoutAll: vi.fn(),
    appLockEnabled: false,
    appLockBusy: false,
    appLockAvailable: true,
    appLockAuthMethod: 'biometrics_or_device_credentials' as
      | 'biometrics_or_device_credentials'
      | 'biometrics'
      | 'device_credentials'
      | 'none',
    appLockUnavailableReason: undefined as string | undefined,
    handleToggleAppLock,
  };

  return {
    storage,
    secureStorage,
    asyncStorage,
    localAuth,
    secureStore,
    resetHookState,
    beginRender,
    enableEffects,
    flushEffects,
    flushMicrotasks,
    emitAppState,
    react,
    jsxRuntime,
    reactNative,
    expoHaptics,
    lucideIcons,
    View,
    Text,
    TouchableOpacity,
    Switch,
    Modal,
    showToast,
    showError,
    showSuccess,
    handleToggleAppLock,
    accountSettingsState,
  };
});

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: mocks.asyncStorage,
}));
vi.mock('expo-local-authentication', () => mocks.localAuth);
vi.mock('expo-secure-store', () => mocks.secureStore);
vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('expo-haptics', () => mocks.expoHaptics);
vi.mock('lucide-react-native', () => mocks.lucideIcons);

vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      bg: '#ffffff',
      cardBg: '#f9fafb',
      cardBorder: '#e5e7eb',
      textPrimary: '#111827',
      textSecondary: '#4b5563',
      textMuted: '#6b7280',
      accent: '#3b82f6',
      accentLight: '#dbeafe',
      inputBg: '#f3f4f6',
      inputBorder: '#d1d5db',
      inputPlaceholder: '#9ca3af',
      danger: '#ef4444',
    },
    hapticsEnabled: true,
  }),
}));

vi.mock('../mobile/src/context/AuthContext', () => ({
  useAuth: () => ({
    user: { userId: 'u1', email: 'user@example.com' },
    token: 'tok-123',
    isLoading: false,
    accounts: [],
    logout: vi.fn(),
    logoutAll: vi.fn(),
    switchAccount: vi.fn(),
    addAccount: vi.fn(),
    addTestAccount: vi.fn(),
  }),
}));

vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showToast: mocks.showToast,
    showError: mocks.showError,
    showSuccess: mocks.showSuccess,
  }),
}));

vi.mock('../mobile/src/services/signOutConfirmation', () => ({
  confirmSignOutWithDraftWarning: vi.fn(),
}));

vi.mock('../mobile/src/services/timeZoneSync', () => ({
  getKnownHomeTimeZone: () => 'America/Los_Angeles',
  setHomeTimeZone: vi.fn(),
  subscribeHomeTimeZone: () => () => {},
}));

vi.mock('../mobile/src/services/displayNameSuggestion', () => ({
  acceptDisplayNameSuggestion: vi.fn(),
  dismissDisplayNameSuggestion: vi.fn(),
  subscribeDisplayNameSuggestion: () => () => {},
  suggestionMessage: (name: string) => name,
}));

vi.mock('../mobile/src/api/client', () => ({
  DEV_TEST_AUTH_ENABLED: false,
}));

vi.mock('../mobile/src/hooks/settings/useAccountSettings', () => ({
  useAccountSettings: () => mocks.accountSettingsState,
}));

import {
  APP_LOCK_GRACE_PERIOD_MS,
  authenticateAppLock,
  getAppLockAvailability,
  getAppLockEnabled,
  isAppLockPaused,
  pauseAppLock,
  resumeAppLock,
  setAppLockEnabled,
  shouldLockOnForeground,
  subscribeAppLockEnabled,
} from '../mobile/src/services/appLock';
import { AppLockGate } from '../mobile/src/components/AppLockGate';
import { AccountSettingsSection } from '../mobile/src/components/settings/AccountSettingsSection';

describe('appLock service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.storage.clear();
    mocks.secureStorage.clear();
    mocks.reactNative.Platform.OS = 'android';
    mocks.localAuth.hasHardwareAsync.mockResolvedValue(true);
    mocks.localAuth.isEnrolledAsync.mockResolvedValue(true);
    mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(
      mocks.localAuth.SecurityLevel.BIOMETRIC_STRONG,
    );
    mocks.localAuth.authenticateAsync.mockResolvedValue({ success: true });
    mocks.secureStore.isAvailableAsync.mockResolvedValue(true);
    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
    mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(true);
    mocks.secureStore.setItemAsync.mockImplementation(async (key: string, val: string) => {
      mocks.secureStorage.set(key, val);
    });
    mocks.secureStore.getItemAsync.mockImplementation(
      async (key: string) => mocks.secureStorage.get(key) ?? null,
    );
    mocks.secureStore.deleteItemAsync.mockImplementation(async (key: string) => {
      mocks.secureStorage.delete(key);
    });
    mocks.resetHookState();
    // Reset pause count to 0
    for (let i = 0; i < 5; i += 1) {
      resumeAppLock();
    }
    mocks.accountSettingsState.appLockEnabled = false;
    mocks.accountSettingsState.appLockBusy = false;
    mocks.accountSettingsState.appLockAvailable = true;
    mocks.accountSettingsState.appLockAuthMethod = 'biometrics_or_device_credentials';
    mocks.accountSettingsState.appLockUnavailableReason = undefined;
  });

  describe('shouldLockOnForeground', () => {
    it('returns false when disabled, signed out, paused, or backgroundedAt is null', () => {
      const now = 100_000;
      const bg = now - APP_LOCK_GRACE_PERIOD_MS - 1000;

      expect(
        shouldLockOnForeground({
          enabled: false,
          isAuthenticated: true,
          isPaused: false,
          backgroundedAt: bg,
          now,
        }),
      ).toBe(false);

      expect(
        shouldLockOnForeground({
          enabled: true,
          isAuthenticated: false,
          isPaused: false,
          backgroundedAt: bg,
          now,
        }),
      ).toBe(false);

      expect(
        shouldLockOnForeground({
          enabled: true,
          isAuthenticated: true,
          isPaused: true,
          backgroundedAt: bg,
          now,
        }),
      ).toBe(false);

      expect(
        shouldLockOnForeground({
          enabled: true,
          isAuthenticated: true,
          isPaused: false,
          backgroundedAt: null,
          now,
        }),
      ).toBe(false);
    });

    it('returns false when elapsed is less than 30_000ms and true when >= 30_000ms', () => {
      const now = 100_000;
      expect(
        shouldLockOnForeground({
          enabled: true,
          isAuthenticated: true,
          isPaused: false,
          backgroundedAt: now - (APP_LOCK_GRACE_PERIOD_MS - 1),
          now,
        }),
      ).toBe(false);

      expect(
        shouldLockOnForeground({
          enabled: true,
          isAuthenticated: true,
          isPaused: false,
          backgroundedAt: now - APP_LOCK_GRACE_PERIOD_MS,
          now,
        }),
      ).toBe(true);
    });
  });

  describe('pauseAppLock / resumeAppLock', () => {
    it('reference-counts nested pauses and clamps at 0', () => {
      expect(isAppLockPaused()).toBe(false);
      resumeAppLock();
      expect(isAppLockPaused()).toBe(false);

      pauseAppLock();
      pauseAppLock();
      expect(isAppLockPaused()).toBe(true);

      resumeAppLock();
      expect(isAppLockPaused()).toBe(true);

      resumeAppLock();
      expect(isAppLockPaused()).toBe(false);

      resumeAppLock();
      expect(isAppLockPaused()).toBe(false);
    });
  });

  describe('getAppLockAvailability', () => {
    const mockDeviceCredentialsOnly = () => {
      mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
      mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
      mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
      mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
      mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);
    };

    const mockNoCredentials = () => {
      mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
      mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
      mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
      mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(false);
      mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);
    };

    it('returns available: true when biometrics are enrolled', async () => {
      mocks.localAuth.hasHardwareAsync.mockResolvedValueOnce(true);
      mocks.localAuth.isEnrolledAsync.mockResolvedValueOnce(true);
      mocks.localAuth.getEnrolledLevelAsync.mockResolvedValueOnce(
        mocks.localAuth.SecurityLevel.BIOMETRIC_STRONG,
      );
      mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValueOnce(true);
      mocks.secureStore.canUseBiometricAuthentication.mockReturnValueOnce(true);

      const res = await getAppLockAvailability();
      expect(res).toEqual({
        available: true,
        hasHardware: true,
        isEnrolled: true,
        canUseBiometrics: true,
        canUseDeviceCredentials: true,
        authMethod: 'biometrics_or_device_credentials',
      });
    });

    it('returns available: true for PIN-only devices (SecurityLevel.SECRET) even without SecureStore deviceCredentials', async () => {
      mockNoCredentials();
      mocks.localAuth.getEnrolledLevelAsync.mockResolvedValueOnce(
        mocks.localAuth.SecurityLevel.SECRET,
      );

      const res = await getAppLockAvailability();
      expect(res).toEqual({
        available: true,
        hasHardware: false,
        isEnrolled: false,
        canUseBiometrics: false,
        canUseDeviceCredentials: false,
        authMethod: 'device_credentials',
      });
    });

    it('returns available: true via SecureStore deviceCredentials even when LocalAuthentication reports NONE', async () => {
      mockDeviceCredentialsOnly();

      const res = await getAppLockAvailability();
      expect(res).toEqual({
        available: true,
        hasHardware: false,
        isEnrolled: false,
        canUseBiometrics: false,
        canUseDeviceCredentials: true,
        authMethod: 'device_credentials',
      });
    });

    it('returns available: false with clear reason when neither biometrics nor device credentials are enrolled', async () => {
      mockNoCredentials();

      const res = await getAppLockAvailability();
      expect(res).toEqual({
        available: false,
        hasHardware: false,
        isEnrolled: false,
        canUseBiometrics: false,
        canUseDeviceCredentials: false,
        authMethod: 'none',
        reason:
          'Set up biometrics or a device screen lock (PIN/pattern) in your device settings to enable App Lock.',
      });
    });
  });

  describe('authenticateAppLock', () => {
    it('returns success: true on successful biometric authentication', async () => {
      mocks.localAuth.authenticateAsync.mockResolvedValueOnce({ success: true });
      const res = await authenticateAppLock('Unlock sYnX');
      expect(res).toEqual({ success: true });
      expect(mocks.localAuth.authenticateAsync).toHaveBeenCalledWith({
        promptMessage: 'Unlock sYnX',
        disableDeviceFallback: false,
        cancelLabel: 'Cancel',
      });
      expect(mocks.secureStore.getItemAsync).not.toHaveBeenCalled();
    });

    it('uses SecureStore deviceCredentials path on PIN/pattern/password-only devices', async () => {
      mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
      mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
      mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
      mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
      mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);

      const enabledRes = await authenticateAppLock('Confirm to enable App Lock', {
        intent: 'enable',
      });
      expect(enabledRes).toEqual({ success: true });
      expect(mocks.secureStore.setItemAsync).toHaveBeenCalledWith('synx_app_lock_sentinel', '1', {
        requireAuthentication: 'deviceCredentials',
        authenticationPrompt: 'Confirm to enable App Lock',
        keychainService: 'synx_app_lock',
      });
      expect(mocks.localAuth.authenticateAsync).not.toHaveBeenCalled();

      const unlockRes = await authenticateAppLock('Unlock sYnX', { intent: 'unlock' });
      expect(unlockRes).toEqual({ success: true });
      expect(mocks.secureStore.getItemAsync).toHaveBeenCalledWith('synx_app_lock_sentinel', {
        requireAuthentication: 'deviceCredentials',
        authenticationPrompt: 'Unlock sYnX',
        keychainService: 'synx_app_lock',
      });
    });

    it('pre-clears stale sentinel on iOS before enabling deviceCredentials to avoid double-prompting', async () => {
      mocks.reactNative.Platform.OS = 'ios';
      mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
      mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
      mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
      mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
      mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);
      mocks.secureStorage.set('synx_app_lock_sentinel', '1');

      const res = await authenticateAppLock('Confirm to enable App Lock', { intent: 'enable' });
      expect(res).toEqual({ success: true });
      expect(mocks.secureStore.deleteItemAsync).toHaveBeenCalledWith('synx_app_lock_sentinel', {
        requireAuthentication: 'deviceCredentials',
        keychainService: 'synx_app_lock',
      });
      expect(mocks.secureStore.deleteItemAsync.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.secureStore.setItemAsync.mock.invocationCallOrder[0],
      );
    });

    it('verifies immediately on iOS when enabling deviceCredentials and cleans up on cancel', async () => {
      mocks.reactNative.Platform.OS = 'ios';
      mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
      mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
      mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
      mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
      mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);
      mocks.secureStore.getItemAsync.mockRejectedValueOnce(
        new Error('User canceled the operation.'),
      );

      const res = await authenticateAppLock('Confirm to enable App Lock', { intent: 'enable' });
      expect(res).toEqual({
        success: false,
        cancelled: true,
        error: 'Authentication cancelled',
      });
      expect(mocks.secureStore.deleteItemAsync).toHaveBeenCalledWith('synx_app_lock_sentinel', {
        requireAuthentication: 'deviceCredentials',
        keychainService: 'synx_app_lock',
      });
    });

    it('returns cancelled without deleting sentinel when user cancels deviceCredentials prompt', async () => {
      mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
      mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
      mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
      mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
      mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);
      await setAppLockEnabled(true);
      mocks.secureStorage.set('synx_app_lock_sentinel', '1');
      mocks.secureStore.getItemAsync.mockRejectedValueOnce(
        new Error('User canceled the authentication'),
      );

      const res = await authenticateAppLock('Unlock sYnX');
      expect(res).toEqual({
        success: false,
        cancelled: true,
        error: 'Authentication cancelled',
      });
      expect(mocks.secureStore.deleteItemAsync).not.toHaveBeenCalled();
      expect(await getAppLockEnabled()).toBe(true);
    });

    it.each([
      {
        label: 'invalidated read',
        expectedSetCalls: 2,
        seed: () => {
          mocks.secureStorage.set('synx_app_lock_sentinel', '1');
          mocks.secureStore.getItemAsync.mockRejectedValueOnce(
            new Error('KeyPermanentlyInvalidatedException'),
          );
          mocks.secureStore.setItemAsync.mockRejectedValueOnce(
            new Error('KeyPermanentlyInvalidatedException'),
          );
        },
        expectDeleted: true,
      },
      {
        label: 'null read',
        expectedSetCalls: 1,
        seed: () => {
          mocks.secureStore.getItemAsync.mockResolvedValueOnce(null);
        },
        expectDeleted: false,
      },
    ])(
      're-seeds Android sentinel permanently on $label so subsequent unlock succeeds via getItemAsync',
      async ({ expectedSetCalls, seed, expectDeleted }) => {
        mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
        mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
        mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
        mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
        mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);
        await setAppLockEnabled(true);
        seed();

        const first = await authenticateAppLock('Unlock sYnX', { intent: 'unlock' });
        expect(first).toEqual({ success: true, recovered: true, keyInvalidated: true });
        expect(mocks.secureStore.deleteItemAsync).toHaveBeenCalledTimes(expectDeleted ? 1 : 0);
        expect(mocks.secureStore.setItemAsync).toHaveBeenCalledTimes(expectedSetCalls);
        expect(mocks.secureStorage.get('synx_app_lock_sentinel')).toBe('1');
        expect(mocks.localAuth.authenticateAsync).not.toHaveBeenCalled();

        mocks.secureStore.setItemAsync.mockClear();
        mocks.secureStore.getItemAsync.mockClear();
        const second = await authenticateAppLock('Unlock sYnX', { intent: 'unlock' });
        expect(second).toEqual({ success: true });
        expect(mocks.secureStore.getItemAsync).toHaveBeenCalledTimes(1);
        expect(mocks.secureStore.setItemAsync).not.toHaveBeenCalled();
        expect(mocks.localAuth.authenticateAsync).not.toHaveBeenCalled();
      },
    );

    it('falls back to LocalAuthentication on Android when sentinel re-seed stays invalidated', async () => {
      mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
      mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
      mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
      mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
      mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);
      await setAppLockEnabled(true);
      mocks.secureStorage.set('synx_app_lock_sentinel', '1');
      mocks.secureStore.getItemAsync.mockRejectedValueOnce(
        new Error('KeyPermanentlyInvalidatedException'),
      );
      mocks.secureStore.setItemAsync.mockRejectedValueOnce(
        new Error('KeyPermanentlyInvalidatedException'),
      );
      mocks.secureStore.setItemAsync.mockRejectedValueOnce(
        new Error('KeyPermanentlyInvalidatedException'),
      );
      mocks.localAuth.authenticateAsync.mockResolvedValueOnce({ success: true });

      const res = await authenticateAppLock('Unlock sYnX', { intent: 'unlock' });
      expect(res).toEqual({
        success: true,
        recovered: true,
        keyInvalidated: true,
      });
      expect(mocks.localAuth.authenticateAsync).toHaveBeenCalledTimes(1);
    });

    it('disables App Lock and unlocks instead of trapping user when screen lock is removed', async () => {
      mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
      mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
      mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
      mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
      mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);
      await setAppLockEnabled(true);
      mocks.secureStore.getItemAsync.mockResolvedValueOnce(null);
      mocks.secureStore.setItemAsync.mockImplementationOnce(async () => {
        mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(false);
        throw new Error('KeyPermanentlyInvalidatedException');
      });
      mocks.localAuth.authenticateAsync.mockResolvedValueOnce({
        success: false,
        error: 'passcode_not_set',
      });

      const res = await authenticateAppLock('Unlock sYnX');
      expect(res).toEqual({
        success: true,
        recovered: true,
        keyInvalidated: true,
        error: 'Your device screen lock changed or was removed. App Lock has been turned off.',
      });
      expect(await getAppLockEnabled()).toBe(false);
    });

    it('recovers without locking out when device loses all credentials while App Lock is enabled', async () => {
      mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
      mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
      mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
      mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(false);
      mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);
      await setAppLockEnabled(true);

      const res = await authenticateAppLock('Unlock sYnX');
      expect(res).toEqual({
        success: true,
        recovered: true,
        keyInvalidated: true,
        error: 'Your device screen lock changed or was removed. App Lock has been turned off.',
      });
      expect(await getAppLockEnabled()).toBe(false);
    });

    it('returns cancelled: true with friendly message on user_cancel', async () => {
      mocks.localAuth.authenticateAsync.mockResolvedValueOnce({
        success: false,
        error: 'user_cancel',
      });
      const res = await authenticateAppLock();
      expect(res).toEqual({
        success: false,
        cancelled: true,
        error: 'Authentication cancelled',
      });
    });

    it('returns cancelled: false with friendly lockout message on lockout', async () => {
      mocks.localAuth.authenticateAsync.mockResolvedValueOnce({
        success: false,
        error: 'lockout',
      });
      const res = await authenticateAppLock();
      expect(res).toEqual({
        success: false,
        cancelled: false,
        error: 'Too many attempts. Try again or use your device PIN.',
      });
    });

    it('returns generic failure message on other authentication errors', async () => {
      mocks.localAuth.authenticateAsync.mockResolvedValueOnce({
        success: false,
        error: 'authentication_failed',
      });
      const res = await authenticateAppLock();
      expect(res).toEqual({
        success: false,
        cancelled: false,
        error: 'Authentication failed. Please try again.',
      });
    });

    it('catches thrown errors safely', async () => {
      mocks.localAuth.authenticateAsync.mockRejectedValueOnce(new Error('Sensor unavailable'));
      const res = await authenticateAppLock();
      expect(res).toEqual({
        success: false,
        cancelled: false,
        error: 'Authentication failed. Please try again.',
      });
    });
  });

  describe('persistence and subscription', () => {
    it('persists appLockEnabled in AsyncStorage and notifies subscribers', async () => {
      expect(await getAppLockEnabled()).toBe(false);

      const listener = vi.fn();
      const unsub = subscribeAppLockEnabled(listener);

      await setAppLockEnabled(true);
      expect(mocks.storage.get('@synx_app_lock_enabled')).toBe('true');
      expect(await getAppLockEnabled()).toBe(true);
      expect(listener).toHaveBeenCalledWith(true);

      unsub();
      await setAppLockEnabled(false);
      expect(await getAppLockEnabled()).toBe(false);
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });
});

describe('AppLockGate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resetHookState();
  });

  it('renders nothing when locked is false', () => {
    mocks.beginRender();
    const tree = AppLockGate({ testState: { locked: false } });
    expect(tree).toBeNull();
  });

  it('renders lock modal with heading and Unlock button when locked is true and invokes onUnlock', () => {
    const onUnlock = vi.fn();
    mocks.beginRender();
    const tree = AppLockGate({
      testState: { locked: true, error: 'Authentication cancelled', onUnlock },
    });

    const modal = findFirst(tree, (el: El) => el.type === mocks.Modal);
    expect(modal).not.toBeNull();
    expect(modal?.props.visible).toBe(true);
    expect(collectText(tree)).toContain('sYnX is locked');
    expect(collectText(tree)).toContain('Authenticate to access your tasks');
    expect(collectText(tree)).toContain('Authentication cancelled');

    const unlockBtn = findFirst(
      tree,
      (el: El) => el.type === mocks.TouchableOpacity && el.props.testID === 'app-lock-unlock-btn',
    );
    expect(unlockBtn).not.toBeNull();
    const onUnlockPress = unlockBtn?.props.onPress;
    expect(typeof onUnlockPress).toBe('function');
    if (typeof onUnlockPress === 'function') {
      Reflect.apply(onUnlockPress, undefined, []);
    }
    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it('renders device-credentials subtitle when authMethod is device_credentials', () => {
    mocks.beginRender();
    const tree = AppLockGate({
      testState: { locked: true, authMethod: 'device_credentials' },
    });
    expect(collectText(tree)).toContain(
      'Use your device PIN, pattern, or passcode to access your tasks',
    );
  });

  it('shows recovery info toast when unlock turns off App Lock due to removed screen lock', async () => {
    mocks.storage.clear();
    mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
    mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
    mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(false);
    mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);
    await setAppLockEnabled(true);

    mocks.enableEffects();
    mocks.beginRender();
    void AppLockGate({});
    mocks.flushEffects();
    await mocks.flushMicrotasks();

    mocks.beginRender();
    void AppLockGate({});
    mocks.flushEffects();
    await mocks.flushMicrotasks();

    expect(mocks.showToast).toHaveBeenCalledWith(
      'Your device screen lock changed or was removed. App Lock has been turned off.',
      'info',
    );
    expect(await getAppLockEnabled()).toBe(false);
  });

  it('refreshes availability when AppState returns to active', async () => {
    mocks.storage.clear();
    mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
    mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
    mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(false);
    mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);

    mocks.enableEffects();
    mocks.beginRender();
    void AppLockGate({});
    mocks.flushEffects();
    await mocks.flushMicrotasks();

    const initialCalls = mocks.localAuth.getEnrolledLevelAsync.mock.calls.length;
    mocks.emitAppState('active');
    await mocks.flushMicrotasks();

    expect(mocks.localAuth.getEnrolledLevelAsync.mock.calls.length).toBeGreaterThan(initialCalls);
  });
});

describe('AccountSettingsSection App Lock UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resetHookState();
    mocks.accountSettingsState.appLockEnabled = false;
    mocks.accountSettingsState.appLockBusy = false;
    mocks.accountSettingsState.appLockAvailable = true;
    mocks.accountSettingsState.appLockAuthMethod = 'biometrics_or_device_credentials';
    mocks.accountSettingsState.appLockUnavailableReason = undefined;
  });

  it('renders settings-app-lock-switch and calls handleToggleAppLock on change', () => {
    mocks.beginRender();
    const tree = AccountSettingsSection({
      initialAccount: {
        displayName: 'Test User',
        avatarUrl: null,
        suggestedName: null,
        homeTimeZone: 'America/Los_Angeles',
      },
      accountLoaded: true,
      onSaveDisplayName: async () => true,
      triggerImpact: vi.fn(),
    });

    const appLockSwitch = findFirst(
      tree,
      (el: El) => el.type === mocks.Switch && el.props.testID === 'settings-app-lock-switch',
    );
    expect(appLockSwitch).not.toBeNull();
    expect(appLockSwitch?.props.value).toBe(false);
    expect(appLockSwitch?.props.disabled).toBe(false);
    expect(collectText(tree)).toContain('SECURITY');
    expect(collectText(tree)).toContain('App Lock');
    expect(collectText(tree)).toContain(
      'Require biometrics or device PIN/passcode when opening sYnX',
    );

    const onValueChange = appLockSwitch?.props.onValueChange;
    expect(typeof onValueChange).toBe('function');
    if (typeof onValueChange === 'function') {
      Reflect.apply(onValueChange, undefined, [true]);
    }
    expect(mocks.handleToggleAppLock).toHaveBeenCalledWith(true);
  });

  it('shows PIN/pattern/passcode copy when only device credentials are available', () => {
    mocks.accountSettingsState.appLockAuthMethod = 'device_credentials';
    mocks.beginRender();
    const tree = AccountSettingsSection({
      initialAccount: {
        displayName: 'Test User',
        avatarUrl: null,
        suggestedName: null,
        homeTimeZone: 'America/Los_Angeles',
      },
      accountLoaded: true,
      onSaveDisplayName: async () => true,
      triggerImpact: vi.fn(),
    });

    expect(collectText(tree)).toContain(
      'Require device PIN, pattern, or passcode when opening sYnX',
    );
  });

  it('displays appLockUnavailableReason and disables switch when unavailable', () => {
    const reason =
      'Set up biometrics or a device screen lock (PIN/pattern) in your device settings to enable App Lock.';
    mocks.accountSettingsState.appLockAvailable = false;
    mocks.accountSettingsState.appLockUnavailableReason = reason;

    mocks.beginRender();
    const tree = AccountSettingsSection({
      initialAccount: {
        displayName: 'Test User',
        avatarUrl: null,
        suggestedName: null,
        homeTimeZone: 'America/Los_Angeles',
      },
      accountLoaded: true,
      onSaveDisplayName: async () => true,
      triggerImpact: vi.fn(),
    });

    const appLockSwitch = findFirst(
      tree,
      (el: El) => el.type === mocks.Switch && el.props.testID === 'settings-app-lock-switch',
    );
    expect(appLockSwitch?.props.disabled).toBe(true);
    expect(collectText(tree)).toContain(reason);
  });
});

describe('useAccountSettings handleToggleAppLock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.storage.clear();
    mocks.secureStorage.clear();
    mocks.reactNative.Platform.OS = 'android';
    mocks.localAuth.hasHardwareAsync.mockResolvedValue(true);
    mocks.localAuth.isEnrolledAsync.mockResolvedValue(true);
    mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(
      mocks.localAuth.SecurityLevel.BIOMETRIC_STRONG,
    );
    mocks.localAuth.authenticateAsync.mockResolvedValue({ success: true });
    mocks.secureStore.isAvailableAsync.mockResolvedValue(true);
    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
    mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(true);
    mocks.resetHookState();
  });

  async function renderUseAccountSettings(triggerImpact = vi.fn()) {
    const actual = await vi.importActual<
      typeof import('../mobile/src/hooks/settings/useAccountSettings')
    >('../mobile/src/hooks/settings/useAccountSettings');
    const render = () => {
      mocks.beginRender();
      return actual.useAccountSettings({
        initialAccount: {
          displayName: 'Test User',
          avatarUrl: null,
          suggestedName: null,
          homeTimeZone: 'America/Los_Angeles',
        },
        accountLoaded: true,
        onSaveDisplayName: async () => true,
        triggerImpact,
      });
    };
    return { render, triggerImpact };
  }

  it('blocks enable when unavailable and calls showError', async () => {
    mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
    mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
    mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(false);
    mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);

    const { render } = await renderUseAccountSettings();
    const hook = render();
    await hook.handleToggleAppLock(true);

    expect(mocks.showError).toHaveBeenCalledWith(
      'Set up biometrics or a device screen lock (PIN/pattern) in your device settings to enable App Lock.',
    );
    expect(mocks.localAuth.authenticateAsync).not.toHaveBeenCalled();
    expect(mocks.secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(await getAppLockEnabled()).toBe(false);
  });

  it('enables and disables via deviceCredentials when biometrics are not enrolled', async () => {
    mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
    mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
    mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
    mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);

    const { render, triggerImpact } = await renderUseAccountSettings();
    let hook = render();
    await hook.handleToggleAppLock(true);

    expect(await getAppLockEnabled()).toBe(true);
    expect(mocks.secureStorage.get('synx_app_lock_sentinel')).toBe('1');
    expect(mocks.localAuth.authenticateAsync).not.toHaveBeenCalled();
    expect(triggerImpact).toHaveBeenCalledTimes(1);
    expect(mocks.showSuccess).toHaveBeenCalledWith('App Lock enabled');

    hook = render();
    await hook.handleToggleAppLock(false);

    expect(await getAppLockEnabled()).toBe(false);
    expect(mocks.secureStorage.has('synx_app_lock_sentinel')).toBe(false);
    expect(triggerImpact).toHaveBeenCalledTimes(2);
    expect(mocks.showSuccess).toHaveBeenCalledWith('App Lock disabled');
  });

  it('keeps state unchanged without calling showError when auth is cancelled', async () => {
    mocks.localAuth.hasHardwareAsync.mockResolvedValue(true);
    mocks.localAuth.isEnrolledAsync.mockResolvedValue(true);
    mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(
      mocks.localAuth.SecurityLevel.BIOMETRIC_STRONG,
    );
    mocks.localAuth.authenticateAsync.mockResolvedValueOnce({
      success: false,
      error: 'user_cancel',
    });

    const { render } = await renderUseAccountSettings();
    const hook = render();
    await hook.handleToggleAppLock(true);

    expect(mocks.showError).not.toHaveBeenCalled();
    expect(mocks.showSuccess).not.toHaveBeenCalled();
    expect(await getAppLockEnabled()).toBe(false);
  });

  it('keeps App Lock enabled without calling showError when disable auth is cancelled', async () => {
    await setAppLockEnabled(true);
    mocks.localAuth.authenticateAsync.mockResolvedValueOnce({
      success: false,
      error: 'user_cancel',
    });

    const { render } = await renderUseAccountSettings();
    const hook = render();
    await hook.handleToggleAppLock(false);

    expect(mocks.showError).not.toHaveBeenCalled();
    expect(mocks.showSuccess).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();
    expect(await getAppLockEnabled()).toBe(true);
  });

  it('shows recovery message, avoids duplicate disable write, and refreshes availability when disabling after lock removal', async () => {
    await setAppLockEnabled(true);
    mocks.asyncStorage.setItem.mockClear();
    mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
    mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
    mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(false);
    mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);

    const { render } = await renderUseAccountSettings();
    let hook = render();
    await hook.handleToggleAppLock(false);

    expect(mocks.asyncStorage.setItem).toHaveBeenCalledTimes(1);
    expect(mocks.asyncStorage.setItem).toHaveBeenCalledWith('@synx_app_lock_enabled', 'false');
    expect(mocks.showToast).toHaveBeenCalledWith(
      'Your device screen lock changed or was removed. App Lock has been turned off.',
      'info',
    );
    expect(mocks.showSuccess).not.toHaveBeenCalled();
    expect(await getAppLockEnabled()).toBe(false);

    hook = render();
    expect(hook.appLockEnabled).toBe(false);
    expect(hook.appLockAvailable).toBe(false);
    expect(hook.appLockAuthMethod).toBe('none');
    expect(hook.appLockUnavailableReason).toBe(
      'Set up biometrics or a device screen lock (PIN/pattern) in your device settings to enable App Lock.',
    );
  });

  it('refreshes availability when AppState returns to active', async () => {
    mocks.localAuth.hasHardwareAsync.mockResolvedValue(false);
    mocks.localAuth.isEnrolledAsync.mockResolvedValue(false);
    mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(mocks.localAuth.SecurityLevel.NONE);
    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(false);
    mocks.secureStore.canUseBiometricAuthentication.mockReturnValue(false);

    mocks.enableEffects();
    const { render } = await renderUseAccountSettings();
    render();
    mocks.flushEffects();
    await mocks.flushMicrotasks();

    let hook = render();
    expect(hook.appLockAvailable).toBe(false);

    mocks.secureStore.canUseDeviceCredentialsAuthentication.mockReturnValue(true);
    mocks.emitAppState('active');
    await mocks.flushMicrotasks();

    hook = render();
    expect(hook.appLockAvailable).toBe(true);
    expect(hook.appLockAuthMethod).toBe('device_credentials');
  });

  it('calls showError on non-cancel auth failure', async () => {
    mocks.localAuth.hasHardwareAsync.mockResolvedValue(true);
    mocks.localAuth.isEnrolledAsync.mockResolvedValue(true);
    mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(
      mocks.localAuth.SecurityLevel.BIOMETRIC_STRONG,
    );
    mocks.localAuth.authenticateAsync.mockResolvedValueOnce({
      success: false,
      error: 'lockout',
    });

    const { render } = await renderUseAccountSettings();
    const hook = render();
    await hook.handleToggleAppLock(true);

    expect(mocks.showError).toHaveBeenCalledWith(
      'Too many attempts. Try again or use your device PIN.',
    );
    expect(await getAppLockEnabled()).toBe(false);
  });

  it('persists setAppLockEnabled and calls showSuccess on auth success for enable and disable', async () => {
    mocks.localAuth.hasHardwareAsync.mockResolvedValue(true);
    mocks.localAuth.isEnrolledAsync.mockResolvedValue(true);
    mocks.localAuth.getEnrolledLevelAsync.mockResolvedValue(
      mocks.localAuth.SecurityLevel.BIOMETRIC_STRONG,
    );
    mocks.localAuth.authenticateAsync.mockResolvedValue({ success: true });

    const { render, triggerImpact } = await renderUseAccountSettings();
    let hook = render();
    await hook.handleToggleAppLock(true);

    expect(await getAppLockEnabled()).toBe(true);
    expect(triggerImpact).toHaveBeenCalledTimes(1);
    expect(mocks.showSuccess).toHaveBeenCalledWith('App Lock enabled');

    hook = render();
    expect(hook.appLockEnabled).toBe(true);
    await hook.handleToggleAppLock(false);

    expect(await getAppLockEnabled()).toBe(false);
    expect(triggerImpact).toHaveBeenCalledTimes(2);
    expect(mocks.showSuccess).toHaveBeenCalledWith('App Lock disabled');
  });
});

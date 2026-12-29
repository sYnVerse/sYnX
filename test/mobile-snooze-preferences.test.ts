import { describe, it, expect, vi, beforeEach } from 'vitest';
import useNotificationsSettingsSource from '../mobile/src/hooks/settings/useNotificationsSettings.ts?raw';
import authContextSource from '../mobile/src/context/AuthContext.tsx?raw';
import notificationsSource from '../mobile/src/services/notifications.ts?raw';
import { findFirst } from './helpers/jsxTree';
import { REMINDER_SNOOZE_PRESET_MINUTES } from '../shared';

const mocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const isInitializer = <T>(value: T | (() => T)): value is () => T =>
    typeof value === 'function';
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => [
      isInitializer(initial) ? initial() : initial,
      vi.fn(),
    ],
    useRef: <T>(initial: T) => ({ current: initial }),
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
  };
  react.default = react;

  const makePrimitive = (name: string) => {
    const fn = function Primitive() {
      return null;
    };
    Object.defineProperty(fn, 'name', { value: name });
    return fn;
  };

  const View = makePrimitive('View');
  const Text = makePrimitive('Text');
  const Switch = makePrimitive('Switch');
  const TextInput = makePrimitive('TextInput');
  const TouchableOpacity = makePrimitive('TouchableOpacity');
  const ActivityIndicator = makePrimitive('ActivityIndicator');

  const reactNative = {
    View,
    Text,
    Switch,
    TextInput,
    TouchableOpacity,
    ActivityIndicator,
    StyleSheet: {
      create: <T>(styles: T) => styles,
    },
  };

  const theme = {
    bg: '#0F172A',
    surface: '#1E293B',
    cardBg: '#1E293B',
    cardBorder: '#334155',
    inputBg: '#0F172A',
    inputBorder: '#334155',
    inputPlaceholder: '#64748B',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    accent: '#6366F1',
    accentLight: 'rgba(99, 102, 241, 0.15)',
    onAccent: '#FFFFFF',
    danger: '#EF4444',
    success: '#22C55E',
  };

  const handleSelectSnoozePreset = vi.fn();
  const handleChangeCustomSnoozeInput = vi.fn();
  const handleApplyCustomSnooze = vi.fn();
  const snoozeState = {
    snoozeMinutes: 10,
    customSnoozeInput: '10',
    customSnoozeError: 'Enter 1–1,440 minutes' as string | null,
  };

  const storage = new Map<string, string>();
  const asyncStorage = {
    default: {
      getItem: vi.fn(async (k: string) => storage.get(k) ?? null),
      setItem: vi.fn(async (k: string, v: string) => {
        storage.set(k, v);
      }),
      removeItem: vi.fn(async (k: string) => {
        storage.delete(k);
      }),
    },
  };
  const apiClient = {
    get: vi.fn(),
    put: vi.fn(),
  };
  return {
    react,
    jsxRuntime,
    reactNative,
    theme,
    View,
    Text,
    TextInput,
    TouchableOpacity,
    handleSelectSnoozePreset,
    handleChangeCustomSnoozeInput,
    handleApplyCustomSnooze,
    snoozeState,
    storage,
    asyncStorage,
    apiClient,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('../node_modules/react', () => mocks.react);
vi.mock('../node_modules/react/index.js', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime.js', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => mocks.jsxRuntime);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native/index.js', () => mocks.reactNative);

vi.mock('lucide-react-native', () => ({
  Bell: mocks.View,
  ChevronRight: mocks.View,
  ExternalLink: mocks.View,
  Smartphone: mocks.View,
}));

vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({ theme: mocks.theme }),
}));

vi.mock('../mobile/src/components/PhoneCarrierPickerModal', () => ({
  PhoneCarrierPickerModal: () => null,
}));

vi.mock('../mobile/src/services/notifications', () => ({
  openAppSystemSettings: vi.fn(),
}));

vi.mock('../mobile/src/hooks/settings/useNotificationsSettings', () => ({
  useNotificationsSettings: () => ({
    pushEnabled: true,
    pushStatus: 'granted',
    pushStatusLabel: 'Enabled',
    pushBusy: false,
    handlePushToggle: vi.fn(),
    snoozeMinutes: mocks.snoozeState.snoozeMinutes,
    customSnoozeInput: mocks.snoozeState.customSnoozeInput,
    handleChangeCustomSnoozeInput: mocks.handleChangeCustomSnoozeInput,
    customSnoozeError: mocks.snoozeState.customSnoozeError,
    snoozeBusy: false,
    handleSelectSnoozePreset: mocks.handleSelectSnoozePreset,
    handleApplyCustomSnooze: mocks.handleApplyCustomSnooze,
    emailEnabled: false,
    setEmailEnabled: vi.fn(),
    smsEnabled: false,
    setSmsEnabled: vi.fn(),
    phoneNumber: '',
    setPhoneNumber: vi.fn(),
    phoneCarrier: '',
    setPhoneCarrier: vi.fn(),
    carrierLabel: 'None (Twilio)',
    showCarrierPicker: false,
    setShowCarrierPicker: vi.fn(),
    discordWebhookUrl: '',
    setDiscordWebhookUrl: vi.fn(),
    savingRemote: false,
  }),
}));

vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../mobile/src/api/client', () => ({ apiClient: mocks.apiClient }));

import {
  STORAGE_KEY_SNOOZE_MINUTES,
  clearSnoozePreferences,
  getCachedSnoozeMinutes,
  loadSnoozePreferences,
  readSnoozeMinutesForNotification,
  resetSnoozePreferencesForTest,
  setSnoozeMinutesLocal,
  subscribeSnoozePreferences,
  syncSnoozeMinutesFromServer,
  updateSnoozeMinutesPreference,
} from '../mobile/src/services/snoozePreferences';
import { NotificationsSettingsSection } from '../mobile/src/components/settings/NotificationsSettingsSection';

describe('mobile snoozePreferences service & wiring (#211)', () => {
  beforeEach(() => {
    mocks.storage.clear();
    resetSnoozePreferencesForTest();
    vi.clearAllMocks();
  });

  it('loads stored duration or falls back to 10 minutes for missing/corrupt values', async () => {
    expect(await loadSnoozePreferences()).toBe(10);

    resetSnoozePreferencesForTest();
    mocks.storage.set(STORAGE_KEY_SNOOZE_MINUTES, '45');
    expect(await loadSnoozePreferences()).toBe(45);
    expect(getCachedSnoozeMinutes()).toBe(45);

    resetSnoozePreferencesForTest();
    mocks.storage.set(STORAGE_KEY_SNOOZE_MINUTES, '1441');
    expect(await loadSnoozePreferences()).toBe(10);

    resetSnoozePreferencesForTest();
    mocks.storage.set(STORAGE_KEY_SNOOZE_MINUTES, 'not-a-number');
    expect(await loadSnoozePreferences()).toBe(10);
  });

  it('readSnoozeMinutesForNotification reads directly from AsyncStorage for headless execution', async () => {
    mocks.storage.set(STORAGE_KEY_SNOOZE_MINUTES, '30');
    expect(await readSnoozeMinutesForNotification()).toBe(30);

    // Even if another execution context updates AsyncStorage directly, notification reader sees it
    mocks.storage.set(STORAGE_KEY_SNOOZE_MINUTES, '60');
    expect(await readSnoozeMinutesForNotification()).toBe(60);

    mocks.storage.set(STORAGE_KEY_SNOOZE_MINUTES, '0');
    expect(await readSnoozeMinutesForNotification()).toBe(10);
  });

  it('syncSnoozeMinutesFromServer and updateSnoozeMinutesPreference persist optimistically and roll back on error', async () => {
    const listener = vi.fn();
    const unsub = subscribeSnoozePreferences(listener);

    mocks.apiClient.get.mockResolvedValueOnce({ data: { settings: { snoozeMinutes: 15 } } });
    expect(await syncSnoozeMinutesFromServer()).toBe(15);
    expect(mocks.storage.get(STORAGE_KEY_SNOOZE_MINUTES)).toBe('15');

    // Client-side validation rejects invalid minutes without hitting server
    await expect(updateSnoozeMinutesPreference(0)).rejects.toThrow(/between 1 and 1,440/);
    await expect(updateSnoozeMinutesPreference(1441)).rejects.toThrow(/between 1 and 1,440/);
    await expect(updateSnoozeMinutesPreference(12.5)).rejects.toThrow(/between 1 and 1,440/);
    expect(mocks.apiClient.put).not.toHaveBeenCalled();

    // API failure rolls back cache and AsyncStorage
    mocks.apiClient.put.mockRejectedValueOnce(new Error('Network error'));
    await expect(updateSnoozeMinutesPreference(30)).rejects.toThrow('Network error');
    expect(getCachedSnoozeMinutes()).toBe(15);
    expect(mocks.storage.get(STORAGE_KEY_SNOOZE_MINUTES)).toBe('15');

    // Successful update writes server value locally
    mocks.apiClient.put.mockResolvedValueOnce({ data: { settings: { snoozeMinutes: 120 } } });
    expect(await updateSnoozeMinutesPreference(120)).toBe(120);
    expect(getCachedSnoozeMinutes()).toBe(120);
    expect(mocks.storage.get(STORAGE_KEY_SNOOZE_MINUTES)).toBe('120');
    expect(listener).toHaveBeenCalled();
    unsub();
  });

  it('setSnoozeMinutesLocal(null) resets to 10 and clearSnoozePreferences cleans storage without API calls', async () => {
    await setSnoozeMinutesLocal(60);
    expect(mocks.storage.get(STORAGE_KEY_SNOOZE_MINUTES)).toBe('60');

    await setSnoozeMinutesLocal(null);
    expect(mocks.storage.get(STORAGE_KEY_SNOOZE_MINUTES)).toBe('10');

    await clearSnoozePreferences();
    expect(mocks.storage.has(STORAGE_KEY_SNOOZE_MINUTES)).toBe(false);
    expect(getCachedSnoozeMinutes()).toBe(10);
    expect(mocks.apiClient.put).not.toHaveBeenCalled();
  });

  it('renders NotificationsSettingsSection snooze presets and custom controls and wires AuthContext/notification handler', () => {
    expect(useNotificationsSettingsSource).toContain('useSnoozePreferences');
    expect(authContextSource).toContain('setSnoozeMinutesLocal');
    expect(notificationsSource).toContain('readSnoozeMinutesForNotification');

    const tree = NotificationsSettingsSection({
      initialChannels: {
        emailEnabled: false,
        smsEnabled: false,
        phoneNumber: '',
        phoneCarrier: '',
        discordWebhookUrl: '',
      },
      channelsLoaded: true,
      onSaveChannels: vi.fn(async () => true),
      triggerImpact: vi.fn(),
    });

    for (const mins of REMINDER_SNOOZE_PRESET_MINUTES) {
      const chip = findFirst(
        tree,
        (el) =>
          el.type === mocks.TouchableOpacity &&
          el.props.testID === `settings-snooze-preset-${mins}`,
      );
      expect(chip, `preset ${mins}m chip renders`).not.toBeNull();
    }

    const callProp = (
      el: { props: Record<string, unknown> } | null,
      propName: string,
      ...args: unknown[]
    ) => {
      const fn = el?.props[propName];
      expect(typeof fn, propName).toBe('function');
      if (typeof fn === 'function') {
        Reflect.apply(fn, undefined, args);
      }
    };

    const thirtyMinChip = findFirst(
      tree,
      (el) => el.type === mocks.TouchableOpacity && el.props.testID === 'settings-snooze-preset-30',
    );
    callProp(thirtyMinChip, 'onPress');
    expect(mocks.handleSelectSnoozePreset).toHaveBeenCalledWith(30);

    const customInput = findFirst(
      tree,
      (el) => el.type === mocks.TextInput && el.props.testID === 'settings-snooze-custom-input',
    );
    expect(customInput).not.toBeNull();
    callProp(customInput, 'onChangeText', '45');
    expect(mocks.handleChangeCustomSnoozeInput).toHaveBeenCalledWith('45');

    const applyBtn = findFirst(
      tree,
      (el) =>
        el.type === mocks.TouchableOpacity && el.props.testID === 'settings-snooze-custom-apply',
    );
    expect(applyBtn).not.toBeNull();
    callProp(applyBtn, 'onPress');
    expect(mocks.handleApplyCustomSnooze).toHaveBeenCalledTimes(1);

    const errorEl = findFirst(
      tree,
      (el) => el.type === mocks.Text && el.props.testID === 'settings-snooze-error',
    );
    expect(errorEl).not.toBeNull();
  });
});

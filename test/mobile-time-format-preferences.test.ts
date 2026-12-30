import { describe, it, expect, vi, beforeEach } from 'vitest';
import appSource from '../mobile/App.tsx?raw';
import taskModalSource from '../mobile/src/components/TaskModal.tsx?raw';
import bulkActionBarSource from '../mobile/src/components/BulkActionBar.tsx?raw';
import taskRowSource from '../mobile/src/components/TaskRow.tsx?raw';
import calendarScreenSource from '../mobile/src/screens/CalendarScreen.tsx?raw';
import smartViewPaneSource from '../mobile/src/components/SmartViewPane.tsx?raw';
import { findAll, findFirst } from './helpers/jsxTree';
import type { TimeFormatPreference } from '../shared/reminder-time';

const mocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const isZeroArgFn = (value: unknown): value is () => unknown => typeof value === 'function';
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: (initial: unknown) => [isZeroArgFn(initial) ? initial() : initial, vi.fn()],
    useRef: <T>(initial: T) => ({ current: initial }),
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
    useSyncExternalStore: (
      _subscribe: (cb: () => void) => () => void,
      getSnapshot: () => unknown,
    ) => getSnapshot(),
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
  const TouchableOpacity = makePrimitive('TouchableOpacity');

  const appStateListeners = new Set<(state: string) => void>();
  const appState = {
    addEventListener: vi.fn((_event: string, listener: (state: string) => void) => {
      appStateListeners.add(listener);
      return {
        remove: () => {
          appStateListeners.delete(listener);
        },
      };
    }),
  };

  const reactNative = {
    View,
    Text,
    Switch,
    TouchableOpacity,
    AppState: appState,
    StyleSheet: {
      create: <T>(styles: T) => styles,
    },
  };

  const getCalendars = vi.fn<() => Array<{ uses24hourClock: boolean | null }>>(() => [
    { uses24hourClock: false },
  ]);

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

  const setTimeFormat = vi.fn<(pref: TimeFormatPreference) => Promise<void>>(async () => {});
  const setUse24HourPicker = vi.fn<(enabled: boolean) => Promise<void>>(async () => {});
  const prefState = {
    timeFormat: 'auto' as TimeFormatPreference,
    use24Hour: false,
    use24HourPicker: false,
    pickerUse24Hour: false,
    systemUses24Hour: null as boolean | null,
  };

  return {
    react,
    jsxRuntime,
    reactNative,
    appState,
    appStateListeners,
    getCalendars,
    theme,
    View,
    Text,
    Switch,
    TouchableOpacity,
    storage,
    asyncStorage,
    setTimeFormat,
    setUse24HourPicker,
    prefState,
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
  Check: mocks.View,
  Palette: mocks.View,
  Snowflake: mocks.View,
  Vibrate: mocks.View,
}));

vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: mocks.theme,
    themeMode: 'dark',
    setThemeMode: vi.fn(),
    hapticsEnabled: true,
    setHapticsEnabled: vi.fn(),
    isChristmasTheme: false,
    festiveAnimationsEnabled: false,
    setFestiveAnimationsEnabled: vi.fn(),
    reduceMotionEnabled: false,
  }),
}));

vi.mock('../mobile/src/hooks/useTimeFormatPreference', () => ({
  useTimeFormatPreference: () => ({
    timeFormat: mocks.prefState.timeFormat,
    use24Hour: mocks.prefState.use24Hour,
    use24HourPicker: mocks.prefState.use24HourPicker,
    pickerUse24Hour: mocks.prefState.pickerUse24Hour,
    systemUses24Hour: mocks.prefState.systemUses24Hour,
    setTimeFormat: mocks.setTimeFormat,
    setUse24HourPicker: mocks.setUse24HourPicker,
  }),
}));

vi.mock('expo-localization', () => ({
  getCalendars: mocks.getCalendars,
}));

vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);

import {
  STORAGE_KEY_TIME_FORMAT,
  STORAGE_KEY_USE_24H_PICKER,
  getSystemUses24HourClock,
  getTimeFormatPreference,
  getUse24HourPickerPreference,
  loadTimeFormatPreference,
  readSystemUses24HourClock,
  refreshSystemUses24HourClock,
  resetTimeFormatPreferenceForTest,
  setTimeFormatPreference,
  setUse24HourPickerPreference,
  startSystemTimeFormatListener,
  subscribeTimeFormatPreference,
  subscribeUse24HourPickerPreference,
} from '../mobile/src/services/timeFormatPreferences';
import { resolveUse24HourClock } from '../shared/reminder-time';
import { AppearanceSettingsSection } from '../mobile/src/components/settings/AppearanceSettingsSection';
import { computeQuickAddFormState } from '../mobile/src/utils/quickAddForm';

describe('mobile timeFormatPreferences service & wiring', () => {
  beforeEach(() => {
    mocks.storage.clear();
    mocks.appStateListeners.clear();
    resetTimeFormatPreferenceForTest();
    mocks.prefState.timeFormat = 'auto';
    mocks.prefState.use24Hour = false;
    mocks.prefState.use24HourPicker = false;
    mocks.prefState.pickerUse24Hour = false;
    mocks.prefState.systemUses24Hour = null;
    mocks.getCalendars.mockReset();
    mocks.getCalendars.mockReturnValue([{ uses24hourClock: false }]);
    vi.clearAllMocks();
  });

  it('defaults to auto and loads valid persisted values', async () => {
    expect(getTimeFormatPreference()).toBe('auto');
    await loadTimeFormatPreference();
    expect(getTimeFormatPreference()).toBe('auto');

    resetTimeFormatPreferenceForTest();
    mocks.storage.set(STORAGE_KEY_TIME_FORMAT, '24h');
    await loadTimeFormatPreference();
    expect(getTimeFormatPreference()).toBe('24h');

    resetTimeFormatPreferenceForTest();
    mocks.storage.set(STORAGE_KEY_TIME_FORMAT, '12h');
    await loadTimeFormatPreference();
    expect(getTimeFormatPreference()).toBe('12h');
  });

  it('falls back to auto for invalid stored values', async () => {
    mocks.storage.set(STORAGE_KEY_TIME_FORMAT, 'bogus');
    await loadTimeFormatPreference();
    expect(getTimeFormatPreference()).toBe('auto');
  });

  it('defaults use24HourPicker to false, loads persisted values, and falls back on invalid/missing', async () => {
    expect(getUse24HourPickerPreference()).toBe(false);
    await loadTimeFormatPreference();
    expect(getUse24HourPickerPreference()).toBe(false);

    resetTimeFormatPreferenceForTest();
    mocks.storage.set(STORAGE_KEY_USE_24H_PICKER, 'true');
    await loadTimeFormatPreference();
    expect(getUse24HourPickerPreference()).toBe(true);

    resetTimeFormatPreferenceForTest();
    mocks.storage.set(STORAGE_KEY_USE_24H_PICKER, 'false');
    await loadTimeFormatPreference();
    expect(getUse24HourPickerPreference()).toBe(false);

    for (const invalid of ['yes', '1', 'bogus']) {
      resetTimeFormatPreferenceForTest();
      mocks.storage.set(STORAGE_KEY_USE_24H_PICKER, invalid);
      await loadTimeFormatPreference();
      expect(getUse24HourPickerPreference()).toBe(false);
    }
  });

  it('notifies use24HourPicker subscribers immediately and persists changes', async () => {
    const listener = vi.fn();
    const unsub = subscribeUse24HourPickerPreference(listener);

    await setUse24HourPickerPreference(true);
    expect(getUse24HourPickerPreference()).toBe(true);
    expect(mocks.storage.get(STORAGE_KEY_USE_24H_PICKER)).toBe('true');
    expect(listener).toHaveBeenCalledTimes(1);

    await setUse24HourPickerPreference(false);
    expect(getUse24HourPickerPreference()).toBe(false);
    expect(mocks.storage.get(STORAGE_KEY_USE_24H_PICKER)).toBe('false');
    expect(listener).toHaveBeenCalledTimes(2);

    unsub();
  });

  it('derives pickerUse24Hour = use24Hour || use24HourPicker across all combinations', () => {
    const cases: Array<{
      timeFormat: TimeFormatPreference;
      systemUses24Hour: boolean;
      use24HourPicker: boolean;
      expectedUse24Hour: boolean;
      expectedPickerUse24Hour: boolean;
    }> = [
      {
        timeFormat: 'auto',
        systemUses24Hour: false,
        use24HourPicker: false,
        expectedUse24Hour: false,
        expectedPickerUse24Hour: false,
      },
      {
        timeFormat: 'auto',
        systemUses24Hour: false,
        use24HourPicker: true,
        expectedUse24Hour: false,
        expectedPickerUse24Hour: true,
      },
      {
        timeFormat: 'auto',
        systemUses24Hour: true,
        use24HourPicker: false,
        expectedUse24Hour: true,
        expectedPickerUse24Hour: true,
      },
      {
        timeFormat: 'auto',
        systemUses24Hour: true,
        use24HourPicker: true,
        expectedUse24Hour: true,
        expectedPickerUse24Hour: true,
      },
      {
        timeFormat: '12h',
        systemUses24Hour: false,
        use24HourPicker: false,
        expectedUse24Hour: false,
        expectedPickerUse24Hour: false,
      },
      {
        timeFormat: '12h',
        systemUses24Hour: false,
        use24HourPicker: true,
        expectedUse24Hour: false,
        expectedPickerUse24Hour: true,
      },
      {
        timeFormat: '12h',
        systemUses24Hour: true,
        use24HourPicker: false,
        expectedUse24Hour: false,
        expectedPickerUse24Hour: false,
      },
      {
        timeFormat: '12h',
        systemUses24Hour: true,
        use24HourPicker: true,
        expectedUse24Hour: false,
        expectedPickerUse24Hour: true,
      },
      {
        timeFormat: '24h',
        systemUses24Hour: false,
        use24HourPicker: false,
        expectedUse24Hour: true,
        expectedPickerUse24Hour: true,
      },
      {
        timeFormat: '24h',
        systemUses24Hour: false,
        use24HourPicker: true,
        expectedUse24Hour: true,
        expectedPickerUse24Hour: true,
      },
      {
        timeFormat: '24h',
        systemUses24Hour: true,
        use24HourPicker: false,
        expectedUse24Hour: true,
        expectedPickerUse24Hour: true,
      },
      {
        timeFormat: '24h',
        systemUses24Hour: true,
        use24HourPicker: true,
        expectedUse24Hour: true,
        expectedPickerUse24Hour: true,
      },
    ];

    for (const c of cases) {
      const use24Hour = resolveUse24HourClock(c.timeFormat, undefined, c.systemUses24Hour);
      const pickerUse24Hour = use24Hour || c.use24HourPicker;
      expect(use24Hour).toBe(c.expectedUse24Hour);
      expect(pickerUse24Hour).toBe(c.expectedPickerUse24Hour);
    }
  });

  it('notifies subscribers immediately and persists changes', async () => {
    const listener = vi.fn();
    const unsub = subscribeTimeFormatPreference(listener);

    await setTimeFormatPreference('24h');
    expect(getTimeFormatPreference()).toBe('24h');
    expect(mocks.storage.get(STORAGE_KEY_TIME_FORMAT)).toBe('24h');
    expect(listener).toHaveBeenCalledTimes(1);

    await setTimeFormatPreference('12h');
    expect(getTimeFormatPreference()).toBe('12h');
    expect(mocks.storage.get(STORAGE_KEY_TIME_FORMAT)).toBe('12h');
    expect(listener).toHaveBeenCalledTimes(2);

    // Invalid runtime value falls back to auto.
    await Reflect.apply(setTimeFormatPreference, undefined, ['invalid']);
    expect(getTimeFormatPreference()).toBe('auto');
    expect(mocks.storage.get(STORAGE_KEY_TIME_FORMAT)).toBe('auto');
    expect(listener).toHaveBeenCalledTimes(3);

    unsub();
  });

  it('renders TIME FORMAT radio options in AppearanceSettingsSection', () => {
    const triggerImpact = vi.fn();
    mocks.prefState.timeFormat = '24h';
    mocks.prefState.use24Hour = true;

    const tree = AppearanceSettingsSection({ triggerImpact });
    const options = findAll(
      tree,
      (el) =>
        el.type === mocks.TouchableOpacity &&
        typeof el.props.testID === 'string' &&
        el.props.testID.startsWith('settings-time-format-'),
    );
    expect(options).toHaveLength(3);

    const opt24 = findFirst(
      tree,
      (el) => el.type === mocks.TouchableOpacity && el.props.testID === 'settings-time-format-24h',
    );
    expect(opt24?.props.accessibilityRole).toBe('radio');
    expect(opt24?.props.accessibilityState).toEqual({ selected: true });

    const opt12 = findFirst(
      tree,
      (el) => el.type === mocks.TouchableOpacity && el.props.testID === 'settings-time-format-12h',
    );
    expect(opt12?.props.accessibilityState).toEqual({ selected: false });
    const onPress = opt12?.props.onPress;
    expect(typeof onPress).toBe('function');
    if (typeof onPress === 'function') {
      Reflect.apply(onPress, undefined, []);
    }
    expect(triggerImpact).toHaveBeenCalledTimes(1);
    expect(mocks.setTimeFormat).toHaveBeenCalledWith('12h');

    mocks.prefState.timeFormat = 'auto';
    mocks.prefState.systemUses24Hour = true;
    const autoTree = AppearanceSettingsSection({ triggerImpact });
    const optAuto = findFirst(
      autoTree,
      (el) => el.type === mocks.TouchableOpacity && el.props.testID === 'settings-time-format-auto',
    );
    expect(optAuto?.props.accessibilityLabel).toBe('Time format Auto, 24h');
    const optAutoText = findFirst(optAuto, (el) => el.type === mocks.Text);
    expect(optAutoText?.props.children).toBe('Auto (24h)');

    // Hidden when display is resolved to 24-hour.
    expect(
      findFirst(tree, (el) => el.props.testID === 'settings-use-24h-picker-switch'),
    ).toBeNull();
  });

  it('conditionally renders Use 24-hour time picker switch only when !use24Hour', () => {
    const triggerImpact = vi.fn();
    mocks.prefState.timeFormat = '12h';
    mocks.prefState.use24Hour = false;
    mocks.prefState.use24HourPicker = false;

    const tree12h = AppearanceSettingsSection({ triggerImpact });
    const pickerSwitch = findFirst(
      tree12h,
      (el) => el.type === mocks.Switch && el.props.testID === 'settings-use-24h-picker-switch',
    );
    expect(pickerSwitch).toBeDefined();
    expect(pickerSwitch?.props.value).toBe(false);
    expect(pickerSwitch?.props.accessibilityLabel).toBe('Use 24-hour time picker');

    const onValueChange = pickerSwitch?.props.onValueChange;
    expect(typeof onValueChange).toBe('function');
    if (typeof onValueChange === 'function') {
      Reflect.apply(onValueChange, undefined, [true]);
    }
    expect(triggerImpact).toHaveBeenCalledTimes(1);
    expect(mocks.setUse24HourPicker).toHaveBeenCalledWith(true);

    // Hidden when auto resolves to 24-hour on a 24h locale.
    mocks.prefState.timeFormat = 'auto';
    mocks.prefState.use24Hour = true;
    mocks.prefState.systemUses24Hour = true;
    const treeAuto24h = AppearanceSettingsSection({ triggerImpact });
    expect(
      findFirst(treeAuto24h, (el) => el.props.testID === 'settings-use-24h-picker-switch'),
    ).toBeNull();
  });

  it('reads OS 24-hour clock via expo-localization and refreshes on AppState active', () => {
    mocks.getCalendars.mockReturnValueOnce([{ uses24hourClock: true }]);
    expect(readSystemUses24HourClock()).toBe(true);

    mocks.getCalendars.mockReturnValueOnce([{ uses24hourClock: null }]);
    expect(readSystemUses24HourClock()).toBeNull();

    mocks.getCalendars.mockImplementationOnce(() => {
      throw new Error('native module unavailable');
    });
    expect(readSystemUses24HourClock()).toBeNull();

    const listener = vi.fn();
    const unsub = subscribeTimeFormatPreference(listener);

    mocks.getCalendars.mockReturnValue([{ uses24hourClock: false }]);
    const stop = startSystemTimeFormatListener();
    expect(getSystemUses24HourClock()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(0);

    // Non-active transitions do not re-read.
    mocks.getCalendars.mockReturnValue([{ uses24hourClock: true }]);
    mocks.appStateListeners.forEach((cb) => cb('background'));
    expect(getSystemUses24HourClock()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(0);

    // Returning to active refreshes and notifies subscribers when changed.
    mocks.appStateListeners.forEach((cb) => cb('active'));
    expect(getSystemUses24HourClock()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    // Same value does not emit redundant notifications.
    expect(refreshSystemUses24HourClock()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    stop();
    expect(mocks.appStateListeners.size).toBe(0);
    unsub();
  });

  it('threads use24Hour through quickAddForm date chips', () => {
    const now = new Date(2026, 9, 26, 10, 0, 0, 0).getTime();
    const state24 = computeQuickAddFormState({
      text: 'Call Bob tomorrow at 5pm',
      isEditing: false,
      smartEnabled: true,
      now,
      dismissed: [],
      manualPriority: null,
      manualRecurrence: null,
      manualDurationText: null,
      manualReminder: null,
      initialPriority: 'none',
      initialRecurrence: 'none',
      use24Hour: true,
    });
    const state12 = computeQuickAddFormState({
      text: 'Call Bob tomorrow at 5pm',
      isEditing: false,
      smartEnabled: true,
      now,
      dismissed: [],
      manualPriority: null,
      manualRecurrence: null,
      manualDurationText: null,
      manualReminder: null,
      initialPriority: 'none',
      initialRecurrence: 'none',
      use24Hour: false,
    });

    const dateChip24 = state24.chips.find((c) => c.kind === 'date');
    const dateChip12 = state12.chips.find((c) => c.kind === 'date');
    expect(dateChip24?.label).toContain('17:00');
    expect(dateChip12?.label).toMatch(/5:00\s*PM/i);
  });

  it('wires time format preference and quick time chips across mobile screens', () => {
    expect(appSource).toContain('loadTimeFormatPreference');
    expect(appSource).toContain('startSystemTimeFormatListener');

    expect(taskModalSource).toContain('useTimeFormatPreference');
    expect(taskModalSource).toContain('is24Hour={pickerUse24Hour}');
    expect(taskModalSource).not.toContain('prefers24HourClock()');
    expect(taskModalSource).toContain('QUICK_REMINDER_HOURS');
    expect(taskModalSource).toContain('nextOccurrenceForHour');

    expect(bulkActionBarSource).toContain('useTimeFormatPreference');
    expect(bulkActionBarSource).toContain('is24Hour={pickerUse24Hour}');
    expect(bulkActionBarSource).not.toContain('prefers24HourClock()');

    expect(taskRowSource).toContain(
      'formatReminderPillLabel(item.reminderAt, undefined, use24Hour)',
    );
    expect(calendarScreenSource).toContain(
      'formatReminderTime(item.reminderAt, undefined, use24Hour)',
    );
    expect(smartViewPaneSource).toContain('formatReminderLabel(task.reminderAt, use24Hour)');
  });
});

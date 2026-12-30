import { describe, it, expect, vi, beforeEach } from 'vitest';
import { findFirst } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  let hookStates: any[] = [];
  let hookIndex = 0;

  function isInitializer<T>(value: T | (() => T)): value is () => T {
    return typeof value === 'function';
  }
  function isUpdater<T>(value: T | ((prev: T) => T)): value is (prev: T) => T {
    return typeof value === 'function';
  }

  const resetHooks = () => {
    hookStates = [];
    hookIndex = 0;
  };
  const beginRender = () => {
    hookIndex = 0;
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = isInitializer(initial) ? initial() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] = isUpdater(next) ? next(hookStates[idx]) : next;
      };
      const val: T = hookStates[idx];
      return [val, setState] as const;
    },
    useRef: <T>(initial: T) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      const ref: { current: T } = hookStates[idx];
      return ref;
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
    useSyncExternalStore: <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ) => getSnapshot(),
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
  const ScrollView = function ScrollView() {
    return null;
  };
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const DateTimePicker = function DateTimePicker() {
    return null;
  };
  const IconStub = function IconStub() {
    return null;
  };

  const reactNative = {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ScrollView,
    ActivityIndicator,
    Platform: { OS: 'ios' as 'ios' | 'android' | 'web' },
    Keyboard: { dismiss: vi.fn(), addListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: <T>(styles: T) => styles,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    },
  };

  const theme = {
    bg: '#0F172A',
    surface: '#1E293B',
    cardBg: '#1E293B',
    cardActiveBg: '#1E2540',
    cardBorder: 'rgba(255, 255, 255, 0.08)',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    accent: '#6366F1',
    accentLight: 'rgba(99, 102, 241, 0.15)',
    onAccent: '#FFFFFF',
    tabBarBg: 'rgba(30, 41, 59, 0.9)',
    tabBarBorder: 'rgba(255, 255, 255, 0.1)',
    inputBg: '#0F172A',
    inputBorder: '#334155',
    inputPlaceholder: '#64748B',
    danger: '#EF4444',
    success: '#22C55E',
    shadowColor: '#000000',
    badgeSuccessBg: '#064E3B',
    badgeSuccessFg: '#6EE7B7',
    badgeSuccessBorder: '#047857',
  };

  return {
    resetHooks,
    beginRender,
    jsxRuntime,
    react,
    reactNative,
    theme,
    TextInput,
    ScrollView,
    DateTimePicker,
    IconStub,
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
  CalendarClock: mocks.IconStub,
  ChevronDown: mocks.IconStub,
  Copy: mocks.IconStub,
  Mic: mocks.IconStub,
  MicOff: mocks.IconStub,
  Play: mocks.IconStub,
  Plus: mocks.IconStub,
  Trash2: mocks.IconStub,
  X: mocks.IconStub,
}));
vi.mock('expo-speech-recognition', () => ({
  ExpoSpeechRecognitionModule: {
    isRecognitionAvailable: vi.fn(() => false),
    requestPermissionsAsync: vi.fn(async () => ({ granted: false })),
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn(),
  },
  useSpeechRecognitionEvent: vi.fn(),
}));
vi.mock('expo-localization', () => ({
  getCalendars: () => [{ uses24hourClock: null }],
}));
vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn().mockResolvedValue(true),
}));
vi.mock('expo-device', () => ({
  manufacturer: null,
  modelName: null,
  osName: null,
  osVersion: null,
}));
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined }),
}));
vi.mock('@expo/ui/community/datetime-picker', () => ({
  DateTimePicker: mocks.DateTimePicker,
}));
vi.mock('../mobile/src/api/client', () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: mocks.theme,
    resolvedMode: 'dark',
    hapticsEnabled: false,
  }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showToast: vi.fn() }),
}));
vi.mock('../mobile/src/context/PushPromptContext', () => ({
  usePushPrompt: () => ({ maybeShowPushSoftAsk: vi.fn() }),
}));
vi.mock('../mobile/src/hooks/useQuickAddPreferences', () => ({
  useQuickAddPreferences: () => ({ smartQuickAddEnabled: false }),
}));

import { TaskModal } from '../mobile/src/components/TaskModal';

describe('Issue #308 smarter field focus & keyboard dismissal (mobile TaskModal)', () => {
  beforeEach(() => {
    mocks.resetHooks();
  });

  it("autoFocuses TextInput for new tasks and configures ScrollView keyboardDismissMode='on-drag'", () => {
    mocks.beginRender();
    const tree = TaskModal({
      visible: true,
      onClose: vi.fn(),
      onSave: vi.fn(),
    });

    const input = findFirst(tree, (el) => el.type === mocks.TextInput);
    expect(input).not.toBeNull();
    expect(input!.props.autoFocus).toBe(true);

    const scrollView = findFirst(tree, (el) => el.type === mocks.ScrollView);
    expect(scrollView).not.toBeNull();
    expect(scrollView!.props.keyboardDismissMode).toBe('on-drag');
    expect(scrollView!.props.keyboardShouldPersistTaps).toBe('handled');
  });

  it('shows two-line title display without autoFocus on open when editing, then autoFocuses on tap', () => {
    mocks.beginRender();
    const tree = TaskModal({
      visible: true,
      isEditing: true,
      initialText: 'Existing task',
      onClose: vi.fn(),
      onSave: vi.fn(),
    });

    const titleDisplay = findFirst(tree, (el) => el.props.testID === 'task-modal-title-display');
    expect(titleDisplay).not.toBeNull();
    const initialTitleInput = findFirst(
      tree,
      (el) => el.type === mocks.TextInput && el.props.accessibilityLabel === 'Task description',
    );
    expect(initialTitleInput).toBeNull();

    expect(typeof titleDisplay!.props.onPress).toBe('function');
    if (typeof titleDisplay!.props.onPress === 'function') titleDisplay!.props.onPress();
    mocks.beginRender();
    const editingTree = TaskModal({
      visible: true,
      isEditing: true,
      initialText: 'Existing task',
      onClose: vi.fn(),
      onSave: vi.fn(),
    });
    const input = findFirst(
      editingTree,
      (el) => el.type === mocks.TextInput && el.props.accessibilityLabel === 'Task description',
    );
    expect(input).not.toBeNull();
    expect(input!.props.autoFocus).toBe(true);
  });
});

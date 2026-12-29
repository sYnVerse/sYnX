import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFirst } from './helpers/jsxTree';
import type { TaskEditMeta } from '../mobile/src/components/TaskModal';

const mocks = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__DEV__ = false;
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const stateValues = new Map<number, unknown>();
  let stateIndex = 0;
  const resetState = () => {
    stateIndex = 0;
  };
  const clearStates = () => {
    stateValues.clear();
    stateIndex = 0;
  };

  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => {
      const idx = stateIndex++;
      if (!stateValues.has(idx)) {
        stateValues.set(idx, typeof initial === 'function' ? (initial as () => T)() : initial);
      }
      const setter = (next: T | ((prev: T) => T)) => {
        const prev = stateValues.get(idx) as T;
        stateValues.set(idx, typeof next === 'function' ? (next as (p: T) => T)(prev) : next);
      };
      return [stateValues.get(idx) as T, setter];
    },
    useEffect: () => {},
    useSyncExternalStore: <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ) => getSnapshot(),
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
    useMemo: <T>(fn: () => T) => fn(),
    useRef: <T>(initial: T) => ({ current: initial }),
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
  const IconMock = function IconMock() {
    return null;
  };
  const MobileModal = function MobileModal() {
    return null;
  };

  return {
    jsxRuntime,
    react,
    resetState,
    clearStates,
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ScrollView,
    ActivityIndicator,
    IconMock,
    MobileModal,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('react-native', () => ({
  View: mocks.View,
  Text: mocks.Text,
  TextInput: mocks.TextInput,
  TouchableOpacity: mocks.TouchableOpacity,
  ScrollView: mocks.ScrollView,
  ActivityIndicator: mocks.ActivityIndicator,
  StyleSheet: { create: <T>(styles: T) => styles },
  Platform: { OS: 'android' },
  Keyboard: { dismiss: vi.fn() },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: null }),
}));
vi.mock('expo-localization', () => ({
  getCalendars: () => [{ uses24hourClock: null }],
}));
vi.mock('expo-haptics', () => ({
  impactAsync: vi.fn().mockResolvedValue(undefined),
  notificationAsync: vi.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'Light' },
  NotificationFeedbackType: { Error: 'Error' },
}));
vi.mock('@expo/ui/community/datetime-picker', () => ({
  DateTimePicker: mocks.View,
}));
vi.mock('lucide-react-native', () => ({
  CalendarClock: mocks.IconMock,
  Check: mocks.IconMock,
  ChevronDown: mocks.IconMock,
  Copy: mocks.IconMock,
  Mic: mocks.IconMock,
  MicOff: mocks.IconMock,
  Play: mocks.IconMock,
  Plus: mocks.IconMock,
  Trash2: mocks.IconMock,
  X: mocks.IconMock,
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
vi.mock('../mobile/src/api/client', () => ({
  apiClient: { get: vi.fn() },
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    hapticsEnabled: false,
    theme: {
      accent: '#6366f1',
      accentLight: '#e0e7ff',
      cardBorder: '#334155',
      danger: '#ef4444',
      inputBg: '#1e293b',
      inputBorder: '#334155',
      inputPlaceholder: '#64748b',
      surface: '#0f172a',
      textMuted: '#94a3b8',
      textPrimary: '#f8fafc',
      textSecondary: '#cbd5e1',
    },
  }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }),
}));
vi.mock('../mobile/src/context/PushPromptContext', () => ({
  usePushPrompt: () => ({ maybeAskOnReminder: vi.fn().mockResolvedValue(undefined) }),
}));
vi.mock('../mobile/src/hooks/useQuickAddPreferences', () => ({
  useQuickAddPreferences: () => true,
}));
vi.mock('../mobile/src/utils/clipboard', () => ({
  copyToClipboard: vi.fn(),
}));
vi.mock('../mobile/src/utils/confirmDiscard', () => ({
  confirmDiscardIfNeeded: (_dirty: boolean, onConfirm: () => void) => onConfirm(),
}));
vi.mock('../mobile/src/components/MobileModal', () => ({
  MobileModal: mocks.MobileModal,
}));

import { TaskModal } from '../mobile/src/components/TaskModal';

describe('mobile TaskModal Move to list picker (#396)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clearStates();
  });

  it('opens Move to list selector sheet in edit mode and saves chosen listId', () => {
    const onSave = vi.fn();
    const renderModal = () => {
      mocks.resetState();
      return TaskModal({
        visible: true,
        isEditing: true,
        taskId: 'todo-1',
        currentListId: 'list-a',
        availableLists: [
          { id: 'list-a', name: 'Inbox' },
          { id: 'list-b', name: 'Work' },
        ],
        initialText: 'Buy milk',
        initialPriority: 'none',
        initialRecurrence: 'none',
        onClose: vi.fn(),
        onSave,
      });
    };

    const tree1 = renderModal();
    const selector = findFirst(tree1, (node) => node.props.testID === 'task-move-list-selector');
    expect(selector).toBeTruthy();
    expect(selector!.props.accessibilityLabel).toBe('Move to list: Inbox');
    expect(findFirst(tree1, (node) => node.props.testID === 'task-move-list-list-b')).toBeNull();
    (selector!.props.onPress as () => void)();

    const sheetTree = renderModal();
    const destOption = findFirst(
      sheetTree,
      (node) => node.props.testID === 'task-move-list-list-b',
    );
    expect(destOption).toBeTruthy();
    (destOption!.props.onPress as () => void)();

    const tree2 = renderModal();
    expect(findFirst(tree2, (node) => node.props.testID === 'task-move-list-sheet')).toBeNull();
    const updatedSelector = findFirst(
      tree2,
      (node) => node.props.testID === 'task-move-list-selector',
    );
    expect(updatedSelector!.props.accessibilityLabel).toBe('Move to list: Work');
    const saveBtn = findFirst(tree2, (node) => node.props.accessibilityLabel === 'Save task');
    expect(saveBtn).toBeTruthy();
    (saveBtn!.props.onPress as () => void)();

    expect(onSave).toHaveBeenCalledTimes(1);
    const editMeta = onSave.mock.calls[0]?.[1] as TaskEditMeta | undefined;
    expect(editMeta?.payload.listId).toBe('list-b');
  });
});

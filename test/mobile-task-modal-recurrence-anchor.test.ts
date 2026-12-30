import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFirst, invokeProp } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    writable: true,
    configurable: true,
  });
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const stateValues = new Map<number, any>();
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
        const isInitFn = (value: T | (() => T)): value is () => T => typeof value === 'function';
        stateValues.set(idx, isInitFn(initial) ? initial() : initial);
      }
      const setter = (next: T | ((prev: T) => T)) => {
        const prev = stateValues.get(idx);
        const isUpdater = (value: T | ((p: T) => T)): value is (p: T) => T =>
          typeof value === 'function';
        stateValues.set(idx, isUpdater(next) ? next(prev) : next);
      };
      return [stateValues.get(idx), setter];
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
      border: '#334155',
      cardBorder: '#334155',
      danger: '#ef4444',
      inputBg: '#1e293b',
      inputBorder: '#334155',
      inputPlaceholder: '#64748b',
      surface: '#0f172a',
      surfaceElevated: '#1e293b',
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
import {
  applyWidgetTaskCompletion,
  buildListWidgetSnapshot,
  type RecoveredTaskDraft,
  type TodoItem,
  type TodoList,
} from '../shared';

describe('mobile TaskModal recurrence anchor scope toggle (#435)', () => {
  const pressEl = (el: { props: Record<string, unknown> } | null) => {
    const onPress = el?.props.onPress;
    expect(typeof onPress).toBe('function');
    if (typeof onPress === 'function') {
      onPress();
    }
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clearStates();
  });

  it('hides scope toggle initially, shows when reminder changes on recurring task, and passes updateRecurrenceAnchor: false', () => {
    const onSave = vi.fn();
    const initialReminder = Date.parse('2026-12-01T09:00:00Z');
    const renderModal = () => {
      mocks.resetState();
      return TaskModal({
        visible: true,
        isEditing: true,
        taskId: 'todo-rec-1',
        initialText: 'Pay rent',
        initialPriority: 'none',
        initialRecurrence: 'monthly',
        initialReminderAt: initialReminder,
        onClose: vi.fn(),
        onSave,
      });
    };

    // Initially reminder hasn't changed -> scope toggle hidden
    const tree1 = renderModal();
    expect(findFirst(tree1, (n) => n.props.testID === 'recurrence-anchor-scope')).toBeNull();

    // Open Deadline quick reminders modal and tap "+15m" preset to change reminderAt
    const deadlineBtn = findFirst(tree1, (n) => n.props.testID === 'task-deadline-btn');
    expect(deadlineBtn).toBeTruthy();
    invokeProp(deadlineBtn, 'onPress');

    const modalTree = renderModal();
    const preset15 = findFirst(
      modalTree,
      (n) => n.props.accessibilityLabel === 'Push reminder back 15 minutes',
    );
    expect(preset15).toBeTruthy();
    pressEl(preset15);

    const afterPreset = renderModal();
    const doneBtn = findFirst(afterPreset, (n) => n.props.testID === 'quick-reminders-done-btn');
    expect(doneBtn).toBeTruthy();
    invokeProp(doneBtn, 'onPress');

    // Scope toggle is now visible with "Update recurring schedule" and "This occurrence only"
    const tree2 = renderModal();
    const scopeBox = findFirst(tree2, (n) => n.props.testID === 'recurrence-anchor-scope');
    expect(scopeBox).toBeTruthy();

    const updateScheduleBtn = findFirst(
      tree2,
      (n) => n.props.accessibilityLabel === 'Update recurring schedule',
    );
    expect(updateScheduleBtn).toBeTruthy();
    expect(updateScheduleBtn!.props.accessibilityRole).toBe('radio');
    expect(updateScheduleBtn!.props.accessibilityState).toEqual({ checked: true });

    const oneOffBtn = findFirst(
      tree2,
      (n) => n.props.accessibilityLabel === 'This occurrence only',
    );
    expect(oneOffBtn).toBeTruthy();
    expect(oneOffBtn!.props.accessibilityRole).toBe('radio');
    expect(oneOffBtn!.props.accessibilityState).toEqual({ checked: false });
    pressEl(oneOffBtn);

    const tree3 = renderModal();
    const saveBtn = findFirst(tree3, (n) => n.props.accessibilityLabel === 'Save task');
    expect(saveBtn).toBeTruthy();
    pressEl(saveBtn);

    expect(onSave).toHaveBeenCalledTimes(1);
    const editMeta = onSave.mock.calls[0]?.[1];
    expect(editMeta?.payload.updateRecurrenceAnchor).toBe(false);
    expect(editMeta?.draftValues.updateRecurrenceAnchor).toBe(false);
  });

  it("omits updateRecurrenceAnchor: false when saving with default 'Update recurring schedule'", () => {
    const onSave = vi.fn();
    const initialReminder = Date.parse('2026-12-01T09:00:00Z');
    const renderModal = () => {
      mocks.resetState();
      return TaskModal({
        visible: true,
        isEditing: true,
        taskId: 'todo-rec-default',
        initialText: 'Pay rent',
        initialPriority: 'none',
        initialRecurrence: 'monthly',
        initialReminderAt: initialReminder,
        onClose: vi.fn(),
        onSave,
      });
    };

    const tree1 = renderModal();
    const deadlineBtn = findFirst(tree1, (n) => n.props.testID === 'task-deadline-btn');
    expect(deadlineBtn).toBeTruthy();
    invokeProp(deadlineBtn, 'onPress');

    const modalTree = renderModal();
    const preset15 = findFirst(
      modalTree,
      (n) => n.props.accessibilityLabel === 'Push reminder back 15 minutes',
    );
    pressEl(preset15);

    const tree2 = renderModal();
    const saveBtn = findFirst(tree2, (n) => n.props.accessibilityLabel === 'Save task');
    pressEl(saveBtn);

    expect(onSave).toHaveBeenCalledTimes(1);
    const editMeta = onSave.mock.calls[0]?.[1];
    expect(editMeta?.payload.updateRecurrenceAnchor).toBeUndefined();
    expect(editMeta?.draftValues.updateRecurrenceAnchor).toBe(true);
  });

  it('hides reminder, recurrence, and reschedule scope controls for subtasks', () => {
    const initialReminder = Date.parse('2026-12-01T09:00:00Z');
    mocks.resetState();
    const tree = TaskModal({
      visible: true,
      isEditing: true,
      isSubtask: true,
      taskId: 'subtask-rec-1',
      initialText: 'Subtask',
      initialPriority: 'none',
      initialRecurrence: 'monthly',
      initialReminderAt: initialReminder,
      onClose: vi.fn(),
      onSave: vi.fn(),
    });

    expect(findFirst(tree, (n) => n.props.testID === 'task-deadline-btn')).toBeNull();
    expect(
      findFirst(tree, (n) => n.props.accessibilityLabel === 'Push reminder back 15 minutes'),
    ).toBeNull();
    expect(findFirst(tree, (n) => n.props.accessibilityLabel === 'Recurrence Monthly')).toBeNull();
    expect(findFirst(tree, (n) => n.props.testID === 'recurrence-anchor-scope')).toBeNull();
  });

  it('restores updateRecurrenceAnchor: false when reopening a recovered draft', () => {
    const onSave = vi.fn();
    const initialReminder = Date.parse('2026-12-01T09:00:00Z');
    const draftReminder = Date.parse('2026-12-16T09:00:00Z');
    const recoveredDraft: RecoveredTaskDraft = {
      version: 1,
      kind: 'modal',
      todoId: 'todo-rec-draft',
      listId: 'list-1',
      dirtyFields: ['reminderAt'],
      draftValues: {
        reminderAt: draftReminder,
        updateRecurrenceAnchor: false,
      },
      baseFields: { reminderAt: initialReminder },
      isConflict: false,
      conflictingFields: [],
      savedAt: Date.now(),
    };

    mocks.resetState();
    const tree = TaskModal({
      visible: true,
      isEditing: true,
      taskId: 'todo-rec-draft',
      initialText: 'Pay rent',
      initialPriority: 'none',
      initialRecurrence: 'monthly',
      initialReminderAt: initialReminder,
      recoveredDraft,
      onClose: vi.fn(),
      onSave,
    });

    const oneOffBtn = findFirst(tree, (n) => n.props.accessibilityLabel === 'This occurrence only');
    expect(oneOffBtn).toBeTruthy();
    expect(oneOffBtn!.props.accessibilityState).toEqual({ checked: true });

    const saveBtn = findFirst(tree, (n) => n.props.accessibilityLabel === 'Save task');
    pressEl(saveBtn);

    expect(onSave).toHaveBeenCalledTimes(1);
    const editMeta = onSave.mock.calls[0]?.[1];
    expect(editMeta?.payload.updateRecurrenceAnchor).toBe(false);
  });

  it('widget snapshot includes recurrenceAnchorAt and optimistic completion preserves the anchor', () => {
    const dec1 = Date.parse('2026-12-01T09:00:00Z');
    const dec16 = Date.parse('2026-12-16T09:00:00Z');
    const listMeta: TodoList = {
      id: 'list-w1',
      name: 'Bills',
      ownerId: 'user-1',
      shareMode: 'private',
      createdAt: dec1,
    };
    const todos: TodoItem[] = [
      {
        id: 'todo-w1',
        listId: 'list-w1',
        text: 'Rent',
        completed: false,
        createdAt: dec1,
        priority: 'none',
        recurrence: 'monthly',
        reminderAt: dec16,
        reminderSent: false,
        recurrenceAnchorAt: dec1,
      },
      {
        id: 'todo-w2',
        listId: 'list-w1',
        text: 'One-off',
        completed: false,
        createdAt: dec1,
        priority: 'none',
        recurrence: 'none',
        reminderSent: false,
      },
    ];

    const snapshot = buildListWidgetSnapshot(listMeta, todos, { now: dec16 });
    expect(snapshot.tasks).toHaveLength(2);
    expect(snapshot.tasks[0].recurrenceAnchorAt).toBe(dec1);
    const nonRecurringWidgetTask = snapshot.tasks.find((t) => t.id === 'todo-w2');
    expect(nonRecurringWidgetTask).toBeDefined();
    expect('recurrenceAnchorAt' in nonRecurringWidgetTask!).toBe(false);

    const { updatedTasks } = applyWidgetTaskCompletion(snapshot.tasks, 'todo-w1', dec16, 'en-US');
    expect(updatedTasks).toHaveLength(2);
    const updatedRecurring = updatedTasks.find((t) => t.id === 'todo-w1')!;
    expect(updatedRecurring.recurrenceAnchorAt).toBe(dec1);
    const nextDate = new Date(updatedRecurring.reminderAt!);
    expect(nextDate.getUTCFullYear()).toBe(2027);
    expect(nextDate.getUTCMonth()).toBe(0);
    expect(nextDate.getUTCDate()).toBe(1);
  });
});

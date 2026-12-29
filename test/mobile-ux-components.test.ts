import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { findFirst, collectText, flattenStyle } from './helpers/jsxTree';
import { priorityColor, formatReminderPillLabel } from '../mobile/src/utils/format';
import type { TodoItem, TodoList } from '../shared';

const mocks = vi.hoisted(() => {
  (globalThis as unknown as { __DEV__?: boolean }).__DEV__ = false;

  let hookStates: unknown[] = [];
  let hookIndex = 0;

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
    createElement: (
      type: unknown,
      props: Record<string, unknown> | null,
      ...children: unknown[]
    ) => ({
      type,
      props: {
        ...(props ?? {}),
        children:
          children.length === 0 ? props?.children : children.length === 1 ? children[0] : children,
      },
      key: props?.key ?? null,
    }),
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] =
          typeof next === 'function' ? (next as (prev: T) => T)(hookStates[idx] as T) : next;
      };
      return [hookStates[idx] as T, setState] as const;
    },
    useRef: <T>(initial: T) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx] as { current: T };
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
    useSyncExternalStore: <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ) => getSnapshot(),
    useLayoutEffect: (effect: () => void | (() => void)) => {
      effect();
    },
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
  const TouchableOpacity = makePrimitive('TouchableOpacity');
  const TextInput = makePrimitive('TextInput');
  const ScrollView = makePrimitive('ScrollView');
  const Modal = makePrimitive('Modal');
  const KeyboardAvoidingView = makePrimitive('KeyboardAvoidingView');
  const ActivityIndicator = makePrimitive('ActivityIndicator');
  const AnimatedView = makePrimitive('AnimatedView');
  const Plus = makePrimitive('Plus');
  const Pencil = makePrimitive('Pencil');
  const Trash2 = makePrimitive('Trash2');
  const IconStub = makePrimitive('IconStub');

  class AnimatedValue {
    value: number;
    constructor(val: number) {
      this.value = val;
    }
    setValue(val: number) {
      this.value = val;
    }
  }

  const reactNative = {
    View,
    Text,
    TouchableOpacity,
    TextInput,
    ScrollView,
    Modal,
    KeyboardAvoidingView,
    ActivityIndicator,
    Platform: { OS: 'ios' as const },
    Keyboard: { dismiss: vi.fn() },
    Animated: {
      Value: AnimatedValue,
      View: AnimatedView,
      timing: () => ({ start: (cb?: () => void) => cb?.() }),
      spring: () => ({ start: (cb?: () => void) => cb?.() }),
    },
    PanResponder: {
      create: () => ({ panHandlers: {} }),
    },
    StyleSheet: {
      create: <T>(styles: T) => styles,
    },
  };

  const theme = {
    bg: '#0F172A',
    surface: '#1E293B',
    cardBg: '#1E293B',
    cardActiveBg: '#1E2540',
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
    shadowColor: '#000000',
    badgeSuccessBg: '#064E3B',
    badgeSuccessFg: '#6EE7B7',
    badgeSuccessBorder: '#047857',
  };

  const themeState = {
    resolvedMode: 'dark' as 'light' | 'dark',
    themeMode: 'system' as 'light' | 'dark' | 'system',
  };

  const addSubtaskMutate = vi.fn();
  const showError = vi.fn();

  return {
    resetHooks,
    beginRender,
    react,
    jsxRuntime,
    reactNative,
    theme,
    themeState,
    View,
    Text,
    TouchableOpacity,
    TextInput,
    Plus,
    Pencil,
    Trash2,
    IconStub,
    addSubtaskMutate,
    showError,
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
  Check: mocks.IconStub,
  ChevronDown: mocks.IconStub,
  ChevronRight: mocks.IconStub,
  Clock: mocks.IconStub,
  ListTree: mocks.IconStub,
  Mic: mocks.IconStub,
  MicOff: mocks.IconStub,
  Play: mocks.IconStub,
  Repeat: mocks.IconStub,
  Bell: mocks.IconStub,
  Plus: mocks.Plus,
  Minus: mocks.IconStub,
  GripVertical: mocks.IconStub,
  CalendarClock: mocks.IconStub,
  Copy: mocks.IconStub,
  Trash2: mocks.Trash2,
  X: mocks.IconStub,
  Pencil: mocks.Pencil,
  Pin: mocks.IconStub,
  Share2: mocks.IconStub,
  History: mocks.IconStub,
  Archive: mocks.IconStub,
  ArchiveRestore: mocks.IconStub,
  Calendar: mocks.IconStub,
  MoreHorizontal: mocks.IconStub,
  Circle: mocks.IconStub,
  Search: mocks.IconStub,
  CheckSquare: mocks.IconStub,
  ArrowUpDown: mocks.IconStub,
}));

vi.mock('@tanstack/react-query', () => ({
  skipToken: Symbol('skipToken'),
  useQuery: vi.fn(() => ({ data: null })),
}));

vi.mock('expo-localization', () => ({
  getCalendars: () => [{ uses24hourClock: null }],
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
vi.mock('expo-clipboard', async () =>
  (await import('./helpers/mobileMocks')).createExpoClipboardMock(),
);

vi.mock('expo-device', async () => (await import('./helpers/mobileMocks')).createExpoDeviceMock());

vi.mock('expo-haptics', () => ({
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: 'Light' },
  NotificationFeedbackType: { Error: 'Error', Success: 'Success' },
}));

vi.mock('@expo/ui/community/datetime-picker', () => ({
  DateTimePicker: 'DateTimePicker',
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock('../mobile/src/api/client', () => ({
  apiClient: {
    get: vi.fn(async () => ({ data: {} })),
    post: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  },
}));

vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: mocks.theme,
    resolvedMode: mocks.themeState.resolvedMode,
    themeMode: mocks.themeState.themeMode,
    hapticsEnabled: false,
  }),
}));

vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showToast: vi.fn(),
    showError: mocks.showError,
    showSuccess: vi.fn(),
    dismissToast: vi.fn(),
  }),
}));

vi.mock('../mobile/src/context/PushPromptContext', () => ({
  usePushPrompt: () => ({ maybeAskOnReminder: vi.fn(async () => {}) }),
}));

vi.mock('../mobile/src/hooks/useQuickAddPreferences', () => ({
  useQuickAddPreferences: () => false,
}));

vi.mock('../mobile/src/hooks/useSetTodoCompleted', () => ({
  useSetTodoCompleted: () => ({
    setCompleted: vi.fn(),
    isPendingId: () => false,
    isSlowPendingId: () => false,
  }),
}));

vi.mock('../mobile/src/hooks/useSubtaskMutations', () => ({
  useSubtaskMutations: () => ({
    addSubtaskMutation: { mutate: mocks.addSubtaskMutate, isPending: false },
    removeSubtaskMutation: { mutate: vi.fn(), isPending: false },
    updateSubtaskMutation: { mutate: vi.fn(), isPending: false },
    reorderSubtaskMutation: { mutate: vi.fn(), isPending: false },
  }),
}));

vi.mock('../mobile/src/utils/confirmDiscard', () => ({
  confirmDiscardIfNeeded: vi.fn((_dirty: boolean, onDiscard: () => void) => onDiscard()),
}));

vi.mock('../mobile/src/components/MobileModal', () => ({
  MobileModal: ({ visible, children }: { visible: boolean; children?: unknown }) =>
    visible ? children : null,
}));

import { TaskRow } from '../mobile/src/components/TaskRow';
import { TaskModal } from '../mobile/src/components/TaskModal';
import { ListOptionsModal } from '../mobile/src/components/ListOptionsModal';
import { CalendarAccessSoftAsk } from '../mobile/src/components/CalendarAccessSoftAsk';
import { ListRow } from '../mobile/src/components/ListRow';
import { TaskCardSkeleton, ListCardSkeleton } from '../mobile/src/components/SkeletonLoader';

describe('mobile UX rendered component checks', () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.themeState.resolvedMode = 'dark';
    mocks.themeState.themeMode = 'system';
    mocks.addSubtaskMutate.mockClear();
    mocks.showError.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('TaskRow', () => {
    const baseItem: TodoItem = {
      id: 'task-1',
      listId: 'list-1',
      text: 'Buy groceries',
      completed: false,
      priority: 'high',
      reminderSent: false,
      recurrence: 'none',
      createdAt: 1_700_000_000_000,
    };

    it('renders 4px colored priority edge stripe for high/medium/low and omits stripe for none', () => {
      for (const prio of ['high', 'medium', 'low'] as const) {
        mocks.beginRender();
        const tree = TaskRow({
          item: { ...baseItem, priority: prio },
          canEdit: true,
          isOwner: true,
          isPending: false,
          onToggleCompleted: vi.fn(),
          onEdit: vi.fn(),
          onOpenSubtasks: vi.fn(),
        });
        const card = findFirst(
          tree,
          (el) =>
            el.type === mocks.TouchableOpacity &&
            el.props.accessibilityLabel === 'Edit task Buy groceries',
        );
        expect(card).not.toBeNull();
        const style = flattenStyle(card!.props.style);
        expect(style.borderLeftWidth).toBe(4);
        expect(style.borderLeftColor).toBe(priorityColor(prio, mocks.theme));
        expect(collectText(tree)).not.toMatch(/\b(High|Medium|Low)\b/);
      }

      mocks.beginRender();
      const noneTree = TaskRow({
        item: { ...baseItem, priority: 'none' },
        canEdit: true,
        isOwner: true,
        isPending: false,
        onToggleCompleted: vi.fn(),
        onEdit: vi.fn(),
        onOpenSubtasks: vi.fn(),
      });
      const noneCard = findFirst(
        noneTree,
        (el) =>
          el.type === mocks.TouchableOpacity &&
          el.props.accessibilityLabel === 'Edit task Buy groceries',
      );
      expect(flattenStyle(noneCard!.props.style).borderLeftWidth).toBe(1);
      expect(flattenStyle(noneCard!.props.style).borderLeftColor).toBe(mocks.theme.cardBorder);
      expect(collectText(noneTree)).not.toContain('subtasks');
    });

    it("triggers onEdit when card body is tapped, renders '+' subtask action without inline pencil/trash, and wires subtask count chip", () => {
      const onEdit = vi.fn();
      const onOpenSubtasks = vi.fn();
      const itemWithSubtasks: TodoItem = {
        ...baseItem,
        subtasks: [
          {
            id: 'st-1',
            listId: 'list-1',
            parentId: 'task-1',
            text: 'Milk',
            completed: true,
            priority: 'none',
            reminderSent: false,
            recurrence: 'none',
            createdAt: 1_700_000_000_000,
          },
          {
            id: 'st-2',
            listId: 'list-1',
            parentId: 'task-1',
            text: 'Bread',
            completed: false,
            priority: 'none',
            reminderSent: false,
            recurrence: 'none',
            createdAt: 1_700_000_000_000,
          },
        ],
      };

      mocks.beginRender();
      const tree = TaskRow({
        item: itemWithSubtasks,
        canEdit: true,
        isOwner: true,
        isPending: false,
        onToggleCompleted: vi.fn(),
        onEdit,
        onOpenSubtasks,
      });

      const card = findFirst(
        tree,
        (el) =>
          el.type === mocks.TouchableOpacity &&
          el.props.accessibilityLabel === 'Edit task Buy groceries',
      );
      (card!.props.onPress as () => void)();
      expect(onEdit).toHaveBeenCalledWith(itemWithSubtasks);

      expect(findFirst(tree, (el) => el.type === mocks.Pencil)).toBeNull();
      expect(findFirst(tree, (el) => el.type === mocks.Trash2)).toBeNull();

      // Add subtask button is moved off the default task row into TaskModal.
      const addSubtaskBtn = findFirst(
        tree,
        (el) =>
          el.type === mocks.TouchableOpacity &&
          el.props.accessibilityLabel === 'Add subtask for Buy groceries',
      );
      expect(addSubtaskBtn).toBeNull();

      const chip = findFirst(
        tree,
        (el) =>
          el.type === mocks.TouchableOpacity &&
          el.props.accessibilityLabel === 'Expand 1 of 2 subtasks for Buy groceries',
      );
      expect(chip).not.toBeNull();
      (chip!.props.onPress as () => void)();
      expect(onOpenSubtasks).toHaveBeenCalledTimes(1);
    });

    it('displays formatted reminder date+time pill when reminderAt is set and omits it when null/undefined', () => {
      const reminderAt = 1_795_100_000_000;
      mocks.beginRender();
      const withReminder = TaskRow({
        item: { ...baseItem, reminderAt },
        canEdit: true,
        isOwner: true,
        isPending: false,
        onToggleCompleted: vi.fn(),
        onEdit: vi.fn(),
        onOpenSubtasks: vi.fn(),
      });
      expect(collectText(withReminder)).toContain(formatReminderPillLabel(reminderAt));

      mocks.beginRender();
      const withoutReminder = TaskRow({
        item: { ...baseItem, reminderAt: undefined },
        canEdit: true,
        isOwner: true,
        isPending: false,
        onToggleCompleted: vi.fn(),
        onEdit: vi.fn(),
        onOpenSubtasks: vi.fn(),
      });
      expect(collectText(withoutReminder)).not.toContain(formatReminderPillLabel(reminderAt));
    });
  });

  describe('TaskModal Delete Action', () => {
    it('renders destructive Delete Task button with Trash2 icon only when editing with onDelete', () => {
      const onDelete = vi.fn();
      mocks.beginRender();
      const editTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 'task-1',
        initialText: 'Buy groceries',
        onAddSubtask: vi.fn(),
        onClose: vi.fn(),
        onSave: vi.fn(),
        onDelete,
      });
      const modalAddSubtaskBtn = findFirst(
        editTree,
        (el) => el.props.testID === 'task-modal-add-subtask-btn',
      );
      expect(modalAddSubtaskBtn).not.toBeNull();
      const modalTitleText = findFirst(
        editTree,
        (el) => el.props.testID === 'task-modal-title-text',
      );
      expect(modalTitleText).not.toBeNull();
      expect(modalTitleText!.props.numberOfLines).toBe(2);
      expect(modalTitleText!.props.ellipsizeMode).toBe('tail');
      const deleteBtn = findFirst(
        editTree,
        (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Delete task',
      );
      expect(deleteBtn).not.toBeNull();
      expect(collectText(deleteBtn)).toContain('Delete Task');
      expect(findFirst(deleteBtn, (el) => el.type === mocks.Trash2)).not.toBeNull();
      (deleteBtn!.props.onPress as () => void)();
      expect(onDelete).toHaveBeenCalledTimes(1);

      mocks.resetHooks();
      mocks.beginRender();
      const editNoDeleteTree = TaskModal({
        visible: true,
        isEditing: true,
        isCompleted: true,
        taskId: 'task-1',
        initialText: 'Buy groceries',
        onAddSubtask: vi.fn(),
        onClose: vi.fn(),
        onSave: vi.fn(),
        onDelete: undefined,
      });
      expect(
        findFirst(editNoDeleteTree, (el) => el.props.testID === 'task-modal-add-subtask-btn'),
      ).toBeNull();
      expect(
        findFirst(
          editNoDeleteTree,
          (el) =>
            el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Delete task',
        ),
      ).toBeNull();

      mocks.resetHooks();
      mocks.beginRender();
      const newTree = TaskModal({
        visible: true,
        isEditing: false,
        onClose: vi.fn(),
        onSave: vi.fn(),
        onDelete,
      });
      expect(
        findFirst(
          newTree,
          (el) =>
            el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Delete task',
        ),
      ).toBeNull();
    });
  });

  describe('Inline subtask TaskRow & unified TaskModal', () => {
    it('renders subtask TaskRow with parent accessibility context, duration badge only when set, and no reminder/repeat/add-subtask', () => {
      const timedSubtask: TodoItem = {
        id: 'st-timed',
        listId: 'list-1',
        parentId: 'task-1',
        text: 'Book flights and compare arrival times across airlines',
        completed: false,
        priority: 'high',
        reminderAt: Date.now() + 3_600_000,
        reminderSent: false,
        recurrence: 'daily',
        durationMinutes: 25,
        createdAt: 1_700_000_000_000,
      };

      mocks.beginRender();
      const timedTree = TaskRow({
        item: timedSubtask,
        isSubtask: true,
        parentTitle: 'Plan trip',
        canEdit: true,
        isOwner: true,
        isPending: false,
        onToggleCompleted: vi.fn(),
        onEdit: vi.fn(),
      });

      const timedRowBtn = findFirst(
        timedTree,
        (el) => el.type === mocks.TouchableOpacity && el.props.testID === 'task-row-st-timed',
      );
      expect(timedRowBtn?.props.accessibilityLabel).toBe(
        'Subtask of Plan trip: Book flights and compare arrival times across airlines',
      );
      const timedText = collectText(timedTree);
      expect(timedText).toContain('25 m');
      expect(timedText).not.toContain('Daily');
      expect(
        findFirst(timedTree, (el) => el.props?.testID === 'task-add-subtask-st-timed'),
      ).toBeNull();
      expect(
        findFirst(timedTree, (el) => el.props?.testID === 'task-subtask-toggle-st-timed'),
      ).toBeNull();

      const untimedSubtask: TodoItem = {
        ...timedSubtask,
        id: 'st-untimed',
        text: 'Pack passport',
        durationMinutes: null,
        reminderAt: undefined,
        recurrence: 'none',
      };
      mocks.beginRender();
      const untimedTree = TaskRow({
        item: untimedSubtask,
        isSubtask: true,
        parentTitle: 'Plan trip',
        canEdit: true,
        isOwner: true,
        isPending: false,
        onToggleCompleted: vi.fn(),
        onEdit: vi.fn(),
      });
      expect(collectText(untimedTree)).not.toMatch(/\b\d+\s*m\b/);
    });

    it('unified TaskModal in subtask mode hides reminder & repeat while exposing title, duration, and priority', () => {
      const onClose = vi.fn();
      const onSave = vi.fn();
      mocks.beginRender();
      const tree = TaskModal({
        visible: true,
        isEditing: true,
        isSubtask: true,
        parentTaskTitle: 'Plan trip',
        taskId: 'st-1',
        initialText: 'Pack passport',
        initialDurationMinutes: 10,
        initialPriority: 'medium',
        onAddSubtask: vi.fn(),
        onStartTimer: vi.fn(),
        onClose,
        onSave,
      });

      const text = collectText(tree);
      expect(text).toContain('Edit Subtask');
      expect(text).toContain('Subtask of Plan trip');
      expect(text).toContain('Priority Level');
      expect(text).not.toContain('Recurrence Pattern');
      expect(text).not.toContain('Deadline');
      expect(text).not.toContain('Set Quick Reminder');
      expect(findFirst(tree, (el) => el.props?.testID === 'task-modal-add-subtask-btn')).toBeNull();
      expect(
        findFirst(tree, (el) => el.props?.testID === 'task-modal-start-timer-btn'),
      ).not.toBeNull();

      const titleText = findFirst(tree, (el) => el.props?.testID === 'task-modal-title-text');
      expect(titleText).not.toBeNull();
      expect(titleText!.props.numberOfLines).toBe(2);
      expect(titleText!.props.ellipsizeMode).toBe('tail');

      const saveBtn = findFirst(
        tree,
        (el) => el.type === mocks.TouchableOpacity && collectText(el).includes('Save Subtask'),
      );
      expect(saveBtn).not.toBeNull();
      (saveBtn!.props.onPress as () => void)();
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          text: 'Pack passport',
          priority: 'medium',
          durationMinutes: 10,
          recurrence: 'none',
          reminderAt: undefined,
        }),
        expect.any(Object),
      );
    });

    it('strips line breaks on title input and save and configures Return to blur', () => {
      const onSave = vi.fn();
      mocks.resetHooks();
      mocks.beginRender();
      const createTree = TaskModal({
        visible: true,
        isEditing: false,
        initialText: 'Buy\r\nmilk',
        onClose: vi.fn(),
        onSave,
      });
      const input = findFirst(
        createTree,
        (el) => el.props.accessibilityLabel === 'Task description',
      );
      expect(input).not.toBeNull();
      expect(input!.props.returnKeyType).toBe('done');
      expect(input!.props.submitBehavior).toBe('blurAndSubmit');

      // Trailing newline is dropped cleanly; embedded newline becomes a single space.
      (input!.props.onChangeText as (v: string) => void)('Buy milk\n');
      mocks.beginRender();
      const afterTrailing = TaskModal({
        visible: true,
        isEditing: false,
        initialText: 'Buy\r\nmilk',
        onClose: vi.fn(),
        onSave,
      });
      expect(
        findFirst(afterTrailing, (el) => el.props.accessibilityLabel === 'Task description')!.props
          .value,
      ).toBe('Buy milk');

      (input!.props.onChangeText as (v: string) => void)('Buy\nmilk');
      mocks.beginRender();
      const afterEmbedded = TaskModal({
        visible: true,
        isEditing: false,
        initialText: 'Buy\r\nmilk',
        onClose: vi.fn(),
        onSave,
      });
      expect(
        findFirst(afterEmbedded, (el) => el.props.accessibilityLabel === 'Task description')!.props
          .value,
      ).toBe('Buy milk');

      // Save also normalizes any line breaks carried in from initialText.
      mocks.resetHooks();
      mocks.beginRender();
      const dirtyInitialTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-nl',
        initialText: 'Line one\r\nLine two',
        onClose: vi.fn(),
        onSave,
      });
      const saveBtn = findFirst(
        dirtyInitialTree,
        (el) => el.type === mocks.TouchableOpacity && collectText(el).includes('Save Task'),
      );
      (saveBtn!.props.onPress as () => void)();
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Line one Line two' }),
        expect.any(Object),
      );
    });

    it('saves valid dirty edits before opening Add subtask instead of discarding them', async () => {
      // 1. Clean task opens Add subtask directly without calling onSave.
      const cleanSave = vi.fn();
      const cleanClose = vi.fn();
      const cleanAddSub = vi.fn();
      mocks.resetHooks();
      mocks.beginRender();
      const cleanTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-clean',
        initialText: 'Original',
        onAddSubtask: cleanAddSub,
        onClose: cleanClose,
        onSave: cleanSave,
      });
      const cleanAddBtn = findFirst(
        cleanTree,
        (el) => el.props.testID === 'task-modal-add-subtask-btn',
      );
      (cleanAddBtn!.props.onPress as () => void)();
      expect(cleanSave).not.toHaveBeenCalled();
      expect(cleanClose).toHaveBeenCalledTimes(1);
      expect(cleanAddSub).toHaveBeenCalledTimes(1);

      // 2. Dirty valid task saves edits first, then closes and opens Add subtask.
      const callOrder: string[] = [];
      const dirtySave = vi.fn(() => {
        callOrder.push('save');
      });
      const dirtyClose = vi.fn(() => {
        callOrder.push('close');
      });
      const dirtyAddSub = vi.fn(() => {
        callOrder.push('addSubtask');
      });
      mocks.resetHooks();
      mocks.beginRender();
      const initialEditTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-dirty',
        initialText: 'Original',
        onAddSubtask: dirtyAddSub,
        onClose: dirtyClose,
        onSave: dirtySave,
      });
      const titleDisplay = findFirst(
        initialEditTree,
        (el) => el.props.testID === 'task-modal-title-display',
      );
      (titleDisplay!.props.onPress as () => void)();
      mocks.beginRender();
      const editingTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-dirty',
        initialText: 'Original',
        onAddSubtask: dirtyAddSub,
        onClose: dirtyClose,
        onSave: dirtySave,
      });
      const titleInput = findFirst(
        editingTree,
        (el) => el.props.accessibilityLabel === 'Task description',
      );
      (titleInput!.props.onChangeText as (v: string) => void)('Renamed task');
      mocks.beginRender();
      const readyTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-dirty',
        initialText: 'Original',
        onAddSubtask: dirtyAddSub,
        onClose: dirtyClose,
        onSave: dirtySave,
      });
      const dirtyAddBtn = findFirst(
        readyTree,
        (el) => el.props.testID === 'task-modal-add-subtask-btn',
      );
      (dirtyAddBtn!.props.onPress as () => void)();
      expect(dirtySave).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Renamed task' }),
        expect.any(Object),
        { waitForSave: true },
      );
      expect(callOrder).toEqual(['save', 'close', 'addSubtask']);

      // 2b. Unsaved list move blocks Add subtask so it never opens against the old list.
      const moveSave = vi.fn();
      const moveClose = vi.fn();
      const moveAddSub = vi.fn();
      const moveLists = [
        { id: 'list-1', name: 'Work' },
        { id: 'list-2', name: 'Personal' },
      ];
      mocks.showError.mockClear();
      mocks.resetHooks();
      mocks.beginRender();
      const moveInitTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-move',
        currentListId: 'list-1',
        availableLists: moveLists,
        initialText: 'Move me',
        onAddSubtask: moveAddSub,
        onClose: moveClose,
        onSave: moveSave,
      });
      const moveSelector = findFirst(
        moveInitTree,
        (el) => el.props.testID === 'task-move-list-selector',
      );
      expect(moveSelector).not.toBeNull();
      (moveSelector!.props.onPress as () => void)();
      mocks.beginRender();
      const moveSheetTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-move',
        currentListId: 'list-1',
        availableLists: moveLists,
        initialText: 'Move me',
        onAddSubtask: moveAddSub,
        onClose: moveClose,
        onSave: moveSave,
      });
      const targetListOption = findFirst(
        moveSheetTree,
        (el) => el.props.testID === 'task-move-list-list-2',
      );
      expect(targetListOption).not.toBeNull();
      (targetListOption!.props.onPress as () => void)();
      mocks.beginRender();
      const movedTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-move',
        currentListId: 'list-1',
        availableLists: moveLists,
        initialText: 'Move me',
        onAddSubtask: moveAddSub,
        onClose: moveClose,
        onSave: moveSave,
      });
      const movedAddBtn = findFirst(
        movedTree,
        (el) => el.props.testID === 'task-modal-add-subtask-btn',
      );
      (movedAddBtn!.props.onPress as () => void)();
      expect(moveSave).not.toHaveBeenCalled();
      expect(moveClose).not.toHaveBeenCalled();
      expect(moveAddSub).not.toHaveBeenCalled();
      expect(mocks.showError).toHaveBeenCalledWith('Save the list move before adding a subtask');

      // 3. Invalid dirty edit (empty title) stays open and keeps edits intact.
      const invalidSave = vi.fn();
      const invalidClose = vi.fn();
      const invalidAddSub = vi.fn();
      (titleInput!.props.onChangeText as (v: string) => void)('   ');
      mocks.beginRender();
      const invalidTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-dirty',
        initialText: 'Original',
        onAddSubtask: invalidAddSub,
        onClose: invalidClose,
        onSave: invalidSave,
      });
      const invalidAddBtn = findFirst(
        invalidTree,
        (el) => el.props.testID === 'task-modal-add-subtask-btn',
      );
      (invalidAddBtn!.props.onPress as () => void)();
      expect(invalidSave).not.toHaveBeenCalled();
      expect(invalidClose).not.toHaveBeenCalled();
      expect(invalidAddSub).not.toHaveBeenCalled();

      // 4. Rejected async save keeps the editor open and does not open Add subtask.
      const failingSave = vi.fn(async () => {
        throw new Error('Network error');
      });
      const failingClose = vi.fn();
      const failingAddSub = vi.fn();
      mocks.resetHooks();
      mocks.beginRender();
      const failInitTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-fail',
        initialText: 'Before',
        onAddSubtask: failingAddSub,
        onClose: failingClose,
        onSave: failingSave,
      });
      (
        findFirst(failInitTree, (el) => el.props.testID === 'task-modal-title-display')!.props
          .onPress as () => void
      )();
      mocks.beginRender();
      const failEditTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-fail',
        initialText: 'Before',
        onAddSubtask: failingAddSub,
        onClose: failingClose,
        onSave: failingSave,
      });
      (
        findFirst(failEditTree, (el) => el.props.accessibilityLabel === 'Task description')!.props
          .onChangeText as (v: string) => void
      )('After');
      mocks.beginRender();
      const failReadyTree = TaskModal({
        visible: true,
        isEditing: true,
        taskId: 't-fail',
        initialText: 'Before',
        onAddSubtask: failingAddSub,
        onClose: failingClose,
        onSave: failingSave,
      });
      (
        findFirst(failReadyTree, (el) => el.props.testID === 'task-modal-add-subtask-btn')!.props
          .onPress as () => void
      )();
      await Promise.resolve();
      await Promise.resolve();
      expect(failingSave).toHaveBeenCalledTimes(1);
      expect(failingClose).not.toHaveBeenCalled();
      expect(failingAddSub).not.toHaveBeenCalled();
    });

    it('opens existing bi-weekly and monthly tasks under Custom without rewriting values', () => {
      for (const tc of [
        {
          recurrence: 'biweekly' as const,
          interval: '2',
          unit: 'weeks',
          summary: 'Repeats every 2 weeks',
        },
        {
          recurrence: 'monthly' as const,
          interval: '1',
          unit: 'months',
          summary: 'Repeats every 1 month',
        },
      ]) {
        const onSave = vi.fn();
        mocks.resetHooks();
        mocks.beginRender();
        const tree = TaskModal({
          visible: true,
          isEditing: true,
          taskId: `t-${tc.recurrence}`,
          initialText: 'Recurring item',
          initialRecurrence: tc.recurrence,
          onClose: vi.fn(),
          onSave,
        });

        expect(
          findFirst(tree, (el) => el.props.accessibilityLabel === 'Recurrence Bi-weekly'),
        ).toBeNull();
        expect(
          findFirst(tree, (el) => el.props.accessibilityLabel === 'Recurrence Monthly'),
        ).toBeNull();
        expect(
          findFirst(tree, (el) => el.props.accessibilityLabel === 'Recurrence None'),
        ).not.toBeNull();
        expect(
          findFirst(tree, (el) => el.props.accessibilityLabel === 'Recurrence Daily'),
        ).not.toBeNull();
        expect(
          findFirst(tree, (el) => el.props.accessibilityLabel === 'Recurrence Weekly'),
        ).not.toBeNull();

        const customChip = findFirst(
          tree,
          (el) => el.props.accessibilityLabel === 'Custom recurrence interval',
        );
        expect(customChip).not.toBeNull();
        expect(customChip!.props.accessibilityState).toEqual({ selected: true });

        const intervalInput = findFirst(
          tree,
          (el) => el.props.accessibilityLabel === 'Custom repeat interval',
        );
        expect(intervalInput!.props.value).toBe(tc.interval);

        const unitBtn = findFirst(
          tree,
          (el) => el.props.accessibilityLabel === `Repeat unit ${tc.unit}`,
        );
        expect(unitBtn!.props.accessibilityState).toEqual({ selected: true });
        expect(collectText(tree)).toContain(tc.summary);

        const saveBtn = findFirst(tree, (el) => el.props.accessibilityLabel === 'Save task');
        (saveBtn!.props.onPress as () => void)();
        expect(onSave).toHaveBeenCalledWith(
          expect.objectContaining({ recurrence: tc.recurrence }),
          expect.objectContaining({ dirtyFields: [] }),
        );
      }
    });

    it('renders Deadline button and opens quick reminders modal with restore behavior', () => {
      const renderEdit = (initialReminderAt?: number) => {
        mocks.beginRender();
        return TaskModal({
          visible: true,
          isEditing: true,
          taskId: 't-deadline',
          initialText: 'Call mom',
          initialReminderAt,
          onClose: vi.fn(),
          onSave: vi.fn(),
        });
      };

      mocks.resetHooks();
      const closedTree = renderEdit();
      const closedText = collectText(closedTree);
      expect(closedText).toContain('Deadline');
      expect(closedText).not.toContain('Set Quick Reminder');

      const deadlineBtn = findFirst(closedTree, (el) => el.props.testID === 'task-deadline-btn');
      expect(deadlineBtn).not.toBeNull();
      expect(deadlineBtn!.props.accessibilityLabel).toBe('Deadline: None');
      expect(
        findFirst(closedTree, (el) => el.props.testID === 'task-quick-reminders-modal'),
      ).toBeNull();
      expect(
        findFirst(
          closedTree,
          (el) => el.props.accessibilityLabel === 'Push reminder back 15 minutes',
        ),
      ).toBeNull();

      (deadlineBtn!.props.onPress as () => void)();
      const openTree = renderEdit();
      const modal = findFirst(openTree, (el) => el.props.testID === 'task-quick-reminders-modal');
      expect(modal).not.toBeNull();
      const modalText = collectText(modal);
      expect(modalText).toContain('None');
      for (const mins of [5, 15, 30, 60]) {
        expect(
          findFirst(
            openTree,
            (el) => el.props.accessibilityLabel === `Push reminder back ${mins} minutes`,
          ),
        ).not.toBeNull();
      }
      expect(modalText).toContain('Pick date & time');
      expect(
        findFirst(openTree, (el) => el.props.testID === 'quick-reminder-hour-9'),
      ).not.toBeNull();

      const plus15 = findFirst(
        openTree,
        (el) => el.props.accessibilityLabel === 'Push reminder back 15 minutes',
      );
      (plus15!.props.onPress as () => void)();
      const selectedTree = renderEdit();
      expect(
        findFirst(
          selectedTree,
          (el) => el.props.accessibilityLabel === 'Push reminder back 15 minutes',
        )!.props.accessibilityState,
      ).toEqual({ selected: true });

      // Tapping the selected offset again restores the initial reminder (None).
      const plus15Again = findFirst(
        selectedTree,
        (el) => el.props.accessibilityLabel === 'Push reminder back 15 minutes',
      );
      (plus15Again!.props.onPress as () => void)();
      const restoredTree = renderEdit();
      const doneBtn = findFirst(
        restoredTree,
        (el) => el.props.testID === 'quick-reminders-done-btn',
      );
      (doneBtn!.props.onPress as () => void)();

      const afterClose = renderEdit();
      expect(
        findFirst(afterClose, (el) => el.props.testID === 'task-quick-reminders-modal'),
      ).toBeNull();
      expect(
        findFirst(afterClose, (el) => el.props.testID === 'task-deadline-btn')!.props
          .accessibilityLabel,
      ).toBe('Deadline: None');
    });
  });

  describe('ListOptionsModal', () => {
    const ownedList: TodoList = {
      id: 'list-1',
      name: 'Work',
      category: 'Work',
      shareMode: 'private',
      ownerId: 'user-1',
      isOwner: true,
      canEdit: true,
      isArchived: false,
      archivedAt: null,
      createdAt: 1_700_000_000_000,
    };

    it('renders Pin to widget, Share, Edit details, and Delete list for owners and invokes callbacks', () => {
      vi.useFakeTimers();
      const onClose = vi.fn();
      const onTogglePin = vi.fn();
      const onShareAccess = vi.fn();
      const onEditDetails = vi.fn();
      const onDeleteList = vi.fn();

      const tree = ListOptionsModal({
        visible: true,
        list: ownedList,
        isPinned: false,
        onClose,
        onTogglePin,
        onShareAccess,
        onEditDetails,
        onDeleteList,
      });

      const text = collectText(tree);
      expect(text).not.toContain('Tasks');
      expect(text).toContain('List');
      expect(text).toContain('Pin to widget');
      expect(text).toContain('Share list access');
      expect(text).toContain('Edit list details');
      expect(text).toContain('Delete list');

      const pinBtn = findFirst(
        tree,
        (el) =>
          el.type === mocks.TouchableOpacity &&
          el.props.accessibilityLabel === 'Pin Work to widget',
      );
      const shareBtn = findFirst(
        tree,
        (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Share Work',
      );
      const editBtn = findFirst(
        tree,
        (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Edit Work',
      );
      const deleteBtn = findFirst(
        tree,
        (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Delete Work',
      );
      expect(pinBtn).not.toBeNull();
      expect(shareBtn).not.toBeNull();
      expect(editBtn).not.toBeNull();
      expect(deleteBtn).not.toBeNull();

      (pinBtn!.props.onPress as () => void)();
      (shareBtn!.props.onPress as () => void)();
      (editBtn!.props.onPress as () => void)();
      (deleteBtn!.props.onPress as () => void)();
      expect(onClose).toHaveBeenCalledTimes(4);

      expect(onTogglePin).not.toHaveBeenCalled();
      expect(onShareAccess).not.toHaveBeenCalled();
      expect(onEditDetails).not.toHaveBeenCalled();
      expect(onDeleteList).not.toHaveBeenCalled();

      vi.runAllTimers();
      expect(onTogglePin).toHaveBeenCalledTimes(1);
      expect(onShareAccess).toHaveBeenCalledTimes(1);
      expect(onEditDetails).toHaveBeenCalledTimes(1);
      expect(onDeleteList).toHaveBeenCalledTimes(1);
    });

    it('renders Tasks and List sections with task callbacks invoked after close', () => {
      vi.useFakeTimers();
      const onClose = vi.fn();
      const onSearchTasks = vi.fn();
      const onSelectTasks = vi.fn();
      const onReorderTasks = vi.fn();

      const tree = ListOptionsModal({
        visible: true,
        list: ownedList,
        onClose,
        onSearchTasks,
        onSelectTasks,
        onReorderTasks,
        onToggleArchive: vi.fn(),
        onDeleteList: vi.fn(),
      });

      const text = collectText(tree);
      expect(text).toContain('Tasks');
      expect(text).toContain('Search this list');
      expect(text).toContain('Select tasks');
      expect(text).toContain('Reorder tasks');
      expect(text).toContain('List');
      expect(text.indexOf('Tasks')).toBeLessThan(text.indexOf('List'));

      const searchBtn = findFirst(
        tree,
        (el) =>
          el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Search this list',
      );
      const selectBtn = findFirst(
        tree,
        (el) =>
          el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Select tasks',
      );
      const reorderBtn = findFirst(
        tree,
        (el) =>
          el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Reorder tasks',
      );
      expect(searchBtn).not.toBeNull();
      expect(selectBtn).not.toBeNull();
      expect(reorderBtn).not.toBeNull();

      (searchBtn!.props.onPress as () => void)();
      (selectBtn!.props.onPress as () => void)();
      (reorderBtn!.props.onPress as () => void)();
      expect(onClose).toHaveBeenCalledTimes(3);
      expect(onSearchTasks).not.toHaveBeenCalled();
      expect(onSelectTasks).not.toHaveBeenCalled();
      expect(onReorderTasks).not.toHaveBeenCalled();

      vi.runAllTimers();
      expect(onSearchTasks).toHaveBeenCalledTimes(1);
      expect(onSelectTasks).toHaveBeenCalledTimes(1);
      expect(onReorderTasks).toHaveBeenCalledTimes(1);
    });

    it('omits unavailable task rows while keeping the Tasks heading', () => {
      const tree = ListOptionsModal({
        visible: true,
        list: ownedList,
        onClose: vi.fn(),
        onSearchTasks: vi.fn(),
        onToggleArchive: vi.fn(),
      });

      const text = collectText(tree);
      expect(text).toContain('Tasks');
      expect(text).toContain('Search this list');
      expect(text).not.toContain('Select tasks');
      expect(text).not.toContain('Reorder tasks');
      expect(text).toContain('List');
      expect(text).toContain('Archive list');
    });

    it('hides owner-only Share, Edit details, and Delete list options for non-owners', () => {
      const sharedTree = ListOptionsModal({
        visible: true,
        list: { ...ownedList, isOwner: false },
        isPinned: true,
        onClose: vi.fn(),
        onTogglePin: vi.fn(),
        onShareAccess: vi.fn(),
        onEditDetails: vi.fn(),
        onDeleteList: vi.fn(),
      });
      const text = collectText(sharedTree);
      expect(text).not.toContain('Tasks');
      expect(text).toContain('List');
      expect(text).toContain('Unpin from widget');
      expect(text).toContain('Leave list');
      expect(text).not.toContain('Share list access');
      expect(text).not.toContain('Edit list details');
      expect(text).not.toContain('Delete list');
    });
  });

  describe('CalendarAccessSoftAsk', () => {
    it('renders Turn on, Turn off calendar sync, and Not now buttons wired to callbacks', () => {
      const onTurnOn = vi.fn();
      const onTurnOffSync = vi.fn();
      const onNotNow = vi.fn();

      const tree = CalendarAccessSoftAsk({
        visible: true,
        onTurnOn,
        onTurnOffSync,
        onNotNow,
      });

      expect(collectText(tree)).toContain('Calendar sync is turned on in sYnX');

      const turnOnBtn = findFirst(
        tree,
        (el) =>
          el.type === mocks.TouchableOpacity &&
          el.props.accessibilityLabel === 'Turn on calendar access',
      );
      const turnOffBtn = findFirst(
        tree,
        (el) =>
          el.type === mocks.TouchableOpacity &&
          el.props.accessibilityLabel === 'Turn off calendar sync',
      );
      const notNowBtn = findFirst(
        tree,
        (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Not now',
      );
      expect(turnOnBtn).not.toBeNull();
      expect(turnOffBtn).not.toBeNull();
      expect(notNowBtn).not.toBeNull();

      (turnOnBtn!.props.onPress as () => void)();
      (turnOffBtn!.props.onPress as () => void)();
      (notNowBtn!.props.onPress as () => void)();
      expect(onTurnOn).toHaveBeenCalledTimes(1);
      expect(onTurnOffSync).toHaveBeenCalledTimes(1);
      expect(onNotNow).toHaveBeenCalledTimes(1);
    });
  });

  describe('ListRow & SkeletonLoader', () => {
    it('ListRow renders clean single border, solid card surface, and no elevation', () => {
      const sampleList: TodoList = {
        id: 'list-1',
        name: 'Personal',
        category: null,
        shareMode: 'private',
        ownerId: 'user-1',
        isOwner: true,
        canEdit: true,
        isArchived: false,
        archivedAt: null,
        createdAt: 1_700_000_000_000,
      };

      const tree = ListRow({
        item: sampleList,
        isActive: false,
        isPinned: false,
        isShared: false,
        viewMode: 'simple',
        pickingPinnedList: false,
        onPress: vi.fn(),
        onOpenActions: vi.fn(),
      });

      const card = findFirst(
        tree,
        (el) =>
          el.type === mocks.TouchableOpacity &&
          typeof el.props.accessibilityLabel === 'string' &&
          el.props.accessibilityLabel.includes('Personal'),
      );
      expect(card).not.toBeNull();
      const style = flattenStyle(card!.props.style);
      expect(style.borderWidth).toBe(1);
      expect(style.backgroundColor).toBe(mocks.theme.cardBg);
      expect(style.elevation).toBeUndefined();
      expect(style.shadowOffset).toBeUndefined();
      expect(style.shadowOpacity).toBeUndefined();

      const activeTree = ListRow({
        item: sampleList,
        isActive: true,
        isPinned: false,
        isShared: false,
        viewMode: 'simple',
        pickingPinnedList: false,
        onPress: vi.fn(),
        onOpenActions: vi.fn(),
      });
      const activeCard = findFirst(
        activeTree,
        (el) =>
          el.type === mocks.TouchableOpacity &&
          typeof el.props.accessibilityLabel === 'string' &&
          el.props.accessibilityLabel.includes('Personal'),
      );
      expect(activeCard).not.toBeNull();
      expect(flattenStyle(activeCard!.props.style).backgroundColor).toBe(mocks.theme.cardActiveBg);
    });

    it('SkeletonLoader uses resolvedMode (light vs dark palette) rather than raw themeMode', () => {
      mocks.themeState.themeMode = 'system';
      mocks.themeState.resolvedMode = 'light';
      const lightTask = TaskCardSkeleton({});
      const lightList = ListCardSkeleton({});

      const lightCheckbox = findFirst(
        lightTask,
        (el) =>
          el.type === mocks.View && flattenStyle(el.props.style).backgroundColor === '#E2E8F0',
      );
      expect(lightCheckbox).not.toBeNull();
      const lightEmoji = findFirst(
        lightList,
        (el) =>
          el.type === mocks.View &&
          flattenStyle(el.props.style).backgroundColor === 'rgba(0, 0, 0, 0.06)',
      );
      expect(lightEmoji).not.toBeNull();

      mocks.themeState.resolvedMode = 'dark';
      const darkTask = TaskCardSkeleton({});
      const darkList = ListCardSkeleton({});
      const darkCheckbox = findFirst(
        darkTask,
        (el) =>
          el.type === mocks.View &&
          flattenStyle(el.props.style).backgroundColor === 'rgba(255, 255, 255, 0.05)',
      );
      expect(darkCheckbox).not.toBeNull();
      const darkEmoji = findFirst(
        darkList,
        (el) =>
          el.type === mocks.View &&
          flattenStyle(el.props.style).backgroundColor === 'rgba(255, 255, 255, 0.06)',
      );
      expect(darkEmoji).not.toBeNull();
    });
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { findFirst, collectText } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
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
    useState: (initial: unknown) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] =
          typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
      }
      const setState = (next: unknown) => {
        hookStates[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [hookStates[idx]]) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useRef: (initial: unknown) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx];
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
  const Play = makePrimitive('Play');
  const Pencil = makePrimitive('Pencil');
  const Trash2 = makePrimitive('Trash2');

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

  const makeWidgetPrimitive = (type: string) => (props: Record<string, unknown>) => ({
    type,
    props,
  });

  const jetpackCompose = {
    Box: makeWidgetPrimitive('Box'),
    Row: makeWidgetPrimitive('Row'),
    Column: makeWidgetPrimitive('Column'),
    Text: makeWidgetPrimitive('Text'),
    Button: makeWidgetPrimitive('Button'),
    LazyColumn: makeWidgetPrimitive('LazyColumn'),
  };

  const modifiers = {
    padding: (start: number, top: number, end: number, bottom: number) => ({
      $type: 'padding',
      start,
      top,
      end,
      bottom,
    }),
    paddingAll: (all: number) => ({ $type: 'paddingAll', all }),
    fillMaxSize: () => ({ $type: 'fillMaxSize' }),
    fillMaxWidth: () => ({ $type: 'fillMaxWidth' }),
    size: (width: number, height: number) => ({ $type: 'size', width, height }),
    width: (width: number) => ({ $type: 'width', width }),
    background: (color: string) => ({ $type: 'background', color }),
    cornerRadius: (radius: number) => ({ $type: 'cornerRadius', radius }),
    openURL: (url: string) => ({ $type: 'openURL', url }),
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

  const statsQueryData = {
    value: null as {
      count: number;
      timedCount: number;
      averageSeconds: number | null;
      medianSeconds: number | null;
      lastDurationSeconds: number | null;
      estimatedMinutes: number | null;
      entries: unknown[];
    } | null,
  };

  const useQuery = vi.fn<
    (opts?: { queryKey?: unknown[]; queryFn?: () => Promise<unknown>; enabled?: boolean }) => {
      data: unknown;
    }
  >(() => ({
    data: statsQueryData.value,
  }));

  return {
    resetHooks,
    beginRender,
    react,
    jsxRuntime,
    reactNative,
    jetpackCompose,
    modifiers,
    theme,
    statsQueryData,
    useQuery,
    View,
    Text,
    TouchableOpacity,
    Play,
    Pencil,
    Trash2,
    apiClient: {
      post: vi.fn(async () => ({ data: { todo: { id: 't-1', listId: 'l-1', completed: true } } })),
      get: vi.fn(async () => ({ data: { todos: null } })),
      delete: vi.fn(),
    },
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
  ChevronDown: mocks.View,
  ChevronRight: mocks.View,
  Clock: mocks.View,
  ListTree: mocks.View,
  Mic: mocks.View,
  MicOff: mocks.View,
  Play: mocks.Play,
  Repeat: mocks.View,
  Bell: mocks.View,
  Plus: mocks.View,
  GripVertical: mocks.View,
  CalendarClock: mocks.View,
  Copy: mocks.View,
  Trash2: mocks.Trash2,
  X: mocks.View,
  Pencil: mocks.Pencil,
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: mocks.useQuery,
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
vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn(async () => true),
}));

vi.mock('expo-device', () => ({
  manufacturer: null,
  modelName: null,
  osName: null,
  osVersion: null,
}));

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

vi.mock('expo-widgets', () => ({
  createWidget: vi.fn(() => ({
    reload: vi.fn(),
    updateTimeline: vi.fn(),
    updateSnapshot: vi.fn(),
  })),
}));
vi.mock('@expo/ui/jetpack-compose', () => mocks.jetpackCompose);
vi.mock('@expo/ui/jetpack-compose/modifiers', () => mocks.modifiers);

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {}),
  },
}));

vi.mock('../mobile/src/api/client', () => ({
  apiClient: mocks.apiClient,
  readMobileAccountStore: vi.fn(async () => ({ activeUserId: null, accounts: [] })),
  resolveAccountRequestAuth: vi.fn(async () => ({ isNonActiveAccount: false })),
  executeWithAccountAuth: vi.fn(async (_auth: unknown, fn: (cfg?: unknown) => Promise<unknown>) =>
    fn(undefined),
  ),
}));

vi.mock('../mobile/src/services/calendar', async () =>
  (await import('./helpers/mobileMocks')).createCalendarServiceMock(),
);

vi.mock('../mobile/src/services/listNames', () => ({
  getCachedListName: vi.fn(),
}));

vi.mock('../mobile/src/services/subtaskPromptNotification', () => ({
  notifyOpenSubtasksForTask: vi.fn(),
}));

vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({ theme: mocks.theme, hapticsEnabled: false }),
}));

vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showToast: vi.fn(),
    showError: vi.fn(),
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

vi.mock('../mobile/src/utils/confirmDiscard', () => ({
  confirmDiscardIfNeeded: vi.fn((_dirty: boolean, onDiscard: () => void) => onDiscard()),
}));

vi.mock('../mobile/src/components/MobileModal', () => ({
  MobileModal: ({ visible, children }: { visible: boolean; children?: unknown }) =>
    visible ? children : null,
}));

import { fromWidgetPendingOp, type TodoItem } from '../shared';
import { replayOutboxOp } from '../mobile/src/services/offlineOutbox';
import { TaskRow } from '../mobile/src/components/TaskRow';
import { TaskModal } from '../mobile/src/components/TaskModal';
import { CurrentListWidget } from '../mobile/src/widgets/CurrentListWidget';
import { PinnedListWidget } from '../mobile/src/widgets/PinnedListWidget';
import { AgendaWidget } from '../mobile/src/widgets/AgendaWidget';

async function assertWidgetSourcesSafe() {
  const currentListWidgetSource = (await import('../mobile/src/widgets/CurrentListWidget.tsx?raw'))
    .default;
  const pinnedListWidgetSource = (await import('../mobile/src/widgets/PinnedListWidget.tsx?raw'))
    .default;
  const agendaWidgetSource = (await import('../mobile/src/widgets/AgendaWidget.tsx?raw')).default;
  for (const [name, src] of [
    ['CurrentListWidget', currentListWidgetSource],
    ['AgendaWidget', agendaWidgetSource],
  ] as const) {
    expect(src, `${name} keeps 'widget' directive`).toMatch(/['"]widget['"];/);
    expect(src, `${name} avoids crypto.randomUUID inside worklet`).not.toContain('randomUUID');
  }
  expect(pinnedListWidgetSource, 'PinnedListWidget reuses CurrentListWidget layout').toContain(
    "from './CurrentListWidget'",
  );
  expect(
    pinnedListWidgetSource,
    'PinnedListWidget avoids crypto.randomUUID inside worklet',
  ).not.toContain('randomUUID');
}

describe('mobile timer & widget check-off ops (#102)', () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.statsQueryData.value = null;
    mocks.useQuery.mockClear();
  });

  it('replays widget op with completedAt tap timestamp, widget source, and opId via offlineOutbox', async () => {
    mocks.apiClient.post.mockClear();
    await replayOutboxOp(
      fromWidgetPendingOp({
        todoId: 't-1',
        listId: 'l-1',
        completed: true,
        at: 1_795_100_000_000,
        opId: 'w_t-1_1795100000000_abc',
      }),
    );
    expect(mocks.apiClient.post).toHaveBeenCalledWith('/api/v1/todos/t-1/completed', {
      completed: true,
      completedAt: 1_795_100_000_000,
      source: 'widget',
      opId: 'w_t-1_1795100000000_abc',
    });

    mocks.apiClient.post.mockClear();
    await replayOutboxOp(
      fromWidgetPendingOp({
        todoId: 't-2',
        listId: 'l-1',
        completed: true,
        at: 1_795_100_001_000,
      }),
    );
    expect(mocks.apiClient.post).toHaveBeenCalledWith('/api/v1/todos/t-2/completed', {
      completed: true,
      completedAt: 1_795_100_001_000,
      source: 'widget',
      opId: 'widget:l-1:t-2:1795100001000',
    });
  });

  it('renders running timer ⏱ badge inside fixed-width column and wires complete/open Button target & onClick in all 3 widgets', async () => {
    await assertWidgetSourcesSafe();

    const listWidgets = [
      { name: 'CurrentListWidget', render: CurrentListWidget },
      { name: 'PinnedListWidget', render: PinnedListWidget },
    ] as const;

    for (const { name, render } of listWidgets) {
      const tree = render(
        {
          isLoggedIn: true,
          listId: 'l-1',
          listTitle: 'Work',
          categoryEmoji: '💼',
          ownershipLabel: 'Yours',
          isOwner: true,
          canEdit: true,
          doneCount: 0,
          totalCount: 1,
          tasks: [
            {
              id: 't-1',
              text: 'Focus task',
              completed: false,
              priority: 'high',
              recurrence: 'none',
              isRunning: true,
            },
          ],
          pendingOps: [],
          lastUpdated: 1_795_100_000_000,
        },
        { colorScheme: 'dark', width: 320 },
      );

      expect(collectText(tree), `${name} shows ⏱ indicator`).toContain('⏱');
      const hasModifierType = (mods: unknown, type: string, url?: string) =>
        Array.isArray(mods) &&
        mods.some(
          (m) =>
            typeof m === 'object' &&
            m !== null &&
            '$type' in m &&
            m.$type === type &&
            (url === undefined || ('url' in m && m.url === url)),
        );
      const textCol = findFirst(
        tree,
        (el) =>
          el.type === mocks.jetpackCompose.Column &&
          hasModifierType(el.props.modifiers, 'width') &&
          collectText(el).includes('Focus task'),
      );
      expect(textCol, `${name} wraps task text + ⏱ inside fixed width column`).not.toBeNull();
      expect(collectText(textCol)).toContain('⏱');

      const completeBtn = findFirst(
        tree,
        (el) => el.type === mocks.jetpackCompose.Button && el.props.target === 'complete:t-1',
      );
      expect(completeBtn, `${name} wires complete Button target`).not.toBeNull();
      expect(typeof completeBtn!.props.onClick).toBe('function');
      const nextSnapshot: unknown = Reflect.apply(
        typeof completeBtn!.props.onClick === 'function' ? completeBtn!.props.onClick : () => null,
        undefined,
        [],
      );
      expect(nextSnapshot).toMatchObject({
        pendingOps: [
          expect.objectContaining({
            todoId: 't-1',
            opId: expect.stringMatching(/^w_t-1_/),
          }),
        ],
      });

      const openBtn = findFirst(
        tree,
        (el) =>
          el.type === mocks.jetpackCompose.Button &&
          el.props.target === undefined &&
          hasModifierType(el.props.modifiers, 'openURL', 'synx://list/l-1?task=t-1'),
      );
      expect(openBtn, `${name} wires openURL modifier for task deep link`).not.toBeNull();
    }

    const agendaTree = AgendaWidget(
      {
        isLoggedIn: true,
        overdueCount: 0,
        todayCount: 1,
        totalCount: 1,
        includeSharedLists: true,
        tasks: [
          {
            id: 't-9',
            listId: 'l-9',
            listTitle: 'Home',
            text: 'Timed agenda item',
            completed: false,
            priority: 'medium',
            recurrence: 'none',
            isRunning: true,
          },
        ],
        pendingOps: [],
        lastUpdated: 1_795_100_000_000,
      },
      { colorScheme: 'dark', width: 320 },
    );
    expect(collectText(agendaTree)).toContain('⏱');
    const hasModType = (mods: unknown, type: string, url?: string) =>
      Array.isArray(mods) &&
      mods.some(
        (m) =>
          typeof m === 'object' &&
          m !== null &&
          '$type' in m &&
          m.$type === type &&
          (url === undefined || ('url' in m && m.url === url)),
      );
    const agendaTextCol = findFirst(
      agendaTree,
      (el) =>
        el.type === mocks.jetpackCompose.Column &&
        hasModType(el.props.modifiers, 'width') &&
        collectText(el).includes('Timed agenda item'),
    );
    expect(
      agendaTextCol,
      'AgendaWidget wraps task text + ⏱ inside fixed width column',
    ).not.toBeNull();
    expect(collectText(agendaTextCol)).toContain('⏱');
    const agendaCompleteBtn = findFirst(
      agendaTree,
      (el) => el.type === mocks.jetpackCompose.Button && el.props.target === 'complete:t-9',
    );
    expect(agendaCompleteBtn).not.toBeNull();
    expect(typeof agendaCompleteBtn!.props.onClick).toBe('function');
    const agendaNext: unknown = Reflect.apply(
      typeof agendaCompleteBtn!.props.onClick === 'function'
        ? agendaCompleteBtn!.props.onClick
        : () => null,
      undefined,
      [],
    );
    expect(agendaNext).toMatchObject({
      pendingOps: [
        expect.objectContaining({
          opId: expect.stringMatching(/^w_t-9_/),
        }),
      ],
    });
    expect(
      findFirst(
        agendaTree,
        (el) =>
          el.type === mocks.jetpackCompose.Button &&
          el.props.target === undefined &&
          hasModType(el.props.modifiers, 'openURL', 'synx://list/l-9?task=t-9'),
      ),
    ).not.toBeNull();
  });

  it('renders Start/Stop timer controls in TaskRow and completion/duration stats in TaskModal', async () => {
    const onToggleStart = vi.fn();
    const baseItem: TodoItem = {
      id: 't-1',
      listId: 'l-1',
      text: 'Write tests',
      completed: false,
      priority: 'medium',
      reminderSent: false,
      recurrence: 'none',
      createdAt: 1_700_000_000_000,
    };

    mocks.beginRender();
    const idleTree = TaskRow({
      item: baseItem,
      canEdit: true,
      isOwner: true,
      isPending: false,
      onToggleCompleted: vi.fn(),
      onToggleStart,
      onEdit: vi.fn(),
      onOpenSubtasks: vi.fn(),
    });

    // Play / Start timer button is moved off the default task row into TaskModal.
    const startBtn = findFirst(
      idleTree,
      (el) =>
        el.type === mocks.TouchableOpacity &&
        el.props.accessibilityLabel === 'Start timer for Write tests',
    );
    expect(startBtn).toBeNull();
    expect(findFirst(idleTree, (el) => el.type === mocks.Play)).toBeNull();
    expect(findFirst(idleTree, (el) => el.type === mocks.Pencil)).toBeNull();
    expect(findFirst(idleTree, (el) => el.type === mocks.Trash2)).toBeNull();

    // Active timer state renders Stop timer control with elapsed label
    onToggleStart.mockClear();
    mocks.beginRender();
    const runningItem: TodoItem = {
      ...baseItem,
      startedAt: 1_700_000_000_000,
    };
    const activeTree = TaskRow({
      item: runningItem,
      canEdit: true,
      isOwner: true,
      isPending: false,
      now: 1_700_000_125_000,
      onToggleCompleted: vi.fn(),
      onToggleStart,
      onEdit: vi.fn(),
      onOpenSubtasks: vi.fn(),
    });
    const stopBtn = findFirst(
      activeTree,
      (el) =>
        el.type === mocks.TouchableOpacity &&
        el.props.accessibilityLabel === 'Stop timer for Write tests',
    );
    expect(stopBtn).not.toBeNull();
    expect(collectText(stopBtn)).toContain('2m');
    if (typeof stopBtn!.props.onPress === 'function') {
      Reflect.apply(stopBtn!.props.onPress, undefined, []);
    }
    expect(onToggleStart).toHaveBeenCalledWith(runningItem, expect.any(Number));

    // TaskModal renders completion/duration stats when editing a completed/timed task
    mocks.resetHooks();
    mocks.beginRender();
    mocks.statsQueryData.value = {
      count: 3,
      timedCount: 2,
      averageSeconds: 300,
      medianSeconds: 300,
      lastDurationSeconds: 600,
      estimatedMinutes: 15,
      entries: [],
    };
    const modalTree = TaskModal({
      visible: true,
      isEditing: true,
      taskId: 't-1',
      initialText: 'Write tests',
      initialPriority: 'medium',
      onStartTimer: vi.fn(),
      initialDurationMinutes: 15,
      onClose: vi.fn(),
      onSave: vi.fn(),
    });
    const modalStartBtn = findFirst(
      modalTree,
      (el) => el.props.testID === 'task-modal-start-timer-btn',
    );
    expect(modalStartBtn).not.toBeNull();
    mocks.resetHooks();
    mocks.beginRender();
    const completedModal = TaskModal({
      visible: true,
      isEditing: true,
      isCompleted: true,
      taskId: 't-1',
      initialText: 'Write tests',
      onStartTimer: vi.fn(),
      onClose: vi.fn(),
      onSave: vi.fn(),
    });
    expect(
      findFirst(completedModal, (el) => el.props.testID === 'task-modal-start-timer-btn'),
    ).toBeNull();
    mocks.resetHooks();
    mocks.beginRender();
    const runningModal = TaskModal({
      visible: true,
      isEditing: true,
      isTimerRunning: true,
      taskId: 't-1',
      initialText: 'Write tests',
      onStartTimer: vi.fn(),
      onClose: vi.fn(),
      onSave: vi.fn(),
    });
    expect(
      findFirst(runningModal, (el) => el.props.testID === 'task-modal-start-timer-btn'),
    ).toBeNull();

    const modalText = collectText(modalTree);
    expect(modalText).toContain('📊');
    expect(modalText).toContain('Took 10 min • est 15 (-5)');

    expect(mocks.useQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ['todo-completions', 't-1'],
        enabled: true,
      }),
    );
    const queryOpts = mocks.useQuery.mock.calls[0]?.[0];
    expect(typeof queryOpts?.queryFn).toBe('function');
    mocks.apiClient.get.mockClear();
    await queryOpts!.queryFn!();
    expect(mocks.apiClient.get).toHaveBeenCalledWith('/api/v1/todos/t-1/completions?limit=20');
  });

  it('coordinates per-task completion epochs between useSetTodoCompleted and useStartTodo', async () => {
    const useStartTodoSource = (await import('../mobile/src/hooks/useStartTodo.ts?raw')).default;
    const useSetTodoCompletedSource = (
      await import('../mobile/src/hooks/useSetTodoCompleted.ts?raw')
    ).default;
    expect(useSetTodoCompletedSource).toContain('export function bumpTaskCompletionEpoch');
    expect(useSetTodoCompletedSource).toContain('export function getTaskCompletionEpoch');
    expect(useStartTodoSource).toContain('getTaskCompletionEpoch(queryClient, listId, vars.id)');
    expect(useStartTodoSource).toContain('context?.completionEpoch !== getTaskCompletionEpoch');
  });
});

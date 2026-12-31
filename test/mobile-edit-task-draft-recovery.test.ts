import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  CHANGED_ON_ANOTHER_DEVICE_TOAST,
  KEEP_MINE_LABEL,
  RECOVERED_DRAFT_TTL_MS,
  SAVE_FAILED_TOAST,
  SIGN_OUT_CANCEL_LABEL,
  SIGN_OUT_CONFIRM_LABEL,
  SIGN_OUT_UNSAVED_TITLE,
  TASK_DELETED_TOAST,
  USE_LATEST_LABEL,
  applyRecoveredDraftToValues,
  formatSignOutDraftWarning,
  getRecoveredDraftScope,
  getRecoveredDraftStorageKey,
  mergeRecoveredTaskDrafts,
  parseRecoveredTaskDraft,
  parseRecoveredTaskDraftMap,
  resolveModalSaveBaseValues,
  type RecoveredTaskDraft,
  type TodoItem,
} from '../shared';

const USER1_DRAFT_KEY = getRecoveredDraftStorageKey(
  getRecoveredDraftScope({ isGuest: false, userId: 'user-1' }),
);
const USER2_DRAFT_KEY = getRecoveredDraftStorageKey(
  getRecoveredDraftScope({ isGuest: false, userId: 'user-2' }),
);

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    configurable: true,
    writable: true,
  });
  const asyncStore = new Map<string, string>();
  const asyncStorage = {
    default: {
      getItem: vi.fn(async (k: string) => asyncStore.get(k) ?? null),
      setItem: vi.fn(async (k: string, v: string) => {
        asyncStore.set(k, v);
      }),
      removeItem: vi.fn(async (k: string) => {
        asyncStore.delete(k);
      }),
      multiRemove: vi.fn(async (keys: string[]) => {
        for (const k of keys) asyncStore.delete(k);
      }),
      getAllKeys: vi.fn(async () => Array.from(asyncStore.keys())),
    },
  };

  const toasts: Array<{
    message: string;
    tone?: string;
    options?: {
      id?: string;
      actions?: Array<{ label: string; onPress: () => void; testID?: string }>;
      durationMs?: number | null;
      onClose?: () => void;
    };
  }> = [];

  const showToast = vi.fn((message: string, tone?: string, options?: any) => {
    toasts.push({ message, tone, options });
  });
  const showError = vi.fn((message: string, options?: any) => {
    toasts.push({ message, tone: 'error', options });
  });
  const showSuccess = vi.fn((message: string, options?: any) => {
    toasts.push({ message, tone: 'success', options });
  });
  const dismissToast = vi.fn();

  const apiClient = {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  };

  const reactNative = {
    Platform: { OS: 'ios', select: (m: any) => m.ios ?? m.default },
    StyleSheet: { create: (s: any) => s, flatten: (s: any) => s },
    View: 'View',
    Text: 'Text',
    TextInput: 'TextInput',
    TouchableOpacity: 'TouchableOpacity',
    ScrollView: 'ScrollView',
    ActivityIndicator: 'ActivityIndicator',
    Alert: { alert: vi.fn() },
    Keyboard: { dismiss: vi.fn() },
  };

  return {
    asyncStore,
    asyncStorage,
    toasts,
    showToast,
    showError,
    showSuccess,
    dismissToast,
    apiClient,
    reactNative,
  };
});

const harness = vi.hoisted(() => {
  type HookState = {
    hooks: any[];
    effects: { deps?: any[]; cleanup?: () => void; fn: () => void | (() => void) }[];
  };
  const instances = new Map<string, HookState>();
  const mountedPaths = new Set<string>();
  let currentPath = '';
  let hookIdx = 0;
  let pendingEffects: { path: string; idx: number }[] = [];
  let rootRenderFn: (() => void) | null = null;
  let currentTree: any = null;

  const isSameDeps = (a?: any[], b?: any[]) => {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  };

  function getInstance(path: string): HookState {
    let inst = instances.get(path);
    if (!inst) {
      inst = { hooks: [], effects: [] };
      instances.set(path, inst);
    }
    return inst;
  }

  function scheduleRender() {
    if (rootRenderFn) rootRenderFn();
  }

  const ContextStack = new Map<symbol, any[]>();

  function isInitializer<T>(value: T | (() => T)): value is () => T {
    return typeof value === 'function';
  }
  function isUpdater<T>(value: T | ((prev: T) => T)): value is (prev: T) => T {
    return typeof value === 'function';
  }

  function createContext<T>(defaultValue: T) {
    const id = Symbol('Context');
    const Provider = ({ value, children }: { value: T; children?: any }) => ({
      $$typeof: Symbol.for('react.context.provider'),
      id,
      value,
      children,
    });
    return { id, currentValue: defaultValue, Provider };
  }

  function useContext(ctx: any) {
    const stack = ContextStack.get(ctx.id);
    if (stack && stack.length > 0) return stack[stack.length - 1];
    return ctx.currentValue;
  }

  function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = isInitializer(initial) ? initial() : initial;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = inst.hooks[idx];
      const val = isUpdater(next) ? next(prev) : next;
      if (!Object.is(prev, val)) {
        inst.hooks[idx] = val;
        scheduleRender();
      }
    };
    return [inst.hooks[idx], setState];
  }

  function useRef<T>(initial: T): { current: T } {
    const idx = hookIdx++;
    const inst = getInstance(currentPath);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = { current: initial };
    }
    return inst.hooks[idx];
  }

  function hookUseMemo<T>(factory: () => T, deps?: any[]): T {
    const idx = hookIdx++;
    const inst = getInstance(currentPath);
    const prev = inst.hooks[idx];
    if (!prev || !isSameDeps(prev.deps, deps)) {
      const value = factory();
      inst.hooks[idx] = { value, deps };
      return value;
    }
    return prev.value;
  }

  function useCallback<T extends (...args: any[]) => any>(fn: T, deps: any[]): T {
    return hookUseMemo(() => fn, deps);
  }

  function useEffect(fn: () => void | (() => void), deps?: any[]) {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    const prev = inst.hooks[idx];
    if (!prev || !deps || !isSameDeps(prev.deps, deps)) {
      inst.hooks[idx] = { deps };
      inst.effects[idx] = { deps, cleanup: prev?.cleanup, fn };
      pendingEffects.push({ path, idx });
    }
  }

  function useSyncExternalStore<T>(
    subscribe: (onStoreChange: () => void) => () => void,
    getSnapshot: () => T,
  ): T {
    const [, forceUpdate] = useState(0);
    const snap = getSnapshot();
    useEffect(() => subscribe(() => forceUpdate((n) => n + 1)), [subscribe]);
    return snap;
  }

  const Fragment = Symbol.for('react.fragment');

  function createElement(type: any, props: any, ...children: any[]) {
    const flatChildren =
      children.length === 0 ? props?.children : children.length === 1 ? children[0] : children;
    return {
      $$typeof: Symbol.for('react.transitional.element'),
      type,
      key: props?.key ?? null,
      props: { ...(props || {}), children: flatChildren },
    };
  }

  function jsx(type: any, props: any, key?: any) {
    return {
      $$typeof: Symbol.for('react.transitional.element'),
      type,
      key: key ?? null,
      props: props || {},
    };
  }

  const reactMock: Record<string, any> = {
    default: null,
    Fragment,
    createContext,
    useContext,
    useState,
    useRef,
    useMemo: hookUseMemo,
    useCallback,
    useEffect,
    useLayoutEffect: useEffect,
    useSyncExternalStore,
    createElement,
  };
  reactMock.default = reactMock;

  function renderNode(node: any, path: string, nextMounted: Set<string>): any {
    if (node == null || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) {
      return node.map((child, i) => {
        const keyPart =
          child && typeof child === 'object' && child.key != null ? `k:${child.key}` : `i:${i}`;
        return renderNode(child, `${path}/${keyPart}`, nextMounted);
      });
    }
    if (typeof node !== 'object') return null;

    if (node.$$typeof === Symbol.for('react.context.provider')) {
      let stack = ContextStack.get(node.id);
      if (!stack) {
        stack = [];
        ContextStack.set(node.id, stack);
      }
      stack.push(node.value);
      try {
        return renderNode(node.children, `${path}/ctx`, nextMounted);
      } finally {
        stack.pop();
      }
    }

    if (node.type === Fragment) {
      return renderNode(node.props?.children, `${path}/frag`, nextMounted);
    }

    if (typeof node.type === 'function') {
      const compName = node.type.name || 'Fn';
      const compPath = `${path}/${compName}${node.key != null ? `#${node.key}` : ''}`;
      nextMounted.add(compPath);
      const prevPath = currentPath;
      const prevIdx = hookIdx;
      currentPath = compPath;
      hookIdx = 0;
      let out: any;
      try {
        out = node.type(node.props || {});
      } finally {
        currentPath = prevPath;
        hookIdx = prevIdx;
      }
      return {
        kind: 'component',
        name: compName,
        props: node.props,
        child: renderNode(out, compPath, nextMounted),
      };
    }

    const hostName = typeof node.type === 'string' ? node.type : 'Host';
    return {
      kind: 'host',
      type: hostName,
      props: node.props || {},
      children: renderNode(node.props?.children, `${path}/${hostName}`, nextMounted),
    };
  }

  function flushEffects() {
    for (let guard = 0; guard < 15 && pendingEffects.length > 0; guard++) {
      const batch = pendingEffects.splice(0, pendingEffects.length);
      for (const { path, idx } of batch) {
        const inst = instances.get(path);
        const eff = inst?.effects[idx];
        if (!eff) continue;
        if (typeof eff.cleanup === 'function') eff.cleanup();
        const cleanup = eff.fn();
        eff.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
      }
    }
  }

  function unmountMissing(nextMounted: Set<string>) {
    for (const path of Array.from(mountedPaths)) {
      if (!nextMounted.has(path)) {
        const inst = instances.get(path);
        if (inst) {
          for (const eff of inst.effects) {
            if (eff?.cleanup) eff.cleanup();
          }
          instances.delete(path);
        }
        mountedPaths.delete(path);
      }
    }
    for (const p of nextMounted) mountedPaths.add(p);
  }

  function mount(elementFactory: () => any) {
    let rendering = false;
    let rerenderQueued = false;
    const render = () => {
      if (rendering) {
        rerenderQueued = true;
        return;
      }
      rendering = true;
      try {
        do {
          rerenderQueued = false;
          const nextMounted = new Set<string>();
          currentTree = renderNode(elementFactory(), 'root', nextMounted);
          unmountMissing(nextMounted);
          flushEffects();
        } while (rerenderQueued);
      } finally {
        rendering = false;
      }
    };
    rootRenderFn = render;
    render();
    return render;
  }

  function resetTree() {
    for (const inst of instances.values()) {
      for (const eff of inst.effects) {
        if (eff?.cleanup) eff.cleanup();
      }
    }
    instances.clear();
    mountedPaths.clear();
    pendingEffects = [];
    rootRenderFn = null;
    currentTree = null;
  }

  function findAll(
    predicate: (node: any) => boolean,
    node: any = currentTree,
    acc: any[] = [],
  ): any[] {
    if (!node || typeof node !== 'object') return acc;
    if (Array.isArray(node)) {
      for (const item of node) findAll(predicate, item, acc);
      return acc;
    }
    if (predicate(node)) acc.push(node);
    if (node.child) findAll(predicate, node.child, acc);
    if (node.children) findAll(predicate, node.children, acc);
    return acc;
  }

  return {
    reactMock,
    jsxRuntimeMock: { Fragment, jsx, jsxs: jsx, jsxDEV: jsx },
    mount,
    resetTree,
    findAll,
  };
});

vi.mock('expo-localization', () => ({
  getCalendars: () => [{ uses24hourClock: null }],
}));
vi.mock('react', () => harness.reactMock);
vi.mock('../node_modules/react', () => harness.reactMock);
vi.mock('../node_modules/react/index.js', () => harness.reactMock);
vi.mock('react/jsx-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-runtime.js', () => harness.jsxRuntimeMock);
vi.mock('react/jsx-dev-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-dev-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => harness.jsxRuntimeMock);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native/index.js', () => mocks.reactNative);
vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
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
vi.mock('lucide-react-native', () => ({
  CalendarClock: 'CalendarClock',
  ChevronDown: 'ChevronDown',
  Copy: 'Copy',
  Mic: 'Mic',
  MicOff: 'MicOff',
  Play: 'Play',
  Plus: 'Plus',
  Trash2: 'Trash2',
  X: 'X',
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
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('../mobile/src/api/client', () => ({ apiClient: mocks.apiClient }));
vi.mock('../mobile/src/services/calendar', () => ({
  syncTaskToNativeCalendar: vi.fn(async () => {}),
  removeTaskFromNativeCalendar: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    hapticsEnabled: false,
    theme: {
      bg: '#000',
      surface: '#111',
      cardBg: '#111',
      cardBorder: '#333',
      inputBg: '#222',
      inputBorder: '#444',
      inputPlaceholder: '#888',
      textPrimary: '#fff',
      textSecondary: '#ccc',
      textMuted: '#999',
      accent: '#6366f1',
      accentLight: '#312e81',
      danger: '#ef4444',
      success: '#10b981',
    },
  }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showToast: mocks.showToast,
    showError: mocks.showError,
    showSuccess: mocks.showSuccess,
    dismissToast: mocks.dismissToast,
  }),
}));
vi.mock('../mobile/src/context/PushPromptContext', () => ({
  usePushPrompt: () => ({ maybeAskOnReminder: vi.fn(async () => {}) }),
}));
vi.mock('../mobile/src/hooks/useQuickAddPreferences', () => ({
  useQuickAddPreferences: () => false,
}));
vi.mock('../mobile/src/components/MobileModal', () => ({
  MobileModal: ({ visible, children }: any) => (visible ? children : null),
}));
vi.mock('../mobile/src/utils/confirmDiscard', () => ({
  confirmDiscardIfNeeded: vi.fn((_dirty: boolean, onDiscard: () => void) => onDiscard()),
}));

import {
  QueryClient,
  QueryClientProvider,
} from '../node_modules/@tanstack/react-query/build/modern/index.js';
import { TaskModal } from '../mobile/src/components/TaskModal';
import { useTaskMutations } from '../mobile/src/hooks/useTaskMutations';
import { useSubtaskMutations } from '../mobile/src/hooks/useSubtaskMutations';
import { useModalDraftRecovery } from '../mobile/src/hooks/useModalDraftRecovery';
import {
  clearRecoveredDraftsForUser,
  countNonExpiredRecoveredDrafts,
  loadRecoveredDrafts,
  saveRecoveredDraft,
} from '../mobile/src/services/recoveredDraftStorage';
import { confirmSignOutWithDraftWarning } from '../mobile/src/services/signOutConfirmation';
import {
  getCurrentAppAlert,
  resetAppAlertsForTest,
  selectAppAlertButton,
} from '../mobile/src/utils/appAlert';

async function flushAsync(turns = 10) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  }
}

function makeAxiosError(status: number, data: unknown) {
  return {
    isAxiosError: true,
    response: { status, data },
    message: `Request failed with status code ${status}`,
  };
}

describe('Mobile Stage 1c: TaskModal / SubtaskEditModal dirty save, AsyncStorage draft recovery, and conflict UI', () => {
  let queryClient: QueryClient;

  const baseTask: TodoItem = {
    id: 'todo-1',
    listId: 'list-1',
    text: 'Original task',
    completed: false,
    priority: 'low',
    recurrence: 'none',
    durationMinutes: 15,
    reminderSent: false,
    createdAt: 1700000000000,
    version: 1,
  };

  const baseSubtask: TodoItem = {
    id: 'sub-1',
    listId: 'list-1',
    parentId: 'todo-1',
    text: 'Original sub',
    completed: false,
    priority: 'none',
    recurrence: 'none',
    durationMinutes: 10,
    reminderSent: false,
    createdAt: 1700000000001,
    version: 1,
  };

  beforeEach(() => {
    harness.resetTree();
    mocks.asyncStore.clear();
    mocks.toasts.length = 0;
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    queryClient.setQueryData(['todos', 'list-1'], [baseTask, baseSubtask]);
  });

  afterEach(() => {
    harness.resetTree();
  });

  it('TaskModal and SubtaskEditModal close immediately, send only dirty fields + baseFields, and guard openState reset against background updates', async () => {
    let taskModalVisible = true;
    let currentTask = { ...baseTask };
    let savedEditMeta: any = null;

    const rerenderTaskModal = harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(TaskModal, {
          visible: taskModalVisible,
          isEditing: true,
          taskId: currentTask.id,
          initialText: currentTask.text,
          initialPriority: currentTask.priority,
          initialRecurrence: currentTask.recurrence,
          initialDurationMinutes: currentTask.durationMinutes,
          initialReminderAt: currentTask.reminderAt,
          onClose: () => {
            taskModalVisible = false;
          },
          onSave: (_task: any, editMeta: any) => {
            savedEditMeta = editMeta;
          },
        }),
      ),
    );

    const titleDisplay = harness.findAll(
      (n) => n.kind === 'host' && n.props?.testID === 'task-modal-title-display',
    )[0];
    expect(titleDisplay).toBeDefined();
    titleDisplay.props.onPress();
    rerenderTaskModal();

    const textInput = harness.findAll(
      (n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Task description',
    )[0];
    textInput.props.onChangeText('User typed draft');
    rerenderTaskModal();

    // Background cache update changes initialText and initialPriority while sheet is open -> must NOT wipe inputs!
    currentTask = {
      ...currentTask,
      text: 'Server background update',
      priority: 'high',
      version: 2,
    };
    rerenderTaskModal();

    const textInputAfterBg = harness.findAll(
      (n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Task description',
    )[0];
    expect(textInputAfterBg.props.value).toBe('User typed draft');

    const saveBtn = harness.findAll(
      (n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Save task',
    )[0];
    saveBtn.props.onPress();

    // Closed synchronously and sent ONLY dirty field `text` + `baseFields.text`
    expect(taskModalVisible).toBe(false);
    expect(savedEditMeta.dirtyFields).toEqual(['text']);
    expect(savedEditMeta.payload).toEqual({
      text: 'User typed draft',
      baseFields: { text: 'Original task' },
    });

    // Unified TaskModal (subtask mode): synchronous close + dirty fields + baseFields
    harness.resetTree();
    let subVisible = true;
    let subMeta: any = null;
    const rerenderSub = harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(TaskModal, {
          visible: subVisible,
          isEditing: true,
          isSubtask: true,
          taskId: baseSubtask.id,
          initialText: baseSubtask.text,
          initialDurationMinutes: baseSubtask.durationMinutes,
          onClose: () => {
            subVisible = false;
          },
          onSave: (_payload: any, editMeta: any) => {
            subMeta = editMeta;
          },
        }),
      ),
    );

    const subDur = harness.findAll(
      (n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Estimated duration in minutes',
    )[0];
    subDur.props.onChangeText('25');
    rerenderSub();

    const subSave = harness.findAll(
      (n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Save subtask',
    )[0];
    subSave.props.onPress();
    expect(subVisible).toBe(false);
    expect(subMeta.dirtyFields).toEqual(['durationMinutes']);
    expect(subMeta.payload).toEqual({
      durationMinutes: 25,
      baseFields: { durationMinutes: 10 },
    });
  });

  it('handles 409 conflict: patches serverTodo, persists AsyncStorage draft across restart, gates Save on Keep mine / Use latest, and handles second conflict & success', async () => {
    let editingTask: TodoItem | null = baseTask;
    let recoveryApi!: ReturnType<typeof useModalDraftRecovery>;
    let mutationsApi!: ReturnType<typeof useTaskMutations>;

    function MobileShell() {
      const rawTodos = queryClient.getQueryData<TodoItem[]>(['todos', 'list-1']);
      recoveryApi = useModalDraftRecovery({
        listId: 'list-1',
        userId: 'user-1',
        rawTodos,
        onReopenTask: (task) => {
          editingTask = task;
        },
        onReopenSubtask: () => {},
      });
      mutationsApi = useTaskMutations('list-1', {
        onModalSaveSuccess: recoveryApi.handleModalSaveSuccess,
        onModalSaveError: recoveryApi.handleModalSaveError,
      });

      return harness.reactMock.createElement(TaskModal, {
        visible: !!editingTask,
        isEditing: true,
        taskId: editingTask?.id,
        initialText: editingTask?.text,
        initialPriority: editingTask?.priority,
        initialRecurrence: editingTask?.recurrence,
        initialDurationMinutes: editingTask?.durationMinutes,
        initialReminderAt: editingTask?.reminderAt,
        recoveredDraft: recoveryApi.recoveredDraft,
        onDiscardDraft: recoveryApi.clearDraft,
        onClose: () => {
          editingTask = null;
        },
        onSave: (updated: any, editMeta: any) => {
          if (!editingTask || !editMeta) return;
          mutationsApi.updateMutation.mutate({
            id: editingTask.id,
            payload: editMeta.payload,
            modalDraft: {
              kind: 'task',
              todoId: editingTask.id,
              listId: 'list-1',
              dirtyFields: editMeta.dirtyFields,
              draftValues: editMeta.draftValues,
              baseFields: editMeta.baseFields,
              fromDraftSavedAt: editMeta.fromDraftSavedAt,
            },
          });
        },
      });
    }

    const rerender = harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(MobileShell, null),
      ),
    );

    // Edit text and priority
    harness
      .findAll((n) => n.kind === 'host' && n.props?.testID === 'task-modal-title-display')[0]
      .props.onPress();
    rerender();
    harness
      .findAll((n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Task description')[0]
      .props.onChangeText('Mobile draft title');
    harness
      .findAll((n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Priority high')[0]
      .props.onPress();
    rerender();

    // Server returns 409 on text and priority
    const serverV2: TodoItem = {
      ...baseTask,
      text: 'Server v2 title',
      priority: 'medium',
      version: 2,
    };
    mocks.apiClient.put.mockRejectedValueOnce(
      makeAxiosError(409, {
        error: 'Task was updated on another device',
        code: 'version_conflict',
        todo: serverV2,
        conflictingFields: ['text', 'priority'],
      }),
    );

    harness
      .findAll((n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Save task')[0]
      .props.onPress();
    expect(editingTask).toBeNull();
    await flushAsync();
    rerender();

    // serverTodo patched into ["todos", "list-1"]
    const cached = queryClient.getQueryData<TodoItem[]>(['todos', 'list-1'])!;
    expect(cached.find((t) => t.id === 'todo-1')?.text).toBe('Server v2 title');
    expect(cached.find((t) => t.id === 'todo-1')?.priority).toBe('medium');

    // Persistent toast shown with "Changed on another device" + "Reopen"
    expect(mocks.toasts).toHaveLength(1);
    expect(mocks.toasts[0].message).toBe(CHANGED_ON_ANOTHER_DEVICE_TOAST);
    expect(mocks.toasts[0].options?.durationMs).toBeNull();
    expect(mocks.toasts[0].options?.actions?.map((a) => a.label)).toContain('Reopen');

    // Draft saved in AsyncStorage under user-1's key
    expect(mocks.asyncStore.has(USER1_DRAFT_KEY)).toBe(true);

    // Simulate app restart: reset React tree while keeping AsyncStorage & patched cache
    harness.resetTree();
    mocks.toasts.length = 0;
    const rerenderRestart = harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(MobileShell, null),
      ),
    );
    await flushAsync();
    rerenderRestart();

    // Restarted app shows toast again with Reopen!
    expect(mocks.toasts).toHaveLength(1);
    expect(mocks.toasts[0].message).toBe(CHANGED_ON_ANOTHER_DEVICE_TOAST);

    // Tap Reopen
    mocks.toasts[0].options!.actions!.find((a) => a.label === 'Reopen')!.onPress();
    rerenderRestart();
    expect(editingTask).not.toBeNull();

    // Save is disabled until both conflicts have a choice
    const saveDisabledInitial = harness.findAll(
      (n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Save task',
    )[0];
    expect(saveDisabledInitial.props.disabled).toBe(true);

    // Choose "Keep mine" for text, "Use latest" for priority — verify visible accessible labels
    const keepTextBtn = harness.findAll(
      (n) => n.kind === 'host' && n.props?.testID === 'conflict-keep-mine-text',
    )[0];
    expect(keepTextBtn.props.accessibilityLabel).toBe(`${KEEP_MINE_LABEL} for Description`);
    const latestPriorityBtn = harness.findAll(
      (n) => n.kind === 'host' && n.props?.testID === 'conflict-use-latest-priority',
    )[0];
    expect(latestPriorityBtn.props.accessibilityLabel).toBe(`${USE_LATEST_LABEL} for Priority`);

    keepTextBtn.props.onPress();
    rerenderRestart();
    expect(
      harness.findAll((n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Save task')[0]
        .props.disabled,
    ).toBe(true);

    latestPriorityBtn.props.onPress();
    rerenderRestart();
    expect(
      harness.findAll((n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Save task')[0]
        .props.disabled,
    ).toBe(false);

    // Second resave hits another conflict -> shows toast with Reopen again!
    const serverV3: TodoItem = { ...serverV2, text: 'Server v3 title', version: 3 };
    mocks.apiClient.put.mockRejectedValueOnce(
      makeAxiosError(409, {
        error: 'Task was updated on another device',
        code: 'version_conflict',
        todo: serverV3,
        conflictingFields: ['text'],
      }),
    );
    harness
      .findAll((n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Save task')[0]
      .props.onPress();
    await flushAsync();
    rerenderRestart();

    expect(mocks.apiClient.put).toHaveBeenLastCalledWith('/api/v1/todos/todo-1', {
      text: 'Mobile draft title',
      baseFields: { text: 'Server v2 title' },
    });
    expect(mocks.toasts).toHaveLength(2);
    expect(mocks.toasts[1].message).toBe(CHANGED_ON_ANOTHER_DEVICE_TOAST);

    // Reopen, Keep mine, and succeed -> clears AsyncStorage draft!
    mocks.toasts[1].options!.actions!.find((a) => a.label === 'Reopen')!.onPress();
    rerenderRestart();
    harness
      .findAll((n) => n.kind === 'host' && n.props?.testID === 'conflict-keep-mine-text')[0]
      .props.onPress();
    rerenderRestart();
    mocks.apiClient.put.mockResolvedValueOnce({
      data: { todo: { ...serverV3, text: 'Mobile draft title', version: 4 } },
    });
    harness
      .findAll((n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Save task')[0]
      .props.onPress();
    await flushAsync();

    expect(mocks.asyncStore.has(USER1_DRAFT_KEY)).toBe(false);
  });

  it('handles non-conflict failure, toast dismissal, 404, subtask recovery, and keeps non-modal priority change rollback unchanged', async () => {
    let recoveryApi!: ReturnType<typeof useModalDraftRecovery>;
    let mutationsApi!: ReturnType<typeof useTaskMutations>;
    let subMutationsApi!: ReturnType<typeof useSubtaskMutations>;

    function HooksProbe() {
      const rawTodos = queryClient.getQueryData<TodoItem[]>(['todos', 'list-1']);
      recoveryApi = useModalDraftRecovery({
        listId: 'list-1',
        userId: 'user-1',
        rawTodos,
        onReopenTask: () => {},
        onReopenSubtask: () => {},
      });
      mutationsApi = useTaskMutations('list-1', {
        onModalSaveSuccess: recoveryApi.handleModalSaveSuccess,
        onModalSaveError: recoveryApi.handleModalSaveError,
      });
      subMutationsApi = useSubtaskMutations(baseTask, {
        onModalSaveSuccess: recoveryApi.handleModalSaveSuccess,
        onModalSaveError: recoveryApi.handleModalSaveError,
      });
      return null;
    }

    harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(HooksProbe, null),
      ),
    );

    // 1. Generic 500 on modal save -> "Couldn't save your changes" with Reopen, saved in AsyncStorage
    mocks.apiClient.put.mockRejectedValueOnce(makeAxiosError(500, { error: 'Server error' }));
    mutationsApi.updateMutation.mutate({
      id: 'todo-1',
      payload: { text: 'Draft 500', baseFields: { text: 'Original task' } },
      modalDraft: {
        kind: 'task',
        todoId: 'todo-1',
        listId: 'list-1',
        dirtyFields: ['text'],
        draftValues: { text: 'Draft 500' },
        baseFields: { text: 'Original task' },
      },
    });
    await flushAsync();

    expect(mocks.toasts[0].message).toBe(SAVE_FAILED_TOAST);
    expect(mocks.toasts[0].options?.durationMs).toBeNull();
    expect(mocks.asyncStore.has(USER1_DRAFT_KEY)).toBe(true);

    // Dismissing the toast clears AsyncStorage
    mocks.toasts[0].options!.actions!.find((a) => a.label === 'Dismiss')!.onPress();
    await flushAsync();
    expect(mocks.asyncStore.has(USER1_DRAFT_KEY)).toBe(false);

    // 2. Subtask 404 -> "This task was deleted" with NO Reopen and drops draft
    mocks.apiClient.put.mockRejectedValueOnce(
      makeAxiosError(404, { error: 'Todo not found', code: 'not_found' }),
    );
    subMutationsApi.updateSubtaskMutation.mutate({
      id: 'sub-1',
      text: 'Edited deleted subtask',
      baseFields: { text: 'Original sub' },
      modalDraft: {
        kind: 'subtask',
        todoId: 'sub-1',
        listId: 'list-1',
        dirtyFields: ['text'],
        draftValues: { text: 'Edited deleted subtask' },
        baseFields: { text: 'Original sub' },
      },
    });
    await flushAsync();

    expect(mocks.toasts[1].message).toBe(TASK_DELETED_TOAST);
    expect(mocks.toasts[1].options?.actions).toBeUndefined();
    expect(mocks.asyncStore.has(USER1_DRAFT_KEY)).toBe(false);

    // 3. Non-modal priority update keeps existing rollback error toast (no Reopen)
    mocks.apiClient.put.mockRejectedValueOnce(makeAxiosError(500, { error: 'Boom' }));
    mutationsApi.updateMutation.mutate({
      id: 'todo-1',
      payload: { priority: 'high' },
    });
    await flushAsync();
    expect(mocks.toasts[2].message).toContain("Couldn't save, change undone");
    expect(mocks.toasts[2].options?.actions).toBeUndefined();
  });

  it('keeps multiple failing drafts isolated, preserves non-conflict baseFields on Reopen, uses readable conflict labels, and isolates/purges drafts per account', async () => {
    const secondTask: TodoItem = {
      ...baseTask,
      id: 'todo-2',
      text: 'Second task',
      version: 1,
    };
    queryClient.setQueryData<TodoItem[]>(['todos', 'list-1'], [baseTask, secondTask, baseSubtask]);

    let currentUserId: string | undefined = 'user-1';
    let editingTask: TodoItem | null = null;
    let recoveryApi!: ReturnType<typeof useModalDraftRecovery>;
    let mutationsApi!: ReturnType<typeof useTaskMutations>;

    function MultiAccountShell() {
      const rawTodos = queryClient.getQueryData<TodoItem[]>(['todos', 'list-1']);
      recoveryApi = useModalDraftRecovery({
        listId: 'list-1',
        userId: currentUserId,
        rawTodos,
        onReopenTask: (task) => {
          editingTask = task;
        },
        onReopenSubtask: () => {},
      });
      mutationsApi = useTaskMutations('list-1', {
        onModalSaveSuccess: recoveryApi.handleModalSaveSuccess,
        onModalSaveError: recoveryApi.handleModalSaveError,
      });

      return harness.reactMock.createElement(TaskModal, {
        visible: !!editingTask,
        isEditing: true,
        taskId: editingTask?.id,
        initialText: editingTask?.text,
        initialPriority: editingTask?.priority,
        initialRecurrence: editingTask?.recurrence,
        initialDurationMinutes: editingTask?.durationMinutes,
        initialReminderAt: editingTask?.reminderAt,
        recoveredDraft: editingTask ? (recoveryApi.recoveredDrafts[editingTask.id] ?? null) : null,
        onDiscardDraft: () => editingTask && recoveryApi.clearDraft(editingTask.id),
        onClose: () => {
          editingTask = null;
        },
        onSave: (_updated: any, editMeta: any) => {
          if (!editingTask || !editMeta) return;
          mutationsApi.updateMutation.mutate({
            id: editingTask.id,
            payload: editMeta.payload,
            modalDraft: {
              kind: 'task',
              todoId: editingTask.id,
              listId: 'list-1',
              dirtyFields: editMeta.dirtyFields,
              draftValues: editMeta.draftValues,
              baseFields: editMeta.baseFields,
              fromDraftSavedAt: editMeta.fromDraftSavedAt,
            },
          });
        },
      });
    }

    const rerender = harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(MultiAccountShell, null),
      ),
    );
    await flushAsync();

    // 1. Two tasks fail independently -> both drafts stored; 404 on todo-2 leaves todo-1 intact!
    mocks.apiClient.put.mockRejectedValueOnce(new Error('Network offline'));
    mutationsApi.updateMutation.mutate({
      id: 'todo-1',
      payload: { text: 'Draft one offline', baseFields: { text: 'Original task' } },
      modalDraft: {
        kind: 'task',
        todoId: 'todo-1',
        listId: 'list-1',
        dirtyFields: ['text'],
        draftValues: { text: 'Draft one offline' },
        baseFields: { text: 'Original task' },
      },
    });
    await flushAsync();

    mocks.apiClient.put.mockRejectedValueOnce(makeAxiosError(500, { error: '500' }));
    mutationsApi.updateMutation.mutate({
      id: 'todo-2',
      payload: { text: 'Draft two 500', baseFields: { text: 'Second task' } },
      modalDraft: {
        kind: 'task',
        todoId: 'todo-2',
        listId: 'list-1',
        dirtyFields: ['text'],
        draftValues: { text: 'Draft two 500' },
        baseFields: { text: 'Second task' },
      },
    });
    await flushAsync();
    rerender();

    expect(recoveryApi.recoveredDrafts['todo-1']?.draftValues.text).toBe('Draft one offline');
    expect(recoveryApi.recoveredDrafts['todo-2']?.draftValues.text).toBe('Draft two 500');

    // 404 on todo-2 only clears todo-2!
    mocks.apiClient.put.mockRejectedValueOnce(
      makeAxiosError(404, { error: 'Gone', code: 'not_found' }),
    );
    mutationsApi.updateMutation.mutate({
      id: 'todo-2',
      payload: { text: 'Draft two retry', baseFields: { text: 'Second task' } },
      modalDraft: {
        kind: 'task',
        todoId: 'todo-2',
        listId: 'list-1',
        dirtyFields: ['text'],
        draftValues: { text: 'Draft two retry' },
        baseFields: { text: 'Second task' },
      },
    });
    await flushAsync();
    rerender();
    expect(recoveryApi.recoveredDrafts['todo-2']).toBeUndefined();
    expect(recoveryApi.recoveredDrafts['todo-1']?.draftValues.text).toBe('Draft one offline');

    // 2. Non-conflict Reopen after a remote change preserves original baseFields ("Original task")
    queryClient.setQueryData<TodoItem[]>(
      ['todos', 'list-1'],
      [{ ...baseTask, text: 'Remote update in between', version: 2 }, secondTask, baseSubtask],
    );
    editingTask = queryClient.getQueryData<TodoItem[]>(['todos', 'list-1'])![0];
    rerender();

    mocks.apiClient.put.mockResolvedValueOnce({
      data: { todo: { ...baseTask, text: 'Draft one offline', version: 3 } },
    });
    harness
      .findAll((n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Save task')[0]
      .props.onPress();
    await flushAsync();

    expect(mocks.apiClient.put).toHaveBeenLastCalledWith('/api/v1/todos/todo-1', {
      text: 'Draft one offline',
      baseFields: { text: 'Original task' },
    });

    // Unified TaskModal (subtask mode) non-conflict Reopen also preserves original baseFields after remote change
    let subMeta: any = null;
    harness.resetTree();
    harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(TaskModal, {
          visible: true,
          isEditing: true,
          isSubtask: true,
          taskId: 'sub-1',
          initialText: 'Remote sub title',
          initialDurationMinutes: 10,
          recoveredDraft: {
            version: 1,
            kind: 'subtaskModal',
            todoId: 'sub-1',
            listId: 'list-1',
            dirtyFields: ['text'],
            draftValues: { text: 'My sub draft' },
            baseFields: { text: 'Original sub' },
            isConflict: false,
            conflictingFields: [],
            savedAt: Date.now(),
          },
          onClose: () => {},
          onSave: (_p: any, meta: any) => {
            subMeta = meta;
          },
        }),
      ),
    );
    harness
      .findAll((n) => n.kind === 'host' && n.props?.accessibilityLabel === 'Save subtask')[0]
      .props.onPress();
    expect(subMeta?.payload).toEqual({
      text: 'My sub draft',
      baseFields: { text: 'Original sub' },
    });

    // 3. Readable accessibility labels for reminderAt ("Reminder") and durationMinutes ("Duration")
    const conflictDraft: RecoveredTaskDraft = {
      version: 1,
      kind: 'modal',
      todoId: 'todo-1',
      listId: 'list-1',
      dirtyFields: ['reminderAt', 'durationMinutes'],
      draftValues: { reminderAt: 1800000000000, durationMinutes: 45 },
      baseFields: { reminderAt: null, durationMinutes: 15 },
      isConflict: true,
      conflictingFields: ['reminderAt', 'durationMinutes'],
      savedAt: Date.now(),
    };
    const conflictTree = harness.reactMock.createElement(
      QueryClientProvider,
      { client: queryClient },
      harness.reactMock.createElement(TaskModal, {
        visible: true,
        isEditing: true,
        taskId: 'todo-1',
        initialText: 'Remote update',
        initialPriority: 'none',
        initialRecurrence: 'none',
        initialDurationMinutes: 30,
        initialReminderAt: 1900000000000,
        recoveredDraft: conflictDraft,
        onClose: () => {},
        onSave: () => {},
      }),
    );
    harness.resetTree();
    harness.mount(() => conflictTree);
    const keepRemBtn = harness.findAll(
      (n) => n.kind === 'host' && n.props?.testID === 'conflict-keep-mine-reminderAt',
    )[0];
    const latestDurBtn = harness.findAll(
      (n) => n.kind === 'host' && n.props?.testID === 'conflict-use-latest-durationMinutes',
    )[0];
    expect(keepRemBtn.props.accessibilityLabel).toBe(`${KEEP_MINE_LABEL} for Reminder`);
    expect(latestDurBtn.props.accessibilityLabel).toBe(`${USE_LATEST_LABEL} for Duration`);

    // 4. Account switch isolates AsyncStorage drafts, expired drafts prune via savedAt, and sign-out purges user drafts
    const liveNow = Date.now();
    mocks.asyncStore.set(
      USER1_DRAFT_KEY,
      JSON.stringify({
        version: 1,
        drafts: {
          'todo-exp': {
            version: 1,
            kind: 'modal',
            todoId: 'todo-exp',
            listId: 'list-1',
            userId: 'user-1',
            dirtyFields: ['text'],
            draftValues: { text: 'Expired' },
            baseFields: { text: 'Old' },
            isConflict: false,
            conflictingFields: [],
            savedAt: liveNow - RECOVERED_DRAFT_TTL_MS - 10_000,
          },
          'todo-1': {
            version: 1,
            kind: 'modal',
            todoId: 'todo-1',
            listId: 'list-1',
            userId: 'user-1',
            dirtyFields: ['text'],
            draftValues: { text: 'U1 saved' },
            baseFields: { text: 'Base' },
            isConflict: false,
            conflictingFields: [],
            savedAt: liveNow,
          },
        },
      }),
    );
    mocks.asyncStore.set(
      USER2_DRAFT_KEY,
      JSON.stringify({
        version: 1,
        drafts: {
          'todo-2': {
            version: 1,
            kind: 'modal',
            todoId: 'todo-2',
            listId: 'list-1',
            userId: 'user-2',
            dirtyFields: ['text'],
            draftValues: { text: 'U2 saved' },
            baseFields: { text: 'Base 2' },
            isConflict: false,
            conflictingFields: [],
            savedAt: liveNow,
          },
        },
      }),
    );

    harness.resetTree();
    editingTask = null;
    currentUserId = 'user-2';
    const rerenderSwitched = harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(MultiAccountShell, null),
      ),
    );
    await flushAsync();
    rerenderSwitched();
    expect(recoveryApi.recoveredDrafts['todo-1']).toBeUndefined();
    expect(recoveryApi.recoveredDrafts['todo-2']?.draftValues.text).toBe('U2 saved');

    // Sign out of user-2 clears user-2 key cleanly while keeping user-1 until user-1 signs out (or logoutAll)
    await clearRecoveredDraftsForUser('user-2');
    expect(mocks.asyncStore.has(USER2_DRAFT_KEY)).toBe(false);
    expect(mocks.asyncStore.has(USER1_DRAFT_KEY)).toBe(true);

    // Switching to user-1 prunes expired entry automatically
    currentUserId = 'user-1';
    rerenderSwitched();
    await flushAsync();
    rerenderSwitched();
    expect(recoveryApi.recoveredDrafts['todo-exp']).toBeUndefined();
    expect(recoveryApi.recoveredDrafts['todo-1']?.draftValues.text).toBe('U1 saved');

    // Logout all clears remaining user-1 drafts
    await clearRecoveredDraftsForUser();
    expect(mocks.asyncStore.has(USER1_DRAFT_KEY)).toBe(false);
  });

  it('serializes concurrent recoveredDraftStorage writes per scope and keeps older failing field drafts on out-of-order same-task saves', async () => {
    // 1. Concurrent saveRecoveredDraft calls in the same scope must not overwrite each other
    const originalGetItemImpl = mocks.asyncStorage.default.getItem.getMockImplementation();
    mocks.asyncStorage.default.getItem.mockImplementation(async (key: string) => {
      await new Promise((r) => setTimeout(r, 5));
      return mocks.asyncStore.get(key) ?? null;
    });

    const now = Date.now();
    await Promise.all([
      saveRecoveredDraft({
        version: 1,
        kind: 'modal',
        todoId: 'todo-a',
        listId: 'list-1',
        userId: 'user-1',
        dirtyFields: ['text'],
        draftValues: { text: 'Draft A' },
        baseFields: { text: 'Base A' },
        isConflict: false,
        conflictingFields: [],
        savedAt: now,
      }),
      saveRecoveredDraft({
        version: 1,
        kind: 'modal',
        todoId: 'todo-b',
        listId: 'list-1',
        userId: 'user-1',
        dirtyFields: ['priority'],
        draftValues: { priority: 'high' },
        baseFields: { priority: 'none' },
        isConflict: false,
        conflictingFields: [],
        savedAt: now + 1,
      }),
    ]);

    mocks.asyncStorage.default.getItem.mockImplementation(
      originalGetItemImpl ?? (async (key: string) => mocks.asyncStore.get(key) ?? null),
    );
    const loadedConcurrent = await loadRecoveredDrafts('user-1', now + 2);
    expect(Object.keys(loadedConcurrent).sort()).toEqual(['todo-a', 'todo-b']);
    await clearRecoveredDraftsForUser('user-1');

    // 2. Overlapping same-task saves in useTaskMutations + useModalDraftRecovery:
    //    Save #1 edits text ("Draft text"), Save #2 edits priority ("high").
    //    Save #2 resolves first; Save #1 fails afterward -> text draft is kept without rolling back priority!
    const task: TodoItem = {
      ...baseTask,
      id: 'todo-overlap',
      text: 'Original',
      priority: 'none',
      version: 1,
    };
    queryClient.setQueryData<TodoItem[]>(['todos', 'list-1'], [task]);

    let recoveryApi!: ReturnType<typeof useModalDraftRecovery>;
    let mutationsApi!: ReturnType<typeof useTaskMutations>;

    function OverlapShell() {
      const rawTodos = queryClient.getQueryData<TodoItem[]>(['todos', 'list-1']);
      recoveryApi = useModalDraftRecovery({
        listId: 'list-1',
        userId: 'user-1',
        rawTodos,
        onReopenTask: () => {},
        onReopenSubtask: () => {},
      });
      mutationsApi = useTaskMutations('list-1', {
        onModalSaveSuccess: recoveryApi.handleModalSaveSuccess,
        onModalSaveError: recoveryApi.handleModalSaveError,
      });
      return null;
    }

    const rerender = harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(OverlapShell, null),
      ),
    );
    await flushAsync();

    let rejectFirst!: (err: unknown) => void;
    let resolveSecond!: (res: any) => void;
    mocks.apiClient.put
      .mockImplementationOnce(
        () =>
          new Promise((_res, rej) => {
            rejectFirst = rej;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            resolveSecond = res;
          }),
      );

    mutationsApi.updateMutation.mutate({
      id: 'todo-overlap',
      payload: { text: 'Draft text', baseFields: { text: 'Original' } },
      modalDraft: {
        kind: 'task',
        todoId: 'todo-overlap',
        listId: 'list-1',
        dirtyFields: ['text'],
        draftValues: { text: 'Draft text' },
        baseFields: { text: 'Original' },
      },
    });
    mutationsApi.updateMutation.mutate({
      id: 'todo-overlap',
      payload: { priority: 'high', baseFields: { priority: 'none' } },
      modalDraft: {
        kind: 'task',
        todoId: 'todo-overlap',
        listId: 'list-1',
        dirtyFields: ['priority'],
        draftValues: { priority: 'high' },
        baseFields: { priority: 'none' },
      },
    });
    await flushAsync();

    // Resolve #2 (newer seq) first
    resolveSecond({
      data: {
        todo: { ...task, text: 'Original', priority: 'high', version: 2 },
      },
    });
    await flushAsync();

    // Reject #1 (older seq) afterward
    rejectFirst(makeAxiosError(500, { error: 'Save 1 failed' }));
    await flushAsync();
    rerender();

    expect(recoveryApi.recoveredDrafts['todo-overlap']?.dirtyFields).toEqual(['text']);
    expect(recoveryApi.recoveredDrafts['todo-overlap']?.draftValues.text).toBe('Draft text');
    // Newer save's priority cache update must NOT be rolled back by the older save failing
    const cachedTodos = queryClient.getQueryData<TodoItem[]>(['todos', 'list-1']) ?? [];
    expect(cachedTodos.find((t) => t.id === 'todo-overlap')?.priority).toBe('high');
    expect(mocks.toasts.some((t) => t.message === SAVE_FAILED_TOAST)).toBe(true);
  });

  it('queues Mobile recovery toasts FIFO, promotes next on Reopen without replacing TASK_DELETED_TOAST, and warns on sign-out only for non-expired drafts', async () => {
    const task1: TodoItem = { ...baseTask, id: 'todo-q1', text: 'One' };
    const task2: TodoItem = { ...baseTask, id: 'todo-q2', text: 'Two' };
    const task3: TodoItem = { ...baseTask, id: 'todo-q3', text: 'Three' };
    queryClient.setQueryData<TodoItem[]>(['todos', 'list-1'], [task1, task2, task3]);

    let recoveryApi!: ReturnType<typeof useModalDraftRecovery>;
    let mutationsApi!: ReturnType<typeof useTaskMutations>;
    const reopenedIds: string[] = [];

    function MobileQueueShell() {
      const rawTodos = queryClient.getQueryData<TodoItem[]>(['todos', 'list-1']);
      recoveryApi = useModalDraftRecovery({
        listId: 'list-1',
        userId: 'user-1',
        rawTodos,
        onReopenTask: (task) => {
          reopenedIds.push(task.id);
        },
        onReopenSubtask: () => {},
      });
      mutationsApi = useTaskMutations('list-1', {
        onModalSaveSuccess: recoveryApi.handleModalSaveSuccess,
        onModalSaveError: recoveryApi.handleModalSaveError,
      });
      return null;
    }

    const rerender = harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(MobileQueueShell, null),
      ),
    );
    await flushAsync();

    // Queue 3 failing tasks -> only the first toast shows immediately; others queue FIFO
    for (const t of [task1, task2, task3]) {
      mocks.apiClient.put.mockRejectedValueOnce(makeAxiosError(500, { error: '500' }));
      mutationsApi.updateMutation.mutate({
        id: t.id,
        payload: { text: `Draft ${t.id}`, baseFields: { text: t.text } },
        modalDraft: {
          kind: 'task',
          todoId: t.id,
          listId: 'list-1',
          dirtyFields: ['text'],
          draftValues: { text: `Draft ${t.id}` },
          baseFields: { text: t.text },
        },
      });
      await flushAsync();
    }
    rerender();

    expect(mocks.toasts).toHaveLength(1);
    expect(mocks.toasts[0].message).toBe(SAVE_FAILED_TOAST);

    // Tapping Reopen on task1 opens task1 and holds task2 until the reopened modal closes
    mocks.toasts[0].options!.actions!.find((a) => a.label === 'Reopen')!.onPress();
    rerender();
    expect(reopenedIds).toEqual(['todo-q1']);
    expect(mocks.toasts).toHaveLength(1);

    // Closing the reopened modal promotes task2's queued toast
    recoveryApi.notifyReopenedModalClosed('todo-q1');
    rerender();
    expect(mocks.toasts).toHaveLength(2);
    expect(mocks.toasts[1].message).toBe(SAVE_FAILED_TOAST);

    // If task2 was deleted before Reopen is tapped -> shows TASK_DELETED_TOAST and waits for it to close before promoting task3!
    queryClient.setQueryData<TodoItem[]>(['todos', 'list-1'], [task1, task3]);
    rerender();
    mocks.toasts[1].options!.actions!.find((a) => a.label === 'Reopen')!.onPress();
    rerender();
    expect(mocks.toasts).toHaveLength(3);
    expect(mocks.toasts[2].message).toBe(TASK_DELETED_TOAST);
    expect(recoveryApi.recoveredDrafts['todo-q2']).toBeUndefined();

    // Once TASK_DELETED_TOAST actually closes, task3 promotes via onClose callback
    expect(typeof mocks.toasts[2].options?.onClose).toBe('function');
    mocks.toasts[2].options!.onClose!();
    rerender();
    expect(mocks.toasts).toHaveLength(4);
    expect(mocks.toasts[3].message).toBe(SAVE_FAILED_TOAST);

    // Mobile sign-out draft warning:
    const now = Date.now();
    await saveRecoveredDraft({
      version: 1,
      kind: 'modal',
      todoId: 'todo-u2',
      listId: 'list-1',
      userId: 'user-2',
      dirtyFields: ['text'],
      draftValues: { text: 'U2 draft' },
      baseFields: { text: 'Base' },
      isConflict: false,
      conflictingFields: [],
      savedAt: now,
    });
    expect(await countNonExpiredRecoveredDrafts({ userId: 'user-1', now })).toBe(2);
    expect(await countNonExpiredRecoveredDrafts({ all: true, now })).toBe(3);

    resetAppAlertsForTest();
    const onConfirm = vi.fn(async () => {
      await clearRecoveredDraftsForUser('user-1');
    });
    const onNoDrafts = vi.fn();
    await confirmSignOutWithDraftWarning({
      userId: 'user-1',
      onConfirm,
      onNoDrafts,
    });

    expect(onNoDrafts).not.toHaveBeenCalled();
    const alert = getCurrentAppAlert();
    expect(alert).not.toBeNull();
    expect(alert?.title).toBe(SIGN_OUT_UNSAVED_TITLE);
    expect(alert?.message).toBe(formatSignOutDraftWarning(2));
    expect(alert?.buttons.map((b) => b.text)).toEqual([
      SIGN_OUT_CANCEL_LABEL,
      SIGN_OUT_CONFIRM_LABEL,
    ]);

    // Cancel keeps user signed in and drafts intact
    expect(onConfirm).not.toHaveBeenCalled();
    expect(mocks.asyncStore.has(USER1_DRAFT_KEY)).toBe(true);

    // Confirm runs logout cleanup (clearing user-1 while leaving user-2 intact)
    selectAppAlertButton(alert!.buttons.find((b) => b.text === SIGN_OUT_CONFIRM_LABEL)!);
    await flushAsync();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(mocks.asyncStore.has(USER1_DRAFT_KEY)).toBe(false);
    expect(mocks.asyncStore.has(USER2_DRAFT_KEY)).toBe(true);

    // Once user-1 has 0 drafts, sign-out proceeds with normal flow (onNoDrafts)
    resetAppAlertsForTest();
    await confirmSignOutWithDraftWarning({
      userId: 'user-1',
      onConfirm,
      onNoDrafts,
    });
    expect(onNoDrafts).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();

    // Expired drafts do not trigger the unsaved-edits warning
    await clearRecoveredDraftsForUser();
    await saveRecoveredDraft({
      version: 1,
      kind: 'modal',
      todoId: 'todo-exp',
      listId: 'list-1',
      userId: 'user-2',
      dirtyFields: ['text'],
      draftValues: { text: 'Expired' },
      baseFields: { text: 'Base' },
      isConflict: false,
      conflictingFields: [],
      savedAt: now - RECOVERED_DRAFT_TTL_MS - 10_000,
    });
    const onNoDraftsAll = vi.fn();
    await confirmSignOutWithDraftWarning({
      all: true,
      onConfirm,
      onNoDrafts: onNoDraftsAll,
    });
    expect(onNoDraftsAll).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();
  });

  it('queues newly failed saves behind an active reopen hold and promotes queued toasts when a recovered-draft save settles while the modal is open', async () => {
    const task1: TodoItem = { ...baseTask, id: 'todo-h1', text: 'One' };
    const task2: TodoItem = { ...baseTask, id: 'todo-h2', text: 'Two' };
    queryClient.setQueryData<TodoItem[]>(['todos', 'list-1'], [task1, task2]);

    let recoveryApi!: ReturnType<typeof useModalDraftRecovery>;
    let mutationsApi!: ReturnType<typeof useTaskMutations>;

    function HoldQueueShell() {
      const rawTodos = queryClient.getQueryData<TodoItem[]>(['todos', 'list-1']);
      recoveryApi = useModalDraftRecovery({
        listId: 'list-1',
        userId: 'user-1',
        rawTodos,
        onReopenTask: () => {},
        onReopenSubtask: () => {},
      });
      mutationsApi = useTaskMutations('list-1', {
        onModalSaveSuccess: recoveryApi.handleModalSaveSuccess,
        onModalSaveError: recoveryApi.handleModalSaveError,
      });
      return null;
    }

    const rerender = harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(HoldQueueShell, null),
      ),
    );
    await flushAsync();

    // Fail task1 and tap Reopen -> active hold on todo-h1
    mocks.apiClient.put.mockRejectedValueOnce(makeAxiosError(500, { error: '500' }));
    mutationsApi.updateMutation.mutate({
      id: task1.id,
      payload: { text: 'Draft 1', baseFields: { text: task1.text } },
      modalDraft: {
        kind: 'task',
        todoId: task1.id,
        listId: 'list-1',
        dirtyFields: ['text'],
        draftValues: { text: 'Draft 1' },
        baseFields: { text: task1.text },
      },
    });
    await flushAsync();
    rerender();
    const initialToastCount = mocks.toasts.length;
    const savedAt1 = recoveryApi.recoveredDrafts[task1.id].savedAt;
    mocks.toasts[initialToastCount - 1]
      .options!.actions!.find((a) => a.label === 'Reopen')!
      .onPress();
    rerender();

    // Newly failed save for task2 while task1 modal is still open -> must queue instead of showing over modal!
    mocks.apiClient.put.mockRejectedValueOnce(makeAxiosError(500, { error: '500' }));
    mutationsApi.updateMutation.mutate({
      id: task2.id,
      payload: { text: 'Draft 2', baseFields: { text: task2.text } },
      modalDraft: {
        kind: 'task',
        todoId: task2.id,
        listId: 'list-1',
        dirtyFields: ['text'],
        draftValues: { text: 'Draft 2' },
        baseFields: { text: task2.text },
      },
    });
    await flushAsync();
    rerender();
    expect(mocks.toasts).toHaveLength(initialToastCount);

    // Recovered-draft save for task1 settles while modal is still open (no notifyReopenedModalClosed) -> releases hold and promotes task2!
    mocks.apiClient.put.mockResolvedValueOnce({
      data: { todo: { ...task1, text: 'Draft 1', version: 2 } },
    });
    mutationsApi.updateMutation.mutate({
      id: task1.id,
      payload: { text: 'Draft 1', baseFields: { text: task1.text } },
      modalDraft: {
        kind: 'task',
        todoId: task1.id,
        listId: 'list-1',
        dirtyFields: ['text'],
        draftValues: { text: 'Draft 1' },
        baseFields: { text: task1.text },
        fromDraftSavedAt: savedAt1,
      },
    });
    await flushAsync();
    rerender();

    expect(mocks.toasts).toHaveLength(initialToastCount + 1);
    expect(mocks.toasts[initialToastCount].message).toBe(SAVE_FAILED_TOAST);
  });

  it('preserves unresolved conflict state across non-conflict merges, normalizes recurrence, skips undefined fields, and rejects arrays/proto keys', () => {
    const serverV5: TodoItem = {
      ...baseTask,
      id: 'todo-conf',
      listId: 'list-1',
      text: 'Server v5 text',
      priority: 'high',
      version: 5,
    };
    const olderConflict: RecoveredTaskDraft = {
      version: 1,
      kind: 'modal',
      todoId: 'todo-conf',
      listId: 'list-1',
      dirtyFields: ['text', 'priority'],
      draftValues: { text: 'My v1 text', priority: 'low' },
      baseFields: { text: 'Base v1', priority: 'none' },
      isConflict: true,
      conflictingFields: ['text', 'priority'],
      serverTodo: serverV5,
      savedAt: 1000,
    };
    const newerOfflineEdit: RecoveredTaskDraft = {
      version: 1,
      kind: 'modal',
      todoId: 'todo-conf',
      listId: 'list-1',
      dirtyFields: ['text'],
      draftValues: { text: 'My newer offline text' },
      baseFields: { text: 'Stale v2' },
      isConflict: false,
      conflictingFields: [],
      serverTodo: { ...serverV5, version: 2, text: 'Stale v2' },
      savedAt: 2000,
    };

    const merged = mergeRecoveredTaskDrafts(olderConflict, newerOfflineEdit);
    expect(merged.isConflict).toBe(true);
    expect(merged.conflictingFields).toEqual(['text', 'priority']);
    expect(merged.serverTodo?.version).toBe(5);
    expect(merged.draftValues).toEqual({
      text: 'My newer offline text',
      priority: 'low',
    });
    expect(merged.baseFields).toEqual({
      text: 'Base v1',
      priority: 'none',
    });

    // applyRecoveredDraftToValues normalizes recurrence and ignores undefined reminderAt/durationMinutes
    const serverValues = {
      text: 'Original',
      priority: 'medium' as const,
      reminderAt: 1_800_000_000_000,
      recurrence: 'weekly' as const,
      durationMinutes: 45,
    };
    const appliedUndefined = Reflect.apply(applyRecoveredDraftToValues, undefined, [
      serverValues,
      {
        dirtyFields: ['reminderAt', 'durationMinutes', 'recurrence'],
        draftValues: {
          reminderAt: undefined,
          durationMinutes: undefined,
          recurrence: 'DAILY',
        },
      },
    ]);
    expect(appliedUndefined.reminderAt).toBe(1_800_000_000_000);
    expect(appliedUndefined.durationMinutes).toBe(45);
    expect(appliedUndefined.recurrence).toBe('daily');

    // Explicit null still clears reminderAt / durationMinutes, and empty recurrence canonicalizes to "none"
    const appliedCleared = Reflect.apply(applyRecoveredDraftToValues, undefined, [
      serverValues,
      {
        dirtyFields: ['reminderAt', 'durationMinutes', 'recurrence'],
        draftValues: {
          reminderAt: null,
          durationMinutes: null,
          recurrence: '',
        },
      },
    ]);
    expect(appliedCleared.reminderAt).toBeNull();
    expect(appliedCleared.durationMinutes).toBeNull();
    expect(appliedCleared.recurrence).toBe('none');

    // resolveModalSaveBaseValues normalizes baseFields.recurrence symmetrically
    const resolvedBase = Reflect.apply(resolveModalSaveBaseValues, undefined, [
      serverValues,
      {
        version: 1,
        kind: 'modal',
        todoId: 'todo-base-rec',
        listId: 'list-1',
        dirtyFields: ['recurrence'],
        draftValues: { recurrence: 'weekly' },
        baseFields: { recurrence: 'DAILY' },
        isConflict: false,
        conflictingFields: [],
        savedAt: Date.now(),
      },
    ]);
    expect(resolvedBase.recurrence).toBe('daily');
    const resolvedEmptyBase = Reflect.apply(resolveModalSaveBaseValues, undefined, [
      serverValues,
      {
        version: 1,
        kind: 'modal',
        todoId: 'todo-base-rec-empty',
        listId: 'list-1',
        dirtyFields: ['recurrence'],
        draftValues: { recurrence: 'weekly' },
        baseFields: { recurrence: '' },
        isConflict: false,
        conflictingFields: [],
        savedAt: Date.now(),
      },
    ]);
    expect(resolvedEmptyBase.recurrence).toBe('none');

    // parseRecoveredTaskDraft normalizes recurrence and rejects array draftValues / baseFields
    const now = Date.now();
    const validRaw = JSON.stringify({
      version: 1,
      kind: 'modal',
      todoId: 'todo-rec',
      listId: 'list-1',
      dirtyFields: ['recurrence'],
      draftValues: { recurrence: 'WEEKLY' },
      baseFields: { recurrence: 'none' },
      isConflict: false,
      conflictingFields: [],
      savedAt: now,
    });
    const parsedValid = parseRecoveredTaskDraft(validRaw, now);
    expect(parsedValid?.draftValues.recurrence).toBe('weekly');

    expect(
      parseRecoveredTaskDraft(
        JSON.stringify({
          version: 1,
          kind: 'modal',
          todoId: 'todo-bad',
          listId: 'list-1',
          dirtyFields: ['text'],
          draftValues: [],
          savedAt: now,
        }),
        now,
      ),
    ).toBeNull();
    expect(
      parseRecoveredTaskDraft(
        JSON.stringify({
          version: 1,
          kind: 'modal',
          todoId: 'todo-bad2',
          listId: 'list-1',
          dirtyFields: ['text'],
          draftValues: { text: 'ok' },
          baseFields: [],
          savedAt: now,
        }),
        now,
      ),
    ).toBeNull();

    // parseRecoveredTaskDraftMap guards against __proto__ / constructor / prototype keys
    const mapPayload = `{"version":1,"drafts":{"__proto__":{"version":1,"kind":"modal","todoId":"__proto__","listId":"list-1","dirtyFields":["text"],"draftValues":{"text":"evil"},"savedAt":${now}},"constructor":{"version":1,"kind":"modal","todoId":"constructor","listId":"list-1","dirtyFields":["text"],"draftValues":{"text":"evil"},"savedAt":${now}},"prototype":{"version":1,"kind":"modal","todoId":"prototype","listId":"list-1","dirtyFields":["text"],"draftValues":{"text":"evil"},"savedAt":${now}},"todo-rec":${validRaw}}}`;
    const parsedMap = parseRecoveredTaskDraftMap(mapPayload, now);
    expect(parsedMap.pruned).toBe(true);
    expect(Object.keys(parsedMap.drafts)).toEqual(['todo-rec']);
    expect(({} as Record<string, unknown>).draftValues).toBeUndefined();
  });

  it('preserves serverTodo on persisted 409 conflict drafts when reminderSent is omitted or null', () => {
    const now = Date.now();
    const serverTodoNoReminder = {
      id: 'todo-no-rem',
      listId: 'list-1',
      text: 'Server version without reminder',
      completed: false,
      createdAt: now - 5_000,
      priority: 'high',
      recurrence: 'none',
      version: 3,
    };
    const conflictDraft = {
      version: 1,
      kind: 'modal',
      todoId: 'todo-no-rem',
      listId: 'list-1',
      dirtyFields: ['text'],
      draftValues: { text: 'My local edit' },
      baseFields: { text: 'Original' },
      isConflict: true,
      conflictingFields: ['text'],
      serverTodo: serverTodoNoReminder,
      savedAt: now,
    };

    const parsedDraft = parseRecoveredTaskDraft(JSON.stringify(conflictDraft), now);
    expect(parsedDraft?.serverTodo).toEqual(serverTodoNoReminder);

    const parsedMap = parseRecoveredTaskDraftMap(
      JSON.stringify({ version: 1, drafts: { 'todo-no-rem': conflictDraft } }),
      now,
    );
    expect(parsedMap.drafts['todo-no-rem']?.serverTodo).toEqual(serverTodoNoReminder);

    const parsedNullReminderSent = parseRecoveredTaskDraft(
      JSON.stringify({
        ...conflictDraft,
        serverTodo: { ...serverTodoNoReminder, reminderSent: null },
      }),
      now,
    );
    expect(parsedNullReminderSent?.serverTodo).toEqual({
      ...serverTodoNoReminder,
      reminderSent: null,
    });

    const parsedInvalidReminderSent = parseRecoveredTaskDraft(
      JSON.stringify({
        ...conflictDraft,
        serverTodo: { ...serverTodoNoReminder, reminderSent: 'yes' },
      }),
      now,
    );
    expect(parsedInvalidReminderSent?.serverTodo).toBeUndefined();
  });
});

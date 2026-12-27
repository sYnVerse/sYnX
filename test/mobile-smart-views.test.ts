import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFirst, collectText } from './helpers/jsxTree';
import type { SmartViewTask } from '../shared/smart-views';

const mocks = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__DEV__ = false;
  let hookStates: unknown[] = [];
  let hookIndex = 0;
  let refIndex = 0;
  const refs: { current: unknown }[] = [];

  const resetHooks = () => {
    hookStates = [];
    hookIndex = 0;
    refIndex = 0;
    refs.length = 0;
  };
  const resetHookCursor = () => {
    hookIndex = 0;
    refIndex = 0;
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
        hookStates[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] =
          typeof next === 'function' ? (next as (prev: T) => T)(hookStates[idx] as T) : next;
      };
      return [hookStates[idx] as T, setState] as const;
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useRef: <T>(initial: T) => {
      const idx = refIndex++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx] as { current: T };
    },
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
  const ScrollView = function ScrollView() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const IconMock = function IconMock() {
    return null;
  };
  const useTimeStats = vi.fn((): { data: unknown; isLoading: boolean; error: unknown } => ({
    data: undefined,
    isLoading: false,
    error: null,
  }));
  const apiClient = {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  };
  const queryCache = new Map<string, unknown>();
  const getQueryData = vi.fn((key: unknown) => queryCache.get(JSON.stringify(key)));
  const setQueryData = vi.fn((key: unknown, updater: unknown) => {
    const serialized = JSON.stringify(key);
    const prev = queryCache.get(serialized);
    const next =
      typeof updater === 'function' ? (updater as (old: unknown) => unknown)(prev) : updater;
    queryCache.set(serialized, next);
    return next;
  });
  const cancelQueries = vi.fn().mockResolvedValue(undefined);
  const invalidateQueries = vi.fn().mockResolvedValue(undefined);
  const resetQueryCache = () => {
    queryCache.clear();
  };
  const syncAllWidgets = vi.fn().mockResolvedValue(undefined);
  const promptForgottenTimerAdjustment = vi.fn();
  const notificationAsync = vi.fn(async () => {});
  const triggerErrorHaptic = vi.fn();
  const triggerImpactHaptic = vi.fn();
  const rescheduleOverdue = vi.fn();
  const showError = vi.fn();
  const showSuccess = vi.fn();
  const showToast = vi.fn();
  const alert = vi.fn();
  const themeState = { hapticsEnabled: true };

  return {
    jsxRuntime,
    react,
    resetHooks,
    resetHookCursor,
    View,
    Text,
    ScrollView,
    TouchableOpacity,
    ActivityIndicator,
    IconMock,
    useTimeStats,
    apiClient,
    queryCache,
    getQueryData,
    setQueryData,
    cancelQueries,
    invalidateQueries,
    resetQueryCache,
    syncAllWidgets,
    promptForgottenTimerAdjustment,
    notificationAsync,
    triggerErrorHaptic,
    triggerImpactHaptic,
    rescheduleOverdue,
    showError,
    showSuccess,
    showToast,
    alert,
    themeState,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('react-native', () => ({
  Alert: { alert: mocks.alert },
  Platform: { OS: 'ios' },
  View: mocks.View,
  Text: mocks.Text,
  ScrollView: mocks.ScrollView,
  TouchableOpacity: mocks.TouchableOpacity,
  ActivityIndicator: mocks.ActivityIndicator,
  AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
  BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1 },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('../mobile/src/components/BulkActionBar', () => ({
  BulkActionBar: () => null,
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: unknown }) => ({
    data: mocks.queryCache.get(JSON.stringify(queryKey)),
    isLoading: false,
    refetch: vi.fn(),
  }),
  useQueryClient: () => ({
    getQueryData: mocks.getQueryData,
    setQueryData: mocks.setQueryData,
    cancelQueries: mocks.cancelQueries,
    invalidateQueries: mocks.invalidateQueries,
  }),
}));
vi.mock('../mobile/src/api/client', () => ({
  apiClient: mocks.apiClient,
  getMobileOnlineStatus: () => true,
  rescheduleOverdue: mocks.rescheduleOverdue,
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showError: mocks.showError,
    showSuccess: mocks.showSuccess,
    showToast: mocks.showToast,
    dismissToast: vi.fn(),
  }),
}));
vi.mock('expo-localization', () => ({
  getCalendars: () => [{ uses24hourClock: null }],
}));
vi.mock('expo-haptics', () => ({
  NotificationFeedbackType: { Success: 'Success', Error: 'Error' },
  notificationAsync: mocks.notificationAsync,
}));
vi.mock('../mobile/src/services/calendar', () => ({
  syncTaskToNativeCalendar: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/listNames', () => ({
  getCachedListName: () => 'Inbox',
}));
vi.mock('../mobile/src/utils/feedback', () => ({
  getErrorMessage: (err: unknown) => (err instanceof Error ? err.message : String(err)),
  triggerErrorHaptic: mocks.triggerErrorHaptic,
  triggerImpactHaptic: mocks.triggerImpactHaptic,
}));
vi.mock('../mobile/src/utils/forgottenTimerPrompt', () => ({
  promptForgottenTimerAdjustment: mocks.promptForgottenTimerAdjustment,
}));
vi.mock('../mobile/src/utils/appAlert', () => ({
  showAppAlert: mocks.alert,
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  syncAllWidgets: mocks.syncAllWidgets,
}));
vi.mock('lucide-react-native', () => ({
  ArrowLeft: mocks.IconMock,
  Calendar: mocks.IconMock,
  Check: mocks.IconMock,
  ChevronDown: mocks.IconMock,
  ChevronRight: mocks.IconMock,
  FolderInput: mocks.IconMock,
  Play: mocks.IconMock,
  Square: mocks.IconMock,
  Trash2: mocks.IconMock,
  X: mocks.IconMock,
}));
vi.mock('../mobile/src/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'user-1', email: 'u@example.com' } }),
}));
vi.mock('../mobile/src/hooks/useTimeStats', () => ({
  useTimeStats: mocks.useTimeStats,
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    hapticsEnabled: mocks.themeState.hapticsEnabled,
    theme: {
      accent: '#6366f1',
      accentLight: '#e0e7ff',
      bg: '#0f172a',
      cardBg: '#1e293b',
      cardBorder: '#334155',
      danger: '#ef4444',
      inputBg: '#1e293b',
      inputBorder: '#334155',
      textMuted: '#94a3b8',
      textPrimary: '#f8fafc',
      textSecondary: '#cbd5e1',
    },
  }),
}));

import {
  SmartViewPane,
  filterSmartViewMoveLists,
  summarizeSmartViewBulkDeleteTargets,
} from '../mobile/src/components/SmartViewPane';
import { resetSmartViewLocksForTest, useSmartViews } from '../mobile/src/hooks/useSmartViews';

describe('mobile SmartViewPane (#394)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resetHooks();
  });

  it('renders tasks with source-list badges and invokes complete, jump, timer, and back callbacks', () => {
    const task: SmartViewTask = {
      id: 't1',
      listId: 'l-work',
      listName: 'Work',
      text: 'Submit quarterly report',
      completed: false,
      reminderAt: Date.UTC(2026, 11, 15, 17, 0, 0),
      canEdit: true,
    };

    const onBack = vi.fn();
    const onSelectList = vi.fn();
    const onToggleComplete = vi.fn();
    const onEditTask = vi.fn();
    const onToggleTimer = vi.fn();

    const tree = SmartViewPane({
      kind: 'today',
      tasks: [task],
      onBack,
      onSelectList,
      onToggleComplete,
      onEditTask,
      onToggleTimer,
    });

    expect(collectText(tree)).toContain('Today');
    expect(collectText(tree)).toContain('Submit quarterly report');
    expect(collectText(tree)).toContain('Work');

    const backBtn = findFirst(tree, (n) => n.props.testID === 'smart-view-back-btn');
    const completeBtn = findFirst(tree, (n) => n.props.testID === 'smart-view-complete-t1');
    const badgeBtn = findFirst(tree, (n) => n.props.testID === 'smart-view-list-badge-t1');
    const timerBtn = findFirst(tree, (n) => n.props.testID === 'smart-view-timer-t1');

    expect(backBtn).toBeTruthy();
    expect(completeBtn).toBeTruthy();
    expect(badgeBtn).toBeTruthy();
    expect(timerBtn).toBeTruthy();

    (backBtn!.props.onPress as () => void)();
    (completeBtn!.props.onPress as () => void)();
    (badgeBtn!.props.onPress as () => void)();
    (timerBtn!.props.onPress as () => void)();

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onToggleComplete).toHaveBeenCalledWith(task);
    expect(onSelectList).toHaveBeenCalledWith('l-work');
    expect(onToggleTimer).toHaveBeenCalledWith(task);
  });

  it('renders empty state when no tasks match the Smart View', () => {
    const tree = SmartViewPane({
      kind: 'overdue',
      tasks: [],
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
    });

    const empty = findFirst(tree, (n) => n.props.testID === 'smart-view-empty');
    expect(empty).toBeTruthy();
    expect(collectText(tree)).toContain('All caught up');
  });

  it('renders the logged today badge on Today when tracked seconds > 0', () => {
    mocks.useTimeStats.mockReturnValue({
      data: {
        dailySeries: [{ date: '2026-12-15', totalSeconds: 4500, timedCount: 2, untimedCount: 0 }],
      },
      isLoading: false,
      error: null,
    });
    const tree = SmartViewPane({
      kind: 'today',
      tasks: [],
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
    });
    expect(collectText(tree)).toContain('⏱ 1h 15m logged today');
  });

  it('renders Move all to Today and Tomorrow buttons on Overdue when editable tasks exist', () => {
    const overdueTask: SmartViewTask = {
      id: 't-ov',
      listId: 'l-1',
      listName: 'Inbox',
      text: 'Pay utility bill',
      completed: false,
      reminderAt: Date.UTC(2026, 11, 10, 9, 0, 0),
      canEdit: true,
    };
    const onRescheduleOverdue = vi.fn();

    const tree = SmartViewPane({
      kind: 'overdue',
      tasks: [overdueTask],
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
      onRescheduleOverdue,
    });

    const todayBtn = findFirst(tree, (n) => n.props.testID === 'smart-view-reschedule-today');
    const tomorrowBtn = findFirst(tree, (n) => n.props.testID === 'smart-view-reschedule-tomorrow');
    expect(todayBtn).toBeTruthy();
    expect(tomorrowBtn).toBeTruthy();

    (todayBtn!.props.onPress as () => void)();
    (tomorrowBtn!.props.onPress as () => void)();
    expect(onRescheduleOverdue).toHaveBeenNthCalledWith(1, 'today');
    expect(onRescheduleOverdue).toHaveBeenNthCalledWith(2, 'tomorrow');
  });

  it('hides overdue triage buttons when all overdue tasks are read-only', () => {
    const readOnlyTask: SmartViewTask = {
      id: 't-ro',
      listId: 'l-ro',
      listName: 'Shared',
      text: 'Read only task',
      completed: false,
      reminderAt: Date.UTC(2026, 11, 10, 9, 0, 0),
      canEdit: false,
    };

    const tree = SmartViewPane({
      kind: 'overdue',
      tasks: [readOnlyTask],
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
      onRescheduleOverdue: vi.fn(),
    });

    expect(findFirst(tree, (n) => n.props.testID === 'smart-view-overdue-actions')).toBeNull();
  });

  it('marks passed-earlier-today reminders in Today view with warning testID', () => {
    const nowMs = Date.UTC(2026, 11, 15, 14, 0, 0);
    const passedTodayTask: SmartViewTask = {
      id: 't-passed',
      listId: 'l-1',
      listName: 'Inbox',
      text: 'Morning standup',
      completed: false,
      reminderAt: Date.UTC(2026, 11, 15, 9, 0, 0),
      canEdit: true,
    };
    const upcomingTodayTask: SmartViewTask = {
      id: 't-later',
      listId: 'l-1',
      listName: 'Inbox',
      text: 'Evening review',
      completed: false,
      reminderAt: Date.UTC(2026, 11, 15, 18, 0, 0),
      canEdit: true,
    };

    const tree = SmartViewPane({
      kind: 'today',
      tasks: [passedTodayTask, upcomingTodayTask],
      nowMs,
      timeZone: 'UTC',
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
    });

    expect(
      findFirst(tree, (n) => n.props.testID === 'smart-view-reminder-passed-t-passed'),
    ).toBeTruthy();
    expect(findFirst(tree, (n) => n.props.testID === 'smart-view-reminder-t-later')).toBeTruthy();
  });
});

describe('mobile useSmartViews', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.apiClient.post.mockReset();
    mocks.apiClient.get.mockReset();
    mocks.apiClient.put.mockReset();
    mocks.apiClient.delete.mockReset();
    mocks.resetHooks();
    mocks.resetQueryCache();
    resetSmartViewLocksForTest();
    mocks.themeState.hapticsEnabled = true;
  });

  it('toggleComplete calls apiClient.post (not apiClient.put) on /api/v1/todos/:id/completed', async () => {
    mocks.apiClient.post.mockResolvedValue({ data: { ok: true } });

    const task: SmartViewTask = {
      id: 'task-123',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Check off from Smart View',
      completed: false,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      '/api/v1/todos/task-123/completed',
      expect.objectContaining({
        completed: true,
        source: 'app',
      }),
    );
    expect(mocks.apiClient.put).not.toHaveBeenCalled();
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'list-1'] });
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'all'] });
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['time-stats'] });
    await vi.waitFor(() => {
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
  });

  it('toggleComplete encodes task.id and sends expectedReminderAt for recurring tasks', async () => {
    mocks.apiClient.post.mockResolvedValue({ data: { ok: true } });

    const task: SmartViewTask = {
      id: 'task/with space#1',
      listId: 'list-2',
      listName: 'Work',
      text: 'Monthly report',
      completed: false,
      recurrence: 'monthly',
      reminderAt: 1734278400000,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      `/api/v1/todos/${encodeURIComponent('task/with space#1')}/completed`,
      expect.objectContaining({
        completed: true,
        expectedReminderAt: 1734278400000,
        source: 'app',
      }),
    );
    expect(mocks.apiClient.put).not.toHaveBeenCalled();
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'list-2'] });
    await vi.waitFor(() => {
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
  });

  it('toggleComplete unchecks a completed task and skips promptForgottenTimerAdjustment', async () => {
    mocks.apiClient.post.mockResolvedValue({
      data: { completion: { id: 'comp-1', durationSeconds: 36000 } },
    });

    const task: SmartViewTask = {
      id: 'task-done',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Already done',
      completed: true,
      durationMinutes: 15,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      '/api/v1/todos/task-done/completed',
      expect.objectContaining({
        completed: false,
        source: 'app',
      }),
    );
    expect(mocks.promptForgottenTimerAdjustment).not.toHaveBeenCalled();
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'list-1'] });
    await vi.waitFor(() => {
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
  });

  it('toggleComplete sends expectedReminderAt: null for recurring tasks without reminderAt', async () => {
    mocks.apiClient.post.mockResolvedValue({ data: { ok: true } });

    const task: SmartViewTask = {
      id: 'rec-null',
      listId: 'list-3',
      listName: 'Home',
      text: 'Recurring no reminder',
      completed: false,
      recurrence: 'weekly',
      reminderAt: null,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      '/api/v1/todos/rec-null/completed',
      expect.objectContaining({
        completed: true,
        expectedReminderAt: null,
        source: 'app',
      }),
    );
  });

  it('toggleComplete is a no-op for read-only tasks (canEdit: false)', async () => {
    const task: SmartViewTask = {
      id: 'ro-1',
      listId: 'list-1',
      listName: 'Shared',
      text: 'Read-only task',
      completed: false,
      canEdit: false,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.apiClient.post).not.toHaveBeenCalled();
    expect(mocks.invalidateQueries).not.toHaveBeenCalled();
    expect(mocks.syncAllWidgets).not.toHaveBeenCalled();
  });

  it('toggleComplete calls showError and skips cache/widget sync when apiClient.post rejects', async () => {
    mocks.apiClient.post.mockRejectedValue(new Error('Method not allowed (405)'));

    const task: SmartViewTask = {
      id: 'err-405',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Failing task',
      completed: false,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.showError).toHaveBeenCalledWith('Method not allowed (405)');
    expect(mocks.invalidateQueries).not.toHaveBeenCalled();
    expect(mocks.syncAllWidgets).not.toHaveBeenCalled();
  });

  it('toggleComplete invokes promptForgottenTimerAdjustment when forgotten timer threshold is exceeded', async () => {
    mocks.apiClient.post.mockResolvedValue({
      data: { completion: { id: 'comp-77', durationSeconds: 36000 } },
    });

    const task: SmartViewTask = {
      id: 'timer-1',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Long task',
      completed: false,
      durationMinutes: 20,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.promptForgottenTimerAdjustment).toHaveBeenCalledTimes(1);
    expect(mocks.promptForgottenTimerAdjustment).toHaveBeenCalledWith({
      completionId: 'comp-77',
      todoId: 'timer-1',
      taskText: 'Long task',
      elapsedSeconds: 36000,
      estimatedMinutes: 20,
      queryClient: expect.objectContaining({
        invalidateQueries: mocks.invalidateQueries,
      }),
    });
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'list-1'] });
    await vi.waitFor(() => {
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
  });

  it('toggleTimer picks todos.start (POST) vs todos.cancelStart (DELETE) on the shared /start path', async () => {
    mocks.apiClient.post.mockResolvedValue({ data: { ok: true } });
    mocks.apiClient.delete.mockResolvedValue({ data: { ok: true } });

    const { toggleTimer } = useSmartViews();

    await toggleTimer({
      id: 'task-timer-1',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Start me',
      completed: false,
      startedAt: null,
      canEdit: true,
    });

    expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      '/api/v1/todos/task-timer-1/start',
      expect.objectContaining({ startedAt: expect.any(Number) }),
    );
    expect(mocks.apiClient.delete).not.toHaveBeenCalled();

    await toggleTimer({
      id: 'task-timer-1',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Stop me',
      completed: false,
      startedAt: 1734278400000,
      canEdit: true,
    });

    expect(mocks.apiClient.delete).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.delete).toHaveBeenCalledWith('/api/v1/todos/task-timer-1/start');
  });

  it('opens Alert.alert and invalidates list cache on 409 open_subtasks without calling showError', async () => {
    mocks.apiClient.post.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 409,
        data: { code: 'open_subtasks', openSubtaskCount: 2, pendingDeleteCount: 1 },
      },
    });

    const task: SmartViewTask = {
      id: 'parent-1',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Parent task',
      completed: false,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'list-1'] });
    expect(mocks.showError).not.toHaveBeenCalled();
    expect(mocks.syncAllWidgets).not.toHaveBeenCalled();
    expect(mocks.alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = mocks.alert.mock.calls[0] as [
      string,
      string,
      { text: string; style?: string; onPress?: () => void }[],
    ];
    expect(title).toBe('Complete subtasks too?');
    expect(message).toContain('2 incomplete subtasks');
    expect(message).toContain('1 waiting for delete approval');
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'No, keep open', 'Yes, complete all']);
  });

  it("retries with subtaskAction: 'complete', checks forgotten timer, and syncs widgets on 'Yes, complete all'", async () => {
    mocks.apiClient.post
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          status: 409,
          data: { code: 'open_subtasks', openSubtaskCount: 2 },
        },
      })
      .mockResolvedValueOnce({
        data: { completion: { id: 'comp-99', durationSeconds: 36000 } },
      });

    const task: SmartViewTask = {
      id: 'parent-2',
      listId: 'list-2',
      listName: 'Work',
      text: 'Long parent',
      completed: false,
      durationMinutes: 20,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    const buttons = mocks.alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    const completeBtn = buttons.find((b) => b.text === 'Yes, complete all');
    expect(completeBtn).toBeTruthy();
    completeBtn!.onPress!();

    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);
    });
    expect(mocks.apiClient.post).toHaveBeenNthCalledWith(
      2,
      '/api/v1/todos/parent-2/completed',
      expect.objectContaining({
        completed: true,
        subtaskAction: 'complete',
        source: 'app',
      }),
    );
    expect(mocks.promptForgottenTimerAdjustment).toHaveBeenCalledTimes(1);
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'list-2'] });
    await vi.waitFor(() => {
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
  });

  it("retries with subtaskAction: 'promote' and expectedReminderAt for recurring tasks", async () => {
    mocks.apiClient.post
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          status: 409,
          data: { code: 'open_subtasks', openSubtaskCount: 1 },
        },
      })
      .mockResolvedValueOnce({ data: { ok: true } });

    const task: SmartViewTask = {
      id: 'rec-parent',
      listId: 'list-3',
      listName: 'Home',
      text: 'Weekly review',
      completed: false,
      recurrence: 'weekly',
      reminderAt: 1734278400000,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    const buttons = mocks.alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    const promoteBtn = buttons.find((b) => b.text === 'No, keep open');
    expect(promoteBtn).toBeTruthy();
    promoteBtn!.onPress!();

    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);
    });
    expect(mocks.apiClient.post).toHaveBeenNthCalledWith(
      2,
      '/api/v1/todos/rec-parent/completed',
      expect.objectContaining({
        completed: true,
        subtaskAction: 'promote',
        expectedReminderAt: 1734278400000,
        source: 'app',
      }),
    );
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'list-3'] });
    await vi.waitFor(() => {
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
  });

  it('does not retry apiClient.post or syncAllWidgets when Cancel is pressed', async () => {
    mocks.apiClient.post.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 409,
        data: { code: 'open_subtasks', openSubtaskCount: 2 },
      },
    });

    const task: SmartViewTask = {
      id: 'parent-cancel',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Cancel me',
      completed: false,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    const buttons = mocks.alert.mock.calls[0][2] as {
      text: string;
      style?: string;
      onPress?: () => void;
    }[];
    const cancelBtn = buttons.find((b) => b.text === 'Cancel');
    expect(cancelBtn?.style).toBe('cancel');
    cancelBtn?.onPress?.();

    expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    expect(mocks.syncAllWidgets).not.toHaveBeenCalled();
  });

  it('calls showError and skips syncAllWidgets when retry after choosing an action fails', async () => {
    mocks.apiClient.post
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          status: 409,
          data: { code: 'open_subtasks', openSubtaskCount: 2 },
        },
      })
      .mockRejectedValueOnce(new Error('Server error (500)'));

    const task: SmartViewTask = {
      id: 'parent-retry-fail',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Retry fails',
      completed: false,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    const buttons = mocks.alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    buttons.find((b) => b.text === 'Yes, complete all')!.onPress!();

    await vi.waitFor(() => {
      expect(mocks.showError).toHaveBeenCalledWith('Server error (500)');
    });
    expect(mocks.syncAllWidgets).not.toHaveBeenCalled();
  });

  it('calls showError and does not open Alert.alert on non-open_subtasks 409 or 500', async () => {
    const task: SmartViewTask = {
      id: 'conflict-1',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Version conflict',
      completed: false,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();

    mocks.apiClient.post.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 409, data: { code: 'version_conflict' } },
    });
    await toggleComplete(task);

    expect(mocks.alert).not.toHaveBeenCalled();
    expect(mocks.showError).toHaveBeenCalledTimes(1);

    mocks.showError.mockClear();
    mocks.apiClient.post.mockRejectedValueOnce(new Error('Internal Server Error (500)'));
    await toggleComplete(task);

    expect(mocks.alert).not.toHaveBeenCalled();
    expect(mocks.showError).toHaveBeenCalledWith('Internal Server Error (500)');
  });

  it('blocks duplicate retry while first retry is in flight and clears the lock once settled', async () => {
    let resolveFirstRetry!: (value: { data: { ok: boolean } }) => void;
    const firstRetryPromise = new Promise<{ data: { ok: boolean } }>((resolve) => {
      resolveFirstRetry = resolve;
    });

    mocks.apiClient.post
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          status: 409,
          data: { code: 'open_subtasks', openSubtaskCount: 2 },
        },
      })
      .mockReturnValueOnce(firstRetryPromise)
      .mockResolvedValueOnce({ data: { ok: true } });

    const task: SmartViewTask = {
      id: 'parent-dedupe',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Dedupe retry',
      completed: false,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    const buttons = mocks.alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    const completeBtn = buttons.find((b) => b.text === 'Yes, complete all')!;

    // Invoke twice while first retry is still pending
    completeBtn.onPress!();
    completeBtn.onPress!();

    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);
    });

    // Settle the first retry and verify lock clears for subsequent attempts
    mocks.syncAllWidgets.mockClear();
    resolveFirstRetry({ data: { ok: true } });
    await vi.waitFor(() => {
      expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'all'] });
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });

    mocks.syncAllWidgets.mockClear();
    completeBtn.onPress!();
    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(3);
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
  });

  it('blocks second prompt and retry across hook instances while prompt or retry is active, and clears lock on failure', async () => {
    let rejectFirstRetry!: (err: Error) => void;
    const firstRetryPromise = new Promise<{ data: { ok: boolean } }>((_resolve, reject) => {
      rejectFirstRetry = reject;
    });

    const conflict409 = {
      isAxiosError: true,
      response: {
        status: 409,
        data: { code: 'open_subtasks', openSubtaskCount: 2 },
      },
    };

    mocks.apiClient.post
      .mockRejectedValueOnce(conflict409)
      .mockReturnValueOnce(firstRetryPromise)
      .mockResolvedValueOnce({ data: { ok: true } })
      .mockRejectedValueOnce(conflict409)
      .mockResolvedValueOnce({ data: { ok: true } })
      .mockResolvedValueOnce({ data: { ok: true } });

    const task: SmartViewTask = {
      id: 'parent-cross-instance-retry',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Cross-instance retry',
      completed: false,
      canEdit: true,
    };
    const otherTask: SmartViewTask = {
      id: 'other-unblocked-task',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Other task',
      completed: false,
      canEdit: true,
    };

    const listsScreenHook = useSmartViews();
    const stickyBarHook = useSmartViews();

    // Hook 1 triggers 409 and opens prompt 1
    await listsScreenHook.toggleComplete(task);
    expect(mocks.alert).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);

    // Second check-off from hook 2 while prompt 1 is unanswered is ignored
    await stickyBarHook.toggleComplete(task);
    expect(mocks.alert).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);

    const firstPromptButtons = mocks.alert.mock.calls[0][2] as {
      text: string;
      onPress?: () => void;
    }[];

    // Start retry with "Yes, complete all" on hook 1's prompt
    firstPromptButtons.find((b) => b.text === 'Yes, complete all')!.onPress!();
    // Choosing "No, keep open" while retry is pending is ignored
    firstPromptButtons.find((b) => b.text === 'No, keep open')!.onPress!();
    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);
    });

    // New check-off of the same task from hook 2 while retry is pending is ignored
    await stickyBarHook.toggleComplete(task);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);
    expect(mocks.alert).toHaveBeenCalledTimes(1);

    // Completing a different task is not blocked
    await listsScreenHook.toggleComplete(otherTask);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(3);

    // Fail the first retry and verify lock clears so hook 2 can complete and pick "No, keep open"
    rejectFirstRetry(new Error('Temporary failure'));
    await vi.waitFor(() => {
      expect(mocks.showError).toHaveBeenCalledWith('Temporary failure');
    });

    await stickyBarHook.toggleComplete(task);
    expect(mocks.alert).toHaveBeenCalledTimes(2);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(4);

    const secondPromptButtons = mocks.alert.mock.calls[1][2] as {
      text: string;
      onPress?: () => void;
    }[];
    mocks.syncAllWidgets.mockClear();
    secondPromptButtons.find((b) => b.text === 'No, keep open')!.onPress!();
    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(5);
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
    expect(mocks.apiClient.post).toHaveBeenNthCalledWith(
      5,
      '/api/v1/todos/parent-cross-instance-retry/completed',
      expect.objectContaining({
        completed: true,
        subtaskAction: 'promote',
        source: 'app',
      }),
    );

    // After the retry settles, the task can be completed again
    await listsScreenHook.toggleComplete(task);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(6);
  });

  it('releases the prompt lock on Cancel and on Android dismiss so the task can be completed again', async () => {
    const conflict409 = {
      isAxiosError: true,
      response: {
        status: 409,
        data: { code: 'open_subtasks', openSubtaskCount: 2 },
      },
    };

    mocks.apiClient.post
      .mockRejectedValueOnce(conflict409)
      .mockRejectedValueOnce(conflict409)
      .mockResolvedValueOnce({ data: { ok: true } });

    const task: SmartViewTask = {
      id: 'parent-cancel-dismiss',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Cancel and dismiss',
      completed: false,
      canEdit: true,
    };

    const listsScreenHook = useSmartViews();
    const stickyBarHook = useSmartViews();

    // 1. Prompt opens -> blocked until Cancel is pressed
    await listsScreenHook.toggleComplete(task);
    expect(mocks.alert).toHaveBeenCalledTimes(1);
    await stickyBarHook.toggleComplete(task);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    expect(mocks.alert).toHaveBeenCalledTimes(1);

    const firstButtons = mocks.alert.mock.calls[0][2] as {
      text: string;
      style?: string;
      onPress?: () => void;
    }[];
    firstButtons.find((b) => b.style === 'cancel')!.onPress!();

    // 2. After Cancel, task can be completed again -> second prompt opens -> blocked until dismissed
    await stickyBarHook.toggleComplete(task);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);
    expect(mocks.alert).toHaveBeenCalledTimes(2);

    await listsScreenHook.toggleComplete(task);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);
    expect(mocks.alert).toHaveBeenCalledTimes(2);

    const secondOptions = mocks.alert.mock.calls[1][3] as {
      cancelable?: boolean;
      onDismiss?: () => void;
    };
    expect(secondOptions.cancelable).toBe(true);
    expect(typeof secondOptions.onDismiss).toBe('function');
    secondOptions.onDismiss!();

    // 3. After dismiss, task can be completed again
    await listsScreenHook.toggleComplete(task);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(3);
  });

  it('ignores double-tap check-off before 409 resolves without blocking other tasks, keeps prompt locked, and allows completion after settling', async () => {
    let rejectInitial!: (err: unknown) => void;
    const initialPromise = new Promise<{ data: { ok: boolean } }>((_resolve, reject) => {
      rejectInitial = reject;
    });

    mocks.apiClient.post
      .mockReturnValueOnce(initialPromise)
      .mockResolvedValueOnce({ data: { ok: true } })
      .mockResolvedValueOnce({ data: { ok: true } })
      .mockResolvedValueOnce({ data: { ok: true } });

    const taskA: SmartViewTask = {
      id: 'task-double-tap-a',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Task A',
      completed: false,
      canEdit: true,
    };
    const taskB: SmartViewTask = {
      id: 'task-other-b',
      listId: 'list-1',
      listName: 'Inbox',
      text: 'Task B',
      completed: false,
      canEdit: true,
    };

    const smartViewHook = useSmartViews();
    const stickyBarHook = useSmartViews();

    // Tap complete twice before the first request returns (across both hook instances)
    const firstTap = smartViewHook.toggleComplete(taskA);
    const secondTap = stickyBarHook.toggleComplete(taskA);

    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    });

    // Other tasks are not blocked while taskA is in flight
    await smartViewHook.toggleComplete(taskB);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);
    expect(mocks.apiClient.post).toHaveBeenNthCalledWith(
      2,
      '/api/v1/todos/task-other-b/completed',
      expect.objectContaining({ completed: true, source: 'app' }),
    );

    // Resolve taskA's in-flight request with 409 open_subtasks -> only one prompt shown
    rejectInitial({
      isAxiosError: true,
      response: {
        status: 409,
        data: { code: 'open_subtasks', openSubtaskCount: 2 },
      },
    });
    await Promise.all([firstTap, secondTap]);

    expect(mocks.alert).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);

    // Still blocked while prompt is unanswered
    await stickyBarHook.toggleComplete(taskA);
    expect(mocks.alert).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);

    // Choose "Yes, complete all" and wait for retry to settle
    const buttons = mocks.alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    mocks.syncAllWidgets.mockClear();
    buttons.find((b) => b.text === 'Yes, complete all')!.onPress!();
    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(3);
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });

    // After settling, taskA can be completed again
    await smartViewHook.toggleComplete(taskA);
    expect(mocks.apiClient.post).toHaveBeenCalledTimes(4);
  });

  it("optimistically updates ['todos', 'all'] and ['todos', listId] before POST resolves, triggers haptics, and preserves SmartViewTask fields on success", async () => {
    let resolvePost!: (value: { data: unknown }) => void;
    const postPromise = new Promise<{ data: unknown }>((resolve) => {
      resolvePost = resolve;
    });
    mocks.apiClient.post.mockReturnValueOnce(postPromise);

    const task: SmartViewTask = {
      id: 'opt-1',
      listId: 'list-opt',
      listName: 'Work',
      text: 'Unscheduled task',
      completed: false,
      reminderAt: null,
      startedAt: 1734278000000,
      canEdit: true,
      isOwner: true,
      shareMode: 'private',
      canDeleteDirectly: true,
    };
    const sibling: SmartViewTask = {
      id: 'opt-2',
      listId: 'list-opt',
      listName: 'Work',
      text: 'Sibling task',
      completed: false,
      reminderAt: null,
      canEdit: true,
    };
    mocks.setQueryData(['todos', 'all'], [task, sibling]);
    mocks.setQueryData(
      ['todos', 'list-opt'],
      [
        {
          id: 'opt-1',
          listId: 'list-opt',
          text: 'Unscheduled task',
          completed: false,
          createdAt: 1,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
          startedAt: 1734278000000,
        },
        {
          id: 'opt-2',
          listId: 'list-opt',
          text: 'Sibling task',
          completed: false,
          createdAt: 2,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
        },
      ],
    );

    const { toggleComplete } = useSmartViews();
    const pendingToggle = toggleComplete(task);

    // Immediately updated synchronously before cancelQueries/POST resolve
    const optimisticAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    const optimisticList = mocks.getQueryData(['todos', 'list-opt']) as {
      id: string;
      completed: boolean;
      startedAt?: number | null;
    }[];
    expect(optimisticAll.find((t) => t.id === 'opt-1')?.completed).toBe(true);
    expect(optimisticAll.find((t) => t.id === 'opt-1')?.startedAt).toBeUndefined();
    expect(optimisticAll.find((t) => t.id === 'opt-2')?.completed).toBe(false);
    expect(optimisticList.find((t) => t.id === 'opt-1')?.completed).toBe(true);
    expect(mocks.notificationAsync).toHaveBeenCalledWith('Success');
    expect(mocks.cancelQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'all'] });
    expect(mocks.cancelQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'list-opt'] });

    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    });

    resolvePost({
      data: {
        success: true,
        todo: {
          id: 'opt-1',
          listId: 'list-opt',
          text: 'Unscheduled task',
          completed: true,
          createdAt: 1,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
          version: 3,
        },
        rescheduled: false,
        updatedSubtasks: [],
      },
    });
    await pendingToggle;

    const confirmedAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    const confirmedTask = confirmedAll.find((t) => t.id === 'opt-1');
    expect(confirmedTask?.completed).toBe(true);
    expect(confirmedTask?.version).toBe(3);
    expect(confirmedTask?.listName).toBe('Work');
    expect(confirmedTask?.canEdit).toBe(true);
    expect(confirmedTask?.isOwner).toBe(true);
    expect(confirmedTask?.shareMode).toBe('private');
    expect(confirmedTask?.canDeleteDirectly).toBe(true);
  });

  it("rolls back ['todos', 'all'] and ['todos', listId], triggers error haptic, and shows error toast on failure", async () => {
    let rejectPost!: (err: Error) => void;
    const postPromise = new Promise<never>((_resolve, reject) => {
      rejectPost = reject;
    });
    mocks.apiClient.post.mockReturnValueOnce(postPromise);

    const task: SmartViewTask = {
      id: 'rb-1',
      listId: 'list-rb',
      listName: 'Inbox',
      text: 'Will fail',
      completed: false,
      reminderAt: null,
      canEdit: true,
    };
    const sibling: SmartViewTask = {
      id: 'rb-2',
      listId: 'list-rb',
      listName: 'Inbox',
      text: 'Sibling stays completed',
      completed: false,
      reminderAt: null,
      canEdit: true,
    };
    mocks.setQueryData(['todos', 'all'], [task, sibling]);
    mocks.setQueryData(
      ['todos', 'list-rb'],
      [
        {
          id: 'rb-1',
          listId: 'list-rb',
          text: 'Will fail',
          completed: false,
          createdAt: 1,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
        },
        {
          id: 'rb-2',
          listId: 'list-rb',
          text: 'Sibling stays completed',
          completed: false,
          createdAt: 2,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
        },
      ],
    );

    const { toggleComplete } = useSmartViews();
    const pendingToggle = toggleComplete(task);

    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    });
    expect(
      (mocks.getQueryData(['todos', 'all']) as SmartViewTask[]).find((t) => t.id === 'rb-1')
        ?.completed,
    ).toBe(true);

    // Simulate a concurrent sibling update while rb-1 is in flight
    mocks.setQueryData(['todos', 'all'], (prev: SmartViewTask[]) =>
      prev.map((t) => (t.id === 'rb-2' ? { ...t, completed: true } : t)),
    );

    rejectPost(new Error('Network error'));
    await pendingToggle;

    const rolledBackAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    const rolledBackList = mocks.getQueryData(['todos', 'list-rb']) as {
      id: string;
      completed: boolean;
    }[];
    expect(rolledBackAll.find((t) => t.id === 'rb-1')?.completed).toBe(false);
    expect(rolledBackAll.find((t) => t.id === 'rb-2')?.completed).toBe(true);
    expect(rolledBackList.find((t) => t.id === 'rb-1')?.completed).toBe(false);
    expect(mocks.triggerErrorHaptic).toHaveBeenCalledWith(true);
    expect(mocks.showError).toHaveBeenCalledWith('Network error');
  });

  it("opens promptOpenSubtasksAlert immediately with zero network call when sourceTodos has open subtasks, and handles 'complete', 'promote', rollback, Cancel, and dismiss", async () => {
    const parent: SmartViewTask = {
      id: 'local-parent',
      listId: 'list-sub',
      listName: 'Inbox',
      text: 'Parent with subtasks',
      completed: false,
      reminderAt: null,
      canEdit: true,
      isOwner: true,
      shareMode: 'private',
    };
    const sub1: SmartViewTask = {
      id: 'local-sub-1',
      listId: 'list-sub',
      listName: 'Inbox',
      text: 'Open subtask 1',
      completed: false,
      parentId: 'local-parent',
      pendingDelete: true,
      canEdit: true,
      isOwner: true,
      shareMode: 'private',
    };
    const sub2: SmartViewTask = {
      id: 'local-sub-2',
      listId: 'list-sub',
      listName: 'Inbox',
      text: 'Done subtask',
      completed: true,
      parentId: 'local-parent',
      canEdit: true,
    };

    const seedCaches = () => {
      mocks.setQueryData(['todos', 'all'], [parent, sub1, sub2]);
      mocks.setQueryData(
        ['todos', 'list-sub'],
        [
          {
            id: 'local-parent',
            listId: 'list-sub',
            text: 'Parent with subtasks',
            completed: false,
            createdAt: 1,
            priority: 'none',
            reminderSent: false,
            recurrence: 'none',
          },
          {
            id: 'local-sub-1',
            listId: 'list-sub',
            text: 'Open subtask 1',
            completed: false,
            parentId: 'local-parent',
            pendingDelete: true,
            createdAt: 2,
            priority: 'none',
            reminderSent: false,
            recurrence: 'none',
          },
          {
            id: 'local-sub-2',
            listId: 'list-sub',
            text: 'Done subtask',
            completed: true,
            parentId: 'local-parent',
            createdAt: 3,
            priority: 'none',
            reminderSent: false,
            recurrence: 'none',
          },
        ],
      );
    };

    seedCaches();
    const hook = useSmartViews();

    // 1. Tap checkbox -> opens alert immediately with zero network call and NO optimistic hide
    await hook.toggleComplete(parent);
    expect(mocks.apiClient.post).not.toHaveBeenCalled();
    expect(mocks.notificationAsync).not.toHaveBeenCalled();
    expect(mocks.alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons, options] = mocks.alert.mock.calls[0] as [
      string,
      string,
      { text: string; style?: string; onPress?: () => void }[],
      { cancelable?: boolean; onDismiss?: () => void },
    ];
    expect(title).toBe('Complete subtasks too?');
    expect(message).toContain('1 incomplete subtask waiting for delete approval');
    expect(options.cancelable).toBe(true);
    expect(
      (mocks.getQueryData(['todos', 'all']) as SmartViewTask[]).find((t) => t.id === 'local-parent')
        ?.completed,
    ).toBe(false);

    // Duplicate tap while prompt is open is blocked
    await hook.toggleComplete(parent);
    expect(mocks.alert).toHaveBeenCalledTimes(1);

    // 2. Cancel releases lock -> re-tapping opens prompt again; Android dismiss releases lock too
    buttons.find((b) => b.style === 'cancel')!.onPress!();
    await hook.toggleComplete(parent);
    expect(mocks.alert).toHaveBeenCalledTimes(2);
    expect(mocks.apiClient.post).not.toHaveBeenCalled();
    const secondOptions = mocks.alert.mock.calls[1][3] as { onDismiss?: () => void };
    secondOptions.onDismiss!();

    // 3. Choose 'Yes, complete all' -> optimistic complete for parent + sub1, then rollback on failure
    await hook.toggleComplete(parent);
    expect(mocks.alert).toHaveBeenCalledTimes(3);
    let rejectComplete!: (err: Error) => void;
    mocks.apiClient.post.mockReturnValueOnce(
      new Promise<never>((_res, rej) => {
        rejectComplete = rej;
      }),
    );
    const thirdButtons = mocks.alert.mock.calls[2][2] as {
      text: string;
      onPress?: () => void;
    }[];
    thirdButtons.find((b) => b.text === 'Yes, complete all')!.onPress!();

    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    });
    const optCompleteAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    const optCompleteList = mocks.getQueryData(['todos', 'list-sub']) as {
      id: string;
      completed: boolean;
    }[];
    expect(optCompleteAll.find((t) => t.id === 'local-parent')?.completed).toBe(true);
    expect(optCompleteAll.find((t) => t.id === 'local-sub-1')?.completed).toBe(true);
    expect(optCompleteList.find((t) => t.id === 'local-parent')?.completed).toBe(true);
    expect(optCompleteList.find((t) => t.id === 'local-sub-1')?.completed).toBe(true);
    expect(mocks.notificationAsync).toHaveBeenCalledWith('Success');

    rejectComplete(new Error('Complete all failed'));
    await vi.waitFor(() => {
      expect(mocks.showError).toHaveBeenCalledWith('Complete all failed');
    });
    const rolledAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    const rolledList = mocks.getQueryData(['todos', 'list-sub']) as {
      id: string;
      completed: boolean;
    }[];
    expect(rolledAll.find((t) => t.id === 'local-parent')?.completed).toBe(false);
    expect(rolledAll.find((t) => t.id === 'local-sub-1')?.completed).toBe(false);
    expect(rolledList.find((t) => t.id === 'local-parent')?.completed).toBe(false);
    expect(rolledList.find((t) => t.id === 'local-sub-1')?.completed).toBe(false);

    // 4. Choose 'No, keep open' ('promote') -> optimistic promote, then server confirm preserves null parentId & SmartViewTask fields
    seedCaches();
    let resolvePromote!: (value: { data: unknown }) => void;
    mocks.apiClient.post.mockReturnValueOnce(
      new Promise<{ data: unknown }>((res) => {
        resolvePromote = res;
      }),
    );
    await hook.toggleComplete(parent);
    expect(mocks.alert).toHaveBeenCalledTimes(4);
    const fourthButtons = mocks.alert.mock.calls[3][2] as {
      text: string;
      onPress?: () => void;
    }[];
    fourthButtons.find((b) => b.text === 'No, keep open')!.onPress!();

    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);
    });
    const optPromoteAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    expect(optPromoteAll.find((t) => t.id === 'local-parent')?.completed).toBe(true);
    expect(optPromoteAll.find((t) => t.id === 'local-sub-1')?.parentId).toBeUndefined();

    resolvePromote({
      data: {
        success: true,
        todo: {
          id: 'local-parent',
          listId: 'list-sub',
          text: 'Parent with subtasks',
          completed: true,
          createdAt: 1,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
        },
        updatedSubtasks: [
          // Simulated JSON serialization where `parentId: undefined` is omitted
          {
            id: 'local-sub-1',
            listId: 'list-sub',
            text: 'Open subtask 1',
            completed: false,
            createdAt: 2,
            priority: 'none',
            reminderSent: false,
            recurrence: 'none',
          },
        ],
      },
    });
    await vi.waitFor(() => {
      expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'all'] });
    });
    const finalAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    const finalPromotedSub = finalAll.find((t) => t.id === 'local-sub-1');
    expect(finalPromotedSub?.parentId).toBeNull();
    expect(finalPromotedSub?.listName).toBe('Inbox');
    expect(finalPromotedSub?.canEdit).toBe(true);
  });

  it('stale-cache 409 open_subtasks rolls back optimistic cache updates and opens the prompt without showError', async () => {
    const parent: SmartViewTask = {
      id: 'stale-parent',
      listId: 'list-stale',
      listName: 'Inbox',
      text: 'Stale parent',
      completed: false,
      reminderAt: null,
      canEdit: true,
    };
    mocks.setQueryData(['todos', 'all'], [parent]);
    mocks.setQueryData(
      ['todos', 'list-stale'],
      [
        {
          id: 'stale-parent',
          listId: 'list-stale',
          text: 'Stale parent',
          completed: false,
          createdAt: 1,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
        },
      ],
    );

    mocks.apiClient.post.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 409,
        data: { code: 'open_subtasks', openSubtaskCount: 2 },
      },
    });

    const { toggleComplete } = useSmartViews();
    await toggleComplete(parent);

    expect(
      (mocks.getQueryData(['todos', 'all']) as SmartViewTask[]).find((t) => t.id === 'stale-parent')
        ?.completed,
    ).toBe(false);
    expect(
      (
        mocks.getQueryData(['todos', 'list-stale']) as {
          id: string;
          completed: boolean;
        }[]
      ).find((t) => t.id === 'stale-parent')?.completed,
    ).toBe(false);
    expect(mocks.showError).not.toHaveBeenCalled();
    expect(mocks.triggerErrorHaptic).not.toHaveBeenCalled();
    expect(mocks.alert).toHaveBeenCalledTimes(1);
  });

  it("defers ['todos', 'all'] invalidation until the last concurrent toggleComplete settles", async () => {
    let resolveA!: (value: { data: unknown }) => void;
    let resolveB!: (value: { data: unknown }) => void;
    mocks.apiClient.post
      .mockReturnValueOnce(
        new Promise((res) => {
          resolveA = res;
        }),
      )
      .mockReturnValueOnce(
        new Promise((res) => {
          resolveB = res;
        }),
      );

    const taskA: SmartViewTask = {
      id: 'conc-a',
      listId: 'list-conc',
      listName: 'Inbox',
      text: 'Task A',
      completed: false,
      reminderAt: null,
      canEdit: true,
    };
    const taskB: SmartViewTask = {
      id: 'conc-b',
      listId: 'list-conc',
      listName: 'Inbox',
      text: 'Task B',
      completed: false,
      reminderAt: null,
      canEdit: true,
    };
    mocks.setQueryData(['todos', 'all'], [taskA, taskB]);

    const { toggleComplete } = useSmartViews();
    const pA = toggleComplete(taskA);
    const pB = toggleComplete(taskB);

    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(2);
    });

    resolveA({ data: { success: true } });
    await pA;

    // Task B is still in flight, so ["todos", "all"] must NOT be invalidated yet
    expect(mocks.invalidateQueries).not.toHaveBeenCalledWith({
      queryKey: ['todos', 'all'],
    });

    resolveB({ data: { success: true } });
    await pB;

    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['todos', 'all'],
    });
  });

  it("quickScheduleTask optimistically updates ['todos', 'all'] and ['todos', listId] before PUT resolves and rolls back on failure", async () => {
    let resolvePut!: (value: { data: unknown }) => void;
    mocks.apiClient.put.mockReturnValueOnce(
      new Promise((res) => {
        resolvePut = res;
      }),
    );

    const task: SmartViewTask = {
      id: 'qs-1',
      listId: 'list-qs',
      listName: 'Inbox',
      text: 'Schedule me',
      completed: false,
      reminderAt: null,
      canEdit: true,
    };
    const sibling: SmartViewTask = {
      id: 'qs-2',
      listId: 'list-qs',
      listName: 'Inbox',
      text: 'Sibling',
      completed: false,
      reminderAt: null,
      canEdit: true,
    };
    mocks.setQueryData(['todos', 'all'], [task, sibling]);
    mocks.setQueryData(
      ['todos', 'list-qs'],
      [
        {
          id: 'qs-1',
          listId: 'list-qs',
          text: 'Schedule me',
          completed: false,
          createdAt: 1,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
        },
      ],
    );

    const { quickScheduleTask } = useSmartViews();
    const pending = quickScheduleTask(task, 'tomorrow');

    const optAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    const optList = mocks.getQueryData(['todos', 'list-qs']) as {
      id: string;
      reminderAt?: number;
    }[];
    expect(typeof optAll.find((t) => t.id === 'qs-1')?.reminderAt).toBe('number');
    expect(optAll.find((t) => t.id === 'qs-2')?.reminderAt).toBeNull();
    expect(typeof optList[0].reminderAt).toBe('number');
    expect(mocks.triggerImpactHaptic).toHaveBeenCalledWith(true);

    await vi.waitFor(() => {
      expect(mocks.apiClient.put).toHaveBeenCalledTimes(1);
    });
    resolvePut({ data: { ok: true } });
    await pending;
    expect(mocks.showSuccess).toHaveBeenCalledWith('Scheduled for Tomorrow');

    // Failure rollback preserves sibling
    let rejectPut!: (err: Error) => void;
    mocks.apiClient.put.mockReturnValueOnce(
      new Promise((_res, rej) => {
        rejectPut = rej;
      }),
    );
    mocks.setQueryData(['todos', 'all'], [task, sibling]);
    mocks.setQueryData(
      ['todos', 'list-qs'],
      [
        {
          id: 'qs-1',
          listId: 'list-qs',
          text: 'Schedule me',
          completed: false,
          createdAt: 1,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
        },
      ],
    );

    const failPending = quickScheduleTask(task, 'today');
    await vi.waitFor(() => {
      expect(mocks.apiClient.put).toHaveBeenCalledTimes(2);
    });
    mocks.setQueryData(['todos', 'all'], (prev: SmartViewTask[]) =>
      prev.map((t) => (t.id === 'qs-2' ? { ...t, completed: true } : t)),
    );
    rejectPut(new Error('Schedule failed'));
    await failPending;

    const rolledAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    const rolledList = mocks.getQueryData(['todos', 'list-qs']) as {
      id: string;
      reminderAt?: number;
    }[];
    expect(rolledAll.find((t) => t.id === 'qs-1')?.reminderAt).toBeNull();
    expect(rolledAll.find((t) => t.id === 'qs-2')?.completed).toBe(true);
    expect(rolledList[0].reminderAt).toBeUndefined();
    expect(mocks.triggerErrorHaptic).toHaveBeenCalledWith(true);
    expect(mocks.showError).toHaveBeenCalledWith('Schedule failed');
  });

  it('toggleTimer optimistically updates startedAt before API resolves and rolls back on failure', async () => {
    let resolveStart!: (value: { data: unknown }) => void;
    mocks.apiClient.post.mockReturnValueOnce(
      new Promise((res) => {
        resolveStart = res;
      }),
    );

    const task: SmartViewTask = {
      id: 'tm-1',
      listId: 'list-tm',
      listName: 'Work',
      text: 'Timer task',
      completed: false,
      startedAt: null,
      canEdit: true,
    };
    mocks.setQueryData(['todos', 'all'], [task]);
    mocks.setQueryData(
      ['todos', 'list-tm'],
      [
        {
          id: 'tm-1',
          listId: 'list-tm',
          text: 'Timer task',
          completed: false,
          createdAt: 1,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
          startedAt: null,
        },
      ],
    );

    const { toggleTimer } = useSmartViews();
    const p1 = toggleTimer(task);
    // Duplicate rapid tap while in flight is ignored
    const p2 = toggleTimer(task);

    const optAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    const optList = mocks.getQueryData(['todos', 'list-tm']) as {
      id: string;
      startedAt?: number | null;
    }[];
    expect(typeof optAll[0].startedAt).toBe('number');
    expect(typeof optList[0].startedAt).toBe('number');
    expect(mocks.triggerImpactHaptic).toHaveBeenCalledWith(true);

    await vi.waitFor(() => {
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    });
    resolveStart({ data: { ok: true } });
    await Promise.all([p1, p2]);

    // Stop timer failure rolls back startedAt
    let rejectStop!: (err: Error) => void;
    mocks.apiClient.delete.mockReturnValueOnce(
      new Promise((_res, rej) => {
        rejectStop = rej;
      }),
    );
    const runningTask: SmartViewTask = { ...task, startedAt: 1734278400000 };
    mocks.setQueryData(['todos', 'all'], [runningTask]);
    mocks.setQueryData(
      ['todos', 'list-tm'],
      [
        {
          id: 'tm-1',
          listId: 'list-tm',
          text: 'Timer task',
          completed: false,
          createdAt: 1,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
          startedAt: 1734278400000,
        },
      ],
    );

    const stopPending = toggleTimer(runningTask);
    expect((mocks.getQueryData(['todos', 'all']) as SmartViewTask[])[0].startedAt).toBeNull();
    await vi.waitFor(() => {
      expect(mocks.apiClient.delete).toHaveBeenCalledTimes(1);
    });
    rejectStop(new Error('Timer failed'));
    await stopPending;

    expect((mocks.getQueryData(['todos', 'all']) as SmartViewTask[])[0].startedAt).toBe(
      1734278400000,
    );
    expect(
      (mocks.getQueryData(['todos', 'list-tm']) as { startedAt?: number | null }[])[0].startedAt,
    ).toBe(1734278400000);
    expect(mocks.triggerErrorHaptic).toHaveBeenCalledWith(true);
    expect(mocks.showError).toHaveBeenCalledWith('Timer failed');
  });

  it('saveEditedTask optimistically updates across lists before PUT resolves and rolls back + rethrows on failure', async () => {
    let resolveMove!: (value: { data: unknown }) => void;
    mocks.apiClient.put.mockReturnValueOnce(
      new Promise((res) => {
        resolveMove = res;
      }),
    );

    const task: SmartViewTask = {
      id: 'ed-1',
      listId: 'list-a',
      listName: 'Inbox',
      text: 'Old title',
      completed: false,
      priority: 'none',
      canEdit: true,
    };
    mocks.setQueryData(['todos', 'all'], [task]);
    mocks.setQueryData(
      ['todos', 'list-a'],
      [
        {
          id: 'ed-1',
          listId: 'list-a',
          text: 'Old title',
          completed: false,
          createdAt: 1,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
        },
      ],
    );
    mocks.setQueryData(['todos', 'list-b'], []);

    const { saveEditedTask } = useSmartViews({
      fallbackLists: [
        { id: 'list-a', name: 'Inbox' },
        { id: 'list-b', name: 'Work' },
      ],
    });

    const movePending = saveEditedTask(task, {
      text: 'New title',
      priority: 'high',
      listId: 'list-b',
    });

    const optAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    const optListA = mocks.getQueryData(['todos', 'list-a']) as { id: string }[];
    const optListB = mocks.getQueryData(['todos', 'list-b']) as {
      id: string;
      text: string;
      listId: string;
    }[];
    expect(optAll[0].text).toBe('New title');
    expect(optAll[0].listId).toBe('list-b');
    expect(optAll[0].listName).toBe('Work');
    expect(optListA).toHaveLength(0);
    expect(optListB).toHaveLength(1);
    expect(optListB[0].text).toBe('New title');
    expect(optListB[0].listId).toBe('list-b');

    await vi.waitFor(() => {
      expect(mocks.apiClient.put).toHaveBeenCalledTimes(1);
    });
    resolveMove({ data: { ok: true } });
    await movePending;

    // Failure restores all caches and rethrows
    let rejectEdit!: (err: Error) => void;
    mocks.apiClient.put.mockReturnValueOnce(
      new Promise((_res, rej) => {
        rejectEdit = rej;
      }),
    );
    mocks.setQueryData(['todos', 'all'], [task]);
    mocks.setQueryData(
      ['todos', 'list-a'],
      [
        {
          id: 'ed-1',
          listId: 'list-a',
          text: 'Old title',
          completed: false,
          createdAt: 1,
          priority: 'none',
          reminderSent: false,
          recurrence: 'none',
        },
      ],
    );
    mocks.setQueryData(['todos', 'list-b'], []);

    const failPromise = saveEditedTask(task, { text: 'Broken edit', listId: 'list-b' });
    await vi.waitFor(() => {
      expect(mocks.apiClient.put).toHaveBeenCalledTimes(2);
    });
    rejectEdit(new Error('Save failed'));
    await expect(failPromise).rejects.toThrow('Save failed');

    expect((mocks.getQueryData(['todos', 'all']) as SmartViewTask[])[0].text).toBe('Old title');
    expect((mocks.getQueryData(['todos', 'all']) as SmartViewTask[])[0].listId).toBe('list-a');
    expect(mocks.getQueryData(['todos', 'list-a']) as { id: string }[]).toHaveLength(1);
    expect(mocks.getQueryData(['todos', 'list-b']) as { id: string }[]).toHaveLength(0);
    expect(mocks.triggerErrorHaptic).toHaveBeenCalledWith(true);
    expect(mocks.showError).toHaveBeenCalledWith('Save failed');
  });

  it('rescheduleOverdue optimistically moves overdue tasks out of Overdue before API resolves and rolls back on failure', async () => {
    let resolveResched!: (value: { updatedCount: number }) => void;
    mocks.rescheduleOverdue.mockReturnValueOnce(
      new Promise((res) => {
        resolveResched = res;
      }),
    );

    const oldReminder = Date.UTC(2020, 0, 1, 9, 0, 0);
    const overdueTask: SmartViewTask = {
      id: 'ov-1',
      listId: 'list-ov',
      listName: 'Inbox',
      text: 'Overdue item',
      completed: false,
      reminderAt: oldReminder,
      canEdit: true,
    };
    mocks.setQueryData(['todos', 'all'], [overdueTask]);
    mocks.setQueryData(
      ['todos', 'list-ov'],
      [
        {
          id: 'ov-1',
          listId: 'list-ov',
          text: 'Overdue item',
          completed: false,
          createdAt: 1,
          priority: 'none',
          reminderAt: oldReminder,
          reminderSent: false,
          recurrence: 'none',
        },
      ],
    );

    const hook = useSmartViews();
    const reschedPending = hook.rescheduleOverdue('tomorrow');

    const optAll = mocks.getQueryData(['todos', 'all']) as SmartViewTask[];
    const optList = mocks.getQueryData(['todos', 'list-ov']) as {
      id: string;
      reminderAt?: number;
    }[];
    expect(optAll[0].reminderAt).toBeGreaterThan(oldReminder);
    expect(optList[0].reminderAt).toBeGreaterThan(oldReminder);

    await vi.waitFor(() => {
      expect(mocks.rescheduleOverdue).toHaveBeenCalledTimes(1);
    });
    resolveResched({ updatedCount: 1 });
    await reschedPending;
    expect(mocks.showSuccess).toHaveBeenCalledWith('Rescheduled 1 overdue task to Tomorrow');

    // Failure rollback
    let rejectResched!: (err: Error) => void;
    mocks.rescheduleOverdue.mockReturnValueOnce(
      new Promise((_res, rej) => {
        rejectResched = rej;
      }),
    );
    mocks.setQueryData(['todos', 'all'], [overdueTask]);
    mocks.setQueryData(
      ['todos', 'list-ov'],
      [
        {
          id: 'ov-1',
          listId: 'list-ov',
          text: 'Overdue item',
          completed: false,
          createdAt: 1,
          priority: 'none',
          reminderAt: oldReminder,
          reminderSent: false,
          recurrence: 'none',
        },
      ],
    );

    mocks.resetHookCursor();
    const hook2 = useSmartViews();
    const failPending = hook2.rescheduleOverdue('today');
    await vi.waitFor(() => {
      expect(mocks.rescheduleOverdue).toHaveBeenCalledTimes(2);
    });
    rejectResched(new Error('Reschedule failed'));
    await failPending;

    expect((mocks.getQueryData(['todos', 'all']) as SmartViewTask[])[0].reminderAt).toBe(
      oldReminder,
    );
    expect(
      (mocks.getQueryData(['todos', 'list-ov']) as { reminderAt?: number }[])[0].reminderAt,
    ).toBe(oldReminder);
    expect(mocks.triggerErrorHaptic).toHaveBeenCalledWith(true);
    expect(mocks.showError).toHaveBeenCalledWith('Reschedule failed');
  });
});

describe('mobile SmartViewPane Phase 6 (#446, #295, Selection Mode)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resetHooks();
  });

  it('renders Today/Tomorrow quick-schedule pills only on editable unscheduled tasks outside selection mode', () => {
    const editableTask: SmartViewTask = {
      id: 'u-1',
      listId: 'l-1',
      listName: 'Inbox',
      text: 'Unscheduled editable',
      completed: false,
      reminderAt: null,
      canEdit: true,
    };
    const readOnlyTask: SmartViewTask = {
      id: 'u-2',
      listId: 'l-2',
      listName: 'Shared',
      text: 'Unscheduled read-only',
      completed: false,
      reminderAt: null,
      canEdit: false,
    };
    const onQuickSchedule = vi.fn();

    const tree = SmartViewPane({
      kind: 'unscheduled',
      tasks: [editableTask, readOnlyTask],
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
      onQuickSchedule,
    });

    const todayBtn = findFirst(tree, (n) => n.props.testID === 'smart-view-quick-today-u-1');
    const tomorrowBtn = findFirst(tree, (n) => n.props.testID === 'smart-view-quick-tomorrow-u-1');
    expect(todayBtn).not.toBeNull();
    expect(tomorrowBtn).not.toBeNull();
    expect(findFirst(tree, (n) => n.props.testID === 'smart-view-quick-today-u-2')).toBeNull();

    (todayBtn!.props.onPress as () => void)();
    (tomorrowBtn!.props.onPress as () => void)();
    expect(onQuickSchedule).toHaveBeenNthCalledWith(1, editableTask, 'today');
    expect(onQuickSchedule).toHaveBeenNthCalledWith(2, editableTask, 'tomorrow');

    // Enter Selection Mode and re-render: quick-schedule pills should be hidden
    const selectBtn = findFirst(tree, (n) => n.props.testID === 'smart-view-select-mode-btn');
    expect(selectBtn).not.toBeNull();
    (selectBtn!.props.onPress as () => void)();

    mocks.resetHookCursor();
    const selectionTree = SmartViewPane({
      kind: 'unscheduled',
      tasks: [editableTask, readOnlyTask],
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
      onQuickSchedule,
    });
    expect(
      findFirst(selectionTree, (n) => n.props.testID === 'smart-view-quick-today-u-1'),
    ).toBeNull();
  });

  it('expands inline subtasks, shows 1/2 subtasks count, and guards subtask actions in Selection Mode', () => {
    const parent: SmartViewTask = {
      id: 'p-1',
      listId: 'l-1',
      listName: 'Work',
      text: 'Parent task',
      completed: false,
      canEdit: true,
    };
    const sub1: SmartViewTask = {
      id: 's-1',
      listId: 'l-1',
      listName: 'Work',
      text: 'Subtask 1',
      completed: true,
      parentId: 'p-1',
      canEdit: true,
    };
    const sub2: SmartViewTask = {
      id: 's-2',
      listId: 'l-1',
      listName: 'Work',
      text: 'Subtask 2',
      completed: false,
      parentId: 'p-1',
      canEdit: true,
    };
    const onToggleComplete = vi.fn();
    const onEditTask = vi.fn();

    const tree = SmartViewPane({
      kind: 'today',
      tasks: [parent],
      subtasksByParentId: { 'p-1': [sub1, sub2] },
      onSelectList: vi.fn(),
      onToggleComplete,
      onEditTask,
      onToggleTimer: vi.fn(),
    });

    const togglePill = findFirst(tree, (n) => n.props.testID === 'smart-view-subtasks-toggle-p-1');
    expect(togglePill).not.toBeNull();
    expect(collectText(togglePill)).toContain('1/2 subtasks');
    expect(findFirst(tree, (n) => n.props.testID === 'smart-view-subtasks-list-p-1')).toBeNull();

    // Expand subtasks
    (togglePill!.props.onPress as () => void)();
    mocks.resetHookCursor();
    const expandedTree = SmartViewPane({
      kind: 'today',
      tasks: [parent],
      subtasksByParentId: { 'p-1': [sub1, sub2] },
      onSelectList: vi.fn(),
      onToggleComplete,
      onEditTask,
      onToggleTimer: vi.fn(),
    });

    expect(
      findFirst(expandedTree, (n) => n.props.testID === 'smart-view-subtasks-list-p-1'),
    ).not.toBeNull();
    const subComplete = findFirst(
      expandedTree,
      (n) => n.props.testID === 'smart-view-subtask-complete-s-2',
    );
    const subTitle = findFirst(
      expandedTree,
      (n) => n.props.testID === 'smart-view-subtask-title-s-2',
    );
    expect(subComplete?.props.disabled).toBe(false);
    (subComplete!.props.onPress as () => void)();
    expect(onToggleComplete).toHaveBeenCalledWith(sub2);
    (subTitle!.props.onPress as () => void)();
    expect(onEditTask).toHaveBeenCalledWith(sub2);

    // Enter Selection Mode: subtask checkbox should be disabled and title tap should no-op
    onEditTask.mockClear();
    const selectBtn = findFirst(
      expandedTree,
      (n) => n.props.testID === 'smart-view-select-mode-btn',
    );
    (selectBtn!.props.onPress as () => void)();
    mocks.resetHookCursor();
    const selectionTree = SmartViewPane({
      kind: 'today',
      tasks: [parent],
      subtasksByParentId: { 'p-1': [sub1, sub2] },
      onSelectList: vi.fn(),
      onToggleComplete,
      onEditTask,
      onToggleTimer: vi.fn(),
    });

    const subCompleteInSelection = findFirst(
      selectionTree,
      (n) => n.props.testID === 'smart-view-subtask-complete-s-2',
    );
    const subTitleInSelection = findFirst(
      selectionTree,
      (n) => n.props.testID === 'smart-view-subtask-title-s-2',
    );
    expect(subCompleteInSelection?.props.disabled).toBe(true);
    expect(subTitleInSelection?.props.disabled).toBe(true);
    (subTitleInSelection!.props.onPress as () => void)();
    expect(onEditTask).not.toHaveBeenCalled();
  });

  it('filters Bulk Move destination lists for single-list vs multi-list selections', () => {
    const lists = [
      { id: 'l-1', name: 'Inbox' },
      { id: 'l-2', name: 'Work' },
      { id: 'l-3', name: 'Home' },
    ];
    expect(filterSmartViewMoveLists(lists, [{ listId: 'l-1' }, { listId: 'l-1' }])).toEqual([
      { id: 'l-2', name: 'Work' },
      { id: 'l-3', name: 'Home' },
    ]);
    expect(filterSmartViewMoveLists(lists, [{ listId: 'l-1' }, { listId: 'l-2' }])).toEqual(lists);
  });

  it('summarizes Bulk Delete targets with direct vs request counts and subtasksByParentId', () => {
    const directParent: SmartViewTask = {
      id: 'd-1',
      listId: 'l-1',
      listName: 'Inbox',
      text: 'Direct',
      completed: false,
      canDeleteDirectly: true,
    };
    const requestParent: SmartViewTask = {
      id: 'r-1',
      listId: 'l-2',
      listName: 'Shared',
      text: 'Request',
      completed: false,
      canDeleteDirectly: false,
      isOwner: false,
    };
    const summary = summarizeSmartViewBulkDeleteTargets([directParent, requestParent], {
      'd-1': [
        {
          id: 's-1',
          listId: 'l-1',
          listName: 'Inbox',
          text: 'Sub 1',
          completed: false,
          parentId: 'd-1',
        },
        {
          id: 's-2',
          listId: 'l-1',
          listName: 'Inbox',
          text: 'Sub 2',
          completed: false,
          parentId: 'd-1',
        },
      ],
    });

    expect(summary).toEqual({
      directCount: 1,
      requestCount: 1,
      subtaskCount: 2,
      totalCount: 2,
    });
  });

  it('counts cached fallback tasks with isOwner: true and undefined canDeleteDirectly as directCount', () => {
    const fallbackOwnedTask: SmartViewTask = {
      id: 'fb-1',
      listId: 'l-1',
      listName: 'Inbox',
      text: 'Cached owned task',
      completed: false,
      canEdit: true,
      isOwner: true,
      canDeleteDirectly: undefined,
    };
    const fallbackSharedTask: SmartViewTask = {
      id: 'fb-2',
      listId: 'l-2',
      listName: 'Shared',
      text: 'Cached shared task',
      completed: false,
      canEdit: true,
      isOwner: false,
      canDeleteDirectly: undefined,
    };

    const summary = summarizeSmartViewBulkDeleteTargets([fallbackOwnedTask, fallbackSharedTask]);

    expect(summary).toEqual({
      directCount: 1,
      requestCount: 1,
      subtaskCount: 0,
      totalCount: 2,
    });
  });

  it('sets comfortable hitSlop on task and subtask checkboxes and forwards presses on tasks with subtasks in Unscheduled', () => {
    const parent: SmartViewTask = {
      id: 'u-parent',
      listId: 'l-1',
      listName: 'Inbox',
      text: 'Parent with subtasks',
      completed: false,
      reminderAt: null,
      canEdit: true,
    };
    const sub: SmartViewTask = {
      id: 'u-sub-1',
      listId: 'l-1',
      listName: 'Inbox',
      text: 'Open subtask',
      completed: false,
      parentId: 'u-parent',
      canEdit: true,
    };
    const onToggleComplete = vi.fn();

    const tree = SmartViewPane({
      kind: 'unscheduled',
      tasks: [parent],
      subtasksByParentId: { 'u-parent': [sub] },
      onSelectList: vi.fn(),
      onToggleComplete,
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
    });

    const mainCheckbox = findFirst(tree, (n) => n.props.testID === 'smart-view-complete-u-parent');
    expect(mainCheckbox).not.toBeNull();
    expect(mainCheckbox!.props.hitSlop).toEqual({
      top: 10,
      bottom: 10,
      left: 10,
      right: 10,
    });
    (mainCheckbox!.props.onPress as () => void)();
    expect(onToggleComplete).toHaveBeenCalledWith(parent);

    // Expand inline subtasks and verify subtask checkbox hitSlop
    const expandPill = findFirst(
      tree,
      (n) => n.props.testID === 'smart-view-subtasks-toggle-u-parent',
    );
    (expandPill!.props.onPress as () => void)();
    mocks.resetHookCursor();
    const expandedTree = SmartViewPane({
      kind: 'unscheduled',
      tasks: [parent],
      subtasksByParentId: { 'u-parent': [sub] },
      onSelectList: vi.fn(),
      onToggleComplete,
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
    });

    const subCheckbox = findFirst(
      expandedTree,
      (n) => n.props.testID === 'smart-view-subtask-complete-u-sub-1',
    );
    expect(subCheckbox).not.toBeNull();
    expect(subCheckbox!.props.hitSlop).toEqual({
      top: 10,
      bottom: 10,
      left: 10,
      right: 10,
    });
    (subCheckbox!.props.onPress as () => void)();
    expect(onToggleComplete).toHaveBeenCalledWith(sub);
  });
});

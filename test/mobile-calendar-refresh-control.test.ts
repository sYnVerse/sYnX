import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFirst } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__DEV__ = false;

  let hookStates: unknown[] = [];
  let hookIndex = 0;
  let refIndex = 0;
  let effectIndex = 0;
  let effectDeps: (unknown[] | undefined)[] = [];
  const refs: { current: unknown }[] = [];

  const isSameDeps = (a?: unknown[], b?: unknown[]) => {
    if (!a || !b) return false;
    if (a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  };

  const resetHooks = () => {
    hookStates = [];
    hookIndex = 0;
    refIndex = 0;
    effectIndex = 0;
    effectDeps = [];
    refs.length = 0;
  };
  const resetCursor = () => {
    hookIndex = 0;
    refIndex = 0;
    effectIndex = 0;
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(init: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] =
          typeof next === 'function' ? (next as (prev: T) => T)(hookStates[idx] as T) : next;
      };
      return [hookStates[idx] as T, setState] as const;
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T>(fn: T) => fn,
    useRef: <T>(init: T) => {
      const idx = refIndex++;
      if (!(idx in refs)) {
        refs[idx] = { current: init };
      }
      return refs[idx] as { current: T };
    },
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
      const idx = effectIndex++;
      const prev = effectDeps[idx];
      if (!(idx in effectDeps) || !isSameDeps(prev, deps)) {
        effectDeps[idx] = deps;
        fn();
      }
    },
  };
  react.default = react;

  const Stub = function Stub() {
    return null;
  };
  const FlatList = function FlatList() {
    return null;
  };
  const RefreshControl = function RefreshControl() {
    return null;
  };

  const queryState = {
    isRefetching: false,
    todos: [] as Array<Record<string, unknown>>,
    refetch: vi.fn(async () => ({})),
  };

  return {
    resetHooks,
    resetCursor,
    jsxRuntime,
    react,
    Stub,
    FlatList,
    RefreshControl,
    queryState,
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
vi.mock('react-native', () => ({
  ActivityIndicator: mocks.Stub,
  View: mocks.Stub,
  Text: mocks.Stub,
  FlatList: mocks.FlatList,
  ScrollView: mocks.Stub,
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1 },
  TouchableOpacity: mocks.Stub,
  RefreshControl: mocks.RefreshControl,
}));
vi.mock('react-native-calendars', () => ({
  Calendar: mocks.Stub,
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
    const key = queryKey[0];
    if (key === 'list_meta') {
      return {
        data: { id: 'list-1', name: 'Work', canEdit: true, isOwner: true, shareMode: 'private' },
      };
    }
    if (key === 'todos') {
      return {
        data: mocks.queryState.todos,
        isRefetching: mocks.queryState.isRefetching,
        refetch: mocks.queryState.refetch,
        isError: false,
        error: null,
      };
    }
    return { data: undefined, refetch: vi.fn(async () => ({})) };
  },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('lucide-react-native', () => ({
  Clock: mocks.Stub,
  Check: mocks.Stub,
  ChevronDown: mocks.Stub,
  ChevronRight: mocks.Stub,
  Calendar: mocks.Stub,
  Plus: mocks.Stub,
  Bell: mocks.Stub,
  Flag: mocks.Stub,
}));
vi.mock('../mobile/src/api/callMobileApi', () => ({ callMobileApi: vi.fn() }));
vi.mock('../mobile/src/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'user-1' } }),
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    resolvedMode: 'dark',
    hapticsEnabled: false,
    isChristmasTheme: false,
    theme: {
      accent: '#6366f1',
      bg: '#0f172a',
      cardBg: '#1e293b',
      cardBorder: '#334155',
      surface: '#1e293b',
      textMuted: '#94a3b8',
      textPrimary: '#f8fafc',
      danger: '#ef4444',
    },
  }),
}));
vi.mock('../mobile/src/hooks/useTimeStats', () => ({
  useTimeStats: () => ({ data: undefined }),
}));
vi.mock('../mobile/src/hooks/useTimeFormatPreference', () => ({
  useTimeFormatPreference: () => ({ use24Hour: false }),
}));
vi.mock('../mobile/src/components/TaskModal', () => ({ TaskModal: mocks.Stub }));
vi.mock('../mobile/src/components/ListPermissionBanner', () => ({
  ListPermissionBanner: mocks.Stub,
}));
vi.mock('../mobile/src/utils/feedback', () => ({
  getErrorMessage: () => 'error',
  triggerImpactHaptic: vi.fn(),
}));
vi.mock('../mobile/src/hooks/useSetTodoCompleted', () => ({
  useSetTodoCompleted: () => ({
    setCompleted: vi.fn(),
    isPendingId: () => false,
    isSlowPendingId: () => false,
  }),
}));
vi.mock('../mobile/src/hooks/useTaskMutations', () => ({
  useTaskMutations: () => ({ createMutation: { mutate: vi.fn(), isPending: false } }),
}));
vi.mock('../mobile/src/hooks/useResponsiveLayout', () => ({
  useResponsiveLayout: () => ({
    width: 390,
    isTwoPane: false,
    isTabletop: false,
    paneGap: 0,
  }),
}));

import { CalendarScreen } from '../mobile/src/screens/CalendarScreen';

function renderCalendarScreen(listId: string = 'list-1') {
  mocks.resetCursor();
  return CalendarScreen({ listId }) as {
    type: unknown;
    props: Record<string, unknown>;
    key: unknown;
  };
}

function getRefreshControlProps(tree: {
  type: unknown;
  props: Record<string, unknown>;
  key: unknown;
}) {
  const flatList = findFirst(tree, (n) => n.type === mocks.FlatList)!;
  const control = flatList.props.refreshControl as {
    props: { refreshing: boolean; onRefresh: () => void };
  };
  return control.props;
}

describe('CalendarScreen RefreshControl (#562)', () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.queryState.isRefetching = false;
    mocks.queryState.todos = [];
    mocks.queryState.refetch.mockReset().mockResolvedValue({});
  });

  it('stays false during background isRefetching and toggles only during explicit onRefresh', async () => {
    mocks.queryState.isRefetching = true;
    const bgControl = getRefreshControlProps(renderCalendarScreen());
    expect(bgControl.refreshing).toBe(false);
    mocks.queryState.refetch.mockClear();

    mocks.queryState.isRefetching = false;
    let resolveRefetch!: () => void;
    mocks.queryState.refetch.mockImplementationOnce(
      () =>
        new Promise<Record<string, never>>((resolve) => {
          resolveRefetch = () => resolve({});
        }),
    );

    bgControl.onRefresh();
    expect(mocks.queryState.refetch).toHaveBeenCalledTimes(1);
    expect(getRefreshControlProps(renderCalendarScreen()).refreshing).toBe(true);

    resolveRefetch();
    await Promise.resolve();
    await Promise.resolve();
    expect(getRefreshControlProps(renderCalendarScreen()).refreshing).toBe(false);
  });

  it('resets refreshing to false in finally even if refetch rejects', async () => {
    const control = getRefreshControlProps(renderCalendarScreen());
    let triggerReject!: () => void;
    mocks.queryState.refetch.mockImplementationOnce(
      () =>
        new Promise<Record<string, never>>((_resolve, reject) => {
          triggerReject = () => reject(new Error('network failed'));
        }),
    );

    control.onRefresh();
    expect(getRefreshControlProps(renderCalendarScreen()).refreshing).toBe(true);

    const onUnhandled = () => {};
    process.once('unhandledRejection', onUnhandled);
    triggerReject();
    await new Promise((r) => setTimeout(r, 0));
    process.removeListener('unhandledRejection', onUnhandled);

    expect(getRefreshControlProps(renderCalendarScreen()).refreshing).toBe(false);
  });
});

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

type TestNode = { type: unknown; props: Record<string, unknown>; key: unknown };

function seedCompletedFilterTodos() {
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0);
  const todayReminder = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    14,
    0,
    0,
  ).getTime();
  mocks.queryState.todos = [
    { id: 't-active', text: 'Active dated', completed: false, reminderAt: todayReminder },
    { id: 't-done', text: 'Done dated', completed: true, reminderAt: todayReminder },
    { id: 't-undated-active', text: 'Active undated', completed: false, reminderAt: null },
    { id: 't-undated-done', text: 'Done undated', completed: true, reminderAt: null },
    {
      id: 't-tomorrow-done',
      text: 'Done tomorrow',
      completed: true,
      reminderAt: tomorrow.getTime(),
    },
  ];
  return { todayKey: toLocalDateKey(now), tomorrowKey: toLocalDateKey(tomorrow) };
}

function getFooterToggle(tree: TestNode) {
  const flatList = findFirst(tree, (n) => n.type === mocks.FlatList)!;
  const footer = flatList.props.ListFooterComponent as TestNode;
  const toggle = findFirst(footer, (n) => n.props?.testID === 'calendar-completed-toggle')!;
  return { flatList, footer, toggle };
}

function getMarkedDates(tree: TestNode) {
  const calendar = findFirst(
    tree,
    (n) => typeof n.props?.markedDates === 'object' && n.props?.markedDates !== null,
  )!;
  return calendar.props.markedDates as Record<string, { marked?: boolean; selected?: boolean }>;
}

describe('CalendarScreen completed task filtering (#602)', () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.queryState.isRefetching = false;
    mocks.queryState.refetch.mockReset().mockResolvedValue({});
  });

  it('excludes completed tasks from markedDates and default schedule', () => {
    const { todayKey, tomorrowKey } = seedCompletedFilterTodos();
    const tree = renderCalendarScreen();
    const markedDates = getMarkedDates(tree);
    expect(markedDates[tomorrowKey]?.marked).toBeUndefined();
    expect(markedDates[todayKey]?.marked).toBe(true);
    expect(markedDates[todayKey]?.selected).toBe(true);

    const { flatList, footer, toggle } = getFooterToggle(tree);
    const activeIds = (flatList.props.data as Array<{ id: string }>).map((t) => t.id);
    expect(activeIds).toEqual(['t-active', 't-undated-active']);
    expect(toggle.props.accessibilityState).toEqual({ expanded: false });
    expect(toggle.props.accessibilityLabel).toBe('Completed tasks, 1');
    expect(findFirst(footer, (n) => n.props?.children === 'Done dated')).toBeNull();
  });

  it('expands Completed (N) on tap to reveal only completed tasks for the selected date', () => {
    seedCompletedFilterTodos();
    const initial = getFooterToggle(renderCalendarScreen());
    (initial.toggle.props.onPress as () => void)();

    const expanded = getFooterToggle(renderCalendarScreen());
    expect(expanded.toggle.props.accessibilityState).toEqual({ expanded: true });
    expect(findFirst(expanded.footer, (n) => n.props?.children === 'Done dated')).toBeTruthy();
    expect(findFirst(expanded.footer, (n) => n.props?.children === 'Done undated')).toBeNull();
    expect(findFirst(expanded.footer, (n) => n.props?.children === 'Done tomorrow')).toBeNull();
  });

  it('collapses Completed (N) when switching selectedDate or listId', () => {
    const { tomorrowKey } = seedCompletedFilterTodos();
    const initial = getFooterToggle(renderCalendarScreen('list-1'));
    (initial.toggle.props.onPress as () => void)();
    expect(getFooterToggle(renderCalendarScreen('list-1')).toggle.props.accessibilityState).toEqual(
      { expanded: true },
    );

    // Switching selectedDate collapses Completed (N)
    const calendar = findFirst(
      renderCalendarScreen('list-1'),
      (n) => typeof n.props?.onDayPress === 'function',
    )!;
    (calendar.props.onDayPress as (day: { dateString: string }) => void)({
      dateString: tomorrowKey,
    });
    renderCalendarScreen('list-1');
    expect(getFooterToggle(renderCalendarScreen('list-1')).toggle.props.accessibilityState).toEqual(
      { expanded: false },
    );

    // Re-expand, then switching listId collapses Completed (N)
    (getFooterToggle(renderCalendarScreen('list-1')).toggle.props.onPress as () => void)();
    expect(getFooterToggle(renderCalendarScreen('list-1')).toggle.props.accessibilityState).toEqual(
      { expanded: true },
    );
    renderCalendarScreen('list-2');
    expect(getFooterToggle(renderCalendarScreen('list-2')).toggle.props.accessibilityState).toEqual(
      { expanded: false },
    );
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findFirst } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    writable: true,
    configurable: true,
  });

  let hookStates: unknown[] = [];
  let hookIndex = 0;
  let refIndex = 0;
  let effectIndex = 0;
  let effectDeps: (unknown[] | undefined)[] = [];
  const refs: unknown[] = [];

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
        hookStates[idx] = typeof init === 'function' ? Reflect.apply(init, undefined, []) : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [hookStates[idx]]) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T>(fn: T) => fn,
    useRef: (init: unknown) => {
      const idx = refIndex++;
      if (!(idx in refs)) {
        refs[idx] = { current: init };
      }
      return refs[idx];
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

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function renderCalendarScreen(listId: string = 'list-1'): unknown {
  mocks.resetCursor();
  return CalendarScreen({ listId });
}

function getRefreshControlProps(tree: unknown): { refreshing: boolean; onRefresh: () => void } {
  const flatList = findFirst(tree, (n) => n.type === mocks.FlatList);
  const control = flatList?.props.refreshControl;
  if (!isObjectRecord(control) || !isObjectRecord(control.props)) {
    throw new Error('Expected FlatList refreshControl with props');
  }
  const { refreshing, onRefresh } = control.props;
  if (typeof refreshing !== 'boolean' || typeof onRefresh !== 'function') {
    throw new Error('Expected refreshControl refreshing boolean and onRefresh callback');
  }
  return {
    refreshing,
    onRefresh: () => {
      Reflect.apply(onRefresh, undefined, []);
    },
  };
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

function getFooterToggle(tree: unknown) {
  const flatList = findFirst(tree, (n) => n.type === mocks.FlatList);
  if (!flatList) throw new Error('Expected FlatList in CalendarScreen');
  const footer = flatList.props.ListFooterComponent;
  const toggle = findFirst(footer, (n) => n.props.testID === 'calendar-completed-toggle');
  if (!toggle) throw new Error('Expected calendar-completed-toggle in footer');
  return { flatList, footer, toggle };
}

function getMarkedDates(tree: unknown): Record<string, { marked?: boolean; selected?: boolean }> {
  const calendar = findFirst(tree, (n) => isObjectRecord(n.props.markedDates));
  if (!calendar || !isObjectRecord(calendar.props.markedDates)) {
    throw new Error('Expected Calendar with markedDates');
  }
  const result: Record<string, { marked?: boolean; selected?: boolean }> = {};
  for (const [key, val] of Object.entries(calendar.props.markedDates)) {
    if (isObjectRecord(val)) {
      result[key] = {
        marked: typeof val.marked === 'boolean' ? val.marked : undefined,
        selected: typeof val.selected === 'boolean' ? val.selected : undefined,
      };
    }
  }
  return result;
}

function invokeNoArg(fn: unknown): void {
  if (typeof fn !== 'function') throw new Error('Expected callback function');
  Reflect.apply(fn, undefined, []);
}

function invokeOneArg(fn: unknown, arg: unknown): void {
  if (typeof fn !== 'function') throw new Error('Expected callback function');
  Reflect.apply(fn, undefined, [arg]);
}

function readRowIds(data: unknown): string[] {
  if (!Array.isArray(data)) throw new Error('Expected FlatList data array');
  return data.map((item) => {
    if (!isObjectRecord(item) || typeof item.id !== 'string') {
      throw new Error('Expected row item with string id');
    }
    return item.id;
  });
}

describe('CalendarScreen completed task filtering (#602)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
    mocks.resetHooks();
    mocks.queryState.isRefetching = false;
    mocks.queryState.refetch.mockReset().mockResolvedValue({});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('excludes completed tasks from markedDates and default schedule', () => {
    const { todayKey, tomorrowKey } = seedCompletedFilterTodos();
    const tree = renderCalendarScreen();
    const markedDates = getMarkedDates(tree);
    expect(markedDates[tomorrowKey]?.marked).toBeUndefined();
    expect(markedDates[todayKey]?.marked).toBe(true);
    expect(markedDates[todayKey]?.selected).toBe(true);

    const { flatList, footer, toggle } = getFooterToggle(tree);
    const activeIds = readRowIds(flatList.props.data);
    expect(activeIds).toEqual(['t-active', 't-undated-active']);
    expect(toggle.props.accessibilityState).toEqual({ expanded: false });
    expect(toggle.props.accessibilityLabel).toBe('Completed tasks, 1');
    expect(findFirst(footer, (n) => n.props.children === 'Done dated')).toBeNull();
  });

  it('expands Completed (N) on tap to reveal only completed tasks for the selected date', () => {
    seedCompletedFilterTodos();
    const initial = getFooterToggle(renderCalendarScreen());
    invokeNoArg(initial.toggle.props.onPress);

    const expanded = getFooterToggle(renderCalendarScreen());
    expect(expanded.toggle.props.accessibilityState).toEqual({ expanded: true });
    expect(findFirst(expanded.footer, (n) => n.props.children === 'Done dated')).toBeTruthy();
    expect(findFirst(expanded.footer, (n) => n.props.children === 'Done undated')).toBeNull();
    expect(findFirst(expanded.footer, (n) => n.props.children === 'Done tomorrow')).toBeNull();
  });

  it('collapses Completed (N) when switching selectedDate or listId', () => {
    const { tomorrowKey } = seedCompletedFilterTodos();
    const initial = getFooterToggle(renderCalendarScreen('list-1'));
    invokeNoArg(initial.toggle.props.onPress);
    expect(getFooterToggle(renderCalendarScreen('list-1')).toggle.props.accessibilityState).toEqual(
      { expanded: true },
    );

    // Switching selectedDate collapses Completed (N) on the same render
    const calendar = findFirst(
      renderCalendarScreen('list-1'),
      (n) => typeof n.props.onDayPress === 'function',
    );
    if (!calendar) throw new Error('Expected Calendar with onDayPress');
    invokeOneArg(calendar.props.onDayPress, { dateString: tomorrowKey });
    expect(getFooterToggle(renderCalendarScreen('list-1')).toggle.props.accessibilityState).toEqual(
      { expanded: false },
    );

    // Re-expand, then switching listId collapses Completed (N) on the same render
    invokeNoArg(getFooterToggle(renderCalendarScreen('list-1')).toggle.props.onPress);
    expect(getFooterToggle(renderCalendarScreen('list-1')).toggle.props.accessibilityState).toEqual(
      { expanded: true },
    );
    expect(getFooterToggle(renderCalendarScreen('list-2')).toggle.props.accessibilityState).toEqual(
      { expanded: false },
    );
  });
});

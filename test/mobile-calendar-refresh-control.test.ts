import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFirst } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    writable: true,
    configurable: true,
  });

  let hookStates: any[] = [];
  let hookIndex = 0;
  let refIndex = 0;
  const refs: any[] = [];

  const resetHooks = () => {
    hookStates = [];
    hookIndex = 0;
    refIndex = 0;
    refs.length = 0;
  };
  const resetCursor = () => {
    hookIndex = 0;
    refIndex = 0;
  };

  const isInitializer = <T>(value: T | (() => T)): value is () => T =>
    typeof value === 'function';
  const isUpdater = <T>(value: T | ((prev: T) => T)): value is (prev: T) => T =>
    typeof value === 'function';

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
        hookStates[idx] = isInitializer(init) ? init() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev: T = hookStates[idx];
        hookStates[idx] = isUpdater(next) ? next(prev) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T>(fn: T) => fn,
    useRef: <T>(init: T): { current: T } => {
      const idx = refIndex++;
      if (!(idx in refs)) {
        refs[idx] = { current: init };
      }
      return refs[idx];
    },
    useEffect: () => {},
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
        data: [],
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

function renderCalendarScreen(): unknown {
  mocks.resetCursor();
  return CalendarScreen({ listId: 'list-1' });
}

function getRefreshControlProps(tree: unknown): { refreshing: boolean; onRefresh: () => void } {
  const flatList = findFirst(tree, (n) => n.type === mocks.FlatList);
  const control = flatList?.props.refreshControl;
  if (
    typeof control !== 'object' ||
    control === null ||
    !('props' in control) ||
    typeof control.props !== 'object' ||
    control.props === null ||
    !('refreshing' in control.props) ||
    typeof control.props.refreshing !== 'boolean' ||
    !('onRefresh' in control.props) ||
    typeof control.props.onRefresh !== 'function'
  ) {
    throw new Error('Expected FlatList refreshControl with refreshing and onRefresh props');
  }
  const { refreshing, onRefresh } = control.props;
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
    mocks.queryState.refetch.mockReset().mockResolvedValue({});
  });

  it('stays false during background isRefetching and toggles only during explicit onRefresh', async () => {
    mocks.queryState.isRefetching = true;
    const bgControl = getRefreshControlProps(renderCalendarScreen());
    expect(bgControl.refreshing).toBe(false);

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

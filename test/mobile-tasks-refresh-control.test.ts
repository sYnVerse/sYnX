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
  const refs: { current: any }[] = [];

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
        const isInitFn = (value: T | (() => T)): value is () => T => typeof value === 'function';
        hookStates[idx] = isInitFn(init) ? init() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const isUpdater = (value: T | ((prev: T) => T)): value is (prev: T) => T =>
          typeof value === 'function';
        hookStates[idx] = isUpdater(next) ? next(hookStates[idx]) : next;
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
    useSyncExternalStore: <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ) => getSnapshot(),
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
  const icons = {
    ArrowUpDown: Stub,
    CheckSquare: Stub,
    ChevronDown: Stub,
    Search: Stub,
    Plus: Stub,
    FolderKanban: Stub,
    Pencil: Stub,
    X: Stub,
    Archive: Stub,
    MoreHorizontal: Stub,
    Cpu: Stub,
    Camera: Stub,
    FileText: Stub,
    FolderInput: Stub,
    ListChecks: Stub,
    Image: Stub,
    RefreshCw: Stub,
    Sparkles: Stub,
  };

  const queryState = {
    isRefetching: false,
    isFetching: false,
    isLoading: false,
    refetchListMeta: vi.fn(async () => ({})),
    refetchTodos: vi.fn(async () => ({})),
  };

  return {
    resetHooks,
    resetCursor,
    jsxRuntime,
    react,
    Stub,
    FlatList,
    RefreshControl,
    icons,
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
  View: mocks.Stub,
  Text: mocks.Stub,
  FlatList: mocks.FlatList,
  TouchableOpacity: mocks.Stub,
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {} },
  TextInput: mocks.Stub,
  RefreshControl: mocks.RefreshControl,
  Platform: { OS: 'android', select: (o: Record<string, unknown>) => o.android ?? o.default },
  ActivityIndicator: mocks.Stub,
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  ScrollView: mocks.Stub,
  Keyboard: { dismiss: () => {} },
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    invalidateQueries: vi.fn(),
    getQueryData: vi.fn(() => undefined),
    setQueryData: vi.fn(),
  }),
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
    const key = queryKey[0];
    if (key === 'list_meta') {
      return {
        data: {
          id: 'list-1',
          name: 'Tasks',
          ownerId: 'user-1',
          canEdit: true,
          isOwner: true,
          shareMode: 'private',
        },
        error: null,
        isLoading: false,
        isError: false,
        refetch: mocks.queryState.refetchListMeta,
      };
    }
    if (key === 'todos') {
      return {
        data: [{ id: 't-1', text: 'Buy milk', completed: false, createdAt: 1, priority: 'none' }],
        refetch: mocks.queryState.refetchTodos,
        isRefetching: mocks.queryState.isRefetching,
        isFetching: mocks.queryState.isFetching,
        isLoading: mocks.queryState.isLoading,
        isError: false,
        error: null,
      };
    }
    return { data: [], refetch: vi.fn(async () => ({})) };
  },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: vi.fn(async () => {}),
}));
vi.mock('lucide-react-native', () => mocks.icons);
vi.mock('../mobile/src/api/callMobileApi', () => ({ callMobileApi: vi.fn() }));
vi.mock('../mobile/src/api/client', () => ({
  getMobileOnlineStatus: () => true,
  rescheduleOverdue: vi.fn(),
}));
vi.mock('../mobile/src/utils/appAlert', () => ({ showAppAlert: vi.fn() }));
vi.mock('../mobile/src/components/OfflineQueueBanner', () => ({ OfflineQueueBanner: mocks.Stub }));
vi.mock('../mobile/src/components/TaskModal', () => ({ TaskModal: mocks.Stub }));
vi.mock('../mobile/src/components/TaskRow', () => ({ TaskRow: mocks.Stub }));
vi.mock('../mobile/src/components/BulkActionBar', () => ({ BulkActionBar: mocks.Stub }));
vi.mock('../mobile/src/components/CompletedSectionHeader', () => ({
  CompletedSectionHeader: mocks.Stub,
}));
vi.mock('../mobile/src/components/SkeletonLoader', () => ({ TaskCardSkeleton: mocks.Stub }));
vi.mock('../mobile/src/components/ListPermissionBanner', () => ({
  ListPermissionBanner: mocks.Stub,
}));
vi.mock('../mobile/src/components/ListAccessErrorState', () => ({
  ListAccessErrorState: mocks.Stub,
}));
vi.mock('../mobile/src/components/ListOptionsModal', () => ({ ListOptionsModal: mocks.Stub }));
vi.mock('../mobile/src/components/EditListModal', () => ({ EditListModal: mocks.Stub }));
vi.mock('../mobile/src/components/ShareListModal', () => ({ ShareListModal: mocks.Stub }));
vi.mock('../mobile/src/components/WishlistItemCard', () => ({ WishlistItemCard: mocks.Stub }));
vi.mock('../mobile/src/components/WishlistItemModal', () => ({ WishlistItemModal: mocks.Stub }));
vi.mock('../mobile/src/components/MobileModal', () => ({ MobileModal: mocks.Stub }));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    hapticsEnabled: false,
    resolvedMode: 'dark',
    theme: {
      accent: '#6366f1',
      accentLight: 'rgba(99,102,241,0.15)',
      badgeSuccessBg: '#dcfce7',
      badgeSuccessBorder: '#86efac',
      badgeSuccessFg: '#166534',
      bg: '#0f172a',
      cardBg: '#1e293b',
      cardBorder: '#334155',
      danger: '#ef4444',
      inputBg: '#1e293b',
      inputBorder: '#334155',
      inputPlaceholder: '#64748b',
      surface: '#1e293b',
      textMuted: '#94a3b8',
      textPrimary: '#f8fafc',
      textSecondary: '#cbd5e1',
    },
  }),
}));
vi.mock('../mobile/src/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'user-1', email: 'u@test.local' } }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({ showToast: vi.fn(), showError: vi.fn(), showSuccess: vi.fn() }),
}));
vi.mock('../mobile/src/hooks/useTaskSortPreferences', () => ({
  useTaskSortPreferences: () => ({ appDefault: 'manual', overrides: {} }),
}));
vi.mock('../mobile/src/services/archivePreferences', () => ({
  clearDismissedArchivePromptForList: vi.fn(),
  dismissArchivePromptForList: vi.fn(),
  useArchivePreferences: () => ({ archiveSuggestionsEnabled: false, dismissedListIds: new Set() }),
}));
vi.mock('../mobile/src/services/widgetPreferences', () => ({
  getPinnedWidgetConfig: vi.fn(async () => null),
  setPinnedWidgetConfig: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  syncActiveList: vi.fn(async () => {}),
  syncAllWidgets: vi.fn(async () => {}),
  syncPinnedList: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/hooks/useSetTodoCompleted', () => ({
  completeTaskFromRequest: vi.fn(),
  promptOpenSubtasksAlert: vi.fn(),
  useSetTodoCompleted: () => ({
    setCompleted: vi.fn(),
    isPendingId: () => false,
    isSlowPendingId: () => false,
  }),
}));
vi.mock('../mobile/src/hooks/useStartTodo', () => ({
  useStartTodo: () => ({ toggleStart: vi.fn(), isPendingId: () => false }),
}));
vi.mock('../mobile/src/hooks/useListMutations', () => ({
  useListMutations: () => ({
    archiveListMutation: { mutate: vi.fn(), isPending: false },
    unarchiveListMutation: { mutate: vi.fn(), isPending: false },
    deleteListMutation: { mutate: vi.fn(), isPending: false },
    removeSharedMutation: { mutate: vi.fn(), isPending: false },
    updateListMutation: { mutate: vi.fn(), isPending: false },
  }),
}));
vi.mock('../mobile/src/hooks/useTaskMutations', () => ({
  useTaskMutations: () => ({
    createMutation: { mutate: vi.fn(), isPending: false },
    updateMutation: { mutate: vi.fn(), isPending: false },
    deleteMutation: { mutate: vi.fn(), isPending: false },
    reorderMutation: { mutate: vi.fn(), isPending: false },
  }),
}));
vi.mock('../mobile/src/hooks/useModalDraftRecovery', () => ({
  useModalDraftRecovery: () => ({
    recoveredDrafts: [],
    hasRecoveredDraftForTodo: () => false,
    refreshRecoveredDrafts: vi.fn(),
    clearRecoveredDraft: vi.fn(),
  }),
}));
vi.mock('../mobile/src/hooks/useTaskSelection', () => ({
  useTaskSelection: () => ({
    isSelectionMode: false,
    selectedIds: new Set<string>(),
    selectedCount: 0,
    toggleSelect: vi.fn(),
    enterSelectionMode: vi.fn(),
    exitSelectionMode: vi.fn(),
    selectAll: vi.fn(),
    clearSelection: vi.fn(),
  }),
}));
vi.mock('../mobile/src/utils/feedback', () => ({
  getErrorMessage: () => 'error',
  triggerImpactHaptic: vi.fn(),
  triggerErrorHaptic: vi.fn(),
}));

import { TasksScreen } from '../mobile/src/screens/TasksScreen';

function renderTasksScreen() {
  mocks.resetCursor();
  return TasksScreen({ listId: 'list-1' });
}

function getRefreshControlProps(tree: unknown): { refreshing: boolean; onRefresh: () => void } {
  const flatList = findFirst(tree, (n) => n.type === mocks.FlatList);
  const control = flatList?.props.refreshControl;
  if (
    !control ||
    typeof control !== 'object' ||
    !('props' in control) ||
    !control.props ||
    typeof control.props !== 'object' ||
    !('refreshing' in control.props) ||
    typeof control.props.refreshing !== 'boolean' ||
    !('onRefresh' in control.props) ||
    typeof control.props.onRefresh !== 'function'
  ) {
    throw new Error('Expected FlatList refreshControl with refreshing and onRefresh props');
  }
  const { refreshing, onRefresh } = control.props;
  return { refreshing, onRefresh: () => Reflect.apply(onRefresh, control.props, []) };
}

describe('TasksScreen RefreshControl (#562)', () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.queryState.isRefetching = false;
    mocks.queryState.isFetching = false;
    mocks.queryState.isLoading = false;
    mocks.queryState.refetchListMeta.mockReset().mockResolvedValue({});
    mocks.queryState.refetchTodos.mockReset().mockResolvedValue({});
  });

  it('stays false during background isRefetching/isFetching and toggles only during explicit onRefresh', async () => {
    mocks.queryState.isRefetching = true;
    mocks.queryState.isFetching = true;
    mocks.queryState.isLoading = false;
    const bgControl = getRefreshControlProps(renderTasksScreen());
    expect(bgControl.refreshing).toBe(false);

    mocks.queryState.isRefetching = false;
    mocks.queryState.isFetching = false;
    let resolveMeta!: () => void;
    let resolveTodos!: () => void;
    mocks.queryState.refetchListMeta.mockImplementationOnce(
      () =>
        new Promise<Record<string, never>>((resolve) => {
          resolveMeta = () => resolve({});
        }),
    );
    mocks.queryState.refetchTodos.mockImplementationOnce(
      () =>
        new Promise<Record<string, never>>((resolve) => {
          resolveTodos = () => resolve({});
        }),
    );

    bgControl.onRefresh();
    expect(mocks.queryState.refetchListMeta).toHaveBeenCalledTimes(1);
    expect(mocks.queryState.refetchTodos).toHaveBeenCalledTimes(1);
    expect(getRefreshControlProps(renderTasksScreen()).refreshing).toBe(true);

    resolveMeta();
    await Promise.resolve();
    expect(getRefreshControlProps(renderTasksScreen()).refreshing).toBe(true);

    resolveTodos();
    await Promise.resolve();
    await Promise.resolve();
    expect(getRefreshControlProps(renderTasksScreen()).refreshing).toBe(false);
  });

  it('resets refreshing to false in finally even if a refetch rejects', async () => {
    const control = getRefreshControlProps(renderTasksScreen());
    let triggerReject!: () => void;
    mocks.queryState.refetchTodos.mockImplementationOnce(
      () =>
        new Promise<Record<string, never>>((_resolve, reject) => {
          triggerReject = () => reject(new Error('network failed'));
        }),
    );

    control.onRefresh();
    expect(getRefreshControlProps(renderTasksScreen()).refreshing).toBe(true);

    const onUnhandled = () => {};
    process.once('unhandledRejection', onUnhandled);
    triggerReject();
    await new Promise((r) => setTimeout(r, 0));
    process.removeListener('unhandledRejection', onUnhandled);

    expect(getRefreshControlProps(renderTasksScreen()).refreshing).toBe(false);
  });
});

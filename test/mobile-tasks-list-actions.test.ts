import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invokeProp } from './helpers/jsxTree';

type DeleteResult = { id: string; pendingApproval: boolean; message?: string };
type CapturedListOptions = {
  onArchiveSuccess?: (id: string) => void | Promise<void>;
  onDeleteSuccess?: (result: DeleteResult) => void | Promise<void>;
};

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    configurable: true,
    writable: true,
  });

  let hookStates: any[] = [];
  let hookIndex = 0;
  let refIndex = 0;
  const refs: { current: any }[] = [];

  function isInitializer<T>(value: T | (() => T)): value is () => T {
    return typeof value === 'function';
  }
  function isUpdater<T>(value: T | ((prev: T) => T)): value is (prev: T) => T {
    return typeof value === 'function';
  }

  let effectCallbacks: (() => void)[] = [];
  let effectSlots: { deps?: readonly unknown[]; cleanup?: () => void }[] = [];
  let effectIndex = 0;
  const resetHooks = () => {
    hookStates = [];
    hookIndex = 0;
    refIndex = 0;
    refs.length = 0;
    effectCallbacks = [];
    effectSlots = [];
    effectIndex = 0;
  };
  const resetCursor = () => {
    hookIndex = 0;
    refIndex = 0;
    effectIndex = 0;
    effectCallbacks = [];
  };
  const flushEffects = () => {
    const queue = effectCallbacks.splice(0);
    for (const cb of queue) cb();
  };
  const depsChanged = (prev?: readonly unknown[], next?: readonly unknown[]) => {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };
  let mockTodos: Record<string, unknown>[] = [];
  let mockCanEdit = true;
  const setMockTodos = (next: Record<string, unknown>[]) => {
    mockTodos = next;
  };
  const getMockTodos = () => mockTodos;
  const setMockCanEdit = (next: boolean) => {
    mockCanEdit = next;
  };
  const getMockCanEdit = () => mockCanEdit;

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
        hookStates[idx] = isUpdater(next) ? next(hookStates[idx]) : next;
      };
      const val: T = hookStates[idx];
      return [val, setState] as const;
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T>(fn: T) => fn,
    useRef: <T>(init: T) => {
      const idx = refIndex++;
      if (!(idx in refs)) {
        refs[idx] = { current: init };
      }
      const ref: { current: T } = refs[idx];
      return ref;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = effectIndex++;
      const prev = effectSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        effectCallbacks.push(() => {
          prev?.cleanup?.();
          const cleanup = fn();
          effectSlots[idx] = {
            deps,
            cleanup: typeof cleanup === 'function' ? cleanup : undefined,
          };
        });
      }
    },
  };
  react.default = react;

  const Stub = function Stub() {
    return null;
  };
  const ListOptionsModal = function ListOptionsModal() {
    return null;
  };
  const captured: CapturedListOptions = {};
  const clearDismissedArchivePromptForList = vi.fn(async () => {});
  const getPinnedWidgetConfig = vi.fn(async () => null);
  const updateMutationMutate = vi.fn();

  const queryClient = {
    invalidateQueries: vi.fn(),
    getQueryData: vi.fn(() => undefined),
    setQueryData: vi.fn(),
  };
  const listMetaCache = new Map<string, Record<string, unknown>>();
  const getStableListMeta = (listId: string, canEdit: boolean) => {
    const key = `${listId}:${canEdit}`;
    let meta = listMetaCache.get(key);
    if (!meta) {
      meta = {
        id: listId,
        name: 'Tasks',
        ownerId: 'user-1',
        canEdit,
        isOwner: true,
        shareMode: 'private',
      };
      listMetaCache.set(key, meta);
    }
    return meta;
  };
  const emptyList: Record<string, unknown>[] = [];
  const refetchStub = vi.fn(async () => ({}));
  const backHandlers = new Set<() => boolean>();
  const keyboardDismiss = vi.fn();

  return {
    resetHooks,
    resetCursor,
    flushEffects,
    setMockTodos,
    getMockTodos,
    setMockCanEdit,
    getMockCanEdit,
    jsxRuntime,
    react,
    Stub,
    ListOptionsModal,
    captured,
    clearDismissedArchivePromptForList,
    getPinnedWidgetConfig,
    updateMutationMutate,
    queryClient,
    getStableListMeta,
    emptyList,
    refetchStub,
    backHandlers,
    keyboardDismiss,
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
  FlatList: mocks.Stub,
  TouchableOpacity: mocks.Stub,
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {} },
  TextInput: mocks.Stub,
  RefreshControl: mocks.Stub,
  Platform: { OS: 'android', select: (o: Record<string, unknown>) => o.android ?? o.default },
  ActivityIndicator: mocks.Stub,
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  BackHandler: {
    addEventListener: (_event: string, handler: () => boolean) => {
      mocks.backHandlers.add(handler);
      return {
        remove: () => {
          mocks.backHandlers.delete(handler);
        },
      };
    },
  },
  ScrollView: mocks.Stub,
  Keyboard: { dismiss: mocks.keyboardDismiss },
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => mocks.queryClient,
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
    const key = queryKey[0];
    if (key === 'list_meta') {
      const id = typeof queryKey[1] === 'string' ? queryKey[1] : 'list-1';
      return {
        data: mocks.getStableListMeta(id, mocks.getMockCanEdit()),
        error: null,
        isLoading: false,
        isError: false,
        refetch: mocks.refetchStub,
      };
    }
    if (key === 'todos') {
      return {
        data: mocks.getMockTodos(),
        error: null,
        isLoading: false,
        isRefetching: false,
        isFetching: false,
        isError: false,
        refetch: mocks.refetchStub,
      };
    }
    return {
      data: mocks.emptyList,
      error: null,
      isLoading: false,
      isRefetching: false,
      isFetching: false,
      isError: false,
      refetch: mocks.refetchStub,
    };
  },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: vi.fn(async () => {}),
}));
vi.mock('lucide-react-native', () => ({
  Search: mocks.Stub,
  Plus: mocks.Stub,
  MoreHorizontal: mocks.Stub,
  X: mocks.Stub,
  Archive: mocks.Stub,
}));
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
vi.mock('../mobile/src/components/ListOptionsModal', () => ({
  ListOptionsModal: mocks.ListOptionsModal,
}));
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
  useToast: () => ({
    showToast: vi.fn(),
    dismissToast: vi.fn(),
    showError: vi.fn(),
    showSuccess: vi.fn(),
  }),
}));
vi.mock('../mobile/src/hooks/useTaskSortPreferences', () => ({
  useTaskSortPreferences: () => ({ appDefault: 'manual', overrides: {} }),
}));
vi.mock('../mobile/src/services/archivePreferences', () => ({
  clearDismissedArchivePromptForList: mocks.clearDismissedArchivePromptForList,
  dismissArchivePromptForList: vi.fn(),
  useArchivePreferences: () => ({ archiveSuggestionsEnabled: false, dismissedListIds: new Set() }),
}));
vi.mock('../mobile/src/services/widgetPreferences', () => ({
  getPinnedWidgetConfig: mocks.getPinnedWidgetConfig,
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
  useStartTodo: () => ({
    toggleStart: vi.fn(),
    isPendingId: () => false,
    isSlowPendingId: () => false,
  }),
}));
vi.mock('../mobile/src/hooks/useListMutations', () => ({
  useListMutations: (options?: CapturedListOptions) => {
    mocks.captured.onArchiveSuccess = options?.onArchiveSuccess;
    mocks.captured.onDeleteSuccess = options?.onDeleteSuccess;
    return {
      archiveListMutation: { mutate: vi.fn(), isPending: false },
      unarchiveListMutation: { mutate: vi.fn(), isPending: false },
      deleteListMutation: { mutate: vi.fn(), isPending: false },
      removeSharedMutation: { mutate: vi.fn(), isPending: false },
      updateListMutation: { mutate: vi.fn(), isPending: false },
    };
  },
}));
vi.mock('../mobile/src/hooks/useTaskMutations', () => ({
  useTaskMutations: () => ({
    createMutation: { mutate: vi.fn(), isPending: false },
    updateMutation: { mutate: mocks.updateMutationMutate, isPending: false },
    deleteMutation: { mutate: vi.fn(), isPending: false },
    reorderMutation: { mutate: vi.fn(), isPending: false },
    isSlowPendingId: () => false,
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

import { findFirst } from './helpers/jsxTree';
import { TasksScreen } from '../mobile/src/screens/TasksScreen';

function renderTasksScreen(props: {
  listId?: string;
  onGoToMyLists?: () => void | Promise<void>;
  onSwitchLists?: () => void;
}) {
  mocks.resetCursor();
  const tree = TasksScreen({ listId: 'list-1', ...props });
  mocks.flushEffects();
  return tree;
}

describe('TasksScreen list archive and delete success callbacks', () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.captured.onArchiveSuccess = undefined;
    mocks.captured.onDeleteSuccess = undefined;
    mocks.clearDismissedArchivePromptForList.mockClear();
    mocks.getPinnedWidgetConfig.mockClear();
    mocks.updateMutationMutate.mockReset();
    mocks.backHandlers.clear();
    mocks.keyboardDismiss.mockClear();
  });

  it('calls onGoToMyLists and not onSwitchLists on archive success when both are provided', async () => {
    const onGoToMyLists = vi.fn(async () => {});
    const onSwitchLists = vi.fn();

    void renderTasksScreen({ onGoToMyLists, onSwitchLists });
    await mocks.captured.onArchiveSuccess?.('list-1');

    expect(onGoToMyLists).toHaveBeenCalledTimes(1);
    expect(onSwitchLists).not.toHaveBeenCalled();
  });

  it('falls back to onSwitchLists on archive success when onGoToMyLists is omitted', async () => {
    const onSwitchLists = vi.fn();

    void renderTasksScreen({ onSwitchLists });
    await mocks.captured.onArchiveSuccess?.('list-1');

    expect(onSwitchLists).toHaveBeenCalledTimes(1);
  });

  it('calls onGoToMyLists and not onSwitchLists on delete success when both are provided', async () => {
    const onGoToMyLists = vi.fn(async () => {});
    const onSwitchLists = vi.fn();

    void renderTasksScreen({ onGoToMyLists, onSwitchLists });
    await mocks.captured.onDeleteSuccess?.({ id: 'list-1', pendingApproval: false });

    expect(onGoToMyLists).toHaveBeenCalledTimes(1);
    expect(onSwitchLists).not.toHaveBeenCalled();
  });

  it('falls back to onSwitchLists on delete success when onGoToMyLists is omitted', async () => {
    const onSwitchLists = vi.fn();

    void renderTasksScreen({ onSwitchLists });
    await mocks.captured.onDeleteSuccess?.({ id: 'list-1', pendingApproval: false });

    expect(onSwitchLists).toHaveBeenCalledTimes(1);
  });

  it('clears reorder mode when switching lists and when reorder becomes unavailable', () => {
    mocks.setMockCanEdit(true);
    mocks.setMockTodos([
      {
        id: 't-1',
        listId: 'list-1',
        text: 'First',
        completed: false,
        priority: 'high',
        reminderSent: false,
        recurrence: 'none',
        createdAt: 100,
      },
      {
        id: 't-2',
        listId: 'list-1',
        text: 'Second',
        completed: false,
        priority: 'low',
        reminderSent: false,
        recurrence: 'none',
        createdAt: 200,
      },
    ]);

    const initial = renderTasksScreen({ listId: 'list-1' });
    const initialMenu = findFirst(initial, (el) => el.type === mocks.ListOptionsModal);
    expect(initialMenu).not.toBeNull();
    const initialReorder = initialMenu?.props.onReorderTasks;
    expect(typeof initialReorder).toBe('function');
    if (typeof initialReorder === 'function') Reflect.apply(initialReorder, undefined, []);

    const reordered = renderTasksScreen({ listId: 'list-1' });
    expect(findFirst(reordered, (el) => el.props.testID === 'tasks-reorder-header')).not.toBeNull();

    // Switching to another list and returning to list-1 must NOT restore reorder mode.
    const otherList = renderTasksScreen({ listId: 'list-2' });
    expect(findFirst(otherList, (el) => el.props.testID === 'tasks-reorder-header')).toBeNull();
    const backToOriginal = renderTasksScreen({ listId: 'list-1' });
    expect(
      findFirst(backToOriginal, (el) => el.props.testID === 'tasks-reorder-header'),
    ).toBeNull();

    // Re-enter reorder mode, then make reorder unavailable (read-only): it must stay off when edit returns.
    const menuAgain = findFirst(backToOriginal, (el) => el.type === mocks.ListOptionsModal);
    const reorderAgain = menuAgain?.props.onReorderTasks;
    expect(typeof reorderAgain).toBe('function');
    if (typeof reorderAgain === 'function') Reflect.apply(reorderAgain, undefined, []);
    expect(
      findFirst(
        renderTasksScreen({ listId: 'list-1' }),
        (el) => el.props.testID === 'tasks-reorder-header',
      ),
    ).not.toBeNull();

    mocks.setMockCanEdit(false);
    const readOnlyTree = renderTasksScreen({ listId: 'list-1' });
    expect(findFirst(readOnlyTree, (el) => el.props.testID === 'tasks-reorder-header')).toBeNull();
    const readOnlyMenu = findFirst(readOnlyTree, (el) => el.type === mocks.ListOptionsModal);
    expect(readOnlyMenu!.props.onSelectTasks).toBeUndefined();
    expect(readOnlyMenu!.props.onReorderTasks).toBeUndefined();
    expect(typeof readOnlyMenu!.props.onSearchTasks).toBe('function');
    mocks.setMockCanEdit(true);
    expect(
      findFirst(
        renderTasksScreen({ listId: 'list-1' }),
        (el) => el.props.testID === 'tasks-reorder-header',
      ),
    ).toBeNull();

    mocks.setMockTodos([]);
  });

  it('wires search open from the options menu with separate clear and close controls', () => {
    mocks.setMockCanEdit(true);
    mocks.setMockTodos([
      {
        id: 't-1',
        listId: 'list-1',
        text: 'Alpha',
        completed: false,
        priority: 'none',
        reminderSent: false,
        recurrence: 'none',
        createdAt: 100,
      },
    ]);

    const initial = renderTasksScreen({ listId: 'list-1' });
    expect(findFirst(initial, (el) => el.props.testID === 'tasks-options-btn')).not.toBeNull();
    expect(findFirst(initial, (el) => el.props.testID === 'tasks-select-mode-btn')).toBeNull();
    expect(findFirst(initial, (el) => el.props.testID === 'tasks-reorder-mode-btn')).toBeNull();
    expect(findFirst(initial, (el) => el.props.accessibilityLabel === 'Switch lists')).toBeNull();
    expect(findFirst(initial, (el) => el.props.testID === 'tasks-search-close-btn')).toBeNull();

    const menu = findFirst(initial, (el) => el.type === mocks.ListOptionsModal);
    expect(typeof menu!.props.onSearchTasks).toBe('function');
    expect(typeof menu!.props.onSelectTasks).toBe('function');
    invokeProp(menu, 'onSearchTasks');

    const openTree = renderTasksScreen({ listId: 'list-1' });
    const searchInput = findFirst(
      openTree,
      (el) => el.props.accessibilityLabel === 'Search tasks' && Boolean(el.props.placeholder),
    );
    expect(searchInput).not.toBeNull();
    invokeProp(searchInput, 'onChangeText', 'Alp');

    const typedTree = renderTasksScreen({ listId: 'list-1' });
    const clearBtn = findFirst(typedTree, (el) => el.props.accessibilityLabel === 'Clear search');
    expect(clearBtn).not.toBeNull();
    invokeProp(clearBtn, 'onPress');

    // Clearing text keeps the search row open until Close is tapped.
    const clearedTree = renderTasksScreen({ listId: 'list-1' });
    expect(
      findFirst(clearedTree, (el) => el.props.accessibilityLabel === 'Clear search'),
    ).toBeNull();
    const closeBtn = findFirst(clearedTree, (el) => el.props.testID === 'tasks-search-close-btn');
    expect(closeBtn).not.toBeNull();
    invokeProp(closeBtn, 'onPress');

    const closedTree = renderTasksScreen({ listId: 'list-1' });
    expect(findFirst(closedTree, (el) => el.props.testID === 'tasks-search-close-btn')).toBeNull();

    mocks.setMockTodos([]);
  });

  it('closes and clears in-list search when switching lists', () => {
    mocks.setMockCanEdit(true);
    mocks.setMockTodos([
      {
        id: 't-1',
        listId: 'list-1',
        text: 'Alpha',
        completed: false,
        priority: 'none',
        reminderSent: false,
        recurrence: 'none',
        createdAt: 100,
      },
    ]);

    const initial = renderTasksScreen({ listId: 'list-1' });
    const menu = findFirst(initial, (el) => el.type === mocks.ListOptionsModal);
    invokeProp(menu, 'onSearchTasks');

    const openTree = renderTasksScreen({ listId: 'list-1' });
    const input = findFirst(
      openTree,
      (el) => el.props.accessibilityLabel === 'Search tasks' && Boolean(el.props.placeholder),
    );
    invokeProp(input, 'onChangeText', 'Alp');
    expect(renderTasksScreen({ listId: 'list-1' })).toBeTruthy();

    mocks.keyboardDismiss.mockClear();
    void renderTasksScreen({ listId: 'list-2' });
    expect(mocks.keyboardDismiss).toHaveBeenCalledTimes(1);

    const switchedTree = renderTasksScreen({ listId: 'list-2' });
    expect(
      findFirst(switchedTree, (el) => el.props.testID === 'tasks-search-close-btn'),
    ).toBeNull();

    // Reopening search on the new list starts with an empty query.
    const nextMenu = findFirst(switchedTree, (el) => el.type === mocks.ListOptionsModal);
    invokeProp(nextMenu, 'onSearchTasks');
    const reopenedTree = renderTasksScreen({ listId: 'list-2' });
    const reopenedInput = findFirst(
      reopenedTree,
      (el) => el.props.accessibilityLabel === 'Search tasks' && Boolean(el.props.placeholder),
    );
    expect(reopenedInput!.props.value).toBe('');

    mocks.setMockTodos([]);
  });

  it('closes in-list search on Android Back without changing selection or reorder Back', () => {
    mocks.setMockCanEdit(true);
    mocks.setMockTodos([
      {
        id: 't-1',
        listId: 'list-1',
        text: 'Alpha',
        completed: false,
        priority: 'high',
        reminderSent: false,
        recurrence: 'none',
        createdAt: 100,
      },
      {
        id: 't-2',
        listId: 'list-1',
        text: 'Beta',
        completed: false,
        priority: 'low',
        reminderSent: false,
        recurrence: 'none',
        createdAt: 200,
      },
    ]);

    const initial = renderTasksScreen({ listId: 'list-1' });
    expect(mocks.backHandlers.size).toBe(0);

    const menu = findFirst(initial, (el) => el.type === mocks.ListOptionsModal);
    invokeProp(menu, 'onSearchTasks');
    const openTree = renderTasksScreen({ listId: 'list-1' });
    const input = findFirst(
      openTree,
      (el) => el.props.accessibilityLabel === 'Search tasks' && Boolean(el.props.placeholder),
    );
    invokeProp(input, 'onChangeText', 'Alp');
    void renderTasksScreen({ listId: 'list-1' });

    expect(mocks.backHandlers.size).toBe(1);
    const searchBack = [...mocks.backHandlers][0];
    mocks.keyboardDismiss.mockClear();
    expect(searchBack()).toBe(true);
    expect(mocks.keyboardDismiss).toHaveBeenCalledTimes(1);

    const afterBack = renderTasksScreen({ listId: 'list-1' });
    expect(findFirst(afterBack, (el) => el.props.testID === 'tasks-search-close-btn')).toBeNull();
    expect(mocks.backHandlers.size).toBe(0);

    // When reorder mode AND search are both active, Back exits reorder mode first.
    const menuAgain = findFirst(afterBack, (el) => el.type === mocks.ListOptionsModal);
    invokeProp(menuAgain, 'onSearchTasks');
    invokeProp(menuAgain, 'onReorderTasks');
    const bothTree = renderTasksScreen({ listId: 'list-1' });
    expect(findFirst(bothTree, (el) => el.props.testID === 'tasks-reorder-header')).not.toBeNull();
    const reorderBack = [...mocks.backHandlers][0];
    expect(reorderBack()).toBe(true);
    const afterReorderBack = renderTasksScreen({ listId: 'list-1' });
    expect(
      findFirst(afterReorderBack, (el) => el.props.testID === 'tasks-reorder-header'),
    ).toBeNull();
    expect(
      findFirst(afterReorderBack, (el) => el.props.testID === 'tasks-search-close-btn'),
    ).not.toBeNull();

    // Next Back closes the remaining open search row.
    const nextSearchBack = [...mocks.backHandlers][0];
    expect(nextSearchBack()).toBe(true);
    const finalTree = renderTasksScreen({ listId: 'list-1' });
    expect(findFirst(finalTree, (el) => el.props.testID === 'tasks-search-close-btn')).toBeNull();

    mocks.setMockTodos([]);
  });

  it('stores measured row height once without double-counting marginBottom during drag', () => {
    mocks.setMockCanEdit(true);
    const task1 = {
      id: 't-1',
      listId: 'list-1',
      text: 'First',
      completed: false,
      priority: 'none',
      reminderSent: false,
      recurrence: 'none',
      sortOrder: 0,
      createdAt: 100,
    };
    const task2 = {
      id: 't-2',
      listId: 'list-1',
      text: 'Second',
      completed: false,
      priority: 'none',
      reminderSent: false,
      recurrence: 'none',
      sortOrder: 1,
      createdAt: 200,
    };
    mocks.setMockTodos([task1, task2]);

    const getRow1Props = (tree: ReturnType<typeof renderTasksScreen>): Record<string, unknown> => {
      const list = findFirst(
        tree,
        (el) => Array.isArray(el.props.data) && typeof el.props.renderItem === 'function',
      );
      expect(list).not.toBeNull();
      const rows = Array.isArray(list!.props.data) ? list!.props.data : [];
      const renderItem = list!.props.renderItem;
      if (typeof renderItem !== 'function') throw new Error('expected renderItem');
      const rendered: unknown = Reflect.apply(renderItem, undefined, [{ item: rows[0], index: 0 }]);
      if (
        rendered === null ||
        typeof rendered !== 'object' ||
        !('props' in rendered) ||
        rendered.props === null ||
        typeof rendered.props !== 'object'
      ) {
        throw new Error('expected rendered element');
      }
      return Object.fromEntries(Object.entries(rendered.props));
    };

    const callFn = (fn: unknown, ...args: unknown[]) => {
      expect(typeof fn).toBe('function');
      if (typeof fn !== 'function') throw new Error('expected function');
      return Reflect.apply(fn, undefined, args);
    };

    const tree = renderTasksScreen({ listId: 'list-1' });
    const row1 = getRow1Props(tree);
    // Measured heights already include marginBottom: 6 (50pt => midpoint is 25pt, not 28pt).
    callFn(row1.onRowLayout, 't-1', 50);
    callFn(row1.onRowLayout, 't-2', 50);

    callFn(row1.onReorderDragStart, task1);
    callFn(row1.onReorderDragMove, task1, 24);
    expect(getRow1Props(renderTasksScreen({ listId: 'list-1' })).dragPreviewLabel).toBeNull();

    callFn(row1.onReorderDragMove, task1, 26);
    expect(getRow1Props(renderTasksScreen({ listId: 'list-1' })).dragPreviewLabel).toBe(
      'Position 2 of 2',
    );
    mocks.setMockTodos([]);
  });

  it('returns a promise from editing TaskModal onSave only when waitForSave is true', async () => {
    mocks.setMockCanEdit(true);
    const task = {
      id: 't-save',
      listId: 'list-1',
      text: 'Original',
      completed: false,
      priority: 'none',
      reminderSent: false,
      recurrence: 'none',
      createdAt: 100,
    };
    mocks.setMockTodos([task]);

    const tree = renderTasksScreen({ listId: 'list-1' });
    const list = findFirst(
      tree,
      (el) => Array.isArray(el.props.data) && typeof el.props.renderItem === 'function',
    );
    const rows = Array.isArray(list!.props.data) ? list!.props.data : [];
    const renderItem = list!.props.renderItem;
    if (typeof renderItem !== 'function') throw new Error('expected renderItem');
    const rowNode: unknown = Reflect.apply(renderItem, undefined, [{ item: rows[0], index: 0 }]);
    if (
      rowNode === null ||
      typeof rowNode !== 'object' ||
      !('props' in rowNode) ||
      rowNode.props === null ||
      typeof rowNode.props !== 'object'
    ) {
      throw new Error('expected row node');
    }
    const onEdit = Reflect.get(rowNode.props, 'onEdit');
    expect(typeof onEdit).toBe('function');
    if (typeof onEdit === 'function') Reflect.apply(onEdit, undefined, [task]);

    const editingTree = renderTasksScreen({ listId: 'list-1' });
    const editModal = findFirst(
      editingTree,
      (el) => el.props.isEditing === true && typeof el.props.onSave === 'function',
    );
    expect(editModal).not.toBeNull();
    const rawOnSave = editModal!.props.onSave;
    expect(typeof rawOnSave).toBe('function');
    if (typeof rawOnSave !== 'function') throw new Error('expected onSave');
    const onSave = (
      updated: Record<string, unknown>,
      editMeta?: unknown,
      options?: { waitForSave?: boolean },
    ): unknown => Reflect.apply(rawOnSave, undefined, [updated, editMeta, options]);

    // Normal Save stays fire-and-close (returns undefined).
    expect(onSave({ text: 'Updated' })).toBeUndefined();
    expect(mocks.updateMutationMutate).toHaveBeenCalledTimes(1);

    // waitForSave resolves when mutation succeeds.
    mocks.updateMutationMutate.mockImplementationOnce(
      (_vars: unknown, callbacks?: { onSuccess?: () => void }) => {
        callbacks?.onSuccess?.();
      },
    );
    await expect(onSave({ text: 'Updated' }, undefined, { waitForSave: true })).resolves.toBe(
      undefined,
    );

    // waitForSave rejects when mutation fails so Add subtask does not open.
    mocks.updateMutationMutate.mockImplementationOnce(
      (_vars: unknown, callbacks?: { onError?: (err: unknown) => void }) => {
        callbacks?.onError?.(new Error('Save failed'));
      },
    );
    await expect(onSave({ text: 'Updated' }, undefined, { waitForSave: true })).rejects.toThrow(
      'Save failed',
    );
    mocks.setMockTodos([]);
  });

  it('reloads pinned widget config when switching lists', () => {
    // Both the pinned-config effect (line 289) and widget sync effect (line 499) read config on listId change.
    void renderTasksScreen({ listId: 'list-1' });
    expect(mocks.getPinnedWidgetConfig).toHaveBeenCalledTimes(2);

    // Re-rendering the same listId does not re-run either effect.
    void renderTasksScreen({ listId: 'list-1' });
    expect(mocks.getPinnedWidgetConfig).toHaveBeenCalledTimes(2);

    // Switching listId re-runs both effects.
    void renderTasksScreen({ listId: 'list-2' });
    expect(mocks.getPinnedWidgetConfig).toHaveBeenCalledTimes(4);
  });
});

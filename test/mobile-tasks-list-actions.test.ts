import { beforeEach, describe, expect, it, vi } from 'vitest';

type DeleteResult = { id: string; pendingApproval: boolean; message?: string };
type CapturedListOptions = {
  onArchiveSuccess?: (id: string) => void | Promise<void>;
  onDeleteSuccess?: (result: DeleteResult) => void | Promise<void>;
};

const mocks = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__DEV__ = false;

  let hookStates: unknown[] = [];
  let hookIndex = 0;
  let refIndex = 0;
  const refs: { current: unknown }[] = [];

  let effectCallbacks: (() => void)[] = [];
  const resetHooks = () => {
    hookStates = [];
    hookIndex = 0;
    refIndex = 0;
    refs.length = 0;
    effectCallbacks = [];
  };
  const resetCursor = () => {
    hookIndex = 0;
    refIndex = 0;
    effectCallbacks = [];
  };
  const flushEffects = () => {
    const queue = effectCallbacks.splice(0);
    for (const cb of queue) cb();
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
    useEffect: (fn: () => void) => {
      effectCallbacks.push(fn);
    },
  };
  react.default = react;

  const Stub = function Stub() {
    return null;
  };
  const captured: CapturedListOptions = {};
  const clearDismissedArchivePromptForList = vi.fn(async () => {});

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
    captured,
    clearDismissedArchivePromptForList,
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
          id: queryKey[1] ?? 'list-1',
          name: 'Tasks',
          ownerId: 'user-1',
          canEdit: mocks.getMockCanEdit(),
          isOwner: true,
          shareMode: 'private',
        },
        error: null,
        isLoading: false,
        isError: false,
        refetch: vi.fn(async () => ({})),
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
        refetch: vi.fn(async () => ({})),
      };
    }
    return {
      data: [],
      error: null,
      isLoading: false,
      isRefetching: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(async () => ({})),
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
  ArrowUpDown: mocks.Stub,
  CheckSquare: mocks.Stub,
  ChevronDown: mocks.Stub,
  Search: mocks.Stub,
  Plus: mocks.Stub,
  FolderKanban: mocks.Stub,
  Pencil: mocks.Stub,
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
  });

  it('calls onGoToMyLists and not onSwitchLists on archive success when both are provided', async () => {
    const onGoToMyLists = vi.fn(async () => {});
    const onSwitchLists = vi.fn();

    renderTasksScreen({ onGoToMyLists, onSwitchLists });
    await mocks.captured.onArchiveSuccess?.('list-1');

    expect(onGoToMyLists).toHaveBeenCalledTimes(1);
    expect(onSwitchLists).not.toHaveBeenCalled();
  });

  it('falls back to onSwitchLists on archive success when onGoToMyLists is omitted', async () => {
    const onSwitchLists = vi.fn();

    renderTasksScreen({ onSwitchLists });
    await mocks.captured.onArchiveSuccess?.('list-1');

    expect(onSwitchLists).toHaveBeenCalledTimes(1);
  });

  it('calls onGoToMyLists and not onSwitchLists on delete success when both are provided', async () => {
    const onGoToMyLists = vi.fn(async () => {});
    const onSwitchLists = vi.fn();

    renderTasksScreen({ onGoToMyLists, onSwitchLists });
    await mocks.captured.onDeleteSuccess?.({ id: 'list-1', pendingApproval: false });

    expect(onGoToMyLists).toHaveBeenCalledTimes(1);
    expect(onSwitchLists).not.toHaveBeenCalled();
  });

  it('falls back to onSwitchLists on delete success when onGoToMyLists is omitted', async () => {
    const onSwitchLists = vi.fn();

    renderTasksScreen({ onSwitchLists });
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
    const reorderBtn = findFirst(initial, (el) => el.props.testID === 'tasks-reorder-mode-btn');
    expect(reorderBtn).not.toBeNull();
    (reorderBtn!.props.onPress as () => void)();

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
    const reorderAgainBtn = findFirst(
      backToOriginal,
      (el) => el.props.testID === 'tasks-reorder-mode-btn',
    );
    (reorderAgainBtn!.props.onPress as () => void)();
    expect(
      findFirst(
        renderTasksScreen({ listId: 'list-1' }),
        (el) => el.props.testID === 'tasks-reorder-header',
      ),
    ).not.toBeNull();

    mocks.setMockCanEdit(false);
    expect(
      findFirst(
        renderTasksScreen({ listId: 'list-1' }),
        (el) => el.props.testID === 'tasks-reorder-header',
      ),
    ).toBeNull();
    mocks.setMockCanEdit(true);
    expect(
      findFirst(
        renderTasksScreen({ listId: 'list-1' }),
        (el) => el.props.testID === 'tasks-reorder-header',
      ),
    ).toBeNull();

    mocks.setMockTodos([]);
  });
});

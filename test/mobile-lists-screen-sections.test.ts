import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  collectText,
  findAll,
  findFirst,
  flattenStyle,
  invokeProp,
  isRecord,
} from './helpers/jsxTree';
import type { TodoList } from '../shared';

function readRefreshControlProps(listEl: unknown): { refreshing: boolean; onRefresh: () => void } {
  const control = isRecord(listEl) && isRecord(listEl.props) ? listEl.props.refreshControl : null;
  if (!isRecord(control) || !isRecord(control.props)) {
    throw new Error('Expected SectionList refreshControl element with props');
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
  let effectQueue: (() => void)[] = [];
  let effectSlots: { deps?: readonly unknown[]; cleanup?: () => void }[] = [];
  const refs: unknown[] = [];
  const asyncStore = new Map<string, string>();

  const resetHooks = () => {
    hookStates = [];
    hookIndex = 0;
    refIndex = 0;
    effectIndex = 0;
    effectQueue = [];
    effectSlots = [];
    refs.length = 0;
  };
  const resetHookCursor = () => {
    hookIndex = 0;
    refIndex = 0;
    effectIndex = 0;
    effectQueue = [];
  };
  const depsChanged = (prev?: readonly unknown[], next?: readonly unknown[]) => {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };
  const flushEffects = () => {
    const queue = effectQueue.splice(0);
    for (const cb of queue) cb();
  };
  const loadRecoveredDraftCountsByList = vi.fn<() => Promise<Record<string, number>>>(
    async () => ({}),
  );

  const ListRowMock = function ListRowMock() {
    return null;
  };

  const isSectionListProps = (p: Record<string, unknown>): p is Parameters<typeof SectionList>[0] =>
    Array.isArray(p.sections);

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => {
    const safeProps = props ?? {};
    if (type === SectionList && isSectionListProps(safeProps)) {
      return SectionList(safeProps);
    }
    if (typeof type === 'function' && Reflect.get(type, 'isListRowMockFlag') === true) {
      return Reflect.apply(type, undefined, [safeProps]);
    }
    return {
      type,
      props: safeProps,
      key: key ?? null,
    };
  };
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] =
          typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [hookStates[idx]]) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useRef: (initial: unknown) => {
      const idx = refIndex++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = effectIndex++;
      const prev = effectSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        effectQueue.push(() => {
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

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TextInput = function TextInput() {
    return null;
  };
  const ScrollView = function ScrollView() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const RefreshControl = function RefreshControl() {
    return null;
  };
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const SectionList = function SectionList({
    sections,
    ListHeaderComponent,
    renderSectionHeader,
    renderItem,
    refreshControl,
  }: {
    sections: {
      key: string;
      title: string;
      data: TodoList[];
      totalCount: number;
      shared: boolean;
      archived: boolean;
      expanded: boolean;
    }[];
    ListHeaderComponent?: unknown;
    renderSectionHeader?: (info: { section: (typeof sections)[number] }) => unknown;
    renderItem?: (info: { item: TodoList; section: (typeof sections)[number] }) => unknown;
    refreshControl?: unknown;
  }) {
    const children: unknown[] = [];
    if (ListHeaderComponent) {
      children.push(ListHeaderComponent);
    }
    for (const section of sections) {
      if (renderSectionHeader) {
        children.push(renderSectionHeader({ section }));
      }
      if (renderItem) {
        for (const item of section.data) {
          children.push(renderItem({ item, section }));
        }
      }
    }
    return {
      type: View,
      props: { testID: 'section-list', sections, refreshControl, children },
      key: null,
    };
  };
  const IconMock = function IconMock() {
    return null;
  };

  const asyncStorage = {
    getItem: vi.fn(async (key: string) => asyncStore.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      asyncStore.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      asyncStore.delete(key);
    }),
  };

  const smartViewCounts = {
    today: 3,
    overdue: 2,
    upcoming: 5,
    unscheduled: 4,
  };
  const ownedLists: TodoList[] = [
    {
      id: 'own-1',
      name: 'Personal',
      ownerId: 'user-1',
      createdAt: 1,
      shareMode: 'private',
      isOwner: true,
    },
    {
      id: 'own-2',
      name: 'Work',
      ownerId: 'user-1',
      createdAt: 2,
      shareMode: 'private',
      isOwner: true,
    },
  ];
  const sharedLists: TodoList[] = [
    {
      id: 'sh-1',
      name: 'Team Board',
      ownerId: 'user-2',
      createdAt: 3,
      shareMode: 'public_edit',
      isOwner: false,
    },
  ];
  const archivedLists: TodoList[] = [
    {
      id: 'arch-1',
      name: 'Old Trip',
      ownerId: 'user-1',
      createdAt: 4,
      shareMode: 'private',
      isOwner: true,
      isArchived: true,
    },
  ];

  const queryDataState = {
    activeLists: [...ownedLists, ...sharedLists] as TodoList[],
    archivedLists: [...archivedLists] as TodoList[],
  };

  const queryControls = {
    isRefetching: false,
    refetchLists: vi.fn(async () => ({})),
    refetchArchived: vi.fn(async () => ({})),
    refetchPreview: vi.fn(async () => ({})),
    refetchAllTodos: vi.fn(async () => ({})),
  };

  return {
    react,
    jsxRuntime,
    asyncStore,
    asyncStorage,
    resetHooks,
    resetHookCursor,
    flushEffects,
    loadRecoveredDraftCountsByList,
    View,
    Text,
    TextInput,
    ScrollView,
    TouchableOpacity,
    RefreshControl,
    ActivityIndicator,
    SectionList,
    ListRowMock,
    IconMock,
    smartViewCounts,
    ownedLists,
    sharedLists,
    archivedLists,
    queryDataState,
    queryControls,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: mocks.asyncStorage,
}));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
  Platform: { OS: 'android' },
  View: mocks.View,
  Text: mocks.Text,
  TextInput: mocks.TextInput,
  ScrollView: mocks.ScrollView,
  TouchableOpacity: mocks.TouchableOpacity,
  RefreshControl: mocks.RefreshControl,
  ActivityIndicator: mocks.ActivityIndicator,
  SectionList: mocks.SectionList,
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1 },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'Light' },
  impactAsync: vi.fn(async () => {}),
}));
vi.mock('lucide-react-native', () => ({
  FolderPlus: mocks.IconMock,
  Trash2: mocks.IconMock,
  Pencil: mocks.IconMock,
  Share2: mocks.IconMock,
  Pin: mocks.IconMock,
  Search: mocks.IconMock,
  X: mocks.IconMock,
  History: mocks.IconMock,
  List: mocks.IconMock,
  ListTree: mocks.IconMock,
  Archive: mocks.IconMock,
  ArchiveRestore: mocks.IconMock,
  ChevronDown: mocks.IconMock,
  ChevronRight: mocks.IconMock,
  ChevronUp: mocks.IconMock,
  BarChart3: mocks.IconMock,
  CalendarClock: mocks.IconMock,
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
    const key = JSON.stringify(queryKey);
    if (key === JSON.stringify(['lists', 'all'])) {
      return {
        data: mocks.queryDataState.activeLists,
        isLoading: false,
        isRefetching: mocks.queryControls.isRefetching,
        refetch: mocks.queryControls.refetchLists,
        isError: false,
        error: null,
      };
    }
    if (key === JSON.stringify(['lists', 'archived'])) {
      return {
        data: mocks.queryDataState.archivedLists,
        refetch: mocks.queryControls.refetchArchived,
      };
    }
    if (key.startsWith(JSON.stringify(['active_list_todos_preview']).slice(0, -1))) {
      return { data: undefined, refetch: mocks.queryControls.refetchPreview };
    }
    return { data: undefined, refetch: vi.fn(async () => ({})) };
  },
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({
    getQueryData: vi.fn(),
    invalidateQueries: vi.fn(),
    setQueryData: vi.fn(),
  }),
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    hapticsEnabled: false,
    theme: {
      accent: '#6366f1',
      accentLight: '#e0e7ff',
      badgeSuccessBg: '#dcfce7',
      badgeSuccessBorder: '#86efac',
      badgeSuccessFg: '#166534',
      bg: '#0f172a',
      cardActiveBg: '#1e2540',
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
  useAuth: () => ({ user: { userId: 'user-1', email: 'u@example.com' } }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }),
}));
vi.mock('../mobile/src/components/OfflineQueueBanner', () => ({
  OfflineQueueBanner: () => null,
}));
vi.mock('../mobile/src/components/GlobalSearchResults', () => ({
  GlobalSearchResults: function GlobalSearchResults(props: Record<string, unknown>) {
    return { type: 'GlobalSearchResults', props, key: null };
  },
}));
vi.mock('../mobile/src/components/SmartViewPane', () => ({
  SmartViewPane: function SmartViewPane(props: Record<string, unknown>) {
    return { type: 'SmartViewPane', props, key: null };
  },
}));
vi.mock('../mobile/src/components/TimeInsightsPane', () => ({
  TimeInsightsPane: function TimeInsightsPane(props: Record<string, unknown>) {
    return { type: 'TimeInsightsPane', props, key: null };
  },
}));
vi.mock('../mobile/src/components/TaskModal', () => ({
  TaskModal: () => null,
}));
vi.mock('../mobile/src/components/SkeletonLoader', () => ({
  ListCardSkeleton: () => null,
}));
vi.mock('../mobile/src/components/ListRow', () => {
  const ListRow = Object.assign(
    function ListRow(props: { item: TodoList }) {
      return {
        type: mocks.ListRowMock,
        props: { ...props, testID: `list-row-${props.item.id}` },
        key: props.item.id,
      };
    },
    { isListRowMockFlag: true },
  );
  return { ListRow };
});
vi.mock('../mobile/src/components/EditListModal', () => ({
  EditListModal: () => null,
}));
vi.mock('../mobile/src/components/MobileModal', () => ({
  MobileModal: () => null,
}));
vi.mock('../mobile/src/components/ShareListModal', () => ({
  ShareListModal: () => null,
}));
vi.mock('../mobile/src/hooks/useSmartViews', () => ({
  useSmartViews: () => ({
    sourceTodos: [],
    isLoading: false,
    refetchAllTodos: mocks.queryControls.refetchAllTodos,
    nowMs: 1_700_000_000_000,
    timeZone: 'UTC',
    counts: mocks.smartViewCounts,
    groups: { today: [], overdue: [], upcoming: [], unscheduled: [] },
    subtasksByParentId: {},
    toggleComplete: vi.fn(),
    toggleTimer: vi.fn(),
    saveEditedTask: vi.fn(),
    rescheduleOverdue: vi.fn(),
    isReschedulingOverdue: false,
    quickScheduleTask: vi.fn(),
    quickSchedulingIds: new Set(),
  }),
}));
vi.mock('../mobile/src/hooks/useListMutations', () => ({
  useListMutations: () => ({
    archiveListMutation: { mutate: vi.fn(), isPending: false },
    unarchiveListMutation: { mutate: vi.fn(), isPending: false },
    deleteListMutation: { mutate: vi.fn(), isPending: false },
    removeSharedMutation: { mutate: vi.fn(), isPending: false },
  }),
}));
vi.mock('../mobile/src/hooks/useTaskSortPreferences', () => ({
  useTaskSortPreferences: () => ({ appDefault: 'manual', overrides: {} }),
}));
vi.mock('../mobile/src/services/archivePreferences', () => ({
  clearDismissedArchivePromptForList: vi.fn(),
  useArchivePreferences: () => ({ archiveSuggestionsEnabled: false, dismissedListIds: new Set() }),
}));
vi.mock('../mobile/src/services/widgetPreferences', () => ({
  getPinnedWidgetConfig: vi.fn(async () => null),
  setPinnedWidgetConfig: vi.fn(async () => {}),
  getDefaultWidgetSelection: (widgetName: string) =>
    widgetName === 'PinnedListWidget'
      ? { selectedMode: 'up-next', selectedChangedAt: 0 }
      : { selectedMode: 'auto', selectedChangedAt: 0 },
  getWidgetSelection: vi.fn(async (widgetName: string) =>
    widgetName === 'PinnedListWidget'
      ? { selectedMode: 'up-next', selectedChangedAt: 0 }
      : { selectedMode: 'auto', selectedChangedAt: 0 },
  ),
  setWidgetSelection: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/recoveredDraftStorage', () => ({
  loadRecoveredDraftCountsByList: mocks.loadRecoveredDraftCountsByList,
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  syncAllWidgets: vi.fn(async () => {}),
  syncPinnedList: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/utils/appAlert', () => ({
  showAppAlert: vi.fn(),
}));
vi.mock('../mobile/src/utils/feedback', () => ({
  getErrorMessage: (err: unknown) => (err instanceof Error ? err.message : String(err)),
  triggerErrorHaptic: vi.fn(),
}));
vi.mock('../mobile/src/utils/confirmDiscard', () => ({
  confirmDiscardIfNeeded: vi.fn(),
}));
vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: vi.fn(async () => ({ data: {} })),
}));

import {
  DEFAULT_LISTS_SECTION_PREFERENCES,
  getListsSectionPreferences,
  getListsSectionStorageKey,
  parseListsSectionPreferences,
  setListsSectionPreferences,
} from '../mobile/src/services/listViewPreferences';
import { ListsScreen } from '../mobile/src/screens/ListsScreen';

describe('listViewPreferences section collapse persistence (#462)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.asyncStore.clear();
  });

  it('defaults to Smart Views collapsed, My lists expanded, Shared & Archived collapsed', () => {
    expect(DEFAULT_LISTS_SECTION_PREFERENCES).toEqual({
      smartViewsExpanded: false,
      myListsExpanded: true,
      sharedListsExpanded: false,
      archivedListsExpanded: false,
    });
  });

  it('scopes storage keys per user when userId is provided and parses partial/invalid payloads safely', () => {
    expect(getListsSectionStorageKey()).toBe('synx_lists_sections_v1');
    expect(getListsSectionStorageKey('user/1')).toBe('synx_lists_sections_v1:user%2F1');

    expect(parseListsSectionPreferences(null)).toEqual(DEFAULT_LISTS_SECTION_PREFERENCES);
    expect(parseListsSectionPreferences('not-json')).toEqual(DEFAULT_LISTS_SECTION_PREFERENCES);
    expect(parseListsSectionPreferences('[]')).toEqual(DEFAULT_LISTS_SECTION_PREFERENCES);
    expect(
      parseListsSectionPreferences(
        JSON.stringify({ smartViewsExpanded: true, myListsExpanded: 'nope' }),
      ),
    ).toEqual({
      smartViewsExpanded: true,
      myListsExpanded: true,
      sharedListsExpanded: false,
      archivedListsExpanded: false,
    });
  });

  it('persists and loads section preferences per user in AsyncStorage', async () => {
    await setListsSectionPreferences(
      {
        smartViewsExpanded: true,
        myListsExpanded: false,
        sharedListsExpanded: true,
        archivedListsExpanded: true,
      },
      'user-1',
    );

    expect(await getListsSectionPreferences('user-1')).toEqual({
      smartViewsExpanded: true,
      myListsExpanded: false,
      sharedListsExpanded: true,
      archivedListsExpanded: true,
    });
    expect(await getListsSectionPreferences('user-2')).toEqual(DEFAULT_LISTS_SECTION_PREFERENCES);
  });
});

function assertDeferredWidgetPickerOpens(
  renderListsScreen: (overrides?: Partial<Parameters<typeof ListsScreen>[0]>) => unknown,
) {
  vi.useFakeTimers();
  const rafQueue: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  try {
    mocks.resetHooks();
    const pendingTree = renderListsScreen({
      pickWidgetListRequest: { id: 1, widgetName: 'PinnedListWidget' },
    });
    const pendingSheet = findFirst(
      pendingTree,
      (n) => typeof n.type === 'function' && n.type.name === 'WidgetListPickerSheet',
    );
    expect(pendingSheet?.props.visible).toBe(false);

    mocks.flushEffects();
    expect(rafQueue).toHaveLength(1);
    for (const cb of rafQueue.splice(0)) cb(0);
    vi.advanceTimersByTime(16);

    const pickerTree = renderListsScreen({
      pickWidgetListRequest: { id: 1, widgetName: 'PinnedListWidget' },
    });
    const pickerSheet = findFirst(
      pickerTree,
      (n) => typeof n.type === 'function' && n.type.name === 'WidgetListPickerSheet',
    );
    expect(pickerSheet).not.toBeNull();
    expect(pickerSheet?.props.visible).toBe(true);
    expect(pickerSheet?.props.widgetName).toBe('PinnedListWidget');
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
}

describe('ListsScreen decluttered menu rows & collapsible sections (#462)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.asyncStore.clear();
    mocks.resetHooks();
    mocks.smartViewCounts.today = 3;
    mocks.smartViewCounts.overdue = 2;
    mocks.smartViewCounts.upcoming = 5;
    mocks.smartViewCounts.unscheduled = 4;
    mocks.queryDataState.activeLists = [...mocks.ownedLists, ...mocks.sharedLists];
    mocks.queryDataState.archivedLists = [...mocks.archivedLists];
    mocks.queryControls.isRefetching = false;
    mocks.queryControls.refetchLists.mockReset().mockResolvedValue({});
    mocks.queryControls.refetchArchived.mockReset().mockResolvedValue({});
    mocks.queryControls.refetchPreview.mockReset().mockResolvedValue({});
    mocks.queryControls.refetchAllTodos.mockReset().mockResolvedValue({});
  });

  const renderListsScreen = (overrides: Partial<Parameters<typeof ListsScreen>[0]> = {}) => {
    mocks.resetHookCursor();
    return ListsScreen({
      activeListId: 'own-1',
      onSelectList: vi.fn(),
      ...overrides,
    });
  };

  it('renders Insights and collapsed-by-default Smart Views menu card with Overdue (red) and Today badges', () => {
    const tree = renderListsScreen();

    expect(findFirst(tree, (n) => n.props.testID === 'lists-smart-views-strip')).toBeNull();
    expect(findFirst(tree, (n) => n.props.testID === 'lists-menu-card')).not.toBeNull();
    expect(findFirst(tree, (n) => n.props.testID === 'lists-insights-row')).not.toBeNull();

    const svToggle = findFirst(tree, (n) => n.props.testID === 'lists-smart-views-toggle');
    expect(svToggle).not.toBeNull();
    expect(svToggle!.props.accessibilityState).toEqual({ expanded: false });
    expect(findFirst(tree, (n) => n.props.testID === 'lists-smart-views-content')).toBeNull();
    expect(findFirst(tree, (n) => n.props.testID === 'smart-view-pill-unscheduled')).toBeNull();

    const overdueBadge = findFirst(
      tree,
      (n) => n.props.testID === 'lists-smart-views-badge-overdue',
    );
    const todayBadge = findFirst(tree, (n) => n.props.testID === 'lists-smart-views-badge-today');
    expect(overdueBadge).not.toBeNull();
    expect(collectText(overdueBadge).replace(/\s+/g, ' ')).toBe('2 overdue');
    const overdueBadgeText = findFirst(overdueBadge, (n) => n.type === mocks.Text);
    expect(flattenStyle(overdueBadgeText?.props.style).color).toBe('#ef4444');

    expect(todayBadge).not.toBeNull();
    expect(collectText(todayBadge).replace(/\s+/g, ' ')).toBe('3 today');
  });

  it('hides collapsed Smart Views badges when overdue and today counts are 0', () => {
    mocks.smartViewCounts.overdue = 0;
    mocks.smartViewCounts.today = 0;
    const tree = renderListsScreen();

    expect(findFirst(tree, (n) => n.props.testID === 'lists-smart-views-badge-overdue')).toBeNull();
    expect(findFirst(tree, (n) => n.props.testID === 'lists-smart-views-badge-today')).toBeNull();
  });

  it('expands Smart Views inline on tap, shows all 4 views with counts, hides summary badges, and persists state', async () => {
    const initialTree = renderListsScreen();
    const svToggle = findFirst(initialTree, (n) => n.props.testID === 'lists-smart-views-toggle')!;
    invokeProp(svToggle, 'onPress');

    const expandedTree = renderListsScreen();
    expect(
      findFirst(expandedTree, (n) => n.props.testID === 'lists-smart-views-content'),
    ).not.toBeNull();
    expect(
      findFirst(expandedTree, (n) => n.props.testID === 'lists-smart-views-badge-overdue'),
    ).toBeNull();

    for (const kind of ['today', 'overdue', 'upcoming', 'unscheduled'] as const) {
      const pill = findFirst(expandedTree, (n) => n.props.testID === `smart-view-pill-${kind}`);
      expect(pill).not.toBeNull();
    }
    expect(
      collectText(findFirst(expandedTree, (n) => n.props.testID === 'smart-view-pill-today')),
    ).toContain('3');
    expect(
      collectText(findFirst(expandedTree, (n) => n.props.testID === 'smart-view-pill-overdue')),
    ).toContain('2');
    expect(
      collectText(findFirst(expandedTree, (n) => n.props.testID === 'smart-view-pill-upcoming')),
    ).toContain('5');
    expect(
      collectText(findFirst(expandedTree, (n) => n.props.testID === 'smart-view-pill-unscheduled')),
    ).toContain('4');

    await vi.waitFor(async () => {
      const saved = await getListsSectionPreferences('user-1');
      expect(saved.smartViewsExpanded).toBe(true);
    });
  });

  it('renders My lists expanded by default and Shared with me & Archived collapsed by default, persisting toggles', async () => {
    const tree = renderListsScreen();

    const mineHeader = findFirst(tree, (n) => n.props.testID === 'lists-section-toggle-mine');
    const sharedHeader = findFirst(tree, (n) => n.props.testID === 'lists-section-toggle-shared');
    const archivedHeader = findFirst(
      tree,
      (n) => n.props.testID === 'lists-section-toggle-archived',
    );
    expect(collectText(mineHeader)).toContain('My lists (2)');
    expect(collectText(sharedHeader)).toContain('Shared with me (1)');
    expect(collectText(archivedHeader)).toContain('Archived (1)');

    expect(mineHeader!.props.accessibilityState).toEqual({ expanded: true });
    expect(sharedHeader!.props.accessibilityState).toEqual({ expanded: false });
    expect(archivedHeader!.props.accessibilityState).toEqual({ expanded: false });

    // Only My lists rows render initially
    expect(findFirst(tree, (n) => n.props.testID === 'list-row-own-1')).not.toBeNull();
    expect(findFirst(tree, (n) => n.props.testID === 'list-row-sh-1')).toBeNull();
    expect(findFirst(tree, (n) => n.props.testID === 'list-row-arch-1')).toBeNull();

    // Collapse My lists, expand Shared with me and Archived
    invokeProp(mineHeader, 'onPress');
    let nextTree = renderListsScreen();
    invokeProp(
      findFirst(nextTree, (n) => n.props.testID === 'lists-section-toggle-shared'),
      'onPress',
    );
    nextTree = renderListsScreen();
    invokeProp(
      findFirst(nextTree, (n) => n.props.testID === 'lists-section-toggle-archived'),
      'onPress',
    );
    nextTree = renderListsScreen();

    expect(findFirst(nextTree, (n) => n.props.testID === 'list-row-own-1')).toBeNull();
    expect(findFirst(nextTree, (n) => n.props.testID === 'list-row-sh-1')).not.toBeNull();
    expect(findFirst(nextTree, (n) => n.props.testID === 'list-row-arch-1')).not.toBeNull();

    await vi.waitFor(async () => {
      const saved = await getListsSectionPreferences('user-1');
      expect(saved).toEqual({
        smartViewsExpanded: false,
        myListsExpanded: false,
        sharedListsExpanded: true,
        archivedListsExpanded: true,
      });
    });
  });

  it('preserves two-pane selection, Insights press, pinned-list picker mode, and active search', () => {
    const onSelectTimeInsights = vi.fn();
    const onSelectSmartView = vi.fn();

    const phoneControlledOpen = renderListsScreen({
      isTwoPane: false,
      activeTimeInsights: true,
      activeSmartView: null,
      onSelectTimeInsights,
      onSelectSmartView,
    });
    expect(findFirst(phoneControlledOpen, (n) => n.props.testID === 'lists-menu-card')).toBeNull();
    const phoneControlledClosed = renderListsScreen({
      isTwoPane: false,
      activeTimeInsights: false,
      activeSmartView: null,
      onSelectTimeInsights,
      onSelectSmartView,
    });
    expect(
      findFirst(phoneControlledClosed, (n) => n.props.testID === 'lists-menu-card'),
    ).not.toBeNull();

    const twoPaneTree = renderListsScreen({
      isTwoPane: true,
      activeTimeInsights: true,
      activeSmartView: null,
      onSelectTimeInsights,
      onSelectSmartView,
    });
    const insightsRow = findFirst(twoPaneTree, (n) => n.props.testID === 'lists-insights-row')!;
    expect(insightsRow.props.accessibilityState).toEqual({ selected: true });
    invokeProp(insightsRow, 'onPress');
    expect(onSelectTimeInsights).toHaveBeenCalledWith(false);

    // Widget list picker sheet opens deferred from generalized pickWidgetListRequest
    assertDeferredWidgetPickerOpens(renderListsScreen);

    // Active search renders GlobalSearchResults instead of SectionList
    mocks.resetHooks();
    const freshTree = renderListsScreen({
      isTwoPane: true,
      activeTimeInsights: false,
      onSelectTimeInsights,
      onSelectSmartView,
    });
    const searchInput = findFirst(
      freshTree,
      (n) => n.props.testID === 'lists-global-search-input',
    )!;
    invokeProp(searchInput, 'onChangeText', 'Personal');
    const searchTree = renderListsScreen({
      isTwoPane: true,
      activeTimeInsights: false,
      onSelectTimeInsights,
      onSelectSmartView,
    });
    expect(
      findAll(
        searchTree,
        (n) => typeof n.type === 'function' && n.type.name === 'GlobalSearchResults',
      ),
    ).toHaveLength(1);
    expect(findFirst(searchTree, (n) => n.props.testID === 'lists-menu-card')).toBeNull();
  });

  it('drives RefreshControl strictly from manual pull-to-refresh state, not background isRefetching', async () => {
    mocks.queryControls.isRefetching = true;
    const backgroundTree = renderListsScreen();
    const bgList = findFirst(backgroundTree, (n) => n.props.testID === 'section-list')!;
    const bgControl = readRefreshControlProps(bgList);
    expect(bgControl.refreshing).toBe(false);

    mocks.queryControls.isRefetching = false;
    let resolveLists!: () => void;
    let resolveArchived!: () => void;
    let resolveAllTodos!: () => void;
    let resolvePreview!: () => void;
    mocks.queryControls.refetchLists.mockImplementationOnce(
      () =>
        new Promise<Record<string, never>>((resolve) => {
          resolveLists = () => resolve({});
        }),
    );
    mocks.queryControls.refetchArchived.mockImplementationOnce(
      () =>
        new Promise<Record<string, never>>((resolve) => {
          resolveArchived = () => resolve({});
        }),
    );
    mocks.queryControls.refetchAllTodos.mockImplementationOnce(
      () =>
        new Promise<Record<string, never>>((resolve) => {
          resolveAllTodos = () => resolve({});
        }),
    );
    mocks.queryControls.refetchPreview.mockImplementationOnce(
      () =>
        new Promise<Record<string, never>>((resolve) => {
          resolvePreview = () => resolve({});
        }),
    );

    bgControl.onRefresh();
    expect(mocks.queryControls.refetchLists).toHaveBeenCalledTimes(1);
    expect(mocks.queryControls.refetchArchived).toHaveBeenCalledTimes(1);
    expect(mocks.queryControls.refetchAllTodos).toHaveBeenCalledTimes(1);
    expect(mocks.queryControls.refetchPreview).toHaveBeenCalledTimes(1);

    const refreshingControl = readRefreshControlProps(
      findFirst(renderListsScreen(), (n) => n.props.testID === 'section-list'),
    );
    expect(refreshingControl.refreshing).toBe(true);

    // Still refreshing until ALL refetch promises settle
    resolveLists();
    resolveArchived();
    resolveAllTodos();
    await Promise.resolve();
    const stillRefreshingControl = readRefreshControlProps(
      findFirst(renderListsScreen(), (n) => n.props.testID === 'section-list'),
    );
    expect(stillRefreshingControl.refreshing).toBe(true);

    resolvePreview();
    await Promise.resolve();
    await Promise.resolve();
    const settledControl = readRefreshControlProps(
      findFirst(renderListsScreen(), (n) => n.props.testID === 'section-list'),
    );
    expect(settledControl.refreshing).toBe(false);

    // Resets to false in finally even if a refetch rejects
    let rejectLists!: () => void;
    mocks.queryControls.refetchLists.mockImplementationOnce(
      () =>
        new Promise<Record<string, never>>((_resolve, reject) => {
          rejectLists = () => reject(new Error('network failed'));
        }),
    );
    bgControl.onRefresh();
    expect(
      readRefreshControlProps(
        findFirst(renderListsScreen(), (n) => n.props.testID === 'section-list'),
      ).refreshing,
    ).toBe(true);

    const onUnhandled = () => {};
    process.once('unhandledRejection', onUnhandled);
    rejectLists();
    await new Promise((r) => setTimeout(r, 0));
    process.removeListener('unhandledRejection', onUnhandled);

    expect(
      readRefreshControlProps(
        findFirst(renderListsScreen(), (n) => n.props.testID === 'section-list'),
      ).refreshing,
    ).toBe(false);
  });

  it('reloads recovered draft counts when lists or archived lists change and filters to loaded ids', async () => {
    mocks.loadRecoveredDraftCountsByList
      .mockReset()
      .mockResolvedValueOnce({ 'own-1': 2, 'deleted-list': 5 })
      .mockResolvedValueOnce({ 'own-1': 1, 'own-3': 4, 'stale-9': 9 })
      .mockResolvedValueOnce({ 'own-1': 1, 'own-3': 4, 'arch-2': 3 });

    void renderListsScreen();
    mocks.flushEffects();
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.loadRecoveredDraftCountsByList).toHaveBeenCalledTimes(1);

    let tree = renderListsScreen();
    expect(
      findFirst(tree, (n) => n.props.testID === 'list-row-own-1')?.props.unsavedDraftCount,
    ).toBe(2);

    // Same list array references must not trigger another reload.
    mocks.flushEffects();
    expect(mocks.loadRecoveredDraftCountsByList).toHaveBeenCalledTimes(1);

    // Updating active lists reloads draft counts and picks up the new list's count.
    mocks.queryDataState.activeLists = [
      ...mocks.ownedLists,
      {
        id: 'own-3',
        name: 'Errands',
        ownerId: 'user-1',
        createdAt: 5,
        shareMode: 'private',
        isOwner: true,
      },
      ...mocks.sharedLists,
    ];
    void renderListsScreen();
    mocks.flushEffects();
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.loadRecoveredDraftCountsByList).toHaveBeenCalledTimes(2);

    tree = renderListsScreen();
    expect(
      findFirst(tree, (n) => n.props.testID === 'list-row-own-1')?.props.unsavedDraftCount,
    ).toBe(1);
    expect(
      findFirst(tree, (n) => n.props.testID === 'list-row-own-3')?.props.unsavedDraftCount,
    ).toBe(4);

    // Updating archived lists also reloads draft counts.
    mocks.queryDataState.archivedLists = [
      ...mocks.archivedLists,
      {
        id: 'arch-2',
        name: 'Old Project',
        ownerId: 'user-1',
        createdAt: 6,
        shareMode: 'private',
        isOwner: true,
        isArchived: true,
      },
    ];
    void renderListsScreen();
    mocks.flushEffects();
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.loadRecoveredDraftCountsByList).toHaveBeenCalledTimes(3);
  });
});

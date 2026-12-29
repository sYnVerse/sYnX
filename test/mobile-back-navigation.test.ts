import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@react-navigation/native', () => ({
  createNavigationContainerRef: () => ({
    isReady: () => false,
    navigate: () => {},
    resetRoot: () => {},
    getCurrentRoute: () => undefined,
    goBack: () => {},
    canGoBack: () => false,
  }),
}));
import {
  TAB_ROUTES,
  buildTabResetState,
  isTabRouteName,
  mapDeepLinkSettingsSection,
  resolveDeepLinkTabTarget,
} from '../mobile/src/navigation/navigationRoutes';
import { parseDeepLinkUrl } from '../shared/deep-link';

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    configurable: true,
    writable: true,
  });

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  type EffectCallback = () => void | (() => void);
  const effectCallbacks: { fn: EffectCallback; cleanup?: void | (() => void) }[] = [];
  let stateIndex = 0;
  const stateValues: unknown[] = [];
  let refIndex = 0;
  const refs: { current: unknown }[] = [];

  const resetHooks = () => {
    effectCallbacks.length = 0;
    stateIndex = 0;
    stateValues.length = 0;
    refIndex = 0;
    refs.length = 0;
  };
  const resetRenderCursor = () => {
    stateIndex = 0;
    refIndex = 0;
  };
  const runEffects = () => {
    for (const entry of effectCallbacks) {
      entry.cleanup = entry.fn();
    }
  };
  const runCleanups = () => {
    for (const entry of effectCallbacks) {
      if (typeof entry.cleanup === 'function') {
        entry.cleanup();
      }
    }
  };

  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: (init: unknown) => {
      const idx = stateIndex++;
      if (!(idx in stateValues)) {
        stateValues[idx] = typeof init === 'function' ? Reflect.apply(init, undefined, []) : init;
      }
      const setState = (next: unknown) => {
        stateValues[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [stateValues[idx]]) : next;
      };
      return [stateValues[idx], setState];
    },
    useEffect: (fn: EffectCallback) => {
      effectCallbacks.push({ fn });
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: (fn: unknown) => fn,
    useRef: (init: unknown) => {
      const idx = refIndex++;
      if (!(idx in refs)) {
        refs[idx] = { current: init };
      }
      return refs[idx];
    },
  };
  react.default = react;

  const backListeners: {
    event: string;
    handler: () => boolean;
    remove: ReturnType<typeof vi.fn>;
  }[] = [];
  const BackHandler = {
    addEventListener: vi.fn((event: string, handler: () => boolean) => {
      const remove = vi.fn();
      backListeners.push({ event, handler, remove });
      return { remove };
    }),
  };

  const StubComponent = function StubComponent() {
    return null;
  };

  return {
    jsxRuntime,
    react,
    resetHooks,
    resetRenderCursor,
    runEffects,
    runCleanups,
    backListeners,
    BackHandler,
    StubComponent,
    getStateValues: () => stateValues,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('react-native', () => ({
  ActivityIndicator: mocks.StubComponent,
  BackHandler: mocks.BackHandler,
  Platform: { OS: 'android', select: (obj: Record<string, unknown>) => obj.android ?? obj.default },
  RefreshControl: mocks.StubComponent,
  ScrollView: mocks.StubComponent,
  SectionList: mocks.StubComponent,
  StyleSheet: { create: (s: unknown) => s },
  Text: mocks.StubComponent,
  TextInput: mocks.StubComponent,
  TouchableOpacity: mocks.StubComponent,
  View: mocks.StubComponent,
}));
vi.mock('react-native-svg', () => ({
  __esModule: true,
  default: mocks.StubComponent,
  G: mocks.StubComponent,
  Rect: mocks.StubComponent,
  Text: mocks.StubComponent,
}));
vi.mock('lucide-react-native', () => ({
  ArrowLeft: mocks.StubComponent,
  Download: mocks.StubComponent,
  FolderPlus: mocks.StubComponent,
  Trash2: mocks.StubComponent,
  Pencil: mocks.StubComponent,
  Share2: mocks.StubComponent,
  Pin: mocks.StubComponent,
  Search: mocks.StubComponent,
  X: mocks.StubComponent,
  History: mocks.StubComponent,
  List: mocks.StubComponent,
  ListTree: mocks.StubComponent,
  Archive: mocks.StubComponent,
  ArchiveRestore: mocks.StubComponent,
  ChevronDown: mocks.StubComponent,
  ChevronRight: mocks.StubComponent,
  ChevronUp: mocks.StubComponent,
  BarChart3: mocks.StubComponent,
  CalendarClock: mocks.StubComponent,
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {}),
  },
}));
vi.mock('expo-haptics', () => ({
  impactAsync: vi.fn(),
  notificationAsync: vi.fn(),
  selectionAsync: vi.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: [],
    isLoading: false,
    isRefetching: false,
    refetch: vi.fn(),
    isError: false,
    error: null,
  }),
  useMutation: () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useQueryClient: () => ({
    invalidateQueries: vi.fn(),
    setQueryData: vi.fn(),
    getQueryData: vi.fn(),
  }),
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      isDark: false,
      accent: '#6366F1',
      accentLight: '#EEF2FF',
      bg: '#FFFFFF',
      cardBg: '#FFFFFF',
      cardBorder: '#E5E7EB',
      inputBg: '#F3F4F6',
      inputBorder: '#D1D5DB',
      inputPlaceholder: '#9CA3AF',
      textPrimary: '#111827',
      textSecondary: '#6B7280',
      textMuted: '#9CA3AF',
      danger: '#EF4444',
      success: '#10B981',
      border: '#E5E7EB',
      modalBg: '#FFFFFF',
      overlay: 'rgba(0,0,0,0.4)',
    },
  }),
}));
vi.mock('../mobile/src/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'u1' }, token: 'tok' }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({ showToast: vi.fn(), dismissToast: vi.fn() }),
}));
vi.mock('../mobile/src/hooks/useResponsiveLayout', () => ({
  useResponsiveLayout: () => ({
    width: 400,
    height: 800,
    isTwoPane: false,
    isWideTablet: false,
    isTablet: false,
    isLandscape: false,
    paneGap: 0,
  }),
}));
vi.mock('../mobile/src/hooks/useTimeStats', () => ({
  useTimeStats: () => ({
    data: null,
    isLoading: true,
    error: null,
  }),
}));
vi.mock('../mobile/src/hooks/useSmartViews', () => ({
  useSmartViews: () => ({
    sourceTodos: [],
    isLoading: false,
    refetchAllTodos: vi.fn(),
    nowMs: Date.now(),
    timeZone: 'UTC',
    counts: { today: 0, overdue: 0, upcoming: 0, unscheduled: 0 },
    groups: { today: [], overdue: [], upcoming: [], unscheduled: [] },
    subtasksByParentId: new Map(),
    toggleComplete: vi.fn(),
    toggleTimer: vi.fn(),
    saveEditedTask: vi.fn(),
    rescheduleOverdue: vi.fn(),
    isReschedulingOverdue: false,
    quickScheduleTask: vi.fn(),
    quickSchedulingIds: new Set(),
  }),
}));
vi.mock('../mobile/src/hooks/useTaskSortPreferences', () => ({
  useTaskSortPreferences: () => ({
    appDefault: 'manual',
    overrides: {},
    setAppDefault: vi.fn(),
    setListOverride: vi.fn(),
  }),
}));
vi.mock('../mobile/src/hooks/useArchivePreferences', () => ({
  useArchivePreferences: () => ({
    archiveSuggestionsEnabled: false,
    setArchiveSuggestionsEnabled: vi.fn(),
  }),
}));
vi.mock('../mobile/src/hooks/useListSectionCollapsed', () => ({
  useListSectionCollapsed: () => ({
    collapsed: { smartViews: true, myLists: false, shared: false, archived: true },
    toggleSection: vi.fn(),
  }),
}));
vi.mock('../mobile/src/utils/exportCompletions', () => ({
  exportCompletionsCsv: vi.fn(),
}));
vi.mock('../mobile/src/utils/appAlert', () => ({
  showAppAlert: vi.fn(),
}));
vi.mock('../mobile/src/utils/pinnedWidgetStorage', () => ({
  getPinnedWidgetConfig: vi.fn(async () => null),
  setPinnedWidgetListId: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  syncPinnedWidgetSnapshot: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/components/SmartViewPane', () => ({
  SmartViewPane: mocks.StubComponent,
}));
vi.mock('../mobile/src/components/TaskModal', () => ({
  TaskModal: mocks.StubComponent,
}));
vi.mock('../mobile/src/components/ListRow', () => ({
  ListRow: mocks.StubComponent,
}));
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => {}),
  deleteItemAsync: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: vi.fn(async () => ({ data: { lists: [] } })),
}));
vi.mock('../mobile/src/components/OfflineQueueBanner', () => ({
  OfflineQueueBanner: mocks.StubComponent,
}));
vi.mock('../mobile/src/components/GlobalSearchResults', () => ({
  GlobalSearchResults: mocks.StubComponent,
}));
vi.mock('../mobile/src/components/SkeletonLoader', () => ({
  ListCardSkeleton: mocks.StubComponent,
}));
vi.mock('../mobile/src/components/EditListModal', () => ({
  EditListModal: mocks.StubComponent,
}));
vi.mock('../mobile/src/components/ShareListModal', () => ({
  ShareListModal: mocks.StubComponent,
}));
vi.mock('../mobile/src/components/ActivityLogModal', () => ({
  ActivityLogModal: mocks.StubComponent,
}));
vi.mock('../mobile/src/components/WidgetPinModal', () => ({
  WidgetPinModal: mocks.StubComponent,
}));

import { TimeInsightsPane } from '../mobile/src/components/TimeInsightsPane';
import { ListsScreen } from '../mobile/src/screens/ListsScreen';
import bottomTabNavigatorRaw from '../mobile/src/navigation/BottomTabNavigator.tsx?raw';
import deepLinkRoutingRaw from '../mobile/src/navigation/useDeepLinkRouting.ts?raw';

describe('navigationRoutes typed tab routing helpers', () => {
  it('validates supported tab route names and builds clean reset states', () => {
    expect(TAB_ROUTES).toEqual(['tasks', 'calendar', 'lists', 'settings']);
    expect(isTabRouteName('tasks')).toBe(true);
    expect(isTabRouteName('calendar')).toBe(true);
    expect(isTabRouteName('lists')).toBe(true);
    expect(isTabRouteName('settings')).toBe(true);
    expect(isTabRouteName('unknown')).toBe(false);
    expect(isTabRouteName(null)).toBe(false);

    expect(buildTabResetState('calendar')).toEqual({
      index: 0,
      routes: [{ name: 'calendar' }],
    });
  });

  it('maps deep-link settings sections and tab targets cleanly', () => {
    expect(mapDeepLinkSettingsSection('themes')).toBe('appearance');
    expect(mapDeepLinkSettingsSection('widgets')).toBe('integrations');
    expect(mapDeepLinkSettingsSection('changelog')).toBe('about');
    expect(resolveDeepLinkTabTarget(parseDeepLinkUrl('synx://settings/themes'))).toEqual({
      tab: 'settings',
      settingsSection: 'appearance',
    });
    expect(resolveDeepLinkTabTarget(parseDeepLinkUrl('synx://calendar?date=2026-12-27'))).toEqual({
      tab: 'calendar',
    });
    expect(resolveDeepLinkTabTarget(parseDeepLinkUrl('synx://search?q=milk'))).toEqual({
      tab: 'lists',
    });
    expect(resolveDeepLinkTabTarget(parseDeepLinkUrl('synx://notifications'))).toEqual({
      tab: 'settings',
      settingsSection: 'notifications',
    });
  });
});

describe('TimeInsightsPane hardware back button', () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.backListeners.length = 0;
    mocks.BackHandler.addEventListener.mockClear();
  });

  it('registers hardwareBackPress when onBack is provided, calls onBack, and removes on cleanup', () => {
    const onBack = vi.fn();
    void TimeInsightsPane({ onBack });
    mocks.runEffects();

    expect(mocks.BackHandler.addEventListener).toHaveBeenCalledTimes(1);
    expect(mocks.backListeners[0]?.event).toBe('hardwareBackPress');

    const handled = mocks.backListeners[0].handler();
    expect(handled).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);

    mocks.runCleanups();
    expect(mocks.backListeners[0].remove).toHaveBeenCalledTimes(1);
  });

  it('does not register hardwareBackPress when onBack is omitted', () => {
    void TimeInsightsPane({});
    mocks.runEffects();

    expect(mocks.BackHandler.addEventListener).not.toHaveBeenCalled();
  });
});

describe('ListsScreen search hardware back button', () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.backListeners.length = 0;
    mocks.BackHandler.addEventListener.mockClear();
  });

  const renderLists = (overrides: Record<string, unknown> = {}) =>
    ListsScreen({
      activeListId: 'list-1',
      onSelectList: vi.fn(),
      ...overrides,
    });

  it('does not register hardwareBackPress when searchQuery is empty', () => {
    void renderLists();
    mocks.runEffects();

    expect(mocks.BackHandler.addEventListener).not.toHaveBeenCalled();
  });

  it('clears searchQuery and returns true on hardwareBackPress when search is active', () => {
    // First render to discover the searchQuery TextInput's onChangeText handler.
    const tree = renderLists();
    mocks.runEffects();
    const findSearchInput = (node: unknown): Record<string, unknown> | null => {
      if (!node || typeof node !== 'object') return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const found = findSearchInput(item);
          if (found) return found;
        }
        return null;
      }
      const el = node as { props?: Record<string, unknown> };
      if (el.props?.testID === 'lists-global-search-input') {
        return el.props;
      }
      return findSearchInput(el.props?.children);
    };

    const inputProps = findSearchInput(tree);
    expect(inputProps).not.toBeNull();
    const onChangeText = inputProps?.onChangeText;
    expect(typeof onChangeText).toBe('function');
    if (typeof onChangeText === 'function') Reflect.apply(onChangeText, undefined, ['groceries']);

    // Re-render with non-empty searchQuery.
    mocks.resetRenderCursor();
    mocks.backListeners.length = 0;
    mocks.BackHandler.addEventListener.mockClear();
    void renderLists();
    mocks.runEffects();

    expect(mocks.BackHandler.addEventListener).toHaveBeenCalledTimes(1);
    expect(mocks.backListeners[0]?.event).toBe('hardwareBackPress');

    const handled = mocks.backListeners[0].handler();
    expect(handled).toBe(true);

    // Re-render and verify searchQuery was cleared to "".
    mocks.resetRenderCursor();
    const afterTree = renderLists();
    const afterInput = findSearchInput(afterTree);
    expect(afterInput?.value).toBe('');

    mocks.runCleanups();
    expect(mocks.backListeners[0].remove).toHaveBeenCalledTimes(1);
  });

  it('does not intercept back for search when a SmartView or TimeInsights pane is active', () => {
    const findSearchInput = (node: unknown): Record<string, unknown> | null => {
      if (!node || typeof node !== 'object') return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const found = findSearchInput(item);
          if (found) return found;
        }
        return null;
      }
      const el = node as { props?: Record<string, unknown> };
      if (el.props?.testID === 'lists-global-search-input') {
        return el.props;
      }
      return findSearchInput(el.props?.children);
    };

    const tree = renderLists();
    const inputProps = findSearchInput(tree);
    expect(typeof inputProps?.onChangeText).toBe('function');
    if (typeof inputProps?.onChangeText === 'function') {
      Reflect.apply(inputProps.onChangeText, undefined, ['milk']);
    }

    mocks.resetRenderCursor();
    mocks.backListeners.length = 0;
    mocks.BackHandler.addEventListener.mockClear();
    void renderLists({
      activeSmartView: 'today',
      onSelectSmartView: vi.fn(),
    });
    mocks.runEffects();

    expect(mocks.BackHandler.addEventListener).not.toHaveBeenCalled();
  });
});

describe('BottomTabNavigator React Navigation history & warm deep-link/notification routing', () => {
  it('routes warm deep links and notification taps via navigate and resets root on cold starts', () => {
    const navSrc = bottomTabNavigatorRaw.replace(/\r\n/g, '\n');
    const routingSrc = deepLinkRoutingRaw.replace(/\r\n/g, '\n');

    expect(navSrc).toContain('backBehavior="history"');
    expect(navSrc).toContain('navigationRef');
    expect(navSrc).toContain('tabBar={renderTabBar}');
    expect(navSrc).toContain('useUnsavedSettingsBackGuard');
    expect(navSrc).toMatch(
      /switchToTabRef\.current\(['"]tasks['"],\s*\{\s*resetHistory:\s*Boolean\(options\?\.isColdStart\)\s*\}\);/,
    );
    expect(routingSrc).toMatch(
      /Linking\.getInitialURL\(\)\.then\(\(url\) => \{\s*handleDeepLink\(url,\s*\{\s*isColdStart:\s*true\s*\}\);\s*\}\);/,
    );
    expect(routingSrc).toMatch(
      /Linking\.addEventListener\(['"]url['"],\s*\(event\) => \{\s*handleDeepLink\(event\.url,\s*\{\s*isColdStart:\s*false\s*\}\);\s*\}\);/,
    );
    expect(routingSrc).toMatch(/deps\.switchToTab\(['"]lists['"],\s*\{\s*resetHistory\s*\}\);/);
    expect(routingSrc).toMatch(/deps\.switchToTab\(['"]calendar['"],\s*\{\s*resetHistory\s*\}\);/);
    expect(routingSrc).toMatch(/deps\.switchToTab\(['"]settings['"],\s*\{\s*resetHistory\s*\}\);/);
    expect(routingSrc).toContain(
      'subscribeToTaskCompleteRequests((url) => handleDeepLink(url, { isColdStart: false }))',
    );
    expect(routingSrc).toContain('applyDeepLinkedList(target.listId, { isColdStart: false });');
  });
});

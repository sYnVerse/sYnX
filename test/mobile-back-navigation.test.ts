import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MAX_TAB_HISTORY,
  popTabHistory,
  pushTabHistory,
  resolveHardwareBack,
  resolveTabSwitch,
} from "../mobile/src/utils/tabHistory";
import type { TabType } from "../mobile/src/components/FloatingTabBar";

const mocks = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__DEV__ = false;

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for("react.fragment") };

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
      if (typeof entry.cleanup === "function") {
        entry.cleanup();
      }
    }
  };

  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: (init: unknown) => {
      const idx = stateIndex++;
      if (!(idx in stateValues)) {
        stateValues[idx] = typeof init === "function" ? (init as () => unknown)() : init;
      }
      const setState = (next: unknown) => {
        stateValues[idx] =
          typeof next === "function"
            ? (next as (prev: unknown) => unknown)(stateValues[idx])
            : next;
      };
      return [stateValues[idx], setState];
    },
    useEffect: (fn: EffectCallback) => {
      effectCallbacks.push({ fn });
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T>(fn: T) => fn,
    useRef: <T>(init: T) => {
      const idx = refIndex++;
      if (!(idx in refs)) {
        refs[idx] = { current: init };
      }
      return refs[idx];
    },
  };
  react.default = react;

  const backListeners: { event: string; handler: () => boolean; remove: ReturnType<typeof vi.fn> }[] =
    [];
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

vi.mock("react", () => mocks.react);
vi.mock("react/jsx-runtime", () => mocks.jsxRuntime);
vi.mock("react/jsx-dev-runtime", () => mocks.jsxRuntime);
vi.mock("react-native", () => ({
  ActivityIndicator: mocks.StubComponent,
  BackHandler: mocks.BackHandler,
  Platform: { OS: "android", select: (obj: Record<string, unknown>) => obj.android ?? obj.default },
  RefreshControl: mocks.StubComponent,
  ScrollView: mocks.StubComponent,
  SectionList: mocks.StubComponent,
  StyleSheet: { create: (s: unknown) => s },
  Text: mocks.StubComponent,
  TextInput: mocks.StubComponent,
  TouchableOpacity: mocks.StubComponent,
  View: mocks.StubComponent,
}));
vi.mock("react-native-svg", () => ({
  __esModule: true,
  default: mocks.StubComponent,
  G: mocks.StubComponent,
  Rect: mocks.StubComponent,
  Text: mocks.StubComponent,
}));
vi.mock("lucide-react-native", () => ({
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
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {}),
  },
}));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(),
  notificationAsync: vi.fn(),
  selectionAsync: vi.fn(),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
  NotificationFeedbackType: { Success: "success", Error: "error" },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("@tanstack/react-query", () => ({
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
vi.mock("../mobile/src/context/ThemeContext", () => ({
  useTheme: () => ({
    theme: {
      isDark: false,
      accent: "#6366F1",
      accentLight: "#EEF2FF",
      bg: "#FFFFFF",
      cardBg: "#FFFFFF",
      cardBorder: "#E5E7EB",
      inputBg: "#F3F4F6",
      inputBorder: "#D1D5DB",
      inputPlaceholder: "#9CA3AF",
      textPrimary: "#111827",
      textSecondary: "#6B7280",
      textMuted: "#9CA3AF",
      danger: "#EF4444",
      success: "#10B981",
      border: "#E5E7EB",
      modalBg: "#FFFFFF",
      overlay: "rgba(0,0,0,0.4)",
    },
  }),
}));
vi.mock("../mobile/src/context/AuthContext", () => ({
  useAuth: () => ({ user: { userId: "u1" }, token: "tok" }),
}));
vi.mock("../mobile/src/context/ToastContext", () => ({
  useToast: () => ({ showToast: vi.fn(), dismissToast: vi.fn() }),
}));
vi.mock("../mobile/src/hooks/useResponsiveLayout", () => ({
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
vi.mock("../mobile/src/hooks/useTimeStats", () => ({
  useTimeStats: () => ({
    data: null,
    isLoading: true,
    error: null,
  }),
}));
vi.mock("../mobile/src/hooks/useSmartViews", () => ({
  useSmartViews: () => ({
    sourceTodos: [],
    isLoading: false,
    refetchAllTodos: vi.fn(),
    nowMs: Date.now(),
    timeZone: "UTC",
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
vi.mock("../mobile/src/hooks/useTaskSortPreferences", () => ({
  useTaskSortPreferences: () => ({
    appDefault: "manual",
    overrides: {},
    setAppDefault: vi.fn(),
    setListOverride: vi.fn(),
  }),
}));
vi.mock("../mobile/src/hooks/useArchivePreferences", () => ({
  useArchivePreferences: () => ({
    archiveSuggestionsEnabled: false,
    setArchiveSuggestionsEnabled: vi.fn(),
  }),
}));
vi.mock("../mobile/src/hooks/useListSectionCollapsed", () => ({
  useListSectionCollapsed: () => ({
    collapsed: { smartViews: true, myLists: false, shared: false, archived: true },
    toggleSection: vi.fn(),
  }),
}));
vi.mock("../mobile/src/utils/exportCompletions", () => ({
  exportCompletionsCsv: vi.fn(),
}));
vi.mock("../mobile/src/utils/appAlert", () => ({
  showAppAlert: vi.fn(),
}));
vi.mock("../mobile/src/utils/pinnedWidgetStorage", () => ({
  getPinnedWidgetConfig: vi.fn(async () => null),
  setPinnedWidgetListId: vi.fn(async () => {}),
}));
vi.mock("../mobile/src/services/widgetSync", () => ({
  syncPinnedWidgetSnapshot: vi.fn(async () => {}),
}));
vi.mock("../mobile/src/components/SmartViewPane", () => ({
  SmartViewPane: mocks.StubComponent,
}));
vi.mock("../mobile/src/components/TaskModal", () => ({
  TaskModal: mocks.StubComponent,
}));
vi.mock("../mobile/src/components/ListRow", () => ({
  ListRow: mocks.StubComponent,
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => {}),
  deleteItemAsync: vi.fn(async () => {}),
}));
vi.mock("../mobile/src/api/callMobileApi", () => ({
  callMobileApi: vi.fn(async () => ({ data: { lists: [] } })),
}));
vi.mock("../mobile/src/components/OfflineQueueBanner", () => ({
  OfflineQueueBanner: mocks.StubComponent,
}));
vi.mock("../mobile/src/components/GlobalSearchResults", () => ({
  GlobalSearchResults: mocks.StubComponent,
}));
vi.mock("../mobile/src/components/SkeletonLoader", () => ({
  ListCardSkeleton: mocks.StubComponent,
}));
vi.mock("../mobile/src/components/EditListModal", () => ({
  EditListModal: mocks.StubComponent,
}));
vi.mock("../mobile/src/components/ShareListModal", () => ({
  ShareListModal: mocks.StubComponent,
}));
vi.mock("../mobile/src/components/ActivityLogModal", () => ({
  ActivityLogModal: mocks.StubComponent,
}));
vi.mock("../mobile/src/components/WidgetPinModal", () => ({
  WidgetPinModal: mocks.StubComponent,
}));

import { TimeInsightsPane } from "../mobile/src/components/TimeInsightsPane";
import { ListsScreen } from "../mobile/src/screens/ListsScreen";
import bottomTabNavigatorRaw from "../mobile/src/navigation/BottomTabNavigator.tsx?raw";

describe("tabHistory helpers", () => {
  it("pushes and pops multi-step tab history in LIFO order", () => {
    let history: TabType[] = [];
    history = pushTabHistory(history, "tasks", "settings");
    history = pushTabHistory(history, "settings", "calendar");
    history = pushTabHistory(history, "calendar", "lists");
    expect(history).toEqual(["tasks", "settings", "calendar"]);

    const step1 = popTabHistory(history);
    expect(step1.previousTab).toBe("calendar");
    expect(step1.nextHistory).toEqual(["tasks", "settings"]);

    const step2 = popTabHistory(step1.nextHistory);
    expect(step2.previousTab).toBe("settings");
    expect(step2.nextHistory).toEqual(["tasks"]);

    const step3 = popTabHistory(step2.nextHistory);
    expect(step3.previousTab).toBe("tasks");
    expect(step3.nextHistory).toEqual([]);

    const step4 = popTabHistory(step3.nextHistory);
    expect(step4.previousTab).toBeNull();
    expect(step4.nextHistory).toEqual([]);
  });

  it("no-ops when pushing the same tab and suppresses consecutive duplicates", () => {
    expect(pushTabHistory([], "tasks", "tasks")).toEqual([]);
    expect(pushTabHistory(["tasks"], "tasks", "lists")).toEqual(["tasks"]);
    expect(pushTabHistory(["tasks", "settings"], "settings", "calendar")).toEqual([
      "tasks",
      "settings",
    ]);
  });

  it("enforces the max history entry cap by dropping oldest entries", () => {
    let history: TabType[] = [];
    const tabs: TabType[] = ["tasks", "settings", "calendar", "lists"];
    for (let i = 0; i < DEFAULT_MAX_TAB_HISTORY + 5; i++) {
      history = pushTabHistory(history, tabs[i % tabs.length], tabs[(i + 1) % tabs.length]);
    }
    expect(history).toHaveLength(DEFAULT_MAX_TAB_HISTORY);
    expect(history[history.length - 1]).toBe(tabs[(DEFAULT_MAX_TAB_HISTORY + 4) % tabs.length]);

    const capped = pushTabHistory(["tasks", "settings"], "calendar", "lists", 2);
    expect(capped).toEqual(["settings", "calendar"]);
  });

  it("handles popping an empty stack safely", () => {
    expect(popTabHistory([])).toEqual({ previousTab: null, nextHistory: [] });
  });
});

describe("TimeInsightsPane hardware back button", () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.backListeners.length = 0;
    mocks.BackHandler.addEventListener.mockClear();
  });

  it("registers hardwareBackPress when onBack is provided, calls onBack, and removes on cleanup", () => {
    const onBack = vi.fn();
    TimeInsightsPane({ onBack });
    mocks.runEffects();

    expect(mocks.BackHandler.addEventListener).toHaveBeenCalledTimes(1);
    expect(mocks.backListeners[0]?.event).toBe("hardwareBackPress");

    const handled = mocks.backListeners[0].handler();
    expect(handled).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);

    mocks.runCleanups();
    expect(mocks.backListeners[0].remove).toHaveBeenCalledTimes(1);
  });

  it("does not register hardwareBackPress when onBack is omitted", () => {
    TimeInsightsPane({});
    mocks.runEffects();

    expect(mocks.BackHandler.addEventListener).not.toHaveBeenCalled();
  });
});

describe("ListsScreen search hardware back button", () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.backListeners.length = 0;
    mocks.BackHandler.addEventListener.mockClear();
  });

  const renderLists = (overrides: Record<string, unknown> = {}) =>
    ListsScreen({
      activeListId: "list-1",
      onSelectList: vi.fn(),
      ...overrides,
    });

  it("does not register hardwareBackPress when searchQuery is empty", () => {
    renderLists();
    mocks.runEffects();

    expect(mocks.BackHandler.addEventListener).not.toHaveBeenCalled();
  });

  it("clears searchQuery and returns true on hardwareBackPress when search is active", () => {
    // First render to discover the searchQuery TextInput's onChangeText handler.
    const tree = renderLists();
    mocks.runEffects();
    const findSearchInput = (node: unknown): Record<string, unknown> | null => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const found = findSearchInput(item);
          if (found) return found;
        }
        return null;
      }
      const el = node as { props?: Record<string, unknown> };
      if (el.props?.testID === "lists-global-search-input") {
        return el.props;
      }
      return findSearchInput(el.props?.children);
    };

    const inputProps = findSearchInput(tree);
    expect(inputProps).not.toBeNull();
    const onChangeText = inputProps?.onChangeText as (q: string) => void;
    onChangeText("groceries");

    // Re-render with non-empty searchQuery.
    mocks.resetRenderCursor();
    mocks.backListeners.length = 0;
    mocks.BackHandler.addEventListener.mockClear();
    renderLists();
    mocks.runEffects();

    expect(mocks.BackHandler.addEventListener).toHaveBeenCalledTimes(1);
    expect(mocks.backListeners[0]?.event).toBe("hardwareBackPress");

    const handled = mocks.backListeners[0].handler();
    expect(handled).toBe(true);

    // Re-render and verify searchQuery was cleared to "".
    mocks.resetRenderCursor();
    const afterTree = renderLists();
    const afterInput = findSearchInput(afterTree);
    expect(afterInput?.value).toBe("");

    mocks.runCleanups();
    expect(mocks.backListeners[0].remove).toHaveBeenCalledTimes(1);
  });

  it("does not intercept back for search when a SmartView or TimeInsights pane is active", () => {
    const findSearchInput = (node: unknown): Record<string, unknown> | null => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const found = findSearchInput(item);
          if (found) return found;
        }
        return null;
      }
      const el = node as { props?: Record<string, unknown> };
      if (el.props?.testID === "lists-global-search-input") {
        return el.props;
      }
      return findSearchInput(el.props?.children);
    };

    const tree = renderLists();
    const inputProps = findSearchInput(tree);
    (inputProps?.onChangeText as (q: string) => void)("milk");

    mocks.resetRenderCursor();
    mocks.backListeners.length = 0;
    mocks.BackHandler.addEventListener.mockClear();
    renderLists({
      activeSmartView: "today",
      onSelectSmartView: vi.fn(),
    });
    mocks.runEffects();

    expect(mocks.BackHandler.addEventListener).not.toHaveBeenCalled();
  });
});

describe("BottomTabNavigator BackHandler & warm deep-link/notification history", () => {
  it("routes warm deep links and notification taps through switchTabWithRefresh and keeps cold-start stack empty", () => {
    const src = bottomTabNavigatorRaw.replace(/\r\n/g, "\n");
    expect(src).toContain(
      "Linking.getInitialURL().then((url) => {\n      handleDeepLink(url, { isColdStart: true });\n    });"
    );
    expect(src).toContain(
      'Linking.addEventListener("url", (event) => {\n      handleDeepLink(event.url, { isColdStart: false });\n    });'
    );
    expect(src).toContain(
      'switchTabWithRefreshRef.current("lists", { recordHistory });'
    );
    expect(src).toContain(
      'switchTabWithRefreshRef.current("calendar", { recordHistory });'
    );
    expect(src).toContain(
      'switchTabWithRefreshRef.current("tasks", { recordHistory: !options?.isColdStart });'
    );
    expect(src).toContain(
      'switchTabWithRefreshRef.current("settings", { recordHistory: true });'
    );
    expect(src).toContain(
      "subscribeToTaskCompleteRequests((url) => handleDeepLink(url, { isColdStart: false }))"
    );
    expect(src).toContain(
      "applyDeepLinkedList(target.listId, { isColdStart: false });"
    );
    expect(src).toContain(
      "useLayoutEffect(() => {\n    switchTabWithRefreshRef.current = switchTabWithRefresh;\n  });"
    );
    expect(src).toContain(
      "if (!parsed.listId) {\n          switchTabWithRefreshRef.current(\"tasks\", { recordHistory });\n        }"
    );
  });

  it("pops warm tab history on hardware Back and returns false when history is empty", () => {
    let activeTab: TabType = "tasks";
    let tabHistory: TabType[] = [];
    let isAuthenticated = true;

    const applySwitch = (targetTab: TabType, options?: { recordHistory?: boolean }) => {
      const { nextTab, nextHistory } = resolveTabSwitch(
        { activeTab, tabHistory },
        targetTab,
        options
      );
      activeTab = nextTab;
      tabHistory = nextHistory;
    };

    const applyBack = (): boolean => {
      const decision = resolveHardwareBack({ isAuthenticated, tabHistory });
      if (!decision.handled) {
        return false;
      }
      tabHistory = decision.nextHistory;
      if (decision.targetTab) {
        applySwitch(decision.targetTab, { recordHistory: false });
      }
      return true;
    };

    // Cold-start deep link lands on calendar with an empty stack -> Back returns false
    applySwitch("calendar", { recordHistory: false });
    expect(activeTab).toBe("calendar");
    expect(tabHistory).toEqual([]);
    expect(applyBack()).toBe(false);

    // Warm deep link to lists and notification tap to settings push to history
    applySwitch("lists", { recordHistory: true });
    applySwitch("settings", { recordHistory: true });
    expect(activeTab).toBe("settings");
    expect(tabHistory).toEqual(["calendar", "lists"]);

    // Back steps settings -> lists -> calendar -> exit (false)
    expect(applyBack()).toBe(true);
    expect(activeTab).toBe("lists");
    expect(applyBack()).toBe(true);
    expect(activeTab).toBe("calendar");
    expect(applyBack()).toBe(false);

    // Signed-out Back always returns false even if stale history existed
    tabHistory = ["tasks"];
    isAuthenticated = false;
    expect(applyBack()).toBe(false);
  });
});

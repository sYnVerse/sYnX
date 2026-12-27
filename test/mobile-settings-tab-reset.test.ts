import { beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => {
  (globalThis as unknown as { __DEV__?: boolean }).__DEV__ = false;
  type HookState = {
    hooks: any[];
    effects: { deps?: any[]; cleanup?: () => void; fn: () => void | (() => void) }[];
  };
  const instances = new Map<string, HookState>();
  const mountedPaths = new Set<string>();
  let currentPath = "";
  let hookIdx = 0;
  let pendingEffects: { path: string; idx: number }[] = [];
  let rootRenderFn: (() => void) | null = null;
  let currentTree: any = null;
  let isRendering = false;
  let renderQueued = false;

  const isSameDeps = (a?: any[], b?: any[]) => {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  };

  function getInstance(path: string): HookState {
    let inst = instances.get(path);
    if (!inst) {
      inst = { hooks: [], effects: [] };
      instances.set(path, inst);
    }
    return inst;
  }

  function scheduleRender() {
    if (!rootRenderFn) return;
    if (isRendering) {
      renderQueued = true;
      return;
    }
    rootRenderFn();
  }

  const ContextStack = new Map<symbol, any[]>();

  function createContext<T>(defaultValue: T) {
    const id = Symbol("Context");
    const Provider = ({ value, children }: { value: T; children?: any }) => ({
      $$typeof: Symbol.for("react.context.provider"),
      id,
      value,
      children,
    });
    return { id, _currentValue: defaultValue, Provider };
  }

  function useContext<T>(ctx: { id: symbol; _currentValue: T }): T {
    const stack = ContextStack.get(ctx.id);
    if (stack && stack.length > 0) return stack[stack.length - 1];
    return ctx._currentValue;
  }

  function useState<T>(init: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const inst = getInstance(currentPath);
    const idx = hookIdx++;
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = typeof init === "function" ? (init as () => T)() : init;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = inst.hooks[idx];
      const resolved = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      if (!Object.is(prev, resolved)) {
        inst.hooks[idx] = resolved;
        scheduleRender();
      }
    };
    return [inst.hooks[idx], setState];
  }

  function useRef<T>(init: T): { current: T } {
    const inst = getInstance(currentPath);
    const idx = hookIdx++;
    if (!(idx in inst.hooks)) inst.hooks[idx] = { current: init };
    return inst.hooks[idx];
  }

  function useMemo<T>(factory: () => T, deps?: any[]): T {
    const inst = getInstance(currentPath);
    const idx = hookIdx++;
    const prev = inst.hooks[idx];
    if (!prev || !isSameDeps(prev.deps, deps)) {
      const value = factory();
      inst.hooks[idx] = { value, deps };
      return value;
    }
    return prev.value;
  }

  function useCallback<T extends (...args: any[]) => any>(fn: T, deps?: any[]): T {
    const inst = getInstance(currentPath);
    const idx = hookIdx++;
    const prev = inst.hooks[idx];
    if (!prev || !isSameDeps(prev.deps, deps)) {
      inst.hooks[idx] = { value: fn, deps };
      return fn;
    }
    return prev.value;
  }

  function useEffect(fn: () => void | (() => void), deps?: any[]) {
    const inst = getInstance(currentPath);
    const idx = hookIdx++;
    const prev = inst.effects[idx];
    if (!prev || !isSameDeps(prev.deps, deps)) {
      inst.effects[idx] = { deps, cleanup: prev?.cleanup, fn };
      pendingEffects.push({ path: currentPath, idx });
    }
  }

  function renderNode(node: any, path: string, seen: Set<string>): any {
    if (node == null || typeof node !== "object") return node;
    if (Array.isArray(node)) {
      return node.map((child, i) => renderNode(child, `${path}[${i}]`, seen));
    }
    if (node.$$typeof === Symbol.for("react.context.provider")) {
      let stack = ContextStack.get(node.id);
      if (!stack) {
        stack = [];
        ContextStack.set(node.id, stack);
      }
      stack.push(node.value);
      const rendered = renderNode(node.children, `${path}.pv`, seen);
      stack.pop();
      return rendered;
    }
    const { type, props } = node;
    if (typeof type === "function") {
      const key = node.key != null ? `k:${String(node.key)}` : type.name || "Fn";
      const childPath = `${path}/${key}`;
      seen.add(childPath);
      const prevPath = currentPath;
      const prevIdx = hookIdx;
      currentPath = childPath;
      hookIdx = 0;
      let out: any;
      try {
        out = type(props ?? {});
      } finally {
        currentPath = prevPath;
        hookIdx = prevIdx;
      }
      return renderNode(out, childPath, seen);
    }
    const children = props?.children != null ? renderNode(props.children, `${path}.c`, seen) : undefined;
    return {
      type,
      props: { ...props, ...(children !== undefined ? { children } : {}) },
      key: node.key ?? null,
    };
  }

  function flushEffects() {
    let guard = 0;
    while (pendingEffects.length > 0 && guard++ < 20) {
      const batch = pendingEffects.splice(0);
      for (const { path, idx } of batch) {
        const eff = instances.get(path)?.effects[idx];
        if (!eff) continue;
        eff.cleanup?.();
        eff.cleanup = eff.fn() || undefined;
      }
    }
  }

  function mount(makeElement: () => any) {
    rootRenderFn = () => {
      if (isRendering) {
        renderQueued = true;
        return;
      }
      let guard = 0;
      do {
        renderQueued = false;
        isRendering = true;
        const seen = new Set<string>();
        try {
          currentTree = renderNode(makeElement(), "root", seen);
        } finally {
          isRendering = false;
        }
        for (const p of Array.from(mountedPaths)) {
          if (!seen.has(p)) {
            instances.get(p)?.effects.forEach((e) => e?.cleanup?.());
            instances.delete(p);
            mountedPaths.delete(p);
          }
        }
        seen.forEach((p) => mountedPaths.add(p));
        flushEffects();
      } while (renderQueued && guard++ < 20);
    };
    rootRenderFn();
  }

  function reset() {
    instances.forEach((inst) => inst.effects.forEach((e) => e?.cleanup?.()));
    instances.clear();
    mountedPaths.clear();
    pendingEffects = [];
    rootRenderFn = null;
    currentTree = null;
  }

  function findAll(
    predicate: (n: any) => boolean,
    node = currentTree,
    out: any[] = [],
    visited = new Set<any>()
  ): any[] {
    if (node == null || typeof node !== "object" || visited.has(node)) return out;
    visited.add(node);
    if (Array.isArray(node)) {
      node.forEach((c) => findAll(predicate, c, out, visited));
      return out;
    }
    if (predicate(node)) out.push(node);
    if (node.props?.children != null) findAll(predicate, node.props.children, out, visited);
    return out;
  }

  const Fragment = Symbol.for("react.fragment");
  const jsx = (type: any, props: any, key?: any) => ({
    type,
    props: props ?? {},
    key: key ?? props?.key ?? null,
  });
  const createElement = (type: any, props: any, ...children: any[]) => ({
    type,
    props: {
      ...(props ?? {}),
      ...(children.length === 1
        ? { children: children[0] }
        : children.length > 1
          ? { children }
          : {}),
    },
    key: props?.key ?? null,
  });
  const jsxRuntimeMock = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment };
  const reactMock = {
    createContext,
    useContext,
    useState,
    useRef,
    useMemo,
    useCallback,
    useEffect,
    useLayoutEffect: useEffect,
    createElement,
    Fragment,
    default: {
      createContext,
      useContext,
      useState,
      useRef,
      useMemo,
      useCallback,
      useEffect,
      useLayoutEffect: useEffect,
      createElement,
      Fragment,
    },
  };

  function rerender() {
    scheduleRender();
  }

  return { mount, reset, rerender, findAll, reactMock, jsxRuntimeMock };
});

const mocks = vi.hoisted(() => {
  const layout = { width: 390, isTwoPane: false, isTabletop: false, paneGap: 0 };
  const nav = {
    routeStack: ["tasks"] as string[],
    onStateChange: undefined as (() => void) | undefined,
    navRef: {
      isReady: () => true,
      getCurrentRoute: () => ({ name: nav.routeStack[nav.routeStack.length - 1] }),
      navigate: vi.fn((name: string) => {
        nav.routeStack.push(name);
        nav.onStateChange?.();
        harness.rerender();
      }),
      resetRoot: vi.fn((state: { routes: { name: string }[] }) => {
        nav.routeStack = state.routes.map((r) => r.name);
        nav.onStateChange?.();
        harness.rerender();
      }),
      goBack: vi.fn(() => {
        if (nav.routeStack.length > 1) {
          nav.routeStack.pop();
          nav.onStateChange?.();
          harness.rerender();
        }
      }),
      canGoBack: () => nav.routeStack.length > 1,
    },
  };
  const backHandlers: (() => boolean)[] = [];
  const settingsPropsLog: Record<string, any>[] = [];
  const latestSettingsProps: { current: Record<string, any> | null } = { current: null };
  const linkingListeners: ((event: { url: string }) => void)[] = [];
  const storage = new Map<string, string>();
  const iconStub = function IconStub() {
    return null;
  };
  const icons = {
    CheckSquare: iconStub,
    Calendar: iconStub,
    FolderKanban: iconStub,
    Settings: iconStub,
    Sparkles: iconStub,
    RefreshCw: iconStub,
    AlertTriangle: iconStub,
    X: iconStub,
    LogOut: iconStub,
    UserPlus: iconStub,
    ChevronRight: iconStub,
    ShieldAlert: iconStub,
  };
  const reactNative = {
    Platform: { OS: "android", select: (obj: any) => obj.android ?? obj.default },
    StyleSheet: { create: <T>(s: T) => s, hairlineWidth: 1, absoluteFill: {} },
    View: "View",
    Text: "Text",
    ActivityIndicator: "ActivityIndicator",
    ScrollView: "ScrollView",
    Animated: {
      Value: class {
        constructor(public val: number) {}
        interpolate() {
          return 0;
        }
      },
      spring: () => ({ start: () => {} }),
      timing: () => ({ start: () => {} }),
      View: "Animated.View",
    },
    TouchableOpacity: "TouchableOpacity",
    Pressable: "Pressable",
    AppState: {
      currentState: "active",
      addEventListener: () => ({ remove: () => {} }),
    },
    BackHandler: {
      addEventListener: (_event: string, handler: () => boolean) => {
        backHandlers.push(handler);
        return {
          remove: () => {
            const idx = backHandlers.indexOf(handler);
            if (idx >= 0) backHandlers.splice(idx, 1);
          },
        };
      },
    },
    Linking: {
      getInitialURL: vi.fn(async () => null),
      addEventListener: vi.fn(() => ({ remove: () => {} })),
    },
    useWindowDimensions: () => ({ width: layout.width, height: 844, scale: 2, fontScale: 1 }),
  };

  const queryClient = {
    invalidateQueries: vi.fn(async () => {}),
    getQueryData: vi.fn(() => undefined),
    setQueryData: vi.fn(),
    removeQueries: vi.fn(),
    cancelQueries: vi.fn(async () => {}),
  };

  return {
    layout,
    nav,
    backHandlers,
    settingsPropsLog,
    latestSettingsProps,
    linkingListeners,
    storage,
    icons,
    reactNative,
    queryClient,
  };
});

vi.mock("react", () => harness.reactMock);
vi.mock("../node_modules/react", () => harness.reactMock);
vi.mock("../node_modules/react/index.js", () => harness.reactMock);
vi.mock("react/jsx-runtime", () => harness.jsxRuntimeMock);
vi.mock("../node_modules/react/jsx-runtime", () => harness.jsxRuntimeMock);
vi.mock("../node_modules/react/jsx-runtime.js", () => harness.jsxRuntimeMock);
vi.mock("react/jsx-dev-runtime", () => harness.jsxRuntimeMock);
vi.mock("../node_modules/react/jsx-dev-runtime", () => harness.jsxRuntimeMock);
vi.mock("../node_modules/react/jsx-dev-runtime.js", () => harness.jsxRuntimeMock);
vi.mock("@react-navigation/native", () => ({
  createNavigationContainerRef: () => mocks.nav.navRef,
  NavigationContainer: ({
    children,
    onReady,
    onStateChange,
  }: {
    children?: any;
    onReady?: () => void;
    onStateChange?: () => void;
  }) => {
    mocks.nav.onStateChange = onStateChange;
    harness.reactMock.useEffect(() => {
      onReady?.();
    }, []);
    return children ?? null;
  },
}));
vi.mock("@react-navigation/bottom-tabs", () => ({
  createBottomTabNavigator: () => ({
    Navigator: ({ children, tabBar }: { children?: any; tabBar?: (props: any) => any }) => {
      const screens = (Array.isArray(children) ? children : [children]).filter(Boolean);
      const currentName = mocks.nav.routeStack[mocks.nav.routeStack.length - 1] ?? "tasks";
      const index = Math.max(0, screens.findIndex((s: any) => s?.props?.name === currentName));
      const state = {
        index,
        routes: screens.map((s: any) => ({ key: s?.props?.name, name: s?.props?.name })),
      };
      // Render all screens like React Navigation's mounted tabs (so SettingsScreen stays mounted)
      return harness.reactMock.createElement(
        harness.reactMock.Fragment,
        null,
        ...screens.map((s: any) => {
          const Comp = s?.props?.component;
          return Comp ? harness.reactMock.createElement(Comp, { key: s.props.name }) : null;
        }),
        tabBar ? tabBar({ state, navigation: mocks.nav.navRef, descriptors: {} }) : null
      );
    },
    Screen: () => null,
  }),
}));
vi.mock("react-native", () => mocks.reactNative);
vi.mock("../node_modules/react-native", () => mocks.reactNative);
vi.mock("../node_modules/react-native/index.js", () => mocks.reactNative);
vi.mock("expo-updates", () => ({
  useUpdates: () => ({ isUpdatePending: false, downloadedManifest: null }),
  reloadAsync: vi.fn(async () => {}),
  checkForUpdateAsync: vi.fn(async () => ({ isAvailable: false })),
  fetchUpdateAsync: vi.fn(async () => ({ isNew: false })),
}));
vi.mock("expo-application", () => ({ nativeApplicationVersion: "5.9.1", nativeBuildVersion: "40" }));
vi.mock("expo-constants", () => ({ default: { expoConfig: { version: "5.9.1" } } }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (k: string) => mocks.storage.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      mocks.storage.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      mocks.storage.delete(k);
    }),
  },
}));
vi.mock("expo-linking", () => ({
  getInitialURL: vi.fn(async () => null),
  addEventListener: vi.fn((_event: string, listener: (e: { url: string }) => void) => {
    mocks.linkingListeners.push(listener);
    return {
      remove: () => {
        const idx = mocks.linkingListeners.indexOf(listener);
        if (idx >= 0) mocks.linkingListeners.splice(idx, 1);
      },
    };
  }),
}));
vi.mock("expo-blur", () => ({ BlurView: "BlurView" }));
vi.mock("react-native-svg", () => ({
  default: "Svg",
  Svg: "Svg",
  Path: "Path",
  Circle: "Circle",
  Ellipse: "Ellipse",
  Rect: "Rect",
}));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: "SafeAreaView",
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("lucide-react-native", () => mocks.icons);
vi.mock("../node_modules/lucide-react-native", () => mocks.icons);
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => mocks.queryClient,
  useQuery: () => ({ data: [], isLoading: false, isFetched: true, error: null }),
}));
vi.mock("../mobile/src/api/callMobileApi", () => ({
  callMobileApi: vi.fn(async () => ({
    data: {
      list: { id: "list-1", name: "Main", ownerId: "user-1", isArchived: false },
      lists: [{ id: "list-1", name: "Main", ownerId: "user-1", isArchived: false }],
    },
  })),
}));
vi.mock("../mobile/src/api/client", () => ({
  apiClient: { get: vi.fn(async () => ({ data: { lists: [] } })) },
  onNativeUpdateRequired: vi.fn(),
}));
vi.mock("../mobile/src/api/devTestAuth", () => ({ DEV_TEST_AUTH_ENABLED: false }));
vi.mock("../mobile/src/hooks/useResponsiveLayout", () => ({
  useResponsiveLayout: () => mocks.layout,
}));
vi.mock("../mobile/src/context/AuthContext", () => ({
  useAuth: () => ({
    token: "tok-1",
    user: { userId: "user-1", email: "user@test.local" },
    accounts: [],
    needsAccountSelection: false,
    login: vi.fn(),
    addAccount: vi.fn(),
    loginWithTestAccount: vi.fn(),
    addTestAccount: vi.fn(),
    switchAccount: vi.fn(),
    logoutAll: vi.fn(),
    isLoading: false,
  }),
}));
vi.mock("../mobile/src/context/ThemeContext", () => ({
  useTheme: () => ({
    resolvedMode: "dark",
    hapticsEnabled: false,
    festiveAnimationsActive: false,
    isAppActive: true,
    theme: {
      bg: "#0f172a",
      surface: "#1e293b",
      cardBg: "#1e293b",
      cardBorder: "#334155",
      inputBorder: "#475569",
      textPrimary: "#f8fafc",
      textMuted: "#94a3b8",
      accent: "#6366f1",
      accentLight: "rgba(99,102,241,0.15)",
      success: "#10b981",
      danger: "#ef4444",
      tabBarBg: "#1e293b",
      tabBarBorder: "#334155",
      shadowColor: "#000",
    },
  }),
}));
vi.mock("../mobile/src/context/ToastContext", () => ({
  useToast: () => ({ showToast: vi.fn(), showError: vi.fn(), dismissToast: vi.fn() }),
}));
vi.mock("../mobile/src/context/PushPromptContext", () => ({
  PushPromptProvider: ({ children }: any) => children,
}));
vi.mock("../mobile/src/components/ScreenContainer", () => ({
  ScreenContainer: ({ children }: any) => children,
}));
vi.mock("../mobile/src/components/NativeUpdateBanner", () => ({
  NativeUpdateBanner: () => null,
}));
vi.mock("../mobile/src/components/ChangelogModal", () => ({
  ChangelogModal: () => null,
}));
vi.mock("../mobile/src/components/WelcomeTutorialModal", () => ({
  WelcomeTutorialModal: () => null,
}));
vi.mock("../mobile/src/components/ChristmasSnowOverlay", () => ({
  ChristmasSnowOverlay: () => null,
}));
vi.mock("../mobile/src/components/StickyActiveTimerBar", () => ({
  StickyActiveTimerBar: () => null,
}));
vi.mock("../mobile/src/components/ForgottenTimerModal", () => ({
  ForgottenTimerModal: () => null,
}));
vi.mock("../mobile/src/components/TaskModal", () => ({ TaskModal: () => null }));
vi.mock("../mobile/src/components/SmartViewPane", () => ({ SmartViewPane: () => null }));
vi.mock("../mobile/src/components/TimeInsightsPane", () => ({ TimeInsightsPane: () => null }));
vi.mock("../mobile/src/screens/TasksScreen", () => ({ TasksScreen: () => null }));
vi.mock("../mobile/src/screens/CalendarScreen", () => ({ CalendarScreen: () => null }));
vi.mock("../mobile/src/screens/ListsScreen", () => ({ ListsScreen: () => null }));
vi.mock("../mobile/src/screens/SettingsScreen", () => ({
  SettingsScreen: (props: Record<string, any>) => {
    mocks.latestSettingsProps.current = props;
    mocks.settingsPropsLog.push(props);
    return null;
  },
}));
vi.mock("../mobile/src/hooks/useSmartViews", () => ({
  useSmartViews: () => ({
    sourceTodos: [],
    isLoading: false,
    groups: { today: [], overdue: [], upcoming: [], unscheduled: [] },
    subtasksByParentId: {},
    counts: { today: 0, overdue: 0, upcoming: 0, unscheduled: 0 },
    nowMs: 1_700_000_000_000,
    timeZone: "UTC",
    toggleComplete: vi.fn(),
    toggleTimer: vi.fn(),
    rescheduleOverdue: vi.fn(),
    isReschedulingOverdue: false,
    quickScheduleTask: vi.fn(),
    quickSchedulingIds: new Set(),
    saveEditedTask: vi.fn(),
  }),
}));
vi.mock("../mobile/src/hooks/useGoogleTasksMobileIntegration", () => ({
  useMainAppRealtimeSync: () => ({ syncStatusText: null }),
}));
vi.mock("../mobile/src/services/activeTimerNotification", () => ({
  syncActiveTimerNotifications: vi.fn(async () => {}),
  clearAllActiveTimerNotifications: vi.fn(async () => {}),
}));
vi.mock("../mobile/src/services/welcomeTutorial", () => ({
  completeWelcomeForNewInstall: vi.fn(async () => {}),
  shouldShowWelcomeTutorial: vi.fn(async () => false),
}));
vi.mock("../mobile/src/services/changelogSeen", () => ({
  isChangelogSettled: vi.fn(async () => true),
  markChangelogSeen: vi.fn(async () => {}),
}));
vi.mock("../mobile/src/services/widgetPreferences", () => ({
  getLastActiveListId: vi.fn(async () => "list-1"),
  setLastActiveListId: vi.fn(async () => {}),
}));
vi.mock("../mobile/src/services/widgetSync", () => ({
  syncActiveList: vi.fn(async () => {}),
  syncAllWidgets: vi.fn(async () => {}),
}));
vi.mock("../mobile/src/navigation/useUpdatePrompts", () => ({
  useUpdatePrompts: () => ({
    isUpdatePending: false,
    nativeUpdate: { isUpdateRequired: false },
  }),
}));

import { BottomTabNavigator } from "../mobile/src/navigation/BottomTabNavigator";
import { getCurrentAppAlert, resetAppAlertsForTest } from "../mobile/src/utils/appAlert";

async function flushAsync() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
  await new Promise((r) => setTimeout(r, 10));
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

function getTabButton(label: string) {
  const matches = harness.findAll(
    (n) =>
      n.props?.accessibilityRole === "tab" &&
      String(n.props?.accessibilityLabel || "").includes(label)
  );
  if (matches.length === 0) {
    const seen = harness.findAll((n) => typeof n.props?.children === "string").map((n) => n.props.children);
    throw new Error(`Tab button "${label}" not found (text: ${JSON.stringify(seen)})`);
  }
  return matches[0];
}

describe("BottomTabNavigator Settings hub reset on tab exit (#562)", () => {
  beforeEach(() => {
    harness.reset();
    resetAppAlertsForTest();
    mocks.storage.clear();
    mocks.backHandlers.length = 0;
    mocks.settingsPropsLog.length = 0;
    mocks.latestSettingsProps.current = null;
    mocks.linkingListeners.length = 0;
    mocks.layout.width = 390;
    mocks.layout.isTwoPane = false;
    mocks.nav.routeStack = ["tasks"];
    mocks.nav.onStateChange = undefined;
    mocks.nav.navRef.navigate.mockClear();
    mocks.nav.navRef.resetRoot.mockClear();
    mocks.nav.navRef.goBack.mockClear();
  });

  it("increments resetToHubSignal when leaving Settings via tab switch or back on phones", async () => {
    harness.mount(() => harness.reactMock.createElement(BottomTabNavigator, null));
    await flushAsync();

    // Entering Settings from Tasks does NOT increment resetToHubSignal
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(0);
    getTabButton("Settings").props.onPress();
    await flushAsync();
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(0);

    // Leaving Settings -> Lists via tab switch increments resetToHubSignal
    getTabButton("Lists").props.onPress();
    await flushAsync();
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(1);

    // Return to Settings (still 1), then leave via navigation state change (hardware back)
    getTabButton("Settings").props.onPress();
    await flushAsync();
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(1);
    mocks.nav.navRef.goBack();
    await flushAsync();
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(2);

    // Return to Settings (still 2); re-tapping the active tab in FloatingTabBar is a no-op
    getTabButton("Settings").props.onPress();
    await flushAsync();
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(2);
    getTabButton("Settings").props.onPress();
    await flushAsync();
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(2);
  });

  it("preserves unsaved-changes prompt before leaving Settings on tab switch and back", async () => {
    harness.mount(() => harness.reactMock.createElement(BottomTabNavigator, null));
    await flushAsync();

    getTabButton("Settings").props.onPress();
    await flushAsync();

    const resetSpy = vi.fn();
    const saveSpy = vi.fn(async () => true);
    mocks.latestSettingsProps.current?.onRegisterActions({ save: saveSpy, reset: resetSpy });
    mocks.latestSettingsProps.current?.onDirtyChange(true);
    await flushAsync();

    // Tab switch while dirty -> alert shown, resetToHubSignal untouched
    getTabButton("Tasks").props.onPress();
    await flushAsync();
    expect(getCurrentAppAlert()?.title).toBe("Unsaved Settings");
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(0);

    // Cancel leaves user on Settings without resetting
    const cancelBtn = getCurrentAppAlert()!.buttons!.find((b) => b.text === "Cancel");
    cancelBtn?.onPress?.();
    await flushAsync();
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(0);
    expect(mocks.nav.routeStack[mocks.nav.routeStack.length - 1]).toBe("settings");

    // Discard leaves Settings and resets hub
    getTabButton("Tasks").props.onPress();
    await flushAsync();
    const discardBtn = getCurrentAppAlert()!.buttons!.find((b) => b.text === "Discard");
    discardBtn?.onPress?.();
    await flushAsync();
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(1);

    // Hardware back while dirty -> Save persists, leaves, and resets hub
    getTabButton("Settings").props.onPress();
    await flushAsync();
    resetAppAlertsForTest();
    const handled = mocks.backHandlers[mocks.backHandlers.length - 1]?.();
    expect(handled).toBe(true);
    await flushAsync();
    expect(getCurrentAppAlert()?.title).toBe("Unsaved Settings");
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(1);
    const saveBtn = getCurrentAppAlert()!.buttons!.find((b) => b.text === "Save");
    await saveBtn?.onPress?.();
    await flushAsync();
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(2);
  });

  it("preserves Settings section deep links without wiping the requested section", async () => {
    harness.mount(() => harness.reactMock.createElement(BottomTabNavigator, null));
    await flushAsync();

    // Visit Settings, leave to Tasks (increments reset signal to 1)
    getTabButton("Settings").props.onPress();
    await flushAsync();
    getTabButton("Tasks").props.onPress();
    await flushAsync();
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(1);

    // Trigger deep link into Settings -> appearance
    mocks.linkingListeners.forEach((fn) => fn({ url: "synx://settings?section=appearance" }));
    await flushAsync();
    expect(mocks.nav.routeStack[mocks.nav.routeStack.length - 1]).toBe("settings");
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(1);
    expect(mocks.latestSettingsProps.current?.sectionRequest?.section).toBe("appearance");
  });

  it("does NOT increment resetToHubSignal on two-pane tablet layouts", async () => {
    mocks.layout.width = 1024;
    mocks.layout.isTwoPane = true;
    harness.mount(() => harness.reactMock.createElement(BottomTabNavigator, null));
    await flushAsync();

    getTabButton("Settings").props.onPress();
    await flushAsync();
    getTabButton("Tasks").props.onPress();
    await flushAsync();
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(0);

    getTabButton("Settings").props.onPress();
    await flushAsync();
    mocks.nav.navRef.goBack();
    await flushAsync();
    expect(mocks.latestSettingsProps.current?.resetToHubSignal).toBe(0);
  });
});

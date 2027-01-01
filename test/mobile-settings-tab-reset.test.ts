import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    configurable: true,
    writable: true,
  });
  type HookState = {
    hooks: any[];
    effects: { deps?: any[]; cleanup?: () => void; fn: () => void | (() => void) }[];
  };
  const instances = new Map<string, HookState>();
  const mountedPaths = new Set<string>();
  let currentPath = '';
  let hookIdx = 0;
  let pendingEffects: { path: string; idx: number }[] = [];
  let rootRenderFn: (() => void) | null = null;
  let currentTree: any = null;
  let isRendering = false;
  let renderQueued = false;

  const isSameDeps = (a?: any[], b?: any[]) => {
    if (!a || !b) return false;
    if (a.length !== b.length) return false;
    return a.every((item, i) => Object.is(item, b[i]));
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
    const id = Symbol('Context');
    const Provider = ({ value, children }: { value: T; children?: any }) => ({
      $$typeof: Symbol.for('react.context.provider'),
      id,
      value,
      children,
    });
    return { id, defaultValue, Provider };
  }

  function useContext<T>(ctx: { id: symbol; defaultValue: T }): T {
    const stack = ContextStack.get(ctx.id);
    if (stack && stack.length > 0) return stack[stack.length - 1];
    return ctx.defaultValue;
  }

  function useState<T>(init: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const inst = getInstance(currentPath);
    const idx = hookIdx++;
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = typeof init === 'function' ? Reflect.apply(init, undefined, []) : init;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = inst.hooks[idx];
      const resolved = typeof next === 'function' ? Reflect.apply(next, undefined, [prev]) : next;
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

  function renderContextProvider(node: any, path: string, seen: Set<string>): any {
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

  function renderFunctionNode(node: any, path: string, seen: Set<string>): any {
    const key = node.key != null ? `k:${String(node.key)}` : node.type.name || 'Fn';
    const childPath = `${path}/${key}`;
    seen.add(childPath);
    const prevPath = currentPath;
    const prevIdx = hookIdx;
    currentPath = childPath;
    hookIdx = 0;
    let out: any;
    try {
      out = node.type(node.props ?? {});
    } finally {
      currentPath = prevPath;
      hookIdx = prevIdx;
    }
    return renderNode(out, childPath, seen);
  }

  function renderElementNode(node: any, path: string, seen: Set<string>): any {
    const props = node.props;
    const rawChildren = props?.children;
    if (rawChildren == null) {
      return { type: node.type, props: { ...props }, key: node.key ?? null };
    }
    const children = renderNode(rawChildren, `${path}.c`, seen);
    return { type: node.type, props: { ...props, children }, key: node.key ?? null };
  }

  function renderNode(node: any, path: string, seen: Set<string>): any {
    if (node == null || typeof node !== 'object') return node;
    if (Array.isArray(node)) {
      return node.map((child, i) => renderNode(child, `${path}[${i}]`, seen));
    }
    if (node.$$typeof === Symbol.for('react.context.provider')) {
      return renderContextProvider(node, path, seen);
    }
    if (typeof node.type === 'function') {
      return renderFunctionNode(node, path, seen);
    }
    return renderElementNode(node, path, seen);
  }

  function pruneUnmounted(seen: Set<string>) {
    for (const p of Array.from(mountedPaths)) {
      if (seen.has(p)) continue;
      instances.get(p)?.effects.forEach((e) => e?.cleanup?.());
      instances.delete(p);
      mountedPaths.delete(p);
    }
    seen.forEach((p) => mountedPaths.add(p));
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

  function runRenderCycle(makeElement: () => any) {
    renderQueued = false;
    isRendering = true;
    const seen = new Set<string>();
    try {
      currentTree = renderNode(makeElement(), 'root', seen);
    } finally {
      isRendering = false;
    }
    pruneUnmounted(seen);
    flushEffects();
  }

  function mount(makeElement: () => any) {
    rootRenderFn = () => {
      if (isRendering) {
        renderQueued = true;
        return;
      }
      let guard = 0;
      do {
        runRenderCycle(makeElement);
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

  function shouldSkipNode(node: any, visited: Set<any>): boolean {
    if (node == null) return true;
    if (typeof node !== 'object') return true;
    return visited.has(node);
  }

  function findAll(
    predicate: (n: any) => boolean,
    node = currentTree,
    out: any[] = [],
    visited = new Set<any>(),
  ): any[] {
    if (shouldSkipNode(node, visited)) return out;
    visited.add(node);
    if (Array.isArray(node)) {
      node.forEach((c) => findAll(predicate, c, out, visited));
      return out;
    }
    if (predicate(node)) out.push(node);
    if (node.props?.children != null) findAll(predicate, node.props.children, out, visited);
    return out;
  }

  const Fragment = Symbol.for('react.fragment');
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
    routeStack: ['tasks'] as string[],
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
  const settingsPropsLog: Record<string, any>[] = [];
  const latestSettingsProps: { current: Record<string, any> | null } = { current: null };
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
    queryClient,
  };
});

const screenProps = {
  calendar: null as Record<string, any> | null,
  lists: null as Record<string, any> | null,
  tasks: null as Record<string, any> | null,
};

const rnMock = vi.hoisted(() => ({
  Platform: { OS: 'android', select: (obj: any) => obj.android ?? obj.default },
  StyleSheet: { create: <T>(s: T) => s, hairlineWidth: 1, absoluteFill: {} },
  View: 'View',
  Text: 'Text',
  ActivityIndicator: 'ActivityIndicator',
  ScrollView: 'ScrollView',
  Animated: {
    Value: class {
      constructor(public val: number) {}
      interpolate() {
        return 0;
      }
    },
    spring: () => ({ start: () => {} }),
    timing: () => ({ start: () => {} }),
    View: 'Animated.View',
  },
  TouchableOpacity: 'TouchableOpacity',
  Pressable: 'Pressable',
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: () => {} }),
  },
  BackHandler: {
    addEventListener: (_event: string, handler: () => boolean) => {
      mocks.backHandlers.push(handler);
      return {
        remove: () => {
          const idx = mocks.backHandlers.indexOf(handler);
          if (idx >= 0) mocks.backHandlers.splice(idx, 1);
        },
      };
    },
  },
  Linking: {
    getInitialURL: vi.fn(async () => null),
    addEventListener: vi.fn(() => ({ remove: () => {} })),
  },
  useWindowDimensions: () => ({ width: mocks.layout.width, height: 844, scale: 2, fontScale: 1 }),
}));

vi.mock('react', () => harness.reactMock);
vi.mock('../node_modules/react', () => harness.reactMock);
vi.mock('../node_modules/react/index.js', () => harness.reactMock);
vi.mock('react/jsx-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-runtime.js', () => harness.jsxRuntimeMock);
vi.mock('react/jsx-dev-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-dev-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => harness.jsxRuntimeMock);
vi.mock('@react-navigation/native', () => ({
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
const navMockHelpers = vi.hoisted(() => {
  const renderTabScreen = (screen: any) => {
    const Comp = screen?.props?.component;
    return Comp ? harness.reactMock.createElement(Comp, { key: screen.props.name }) : null;
  };

  const buildMockTabState = (screens: any[]) => {
    const stack = mocks.nav.routeStack;
    const currentName = stack[stack.length - 1] ?? 'tasks';
    const foundIdx = screens.findIndex((s: any) => s?.props?.name === currentName);
    const routes = screens.map((s: any) => ({ key: s?.props?.name, name: s?.props?.name }));
    return { index: Math.max(0, foundIdx), routes };
  };

  const renderMockTabNavigator = ({
    children,
    tabBar,
  }: {
    children?: any;
    tabBar?: (props: any) => any;
  }) => {
    const screens = (Array.isArray(children) ? children : [children]).filter(Boolean);
    const state = buildMockTabState(screens);
    const renderedTabBar = tabBar
      ? tabBar({ state, navigation: mocks.nav.navRef, descriptors: {} })
      : null;
    // Render all screens like React Navigation's mounted tabs (so SettingsScreen stays mounted)
    return harness.reactMock.createElement(
      harness.reactMock.Fragment,
      null,
      ...screens.map(renderTabScreen),
      renderedTabBar,
    );
  };

  return { renderMockTabNavigator };
});

vi.mock('@react-navigation/bottom-tabs', () => ({
  createBottomTabNavigator: () => ({
    Navigator: navMockHelpers.renderMockTabNavigator,
    Screen: () => null,
  }),
}));
vi.mock('react-native', () => rnMock);
vi.mock('../node_modules/react-native', () => rnMock);
vi.mock('../node_modules/react-native/index.js', () => rnMock);
vi.mock('expo-updates', () => ({
  useUpdates: () => ({ isUpdatePending: false, downloadedManifest: null }),
  reloadAsync: vi.fn(async () => {}),
  checkForUpdateAsync: vi.fn(async () => ({ isAvailable: false })),
  fetchUpdateAsync: vi.fn(async () => ({ isNew: false })),
}));
vi.mock('expo-application', () => ({
  nativeApplicationVersion: '5.9.1',
  nativeBuildVersion: '40',
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '5.9.1' } } }));
vi.mock('@react-native-async-storage/async-storage', () => ({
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
vi.mock('expo-linking', () => ({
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
vi.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Svg: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Ellipse: 'Ellipse',
  Rect: 'Rect',
}));
vi.mock('expo-haptics', () => ({
  impactAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: 'light' },
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'SafeAreaView',
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('lucide-react-native', () => mocks.icons);
vi.mock('../node_modules/lucide-react-native', () => mocks.icons);
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => mocks.queryClient,
  useQuery: () => ({ data: [], isLoading: false, isFetched: true, error: null }),
}));
vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: vi.fn(async () => ({
    data: {
      list: { id: 'list-1', name: 'Main', ownerId: 'user-1', isArchived: false },
      lists: [{ id: 'list-1', name: 'Main', ownerId: 'user-1', isArchived: false }],
    },
  })),
}));
vi.mock('../mobile/src/api/client', () => ({
  apiClient: { get: vi.fn(async () => ({ data: { lists: [] } })) },
  onNativeUpdateRequired: vi.fn(),
}));
vi.mock('../mobile/src/api/devTestAuth', () => ({ DEV_TEST_AUTH_ENABLED: false }));
vi.mock('../mobile/src/hooks/useResponsiveLayout', () => ({
  useResponsiveLayout: () => mocks.layout,
}));
vi.mock('../mobile/src/context/AuthContext', () => ({
  useAuth: () => ({
    token: 'tok-1',
    user: { userId: 'user-1', email: 'user@test.local' },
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
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    resolvedMode: 'dark',
    hapticsEnabled: false,
    festiveAnimationsActive: false,
    isAppActive: true,
    theme: {
      bg: '#0f172a',
      surface: '#1e293b',
      cardBg: '#1e293b',
      cardBorder: '#334155',
      inputBorder: '#475569',
      textPrimary: '#f8fafc',
      textMuted: '#94a3b8',
      accent: '#6366f1',
      accentLight: 'rgba(99,102,241,0.15)',
      success: '#10b981',
      danger: '#ef4444',
      tabBarBg: '#1e293b',
      tabBarBorder: '#334155',
      shadowColor: '#000',
    },
  }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({ showToast: vi.fn(), showError: vi.fn(), dismissToast: vi.fn() }),
}));
vi.mock('../mobile/src/context/PushPromptContext', () => ({
  PushPromptProvider: ({ children }: any) => children,
}));
vi.mock('../mobile/src/components/ScreenContainer', () => ({
  ScreenContainer: ({ children }: any) => children,
}));
vi.mock('../mobile/src/components/NativeUpdateBanner', () => ({
  NativeUpdateBanner: () => null,
}));
vi.mock('../mobile/src/components/ChangelogModal', () => ({
  ChangelogModal: () => null,
}));
vi.mock('../mobile/src/components/WelcomeTutorialModal', () => ({
  WelcomeTutorialModal: () => null,
}));
vi.mock('../mobile/src/components/ChristmasSnowOverlay', () => ({
  ChristmasSnowOverlay: () => null,
}));
vi.mock('../mobile/src/components/StickyActiveTimerBar', () => ({
  StickyActiveTimerBar: () => null,
}));
vi.mock('../mobile/src/components/ForgottenTimerModal', () => ({
  ForgottenTimerModal: () => null,
}));
vi.mock('../mobile/src/components/TaskModal', () => ({ TaskModal: () => null }));
vi.mock('../mobile/src/components/SmartViewPane', () => ({ SmartViewPane: () => null }));
vi.mock('../mobile/src/components/TimeInsightsPane', () => ({ TimeInsightsPane: () => null }));
vi.mock('../mobile/src/screens/TasksScreen', () => ({
  TasksScreen: (props: Record<string, any>) => {
    screenProps.tasks = props;
    return null;
  },
}));
vi.mock('../mobile/src/screens/CalendarScreen', () => ({
  CalendarScreen: (props: Record<string, any>) => {
    screenProps.calendar = props;
    return null;
  },
}));
vi.mock('../mobile/src/screens/ListsScreen', () => ({
  ListsScreen: (props: Record<string, any>) => {
    screenProps.lists = props;
    return null;
  },
}));
vi.mock('../mobile/src/screens/SettingsScreen', () => ({
  SettingsScreen: (props: Record<string, any>) => {
    mocks.latestSettingsProps.current = props;
    mocks.settingsPropsLog.push(props);
    return null;
  },
}));
vi.mock('../mobile/src/hooks/useSmartViews', () => ({
  useSmartViews: () => ({
    sourceTodos: [],
    isLoading: false,
    groups: { today: [], overdue: [], upcoming: [], unscheduled: [] },
    subtasksByParentId: {},
    counts: { today: 0, overdue: 0, upcoming: 0, unscheduled: 0 },
    nowMs: 1_700_000_000_000,
    timeZone: 'UTC',
    toggleComplete: vi.fn(),
    toggleTimer: vi.fn(),
    rescheduleOverdue: vi.fn(),
    isReschedulingOverdue: false,
    quickScheduleTask: vi.fn(),
    quickSchedulingIds: new Set(),
    saveEditedTask: vi.fn(),
  }),
}));
vi.mock('../mobile/src/hooks/useGoogleTasksMobileIntegration', () => ({
  useMainAppRealtimeSync: () => ({ syncStatusText: null }),
}));
vi.mock('../mobile/src/services/activeTimerNotification', () => ({
  syncActiveTimerNotifications: vi.fn(async () => {}),
  clearAllActiveTimerNotifications: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/welcomeTutorial', () => ({
  completeWelcomeForNewInstall: vi.fn(async () => {}),
  shouldShowWelcomeTutorial: vi.fn(async () => false),
}));
vi.mock('../mobile/src/services/changelogSeen', () => ({
  isChangelogSettled: vi.fn(async () => true),
  markChangelogSeen: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/widgetPreferences', () => ({
  getLastActiveListId: vi.fn(async () => 'list-1'),
  setLastActiveListId: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  syncActiveList: vi.fn(async () => {}),
  syncAllWidgets: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/navigation/useUpdatePrompts', () => ({
  useUpdatePrompts: () => ({
    isUpdatePending: false,
    nativeUpdate: { isUpdateRequired: false },
  }),
}));

import { BottomTabNavigator } from '../mobile/src/navigation/BottomTabNavigator';
import { getCurrentAppAlert, resetAppAlertsForTest } from '../mobile/src/utils/appAlert';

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
      n.props?.accessibilityRole === 'tab' &&
      String(n.props?.accessibilityLabel || '').includes(label),
  );
  if (matches.length === 0) {
    const seen = harness
      .findAll((n) => typeof n.props?.children === 'string')
      .map((n) => n.props.children);
    throw new Error(`Tab button "${label}" not found (text: ${JSON.stringify(seen)})`);
  }
  return matches[0];
}

async function mountNavigator() {
  harness.mount(() => harness.reactMock.createElement(BottomTabNavigator, null));
  await flushAsync();
}

async function tapTab(label: string) {
  getTabButton(label).props.onPress();
  await flushAsync();
}

function currentRoute() {
  return mocks.nav.routeStack[mocks.nav.routeStack.length - 1];
}

function resetSignal() {
  return mocks.latestSettingsProps.current?.resetToHubSignal;
}

async function pressAlertButton(label: string) {
  const btn = getCurrentAppAlert()!.buttons.find((b) => b.text === label);
  btn?.onPress?.();
  await flushAsync();
}

async function markSettingsDirty(saveSpy: () => Promise<boolean>, resetSpy: () => void) {
  const props = mocks.latestSettingsProps.current!;
  props.onRegisterActions({ save: saveSpy, reset: resetSpy });
  props.onDirtyChange(true);
  await flushAsync();
}

async function triggerHardwareBack() {
  resetAppAlertsForTest();
  const handler = mocks.backHandlers[mocks.backHandlers.length - 1];
  const handled = handler?.();
  await flushAsync();
  return handled;
}

describe('BottomTabNavigator Settings hub reset on tab exit (#562)', () => {
  beforeEach(() => {
    harness.reset();
    resetAppAlertsForTest();
    mocks.storage.clear();
    mocks.backHandlers.length = 0;
    mocks.settingsPropsLog.length = 0;
    mocks.latestSettingsProps.current = null;
    screenProps.calendar = null;
    screenProps.lists = null;
    screenProps.tasks = null;
    mocks.linkingListeners.length = 0;
    mocks.layout.width = 390;
    mocks.layout.isTwoPane = false;
    mocks.nav.routeStack = ['tasks'];
    mocks.nav.onStateChange = undefined;
    mocks.nav.navRef.navigate.mockClear();
    mocks.nav.navRef.resetRoot.mockClear();
    mocks.nav.navRef.goBack.mockClear();
  });

  it('increments resetToHubSignal when leaving Settings via tab switch or back on phones', async () => {
    await mountNavigator();

    // Entering Settings from Tasks does NOT increment resetToHubSignal
    expect(resetSignal()).toBe(0);
    await tapTab('Settings');
    expect(resetSignal()).toBe(0);

    // Leaving Settings -> Lists via tab switch increments resetToHubSignal
    await tapTab('Lists');
    expect(resetSignal()).toBe(1);

    // Return to Settings (still 1), then leave via navigation state change (hardware back)
    await tapTab('Settings');
    expect(resetSignal()).toBe(1);
    mocks.nav.navRef.goBack();
    await flushAsync();
    expect(resetSignal()).toBe(2);

    // Return to Settings (still 2); re-tapping the active Settings tab resets to hub (#601)
    await tapTab('Settings');
    expect(resetSignal()).toBe(2);
    await tapTab('Settings');
    expect(resetSignal()).toBe(3);
  });

  it('prompts for unsaved changes when re-tapping the active Settings tab while dirty (#601)', async () => {
    await mountNavigator();
    await tapTab('Settings');

    const resetSpy = vi.fn();
    const saveSpy = vi.fn(async () => true);
    await markSettingsDirty(saveSpy, resetSpy);

    // Re-tapping active Settings tab while dirty -> Cancel does not reset hub
    await tapTab('Settings');
    expect(getCurrentAppAlert()?.title).toBe('Unsaved Settings');
    expect(resetSignal()).toBe(0);
    await pressAlertButton('Cancel');
    expect(resetSignal()).toBe(0);

    // Discard resets hub
    await tapTab('Settings');
    await pressAlertButton('Discard');
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(resetSignal()).toBe(1);
  });

  it('preserves unsaved-changes prompt before leaving Settings on tab switch and back', async () => {
    await mountNavigator();
    await tapTab('Settings');

    const resetSpy = vi.fn();
    const saveSpy = vi.fn(async () => true);
    await markSettingsDirty(saveSpy, resetSpy);

    // Tab switch while dirty -> Cancel leaves user on Settings without resetting
    await tapTab('Tasks');
    expect(getCurrentAppAlert()?.title).toBe('Unsaved Settings');
    expect(resetSignal()).toBe(0);
    await pressAlertButton('Cancel');
    expect(resetSignal()).toBe(0);
    expect(currentRoute()).toBe('settings');

    // Discard leaves Settings and resets hub
    await tapTab('Tasks');
    await pressAlertButton('Discard');
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(resetSignal()).toBe(1);

    // Hardware back while dirty -> Save persists, leaves, and resets hub
    await tapTab('Settings');
    expect(await triggerHardwareBack()).toBe(true);
    expect(getCurrentAppAlert()?.title).toBe('Unsaved Settings');
    expect(resetSignal()).toBe(1);
    await pressAlertButton('Save');
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(resetSignal()).toBe(2);
  });

  it('preserves Settings section deep links without wiping the requested section', async () => {
    await mountNavigator();

    // Visit Settings, leave to Tasks (increments reset signal to 1)
    await tapTab('Settings');
    await tapTab('Tasks');
    expect(resetSignal()).toBe(1);

    // Trigger deep link into Settings -> appearance
    mocks.linkingListeners.forEach((fn) => fn({ url: 'synx://settings?section=appearance' }));
    await flushAsync();
    expect(currentRoute()).toBe('settings');
    expect(resetSignal()).toBe(1);
    expect(mocks.latestSettingsProps.current?.sectionRequest?.section).toBe('appearance');
  });

  it('does NOT increment resetToHubSignal on two-pane tablet layouts', async () => {
    mocks.layout.width = 1024;
    mocks.layout.isTwoPane = true;
    await mountNavigator();

    await tapTab('Settings');
    await tapTab('Tasks');
    expect(resetSignal()).toBe(0);

    await tapTab('Settings');
    mocks.nav.navRef.goBack();
    await flushAsync();
    expect(resetSignal()).toBe(0);
  });

  async function openTimeInsightsOnLists() {
    await mountNavigator();
    await tapTab('Lists');
    screenProps.lists!.onSelectTimeInsights(true);
    await flushAsync();
    expect(screenProps.lists!.activeTimeInsights).toBe(true);
  }

  function expectTimeInsightsClosed() {
    expect(currentRoute()).toBe('lists');
    expect(screenProps.lists!.activeTimeInsights).toBe(false);
    expect(screenProps.lists!.activeSmartView).toBeNull();
  }

  it.each([
    {
      name: 're-tapping the active Lists tab',
      run: () => tapTab('Lists'),
    },
    {
      name: 'leaving Lists for Tasks and returning to Lists',
      run: async () => {
        await tapTab('Tasks');
        expect(currentRoute()).toBe('tasks');
        expect(screenProps.lists!.activeTimeInsights).toBe(false);
        await tapTab('Lists');
      },
    },
    {
      name: 'calling onGoToMyLists',
      run: async () => {
        await screenProps.tasks!.onGoToMyLists();
        await flushAsync();
      },
    },
  ])('closes Time Insights when $name on phones (#606)', async ({ run }) => {
    await openTimeInsightsOnLists();
    await run();
    expectTimeInsightsClosed();
  });

  it('keeps Time Insights open in two-pane tablet mode across tab switches and re-taps (#606)', async () => {
    mocks.layout.width = 1024;
    mocks.layout.isTwoPane = true;
    await openTimeInsightsOnLists();

    await tapTab('Lists');
    expect(screenProps.lists!.activeTimeInsights).toBe(true);

    await tapTab('Tasks');
    expect(screenProps.lists!.activeTimeInsights).toBe(true);
  });

  it('wires TasksScreen onCreateList to close Time Insights, switch to Lists, and request New List modal (#606, #607)', async () => {
    await openTimeInsightsOnLists();

    await tapTab('Tasks');
    expect(currentRoute()).toBe('tasks');

    // All lists & views (onSwitchLists) navigates without opening the New List modal
    screenProps.tasks!.onSwitchLists();
    await flushAsync();
    expect(currentRoute()).toBe('lists');
    expect(screenProps.lists!.newListRequestId).toBeNull();

    // New list (onCreateList) switches to Lists, closes Time Insights, and sets newListRequestId
    await tapTab('Tasks');
    screenProps.tasks!.onCreateList();
    await flushAsync();
    expectTimeInsightsClosed();
    expect(typeof screenProps.lists!.newListRequestId).toBe('number');
  });

  it('clears Time Insights when onCreateList is called directly while activeTimeInsights is still true (#606, #607)', async () => {
    await openTimeInsightsOnLists();

    // Invoke onCreateList directly before leaving Lists to verify it clears Time Insights itself
    screenProps.tasks!.onCreateList();
    await flushAsync();
    expectTimeInsightsClosed();
    const firstReqId = screenProps.lists!.newListRequestId;
    expect(typeof firstReqId).toBe('number');

    // Triggering again increments request ID even within the same millisecond
    screenProps.tasks!.onCreateList();
    await flushAsync();
    expect(screenProps.lists!.newListRequestId).toBeGreaterThan(firstReqId);
  });

  it('opens Unscheduled and switches to Lists even when onOpenUnscheduled runs with a stale activeTab="lists" closure (#643)', async () => {
    await openTimeInsightsOnLists();

    // Capture onOpenUnscheduled while activeTab is still 'lists'.
    const staleOpenUnscheduled = screenProps.calendar!.onOpenUnscheduled;
    expect(typeof staleOpenUnscheduled).toBe('function');

    // Simulate route moving to calendar before CalendarScreen receives an updated closure.
    mocks.nav.routeStack = ['tasks', 'lists', 'calendar'];
    mocks.nav.navRef.navigate.mockClear();

    staleOpenUnscheduled();
    await flushAsync();

    expect(mocks.nav.navRef.navigate).toHaveBeenCalledWith('lists');
    expect(currentRoute()).toBe('lists');
    expect(screenProps.lists!.activeTimeInsights).toBe(false);
    expect(screenProps.lists!.activeSmartView).toBe('unscheduled');
  });

  it('switches from Calendar to Lists with Unscheduled active when tapping onOpenUnscheduled (#643)', async () => {
    await mountNavigator();
    await tapTab('Lists');
    await tapTab('Calendar');
    expect(currentRoute()).toBe('calendar');
    mocks.nav.navRef.navigate.mockClear();

    screenProps.calendar!.onOpenUnscheduled();
    await flushAsync();

    expect(mocks.nav.navRef.navigate).toHaveBeenCalledWith('lists');
    expect(currentRoute()).toBe('lists');
    expect(screenProps.lists!.activeTimeInsights).toBe(false);
    expect(screenProps.lists!.activeSmartView).toBe('unscheduled');
  });
});

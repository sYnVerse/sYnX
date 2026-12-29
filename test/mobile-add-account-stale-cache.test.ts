import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { API_ENDPOINTS } from '../shared';

const harness = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    writable: true,
    configurable: true,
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
    const id = Symbol('Context');
    const Provider = ({ value, children }: { value: T; children?: any }) => ({
      $$typeof: Symbol.for('react.context.provider'),
      id,
      value,
      children,
    });
    return { id, Provider, ['_currentValue']: defaultValue };
  }

  function useContext(ctx: { id: symbol } & Record<string, unknown>): unknown {
    const stack = ContextStack.get(ctx.id);
    if (stack && stack.length > 0) return stack[stack.length - 1];
    return Reflect.get(ctx, '_currentValue');
  }

  function useState(initial: unknown): [any, (next: unknown) => void] {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] =
        typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
    }
    const setState = (next: unknown) => {
      const prev = inst.hooks[idx];
      const val = typeof next === 'function' ? Reflect.apply(next, undefined, [prev]) : next;
      if (!Object.is(prev, val)) {
        inst.hooks[idx] = val;
        scheduleRender();
      }
    };
    return [inst.hooks[idx], setState];
  }

  function useRef<T>(initial: T): { current: T } {
    const idx = hookIdx++;
    const inst = getInstance(currentPath);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = { current: initial };
    }
    return inst.hooks[idx];
  }

  function hookUseMemo<T>(factory: () => T, deps?: any[]): T {
    const idx = hookIdx++;
    const inst = getInstance(currentPath);
    const prev = inst.hooks[idx];
    if (!prev || !isSameDeps(prev.deps, deps)) {
      const value = factory();
      inst.hooks[idx] = { value, deps };
      return value;
    }
    return prev.value;
  }

  function useCallback<T extends (...args: any[]) => any>(fn: T, deps: any[]): T {
    return hookUseMemo(() => fn, deps);
  }

  function useEffect(fn: () => void | (() => void), deps?: any[]) {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    const prev = inst.hooks[idx];
    if (!prev || !deps || !isSameDeps(prev.deps, deps)) {
      inst.hooks[idx] = { deps };
      inst.effects[idx] = { deps, cleanup: prev?.cleanup, fn };
      pendingEffects.push({ path, idx });
    }
  }

  const Fragment = Symbol.for('react.fragment');

  function createElement(type: any, props: any, ...children: any[]) {
    const flatChildren =
      children.length === 0 ? props?.children : children.length === 1 ? children[0] : children;
    return {
      $$typeof: Symbol.for('react.transitional.element'),
      type,
      key: props?.key ?? null,
      props: { ...(props || {}), children: flatChildren },
    };
  }

  function jsx(type: any, props: any, key?: any) {
    return {
      $$typeof: Symbol.for('react.transitional.element'),
      type,
      key: key ?? null,
      props: props || {},
    };
  }

  const reactMock: {
    default: unknown;
    Fragment: symbol;
    forwardRef: <T>(fn: T) => T;
    createContext: typeof createContext;
    useContext: typeof useContext;
    useState: typeof useState;
    useRef: typeof useRef;
    useMemo: typeof hookUseMemo;
    useCallback: typeof useCallback;
    useEffect: typeof useEffect;
    useLayoutEffect: typeof useEffect;
    createElement: typeof createElement;
  } = {
    default: null,
    Fragment,
    forwardRef: (fn) => fn,
    createContext,
    useContext,
    useState,
    useRef,
    useMemo: hookUseMemo,
    useCallback,
    useEffect,
    useLayoutEffect: useEffect,
    createElement,
  };
  reactMock.default = reactMock;

  function renderNode(node: any, path: string, nextMounted: Set<string>): any {
    if (node == null || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) {
      return node.map((child, i) => {
        const keyPart =
          child && typeof child === 'object' && child.key != null ? `k:${child.key}` : `i:${i}`;
        return renderNode(child, `${path}/${keyPart}`, nextMounted);
      });
    }
    if (typeof node !== 'object') return null;

    if (node.$$typeof === Symbol.for('react.context.provider')) {
      let stack = ContextStack.get(node.id);
      if (!stack) {
        stack = [];
        ContextStack.set(node.id, stack);
      }
      stack.push(node.value);
      try {
        return renderNode(node.children, `${path}/ctx`, nextMounted);
      } finally {
        stack.pop();
      }
    }

    if (node.type === Fragment) {
      return renderNode(node.props?.children, `${path}/frag`, nextMounted);
    }

    if (typeof node.type === 'function') {
      const compName = node.type.name || 'Fn';
      const compPath = `${path}/${compName}${node.key != null ? `#${node.key}` : ''}`;
      nextMounted.add(compPath);
      const prevPath = currentPath;
      const prevIdx = hookIdx;
      currentPath = compPath;
      hookIdx = 0;
      let out: any;
      try {
        out = node.type(node.props || {});
      } finally {
        currentPath = prevPath;
        hookIdx = prevIdx;
      }
      return {
        kind: 'component',
        name: compName,
        props: node.props,
        child: renderNode(out, compPath, nextMounted),
      };
    }

    return {
      kind: 'host',
      type: node.type,
      props: node.props || {},
      children: renderNode(node.props?.children, path, nextMounted),
    };
  }

  function flushEffects() {
    for (let guard = 0; guard < 15 && pendingEffects.length > 0; guard++) {
      const batch = pendingEffects.splice(0, pendingEffects.length);
      for (const { path, idx } of batch) {
        const inst = instances.get(path);
        const eff = inst?.effects[idx];
        if (!eff) continue;
        if (typeof eff.cleanup === 'function') {
          eff.cleanup();
        }
        const cleanup = eff.fn();
        eff.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
        if (inst.hooks[idx]) {
          inst.hooks[idx].cleanup = eff.cleanup;
        }
      }
    }
  }

  function unmountMissing(nextMounted: Set<string>) {
    for (const path of Array.from(mountedPaths)) {
      if (!nextMounted.has(path)) {
        const inst = instances.get(path);
        if (inst) {
          for (const eff of inst.effects) {
            if (eff?.cleanup) eff.cleanup();
          }
          instances.delete(path);
        }
        mountedPaths.delete(path);
      }
    }
    for (const p of nextMounted) mountedPaths.add(p);
  }

  function mount(elementFactory: () => any) {
    const render = () => {
      if (isRendering) {
        renderQueued = true;
        return;
      }
      isRendering = true;
      try {
        for (let guard = 0; guard < 10; guard++) {
          renderQueued = false;
          const nextMounted = new Set<string>();
          renderNode(elementFactory(), 'root', nextMounted);
          unmountMissing(nextMounted);
          flushEffects();
          if (!renderQueued) break;
        }
      } finally {
        isRendering = false;
      }
    };
    rootRenderFn = render;
    render();
  }

  function resetTree() {
    for (const inst of instances.values()) {
      for (const eff of inst.effects) {
        if (eff?.cleanup) eff.cleanup();
      }
    }
    instances.clear();
    mountedPaths.clear();
    pendingEffects = [];
    rootRenderFn = null;
  }

  return {
    reactMock,
    jsxRuntimeMock: { Fragment, jsx, jsxs: jsx, jsxDEV: jsx },
    mount,
    rerender: scheduleRender,
    resetTree,
  };
});

const mocks = vi.hoisted(() => {
  const storage = new Map<string, string>();
  const icon = (name: string) => () => harness.reactMock.createElement(name, {});

  const authState: {
    token: string | null;
    user: { userId: string; email: string } | null;
  } = {
    token: 'tok-a',
    user: { userId: 'user-a', email: 'a@example.com' },
  };
  return {
    storage,
    authState,
    queryClientRef: { current: null as QueryClient | null },
    realtimeSyncCalls: [] as {
      enabled: boolean;
      userId: string | null;
      activeListId: string | null;
    }[],
    tasksScreenProps: null as { listId: string | null } | null,
    getLastActiveListId: vi.fn(async (): Promise<string | null> => 'list-a'),
    setLastActiveListId: vi.fn(async () => {}),
    apiClient: {
      get: vi.fn(),
      post: vi.fn(),
    },
    reactNative: {
      Platform: { OS: 'android' },
      AppState: {
        currentState: 'active',
        addEventListener: vi.fn(() => ({ remove: vi.fn() })),
      },
      BackHandler: {
        addEventListener: vi.fn(() => ({ remove: vi.fn() })),
      },
      View: 'View',
      Text: 'Text',
      TouchableOpacity: 'TouchableOpacity',
      ActivityIndicator: 'ActivityIndicator',
      StyleSheet: { create: (s: any) => s, hairlineWidth: 0.5 },
      useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: 1 }),
    },
    asyncStorage: {
      default: {
        getItem: vi.fn(async (k: string) => storage.get(k) ?? null),
        setItem: vi.fn(async (k: string, v: string) => {
          storage.set(k, v);
        }),
        removeItem: vi.fn(async (k: string) => {
          storage.delete(k);
        }),
      },
    },
    updates: {
      isEnabled: false,
      isEmergencyLaunch: false,
      isEmbeddedLaunch: true,
      runtimeVersion: 'fp-1',
      updateId: 'upd-current',
      channel: 'preview',
      latestContext: null,
      checkForUpdateAsync: vi.fn(async () => ({ isAvailable: false, isRollBackToEmbedded: false })),
      fetchUpdateAsync: vi.fn(async () => ({ isNew: false, isRollBackToEmbedded: false })),
      reloadAsync: vi.fn(async () => {}),
      useUpdates: vi.fn(() => ({ isUpdatePending: false, isUpdateAvailable: false })),
      addUpdatesStateChangeListener: vi.fn(() => ({ remove: vi.fn() })),
    },
    icons: {
      CheckSquare: icon('CheckSquare'),
      Calendar: icon('Calendar'),
      FolderKanban: icon('FolderKanban'),
      Settings: icon('Settings'),
    },
  };
});

vi.mock('react', () => harness.reactMock);
vi.mock('../node_modules/react', () => harness.reactMock);
vi.mock('../node_modules/react/index.js', () => harness.reactMock);
vi.mock('@react-navigation/native', () => {
  const navRef: {
    current: unknown;
    isReady: () => boolean;
    getCurrentRoute: () => { name: string };
    navigate: () => void;
    resetRoot: () => void;
    goBack: () => void;
    canGoBack: () => boolean;
  } = {
    current: null,
    isReady: () => true,
    getCurrentRoute: () => ({ name: 'tasks' }),
    navigate: () => {},
    resetRoot: () => {},
    goBack: () => {},
    canGoBack: () => false,
  };
  return {
    createNavigationContainerRef: () => navRef,
    NavigationContainer: ({ children, onReady }: { children?: any; onReady?: () => void }) => {
      harness.reactMock.useEffect(() => {
        onReady?.();
      }, []);
      return children ?? null;
    },
  };
});
vi.mock('@react-navigation/bottom-tabs', () => ({
  createBottomTabNavigator: () => ({
    Navigator: ({
      children,
      initialRouteName = 'tasks',
      tabBar,
    }: {
      children?: any;
      initialRouteName?: string;
      tabBar?: (props: any) => any;
    }) => {
      const screens = (Array.isArray(children) ? children : [children]).filter(Boolean);
      const index = Math.max(
        0,
        screens.findIndex((s: any) => s?.props?.name === initialRouteName),
      );
      const activeScreen = screens[index] ?? screens[0];
      const Comp = activeScreen?.props?.component;
      const state = {
        index,
        routes: screens.map((s: any) => ({ key: s?.props?.name, name: s?.props?.name })),
      };
      return harness.reactMock.createElement(
        harness.reactMock.Fragment,
        null,
        Comp ? harness.reactMock.createElement(Comp, null) : null,
        tabBar ? tabBar({ state, navigation: { navigate: () => {} }, descriptors: {} }) : null,
      );
    },
    Screen: () => null,
  }),
}));
vi.mock('react/jsx-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-runtime.js', () => harness.jsxRuntimeMock);
vi.mock('react/jsx-dev-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-dev-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => harness.jsxRuntimeMock);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native/index.js', () => mocks.reactNative);
vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('expo-updates', () => mocks.updates);
vi.mock('../node_modules/expo-updates', () => mocks.updates);
vi.mock('expo-application', () => ({
  nativeApplicationVersion: '5.4.0',
  nativeBuildVersion: '42',
}));
vi.mock('../node_modules/expo-application', () => ({
  nativeApplicationVersion: '5.4.0',
  nativeBuildVersion: '42',
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '5.4.0' } } }));
vi.mock('../node_modules/expo-constants', () => ({
  default: { expoConfig: { version: '5.4.0' } },
}));
vi.mock('expo-linking', () => ({
  getInitialURL: vi.fn(async () => null),
  openURL: vi.fn(async () => {}),
  addEventListener: vi.fn(() => ({ remove: vi.fn() })),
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
vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query');
  return {
    ...actual,
    useQueryClient: () => mocks.queryClientRef.current!,
    useQuery: (opts: {
      queryKey: unknown[];
      queryFn: () => Promise<unknown>;
      enabled?: boolean;
    }) => {
      if (opts.enabled && mocks.queryClientRef.current) {
        const cached = mocks.queryClientRef.current.getQueryData(opts.queryKey);
        if (cached !== undefined) {
          return { data: cached, isLoading: false, error: null };
        }
      }
      return { data: [], isLoading: false, error: null };
    },
  };
});
vi.mock('../mobile/src/api/client', () => ({
  apiClient: mocks.apiClient,
  onNativeUpdateRequired: vi.fn(),
}));
vi.mock('../mobile/src/api/devTestAuth', () => ({ DEV_TEST_AUTH_ENABLED: false }));
vi.mock('../mobile/src/context/AuthContext', () => ({
  useAuth: () => ({
    token: mocks.authState.token,
    user: mocks.authState.user,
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
  useToast: () => ({
    showToast: vi.fn(),
    showError: vi.fn(),
    showSuccess: vi.fn(),
    dismissToast: vi.fn(),
  }),
}));
vi.mock('../mobile/src/context/PushPromptContext', () => ({
  PushPromptProvider: ({ children }: any) => children,
}));
vi.mock('../mobile/src/components/ScreenContainer', () => ({
  ScreenContainer: ({ children }: any) => children,
}));
vi.mock('../mobile/src/components/NativeUpdateBanner', () => ({ NativeUpdateBanner: () => null }));
vi.mock('../mobile/src/components/ChangelogModal', () => ({ ChangelogModal: () => null }));
vi.mock('../mobile/src/components/WelcomeTutorialModal', () => ({
  WelcomeTutorialModal: () => null,
}));
vi.mock('../mobile/src/screens/TasksScreen', () => ({
  TasksScreen: (props: { listId: string | null }) => {
    mocks.tasksScreenProps = props;
    return null;
  },
}));
vi.mock('../mobile/src/screens/CalendarScreen', () => ({ CalendarScreen: () => null }));
vi.mock('../mobile/src/screens/ListsScreen', () => ({ ListsScreen: () => null }));
vi.mock('../mobile/src/screens/SettingsScreen', () => ({ SettingsScreen: () => null }));
vi.mock('../mobile/src/components/SmartViewPane', () => ({ SmartViewPane: () => null }));
vi.mock('../mobile/src/components/TimeInsightsPane', () => ({ TimeInsightsPane: () => null }));
vi.mock('../mobile/src/components/StickyActiveTimerBar', () => ({
  StickyActiveTimerBar: () => null,
}));
vi.mock('../mobile/src/components/ForgottenTimerModal', () => ({
  ForgottenTimerModal: () => null,
}));
vi.mock('../mobile/src/services/activeTimerNotification', () => ({
  syncActiveTimerNotifications: vi.fn(async () => {}),
  clearActiveTimerNotification: vi.fn(async () => {}),
  clearAllActiveTimerNotifications: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/components/TaskModal', () => ({ TaskModal: () => null }));
vi.mock('../mobile/src/hooks/useSmartViews', () => ({
  useSmartViews: () => ({
    sourceTodos: [],
    isLoading: false,
    nowMs: 0,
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
vi.mock('../mobile/src/services/widgetPreferences', () => ({
  getLastActiveListId: mocks.getLastActiveListId,
  setLastActiveListId: mocks.setLastActiveListId,
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  syncActiveList: vi.fn(async () => {}),
  syncAllWidgets: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/realtimeSync', () => ({
  useMobileRealtimeSync: (opts: {
    enabled: boolean;
    userId: string | null;
    activeListId: string | null;
  }) => {
    mocks.realtimeSyncCalls.push({
      enabled: opts.enabled,
      userId: opts.userId,
      activeListId: opts.activeListId,
    });
    return { syncStatusText: null };
  },
  verifyMobileSessionAfterRevoke: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/welcomeTutorial', () => ({
  completeWelcomeForNewInstall: vi.fn(async () => {}),
  shouldShowWelcomeTutorial: vi.fn(async () => false),
}));
vi.mock('../mobile/src/services/taskCompleteRequests', () => ({
  subscribeToTaskCompleteRequests: () => () => {},
}));
vi.mock('../mobile/src/services/updateNotificationRequests', () => ({
  subscribeToUpdateNotificationRequests: () => () => {},
}));
vi.mock('../mobile/src/services/accountSwitchBridge', () => ({
  setNotificationNavigationHandler: vi.fn(),
}));
vi.mock('../mobile/src/services/signOutConfirmation', () => ({
  confirmSignOutWithDraftWarning: vi.fn(),
}));

import { BottomTabNavigator } from '../mobile/src/navigation/BottomTabNavigator';

async function flushAsync(turns = 8) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe('BottomTabNavigator account switch/add stale cache cancellation (#459)', () => {
  beforeEach(() => {
    harness.resetTree();
    mocks.storage.clear();
    mocks.realtimeSyncCalls.length = 0;
    mocks.tasksScreenProps = null;
    mocks.authState.token = 'tok-a';
    mocks.authState.user = { userId: 'user-a', email: 'a@example.com' };
    mocks.getLastActiveListId.mockResolvedValue('list-a');
    mocks.queryClientRef.current = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    vi.clearAllMocks();
  });

  afterEach(() => {
    mocks.queryClientRef.current?.clear();
    harness.resetTree();
  });

  it("cancels an in-flight ['lists', 'all'] query from Account A and bypasses cached lists when switching to Account B", async () => {
    const queryClient = mocks.queryClientRef.current!;
    const cancelSpy = vi.spyOn(queryClient, 'cancelQueries');
    const clearSpy = vi.spyOn(queryClient, 'clear');

    mocks.apiClient.get.mockImplementation(async (url: string) => {
      if (url === API_ENDPOINTS.lists.get('list-a').path) {
        return { data: { list: { id: 'list-a', name: 'Account A Tasks', isArchived: false } } };
      }
      if (url === API_ENDPOINTS.lists.list().path) {
        const activeUser = mocks.authState.user?.userId;
        if (activeUser === 'user-b') {
          return { data: { lists: [{ id: 'list-b', name: 'Account B Tasks' }] } };
        }
        return { data: { lists: [{ id: 'list-a', name: 'Account A Tasks' }] } };
      }
      return { data: {} };
    });

    harness.mount(() => harness.reactMock.createElement(BottomTabNavigator, null));
    await flushAsync();
    expect(mocks.tasksScreenProps?.listId).toBe('list-a');

    // Start an in-flight ["lists", "all"] query under Account A (e.g. foreground refetch
    // triggered while returning from OAuth browser before exchangeCodeForToken finishes).
    let resolveAccountALists!: (lists: { id: string; name: string; isArchived: boolean }[]) => void;
    const inflightAccountAQuery = queryClient
      .fetchQuery({
        queryKey: ['lists', 'all'],
        queryFn: () =>
          new Promise<{ id: string; name: string; isArchived: boolean }[]>((resolve) => {
            resolveAccountALists = resolve;
          }),
      })
      .catch(() => null);

    // Simulate getLastActiveListId still returning Account A's list if bypassCache wasn't used.
    mocks.getLastActiveListId.mockClear();
    mocks.setLastActiveListId.mockClear();
    mocks.realtimeSyncCalls.length = 0;

    // Account B finishes sign-in / addAccount and becomes active.
    mocks.authState.token = 'tok-b';
    mocks.authState.user = { userId: 'user-b', email: 'b@example.com' };
    harness.rerender();

    // Synchronously detaches realtime sync from Account A's list before async reset finishes.
    const detachCall = mocks.realtimeSyncCalls.find(
      (c) => c.userId === 'user-b' && c.activeListId === null,
    );
    expect(detachCall).toBeDefined();

    // Let cancelQueries() run, then resolve Account A's late in-flight ["lists", "all"] response.
    await Promise.resolve();
    resolveAccountALists([{ id: 'list-a', name: 'Account A Tasks', isArchived: false }]);
    await inflightAccountAQuery;
    await flushAsync();

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(mocks.setLastActiveListId).toHaveBeenCalledWith(null);
    // bypassCache: true must skip getLastActiveListId() during the switch.
    expect(mocks.getLastActiveListId).not.toHaveBeenCalled();

    // Account A's late response must NOT repopulate ["lists", "all"].
    expect(queryClient.getQueryData(['lists', 'all'])).toBeUndefined();

    // Fresh list from Account B is active and wired to useMobileRealtimeSync.
    expect(mocks.tasksScreenProps?.listId).toBe('list-b');
    expect(mocks.realtimeSyncCalls[mocks.realtimeSyncCalls.length - 1]).toEqual({
      enabled: true,
      userId: 'user-b',
      activeListId: 'list-b',
    });
  });

  it('drops a stale async account-switch reset when another account switch supersedes it', async () => {
    let releaseSetLastActiveB!: () => void;
    let markSetLastActiveBCalled!: () => void;
    const setLastActiveBCalled = new Promise<void>((resolve) => {
      markSetLastActiveBCalled = resolve;
    });

    mocks.apiClient.get.mockImplementation(async (url: string) => {
      if (url === API_ENDPOINTS.lists.get('list-a').path) {
        return { data: { list: { id: 'list-a', name: 'Account A Tasks', isArchived: false } } };
      }
      if (url === API_ENDPOINTS.lists.list().path) {
        const activeUser = mocks.authState.user?.userId;
        if (activeUser === 'user-b') {
          return { data: { lists: [{ id: 'list-b', name: 'Account B Tasks' }] } };
        }
        if (activeUser === 'user-c') {
          return { data: { lists: [{ id: 'list-c', name: 'Account C Tasks' }] } };
        }
        return { data: { lists: [{ id: 'list-a', name: 'Account A Tasks' }] } };
      }
      return { data: {} };
    });

    harness.mount(() => harness.reactMock.createElement(BottomTabNavigator, null));
    await flushAsync();
    expect(mocks.tasksScreenProps?.listId).toBe('list-a');

    // Pause Account B's async reset at setLastActiveListId(null).
    mocks.setLastActiveListId.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseSetLastActiveB = resolve;
          markSetLastActiveBCalled();
        }),
    );

    mocks.authState.token = 'tok-b';
    mocks.authState.user = { userId: 'user-b', email: 'b@example.com' };
    harness.rerender();
    await setLastActiveBCalled;

    // Supersede with Account C before Account B's async reset finishes.
    mocks.authState.token = 'tok-c';
    mocks.authState.user = { userId: 'user-c', email: 'c@example.com' };
    harness.rerender();
    await flushAsync();
    expect(mocks.tasksScreenProps?.listId).toBe('list-c');

    // Now Account B's stale setLastActiveListId(null) resolves; it must NOT overwrite Account C.
    releaseSetLastActiveB();
    await flushAsync();
    expect(mocks.tasksScreenProps?.listId).toBe('list-c');
    expect(mocks.realtimeSyncCalls[mocks.realtimeSyncCalls.length - 1]).toEqual({
      enabled: true,
      userId: 'user-c',
      activeListId: 'list-c',
    });
  });
});

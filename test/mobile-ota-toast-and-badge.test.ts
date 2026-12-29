import { describe, it, expect, vi, beforeEach } from 'vitest';
import updatePromptsSource from '../mobile/src/navigation/useUpdatePrompts.ts?raw';
import notificationsSource from '../mobile/src/services/notifications.ts?raw';
import pushPromptSource from '../mobile/src/context/PushPromptContext.tsx?raw';
import apiClientSource from '../mobile/src/api/client.ts?raw';

const harness = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    configurable: true,
    writable: true,
  });
  const isZeroArgFn = (value: unknown): value is () => unknown => typeof value === 'function';
  const isUnaryFn = (value: unknown): value is (prev: unknown) => unknown =>
    typeof value === 'function';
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
    return { id, currentValue: defaultValue, Provider };
  }

  function useContext<T>(ctx: { id: symbol; currentValue: T }): T {
    const stack = ContextStack.get(ctx.id);
    if (stack && stack.length > 0) return stack[stack.length - 1];
    return ctx.currentValue;
  }

  function useState(initial: unknown): [unknown, (next: unknown) => void] {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = isZeroArgFn(initial) ? initial() : initial;
    }
    const setState = (next: unknown) => {
      const prev = inst.hooks[idx];
      const val = isUnaryFn(next) ? next(prev) : next;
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

  const Fragment = Symbol('Fragment');

  function createElement(type: any, props: any, ...children: any[]) {
    const flatChildren =
      children.length === 0 ? undefined : children.length === 1 ? children[0] : children;
    return {
      $$typeof: Symbol.for('react.transitional.element'),
      type,
      key: props?.key ?? null,
      props: {
        ...(props || {}),
        ...(flatChildren !== undefined ? { children: flatChildren } : {}),
      },
    };
  }

  function jsx(type: any, props: any, key?: any) {
    return {
      $$typeof: Symbol.for('react.transitional.element'),
      type,
      key: key ?? props?.key ?? null,
      props: props || {},
    };
  }

  const reactMock: any = {
    Fragment,
    forwardRef: (fn: any) => fn,
    createContext,
    useContext,
    useState,
    useRef,
    useMemo: hookUseMemo,
    useCallback,
    useEffect,
    useLayoutEffect: useEffect,
    createElement,
    isValidElement: (v: any) => Boolean(v && typeof v === 'object' && v.$$typeof),
  };
  reactMock.default = reactMock;

  function renderNode(node: any, path: string, nextMounted: Set<string>): any {
    if (node == null || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) {
      return node.map((child, i) => renderNode(child, `${path}/i:${i}`, nextMounted));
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

    const hostName = typeof node.type === 'string' ? node.type : node.type?.displayName || 'Host';
    return {
      kind: 'host',
      type: hostName,
      props: node.props || {},
      children: renderNode(node.props?.children, `${path}/${hostName}`, nextMounted),
    };
  }

  function flushEffects() {
    for (let guard = 0; guard < 15 && pendingEffects.length > 0; guard++) {
      const batch = pendingEffects.splice(0, pendingEffects.length);
      for (const { path, idx } of batch) {
        const inst = instances.get(path);
        const eff = inst?.effects[idx];
        if (!eff) continue;
        if (typeof eff.cleanup === 'function') eff.cleanup();
        const cleanup = eff.fn();
        eff.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
      }
    }
  }

  function mount(elementFactory: () => any) {
    const render = () => {
      if (isRendering) {
        renderQueued = true;
        return;
      }
      for (let guard = 0; guard < 15; guard++) {
        renderQueued = false;
        isRendering = true;
        try {
          const nextMounted = new Set<string>();
          currentTree = renderNode(elementFactory(), 'root', nextMounted);
          for (const p of Array.from(mountedPaths)) {
            if (!nextMounted.has(p)) mountedPaths.delete(p);
          }
          for (const p of nextMounted) mountedPaths.add(p);
        } finally {
          isRendering = false;
        }
        flushEffects();
        if (!renderQueued) break;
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
    currentTree = null;
  }

  function findAll(
    predicate: (node: any) => boolean,
    node: any = currentTree,
    acc: any[] = [],
  ): any[] {
    if (!node || typeof node !== 'object') return acc;
    if (Array.isArray(node)) {
      for (const item of node) findAll(predicate, item, acc);
      return acc;
    }
    if (predicate(node)) acc.push(node);
    if (node.child) findAll(predicate, node.child, acc);
    if (node.children) findAll(predicate, node.children, acc);
    return acc;
  }

  return {
    reactMock,
    jsxRuntimeMock: { Fragment, jsx, jsxs: jsx, jsxDEV: jsx },
    mount,
    rerender: scheduleRender,
    resetTree,
    findAll,
  };
});

const mocks = vi.hoisted(() => {
  const storage = new Map<string, string>();
  const appStateListeners: ((s: string) => void)[] = [];
  const icon = (name: string) => () => harness.reactMock.createElement(name, {});

  return {
    storage,
    appStateListeners,
    authState: ((): { token: string | null } => ({ token: 'tok-1' }))(),
    settingsBridge: {
      setDirty: null as ((dirty: boolean) => void) | null,
      registerActions: null as
        | ((actions: { save: () => Promise<boolean>; reset: () => void } | null) => void)
        | null,
    },
    realtimeSyncOpts: null as {
      enabled: boolean;
      userId: string | null;
      activeListId: string | null;
      onListRemoved?: (removedListId: string, reasonCode?: number) => void;
      onSessionRevoked?: () => void;
    } | null,
    tasksScreenProps: null as { listId: string | null } | null,
    queryClient: {
      getQueryData: vi.fn(() => undefined),
      setQueryData: vi.fn(),
      removeQueries: vi.fn(),
      invalidateQueries: vi.fn(),
      clear: vi.fn(),
    },
    setLastActiveListId: vi.fn(async () => {}),
    reactNative: {
      Platform: { OS: 'android' },
      AppState: {
        currentState: 'active',
        addEventListener: vi.fn((_e: string, cb: (s: string) => void) => {
          appStateListeners.push(cb);
          return { remove: vi.fn() };
        }),
      },
      BackHandler: {
        addEventListener: vi.fn(() => ({ remove: vi.fn() })),
      },
      View: 'View',
      Text: 'Text',
      TouchableOpacity: 'TouchableOpacity',
      ActivityIndicator: 'ActivityIndicator',
      Alert: { alert: vi.fn() },
      Animated: {
        Value: class {
          setValue() {}
        },
        View: 'AnimatedView',
        timing: () => ({ start: (cb?: () => void) => cb?.() }),
      },
      StyleSheet: { create: (s: any) => s, hairlineWidth: 0.5 },
      useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: 1 }),
    },
    updates: {
      isEnabled: true,
      isEmergencyLaunch: false,
      isEmbeddedLaunch: true,
      runtimeVersion: 'fp-1',
      updateId: 'upd-current',
      channel: 'preview',
      latestContext: null as Record<string, unknown> | null,
      checkForUpdateAsync: vi.fn(async () => ({ isAvailable: false, isRollBackToEmbedded: false })),
      fetchUpdateAsync: vi.fn(async () => ({ isNew: false, isRollBackToEmbedded: false })),
      reloadAsync: vi.fn(async () => {}),
      useUpdates: vi.fn(() => ({ isUpdatePending: false, isUpdateAvailable: false })),
      addUpdatesStateChangeListener: vi.fn(() => ({ remove: vi.fn() })),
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
    linking: {
      getInitialURL: vi.fn(async () => null),
      openURL: vi.fn<(url: string) => Promise<void>>(async () => {}),
      addEventListener: vi.fn(() => ({ remove: vi.fn() })),
    },
    icons: {
      CheckSquare: icon('CheckSquare'),
      Calendar: icon('Calendar'),
      FolderKanban: icon('FolderKanban'),
      Settings: icon('Settings'),
    },
    apiClient: {
      get: vi.fn(async () => ({ data: { lists: [{ id: 'list-1', name: 'Tasks' }] } })),
      post: vi.fn(),
    },
    triggerAppState: (next: string) => {
      for (const cb of [...appStateListeners]) cb(next);
    },
  };
});

vi.mock('react', () => harness.reactMock);
vi.mock('../node_modules/react', () => harness.reactMock);
vi.mock('../node_modules/react/index.js', () => harness.reactMock);
vi.mock('@react-navigation/native', () => {
  const navRef = {
    current: null as Record<string, unknown> | null,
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
vi.mock('expo-updates', () => mocks.updates);
vi.mock('../node_modules/expo-updates', () => mocks.updates);
vi.mock('expo-application', () => ({
  nativeApplicationVersion: '4.2.0',
  nativeBuildVersion: '31',
}));
vi.mock('../node_modules/expo-application', () => ({
  nativeApplicationVersion: '4.2.0',
  nativeBuildVersion: '31',
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '4.2.0' } } }));
vi.mock('../node_modules/expo-constants', () => ({
  default: { expoConfig: { version: '4.2.0' } },
}));
vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('expo-linking', () => mocks.linking);
vi.mock('../node_modules/expo-linking', () => mocks.linking);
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
  useQuery: () => ({ data: [], isLoading: false, error: null }),
}));
vi.mock('../mobile/src/api/client', () => ({
  apiClient: mocks.apiClient,
  onNativeUpdateRequired: vi.fn(),
}));
vi.mock('../mobile/src/api/devTestAuth', () => ({ DEV_TEST_AUTH_ENABLED: false }));
vi.mock('../mobile/src/context/AuthContext', () => ({
  useAuth: () => ({
    token: mocks.authState.token,
    user: mocks.authState.token ? { userId: 'user-1', email: 'user@test.local' } : null,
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
vi.mock('../mobile/src/screens/TasksScreen', () => ({
  TasksScreen: (props: { listId: string | null }) => {
    mocks.tasksScreenProps = props;
    return null;
  },
}));
vi.mock('../mobile/src/screens/CalendarScreen', () => ({ CalendarScreen: () => null }));
vi.mock('../mobile/src/screens/ListsScreen', () => ({ ListsScreen: () => null }));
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
    groups: { today: [], overdue: [], upcoming: [] },
    counts: { today: 0, overdue: 0, upcoming: 0 },
    toggleComplete: vi.fn(),
    toggleTimer: vi.fn(),
    saveEditedTask: vi.fn(),
  }),
}));
vi.mock('../mobile/src/screens/SettingsScreen', () => ({
  SettingsScreen: ({ onDirtyChange, onRegisterActions }: any) => {
    mocks.settingsBridge.setDirty = onDirtyChange;
    mocks.settingsBridge.registerActions = onRegisterActions;
    return null;
  },
}));
vi.mock('../mobile/src/services/widgetPreferences', () => ({
  getLastActiveListId: vi.fn(async () => 'list-1'),
  setLastActiveListId: mocks.setLastActiveListId,
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  syncActiveList: vi.fn(async () => {}),
  syncAllWidgets: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/realtimeSync', () => ({
  useMobileRealtimeSync: (opts: NonNullable<typeof mocks.realtimeSyncOpts>) => {
    mocks.realtimeSyncOpts = opts;
    return { syncStatusText: null };
  },
}));
vi.mock('../mobile/src/services/welcomeTutorial', () => ({
  completeWelcomeForNewInstall: vi.fn(async () => {}),
  shouldShowWelcomeTutorial: vi.fn(async () => false),
}));
vi.mock('../mobile/src/services/taskCompleteRequests', () => ({
  subscribeToTaskCompleteRequests: () => () => {},
}));
vi.mock('../mobile/src/services/accountSwitchBridge', () => ({
  setNotificationNavigationHandler: vi.fn(),
}));

import { FloatingTabBar } from '../mobile/src/components/FloatingTabBar';
import { ToastProvider } from '../mobile/src/context/ToastContext';
import { BottomTabNavigator } from '../mobile/src/navigation/BottomTabNavigator';
import { getCurrentAppAlert, resetAppAlertsForTest } from '../mobile/src/utils/appAlert';
import {
  resetUpdateStateForTesting,
  syncNativeUpdateContext,
  markNativeUpdateRequired,
  SKIPPED_OTA_UPDATE_ID_KEY,
} from '../mobile/src/services/updates';
import {
  requestMobileUpdateNotificationAction,
  resetUpdateNotificationRequestsForTests,
} from '../mobile/src/services/updateNotificationRequests';
import { APP_UPDATE_NOTIFICATION_KIND_NATIVE } from '../shared';

async function flushAsync(turns = 6) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe('OTA update toast, skip support, and Settings tab badge', () => {
  beforeEach(() => {
    harness.resetTree();
    mocks.storage.clear();
    mocks.appStateListeners.length = 0;
    mocks.authState.token = 'tok-1';
    mocks.settingsBridge.setDirty = null;
    mocks.settingsBridge.registerActions = null;
    mocks.realtimeSyncOpts = null;
    mocks.tasksScreenProps = null;
    mocks.apiClient.get.mockResolvedValue({ data: { lists: [{ id: 'list-1', name: 'Tasks' }] } });
    resetUpdateNotificationRequestsForTests();
    vi.clearAllMocks();
    resetUpdateStateForTesting();
  });

  it('renders a badge dot on the Settings tab only when settingsBadge is true', () => {
    harness.mount(() =>
      harness.reactMock.createElement(FloatingTabBar, {
        activeTab: 'tasks',
        onTabChange: vi.fn(),
        settingsBadge: false,
      }),
    );
    expect(harness.findAll((n) => n.props?.testID === 'settings-tab-update-badge')).toHaveLength(0);

    harness.resetTree();
    harness.mount(() =>
      harness.reactMock.createElement(FloatingTabBar, {
        activeTab: 'tasks',
        onTabChange: vi.fn(),
        settingsBadge: true,
      }),
    );
    expect(harness.findAll((n) => n.props?.testID === 'settings-tab-update-badge')).toHaveLength(1);
    const settingsTabs = harness.findAll(
      (n) =>
        n.props?.accessibilityRole === 'tab' &&
        String(n.props?.accessibilityLabel || '').includes('Settings'),
    );
    expect(settingsTabs[0].props.accessibilityLabel).toBe('Settings, update available');
  });

  it('shows OTA toast with Restart and Skip on app open, persists Skip per update ID while keeping Settings badge, and restarts on Restart', async () => {
    harness.mount(() =>
      harness.reactMock.createElement(
        ToastProvider,
        null,
        harness.reactMock.createElement(BottomTabNavigator, null),
      ),
    );
    await flushAsync();

    // Download completes after startup -> toast appears with Restart + Skip and Settings badge turns on
    syncNativeUpdateContext({
      isUpdatePending: true,
      downloadedManifest: { id: 'ota-v1' },
    });
    await flushAsync();

    expect(harness.findAll((n) => n.props?.testID === 'ota-toast-restart')).toHaveLength(1);
    const skipBtns = harness.findAll((n) => n.props?.testID === 'ota-toast-skip');
    expect(skipBtns).toHaveLength(1);
    expect(harness.findAll((n) => n.props?.testID === 'settings-tab-update-badge')).toHaveLength(1);

    // Tapping Skip hides the toast and persists ota-v1, while keeping the Settings badge visible
    skipBtns[0].props.onPress();
    await flushAsync();
    expect(mocks.storage.get(SKIPPED_OTA_UPDATE_ID_KEY)).toBe('ota-v1');
    expect(harness.findAll((n) => n.props?.testID === 'ota-toast-restart')).toHaveLength(0);
    expect(harness.findAll((n) => n.props?.testID === 'settings-tab-update-badge')).toHaveLength(1);

    // Foregrounding again for the SAME update ID does not re-show the skipped toast
    mocks.triggerAppState('background');
    mocks.triggerAppState('active');
    await flushAsync();
    expect(harness.findAll((n) => n.props?.testID === 'ota-toast-restart')).toHaveLength(0);

    // A newer update ID (ota-v2) shows the toast again and Restart triggers reloadAsync
    syncNativeUpdateContext({
      isUpdatePending: true,
      downloadedManifest: { id: 'ota-v2' },
    });
    await flushAsync();
    const restartBtns = harness.findAll((n) => n.props?.testID === 'ota-toast-restart');
    expect(restartBtns).toHaveLength(1);
    restartBtns[0].props.onPress();
    await flushAsync();
    expect(mocks.updates.reloadAsync).toHaveBeenCalledTimes(1);
  });

  it('prompts about unsaved Settings when tapping Restart on a persistent toast shown before editing Settings', async () => {
    harness.mount(() =>
      harness.reactMock.createElement(
        ToastProvider,
        null,
        harness.reactMock.createElement(BottomTabNavigator, null),
      ),
    );
    await flushAsync();

    // Persistent toast appears while on the Tasks tab
    syncNativeUpdateContext({
      isUpdatePending: true,
      downloadedManifest: { id: 'ota-dirty-check' },
    });
    await flushAsync();
    const restartBtns = harness.findAll((n) => n.props?.testID === 'ota-toast-restart');
    expect(restartBtns).toHaveLength(1);

    // Navigate to Settings and mark settings dirty without dismissing the toast
    const settingsTabs = harness.findAll(
      (n) =>
        n.props?.accessibilityRole === 'tab' &&
        String(n.props?.accessibilityLabel || '').includes('Settings'),
    );
    settingsTabs[0].props.onPress();
    await flushAsync();
    mocks.settingsBridge.registerActions?.({ save: vi.fn(async () => true), reset: vi.fn() });
    mocks.settingsBridge.setDirty?.(true);
    await flushAsync();

    resetAppAlertsForTest();
    // Tapping Restart must see the latest Settings dirty state and prompt instead of reloading
    restartBtns[0].props.onPress();
    await flushAsync();
    const alert = getCurrentAppAlert();
    expect(alert?.title).toBe('Unsaved Settings');
    expect(typeof alert?.message).toBe('string');
    expect(Array.isArray(alert?.buttons)).toBe(true);
    expect(mocks.updates.reloadAsync).not.toHaveBeenCalled();
  });

  it('dismisses persistent OTA toast on blocking native update or sign-out and ignores non-HTTPS direct download URLs', async () => {
    harness.mount(() =>
      harness.reactMock.createElement(
        ToastProvider,
        null,
        harness.reactMock.createElement(BottomTabNavigator, null),
      ),
    );
    await flushAsync();

    syncNativeUpdateContext({
      isUpdatePending: true,
      downloadedManifest: { id: 'ota-dismiss-check' },
    });
    await flushAsync();
    expect(harness.findAll((n) => n.props?.testID === 'ota-toast-restart')).toHaveLength(1);

    // Blocking native update must dismiss the persistent OTA toast
    markNativeUpdateRequired({ isBlocking: true });
    await flushAsync();
    expect(harness.findAll((n) => n.props?.testID === 'ota-toast-restart')).toHaveLength(0);

    // Re-mount cleanly to verify sign-out also dismisses the persistent OTA toast
    harness.resetTree();
    resetUpdateStateForTesting();
    harness.mount(() =>
      harness.reactMock.createElement(
        ToastProvider,
        null,
        harness.reactMock.createElement(BottomTabNavigator, null),
      ),
    );
    await flushAsync();
    syncNativeUpdateContext({
      isUpdatePending: true,
      downloadedManifest: { id: 'ota-signout-check' },
    });
    await flushAsync();
    expect(harness.findAll((n) => n.props?.testID === 'ota-toast-restart')).toHaveLength(1);

    mocks.authState.token = null;
    harness.rerender();
    await flushAsync();
    expect(harness.findAll((n) => n.props?.testID === 'ota-toast-restart')).toHaveLength(0);

    // Non-HTTPS downloadUrl in a native_update notification tap must not be passed to Linking.openURL
    requestMobileUpdateNotificationAction({
      kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE,
      notificationId: 'n-bad-url',
      downloadUrl: 'intent://evil.example/#Intent;end',
    });
    await flushAsync();
    for (const call of mocks.linking.openURL.mock.calls) {
      expect(call[0]).not.toMatch(/^intent:/i);
    }

    // An https downloadUrl on a host outside the central allowlist must not be opened either
    requestMobileUpdateNotificationAction({
      kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE,
      notificationId: 'n-evil-host',
      downloadUrl: 'https://evil.example/app.apk',
    });
    await flushAsync();
    for (const call of mocks.linking.openURL.mock.calls) {
      expect(call[0]).not.toContain('evil.example');
    }
  });

  it('registers app_updates channel and cold-launch update notification tap check in source', () => {
    expect(notificationsSource).toContain('ensureAndroidAppUpdatesChannel');
    expect(notificationsSource).toContain('extractMobileUpdateNotificationTap');
    expect(updatePromptsSource).toContain('subscribeToUpdateNotificationRequests');
    // Direct download links from a notification tap are checked against the central host allowlist
    expect(updatePromptsSource).toContain('isAllowedUpdateDownloadUrl(directUrl)');
  });

  it('re-sends device channel, runtime and build metadata on every launch registration so existing tokens fill in', () => {
    // The launch effect registers the push token each time the signed-in app opens...
    expect(pushPromptSource).toContain('await registerPushTokenIfPermitted()');
    // ...and every API call, including that registration, carries the metadata as headers.
    for (const header of [
      'X-sYnX-Channel',
      'X-sYnX-Runtime-Version',
      'X-sYnX-Client-Version',
      'X-App-Build',
    ]) {
      expect(apiClientSource).toMatch(new RegExp(`config\\.headers\\[['"]${header}['"]\\]`));
    }
    // Registration goes through the shared apiClient, so those headers are attached to it.
    expect(notificationsSource).toContain('API_ENDPOINTS.devices.register()');
  });

  it('wires onListRemoved in BottomTabNavigator to purge list queries, switch active list, and show 4404 vs 4403 toast', async () => {
    harness.mount(() =>
      harness.reactMock.createElement(
        ToastProvider,
        null,
        harness.reactMock.createElement(BottomTabNavigator, null),
      ),
    );
    await flushAsync();
    expect(mocks.tasksScreenProps?.listId).toBe('list-1');
    expect(mocks.realtimeSyncOpts?.activeListId).toBe('list-1');
    expect(typeof mocks.realtimeSyncOpts?.onListRemoved).toBe('function');

    // 4404 / deleted list -> removes cached queries, falls back to surviving list, shows deleted toast
    mocks.apiClient.get.mockResolvedValueOnce({
      data: { lists: [{ id: 'fallback-list', name: 'Inbox' }] },
    });
    mocks.realtimeSyncOpts!.onListRemoved!('list-1', 4404);
    await flushAsync();

    expect(mocks.setLastActiveListId).toHaveBeenCalledWith(null);
    expect(mocks.queryClient.removeQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'list-1'] });
    expect(mocks.queryClient.removeQueries).toHaveBeenCalledWith({
      queryKey: ['list_meta', 'list-1'],
    });
    expect(mocks.queryClient.removeQueries).toHaveBeenCalledWith({
      queryKey: ['delete-requests', 'list-1'],
    });
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['lists'] });
    expect(mocks.tasksScreenProps?.listId).toBe('fallback-list');
    expect(harness.findAll((n) => n.children === 'This list was deleted')).toHaveLength(1);

    // 4403 / access revoked -> switches away and shows access-revoked toast
    mocks.apiClient.get.mockResolvedValueOnce({
      data: { lists: [{ id: 'owned-2', name: 'Personal' }] },
    });
    mocks.realtimeSyncOpts!.onListRemoved!('fallback-list', 4403);
    await flushAsync();

    expect(mocks.tasksScreenProps?.listId).toBe('owned-2');
    expect(
      harness.findAll((n) => n.children === 'You no longer have access to this list'),
    ).toHaveLength(1);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import settingsScreenSource from '../mobile/src/screens/SettingsScreen.tsx?raw';
import useAccountSettingsSource from '../mobile/src/hooks/settings/useAccountSettings.ts?raw';
import authGatesSource from '../mobile/src/navigation/AuthGates.tsx?raw';
import { findFirst, collectText } from './helpers/jsxTree';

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
  const pendingEffects: { path: string; idx: number }[] = [];
  let rootRenderFn: (() => void) | null = null;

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
    if (rootRenderFn) rootRenderFn();
  }

  const ContextStack = new Map<symbol, any[]>();

  function isInitializer<T>(value: T | (() => T)): value is () => T {
    return typeof value === 'function';
  }
  function isUpdater<T>(value: T | ((prev: T) => T)): value is (prev: T) => T {
    return typeof value === 'function';
  }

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

  function hookUseContext(ctx: any) {
    const stack = ContextStack.get(ctx.id);
    if (stack && stack.length > 0) return stack[stack.length - 1];
    return ctx.currentValue;
  }

  function hookUseState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = isInitializer(initial) ? initial() : initial;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = inst.hooks[idx];
      const val = isUpdater(next) ? next(prev) : next;
      if (!Object.is(prev, val)) {
        inst.hooks[idx] = val;
        scheduleRender();
      }
    };
    return [inst.hooks[idx], setState];
  }

  function hookUseRef<T>(initial: T): { current: T } {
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

  function hookUseCallback<T extends (...args: any[]) => any>(fn: T, deps: any[]): T {
    return hookUseMemo(() => fn, deps);
  }

  function hookUseEffect(fn: () => void | (() => void), deps?: any[]) {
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

  const reactMock: Record<string, any> = {
    default: null,
    Fragment,
    Component: function MockComponent() {
      return null;
    },
    createContext,
    useContext: hookUseContext,
    useState: hookUseState,
    useRef: hookUseRef,
    useMemo: hookUseMemo,
    useCallback: hookUseCallback,
    useEffect: hookUseEffect,
    useLayoutEffect: hookUseEffect,
    createElement,
  };
  reactMock.default = reactMock;

  const jsxRuntimeMock = { Fragment, jsx, jsxs: jsx, jsxDEV: jsx };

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

    return null;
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
    let rendering = false;
    let rerenderQueued = false;
    const render = () => {
      if (rendering) {
        rerenderQueued = true;
        return;
      }
      rendering = true;
      try {
        do {
          rerenderQueued = false;
          const nextMounted = new Set<string>();
          renderNode(elementFactory(), 'root', nextMounted);
          unmountMissing(nextMounted);
          flushEffects();
        } while (rerenderQueued);
      } finally {
        rendering = false;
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
    pendingEffects.length = 0;
    rootRenderFn = null;
  }

  return { reactMock, jsxRuntimeMock, mount, resetTree };
});

const mocks = vi.hoisted(() => {
  const secureStoreMap = new Map<string, string>();
  const appStateListeners: ((next: string) => void)[] = [];

  const secureStoreMod = {
    getItemAsync: vi.fn(async (k: string) => secureStoreMap.get(k) ?? null),
    setItemAsync: vi.fn(async (k: string, v: string) => {
      secureStoreMap.set(k, v);
    }),
    deleteItemAsync: vi.fn(async (k: string) => {
      secureStoreMap.delete(k);
    }),
  };

  const makePrimitive = (name: string) => {
    const fn = function Primitive() {
      return null;
    };
    Object.defineProperty(fn, 'name', { value: name });
    return fn;
  };
  const View = makePrimitive('View');
  const Text = makePrimitive('Text');
  const TextInput = makePrimitive('TextInput');
  const TouchableOpacity = makePrimitive('TouchableOpacity');
  const ActivityIndicator = makePrimitive('ActivityIndicator');
  const Image = makePrimitive('Image');
  const Switch = makePrimitive('Switch');

  const reactNative = {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ActivityIndicator,
    Image,
    Switch,
    StyleSheet: {
      create: <T>(styles: T) => styles,
    },
    Platform: { OS: 'android' },
    AppState: {
      currentState: 'active',
      addEventListener: vi.fn((_ev: string, cb: (s: string) => void) => {
        appStateListeners.push(cb);
        return { remove: vi.fn() };
      }),
    },
  };

  const handleSwitchAccount = vi.fn(async () => {});
  const handleChangeDisplayName = vi.fn();

  const clearSignedOutDeviceData = vi.fn(async () => {
    await Promise.resolve();
    secureStoreMap.delete('synx_access_token');
    secureStoreMap.delete('synx_refresh_token');
    secureStoreMap.delete('synx_session_id');
  });

  const clearWidgetPreferences = vi.fn(async () => {});
  const resetWidgetsLoggedOut = vi.fn();
  const syncAllWidgets = vi.fn(async () => {});
  const promptAuthAsync = vi.fn<() => Promise<any>>(async () => ({ type: 'cancel' }));
  const resetTimeZoneSync = vi.fn();
  const resetDisplayNameSuggestion = vi.fn();
  const showToast = vi.fn();
  const showError = vi.fn();
  const showSuccess = vi.fn();
  const dismissToast = vi.fn();

  return {
    secureStoreMap,
    appStateListeners,
    secureStoreMod,
    reactNative,
    View,
    TextInput,
    TouchableOpacity,
    handleSwitchAccount,
    handleChangeDisplayName,
    clearSignedOutDeviceData,
    clearWidgetPreferences,
    resetWidgetsLoggedOut,
    syncAllWidgets,
    promptAuthAsync,
    resetTimeZoneSync,
    resetDisplayNameSuggestion,
    showToast,
    showError,
    showSuccess,
    dismissToast,
    triggerAppState: (next: string) => {
      for (const cb of [...appStateListeners]) cb(next);
    },
  };
});

vi.mock('react', () => harness.reactMock);
vi.mock('../node_modules/react', () => harness.reactMock);
vi.mock('../node_modules/react/index.js', () => harness.reactMock);
vi.mock('react/jsx-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-runtime.js', () => harness.jsxRuntimeMock);
vi.mock('react/jsx-dev-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-dev-runtime', () => harness.jsxRuntimeMock);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => harness.jsxRuntimeMock);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native/index.js', () => mocks.reactNative);
vi.mock('lucide-react-native', () => ({
  Globe: mocks.View,
  LogOut: mocks.View,
  User: mocks.View,
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      bg: '#0F172A',
      surface: '#1E293B',
      cardBg: '#1E293B',
      cardBorder: '#334155',
      inputBg: '#0F172A',
      inputBorder: '#334155',
      inputPlaceholder: '#64748B',
      textPrimary: '#F8FAFC',
      textSecondary: '#CBD5E1',
      textMuted: '#94A3B8',
      accent: '#6366F1',
      accentLight: 'rgba(99, 102, 241, 0.15)',
      onAccent: '#FFFFFF',
      danger: '#EF4444',
      success: '#22C55E',
    },
  }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showToast: mocks.showToast,
    showError: mocks.showError,
    showSuccess: mocks.showSuccess,
    dismissToast: mocks.dismissToast,
  }),
}));
vi.mock('../mobile/src/services/displayNameSuggestion', () => ({
  suggestionMessage: (name: string) => `Use ${name}?`,
  maybePromptDisplayNameSuggestion: vi.fn(),
  resetDisplayNameSuggestion: mocks.resetDisplayNameSuggestion,
}));
vi.mock('../mobile/src/hooks/settings/useAccountSettings', () => ({
  useAccountSettings: () => ({
    user: { userId: 'user-1', email: 'user1@example.com' },
    accounts: [
      { userId: 'user-1', email: 'user1@example.com', displayName: 'Alice' },
      { userId: 'user-2', email: 'user2@example.com', displayName: 'Bob' },
    ],
    displayName: 'Alice',
    handleChangeDisplayName: mocks.handleChangeDisplayName,
    avatarUrl: null,
    failedAvatarUrl: null,
    setFailedAvatarUrl: vi.fn(),
    accountInitials: 'AL',
    suggestedName: null,
    suggestionBusy: false,
    handleSuggestion: vi.fn(),
    homeTimeZone: 'UTC',
    deviceTimeZone: 'UTC',
    homeTimeZoneBusy: false,
    handleUseDeviceTimeZone: vi.fn(),
    switchingUserId: null,
    handleSwitchAccount: mocks.handleSwitchAccount,
    handleAddAccountPress: vi.fn(),
    handleAddTestAccountPress: vi.fn(),
    confirmLogout: vi.fn(),
    confirmLogoutAll: vi.fn(),
  }),
}));
vi.mock('expo-secure-store', () => mocks.secureStoreMod);
vi.mock('../node_modules/expo-secure-store', () => mocks.secureStoreMod);
vi.mock('../node_modules/expo-secure-store/build/SecureStore.js', () => mocks.secureStoreMod);
vi.mock('expo-web-browser', () => ({
  maybeCompleteAuthSession: vi.fn(),
  openAuthSessionAsync: vi.fn(),
}));
vi.mock('../node_modules/expo-web-browser', () => ({
  maybeCompleteAuthSession: vi.fn(),
  openAuthSessionAsync: vi.fn(),
}));
vi.mock('expo-auth-session', () => ({
  useAuthRequest: () => [{ codeVerifier: 'pkce-verifier-1' }, null, mocks.promptAuthAsync],
}));
vi.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  hasHardwareAsync: vi.fn(async () => false),
  isEnrolledAsync: vi.fn(async () => false),
  getEnrolledLevelAsync: vi.fn(async () => 0),
  authenticateAsync: vi.fn(async () => ({ success: false })),
}));
vi.mock('../node_modules/expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  hasHardwareAsync: vi.fn(async () => false),
  isEnrolledAsync: vi.fn(async () => false),
  getEnrolledLevelAsync: vi.fn(async () => 0),
  authenticateAsync: vi.fn(async () => ({ success: false })),
}));
vi.mock('../node_modules/expo-local-authentication/build/LocalAuthentication.js', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  hasHardwareAsync: vi.fn(async () => false),
  isEnrolledAsync: vi.fn(async () => false),
  getEnrolledLevelAsync: vi.fn(async () => 0),
  authenticateAsync: vi.fn(async () => ({ success: false })),
}));
vi.mock('../node_modules/expo-auth-session', () => ({
  useAuthRequest: () => [{ codeVerifier: 'pkce-verifier-1' }, null, mocks.promptAuthAsync],
}));
vi.mock('expo-updates', () => ({
  runtimeVersion: '1.0.0',
  channel: 'preview',
  updateId: 'upd-1',
  isEmergencyLaunch: false,
}));
vi.mock('expo-application', () => ({
  nativeApplicationVersion: '5.0.0',
  nativeBuildVersion: '42',
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { version: '5.0.0' } },
}));
vi.mock('../mobile/src/api/devTestAuth', () => ({
  DEV_TEST_AUTH_ENABLED: false,
  getRuntimeDevTestAuthConfig: () => ({ enabled: false, apiBaseUrl: 'https://api.example' }),
}));
vi.mock('../mobile/src/services/timeZoneSync', () => ({
  checkHomeTimeZone: vi.fn(async () => {}),
  resetTimeZoneSync: mocks.resetTimeZoneSync,
}));
vi.mock('../mobile/src/services/snoozePreferences', () => ({
  setSnoozeMinutesLocal: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/signOutCleanup', () => ({
  clearSignedOutDeviceData: mocks.clearSignedOutDeviceData,
}));
vi.mock('../mobile/src/services/widgetPreferences', () => ({
  clearWidgetPreferences: mocks.clearWidgetPreferences,
  getPinnedWidgetConfigState: vi.fn(async () => ({ status: 'missing' })),
  getWidgetSelectionsState: vi.fn(async () => ({ status: 'ok', selections: {} })),
}));
const sentryMocks = vi.hoisted(() => ({
  setUser: vi.fn(),
}));

vi.mock('@sentry/react-native', () => ({
  setUser: sentryMocks.setUser,
}));
vi.mock('../mobile/node_modules/@sentry/react-native', () => ({
  setUser: sentryMocks.setUser,
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  resetWidgetsLoggedOut: mocks.resetWidgetsLoggedOut,
  syncAllWidgets: mocks.syncAllWidgets,
}));

import {
  MOBILE_ACCESS_TOKEN_KEY,
  MOBILE_ACCOUNTS_STORE_KEY,
  MOBILE_REFRESH_TOKEN_KEY,
  createSessionRefreshController,
  formatShortAccountId,
  parseMobileAccountStore,
  serializeMobileAccountStore,
  tryDecodeMobileJwtUser,
} from '../shared/mobile-session';
import { apiClient, sessionRefresh, syncActiveAccountTokenPatch } from '../mobile/src/api/client';
import { AuthProvider, useAuth } from '../mobile/src/context/AuthContext';
import { AccountSettingsSection } from '../mobile/src/components/settings/AccountSettingsSection';

function makeJwt(sub: string, email: string) {
  const header = btoa(JSON.stringify({ alg: 'none', typ: 'JWT' }));
  const payload = btoa(JSON.stringify({ sub, email }));
  return `${header}.${payload}.sig`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function flushAsync(turns = 10) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe('mobile atomic account switch & stale refresh protection (#341)', () => {
  const originalAdapter = apiClient.defaults.adapter;

  beforeEach(() => {
    harness.resetTree();
    mocks.secureStoreMap.clear();
    mocks.appStateListeners.length = 0;
    vi.clearAllMocks();

    apiClient.defaults.adapter = async (config) => {
      const authHeader = String(config.headers?.Authorization ?? '');
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
      const decoded = token ? tryDecodeMobileJwtUser(token) : null;
      if (config.url === '/api/v1/settings') {
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data: {
            settings: {
              userId: decoded?.userId ?? 'user-a',
              email: decoded?.email ?? 'a@example.com',
            },
          },
        };
      }
      if (config.url === '/api/v1/sessions') {
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data: { ok: true, sessionId: `sess-${decoded?.userId ?? 'a'}` },
        };
      }
      return { status: 200, statusText: 'OK', headers: {}, config, data: {} };
    };
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    vi.restoreAllMocks();
  });

  function mountAuth(): () => ReturnType<typeof useAuth> {
    let latestAuth!: ReturnType<typeof useAuth>;
    const Probe = () => {
      latestAuth = useAuth();
      return null;
    };
    harness.mount(() =>
      harness.reactMock.createElement(
        AuthProvider,
        null,
        harness.reactMock.createElement(Probe, null),
      ),
    );
    return () => latestAuth;
  }

  function seedTwoAccounts(activeUserId: 'user-a' | 'user-b' = 'user-a') {
    const tokA = makeJwt('user-a', 'a@example.com');
    const tokB = makeJwt('user-b', 'b@example.com');
    const activeTok = activeUserId === 'user-a' ? tokA : tokB;
    const activeRefresh = activeUserId === 'user-a' ? 'rt-a' : 'rt-b';

    mocks.secureStoreMap.set(MOBILE_ACCESS_TOKEN_KEY, activeTok);
    mocks.secureStoreMap.set(MOBILE_REFRESH_TOKEN_KEY, activeRefresh);
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId,
        accounts: [
          {
            userId: 'user-a',
            email: 'a@example.com',
            accessToken: tokA,
            refreshToken: 'rt-a',
            updatedAt: 2000,
          },
          {
            userId: 'user-b',
            email: 'b@example.com',
            accessToken: tokB,
            refreshToken: 'rt-b',
            updatedAt: 1000,
          },
        ],
      }),
    );

    return { tokA, tokB };
  }

  it('keeps the current account and returns a typed error when target account refresh fails', async () => {
    const { tokA, tokB } = seedTwoAccounts('user-a');
    const tokAFresh = `${makeJwt('user-a', 'a@example.com')}-fresh`;

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = typeof init?.body === 'string' ? init.body : '';
        if (body.includes('refresh_token=rt-a')) {
          return jsonResponse({ access_token: tokAFresh, refresh_token: 'rt-a-2' });
        }
        if (body.includes('refresh_token=rt-b')) {
          return jsonResponse({ error: 'invalid_grant' }, 400);
        }
        return jsonResponse({ error: 'unexpected' }, 500);
      });

    const getAuth = mountAuth();
    await flushAsync();
    expect(getAuth().user?.userId).toBe('user-a');
    expect(getAuth().token).toBe(tokAFresh);

    const switchResult = await getAuth().switchAccount('user-b');
    expect(switchResult.ok).toBe(false);
    if (switchResult.ok) throw new Error('expected failed switchAccount result');
    expect(switchResult.error).toBe('session_expired');
    expect(switchResult.reason).toBe('invalid_grant');
    expect(switchResult.message).toContain('expired');

    // Current account A and its fresh tokens remain untouched.
    expect(getAuth().user?.userId).toBe('user-a');
    expect(getAuth().token).toBe(tokAFresh);
    expect(mocks.secureStoreMap.get(MOBILE_ACCESS_TOKEN_KEY)).toBe(tokAFresh);
    expect(mocks.secureStoreMap.get(MOBILE_REFRESH_TOKEN_KEY)).toBe('rt-a-2');
    const storeAfter = parseMobileAccountStore(mocks.secureStoreMap.get(MOBILE_ACCOUNTS_STORE_KEY));
    expect(storeAfter.activeUserId).toBe('user-a');
    expect(storeAfter.accounts.find((a) => a.userId === 'user-b')?.accessToken).toBe(tokB);
    expect(mocks.clearWidgetPreferences).not.toHaveBeenCalled();

    // Also verify network failure returns typed "network" error and preserves Account A.
    fetchSpy.mockRejectedValueOnce(new TypeError('Network request failed'));
    const networkResult = await getAuth().switchAccount('user-b');
    expect(networkResult.ok).toBe(false);
    if (networkResult.ok) throw new Error('expected network failure result');
    expect(networkResult.error).toBe('network');
    expect(getAuth().user?.userId).toBe('user-a');
    expect(tokA).not.toBe(tokB);
  });

  it('drops a late old-account refresh and stale token patches after switching accounts', async () => {
    seedTwoAccounts('user-a');
    const tokAFresh = `${makeJwt('user-a', 'a@example.com')}-initial`;
    const tokALate = `${makeJwt('user-a', 'a@example.com')}-late`;
    const tokBFresh = `${makeJwt('user-b', 'b@example.com')}-fresh`;

    let resolveLateRefreshA!: (res: Response) => void;
    let markLateRefreshAStarted!: () => void;
    const lateRefreshAStarted = new Promise<void>((resolve) => {
      markLateRefreshAStarted = resolve;
    });
    let rtACalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = typeof init?.body === 'string' ? init.body : '';
        if (body.includes('refresh_token=rt-a')) {
          rtACalls += 1;
          if (rtACalls === 1) {
            return jsonResponse({ access_token: tokAFresh, refresh_token: 'rt-a' });
          }
          return new Promise<Response>((resolve) => {
            resolveLateRefreshA = resolve;
            markLateRefreshAStarted();
          });
        }
        if (body.includes('refresh_token=rt-b')) {
          return jsonResponse({ access_token: tokBFresh, refresh_token: 'rt-b-fresh' });
        }
        return jsonResponse({ error: 'unexpected' }, 500);
      },
    );

    const getAuth = mountAuth();
    await flushAsync();
    expect(getAuth().user?.userId).toBe('user-a');

    // Start an active-account foreground refresh for Account A (will hang in flight).
    mocks.triggerAppState('background');
    mocks.triggerAppState('active');
    await lateRefreshAStarted;

    // Switch to Account B while Account A's refresh is still in flight.
    const switchResult = await getAuth().switchAccount('user-b');
    expect(switchResult.ok).toBe(true);
    await flushAsync();
    expect(getAuth().user?.userId).toBe('user-b');
    expect(getAuth().token).toBe(tokBFresh);

    // Now Account A's old refresh resolves late + a stale token patch arrives for Account A.
    resolveLateRefreshA(jsonResponse({ access_token: tokALate, refresh_token: 'rt-a-late' }));
    const patchApplied = await syncActiveAccountTokenPatch({ accessToken: tokALate }, 'user-a');
    expect(patchApplied).toBe(false);
    await flushAsync();

    // Account B MUST remain active with its own tokens intact, while A's rotated token is saved on A's record.
    expect(getAuth().user?.userId).toBe('user-b');
    expect(getAuth().token).toBe(tokBFresh);
    expect(mocks.secureStoreMap.get(MOBILE_ACCESS_TOKEN_KEY)).toBe(tokBFresh);
    expect(mocks.secureStoreMap.get(MOBILE_REFRESH_TOKEN_KEY)).toBe('rt-b-fresh');
    const storeAfter = parseMobileAccountStore(mocks.secureStoreMap.get(MOBILE_ACCOUNTS_STORE_KEY));
    expect(storeAfter.activeUserId).toBe('user-b');
    expect(storeAfter.accounts.find((a) => a.userId === 'user-b')?.accessToken).toBe(tokBFresh);
    expect(storeAfter.accounts.find((a) => a.userId === 'user-a')?.refreshToken).toBe('rt-a-late');
  });

  it('drops a 401 retry when the active account changed while the request was in flight', async () => {
    seedTwoAccounts('user-a');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    let retried = false;
    let release401!: () => void;

    apiClient.defaults.adapter = async (config) => {
      if (config.url === '/api/v1/todos') {
        const authHeader = String(config.headers?.Authorization ?? '');
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
        const decoded = token ? tryDecodeMobileJwtUser(token) : null;
        if (decoded?.userId === 'user-a') {
          // Wait until we've switched to user-b before returning 401.
          await new Promise<void>((resolve) => {
            release401 = resolve;
          });
          return {
            status: 401,
            statusText: 'Unauthorized',
            headers: {},
            config,
            data: { error: 'Unauthorized' },
          };
        }
        retried = true;
      }
      return { status: 200, statusText: 'OK', headers: {}, config, data: {} };
    };

    const reqRejected = apiClient
      .get('/api/v1/todos', {
        transformResponse: [
          function (this: any, data: unknown, _headers: unknown, status?: number) {
            if (status === 401) {
              throw {
                isAxiosError: true,
                config: this,
                response: { status: 401, data, headers: {} },
              };
            }
            return data;
          },
        ],
      })
      .then(
        () => false,
        () => true,
      );
    await flushAsync(3);

    // Switch active account to user-b before the 401 arrives.
    const tokB = makeJwt('user-b', 'b@example.com');
    mocks.secureStoreMap.set(MOBILE_ACCESS_TOKEN_KEY, tokB);
    mocks.secureStoreMap.set(MOBILE_REFRESH_TOKEN_KEY, 'rt-b');
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: 'user-b',
        accounts: [
          {
            userId: 'user-b',
            email: 'b@example.com',
            accessToken: tokB,
            refreshToken: 'rt-b',
            updatedAt: 3000,
          },
          {
            userId: 'user-a',
            email: 'a@example.com',
            accessToken: makeJwt('user-a', 'a@example.com'),
            refreshToken: 'rt-a',
            updatedAt: 2000,
          },
        ],
      }),
    );

    release401();
    expect(await reqRejected).toBe(true);
    expect(retried).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('deduplicates clearLocalSessionState so one refresh failure cannot run cleanup twice', async () => {
    seedTwoAccounts('user-a');
    const tokAFresh = `${makeJwt('user-a', 'a@example.com')}-initial`;
    let rtACalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = typeof init?.body === 'string' ? init.body : '';
        if (body.includes('refresh_token=rt-a')) {
          rtACalls += 1;
          if (rtACalls === 1) {
            return jsonResponse({ access_token: tokAFresh, refresh_token: 'rt-a' });
          }
          return jsonResponse({ error: 'invalid_grant' }, 400);
        }
        return jsonResponse({
          access_token: makeJwt('user-b', 'b@example.com'),
          refresh_token: 'rt-b',
        });
      },
    );

    const getAuth = mountAuth();
    await flushAsync();
    expect(getAuth().user?.userId).toBe('user-a');

    apiClient.defaults.adapter = async (config) => {
      if (config.url === '/api/v1/todos') {
        return {
          status: 401,
          statusText: 'Unauthorized',
          headers: {},
          config,
          data: { error: 'Unauthorized' },
        };
      }
      return { status: 200, statusText: 'OK', headers: {}, config, data: {} };
    };

    const rejectOn401 = [
      function (this: any, data: unknown, _headers: unknown, status?: number) {
        if (status === 401) {
          throw {
            isAxiosError: true,
            config: this,
            response: { status: 401, data, headers: {} },
          };
        }
        return data;
      },
    ];

    // Simulate two concurrent paths hitting permanent refresh failure for Account A
    // (foreground silentRefresh + Axios 401 interceptor).
    const refreshSpy = vi.spyOn(sessionRefresh, 'refresh');
    const req1 = apiClient.get('/api/v1/todos', { transformResponse: rejectOn401 }).catch(() => {});
    const req2 = apiClient.get('/api/v1/todos', { transformResponse: rejectOn401 }).catch(() => {});
    mocks.triggerAppState('background');
    mocks.triggerAppState('active');
    await Promise.all([req1, req2]);
    await flushAsync();
    expect(refreshSpy).toHaveBeenCalled();
    refreshSpy.mockRestore();

    // Cleanup must have removed Account A ONCE and auto-switched cleanly to Account B
    // (NOT run a second cleanup that wipes Account B).
    expect(mocks.clearSignedOutDeviceData).toHaveBeenCalledTimes(1);
    expect(mocks.showToast).toHaveBeenCalledTimes(1);
    expect(mocks.showToast).toHaveBeenCalledWith(
      'Session expired for a@example.com. Please sign in again.',
      'error',
    );
    const storeAfter = parseMobileAccountStore(mocks.secureStoreMap.get(MOBILE_ACCOUNTS_STORE_KEY));
    expect(storeAfter.activeUserId).toBe('user-b');
    expect(storeAfter.accounts.map((a) => a.userId)).toEqual(['user-b']);
    expect(getAuth().user?.userId).toBe('user-b');
  });

  it('shows a session-expired toast on cleared and select_account outcomes, but never on logout or skipped (#457)', async () => {
    // 1) Single-account store -> "cleared" outcome shows toast with email
    const tokSingle = makeJwt('user-a', 'a@example.com');
    mocks.secureStoreMap.set(MOBILE_ACCESS_TOKEN_KEY, tokSingle);
    mocks.secureStoreMap.set(MOBILE_REFRESH_TOKEN_KEY, 'rt-a');
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: 'user-a',
        accounts: [
          {
            userId: 'user-a',
            email: 'a@example.com',
            accessToken: tokSingle,
            refreshToken: 'rt-a',
            updatedAt: 1000,
          },
        ],
      }),
    );

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ error: 'invalid_grant' }, 400));

    const getAuthCleared = mountAuth();
    await flushAsync();
    expect(getAuthCleared().user).toBeNull();
    expect(mocks.showToast).toHaveBeenCalledTimes(1);
    expect(mocks.showToast).toHaveBeenCalledWith(
      'Session expired for a@example.com. Please sign in again.',
      'error',
    );

    // 2) 3-account store -> permanent refresh failure removes active account ("select_account") and shows toast
    harness.resetTree();
    mocks.secureStoreMap.clear();
    vi.clearAllMocks();

    const tokA = makeJwt('user-a', 'a@example.com');
    const tokB = makeJwt('user-b', 'b@example.com');
    const tokC = makeJwt('user-c', 'c@example.com');
    mocks.secureStoreMap.set(MOBILE_ACCESS_TOKEN_KEY, tokA);
    mocks.secureStoreMap.set(MOBILE_REFRESH_TOKEN_KEY, 'rt-a');
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: 'user-a',
        accounts: [
          {
            userId: 'user-a',
            email: 'a@example.com',
            accessToken: tokA,
            refreshToken: 'rt-a',
            updatedAt: 3000,
          },
          {
            userId: 'user-b',
            email: 'b@example.com',
            accessToken: tokB,
            refreshToken: 'rt-b',
            updatedAt: 2000,
          },
          {
            userId: 'user-c',
            email: 'c@example.com',
            accessToken: tokC,
            refreshToken: 'rt-c',
            updatedAt: 1000,
          },
        ],
      }),
    );

    let rtACalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('refresh_token=rt-a')) {
        rtACalls += 1;
        if (rtACalls === 1) {
          return jsonResponse({ access_token: `${tokA}-fresh`, refresh_token: 'rt-a' });
        }
        return jsonResponse({ error: 'invalid_grant' }, 400);
      }
      return jsonResponse({ error: 'unexpected' }, 500);
    });

    const getAuthSelect = mountAuth();
    await flushAsync();
    expect(getAuthSelect().user?.userId).toBe('user-a');
    expect(mocks.showToast).not.toHaveBeenCalled();

    // Trigger foreground refresh failure on user-a -> select_account
    mocks.triggerAppState('background');
    mocks.triggerAppState('active');
    await flushAsync();

    expect(getAuthSelect().user).toBeNull();
    expect(getAuthSelect().accounts.map((a) => a.userId)).toEqual(['user-b', 'user-c']);
    expect(mocks.showToast).toHaveBeenCalledTimes(1);
    expect(mocks.showToast).toHaveBeenCalledWith(
      'Session expired for a@example.com. Please sign in again.',
      'error',
    );

    // 3) Repeated foreground refresh when no account is active ("skipped") does NOT re-toast
    mocks.showToast.mockClear();
    mocks.triggerAppState('background');
    mocks.triggerAppState('active');
    await flushAsync();
    expect(mocks.showToast).not.toHaveBeenCalled();

    // 4) Explicit user-initiated logout() and logoutAll() do NOT show the session-expired toast
    harness.resetTree();
    mocks.secureStoreMap.clear();
    vi.clearAllMocks();
    seedTwoAccounts('user-a');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ access_token: makeJwt('user-a', 'a@example.com'), refresh_token: 'rt-a' }),
    );
    const getAuthLogout = mountAuth();
    await flushAsync();
    await getAuthLogout().logout();
    await flushAsync();
    expect(mocks.showToast).not.toHaveBeenCalled();

    await getAuthLogout().logoutAll();
    await flushAsync();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('drops stale controller refresh and avoids cross-account inflight coalescing', async () => {
    let activeId: string | null = 'user-a';
    const committed: string[] = [];
    let releaseA!: (r: Response) => void;
    let markAStarted!: () => void;
    const aStarted = new Promise<void>((resolve) => {
      markAStarted = resolve;
    });

    const controller = createSessionRefreshController({
      store: {
        getAccessToken: async () => `tok-${activeId}`,
        getRefreshToken: async () => (activeId === 'user-a' ? 'rt-a' : 'rt-b'),
        setAccessToken: async () => {},
        setRefreshToken: async () => {},
        clearSessionTokens: async () => {},
      },
      tokenEndpoint: 'https://auth.example/token',
      clientId: 'synx',
      getAccountId: async () => activeId,
      commitTokens: async (tokens, _rotated, accountId) => {
        if (accountId !== activeId) return false;
        committed.push(`${accountId}:${tokens.accessToken}`);
        return true;
      },
      fetchImpl: async (_url, init) => {
        const body = typeof init?.body === 'string' ? init.body : '';
        if (body.includes('refresh_token=rt-a')) {
          return new Promise<Response>((resolve) => {
            releaseA = resolve;
            markAStarted();
          });
        }
        return jsonResponse({ access_token: 'b-fresh', refresh_token: 'rt-b-fresh' });
      },
    });

    const pA = controller.refresh('user-a');
    await aStarted;
    activeId = 'user-b';

    // Refresh for user-b must NOT coalesce onto user-a's inflight promise.
    const pB = controller.refresh('user-b');
    const resB = await pB;
    expect(resB).toEqual({
      ok: true,
      tokens: { accessToken: 'b-fresh', refreshToken: 'rt-b-fresh' },
      rotatedRefreshToken: true,
      accountId: 'user-b',
    });

    releaseA(jsonResponse({ access_token: 'a-stale', refresh_token: 'rt-a-stale' }));
    const resA = await pA;
    expect(resA).toEqual({
      ok: false,
      reason: 'stale_account',
      accountId: 'user-a',
    });
    expect(committed).toEqual(['user-b:b-fresh']);
  });

  it('syncs Android widgets with isAccountSwitch when exchangeCodeForToken adds a new account while another is active (#459)', async () => {
    const tokA = makeJwt('user-a', 'a@example.com');
    const tokB = makeJwt('user-b', 'b@example.com');
    mocks.secureStoreMap.set(MOBILE_ACCESS_TOKEN_KEY, tokA);
    mocks.secureStoreMap.set(MOBILE_REFRESH_TOKEN_KEY, 'rt-a');
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: 'user-a',
        accounts: [
          {
            userId: 'user-a',
            email: 'a@example.com',
            accessToken: tokA,
            refreshToken: 'rt-a',
            updatedAt: 1000,
          },
        ],
      }),
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('grant_type=refresh_token')) {
        return jsonResponse({ access_token: tokA, refresh_token: 'rt-a' });
      }
      if (body.includes('grant_type=authorization_code') && body.includes('code=code-user-b')) {
        return jsonResponse({ access_token: tokB, refresh_token: 'rt-b' });
      }
      return jsonResponse({ error: 'unexpected' }, 500);
    });

    const getAuth = mountAuth();
    await flushAsync();
    expect(getAuth().user?.userId).toBe('user-a');
    mocks.syncAllWidgets.mockClear();

    mocks.reactNative.Platform.OS = 'android';
    mocks.promptAuthAsync.mockResolvedValueOnce({
      type: 'success',
      params: { code: 'code-user-b' },
    });

    await getAuth().addAccount();
    await flushAsync();

    expect(getAuth().user?.userId).toBe('user-b');
    expect(getAuth().accounts.map((a) => a.userId)).toEqual(['user-b', 'user-a']);
    expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    expect(mocks.syncAllWidgets).toHaveBeenCalledWith(
      undefined,
      { isAccountSwitch: true },
      'user-b',
    );
  });

  it('formats short account ids and renders AccountSettingsSection display name & account switching controls', () => {
    expect(formatShortAccountId(null)).toBe('none');
    expect(formatShortAccountId('user-1')).toBe('user-1');
    expect(formatShortAccountId('user_mobile_e2e_2')).toBe('user_m...2e_2');

    expect(settingsScreenSource).toContain('keyboardShouldPersistTaps="handled"');
    expect(useAccountSettingsSource).toContain('await switchAccount(userId)');
    expect(useAccountSettingsSource).toContain('showError(result.message)');
    expect(authGatesSource).toContain('await onSwitchAccount(userId)');
    expect(authGatesSource).toContain('onError(result.message)');

    const tree = AccountSettingsSection({
      initialAccount: {
        displayName: 'Alice',
        homeTimeZone: 'UTC',
        avatarUrl: null,
        suggestedName: null,
      },
      accountLoaded: true,
      onSaveDisplayName: vi.fn(async () => true),
      triggerImpact: vi.fn(),
    });

    expect(collectText(tree)).toContain('user-1');
    const displayNameInput = findFirst(
      tree,
      (el) => el.type === mocks.TextInput && el.props.value === 'Alice',
    );
    expect(displayNameInput).not.toBeNull();
    expect(typeof displayNameInput!.props.onChangeText).toBe('function');
    if (typeof displayNameInput!.props.onChangeText === 'function') {
      Reflect.apply(displayNameInput!.props.onChangeText, undefined, ['Alice Updated']);
    }
    expect(mocks.handleChangeDisplayName).toHaveBeenCalledWith('Alice Updated');

    const activeRow = findFirst(
      tree,
      (el) =>
        el.type === mocks.TouchableOpacity && el.props.testID === 'settings-active-account-row',
    );
    expect(activeRow).not.toBeNull();
    expect(activeRow!.props.disabled).toBe(true);

    const switchRow = findFirst(
      tree,
      (el) =>
        el.type === mocks.TouchableOpacity && el.props.testID === 'settings-switch-account-user-2',
    );
    expect(switchRow).not.toBeNull();
    expect(typeof switchRow!.props.onPress).toBe('function');
    if (typeof switchRow!.props.onPress === 'function') {
      Reflect.apply(switchRow!.props.onPress, undefined, []);
    }
    expect(mocks.handleSwitchAccount).toHaveBeenCalledWith('user-2');
  });

  it('syncs opaque sYnID UUID to Sentry on restore, account switch, and sign-out (#629)', async () => {
    const uuidA = '550e8400-e29b-41d4-a716-446655440001';
    const uuidB = '550e8400-e29b-41d4-a716-446655440002';
    const tokA = makeJwt(uuidA, 'a@example.com');
    const tokB = makeJwt(uuidB, 'b@example.com');

    mocks.secureStoreMap.set(MOBILE_ACCESS_TOKEN_KEY, tokA);
    mocks.secureStoreMap.set(MOBILE_REFRESH_TOKEN_KEY, 'rt-a');
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: uuidA,
        accounts: [
          {
            userId: uuidA,
            email: 'a@example.com',
            accessToken: tokA,
            refreshToken: 'rt-a',
            sessionId: 'sess-a',
            updatedAt: 1000,
          },
          {
            userId: uuidB,
            email: 'b@example.com',
            accessToken: tokB,
            refreshToken: 'rt-b',
            sessionId: 'sess-b',
            updatedAt: 900,
          },
        ],
      }),
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('refresh_token=rt-b')) {
        return jsonResponse({ access_token: tokB, refresh_token: 'rt-b-fresh' });
      }
      return jsonResponse({ access_token: tokA, refresh_token: 'rt-a-fresh' });
    });

    const getAuth = mountAuth();
    await flushAsync();
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith({ id: uuidA });

    const switchRes = await getAuth().switchAccount(uuidB);
    expect(switchRes.ok).toBe(true);
    await flushAsync();
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith({ id: uuidB });

    await getAuth().logoutAll();
    await flushAsync();
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith(null);
  });
});

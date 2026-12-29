import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import appConfigRaw from '../mobile/app.json?raw';
import { type El, findFirst, flattenStyle } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  const insets = { left: 0, right: 0, bottom: 0, top: 0 };
  const platform = { OS: 'ios' as 'ios' | 'android' | 'web' };

  let hookStates: any[] = [];
  let hookIndex = 0;

  function isInitializer<T>(value: T | (() => T)): value is () => T {
    return typeof value === 'function';
  }
  function isUpdater<T>(value: T | ((prev: T) => T)): value is (prev: T) => T {
    return typeof value === 'function';
  }

  const resetHookState = () => {
    hookStates = [];
    hookIndex = 0;
  };

  const beginRender = () => {
    hookIndex = 0;
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const createContext = <T>(defaultValue: T) => {
    const ctx = {
      currentValue: defaultValue,
      Provider: (props: { value: T; children?: unknown }) => {
        ctx.currentValue = props.value;
        return jsx('ContextProvider', { value: props.value, children: props.children });
      },
    };
    return ctx;
  };

  const react = {
    default: {},
    ...jsxRuntime,
    createContext,
    useContext: <T>(ctx: { currentValue: T }) => ctx.currentValue,
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = isInitializer(initial) ? initial() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] = isUpdater(next) ? next(hookStates[idx]) : next;
      };
      const val: T = hookStates[idx];
      return [val, setState] as const;
    },
    useRef: <T>(initial: T) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      const ref: { current: T } = hookStates[idx];
      return ref;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useMemo: <T>(factory: () => T) => factory(),
    useEffect: () => {},
  };

  function flattenMockStyle(style: unknown): Record<string, unknown> {
    if (!style) return {};
    if (Array.isArray(style)) {
      const merged: Record<string, unknown> = {};
      for (const entry of style) Object.assign(merged, flattenMockStyle(entry));
      return merged;
    }
    if (typeof style === 'object') {
      const merged: Record<string, unknown> = {};
      Object.assign(merged, style);
      return merged;
    }
    return {};
  }

  const View = function View() {
    return null;
  };
  const AnimatedView = function AnimatedView() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const BlurView = function BlurView() {
    return null;
  };
  const IconMock = function IconMock() {
    return null;
  };

  class AnimatedValue {
    value: number;
    constructor(val: number) {
      this.value = val;
    }
    setValue(val: number) {
      this.value = val;
    }
  }

  const reactNative = {
    View,
    Text,
    TouchableOpacity,
    Platform: platform,
    Animated: {
      Value: AnimatedValue,
      View: AnimatedView,
      timing: () => ({
        start: (cb?: () => void) => cb?.(),
      }),
    },
    StyleSheet: {
      create: <T>(styles: T) => styles,
      flatten: flattenMockStyle,
      hairlineWidth: 0.5,
    },
  };

  const safeAreaContext = {
    useSafeAreaInsets: () => insets,
  };

  const expoBlur = { BlurView };
  const expoHaptics = {
    ImpactFeedbackStyle: { Light: 'light' },
    impactAsync: vi.fn().mockResolvedValue(undefined),
  };
  const lucideIcons = {
    CheckSquare: IconMock,
    Calendar: IconMock,
    FolderKanban: IconMock,
    Settings: IconMock,
  };

  const theme = {
    bg: '#0F172A',
    surface: '#1E293B',
    cardBg: '#1E293B',
    cardActiveBg: '#1E2540',
    cardBorder: 'rgba(255, 255, 255, 0.08)',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    accent: '#6366F1',
    accentLight: 'rgba(99, 102, 241, 0.15)',
    onAccent: '#FFFFFF',
    tabBarBg: 'rgba(30, 41, 59, 0.9)',
    tabBarBorder: 'rgba(255, 255, 255, 0.1)',
    inputBg: '#0F172A',
    inputBorder: '#334155',
    inputPlaceholder: '#64748B',
    danger: '#EF4444',
    success: '#22C55E',
    shadowColor: '#000000',
    badgeSuccessBg: '#064E3B',
    badgeSuccessFg: '#6EE7B7',
    badgeSuccessBorder: '#047857',
  };

  return {
    insets,
    platform,
    resetHookState,
    beginRender,
    flattenStyle: flattenMockStyle,
    jsxRuntime,
    react,
    reactNative,
    safeAreaContext,
    expoBlur,
    expoHaptics,
    lucideIcons,
    theme,
    View,
    AnimatedView,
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
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native/index.js', () => mocks.reactNative);
vi.mock('react-native-safe-area-context', () => mocks.safeAreaContext);
vi.mock('../node_modules/react-native-safe-area-context', () => mocks.safeAreaContext);
vi.mock('expo-blur', () => mocks.expoBlur);
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Svg: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Ellipse: 'Ellipse',
  Rect: 'Rect',
}));
vi.mock('expo-haptics', () => mocks.expoHaptics);
vi.mock('lucide-react-native', () => mocks.lucideIcons);
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: mocks.theme,
    resolvedMode: 'dark',
    hapticsEnabled: false,
  }),
}));
vi.mock('../mobile/src/components/ThemeContext', () => ({
  useTheme: () => ({
    theme: mocks.theme,
    resolvedMode: 'dark',
    hapticsEnabled: false,
  }),
}));

import { configureAppOrientation } from '../mobile/src/services/screenOrientation';
import { ToastProvider } from '../mobile/src/context/ToastContext';
import { FloatingTabBar } from '../mobile/src/components/FloatingTabBar';

const DeviceType = {
  UNKNOWN: 0,
  PHONE: 1,
  TABLET: 2,
  DESKTOP: 3,
  TV: 4,
};

const OrientationLock = {
  PORTRAIT_UP: 3,
};

describe('configureAppOrientation', () => {
  beforeEach(() => {
    mocks.platform.OS = 'ios';
    vi.clearAllMocks();
  });

  it('locks phones to PORTRAIT_UP', async () => {
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    await configureAppOrientation({
      platformOS: 'ios',
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.PHONE),
      lockAsync,
      unlockAsync,
    });

    expect(lockAsync).toHaveBeenCalledTimes(1);
    expect(lockAsync).toHaveBeenCalledWith(OrientationLock.PORTRAIT_UP);
    expect(unlockAsync).not.toHaveBeenCalled();
  });

  it('unlocks orientation on tablets', async () => {
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    await configureAppOrientation({
      platformOS: 'android',
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.TABLET),
      lockAsync,
      unlockAsync,
    });

    expect(unlockAsync).toHaveBeenCalledTimes(1);
    expect(lockAsync).not.toHaveBeenCalled();
  });

  it('unlocks orientation on desktop and TV devices', async () => {
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    await configureAppOrientation({
      platformOS: 'android',
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.DESKTOP),
      lockAsync,
      unlockAsync,
    });

    await configureAppOrientation({
      platformOS: 'android',
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.TV),
      lockAsync,
      unlockAsync,
    });

    expect(unlockAsync).toHaveBeenCalledTimes(2);
    expect(lockAsync).not.toHaveBeenCalled();
  });

  it('no-ops on UNKNOWN device type', async () => {
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    await configureAppOrientation({
      platformOS: 'ios',
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.UNKNOWN),
      lockAsync,
      unlockAsync,
    });

    expect(lockAsync).not.toHaveBeenCalled();
    expect(unlockAsync).not.toHaveBeenCalled();
  });

  it('no-ops on web platform', async () => {
    mocks.platform.OS = 'web';
    const getDeviceTypeAsync = vi.fn().mockResolvedValue(DeviceType.PHONE);
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    await configureAppOrientation({
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync,
      lockAsync,
      unlockAsync,
    });

    expect(getDeviceTypeAsync).not.toHaveBeenCalled();
    expect(lockAsync).not.toHaveBeenCalled();
    expect(unlockAsync).not.toHaveBeenCalled();
  });

  it('resolves cleanly without throwing when native modules are unavailable or reject', async () => {
    await expect(
      configureAppOrientation({
        platformOS: 'ios',
        DeviceType,
        OrientationLock,
        getDeviceTypeAsync: vi.fn().mockRejectedValue(new Error('Native module missing')),
        lockAsync: vi.fn(),
        unlockAsync: vi.fn(),
      }),
    ).resolves.toBeUndefined();

    await expect(
      configureAppOrientation({
        platformOS: 'android',
        DeviceType,
        OrientationLock,
        getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.PHONE),
        lockAsync: vi.fn().mockRejectedValue(new Error('Orientation lock failed')),
        unlockAsync: vi.fn(),
      }),
    ).resolves.toBeUndefined();

    await expect(configureAppOrientation()).resolves.toBeUndefined();
  });
});

describe('ToastContext and tablet layout regressions', () => {
  beforeEach(() => {
    mocks.resetHookState();
    mocks.insets.left = 44;
    mocks.insets.right = 44;
    mocks.insets.bottom = 20;
    mocks.insets.top = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function asEl(node: unknown): El {
    const el = findFirst(node, () => true);
    if (!el) throw new Error('expected element');
    return el;
  }

  function getToastApi(el: El): {
    showToast: (msg: string, type?: string, opts?: Record<string, unknown>) => void;
  } {
    const value = el.props.value;
    if (
      value === null ||
      typeof value !== 'object' ||
      !('showToast' in value) ||
      typeof value.showToast !== 'function'
    ) {
      throw new Error('expected toast context value');
    }
    const showToastFn = value.showToast;
    return {
      showToast: (msg, type, opts) => {
        Reflect.apply(showToastFn, value, [msg, type, opts]);
      },
    };
  }

  it("renders standard toast in centered full-width container with landscape safe-area insets and pointerEvents='none'", () => {
    vi.useFakeTimers();

    mocks.beginRender();
    const initialTree = asEl(ToastProvider({ children: null }));
    const toastApi = getToastApi(initialTree);

    toastApi.showToast('Saved changes', 'success');

    mocks.beginRender();
    const renderedTree = asEl(ToastProvider({ children: null }));

    const outerContainer = findFirst(renderedTree, (el) => el.type === mocks.View);
    expect(outerContainer).not.toBeNull();
    expect(outerContainer!.props.pointerEvents).toBe('none');

    const outerStyle = flattenStyle(outerContainer!.props.style);
    expect(outerStyle.position).toBe('absolute');
    expect(outerStyle.left).toBe(0);
    expect(outerStyle.right).toBe(0);
    expect(outerStyle.alignItems).toBe('center');
    expect(outerStyle.paddingLeft).toBe(44);
    expect(outerStyle.paddingRight).toBe(44);
    expect(outerStyle.bottom).toBe(92);

    const innerToast = findFirst(outerContainer, (el) => el.type === mocks.AnimatedView);
    expect(innerToast).not.toBeNull();
    expect(innerToast!.props.pointerEvents).toBe('none');

    const innerStyle = flattenStyle(innerToast!.props.style);
    expect(innerStyle.width).toBe('100%');
    expect(innerStyle.maxWidth).toBe(520);
    expect(innerStyle.position).toBeUndefined();
    expect(innerStyle.left).toBeUndefined();
    expect(innerStyle.right).toBeUndefined();
  });

  it("renders action toast with pointerEvents='box-none' on outer container and 'auto' on inner Animated.View", () => {
    vi.useFakeTimers();

    mocks.beginRender();
    const initialTree = asEl(ToastProvider({ children: null }));
    const toastApi = getToastApi(initialTree);

    toastApi.showToast('Task deleted', 'info', {
      actions: [{ label: 'Undo', onPress: vi.fn() }],
    });

    mocks.beginRender();
    const renderedTree = asEl(ToastProvider({ children: null }));

    const outerContainer = findFirst(renderedTree, (el) => el.type === mocks.View);
    expect(outerContainer).not.toBeNull();
    expect(outerContainer!.props.pointerEvents).toBe('box-none');

    const outerStyle = flattenStyle(outerContainer!.props.style);
    expect(outerStyle.position).toBe('absolute');
    expect(outerStyle.left).toBe(0);
    expect(outerStyle.right).toBe(0);
    expect(outerStyle.alignItems).toBe('center');
    expect(outerStyle.paddingLeft).toBe(44);
    expect(outerStyle.paddingRight).toBe(44);

    const innerToast = findFirst(outerContainer, (el) => el.type === mocks.AnimatedView);
    expect(innerToast).not.toBeNull();
    expect(innerToast!.props.pointerEvents).toBe('auto');

    const innerStyle = flattenStyle(innerToast!.props.style);
    expect(innerStyle.width).toBe('100%');
    expect(innerStyle.maxWidth).toBe(520);
    expect(innerStyle.position).toBeUndefined();
    expect(innerStyle.left).toBeUndefined();
    expect(innerStyle.right).toBeUndefined();
  });

  it('respects landscape horizontal and bottom safe-area insets in FloatingTabBar', () => {
    mocks.beginRender();
    const tree = asEl(
      FloatingTabBar({
        activeTab: 'tasks',
        onTabChange: vi.fn(),
      }),
    );

    expect(tree.type).toBe(mocks.View);
    const outerStyle = flattenStyle(tree.props.style);
    expect(outerStyle.paddingLeft).toBe(44);
    expect(outerStyle.paddingRight).toBe(44);
    expect(outerStyle.paddingBottom).toBe(20);
  });

  it('sets expo orientation to default in app.json', () => {
    const appConfig = JSON.parse(appConfigRaw);
    expect(appConfig.expo.orientation).toBe('default');
  });
});

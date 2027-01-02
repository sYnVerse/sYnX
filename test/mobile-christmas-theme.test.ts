import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, findFirst } from './helpers/jsxTree';
import { contrastRatio, resolveThemeMode } from '../shared/mobile-ux';
import { christmasAccents, christmasTheme } from '../mobile/src/theme/theme';
import bottomTabNavigatorRaw from '../mobile/src/navigation/BottomTabNavigator.tsx?raw';
import mobilePkgJson from '../mobile/package.json';

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    writable: true,
    configurable: true,
  });

  type EffectEntry = { fn: () => void | (() => void); cleanup?: void | (() => void) };
  const effects: EffectEntry[] = [];
  let hookStates: any[] = [];
  let hookIndex = 0;

  const resetHooks = () => {
    effects.length = 0;
    hookStates = [];
    hookIndex = 0;
  };
  const beginRender = () => {
    hookIndex = 0;
  };

  const themeState = {
    theme: null as unknown,
    themeMode: 'system' as 'dark' | 'light' | 'system' | 'christmas',
    resolvedMode: 'dark' as 'dark' | 'light',
    setThemeMode: vi.fn(),
    hapticsEnabled: true,
    setHapticsEnabled: vi.fn(),
    isChristmasTheme: false,
    festiveAnimationsEnabled: true,
    setFestiveAnimationsEnabled: vi.fn(),
    reduceMotionEnabled: false,
    festiveAnimationsActive: false,
    isAppActive: true,
    taskCompletedSeq: 0,
    notifyTaskCompleted: vi.fn(),
  };

  const animStartMock = vi.fn((_cb?: (res: { finished: boolean }) => void) => {});
  const animStopMock = vi.fn();
  const timingMock = vi.fn(() => ({ start: animStartMock, stop: animStopMock }));
  const springMock = vi.fn(() => ({ start: animStartMock, stop: animStopMock }));
  const sequenceMock = vi.fn(() => ({ start: animStartMock, stop: animStopMock }));
  const parallelMock = vi.fn(() => ({ start: animStartMock, stop: animStopMock }));
  const loopMock = vi.fn(() => ({ start: animStartMock, stop: animStopMock }));
  const delayMock = vi.fn(() => ({ start: animStartMock, stop: animStopMock }));
  const stopAnimationMock = vi.fn();

  class FakeAnimatedValue {
    value: number;
    constructor(v: number) {
      this.value = v;
    }
    setValue(v: number) {
      this.value = v;
    }
    stopAnimation = stopAnimationMock;
    interpolate(config: { inputRange: number[]; outputRange: number[] }) {
      return { __interpolated: config };
    }
  }

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const Switch = function Switch() {
    return null;
  };
  const ScrollView = function ScrollView() {
    return null;
  };
  const Modal = function Modal() {
    return null;
  };
  const KeyboardAvoidingView = function KeyboardAvoidingView() {
    return null;
  };
  const AnimatedView = function AnimatedView() {
    return null;
  };
  const BlurView = function BlurView() {
    return null;
  };
  const Svg = function Svg() {
    return null;
  };
  const Path = function Path() {
    return null;
  };
  const Circle = function Circle() {
    return null;
  };
  const Ellipse = function Ellipse() {
    return null;
  };
  const Rect = function Rect() {
    return null;
  };

  const storage = new Map<string, string>();
  const appStateListeners: ((next: string) => void)[] = [];
  const reduceMotionListeners: ((enabled: boolean) => void)[] = [];
  let reduceMotionInitial = false;

  const asyncStorage = {
    getItem: vi.fn(async (k: string) => storage.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      storage.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      storage.delete(k);
    }),
  };

  const reactNative = {
    View,
    Text,
    TouchableOpacity,
    Switch,
    ScrollView,
    Modal,
    KeyboardAvoidingView,
    Platform: { OS: 'android' },
    AppState: {
      currentState: 'active',
      addEventListener: vi.fn((event: string, cb: (next: string) => void) => {
        if (event === 'change') appStateListeners.push(cb);
        return { remove: vi.fn() };
      }),
    },
    Appearance: {
      getColorScheme: vi.fn(() => 'dark'),
      addChangeListener: vi.fn(() => ({ remove: vi.fn() })),
    },
    AccessibilityInfo: {
      isReduceMotionEnabled: vi.fn(async () => reduceMotionInitial),
      addEventListener: vi.fn((event: string, cb: (enabled: boolean) => void) => {
        if (event === 'reduceMotionChanged') reduceMotionListeners.push(cb);
        return { remove: vi.fn() };
      }),
    },
    useColorScheme: vi.fn(() => 'dark'),
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: 1 }),
    Easing: {
      linear: (t: number) => t,
      quad: (t: number) => t * t,
      out: (fn: (t: number) => number) => fn,
    },
    Animated: {
      Value: FakeAnimatedValue,
      View: AnimatedView,
      timing: timingMock,
      spring: springMock,
      sequence: sequenceMock,
      parallel: parallelMock,
      loop: loopMock,
      delay: delayMock,
    },
    StyleSheet: {
      create: <T>(s: T) => s,
      absoluteFillObject: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
      flatten: (s: unknown) =>
        Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : (s ?? {}),
    },
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const createContext = <T>(defaultValue: T) => {
    const ctx: {
      Provider: ({ value, children }: { value?: T; children?: ReactNode }) => unknown;
    } = {
      Provider: ({ value, children }: { value?: T; children?: ReactNode }) => {
        if (value !== undefined) {
          Object.defineProperty(ctx, '_currentValue', {
            value,
            writable: true,
            configurable: true,
          });
        }
        return { type: 'Provider', props: { value, children }, key: null };
      },
    };
    Object.defineProperty(ctx, '_currentValue', {
      value: defaultValue,
      writable: true,
      configurable: true,
    });
    return ctx;
  };
  const isInitializer = <T>(value: T | (() => T)): value is () => T => typeof value === 'function';
  const isUpdater = <T>(value: T | ((prev: T) => T)): value is (prev: T) => T =>
    typeof value === 'function';
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = isInitializer(initial) ? initial() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev: T = hookStates[idx];
        hookStates[idx] = isUpdater(next) ? next(prev) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useEffect: (fn: () => void | (() => void)) => {
      const idx = hookIndex++;
      if (!effects[idx]) {
        const entry: EffectEntry = { fn };
        entry.cleanup = fn();
        effects[idx] = entry;
      }
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useContext: (ctx: unknown) =>
      typeof ctx === 'object' && ctx !== null ? Reflect.get(ctx, '_currentValue') : undefined,
    useSyncExternalStore: <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ) => getSnapshot(),
    createContext,
  };
  react.default = react;

  return {
    effects,
    storage,
    appStateListeners,
    reduceMotionListeners,
    setReduceMotionInitial: (v: boolean) => {
      reduceMotionInitial = v;
    },
    asyncStorage,
    react,
    jsxRuntime,
    resetHooks,
    beginRender,
    themeState,
    reactNative,
    BlurView,
    Svg,
    Path,
    Circle,
    Ellipse,
    Rect,
    View,
    TouchableOpacity,
    Switch,
    timingMock,
    springMock,
    sequenceMock,
    stopAnimationMock,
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
vi.mock('expo-localization', () => ({
  getCalendars: () => [{ uses24hourClock: null }],
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: mocks.asyncStorage,
}));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('expo-blur', () => ({ BlurView: mocks.BlurView }));
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));
vi.mock('react-native-svg', () => ({
  default: mocks.Svg,
  Svg: mocks.Svg,
  Path: mocks.Path,
  Circle: mocks.Circle,
  Ellipse: mocks.Ellipse,
  Rect: mocks.Rect,
}));
vi.mock('lucide-react-native', () => ({
  Check: () => null,
  Palette: () => null,
  Snowflake: () => null,
  Vibrate: () => null,
  CheckSquare: () => null,
  Calendar: () => null,
  FolderKanban: () => null,
  Settings: () => null,
  X: () => null,
  Sparkles: () => null,
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => mocks.themeState,
}));

import {
  ChristmasSnowOverlay,
  MOBILE_SNOWFLAKES,
} from '../mobile/src/components/ChristmasSnowOverlay';
import {
  ChristmasFrostTrim,
  ChristmasSleighGlide,
  ChristmasSnowman,
} from '../mobile/src/components/ChristmasNavDecorations';
import { ChristmasSparkleBurst } from '../mobile/src/components/ChristmasSparkleBurst';
import { FloatingTabBar } from '../mobile/src/components/FloatingTabBar';
import { AppearanceSettingsSection } from '../mobile/src/components/settings/AppearanceSettingsSection';
import { ChangelogModal } from '../mobile/src/components/ChangelogModal';

describe("Mobile Christmas ('Winter Night') theme (#467)", () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.timingMock.mockClear();
    mocks.springMock.mockClear();
    mocks.sequenceMock.mockClear();
    mocks.stopAnimationMock.mockClear();
    mocks.themeState.theme = christmasTheme;
    mocks.themeState.themeMode = 'system';
    mocks.themeState.resolvedMode = 'dark';
    mocks.themeState.isChristmasTheme = false;
    mocks.themeState.festiveAnimationsEnabled = true;
    mocks.themeState.reduceMotionEnabled = false;
    mocks.themeState.festiveAnimationsActive = false;
    mocks.themeState.isAppActive = true;
    mocks.themeState.taskCompletedSeq = 0;
    mocks.themeState.setThemeMode.mockReset();
    mocks.themeState.setFestiveAnimationsEnabled.mockReset();
    mocks.themeState.notifyTaskCompleted.mockReset();
  });

  it('meets WCAG AA contrast for Winter Night palette and resolves christmas to dark mode', () => {
    expect(christmasTheme.bg).toBe('#09141C');
    expect(christmasTheme.cardBg).toBe('#122533');
    expect(christmasTheme.cardBorder).toBe('rgba(186, 230, 253, 0.16)');
    expect(christmasTheme.accent).toBe('#E11D48');
    expect(christmasTheme.danger).toBe('#DC2626');
    expect(christmasTheme.success).toBe('#16A34A');
    expect(christmasTheme.warning).toBe('#F59E0B');
    expect(christmasAccents.gold).toBe('#F59E0B');

    expect(contrastRatio(christmasTheme.textPrimary, christmasTheme.bg)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(christmasTheme.textPrimary, christmasTheme.cardBg)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(
      contrastRatio(christmasTheme.textSecondary, christmasTheme.cardBg),
    ).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(christmasTheme.textMuted, christmasTheme.cardBg)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(christmasTheme.onAccent, christmasTheme.accent)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(christmasTheme.onAccent, christmasTheme.danger)).toBeGreaterThanOrEqual(
      4.5,
    );

    expect(resolveThemeMode('christmas', 'light')).toBe('dark');
    expect(resolveThemeMode('christmas', 'dark')).toBe('dark');
  });

  it('defaults to system mode when storage is empty and preserves explicit saved modes', async () => {
    mocks.storage.clear();
    mocks.appStateListeners.length = 0;
    mocks.reduceMotionListeners.length = 0;
    mocks.setReduceMotionInitial(false);

    const { DEFAULT_THEME_MODE, ThemeProvider } = await vi.importActual<
      typeof import('../mobile/src/context/ThemeContext')
    >('../mobile/src/context/ThemeContext');
    expect(DEFAULT_THEME_MODE).toBe('system');

    const isRecord = (v: unknown): v is Record<string, unknown> =>
      typeof v === 'object' && v !== null;
    const getProviderValue = (tree: unknown): Record<string, unknown> => {
      if (!isRecord(tree) || !isRecord(tree.props) || !isRecord(tree.props.value)) {
        throw new Error('Expected ThemeProvider to return an element with props.value');
      }
      return tree.props.value;
    };
    const callFn = (obj: Record<string, unknown>, key: string, ...args: unknown[]) => {
      const fn = obj[key];
      if (typeof fn !== 'function') throw new Error(`Expected ${key} to be a function`);
      return Reflect.apply(fn, obj, args);
    };

    const renderProvider = () => {
      mocks.beginRender();
      return getProviderValue(ThemeProvider({ children: null }));
    };

    let ctx = renderProvider();
    expect(ctx.themeMode).toBe('system');
    expect(ctx.isChristmasTheme).toBe(false);
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
    }
    ctx = renderProvider();
    expect(ctx.themeMode).toBe('system');
    expect(ctx.isChristmasTheme).toBe(false);

    // Switching to Christmas persists cleanly
    await callFn(ctx, 'setThemeMode', 'christmas');
    expect(mocks.storage.get('SYNX_THEME_MODE')).toBe('christmas');
    ctx = renderProvider();
    expect(ctx.themeMode).toBe('christmas');
    expect(ctx.isChristmasTheme).toBe(true);

    // Switching to light persists cleanly
    await callFn(ctx, 'setThemeMode', 'light');
    expect(mocks.storage.get('SYNX_THEME_MODE')).toBe('light');
    ctx = renderProvider();
    expect(ctx.themeMode).toBe('light');
    expect(ctx.isChristmasTheme).toBe(false);

    // Explicitly saved "christmas" preference overrides the system default
    mocks.resetHooks();
    mocks.storage.set('SYNX_THEME_MODE', 'christmas');
    renderProvider();
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
    }
    ctx = renderProvider();
    expect(ctx.themeMode).toBe('christmas');
    expect(ctx.isChristmasTheme).toBe(true);
  });

  it('persists christmas mode & festive animations and respects AccessibilityInfo reduceMotion + AppState', async () => {
    mocks.storage.clear();
    mocks.appStateListeners.length = 0;
    mocks.reduceMotionListeners.length = 0;
    mocks.setReduceMotionInitial(false);
    mocks.storage.set('SYNX_THEME_MODE', 'christmas');
    mocks.storage.set('SYNX_FESTIVE_ANIMATIONS', 'false');

    const { ThemeProvider } = await vi.importActual<
      typeof import('../mobile/src/context/ThemeContext')
    >('../mobile/src/context/ThemeContext');

    const isRecord = (v: unknown): v is Record<string, unknown> =>
      typeof v === 'object' && v !== null;
    const getProviderValue = (tree: unknown): Record<string, unknown> => {
      if (!isRecord(tree) || !isRecord(tree.props) || !isRecord(tree.props.value)) {
        throw new Error('Expected ThemeProvider to return an element with props.value');
      }
      return tree.props.value;
    };
    const callFn = (obj: Record<string, unknown>, key: string, ...args: unknown[]) => {
      const fn = obj[key];
      if (typeof fn !== 'function') throw new Error(`Expected ${key} to be a function`);
      return Reflect.apply(fn, obj, args);
    };

    const renderProvider = () => {
      mocks.beginRender();
      return getProviderValue(ThemeProvider({ children: null }));
    };

    renderProvider();
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
    }

    let ctx = renderProvider();
    expect(ctx.themeMode).toBe('christmas');
    expect(ctx.isChristmasTheme).toBe(true);
    expect(ctx.festiveAnimationsEnabled).toBe(false);
    expect(ctx.festiveAnimationsActive).toBe(false);

    await callFn(ctx, 'setFestiveAnimationsEnabled', true);
    expect(mocks.storage.get('SYNX_FESTIVE_ANIMATIONS')).toBe('true');
    ctx = renderProvider();
    expect(ctx.festiveAnimationsActive).toBe(true);

    // Reduce motion gates festiveAnimationsActive
    mocks.reduceMotionListeners[0]?.(true);
    ctx = renderProvider();
    expect(ctx.reduceMotionEnabled).toBe(true);
    expect(ctx.festiveAnimationsActive).toBe(false);

    mocks.reduceMotionListeners[0]?.(false);
    ctx = renderProvider();
    expect(ctx.festiveAnimationsActive).toBe(true);

    // notifyTaskCompleted increments taskCompletedSeq when active
    callFn(ctx, 'notifyTaskCompleted');
    ctx = renderProvider();
    expect(ctx.taskCompletedSeq).toBe(1);

    // AppState change updates isAppActive
    mocks.appStateListeners[0]?.('background');
    ctx = renderProvider();
    expect(ctx.isAppActive).toBe(false);

    await callFn(ctx, 'setThemeMode', 'dark');
    expect(mocks.storage.get('SYNX_THEME_MODE')).toBe('dark');
    ctx = renderProvider();
    expect(ctx.isChristmasTheme).toBe(false);

    expect(bottomTabNavigatorRaw).toContain('ChristmasSnowOverlay');
    expect(bottomTabNavigatorRaw).toContain('paused={!isAppActive}');
    expect(mobilePkgJson.dependencies).toHaveProperty('expo-blur');
    expect(mobilePkgJson.dependencies).toHaveProperty('react-native-svg');
  });

  it('renders ChristmasSnowOverlay with 24 native-driver flakes and pauses when AppState is inactive', () => {
    expect(ChristmasSnowOverlay({ active: false, paused: false })).toBeNull();

    const activeTree = ChristmasSnowOverlay({ active: true, paused: false });
    const overlay = findFirst(activeTree, (el) => el.props.testID === 'christmas-snow-overlay')!;
    expect(overlay).toBeDefined();
    expect(overlay.props.pointerEvents).toBe('none');
    expect(MOBILE_SNOWFLAKES).toHaveLength(24);
    const flakeNodes = Array.isArray(overlay.props.children) ? overlay.props.children : [];
    expect(flakeNodes).toHaveLength(24);
    const firstFlake: unknown = flakeNodes[0];
    if (
      typeof firstFlake !== 'object' ||
      firstFlake === null ||
      !('type' in firstFlake) ||
      typeof firstFlake.type !== 'function' ||
      !('props' in firstFlake)
    ) {
      throw new Error('Expected flake element with function type and props');
    }
    Reflect.apply(firstFlake.type, undefined, [firstFlake.props]);
    expect(mocks.timingMock).toHaveBeenCalled();
    expect((mocks.timingMock.mock.calls[0] as unknown[])[1]).toMatchObject({
      useNativeDriver: true,
    });

    // Pause when backgrounded
    mocks.stopAnimationMock.mockClear();
    mocks.resetHooks();
    const pausedTree = ChristmasSnowOverlay({ active: true, paused: true });
    const pausedOverlay = findFirst(
      pausedTree,
      (el) => el.props.testID === 'christmas-snow-overlay',
    )!;
    const pausedFlakes = Array.isArray(pausedOverlay.props.children)
      ? pausedOverlay.props.children
      : [];
    const firstPausedFlake: unknown = pausedFlakes[0];
    if (
      typeof firstPausedFlake !== 'object' ||
      firstPausedFlake === null ||
      !('type' in firstPausedFlake) ||
      typeof firstPausedFlake.type !== 'function' ||
      !('props' in firstPausedFlake)
    ) {
      throw new Error('Expected paused flake element with function type and props');
    }
    Reflect.apply(firstPausedFlake.type, undefined, [firstPausedFlake.props]);
    expect(mocks.stopAnimationMock).toHaveBeenCalled();
  });

  it('renders nav bar sleigh (gated on active) and snowman (bouncing on taskCompletedSeq)', () => {
    expect(ChristmasSleighGlide({ active: false })).toBeNull();

    const sleighTree = ChristmasSleighGlide({ active: true, paused: false });
    const sleigh = findFirst(sleighTree, (el) => el.props.testID === 'christmas-nav-sleigh')!;
    expect(sleigh).toBeDefined();
    expect(sleigh.props.pointerEvents).toBe('none');

    // Snowman does not bounce when animate is false
    mocks.sequenceMock.mockClear();
    void ChristmasSnowman({ bounceSeq: 1, animate: false });
    expect(mocks.sequenceMock).not.toHaveBeenCalled();

    // Snowman bounces with useNativeDriver: true when animate is true and bounceSeq > 0
    mocks.resetHooks();
    const snowmanTree = ChristmasSnowman({ bounceSeq: 1, animate: true });
    const snowman = findFirst(snowmanTree, (el) => el.props.testID === 'christmas-nav-snowman')!;
    expect(snowman).toBeDefined();
    expect(snowman.props.pointerEvents).toBe('none');
    expect(mocks.sequenceMock).toHaveBeenCalled();
    expect(mocks.springMock).toHaveBeenCalled();
  });

  it('renders ChristmasSparkleBurst only when enabled and triggerSeq > 0', () => {
    expect(ChristmasSparkleBurst({ triggerSeq: 0, enabled: true })).toBeNull();
    expect(ChristmasSparkleBurst({ triggerSeq: 1, enabled: false })).toBeNull();

    const tree = ChristmasSparkleBurst({ triggerSeq: 1, enabled: true });
    const container = findFirst(tree, (el) => el.props.testID === 'christmas-sparkle-burst')!;
    expect(container).toBeDefined();
    expect(container.props.pointerEvents).toBe('none');
    expect(container.props.children).toHaveLength(4);
  });

  it('renders frosted BlurView + frost trim + sleigh + snowman in FloatingTabBar when Christmas is active', () => {
    const defaultTree = FloatingTabBar({ activeTab: 'tasks', onTabChange: vi.fn() });
    expect(findFirst(defaultTree, (el) => el.type === ChristmasFrostTrim)).toBeNull();
    expect(findFirst(defaultTree, (el) => el.type === ChristmasSleighGlide)).toBeNull();
    expect(findFirst(defaultTree, (el) => el.type === ChristmasSnowman)).toBeNull();

    mocks.themeState.isChristmasTheme = true;
    mocks.themeState.festiveAnimationsActive = true;
    mocks.themeState.taskCompletedSeq = 2;

    const christmasTree = FloatingTabBar({ activeTab: 'tasks', onTabChange: vi.fn() });
    expect(findFirst(christmasTree, (el) => el.type === mocks.BlurView)).toBeDefined();
    expect(findFirst(christmasTree, (el) => el.type === ChristmasFrostTrim)).toBeDefined();
    expect(findFirst(christmasTree, (el) => el.type === ChristmasSleighGlide)).toBeDefined();
    const snowman = findFirst(christmasTree, (el) => el.type === ChristmasSnowman)!;
    expect(snowman).toBeDefined();
    expect(snowman.props.bounceSeq).toBe(2);
    expect(snowman.props.animate).toBe(true);
  });

  it('renders Christmas theme option and Festive animations switch in AppearanceSettingsSection', () => {
    const triggerImpact = vi.fn();
    const defaultTree = AppearanceSettingsSection({ triggerImpact });
    const christmasRadio = findFirst(
      defaultTree,
      (el) =>
        el.type === mocks.TouchableOpacity &&
        el.props.accessibilityLabel === 'Theme Christmas (Winter Night)',
    )!;
    expect(christmasRadio).toBeDefined();
    expect(
      findFirst(defaultTree, (el) => el.props.testID === 'festive-animations-switch'),
    ).toBeNull();

    expect(typeof christmasRadio.props.onPress).toBe('function');
    if (typeof christmasRadio.props.onPress === 'function') {
      Reflect.apply(christmasRadio.props.onPress, undefined, []);
    }
    expect(mocks.themeState.setThemeMode).toHaveBeenCalledWith('christmas');

    mocks.themeState.themeMode = 'christmas';
    mocks.themeState.isChristmasTheme = true;
    mocks.themeState.festiveAnimationsEnabled = true;
    mocks.themeState.reduceMotionEnabled = true;

    const christmasTree = AppearanceSettingsSection({ triggerImpact });
    const festiveSwitch = findFirst(
      christmasTree,
      (el) => el.props.testID === 'festive-animations-switch',
    )!;
    expect(festiveSwitch).toBeDefined();
    expect(festiveSwitch.props.value).toBe(true);
    expect(collectText(christmasTree)).toContain('OS Reduce Motion is enabled');

    expect(typeof festiveSwitch.props.onValueChange).toBe('function');
    if (typeof festiveSwitch.props.onValueChange === 'function') {
      Reflect.apply(festiveSwitch.props.onValueChange, undefined, [false]);
    }
    expect(mocks.themeState.setFestiveAnimationsEnabled).toHaveBeenCalledWith(false);
  });

  it('renders one-tap Enable Christmas Theme CTA and active badge in ChangelogModal', () => {
    const inactiveTree = ChangelogModal({
      visible: true,
      onClose: vi.fn(),
    });
    const enableBtn = findFirst(
      inactiveTree,
      (el) => el.props.testID === 'changelog-enable-christmas',
    )!;
    expect(enableBtn).toBeDefined();
    expect(collectText(enableBtn)).toContain('Enable Christmas Theme');
    expect(typeof enableBtn.props.onPress).toBe('function');
    if (typeof enableBtn.props.onPress === 'function') {
      Reflect.apply(enableBtn.props.onPress, undefined, []);
    }
    expect(mocks.themeState.setThemeMode).toHaveBeenCalledWith('christmas');

    mocks.themeState.isChristmasTheme = true;
    const activeTree = ChangelogModal({
      visible: true,
      onClose: vi.fn(),
    });
    expect(
      findFirst(activeTree, (el) => el.props.testID === 'changelog-enable-christmas'),
    ).toBeNull();
    const activeBadge = findFirst(
      activeTree,
      (el) => el.props.testID === 'changelog-christmas-active',
    )!;
    expect(activeBadge).toBeDefined();
    expect(collectText(activeBadge)).toContain('Christmas Theme Active');
  });
});

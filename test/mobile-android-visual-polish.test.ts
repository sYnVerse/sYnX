import { beforeEach, describe, expect, it, vi } from 'vitest';
import { christmasTheme, darkTheme, lightTheme, type ThemeColors } from '../mobile/src/theme/theme';
import type {
  AndroidComposeLayoutModifiersBundle,
  AndroidComposeModifiersBundle,
  AndroidComposeUiBundle,
  ComposeCompositionLocalProviderComponent,
} from '../mobile/src/utils/androidVisualPolish';
import { collectText, findAll, findFirst, flattenStyle, type El } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  const platform: { OS: string; Version: number | string | undefined } = {
    OS: 'android',
    Version: 34,
  };
  const viewport = {
    width: 390,
    height: 844,
    insets: { top: 24, bottom: 20, left: 0, right: 0 },
  };
  const initialTheme: ThemeColors = {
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
    tabBarBg: 'rgba(15, 23, 42, 0.85)',
    tabBarBorder: 'rgba(255, 255, 255, 0.12)',
    inputBg: '#1E293B',
    inputBorder: 'rgba(255, 255, 255, 0.1)',
    inputPlaceholder: '#94A3B8',
    danger: '#F43F5E',
    warning: '#F59E0B',
    success: '#34D399',
    shadowColor: '#000000',
    badgeSuccessBg: 'rgba(16, 185, 129, 0.2)',
    badgeSuccessFg: '#6EE7B7',
    badgeSuccessBorder: 'rgba(52, 211, 153, 0.45)',
  };
  const themeState: {
    theme: ThemeColors;
    autofillHighlightColor: string | undefined;
    resolvedMode: 'dark' | 'light';
    hapticsEnabled: boolean;
    isChristmasTheme: boolean;
    festiveAnimationsActive: boolean;
    isAppActive: boolean;
    taskCompletedSeq: number;
    reduceMotionEnabled: boolean;
    reduceTransparencyEnabled: boolean;
  } = {
    theme: initialTheme,
    autofillHighlightColor: 'rgba(99, 102, 241, 0.22)',
    resolvedMode: 'dark',
    hapticsEnabled: false,
    isChristmasTheme: false,
    festiveAnimationsActive: false,
    isAppActive: true,
    taskCompletedSeq: 0,
    reduceMotionEnabled: false,
    reduceTransparencyEnabled: false,
  };

  let hingeState: { angle: number; status: 'closed' | 'partiallyOpen' | 'fullyOpen' } | null = null;

  const setValueCalls: number[] = [];
  const stopAnimationCalls: number[] = [];
  const timingCalls: Array<{ value: unknown; config: Record<string, unknown> }> = [];
  const animStopSpy = vi.fn();
  const animStartSpy = vi.fn();

  class MockAnimatedValue {
    value: number;
    interpolations: Array<Record<string, unknown>> = [];
    constructor(v: number) {
      this.value = v;
    }
    setValue(v: number) {
      this.value = v;
      setValueCalls.push(v);
    }
    stopAnimation() {
      stopAnimationCalls.push(1);
    }
    interpolate(config: Record<string, unknown>) {
      this.interpolations.push(config);
      return { mockInterpolation: true, config, source: this };
    }
  }

  const timing = vi.fn((value: unknown, config: Record<string, unknown>) => {
    timingCalls.push({ value, config });
    return { start: animStartSpy, stop: animStopSpy };
  });

  type EffectSlot = { deps: readonly unknown[] | undefined; cleanup?: () => void };
  type MemoSlot = { deps: readonly unknown[] | undefined; value: any };
  type PendingEffect = {
    slotIndex: number;
    effect: () => void | (() => void);
    deps: readonly unknown[] | undefined;
  };

  const hookSlots: any[] = [];
  let hookIdx = 0;
  let pendingEffects: PendingEffect[] = [];

  const depsChanged = (
    prev: readonly unknown[] | undefined,
    next: readonly unknown[] | undefined,
  ) => {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    return prev.some((v, i) => !Object.is(v, next[i]));
  };

  const beginRender = () => {
    hookIdx = 0;
    pendingEffects = [];
  };
  const resetHooks = () => {
    hookSlots.length = 0;
    hookIdx = 0;
    pendingEffects = [];
  };
  const flushEffects = () => {
    const queue = pendingEffects;
    pendingEffects = [];
    for (const item of queue) {
      const slot: EffectSlot | undefined = hookSlots[item.slotIndex];
      if (slot && !depsChanged(slot.deps, item.deps)) continue;
      slot?.cleanup?.();
      const cleanup = item.effect();
      hookSlots[item.slotIndex] = {
        deps: item.deps,
        cleanup: typeof cleanup === 'function' ? cleanup : undefined,
      } satisfies EffectSlot;
    }
  };
  const unmountHooks = () => {
    for (const slot of hookSlots) {
      if (!slot || typeof slot !== 'object') continue;
      const cleanup: unknown = Reflect.get(slot, 'cleanup');
      if (typeof cleanup === 'function') cleanup();
    }
    resetHooks();
  };

  const makeMockEl = (type: unknown, props: Record<string, unknown>): any => ({
    type,
    props,
    key: null,
  });

  const View = (props: Record<string, unknown>) => makeMockEl(View, props);
  const Text = (props: Record<string, unknown>) => makeMockEl(Text, props);
  const TouchableOpacity = (props: Record<string, unknown>) => makeMockEl(TouchableOpacity, props);
  const BlurView = (props: Record<string, unknown>) => makeMockEl(BlurView, props);
  const Icon = (props: Record<string, unknown>) => makeMockEl(Icon, props);

  const ComposeHost = (props: Record<string, unknown>) => makeMockEl(ComposeHost, props);
  const ComposeBox = (props: Record<string, unknown>) => makeMockEl(ComposeBox, props);
  const ComposeRNHostView = (props: Record<string, unknown>) =>
    makeMockEl(ComposeRNHostView, props);
  const ComposeCompositionLocalProvider = (props: Record<string, unknown>) =>
    makeMockEl(ComposeCompositionLocalProvider, props);
  const ListPane = (props: Record<string, unknown>) => makeMockEl(ListPane, props);
  const DetailPane = (props: Record<string, unknown>) => makeMockEl(DetailPane, props);
  const ComposeListDetailPaneScaffold = Object.assign(
    (props: Record<string, unknown>) => makeMockEl(ComposeListDetailPaneScaffold, props),
    { ListPane, DetailPane },
  );

  const leafPrimitives = new Set<unknown>([
    View,
    Text,
    TouchableOpacity,
    BlurView,
    Icon,
    ComposeHost,
    ComposeBox,
    ComposeRNHostView,
    ComposeCompositionLocalProvider,
    ComposeListDetailPaneScaffold,
    ListPane,
    DetailPane,
  ]);

  const verticalGradientSpy = vi.fn((stops: Array<{ fraction: number; radius: number }>) => ({
    type: 'verticalGradient' as const,
    stops,
  }));
  const blurModifierSpy = vi.fn((spec: unknown, edgeTreatment?: string, alpha?: number) => ({
    $type: 'blur',
    blurRadiusSpec: spec,
    edgeTreatment,
    alpha,
  }));

  const composeUiModule: AndroidComposeUiBundle = {
    Host: ComposeHost as AndroidComposeUiBundle['Host'],
    Box: ComposeBox as AndroidComposeUiBundle['Box'],
    RNHostView: ComposeRNHostView as AndroidComposeUiBundle['RNHostView'],
    CompositionLocalProvider:
      ComposeCompositionLocalProvider as ComposeCompositionLocalProviderComponent,
    ListDetailPaneScaffold:
      ComposeListDetailPaneScaffold as AndroidComposeUiBundle['ListDetailPaneScaffold'],
  };

  const composeLayoutModifiersModule: AndroidComposeLayoutModifiersBundle = {
    fillMaxSize: () => ({ $type: 'fillMaxSize' }),
  };

  const composeModifiersModule: AndroidComposeModifiersBundle = {
    ...composeLayoutModifiersModule,
    fillMaxWidth: (fraction?: number) => ({ $type: 'fillMaxWidth', fraction }),
    fillMaxHeight: (fraction?: number) => ({ $type: 'fillMaxHeight', fraction }),
    background: (color) => ({ $type: 'background', color }),
    clip: (shape) => ({ $type: 'clip', shape }),
    blur: blurModifierSpy,
    verticalGradient: verticalGradientSpy,
    roundedCorner: (radius) => ({ type: 'roundedCorner' as const, radius }),
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const react = {
    default: {},
    ...jsxRuntime,
    createContext: (defaultValue: unknown) => {
      const Provider = (props: Record<string, unknown>) => makeMockEl(Provider, props);
      leafPrimitives.add(Provider);
      return { Provider, currentValue: defaultValue };
    },
    useContext: (ctx: { currentValue: unknown }) => ctx.currentValue,
    useState: (initial: unknown) => {
      const idx = hookIdx++;
      if (idx >= hookSlots.length) {
        hookSlots[idx] =
          typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
      }
      const setState = (next: unknown) => {
        hookSlots[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [hookSlots[idx]]) : next;
      };
      return [hookSlots[idx], setState] as const;
    },
    useRef: <T>(initial: T): { current: T } => {
      const idx = hookIdx++;
      if (idx >= hookSlots.length) hookSlots[idx] = { current: initial };
      return hookSlots[idx];
    },
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookIdx++;
      if (idx >= hookSlots.length) hookSlots[idx] = undefined;
      pendingEffects.push({ slotIndex: idx, effect, deps });
    },
    useMemo: <T>(factory: () => T, deps?: readonly unknown[]): T => {
      const idx = hookIdx++;
      const existing: MemoSlot | undefined = hookSlots[idx];
      if (existing && !depsChanged(existing.deps, deps)) return existing.value;
      const value = factory();
      hookSlots[idx] = { deps, value } satisfies MemoSlot;
      return value;
    },
    useCallback: <T>(fn: T, deps?: readonly unknown[]): T => {
      const idx = hookIdx++;
      const existing: MemoSlot | undefined = hookSlots[idx];
      if (existing && !depsChanged(existing.deps, deps)) return existing.value;
      hookSlots[idx] = { deps, value: fn } satisfies MemoSlot;
      return fn;
    },
  };

  const reactNative = {
    View,
    Text,
    TouchableOpacity,
    Platform: platform,
    useWindowDimensions: () => ({
      width: viewport.width,
      height: viewport.height,
      scale: 2,
      fontScale: 1,
    }),
    StyleSheet: {
      create: <T>(s: T) => s,
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
      hairlineWidth: 0.5,
    },
    Animated: { Value: MockAnimatedValue, timing, View },
  };

  return {
    platform,
    viewport,
    themeState,
    setHingeState: (next: typeof hingeState) => {
      hingeState = next;
    },
    getHingeState: () => hingeState,
    setValueCalls,
    stopAnimationCalls,
    timingCalls,
    animStartSpy,
    animStopSpy,
    timing,
    beginRender,
    resetHooks,
    flushEffects,
    unmountHooks,
    View,
    Text,
    TouchableOpacity,
    BlurView,
    Icon,
    ComposeHost,
    ComposeBox,
    ComposeRNHostView,
    ComposeCompositionLocalProvider,
    ComposeListDetailPaneScaffold,
    ListPane,
    DetailPane,
    leafPrimitives,
    composeUiModule,
    composeLayoutModifiersModule,
    composeModifiersModule,
    verticalGradientSpy,
    blurModifierSpy,
    jsxRuntime,
    react,
    reactNative,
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
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mocks.viewport.insets,
}));
vi.mock('../node_modules/react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mocks.viewport.insets,
}));
vi.mock('expo-blur', () => ({ BlurView: mocks.BlurView }));
vi.mock('../node_modules/expo-blur', () => ({ BlurView: mocks.BlurView }));
vi.mock('expo-haptics', () => ({
  impactAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: 'light' },
}));
vi.mock('lucide-react-native', () => ({
  CheckSquare: mocks.Icon,
  Calendar: mocks.Icon,
  FolderKanban: mocks.Icon,
  Settings: mocks.Icon,
}));
vi.mock('expo-hinge', () => ({
  getHinge: () => mocks.getHingeState(),
  addHingeListener: () => ({ remove: () => {} }),
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => mocks.themeState,
}));
vi.mock('../mobile/src/components/ChristmasNavDecorations', () => ({
  ChristmasFrostTrim: () => null,
  ChristmasSleighGlide: () => null,
  ChristmasSnowman: () => null,
}));

import {
  COMPOSE_DEFAULT_AUTOFILL_HIGHLIGHT,
  isReactComponentType,
  parseAndroidApiLevel,
  pickComponent,
  pickScaffoldComponent,
  resolveAutofillHighlightColor,
  resolveFloatingTabBarBlurStrategy,
  resolveSplitLayoutMode,
  resolveSubtaskAnimationConfig,
  resolveTabBarProgressiveSheenColors,
} from '../mobile/src/utils/androidVisualPolish';
import { AndroidAutofillHighlightProvider } from '../mobile/src/components/AndroidAutofillHighlightProvider';
import { FloatingTabBar } from '../mobile/src/components/FloatingTabBar';
import { AdaptiveSplitLayout } from '../mobile/src/components/AdaptiveSplitLayout';
import {
  useRecentSubtaskExpandTracker,
  useSubtaskLayoutTransition,
} from '../mobile/src/components/SubtaskLayoutTransition';

function isMockEl(node: unknown): node is El {
  return typeof node === 'object' && node !== null && 'type' in node && 'props' in node;
}

function expandCustomComponents(node: unknown): unknown {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(expandCustomComponents);
  if (!isMockEl(node)) return node;
  if (typeof node.type === 'function' && !mocks.leafPrimitives.has(node.type)) {
    const rendered: unknown = Reflect.apply(node.type, undefined, [node.props]);
    return expandCustomComponents(rendered);
  }
  if ('children' in node.props) {
    return {
      ...node,
      props: { ...node.props, children: expandCustomComponents(node.props.children) },
    };
  }
  return node;
}

function makeWideSplitProps(overrides: Record<string, unknown> = {}) {
  return {
    listPane: mocks.Text({ children: 'Lists pane' }),
    detailPane: mocks.Text({ children: 'Tasks pane' }),
    activeDetailKey: 'list-1',
    listsSidebarWidth: 320,
    paneGap: 24,
    dividerColor: '#334155',
    composeUiOverride: mocks.composeUiModule,
    composeModifiersOverride: mocks.composeLayoutModifiersModule,
    ...overrides,
  };
}

function invokePropCallback(fn: unknown, ...args: unknown[]): void {
  expect(typeof fn).toBe('function');
  if (typeof fn === 'function') {
    Reflect.apply(fn, undefined, args);
  }
}

describe('issue #635 / #676 Android visual/UX polish', () => {
  beforeEach(() => {
    mocks.platform.OS = 'android';
    mocks.platform.Version = 34;
    mocks.viewport.width = 390;
    mocks.viewport.height = 844;
    mocks.setHingeState(null);
    mocks.themeState.theme = darkTheme;
    mocks.themeState.autofillHighlightColor = 'rgba(99, 102, 241, 0.22)';
    mocks.themeState.resolvedMode = 'dark';
    mocks.themeState.isChristmasTheme = false;
    mocks.themeState.reduceMotionEnabled = false;
    mocks.themeState.reduceTransparencyEnabled = false;
    mocks.resetHooks();
    mocks.setValueCalls.length = 0;
    mocks.stopAnimationCalls.length = 0;
    mocks.timingCalls.length = 0;
    mocks.animStartSpy.mockClear();
    mocks.animStopSpy.mockClear();
    mocks.timing.mockClear();
    mocks.verticalGradientSpy.mockClear();
    mocks.blurModifierSpy.mockClear();
  });

  describe('1. Theme-aware Android autofill highlight (Compose)', () => {
    it('derives distinct non-yellow translucent colors for dark, light, and Christmas themes', () => {
      const darkColor = resolveAutofillHighlightColor(darkTheme, 'dark', false);
      const lightColor = resolveAutofillHighlightColor(lightTheme, 'light', false);
      const christmasColor = resolveAutofillHighlightColor(christmasTheme, 'dark', true);

      expect(darkColor).toBe('rgba(99, 102, 241, 0.22)');
      expect(lightColor).toBe('rgba(79, 70, 229, 0.12)');
      expect(christmasColor).toBe('rgba(225, 29, 72, 0.2)');
      for (const color of [darkColor, lightColor, christmasColor]) {
        expect(color.toUpperCase()).not.toBe(COMPOSE_DEFAULT_AUTOFILL_HIGHLIGHT);
      }
    });

    it('falls back to accentLight or transparent when accent is not a 6-digit hex', () => {
      expect(
        resolveAutofillHighlightColor(
          { accent: 'rgb(10, 20, 30)', accentLight: 'rgba(10, 20, 30, 0.15)' },
          'dark',
          false,
        ),
      ).toBe('rgba(10, 20, 30, 0.15)');
      expect(
        resolveAutofillHighlightColor(
          { accent: 'invalid', accentLight: COMPOSE_DEFAULT_AUTOFILL_HIGHLIGHT },
          'dark',
          false,
        ),
      ).toBe('transparent');
    });

    it('reads ThemeContext autofillHighlightColor and passes through on iOS or missing Compose API', () => {
      mocks.themeState.autofillHighlightColor = 'rgba(12, 34, 56, 0.18)';
      const androidTree = AndroidAutofillHighlightProvider({
        children: mocks.Text({ children: 'Input' }),
        composeProvider:
          mocks.ComposeCompositionLocalProvider as ComposeCompositionLocalProviderComponent,
      });
      expect(
        findFirst(androidTree, (el) => el.type === mocks.ComposeCompositionLocalProvider)?.props
          .values,
      ).toEqual({ autofillHighlightColor: 'rgba(12, 34, 56, 0.18)' });

      mocks.themeState.autofillHighlightColor = undefined;
      const fallbackTree = AndroidAutofillHighlightProvider({
        children: mocks.Text({ children: 'Input' }),
        composeProvider:
          mocks.ComposeCompositionLocalProvider as ComposeCompositionLocalProviderComponent,
      });
      expect(
        findFirst(fallbackTree, (el) => el.type === mocks.ComposeCompositionLocalProvider)?.props
          .values,
      ).toEqual({ autofillHighlightColor: 'rgba(99, 102, 241, 0.22)' });

      mocks.platform.OS = 'ios';
      const iosTree = AndroidAutofillHighlightProvider({
        children: mocks.Text({ children: 'Input' }),
      });
      expect(
        findFirst(iosTree, (el) => el.type === mocks.ComposeCompositionLocalProvider),
      ).toBeNull();
      expect(collectText(iosTree)).toBe('Input');

      mocks.platform.OS = 'android';
      const nullProviderTree = AndroidAutofillHighlightProvider({
        children: mocks.Text({ children: 'Input' }),
        composeProvider: null,
      });
      expect(
        findFirst(nullProviderTree, (el) => el.type === mocks.ComposeCompositionLocalProvider),
      ).toBeNull();
    });
  });

  describe('2. Android 13+ progressive gradient blur (BlurRadiusSpec)', () => {
    it('parses Android API levels safely across number, string, and undefined', () => {
      expect(parseAndroidApiLevel(34)).toBe(34);
      expect(parseAndroidApiLevel('33')).toBe(33);
      expect(parseAndroidApiLevel('18.2')).toBe(18);
      expect(parseAndroidApiLevel(undefined)).toBe(0);
      expect(parseAndroidApiLevel('unknown')).toBe(0);
    });

    it('selects progressive-gradient on API 33+, BlurView on API < 33 / iOS, and solid-fallback for reduced motion or low transparency', () => {
      expect(
        resolveFloatingTabBarBlurStrategy({
          platformOS: 'android',
          platformVersion: 33,
          reduceMotionEnabled: false,
        }),
      ).toMatchObject({ mode: 'progressive-gradient' });
      expect(
        resolveFloatingTabBarBlurStrategy({
          platformOS: 'android',
          platformVersion: 32,
          reduceMotionEnabled: false,
        }),
      ).toEqual({ mode: 'blur-view', intensity: 90 });
      expect(
        resolveFloatingTabBarBlurStrategy({
          platformOS: 'ios',
          platformVersion: '18.0',
          reduceMotionEnabled: false,
        }),
      ).toEqual({ mode: 'blur-view', intensity: 75 });
      expect(
        resolveFloatingTabBarBlurStrategy({
          platformOS: 'android',
          platformVersion: 35,
          reduceMotionEnabled: true,
        }),
      ).toEqual({ mode: 'solid-fallback' });
      expect(
        resolveFloatingTabBarBlurStrategy({
          platformOS: 'android',
          platformVersion: 35,
          reduceMotionEnabled: false,
          lowTransparency: true,
        }),
      ).toEqual({ mode: 'solid-fallback' });
    });

    it('keeps non-transparent BlurView background and orders Compose clip -> blur before child sheen layers', () => {
      mocks.beginRender();
      const api34Tree = FloatingTabBar({
        activeTab: 'tasks',
        onTabChange: vi.fn(),
        composeUiOverride: mocks.composeUiModule,
        composeModifiersOverride: mocks.composeModifiersModule,
      });

      const surface = findFirst(
        api34Tree,
        (el) => el.props.testID === 'floating-tab-bar-progressive-surface',
      );
      expect(surface?.type).toBe(mocks.BlurView);
      expect(flattenStyle(surface?.props.style).backgroundColor).toBe(darkTheme.tabBarBg);

      const blurOverlay = findFirst(
        api34Tree,
        (el) => el.props.testID === 'floating-tab-bar-progressive-blur',
      );
      expect(blurOverlay?.props.pointerEvents).toBe('none');

      const boxes = findAll(blurOverlay, (el) => el.type === mocks.ComposeBox);
      expect(boxes.length).toBe(3);
      const outerMods = Array.isArray(boxes[0].props.modifiers) ? boxes[0].props.modifiers : [];
      expect(outerMods.map((m) => Reflect.get(m, '$type'))).toEqual([
        'fillMaxSize',
        'clip',
        'blur',
      ]);

      const expectedSheen = resolveTabBarProgressiveSheenColors(darkTheme, 'dark', false);
      expect(boxes[1].props.modifiers).toEqual([
        { $type: 'fillMaxWidth', fraction: undefined },
        { $type: 'fillMaxHeight', fraction: 0.55 },
        { $type: 'background', color: expectedSheen.accentGlow },
      ]);
      expect(boxes[2].props.modifiers).toEqual([
        { $type: 'fillMaxWidth', fraction: undefined },
        { $type: 'fillMaxHeight', fraction: 0.28 },
        { $type: 'background', color: expectedSheen.topHighlight },
      ]);
      expect(mocks.verticalGradientSpy).toHaveBeenCalledWith([
        { fraction: 0, radius: 8 },
        { fraction: 0.55, radius: 16 },
        { fraction: 1, radius: 22 },
      ]);
      expect(mocks.blurModifierSpy).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'verticalGradient' }),
        'rectangle',
        0.88,
      );
    });

    it('falls back to BlurView when Compose deps are missing or API < 33, and solid surface for reduced motion or low transparency', () => {
      mocks.beginRender();
      const missingComposeTree = FloatingTabBar({
        activeTab: 'tasks',
        onTabChange: vi.fn(),
        composeUiOverride: null,
        composeModifiersOverride: null,
      });
      expect(
        flattenStyle(findFirst(missingComposeTree, (el) => el.type === mocks.BlurView)?.props.style)
          .backgroundColor,
      ).toBe(darkTheme.tabBarBg);
      expect(
        findFirst(
          missingComposeTree,
          (el) => el.props.testID === 'floating-tab-bar-progressive-blur',
        ),
      ).toBeNull();

      mocks.platform.Version = 31;
      mocks.beginRender();
      const api31Tree = FloatingTabBar({
        activeTab: 'tasks',
        onTabChange: vi.fn(),
        composeUiOverride: mocks.composeUiModule,
        composeModifiersOverride: mocks.composeModifiersModule,
      });
      expect(
        findFirst(api31Tree, (el) => el.props.testID === 'floating-tab-bar-progressive-blur'),
      ).toBeNull();

      mocks.platform.Version = 35;
      mocks.themeState.reduceMotionEnabled = true;
      mocks.beginRender();
      const reducedTree = FloatingTabBar({
        activeTab: 'tasks',
        onTabChange: vi.fn(),
        composeUiOverride: mocks.composeUiModule,
        composeModifiersOverride: mocks.composeModifiersModule,
      });
      const solid = findFirst(
        reducedTree,
        (el) => el.props.testID === 'floating-tab-bar-solid-surface',
      );
      expect(flattenStyle(solid?.props.style).backgroundColor).toBe(darkTheme.surface);
      expect(findFirst(reducedTree, (el) => el.type === mocks.BlurView)).toBeNull();

      mocks.themeState.reduceMotionEnabled = false;
      mocks.themeState.reduceTransparencyEnabled = true;
      mocks.beginRender();
      const lowTransTree = FloatingTabBar({
        activeTab: 'tasks',
        onTabChange: vi.fn(),
        composeUiOverride: mocks.composeUiModule,
        composeModifiersOverride: mocks.composeModifiersModule,
      });
      expect(
        findFirst(lowTransTree, (el) => el.props.testID === 'floating-tab-bar-solid-surface'),
      ).not.toBeNull();
    });
  });

  describe('3. Tablet & foldable adaptive split layout (ListDetailPaneScaffold)', () => {
    it('accepts function, forwardRef, and memo Compose component exports in pickComponent / pickScaffoldComponent', () => {
      const forwardRefObj = { $$typeof: Symbol.for('react.forward_ref'), render: () => null };
      const memoObj = { $$typeof: Symbol.for('react.memo'), type: () => null };
      const forwardRefScaffold = {
        $$typeof: Symbol.for('react.forward_ref'),
        render: () => null,
        ListPane: forwardRefObj,
        DetailPane: memoObj,
      };
      const incompleteScaffold = {
        $$typeof: Symbol.for('react.forward_ref'),
        render: () => null,
        ListPane: {},
        DetailPane: memoObj,
      };

      expect(isReactComponentType(() => null)).toBe(true);
      expect(isReactComponentType(forwardRefObj)).toBe(true);
      expect(isReactComponentType(memoObj)).toBe(true);
      expect(isReactComponentType({})).toBe(false);
      expect(isReactComponentType(null)).toBe(false);
      expect(pickComponent(forwardRefObj)).toBe(forwardRefObj);
      expect(pickComponent(memoObj)).toBe(memoObj);
      expect(pickComponent<object>({})).toBeNull();
      expect(Reflect.apply(pickScaffoldComponent, undefined, [forwardRefScaffold])).toBe(
        forwardRefScaffold,
      );
      expect(Reflect.apply(pickScaffoldComponent, undefined, [incompleteScaffold])).toBeNull();
    });

    it('gates single-pane, flex-split, and compose-scaffold by width, platform, and Compose availability', () => {
      expect(resolveSplitLayoutMode({ platformOS: 'android', width: 390, height: 844 })).toBe(
        'single-pane',
      );
      expect(
        resolveSplitLayoutMode({
          platformOS: 'android',
          width: 673,
          height: 841,
          hinge: { angle: 180, status: 'fullyOpen' },
        }),
      ).toBe('flex-split');
      expect(
        resolveSplitLayoutMode({
          platformOS: 'android',
          width: 840,
          height: 900,
          hinge: { angle: 180, status: 'fullyOpen' },
        }),
      ).toBe('compose-scaffold');
      expect(resolveSplitLayoutMode({ platformOS: 'ios', width: 1024, height: 768 })).toBe(
        'flex-split',
      );
      expect(
        resolveSplitLayoutMode({
          platformOS: 'android',
          width: 1280,
          height: 800,
          hasComposeScaffold: false,
        }),
      ).toBe('flex-split');
    });

    it('renders ListDetailPaneScaffold with fillMaxSize modifiers on wide Android and omits useViewportSizeMeasurement', () => {
      mocks.viewport.width = 1280;
      mocks.viewport.height = 800;
      mocks.beginRender();
      const tree = expandCustomComponents(AdaptiveSplitLayout(makeWideSplitProps()));
      mocks.flushEffects();

      expect(
        findFirst(tree, (el) => el.props.testID === 'adaptive-split-compose-scaffold'),
      ).not.toBeNull();
      const host = findFirst(tree, (el) => el.type === mocks.ComposeHost);
      expect(host?.props.useViewportSizeMeasurement).toBeUndefined();
      expect(host?.props.ignoreSafeAreaKeyboardInsets).toBe(true);
      expect(
        findFirst(tree, (el) => el.type === mocks.ComposeCompositionLocalProvider)?.props.values,
      ).toEqual({ autofillHighlightColor: 'rgba(99, 102, 241, 0.22)' });

      const scaffold = findFirst(tree, (el) => el.type === mocks.ComposeListDetailPaneScaffold);
      expect(scaffold?.props.modifiers).toEqual([{ $type: 'fillMaxSize' }]);
      expect(scaffold?.props.initialDestinationHistory).toEqual([
        { pane: 'list' },
        { pane: 'detail', contentKey: 'list-1' },
      ]);
      const rnHosts = findAll(tree, (el) => el.type === mocks.ComposeRNHostView);
      expect(rnHosts.length).toBe(2);
      expect(
        rnHosts.every((h) => JSON.stringify(h.props.modifiers) === '[{"$type":"fillMaxSize"}]'),
      ).toBe(true);
    });

    it('syncs activeDetailKey changes to scaffoldRef and falls back to flex-split if Compose hides a pane', () => {
      mocks.viewport.width = 1280;
      mocks.viewport.height = 800;
      const navigateTo = vi.fn(async () => {});
      const onScaffoldValueChange = vi.fn();

      mocks.beginRender();
      const tree = expandCustomComponents(
        AdaptiveSplitLayout(makeWideSplitProps({ onScaffoldValueChange })),
      );
      mocks.flushEffects();
      const scaffold = findFirst(tree, (el) => el.type === mocks.ComposeListDetailPaneScaffold);

      invokePropCallback(scaffold?.props.ref, {
        navigateTo,
        navigateBack: vi.fn(async () => false),
      });
      mocks.beginRender();
      void AdaptiveSplitLayout(
        makeWideSplitProps({ activeDetailKey: 'list-2', onScaffoldValueChange }),
      );
      mocks.flushEffects();
      expect(navigateTo).toHaveBeenCalledWith('detail', 'list-2');

      invokePropCallback(scaffold?.props.onScaffoldValueChange, {
        list: 'hidden',
        detail: 'expanded',
      });
      expect(onScaffoldValueChange).toHaveBeenCalledWith({ list: 'hidden', detail: 'expanded' });

      mocks.beginRender();
      const recovered = AdaptiveSplitLayout(
        makeWideSplitProps({ activeDetailKey: 'list-2', onScaffoldValueChange }),
      );
      expect(
        findFirst(recovered, (el) => el.type === mocks.ComposeListDetailPaneScaffold),
      ).toBeNull();
      expect(
        findFirst(recovered, (el) => el.props.testID === 'two-pane-lists-sidebar'),
      ).not.toBeNull();
    });

    it('falls back when layout modifiers are missing, preserves flex-split across 800dp -> 1280dp rotation, and keeps phone/iPad untouched', () => {
      mocks.viewport.width = 1280;
      mocks.viewport.height = 800;
      mocks.beginRender();
      const noModsTree = AdaptiveSplitLayout(
        makeWideSplitProps({ composeModifiersOverride: null }),
      );
      expect(
        findFirst(noModsTree, (el) => el.type === mocks.ComposeListDetailPaneScaffold),
      ).toBeNull();

      mocks.resetHooks();
      mocks.viewport.width = 800;
      mocks.viewport.height = 1280;
      mocks.beginRender();
      void AdaptiveSplitLayout(makeWideSplitProps());
      mocks.flushEffects();
      mocks.viewport.width = 1280;
      mocks.viewport.height = 800;
      mocks.beginRender();
      const rotatedTree = AdaptiveSplitLayout(makeWideSplitProps());
      expect(
        findFirst(rotatedTree, (el) => el.type === mocks.ComposeListDetailPaneScaffold),
      ).toBeNull();

      mocks.resetHooks();
      mocks.viewport.width = 390;
      mocks.viewport.height = 844;
      mocks.beginRender();
      const phoneTree = AdaptiveSplitLayout(makeWideSplitProps({ activePane: 'detail' }));
      expect(findFirst(phoneTree, (el) => el.type === mocks.ComposeHost)).toBeNull();
      expect(collectText(phoneTree)).toBe('Tasks pane');

      mocks.resetHooks();
      mocks.viewport.width = 1024;
      mocks.viewport.height = 768;
      mocks.beginRender();
      const ipadTree = AdaptiveSplitLayout(makeWideSplitProps({ platformOSOverride: 'ios' }));
      expect(
        findFirst(ipadTree, (el) => el.type === mocks.ComposeListDetailPaneScaffold),
      ).toBeNull();
    });
  });

  describe('4. RN 0.89 native-driver layout animations for subtasks', () => {
    it('resolves Android native-driver layout config, iOS opacity-only config, and reduced-motion skip', () => {
      expect(
        resolveSubtaskAnimationConfig({
          platformOS: 'android',
          reduceMotionEnabled: false,
          expanded: true,
        }),
      ).toEqual({
        shouldAnimate: true,
        useNativeDriver: true,
        animateLayoutProps: true,
        duration: 180,
        targetProgress: 1,
      });
      expect(
        resolveSubtaskAnimationConfig({
          platformOS: 'ios',
          reduceMotionEnabled: false,
          expanded: true,
        }),
      ).toEqual({
        shouldAnimate: true,
        useNativeDriver: true,
        animateLayoutProps: false,
        duration: 180,
        targetProgress: 1,
      });
      expect(
        resolveSubtaskAnimationConfig({
          platformOS: 'android',
          reduceMotionEnabled: true,
          expanded: true,
        }),
      ).toEqual({
        shouldAnimate: false,
        useNativeDriver: false,
        animateLayoutProps: false,
        duration: 0,
        targetProgress: 1,
      });
    });

    it('memoizes subtask interpolations across re-renders, skips scroll remounts, and preserves resting spacing on reduced motion', () => {
      mocks.beginRender();
      const firstStyle = useSubtaskLayoutTransition({
        isSubtask: true,
        subtasksExpanded: true,
        hasSubtasks: false,
        reduceMotionEnabled: false,
        animateEntry: true,
        platformOS: 'android',
      });
      mocks.flushEffects();
      expect(mocks.timing).toHaveBeenCalledTimes(1);
      expect(mocks.timingCalls[0].config).toMatchObject({
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      });

      mocks.beginRender();
      const secondStyle = useSubtaskLayoutTransition({
        isSubtask: true,
        subtasksExpanded: true,
        hasSubtasks: false,
        reduceMotionEnabled: false,
        animateEntry: true,
        platformOS: 'android',
      });
      mocks.flushEffects();
      expect(secondStyle).toBe(firstStyle);
      expect(mocks.timing).toHaveBeenCalledTimes(1);

      mocks.resetHooks();
      mocks.timing.mockClear();
      mocks.beginRender();
      useSubtaskLayoutTransition({
        isSubtask: true,
        subtasksExpanded: true,
        hasSubtasks: false,
        reduceMotionEnabled: false,
        animateEntry: false,
        platformOS: 'android',
      });
      mocks.flushEffects();
      expect(mocks.timing).not.toHaveBeenCalled();

      mocks.resetHooks();
      mocks.timing.mockClear();
      mocks.setValueCalls.length = 0;
      mocks.beginRender();
      const reducedStyle = useSubtaskLayoutTransition({
        isSubtask: true,
        subtasksExpanded: true,
        hasSubtasks: false,
        reduceMotionEnabled: true,
        platformOS: 'android',
      });
      mocks.flushEffects();
      expect(reducedStyle).toEqual({ paddingTop: 1, paddingBottom: 1 });
      expect(mocks.timing).not.toHaveBeenCalled();
      expect(mocks.setValueCalls).toEqual([1]);
    });

    it('animates parent expand and collapse on Android without initial no-op mount, skips iOS parents, and cleans up on unmount', () => {
      mocks.beginRender();
      const initialStyle = useSubtaskLayoutTransition({
        isSubtask: false,
        subtasksExpanded: false,
        hasSubtasks: true,
        reduceMotionEnabled: false,
        platformOS: 'android',
      });
      mocks.flushEffects();
      expect(initialStyle?.paddingBottom).toBeDefined();
      expect(mocks.timing).not.toHaveBeenCalled();

      mocks.beginRender();
      const expandedStyle = useSubtaskLayoutTransition({
        isSubtask: false,
        subtasksExpanded: true,
        hasSubtasks: true,
        reduceMotionEnabled: false,
        platformOS: 'android',
      });
      mocks.flushEffects();
      expect(expandedStyle).toBe(initialStyle);
      expect(mocks.timingCalls[0].config).toMatchObject({ toValue: 1, useNativeDriver: true });

      mocks.beginRender();
      const collapsedStyle = useSubtaskLayoutTransition({
        isSubtask: false,
        subtasksExpanded: false,
        hasSubtasks: true,
        reduceMotionEnabled: false,
        platformOS: 'android',
      });
      mocks.flushEffects();
      expect(collapsedStyle).toBe(initialStyle);
      expect(mocks.animStopSpy).toHaveBeenCalledTimes(1);
      expect(mocks.timingCalls[1].config).toMatchObject({ toValue: 0, useNativeDriver: true });

      mocks.unmountHooks();
      expect(mocks.animStopSpy).toHaveBeenCalledTimes(2);

      mocks.resetHooks();
      mocks.timing.mockClear();
      mocks.beginRender();
      const iosParent = useSubtaskLayoutTransition({
        isSubtask: false,
        subtasksExpanded: true,
        hasSubtasks: true,
        reduceMotionEnabled: false,
        platformOS: 'ios',
      });
      mocks.flushEffects();
      expect(iosParent).toBeNull();
      expect(mocks.timing).not.toHaveBeenCalled();

      mocks.resetHooks();
      mocks.beginRender();
      expect(
        useSubtaskLayoutTransition({
          isSubtask: false,
          subtasksExpanded: true,
          hasSubtasks: true,
          reduceMotionEnabled: true,
          platformOS: 'android',
        }),
      ).toEqual({ paddingBottom: 4 });
    });

    it('tracks recently expanded parent IDs in useRecentSubtaskExpandTracker and clears them after the window', () => {
      vi.useFakeTimers();
      try {
        mocks.beginRender();
        const t1 = useRecentSubtaskExpandTracker(300);
        mocks.flushEffects();
        expect(t1.animatingParentIds.has('parent-1')).toBe(false);

        t1.markExpanded('parent-1');
        mocks.beginRender();
        expect(useRecentSubtaskExpandTracker(300).animatingParentIds.has('parent-1')).toBe(true);

        vi.advanceTimersByTime(300);
        mocks.beginRender();
        const t3 = useRecentSubtaskExpandTracker(300);
        expect(t3.animatingParentIds.has('parent-1')).toBe(false);

        t3.markExpanded('parent-2');
        mocks.unmountHooks();
        vi.advanceTimersByTime(300);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

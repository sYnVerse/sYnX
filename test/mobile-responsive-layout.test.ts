import { describe, it, expect, vi, beforeEach } from 'vitest';
import tabShellSource from '../mobile/src/navigation/TabShellScreens.tsx?raw';
import tasksScreenSource from '../mobile/src/screens/TasksScreen.tsx?raw';

const mocks = vi.hoisted(() => {
  const viewport = {
    width: 390,
    height: 844,
    insets: { top: 24, bottom: 20, left: 0, right: 0 },
  };

  let dimensionsListeners: Array<() => void> = [];
  const removeSpy = vi.fn();

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };

  function flattenStyle(style: unknown): Record<string, unknown> {
    if (!style) return {};
    if (Array.isArray(style)) {
      return Object.assign({}, ...style.map(flattenStyle));
    }
    if (typeof style === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(style)) {
        out[k] = v;
      }
      return out;
    }
    return {};
  }

  const reactNative = {
    View,
    Text,
    Platform: { OS: 'android' },
    useWindowDimensions: () => ({
      width: viewport.width,
      height: viewport.height,
      scale: 2,
      fontScale: 1,
    }),
    Dimensions: {
      addEventListener: (_type: 'change', handler: () => void) => {
        dimensionsListeners.push(handler);
        return {
          remove: () => {
            removeSpy();
            dimensionsListeners = dimensionsListeners.filter((h) => h !== handler);
          },
        };
      },
    },
    StyleSheet: {
      create: <T>(styles: T) => styles,
      flatten: flattenStyle,
      hairlineWidth: 0.5,
    },
  };

  const safeAreaContext = {
    useSafeAreaInsets: () => viewport.insets,
  };

  type HingeMock = { angle: number; status: 'closed' | 'partiallyOpen' | 'fullyOpen' | 'unknown' };
  let hingeListener: ((event: { hinge: HingeMock | null }) => void) | null = null;
  const hingeRemoveSpy = vi.fn();
  const expoHinge = {
    getHinge: vi.fn<() => HingeMock | null>(() => null),
    addHingeListener: vi.fn((listener: (event: { hinge: HingeMock | null }) => void) => {
      hingeListener = listener;
      return {
        remove: () => {
          hingeRemoveSpy();
          hingeListener = null;
        },
      };
    }),
  };

  let stateSlot: unknown = undefined;
  let stateInitialized = false;
  let lastCleanup: (() => void) | void = undefined;
  const resetHookState = () => {
    stateSlot = undefined;
    stateInitialized = false;
    if (typeof lastCleanup === 'function') {
      lastCleanup();
    }
    lastCleanup = undefined;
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
    useState: (initial: unknown) => {
      if (!stateInitialized) {
        stateSlot =
          typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
        stateInitialized = true;
      }
      const setState = (next: unknown) => {
        stateSlot =
          typeof next === 'function' ? Reflect.apply(next, undefined, [stateSlot]) : next;
      };
      return [stateSlot, setState] as const;
    },
    useEffect: (effect: () => void | (() => void)) => {
      if (!lastCleanup) {
        lastCleanup = effect();
      }
    },
    useMemo: <T>(factory: () => T) => factory(),
  };

  return {
    viewport,
    flattenStyle,
    reactNative,
    safeAreaContext,
    expoHinge,
    hingeRemoveSpy,
    emitHingeChange: (event: { hinge: HingeMock | null }) => {
      hingeListener?.(event);
    },
    resetHookState,
    unmountEffect: () => {
      if (typeof lastCleanup === 'function') {
        lastCleanup();
      }
      lastCleanup = undefined;
    },
    jsxRuntime,
    react,
    removeSpy,
    emitDimensionsChange: () => {
      for (const handler of [...dimensionsListeners]) {
        handler();
      }
    },
    getListenerCount: () => dimensionsListeners.length,
    resetListeners: () => {
      dimensionsListeners = [];
    },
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
vi.mock('expo-hinge', () => mocks.expoHinge);
vi.mock('../node_modules/expo-hinge', () => mocks.expoHinge);

import {
  computeResponsiveLayout,
  normalizeHingePayload,
  useResponsiveLayout,
} from '../mobile/src/hooks/useResponsiveLayout';
import { subscribeAppOrientation } from '../mobile/src/services/screenOrientation';
import { ScreenContainer } from '../mobile/src/components/ScreenContainer';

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

type El = { type: unknown; props: Record<string, unknown>; key: unknown };

function isEl(node: unknown): node is El {
  return (
    typeof node === 'object' &&
    node !== null &&
    'type' in node &&
    'props' in node &&
    typeof node.props === 'object' &&
    node.props !== null
  );
}

function findByTestID(node: unknown, testID: string): El | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findByTestID(child, testID);
      if (found) return found;
    }
    return null;
  }
  if (!isEl(node)) return null;
  if (node.props.testID === testID) return node;
  return findByTestID(node.props.children, testID);
}

describe('computeResponsiveLayout', () => {
  it('treats phone (390x844) and folded cover (360x800) as single-pane', () => {
    expect(computeResponsiveLayout({ width: 390, height: 844, hinge: null })).toEqual({
      width: 390,
      height: 844,
      isTwoPane: false,
      isWideTablet: false,
      isTabletop: false,
      paneGap: 0,
      hinge: null,
    });

    expect(computeResponsiveLayout({ width: 360, height: 800, hinge: null })).toEqual({
      width: 360,
      height: 800,
      isTwoPane: false,
      isWideTablet: false,
      isTabletop: false,
      paneGap: 0,
      hinge: null,
    });
  });

  it('enables two-pane with 24dp gutter on unfolded foldable (673x841)', () => {
    const layout = computeResponsiveLayout({
      width: 673,
      height: 841,
      hinge: { angle: 180, status: 'fullyOpen' },
    });

    expect(layout.isTwoPane).toBe(true);
    expect(layout.isWideTablet).toBe(false);
    expect(layout.isTabletop).toBe(false);
    expect(layout.paneGap).toBe(24);
  });

  it('enables isWideTablet on landscape tablet (1280x800)', () => {
    const layout = computeResponsiveLayout({
      width: 1280,
      height: 800,
      hinge: null,
    });

    expect(layout.isTwoPane).toBe(true);
    expect(layout.isWideTablet).toBe(true);
    expect(layout.isTabletop).toBe(false);
    expect(layout.paneGap).toBe(24);
  });

  it('detects tabletop posture only when partiallyOpen in landscape', () => {
    const landscapeHalfOpen = computeResponsiveLayout({
      width: 841,
      height: 673,
      hinge: { angle: 110, status: 'partiallyOpen' },
    });
    expect(landscapeHalfOpen.isTabletop).toBe(true);
    expect(landscapeHalfOpen.isTwoPane).toBe(true);

    const portraitHalfOpen = computeResponsiveLayout({
      width: 673,
      height: 841,
      hinge: { angle: 110, status: 'partiallyOpen' },
    });
    expect(portraitHalfOpen.isTabletop).toBe(false);
    expect(portraitHalfOpen.isTwoPane).toBe(true);

    const fullyOpenLandscape = computeResponsiveLayout({
      width: 841,
      height: 673,
      hinge: { angle: 180, status: 'fullyOpen' },
    });
    expect(fullyOpenLandscape.isTabletop).toBe(false);

    const nullHingeLandscape = computeResponsiveLayout({
      width: 841,
      height: 673,
      hinge: null,
    });
    expect(nullHingeLandscape.isTabletop).toBe(false);
  });

  it('respects exact breakpoint boundaries at 599/600 and 899/900', () => {
    const at599 = computeResponsiveLayout({ width: 599, height: 800, hinge: null });
    expect(at599.isTwoPane).toBe(false);
    expect(at599.isWideTablet).toBe(false);
    expect(at599.paneGap).toBe(0);

    const at600 = computeResponsiveLayout({ width: 600, height: 800, hinge: null });
    expect(at600.isTwoPane).toBe(true);
    expect(at600.isWideTablet).toBe(false);
    expect(at600.paneGap).toBe(24);

    const at899 = computeResponsiveLayout({ width: 899, height: 800, hinge: null });
    expect(at899.isTwoPane).toBe(true);
    expect(at899.isWideTablet).toBe(false);

    const at900 = computeResponsiveLayout({ width: 900, height: 800, hinge: null });
    expect(at900.isTwoPane).toBe(true);
    expect(at900.isWideTablet).toBe(true);
  });
});

describe('subscribeAppOrientation', () => {
  beforeEach(() => {
    mocks.reactNative.Platform.OS = 'android';
    mocks.resetListeners();
    vi.clearAllMocks();
  });

  it('re-evaluates on Dimensions change, deduplicates identical states, and cleans up', async () => {
    let currentDeviceType = DeviceType.PHONE;
    const getDeviceTypeAsync = vi.fn(async () => currentDeviceType);
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    const unsub = subscribeAppOrientation({
      platformOS: 'android',
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync,
      lockAsync,
      unlockAsync,
    });

    // Wait for initial async evaluation
    await vi.waitFor(() => expect(lockAsync).toHaveBeenCalledTimes(1));
    expect(lockAsync).toHaveBeenCalledWith(OrientationLock.PORTRAIT_UP);
    expect(mocks.getListenerCount()).toBe(1);

    // Minor resize while still folded PHONE -> deduplicated, no extra lockAsync call
    mocks.emitDimensionsChange();
    await vi.waitFor(() => expect(getDeviceTypeAsync).toHaveBeenCalledTimes(2));
    expect(lockAsync).toHaveBeenCalledTimes(1);
    expect(unlockAsync).not.toHaveBeenCalled();

    // Unfold to TABLET -> unlocks orientation
    currentDeviceType = DeviceType.TABLET;
    mocks.emitDimensionsChange();
    await vi.waitFor(() => expect(unlockAsync).toHaveBeenCalledTimes(1));

    // Rotate while still TABLET -> deduplicated, no extra unlockAsync call
    mocks.emitDimensionsChange();
    await vi.waitFor(() => expect(getDeviceTypeAsync).toHaveBeenCalledTimes(4));
    expect(unlockAsync).toHaveBeenCalledTimes(1);

    // Fold back to PHONE -> re-locks PORTRAIT_UP
    currentDeviceType = DeviceType.PHONE;
    mocks.emitDimensionsChange();
    await vi.waitFor(() => expect(lockAsync).toHaveBeenCalledTimes(2));

    // Cleanup removes Dimensions subscription
    unsub();
    expect(mocks.removeSpy).toHaveBeenCalledTimes(1);
    expect(mocks.getListenerCount()).toBe(0);
  });

  it('no-ops on web without registering a Dimensions listener or calling getDeviceTypeAsync', () => {
    mocks.reactNative.Platform.OS = 'web';
    const getDeviceTypeAsync = vi.fn().mockResolvedValue(DeviceType.PHONE);
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    const unsub = subscribeAppOrientation({
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync,
      lockAsync,
      unlockAsync,
    });

    expect(mocks.getListenerCount()).toBe(0);
    expect(getDeviceTypeAsync).not.toHaveBeenCalled();
    expect(lockAsync).not.toHaveBeenCalled();
    expect(unlockAsync).not.toHaveBeenCalled();

    expect(() => unsub()).not.toThrow();
    expect(mocks.removeSpy).not.toHaveBeenCalled();
  });

  it('skips lockAsync/unlockAsync if unsub() is called while getDeviceTypeAsync() is pending', async () => {
    let resolveDeviceType!: (value: number) => void;
    const getDeviceTypeAsync = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          resolveDeviceType = resolve;
        }),
    );
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    const unsub = subscribeAppOrientation({
      platformOS: 'android',
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync,
      lockAsync,
      unlockAsync,
    });

    await vi.waitFor(() => expect(getDeviceTypeAsync).toHaveBeenCalledTimes(1));
    unsub();
    resolveDeviceType(DeviceType.PHONE);
    await Promise.resolve();
    await Promise.resolve();

    expect(lockAsync).not.toHaveBeenCalled();
    expect(unlockAsync).not.toHaveBeenCalled();
    expect(mocks.removeSpy).toHaveBeenCalledTimes(1);
  });
});

describe('useResponsiveLayout and normalizeHingePayload', () => {
  beforeEach(() => {
    mocks.resetHookState();
    mocks.reactNative.Platform.OS = 'android';
    mocks.viewport.width = 841;
    mocks.viewport.height = 673;
    mocks.expoHinge.getHinge.mockReset();
    mocks.expoHinge.getHinge.mockReturnValue(null);
    mocks.expoHinge.addHingeListener.mockClear();
    mocks.hingeRemoveSpy.mockClear();
  });

  it('normalizes both HingeChangeEvent and direct Hinge payloads and rejects invalid values', () => {
    expect(normalizeHingePayload({ hinge: { angle: 115, status: 'partiallyOpen' } })).toEqual({
      angle: 115,
      status: 'partiallyOpen',
    });
    expect(normalizeHingePayload({ angle: 180, status: 'fullyOpen' })).toEqual({
      angle: 180,
      status: 'fullyOpen',
    });
    expect(normalizeHingePayload({ hinge: null })).toBeNull();
    expect(normalizeHingePayload(null)).toBeNull();
    expect(normalizeHingePayload({ hinge: { angle: NaN, status: 'partiallyOpen' } })).toBeNull();
    expect(normalizeHingePayload({ angle: 90, status: 'bogus' })).toBeNull();
  });

  it('handles real expo-hinge listener payload shape and updates tabletop state', () => {
    mocks.expoHinge.getHinge.mockReturnValue({ angle: 180, status: 'fullyOpen' });

    const initial = useResponsiveLayout({ expoHinge: mocks.expoHinge });
    expect(initial.hinge).toEqual({ angle: 180, status: 'fullyOpen' });
    expect(initial.isTabletop).toBe(false);
    expect(mocks.expoHinge.addHingeListener).toHaveBeenCalledTimes(1);

    // Emit real expo-hinge HingeChangeEvent shape: { hinge: { angle, status } }
    mocks.emitHingeChange({ hinge: { angle: 110, status: 'partiallyOpen' } });
    const updated = useResponsiveLayout({ expoHinge: mocks.expoHinge });
    expect(updated.hinge).toEqual({ angle: 110, status: 'partiallyOpen' });
    expect(updated.isTabletop).toBe(true);

    // Emit null hinge when window stops providing updates
    mocks.emitHingeChange({ hinge: null });
    const cleared = useResponsiveLayout({ expoHinge: mocks.expoHinge });
    expect(cleared.hinge).toBeNull();
    expect(cleared.isTabletop).toBe(false);

    // Unmount cleans up the hinge listener
    mocks.unmountEffect();
    expect(mocks.hingeRemoveSpy).toHaveBeenCalledTimes(1);
  });

  it('safely falls back to hinge: null on web or when expo-hinge throws', () => {
    mocks.reactNative.Platform.OS = 'web';
    const webLayout = useResponsiveLayout();
    expect(webLayout.hinge).toBeNull();
    expect(webLayout.isTabletop).toBe(false);

    mocks.resetHookState();
    mocks.reactNative.Platform.OS = 'android';
    mocks.expoHinge.getHinge.mockImplementation(() => {
      throw new Error('Native module missing');
    });
    mocks.expoHinge.addHingeListener.mockImplementation(() => {
      throw new Error('Native module missing');
    });

    const fallbackLayout = useResponsiveLayout({ expoHinge: mocks.expoHinge });
    expect(fallbackLayout.hinge).toBeNull();
    expect(fallbackLayout.isTabletop).toBe(false);
  });
});

describe('ScreenContainer', () => {
  beforeEach(() => {
    mocks.resetHookState();
    mocks.reactNative.Platform.OS = 'android';
    mocks.expoHinge.getHinge.mockReturnValue(null);
    mocks.viewport.width = 390;
    mocks.viewport.height = 844;
    mocks.viewport.insets = { top: 24, bottom: 20, left: 0, right: 0 };
  });

  it('preserves single-pane maxWidth on phones even when expandForTwoPane is true', () => {
    const el: unknown = ScreenContainer({
      maxWidth: 840,
      expandForTwoPane: true,
      children: 'Phone',
    });

    const inner = findByTestID(el, 'screen-container-inner');
    expect(inner).not.toBeNull();
    const innerStyle = mocks.flattenStyle(inner!.props.style);
    expect(innerStyle.maxWidth).toBe(840);
  });

  it('expands maxWidth to 1200 and applies horizontal safe-area insets on wide screens', () => {
    mocks.viewport.width = 1024;
    mocks.viewport.height = 768;
    mocks.viewport.insets = { top: 24, bottom: 20, left: 16, right: 16 };

    const el: unknown = ScreenContainer({
      maxWidth: 840,
      expandForTwoPane: true,
      children: 'Tablet',
    });

    expect(isEl(el)).toBe(true);
    const outerStyle = mocks.flattenStyle(isEl(el) ? el.props.style : undefined);
    expect(outerStyle.paddingLeft).toBe(16);
    expect(outerStyle.paddingRight).toBe(16);

    const inner = findByTestID(el, 'screen-container-inner');
    expect(inner).not.toBeNull();
    const innerStyle = mocks.flattenStyle(inner!.props.style);
    expect(innerStyle.maxWidth).toBe(1200);
  });

  it('preserves maxWidth when expandForTwoPane is false on wide screens', () => {
    mocks.viewport.width = 1024;
    mocks.viewport.height = 768;

    const el: unknown = ScreenContainer({
      maxWidth: 720,
      children: 'Centered',
    });

    const inner = findByTestID(el, 'screen-container-inner');
    expect(inner).not.toBeNull();
    const innerStyle = mocks.flattenStyle(inner!.props.style);
    expect(innerStyle.maxWidth).toBe(720);
  });
});

describe('two-pane TasksScreen Switch lists header button', () => {
  it('omits onSwitchLists in BottomTabNavigator during two-pane mode and keeps it on single-pane phones', () => {
    expect(tabShellSource).toMatch(
      /onSwitchLists=\{shell\.isTwoPane\s*\?\s*undefined\s*:\s*\(\)\s*=>\s*shell\.handleTabSwitch\(['"]lists['"]\)\}/,
    );
    expect(tabShellSource).not.toMatch(
      /onSwitchLists=\{\(\)\s*=>\s*shell\.handleTabSwitch\(['"]lists['"]\)\}/,
    );
  });

  it('conditionally renders the Switch lists button in TasksScreen only when onSwitchLists is provided', () => {
    expect(tasksScreenSource).toMatch(
      /\{onSwitchLists\s*\?\s*\(\s*<TouchableOpacity[\s\S]*?accessibilityLabel="Switch lists"[\s\S]*?<FolderKanban[\s\S]*?<\/TouchableOpacity>\s*\)\s*:\s*null\}/,
    );
  });
});

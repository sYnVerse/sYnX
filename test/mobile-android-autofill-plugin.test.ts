import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import mobileAppJson from '../mobile/app.json';
import { COMPOSE_DEFAULT_AUTOFILL_HIGHLIGHT } from '../mobile/src/utils/androidVisualPolish';
import { findFirst } from './helpers/jsxTree';

const require = createRequire(import.meta.url);

interface AndroidColorResourceXml {
  resources: {
    color?: Array<{ $: { name: string }; _: string }>;
  };
}

interface AndroidStyleResourceXml {
  resources: {
    style?: Array<{
      $: { name: string; parent?: string };
      item?: Array<{ $: { name: string }; _: string }>;
    }>;
  };
}

interface AutofillHighlightPluginModule {
  (config: Record<string, unknown>): Record<string, unknown>;
  AUTOFILL_HIGHLIGHT_RESOURCE_NAME: string;
  AUTOFILL_HIGHLIGHT_LIGHT_COLOR: string;
  AUTOFILL_HIGHLIGHT_DARK_COLOR: string;
  AUTOFILL_HIGHLIGHT_DRAWABLE_REF: string;
  buildAutofillHighlightDrawableXml: () => string;
  applyAutofillHighlightColor: (
    colorsXml: AndroidColorResourceXml,
    value: string,
  ) => AndroidColorResourceXml;
  applyAutofillHighlightStyle: (stylesXml: AndroidStyleResourceXml) => AndroidStyleResourceXml;
}

const withAndroidAutofillHighlight: AutofillHighlightPluginModule = require('../mobile/plugins/withAndroidAutofillHighlight.js');

const mocks = vi.hoisted(() => {
  type EffectSlot = { cleanup?: () => void };
  const hookSlots: any[] = [];
  let hookIdx = 0;
  let pendingEffects: Array<{ slotIndex: number; effect: () => void | (() => void) }> = [];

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
      const cleanup = item.effect();
      hookSlots[item.slotIndex] = {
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

  const listeners = new Map<string, Set<(enabled: boolean) => void>>();
  const removeSpies: Array<ReturnType<typeof vi.fn>> = [];
  let reduceTransparencyInitial = false;

  const AccessibilityInfo = {
    isReduceMotionEnabled: vi.fn(async () => false),
    isReduceTransparencyEnabled: vi.fn(async () => reduceTransparencyInitial),
    addEventListener: vi.fn((eventName: string, listener: (enabled: boolean) => void) => {
      let set = listeners.get(eventName);
      if (!set) {
        set = new Set();
        listeners.set(eventName, set);
      }
      set.add(listener);
      const remove = vi.fn(() => {
        set.delete(listener);
      });
      removeSpies.push(remove);
      return { remove };
    }),
  };

  const makeMockEl = (type: unknown, props: Record<string, unknown>): any => ({
    type,
    props,
    key: null,
  });
  const Text = (props: Record<string, unknown>) => makeMockEl(Text, props);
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
    useEffect: (effect: () => void | (() => void)) => {
      const idx = hookIdx++;
      if (idx >= hookSlots.length) {
        hookSlots[idx] = undefined;
      }
      pendingEffects.push({ slotIndex: idx, effect });
    },
    useMemo: <T>(factory: () => T): T => factory(),
    useCallback: <T>(fn: T): T => fn,
  };

  const reactNative = {
    Platform: { OS: 'android', Version: 34 },
    AccessibilityInfo,
    Appearance: {
      getColorScheme: () => 'dark',
      addChangeListener: () => ({ remove: () => {} }),
    },
    AppState: {
      currentState: 'active',
      addEventListener: () => ({ remove: () => {} }),
    },
    useColorScheme: () => 'dark',
  };

  return {
    beginRender,
    resetHooks,
    flushEffects,
    unmountHooks,
    listeners,
    removeSpies,
    setReduceTransparencyInitial: (v: boolean) => {
      reduceTransparencyInitial = v;
    },
    AccessibilityInfo,
    Text,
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
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
  },
}));
vi.mock('expo-status-bar', () => ({
  StatusBar: () => null,
}));

import { ThemeProvider } from '../mobile/src/context/ThemeContext';

describe('Android native autofill highlight plugin and ThemeProvider accessibility flags', () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.listeners.clear();
    mocks.removeSpies.length = 0;
    mocks.setReduceTransparencyInitial(false);
    mocks.AccessibilityInfo.isReduceMotionEnabled.mockClear();
    mocks.AccessibilityInfo.isReduceTransparencyEnabled.mockClear();
    mocks.AccessibilityInfo.addEventListener.mockClear();
  });

  it('registers ./plugins/withAndroidAutofillHighlight and generates rounded shape drawable XML', () => {
    expect(mobileAppJson.expo.plugins).toContain('./plugins/withAndroidAutofillHighlight');

    const drawableXml = withAndroidAutofillHighlight.buildAutofillHighlightDrawableXml();
    expect(drawableXml).toContain('@color/synx_autofill_highlight');
    expect(drawableXml).toContain('android:radius="8dp"');
    expect(withAndroidAutofillHighlight.AUTOFILL_HIGHLIGHT_LIGHT_COLOR).not.toBe(
      COMPOSE_DEFAULT_AUTOFILL_HIGHLIGHT,
    );
    expect(withAndroidAutofillHighlight.AUTOFILL_HIGHLIGHT_DARK_COLOR).not.toBe(
      COMPOSE_DEFAULT_AUTOFILL_HIGHLIGHT,
    );
  });

  it('writes day/night synx_autofill_highlight colors and AppTheme android:autofilledHighlight item', () => {
    const lightColors = withAndroidAutofillHighlight.applyAutofillHighlightColor(
      { resources: {} },
      withAndroidAutofillHighlight.AUTOFILL_HIGHLIGHT_LIGHT_COLOR,
    );
    expect(lightColors.resources.color).toContainEqual({
      $: { name: 'synx_autofill_highlight' },
      _: '#1F4F46E5',
    });

    const darkColors = withAndroidAutofillHighlight.applyAutofillHighlightColor(
      { resources: {} },
      withAndroidAutofillHighlight.AUTOFILL_HIGHLIGHT_DARK_COLOR,
    );
    expect(darkColors.resources.color).toContainEqual({
      $: { name: 'synx_autofill_highlight' },
      _: '#386366F1',
    });

    const styles = withAndroidAutofillHighlight.applyAutofillHighlightStyle({
      resources: {
        style: [
          {
            $: { name: 'AppTheme', parent: 'Theme.AppCompat.DayNight.NoActionBar' },
            item: [],
          },
        ],
      },
    });
    const appTheme = styles.resources.style?.find((s) => s.$.name === 'AppTheme');
    expect(appTheme?.item).toContainEqual({
      $: { name: 'android:autofilledHighlight' },
      _: '@drawable/synx_autofill_highlight',
    });
  });

  it('subscribes to reduceTransparencyEnabled and exposes autofillHighlightColor from ThemeProvider', async () => {
    mocks.setReduceTransparencyInitial(true);
    mocks.beginRender();
    void ThemeProvider({ children: mocks.Text({ children: 'Child' }) });
    mocks.flushEffects();
    await Promise.resolve();

    expect(mocks.AccessibilityInfo.isReduceTransparencyEnabled).toHaveBeenCalledTimes(1);
    expect(mocks.AccessibilityInfo.addEventListener).toHaveBeenCalledWith(
      'reduceTransparencyChanged',
      expect.any(Function),
    );

    mocks.beginRender();
    const tree = ThemeProvider({ children: mocks.Text({ children: 'Child' }) });
    const providerEl = findFirst(
      tree,
      (el) => Boolean(el.props.value) && typeof el.props.value === 'object',
    );
    expect(providerEl?.props.value).toMatchObject({
      reduceTransparencyEnabled: true,
      autofillHighlightColor: 'rgba(99, 102, 241, 0.22)',
    });

    for (const listener of mocks.listeners.get('reduceTransparencyChanged') ?? []) {
      listener(false);
    }
    mocks.beginRender();
    const updatedTree = ThemeProvider({ children: mocks.Text({ children: 'Child' }) });
    const updatedProvider = findFirst(
      updatedTree,
      (el) => Boolean(el.props.value) && typeof el.props.value === 'object',
    );
    expect(updatedProvider?.props.value).toMatchObject({
      reduceTransparencyEnabled: false,
    });

    mocks.unmountHooks();
    expect(mocks.removeSpies.some((spy) => spy.mock.calls.length > 0)).toBe(true);
  });
});

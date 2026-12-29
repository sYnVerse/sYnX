import { describe, it, expect, vi, beforeEach } from 'vitest';
import { type El, findFirst, collectText, flattenStyle } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  const storage = new Map<string, string>();
  const state = { failReads: false };
  const asyncStorage = {
    default: {
      getItem: vi.fn(async (k: string) => {
        if (state.failReads) throw new Error('storage unavailable');
        return storage.get(k) ?? null;
      }),
      setItem: vi.fn(async (k: string, v: string) => {
        storage.set(k, v);
      }),
      removeItem: vi.fn(async (k: string) => {
        storage.delete(k);
      }),
    },
  };

  let hookStates: any[] = [];
  let hookIndex = 0;
  let isRendering = false;
  let needsRerender = false;

  const resetHookState = () => {
    hookStates = [];
    hookIndex = 0;
    isRendering = false;
    needsRerender = false;
  };
  const beginRender = () => {
    hookIndex = 0;
    isRendering = true;
    needsRerender = false;
  };
  const endRender = () => {
    isRendering = false;
    return needsRerender;
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const scrollToSpy = vi.fn();

  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        const isInitFn = (value: T | (() => T)): value is () => T => typeof value === 'function';
        hookStates[idx] = isInitFn(initial) ? initial() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const isUpdater = (value: T | ((prev: T) => T)): value is (prev: T) => T =>
          typeof value === 'function';
        hookStates[idx] = isUpdater(next) ? next(hookStates[idx]) : next;
        if (isRendering) {
          needsRerender = true;
        }
      };
      return [hookStates[idx], setState] as const;
    },
    useRef: <T>(initial: T): { current: T } => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx];
    },
    useId: (): string => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = `modal-id-${idx}`;
      }
      return hookStates[idx];
    },
    useSyncExternalStore: <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ): T => getSnapshot(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
      const idx = hookIndex++;
      const prev: unknown = hookStates[idx];
      const prevDeps =
        prev && typeof prev === 'object' && 'deps' in prev && Array.isArray(prev.deps)
          ? prev.deps
          : undefined;
      const changed =
        !prevDeps ||
        !deps ||
        deps.length !== prevDeps.length ||
        deps.some((d, i) => !Object.is(d, prevDeps[i]));
      if (changed) {
        hookStates[idx] = { deps };
        effect();
      }
    },
  };
  react.default = react;

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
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
  const SafeAreaView = function SafeAreaView() {
    return null;
  };
  const IconMock = function IconMock() {
    return null;
  };

  const primitives = new Set<unknown>([
    View,
    Text,
    TouchableOpacity,
    ScrollView,
    Modal,
    KeyboardAvoidingView,
    SafeAreaView,
    IconMock,
  ]);

  function flattenStyleMock(style: unknown): Record<string, unknown> {
    if (!style) return {};
    if (Array.isArray(style)) {
      return Object.assign({}, ...style.map(flattenStyleMock));
    }
    if (typeof style === 'object') {
      return Object.fromEntries(Object.entries(style));
    }
    return {};
  }

  const reactNative = {
    View,
    Text,
    TouchableOpacity,
    ScrollView,
    Modal,
    KeyboardAvoidingView,
    Platform: { OS: 'ios' as 'ios' | 'android' | 'web' },
    StyleSheet: {
      create: <T>(styles: T) => styles,
      flatten: flattenStyleMock,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    },
  };

  const safeAreaContext = {
    SafeAreaView,
  };

  const expoHaptics = {
    ImpactFeedbackStyle: { Light: 'light' },
    impactAsync: vi.fn().mockResolvedValue(undefined),
  };

  const lucideIcons = {
    Archive: IconMock,
    CheckSquare: IconMock,
    GripVertical: IconMock,
    Sparkles: IconMock,
    Timer: IconMock,
    Wand2: IconMock,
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
    onAccent: '#E0E7FF',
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
    storage,
    state,
    asyncStorage,
    resetHookState,
    beginRender,
    endRender,
    jsxRuntime,
    react,
    reactNative,
    safeAreaContext,
    expoHaptics,
    lucideIcons,
    theme,
    primitives,
    flattenStyle: flattenStyleMock,
    scrollToSpy,
    View,
    Text,
    TouchableOpacity,
    ScrollView,
    Modal,
  };
});

vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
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
vi.mock('expo-haptics', () => mocks.expoHaptics);
vi.mock('lucide-react-native', () => mocks.lucideIcons);
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: mocks.theme,
    hapticsEnabled: false,
  }),
}));

import { MOBILE_VERSION } from '../mobile/src/constants/changelog';
import {
  WELCOME_COMPLETED_KEY,
  completeWelcomeForNewInstall,
  isWelcomeSettled,
  markWelcomeCompleted,
  subscribeWelcomeSettled,
  shouldShowWelcomeTutorial,
  waitUntilWelcomeSettled,
} from '../mobile/src/services/welcomeTutorial';
import { WelcomeTutorialModal } from '../mobile/src/components/WelcomeTutorialModal';

const CHANGELOG_KEY = 'last_seen_changelog_version';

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

function asEl(node: unknown, label: string): El {
  if (!isEl(node)) {
    throw new Error(`Expected ${label} element`);
  }
  return node;
}

function expandTree(node: unknown): unknown {
  if (node == null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(expandTree);
  if (!isEl(node)) return node;
  if (typeof node.type === 'function' && !mocks.primitives.has(node.type)) {
    const rendered = Reflect.apply(node.type, undefined, [node.props]);
    return expandTree(rendered);
  }
  if (node.props.children !== undefined) {
    return {
      ...node,
      props: {
        ...node.props,
        children: expandTree(node.props.children),
      },
    };
  }
  return node;
}

function renderModal(props: {
  visible: boolean;
  onComplete: () => void;
  onDismiss?: () => void;
}): El {
  let raw: El;
  let pass = 0;
  do {
    mocks.beginRender();
    raw = asEl(WelcomeTutorialModal(props), 'WelcomeTutorialModal');
    pass++;
  } while (mocks.endRender() && pass < 5);

  const expanded = asEl(expandTree(raw), 'expanded WelcomeTutorialModal');
  const scrollView = findFirst(expanded, (el) => el.type === mocks.ScrollView);
  if (scrollView?.props.ref && typeof scrollView.props.ref === 'object') {
    Object.assign(scrollView.props.ref, {
      current: {
        scrollTo: mocks.scrollToSpy,
      },
    });
  }
  return expanded;
}

function callHandler(el: El | null, propName: string, ...args: unknown[]) {
  const fn = el?.props[propName];
  expect(typeof fn).toBe('function');
  if (typeof fn === 'function') {
    Reflect.apply(fn, el?.props, args);
  }
}

describe('welcome tour storage (issue 197)', () => {
  beforeEach(() => {
    mocks.storage.clear();
    mocks.state.failReads = false;
    mocks.asyncStorage.default.setItem.mockClear();
  });

  it('shows the tour on a fresh install', async () => {
    expect(await shouldShowWelcomeTutorial()).toBe(true);
    expect(await isWelcomeSettled()).toBe(false);
  });

  it('does not show again once skipped or finished', async () => {
    await markWelcomeCompleted();
    expect(mocks.storage.get(WELCOME_COMPLETED_KEY)).toBe('1');
    expect(await shouldShowWelcomeTutorial()).toBe(false);
    expect(await isWelcomeSettled()).toBe(true);
  });

  it("skips the tour for upgrades that already saw What's New, and records it", async () => {
    mocks.storage.set(CHANGELOG_KEY, '3.9.0');
    expect(await shouldShowWelcomeTutorial()).toBe(false);
    expect(mocks.storage.get(WELCOME_COMPLETED_KEY)).toBe('1');
  });

  it("marking the tour done on its own does not touch the What's New version", async () => {
    await markWelcomeCompleted();
    expect(mocks.storage.has(CHANGELOG_KEY)).toBe(false);
  });

  it("a new install that finishes the tour does not also get What's New for this version", async () => {
    expect(await shouldShowWelcomeTutorial()).toBe(true);
    await completeWelcomeForNewInstall();
    expect(mocks.storage.get(WELCOME_COMPLETED_KEY)).toBe('1');
    expect(mocks.storage.get(CHANGELOG_KEY)).toBe(MOBILE_VERSION);
    expect(await shouldShowWelcomeTutorial()).toBe(false);
  });

  it("an upgrade never gets the automatic tour and keeps its older What's New version, so What's New still shows", async () => {
    mocks.storage.set(CHANGELOG_KEY, 'v4.0.1');
    expect(await shouldShowWelcomeTutorial()).toBe(false);
    expect(mocks.storage.get(CHANGELOG_KEY)).toBe('v4.0.1');
    expect(mocks.storage.get(CHANGELOG_KEY)).not.toBe(MOBILE_VERSION);
  });

  it('fails open when storage cannot be read, so the tour never blocks the app', async () => {
    mocks.state.failReads = true;
    expect(await isWelcomeSettled()).toBe(true);
    expect(await shouldShowWelcomeTutorial()).toBe(false);
  });

  it('notifies subscribers when the tour is marked done, and stops after unsubscribe', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeWelcomeSettled(listener);
    await markWelcomeCompleted();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    await completeWelcomeForNewInstall();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('waitUntilWelcomeSettled resolves on the completion event, without polling', async () => {
    vi.useFakeTimers();
    try {
      let resolved = false;
      const wait = waitUntilWelcomeSettled();
      void wait.settled.then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(resolved).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      const readsBefore = mocks.asyncStorage.default.getItem.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(mocks.asyncStorage.default.getItem.mock.calls.length).toBe(readsBefore);

      await completeWelcomeForNewInstall();
      await wait.settled;
      expect(resolved).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waitUntilWelcomeSettled resolves right away when the tour is already done', async () => {
    mocks.storage.set(WELCOME_COMPLETED_KEY, '1');
    await expect(waitUntilWelcomeSettled().settled).resolves.toBeUndefined();
  });

  it('cancel stops waiting and drops the listener', async () => {
    const wait = waitUntilWelcomeSettled();
    wait.cancel();
    await expect(wait.settled).resolves.toBeUndefined();
  });
});

describe('WelcomeTutorialModal', () => {
  beforeEach(() => {
    mocks.resetHookState();
    mocks.scrollToSpy.mockClear();
  });

  it('forwards modal visibility and onDismiss to the underlying Modal', () => {
    const onComplete = vi.fn();
    const onDismiss = vi.fn();

    const hiddenTree = renderModal({ visible: false, onComplete, onDismiss });
    const hiddenModal = findFirst(hiddenTree, (el) => el.type === mocks.Modal);
    expect(hiddenModal).not.toBeNull();
    expect(hiddenModal!.props.visible).toBe(false);
    expect(hiddenModal!.props.onDismiss).toBe(onDismiss);

    const visibleTree = renderModal({ visible: true, onComplete, onDismiss });
    const visibleModal = findFirst(visibleTree, (el) => el.type === mocks.Modal);
    expect(visibleModal).not.toBeNull();
    expect(visibleModal!.props.visible).toBe(true);
  });

  it('progresses through all 6 slides and invokes onComplete on Get started', () => {
    const onComplete = vi.fn();

    // Initial render + layout measurement so ScrollView renders all slides
    let tree = renderModal({ visible: true, onComplete });
    const card = findFirst(tree, (el) => el.props.accessibilityLabel === 'Welcome tutorial');
    expect(card).not.toBeNull();
    callHandler(card, 'onLayout', {
      nativeEvent: { layout: { width: 360 } },
    });

    tree = renderModal({ visible: true, onComplete });
    const scrollView = findFirst(tree, (el) => el.type === mocks.ScrollView);
    expect(scrollView).not.toBeNull();
    expect(scrollView!.props.accessibilityLabel).toBe('Welcome slide 1 of 6');
    expect(collectText(scrollView)).toContain('Welcome to sYnX');
    expect(collectText(scrollView)).toContain('You are all set');

    for (let step = 1; step < 6; step++) {
      const nextBtn = findFirst(tree, (el) => el.props.accessibilityLabel === 'Next slide');
      expect(nextBtn).not.toBeNull();
      expect(collectText(nextBtn)).toContain('Next');
      callHandler(nextBtn, 'onPress');
      expect(mocks.scrollToSpy).toHaveBeenLastCalledWith({ x: step * 360, animated: true });

      tree = renderModal({ visible: true, onComplete });
      const updatedScroll = findFirst(tree, (el) => el.type === mocks.ScrollView);
      expect(updatedScroll!.props.accessibilityLabel).toBe(`Welcome slide ${step + 1} of 6`);
    }

    expect(onComplete).not.toHaveBeenCalled();

    const getStartedBtn = findFirst(tree, (el) => el.props.accessibilityLabel === 'Get started');
    expect(getStartedBtn).not.toBeNull();
    expect(collectText(getStartedBtn)).toContain('Get started');
    callHandler(getStartedBtn, 'onPress');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('invokes onComplete immediately when Skip or Android back is triggered', () => {
    const onComplete = vi.fn();
    const tree = renderModal({ visible: true, onComplete });

    const skipBtn = findFirst(
      tree,
      (el) => el.props.accessibilityLabel === 'Skip welcome tutorial',
    );
    expect(skipBtn).not.toBeNull();
    callHandler(skipBtn, 'onPress');
    expect(onComplete).toHaveBeenCalledTimes(1);

    const modal = findFirst(tree, (el) => el.type === mocks.Modal);
    callHandler(modal, 'onRequestClose');
    expect(onComplete).toHaveBeenCalledTimes(2);
  });

  it('uses theme.onAccent for the primary button text', () => {
    const tree = renderModal({ visible: true, onComplete: vi.fn() });
    const nextBtn = findFirst(tree, (el) => el.props.accessibilityLabel === 'Next slide');
    expect(nextBtn).not.toBeNull();
    const btnText = findFirst(nextBtn, (el) => el.type === mocks.Text);
    expect(btnText).not.toBeNull();
    const textStyle = flattenStyle(btnText!.props.style);
    expect(textStyle.color).toBe(mocks.theme.onAccent);
    expect(textStyle.color).not.toBe('#FFFFFF');
  });

  it('resets back to the first slide and scrolls to x=0 when reopened', () => {
    const onComplete = vi.fn();
    let tree = renderModal({ visible: true, onComplete });
    const card = findFirst(tree, (el) => el.props.accessibilityLabel === 'Welcome tutorial');
    callHandler(card, 'onLayout', {
      nativeEvent: { layout: { width: 360 } },
    });

    tree = renderModal({ visible: true, onComplete });
    const nextBtn = findFirst(tree, (el) => el.props.accessibilityLabel === 'Next slide');
    callHandler(nextBtn, 'onPress');

    tree = renderModal({ visible: true, onComplete });
    expect(findFirst(tree, (el) => el.type === mocks.ScrollView)!.props.accessibilityLabel).toBe(
      'Welcome slide 2 of 6',
    );

    // Close and reopen
    renderModal({ visible: false, onComplete });
    mocks.scrollToSpy.mockClear();
    tree = renderModal({ visible: true, onComplete });

    expect(findFirst(tree, (el) => el.type === mocks.ScrollView)!.props.accessibilityLabel).toBe(
      'Welcome slide 1 of 6',
    );
    expect(mocks.scrollToSpy).toHaveBeenCalledWith({ x: 0, animated: false });
  });
});

import type { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReleaseNote } from '../mobile/src/shared/changelog';

// Covers Issue #351: What's New modal symmetric vertical sizing, safe-area
// inset responsiveness, pinned header/footer, and short/long ScrollView layout.

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    writable: true,
    configurable: true,
  });

  const viewport = {
    windowHeight: 840,
    windowWidth: 390,
    insets: { top: 36, bottom: 24, left: 0, right: 0 },
  };

  const Modal = function Modal() {
    return null;
  };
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
  const KeyboardAvoidingView = function KeyboardAvoidingView() {
    return null;
  };
  const X = function X() {
    return null;
  };
  const Sparkles = function Sparkles() {
    return null;
  };
  const Snowflake = function Snowflake() {
    return null;
  };

  function flattenStyle(style: unknown): Record<string, any> {
    if (!style) return {};
    if (Array.isArray(style)) {
      return Object.assign({}, ...style.map(flattenStyle));
    }
    if (typeof style === 'object') {
      return style as Record<string, any>;
    }
    return {};
  }

  const reactNative = {
    Modal,
    View,
    Text,
    TouchableOpacity,
    ScrollView,
    KeyboardAvoidingView,
    Platform: { OS: 'android' },
    useWindowDimensions: () => ({
      width: viewport.windowWidth,
      height: viewport.windowHeight,
      scale: 2,
      fontScale: 1,
    }),
    StyleSheet: {
      create: <T>(styles: T) => styles,
      flatten: flattenStyle,
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
    },
  };

  const safeAreaContext = {
    useSafeAreaInsets: () => viewport.insets,
  };

  const lucide = { X, Sparkles, Snowflake };

  const themeContext = {
    useTheme: () => ({
      theme: {
        bg: '#0F172A',
        surface: '#1E293B',
        cardBg: '#1E293B',
        cardBorder: 'rgba(255, 255, 255, 0.08)',
        inputBorder: 'rgba(255, 255, 255, 0.1)',
        textPrimary: '#F8FAFC',
        textMuted: '#94A3B8',
        accent: '#6366F1',
        accentLight: 'rgba(99, 102, 241, 0.15)',
        badgeSuccessBg: 'rgba(16, 185, 129, 0.2)',
        badgeSuccessFg: '#6EE7B7',
        badgeSuccessBorder: 'rgba(52, 211, 153, 0.45)',
      },
    }),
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
    useId: () => 'changelog-modal-id',
    useEffect: () => {},
    useSyncExternalStore: <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ): T => getSnapshot(),
  };

  return {
    viewport,
    flattenStyle,
    reactNative,
    safeAreaContext,
    lucide,
    themeContext,
    jsxRuntime,
    react,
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
vi.mock('lucide-react-native', () => mocks.lucide);
vi.mock('../node_modules/lucide-react-native', () => mocks.lucide);
vi.mock('../mobile/src/context/ThemeContext', () => mocks.themeContext);

import { ChangelogModal, getChangelogModalLayout } from '../mobile/src/components/ChangelogModal';
import { MobileModal } from '../mobile/src/components/MobileModal';
import { MOBILE_CHANGELOG } from '../mobile/src/constants/changelog';

const { View, TouchableOpacity, ScrollView, Modal } = mocks.reactNative;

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

function asEl(node: unknown, label = 'element'): El {
  if (!isEl(node)) {
    throw new Error(`Expected rendered ${label}`);
  }
  return node;
}

function asElArray(children: unknown): El[] {
  if (!Array.isArray(children)) {
    throw new Error('Expected children array');
  }
  return children.filter(isEl);
}

function walk(node: unknown, visit: (el: El) => void): void {
  if (
    node == null ||
    typeof node === 'boolean' ||
    typeof node === 'string' ||
    typeof node === 'number'
  ) {
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (!isEl(node)) return;
  visit(node);
  walk(node.props.children, visit);
}

function findAll(tree: unknown, pred: (el: El) => boolean): El[] {
  const found: El[] = [];
  walk(tree, (el) => {
    if (pred(el)) found.push(el);
  });
  return found;
}

function collectText(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (isEl(node)) {
    return collectText(node.props.children);
  }
  return '';
}

function renderChangelogModal(props: Partial<ComponentProps<typeof ChangelogModal>> = {}) {
  const onClose = vi.fn();
  const root = asEl(
    ChangelogModal({
      visible: true,
      onClose,
      ...props,
    }),
    'ChangelogModal root',
  );
  const modalTree =
    root.type === MobileModal
      ? asEl(
          MobileModal({
            visible: true,
            onRequestClose: onClose,
            children: null,
            ...root.props,
          }),
          'MobileModal tree',
        )
      : root;
  return { root, modalTree, onClose };
}

function press(el: El | undefined): void {
  const onPress = el?.props.onPress;
  if (typeof onPress !== 'function') {
    throw new Error('Expected element to have an onPress handler');
  }
  onPress();
}

beforeEach(() => {
  mocks.viewport.windowHeight = 840;
  mocks.viewport.windowWidth = 390;
  mocks.viewport.insets = { top: 36, bottom: 24, left: 0, right: 0 };
});

describe('getChangelogModalLayout (#351)', () => {
  it('expands to ~80% of usable viewport height with symmetric top and bottom buffers on gesture-nav Android', () => {
    const layout = getChangelogModalLayout({
      windowHeight: 840,
      insetTop: 36,
      insetBottom: 24,
    });

    expect(layout.usableHeight).toBe(780);
    expect(layout.maxHeight).toBe(624);
    expect(layout.maxHeight / layout.usableHeight).toBeGreaterThanOrEqual(0.75);
    expect(layout.maxHeight / layout.usableHeight).toBeLessThanOrEqual(0.82);

    // Effective top/bottom clearances include MobileModal's 16dp centerOverlay padding.
    const topClearance = 16 + layout.marginTop;
    const bottomClearance = 16 + layout.marginBottom;
    expect(topClearance).toBe(36);
    expect(bottomClearance).toBe(24);
    const remainingBuffer = (layout.usableHeight - layout.maxHeight) / 2;
    expect(remainingBuffer).toBe(78);
  });

  it('respects Android 3-button navigation bar insets without compressing modal below 75% of usable height', () => {
    const layout = getChangelogModalLayout({
      windowHeight: 800,
      insetTop: 24,
      insetBottom: 48,
    });

    expect(layout.usableHeight).toBe(728);
    expect(layout.maxHeight).toBe(582);
    expect(layout.marginTop).toBe(8);
    expect(layout.marginBottom).toBe(32);
    expect(16 + layout.marginBottom).toBe(48);
  });

  it('scales proportionally between compact and tall Android screens', () => {
    const compact = getChangelogModalLayout({
      windowHeight: 640,
      insetTop: 24,
      insetBottom: 48,
    });
    const tall = getChangelogModalLayout({
      windowHeight: 960,
      insetTop: 48,
      insetBottom: 24,
    });

    expect(compact.maxHeight).toBe(454);
    expect(tall.maxHeight).toBe(710);
    expect(tall.maxHeight).toBeGreaterThan(compact.maxHeight);
  });

  it('handles zero or negative insets while preserving MobileModal overlay padding', () => {
    const layout = getChangelogModalLayout({
      windowHeight: 800,
      insetTop: 0,
      insetBottom: -4,
    });

    expect(layout.marginTop).toBe(0);
    expect(layout.marginBottom).toBe(0);
    expect(layout.usableHeight).toBe(800);
    expect(layout.maxHeight).toBe(640);
  });
});

describe('ChangelogModal layout and rendering (#351)', () => {
  it('renders long changelogs with pinned header/footer, expanded maxHeight, and visible vertical scroll indicator', () => {
    mocks.viewport.windowHeight = 900;
    mocks.viewport.insets = { top: 40, bottom: 48, left: 0, right: 0 };

    const { root, modalTree } = renderChangelogModal();
    expect(root.type).toBe(MobileModal);
    expect(root.props.presentation).toBe('center');
    expect(root.props.statusBarTranslucent).toBe(true);

    const contentStyle = mocks.flattenStyle(root.props.contentStyle);
    expect(contentStyle.maxWidth).toBe(440);
    expect(contentStyle.marginTop).toBe(24);
    expect(contentStyle.marginBottom).toBe(32);
    // Usable height: 900 - 40 - 48 = 812 => 80% = 650
    expect(contentStyle.maxHeight).toBe(650);

    const modalCard = asEl(root.props.children, 'modalCard');
    expect(modalCard.type).toBe(View);
    const cardStyle = mocks.flattenStyle(modalCard.props.style);
    expect(cardStyle.maxHeight).toBe(650);
    expect(cardStyle.height).toBeUndefined();
    expect(cardStyle.minHeight).toBeUndefined();
    expect(cardStyle.flexShrink).toBe(1);

    // Header and footer sit outside ScrollView with flexShrink: 0 so they stay pinned.
    const cardChildren = asElArray(modalCard.props.children);
    expect(cardChildren).toHaveLength(3);
    const [headerEl, scrollEl, footerEl] = cardChildren;
    expect(headerEl.type).toBe(View);
    expect(scrollEl.type).toBe(ScrollView);
    expect(footerEl.type).toBe(TouchableOpacity);

    expect(mocks.flattenStyle(headerEl.props.style).flexShrink).toBe(0);
    expect(mocks.flattenStyle(footerEl.props.style).flexShrink).toBe(0);
    expect(collectText(headerEl)).toContain("What's new?");
    expect(collectText(footerEl)).toContain('Got it!');

    // ScrollView sizes flexibly without a hardcoded pixel maxHeight cap or flex: 1 collapse.
    const scrollStyle = mocks.flattenStyle(scrollEl.props.style);
    expect(scrollStyle.flexShrink).toBe(1);
    expect(scrollStyle.flexGrow).toBe(0);
    expect(scrollStyle.flex).toBeUndefined();
    expect(scrollStyle.maxHeight).toBeUndefined();
    expect(scrollEl.props.showsVerticalScrollIndicator).toBe(true);

    // All releases in MOBILE_CHANGELOG render inside ScrollView.
    const renderedText = collectText(scrollEl);
    for (const release of MOBILE_CHANGELOG) {
      expect(renderedText).toContain(release.version);
    }

    // Native Modal receives statusBarTranslucent=true.
    expect(modalTree.type).toBe(Modal);
    expect(modalTree.props.statusBarTranslucent).toBe(true);
  });

  it('renders short changelogs cleanly without collapsing ScrollView or forcing tall dead space', () => {
    const shortReleases: ReleaseNote[] = [
      {
        version: 'v5.0.0',
        date: '2026-12-10',
        changes: [{ type: 'NEW', text: 'Single short entry.' }],
      },
    ];

    const { root } = renderChangelogModal({ releases: shortReleases });
    const modalCard = asEl(root.props.children, 'modalCard');
    const cardStyle = mocks.flattenStyle(modalCard.props.style);
    expect(cardStyle.height).toBeUndefined();
    expect(cardStyle.minHeight).toBeUndefined();
    expect(cardStyle.maxHeight).toBe(624);

    const [, scrollEl] = asElArray(modalCard.props.children);
    const scrollStyle = mocks.flattenStyle(scrollEl.props.style);
    expect(scrollStyle.flex).toBeUndefined();
    expect(scrollStyle.flexGrow).toBe(0);
    expect(scrollStyle.flexShrink).toBe(1);
    expect(collectText(scrollEl)).toContain('v5.0.0');
    expect(collectText(scrollEl)).toContain('Single short entry.');
  });

  it('updates modal sizing when window dimensions and safe-area insets change', () => {
    mocks.viewport.windowHeight = 640;
    mocks.viewport.insets = { top: 24, bottom: 48, left: 0, right: 0 };
    const compact = renderChangelogModal();
    expect(mocks.flattenStyle(compact.root.props.contentStyle).maxHeight).toBe(454);

    mocks.viewport.windowHeight = 960;
    mocks.viewport.insets = { top: 48, bottom: 24, left: 0, right: 0 };
    const tall = renderChangelogModal();
    expect(mocks.flattenStyle(tall.root.props.contentStyle).maxHeight).toBe(710);
  });

  it('keeps backdrop outside-tap dismissal, close button, and Got it button wired', () => {
    const { modalTree, onClose } = renderChangelogModal();
    const touchables = findAll(modalTree, (el) => el.type === TouchableOpacity);

    const backdrop = touchables.find((el) => el.props.accessibilityLabel === 'Dismiss');
    const closeBtn = touchables.find((el) => el.props.accessibilityLabel === 'Close');
    const gotItBtn = touchables.find((el) => el.props.accessibilityLabel === 'Got it');

    expect(backdrop).toBeDefined();
    expect(closeBtn).toBeDefined();
    expect(gotItBtn).toBeDefined();

    press(backdrop);
    press(closeBtn);
    press(gotItBtn);
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});

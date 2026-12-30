import { describe, it, expect, vi, beforeEach } from 'vitest';
import { collectText, findAll, findFirst, flattenStyle, type El } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  let hookStates: unknown[] = [];
  let hookIndex = 0;
  let idCounter = 0;
  let effectCleanups: (() => void)[] = [];

  const viewport = {
    windowHeight: 840,
    windowWidth: 390,
    insets: { top: 36, bottom: 24, left: 0, right: 0 },
  };

  const resetHookState = () => {
    for (const cleanup of effectCleanups) {
      cleanup();
    }
    effectCleanups = [];
    hookStates = [];
    hookIndex = 0;
    idCounter = 0;
  };
  const beginRender = () => {
    hookIndex = 0;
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
  const ScrollView = function ScrollView() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const KeyboardAvoidingView = function KeyboardAvoidingView() {
    return null;
  };

  const primitives = new Set<unknown>([
    Modal,
    View,
    Text,
    ScrollView,
    TouchableOpacity,
    KeyboardAvoidingView,
  ]);

  const react = {
    Fragment: Symbol.for('react.fragment'),
    createElement: (
      type: unknown,
      props: Record<string, unknown> | null,
      ...children: unknown[]
    ) => {
      const flatChildren =
        children.length === 1 ? children[0] : children.length === 0 ? undefined : children;
      const mergedProps =
        flatChildren !== undefined
          ? { ...(props ?? {}), children: flatChildren }
          : { ...(props ?? {}) };
      if (typeof type === 'function' && !primitives.has(type)) {
        return Reflect.apply(type, undefined, [mergedProps]);
      }
      return { type, props: mergedProps };
    },
    useState: (initial: unknown): [unknown, (next: unknown) => void] => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] =
          typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
      }
      const setState = (next: unknown) => {
        hookStates[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [hookStates[idx]]) : next;
      };
      return [hookStates[idx], setState];
    },
    useRef: (initial: unknown): unknown => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx];
    },
    useId: (): string => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = `modal-id-${++idCounter}`;
      }
      return typeof hookStates[idx] === 'string' ? hookStates[idx] : `modal-id-${idx}`;
    },
    useEffect: (effect: () => void | (() => void)) => {
      const cleanup = effect();
      if (typeof cleanup === 'function') {
        effectCleanups.push(cleanup);
      }
    },
    useSyncExternalStore: <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ): T => getSnapshot(),
  };

  const jsxRuntime = {
    Fragment: react.Fragment,
    jsx: (type: unknown, props: Record<string, unknown>) => react.createElement(type, props),
    jsxs: (type: unknown, props: Record<string, unknown>) => react.createElement(type, props),
    jsxDEV: (type: unknown, props: Record<string, unknown>) => react.createElement(type, props),
  };

  const reactNative = {
    Modal,
    View,
    Text,
    ScrollView,
    TouchableOpacity,
    KeyboardAvoidingView,
    Platform: { OS: 'android' as const },
    useWindowDimensions: () => ({
      width: viewport.windowWidth,
      height: viewport.windowHeight,
      scale: 2,
      fontScale: 1,
    }),
    StyleSheet: {
      create: <T>(styles: T) => styles,
      absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
    },
  };

  const safeAreaContext = {
    useSafeAreaInsets: () => viewport.insets,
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
    tabBarBg: 'rgba(15, 23, 42, 0.85)',
    tabBarBorder: 'rgba(255, 255, 255, 0.12)',
    inputBg: '#1E293B',
    inputBorder: 'rgba(255, 255, 255, 0.1)',
    inputPlaceholder: '#94A3B8',
    danger: '#F43F5E',
    success: '#34D399',
    shadowColor: '#000000',
    badgeSuccessBg: 'rgba(16, 185, 129, 0.2)',
    badgeSuccessFg: '#6EE7B7',
    badgeSuccessBorder: 'rgba(52, 211, 153, 0.45)',
  };

  return {
    viewport,
    resetHookState,
    beginRender,
    react,
    jsxRuntime,
    reactNative,
    safeAreaContext,
    theme,
    Modal,
    View,
    Text,
    ScrollView,
    TouchableOpacity,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('../node_modules/react', () => mocks.react);
vi.mock('../node_modules/react/index.js', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime.js', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => mocks.jsxRuntime);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('react-native-safe-area-context', () => mocks.safeAreaContext);
vi.mock('../node_modules/react-native-safe-area-context', () => mocks.safeAreaContext);
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({ theme: mocks.theme, hapticsEnabled: false }),
}));

import {
  dismissCurrentAppAlert,
  getCurrentAppAlert,
  resetAppAlertsForTest,
  selectAppAlertButton,
  showAppAlert,
  subscribeAppAlert,
} from '../mobile/src/utils/appAlert';
import { AppAlertModal } from '../mobile/src/components/AppAlertModal';
import {
  MobileModal,
  getTopActiveMobileModalId,
  resetActiveMobileModalsForTest,
} from '../mobile/src/components/MobileModal';

function toEl(node: unknown): El {
  if (
    node &&
    typeof node === 'object' &&
    'type' in node &&
    'props' in node &&
    node.props &&
    typeof node.props === 'object' &&
    !Array.isArray(node.props)
  ) {
    return { type: node.type, props: Object.fromEntries(Object.entries(node.props)) };
  }
  throw new Error('Expected JSX element');
}

function invoke(el: El | null | undefined, prop: string): void {
  const fn = el?.props[prop];
  if (typeof fn !== 'function') throw new Error(`Expected prop "${prop}" to be a function`);
  Reflect.apply(fn, undefined, []);
}

function renderModal(): El {
  mocks.resetHookState();
  mocks.beginRender();
  return toEl(AppAlertModal({}));
}

describe('appAlert store', () => {
  beforeEach(() => {
    mocks.viewport.windowHeight = 840;
    mocks.viewport.windowWidth = 390;
    mocks.viewport.insets = { top: 36, bottom: 24, left: 0, right: 0 };
    resetAppAlertsForTest();
  });

  it('defaults to a single OK button and cancelable=true when omitted, and respects cancelable: false', () => {
    showAppAlert('Notice', 'Something happened');
    const current = getCurrentAppAlert();
    expect(current).not.toBeNull();
    expect(current?.title).toBe('Notice');
    expect(current?.message).toBe('Something happened');
    expect(current?.buttons).toEqual([{ text: 'OK', style: 'default' }]);
    expect(current?.cancelable).toBe(true);

    showAppAlert('Required', 'Must tap a button', undefined, { cancelable: false });
    expect(getCurrentAppAlert()?.cancelable).toBe(false);
  });

  it('closes current alert without onDismiss before invoking onPress so follow-up alerts appear on top', () => {
    const observedDuringPress: (string | null)[] = [];
    const onFirstDismiss = vi.fn();

    showAppAlert(
      'First',
      'Confirm?',
      [
        {
          text: 'Proceed',
          onPress: () => {
            observedDuringPress.push(getCurrentAppAlert()?.title ?? null);
            showAppAlert('Follow-up Error', 'Connection failed');
          },
        },
      ],
      { onDismiss: onFirstDismiss },
    );

    const firstBtn = getCurrentAppAlert()!.buttons[0];
    selectAppAlertButton(firstBtn);

    expect(onFirstDismiss).not.toHaveBeenCalled();
    expect(observedDuringPress).toEqual([null]);
    expect(getCurrentAppAlert()?.title).toBe('Follow-up Error');
    expect(getCurrentAppAlert()?.message).toBe('Connection failed');
  });

  it("replaces an existing alert instead of queuing and invokes the replaced alert's onDismiss", () => {
    const events: (string | null)[] = [];
    const onDismiss1 = vi.fn();
    const onDismiss2 = vi.fn();
    const unsub = subscribeAppAlert((alert) => {
      events.push(alert?.title ?? null);
    });

    showAppAlert('Alert 1', undefined, undefined, { onDismiss: onDismiss1 });
    expect(getCurrentAppAlert()?.title).toBe('Alert 1');
    expect(onDismiss1).not.toHaveBeenCalled();

    showAppAlert('Alert 2', undefined, undefined, { onDismiss: onDismiss2 });
    expect(onDismiss1).toHaveBeenCalledTimes(1);
    expect(onDismiss2).not.toHaveBeenCalled();
    expect(getCurrentAppAlert()?.title).toBe('Alert 2');

    showAppAlert('Alert 3');
    expect(onDismiss2).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()?.title).toBe('Alert 3');

    dismissCurrentAppAlert();
    expect(getCurrentAppAlert()).toBeNull();
    expect(events).toEqual(['Alert 1', 'Alert 2', 'Alert 3', null]);
    unsub();
  });

  it('invokes onDismiss only when dismissCurrentAppAlert(true) is called', () => {
    const onDismiss = vi.fn();
    showAppAlert('Dismissible', 'Tap outside', undefined, {
      cancelable: true,
      onDismiss,
    });
    expect(getCurrentAppAlert()?.cancelable).toBe(true);

    dismissCurrentAppAlert(false);
    expect(onDismiss).not.toHaveBeenCalled();

    showAppAlert('Dismissible 2', 'Tap outside', undefined, {
      cancelable: true,
      onDismiss,
    });
    dismissCurrentAppAlert(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('AppAlertModal component', () => {
  beforeEach(() => {
    mocks.viewport.windowHeight = 840;
    mocks.viewport.windowWidth = 390;
    mocks.viewport.insets = { top: 36, bottom: 24, left: 0, right: 0 };
    resetActiveMobileModalsForTest();
    resetAppAlertsForTest();
  });

  it('renders title, message, and 3-button subtask prompt in a vertical stack', () => {
    const onCancel = vi.fn();
    const onPromote = vi.fn();
    const onComplete = vi.fn();

    showAppAlert(
      'Complete subtasks too?',
      'This task has 2 open subtasks.',
      [
        { text: 'Cancel', style: 'cancel', onPress: onCancel },
        { text: 'No, keep open', onPress: onPromote },
        { text: 'Yes, complete all', onPress: onComplete },
      ],
      { cancelable: true, onDismiss: onCancel },
    );

    const tree = renderModal();
    const modal = findFirst(tree, (el) => el.type === mocks.Modal);
    expect(modal?.props.visible).toBe(true);

    const card = findFirst(tree, (el) => el.props.testID === 'app-alert-modal');
    expect(card).not.toBeNull();
    expect(collectText(findFirst(tree, (el) => el.props.testID === 'app-alert-title'))).toBe(
      'Complete subtasks too?',
    );
    expect(collectText(findFirst(tree, (el) => el.props.testID === 'app-alert-message'))).toBe(
      'This task has 2 open subtasks.',
    );

    const buttons = findAll(
      card,
      (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityRole === 'button',
    );
    expect(buttons.map((b) => collectText(b))).toEqual([
      'Cancel',
      'No, keep open',
      'Yes, complete all',
    ]);

    // 3+ buttons render in a vertical stack (column) so none truncate on Android.
    const actionsRow = findFirst(
      card,
      (el) => flattenStyle(el.props.style).flexDirection === 'column',
    );
    expect(actionsRow).not.toBeNull();

    invoke(buttons[2], 'onPress');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();
  });

  it('styles destructive button with danger color and fires onPress', () => {
    const onDelete = vi.fn();
    showAppAlert('Delete Task', 'Are you sure you want to delete "Buy milk"?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: onDelete },
    ]);

    const tree = renderModal();
    const card = findFirst(tree, (el) => el.props.testID === 'app-alert-modal');
    const buttons = findAll(
      card,
      (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityRole === 'button',
    );
    const deleteBtn = buttons.find((b) => collectText(b) === 'Delete')!;
    expect(deleteBtn).toBeDefined();

    const deleteText = findFirst(
      deleteBtn,
      (el) => el.type === mocks.Text && collectText(el) === 'Delete',
    );
    expect(flattenStyle(deleteText?.props.style).color).toBe(mocks.theme.danger);

    invoke(deleteBtn, 'onPress');
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();
  });

  it("renders a follow-up alert opened from a button's onPress on top", () => {
    const onFirstDismiss = vi.fn();
    showAppAlert(
      'Display name',
      'Use this name?',
      [
        { text: 'No thanks', style: 'cancel' },
        {
          text: 'Use this name',
          onPress: () => {
            showAppAlert("Couldn't save display name", 'Check your connection.');
          },
        },
      ],
      { onDismiss: onFirstDismiss },
    );

    const firstTree = renderModal();
    const firstCard = findFirst(firstTree, (el) => el.props.testID === 'app-alert-modal');
    const buttons = findAll(
      firstCard,
      (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityRole === 'button',
    );
    const confirmBtn = buttons.find((b) => collectText(b) === 'Use this name')!;
    invoke(confirmBtn, 'onPress');

    expect(onFirstDismiss).not.toHaveBeenCalled();

    const followUpTree = renderModal();
    const modal = findFirst(followUpTree, (el) => el.type === mocks.Modal);
    expect(modal?.props.visible).toBe(true);
    expect(
      collectText(findFirst(followUpTree, (el) => el.props.testID === 'app-alert-title')),
    ).toBe("Couldn't save display name");
    expect(
      collectText(findFirst(followUpTree, (el) => el.props.testID === 'app-alert-message')),
    ).toBe('Check your connection.');
  });

  it('handles onRequestClose according to cancelable default and never presses the Cancel button', () => {
    const onCancel = vi.fn();
    const onDismiss = vi.fn();

    // Default (cancelable: true) with a Cancel button and NO onDismiss just closes without pressing Cancel
    showAppAlert('Confirm', 'Discard changes?', [
      { text: 'Cancel', style: 'cancel', onPress: onCancel },
      { text: 'Discard', style: 'destructive' },
    ]);
    let tree = renderModal();
    let backdrop = findAll(
      tree,
      (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Dismiss',
    );
    expect(backdrop).toHaveLength(1);
    let modal = findFirst(tree, (el) => el.type === mocks.Modal)!;
    invoke(modal, 'onRequestClose');
    expect(getCurrentAppAlert()).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();

    // Default (cancelable: true) with both a Cancel button and onDismiss invokes onDismiss only
    showAppAlert(
      'Cancelable',
      undefined,
      [
        { text: 'No thanks', style: 'cancel', onPress: onCancel },
        { text: 'Use', onPress: vi.fn() },
      ],
      { onDismiss },
    );
    tree = renderModal();
    modal = findFirst(tree, (el) => el.type === mocks.Modal)!;
    invoke(modal, 'onRequestClose');
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    expect(getCurrentAppAlert()).toBeNull();

    // cancelable: false blocks both outside tap and onRequestClose
    onDismiss.mockClear();
    showAppAlert(
      'Locked',
      'Stay open',
      [{ text: 'Cancel', style: 'cancel', onPress: onCancel }, { text: 'OK' }],
      { cancelable: false, onDismiss },
    );
    tree = renderModal();
    backdrop = findAll(
      tree,
      (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Dismiss',
    );
    expect(backdrop).toHaveLength(0);
    modal = findFirst(tree, (el) => el.type === mocks.Modal)!;
    invoke(modal, 'onRequestClose');
    expect(getCurrentAppAlert()).not.toBeNull();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('sizes to content with minHeight, 80% usable-height cap, and scrollable body above pinned buttons', () => {
    mocks.viewport.windowHeight = 840;
    mocks.viewport.insets = { top: 36, bottom: 24, left: 0, right: 0 };

    showAppAlert('Short Notice', 'Message body');
    const tree = renderModal();
    const modal = findFirst(tree, (el) => el.type === mocks.Modal)!;
    expect(modal.props.statusBarTranslucent).toBe(true);

    // MobileModal wraps children in centerContent; verify card & ScrollView layout
    const card = findFirst(tree, (el) => el.props.testID === 'app-alert-modal')!;
    const cardStyle = flattenStyle(card.props.style);
    // Usable height: 840 - 36 - 24 = 780 -> 80% = 624
    expect(cardStyle.maxHeight).toBe(624);
    expect(cardStyle.minHeight).toBe(156);
    expect(cardStyle.height).toBeUndefined();
    expect(cardStyle.width).toBe('100%');
    expect(cardStyle.flexShrink).toBe(1);

    const cardChildren = Array.isArray(card.props.children)
      ? card.props.children.filter(Boolean).map(toEl)
      : [];
    expect(cardChildren).toHaveLength(2);
    const [scrollEl, actionsEl] = cardChildren;
    expect(scrollEl.type).toBe(mocks.ScrollView);
    expect(scrollEl.props.showsVerticalScrollIndicator).toBe(true);

    const scrollStyle = flattenStyle(scrollEl.props.style);
    expect(scrollStyle.flexShrink).toBe(1);
    expect(scrollStyle.flexGrow).toBe(0);
    expect(scrollStyle.flex).toBeUndefined();

    expect(flattenStyle(actionsEl.props.style).flexShrink).toBe(0);

    // Tiny viewport clamps minHeight to maxHeight so card never overflows
    mocks.viewport.windowHeight = 200;
    mocks.viewport.insets = { top: 40, bottom: 40, left: 0, right: 0 };
    const tinyTree = renderModal();
    const tinyCard = findFirst(tinyTree, (el) => el.props.testID === 'app-alert-modal')!;
    const tinyStyle = flattenStyle(tinyCard.props.style);
    // Usable height = 120 -> 80% = 96
    expect(tinyStyle.maxHeight).toBe(96);
    expect(tinyStyle.minHeight).toBe(96);
  });

  it('renders in the root Modal when no other MobileModal is open', () => {
    expect(getTopActiveMobileModalId()).toBeNull();
    showAppAlert('Root Notice', 'Rendered at root');

    const tree = renderModal();
    const rootModal = findFirst(tree, (el) => el.type === mocks.Modal)!;
    expect(rootModal.props.visible).toBe(true);
    expect(findFirst(tree, (el) => el.props.testID === 'app-alert-modal')).not.toBeNull();
    expect(findFirst(tree, (el) => el.props.testID === 'app-alert-overlay')).toBeNull();
    // Root host must never register itself into the active modal stack.
    expect(getTopActiveMobileModalId()).toBeNull();
  });

  it('renders inside the topmost open MobileModal overlay and keeps root Modal hidden when another modal is open', () => {
    mocks.resetHookState();
    const onSheetClose = vi.fn();
    const onDismiss = vi.fn();
    const onConfirm = vi.fn();

    // First render registers the sheet modal into the active stack.
    mocks.beginRender();
    MobileModal({
      visible: true,
      onRequestClose: onSheetClose,
      children: null,
    });
    expect(getTopActiveMobileModalId()).not.toBeNull();

    // Trigger an alert while the sheet modal is open.
    showAppAlert(
      'Discard draft?',
      'You have unsaved edits.',
      [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: onConfirm },
      ],
      { cancelable: true, onDismiss },
    );

    // Re-render the sheet modal; it should host the alert overlay inline.
    mocks.beginRender();
    const sheetTree = toEl(
      MobileModal({
        visible: true,
        onRequestClose: onSheetClose,
        children: null,
      }),
    );
    expect(sheetTree.props.visible).toBe(true);
    const overlay = findFirst(sheetTree, (el) => el.props.testID === 'app-alert-overlay');
    expect(overlay).not.toBeNull();
    expect(collectText(findFirst(overlay, (el) => el.props.testID === 'app-alert-title'))).toBe(
      'Discard draft?',
    );

    // Root AppAlertModal must NOT open a second competing native <Modal>.
    const rootTree = toEl(AppAlertModal({}));
    const rootModal = findFirst(rootTree, (el) => el.type === mocks.Modal)!;
    expect(rootModal.props.visible).toBe(false);
    expect(findFirst(rootTree, (el) => el.props.testID === 'app-alert-modal')).toBeNull();

    // Overlay backdrop dismissal works when cancelable.
    const overlayBackdrop = findFirst(
      overlay,
      (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Dismiss',
    )!;
    expect(overlayBackdrop).not.toBeNull();
    invoke(overlayBackdrop, 'onPress');
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();

    // Non-cancelable alert inside overlay omits backdrop dismiss; button press fires normally.
    showAppAlert('Confirm Action', 'Required choice.', [{ text: 'Confirm', onPress: onConfirm }], {
      cancelable: false,
    });
    mocks.beginRender();
    const lockedSheetTree = toEl(
      MobileModal({
        visible: true,
        onRequestClose: onSheetClose,
        children: null,
      }),
    );
    const lockedOverlay = findFirst(
      lockedSheetTree,
      (el) => el.props.testID === 'app-alert-overlay',
    )!;
    expect(
      findAll(
        lockedOverlay,
        (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityLabel === 'Dismiss',
      ),
    ).toHaveLength(0);
    const confirmBtn = findFirst(
      lockedOverlay,
      (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityRole === 'button',
    )!;
    invoke(confirmBtn, 'onPress');
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();

    // Clean up effect registrations.
    mocks.resetHookState();
    expect(getTopActiveMobileModalId()).toBeNull();
  });

  it('intercepts Android back (onRequestClose) on the topmost MobileModal while an alert overlay is active', () => {
    mocks.resetHookState();
    const onSheetClose = vi.fn();
    const onAlertDismiss = vi.fn();

    // Register open sheet modal.
    mocks.beginRender();
    MobileModal({
      visible: true,
      onRequestClose: onSheetClose,
      children: null,
    });
    expect(getTopActiveMobileModalId()).not.toBeNull();

    // When no alert is active, onRequestClose delegates to the parent modal.
    mocks.beginRender();
    let sheetTree = toEl(
      MobileModal({
        visible: true,
        onRequestClose: onSheetClose,
        children: null,
      }),
    );
    invoke(sheetTree, 'onRequestClose');
    expect(onSheetClose).toHaveBeenCalledTimes(1);

    // Cancelable alert active: onRequestClose dismisses alert and does NOT close parent modal.
    onSheetClose.mockClear();
    showAppAlert('Unsaved changes', 'Discard edits?', undefined, {
      cancelable: true,
      onDismiss: onAlertDismiss,
    });
    mocks.beginRender();
    sheetTree = toEl(
      MobileModal({
        visible: true,
        onRequestClose: onSheetClose,
        children: null,
      }),
    );
    invoke(sheetTree, 'onRequestClose');
    expect(onAlertDismiss).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();
    expect(onSheetClose).not.toHaveBeenCalled();

    // Non-cancelable alert active: onRequestClose keeps both alert and parent modal open.
    onAlertDismiss.mockClear();
    showAppAlert('Required choice', 'Pick an option.', undefined, {
      cancelable: false,
      onDismiss: onAlertDismiss,
    });
    mocks.beginRender();
    sheetTree = toEl(
      MobileModal({
        visible: true,
        onRequestClose: onSheetClose,
        children: null,
      }),
    );
    invoke(sheetTree, 'onRequestClose');
    expect(getCurrentAppAlert()).not.toBeNull();
    expect(onAlertDismiss).not.toHaveBeenCalled();
    expect(onSheetClose).not.toHaveBeenCalled();

    // Clean up effect registrations.
    mocks.resetHookState();
    expect(getTopActiveMobileModalId()).toBeNull();
  });
});

describe('mobile/src Alert.alert guardrail', () => {
  it('contains zero Alert.alert( calls in mobile/src/', () => {
    const mobileSources = import.meta.glob<string>('../mobile/src/**/*.{ts,tsx}', {
      query: '?raw',
      import: 'default',
      eager: true,
    });

    const entries = Object.entries(mobileSources);
    expect(entries.length).toBeGreaterThan(20);

    const violations = entries
      .filter(([, content]) => /Alert\.alert\s*\(/.test(content))
      .map(([filePath]) => filePath);

    expect(violations).toEqual([]);
  });
});

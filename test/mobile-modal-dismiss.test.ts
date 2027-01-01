import type { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { type El, findFirst, findAll, invokeProp, isRecord } from './helpers/jsxTree';

// Covers the shared mobile modal shell (MobileModal) and the discard guard
// (confirmDiscardIfNeeded) added so ordinary sheets close on an outside tap,
// while confirmations and permission prompts stay open until a button is pressed.

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    configurable: true,
    writable: true,
  });

  let hookStates: unknown[] = [];
  let hookIndex = 0;

  const resetHookState = () => {
    hookStates = [];
    hookIndex = 0;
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
  const TextInput = function TextInput() {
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
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const AnimatedView = function AnimatedView() {
    return null;
  };
  const SafeAreaView = function SafeAreaView() {
    return null;
  };
  const DateTimePicker = function DateTimePicker() {
    return null;
  };
  const IconStub = function IconStub() {
    return null;
  };

  const primitives = new Set<unknown>([
    Modal,
    View,
    Text,
    TextInput,
    ScrollView,
    TouchableOpacity,
    KeyboardAvoidingView,
    ActivityIndicator,
    AnimatedView,
    SafeAreaView,
    DateTimePicker,
    IconStub,
  ]);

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
    Modal,
    View,
    Text,
    TextInput,
    ScrollView,
    Switch: 'Switch',
    TouchableOpacity,
    KeyboardAvoidingView,
    ActivityIndicator,
    Platform: { OS: 'ios' as 'ios' | 'android' | 'web' },
    Keyboard: { dismiss: vi.fn(), addListener: () => ({ remove: () => {} }) },
    Animated: {
      Value: AnimatedValue,
      View: AnimatedView,
      timing: () => ({ start: (cb?: () => void) => cb?.() }),
      spring: () => ({ start: (cb?: () => void) => cb?.() }),
    },
    PanResponder: {
      create: (config: Record<string, unknown>) => ({ panHandlers: { ...config } }),
    },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: 1 }),
    StyleSheet: {
      create: <T>(styles: T) => styles,
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
    },
    Alert: { alert: vi.fn() },
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: (initial: unknown) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] =
          typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
      }
      const setState = (next: unknown) => {
        hookStates[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [hookStates[idx]]) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useRef: (initial: unknown) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx];
    },
    useId: () => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = `modal-id-${idx}`;
      }
      return typeof hookStates[idx] === 'string' ? hookStates[idx] : `modal-id-${idx}`;
    },
    useSyncExternalStore: <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ): T => getSnapshot(),
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
    useLayoutEffect: (effect: () => void | (() => void)) => {
      effect();
    },
  };
  react.default = react;

  const lucideIcons = {
    Calendar: IconStub,
    ChevronDown: IconStub,
    Copy: IconStub,
    Bell: IconStub,
    X: IconStub,
    Sparkles: IconStub,
    CalendarClock: IconStub,
    Trash2: IconStub,
    Play: IconStub,
    Plus: IconStub,
    Minus: IconStub,
    Clock: IconStub,
    Check: IconStub,
    Search: IconStub,
    Pencil: IconStub,
    GripVertical: IconStub,
    Archive: IconStub,
    CheckSquare: IconStub,
    Wand2: IconStub,
    Timer: IconStub,
    Snowflake: IconStub,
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
    resetHookState,
    beginRender,
    reactNative,
    jsxRuntime,
    react,
    lucideIcons,
    theme,
    primitives,
    SafeAreaView,
    DateTimePicker,
  };
});

vi.mock('expo-localization', () => ({
  getCalendars: () => [{ uses24hourClock: null }],
}));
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
vi.mock('lucide-react-native', () => mocks.lucideIcons);
vi.mock('expo-speech-recognition', () => ({
  ExpoSpeechRecognitionModule: {
    isRecognitionAvailable: vi.fn(() => false),
    requestPermissionsAsync: vi.fn(async () => ({ granted: false })),
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn(),
  },
  useSpeechRecognitionEvent: vi.fn(),
}));
vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn().mockResolvedValue(true),
}));
vi.mock('expo-device', () => ({
  manufacturer: null,
  modelName: null,
  osName: null,
  osVersion: null,
}));
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: mocks.SafeAreaView,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('@tanstack/react-query', () => ({
  skipToken: Symbol('skipToken'),
  useQuery: () => ({ data: undefined }),
}));
vi.mock('@expo/ui/community/datetime-picker', () => ({
  DateTimePicker: mocks.DateTimePicker,
}));
vi.mock('../mobile/src/api/client', () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: vi.fn(),
}));
vi.mock('../mobile/src/services/wishlistClientUnfurl', () => ({
  unfurlWishlistUrlClient: vi.fn(),
}));
vi.mock('../mobile/src/utils/clipboard', () => ({
  copyToClipboard: vi.fn().mockResolvedValue(true),
  readFromClipboard: vi.fn().mockResolvedValue(''),
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: mocks.theme,
    resolvedMode: 'dark',
    hapticsEnabled: false,
  }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showToast: vi.fn() }),
}));
vi.mock('../mobile/src/context/PushPromptContext', () => ({
  usePushPrompt: () => ({ maybeShowPushSoftAsk: vi.fn() }),
}));
vi.mock('../mobile/src/hooks/useQuickAddPreferences', () => ({
  useQuickAddPreferences: () => ({ smartQuickAddEnabled: false }),
}));
vi.mock('../mobile/src/hooks/useListMutations', () => ({
  useListMutations: () => ({
    updateListMutation: { isPending: false, mutateAsync: vi.fn() },
  }),
}));
vi.mock('../mobile/src/hooks/useTaskSortPreferences', () => ({
  useTaskSortPreferences: () => ({
    defaultSort: 'manual',
    overrides: {},
    setListOverride: vi.fn(),
  }),
}));
vi.mock('../mobile/src/services/taskSortPreferences', () => ({
  setListTaskSortOverride: vi.fn(),
}));
vi.mock('../mobile/src/hooks/useSetTodoCompleted', () => ({
  useSetTodoCompleted: () => ({
    setCompleted: vi.fn(),
    isPendingId: () => false,
    isSlowPendingId: () => false,
  }),
}));
vi.mock('../mobile/src/hooks/useSubtaskMutations', () => ({
  useSubtaskMutations: () => ({
    addSubtaskMutation: { isPending: false, mutate: vi.fn() },
    removeSubtaskMutation: { isPending: false, mutate: vi.fn() },
    updateSubtaskMutation: { isPending: false, mutate: vi.fn() },
    reorderSubtasksMutation: { isPending: false, mutate: vi.fn() },
  }),
}));

import { confirmDiscardIfNeeded } from '../mobile/src/utils/confirmDiscard';
import { MobileModal } from '../mobile/src/components/MobileModal';
import { CalendarAccessSoftAsk } from '../mobile/src/components/CalendarAccessSoftAsk';
import { NotificationSoftAsk } from '../mobile/src/components/NotificationSoftAsk';
import { TaskModal } from '../mobile/src/components/TaskModal';
import { EditListModal } from '../mobile/src/components/EditListModal';
import { WidgetListPickerSheet } from '../mobile/src/components/WidgetListPickerSheet';
import { WishlistItemModal } from '../mobile/src/components/WishlistItemModal';
import { ChangelogModal } from '../mobile/src/components/ChangelogModal';
import { WelcomeTutorialModal } from '../mobile/src/components/WelcomeTutorialModal';
import {
  getCurrentAppAlert,
  resetAppAlertsForTest,
  selectAppAlertButton,
} from '../mobile/src/utils/appAlert';
import type { TodoItem, TodoList } from '../shared';

const { Modal, View, TouchableOpacity, KeyboardAvoidingView } = mocks.reactNative;

function toEl(node: unknown): El {
  if (isRecord(node) && 'type' in node && isRecord(node.props)) {
    return { type: node.type, props: node.props, key: node.key };
  }
  throw new Error('Expected JSX element');
}

function expandTree(node: unknown, stopAt: Set<unknown> = new Set()): unknown {
  if (node == null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((child) => expandTree(child, stopAt));
  if (!isRecord(node) || !('type' in node) || !isRecord(node.props)) return node;
  const el: El = { type: node.type, props: node.props, key: node.key };
  if (typeof el.type === 'function' && !mocks.primitives.has(el.type) && !stopAt.has(el.type)) {
    const rendered: unknown = Reflect.apply(el.type, undefined, [el.props]);
    return expandTree(rendered, stopAt);
  }
  if (el.props.children !== undefined) {
    return {
      ...el,
      props: {
        ...el.props,
        children: expandTree(el.props.children, stopAt),
      },
    };
  }
  return el;
}

function renderModal(props: Partial<ComponentProps<typeof MobileModal>> = {}) {
  const onRequestClose = vi.fn();
  const marker = { type: 'marker', props: {}, key: null };
  const tree = MobileModal({
    visible: true,
    onRequestClose,
    children: marker,
    ...props,
  });
  return { tree, onRequestClose, marker };
}

const pressables = (tree: unknown) =>
  findAll(tree, (el) => typeof el.props?.onPress === 'function');

const sampleTask: TodoItem = {
  id: 't-1',
  listId: 'list-1',
  text: 'Existing task',
  completed: false,
  createdAt: 1_700_000_000_000,
  priority: 'none',
  reminderSent: false,
  recurrence: 'none',
};

const sampleList: TodoList = {
  id: 'list-1',
  name: 'Personal',
  ownerId: 'user-1',
  createdAt: 1_700_000_000_000,
  shareMode: 'private',
  isOwner: true,
};

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style || typeof style !== 'object') return {};
  if (Array.isArray(style)) {
    return style.reduce<Record<string, unknown>>(
      (acc, entry) => ({ ...acc, ...flattenStyle(entry) }),
      {},
    );
  }
  return isRecord(style) ? { ...style } : {};
}

beforeEach(() => {
  mocks.reactNative.Platform.OS = 'ios';
  mocks.resetHookState();
  resetAppAlertsForTest();
});

describe('confirmDiscardIfNeeded', () => {
  it('closes immediately without asking when nothing has changed', () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(false, onClose);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();
  });

  it('asks before closing when there are unsaved changes, and does not close yet', () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(true, onClose);
    expect(onClose).not.toHaveBeenCalled();
    const alert = getCurrentAppAlert();
    expect(alert).not.toBeNull();
    expect(alert?.title).toBe('Unsaved changes');
    expect(alert?.message).toBe('You have unsaved changes. Discard them?');
    expect(alert?.buttons.map((b) => b.text)).toEqual(['Cancel', 'Discard']);
  });

  it('keeps editing on Cancel: the modal stays open', () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(true, onClose);
    const cancel = getCurrentAppAlert()!.buttons[0];
    expect(cancel.style).toBe('cancel');
    expect(cancel.onPress).toBeUndefined();
    selectAppAlertButton(cancel);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes only once when the user chooses Discard', () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(true, onClose);
    const discard = getCurrentAppAlert()!.buttons[1];
    expect(discard.style).toBe('destructive');
    selectAppAlertButton(discard);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('uses a custom title and message when given', () => {
    confirmDiscardIfNeeded(true, vi.fn(), {
      title: 'Leave list?',
      message: 'Your edits will be lost.',
    });
    const alert = getCurrentAppAlert();
    expect(alert?.title).toBe('Leave list?');
    expect(alert?.message).toBe('Your edits will be lost.');
  });
});

describe('MobileModal', () => {
  it('renders a slide-in transparent Modal that forwards Android back to onRequestClose', () => {
    const { tree, onRequestClose } = renderModal();
    const modal = toEl(tree);
    expect(modal.type).toBe(Modal);
    expect(modal.props.visible).toBe(true);
    expect(modal.props.transparent).toBe(true);
    expect(modal.props.animationType).toBe('slide');
    expect(modal.props.onRequestClose).toBe(onRequestClose);
  });

  it('closes when the dimmed area outside a sheet is tapped', () => {
    const { tree, onRequestClose } = renderModal();
    const backdrop = findAll(tree, (el) => el.type === TouchableOpacity);
    expect(backdrop).toHaveLength(1);
    expect(backdrop[0].props.accessibilityRole).toBe('button');
    expect(backdrop[0].props.accessibilityLabel).toBe('Dismiss');
    invokeProp(backdrop[0], 'onPress');
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it('closes when the dimmed area around a centered dialog is tapped', () => {
    const { tree, onRequestClose } = renderModal({ presentation: 'center' });
    expect(toEl(tree).props.animationType).toBe('fade');
    const backdrop = findAll(tree, (el) => el.type === TouchableOpacity);
    expect(backdrop).toHaveLength(1);
    invokeProp(backdrop[0], 'onPress');
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it("lets callers rename the backdrop's accessibility label", () => {
    const { tree } = renderModal({ dismissAccessibilityLabel: 'Close sheet' });
    const [backdrop] = findAll(tree, (el) => el.type === TouchableOpacity);
    expect(backdrop.props.accessibilityLabel).toBe('Close sheet');
  });

  it('does not dismiss on an outside tap when dismissible is false (sheet)', () => {
    const { tree, onRequestClose } = renderModal({ dismissible: false });
    expect(pressables(tree)).toHaveLength(0);
    expect(findAll(tree, (el) => el.type === TouchableOpacity)).toHaveLength(0);
    expect(findAll(tree, (el) => el.type === View).length).toBeGreaterThan(0);
    expect(onRequestClose).not.toHaveBeenCalled();
  });

  it('does not dismiss on an outside tap when dismissible is false (centered)', () => {
    const { tree, onRequestClose } = renderModal({ presentation: 'center', dismissible: false });
    expect(pressables(tree)).toHaveLength(0);
    expect(onRequestClose).not.toHaveBeenCalled();
  });

  it('still forwards Android back to onRequestClose when not dismissible', () => {
    const { tree, onRequestClose } = renderModal({ dismissible: false, presentation: 'center' });
    expect(toEl(tree).props.onRequestClose).toBe(onRequestClose);
  });

  it('renders its children inside the modal', () => {
    const { tree, marker } = renderModal();
    expect(findAll(tree, (el) => Object.is(el, marker))).toHaveLength(1);
  });

  it('avoids the keyboard for sheets but not for centered dialogs by default', () => {
    const sheet = renderModal().tree;
    expect(findAll(sheet, (el) => el.type === KeyboardAvoidingView)).toHaveLength(1);
    const centered = renderModal({ presentation: 'center' }).tree;
    expect(findAll(centered, (el) => el.type === KeyboardAvoidingView)).toHaveLength(0);
  });

  it('asks before discarding when the backdrop is tapped on a dirty form', () => {
    const onClose = vi.fn();
    const dirty = true;
    const { tree } = renderModal({
      onRequestClose: () => confirmDiscardIfNeeded(dirty, onClose),
    });
    const [backdrop] = findAll(tree, (el) => el.type === TouchableOpacity);
    invokeProp(backdrop, 'onPress');
    expect(getCurrentAppAlert()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    selectAppAlertButton(getCurrentAppAlert()!.buttons[1]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes straight away when the backdrop is tapped on a clean form', () => {
    const onClose = vi.fn();
    const { tree } = renderModal({
      onRequestClose: () => confirmDiscardIfNeeded(false, onClose),
    });
    const [backdrop] = findAll(tree, (el) => el.type === TouchableOpacity);
    invokeProp(backdrop, 'onPress');
    expect(getCurrentAppAlert()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asks before discarding on Android back too', () => {
    const onClose = vi.fn();
    const { tree } = renderModal({
      onRequestClose: () => confirmDiscardIfNeeded(true, onClose),
    });
    invokeProp(toEl(tree), 'onRequestClose');
    expect(getCurrentAppAlert()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('mobile modal wiring', () => {
  const mobileModalStop = new Set<unknown>([MobileModal]);

  it('keeps permission soft-asks open on outside tap and routes Android back to onNotNow', () => {
    const onNotNowCal = vi.fn();
    mocks.beginRender();
    const calTree = expandTree(
      CalendarAccessSoftAsk({
        visible: true,
        onTurnOn: vi.fn(),
        onTurnOffSync: vi.fn(),
        onNotNow: onNotNowCal,
      }),
      mobileModalStop,
    );
    const calShell = findFirst(calTree, (el) => el.type === MobileModal);
    expect(calShell).not.toBeNull();
    expect(calShell!.props.dismissible).toBe(false);
    expect(calShell!.props.onRequestClose).toBe(onNotNowCal);
    expect(findFirst(expandTree(calShell), (el) => el.type === Modal)!.props.onRequestClose).toBe(
      onNotNowCal,
    );

    const onNotNowPush = vi.fn();
    mocks.resetHookState();
    mocks.beginRender();
    const pushTree = expandTree(
      NotificationSoftAsk({
        visible: true,
        onEnable: vi.fn(),
        onNotNow: onNotNowPush,
      }),
      mobileModalStop,
    );
    const pushShell = findFirst(pushTree, (el) => el.type === MobileModal);
    expect(pushShell).not.toBeNull();
    expect(pushShell!.props.dismissible).toBe(false);
    expect(pushShell!.props.onRequestClose).toBe(onNotNowPush);
  });

  it('wires TaskModal, SubtaskEditModal, TaskBreakdownModal, and EditListModal through MobileModal with discard guard', () => {
    // TaskModal (clean)
    const onTaskClose = vi.fn();
    mocks.resetHookState();
    mocks.beginRender();
    const taskTree = expandTree(
      TaskModal({
        visible: true,
        onClose: onTaskClose,
        onSave: vi.fn(),
      }),
      mobileModalStop,
    );
    const taskShell = findFirst(taskTree, (el) => el.type === MobileModal);
    expect(taskShell).not.toBeNull();
    expect(taskShell!.props.dismissible).not.toBe(false);
    invokeProp(taskShell, 'onRequestClose');
    expect(onTaskClose).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();

    const taskInput = findFirst(taskTree, (el) => el.type === mocks.reactNative.TextInput);
    expect(taskInput).not.toBeNull();
    invokeProp(taskInput, 'onChangeText', 'Unsaved task title');
    mocks.beginRender();
    const dirtyTaskShell = findFirst(
      expandTree(
        TaskModal({
          visible: true,
          onClose: onTaskClose,
          onSave: vi.fn(),
        }),
        mobileModalStop,
      ),
      (el) => el.type === MobileModal,
    );
    invokeProp(dirtyTaskShell, 'onRequestClose');
    expect(getCurrentAppAlert()?.title).toBe('Unsaved changes');
    expect(getCurrentAppAlert()?.message).toBe('You have unsaved changes. Discard them?');
    expect(onTaskClose).toHaveBeenCalledTimes(1);

    // Unified TaskModal in subtask editing mode (clean -> closes; dirty -> asks)
    resetAppAlertsForTest();
    const onSubtaskClose = vi.fn();
    mocks.resetHookState();
    mocks.beginRender();
    const subTree = expandTree(
      TaskModal({
        visible: true,
        isEditing: true,
        isSubtask: true,
        taskId: sampleTask.id,
        initialText: sampleTask.text,
        onClose: onSubtaskClose,
        onSave: vi.fn(),
      }),
      mobileModalStop,
    );
    const subShell = findFirst(subTree, (el) => el.type === MobileModal);
    expect(subShell).not.toBeNull();
    expect(subShell!.props.dismissible).not.toBe(false);
    invokeProp(subShell, 'onRequestClose');
    expect(onSubtaskClose).toHaveBeenCalledTimes(1);

    const subTitleDisplay = findFirst(
      subTree,
      (el) => el.props.testID === 'task-modal-title-display',
    );
    expect(subTitleDisplay).not.toBeNull();
    invokeProp(subTitleDisplay, 'onPress');
    mocks.beginRender();
    const editingSubTree = expandTree(
      TaskModal({
        visible: true,
        isEditing: true,
        isSubtask: true,
        taskId: sampleTask.id,
        initialText: sampleTask.text,
        onClose: onSubtaskClose,
        onSave: vi.fn(),
      }),
      mobileModalStop,
    );
    const subInput = findFirst(editingSubTree, (el) => el.type === mocks.reactNative.TextInput);
    expect(subInput).not.toBeNull();
    invokeProp(subInput, 'onChangeText', 'Edited subtask');
    mocks.beginRender();
    const dirtySubShell = findFirst(
      expandTree(
        TaskModal({
          visible: true,
          isEditing: true,
          isSubtask: true,
          taskId: sampleTask.id,
          initialText: sampleTask.text,
          onClose: onSubtaskClose,
          onSave: vi.fn(),
        }),
        mobileModalStop,
      ),
      (el) => el.type === MobileModal,
    );
    invokeProp(dirtySubShell, 'onRequestClose');
    expect(getCurrentAppAlert()?.title).toBe('Unsaved changes');
    expect(getCurrentAppAlert()?.message).toBe('You have unsaved changes. Discard them?');
    expect(onSubtaskClose).toHaveBeenCalledTimes(1);

    // EditListModal (clean -> closes; dirty name -> asks)
    resetAppAlertsForTest();
    const onEditListClose = vi.fn();
    mocks.resetHookState();
    mocks.beginRender();
    const editListTree = expandTree(
      EditListModal({
        visible: true,
        list: sampleList,
        onClose: onEditListClose,
      }),
      mobileModalStop,
    );
    const editListShell = findFirst(editListTree, (el) => el.type === MobileModal);
    expect(editListShell).not.toBeNull();
    expect(editListShell!.props.dismissible).not.toBe(false);
    invokeProp(editListShell, 'onRequestClose');
    expect(onEditListClose).toHaveBeenCalledTimes(1);

    const listInput = findFirst(editListTree, (el) => el.type === mocks.reactNative.TextInput);
    expect(listInput).not.toBeNull();
    invokeProp(listInput, 'onChangeText', 'Renamed list');
    mocks.beginRender();
    const dirtyListShell = findFirst(
      expandTree(
        EditListModal({
          visible: true,
          list: sampleList,
          onClose: onEditListClose,
        }),
        mobileModalStop,
      ),
      (el) => el.type === MobileModal,
    );
    invokeProp(dirtyListShell, 'onRequestClose');
    expect(getCurrentAppAlert()).not.toBeNull();
  });

  it('wires ChangelogModal and WelcomeTutorialModal through MobileModal with backdrop dismiss', () => {
    const onChangelogClose = vi.fn();
    mocks.resetHookState();
    mocks.beginRender();
    const changelogTree = expandTree(
      ChangelogModal({
        visible: true,
        onClose: onChangelogClose,
      }),
      mobileModalStop,
    );
    const changelogShell = findFirst(changelogTree, (el) => el.type === MobileModal);
    expect(changelogShell).not.toBeNull();
    expect(changelogShell!.props.dismissible).not.toBe(false);
    expect(changelogShell!.props.onRequestClose).toBe(onChangelogClose);

    const onWelcomeComplete = vi.fn();
    mocks.resetHookState();
    mocks.beginRender();
    const welcomeTree = expandTree(
      WelcomeTutorialModal({
        visible: true,
        onComplete: onWelcomeComplete,
      }),
      mobileModalStop,
    );
    const welcomeShell = findFirst(welcomeTree, (el) => el.type === MobileModal);
    expect(welcomeShell).not.toBeNull();
    expect(welcomeShell!.props.dismissible).not.toBe(false);
    invokeProp(welcomeShell, 'onRequestClose');
    expect(onWelcomeComplete).toHaveBeenCalledTimes(1);
  });

  it('auto-selects Wishlist category in EditListModal when enabling Wishlist Mode with no category', () => {
    // 1. No category -> toggling Wishlist Mode ON auto-selects "Wishlist"
    mocks.resetHookState();
    mocks.beginRender();
    let tree = expandTree(
      EditListModal({
        visible: true,
        list: sampleList,
        onClose: vi.fn(),
      }),
      mobileModalStop,
    );
    const wishlistSwitch = findAll(tree, (el) => el.type === 'Switch')[0];
    expect(wishlistSwitch).toBeDefined();
    invokeProp(wishlistSwitch, 'onValueChange', true);

    mocks.beginRender();
    tree = expandTree(
      EditListModal({
        visible: true,
        list: sampleList,
        onClose: vi.fn(),
      }),
      mobileModalStop,
    );
    const wishlistRadio = findFirst(
      tree,
      (el) => el.props.accessibilityRole === 'radio' && JSON.stringify(el).includes('Wishlist'),
    );
    expect(wishlistRadio?.props.accessibilityState).toEqual({ selected: true });

    // 2. Existing category "Shopping" -> preserved when toggling Wishlist Mode ON
    mocks.resetHookState();
    mocks.beginRender();
    const shoppingList: TodoList = { ...sampleList, category: 'Shopping' };
    let shoppingTree = expandTree(
      EditListModal({
        visible: true,
        list: shoppingList,
        onClose: vi.fn(),
      }),
      mobileModalStop,
    );
    const shoppingSwitch = findAll(shoppingTree, (el) => el.type === 'Switch')[0];
    invokeProp(shoppingSwitch, 'onValueChange', true);

    mocks.beginRender();
    shoppingTree = expandTree(
      EditListModal({
        visible: true,
        list: shoppingList,
        onClose: vi.fn(),
      }),
      mobileModalStop,
    );
    const shoppingRadio = findFirst(
      shoppingTree,
      (el) => el.props.accessibilityRole === 'radio' && JSON.stringify(el).includes('Shopping'),
    );
    expect(shoppingRadio?.props.accessibilityState).toEqual({ selected: true });
  });
});

describe('Android modal layout, clipping, and elevation', () => {
  const mobileModalStop = new Set<unknown>([MobileModal]);

  it('MobileModal uses padding KeyboardAvoidingView, matches navigationBarTranslucent, and clips sheet content on Android', () => {
    mocks.reactNative.Platform.OS = 'android';
    const { tree } = renderModal({
      presentation: 'sheet',
      statusBarTranslucent: true,
      contentStyle: { backgroundColor: '#1E293B' },
    });
    const modal = toEl(tree);
    expect(modal.props.statusBarTranslucent).toBe(true);
    expect(modal.props.navigationBarTranslucent).toBe(true);

    const kav = findFirst(tree, (el) => el.type === KeyboardAvoidingView);
    expect(kav).not.toBeNull();
    expect(kav!.props.behavior).toBe('padding');

    const sheetWrapper = findFirst(
      kav,
      (el) => el.type === View && flattenStyle(el.props.style).backgroundColor === '#1E293B',
    );
    expect(sheetWrapper).not.toBeNull();
    expect(flattenStyle(sheetWrapper!.props.style).overflow).toBe('hidden');

    const nonTranslucent = toEl(
      renderModal({
        presentation: 'sheet',
        statusBarTranslucent: false,
      }).tree,
    );
    expect(nonTranslucent.props.navigationBarTranslucent).toBe(false);
  });

  it('TaskModal clips ScrollView, disables Android overscroll/elevation, and pins footer on an opaque surface', () => {
    mocks.reactNative.Platform.OS = 'android';
    mocks.resetHookState();
    mocks.beginRender();
    const tree = expandTree(
      TaskModal({
        visible: true,
        isEditing: true,
        taskId: sampleTask.id,
        initialText: sampleTask.text,
        onClose: vi.fn(),
        onSave: vi.fn(),
        onDelete: vi.fn(),
      }),
      mobileModalStop,
    );

    const shell = findFirst(tree, (el) => el.type === MobileModal);
    expect(shell).not.toBeNull();
    const containerStyle = flattenStyle(shell!.props.contentStyle);
    expect(containerStyle.overflow).toBe('hidden');
    expect(containerStyle.elevation).toBe(0);

    const scrollView = findFirst(tree, (el) => el.type === mocks.reactNative.ScrollView);
    expect(scrollView).not.toBeNull();
    expect(scrollView!.props.overScrollMode).toBe('never');
    expect(scrollView!.props.nestedScrollEnabled).toBe(true);
    const scrollStyle = flattenStyle(scrollView!.props.style);
    expect(scrollStyle.flexShrink).toBe(1);
    expect(scrollStyle.overflow).toBe('hidden');

    const footer = findFirst(
      tree,
      (el) =>
        el.type === View &&
        flattenStyle(el.props.style).flexShrink === 0 &&
        flattenStyle(el.props.style).backgroundColor === mocks.theme.surface &&
        findFirst(el, (c) => c.props.accessibilityLabel === 'Cancel') !== null &&
        findFirst(el, (c) => c.props.accessibilityLabel === 'Save task') !== null &&
        findFirst(el, (c) => c.props.accessibilityLabel === 'Delete task') !== null,
    );
    expect(footer).not.toBeNull();
  });

  it('WishlistItemModal clips ScrollView, drops Android elevation, and pins footer outside ScrollView', () => {
    mocks.reactNative.Platform.OS = 'android';
    mocks.resetHookState();
    mocks.beginRender();
    const wishlistTree = expandTree(
      WishlistItemModal({
        visible: true,
        editingItem: sampleTask,
        onClose: vi.fn(),
        onSave: vi.fn(),
      }),
      mobileModalStop,
    );
    const wishlistShell = findFirst(wishlistTree, (el) => el.type === MobileModal);
    expect(wishlistShell).not.toBeNull();
    expect(flattenStyle(wishlistShell!.props.contentStyle).overflow).toBe('hidden');
    expect(flattenStyle(wishlistShell!.props.contentStyle).elevation).toBe(0);

    const wishlistScroll = findFirst(
      wishlistTree,
      (el) => el.type === mocks.reactNative.ScrollView,
    );
    expect(wishlistScroll).not.toBeNull();
    expect(wishlistScroll!.props.overScrollMode).toBe('never');
    expect(wishlistScroll!.props.nestedScrollEnabled).toBe(true);
    expect(flattenStyle(wishlistScroll!.props.style).flexShrink).toBe(1);
    expect(flattenStyle(wishlistScroll!.props.style).overflow).toBe('hidden');
    // Footer actions must sit outside the ScrollView on an opaque surface.
    expect(
      findFirst(
        wishlistScroll,
        (el) => el.type === mocks.reactNative.Text && el.props.children === 'Save Gift',
      ),
    ).toBeNull();
    const wishlistFooter = findFirst(
      wishlistTree,
      (el) =>
        el.type === View &&
        flattenStyle(el.props.style).flexShrink === 0 &&
        flattenStyle(el.props.style).backgroundColor === mocks.theme.surface,
    );
    expect(wishlistFooter).not.toBeNull();
  });

  it('EditListModal clips ScrollView, drops Android elevation, and uses an opaque fixed footer', () => {
    mocks.reactNative.Platform.OS = 'android';
    mocks.resetHookState();
    mocks.beginRender();
    const editListTree = expandTree(
      EditListModal({
        visible: true,
        list: sampleList,
        onClose: vi.fn(),
      }),
      mobileModalStop,
    );
    const editListShell = findFirst(editListTree, (el) => el.type === MobileModal);
    expect(editListShell).not.toBeNull();
    expect(flattenStyle(editListShell!.props.contentStyle).overflow).toBe('hidden');
    expect(flattenStyle(editListShell!.props.contentStyle).elevation).toBe(0);
    const editListScroll = findFirst(
      editListTree,
      (el) => el.type === mocks.reactNative.ScrollView && el.props.horizontal !== true,
    );
    expect(editListScroll).not.toBeNull();
    expect(editListScroll!.props.overScrollMode).toBe('never');
    expect(editListScroll!.props.nestedScrollEnabled).toBe(true);
    expect(flattenStyle(editListScroll!.props.style).flexShrink).toBe(1);
    expect(flattenStyle(editListScroll!.props.style).overflow).toBe('hidden');
    const editListFooter = findFirst(
      editListTree,
      (el) =>
        el.type === View &&
        flattenStyle(el.props.style).flexShrink === 0 &&
        flattenStyle(el.props.style).backgroundColor === mocks.theme.surface,
    );
    expect(editListFooter).not.toBeNull();
  });

  it('WidgetListPickerSheet uses flush bottom-sheet corners and clips ScrollView on Android', () => {
    mocks.reactNative.Platform.OS = 'android';
    mocks.resetHookState();
    mocks.beginRender();
    const tree = expandTree(
      WidgetListPickerSheet({
        visible: true,
        widgetName: 'PinnedListWidget',
        lists: [sampleList],
        selection: { selectedMode: 'auto', selectedChangedAt: 0 },
        onSelect: vi.fn(),
        onClose: vi.fn(),
      }),
      mobileModalStop,
    );
    const shell = findFirst(tree, (el) => el.type === MobileModal);
    expect(shell).not.toBeNull();
    const cardStyle = flattenStyle(shell!.props.contentStyle);
    expect(cardStyle.borderTopLeftRadius).toBe(20);
    expect(cardStyle.borderTopRightRadius).toBe(20);
    expect(cardStyle.borderRadius).toBeUndefined();
    expect(cardStyle.borderBottomWidth).toBe(0);
    expect(cardStyle.overflow).toBe('hidden');
  });
});

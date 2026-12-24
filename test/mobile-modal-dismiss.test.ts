import type { ComponentProps, ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { type El, findFirst, findAll } from "./helpers/jsxTree";

// Covers the shared mobile modal shell (MobileModal) and the discard guard
// (confirmDiscardIfNeeded) added so ordinary sheets close on an outside tap,
// while confirmations and permission prompts stay open until a button is pressed.

const mocks = vi.hoisted(() => {
  (globalThis as unknown as { __DEV__?: boolean }).__DEV__ = false;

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
    Switch: "Switch",
    TouchableOpacity,
    KeyboardAvoidingView,
    ActivityIndicator,
    Platform: { OS: "ios" as "ios" | "android" | "web" },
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
      absoluteFill: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
    },
    Alert: { alert: vi.fn() },
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for("react.fragment") };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(hookStates[idx] as T) : next;
      };
      return [hookStates[idx] as T, setState] as const;
    },
    useRef: <T>(initial: T) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx] as { current: T };
    },
    useId: () => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = `modal-id-${idx}`;
      }
      return hookStates[idx] as string;
    },
    useSyncExternalStore: <T,>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T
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
    Copy: IconStub,
    Bell: IconStub,
    X: IconStub,
    Sparkles: IconStub,
    CalendarClock: IconStub,
    Trash2: IconStub,
    Plus: IconStub,
    Minus: IconStub,
    Clock: IconStub,
    Check: IconStub,
    Pencil: IconStub,
    GripVertical: IconStub,
    Archive: IconStub,
    CheckSquare: IconStub,
    Wand2: IconStub,
    Timer: IconStub,
    Snowflake: IconStub,
  };

  const theme = {
    bg: "#0F172A",
    surface: "#1E293B",
    cardBg: "#1E293B",
    cardActiveBg: "#1E2540",
    cardBorder: "rgba(255, 255, 255, 0.08)",
    textPrimary: "#F8FAFC",
    textSecondary: "#CBD5E1",
    textMuted: "#94A3B8",
    accent: "#6366F1",
    accentLight: "rgba(99, 102, 241, 0.15)",
    onAccent: "#FFFFFF",
    tabBarBg: "rgba(30, 41, 59, 0.9)",
    tabBarBorder: "rgba(255, 255, 255, 0.1)",
    inputBg: "#0F172A",
    inputBorder: "#334155",
    inputPlaceholder: "#64748B",
    danger: "#EF4444",
    success: "#22C55E",
    shadowColor: "#000000",
    badgeSuccessBg: "#064E3B",
    badgeSuccessFg: "#6EE7B7",
    badgeSuccessBorder: "#047857",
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

vi.mock("expo-localization", () => ({
  getCalendars: () => [{ uses24hourClock: null }],
}));
vi.mock("react", () => mocks.react);
vi.mock("../node_modules/react", () => mocks.react);
vi.mock("../node_modules/react/index.js", () => mocks.react);
vi.mock("react/jsx-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-runtime.js", () => mocks.jsxRuntime);
vi.mock("react/jsx-dev-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-dev-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-dev-runtime.js", () => mocks.jsxRuntime);
vi.mock("react-native", () => mocks.reactNative);
vi.mock("../node_modules/react-native", () => mocks.reactNative);
vi.mock("../node_modules/react-native/index.js", () => mocks.reactNative);
vi.mock("lucide-react-native", () => mocks.lucideIcons);
vi.mock("expo-speech-recognition", () => ({
  ExpoSpeechRecognitionModule: {
    isRecognitionAvailable: vi.fn(() => false),
    requestPermissionsAsync: vi.fn(async () => ({ granted: false })),
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn(),
  },
  useSpeechRecognitionEvent: vi.fn(),
}));
vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn().mockResolvedValue(true),
}));
vi.mock("expo-device", () => ({
  manufacturer: null,
  modelName: null,
  osName: null,
  osVersion: null,
}));
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  impactAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: mocks.SafeAreaView,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("@tanstack/react-query", () => ({
  skipToken: Symbol("skipToken"),
  useQuery: () => ({ data: undefined }),
}));
vi.mock("@expo/ui/community/datetime-picker", () => ({
  DateTimePicker: mocks.DateTimePicker,
}));
vi.mock("../mobile/src/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("../mobile/src/context/ThemeContext", () => ({
  useTheme: () => ({
    theme: mocks.theme,
    resolvedMode: "dark",
    hapticsEnabled: false,
  }),
}));
vi.mock("../mobile/src/context/ToastContext", () => ({
  useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showToast: vi.fn() }),
}));
vi.mock("../mobile/src/context/PushPromptContext", () => ({
  usePushPrompt: () => ({ maybeShowPushSoftAsk: vi.fn() }),
}));
vi.mock("../mobile/src/hooks/useQuickAddPreferences", () => ({
  useQuickAddPreferences: () => ({ smartQuickAddEnabled: false }),
}));
vi.mock("../mobile/src/hooks/useListMutations", () => ({
  useListMutations: () => ({
    updateListMutation: { isPending: false, mutateAsync: vi.fn() },
  }),
}));
vi.mock("../mobile/src/hooks/useTaskSortPreferences", () => ({
  useTaskSortPreferences: () => ({
    defaultSort: "manual",
    overrides: {},
    setListOverride: vi.fn(),
  }),
}));
vi.mock("../mobile/src/services/taskSortPreferences", () => ({
  setListTaskSortOverride: vi.fn(),
}));
vi.mock("../mobile/src/hooks/useSetTodoCompleted", () => ({
  useSetTodoCompleted: () => ({
    setCompleted: vi.fn(),
    isPendingId: () => false,
    isSlowPendingId: () => false,
  }),
}));
vi.mock("../mobile/src/hooks/useSubtaskMutations", () => ({
  useSubtaskMutations: () => ({
    addSubtaskMutation: { isPending: false, mutate: vi.fn() },
    removeSubtaskMutation: { isPending: false, mutate: vi.fn() },
    updateSubtaskMutation: { isPending: false, mutate: vi.fn() },
    reorderSubtasksMutation: { isPending: false, mutate: vi.fn() },
  }),
}));

import { confirmDiscardIfNeeded } from "../mobile/src/utils/confirmDiscard";
import { MobileModal } from "../mobile/src/components/MobileModal";
import { CalendarAccessSoftAsk } from "../mobile/src/components/CalendarAccessSoftAsk";
import { NotificationSoftAsk } from "../mobile/src/components/NotificationSoftAsk";
import { TaskModal } from "../mobile/src/components/TaskModal";
import { SubtaskEditModal } from "../mobile/src/components/SubtaskEditModal";
import { TaskBreakdownModal } from "../mobile/src/components/TaskBreakdownModal";
import { EditListModal } from "../mobile/src/components/EditListModal";
import { ChangelogModal } from "../mobile/src/components/ChangelogModal";
import { WelcomeTutorialModal } from "../mobile/src/components/WelcomeTutorialModal";
import {
  getCurrentAppAlert,
  resetAppAlertsForTest,
  selectAppAlertButton,
} from "../mobile/src/utils/appAlert";
import type { TodoItem, TodoList } from "../shared";

const { Modal, View, TouchableOpacity, KeyboardAvoidingView } = mocks.reactNative;

function expandTree(node: unknown, stopAt: Set<unknown> = new Set()): unknown {
  if (node == null || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map((child) => expandTree(child, stopAt));
  const el = node as El;
  if (typeof el.type === "function" && !mocks.primitives.has(el.type) && !stopAt.has(el.type)) {
    const rendered = (el.type as (props: Record<string, unknown>) => unknown)(el.props);
    return expandTree(rendered, stopAt);
  }
  if (el.props?.children !== undefined) {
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
  const marker = { type: "marker", props: {}, key: null };
  const tree = MobileModal({
    visible: true,
    onRequestClose,
    children: marker as unknown as ReactNode,
    ...props,
  });
  return { tree, onRequestClose, marker };
}

const pressables = (tree: unknown) =>
  findAll(tree, (el) => typeof el.props?.onPress === "function");

const sampleTask: TodoItem = {
  id: "t-1",
  listId: "list-1",
  text: "Existing task",
  completed: false,
  createdAt: 1_700_000_000_000,
  priority: "none",
  reminderSent: false,
  recurrence: "none",
};

const sampleList: TodoList = {
  id: "list-1",
  name: "Personal",
  ownerId: "user-1",
  createdAt: 1_700_000_000_000,
  shareMode: "private",
  isOwner: true,
};

beforeEach(() => {
  mocks.resetHookState();
  resetAppAlertsForTest();
});

describe("confirmDiscardIfNeeded", () => {
  it("closes immediately without asking when nothing has changed", () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(false, onClose);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();
  });

  it("asks before closing when there are unsaved changes, and does not close yet", () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(true, onClose);
    expect(onClose).not.toHaveBeenCalled();
    const alert = getCurrentAppAlert();
    expect(alert).not.toBeNull();
    expect(alert?.title).toBe("Unsaved changes");
    expect(alert?.message).toBe("You have unsaved changes. Discard them?");
    expect(alert?.buttons.map((b) => b.text)).toEqual(["Cancel", "Discard"]);
  });

  it("keeps editing on Cancel: the modal stays open", () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(true, onClose);
    const cancel = getCurrentAppAlert()!.buttons[0];
    expect(cancel.style).toBe("cancel");
    expect(cancel.onPress).toBeUndefined();
    selectAppAlertButton(cancel);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes only once when the user chooses Discard", () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(true, onClose);
    const discard = getCurrentAppAlert()!.buttons[1];
    expect(discard.style).toBe("destructive");
    selectAppAlertButton(discard);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uses a custom title and message when given", () => {
    confirmDiscardIfNeeded(true, vi.fn(), { title: "Leave list?", message: "Your edits will be lost." });
    const alert = getCurrentAppAlert();
    expect(alert?.title).toBe("Leave list?");
    expect(alert?.message).toBe("Your edits will be lost.");
  });
});

describe("MobileModal", () => {
  it("renders a slide-in transparent Modal that forwards Android back to onRequestClose", () => {
    const { tree, onRequestClose } = renderModal();
    const modal = tree as unknown as El;
    expect(modal.type).toBe(Modal);
    expect(modal.props.visible).toBe(true);
    expect(modal.props.transparent).toBe(true);
    expect(modal.props.animationType).toBe("slide");
    expect(modal.props.onRequestClose).toBe(onRequestClose);
  });

  it("closes when the dimmed area outside a sheet is tapped", () => {
    const { tree, onRequestClose } = renderModal();
    const backdrop = findAll(tree, (el) => el.type === TouchableOpacity);
    expect(backdrop).toHaveLength(1);
    expect(backdrop[0].props.accessibilityRole).toBe("button");
    expect(backdrop[0].props.accessibilityLabel).toBe("Dismiss");
    (backdrop[0].props.onPress as () => void)();
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it("closes when the dimmed area around a centered dialog is tapped", () => {
    const { tree, onRequestClose } = renderModal({ presentation: "center" });
    expect((tree as unknown as El).props.animationType).toBe("fade");
    const backdrop = findAll(tree, (el) => el.type === TouchableOpacity);
    expect(backdrop).toHaveLength(1);
    (backdrop[0].props.onPress as () => void)();
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it("lets callers rename the backdrop's accessibility label", () => {
    const { tree } = renderModal({ dismissAccessibilityLabel: "Close sheet" });
    const [backdrop] = findAll(tree, (el) => el.type === TouchableOpacity);
    expect(backdrop.props.accessibilityLabel).toBe("Close sheet");
  });

  it("does not dismiss on an outside tap when dismissible is false (sheet)", () => {
    const { tree, onRequestClose } = renderModal({ dismissible: false });
    expect(pressables(tree)).toHaveLength(0);
    expect(findAll(tree, (el) => el.type === TouchableOpacity)).toHaveLength(0);
    expect(findAll(tree, (el) => el.type === View).length).toBeGreaterThan(0);
    expect(onRequestClose).not.toHaveBeenCalled();
  });

  it("does not dismiss on an outside tap when dismissible is false (centered)", () => {
    const { tree, onRequestClose } = renderModal({ presentation: "center", dismissible: false });
    expect(pressables(tree)).toHaveLength(0);
    expect(onRequestClose).not.toHaveBeenCalled();
  });

  it("still forwards Android back to onRequestClose when not dismissible", () => {
    const { tree, onRequestClose } = renderModal({ dismissible: false, presentation: "center" });
    expect((tree as unknown as El).props.onRequestClose).toBe(onRequestClose);
  });

  it("renders its children inside the modal", () => {
    const { tree, marker } = renderModal();
    expect(findAll(tree, (el) => el === (marker as unknown as El))).toHaveLength(1);
  });

  it("avoids the keyboard for sheets but not for centered dialogs by default", () => {
    const sheet = renderModal().tree;
    expect(findAll(sheet, (el) => el.type === KeyboardAvoidingView)).toHaveLength(1);
    const centered = renderModal({ presentation: "center" }).tree;
    expect(findAll(centered, (el) => el.type === KeyboardAvoidingView)).toHaveLength(0);
  });

  it("asks before discarding when the backdrop is tapped on a dirty form", () => {
    const onClose = vi.fn();
    const dirty = true;
    const { tree } = renderModal({
      onRequestClose: () => confirmDiscardIfNeeded(dirty, onClose),
    });
    const [backdrop] = findAll(tree, (el) => el.type === TouchableOpacity);
    (backdrop.props.onPress as () => void)();
    expect(getCurrentAppAlert()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    selectAppAlertButton(getCurrentAppAlert()!.buttons[1]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes straight away when the backdrop is tapped on a clean form", () => {
    const onClose = vi.fn();
    const { tree } = renderModal({
      onRequestClose: () => confirmDiscardIfNeeded(false, onClose),
    });
    const [backdrop] = findAll(tree, (el) => el.type === TouchableOpacity);
    (backdrop.props.onPress as () => void)();
    expect(getCurrentAppAlert()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before discarding on Android back too", () => {
    const onClose = vi.fn();
    const { tree } = renderModal({
      onRequestClose: () => confirmDiscardIfNeeded(true, onClose),
    });
    ((tree as unknown as El).props.onRequestClose as () => void)();
    expect(getCurrentAppAlert()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("mobile modal wiring", () => {
  const mobileModalStop = new Set<unknown>([MobileModal]);

  it("keeps permission soft-asks open on outside tap and routes Android back to onNotNow", () => {
    const onNotNowCal = vi.fn();
    mocks.beginRender();
    const calTree = expandTree(
      CalendarAccessSoftAsk({
        visible: true,
        onTurnOn: vi.fn(),
        onTurnOffSync: vi.fn(),
        onNotNow: onNotNowCal,
      }),
      mobileModalStop
    );
    const calShell = findFirst(calTree, (el) => el.type === MobileModal);
    expect(calShell).not.toBeNull();
    expect(calShell!.props.dismissible).toBe(false);
    expect(calShell!.props.onRequestClose).toBe(onNotNowCal);
    expect(findFirst(expandTree(calShell), (el) => el.type === Modal)!.props.onRequestClose).toBe(
      onNotNowCal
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
      mobileModalStop
    );
    const pushShell = findFirst(pushTree, (el) => el.type === MobileModal);
    expect(pushShell).not.toBeNull();
    expect(pushShell!.props.dismissible).toBe(false);
    expect(pushShell!.props.onRequestClose).toBe(onNotNowPush);
  });

  it("wires TaskModal, SubtaskEditModal, TaskBreakdownModal, and EditListModal through MobileModal with discard guard", () => {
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
      mobileModalStop
    );
    const taskShell = findFirst(taskTree, (el) => el.type === MobileModal);
    expect(taskShell).not.toBeNull();
    expect(taskShell!.props.dismissible).not.toBe(false);
    (taskShell!.props.onRequestClose as () => void)();
    expect(onTaskClose).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();

    const taskInput = findFirst(taskTree, (el) => el.type === mocks.reactNative.TextInput);
    expect(taskInput).not.toBeNull();
    (taskInput!.props.onChangeText as (v: string) => void)("Unsaved task title");
    mocks.beginRender();
    const dirtyTaskShell = findFirst(
      expandTree(
        TaskModal({
          visible: true,
          onClose: onTaskClose,
          onSave: vi.fn(),
        }),
        mobileModalStop
      ),
      (el) => el.type === MobileModal
    );
    (dirtyTaskShell!.props.onRequestClose as () => void)();
    expect(getCurrentAppAlert()?.title).toBe("Unsaved changes");
    expect(getCurrentAppAlert()?.message).toBe("You have unsaved changes. Discard them?");
    expect(onTaskClose).toHaveBeenCalledTimes(1);

    // SubtaskEditModal (clean -> closes; dirty -> asks)
    resetAppAlertsForTest();
    const onSubtaskClose = vi.fn();
    mocks.resetHookState();
    mocks.beginRender();
    const subTree = expandTree(
      SubtaskEditModal({
        visible: true,
        subtask: sampleTask,
        onClose: onSubtaskClose,
        onSave: vi.fn(),
      }),
      mobileModalStop
    );
    const subShell = findFirst(subTree, (el) => el.type === MobileModal);
    expect(subShell).not.toBeNull();
    expect(subShell!.props.dismissible).not.toBe(false);
    (subShell!.props.onRequestClose as () => void)();
    expect(onSubtaskClose).toHaveBeenCalledTimes(1);

    const subInput = findFirst(subTree, (el) => el.type === mocks.reactNative.TextInput);
    expect(subInput).not.toBeNull();
    (subInput!.props.onChangeText as (v: string) => void)("Edited subtask");
    mocks.beginRender();
    const dirtySubShell = findFirst(
      expandTree(
        SubtaskEditModal({
          visible: true,
          subtask: sampleTask,
          onClose: onSubtaskClose,
          onSave: vi.fn(),
        }),
        mobileModalStop
      ),
      (el) => el.type === MobileModal
    );
    (dirtySubShell!.props.onRequestClose as () => void)();
    expect(getCurrentAppAlert()?.title).toBe("Unsaved changes");
    expect(getCurrentAppAlert()?.message).toBe("You have unsaved changes. Discard them?");
    expect(onSubtaskClose).toHaveBeenCalledTimes(1);

    // TaskBreakdownModal (clean -> closes; dirty newSubtaskText -> asks)
    resetAppAlertsForTest();
    const onBreakdownClose = vi.fn();
    mocks.resetHookState();
    mocks.beginRender();
    const breakdownTree = expandTree(
      TaskBreakdownModal({
        visible: true,
        task: sampleTask,
        sortMode: "manual",
        onClose: onBreakdownClose,
      }),
      mobileModalStop
    );
    const breakdownShell = findFirst(breakdownTree, (el) => el.type === MobileModal);
    expect(breakdownShell).not.toBeNull();
    expect(breakdownShell!.props.dismissible).not.toBe(false);
    (breakdownShell!.props.onRequestClose as () => void)();
    expect(onBreakdownClose).toHaveBeenCalledTimes(1);

    const breakdownInput = findFirst(breakdownTree, (el) => el.type === mocks.reactNative.TextInput);
    expect(breakdownInput).not.toBeNull();
    (breakdownInput!.props.onChangeText as (v: string) => void)("Draft subtask");
    mocks.beginRender();
    const dirtyBreakdownShell = findFirst(
      expandTree(
        TaskBreakdownModal({
          visible: true,
          task: sampleTask,
          sortMode: "manual",
          onClose: onBreakdownClose,
        }),
        mobileModalStop
      ),
      (el) => el.type === MobileModal
    );
    (dirtyBreakdownShell!.props.onRequestClose as () => void)();
    expect(getCurrentAppAlert()).not.toBeNull();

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
      mobileModalStop
    );
    const editListShell = findFirst(editListTree, (el) => el.type === MobileModal);
    expect(editListShell).not.toBeNull();
    expect(editListShell!.props.dismissible).not.toBe(false);
    (editListShell!.props.onRequestClose as () => void)();
    expect(onEditListClose).toHaveBeenCalledTimes(1);

    const listInput = findFirst(editListTree, (el) => el.type === mocks.reactNative.TextInput);
    expect(listInput).not.toBeNull();
    (listInput!.props.onChangeText as (v: string) => void)("Renamed list");
    mocks.beginRender();
    const dirtyListShell = findFirst(
      expandTree(
        EditListModal({
          visible: true,
          list: sampleList,
          onClose: onEditListClose,
        }),
        mobileModalStop
      ),
      (el) => el.type === MobileModal
    );
    (dirtyListShell!.props.onRequestClose as () => void)();
    expect(getCurrentAppAlert()).not.toBeNull();
  });

  it("wires ChangelogModal and WelcomeTutorialModal through MobileModal with backdrop dismiss", () => {
    const onChangelogClose = vi.fn();
    mocks.resetHookState();
    mocks.beginRender();
    const changelogTree = expandTree(
      ChangelogModal({
        visible: true,
        onClose: onChangelogClose,
      }),
      mobileModalStop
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
      mobileModalStop
    );
    const welcomeShell = findFirst(welcomeTree, (el) => el.type === MobileModal);
    expect(welcomeShell).not.toBeNull();
    expect(welcomeShell!.props.dismissible).not.toBe(false);
    (welcomeShell!.props.onRequestClose as () => void)();
    expect(onWelcomeComplete).toHaveBeenCalledTimes(1);
  });

  it("auto-selects Wishlist category in EditListModal when enabling Wishlist Mode with no category", () => {
    // 1. No category -> toggling Wishlist Mode ON auto-selects "Wishlist"
    mocks.resetHookState();
    mocks.beginRender();
    let tree = expandTree(
      EditListModal({
        visible: true,
        list: sampleList,
        onClose: vi.fn(),
      }),
      mobileModalStop
    );
    const wishlistSwitch = findAll(tree, (el) => el.type === "Switch")[0];
    expect(wishlistSwitch).toBeDefined();
    (wishlistSwitch.props.onValueChange as (val: boolean) => void)(true);

    mocks.beginRender();
    tree = expandTree(
      EditListModal({
        visible: true,
        list: sampleList,
        onClose: vi.fn(),
      }),
      mobileModalStop
    );
    const wishlistRadio = findFirst(
      tree,
      (el) => el.props.accessibilityRole === "radio" && JSON.stringify(el).includes("Wishlist")
    );
    expect(wishlistRadio?.props.accessibilityState).toEqual({ selected: true });

    // 2. Existing category "Shopping" -> preserved when toggling Wishlist Mode ON
    mocks.resetHookState();
    mocks.beginRender();
    const shoppingList: TodoList = { ...sampleList, category: "Shopping" };
    let shoppingTree = expandTree(
      EditListModal({
        visible: true,
        list: shoppingList,
        onClose: vi.fn(),
      }),
      mobileModalStop
    );
    const shoppingSwitch = findAll(shoppingTree, (el) => el.type === "Switch")[0];
    (shoppingSwitch.props.onValueChange as (val: boolean) => void)(true);

    mocks.beginRender();
    shoppingTree = expandTree(
      EditListModal({
        visible: true,
        list: shoppingList,
        onClose: vi.fn(),
      }),
      mobileModalStop
    );
    const shoppingRadio = findFirst(
      shoppingTree,
      (el) => el.props.accessibilityRole === "radio" && JSON.stringify(el).includes("Shopping")
    );
    expect(shoppingRadio?.props.accessibilityState).toEqual({ selected: true });
  });
});

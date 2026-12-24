import { describe, expect, it, vi, beforeEach } from "vitest";
import { type El, findFirst } from "./helpers/jsxTree";

const mocks = vi.hoisted(() => {
  let hookStates: unknown[] = [];
  let hookIndex = 0;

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

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const TextInput = function TextInput() {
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
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const AnimatedView = function AnimatedView() {
    return null;
  };
  const IconStub = function IconStub() {
    return null;
  };

  const primitives = new Set<unknown>([
    View,
    Text,
    TouchableOpacity,
    TextInput,
    ScrollView,
    Modal,
    KeyboardAvoidingView,
    ActivityIndicator,
    AnimatedView,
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

  const panResponderCreate = vi.fn((config: Record<string, unknown>) => ({
    panHandlers: { ...config },
  }));

  const reactNative = {
    View,
    Text,
    TouchableOpacity,
    TextInput,
    ScrollView,
    Modal,
    KeyboardAvoidingView,
    ActivityIndicator,
    Platform: { OS: "android" as "android" | "ios" | "web" },
    Animated: {
      Value: AnimatedValue,
      View: AnimatedView,
      timing: () => ({ start: (cb?: () => void) => cb?.() }),
      spring: () => ({ start: (cb?: () => void) => cb?.() }),
    },
    PanResponder: {
      create: panResponderCreate,
    },
    StyleSheet: {
      create: <T>(styles: T) => styles,
      absoluteFill: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
    },
  };

  const lucideIcons = {
    Check: IconStub,
    Clock: IconStub,
    ListTree: IconStub,
    Play: IconStub,
    Repeat: IconStub,
    Bell: IconStub,
    Plus: IconStub,
    GripVertical: IconStub,
    X: IconStub,
    Minus: IconStub,
    Pencil: IconStub,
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
    jsxRuntime,
    react,
    reactNative,
    lucideIcons,
    theme,
    primitives,
    panResponderCreate,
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
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  impactAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("@tanstack/react-query", () => ({
  skipToken: Symbol("skipToken"),
  useQuery: () => ({ data: undefined }),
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
vi.mock("../mobile/src/components/SubtaskEditModal", () => ({
  SubtaskEditModal: () => null,
}));

import {
  createDragHandleGesture,
  DRAG_START_THRESHOLD_PX,
  type DragHandleHandlers,
} from "../mobile/src/utils/dragHandleGesture";
import { TaskRow } from "../mobile/src/components/TaskRow";
import { TaskBreakdownModal } from "../mobile/src/components/TaskBreakdownModal";
import type { TodoItem } from "../shared";

function expandTree(node: unknown): unknown {
  if (node == null || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map(expandTree);
  const el = node as El;
  if (typeof el.type === "function" && !mocks.primitives.has(el.type)) {
    const rendered = (el.type as (props: Record<string, unknown>) => unknown)(el.props);
    return expandTree(rendered);
  }
  if (el.props?.children !== undefined) {
    return {
      ...el,
      props: {
        ...el.props,
        children: expandTree(el.props.children),
      },
    };
  }
  return el;
}

function makeHandlers(): DragHandleHandlers {
  return { onStart: vi.fn(), onMove: vi.fn(), onEnd: vi.fn(), onCancel: vi.fn() };
}

const event = {} as never;
const gesture = (dy: number) => ({ dy }) as never;

function setup(handlers: DragHandleHandlers | null = makeHandlers()) {
  const { config, setHandlers } = createDragHandleGesture();
  setHandlers(handlers);
  return { config, setHandlers };
}

const baseTask: TodoItem = {
  id: "t-1",
  listId: "list-1",
  text: "Buy milk",
  completed: false,
  createdAt: 1_700_000_000_000,
  priority: "none",
  reminderSent: false,
  recurrence: "none",
};

describe("task row drag handle gesture", () => {
  beforeEach(() => {
    mocks.resetHookState();
    mocks.panResponderCreate.mockClear();
  });

  it("claims the touch as soon as the finger lands, so the list can't scroll away with it", () => {
    const { config } = setup();
    expect(config.onStartShouldSetPanResponder?.(event, gesture(0))).toBe(true);
    expect(config.onMoveShouldSetPanResponder?.(event, gesture(2))).toBe(true);
    expect(config.onPanResponderTerminationRequest?.(event, gesture(0))).toBe(false);
  });

  it("ignores touches while dragging is off for the row", () => {
    const { config } = setup(null);
    expect(config.onStartShouldSetPanResponder?.(event, gesture(0))).toBe(false);
    expect(config.onMoveShouldSetPanResponder?.(event, gesture(20))).toBe(false);
    expect(() => config.onPanResponderGrant?.(event, gesture(0))).not.toThrow();
    expect(() => config.onPanResponderMove?.(event, gesture(20))).not.toThrow();
    expect(() => config.onPanResponderRelease?.(event, gesture(20))).not.toThrow();
    expect(() => config.onPanResponderTerminate?.(event, gesture(20))).not.toThrow();
  });

  it("treats a plain tap as a tap: no drag starts and nothing is committed", () => {
    const handlers = makeHandlers();
    const { config } = setup(handlers);
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderMove?.(event, gesture(DRAG_START_THRESHOLD_PX));
    config.onPanResponderRelease?.(event, gesture(DRAG_START_THRESHOLD_PX));
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderTerminate?.(event, gesture(0));
    expect(handlers.onStart).not.toHaveBeenCalled();
    expect(handlers.onMove).not.toHaveBeenCalled();
    expect(handlers.onEnd).not.toHaveBeenCalled();
    expect(handlers.onCancel).not.toHaveBeenCalled();
  });

  it("starts the drag once the finger passes the threshold, then forwards move and end", () => {
    const handlers = makeHandlers();
    const { config } = setup(handlers);
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderMove?.(event, gesture(DRAG_START_THRESHOLD_PX + 1));
    config.onPanResponderMove?.(event, gesture(48));
    config.onPanResponderRelease?.(event, gesture(130));
    expect(handlers.onStart).toHaveBeenCalledTimes(1);
    expect(handlers.onMove).toHaveBeenNthCalledWith(1, DRAG_START_THRESHOLD_PX + 1);
    expect(handlers.onMove).toHaveBeenNthCalledWith(2, 48);
    expect(handlers.onEnd).toHaveBeenCalledWith(130);
    expect(handlers.onCancel).not.toHaveBeenCalled();
  });

  it("cancels a drag that is terminated, and can start a fresh drag afterwards", () => {
    const handlers = makeHandlers();
    const { config } = setup(handlers);
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderMove?.(event, gesture(-60));
    config.onPanResponderTerminate?.(event, gesture(-60));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderMove?.(event, gesture(30));
    expect(handlers.onStart).toHaveBeenCalledTimes(2);
  });

  it("uses the newest handlers on every event, so a re-render mid-drag keeps the drag going", () => {
    const first = makeHandlers();
    const { config, setHandlers } = setup(first);
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderMove?.(event, gesture(20));
    const next = makeHandlers();
    setHandlers(next);
    config.onPanResponderMove?.(event, gesture(64));
    config.onPanResponderRelease?.(event, gesture(64));
    expect(first.onStart).toHaveBeenCalledTimes(1);
    expect(first.onMove).toHaveBeenCalledTimes(1);
    expect(next.onStart).not.toHaveBeenCalled();
    expect(next.onMove).toHaveBeenCalledWith(64);
    expect(next.onEnd).toHaveBeenCalledWith(64);
  });

  it("renders TaskRow's drag handle with PanResponder created once and forwards drag callbacks", () => {
    const onReorderDragStart = vi.fn();
    const onReorderDragMove = vi.fn();
    const onReorderDragEnd = vi.fn();

    const props = {
      item: baseTask,
      canEdit: true,
      isOwner: true,
      canDragReorder: true,
      isPending: false,
      isTimerActive: false,
      now: 1_700_000_000_000,
      onToggleCompleted: vi.fn(),
      onToggleStart: vi.fn(),
      onEdit: vi.fn(),
      onOpenSubtasks: vi.fn(),
      onReorderDragStart,
      onReorderDragMove,
      onReorderDragEnd,
    };

    mocks.beginRender();
    const firstTree = TaskRow(props);
    // Re-render to verify PanResponder.create is only called once
    mocks.beginRender();
    TaskRow(props);
    expect(mocks.panResponderCreate).toHaveBeenCalledTimes(1);

    const handle = findFirst(
      firstTree,
      (el) =>
        el.props.accessibilityRole === "adjustable" &&
        el.props.accessibilityLabel === "Drag to reorder Buy milk"
    );
    expect(handle).not.toBeNull();
    expect(handle!.props.onMoveShouldSetPanResponderCapture).toBeUndefined();
    expect(typeof handle!.props.onStartShouldSetPanResponder).toBe("function");
    expect((handle!.props.onStartShouldSetPanResponder as (e: unknown, g: unknown) => boolean)(event, gesture(0))).toBe(true);

    (handle!.props.onPanResponderGrant as (e: unknown, g: unknown) => void)(event, gesture(0));
    (handle!.props.onPanResponderMove as (e: unknown, g: unknown) => void)(
      event,
      gesture(DRAG_START_THRESHOLD_PX + 10)
    );
    (handle!.props.onPanResponderRelease as (e: unknown, g: unknown) => void)(event, gesture(40));

    expect(onReorderDragStart).toHaveBeenCalledWith(baseTask);
    expect(onReorderDragMove).toHaveBeenCalledWith(baseTask, DRAG_START_THRESHOLD_PX + 10);
    expect(onReorderDragEnd).toHaveBeenCalledWith(baseTask, 40);
  });

  it("renders TaskBreakdownModal's subtask drag handle only when canDragTaskToReorder allows it", () => {
    const parentTask: TodoItem = {
      ...baseTask,
      subtasks: [
        {
          id: "sub-1",
          listId: "list-1",
          parentId: "t-1",
          text: "Step 1",
          completed: false,
          createdAt: 1_700_000_000_000,
          priority: "none",
          reminderSent: false,
          recurrence: "none",
        },
        {
          id: "sub-2",
          listId: "list-1",
          parentId: "t-1",
          text: "Step 2",
          completed: false,
          createdAt: 1_700_000_001_000,
          priority: "none",
          reminderSent: false,
          recurrence: "none",
        },
      ],
    };

    // In manual sort mode, each subtask drag handle renders with an active PanResponder
    mocks.beginRender();
    const manualTree = expandTree(
      TaskBreakdownModal({
        visible: true,
        task: parentTask,
        canEdit: true,
        sortMode: "manual",
        onClose: vi.fn(),
      })
    );
    expect(mocks.panResponderCreate).toHaveBeenCalledTimes(2);

    const handle = findFirst(
      manualTree,
      (el) =>
        el.props.accessibilityRole === "adjustable" &&
        el.props.accessibilityLabel === "Drag to reorder subtask Step 1"
    );
    expect(handle).not.toBeNull();
    expect((handle!.props.onStartShouldSetPanResponder as (e: unknown, g: unknown) => boolean)(event, gesture(0))).toBe(true);

    // When read-only (canEdit: false), subtask drag handle is omitted
    mocks.resetHookState();
    mocks.panResponderCreate.mockClear();
    mocks.beginRender();
    const readOnlyTree = expandTree(
      TaskBreakdownModal({
        visible: true,
        task: parentTask,
        canEdit: false,
        sortMode: "manual",
        onClose: vi.fn(),
      })
    );
    const hiddenHandle = findFirst(
      readOnlyTree,
      (el) => el.props.accessibilityLabel === "Drag to reorder subtask Step 1"
    );
    expect(hiddenHandle).toBeNull();
  });
});

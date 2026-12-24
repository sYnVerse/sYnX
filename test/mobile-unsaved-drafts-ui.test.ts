import { describe, it, expect, vi, beforeEach } from "vitest";
import { findFirst, collectText } from "./helpers/jsxTree";
import { UNSAVED_EDIT_BADGE_LABEL, type TodoItem, type TodoList } from "../shared";

const mocks = vi.hoisted(() => {
  let hookStates: unknown[] = [];
  let hookIndex = 0;

  const resetHooks = () => {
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

  const reactNative = {
    View,
    Text,
    TouchableOpacity,
    TextInput,
    ScrollView,
    Modal,
    KeyboardAvoidingView,
    ActivityIndicator,
    Platform: { OS: "ios" as "ios" | "android" | "web" },
    Animated: {
      Value: AnimatedValue,
      View: AnimatedView,
      timing: () => ({ start: (cb?: () => void) => cb?.() }),
      spring: () => ({ start: (cb?: () => void) => cb?.() }),
    },
    PanResponder: {
      create: (config: Record<string, unknown>) => ({ panHandlers: { ...config } }),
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
    Pin: IconStub,
    MoreHorizontal: IconStub,
    Circle: IconStub,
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
    resetHooks,
    beginRender,
    jsxRuntime,
    react,
    reactNative,
    lucideIcons,
    theme,
    primitives,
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

import { TaskRow } from "../mobile/src/components/TaskRow";
import { ListRow } from "../mobile/src/components/ListRow";
import { TaskBreakdownModal } from "../mobile/src/components/TaskBreakdownModal";

function expandTree(node: unknown): unknown {
  if (node == null || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map(expandTree);
  const el = node as { type: unknown; props: Record<string, unknown> };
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

const sampleTask: TodoItem = {
  id: "t-1",
  listId: "list-1",
  text: "Task 1",
  completed: false,
  createdAt: 1_700_000_000_000,
  priority: "none",
  reminderSent: false,
  recurrence: "none",
};

const sampleList: TodoList = {
  id: "list-1",
  name: "Work",
  ownerId: "user-1",
  createdAt: 1_700_000_000_000,
  shareMode: "private",
  isOwner: true,
};

describe("mobile unsaved draft UI indicators (#340)", () => {
  beforeEach(() => {
    mocks.resetHooks();
  });

  it("renders UNSAVED_EDIT_BADGE_LABEL in TaskRow only when hasUnsavedDraft is true", () => {
    const baseProps = {
      item: sampleTask,
      canEdit: true,
      isOwner: true,
      isPending: false,
      isTimerActive: false,
      now: 1_700_000_000_000,
      onToggleCompleted: vi.fn(),
      onToggleStart: vi.fn(),
      onEdit: vi.fn(),
      onOpenSubtasks: vi.fn(),
    };

    mocks.beginRender();
    const withDraft = TaskRow({ ...baseProps, hasUnsavedDraft: true });
    expect(collectText(withDraft)).toContain(UNSAVED_EDIT_BADGE_LABEL);

    mocks.resetHooks();
    mocks.beginRender();
    const clean = TaskRow({ ...baseProps, hasUnsavedDraft: false });
    expect(collectText(clean)).not.toContain(UNSAVED_EDIT_BADGE_LABEL);
  });

  it("renders unsaved edit badge in ListRow only when unsavedDraftCount > 0", () => {
    const withDrafts = ListRow({
      item: sampleList,
      isActive: false,
      isPinned: false,
      isShared: false,
      viewMode: "simple",
      pickingPinnedList: false,
      unsavedDraftCount: 3,
      onPress: vi.fn(),
      onOpenActions: vi.fn(),
    });
    expect(findFirst(withDrafts, (el) => el.props.accessibilityLabel === "3 unsaved edits")).not.toBeNull();

    const clean = ListRow({
      item: sampleList,
      isActive: false,
      isPinned: false,
      isShared: false,
      viewMode: "simple",
      pickingPinnedList: false,
      unsavedDraftCount: 0,
      onPress: vi.fn(),
      onOpenActions: vi.fn(),
    });
    expect(
      findFirst(
        clean,
        (el) =>
          typeof el.props.accessibilityLabel === "string" &&
          String(el.props.accessibilityLabel).includes("unsaved edit")
      )
    ).toBeNull();
  });

  it("renders UNSAVED_EDIT_BADGE_LABEL on subtask rows in TaskBreakdownModal when a draft exists", () => {
    const parentTask: TodoItem = {
      ...sampleTask,
      subtasks: [
        {
          ...sampleTask,
          id: "sub-1",
          parentId: "t-1",
          text: "Subtask 1",
        },
      ],
    };

    mocks.beginRender();
    const withDraft = expandTree(
      TaskBreakdownModal({
        visible: true,
        task: parentTask,
        sortMode: "manual",
        onClose: vi.fn(),
        recoveredDrafts: {
          "sub-1": {
            version: 1,
            kind: "modal",
            todoId: "sub-1",
            listId: "list-1",
            dirtyFields: ["text"],
            draftValues: { text: "Edited sub" },
            baseFields: { text: "Subtask 1" },
            isConflict: false,
            conflictingFields: [],
            savedAt: Date.now(),
          },
        },
      })
    );
    expect(collectText(withDraft)).toContain(UNSAVED_EDIT_BADGE_LABEL);

    mocks.resetHooks();
    mocks.beginRender();
    const clean = expandTree(
      TaskBreakdownModal({
        visible: true,
        task: parentTask,
        sortMode: "manual",
        onClose: vi.fn(),
        recoveredDrafts: {},
      })
    );
    expect(collectText(clean)).not.toContain(UNSAVED_EDIT_BADGE_LABEL);
  });
});

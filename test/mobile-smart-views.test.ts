import { beforeEach, describe, expect, it, vi } from "vitest";
import { findFirst, collectText } from "./helpers/jsxTree";
import type { SmartViewTask } from "../shared/smart-views";

const mocks = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__DEV__ = false;
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for("react.fragment") };
  const react: Record<string, unknown> = { ...jsxRuntime };
  react.default = react;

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
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const IconMock = function IconMock() {
    return null;
  };
  const useTimeStats = vi.fn((): { data: unknown; isLoading: boolean; error: unknown } => ({
    data: undefined,
    isLoading: false,
    error: null,
  }));

  return {
    jsxRuntime,
    react,
    View,
    Text,
    ScrollView,
    TouchableOpacity,
    ActivityIndicator,
    IconMock,
    useTimeStats,
  };
});

vi.mock("react", () => mocks.react);
vi.mock("react/jsx-runtime", () => mocks.jsxRuntime);
vi.mock("react/jsx-dev-runtime", () => mocks.jsxRuntime);
vi.mock("react-native", () => ({
  View: mocks.View,
  Text: mocks.Text,
  ScrollView: mocks.ScrollView,
  TouchableOpacity: mocks.TouchableOpacity,
  ActivityIndicator: mocks.ActivityIndicator,
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
vi.mock("lucide-react-native", () => ({
  ArrowLeft: mocks.IconMock,
  Check: mocks.IconMock,
  Play: mocks.IconMock,
  Square: mocks.IconMock,
}));
vi.mock("../mobile/src/context/AuthContext", () => ({
  useAuth: () => ({ user: { userId: "user-1", email: "u@example.com" } }),
}));
vi.mock("../mobile/src/hooks/useTimeStats", () => ({
  useTimeStats: mocks.useTimeStats,
}));
vi.mock("../mobile/src/context/ThemeContext", () => ({
  useTheme: () => ({
    theme: {
      accent: "#6366f1",
      accentLight: "#e0e7ff",
      bg: "#0f172a",
      cardBg: "#1e293b",
      cardBorder: "#334155",
      danger: "#ef4444",
      inputBg: "#1e293b",
      inputBorder: "#334155",
      textMuted: "#94a3b8",
      textPrimary: "#f8fafc",
      textSecondary: "#cbd5e1",
    },
  }),
}));

import { SmartViewPane } from "../mobile/src/components/SmartViewPane";

describe("mobile SmartViewPane (#394)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders tasks with source-list badges and invokes complete, jump, timer, and back callbacks", () => {
    const task: SmartViewTask = {
      id: "t1",
      listId: "l-work",
      listName: "Work",
      text: "Submit quarterly report",
      completed: false,
      reminderAt: Date.UTC(2026, 11, 15, 17, 0, 0),
      canEdit: true,
    };

    const onBack = vi.fn();
    const onSelectList = vi.fn();
    const onToggleComplete = vi.fn();
    const onEditTask = vi.fn();
    const onToggleTimer = vi.fn();

    const tree = SmartViewPane({
      kind: "today",
      tasks: [task],
      onBack,
      onSelectList,
      onToggleComplete,
      onEditTask,
      onToggleTimer,
    });

    expect(collectText(tree)).toContain("Today");
    expect(collectText(tree)).toContain("Submit quarterly report");
    expect(collectText(tree)).toContain("Work");

    const backBtn = findFirst(tree, (n) => n.props.testID === "smart-view-back-btn");
    const completeBtn = findFirst(tree, (n) => n.props.testID === "smart-view-complete-t1");
    const badgeBtn = findFirst(tree, (n) => n.props.testID === "smart-view-list-badge-t1");
    const timerBtn = findFirst(tree, (n) => n.props.testID === "smart-view-timer-t1");

    expect(backBtn).toBeTruthy();
    expect(completeBtn).toBeTruthy();
    expect(badgeBtn).toBeTruthy();
    expect(timerBtn).toBeTruthy();

    (backBtn!.props.onPress as () => void)();
    (completeBtn!.props.onPress as () => void)();
    (badgeBtn!.props.onPress as () => void)();
    (timerBtn!.props.onPress as () => void)();

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onToggleComplete).toHaveBeenCalledWith(task);
    expect(onSelectList).toHaveBeenCalledWith("l-work");
    expect(onToggleTimer).toHaveBeenCalledWith(task);
  });

  it("renders empty state when no tasks match the Smart View", () => {
    const tree = SmartViewPane({
      kind: "overdue",
      tasks: [],
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
    });

    const empty = findFirst(tree, (n) => n.props.testID === "smart-view-empty");
    expect(empty).toBeTruthy();
    expect(collectText(tree)).toContain("All caught up");
  });

  it("renders the logged today badge on Today when tracked seconds > 0", () => {
    mocks.useTimeStats.mockReturnValue({
      data: {
        dailySeries: [{ date: "2026-12-15", totalSeconds: 4500, timedCount: 2, untimedCount: 0 }],
      },
      isLoading: false,
      error: null,
    });
    const tree = SmartViewPane({
      kind: "today",
      tasks: [],
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
    });
    expect(collectText(tree)).toContain("⏱ 1h 15m logged today");
  });
});

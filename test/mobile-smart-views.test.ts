import { beforeEach, describe, expect, it, vi } from "vitest";
import { findFirst, collectText } from "./helpers/jsxTree";
import type { SmartViewTask } from "../shared/smart-views";

const mocks = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__DEV__ = false;
  let hookStates: unknown[] = [];
  let hookIndex = 0;

  const resetHooks = () => {
    hookStates = [];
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
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
  };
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
  const apiClient = {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  };
  const invalidateQueries = vi.fn().mockResolvedValue(undefined);
  const syncAllWidgets = vi.fn().mockResolvedValue(undefined);
  const promptForgottenTimerAdjustment = vi.fn();
  const showError = vi.fn();
  const showSuccess = vi.fn();
  const showToast = vi.fn();

  return {
    jsxRuntime,
    react,
    resetHooks,
    View,
    Text,
    ScrollView,
    TouchableOpacity,
    ActivityIndicator,
    IconMock,
    useTimeStats,
    apiClient,
    invalidateQueries,
    syncAllWidgets,
    promptForgottenTimerAdjustment,
    showError,
    showSuccess,
    showToast,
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
  AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: [], isLoading: false, refetch: vi.fn() }),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
}));
vi.mock("../mobile/src/api/client", () => ({
  apiClient: mocks.apiClient,
  getMobileOnlineStatus: () => true,
  rescheduleOverdue: vi.fn(),
}));
vi.mock("../mobile/src/context/ToastContext", () => ({
  useToast: () => ({
    showError: mocks.showError,
    showSuccess: mocks.showSuccess,
    showToast: mocks.showToast,
  }),
}));
vi.mock("../mobile/src/utils/feedback", () => ({
  getErrorMessage: (err: unknown) => (err instanceof Error ? err.message : String(err)),
}));
vi.mock("../mobile/src/utils/forgottenTimerPrompt", () => ({
  promptForgottenTimerAdjustment: mocks.promptForgottenTimerAdjustment,
}));
vi.mock("../mobile/src/services/widgetSync", () => ({
  syncAllWidgets: mocks.syncAllWidgets,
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
import { useSmartViews } from "../mobile/src/hooks/useSmartViews";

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

  it("renders Move all to Today and Tomorrow buttons on Overdue when editable tasks exist", () => {
    const overdueTask: SmartViewTask = {
      id: "t-ov",
      listId: "l-1",
      listName: "Inbox",
      text: "Pay utility bill",
      completed: false,
      reminderAt: Date.UTC(2026, 11, 10, 9, 0, 0),
      canEdit: true,
    };
    const onRescheduleOverdue = vi.fn();

    const tree = SmartViewPane({
      kind: "overdue",
      tasks: [overdueTask],
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
      onRescheduleOverdue,
    });

    const todayBtn = findFirst(
      tree,
      (n) => n.props.testID === "smart-view-reschedule-today"
    );
    const tomorrowBtn = findFirst(
      tree,
      (n) => n.props.testID === "smart-view-reschedule-tomorrow"
    );
    expect(todayBtn).toBeTruthy();
    expect(tomorrowBtn).toBeTruthy();

    (todayBtn!.props.onPress as () => void)();
    (tomorrowBtn!.props.onPress as () => void)();
    expect(onRescheduleOverdue).toHaveBeenNthCalledWith(1, "today");
    expect(onRescheduleOverdue).toHaveBeenNthCalledWith(2, "tomorrow");
  });

  it("hides overdue triage buttons when all overdue tasks are read-only", () => {
    const readOnlyTask: SmartViewTask = {
      id: "t-ro",
      listId: "l-ro",
      listName: "Shared",
      text: "Read only task",
      completed: false,
      reminderAt: Date.UTC(2026, 11, 10, 9, 0, 0),
      canEdit: false,
    };

    const tree = SmartViewPane({
      kind: "overdue",
      tasks: [readOnlyTask],
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
      onRescheduleOverdue: vi.fn(),
    });

    expect(
      findFirst(tree, (n) => n.props.testID === "smart-view-overdue-actions")
    ).toBeNull();
  });

  it("marks passed-earlier-today reminders in Today view with warning testID", () => {
    const nowMs = Date.UTC(2026, 11, 15, 14, 0, 0);
    const passedTodayTask: SmartViewTask = {
      id: "t-passed",
      listId: "l-1",
      listName: "Inbox",
      text: "Morning standup",
      completed: false,
      reminderAt: Date.UTC(2026, 11, 15, 9, 0, 0),
      canEdit: true,
    };
    const upcomingTodayTask: SmartViewTask = {
      id: "t-later",
      listId: "l-1",
      listName: "Inbox",
      text: "Evening review",
      completed: false,
      reminderAt: Date.UTC(2026, 11, 15, 18, 0, 0),
      canEdit: true,
    };

    const tree = SmartViewPane({
      kind: "today",
      tasks: [passedTodayTask, upcomingTodayTask],
      nowMs,
      timeZone: "UTC",
      onSelectList: vi.fn(),
      onToggleComplete: vi.fn(),
      onEditTask: vi.fn(),
      onToggleTimer: vi.fn(),
    });

    expect(
      findFirst(tree, (n) => n.props.testID === "smart-view-reminder-passed-t-passed")
    ).toBeTruthy();
    expect(
      findFirst(tree, (n) => n.props.testID === "smart-view-reminder-t-later")
    ).toBeTruthy();
  });
});

describe("mobile useSmartViews", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resetHooks();
  });

  it("toggleComplete calls apiClient.post (not apiClient.put) on /api/v1/todos/:id/completed", async () => {
    mocks.apiClient.post.mockResolvedValue({ data: { ok: true } });

    const task: SmartViewTask = {
      id: "task-123",
      listId: "list-1",
      listName: "Inbox",
      text: "Check off from Smart View",
      completed: false,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      "/api/v1/todos/task-123/completed",
      expect.objectContaining({
        completed: true,
        source: "app",
      })
    );
    expect(mocks.apiClient.put).not.toHaveBeenCalled();
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["todos", "list-1"] });
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["todos", "all"] });
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["time-stats"] });
    await vi.waitFor(() => {
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
  });

  it("toggleComplete encodes task.id and sends expectedReminderAt for recurring tasks", async () => {
    mocks.apiClient.post.mockResolvedValue({ data: { ok: true } });

    const task: SmartViewTask = {
      id: "task/with space#1",
      listId: "list-2",
      listName: "Work",
      text: "Monthly report",
      completed: false,
      recurrence: "monthly",
      reminderAt: 1734278400000,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      `/api/v1/todos/${encodeURIComponent("task/with space#1")}/completed`,
      expect.objectContaining({
        completed: true,
        expectedReminderAt: 1734278400000,
        source: "app",
      })
    );
    expect(mocks.apiClient.put).not.toHaveBeenCalled();
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["todos", "list-2"] });
    await vi.waitFor(() => {
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
  });

  it("toggleComplete unchecks a completed task and skips promptForgottenTimerAdjustment", async () => {
    mocks.apiClient.post.mockResolvedValue({
      data: { completion: { id: "comp-1", durationSeconds: 36000 } },
    });

    const task: SmartViewTask = {
      id: "task-done",
      listId: "list-1",
      listName: "Inbox",
      text: "Already done",
      completed: true,
      durationMinutes: 15,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      "/api/v1/todos/task-done/completed",
      expect.objectContaining({
        completed: false,
        source: "app",
      })
    );
    expect(mocks.promptForgottenTimerAdjustment).not.toHaveBeenCalled();
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["todos", "list-1"] });
    await vi.waitFor(() => {
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
  });

  it("toggleComplete sends expectedReminderAt: null for recurring tasks without reminderAt", async () => {
    mocks.apiClient.post.mockResolvedValue({ data: { ok: true } });

    const task: SmartViewTask = {
      id: "rec-null",
      listId: "list-3",
      listName: "Home",
      text: "Recurring no reminder",
      completed: false,
      recurrence: "weekly",
      reminderAt: null,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      "/api/v1/todos/rec-null/completed",
      expect.objectContaining({
        completed: true,
        expectedReminderAt: null,
        source: "app",
      })
    );
  });

  it("toggleComplete is a no-op for read-only tasks (canEdit: false)", async () => {
    const task: SmartViewTask = {
      id: "ro-1",
      listId: "list-1",
      listName: "Shared",
      text: "Read-only task",
      completed: false,
      canEdit: false,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.apiClient.post).not.toHaveBeenCalled();
    expect(mocks.invalidateQueries).not.toHaveBeenCalled();
    expect(mocks.syncAllWidgets).not.toHaveBeenCalled();
  });

  it("toggleComplete calls showError and skips cache/widget sync when apiClient.post rejects", async () => {
    mocks.apiClient.post.mockRejectedValue(new Error("Method not allowed (405)"));

    const task: SmartViewTask = {
      id: "err-405",
      listId: "list-1",
      listName: "Inbox",
      text: "Failing task",
      completed: false,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.showError).toHaveBeenCalledWith("Method not allowed (405)");
    expect(mocks.invalidateQueries).not.toHaveBeenCalled();
    expect(mocks.syncAllWidgets).not.toHaveBeenCalled();
  });

  it("toggleComplete invokes promptForgottenTimerAdjustment when forgotten timer threshold is exceeded", async () => {
    mocks.apiClient.post.mockResolvedValue({
      data: { completion: { id: "comp-77", durationSeconds: 36000 } },
    });

    const task: SmartViewTask = {
      id: "timer-1",
      listId: "list-1",
      listName: "Inbox",
      text: "Long task",
      completed: false,
      durationMinutes: 20,
      canEdit: true,
    };

    const { toggleComplete } = useSmartViews();
    await toggleComplete(task);

    expect(mocks.promptForgottenTimerAdjustment).toHaveBeenCalledTimes(1);
    expect(mocks.promptForgottenTimerAdjustment).toHaveBeenCalledWith({
      completionId: "comp-77",
      todoId: "timer-1",
      taskText: "Long task",
      elapsedSeconds: 36000,
      estimatedMinutes: 20,
      queryClient: expect.objectContaining({
        invalidateQueries: mocks.invalidateQueries,
      }),
    });
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["todos", "list-1"] });
    await vi.waitFor(() => {
      expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(1);
    });
  });

  it("toggleTimer picks todos.start (POST) vs todos.cancelStart (DELETE) on the shared /start path", async () => {
    mocks.apiClient.post.mockResolvedValue({ data: { ok: true } });
    mocks.apiClient.delete.mockResolvedValue({ data: { ok: true } });

    const { toggleTimer } = useSmartViews();

    await toggleTimer({
      id: "task-timer-1",
      listId: "list-1",
      listName: "Inbox",
      text: "Start me",
      completed: false,
      startedAt: null,
      canEdit: true,
    });

    expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      "/api/v1/todos/task-timer-1/start",
      expect.objectContaining({ startedAt: expect.any(Number) })
    );
    expect(mocks.apiClient.delete).not.toHaveBeenCalled();

    await toggleTimer({
      id: "task-timer-1",
      listId: "list-1",
      listName: "Inbox",
      text: "Stop me",
      completed: false,
      startedAt: 1734278400000,
      canEdit: true,
    });

    expect(mocks.apiClient.delete).toHaveBeenCalledTimes(1);
    expect(mocks.apiClient.delete).toHaveBeenCalledWith("/api/v1/todos/task-timer-1/start");
  });
});

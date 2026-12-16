import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findAll, findFirst } from "./helpers/jsxTree";
import type { SmartViewTask } from "../shared/smart-views";
import type { Todo } from "../backend/services/to-do-manager";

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
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
    useContext: (ctx: { _currentValue?: unknown }) => ctx?._currentValue,
    useOptimistic: <T>(passthrough: T) => [passthrough, () => {}] as const,
  };
  react.default = react;

  const makeFetcher = () => ({
    state: "idle",
    data: undefined,
    Form: "form",
    submit: vi.fn(),
    load: vi.fn(),
  });

  const storageState = {
    raw: null as string | null,
    writes: [] as Array<{ key: string; value: string }>,
  };

  return { react, jsxRuntime, resetHooks, beginRender, makeFetcher, storageState };
});

vi.mock("react", () => mocks.react);
vi.mock("../node_modules/react", () => mocks.react);
vi.mock("../node_modules/react/index.js", () => mocks.react);
vi.mock("react/jsx-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-runtime.js", () => mocks.jsxRuntime);
vi.mock("react/jsx-dev-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-dev-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-dev-runtime.js", () => mocks.jsxRuntime);
vi.mock("react-router", () => ({
  useFetcher: () => mocks.makeFetcher(),
  href: (path: string) => path,
}));
vi.mock("../web/app/guest-context", () => ({
  GuestContext: {
    _currentValue: {
      isLoggedIn: false,
      canSetReminders: true,
      currentUserId: "guest-user",
      listOwnerId: "guest-user",
      onGuestAction: vi.fn(),
    },
  },
}));
vi.mock("../web/app/client-storage", () => ({
  readStoredValue: () => mocks.storageState.raw,
  useHydrated: () => true,
  useStoredValue: () => [mocks.storageState.raw, () => {}] as const,
  writeStoredValue: (key: string, value: string) => {
    mocks.storageState.raw = value;
    mocks.storageState.writes.push({ key, value });
  },
  writeStoredValueStrict: (key: string, value: string) => {
    mocks.storageState.raw = value;
    mocks.storageState.writes.push({ key, value });
  },
}));

import { useGuestLists } from "../web/app/features/list/hooks/useGuestLists";
import { SmartViewPanel } from "../web/app/features/list/components/SmartViewPanel";
import { TodoItem } from "../web/app/features/list/components/TodoItem";
import todoPageSource from "../web/app/features/list/TodoPage.tsx?raw";

describe("web overdue triage & Today cue (#397)", () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.storageState.raw = null;
    mocks.storageState.writes = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("useGuestLists.rescheduleOverdue updates only incomplete overdue reminders across all or one guest list", () => {
    const fixedNow = Date.UTC(2026, 5, 15, 11, 0, 0);
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);

    const overdue = Date.UTC(2026, 5, 12, 9, 0, 0);
    const earlierToday = Date.UTC(2026, 5, 15, 8, 0, 0);

    mocks.storageState.raw = JSON.stringify([
      {
        id: "g-1",
        name: "List 1",
        owner_id: "guest-user",
        created_at: 1000,
        share_mode: "private",
        todos: [
          {
            id: "t1",
            listId: "g-1",
            text: "Overdue 1",
            completed: false,
            createdAt: 1000,
            priority: "none",
            reminderAt: overdue,
            reminderSent: true,
          },
          {
            id: "t2",
            listId: "g-1",
            text: "Today earlier",
            completed: false,
            createdAt: 1000,
            priority: "none",
            reminderAt: earlierToday,
            reminderSent: true,
          },
          {
            id: "t3",
            listId: "g-1",
            text: "Done overdue",
            completed: true,
            createdAt: 1000,
            priority: "none",
            reminderAt: overdue,
            reminderSent: true,
          },
        ],
      },
      {
        id: "g-2",
        name: "List 2",
        owner_id: "guest-user",
        created_at: 1000,
        share_mode: "private",
        todos: [
          {
            id: "t4",
            listId: "g-2",
            text: "Overdue 2",
            completed: false,
            createdAt: 1000,
            priority: "none",
            reminderAt: overdue,
            reminderSent: true,
          },
        ],
      },
    ]);

    const hook = useGuestLists({
      isLoggedIn: false,
      userId: "guest-user",
      serverLists: [],
      activeListId: "g-1",
    });

    // Scoped to g-1 only
    const singleCount = hook.rescheduleOverdue("tomorrow", "g-1");
    expect(singleCount).toBe(1);
    const afterSingle = JSON.parse(mocks.storageState.raw!) as Array<{
      id: string;
      todos: Array<{ id: string; reminderAt?: number; reminderSent?: boolean }>;
    }>;
    expect(afterSingle[0].todos.find((t) => t.id === "t1")?.reminderAt).toBeGreaterThan(fixedNow);
    expect(afterSingle[0].todos.find((t) => t.id === "t1")?.reminderSent).toBe(false);
    expect(afterSingle[0].todos.find((t) => t.id === "t2")?.reminderAt).toBe(earlierToday);
    expect(afterSingle[0].todos.find((t) => t.id === "t3")?.reminderAt).toBe(overdue);
    expect(afterSingle[1].todos.find((t) => t.id === "t4")?.reminderAt).toBe(overdue);

    // Cross-list remaining overdue (only t4 left)
    const crossCount = hook.rescheduleOverdue("today");
    expect(crossCount).toBe(1);
    const afterCross = JSON.parse(mocks.storageState.raw!) as Array<{
      id: string;
      todos: Array<{ id: string; reminderAt?: number; reminderSent?: boolean }>;
    }>;
    expect(afterCross[1].todos.find((t) => t.id === "t4")?.reminderAt).toBeGreaterThan(fixedNow);
    expect(afterCross[1].todos.find((t) => t.id === "t4")?.reminderSent).toBe(false);
  });

  it("SmartViewPanel renders overdue reschedule buttons and Today passed-time amber cue", () => {
    const nowMs = Date.UTC(2026, 11, 15, 14, 0, 0);
    const onRescheduleOverdue = vi.fn();

    const overdueTask: SmartViewTask = {
      id: "ov-1",
      listId: "l1",
      listName: "Inbox",
      text: "Overdue item",
      completed: false,
      reminderAt: Date.UTC(2026, 11, 14, 9, 0, 0),
      canEdit: true,
    };

    const overdueTree = SmartViewPanel({
      kind: "overdue",
      tasks: [overdueTask],
      nowMs,
      timeZone: "UTC",
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete: vi.fn(),
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
      onRescheduleOverdue,
    });

    const moveTodayBtn = findFirst(
      overdueTree,
      (n) => n.props["data-testid"] === "smart-view-reschedule-today"
    );
    const moveTomorrowBtn = findFirst(
      overdueTree,
      (n) => n.props["data-testid"] === "smart-view-reschedule-tomorrow"
    );
    expect(moveTodayBtn).toBeTruthy();
    expect(moveTomorrowBtn).toBeTruthy();

    (moveTodayBtn!.props.onClick as () => void)();
    (moveTomorrowBtn!.props.onClick as () => void)();
    expect(onRescheduleOverdue).toHaveBeenNthCalledWith(1, "today");
    expect(onRescheduleOverdue).toHaveBeenNthCalledWith(2, "tomorrow");

    const passedTodayTask: SmartViewTask = {
      id: "td-passed",
      listId: "l1",
      listName: "Inbox",
      text: "Missed morning check-in",
      completed: false,
      reminderAt: Date.UTC(2026, 11, 15, 9, 0, 0),
      canEdit: true,
    };
    const todayTree = SmartViewPanel({
      kind: "today",
      tasks: [passedTodayTask],
      nowMs,
      timeZone: "UTC",
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete: vi.fn(),
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
    });
    const passedBadge = findFirst(
      todayTree,
      (n) => n.props["data-testid"] === "smart-view-reminder-passed-td-passed"
    );
    expect(passedBadge).toBeTruthy();
    expect(String(passedBadge!.props.className)).toContain("amber");
  });

  it("TodoItem tints overdue reminders rose and passed-earlier-today reminders amber", () => {
    const nowMs = Date.UTC(2026, 11, 15, 14, 0, 0);
    const baseTodo: Todo = {
      id: "todo-1",
      listId: "l1",
      text: "Check report",
      completed: false,
      createdAt: 1000,
      priority: "none",
      reminderSent: true,
    };

    mocks.beginRender();
    const overdueTree = TodoItem({
      todo: { ...baseTodo, reminderAt: Date.UTC(2026, 11, 14, 9, 0, 0) },
      canEdit: true,
      nowMs,
      timeZone: "UTC",
    });
    const overdueBadge = findFirst(
      overdueTree,
      (n) => n.props["data-testid"] === "task-badge-reminder"
    );
    expect(String(overdueBadge!.props.className)).toContain("rose");

    mocks.beginRender();
    const passedTodayTree = TodoItem({
      todo: { ...baseTodo, reminderAt: Date.UTC(2026, 11, 15, 9, 0, 0) },
      canEdit: true,
      nowMs,
      timeZone: "UTC",
    });
    const passedBadge = findFirst(
      passedTodayTree,
      (n) => n.props["data-testid"] === "task-badge-reminder"
    );
    expect(String(passedBadge!.props.className)).toContain("amber");
  });

  it("TodoItem forwards nowMs and timeZone to recursive subtask TodoItem renders", () => {
    const nowMs = Date.UTC(2026, 11, 15, 14, 0, 0);
    const parentTodo: Todo = {
      id: "parent-1",
      listId: "l1",
      text: "Parent",
      completed: false,
      createdAt: 1000,
      priority: "none",
      reminderSent: false,
    };
    const activeSubtask: Todo = {
      id: "sub-1",
      listId: "l1",
      parentId: "parent-1",
      text: "Active subtask",
      completed: false,
      createdAt: 1001,
      priority: "none",
      reminderAt: Date.UTC(2026, 11, 14, 9, 0, 0),
      reminderSent: false,
    };

    mocks.beginRender();
    const tree = TodoItem({
      todo: parentTodo,
      subtasks: [activeSubtask],
      canEdit: true,
      nowMs,
      timeZone: "America/Los_Angeles",
    });

    const childTodoItems = findAll(tree, (n) => n.type === TodoItem);
    expect(childTodoItems).toHaveLength(1);
    expect(childTodoItems[0].props.isSubtask).toBe(true);
    expect(childTodoItems[0].props.nowMs).toBe(nowMs);
    expect(childTodoItems[0].props.timeZone).toBe("America/Los_Angeles");
  });

  it("signed-in Web handleSmartViewToggleComplete uses POST /api/v1/todos/:id/completed", () => {
    const start = todoPageSource.indexOf("const handleSmartViewToggleComplete =");
    expect(start).toBeGreaterThan(-1);
    const end = todoPageSource.indexOf("const handleSmartView", start + 1);
    expect(end).toBeGreaterThan(start);
    const handlerSource = todoPageSource.slice(start, end);

    expect(handlerSource).toContain(
      "fetch(`/api/v1/todos/${encodeURIComponent(task.id)}/completed`"
    );
    expect(handlerSource).toContain('method: "POST"');
    expect(handlerSource).not.toContain('method: "PUT"');
  });
});

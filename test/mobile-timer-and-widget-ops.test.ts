import { describe, it, expect, vi } from "vitest";
import currentListWidgetSource from "../mobile/src/widgets/CurrentListWidget.tsx?raw";
import pinnedListWidgetSource from "../mobile/src/widgets/PinnedListWidget.tsx?raw";
import agendaWidgetSource from "../mobile/src/widgets/AgendaWidget.tsx?raw";
import taskRowSource from "../mobile/src/components/TaskRow.tsx?raw";
import taskModalSource from "../mobile/src/components/TaskModal.tsx?raw";

const mocks = vi.hoisted(() => ({
  apiClient: {
    post: vi.fn(async () => ({ data: { todo: { id: "t-1", listId: "l-1", completed: true } } })),
    get: vi.fn(async () => ({ data: { todos: null } })),
    delete: vi.fn(),
  },
}));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}), removeItem: vi.fn(async () => {}) },
}));

vi.mock("../mobile/src/api/client", () => ({
  apiClient: mocks.apiClient,
  readMobileAccountStore: vi.fn(async () => ({ activeUserId: null, accounts: [] })),
  resolveAccountRequestAuth: vi.fn(async () => ({ isNonActiveAccount: false })),
  executeWithAccountAuth: vi.fn(async (_auth: unknown, fn: (cfg?: unknown) => Promise<unknown>) =>
    fn(undefined)
  ),
}));

vi.mock("../mobile/src/services/calendar", () => ({
  reconcileTasksWithNativeCalendar: vi.fn(),
}));

vi.mock("../mobile/src/services/listNames", () => ({
  getCachedListName: vi.fn(),
}));

vi.mock("../mobile/src/services/subtaskPromptNotification", () => ({
  notifyOpenSubtasksForTask: vi.fn(),
}));

import { fromWidgetPendingOp } from "../shared";
import { replayOutboxOp } from "../mobile/src/services/offlineOutbox";

describe("mobile timer & widget check-off ops (#102)", () => {
  it("replays widget op with completedAt tap timestamp, widget source, and opId via offlineOutbox", async () => {
    mocks.apiClient.post.mockClear();
    await replayOutboxOp(
      fromWidgetPendingOp({
        todoId: "t-1",
        listId: "l-1",
        completed: true,
        at: 1_795_100_000_000,
        opId: "w_t-1_1795100000000_abc",
      })
    );
    expect(mocks.apiClient.post).toHaveBeenCalledWith("/api/v1/todos/t-1/completed", {
      completed: true,
      completedAt: 1_795_100_000_000,
      source: "widget",
      opId: "w_t-1_1795100000000_abc",
    });

    mocks.apiClient.post.mockClear();
    await replayOutboxOp(
      fromWidgetPendingOp({
        todoId: "t-2",
        listId: "l-1",
        completed: true,
        at: 1_795_100_001_000,
      })
    );
    expect(mocks.apiClient.post).toHaveBeenCalledWith("/api/v1/todos/t-2/completed", {
      completed: true,
      completedAt: 1_795_100_001_000,
      source: "widget",
      opId: "widget:l-1:t-2:1795100001000",
    });
  });

  it("wires opId worklets, running timer ⏱ badge inside fixed taskTextWidth, and 'widget' directive in both list widgets", () => {
    for (const [name, src] of [
      ["CurrentListWidget", currentListWidgetSource],
      ["PinnedListWidget", pinnedListWidgetSource],
      ["AgendaWidget", agendaWidgetSource],
    ] as const) {
      expect(src, `${name} keeps 'widget' directive`).toMatch(/['"]widget['"];/);
      expect(src, `${name} stamps opId in worklet`).toContain("opId");
      expect(src, `${name} renders isRunning indicator`).toContain("task.isRunning");
      expect(src, `${name} keeps fixed width(taskTextWidth)`).toContain("width(taskTextWidth)");
      expect(src, `${name} shows ⏱ badge`).toContain("⏱");
      expect(src, `${name} avoids crypto.randomUUID inside worklet`).not.toContain("randomUUID");
    }
  });

  it("exposes Start/Stop controls in TaskRow and completion stats in TaskModal without regressing TaskRow rules", () => {
    expect(taskRowSource).toContain("Start timer for ${item.text}");
    expect(taskRowSource).toContain("Stop timer for ${item.text}");
    expect(taskRowSource).toContain("formatElapsedTimerLabel");
    expect(taskRowSource).toContain("<Play");
    expect(taskRowSource).not.toContain("<Pencil");
    expect(taskRowSource).not.toContain("<Trash2");

    expect(taskModalSource).toContain("formatTaskCompletionStatsLine");
    expect(taskModalSource).toContain("/completions?limit=20");
    expect(taskModalSource).toContain("todo-completions");
  });

  it("coordinates per-task completion epochs between useSetTodoCompleted and useStartTodo", async () => {
    const useStartTodoSource = (await import("../mobile/src/hooks/useStartTodo.ts?raw")).default;
    const useSetTodoCompletedSource = (
      await import("../mobile/src/hooks/useSetTodoCompleted.ts?raw")
    ).default;
    expect(useSetTodoCompletedSource).toContain("export function bumpTaskCompletionEpoch");
    expect(useSetTodoCompletedSource).toContain("export function getTaskCompletionEpoch");
    expect(useStartTodoSource).toContain("getTaskCompletionEpoch(queryClient, listId, vars.id)");
    expect(useStartTodoSource).toContain("context?.completionEpoch !== getTaskCompletionEpoch");
  });
});

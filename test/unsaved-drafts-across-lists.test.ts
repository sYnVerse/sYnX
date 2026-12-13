import { describe, expect, it } from "vitest";
import {
  RECOVERED_DRAFT_TTL_MS,
  UNSAVED_EDIT_BADGE_LABEL,
  countRecoveredDraftsByList,
  hasNonExpiredRecoveredDraftForTodo,
  type RecoveredTaskDraft,
} from "../shared/draft-recovery";
import todoItemSource from "../web/app/features/list/components/TodoItem.tsx?raw";
import sidebarSource from "../web/app/features/list/components/Sidebar.tsx?raw";
import taskRowSource from "../mobile/src/components/TaskRow.tsx?raw";
import listRowSource from "../mobile/src/components/ListRow.tsx?raw";
import taskBreakdownModalSource from "../mobile/src/components/TaskBreakdownModal.tsx?raw";

function makeDraft(
  overrides: Partial<RecoveredTaskDraft> & { todoId: string; listId: string }
): RecoveredTaskDraft {
  return {
    version: 1,
    kind: "modal",
    dirtyFields: ["text"],
    draftValues: { text: "Updated task" },
    baseFields: { text: "Original task" },
    isConflict: false,
    conflictingFields: [],
    savedAt: 1_000_000,
    ...overrides,
  };
}

describe("unsaved drafts across lists (#340)", () => {
  it("groups non-expired drafts by listId and skips expired drafts", () => {
    const now = 10_000_000_000;
    const drafts: Record<string, RecoveredTaskDraft> = {
      "todo-1": makeDraft({ todoId: "todo-1", listId: "list-a", savedAt: now - 1000 }),
      "todo-2": makeDraft({ todoId: "todo-2", listId: "list-a", savedAt: now - 5000 }),
      "todo-3": makeDraft({ todoId: "todo-3", listId: "list-b", savedAt: now - 2000 }),
      "todo-expired": makeDraft({
        todoId: "todo-expired",
        listId: "list-b",
        savedAt: now - RECOVERED_DRAFT_TTL_MS - 1,
      }),
      "todo-expired-only": makeDraft({
        todoId: "todo-expired-only",
        listId: "list-c",
        savedAt: now - RECOVERED_DRAFT_TTL_MS - 100,
      }),
    };

    expect(countRecoveredDraftsByList(drafts, now)).toEqual({
      "list-a": 2,
      "list-b": 1,
    });
  });

  it("checks whether a todo has a non-expired recovered draft", () => {
    const now = 10_000_000_000;
    const drafts: Record<string, RecoveredTaskDraft> = {
      "todo-fresh": makeDraft({ todoId: "todo-fresh", listId: "list-a", savedAt: now - 1000 }),
      "todo-stale": makeDraft({
        todoId: "todo-stale",
        listId: "list-a",
        savedAt: now - RECOVERED_DRAFT_TTL_MS - 1,
      }),
    };

    expect(hasNonExpiredRecoveredDraftForTodo(drafts, "todo-fresh", now)).toBe(true);
    expect(hasNonExpiredRecoveredDraftForTodo(drafts, "todo-stale", now)).toBe(false);
    expect(hasNonExpiredRecoveredDraftForTodo(drafts, "todo-missing", now)).toBe(false);
  });

  it("wires unsaved draft indicators into web TodoItem and Sidebar", () => {
    expect(UNSAVED_EDIT_BADGE_LABEL).toBe("Unsaved edit");
    expect(todoItemSource).toContain("hasUnsavedDraft");
    expect(todoItemSource).toContain("UNSAVED_EDIT_BADGE_LABEL");
    expect(todoItemSource).toContain("text-amber-800 dark:text-amber-300");
    expect(todoItemSource).toContain("onOpenDetails(todo)");
    expect(sidebarSource).toContain("draftCountsByList");
    expect(sidebarSource).toContain("text-amber-800 dark:text-amber-300");
    expect(sidebarSource).toContain("unsaved edit");
  });

  it("wires unsaved draft indicators into mobile TaskRow, ListRow, and TaskBreakdownModal", () => {
    expect(taskRowSource).toContain("hasUnsavedDraft");
    expect(taskRowSource).toContain("UNSAVED_EDIT_BADGE_LABEL");
    expect(listRowSource).toContain("unsavedDraftCount");
    expect(listRowSource).toContain("unsaved edit");
    expect(taskBreakdownModalSource).toContain("UNSAVED_EDIT_BADGE_LABEL");
  });
});

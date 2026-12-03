import { describe, it, expect } from "vitest";
import {
  prepareGuestMigrationTodos,
  remapGuestTodoIds,
} from "../backend/services/guest-migration";

function sequentialIds(): () => string {
  let n = 0;
  return () => `new-${++n}`;
}

describe("guest list migration id remapping", () => {
  it("points subtasks at their parent's new id within the same list", () => {
    const result = remapGuestTodoIds(
      [
        { id: "guest-parent" },
        { id: "guest-child", parentId: "guest-parent" },
      ],
      sequentialIds(),
    );
    expect(result).toEqual([
      { id: "new-1", parentId: null },
      { id: "new-2", parentId: "new-1" },
    ]);
  });

  it("keeps the link when a subtask comes before its parent", () => {
    const result = remapGuestTodoIds(
      [
        { id: "guest-child", parentId: "guest-parent" },
        { id: "guest-parent" },
      ],
      sequentialIds(),
    );
    expect(result[0].parentId).toBe(result[1].id);
  });

  it("drops a parent that isn't in the list, and ignores non-string parent ids", () => {
    const result = remapGuestTodoIds(
      [
        { id: "guest-child", parentId: "task-in-another-list" },
        { id: "guest-other", parentId: 42 },
        { parentId: "guest-child" },
      ],
      sequentialIds(),
    );
    expect(result[0]).toEqual({ id: "new-1", parentId: null });
    expect(result[1]).toEqual({ id: "new-2", parentId: null });
    // A task with no id still gets a fresh one and keeps its in-list parent.
    expect(result[2]).toEqual({ id: "new-3", parentId: "new-1" });
  });

  it("never reuses the guest ids", () => {
    const result = remapGuestTodoIds([{ id: "a" }, { id: "b", parentId: "a" }]);
    expect(result.map((t) => t.id)).not.toContain("a");
    expect(result.map((t) => t.id)).not.toContain("b");
    expect(new Set(result.map((t) => t.id)).size).toBe(2);
    expect(result[1].parentId).toBe(result[0].id);
  });

  it("orders parents first, flattens nested subtasks, and promotes open subtasks under completed parents (#283)", () => {
    const prepared = prepareGuestMigrationTodos(
      [
        { id: "grandchild", parentId: "child", completed: false, text: "Grandchild" },
        { id: "child", parentId: "open-parent", completed: false, text: "Child" },
        { id: "open-child-of-done", parentId: "done-parent", completed: false, text: "Orphan open" },
        { id: "done-child-of-done", parentId: "done-parent", completed: true, text: "Done sub" },
        { id: "done-parent", completed: true, text: "Done parent" },
        { id: "open-parent", completed: false, text: "Open parent" },
      ],
      sequentialIds(),
    );

    const byText = new Map(prepared.map((e) => [e.todo.text, e]));
    // Top-level rows come before any subtask rows so FK constraints always pass.
    const firstSubIdx = prepared.findIndex((e) => e.parentId !== null);
    expect(firstSubIdx).toBeGreaterThan(0);
    for (let i = firstSubIdx; i < prepared.length; i++) {
      expect(prepared[i].parentId).not.toBeNull();
    }

    // Open subtask stays attached to open parent.
    expect(byText.get("Child")?.parentId).toBe(byText.get("Open parent")?.id);
    // Completed subtask stays attached to completed parent.
    expect(byText.get("Done sub")?.parentId).toBe(byText.get("Done parent")?.id);
    // Legacy nested grandchild & open subtask under completed parent are promoted to top-level.
    expect(byText.get("Grandchild")?.parentId).toBeNull();
    expect(byText.get("Orphan open")?.parentId).toBeNull();
  });
});

/**
 * Helpers for moving a guest's browser-stored lists into their account.
 * Kept free of server-only imports so route code can use it.
 */

/** The id fields of a guest task, as read from untrusted local storage JSON. */
export type GuestTodoIds = { id?: unknown; parentId?: unknown };

/**
 * Gives every task in one guest list a fresh id and points each subtask at its
 * parent's new id. A parentId that doesn't match a task in the same list (or
 * isn't a string) becomes null, so a migrated subtask can never link to a task
 * in another list. Returns one entry per input task, in the same order.
 */
export function remapGuestTodoIds(
  todos: readonly GuestTodoIds[],
  newId: () => string = () => crypto.randomUUID(),
): Array<{ id: string; parentId: string | null }> {
  const idMap = new Map<string, string>();
  for (const todo of todos) {
    if (typeof todo.id === "string" && todo.id) {
      idMap.set(todo.id, newId());
    }
  }
  return todos.map((todo) => ({
    id: (typeof todo.id === "string" && idMap.get(todo.id)) || newId(),
    parentId: typeof todo.parentId === "string" ? (idMap.get(todo.parentId) ?? null) : null,
  }));
}

/**
 * Prepares guest todos for D1 migration: assigns fresh IDs, flattens any nested
 * grandchildren (depth > 1 or cycle), promotes open subtasks whose parent is completed
 * to top-level, and sorts top-level parents before subtasks so FK constraints succeed.
 */
export function prepareGuestMigrationTodos<
  T extends GuestTodoIds & { completed?: unknown },
>(
  todos: readonly T[],
  newId: () => string = () => crypto.randomUUID(),
): Array<{ todo: T; id: string; parentId: string | null }> {
  const remapped = remapGuestTodoIds(todos, newId);
  const byId = new Map<string, { todo: T; id: string; parentId: string | null }>();
  const entries = todos.map((todo, index) => {
    const entry = {
      todo,
      id: remapped[index].id,
      parentId: remapped[index].parentId,
    };
    byId.set(entry.id, entry);
    return entry;
  });

  // Flatten nested/cyclic links and promote open subtasks under completed parents.
  const normalized = entries.map((entry) => {
    if (!entry.parentId) return entry;
    const parent = byId.get(entry.parentId);
    if (!parent || parent.id === entry.id || parent.parentId !== null) {
      return { ...entry, parentId: null };
    }
    if (parent.todo.completed && !entry.todo.completed) {
      return { ...entry, parentId: null };
    }
    return entry;
  });

  const parents = normalized.filter((e) => e.parentId === null);
  const subtasks = normalized.filter((e) => e.parentId !== null);
  return [...parents, ...subtasks];
}

/**
 * Resolves a non-colliding list title when importing guest lists into an
 * account that already has lists. Appends `" (Guest)"` (or `" (Guest 2)"`, ...)
 * only if an existing list matches case-insensitively after trimming.
 */
export function resolveImportedListTitle(
  rawTitle: string,
  existingTitles: Iterable<string>,
  maxLength = 80,
): string {
  const base = (rawTitle.trim() || "My Tasks").slice(0, maxLength).trim() || "My Tasks";
  const taken = new Set<string>();
  for (const title of existingTitles) {
    const clean = title.trim().toLowerCase();
    if (clean) taken.add(clean);
  }

  if (!taken.has(base.toLowerCase())) {
    return base;
  }

  for (let suffixIndex = 1; ; suffixIndex++) {
    const suffix = suffixIndex === 1 ? " (Guest)" : ` (Guest ${suffixIndex})`;
    const allowedBaseLen = Math.max(1, maxLength - suffix.length);
    const trimmedBase = base.slice(0, allowedBaseLen).trimEnd() || base.slice(0, 1);
    const candidate = `${trimmedBase}${suffix}`.slice(0, maxLength);
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
}

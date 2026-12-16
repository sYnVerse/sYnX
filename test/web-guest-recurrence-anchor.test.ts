import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GUEST_STORAGE_KEY } from "../web/app/features/list/guest-lists";
import type { Todo } from "../backend/services/to-do-manager";

const mocks = vi.hoisted(() => {
  const store = new Map<string, string>();
  const react = {
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useMemo: <T>(factory: () => T) => factory(),
  };
  return { store, react };
});

vi.mock("react", () => mocks.react);
vi.mock("~/client-storage", () => ({
  readStoredValue: (key: string) => mocks.store.get(key) ?? null,
  writeStoredValue: (key: string, value: string | null) => {
    if (value === null) mocks.store.delete(key);
    else mocks.store.set(key, value);
    return true;
  },
  writeStoredValueStrict: (key: string, value: string | null) => {
    if (value === null) mocks.store.delete(key);
    else mocks.store.set(key, value);
    return true;
  },
  useHydrated: () => true,
  useStoredValue: (key: string) => [mocks.store.get(key) ?? null, vi.fn()] as const,
}));

import { useGuestLists } from "../web/app/features/list/hooks/useGuestLists";

function readGuestTodos(): Todo[] {
  const raw = mocks.store.get(GUEST_STORAGE_KEY);
  if (!raw) return [];
  const lists = JSON.parse(raw) as Array<{ todos: Todo[] }>;
  return lists[0]?.todos ?? [];
}

describe("useGuestLists recurrence anchor", () => {
  beforeEach(() => {
    mocks.store.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T08:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("initializes recurrenceAnchorAt on create, preserves on rescheduleOverdue and one-off update, and advances from anchor on toggle", () => {
    const guest = useGuestLists({
      isLoggedIn: false,
      userId: "guest_1",
      serverLists: [],
      activeListId: "guest_default",
    });

    const dec1 = Date.parse("2026-12-01T09:00:00Z");
    guest.handleGuestAction("create", {
      text: "Monthly rent",
      priority: "none",
      reminderAt: dec1,
      recurrence: "monthly",
    });

    let todos = readGuestTodos();
    expect(todos).toHaveLength(1);
    const id = todos[0].id;
    expect(todos[0].recurrenceAnchorAt).toBe(dec1);

    // Overdue triage moves reminderAt to Dec 16, preserves recurrenceAnchorAt = Dec 1
    const updatedCount = guest.rescheduleOverdue("today");
    expect(updatedCount).toBe(1);
    todos = readGuestTodos();
    expect(todos[0].reminderAt).toBeGreaterThan(dec1);
    expect(todos[0].recurrenceAnchorAt).toBe(dec1);

    // One-off updateTodo (updateRecurrenceAnchor: false) preserves anchor
    const dec18 = Date.parse("2026-12-18T11:00:00Z");
    guest.handleGuestAction("updateTodo", {
      id,
      reminderAt: dec18,
      updateRecurrenceAnchor: false,
    });
    todos = readGuestTodos();
    expect(todos[0].reminderAt).toBe(dec18);
    expect(todos[0].recurrenceAnchorAt).toBe(dec1);

    // Completing advances +1 month from Dec 1 anchor -> Jan 1 (in local TZ; check month/day)
    guest.handleGuestAction("toggle", { id });
    todos = readGuestTodos();
    expect(todos[0].completed).toBe(false);
    expect(todos[0].recurrenceAnchorAt).toBe(todos[0].reminderAt);
    const nextDate = new Date(todos[0].reminderAt!);
    expect(nextDate.getUTCFullYear()).toBe(2027);
    expect(nextDate.getUTCMonth()).toBe(0);
    expect(nextDate.getUTCDate()).toBe(1);

    // Updating with updateRecurrenceAnchor: true updates anchor
    const jan10 = Date.parse("2027-01-10T09:00:00Z");
    guest.handleGuestAction("updateTodo", {
      id,
      reminderAt: jan10,
      updateRecurrenceAnchor: true,
    });
    todos = readGuestTodos();
    expect(todos[0].reminderAt).toBe(jan10);
    expect(todos[0].recurrenceAnchorAt).toBe(jan10);
  });
});

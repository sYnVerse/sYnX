import { addCalendarInterval, getLocalTimeZone, isValidTimeZone } from "./time-zone";
import { parseRecurrence } from "./recurrence";
import type { SubtaskCompletionAction } from "./index";

/** Toast message shown when another device or queued offline op already completed this occurrence. */
export const ALREADY_COMPLETED_OCCURRENCE_MESSAGE = "This occurrence was already completed.";
/** Toast message shown when a quick-tap hits a real 409 conflict and refreshes from the server. */
export const UPDATED_ON_ANOTHER_DEVICE_MESSAGE = "Updated on another device — refreshed";

/** True when a task repeats on a schedule (not "none"). */
export function isRecurring(recurrence?: string | null): boolean {
  return Boolean(recurrence && recurrence !== "none");
}

/**
 * Next reminder timestamp for a recurrence pattern.
 *
 * With a valid IANA `timeZone`, daily/weekly/bi-weekly/monthly/custom repeats keep the same
 * local clock time across daylight saving changes (9:00 AM stays 9:00 AM),
 * and month/year repeats clamp to the end of shorter months (Jan 31 → Feb 28/29).
 * Without one, repeats advance on the UTC calendar.
 */
export function nextReminderAt(
  currentReminderAt: number | undefined | null,
  recurrence: string,
  timeZone?: string | null,
  recurrenceAnchorAt?: number | null,
  nowMs?: number
): number {
  const effectiveNow = nowMs ?? Date.now();
  const anchor = recurrenceAnchorAt ?? currentReminderAt ?? effectiveNow;
  const zone = timeZone && isValidTimeZone(timeZone) ? timeZone : "UTC";
  const parsed = parseRecurrence(recurrence);
  if (!parsed || parsed.kind !== "interval") return anchor;
  const step: { unit: "day" | "month"; amount: number } =
    parsed.unit === "days"
      ? { unit: "day", amount: parsed.interval }
      : parsed.unit === "weeks"
        ? { unit: "day", amount: parsed.interval * 7 }
        : parsed.unit === "months"
          ? { unit: "month", amount: parsed.interval }
          : { unit: "month", amount: parsed.interval * 12 };

  const threshold = Math.max(currentReminderAt ?? 0, effectiveNow);
  const oneDay = 24 * 60 * 60 * 1000;
  const advanceFromAnchor = (k: number): number => {
    if (k === 0) return anchor;
    const totalAmount = step.amount * k;
    try {
      return addCalendarInterval(anchor, step.unit, totalAmount, zone);
    } catch {
      // Runtime without Intl time zone data: fixed-interval fallback.
      if (step.unit === "day") return anchor + totalAmount * oneDay;
      const date = new Date(anchor);
      date.setUTCMonth(date.getUTCMonth() + totalAmount);
      return date.getTime();
    }
  };

  const maxUnitMs =
    step.unit === "day"
      ? step.amount * oneDay
      : step.amount * 31 * oneDay;
  let k = Math.floor((threshold - anchor) / maxUnitMs);
  while (advanceFromAnchor(k - 1) > threshold) {
    k -= 1;
  }
  while (advanceFromAnchor(k) <= threshold) {
    k += 1;
  }
  return advanceFromAnchor(k);
}

export type SetCompletedFields = {
  completed: boolean;
  reminderAt?: number | null;
  reminderSent?: boolean;
  recurrence?: string | null;
  recurrenceAnchorAt?: number | null;
  startedAt?: number | null;
  startedBy?: string | null;
};

export type SetCompletedLocalResult<T extends SetCompletedFields> = {
  todo: T;
  rescheduled: boolean;
};

/**
 * Pure local/optimistic application of an explicit done state.
 * Recurring tasks requested as done advance the reminder and stay uncompleted.
 * Completing a task also clears any active running timer.
 * Runs on the device/browser, so it defaults to the local time zone, matching
 * what the server does with the user's stored zone.
 */
export function applySetCompletedLocal<T extends SetCompletedFields>(
  todo: T,
  completed: boolean,
  timeZone: string | undefined = getLocalTimeZone(),
  nowMs: number = Date.now()
): SetCompletedLocalResult<T> {
  if (completed && isRecurring(todo.recurrence)) {
    const next = nextReminderAt(
      todo.reminderAt,
      String(todo.recurrence),
      timeZone,
      todo.recurrenceAnchorAt,
      nowMs
    );
    return {
      todo: {
        ...todo,
        completed: false,
        reminderAt: next,
        recurrenceAnchorAt: todo.recurrenceAnchorAt ?? todo.reminderAt,
        reminderSent: false,
        startedAt: undefined,
        startedBy: undefined,
      },
      rescheduled: true,
    };
  }

  if (Boolean(todo.completed) === Boolean(completed)) {
    if (completed && (todo.startedAt != null || todo.startedBy != null)) {
      return {
        todo: {
          ...todo,
          startedAt: undefined,
          startedBy: undefined,
        },
        rescheduled: false,
      };
    }
    return { todo, rescheduled: false };
  }

  if (completed) {
    return {
      todo: {
        ...todo,
        completed: true,
        startedAt: undefined,
        startedBy: undefined,
      },
      rescheduled: false,
    };
  }

  return { todo: { ...todo, completed: false }, rescheduled: false };
}

export type SubtaskPromptCandidate = {
  id: string;
  completed: boolean;
  parentId?: string | null;
  pendingDelete?: boolean;
  recurrence?: string | null;
  subtasks?: SubtaskPromptCandidate[];
};

/**
 * Returns incomplete subtasks belonging to `parent` (including subtasks waiting
 * for delete approval, matching `TodoManager.setCompleted`), combining `allTodos`
 * (matching `parentId === parent.id`) and `parent.subtasks` without duplicates.
 */
export function getIncompleteSubtasks<
  T extends {
    id: string;
    completed: boolean;
    parentId?: string | null;
    pendingDelete?: boolean;
  },
>(parent: { id: string; subtasks?: readonly T[] }, allTodos?: readonly T[]): T[] {
  const seen = new Set<string>();
  const incomplete: T[] = [];

  const collect = (items: readonly T[] | undefined) => {
    if (!items) return;
    for (const item of items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      if (!item.completed) {
        incomplete.push(item);
      }
    }
  };

  if (allTodos) {
    collect(allTodos.filter((item) => item.parentId === parent.id));
  }
  collect(parent.subtasks);
  return incomplete;
}

/**
 * True when completing a non-recurring top-level task should prompt the user
 * about its incomplete subtasks.
 */
export function shouldPromptSubtaskCompletion<
  T extends {
    id: string;
    completed: boolean;
    parentId?: string | null;
    pendingDelete?: boolean;
    recurrence?: string | null;
  },
>(
  parent: {
    id: string;
    completed: boolean;
    parentId?: string | null;
    pendingDelete?: boolean;
    recurrence?: string | null;
    subtasks?: readonly T[];
  },
  desiredCompleted: boolean,
  allTodos?: readonly T[]
): boolean {
  if (
    !desiredCompleted ||
    parent.completed ||
    parent.pendingDelete ||
    isRecurring(parent.recurrence)
  ) {
    return false;
  }
  const resolvedParentId =
    parent.parentId ?? allTodos?.find((item) => item.id === parent.id)?.parentId;
  if (resolvedParentId) return false;
  return getIncompleteSubtasks(parent, allTodos).length > 0;
}

/** Formats alert copy for completing or promoting incomplete subtasks. */
export function formatSubtaskCompletionPrompt(
  incompleteCount: number,
  pendingDeleteCount = 0
): {
  title: string;
  message: string;
  completeLabel: string;
  promoteLabel: string;
  cancelLabel: string;
} {
  const total = Math.max(1, incompleteCount);
  const pending = Math.max(0, Math.min(total, pendingDeleteCount));
  let message: string;
  if (pending === 0) {
    message =
      total === 1
        ? "This task has 1 incomplete subtask. Would you like to mark it complete too, or keep it open as a top-level task?"
        : `This task has ${total} incomplete subtasks. Would you like to mark them complete too, or keep them open as top-level tasks?`;
  } else if (pending >= total) {
    message =
      total === 1
        ? "This task has 1 incomplete subtask waiting for delete approval. Would you like to mark it complete too, or keep it open as a top-level task?"
        : `This task has ${total} incomplete subtasks waiting for delete approval. Would you like to mark them complete too, or keep them open as top-level tasks?`;
  } else {
    message = `This task has ${total} incomplete subtasks, including ${pending} waiting for delete approval. Would you like to mark them complete too, or keep them open as top-level tasks?`;
  }

  return {
    title: "Complete subtasks too?",
    message,
    completeLabel: "Yes, complete all",
    promoteLabel: "No, keep open",
    cancelLabel: "Cancel",
  };
}

/**
 * Returns the incomplete, non-recurring, non-pending-delete parent task when completing
 * `subtask` finishes that parent's last remaining open subtask; otherwise returns `null`.
 */
export function getParentToPromptOnLastSubtask<
  T extends {
    id: string;
    completed: boolean;
    parentId?: string | null;
    pendingDelete?: boolean;
    recurrence?: string | null;
    subtasks?: readonly T[];
  },
>(
  subtask: {
    id: string;
    completed: boolean;
    parentId?: string | null;
    pendingDelete?: boolean;
  },
  desiredCompleted: boolean,
  allTodos?: readonly T[]
): T | null {
  if (!desiredCompleted || subtask.completed || subtask.pendingDelete || !allTodos) {
    return null;
  }
  const parentId =
    subtask.parentId ?? allTodos.find((item) => item.id === subtask.id)?.parentId;
  if (!parentId) return null;

  const parent = allTodos.find((item) => item.id === parentId);
  if (!parent || parent.completed || parent.pendingDelete || isRecurring(parent.recurrence)) {
    return null;
  }

  const seen = new Set<string>();
  const siblings: { id: string; completed: boolean }[] = [];
  const collect = (
    items: readonly { id: string; completed: boolean }[] | undefined
  ) => {
    if (!items) return;
    for (const item of items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      siblings.push(item);
    }
  };
  collect(allTodos.filter((item) => item.parentId === parentId));
  collect(parent.subtasks);

  const otherOpen = siblings.filter((s) => s.id !== subtask.id && !s.completed);
  if (otherOpen.length > 0) return null;

  return parent;
}

/** Formats alert copy for completing a parent task after finishing its last open subtask. */
export function formatParentCompletionPrompt(parentTitle?: string): {
  title: string;
  message: string;
  completeLabel: string;
  keepOpenLabel: string;
} {
  const trimmed = parentTitle?.trim();
  return {
    title: "All subtasks complete!",
    message: trimmed
      ? `You finished the last subtask for "${trimmed}". Mark the parent task complete too?`
      : "You finished the last subtask. Mark the parent task complete too?",
    completeLabel: "Complete parent",
    keepOpenLabel: "Keep parent open",
  };
}

/**
 * Optimistically applies `setCompleted` to a list cache together with either
 * completing all incomplete subtasks (`"complete"`) or promoting them to
 * top-level tasks placed directly after the completed parent (`"promote"`).
 */
export function applySetCompletedWithSubtasksLocal<
  T extends SetCompletedFields & {
    id: string;
    parentId?: string | null;
    pendingDelete?: boolean;
    subtasks?: T[];
  },
>(
  todos: readonly T[] | undefined,
  id: string,
  completed: boolean,
  subtaskAction?: SubtaskCompletionAction,
  timeZone: string | undefined = getLocalTimeZone()
): T[] | undefined {
  if (!todos) return todos;

  // Recurring parents reschedule and stay open — only touch subtasks when the
  // parent actually becomes completed (matches nested-subtask handling below).
  const parentRow = todos.find((item) => item.id === id);
  const parentBecameCompleted = Boolean(
    completed &&
      parentRow &&
      applySetCompletedLocal(parentRow, completed, timeZone).todo.completed
  );

  const promotedIds = new Set<string>();
  if (parentBecameCompleted && subtaskAction === "promote") {
    for (const item of todos) {
      if (item.parentId === id && !item.completed) {
        promotedIds.add(item.id);
      }
    }
  }

  const promotedFromFlat =
    promotedIds.size > 0
      ? todos
          .filter((item) => promotedIds.has(item.id))
          .map((item) => ({ ...item, parentId: undefined }))
      : [];

  const nextList: T[] = [];

  for (const item of todos) {
    if (promotedIds.has(item.id)) {
      continue;
    }

    if (item.id === id) {
      const updatedParent = applySetCompletedLocal(item, completed, timeZone).todo;
      let nextSubtasks = item.subtasks;
      const promotedFromNested: T[] = [];

      if (parentBecameCompleted && subtaskAction === "complete" && item.subtasks) {
        nextSubtasks = item.subtasks.map((st) =>
          !st.completed ? applySetCompletedLocal(st, true, timeZone).todo : st
        );
      } else if (parentBecameCompleted && subtaskAction === "promote" && item.subtasks) {
        const kept: T[] = [];
        for (const st of item.subtasks) {
          if (!st.completed) {
            if (!promotedIds.has(st.id)) {
              promotedFromNested.push({ ...st, parentId: undefined });
            }
          } else {
            kept.push(st);
          }
        }
        nextSubtasks = kept;
      }

      nextList.push(
        nextSubtasks !== undefined ? { ...updatedParent, subtasks: nextSubtasks } : updatedParent
      );
      if (parentBecameCompleted && subtaskAction === "promote") {
        nextList.push(...promotedFromFlat, ...promotedFromNested);
      }
      continue;
    }

    if (
      item.parentId === id &&
      parentBecameCompleted &&
      subtaskAction === "complete" &&
      !item.completed
    ) {
      nextList.push(applySetCompletedLocal(item, true, timeZone).todo);
      continue;
    }

    if (item.subtasks?.some((st) => st.id === id)) {
      nextList.push({
        ...item,
        subtasks: item.subtasks.map((st) =>
          st.id === id ? applySetCompletedLocal(st, completed, timeZone).todo : st
        ),
      });
      continue;
    }

    nextList.push(item);
  }

  return nextList;
}

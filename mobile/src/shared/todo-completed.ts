import { addCalendarInterval, getLocalTimeZone, isValidTimeZone } from './time-zone';
import { parseRecurrence, type ParsedRecurrence } from './recurrence';
import type { SubtaskCompletionAction } from './index';

/** Toast message shown when another device or queued offline op already completed this occurrence. */
export const ALREADY_COMPLETED_OCCURRENCE_MESSAGE = 'This occurrence was already completed.';
/** Toast message shown when a quick-tap hits a real 409 conflict and refreshes from the server. */
export const UPDATED_ON_ANOTHER_DEVICE_MESSAGE = 'Updated on another device — refreshed';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/** True when a task repeats on a schedule (not "none"). */
export function isRecurring(recurrence?: string | null): boolean {
  return Boolean(recurrence && recurrence !== 'none');
}

function resolveRecurrenceStep(parsed: Extract<ParsedRecurrence, { kind: 'interval' }>): {
  unit: 'day' | 'month';
  amount: number;
} {
  if (parsed.unit === 'days') return { unit: 'day', amount: parsed.interval };
  if (parsed.unit === 'weeks') return { unit: 'day', amount: parsed.interval * 7 };
  if (parsed.unit === 'months') return { unit: 'month', amount: parsed.interval };
  return { unit: 'month', amount: parsed.interval * 12 };
}

function advanceCalendarFromAnchor(
  anchor: number,
  step: { unit: 'day' | 'month'; amount: number },
  multiplier: number,
  zone: string,
): number {
  if (multiplier === 0) return anchor;
  const totalAmount = step.amount * multiplier;
  try {
    return addCalendarInterval(anchor, step.unit, totalAmount, zone);
  } catch {
    if (step.unit === 'day') return anchor + totalAmount * ONE_DAY_MS;
    const date = new Date(anchor);
    date.setUTCMonth(date.getUTCMonth() + totalAmount);
    return date.getTime();
  }
}

/**
 * Next reminder timestamp for a recurrence pattern.
 * Keeps local clock time across DST when a valid IANA `timeZone` is provided,
 * and clamps month/year repeats to the end of shorter months.
 */
export function nextReminderAt(
  currentReminderAt: number | undefined | null,
  recurrence: string,
  timeZone?: string | null,
  recurrenceAnchorAt?: number | null,
  nowMs?: number,
): number {
  const effectiveNow = nowMs ?? Date.now();
  const anchor = recurrenceAnchorAt ?? currentReminderAt ?? effectiveNow;
  const zone = timeZone && isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const parsed = parseRecurrence(recurrence);
  if (!parsed || parsed.kind !== 'interval') return anchor;

  const step = resolveRecurrenceStep(parsed);
  const threshold = Math.max(currentReminderAt ?? 0, effectiveNow);
  const maxUnitMs = (step.unit === 'day' ? step.amount : step.amount * 31) * ONE_DAY_MS;

  let k = Math.floor((threshold - anchor) / maxUnitMs);
  while (advanceCalendarFromAnchor(anchor, step, k - 1, zone) > threshold) {
    k -= 1;
  }
  while (advanceCalendarFromAnchor(anchor, step, k, zone) <= threshold) {
    k += 1;
  }
  return advanceCalendarFromAnchor(anchor, step, k, zone);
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

function clearRunningTimer<T extends SetCompletedFields>(todo: T): T {
  return { ...todo, startedAt: undefined, startedBy: undefined };
}

/**
 * Pure local/optimistic application of an explicit done state.
 * Recurring tasks requested as done advance the reminder and stay uncompleted.
 * Completing a task also clears any active running timer.
 */
export function applySetCompletedLocal<T extends SetCompletedFields>(
  todo: T,
  completed: boolean,
  timeZone: string | undefined = getLocalTimeZone(),
  nowMs: number = Date.now(),
): SetCompletedLocalResult<T> {
  if (completed && isRecurring(todo.recurrence)) {
    const next = nextReminderAt(
      todo.reminderAt,
      String(todo.recurrence),
      timeZone,
      todo.recurrenceAnchorAt,
      nowMs,
    );
    return {
      todo: {
        ...clearRunningTimer(todo),
        completed: false,
        reminderAt: next,
        recurrenceAnchorAt: todo.recurrenceAnchorAt ?? todo.reminderAt,
        reminderSent: false,
      },
      rescheduled: true,
    };
  }

  if (Boolean(todo.completed) === Boolean(completed)) {
    const hasTimer = todo.startedAt != null || todo.startedBy != null;
    return {
      todo: completed && hasTimer ? clearRunningTimer(todo) : todo,
      rescheduled: false,
    };
  }

  return {
    todo: completed
      ? { ...clearRunningTimer(todo), completed: true }
      : { ...todo, completed: false },
    rescheduled: false,
  };
}

export type SubtaskPromptCandidate = {
  id: string;
  completed: boolean;
  parentId?: string | null;
  pendingDelete?: boolean;
  recurrence?: string | null;
  subtasks?: SubtaskPromptCandidate[];
};

function collectUniqueById<T extends { id: string }>(
  first: readonly T[] | undefined,
  second: readonly T[] | undefined,
): T[] {
  const byId = new Map<string, T>();
  for (const item of [...(first ?? []), ...(second ?? [])]) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return Array.from(byId.values());
}

/**
 * Returns incomplete subtasks belonging to `parent`, combining `allTodos`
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
  const flatMatches = allTodos?.filter((item) => item.parentId === parent.id);
  return collectUniqueById(flatMatches, parent.subtasks).filter((item) => !item.completed);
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
  allTodos?: readonly T[],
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

function buildSubtaskPromptMessage(total: number, pending: number): string {
  const plural = total === 1 ? 'subtask' : 'subtasks';
  const pronoun = total === 1 ? 'it' : 'them';
  const target = total === 1 ? 'a top-level task' : 'top-level tasks';
  if (pending === 0) {
    return `This task has ${total} incomplete ${plural}. Would you like to mark ${pronoun} complete too, or keep ${pronoun} open as ${target}?`;
  }
  if (pending >= total) {
    return `This task has ${total} incomplete ${plural} waiting for delete approval. Would you like to mark ${pronoun} complete too, or keep ${pronoun} open as ${target}?`;
  }
  return `This task has ${total} incomplete subtasks, including ${pending} waiting for delete approval. Would you like to mark them complete too, or keep them open as top-level tasks?`;
}

/** Formats alert copy for completing or promoting incomplete subtasks. */
export function formatSubtaskCompletionPrompt(
  incompleteCount: number,
  pendingDeleteCount = 0,
): {
  title: string;
  message: string;
  completeLabel: string;
  promoteLabel: string;
  cancelLabel: string;
} {
  const total = Math.max(1, incompleteCount);
  const pending = Math.max(0, Math.min(total, pendingDeleteCount));
  return {
    title: 'Complete subtasks too?',
    message: buildSubtaskPromptMessage(total, pending),
    completeLabel: 'Yes, complete all',
    promoteLabel: 'No, keep open',
    cancelLabel: 'Cancel',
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
  allTodos?: readonly T[],
): T | null {
  if (!desiredCompleted || subtask.completed || subtask.pendingDelete || !allTodos) {
    return null;
  }
  const parentId = subtask.parentId ?? allTodos.find((item) => item.id === subtask.id)?.parentId;
  if (!parentId) return null;

  const parent = allTodos.find((item) => item.id === parentId);
  if (!parent || parent.completed || parent.pendingDelete || isRecurring(parent.recurrence)) {
    return null;
  }

  const siblings = collectUniqueById<{ id: string; completed: boolean }>(
    allTodos.filter((item) => item.parentId === parentId),
    parent.subtasks,
  );
  return siblings.some((s) => s.id !== subtask.id && !s.completed) ? null : parent;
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
    title: 'All subtasks complete!',
    message: trimmed
      ? `You finished the last subtask for "${trimmed}". Mark the parent task complete too?`
      : 'You finished the last subtask. Mark the parent task complete too?',
    completeLabel: 'Complete parent',
    keepOpenLabel: 'Keep parent open',
  };
}

type CacheTodoItem = SetCompletedFields & {
  id: string;
  parentId?: string | null;
  pendingDelete?: boolean;
  subtasks?: CacheTodoItem[];
};

function updateParentNestedSubtasks<T extends CacheTodoItem>(
  subtasks: T[] | undefined,
  action: SubtaskCompletionAction | undefined,
  promotedIds: Set<string>,
  timeZone: string | undefined,
): { nextSubtasks: T[] | undefined; promotedFromNested: T[] } {
  if (!subtasks || !action) {
    return { nextSubtasks: subtasks, promotedFromNested: [] };
  }
  if (action === 'complete') {
    return {
      nextSubtasks: subtasks.map((st) =>
        !st.completed ? applySetCompletedLocal(st, true, timeZone).todo : st,
      ),
      promotedFromNested: [],
    };
  }
  const kept: T[] = [];
  const promotedFromNested: T[] = [];
  for (const st of subtasks) {
    if (st.completed) {
      kept.push(st);
    } else if (!promotedIds.has(st.id)) {
      promotedFromNested.push({ ...st, parentId: undefined });
    }
  }
  return { nextSubtasks: kept, promotedFromNested };
}

function collectPromotedSubtasks<T extends CacheTodoItem>(
  todos: readonly T[],
  parentId: string,
  enabled: boolean,
): { promotedIds: Set<string>; promotedFromFlat: T[] } {
  const promotedIds = new Set<string>();
  const promotedFromFlat: T[] = [];
  if (!enabled) return { promotedIds, promotedFromFlat };
  for (const item of todos) {
    if (item.parentId === parentId && !item.completed) {
      promotedIds.add(item.id);
      promotedFromFlat.push({ ...item, parentId: undefined });
    }
  }
  return { promotedIds, promotedFromFlat };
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
  timeZone: string | undefined = getLocalTimeZone(),
): T[] | undefined {
  if (!todos) return todos;

  const parentRow = todos.find((item) => item.id === id);
  const parentBecameCompleted = Boolean(
    completed && parentRow && applySetCompletedLocal(parentRow, completed, timeZone).todo.completed,
  );
  const { promotedIds, promotedFromFlat } = collectPromotedSubtasks(
    todos,
    id,
    parentBecameCompleted && subtaskAction === 'promote',
  );

  const nextList: T[] = [];
  for (const item of todos) {
    if (promotedIds.has(item.id)) continue;

    if (item.id === id) {
      const updatedParent = applySetCompletedLocal(item, completed, timeZone).todo;
      const { nextSubtasks, promotedFromNested } = updateParentNestedSubtasks(
        item.subtasks,
        parentBecameCompleted ? subtaskAction : undefined,
        promotedIds,
        timeZone,
      );
      nextList.push(
        nextSubtasks !== undefined ? { ...updatedParent, subtasks: nextSubtasks } : updatedParent,
      );
      if (parentBecameCompleted && subtaskAction === 'promote') {
        nextList.push(...promotedFromFlat, ...promotedFromNested);
      }
      continue;
    }

    if (
      item.parentId === id &&
      parentBecameCompleted &&
      subtaskAction === 'complete' &&
      !item.completed
    ) {
      nextList.push(applySetCompletedLocal(item, true, timeZone).todo);
      continue;
    }

    if (item.subtasks?.some((st) => st.id === id)) {
      nextList.push({
        ...item,
        subtasks: item.subtasks.map((st) =>
          st.id === id ? applySetCompletedLocal(st, completed, timeZone).todo : st,
        ),
      });
      continue;
    }
    nextList.push(item);
  }
  return nextList;
}

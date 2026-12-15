import type { PriorityLevel, RecurrencePattern } from "./index";
import {
  addCalendarInterval,
  fromWallClock,
  getLocalTimeZone,
  isValidTimeZone,
  toWallClock,
} from "./time-zone";

export type SmartViewKind = "today" | "overdue" | "upcoming";

export interface SmartViewTask {
  id: string;
  listId: string;
  listName: string;
  text: string;
  completed: boolean;
  priority?: PriorityLevel | string;
  recurrence?: RecurrencePattern | string;
  reminderAt?: number | null;
  reminderUserId?: string | null;
  durationMinutes?: number | null;
  startedAt?: number | null;
  parentId?: string | null;
  createdAt?: number;
  canEdit?: boolean;
  isOwner?: boolean;
  shareMode?: string;
  version?: number | null;
}

export interface SmartViewBounds {
  startOfToday: number;
  startOfTomorrow: number;
  startOfUpcomingEnd: number;
  timeZone: string;
}

const PRIORITY_RANK: Record<string, number> = {
  high: 0,
  medium: 1,
  low: 2,
  none: 3,
};

function priorityScore(priority: string | undefined): number {
  return PRIORITY_RANK[priority ?? "none"] ?? 3;
}

/**
 * Computes timezone-accurate local midnight boundaries for Overdue, Today,
 * and Upcoming (next 7 calendar days after today).
 */
export function getSmartViewBounds(
  nowMs: number,
  timeZone?: string
): SmartViewBounds {
  const resolvedZone = isValidTimeZone(timeZone)
    ? timeZone
    : getLocalTimeZone() ?? "UTC";

  const todayWall = toWallClock(nowMs, resolvedZone);
  const startOfToday = fromWallClock(
    {
      year: todayWall.year,
      month: todayWall.month,
      day: todayWall.day,
      hour: 0,
      minute: 0,
      second: 0,
      millisecond: 0,
    },
    resolvedZone
  );
  const startOfTomorrow = addCalendarInterval(
    startOfToday,
    "day",
    1,
    resolvedZone
  );
  const startOfUpcomingEnd = addCalendarInterval(
    startOfTomorrow,
    "day",
    7,
    resolvedZone
  );

  return {
    startOfToday,
    startOfTomorrow,
    startOfUpcomingEnd,
    timeZone: resolvedZone,
  };
}

/**
 * Classifies an incomplete, reminder-bearing task into `overdue`, `today`,
 * or `upcoming` (next 7 calendar days after today), or returns `null`.
 */
export function classifySmartViewTask(
  todo: Pick<SmartViewTask, "completed" | "reminderAt">,
  nowMs: number,
  timeZone?: string,
  precomputedBounds?: SmartViewBounds
): SmartViewKind | null {
  if (todo.completed) return null;
  if (todo.reminderAt == null || !Number.isFinite(todo.reminderAt)) {
    return null;
  }

  const bounds = precomputedBounds ?? getSmartViewBounds(nowMs, timeZone);
  if (todo.reminderAt < bounds.startOfToday) {
    return "overdue";
  }
  if (todo.reminderAt < bounds.startOfTomorrow) {
    return "today";
  }
  if (todo.reminderAt < bounds.startOfUpcomingEnd) {
    return "upcoming";
  }
  return null;
}

function compareSmartViewTasks(a: SmartViewTask, b: SmartViewTask): number {
  const remDiff = (a.reminderAt ?? 0) - (b.reminderAt ?? 0);
  if (remDiff !== 0) return remDiff;
  const prioDiff = priorityScore(a.priority) - priorityScore(b.priority);
  if (prioDiff !== 0) return prioDiff;
  return (a.createdAt ?? 0) - (b.createdAt ?? 0);
}

/**
 * Aggregates tasks across lists into `overdue`, `today`, and `upcoming` buckets,
 * sorted chronologically by `reminderAt` ascending (tie-breaking by priority, then `createdAt`).
 */
export function groupSmartViewTasks<T extends SmartViewTask>(
  todos: readonly T[],
  nowMs: number,
  timeZone?: string
): Record<SmartViewKind, T[]> {
  const bounds = getSmartViewBounds(nowMs, timeZone);
  const grouped: Record<SmartViewKind, T[]> = {
    overdue: [],
    today: [],
    upcoming: [],
  };

  for (const todo of todos) {
    const kind = classifySmartViewTask(todo, nowMs, timeZone, bounds);
    if (kind) {
      grouped[kind].push(todo);
    }
  }

  grouped.overdue.sort(compareSmartViewTasks);
  grouped.today.sort(compareSmartViewTasks);
  grouped.upcoming.sort(compareSmartViewTasks);

  return grouped;
}

/**
 * Returns the item counts for `overdue`, `today`, and `upcoming` smart views.
 */
export function getSmartViewCounts(
  todos: readonly SmartViewTask[],
  nowMs: number,
  timeZone?: string
): Record<SmartViewKind, number> {
  const bounds = getSmartViewBounds(nowMs, timeZone);
  const counts: Record<SmartViewKind, number> = {
    overdue: 0,
    today: 0,
    upcoming: 0,
  };

  for (const todo of todos) {
    const kind = classifySmartViewTask(todo, nowMs, timeZone, bounds);
    if (kind) {
      counts[kind] += 1;
    }
  }
  return counts;
}

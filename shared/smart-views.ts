import type { PriorityLevel, RecurrencePattern } from "./index";
import {
  addCalendarInterval,
  fromWallClock,
  getLocalTimeZone,
  isValidTimeZone,
  toWallClock,
} from "./time-zone";

export type SmartViewKind = "today" | "overdue" | "upcoming" | "unscheduled";

export type OverdueRescheduleTarget = "today" | "tomorrow";

export type QuickScheduleTarget = "today" | "tomorrow" | "next_week";

export interface SmartViewTask {
  id: string;
  listId: string;
  listName: string;
  text: string;
  completed: boolean;
  priority?: PriorityLevel | string;
  recurrence?: RecurrencePattern | string;
  recurrenceAnchorAt?: number | null;
  reminderAt?: number | null;
  reminderUserId?: string | null;
  durationMinutes?: number | null;
  startedAt?: number | null;
  parentId?: string | null;
  createdAt?: number;
  canEdit?: boolean;
  isOwner?: boolean;
  shareMode?: string;
  pendingDelete?: boolean;
  canDeleteDirectly?: boolean;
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
  const resolvedZone = resolveSmartViewTimeZone(timeZone);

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
 * Classifies an incomplete, top-level task into `overdue`, `today`,
 * `upcoming` (next 7 calendar days after today), or `unscheduled`, or returns `null`.
 * Subtasks (`parentId != null`) and completed tasks are always excluded (`null`).
 */
export function classifySmartViewTask(
  todo: Pick<SmartViewTask, "completed" | "reminderAt" | "parentId">,
  nowMs: number,
  timeZone?: string,
  precomputedBounds?: SmartViewBounds
): SmartViewKind | null {
  if (todo.completed || todo.parentId != null) return null;
  if (todo.reminderAt == null || !Number.isFinite(todo.reminderAt)) {
    return "unscheduled";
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

function compareUnscheduledTasks(a: SmartViewTask, b: SmartViewTask): number {
  const prioDiff = priorityScore(a.priority) - priorityScore(b.priority);
  if (prioDiff !== 0) return prioDiff;
  return (a.createdAt ?? 0) - (b.createdAt ?? 0);
}

/**
 * Aggregates top-level incomplete tasks across lists into `overdue`, `today`,
 * `upcoming`, and `unscheduled` buckets.
 * Scheduled buckets sort by `reminderAt` ascending (tie-breaking by priority, then `createdAt`);
 * `unscheduled` sorts by priority ascending (high, medium, low, none), then `createdAt` ascending.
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
    unscheduled: [],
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
  grouped.unscheduled.sort(compareUnscheduledTasks);

  return grouped;
}

/**
 * Returns the item counts for `overdue`, `today`, `upcoming`, and `unscheduled` smart views.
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
    unscheduled: 0,
  };

  for (const todo of todos) {
    const kind = classifySmartViewTask(todo, nowMs, timeZone, bounds);
    if (kind) {
      counts[kind] += 1;
    }
  }
  return counts;
}

/**
 * Groups all subtasks (`parentId != null`) by `parentId`, ordering incomplete
 * subtasks first and tie-breaking by `createdAt` ascending.
 */
export function groupSubtasksByParentId<
  T extends Pick<SmartViewTask, "id" | "parentId" | "completed" | "createdAt">
>(todos: readonly T[]): Record<string, T[]> {
  const grouped: Record<string, T[]> = {};

  for (const todo of todos) {
    if (todo.parentId == null) continue;
    let bucket = grouped[todo.parentId];
    if (!bucket) {
      bucket = [];
      grouped[todo.parentId] = bucket;
    }
    bucket.push(todo);
  }

  for (const bucket of Object.values(grouped)) {
    bucket.sort((a, b) => {
      if (a.completed !== b.completed) {
        return a.completed ? 1 : -1;
      }
      return (a.createdAt ?? 0) - (b.createdAt ?? 0);
    });
  }

  return grouped;
}

/**
 * Computes a quick-schedule `reminderAt` epoch ms in `timeZone`:
 * - `"today"`: 9:00 AM today if strictly > `nowMs`; else next top-of-hour today (`hour + 1:00`) if `hour < 23`;
 *   else clamped to `23:59:59` of today (never rolling into tomorrow).
 * - `"tomorrow"`: 9:00 AM tomorrow.
 * - `"next_week"`: next Monday at 9:00 AM (always +7 days if today is Monday).
 */
export function computeQuickScheduleReminderAt(
  target: QuickScheduleTarget,
  nowMs: number,
  timeZone?: string
): number {
  const resolvedZone = resolveSmartViewTimeZone(timeZone);
  const nowWall = toWallClock(nowMs, resolvedZone);
  const todayMidnight = fromWallClock(
    {
      year: nowWall.year,
      month: nowWall.month,
      day: nowWall.day,
      hour: 0,
      minute: 0,
      second: 0,
      millisecond: 0,
    },
    resolvedZone
  );

  if (target === "today") {
    const nineAmToday = fromWallClock(
      {
        year: nowWall.year,
        month: nowWall.month,
        day: nowWall.day,
        hour: 9,
        minute: 0,
        second: 0,
        millisecond: 0,
      },
      resolvedZone
    );
    if (nineAmToday > nowMs) {
      return nineAmToday;
    }
    if (nowWall.hour < 23) {
      return fromWallClock(
        {
          year: nowWall.year,
          month: nowWall.month,
          day: nowWall.day,
          hour: nowWall.hour + 1,
          minute: 0,
          second: 0,
          millisecond: 0,
        },
        resolvedZone
      );
    }
    return fromWallClock(
      {
        year: nowWall.year,
        month: nowWall.month,
        day: nowWall.day,
        hour: 23,
        minute: 59,
        second: 59,
        millisecond: 0,
      },
      resolvedZone
    );
  }

  if (target === "tomorrow") {
    const tomorrowMidnight = addCalendarInterval(todayMidnight, "day", 1, resolvedZone);
    const tomorrowWall = toWallClock(tomorrowMidnight, resolvedZone);
    return fromWallClock(
      {
        year: tomorrowWall.year,
        month: tomorrowWall.month,
        day: tomorrowWall.day,
        hour: 9,
        minute: 0,
        second: 0,
        millisecond: 0,
      },
      resolvedZone
    );
  }

  const utcDay = new Date(Date.UTC(nowWall.year, nowWall.month - 1, nowWall.day)).getUTCDay();
  const daysUntilNextMonday = (8 - utcDay) % 7 || 7;
  const nextMondayMidnight = addCalendarInterval(
    todayMidnight,
    "day",
    daysUntilNextMonday,
    resolvedZone
  );
  const nextMondayWall = toWallClock(nextMondayMidnight, resolvedZone);
  return fromWallClock(
    {
      year: nextMondayWall.year,
      month: nextMondayWall.month,
      day: nextMondayWall.day,
      hour: 9,
      minute: 0,
      second: 0,
      millisecond: 0,
    },
    resolvedZone
  );
}

function resolveSmartViewTimeZone(timeZone?: string): string {
  return isValidTimeZone(timeZone) ? timeZone : getLocalTimeZone() ?? "UTC";
}

/**
 * Computes a rescheduled `reminderAt` epoch ms for an overdue task on either
 * today's or tomorrow's local calendar date in `timeZone`, preserving the
 * original local wall-clock hour and minute when possible.
 *
 * When `target === "today"` and the preserved time today is already `<= nowMs`,
 * advances to the next top-of-the-hour today (`nowWall.hour + 1`, `minute: 0`),
 * capping at `23:59` today when `nowWall.hour === 23` (or `nowMs + 15m` if `23:59 <= nowMs`).
 */
export function computeRescheduledReminderAt(
  originalReminderAt: number,
  target: OverdueRescheduleTarget,
  nowMs: number,
  timeZone?: string
): number {
  const resolvedZone = resolveSmartViewTimeZone(timeZone);
  const origWall = toWallClock(originalReminderAt, resolvedZone);
  const nowWall = toWallClock(nowMs, resolvedZone);

  if (target === "tomorrow") {
    const todayMidnight = fromWallClock(
      {
        year: nowWall.year,
        month: nowWall.month,
        day: nowWall.day,
        hour: 0,
        minute: 0,
        second: 0,
        millisecond: 0,
      },
      resolvedZone
    );
    const tomorrowMidnight = addCalendarInterval(todayMidnight, "day", 1, resolvedZone);
    const tomorrowWall = toWallClock(tomorrowMidnight, resolvedZone);
    return fromWallClock(
      {
        year: tomorrowWall.year,
        month: tomorrowWall.month,
        day: tomorrowWall.day,
        hour: origWall.hour,
        minute: origWall.minute,
        second: 0,
        millisecond: 0,
      },
      resolvedZone
    );
  }

  const todayPreserved = fromWallClock(
    {
      year: nowWall.year,
      month: nowWall.month,
      day: nowWall.day,
      hour: origWall.hour,
      minute: origWall.minute,
      second: 0,
      millisecond: 0,
    },
    resolvedZone
  );
  if (todayPreserved > nowMs) {
    return todayPreserved;
  }

  if (nowWall.hour < 23) {
    return fromWallClock(
      {
        year: nowWall.year,
        month: nowWall.month,
        day: nowWall.day,
        hour: nowWall.hour + 1,
        minute: 0,
        second: 0,
        millisecond: 0,
      },
      resolvedZone
    );
  }

  const endOfToday = fromWallClock(
    {
      year: nowWall.year,
      month: nowWall.month,
      day: nowWall.day,
      hour: 23,
      minute: 59,
      second: 0,
      millisecond: 0,
    },
    resolvedZone
  );
  if (endOfToday > nowMs) {
    return endOfToday;
  }
  return nowMs + 15 * 60 * 1000;
}

/**
 * Returns incomplete, editable tasks whose `reminderAt` is strictly before `startOfToday`.
 */
export function getEditableOverdueTasks<
  T extends { completed?: boolean; reminderAt?: number | null; canEdit?: boolean }
>(tasks: readonly T[], nowMs: number, timeZone?: string): T[] {
  const bounds = getSmartViewBounds(nowMs, timeZone);
  return tasks.filter(
    (task) =>
      !task.completed &&
      task.reminderAt != null &&
      Number.isFinite(task.reminderAt) &&
      task.reminderAt < bounds.startOfToday &&
      task.canEdit !== false
  );
}

/**
 * Returns `true` when an incomplete task's reminder was scheduled earlier today
 * (`>= bounds.startOfToday && < nowMs`), i.e. due earlier today while still in Today.
 */
export function isReminderTimePassedToday(
  todo: { completed?: boolean; reminderAt?: number | null },
  nowMs: number,
  timeZone?: string,
  precomputedBounds?: SmartViewBounds
): boolean {
  if (todo.completed) return false;
  if (todo.reminderAt == null || !Number.isFinite(todo.reminderAt)) {
    return false;
  }
  const bounds = precomputedBounds ?? getSmartViewBounds(nowMs, timeZone);
  return todo.reminderAt >= bounds.startOfToday && todo.reminderAt < nowMs;
}

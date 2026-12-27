import type { PriorityLevel, RecurrencePattern } from './index';
import {
  addCalendarInterval,
  fromWallClock,
  getLocalTimeZone,
  isValidTimeZone,
  toWallClock,
} from './time-zone';

export type SmartViewKind = 'today' | 'overdue' | 'upcoming' | 'unscheduled';
export type OverdueRescheduleTarget = 'today' | 'tomorrow';
export type QuickScheduleTarget = 'today' | 'tomorrow' | 'next_week';

export interface SmartViewTask {
  id: string;
  listId: string;
  listName: string;
  text: string;
  completed: boolean;
  priority?: PriorityLevel | (string & {});
  recurrence?: RecurrencePattern | (string & {});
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
  return PRIORITY_RANK[priority ?? 'none'] ?? 3;
}

function resolveSmartViewTimeZone(timeZone?: string): string {
  return isValidTimeZone(timeZone) ? timeZone : (getLocalTimeZone() ?? 'UTC');
}

function dayWallClockMs(
  day: { year: number; month: number; day: number },
  time: { hour: number; minute: number; second?: number },
  zone: string,
): number {
  return fromWallClock(
    {
      year: day.year,
      month: day.month,
      day: day.day,
      hour: time.hour,
      minute: time.minute,
      second: time.second ?? 0,
      millisecond: 0,
    },
    zone,
  );
}

function offsetDayWallClockMs(
  todayMidnight: number,
  dayOffset: number,
  time: { hour: number; minute: number; second?: number },
  zone: string,
): number {
  const shiftedMidnight = addCalendarInterval(todayMidnight, 'day', dayOffset, zone);
  return dayWallClockMs(toWallClock(shiftedMidnight, zone), time, zone);
}

/**
 * Computes timezone-accurate local midnight boundaries for Overdue, Today,
 * and Upcoming (next 7 calendar days after today).
 */
export function getSmartViewBounds(nowMs: number, timeZone?: string): SmartViewBounds {
  const resolvedZone = resolveSmartViewTimeZone(timeZone);
  const startOfToday = dayWallClockMs(
    toWallClock(nowMs, resolvedZone),
    { hour: 0, minute: 0 },
    resolvedZone,
  );
  const startOfTomorrow = addCalendarInterval(startOfToday, 'day', 1, resolvedZone);
  const startOfUpcomingEnd = addCalendarInterval(startOfTomorrow, 'day', 7, resolvedZone);
  return { startOfToday, startOfTomorrow, startOfUpcomingEnd, timeZone: resolvedZone };
}

/**
 * Classifies an incomplete, top-level task into `overdue`, `today`, `upcoming`, or `unscheduled`.
 */
export function classifySmartViewTask(
  todo: Pick<SmartViewTask, 'completed' | 'reminderAt' | 'parentId'>,
  nowMs: number,
  timeZone?: string,
  precomputedBounds?: SmartViewBounds,
): SmartViewKind | null {
  if (todo.completed || todo.parentId != null) return null;
  if (todo.reminderAt == null || !Number.isFinite(todo.reminderAt)) return 'unscheduled';

  const bounds = precomputedBounds ?? getSmartViewBounds(nowMs, timeZone);
  if (todo.reminderAt < bounds.startOfToday) return 'overdue';
  if (todo.reminderAt < bounds.startOfTomorrow) return 'today';
  if (todo.reminderAt < bounds.startOfUpcomingEnd) return 'upcoming';
  return null;
}

function compareUnscheduledTasks(a: SmartViewTask, b: SmartViewTask): number {
  const prioDiff = priorityScore(a.priority) - priorityScore(b.priority);
  if (prioDiff !== 0) return prioDiff;
  return (a.createdAt ?? 0) - (b.createdAt ?? 0);
}

function compareSmartViewTasks(a: SmartViewTask, b: SmartViewTask): number {
  const remDiff = (a.reminderAt ?? 0) - (b.reminderAt ?? 0);
  if (remDiff !== 0) return remDiff;
  return compareUnscheduledTasks(a, b);
}

/**
 * Aggregates top-level incomplete tasks across lists into smart view buckets.
 */
export function groupSmartViewTasks<T extends SmartViewTask>(
  todos: readonly T[],
  nowMs: number,
  timeZone?: string,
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
    if (kind) grouped[kind].push(todo);
  }
  grouped.overdue.sort(compareSmartViewTasks);
  grouped.today.sort(compareSmartViewTasks);
  grouped.upcoming.sort(compareSmartViewTasks);
  grouped.unscheduled.sort(compareUnscheduledTasks);
  return grouped;
}

/**
 * Returns the item counts for smart views.
 */
export function getSmartViewCounts(
  todos: readonly SmartViewTask[],
  nowMs: number,
  timeZone?: string,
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
    if (kind) counts[kind] += 1;
  }
  return counts;
}

/**
 * Groups all subtasks (`parentId != null`) by `parentId`, incomplete first.
 */
export function groupSubtasksByParentId<
  T extends Pick<SmartViewTask, 'id' | 'parentId' | 'completed' | 'createdAt'>,
>(todos: readonly T[]): Record<string, T[]> {
  const grouped: Record<string, T[]> = {};
  for (const todo of todos) {
    if (todo.parentId == null) continue;
    const bucket = grouped[todo.parentId] ?? [];
    bucket.push(todo);
    grouped[todo.parentId] = bucket;
  }
  for (const bucket of Object.values(grouped)) {
    bucket.sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      return (a.createdAt ?? 0) - (b.createdAt ?? 0);
    });
  }
  return grouped;
}

/**
 * Computes a quick-schedule `reminderAt` epoch ms in `timeZone`.
 */
export function computeQuickScheduleReminderAt(
  target: QuickScheduleTarget,
  nowMs: number,
  timeZone?: string,
): number {
  const resolvedZone = resolveSmartViewTimeZone(timeZone);
  const nowWall = toWallClock(nowMs, resolvedZone);
  const todayMidnight = dayWallClockMs(nowWall, { hour: 0, minute: 0 }, resolvedZone);

  if (target === 'today') {
    const nineAmToday = dayWallClockMs(nowWall, { hour: 9, minute: 0 }, resolvedZone);
    if (nineAmToday > nowMs) return nineAmToday;
    const nextTime =
      nowWall.hour < 23
        ? { hour: nowWall.hour + 1, minute: 0, second: 0 }
        : { hour: 23, minute: 59, second: 59 };
    return dayWallClockMs(nowWall, nextTime, resolvedZone);
  }

  if (target === 'tomorrow') {
    return offsetDayWallClockMs(todayMidnight, 1, { hour: 9, minute: 0 }, resolvedZone);
  }

  const utcDay = new Date(Date.UTC(nowWall.year, nowWall.month - 1, nowWall.day)).getUTCDay();
  const daysUntilNextMonday = (8 - utcDay) % 7 || 7;
  return offsetDayWallClockMs(
    todayMidnight,
    daysUntilNextMonday,
    { hour: 9, minute: 0 },
    resolvedZone,
  );
}

/**
 * Computes a rescheduled `reminderAt` epoch ms for an overdue task on today or tomorrow.
 */
export function computeRescheduledReminderAt(
  originalReminderAt: number,
  target: OverdueRescheduleTarget,
  nowMs: number,
  timeZone?: string,
): number {
  const resolvedZone = resolveSmartViewTimeZone(timeZone);
  const origWall = toWallClock(originalReminderAt, resolvedZone);
  const nowWall = toWallClock(nowMs, resolvedZone);
  const preservedTime = { hour: origWall.hour, minute: origWall.minute };

  if (target === 'tomorrow') {
    const todayMidnight = dayWallClockMs(nowWall, { hour: 0, minute: 0 }, resolvedZone);
    return offsetDayWallClockMs(todayMidnight, 1, preservedTime, resolvedZone);
  }

  const todayPreserved = dayWallClockMs(nowWall, preservedTime, resolvedZone);
  if (todayPreserved > nowMs) return todayPreserved;
  if (nowWall.hour < 23) {
    return dayWallClockMs(nowWall, { hour: nowWall.hour + 1, minute: 0 }, resolvedZone);
  }
  const endOfToday = dayWallClockMs(nowWall, { hour: 23, minute: 59 }, resolvedZone);
  return endOfToday > nowMs ? endOfToday : nowMs + 15 * 60 * 1000;
}

/**
 * Returns incomplete, editable tasks whose `reminderAt` is strictly before `startOfToday`.
 */
export function getEditableOverdueTasks<
  T extends { completed?: boolean; reminderAt?: number | null; canEdit?: boolean },
>(tasks: readonly T[], nowMs: number, timeZone?: string): T[] {
  const bounds = getSmartViewBounds(nowMs, timeZone);
  return tasks.filter(
    (task) =>
      !task.completed &&
      task.reminderAt != null &&
      Number.isFinite(task.reminderAt) &&
      task.reminderAt < bounds.startOfToday &&
      task.canEdit !== false,
  );
}

/**
 * Returns `true` when an incomplete task's reminder was scheduled earlier today.
 */
export function isReminderTimePassedToday(
  todo: { completed?: boolean; reminderAt?: number | null },
  nowMs: number,
  timeZone?: string,
  precomputedBounds?: SmartViewBounds,
): boolean {
  if (todo.completed || todo.reminderAt == null || !Number.isFinite(todo.reminderAt)) {
    return false;
  }
  const bounds = precomputedBounds ?? getSmartViewBounds(nowMs, timeZone);
  return todo.reminderAt >= bounds.startOfToday && todo.reminderAt < nowMs;
}

import {
  addCalendarInterval,
  fromWallClock,
  getLocalTimeZone,
  isValidTimeZone,
  toWallClock,
} from "./time-zone";

export type TimeStatsRangeKey = "7d" | "30d" | "90d" | "all";

export interface TimeStatsSummary {
  totalSeconds: number;
  timedCount: number;
  untimedCount: number;
  avgSessionSeconds: number;
  longestSessionSeconds: number;
  activeDays: number;
  currentStreakDays: number;
  previousPeriodTotalSeconds: number | null;
}

export interface TimeStatsDailyPoint {
  date: string; // YYYY-MM-DD
  totalSeconds: number;
  timedCount: number;
  untimedCount: number;
}

export interface TimeStatsListBreakdown {
  listId: string;
  listName: string;
  listDeleted?: boolean;
  totalSeconds: number;
  timedCount: number;
  sharePercent: number;
}

export interface TimeStatsEstimateAccuracy {
  comparedCount: number;
  onTargetCount: number;
  underCount: number;
  overCount: number;
  avgDeltaPercent: number | null;
}

export interface TimeStatsTopTask {
  todoId: string;
  taskText: string;
  listId: string;
  listName: string;
  listDeleted?: boolean;
  totalSeconds: number;
  timedCount: number;
}

export interface TimeStatsResponse {
  range: TimeStatsRangeKey;
  timeZone: string;
  listId: string | null;
  summary: TimeStatsSummary;
  dailySeries: TimeStatsDailyPoint[];
  byList: TimeStatsListBreakdown[];
  estimateAccuracy: TimeStatsEstimateAccuracy;
  topTasks: TimeStatsTopTask[];
}

export interface TimeStatsCompletionRow {
  todoId: string;
  taskText: string;
  listId: string;
  listName: string | null;
  completedAt: number;
  durationSeconds: number | null;
  estimatedMinutes: number | null;
}

export interface ComputeTimeStatsOptions {
  range: TimeStatsRangeKey;
  nowMs?: number;
  timeZone?: string | null;
  listId?: string | null;
}

const MAX_VALID_DURATION_SECONDS = 12 * 60 * 60;
const MAX_ALL_DAILY_SERIES_DAYS = 365;
const FORGOTTEN_TIMER_MAX_SECONDS = 4 * 60 * 60;

export function isValidTimeStatsRange(value: unknown): value is TimeStatsRangeKey {
  return value === "7d" || value === "30d" || value === "90d" || value === "all";
}

function resolveTimeZone(timeZone: string | null | undefined): string {
  if (timeZone && isValidTimeZone(timeZone)) return timeZone;
  return getLocalTimeZone() ?? "UTC";
}

function formatLocalDateKey(epochMs: number, timeZone: string): string {
  const w = toWallClock(epochMs, timeZone);
  const y = String(w.year).padStart(4, "0");
  const m = String(w.month).padStart(2, "0");
  const d = String(w.day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function startOfLocalDayMs(epochMs: number, timeZone: string): number {
  const w = toWallClock(epochMs, timeZone);
  return fromWallClock(
    {
      year: w.year,
      month: w.month,
      day: w.day,
      hour: 0,
      minute: 0,
      second: 0,
      millisecond: 0,
    },
    timeZone
  );
}

function isValidDuration(durationSeconds: number | null | undefined): durationSeconds is number {
  return (
    typeof durationSeconds === "number" &&
    Number.isFinite(durationSeconds) &&
    durationSeconds >= 0 &&
    durationSeconds <= MAX_VALID_DURATION_SECONDS
  );
}

/**
 * Pure aggregation helper for Time Insights dashboard stats.
 * Expects non-voided completion rows (may include previous-period rows for period-over-period delta & streak).
 */
export function computeTimeStats(
  rows: ReadonlyArray<TimeStatsCompletionRow>,
  options: ComputeTimeStatsOptions
): TimeStatsResponse {
  const range = options.range;
  const nowMs = options.nowMs ?? Date.now();
  const timeZone = resolveTimeZone(options.timeZone);
  const filterListId = options.listId ?? null;

  const filteredRows = filterListId
    ? rows.filter((row) => row.listId === filterListId)
    : rows;

  const todayStartMs = startOfLocalDayMs(nowMs, timeZone);
  const tomorrowStartMs = addCalendarInterval(todayStartMs, "day", 1, timeZone);

  const rangeDays = range === "7d" ? 7 : range === "30d" ? 30 : range === "90d" ? 90 : null;
  const periodStartMs =
    rangeDays != null ? addCalendarInterval(todayStartMs, "day", -(rangeDays - 1), timeZone) : null;
  const prevPeriodStartMs =
    rangeDays != null && periodStartMs != null
      ? addCalendarInterval(periodStartMs, "day", -rangeDays, timeZone)
      : null;

  let totalSeconds = 0;
  let timedCount = 0;
  let untimedCount = 0;
  let longestSessionSeconds = 0;
  let previousPeriodTotalSeconds = rangeDays != null ? 0 : null;

  // Track daily totals across all provided rows (up to tomorrowStartMs) for streak computation.
  const allDaysSeconds = new Map<string, number>();

  // Current-period daily buckets.
  const currentDailyMap = new Map<
    string,
    { totalSeconds: number; timedCount: number; untimedCount: number }
  >();

  // By-list aggregation.
  const listMap = new Map<
    string,
    { listName: string; listDeleted: boolean; totalSeconds: number; timedCount: number }
  >();

  // Top-tasks aggregation.
  const taskMap = new Map<
    string,
    {
      todoId: string;
      taskText: string;
      listId: string;
      listName: string;
      listDeleted: boolean;
      totalSeconds: number;
      timedCount: number;
      latestCompletedAt: number;
    }
  >();

  // Estimate accuracy counters.
  let comparedCount = 0;
  let onTargetCount = 0;
  let underCount = 0;
  let overCount = 0;
  let deltaPercentSum = 0;

  let earliestCurrentCompletedAt: number | null = null;

  for (const row of filteredRows) {
    const completedAt = Number(row.completedAt);
    if (!Number.isFinite(completedAt) || completedAt >= tomorrowStartMs) {
      continue;
    }

    const validDur = isValidDuration(row.durationSeconds) ? Math.round(row.durationSeconds) : null;
    const dateKey = formatLocalDateKey(completedAt, timeZone);

    if (validDur != null && validDur > 0) {
      allDaysSeconds.set(dateKey, (allDaysSeconds.get(dateKey) ?? 0) + validDur);
    }

    if (
      prevPeriodStartMs != null &&
      periodStartMs != null &&
      completedAt >= prevPeriodStartMs &&
      completedAt < periodStartMs
    ) {
      if (validDur != null) {
        previousPeriodTotalSeconds = (previousPeriodTotalSeconds ?? 0) + validDur;
      }
      continue;
    }

    if (periodStartMs != null && completedAt < periodStartMs) {
      continue;
    }

    // Row is in current period.
    if (earliestCurrentCompletedAt == null || completedAt < earliestCurrentCompletedAt) {
      earliestCurrentCompletedAt = completedAt;
    }

    const dayBucket = currentDailyMap.get(dateKey) ?? {
      totalSeconds: 0,
      timedCount: 0,
      untimedCount: 0,
    };

    const isListDeleted = row.listName == null;
    const resolvedListName = row.listName?.trim() || "Deleted list";

    if (validDur != null) {
      totalSeconds += validDur;
      timedCount += 1;
      if (validDur > longestSessionSeconds) {
        longestSessionSeconds = validDur;
      }
      dayBucket.totalSeconds += validDur;
      dayBucket.timedCount += 1;

      const listEntry = listMap.get(row.listId) ?? {
        listName: resolvedListName,
        listDeleted: isListDeleted,
        totalSeconds: 0,
        timedCount: 0,
      };
      listEntry.totalSeconds += validDur;
      listEntry.timedCount += 1;
      if (!isListDeleted) {
        listEntry.listDeleted = false;
        listEntry.listName = resolvedListName;
      }
      listMap.set(row.listId, listEntry);

      const taskKey = row.todoId;
      const taskEntry = taskMap.get(taskKey) ?? {
        todoId: row.todoId,
        taskText: row.taskText,
        listId: row.listId,
        listName: resolvedListName,
        listDeleted: isListDeleted,
        totalSeconds: 0,
        timedCount: 0,
        latestCompletedAt: completedAt,
      };
      taskEntry.totalSeconds += validDur;
      taskEntry.timedCount += 1;
      if (completedAt >= taskEntry.latestCompletedAt) {
        taskEntry.latestCompletedAt = completedAt;
        taskEntry.taskText = row.taskText;
        taskEntry.listId = row.listId;
        taskEntry.listName = resolvedListName;
        taskEntry.listDeleted = isListDeleted;
      }
      taskMap.set(taskKey, taskEntry);

      if (
        typeof row.estimatedMinutes === "number" &&
        Number.isFinite(row.estimatedMinutes) &&
        row.estimatedMinutes > 0
      ) {
        const estimatedSeconds = row.estimatedMinutes * 60;
        const ratio = (validDur - estimatedSeconds) / estimatedSeconds;
        comparedCount += 1;
        deltaPercentSum += ratio * 100;
        if (Math.abs(ratio) <= 0.15) {
          onTargetCount += 1;
        } else if (ratio < -0.15) {
          underCount += 1;
        } else {
          overCount += 1;
        }
      }
    } else {
      untimedCount += 1;
      dayBucket.untimedCount += 1;
    }

    currentDailyMap.set(dateKey, dayBucket);
  }

  // Build zero-filled dailySeries.
  const dailySeries: TimeStatsDailyPoint[] = [];
  let seriesStartMs: number | null = periodStartMs;
  if (seriesStartMs == null && earliestCurrentCompletedAt != null) {
    const earliestDayStart = startOfLocalDayMs(earliestCurrentCompletedAt, timeZone);
    const minAllStart = addCalendarInterval(todayStartMs, "day", -(MAX_ALL_DAILY_SERIES_DAYS - 1), timeZone);
    seriesStartMs = Math.max(earliestDayStart, minAllStart);
  }

  if (seriesStartMs != null) {
    let cursorMs = seriesStartMs;
    while (cursorMs <= todayStartMs) {
      const dateKey = formatLocalDateKey(cursorMs, timeZone);
      const bucket = currentDailyMap.get(dateKey);
      dailySeries.push({
        date: dateKey,
        totalSeconds: bucket?.totalSeconds ?? 0,
        timedCount: bucket?.timedCount ?? 0,
        untimedCount: bucket?.untimedCount ?? 0,
      });
      cursorMs = addCalendarInterval(cursorMs, "day", 1, timeZone);
    }
  }

  // Active days in current period (days with > 0 tracked seconds, or >= 1 timed session).
  let activeDays = 0;
  for (const point of dailySeries) {
    if (point.totalSeconds > 0) {
      activeDays += 1;
    }
  }

  // Current streak: consecutive days with > 0 tracked seconds ending today (or yesterday if today has 0).
  let currentStreakDays = 0;
  const todayKey = formatLocalDateKey(todayStartMs, timeZone);
  let streakCursorMs = (allDaysSeconds.get(todayKey) ?? 0) > 0
    ? todayStartMs
    : addCalendarInterval(todayStartMs, "day", -1, timeZone);

  for (let i = 0; i < 3650; i++) {
    const key = formatLocalDateKey(streakCursorMs, timeZone);
    if ((allDaysSeconds.get(key) ?? 0) > 0) {
      currentStreakDays += 1;
      streakCursorMs = addCalendarInterval(streakCursorMs, "day", -1, timeZone);
    } else {
      break;
    }
  }

  const avgSessionSeconds = timedCount > 0 ? Math.round(totalSeconds / timedCount) : 0;

  const byList: TimeStatsListBreakdown[] = Array.from(listMap.entries())
    .map(([listId, item]) => ({
      listId,
      listName: item.listName,
      ...(item.listDeleted ? { listDeleted: true } : {}),
      totalSeconds: item.totalSeconds,
      timedCount: item.timedCount,
      sharePercent:
        totalSeconds > 0 ? Math.round((item.totalSeconds / totalSeconds) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.totalSeconds - a.totalSeconds || b.timedCount - a.timedCount);

  const topTasks: TimeStatsTopTask[] = Array.from(taskMap.values())
    .sort((a, b) => b.totalSeconds - a.totalSeconds || b.timedCount - a.timedCount)
    .slice(0, 5)
    .map((t) => ({
      todoId: t.todoId,
      taskText: t.taskText,
      listId: t.listId,
      listName: t.listName,
      ...(t.listDeleted ? { listDeleted: true } : {}),
      totalSeconds: t.totalSeconds,
      timedCount: t.timedCount,
    }));

  const estimateAccuracy: TimeStatsEstimateAccuracy = {
    comparedCount,
    onTargetCount,
    underCount,
    overCount,
    avgDeltaPercent: comparedCount > 0 ? Math.round(deltaPercentSum / comparedCount) : null,
  };

  return {
    range,
    timeZone,
    listId: filterListId,
    summary: {
      totalSeconds,
      timedCount,
      untimedCount,
      avgSessionSeconds,
      longestSessionSeconds,
      activeDays,
      currentStreakDays,
      previousPeriodTotalSeconds,
    },
    dailySeries,
    byList,
    estimateAccuracy,
    topTasks,
  };
}

/**
 * Returns a suggested estimate (in minutes) when a task has >= 3 timed completions
 * and either has no estimate yet or its average differs by >= 25% from the current estimate.
 */
export function getEstimateCalibrationSuggestion(input: {
  timedCount: number;
  avgSeconds: number | null | undefined;
  estimatedMinutes: number | null | undefined;
}): number | null {
  if (input.timedCount < 3) return null;
  if (
    input.avgSeconds == null ||
    !Number.isFinite(input.avgSeconds) ||
    input.avgSeconds <= 0
  ) {
    return null;
  }

  const suggestedMinutes = Math.max(1, Math.round(input.avgSeconds / 60));
  const est = input.estimatedMinutes;
  if (est == null || !Number.isFinite(est) || est <= 0) {
    return suggestedMinutes;
  }

  if (suggestedMinutes === est) return null;
  const relDiff = Math.abs(suggestedMinutes - est) / est;
  return relDiff >= 0.25 ? suggestedMinutes : null;
}

/**
 * Returns true when an active timer appears forgotten:
 * elapsed > 4 hours, or elapsed > 3x the task's estimated duration.
 */
export function isForgottenTimer(
  elapsedSeconds: number,
  estimatedMinutes?: number | null
): boolean {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return false;
  if (elapsedSeconds > FORGOTTEN_TIMER_MAX_SECONDS) return true;
  if (
    estimatedMinutes != null &&
    Number.isFinite(estimatedMinutes) &&
    estimatedMinutes > 0 &&
    elapsedSeconds > estimatedMinutes * 60 * 3
  ) {
    return true;
  }
  return false;
}

/**
 * Formats a compact "⏱ Xh Ym logged today" badge string, or null when 0.
 */
export function formatLoggedTodayBadge(
  totalSeconds: number | null | undefined
): string | null {
  if (totalSeconds == null || !Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return null;
  }
  const safe = Math.round(totalSeconds);
  if (safe < 60) return "⏱ <1m logged today";
  const totalMinutes = Math.floor(safe / 60);
  if (totalMinutes < 60) return `⏱ ${totalMinutes}m logged today`;
  const hours = Math.floor(totalMinutes / 60);
  const rem = totalMinutes % 60;
  return rem > 0 ? `⏱ ${hours}h ${rem}m logged today` : `⏱ ${hours}h logged today`;
}

/**
 * Formats a duration in seconds into a compact summary string (e.g. "0m", "<1m", "24m", "1h 15m").
 */
export function formatDurationCompact(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe === 0) return "0m";
  if (safe < 60) return "<1m";
  const totalMinutes = Math.floor(safe / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const rem = totalMinutes % 60;
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
}

/**
 * Formats an ISO YYYY-MM-DD date string into MM/DD for compact chart axes.
 */
export function formatShortDate(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  return `${parts[1]}/${parts[2]}`;
}

/**
 * Formats live elapsed time for the sticky active timer bar (e.g. "4:12", "1h 5m").
 */
export function formatStickyElapsed(startedAt: number, nowMs: number): string {
  const totalSeconds = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  if (totalSeconds < 3600) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}:${String(secs).padStart(2, "0")}`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

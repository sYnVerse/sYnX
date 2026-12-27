import {
  addCalendarInterval,
  fromWallClock,
  getLocalTimeZone,
  isValidTimeZone,
  toWallClock,
} from './time-zone';

export type TimeStatsRangeKey = '7d' | '30d' | '90d' | 'all';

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
  date: string;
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
const RANGE_DAYS_MAP: Readonly<Record<TimeStatsRangeKey, number | null>> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  all: null,
};

export function isValidTimeStatsRange(value: unknown): value is TimeStatsRangeKey {
  return value === '7d' || value === '30d' || value === '90d' || value === 'all';
}

function resolveTimeZone(timeZone: string | null | undefined): string {
  if (timeZone && isValidTimeZone(timeZone)) return timeZone;
  return getLocalTimeZone() ?? 'UTC';
}

function formatLocalDateKey(epochMs: number, timeZone: string): string {
  const w = toWallClock(epochMs, timeZone);
  return `${String(w.year).padStart(4, '0')}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
}

function startOfLocalDayMs(epochMs: number, timeZone: string): number {
  const w = toWallClock(epochMs, timeZone);
  return fromWallClock(
    { year: w.year, month: w.month, day: w.day, hour: 0, minute: 0, second: 0, millisecond: 0 },
    timeZone,
  );
}

function isValidDuration(durationSeconds: number | null | undefined): durationSeconds is number {
  return (
    typeof durationSeconds === 'number' &&
    Number.isFinite(durationSeconds) &&
    durationSeconds >= 0 &&
    durationSeconds <= MAX_VALID_DURATION_SECONDS
  );
}

interface ListAgg {
  listName: string;
  listDeleted: boolean;
  totalSeconds: number;
  timedCount: number;
}

interface TaskAgg extends ListAgg {
  todoId: string;
  taskText: string;
  listId: string;
  latestCompletedAt: number;
}

interface TimeStatsAccumulator {
  totalSeconds: number;
  timedCount: number;
  untimedCount: number;
  longestSessionSeconds: number;
  previousPeriodTotalSeconds: number | null;
  earliestCurrentCompletedAt: number | null;
  allDaysSeconds: Map<string, number>;
  currentDailyMap: Map<string, { totalSeconds: number; timedCount: number; untimedCount: number }>;
  listMap: Map<string, ListAgg>;
  taskMap: Map<string, TaskAgg>;
  comparedCount: number;
  onTargetCount: number;
  underCount: number;
  overCount: number;
  deltaPercentSum: number;
}

function createAccumulator(hasRange: boolean): TimeStatsAccumulator {
  return {
    totalSeconds: 0,
    timedCount: 0,
    untimedCount: 0,
    longestSessionSeconds: 0,
    previousPeriodTotalSeconds: hasRange ? 0 : null,
    earliestCurrentCompletedAt: null,
    allDaysSeconds: new Map(),
    currentDailyMap: new Map(),
    listMap: new Map(),
    taskMap: new Map(),
    comparedCount: 0,
    onTargetCount: 0,
    underCount: 0,
    overCount: 0,
    deltaPercentSum: 0,
  };
}

function recordEstimateAccuracy(
  acc: TimeStatsAccumulator,
  validDur: number,
  estimatedMinutes: number | null,
): void {
  if (
    typeof estimatedMinutes !== 'number' ||
    !Number.isFinite(estimatedMinutes) ||
    estimatedMinutes <= 0
  ) {
    return;
  }
  const estimatedSeconds = estimatedMinutes * 60;
  const ratio = (validDur - estimatedSeconds) / estimatedSeconds;
  acc.comparedCount += 1;
  acc.deltaPercentSum += ratio * 100;
  if (Math.abs(ratio) <= 0.15) acc.onTargetCount += 1;
  else if (ratio < -0.15) acc.underCount += 1;
  else acc.overCount += 1;
}

function recordTimedRow(
  acc: TimeStatsAccumulator,
  row: TimeStatsCompletionRow,
  completedAt: number,
  validDur: number,
): void {
  acc.totalSeconds += validDur;
  acc.timedCount += 1;
  if (validDur > acc.longestSessionSeconds) acc.longestSessionSeconds = validDur;

  const isListDeleted = row.listName == null;
  const listName = row.listName?.trim() || 'Deleted list';

  const listEntry = acc.listMap.get(row.listId) ?? {
    listName,
    listDeleted: isListDeleted,
    totalSeconds: 0,
    timedCount: 0,
  };
  listEntry.totalSeconds += validDur;
  listEntry.timedCount += 1;
  if (!isListDeleted) {
    listEntry.listDeleted = false;
    listEntry.listName = listName;
  }
  acc.listMap.set(row.listId, listEntry);

  const taskEntry = acc.taskMap.get(row.todoId) ?? {
    todoId: row.todoId,
    taskText: row.taskText,
    listId: row.listId,
    listName,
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
    taskEntry.listName = listName;
    taskEntry.listDeleted = isListDeleted;
  }
  acc.taskMap.set(row.todoId, taskEntry);

  recordEstimateAccuracy(acc, validDur, row.estimatedMinutes);
}

function accumulateRow(
  acc: TimeStatsAccumulator,
  row: TimeStatsCompletionRow,
  bounds: {
    timeZone: string;
    tomorrowStartMs: number;
    periodStartMs: number | null;
    prevPeriodStartMs: number | null;
  },
): void {
  const completedAt = Number(row.completedAt);
  if (!Number.isFinite(completedAt) || completedAt >= bounds.tomorrowStartMs) return;

  const validDur = isValidDuration(row.durationSeconds) ? Math.round(row.durationSeconds) : null;
  const dateKey = formatLocalDateKey(completedAt, bounds.timeZone);
  if (validDur != null && validDur > 0) {
    acc.allDaysSeconds.set(dateKey, (acc.allDaysSeconds.get(dateKey) ?? 0) + validDur);
  }

  const inPreviousPeriod =
    bounds.prevPeriodStartMs != null &&
    bounds.periodStartMs != null &&
    completedAt >= bounds.prevPeriodStartMs &&
    completedAt < bounds.periodStartMs;
  if (inPreviousPeriod) {
    if (validDur != null)
      acc.previousPeriodTotalSeconds = (acc.previousPeriodTotalSeconds ?? 0) + validDur;
    return;
  }
  if (bounds.periodStartMs != null && completedAt < bounds.periodStartMs) return;

  if (acc.earliestCurrentCompletedAt == null || completedAt < acc.earliestCurrentCompletedAt) {
    acc.earliestCurrentCompletedAt = completedAt;
  }

  const dayBucket = acc.currentDailyMap.get(dateKey) ?? {
    totalSeconds: 0,
    timedCount: 0,
    untimedCount: 0,
  };
  if (validDur != null) {
    dayBucket.totalSeconds += validDur;
    dayBucket.timedCount += 1;
    recordTimedRow(acc, row, completedAt, validDur);
  } else {
    acc.untimedCount += 1;
    dayBucket.untimedCount += 1;
  }
  acc.currentDailyMap.set(dateKey, dayBucket);
}

function buildDailySeries(
  acc: TimeStatsAccumulator,
  periodStartMs: number | null,
  todayStartMs: number,
  timeZone: string,
): TimeStatsDailyPoint[] {
  let seriesStartMs = periodStartMs;
  if (seriesStartMs == null && acc.earliestCurrentCompletedAt != null) {
    const earliestDayStart = startOfLocalDayMs(acc.earliestCurrentCompletedAt, timeZone);
    const minAllStart = addCalendarInterval(
      todayStartMs,
      'day',
      -(MAX_ALL_DAILY_SERIES_DAYS - 1),
      timeZone,
    );
    seriesStartMs = Math.max(earliestDayStart, minAllStart);
  }
  if (seriesStartMs == null) return [];

  const series: TimeStatsDailyPoint[] = [];
  let cursorMs = seriesStartMs;
  while (cursorMs <= todayStartMs) {
    const dateKey = formatLocalDateKey(cursorMs, timeZone);
    const bucket = acc.currentDailyMap.get(dateKey);
    series.push({
      date: dateKey,
      totalSeconds: bucket?.totalSeconds ?? 0,
      timedCount: bucket?.timedCount ?? 0,
      untimedCount: bucket?.untimedCount ?? 0,
    });
    cursorMs = addCalendarInterval(cursorMs, 'day', 1, timeZone);
  }
  return series;
}

function computeStreakDays(
  allDaysSeconds: Map<string, number>,
  todayStartMs: number,
  timeZone: string,
): number {
  const todayKey = formatLocalDateKey(todayStartMs, timeZone);
  let cursorMs =
    (allDaysSeconds.get(todayKey) ?? 0) > 0
      ? todayStartMs
      : addCalendarInterval(todayStartMs, 'day', -1, timeZone);

  let streak = 0;
  for (let i = 0; i < 3650; i++) {
    if ((allDaysSeconds.get(formatLocalDateKey(cursorMs, timeZone)) ?? 0) <= 0) break;
    streak += 1;
    cursorMs = addCalendarInterval(cursorMs, 'day', -1, timeZone);
  }
  return streak;
}

function buildListBreakdown(
  listMap: Map<string, ListAgg>,
  totalSeconds: number,
): TimeStatsListBreakdown[] {
  return Array.from(listMap.entries())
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
}

function buildTopTasks(taskMap: Map<string, TaskAgg>): TimeStatsTopTask[] {
  return Array.from(taskMap.values())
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
}

/**
 * Pure aggregation helper for Time Insights dashboard stats.
 */
export function computeTimeStats(
  rows: ReadonlyArray<TimeStatsCompletionRow>,
  options: ComputeTimeStatsOptions,
): TimeStatsResponse {
  const timeZone = resolveTimeZone(options.timeZone);
  const filterListId = options.listId ?? null;
  const filteredRows = filterListId ? rows.filter((row) => row.listId === filterListId) : rows;
  const todayStartMs = startOfLocalDayMs(options.nowMs ?? Date.now(), timeZone);
  const tomorrowStartMs = addCalendarInterval(todayStartMs, 'day', 1, timeZone);
  const rangeDays = RANGE_DAYS_MAP[options.range];
  const periodStartMs =
    rangeDays != null ? addCalendarInterval(todayStartMs, 'day', -(rangeDays - 1), timeZone) : null;
  const prevPeriodStartMs =
    rangeDays != null && periodStartMs != null
      ? addCalendarInterval(periodStartMs, 'day', -rangeDays, timeZone)
      : null;

  const acc = createAccumulator(rangeDays != null);
  const bounds = { timeZone, tomorrowStartMs, periodStartMs, prevPeriodStartMs };
  for (const row of filteredRows) accumulateRow(acc, row, bounds);

  const dailySeries = buildDailySeries(acc, periodStartMs, todayStartMs, timeZone);
  const activeDays = dailySeries.filter((point) => point.totalSeconds > 0).length;

  return {
    range: options.range,
    timeZone,
    listId: filterListId,
    summary: {
      totalSeconds: acc.totalSeconds,
      timedCount: acc.timedCount,
      untimedCount: acc.untimedCount,
      avgSessionSeconds: acc.timedCount > 0 ? Math.round(acc.totalSeconds / acc.timedCount) : 0,
      longestSessionSeconds: acc.longestSessionSeconds,
      activeDays,
      currentStreakDays: computeStreakDays(acc.allDaysSeconds, todayStartMs, timeZone),
      previousPeriodTotalSeconds: acc.previousPeriodTotalSeconds,
    },
    dailySeries,
    byList: buildListBreakdown(acc.listMap, acc.totalSeconds),
    estimateAccuracy: {
      comparedCount: acc.comparedCount,
      onTargetCount: acc.onTargetCount,
      underCount: acc.underCount,
      overCount: acc.overCount,
      avgDeltaPercent:
        acc.comparedCount > 0 ? Math.round(acc.deltaPercentSum / acc.comparedCount) : null,
    },
    topTasks: buildTopTasks(acc.taskMap),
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
  if (
    input.timedCount < 3 ||
    input.avgSeconds == null ||
    !Number.isFinite(input.avgSeconds) ||
    input.avgSeconds <= 0
  ) {
    return null;
  }
  const suggestedMinutes = Math.max(1, Math.round(input.avgSeconds / 60));
  const est = input.estimatedMinutes;
  if (est == null || !Number.isFinite(est) || est <= 0) return suggestedMinutes;
  if (suggestedMinutes === est) return null;
  return Math.abs(suggestedMinutes - est) / est >= 0.25 ? suggestedMinutes : null;
}

/**
 * Returns true when an active timer appears forgotten (> 4h, or > 3x estimate).
 */
export function isForgottenTimer(
  elapsedSeconds: number,
  estimatedMinutes?: number | null,
): boolean {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return false;
  if (elapsedSeconds > FORGOTTEN_TIMER_MAX_SECONDS) return true;
  const hasEstimate =
    estimatedMinutes != null && Number.isFinite(estimatedMinutes) && estimatedMinutes > 0;
  return Boolean(hasEstimate && elapsedSeconds > (estimatedMinutes as number) * 60 * 3);
}

/**
 * Formats a compact "⏱ Xh Ym logged today" badge string, or null when 0.
 */
export function formatLoggedTodayBadge(totalSeconds: number | null | undefined): string | null {
  if (totalSeconds == null || !Number.isFinite(totalSeconds) || totalSeconds <= 0) return null;
  return `⏱ ${formatDurationCompact(totalSeconds)} logged today`;
}

/**
 * Formats a duration in seconds into a compact summary string (e.g. "0m", "<1m", "24m", "1h 15m").
 */
export function formatDurationCompact(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe === 0) return '0m';
  if (safe < 60) return '<1m';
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
  const parts = dateStr.split('-');
  return parts.length === 3 ? `${parts[1]}/${parts[2]}` : dateStr;
}

/**
 * Formats live elapsed time for the sticky active timer bar (e.g. "4:12", "1h 5m").
 */
export function formatStickyElapsed(startedAt: number, nowMs: number): string {
  const totalSeconds = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  if (totalSeconds < 3600) {
    const mins = Math.floor(totalSeconds / 60);
    return `${mins}:${String(totalSeconds % 60).padStart(2, '0')}`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

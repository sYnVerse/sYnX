import type { ParsedComponents } from 'chrono-node';
import * as chronoEn from 'chrono-node/en';
import { isMatchDismissed, type QuickAddMatch } from './quick-add-matchers';
import { addCalendarInterval, fromWallClock, toWallClock } from './time-zone';

export interface CalendarDateParts {
  year: number;
  month: number;
  day: number;
}

interface WallClockTimeParts {
  hour: number;
  minute: number;
  second: number;
}

export interface ChronoDateContext {
  text: string;
  workText: string;
  now: number;
  zone: string;
  defaultHour: number;
  baseDayCal: CalendarDateParts | null;
  dismissed: Set<string>;
}

export interface ChronoDateResult {
  reminderAt: number;
  match: QuickAddMatch;
  hasExplicitDate: boolean;
}

const MEANINGFUL_COMPONENTS: readonly chronoEn.Component[] = [
  'year',
  'month',
  'day',
  'weekday',
  'hour',
  'minute',
  'second',
  'meridiem',
];

const RELATIVE_OFFSET_RE =
  /^in\s+(\d+)\s+(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w|months?|mos?)$/i;

export function parseBaseDayParts(
  baseDay: string | number | null | undefined,
  zone: string,
): CalendarDateParts | null {
  if (baseDay == null || baseDay === '') return null;
  if (typeof baseDay === 'number' && Number.isFinite(baseDay)) {
    const wc = toWallClock(baseDay, zone);
    return { year: wc.year, month: wc.month, day: wc.day };
  }
  if (typeof baseDay !== 'string') return null;
  const trimmed = baseDay.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    return {
      year: Number(isoMatch[1]),
      month: Number(isoMatch[2]),
      day: Number(isoMatch[3]),
    };
  }
  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) return null;
  const wc = toWallClock(parsedMs, zone);
  return { year: wc.year, month: wc.month, day: wc.day };
}

function weekdayOfCalendarDate(cal: CalendarDateParts): number {
  return new Date(Date.UTC(cal.year, cal.month - 1, cal.day)).getUTCDay();
}

function compareCalendarDates(a: CalendarDateParts, b: CalendarDateParts): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

interface DayClampSpec {
  year: number;
  month: number;
  day: number;
}

function clampDayOfMonth(spec: DayClampSpec): number {
  const lastDay = new Date(Date.UTC(spec.year, spec.month, 0)).getUTCDate();
  return Math.min(spec.day, lastDay);
}

interface DayShiftSpec {
  cal: CalendarDateParts;
  deltaDays: number;
}

function shiftCalendarDays(spec: DayShiftSpec): CalendarDateParts {
  const d = new Date(Date.UTC(spec.cal.year, spec.cal.month - 1, spec.cal.day + spec.deltaDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function futureDayBareHour(hour: { rawHour1To12: number }): number {
  if (hour.rawHour1To12 === 12) return 12;
  if (hour.rawHour1To12 >= 1 && hour.rawHour1To12 <= 7) return hour.rawHour1To12 + 12;
  return hour.rawHour1To12;
}

interface TimeCandidate {
  cal: CalendarDateParts;
  time: WallClockTimeParts;
  zone: string;
}

function toWallClockMs(input: TimeCandidate): number {
  return fromWallClock({ ...input.cal, ...input.time, millisecond: 0 }, input.zone);
}

export function nextDayOfMonthWallClock(
  fromMs: number,
  targetDay: number,
  time: { hour: number; minute: number },
  zone: string,
): number {
  const todayWc = toWallClock(fromMs, zone);
  const fullTime = { hour: time.hour, minute: time.minute, second: 0 };
  let year = todayWc.year;
  let month = todayWc.month;
  let candidateMs = toWallClockMs({
    cal: { year, month, day: clampDayOfMonth({ year, month, day: targetDay }) },
    time: fullTime,
    zone,
  });
  if (candidateMs <= fromMs) {
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    candidateMs = toWallClockMs({
      cal: { year, month, day: clampDayOfMonth({ year, month, day: targetDay }) },
      time: fullTime,
      zone,
    });
  }
  return candidateMs;
}

export function nextWeekdayWallClock(
  fromMs: number,
  targetWeekday: number,
  time: { hour: number; minute: number },
  zone: string,
): number {
  const todayWc = toWallClock(fromMs, zone);
  const fullTime = { hour: time.hour, minute: time.minute, second: 0 };
  const todayWeekday = weekdayOfCalendarDate(todayWc);
  const delta = (targetWeekday - todayWeekday + 7) % 7;
  const candidateMs = toWallClockMs({
    cal: shiftCalendarDays({ cal: todayWc, deltaDays: delta }),
    time: fullTime,
    zone,
  });
  if (delta === 0 && candidateMs <= fromMs) {
    return toWallClockMs({
      cal: shiftCalendarDays({ cal: todayWc, deltaDays: 7 }),
      time: fullTime,
      zone,
    });
  }
  return candidateMs;
}

interface PrepositionInput {
  workText: string;
  dateStart: number;
}

function stripLeadingPrepositionStart(input: PrepositionInput): number {
  const before = input.workText.slice(0, input.dateStart);
  const m = /(?:^|(?<=[\s({,]))(?:at|on|by)\s+$/i.exec(before);
  return m ? m.index : input.dateStart;
}

interface ClockCheckInput {
  rawDateText: string;
  rawHour: number;
}

function isExplicit24HourClock(input: ClockCheckInput): boolean {
  if (input.rawHour === 0 || input.rawHour >= 13) return true;
  return /\b0\d:\d{2}\b/.test(input.rawDateText) || /\b2[0-3]:\d{2}\b/.test(input.rawDateText);
}

function shouldSkipChronoResult(
  res: chronoEn.ParsedResult,
  tags: Set<string>,
  rawCore: string,
): boolean {
  const startComp = res.start;
  if (!MEANINGFUL_COMPONENTS.some((c) => startComp.isCertain(c))) {
    return true;
  }
  const isBareMonth =
    startComp.isCertain('month') &&
    !startComp.isCertain('day') &&
    !startComp.isCertain('hour') &&
    !startComp.isCertain('weekday');
  if (isBareMonth) return true;

  // Chrono treats "for 15m" / "for 1h" as relative reminders; sYnX treats them as durations.
  const isRelativeTag = tags.has('result/relativeDate') || tags.has('result/relativeDateAndTime');
  return isRelativeTag && /^for\s+/i.test(rawCore.trim());
}

function resolveRelativeOffsetMs(input: {
  trimmedCore: string;
  now: number;
  zone: string;
}): number | null {
  const relMatch = RELATIVE_OFFSET_RE.exec(input.trimmedCore);
  if (!relMatch) return null;
  const amount = parseInt(relMatch[1], 10);
  const unit = relMatch[2].toLowerCase();
  if (unit.startsWith('m') && !unit.startsWith('mo')) {
    return input.now + amount * 60_000;
  }
  if (unit.startsWith('h')) {
    return input.now + amount * 3_600_000;
  }
  if (unit.startsWith('d')) {
    return addCalendarInterval(input.now, 'day', amount, input.zone);
  }
  if (unit.startsWith('w')) {
    return addCalendarInterval(input.now, 'day', amount * 7, input.zone);
  }
  return addCalendarInterval(input.now, 'month', amount, input.zone);
}

function hasExplicitCalendarComponent(startComp: ParsedComponents): boolean {
  return (
    startComp.isCertain('day') ||
    startComp.isCertain('month') ||
    startComp.isCertain('year') ||
    startComp.isCertain('weekday')
  );
}

function isSameDayWeekdayOnly(startComp: ParsedComponents, rawCore: string): boolean {
  return (
    startComp.isCertain('weekday') &&
    !startComp.isCertain('day') &&
    !startComp.isCertain('month') &&
    !/\bnext\b/i.test(rawCore)
  );
}

function resolveSameDayBareHourMs(
  targetCal: CalendarDateParts,
  bareH: number,
  time: WallClockTimeParts,
  ctx: ChronoDateContext,
): number {
  const amHour = bareH === 12 ? 0 : bareH;
  const amMs = toWallClockMs({ cal: targetCal, time: { ...time, hour: amHour }, zone: ctx.zone });
  if (amMs > ctx.now) return amMs;

  const pmHour = bareH === 12 ? 12 : bareH + 12;
  const pmMs = toWallClockMs({ cal: targetCal, time: { ...time, hour: pmHour }, zone: ctx.zone });
  if (pmMs > ctx.now) return pmMs;

  return toWallClockMs({
    cal: shiftCalendarDays({ cal: targetCal, deltaDays: 1 }),
    time: { ...time, hour: futureDayBareHour({ rawHour1To12: bareH }) },
    zone: ctx.zone,
  });
}

function hasRelativeDayOrOffsetTag(tags: Set<string>): boolean {
  return (
    tags.has('result/relativeDate') ||
    tags.has('result/relativeDateAndTime') ||
    tags.has('casualReference/today') ||
    tags.has('casualReference/tomorrow') ||
    tags.has('casualReference/yesterday')
  );
}

function computeTargetCalendar(
  startComp: ParsedComponents,
  rawCore: string,
  todayCal: CalendarDateParts,
  baseDayCal: CalendarDateParts | null,
): CalendarDateParts {
  const hasExplicitCal = hasExplicitCalendarComponent(startComp);
  let targetCal: CalendarDateParts;
  if (hasExplicitCal) {
    targetCal = {
      year: startComp.get('year') ?? todayCal.year,
      month: startComp.get('month') ?? todayCal.month,
      day: startComp.get('day') ?? todayCal.day,
    };
  } else if (baseDayCal) {
    targetCal = { ...baseDayCal };
  } else {
    targetCal = { ...todayCal };
  }

  if (
    isSameDayWeekdayOnly(startComp, rawCore) &&
    startComp.get('weekday') === weekdayOfCalendarDate(todayCal)
  ) {
    return { ...todayCal };
  }
  return targetCal;
}

function resolveTimeParts(input: {
  startComp: ParsedComponents;
  hasExplicitHour: boolean;
  defaultHour: number;
}): WallClockTimeParts {
  return {
    hour: input.hasExplicitHour
      ? (input.startComp.get('hour') ?? input.defaultHour)
      : input.defaultHour,
    minute: input.hasExplicitHour ? (input.startComp.get('minute') ?? 0) : 0,
    second: input.hasExplicitHour ? (input.startComp.get('second') ?? 0) : 0,
  };
}

function resolvePastChronoFallbackMs(params: {
  startComp: ParsedComponents;
  rawCore: string;
  targetCal: CalendarDateParts;
  todayCal: CalendarDateParts;
  time: WallClockTimeParts;
  hasExplicitCal: boolean;
  hasExplicitMeridiem: boolean;
  candidateMs: number;
  ctx: ChronoDateContext;
}): number {
  const { startComp, rawCore, targetCal, todayCal, time, candidateMs, ctx } = params;
  const isTodayWeekday =
    isSameDayWeekdayOnly(startComp, rawCore) && compareCalendarDates(targetCal, todayCal) === 0;
  if (isTodayWeekday) {
    return toWallClockMs({
      cal: shiftCalendarDays({ cal: targetCal, deltaDays: 7 }),
      time,
      zone: ctx.zone,
    });
  }
  const isBareTimeWithoutDay = !params.hasExplicitCal && !ctx.baseDayCal;
  if (isBareTimeWithoutDay && params.hasExplicitMeridiem) {
    return toWallClockMs({
      cal: shiftCalendarDays({ cal: todayCal, deltaDays: 1 }),
      time,
      zone: ctx.zone,
    });
  }
  return candidateMs;
}

function hasCasualTimeKeyword(tags: Set<string>): boolean {
  return (
    tags.has('casualReference/tonight') ||
    tags.has('casualReference/noon') ||
    tags.has('casualReference/midnight')
  );
}

function resolveAmbiguousBareHourMs(params: {
  targetCal: CalendarDateParts;
  todayCal: CalendarDateParts;
  time: WallClockTimeParts;
  ctx: ChronoDateContext;
}): number | null {
  const bareH = params.time.hour % 12 === 0 ? 12 : params.time.hour % 12;
  if (compareCalendarDates(params.targetCal, params.todayCal) === 0) {
    return resolveSameDayBareHourMs(params.targetCal, bareH, params.time, params.ctx);
  }
  params.time.hour = futureDayBareHour({ rawHour1To12: bareH });
  return null;
}

interface AmbiguousBareHourCheck {
  hasExplicitHour: boolean;
  hasExplicitMeridiem: boolean;
  rawCore: string;
  hour: number;
}

function isAmbiguousBareHour(check: AmbiguousBareHourCheck): boolean {
  if (!check.hasExplicitHour || check.hasExplicitMeridiem) return false;
  return !isExplicit24HourClock({ rawDateText: check.rawCore, rawHour: check.hour });
}

function resolveChronoTimestamp(
  res: chronoEn.ParsedResult,
  tags: Set<string>,
  todayCal: CalendarDateParts,
  ctx: ChronoDateContext,
): number {
  const startComp = res.start;
  const rawCore = res.text;
  const hasCasualTime = hasCasualTimeKeyword(tags);
  const hasExplicitCal = hasExplicitCalendarComponent(startComp);
  const hasExplicitHour = startComp.isCertain('hour') || hasCasualTime;
  const hasExplicitMeridiem = startComp.isCertain('meridiem') || hasCasualTime;

  const targetCal = computeTargetCalendar(startComp, rawCore, todayCal, ctx.baseDayCal);
  const time = resolveTimeParts({ startComp, hasExplicitHour, defaultHour: ctx.defaultHour });

  if (isAmbiguousBareHour({ hasExplicitHour, hasExplicitMeridiem, rawCore, hour: time.hour })) {
    const resolvedSameDay = resolveAmbiguousBareHourMs({ targetCal, todayCal, time, ctx });
    if (resolvedSameDay !== null) return resolvedSameDay;
  }

  const candidateMs = toWallClockMs({ cal: targetCal, time, zone: ctx.zone });
  if (candidateMs > ctx.now) return candidateMs;

  return resolvePastChronoFallbackMs({
    startComp,
    rawCore,
    targetCal,
    todayCal,
    time,
    hasExplicitCal,
    hasExplicitMeridiem,
    candidateMs,
    ctx,
  });
}

function buildChronoCandidate(
  res: chronoEn.ParsedResult,
  todayCal: CalendarDateParts,
  ctx: ChronoDateContext,
): ChronoDateResult | null {
  const tags = res.tags();
  const rawCore = res.text;
  if (shouldSkipChronoResult(res, tags, rawCore)) return null;

  const trimmedCore = rawCore.trim();
  if (!trimmedCore) return null;

  const leadingWs = rawCore.length - rawCore.trimStart().length;
  const coreIndex = res.index + leadingWs;
  const removalStart = stripLeadingPrepositionStart({
    workText: ctx.workText,
    dateStart: coreIndex,
  });
  const removalEnd = coreIndex + trimmedCore.length;
  const matchedSlice = ctx.text.slice(removalStart, removalEnd);

  if (isMatchDismissed(ctx.dismissed, 'date', matchedSlice, trimmedCore)) {
    return null;
  }

  const match: QuickAddMatch = {
    kind: 'date',
    text: matchedSlice,
    start: removalStart,
    end: removalEnd,
  };

  const relMs = resolveRelativeOffsetMs({ trimmedCore, now: ctx.now, zone: ctx.zone });
  if (relMs !== null) {
    return { reminderAt: relMs, match, hasExplicitDate: true };
  }

  return {
    reminderAt: resolveChronoTimestamp(res, tags, todayCal, ctx),
    match,
    hasExplicitDate: hasExplicitCalendarComponent(res.start) || hasRelativeDayOrOffsetTag(tags),
  };
}

export function resolveChronoDateResult(ctx: ChronoDateContext): ChronoDateResult | null {
  const refWc = toWallClock(ctx.now, ctx.zone);
  const todayCal: CalendarDateParts = { year: refWc.year, month: refWc.month, day: refWc.day };
  const refLocal = new Date(
    refWc.year,
    refWc.month - 1,
    refWc.day,
    refWc.hour,
    refWc.minute,
    refWc.second,
    0,
  );

  const results = chronoEn.casual.parse(ctx.workText, refLocal, { forwardDate: true });
  for (const res of results) {
    const candidate = buildChronoCandidate(res, todayCal, ctx);
    if (candidate) return candidate;
  }
  return null;
}

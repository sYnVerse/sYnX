import type { PriorityLevel, RecurrencePattern } from './index';
import { normalizeCustomRecurrence, type CustomRecurrenceUnit } from './recurrence';

export type QuickAddMatchKind = 'date' | 'recurrence' | 'priority' | 'duration' | 'list';

export interface QuickAddMatch {
  kind: QuickAddMatchKind;
  text: string;
  start: number;
  end: number;
}

const MAX_DURATION_MINUTES = 24 * 60;

export const WEEKDAY_NAMES: Readonly<Record<string, number>> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

const QUICK_ADD_RECURRENCE_UNIT_MAP: Readonly<Record<string, CustomRecurrenceUnit>> = {
  day: 'days',
  days: 'days',
  week: 'weeks',
  weeks: 'weeks',
  month: 'months',
  months: 'months',
  year: 'years',
  years: 'years',
};

const WEEKDAY_PATTERN =
  'sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?';

const PRIORITY_WORD_MAP: Readonly<Record<string, PriorityLevel>> = {
  high: 'high',
  urgent: 'high',
  med: 'medium',
  medium: 'medium',
  low: 'low',
};

const SHORTHAND_PRIORITY_MAP: Readonly<Record<string, PriorityLevel>> = {
  '!high': 'high',
  p1: 'high',
  '!1': 'high',
  '!med': 'medium',
  '!medium': 'medium',
  p2: 'medium',
  '!2': 'medium',
  '!low': 'low',
  p3: 'low',
  '!3': 'low',
};

const EXPLICIT_PRIORITY_SOURCE =
  '(?:^|(?<=[\\s({,]))((high|medium|med|low|urgent)\\s+priority|priority(?:\\s*[:=]\\s*|\\s+)(high|medium|med|low|urgent))(?=$|[\\s)\\]},.!?;:])';
const SHORTHAND_PRIORITY_SOURCE =
  '(?:^|(?<=[\\s({,]))(!high|!medium|!med|!low|p[123]|![123])(?=$|[\\s)\\]},.!?;:])';
const BARE_PRIORITY_SOURCE = '(?:^|(?<=[\\s({,]))(urgent|high|medium|low)(?=$|[\\s)\\]},.!?;:])';
const DURATION_SOURCE =
  '(?:^|(?<=[\\s({,]))(for\\s+(?:(\\d+(?:\\.\\d+)?)\\s*(?:hours?|hrs?|h)(?:\\s+(\\d+)\\s*(?:minutes?|mins?|m))?|(\\d+)\\s*(?:minutes?|mins?|m)))(?=$|[\\s)\\]},.!?;:])';
const LIST_TAG_SOURCE = '(?:^|(?<=[\\s({,]))#([a-zA-Z][a-zA-Z0-9_-]{0,31})(?=$|[\\s)\\]},.!?;:])';
const DAY_OF_MONTH_RECURRENCE_SOURCE =
  '(?:^|(?<=[\\s({,]))(every\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)(?:\\s+(?:of\\s+)?(?:the\\s+|each\\s+|every\\s+)?month)?|on\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\s+of\\s+(?:every|each)\\s+month|monthly\\s+on\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th))(?=$|[\\s)\\]},.!?;:])';
const GENERAL_RECURRENCE_SOURCE = `(?:^|(?<=[\\s({,]))(every\\s+(?:weekday\\b|other\\s+(?:week\\b|(${WEEKDAY_PATTERN}))|(\\d+)\\s+(days?|weeks?|months?|years?)|(day|week|month|year|${WEEKDAY_PATTERN}))|everyday|bi-?weekly|daily|weekly|monthly|yearly|annually)(?=$|[\\s)\\]},.!?;:])`;

export function normalizeDismissedSet(dismissed?: Iterable<string>): Set<string> {
  const out = new Set<string>();
  if (!dismissed) return out;
  for (const raw of dismissed) {
    const clean = String(raw).trim().toLowerCase();
    if (clean) out.add(clean);
  }
  return out;
}

function hasDismissedEntry(input: {
  dismissed: Set<string>;
  kind: QuickAddMatchKind;
  value: string;
}): boolean {
  const normalized = input.value.trim().toLowerCase();
  return input.dismissed.has(normalized) || input.dismissed.has(`${input.kind}:${normalized}`);
}

export function isMatchDismissed(
  dismissed: Set<string>,
  kind: QuickAddMatchKind,
  rawSlice: string,
  corePhrase?: string,
): boolean {
  if (dismissed.size === 0) return false;
  if (hasDismissedEntry({ dismissed, kind, value: rawSlice })) return true;
  if (!corePhrase) return false;
  return hasDismissedEntry({ dismissed, kind, value: corePhrase });
}

export function maskSpan(chars: string[], start: number, end: number): void {
  for (let i = start; i < end; i++) {
    chars[i] = ' ';
  }
}

export function maskDoubleQuotedSpans(chars: string[], text: string): void {
  const quoteRegex = /"[^"]*"/g;
  let match: RegExpExecArray | null;
  while ((match = quoteRegex.exec(text)) !== null) {
    maskSpan(chars, match.index, match.index + match[0].length);
  }
}

function maskRangeInString(range: { str: string; start: number; end: number }): string {
  return (
    range.str.slice(0, range.start) +
    ' '.repeat(range.end - range.start) +
    range.str.slice(range.end)
  );
}

interface PriorityPassOptions {
  regexSource: string;
  dismissed: Set<string>;
  resolvePriority: (match: RegExpExecArray) => PriorityLevel | null;
  maskDismissed: boolean;
  skipMatch?: (text: string, matchIndex: number) => boolean;
}

interface DurationCheck {
  totalMinutes: number;
}

interface DayOfMonthCheck {
  day: number;
}

interface MatcherSearchInput {
  workText: string;
  dismissed: Set<string>;
}

function isValidDurationMinutes(check: DurationCheck): boolean {
  return (
    Number.isFinite(check.totalMinutes) &&
    check.totalMinutes >= 1 &&
    check.totalMinutes <= MAX_DURATION_MINUTES
  );
}

function isValidDayOfMonth(check: DayOfMonthCheck): boolean {
  return Number.isInteger(check.day) && check.day >= 1 && check.day <= 31;
}

interface PriorityCandidateInput {
  candidateText: string;
  match: RegExpExecArray;
  options: PriorityPassOptions;
}

interface PriorityPassInput {
  candidateText: string;
  options: PriorityPassOptions;
}

interface MatchBuildSpec {
  kind: QuickAddMatchKind;
  text: string;
  start: number;
}

function createQuickAddMatch(spec: MatchBuildSpec): QuickAddMatch {
  return {
    kind: spec.kind,
    text: spec.text,
    start: spec.start,
    end: spec.start + spec.text.length,
  };
}

function parseExplicitPriorityWord(match: RegExpExecArray): PriorityLevel | null {
  const levelWord = match[2] ?? match[3];
  return levelWord ? (PRIORITY_WORD_MAP[levelWord.toLowerCase()] ?? null) : null;
}

function isNegatedBarePriority(input: { text: string; idx: number }): boolean {
  return /(?:^|[\s({,])!\s+$/.test(input.text.slice(0, input.idx));
}

function evaluatePriorityCandidate(input: PriorityCandidateInput): {
  found: { priority: PriorityLevel; match: QuickAddMatch } | null;
  candidateText: string;
} {
  const { candidateText, match, options } = input;
  if (options.skipMatch?.(candidateText, match.index)) {
    return { found: null, candidateText };
  }
  const token = match[1];
  const priority = options.resolvePriority(match);
  if (!priority) return { found: null, candidateText };

  const start = match.index;
  const end = start + token.length;
  if (isMatchDismissed(options.dismissed, 'priority', token)) {
    const nextText = options.maskDismissed
      ? maskRangeInString({ str: candidateText, start, end })
      : candidateText;
    return { found: null, candidateText: nextText };
  }
  return {
    found: { priority, match: createQuickAddMatch({ kind: 'priority', text: token, start }) },
    candidateText,
  };
}

function runPriorityPass(input: PriorityPassInput): {
  found: { priority: PriorityLevel; match: QuickAddMatch } | null;
  candidateText: string;
} {
  const regex = new RegExp(input.options.regexSource, 'gi');
  let nextText = input.candidateText;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(nextText)) !== null) {
    const outcome = evaluatePriorityCandidate({
      candidateText: nextText,
      match: m,
      options: input.options,
    });
    nextText = outcome.candidateText;
    if (outcome.found) return outcome;
  }
  return { found: null, candidateText: nextText };
}

export function findPriorityMatch(
  workText: string,
  dismissed: Set<string>,
): { priority: PriorityLevel; match: QuickAddMatch } | null {
  const explicit = runPriorityPass({
    candidateText: workText,
    options: {
      regexSource: EXPLICIT_PRIORITY_SOURCE,
      dismissed,
      maskDismissed: true,
      resolvePriority: parseExplicitPriorityWord,
    },
  });
  if (explicit.found) return explicit.found;

  const shorthand = runPriorityPass({
    candidateText: explicit.candidateText,
    options: {
      regexSource: SHORTHAND_PRIORITY_SOURCE,
      dismissed,
      maskDismissed: true,
      resolvePriority: (m) => SHORTHAND_PRIORITY_MAP[m[1].toLowerCase()] ?? null,
    },
  });
  if (shorthand.found) return shorthand.found;

  const bare = runPriorityPass({
    candidateText: shorthand.candidateText,
    options: {
      regexSource: BARE_PRIORITY_SOURCE,
      dismissed,
      maskDismissed: false,
      skipMatch: (text, idx) => isNegatedBarePriority({ text, idx }),
      resolvePriority: (m) => PRIORITY_WORD_MAP[m[1].toLowerCase()] ?? null,
    },
  });
  return bare.found;
}

function parseHourMinuteDuration(match: RegExpExecArray): number {
  const hoursMinutes = Math.round(parseFloat(match[2]) * 60);
  const extraMinutes = match[3] !== undefined ? parseInt(match[3], 10) : 0;
  return hoursMinutes + extraMinutes;
}

function parseDurationMinutes(match: RegExpExecArray): number {
  if (match[2] !== undefined) return parseHourMinuteDuration(match);
  if (match[4] !== undefined) return parseInt(match[4], 10);
  return 0;
}

function buildDurationResult(spec: { durationMinutes: number; raw: string; start: number }): {
  durationMinutes: number;
  match: QuickAddMatch;
} {
  return {
    durationMinutes: spec.durationMinutes,
    match: createQuickAddMatch({ kind: 'duration', text: spec.raw, start: spec.start }),
  };
}

export function findDurationMatch(
  workText: string,
  dismissed: Set<string>,
): { durationMinutes: number; match: QuickAddMatch } | null {
  const regex = new RegExp(DURATION_SOURCE, 'gi');
  let m: RegExpExecArray | null;
  while ((m = regex.exec(workText)) !== null) {
    const raw = m[1];
    const totalMinutes = parseDurationMinutes(m);
    if (!isValidDurationMinutes({ totalMinutes })) continue;
    if (isMatchDismissed(dismissed, 'duration', raw)) continue;
    return buildDurationResult({ durationMinutes: totalMinutes, raw, start: m.index });
  }
  return null;
}

function appendListTagMatch(state: {
  tags: string[];
  matches: QuickAddMatch[];
  match: RegExpExecArray;
  dismissed: Set<string>;
}): void {
  const raw = state.match[0];
  const tag = state.match[1];
  if (isMatchDismissed(state.dismissed, 'list', raw, tag)) return;
  state.tags.push(tag);
  state.matches.push(createQuickAddMatch({ kind: 'list', text: raw, start: state.match.index }));
}

export function findListTagMatches(
  workText: string,
  dismissed: Set<string>,
): { listHint: string | null; tags: string[]; matches: QuickAddMatch[] } {
  const regex = new RegExp(LIST_TAG_SOURCE, 'g');
  const tags: string[] = [];
  const matches: QuickAddMatch[] = [];
  let m: RegExpExecArray | null;
  while ((m = regex.exec(workText)) !== null) {
    appendListTagMatch({ tags, matches, match: m, dismissed });
  }
  return {
    listHint: tags.length > 0 ? tags[0] : null,
    tags,
    matches,
  };
}

export interface RecurrenceMatchResult {
  recurrence: RecurrencePattern;
  weekday: number | null;
  dayOfMonth: number | null;
  match: QuickAddMatch;
}

function buildRecurrenceResult(spec: {
  recurrence: RecurrencePattern;
  weekday: number | null;
  dayOfMonth: number | null;
  raw: string;
  start: number;
}): RecurrenceMatchResult {
  return {
    recurrence: spec.recurrence,
    weekday: spec.weekday,
    dayOfMonth: spec.dayOfMonth,
    match: createQuickAddMatch({ kind: 'recurrence', text: spec.raw, start: spec.start }),
  };
}

function findDayOfMonthRecurrence(input: MatcherSearchInput): RecurrenceMatchResult | null {
  const regex = new RegExp(DAY_OF_MONTH_RECURRENCE_SOURCE, 'gi');
  let dm: RegExpExecArray | null;
  while ((dm = regex.exec(input.workText)) !== null) {
    const raw = dm[1];
    const day = Number(dm[2] ?? dm[3] ?? dm[4]);
    if (!isValidDayOfMonth({ day })) continue;
    if (isMatchDismissed(input.dismissed, 'recurrence', raw)) continue;
    return buildRecurrenceResult({
      recurrence: 'monthly',
      weekday: null,
      dayOfMonth: day,
      raw,
      start: dm.index,
    });
  }
  return null;
}

const SIMPLE_RECURRENCE_PATTERNS: ReadonlyArray<readonly [RegExp, RecurrencePattern]> = [
  [/^(?:daily|everyday|every\s+day)$/, 'daily'],
  [/^(?:weekly|every\s+week)$/, 'weekly'],
  [/^(?:bi-?weekly|every\s+other\s+week)$/, 'biweekly'],
  [/^(?:monthly|every\s+month)$/, 'monthly'],
  [/^(?:yearly|annually|every\s+year)$/, 'every:1:years'],
];

interface WeekdayRecurrenceSpec {
  rawWeekday: string;
  recurrence: 'biweekly' | 'weekly';
}

interface IntervalRecurrenceSpec {
  amountText: string;
  unitText: string;
}

function parseWeekdayRecurrence(
  spec: WeekdayRecurrenceSpec,
): { recurrence: RecurrencePattern; weekday: number | null } | null {
  const wd = WEEKDAY_NAMES[spec.rawWeekday.toLowerCase()];
  return wd !== undefined ? { recurrence: spec.recurrence, weekday: wd } : null;
}

function parseIntervalRecurrence(
  spec: IntervalRecurrenceSpec,
): { recurrence: RecurrencePattern; weekday: number | null } | null {
  const unit = QUICK_ADD_RECURRENCE_UNIT_MAP[spec.unitText.toLowerCase()];
  const recurrence = unit ? normalizeCustomRecurrence(Number(spec.amountText), unit) : null;
  return recurrence ? { recurrence, weekday: null } : null;
}

function parseGeneralRecurrenceMatch(
  match: RegExpExecArray,
): { recurrence: RecurrencePattern; weekday: number | null } | null {
  const lower = match[1].toLowerCase();
  for (const [pattern, value] of SIMPLE_RECURRENCE_PATTERNS) {
    if (pattern.test(lower)) return { recurrence: value, weekday: null };
  }
  if (match[2]) return parseWeekdayRecurrence({ rawWeekday: match[2], recurrence: 'biweekly' });
  if (match[3] && match[4])
    return parseIntervalRecurrence({ amountText: match[3], unitText: match[4] });
  if (match[5]) return parseWeekdayRecurrence({ rawWeekday: match[5], recurrence: 'weekly' });
  return null;
}

export function findRecurrenceMatch(
  workText: string,
  dismissed: Set<string>,
): RecurrenceMatchResult | null {
  const dayOfMonthMatch = findDayOfMonthRecurrence({ workText, dismissed });
  if (dayOfMonthMatch) return dayOfMonthMatch;

  const regex = new RegExp(GENERAL_RECURRENCE_SOURCE, 'gi');
  let m: RegExpExecArray | null;
  while ((m = regex.exec(workText)) !== null) {
    const raw = m[1];
    if (/^every\s+weekday\b/i.test(raw)) continue;
    const parsed = parseGeneralRecurrenceMatch(m);
    if (!parsed) continue;
    if (isMatchDismissed(dismissed, 'recurrence', raw)) continue;
    return buildRecurrenceResult({
      recurrence: parsed.recurrence,
      weekday: parsed.weekday,
      dayOfMonth: null,
      raw,
      start: m.index,
    });
  }
  return null;
}

function appendTitleSegment(state: {
  text: string;
  match: QuickAddMatch;
  cursor: number;
  out: string;
}): { cursor: number; out: string } {
  const nextOut =
    state.match.start > state.cursor
      ? state.out + state.text.slice(state.cursor, state.match.start)
      : state.out;
  const nextCursor = state.match.end > state.cursor ? state.match.end : state.cursor;
  return { cursor: nextCursor, out: nextOut };
}

function finalizeCleanedTitle(input: { rawOut: string; fallback: string }): string {
  const cleaned = input.rawOut.replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned : input.fallback.trim();
}

export function buildCleanedTitle(text: string, matches: QuickAddMatch[]): string {
  if (matches.length === 0) return text.trim();
  const sorted = [...matches].sort((a, b) => a.start - b.start);
  let state = { cursor: 0, out: '' };
  for (const match of sorted) {
    state = appendTitleSegment({ text, match, cursor: state.cursor, out: state.out });
  }
  const rawOut = state.cursor < text.length ? state.out + text.slice(state.cursor) : state.out;
  return finalizeCleanedTitle({ rawOut, fallback: text });
}

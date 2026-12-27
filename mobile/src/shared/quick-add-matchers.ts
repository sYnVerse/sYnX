import type { PriorityLevel, RecurrencePattern } from "./index";
import { normalizeCustomRecurrence, type CustomRecurrenceUnit } from "./recurrence";

export type QuickAddMatchKind = "date" | "recurrence" | "priority" | "duration" | "list";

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
  day: "days",
  days: "days",
  week: "weeks",
  weeks: "weeks",
  month: "months",
  months: "months",
  year: "years",
  years: "years",
};

const WEEKDAY_PATTERN =
  "sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?";

const PRIORITY_WORD_MAP: Readonly<Record<string, PriorityLevel>> = {
  high: "high",
  urgent: "high",
  med: "medium",
  medium: "medium",
  low: "low",
};

const SHORTHAND_PRIORITY_MAP: Readonly<Record<string, PriorityLevel>> = {
  "!high": "high",
  p1: "high",
  "!1": "high",
  "!med": "medium",
  "!medium": "medium",
  p2: "medium",
  "!2": "medium",
  "!low": "low",
  p3: "low",
  "!3": "low",
};

const EXPLICIT_PRIORITY_SOURCE =
  "(?:^|(?<=[\\s({,]))((high|medium|med|low|urgent)\\s+priority|priority(?:\\s*[:=]\\s*|\\s+)(high|medium|med|low|urgent))(?=$|[\\s)\\]},.!?;:])";
const SHORTHAND_PRIORITY_SOURCE =
  "(?:^|(?<=[\\s({,]))(!high|!medium|!med|!low|p[123]|![123])(?=$|[\\s)\\]},.!?;:])";
const BARE_PRIORITY_SOURCE =
  "(?:^|(?<=[\\s({,]))(urgent|high|medium|low)(?=$|[\\s)\\]},.!?;:])";
const DURATION_SOURCE =
  "(?:^|(?<=[\\s({,]))(for\\s+(?:(\\d+(?:\\.\\d+)?)\\s*(?:hours?|hrs?|h)(?:\\s+(\\d+)\\s*(?:minutes?|mins?|m))?|(\\d+)\\s*(?:minutes?|mins?|m)))(?=$|[\\s)\\]},.!?;:])";
const LIST_TAG_SOURCE =
  "(?:^|(?<=[\\s({,]))#([a-zA-Z][a-zA-Z0-9_-]{0,31})(?=$|[\\s)\\]},.!?;:])";
const DAY_OF_MONTH_RECURRENCE_SOURCE =
  "(?:^|(?<=[\\s({,]))(every\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)(?:\\s+(?:of\\s+)?(?:the\\s+|each\\s+|every\\s+)?month)?|on\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\s+of\\s+(?:every|each)\\s+month|monthly\\s+on\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th))(?=$|[\\s)\\]},.!?;:])";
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

export function isMatchDismissed(
  dismissed: Set<string>,
  kind: QuickAddMatchKind,
  rawSlice: string,
  corePhrase?: string
): boolean {
  if (dismissed.size === 0) return false;
  const full = rawSlice.trim().toLowerCase();
  if (dismissed.has(full) || dismissed.has(`${kind}:${full}`)) return true;
  if (!corePhrase) return false;
  const core = corePhrase.trim().toLowerCase();
  return dismissed.has(core) || dismissed.has(`${kind}:${core}`);
}

export function maskSpan(chars: string[], start: number, end: number): void {
  for (let i = start; i < end; i++) {
    chars[i] = " ";
  }
}

export function maskDoubleQuotedSpans(chars: string[], text: string): void {
  const quoteRegex = /"[^"]*"/g;
  let match: RegExpExecArray | null;
  while ((match = quoteRegex.exec(text)) !== null) {
    maskSpan(chars, match.index, match.index + match[0].length);
  }
}

function maskRangeInString(str: string, start: number, end: number): string {
  return str.slice(0, start) + " ".repeat(end - start) + str.slice(end);
}

interface PriorityPassOptions {
  regexSource: string;
  dismissed: Set<string>;
  resolvePriority: (match: RegExpExecArray) => PriorityLevel | null;
  maskDismissed: boolean;
  skipMatch?: (text: string, matchIndex: number) => boolean;
}

function runPriorityPass(
  candidateText: string,
  options: PriorityPassOptions
): { found: { priority: PriorityLevel; match: QuickAddMatch } | null; candidateText: string } {
  const regex = new RegExp(options.regexSource, "gi");
  let nextText = candidateText;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(nextText)) !== null) {
    if (options.skipMatch?.(nextText, m.index)) continue;
    const token = m[1];
    const priority = options.resolvePriority(m);
    if (!priority) continue;
    const start = m.index;
    const end = start + token.length;
    if (isMatchDismissed(options.dismissed, "priority", token)) {
      if (options.maskDismissed) {
        nextText = maskRangeInString(nextText, start, end);
      }
      continue;
    }
    return {
      found: { priority, match: { kind: "priority", text: token, start, end } },
      candidateText: nextText,
    };
  }
  return { found: null, candidateText: nextText };
}

export function findPriorityMatch(
  workText: string,
  dismissed: Set<string>
): { priority: PriorityLevel; match: QuickAddMatch } | null {
  const explicit = runPriorityPass(workText, {
    regexSource: EXPLICIT_PRIORITY_SOURCE,
    dismissed,
    maskDismissed: true,
    resolvePriority: (m) => {
      const levelWord = m[2] ?? m[3];
      return levelWord ? (PRIORITY_WORD_MAP[levelWord.toLowerCase()] ?? null) : null;
    },
  });
  if (explicit.found) return explicit.found;

  const shorthand = runPriorityPass(explicit.candidateText, {
    regexSource: SHORTHAND_PRIORITY_SOURCE,
    dismissed,
    maskDismissed: true,
    resolvePriority: (m) => SHORTHAND_PRIORITY_MAP[m[1].toLowerCase()] ?? null,
  });
  if (shorthand.found) return shorthand.found;

  const bare = runPriorityPass(shorthand.candidateText, {
    regexSource: BARE_PRIORITY_SOURCE,
    dismissed,
    maskDismissed: false,
    skipMatch: (text, idx) => /(?:^|[\s({,])!\s+$/.test(text.slice(0, idx)),
    resolvePriority: (m) => PRIORITY_WORD_MAP[m[1].toLowerCase()] ?? null,
  });
  return bare.found;
}

function parseDurationMinutes(match: RegExpExecArray): number {
  if (match[2] !== undefined) {
    const hoursMinutes = Math.round(parseFloat(match[2]) * 60);
    const extraMinutes = match[3] !== undefined ? parseInt(match[3], 10) : 0;
    return hoursMinutes + extraMinutes;
  }
  if (match[4] !== undefined) {
    return parseInt(match[4], 10);
  }
  return 0;
}

export function findDurationMatch(
  workText: string,
  dismissed: Set<string>
): { durationMinutes: number; match: QuickAddMatch } | null {
  const regex = new RegExp(DURATION_SOURCE, "gi");
  let m: RegExpExecArray | null;
  while ((m = regex.exec(workText)) !== null) {
    const raw = m[1];
    const totalMinutes = parseDurationMinutes(m);
    if (!Number.isFinite(totalMinutes) || totalMinutes < 1 || totalMinutes > MAX_DURATION_MINUTES) {
      continue;
    }
    if (isMatchDismissed(dismissed, "duration", raw)) continue;
    return {
      durationMinutes: totalMinutes,
      match: { kind: "duration", text: raw, start: m.index, end: m.index + raw.length },
    };
  }
  return null;
}

export function findListTagMatches(
  workText: string,
  dismissed: Set<string>
): { listHint: string | null; tags: string[]; matches: QuickAddMatch[] } {
  const regex = new RegExp(LIST_TAG_SOURCE, "g");
  const tags: string[] = [];
  const matches: QuickAddMatch[] = [];
  let m: RegExpExecArray | null;
  while ((m = regex.exec(workText)) !== null) {
    const raw = m[0];
    const tag = m[1];
    if (isMatchDismissed(dismissed, "list", raw, tag)) continue;
    tags.push(tag);
    matches.push({ kind: "list", text: raw, start: m.index, end: m.index + raw.length });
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

function findDayOfMonthRecurrence(
  workText: string,
  dismissed: Set<string>
): RecurrenceMatchResult | null {
  const regex = new RegExp(DAY_OF_MONTH_RECURRENCE_SOURCE, "gi");
  let dm: RegExpExecArray | null;
  while ((dm = regex.exec(workText)) !== null) {
    const raw = dm[1];
    const day = Number(dm[2] ?? dm[3] ?? dm[4]);
    if (!Number.isInteger(day) || day < 1 || day > 31) continue;
    if (isMatchDismissed(dismissed, "recurrence", raw)) continue;
    return {
      recurrence: "monthly",
      weekday: null,
      dayOfMonth: day,
      match: { kind: "recurrence", text: raw, start: dm.index, end: dm.index + raw.length },
    };
  }
  return null;
}

const SIMPLE_RECURRENCE_PATTERNS: ReadonlyArray<readonly [RegExp, RecurrencePattern]> = [
  [/^(?:daily|everyday|every\s+day)$/, "daily"],
  [/^(?:weekly|every\s+week)$/, "weekly"],
  [/^(?:bi-?weekly|every\s+other\s+week)$/, "biweekly"],
  [/^(?:monthly|every\s+month)$/, "monthly"],
  [/^(?:yearly|annually|every\s+year)$/, "every:1:years"],
];

function parseGeneralRecurrenceMatch(
  match: RegExpExecArray
): { recurrence: RecurrencePattern; weekday: number | null } | null {
  const lower = match[1].toLowerCase();
  for (const [pattern, value] of SIMPLE_RECURRENCE_PATTERNS) {
    if (pattern.test(lower)) return { recurrence: value, weekday: null };
  }
  if (match[2]) {
    const wd = WEEKDAY_NAMES[match[2].toLowerCase()];
    return wd !== undefined ? { recurrence: "biweekly", weekday: wd } : null;
  }
  if (match[3] && match[4]) {
    const unit = QUICK_ADD_RECURRENCE_UNIT_MAP[match[4].toLowerCase()];
    const recurrence = unit ? normalizeCustomRecurrence(Number(match[3]), unit) : null;
    return recurrence ? { recurrence, weekday: null } : null;
  }
  if (match[5]) {
    const wd = WEEKDAY_NAMES[match[5].toLowerCase()];
    return wd !== undefined ? { recurrence: "weekly", weekday: wd } : null;
  }
  return null;
}

export function findRecurrenceMatch(
  workText: string,
  dismissed: Set<string>
): RecurrenceMatchResult | null {
  const dayOfMonthMatch = findDayOfMonthRecurrence(workText, dismissed);
  if (dayOfMonthMatch) return dayOfMonthMatch;

  const regex = new RegExp(GENERAL_RECURRENCE_SOURCE, "gi");
  let m: RegExpExecArray | null;
  while ((m = regex.exec(workText)) !== null) {
    const raw = m[1];
    if (/^every\s+weekday\b/i.test(raw)) continue;
    const parsed = parseGeneralRecurrenceMatch(m);
    if (!parsed) continue;
    if (isMatchDismissed(dismissed, "recurrence", raw)) continue;
    return {
      recurrence: parsed.recurrence,
      weekday: parsed.weekday,
      dayOfMonth: null,
      match: { kind: "recurrence", text: raw, start: m.index, end: m.index + raw.length },
    };
  }
  return null;
}

export function buildCleanedTitle(text: string, matches: QuickAddMatch[]): string {
  if (matches.length === 0) return text.trim();
  const sorted = [...matches].sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const m of sorted) {
    if (m.start > cursor) {
      out += text.slice(cursor, m.start);
    }
    if (m.end > cursor) {
      cursor = m.end;
    }
  }
  if (cursor < text.length) {
    out += text.slice(cursor);
  }
  const cleaned = out.replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned : text.trim();
}

import type { PriorityLevel, RecurrencePattern } from "./index";
import {
  nextDayOfMonthWallClock,
  nextWeekdayWallClock,
  parseBaseDayParts,
  resolveChronoDateResult,
  type CalendarDateParts,
} from "./quick-add-date";
import {
  buildCleanedTitle,
  findDurationMatch,
  findListTagMatches,
  findPriorityMatch,
  findRecurrenceMatch,
  maskDoubleQuotedSpans,
  maskSpan,
  normalizeDismissedSet,
  type QuickAddMatch,
  type QuickAddMatchKind,
} from "./quick-add-matchers";
import { getLocalTimeZone, isValidTimeZone, toWallClock } from "./time-zone";

export type { QuickAddMatch, QuickAddMatchKind };

export const TASK_INPUT_PLACEHOLDER_DEFAULT = "What needs to be done?";
export const TASK_INPUT_PLACEHOLDER_SMART_ADD =
  "What needs to be done? (e.g. tomorrow 3pm high priority)";

export function getTaskInputPlaceholder(smartEnabled: boolean): string {
  return smartEnabled
    ? TASK_INPUT_PLACEHOLDER_SMART_ADD
    : TASK_INPUT_PLACEHOLDER_DEFAULT;
}

export interface QuickAddFeatures {
  /** Master kill-switch (maps to Settings toggle). Defaults to true. */
  enabled?: boolean;
  date?: boolean;
  recurrence?: boolean;
  priority?: boolean;
  duration?: boolean;
  list?: boolean;
}

export interface ParseQuickAddOptions {
  /** Current reference time in epoch ms (defaults to Date.now()). */
  now?: number;
  /** Selected calendar day ("YYYY-MM-DD" or epoch ms) used for time-only phrases. */
  baseDay?: string | number | null;
  /** IANA time zone name (falls back to device/local zone, then UTC). */
  timeZone?: string | null;
  /** Hour (0-23) implied when a date has no time. Defaults to 9 (9:00 AM). */
  defaultHour?: number;
  /** Feature flags per token kind or master switch. */
  features?: QuickAddFeatures;
  /** Phrases (or `"kind:phrase"`) explicitly dismissed by the user. */
  dismissed?: Iterable<string>;
}

export interface QuickAddListCandidate {
  id: string;
  name: string;
  archivedAt?: number | null;
  archived_at?: number | null;
}

function normalizeListLookupName(name: string): string {
  return name.trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

/**
 * Resolves a parsed `#list` hint to the matching non-archived list id.
 * Tries exact case-insensitive name match first, then normalized whitespace/hyphen/underscore match.
 */
export function resolveQuickAddTargetListId(
  listHint: string | null | undefined,
  availableLists: readonly QuickAddListCandidate[] | null | undefined
): string | null {
  if (!listHint || !availableLists?.length) return null;
  const trimmedHint = listHint.trim();
  if (!trimmedHint) return null;

  const activeLists = availableLists.filter(
    (l) => l.archivedAt == null && l.archived_at == null
  );
  if (activeLists.length === 0) return null;

  const lowerHint = trimmedHint.toLowerCase();
  const exact = activeLists.find((l) => l.name.trim().toLowerCase() === lowerHint);
  if (exact) return exact.id;

  const normalizedHint = normalizeListLookupName(trimmedHint);
  const normalized = activeLists.find(
    (l) => normalizeListLookupName(l.name) === normalizedHint
  );
  return normalized ? normalized.id : null;
}

export interface QuickAddResult {
  title: string;
  reminderAt: number | null;
  recurrence: RecurrencePattern | null;
  priority: PriorityLevel | null;
  durationMinutes: number | null;
  listHint: string | null;
  tags: string[];
  matches: QuickAddMatch[];
}

const OUT_OF_SCOPE_RECURRENCE_SOURCE =
  "(?:^|(?<=[\\s({,]))every\\s+(?:weekday|\\d+\\s+(?:days?|weeks?|months?|years?))(?=$|[\\s)\\]},.!?;:])";

interface DateResolutionInput {
  text: string;
  workChars: string[];
  now: number;
  zone: string;
  defaultHour: number;
  baseDayCal: CalendarDateParts | null;
  dismissed: Set<string>;
  recurrenceWeekday: number | null;
  recurrenceDayOfMonth: number | null;
}

function alignReminderToRecurrence(
  input: DateResolutionInput,
  found: { reminderAt: number; hasExplicitDate: boolean } | null
): number | null {
  const { now, zone, defaultHour, recurrenceDayOfMonth, recurrenceWeekday } = input;
  if (!found) {
    const defaultTime = { hour: defaultHour, minute: 0 };
    if (recurrenceDayOfMonth !== null) {
      return nextDayOfMonthWallClock(now, recurrenceDayOfMonth, defaultTime, zone);
    }
    if (recurrenceWeekday !== null) {
      return nextWeekdayWallClock(now, recurrenceWeekday, defaultTime, zone);
    }
    return null;
  }

  if (found.hasExplicitDate) return found.reminderAt;
  const resWc = toWallClock(found.reminderAt, zone);
  const time = { hour: resWc.hour, minute: resWc.minute };
  if (recurrenceDayOfMonth !== null) {
    return nextDayOfMonthWallClock(now, recurrenceDayOfMonth, time, zone);
  }
  if (recurrenceWeekday !== null) {
    return nextWeekdayWallClock(now, recurrenceWeekday, time, zone);
  }
  return found.reminderAt;
}

function extractDateMatch(input: DateResolutionInput): {
  reminderAt: number | null;
  match: QuickAddMatch | null;
} {
  // Mask out-of-scope recurrence phrases so substrings like "weekday" aren't parsed as dates.
  const dateWorkChars = [...input.workChars];
  const currentWork = dateWorkChars.join("");
  const outOfScopeRegex = new RegExp(OUT_OF_SCOPE_RECURRENCE_SOURCE, "gi");
  let ignored: RegExpExecArray | null;
  while ((ignored = outOfScopeRegex.exec(currentWork)) !== null) {
    maskSpan(dateWorkChars, ignored.index, ignored.index + ignored[0].length);
  }

  const found = resolveChronoDateResult({
    text: input.text,
    workText: dateWorkChars.join(""),
    now: input.now,
    zone: input.zone,
    defaultHour: input.defaultHour,
    baseDayCal: input.baseDayCal,
    dismissed: input.dismissed,
  });

  return {
    reminderAt: alignReminderToRecurrence(input, found),
    match: found ? found.match : null,
  };
}

function createEmptyQuickAddResult(text: string): QuickAddResult {
  return {
    title: text ? text.trim() : "",
    reminderAt: null,
    recurrence: null,
    priority: null,
    durationMinutes: null,
    listHint: null,
    tags: [],
    matches: [],
  };
}

function recordMatch(matches: QuickAddMatch[], workChars: string[], match: QuickAddMatch): void {
  matches.push(match);
  maskSpan(workChars, match.start, match.end);
}

export function parseQuickAdd(
  text: string,
  options: ParseQuickAddOptions = {}
): QuickAddResult {
  const empty = createEmptyQuickAddResult(text);
  if (!text?.trim() || options.features?.enabled === false) return empty;

  const now = options.now ?? Date.now();
  const defaultHour = options.defaultHour ?? 9;
  const zone = isValidTimeZone(options.timeZone)
    ? options.timeZone
    : (getLocalTimeZone() ?? "UTC");
  const dismissed = normalizeDismissedSet(options.dismissed);
  const features = options.features ?? {};
  const baseDayCal = parseBaseDayParts(options.baseDay, zone);

  const workChars = Array.from(text);
  maskDoubleQuotedSpans(workChars, text);

  const matches: QuickAddMatch[] = [];
  let listHint: string | null = null;
  let tags: string[] = [];

  if (features.list !== false) {
    const found = findListTagMatches(workChars.join(""), dismissed);
    listHint = found.listHint;
    tags = found.tags;
    for (const m of found.matches) recordMatch(matches, workChars, m);
  }

  const priorityFound =
    features.priority !== false ? findPriorityMatch(workChars.join(""), dismissed) : null;
  if (priorityFound) recordMatch(matches, workChars, priorityFound.match);

  const durationFound =
    features.duration !== false ? findDurationMatch(workChars.join(""), dismissed) : null;
  if (durationFound) recordMatch(matches, workChars, durationFound.match);

  const recurrenceFound =
    features.recurrence !== false ? findRecurrenceMatch(workChars.join(""), dismissed) : null;
  if (recurrenceFound) recordMatch(matches, workChars, recurrenceFound.match);

  const dateFound =
    features.date !== false
      ? extractDateMatch({
          text,
          workChars,
          now,
          zone,
          defaultHour,
          baseDayCal,
          dismissed,
          recurrenceWeekday: recurrenceFound?.weekday ?? null,
          recurrenceDayOfMonth: recurrenceFound?.dayOfMonth ?? null,
        })
      : { reminderAt: null, match: null };
  if (dateFound.match) matches.push(dateFound.match);

  matches.sort((a, b) => a.start - b.start);

  return {
    title: buildCleanedTitle(text, matches),
    reminderAt: dateFound.reminderAt,
    recurrence: recurrenceFound?.recurrence ?? null,
    priority: priorityFound?.priority ?? null,
    durationMinutes: durationFound?.durationMinutes ?? null,
    listHint,
    tags,
    matches,
  };
}

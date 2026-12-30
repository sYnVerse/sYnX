import { formatFriendlyDate, formatReminderTime } from './mobile-ux';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * What the task sheet's reminder row currently has selected.
 * - `none`: no reminder (clears an existing one when editing).
 * - `offset`: one of the quick pills (+5m, +15m, +30m, +60m).
 * - `at`: a specific date and time, from the date & time picker, the task's
 *   existing reminder, or the day picked on the Calendar screen.
 */
export type ReminderSelection =
  | { kind: 'none' }
  | { kind: 'offset'; minutes: number }
  | { kind: 'at'; timestamp: number };

/** Selection a task sheet opens with: the reminder it was given, or none. */
export function initialReminderSelection(initialReminderAt?: number | null): ReminderSelection {
  return initialReminderAt != null && Number.isFinite(initialReminderAt)
    ? { kind: 'at', timestamp: initialReminderAt }
    : { kind: 'none' };
}

export interface ResolveReminderInput {
  selection: ReminderSelection;
  /** True when editing an existing task, false when creating one. */
  isEditing: boolean;
  /** The task's existing reminder (editing only). */
  existingReminderAt?: number | null;
  now?: number;
}

/**
 * Reminder timestamp to save.
 * Quick pills count from now when creating a task (including from the Calendar
 * screen). When editing, they push the existing reminder back, falling back to
 * now if the task had none. `none` returns `null` when editing (clears it) and
 * `undefined` when creating (no reminder).
 */
export function resolveReminderAt(input: ResolveReminderInput): number | null | undefined {
  const { selection, isEditing, existingReminderAt } = input;
  const now = input.now ?? Date.now();
  switch (selection.kind) {
    case 'none':
      return isEditing ? null : undefined;
    case 'at':
      return selection.timestamp;
    case 'offset': {
      const base = isEditing && existingReminderAt != null ? existingReminderAt : now;
      return base + selection.minutes * MINUTE_MS;
    }
  }
  return undefined;
}

/** Start of the next full hour after `now`, e.g. 2:10 PM → 3:00 PM. */
export function nextFullHour(now: number = Date.now()): number {
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  return d.getTime() + HOUR_MS;
}

/**
 * Value the date & time picker opens on: the current reminder if it is still
 * in the future, otherwise the next full hour.
 */
export function defaultPickerValue(
  current: number | null | undefined,
  now: number = Date.now(),
): number {
  return current != null && current > now ? current : nextFullHour(now);
}

/** Calendar day from `datePart` with the hour and minute from `timePart` (seconds zeroed), in local time. */
export function combineDateAndTime(datePart: Date | number, timePart: Date | number): number {
  const day = new Date(datePart);
  const time = new Date(timePart);
  return new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    time.getHours(),
    time.getMinutes(),
    0,
    0,
  ).getTime();
}

/** Device-local clock display preference for the mobile time picker and reminder labels. */
export type TimeFormatPreference = 'auto' | '24h' | '12h';

/** Preset wall-clock hours shown as one-tap quick time chips in the reminder picker. */
export const QUICK_REMINDER_HOURS = [9, 12, 17, 20] as const;

/**
 * Local timestamp for `hour:00:00.000` today if still strictly in the future,
 * otherwise tomorrow at `hour:00:00.000` (local calendar day rollover keeps the
 * wall-clock hour accurate across DST transitions).
 */
export function nextOccurrenceForHour(hour: number, now: number = Date.now()): number {
  const base = new Date(now);
  const todayCandidate = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    hour,
    0,
    0,
    0,
  ).getTime();
  if (todayCandidate > now) {
    return todayCandidate;
  }
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, hour, 0, 0, 0).getTime();
}

/** Compact pill label for a specific reminder, e.g. "Sun, Nov 8 · 8:00 AM". */
export function formatReminderPillLabel(
  timestamp: number,
  locale?: string,
  use24Hour?: boolean,
): string {
  return `${formatFriendlyDate(timestamp, locale)} · ${formatReminderTime(timestamp, locale, use24Hour)}`;
}

/** Whether the locale formats times on a 24-hour clock, so the time picker matches the labels. */
export function prefers24HourClock(locale?: string): boolean {
  try {
    const options = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions();
    if (typeof options.hour12 === 'boolean') return !options.hour12;
    return options.hourCycle === 'h23' || options.hourCycle === 'h24';
  } catch {
    return false;
  }
}

/**
 * Resolves whether to display a 24-hour clock given the user's preference, locale,
 * and optional OS-reported 24-hour clock flag (e.g. from `expo-localization`).
 */
export function resolveUse24HourClock(
  preference: TimeFormatPreference,
  locale?: string,
  systemUses24Hour?: boolean | null,
): boolean {
  if (preference === '24h') return true;
  if (preference === '12h') return false;
  if (typeof systemUses24Hour === 'boolean') return systemUses24Hour;
  return prefers24HourClock(locale);
}

export interface ReminderPreview {
  /** e.g. "🔔 Reminds you today at 8:42 PM (in 15 min)". */
  text: string;
  /** True when the reminder time is already in the past. */
  isPast: boolean;
}

/** Hours ahead within which the preview adds a relative hint like "(in 2 hr)". */
const RELATIVE_HINT_MAX_MS = 3 * HOUR_MS;

function localDayIndex(timestamp: number): number {
  const d = new Date(timestamp);
  return Math.round(
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / (24 * HOUR_MS),
  );
}

/**
 * One-line summary of the reminder a task will get, shown under the reminder row.
 * Uses "today" / "tomorrow" when they apply and a friendly date otherwise, adds
 * "(in 15 min)" / "(in 2 hr)" within the next few hours, and flags past times.
 * Times follow the locale's 12/24-hour clock, like the time picker.
 * Returns null when no reminder will be set.
 */
export function formatReminderPreview(
  reminderAt: number | null | undefined,
  now: number = Date.now(),
  locale?: string,
  use24Hour?: boolean,
): ReminderPreview | null {
  if (reminderAt == null || !Number.isFinite(reminderAt)) return null;
  const dayDiff = localDayIndex(reminderAt) - localDayIndex(now);
  const day =
    dayDiff === 0 ? 'today' : dayDiff === 1 ? 'tomorrow' : formatFriendlyDate(reminderAt, locale);
  const when = `${day} at ${formatReminderTime(reminderAt, locale, use24Hour)}`;

  if (reminderAt <= now) {
    return { text: `⚠️ Reminder time has passed: ${when}`, isPast: true };
  }
  // Whole-minute difference, matching the minute shown in the label.
  const diffMs = (Math.floor(reminderAt / MINUTE_MS) - Math.floor(now / MINUTE_MS)) * MINUTE_MS;
  let hint = '';
  if (diffMs < RELATIVE_HINT_MAX_MS) {
    hint =
      diffMs < HOUR_MS
        ? ` (in ${Math.max(1, Math.round(diffMs / MINUTE_MS))} min)`
        : ` (in ${Math.round(diffMs / HOUR_MS)} hr)`;
  }
  return { text: `🔔 Reminds you ${when}${hint}`, isPast: false };
}

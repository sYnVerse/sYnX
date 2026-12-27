export const RECURRENCE_PRESETS = ['none', 'daily', 'weekly', 'biweekly', 'monthly'] as const;

export type RecurrencePreset = (typeof RECURRENCE_PRESETS)[number];

export const CUSTOM_RECURRENCE_UNITS = ['days', 'weeks', 'months', 'years'] as const;

export type CustomRecurrenceUnit = (typeof CUSTOM_RECURRENCE_UNITS)[number];

export type CustomRecurrencePattern = `every:${number}:${CustomRecurrenceUnit}`;

export type RecurrencePattern = RecurrencePreset | CustomRecurrencePattern;

export const CUSTOM_RECURRENCE_LIMITS: Record<
  CustomRecurrenceUnit,
  { min: number; max: number; label: string; singularLabel: string }
> = {
  days: { min: 1, max: 365, label: 'days', singularLabel: 'day' },
  weeks: { min: 1, max: 52, label: 'weeks', singularLabel: 'week' },
  months: { min: 1, max: 36, label: 'months', singularLabel: 'month' },
  years: { min: 1, max: 10, label: 'years', singularLabel: 'year' },
};

export type ParsedRecurrence =
  | { kind: 'none'; canonical: 'none' }
  | {
      kind: 'interval';
      interval: number;
      unit: CustomRecurrenceUnit;
      canonical: RecurrencePattern;
    };

const UNIT_ALIASES: Readonly<Record<string, CustomRecurrenceUnit>> = {
  day: 'days',
  days: 'days',
  week: 'weeks',
  weeks: 'weeks',
  month: 'months',
  months: 'months',
  year: 'years',
  years: 'years',
};

const CANONICAL_PRESETS: Readonly<Record<string, RecurrencePattern>> = {
  '1:days': 'daily',
  '1:weeks': 'weekly',
  '2:weeks': 'biweekly',
  '1:months': 'monthly',
};

const PRESET_PARSED_MAP: Readonly<Record<string, ParsedRecurrence>> = {
  none: { kind: 'none', canonical: 'none' },
  daily: { kind: 'interval', interval: 1, unit: 'days', canonical: 'daily' },
  weekly: { kind: 'interval', interval: 1, unit: 'weeks', canonical: 'weekly' },
  biweekly: { kind: 'interval', interval: 2, unit: 'weeks', canonical: 'biweekly' },
  monthly: { kind: 'interval', interval: 1, unit: 'months', canonical: 'monthly' },
};

const RECURRENCE_LABELS: Readonly<Record<string, string>> = {
  daily: 'Daily',
  weekly: 'Weekly',
  biweekly: 'Bi-weekly',
  monthly: 'Monthly',
  'every:1:years': 'Yearly',
};

/** Normalizes an integer interval + unit into a canonical `RecurrencePattern`, or null if out of bounds. */
export function normalizeCustomRecurrence(
  interval: number,
  unit: CustomRecurrenceUnit,
): RecurrencePattern | null {
  const limits = CUSTOM_RECURRENCE_LIMITS[unit];
  if (!limits || !Number.isInteger(interval) || interval < limits.min || interval > limits.max) {
    return null;
  }
  return CANONICAL_PRESETS[`${interval}:${unit}`] ?? `every:${interval}:${unit}`;
}

/** Parses any preset or `every:<N>:<unit>` recurrence string into canonical interval details. */
export function parseRecurrence(raw: unknown): ParsedRecurrence | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed in PRESET_PARSED_MAP) return PRESET_PARSED_MAP[trimmed];

  const match = /^every:(\d+):(days?|weeks?|months?|years?)$/.exec(trimmed);
  if (!match) return null;
  const interval = Number(match[1]);
  const unit = UNIT_ALIASES[match[2]];
  const canonical = unit ? normalizeCustomRecurrence(interval, unit) : null;
  return canonical ? { kind: 'interval', interval, unit, canonical } : null;
}

/** Normalizes a recurrence input string to its canonical `RecurrencePattern`, or null if invalid. */
export function normalizeRecurrence(raw: unknown): RecurrencePattern | null {
  return parseRecurrence(raw)?.canonical ?? null;
}

/** Type guard checking whether `raw` is a valid recurrence pattern string. */
export function isValidRecurrence(raw: unknown): raw is RecurrencePattern {
  return normalizeRecurrence(raw) !== null;
}

/** True when a valid recurrence is a custom `every:<N>:<unit>` pattern rather than a named preset. */
export function isCustomRecurrence(recurrence: string | null | undefined): boolean {
  const canonical = normalizeRecurrence(recurrence);
  return Boolean(canonical && canonical.startsWith('every:'));
}

/** Extracts `(interval, unit)` for UI pickers (defaults to `{ interval: 2, unit: "weeks" }` when non-repeating). */
export function extractCustomRecurrenceParts(recurrence: string | null | undefined): {
  interval: number;
  unit: CustomRecurrenceUnit;
} {
  const parsed = parseRecurrence(recurrence);
  return parsed?.kind === 'interval'
    ? { interval: parsed.interval, unit: parsed.unit }
    : { interval: 2, unit: 'weeks' };
}

/** Human-readable badge/chip/button label for any recurrence pattern. */
export function formatRecurrenceLabel(recurrence: string | null | undefined): string {
  const parsed = parseRecurrence(recurrence);
  if (!parsed || parsed.kind === 'none') return 'None';
  const presetLabel = RECURRENCE_LABELS[parsed.canonical];
  if (presetLabel) return presetLabel;
  const unitInfo = CUSTOM_RECURRENCE_LIMITS[parsed.unit];
  const unitLabel = parsed.interval === 1 ? unitInfo.singularLabel : unitInfo.label;
  return `Every ${parsed.interval} ${unitLabel}`;
}

import {
  parseQuickAdd,
  resolveQuickAddTargetListId,
  type QuickAddListCandidate,
  type QuickAddMatchKind,
} from '@synx/shared/quick-add';
import {
  formatRecurrenceLabel,
  formatReminderPillLabel,
  getLocalTimeZone,
  type PriorityLevel,
  type RecurrencePattern,
} from '@synx/shared';

export interface WebQuickAddChip {
  key: string;
  kind: QuickAddMatchKind;
  dismissToken: string;
  label: string;
}

export interface ComputeWebQuickAddInput {
  text: string;
  smartEnabled?: boolean;
  now: number;
  baseDay?: string | null;
  timeZone?: string | null;
  dismissed: readonly string[];
  manualPriority: PriorityLevel | null;
  /** `undefined` = untouched; `null` = explicitly cleared; number = explicitly chosen. */
  manualDuration: number | null | undefined;
  manualReminderActive: boolean;
  defaultPriority?: PriorityLevel;
  defaultDurationMinutes?: number | null;
  canSetReminders?: boolean;
  availableLists?: readonly QuickAddListCandidate[];
}

export interface WebQuickAddState {
  effectiveTitle: string;
  effectivePriority: PriorityLevel;
  effectiveRecurrence: RecurrencePattern;
  effectiveDurationMinutes: number | null;
  parsedReminderAt: number | null;
  listHint: string | null;
  matchedListId: string | null;
  matchedListName: string | null;
  tags: string[];
  chips: WebQuickAddChip[];
}

const PRIORITY_CHIP_LABELS: Record<Exclude<PriorityLevel, 'none'>, string> = {
  high: '🔴 High',
  medium: '🟡 Medium',
  low: '🟢 Low',
};

/** Format a local Date into YYYY-MM-DD for calendar quick-add baseDay anchoring. */
export function formatLocalBaseDay(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Pure helper computing effective task fields and dismissible smart-parse chips
 * for the web add-task form and calendar quick-add modal.
 */
export function computeWebQuickAddState(input: ComputeWebQuickAddInput): WebQuickAddState {
  const {
    text,
    smartEnabled = true,
    now,
    baseDay,
    timeZone,
    dismissed,
    manualPriority,
    manualDuration,
    manualReminderActive,
    defaultPriority = 'none',
    defaultDurationMinutes = null,
    canSetReminders = true,
    availableLists,
  } = input;

  let parsed = parseQuickAdd(text, {
    now,
    baseDay,
    timeZone: timeZone ?? getLocalTimeZone(),
    dismissed,
    features: { enabled: smartEnabled },
  });

  const hasAvailableLists = availableLists !== undefined;
  let matchedListId: string | null = null;
  let matchedListName: string | null = null;
  let matchedListToken: string | null = null;

  if (hasAvailableLists && parsed.listHint) {
    // Only strip a #list token when it matches a real non-archived list;
    // keep unmatched #tags in the saved title so user text is never lost.
    const listMatches = parsed.matches.filter((m) => m.kind === 'list');
    const unmatchedDismiss: string[] = [];
    for (const m of listMatches) {
      const candidateTag = m.text.replace(/^#/, '');
      const candidateId: string | null =
        matchedListId === null ? resolveQuickAddTargetListId(candidateTag, availableLists) : null;
      if (candidateId !== null) {
        matchedListId = candidateId;
        matchedListName = availableLists.find((l) => l.id === candidateId)?.name ?? null;
        matchedListToken = m.text;
      } else {
        unmatchedDismiss.push(`list:${m.text}`);
      }
    }
    if (unmatchedDismiss.length > 0) {
      parsed = parseQuickAdd(text, {
        now,
        baseDay,
        timeZone: timeZone ?? getLocalTimeZone(),
        dismissed: [...dismissed, ...unmatchedDismiss],
        features: { enabled: smartEnabled },
      });
    }
  }

  const effectivePriority = manualPriority ?? parsed.priority ?? defaultPriority;
  const effectiveRecurrence = canSetReminders ? (parsed.recurrence ?? 'none') : 'none';
  const effectiveDurationMinutes =
    manualDuration !== undefined
      ? manualDuration
      : (parsed.durationMinutes ?? defaultDurationMinutes);
  const parsedReminderAt = canSetReminders && !manualReminderActive ? parsed.reminderAt : null;

  const chips: WebQuickAddChip[] = [];
  for (const m of parsed.matches) {
    if (m.kind === 'date') {
      if (!canSetReminders || manualReminderActive || parsed.reminderAt === null) continue;
      chips.push({
        key: `date:${m.start}:${m.end}`,
        kind: 'date',
        dismissToken: `date:${m.text}`,
        label: `📅 ${formatReminderPillLabel(parsed.reminderAt)}`,
      });
    } else if (m.kind === 'recurrence') {
      if (!canSetReminders || !parsed.recurrence || parsed.recurrence === 'none') continue;
      chips.push({
        key: `recurrence:${m.start}:${m.end}`,
        kind: 'recurrence',
        dismissToken: `recurrence:${m.text}`,
        label: `🔁 ${formatRecurrenceLabel(parsed.recurrence)}`,
      });
    } else if (m.kind === 'priority') {
      if (manualPriority !== null || !parsed.priority || parsed.priority === 'none') continue;
      chips.push({
        key: `priority:${m.start}:${m.end}`,
        kind: 'priority',
        dismissToken: `priority:${m.text}`,
        label: PRIORITY_CHIP_LABELS[parsed.priority],
      });
    } else if (m.kind === 'duration') {
      if (manualDuration !== undefined || parsed.durationMinutes == null) continue;
      chips.push({
        key: `duration:${m.start}:${m.end}`,
        kind: 'duration',
        dismissToken: `duration:${m.text}`,
        label: `⏱ ${parsed.durationMinutes}m`,
      });
    } else if (m.kind === 'list') {
      const isMatchedToken = matchedListToken !== null && m.text === matchedListToken;
      chips.push({
        key: `list:${m.start}:${m.end}`,
        kind: 'list',
        dismissToken: `list:${m.text}`,
        label: isMatchedToken && matchedListName ? `🏷 ${matchedListName}` : `🏷 ${m.text}`,
      });
    }
  }

  return {
    effectiveTitle: parsed.title,
    effectivePriority,
    effectiveRecurrence,
    effectiveDurationMinutes,
    parsedReminderAt,
    listHint: parsed.listHint,
    matchedListId,
    matchedListName,
    tags: parsed.tags,
    chips,
  };
}

export function resolveSubmitReminderMs(input: {
  reminderMode: 'none' | 'duration' | 'specific';
  now: number;
  reminderDuration: number;
  reminderDateTime: string;
  canSetReminders: boolean;
  parsedReminderAt: number | null;
}): number {
  if (input.reminderMode === 'duration' && input.now > 0) {
    return input.now + input.reminderDuration * 60 * 1000;
  }
  if (input.reminderMode === 'specific' && input.reminderDateTime) {
    return new Date(input.reminderDateTime).getTime();
  }
  if (input.canSetReminders && input.parsedReminderAt !== null) {
    return input.parsedReminderAt;
  }
  return 0;
}

export function buildCreateSubmitPayload(input: {
  submitTitle: string;
  effectivePriority: PriorityLevel;
  effectiveRecurrence: RecurrencePattern;
  timeMs: number;
  effectiveDurationMinutes: number | null;
}): Record<string, string> {
  const submitData: Record<string, string> = {
    intent: 'create',
    text: input.submitTitle,
    priority: input.effectivePriority,
    recurrence: input.effectiveRecurrence,
  };
  if (input.timeMs > 0) {
    submitData.reminderAt = input.timeMs.toString();
  }
  if (input.effectiveDurationMinutes !== null) {
    submitData.durationMinutes = input.effectiveDurationMinutes.toString();
  }
  return submitData;
}

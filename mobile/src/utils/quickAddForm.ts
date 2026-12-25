import {
  formatRecurrenceLabel,
  formatReminderPillLabel,
  getLocalTimeZone,
  initialReminderSelection,
  resolveReminderAt,
  type PriorityLevel,
  type RecurrencePattern,
  type ReminderSelection,
} from "../shared";
import {
  parseQuickAdd,
  resolveQuickAddTargetListId,
  type QuickAddListCandidate,
  type QuickAddMatchKind,
} from "../shared/quick-add";

export interface QuickAddChip {
  key: string;
  kind: QuickAddMatchKind;
  dismissToken: string;
  label: string;
}

export interface ComputeQuickAddFormInput {
  text: string;
  isEditing: boolean;
  smartEnabled?: boolean;
  now: number;
  baseDay?: string | null;
  timeZone?: string | null;
  dismissed: readonly string[];
  manualPriority: PriorityLevel | null;
  manualRecurrence: RecurrencePattern | null;
  manualDurationText: string | null;
  manualReminder: ReminderSelection | null;
  initialPriority: PriorityLevel;
  initialRecurrence: RecurrencePattern;
  initialDurationMinutes?: number | null;
  initialReminderAt?: number;
  use24Hour?: boolean;
  availableLists?: readonly QuickAddListCandidate[];
  /** When true, disables date/reminder, recurrence, and #list parsing (matches Web subtasks). */
  isSubtask?: boolean;
}

export interface QuickAddFormState {
  effectiveTitle: string;
  effectivePriority: PriorityLevel;
  effectiveRecurrence: RecurrencePattern;
  effectiveDurationText: string;
  effectiveReminderSelection: ReminderSelection;
  listHint: string | null;
  matchedListId: string | null;
  matchedListName: string | null;
  tags: string[];
  hasParsedReminder: boolean;
  reminderTouchedEffective: boolean;
  chips: QuickAddChip[];
  resolveEffectiveReminderAt: (at: number) => number | null | undefined;
}

const PRIORITY_CHIP_LABELS: Record<Exclude<PriorityLevel, "none">, string> = {
  high: "🔴 High",
  medium: "🟡 Medium",
  low: "🟢 Low",
};

export function computeQuickAddFormState(input: ComputeQuickAddFormInput): QuickAddFormState {
  const {
    text,
    isEditing,
    smartEnabled = true,
    now,
    baseDay,
    timeZone,
    dismissed,
    manualPriority,
    manualRecurrence,
    manualDurationText,
    manualReminder,
    initialPriority,
    initialRecurrence,
    initialDurationMinutes,
    initialReminderAt,
    use24Hour,
    availableLists,
    isSubtask = false,
  } = input;

  const baseDurationText = initialDurationMinutes != null ? String(initialDurationMinutes) : "";
  const baseReminderSelection = initialReminderSelection(initialReminderAt);

  let parsed = parseQuickAdd(text, {
    now,
    baseDay,
    timeZone: timeZone ?? getLocalTimeZone(),
    dismissed,
    features: {
      enabled: smartEnabled && !isEditing,
      date: !isSubtask,
      recurrence: !isSubtask,
      list: !isSubtask,
    },
  });

  const hasAvailableLists = availableLists !== undefined;
  let matchedListId: string | null = null;
  let matchedListName: string | null = null;
  let matchedListToken: string | null = null;

  if (hasAvailableLists && parsed.listHint) {
    // Only strip a #list token when it matches a real non-archived list;
    // keep unmatched #tags in the saved title so user text is never lost.
    const listMatches = parsed.matches.filter((m) => m.kind === "list");
    const unmatchedDismiss: string[] = [];
    for (const m of listMatches) {
      const candidateTag = m.text.replace(/^#/, "");
      const candidateId: string | null =
        matchedListId === null
          ? resolveQuickAddTargetListId(candidateTag, availableLists)
          : null;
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
        features: {
          enabled: smartEnabled && !isEditing,
          date: !isSubtask,
          recurrence: !isSubtask,
          list: !isSubtask,
        },
      });
    }
  }

  const effectivePriority = manualPriority ?? parsed.priority ?? initialPriority;
  const effectiveRecurrence = manualRecurrence ?? parsed.recurrence ?? initialRecurrence;
  const effectiveDurationText =
    manualDurationText !== null
      ? manualDurationText
      : parsed.durationMinutes != null
      ? String(parsed.durationMinutes)
      : baseDurationText;

  const hasParsedReminder = manualReminder === null && parsed.reminderAt !== null;
  const effectiveReminderSelection: ReminderSelection =
    manualReminder ??
    (parsed.reminderAt !== null ? { kind: "at", timestamp: parsed.reminderAt } : baseReminderSelection);
  const reminderTouchedEffective = manualReminder !== null || hasParsedReminder;

  const chips: QuickAddChip[] = [];
  for (const m of parsed.matches) {
    if (m.kind === "date") {
      if (manualReminder !== null || parsed.reminderAt === null) continue;
      chips.push({
        key: `date:${m.start}:${m.end}`,
        kind: "date",
        dismissToken: `date:${m.text}`,
        label: `📅 ${formatReminderPillLabel(parsed.reminderAt, undefined, use24Hour)}`,
      });
    } else if (m.kind === "recurrence") {
      if (manualRecurrence !== null || !parsed.recurrence || parsed.recurrence === "none") continue;
      chips.push({
        key: `recurrence:${m.start}:${m.end}`,
        kind: "recurrence",
        dismissToken: `recurrence:${m.text}`,
        label: `🔁 ${formatRecurrenceLabel(parsed.recurrence)}`,
      });
    } else if (m.kind === "priority") {
      if (manualPriority !== null || !parsed.priority || parsed.priority === "none") continue;
      chips.push({
        key: `priority:${m.start}:${m.end}`,
        kind: "priority",
        dismissToken: `priority:${m.text}`,
        label: PRIORITY_CHIP_LABELS[parsed.priority],
      });
    } else if (m.kind === "duration") {
      if (manualDurationText !== null || parsed.durationMinutes == null) continue;
      chips.push({
        key: `duration:${m.start}:${m.end}`,
        kind: "duration",
        dismissToken: `duration:${m.text}`,
        label: `⏱ ${parsed.durationMinutes}m`,
      });
    } else if (m.kind === "list") {
      const isMatchedToken = matchedListToken !== null && m.text === matchedListToken;
      chips.push({
        key: `list:${m.start}:${m.end}`,
        kind: "list",
        dismissToken: `list:${m.text}`,
        label: isMatchedToken && matchedListName ? `🏷 ${matchedListName}` : `🏷 ${m.text}`,
      });
    }
  }

  return {
    effectiveTitle: parsed.title,
    effectivePriority,
    effectiveRecurrence,
    effectiveDurationText,
    effectiveReminderSelection,
    listHint: parsed.listHint,
    matchedListId,
    matchedListName,
    tags: parsed.tags,
    hasParsedReminder,
    reminderTouchedEffective,
    chips,
    resolveEffectiveReminderAt: (at: number) =>
      reminderTouchedEffective
        ? resolveReminderAt({
            selection: effectiveReminderSelection,
            isEditing,
            existingReminderAt: initialReminderAt,
            now: at,
          })
        : initialReminderAt,
  };
}

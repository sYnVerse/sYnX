import {
  formatRecurrenceLabel,
  type PriorityLevel,
  type RecurrencePattern,
} from "@synx/shared";
import { formatReminder, priorityConfig } from "./format";

export interface QuickReminderPreset {
  minutes: number;
  label: string;
  ariaLabel: string;
}

export const QUICK_REMINDER_PRESETS: readonly QuickReminderPreset[] = [
  { minutes: 1, label: "+1m", ariaLabel: "Remind in 1 minute" },
  { minutes: 5, label: "+5m", ariaLabel: "Remind in 5 minutes" },
  { minutes: 15, label: "+15m", ariaLabel: "Remind in 15 minutes" },
  { minutes: 30, label: "+30m", ariaLabel: "Remind in 30 minutes" },
  { minutes: 60, label: "+1h", ariaLabel: "Remind in 1 hour" },
];

export function getTaskDeleteLabel(deleteNeedsApproval: boolean): string {
  return deleteNeedsApproval
    ? "Request delete (owner must approve)"
    : "Delete task";
}

export function getTaskDeleteConfirmMessage(options: {
  isSubtask: boolean;
  hasSubtasks: boolean;
  deleteNeedsApproval: boolean;
}): string {
  if (options.deleteNeedsApproval) {
    return options.isSubtask
      ? "Request owner approval to delete this subtask?"
      : "Request owner approval to delete this task?";
  }
  if (options.isSubtask) {
    return "Delete this subtask?";
  }
  return options.hasSubtasks
    ? "Are you sure you want to delete this task and its subtasks?"
    : "Are you sure you want to delete this task?";
}

export type TaskRowBadgeKind = "priority" | "duration" | "reminder" | "recurrence";

export interface TaskRowBadgeDescriptor {
  kind: TaskRowBadgeKind;
  testId: string;
  label: string;
  title: string;
  ariaLabel: string;
  priority?: Exclude<PriorityLevel, "none">;
  reminderSent?: boolean;
}

export interface TaskRowBadgeInput {
  priority?: PriorityLevel | null;
  reminderAt?: number | null;
  reminderSent?: boolean | null;
  recurrence?: RecurrencePattern | null;
  durationMinutes?: number | null;
}

/**
 * Computes the read/click-to-open-details badges displayed on a web task row
 * across all viewport sizes. Only configured fields produce badges.
 */
export function getTaskRowBadges(
  todo: TaskRowBadgeInput,
  options?: { isSubtask?: boolean }
): TaskRowBadgeDescriptor[] {
  const isSubtask = Boolean(options?.isSubtask);
  const badges: TaskRowBadgeDescriptor[] = [];

  if (typeof todo.durationMinutes === "number" && todo.durationMinutes > 0) {
    badges.push({
      kind: "duration",
      testId: "task-badge-duration",
      label: `⏱ ${todo.durationMinutes}m`,
      title: `Duration: ${todo.durationMinutes}m — click to edit details`,
      ariaLabel: `Duration: ${todo.durationMinutes}m — open details`,
    });
  }

  if (todo.priority && todo.priority !== "none") {
    const cfg = priorityConfig[todo.priority];
    badges.push({
      kind: "priority",
      testId: "task-badge-priority",
      label: cfg.label,
      title: `Priority: ${cfg.label} — click to edit details`,
      ariaLabel: `Priority: ${cfg.label} — open details`,
      priority: todo.priority,
    });
  }

  if (!isSubtask && todo.reminderAt) {
    const formatted = formatReminder(todo.reminderAt, Boolean(todo.reminderSent));
    if (formatted) {
      badges.push({
        kind: "reminder",
        testId: "task-badge-reminder",
        label: formatted,
        title: `Reminder: ${formatted}`,
        ariaLabel: `Reminder: ${formatted} — open details`,
        reminderSent: Boolean(todo.reminderSent),
      });
    }
  }

  if (!isSubtask && todo.recurrence && todo.recurrence !== "none") {
    const repeatLabel = formatRecurrenceLabel(todo.recurrence);
    badges.push({
      kind: "recurrence",
      testId: "task-badge-recurrence",
      label: `🔄 ${repeatLabel}`,
      title: `Repeat: ${repeatLabel} — click to edit details`,
      ariaLabel: `Repeat: ${repeatLabel} — open details`,
    });
  }

  return badges;
}

import * as v from "valibot";
import { formatRecurrenceLabel } from "./recurrence";
import { fromWallClock, isValidTimeZone, toWallClock } from "./time-zone";

export const GOOGLE_TASKS_SCOPE = "https://www.googleapis.com/auth/tasks";
export const GOOGLE_TASKS_OPENID_SCOPES = "openid email";
export const GOOGLE_TASKS_LIST_PREFIX = "sYnX · ";
export const GOOGLE_TASKS_PULL_COOLDOWN_MS = 2 * 60 * 1000;
export const GOOGLE_TASKS_CRON_PULL_INTERVAL_MS = 10 * 60 * 1000;
export const GOOGLE_TASKS_DAILY_USER_QUOTA = 1_000;
export const GOOGLE_TASKS_MAX_RETRY_ATTEMPTS = 8;
export const GOOGLE_TASKS_RETRY_BASE_MS = 30 * 1000;
export const GOOGLE_TASKS_RETRY_MAX_MS = 60 * 60 * 1000;
export const GOOGLE_TASKS_SYNC_REASON = "google_tasks_sync";
export const GOOGLE_TASKS_TOAST_UPDATED = "Updated from Google Tasks";
export const GOOGLE_TASKS_MAX_IMPORT_LISTS = 50;

const SYNX_META_PREFIX = "⏰ ";
const SYNX_META_TAG = "sYnX · ";

export interface GoogleTasksListSetting {
  listId: string;
  listName: string;
  syncEnabled: boolean;
  linked: boolean;
  googleListId: string | null;
  googleListTitle: string | null;
  isImported: boolean;
  lastSyncedAt: number | null;
  lastError: string | null;
}

export interface GoogleTasksStatus {
  configured: boolean;
  connected: boolean;
  googleEmail: string | null;
  syncEnabled: boolean;
  needsReconnect: boolean;
  lastSyncAt: number | null;
  lastPullChangedAt: number | null;
  lastError: string | null;
  quotaUsed: number;
  quotaLimit: number;
  lists: GoogleTasksListSetting[];
}

export interface GoogleTaskListSummary {
  id: string;
  title: string;
  hasSynxPrefix: boolean;
  alreadyLinked: boolean;
}

export interface GoogleTasksSyncResponse {
  ok: boolean;
  queued: boolean;
  reason?: "disabled" | "needs_reconnect" | "not_connected" | "not_configured" | "throttled";
}

export const UpdateGoogleTasksSettingsSchema = v.object({
  syncEnabled: v.optional(v.boolean()),
  listSync: v.optional(
    v.object({
      listId: v.pipe(v.string(), v.trim(), v.minLength(1)),
      enabled: v.boolean(),
    })
  ),
});

export type UpdateGoogleTasksSettingsInput = v.InferOutput<typeof UpdateGoogleTasksSettingsSchema>;

export const ImportGoogleTaskListsSchema = v.object({
  googleListIds: v.pipe(
    v.array(v.pipe(v.string(), v.trim(), v.minLength(1))),
    v.minLength(1, "Select at least one list to import"),
    v.maxLength(GOOGLE_TASKS_MAX_IMPORT_LISTS, `At most ${GOOGLE_TASKS_MAX_IMPORT_LISTS} lists can be imported at once`)
  ),
});

export type ImportGoogleTaskListsInput = v.InferOutput<typeof ImportGoogleTaskListsSchema>;

export const SyncGoogleTasksRequestSchema = v.object({
  force: v.optional(v.boolean()),
});

export function formatGoogleListTitle(listName: string): string {
  const trimmed = listName.trim() || "Untitled";
  if (trimmed.startsWith(GOOGLE_TASKS_LIST_PREFIX)) {
    return trimmed;
  }
  return `${GOOGLE_TASKS_LIST_PREFIX}${trimmed}`;
}

export function stripGoogleListPrefix(title: string): string {
  const trimmed = title.trim();
  if (trimmed.startsWith(GOOGLE_TASKS_LIST_PREFIX)) {
    return trimmed.slice(GOOGLE_TASKS_LIST_PREFIX.length).trim() || "Untitled";
  }
  return trimmed || "Untitled";
}

function pad2(n: number): string {
  return String(Math.floor(Math.abs(n))).padStart(2, "0");
}

function resolveZone(timeZone?: string | null): string {
  return timeZone && isValidTimeZone(timeZone) ? timeZone : "UTC";
}

export function formatReminderDateInZone(
  epochMs: number,
  timeZone?: string | null
): string {
  const w = toWallClock(epochMs, resolveZone(timeZone));
  return `${w.year}-${pad2(w.month)}-${pad2(w.day)}`;
}

export function formatDueRfc3339(dateStr: string): string {
  return `${dateStr}T00:00:00.000Z`;
}

export function parseGoogleDueDate(due?: string | null): string | null {
  if (!due || typeof due !== "string") return null;
  const match = due.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

/**
 * Applies a date-only Google Tasks `due` string (`YYYY-MM-DD`) onto a sYnX
 * `reminderAt` epoch ms while preserving the existing local clock time in the
 * user's home time zone. Defaults to 9:00 AM local when no reminder existed.
 */
export function applyGoogleDueDateToReminder(
  newDateStr: string | null,
  existingReminderAt: number | null | undefined,
  timeZone?: string | null
): number | null {
  if (!newDateStr) return null;
  const match = newDateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return existingReminderAt ?? null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return existingReminderAt ?? null;
  }

  const zone = resolveZone(timeZone);
  if (existingReminderAt != null && Number.isFinite(existingReminderAt)) {
    const existing = toWallClock(existingReminderAt, zone);
    return fromWallClock(
      {
        year,
        month,
        day,
        hour: existing.hour,
        minute: existing.minute,
        second: existing.second,
        millisecond: 0,
      },
      zone
    );
  }

  return fromWallClock(
    {
      year,
      month,
      day,
      hour: 9,
      minute: 0,
      second: 0,
      millisecond: 0,
    },
    zone
  );
}

function formatClockTime(epochMs: number, timeZone?: string | null): string {
  const zone = resolveZone(timeZone);
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(epochMs));
  } catch {
    const w = toWallClock(epochMs, zone);
    const suffix = w.hour >= 12 ? "PM" : "AM";
    const hour12 = w.hour % 12 || 12;
    return `${hour12}:${pad2(w.minute)} ${suffix}`;
  }
}

export interface GoogleTaskMetadataSource {
  reminderAt?: number | null;
  durationMinutes?: number | null;
  priority?: string | null;
  recurrence?: string | null;
  timeZone?: string | null;
}

/**
 * Formats non-native sYnX fields (time of day, duration, priority, recurrence)
 * as a concise single line stored in Google Tasks `notes`.
 */
export function buildGoogleTaskNotesMetadata(todo: GoogleTaskMetadataSource): string {
  const parts: string[] = [];
  if (todo.reminderAt != null && Number.isFinite(todo.reminderAt)) {
    parts.push(formatClockTime(todo.reminderAt, todo.timeZone));
  }
  if (todo.durationMinutes != null && Number.isFinite(todo.durationMinutes) && todo.durationMinutes > 0) {
    parts.push(`${Math.round(todo.durationMinutes)}m`);
  }
  const priority = (todo.priority || "none").toLowerCase();
  if (priority === "high" || priority === "medium" || priority === "low") {
    parts.push(`${priority[0].toUpperCase()}${priority.slice(1)}`);
  }
  if (todo.recurrence && todo.recurrence !== "none") {
    const label = formatRecurrenceLabel(todo.recurrence);
    if (label && label.toLowerCase() !== "none") {
      parts.push(label);
    }
  }
  if (parts.length === 0) return "";
  return `${SYNX_META_PREFIX}${parts.join(" · ")}`;
}

function isSynxMetadataLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith(SYNX_META_PREFIX) || trimmed.startsWith(SYNX_META_TAG);
}

/**
 * Merges the sYnX metadata line into Google Tasks `notes` without erasing any
 * custom notes the user wrote inside Google Tasks.
 */
export function mergeGoogleTaskNotes(
  existingNotes: string | null | undefined,
  metaLine: string
): string {
  const rawLines = (existingNotes ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n");
  const userLines = rawLines.filter((line) => !isSynxMetadataLine(line));
  while (userLines.length > 0 && userLines[0].trim() === "") {
    userLines.shift();
  }
  while (userLines.length > 0 && userLines[userLines.length - 1].trim() === "") {
    userLines.pop();
  }
  const parts: string[] = [];
  if (metaLine.trim()) parts.push(metaLine.trim());
  if (userLines.length > 0) parts.push(userLines.join("\n"));
  return parts.join("\n");
}

export function extractGoogleTaskUserNotes(existingNotes: string | null | undefined): string {
  if (!existingNotes) return "";
  return existingNotes
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !isSynxMetadataLine(line))
    .join("\n")
    .trim();
}

export function getUtcDateKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function computeGoogleSyncRetryDelayMs(attempts: number): number {
  const clamped = Math.max(0, Math.min(12, Math.floor(attempts)));
  return Math.min(GOOGLE_TASKS_RETRY_MAX_MS, GOOGLE_TASKS_RETRY_BASE_MS * Math.pow(2, clamped));
}

export interface ConflictTaskState {
  text: string;
  dueDate: string | null;
  completed: boolean;
  parentId: string | null;
  updatedAt: number;
}

export interface ConflictBaseState {
  text: string | null;
  dueDate: string | null;
  completed: boolean;
  parentId: string | null;
}

export interface ConflictResolutionResult {
  resolved: {
    text: string;
    dueDate: string | null;
    completed: boolean;
    parentId: string | null;
  };
  applyToSynx: {
    text?: string;
    dueDate?: string | null;
    completed?: boolean;
    parentId?: string | null;
  };
  pushToGoogle: boolean;
  /** True when Google checked off a task that wasn't already completed in sYnX. */
  googleCheckedOff: boolean;
}

/**
 * Per-field conflict resolution:
 * - Last change wins per field (ties break toward sYnX).
 * - A check-off (`completed: true`) on either side wins over an edit or an
 *   opposite uncheck transition that happened in the same sync window.
 */
export function resolveGoogleTaskConflict(params: {
  local: ConflictTaskState;
  remote: ConflictTaskState;
  base: ConflictBaseState;
}): ConflictResolutionResult {
  const { local, remote, base } = params;
  const applyToSynx: ConflictResolutionResult["applyToSynx"] = {};
  let pushToGoogle = false;

  const localWinsTie = local.updatedAt >= remote.updatedAt;

  // text
  const baseText = base.text ?? "";
  const localTextChanged = local.text !== baseText;
  const remoteTextChanged = remote.text !== baseText;
  let resolvedText = local.text;
  if (local.text !== remote.text) {
    if (remoteTextChanged && !localTextChanged) {
      resolvedText = remote.text;
      applyToSynx.text = remote.text;
    } else if (localTextChanged && !remoteTextChanged) {
      resolvedText = local.text;
      pushToGoogle = true;
    } else if (localWinsTie) {
      resolvedText = local.text;
      pushToGoogle = true;
    } else {
      resolvedText = remote.text;
      applyToSynx.text = remote.text;
    }
  }

  // dueDate
  const baseDue = base.dueDate ?? null;
  const localDueChanged = (local.dueDate ?? null) !== baseDue;
  const remoteDueChanged = (remote.dueDate ?? null) !== baseDue;
  let resolvedDue = local.dueDate ?? null;
  if ((local.dueDate ?? null) !== (remote.dueDate ?? null)) {
    if (remoteDueChanged && !localDueChanged) {
      resolvedDue = remote.dueDate ?? null;
      applyToSynx.dueDate = resolvedDue;
    } else if (localDueChanged && !remoteDueChanged) {
      resolvedDue = local.dueDate ?? null;
      pushToGoogle = true;
    } else if (localWinsTie) {
      resolvedDue = local.dueDate ?? null;
      pushToGoogle = true;
    } else {
      resolvedDue = remote.dueDate ?? null;
      applyToSynx.dueDate = resolvedDue;
    }
  }

  // parentId
  const baseParent = base.parentId ?? null;
  const localParentChanged = (local.parentId ?? null) !== baseParent;
  const remoteParentChanged = (remote.parentId ?? null) !== baseParent;
  let resolvedParent = local.parentId ?? null;
  if ((local.parentId ?? null) !== (remote.parentId ?? null)) {
    if (remoteParentChanged && !localParentChanged) {
      resolvedParent = remote.parentId ?? null;
      applyToSynx.parentId = resolvedParent;
    } else if (localParentChanged && !remoteParentChanged) {
      resolvedParent = local.parentId ?? null;
      pushToGoogle = true;
    } else if (localWinsTie) {
      resolvedParent = local.parentId ?? null;
      pushToGoogle = true;
    } else {
      resolvedParent = remote.parentId ?? null;
      applyToSynx.parentId = resolvedParent;
    }
  }

  // completed — check-off on either side wins over an edit or concurrent uncheck
  const baseDone = Boolean(base.completed);
  const localDoneChanged = local.completed !== baseDone;
  const remoteDoneChanged = remote.completed !== baseDone;
  let resolvedCompleted = local.completed;
  let googleCheckedOff = false;

  if (local.completed !== remote.completed) {
    if (localDoneChanged && !remoteDoneChanged) {
      resolvedCompleted = local.completed;
      pushToGoogle = true;
    } else if (remoteDoneChanged && !localDoneChanged) {
      resolvedCompleted = remote.completed;
      applyToSynx.completed = remote.completed;
      if (remote.completed) googleCheckedOff = true;
    } else if (local.completed || remote.completed) {
      // Both sides diverged on completion: check-off wins.
      resolvedCompleted = true;
      if (!local.completed) {
        applyToSynx.completed = true;
        googleCheckedOff = true;
      }
      if (!remote.completed) {
        pushToGoogle = true;
      }
    }
  }

  return {
    resolved: {
      text: resolvedText,
      dueDate: resolvedDue,
      completed: resolvedCompleted,
      parentId: resolvedParent,
    },
    applyToSynx,
    pushToGoogle,
    googleCheckedOff,
  };
}

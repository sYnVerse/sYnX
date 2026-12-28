import * as v from 'valibot';
import { formatRecurrenceLabel } from './recurrence';
import { fromWallClock, isValidTimeZone, toWallClock } from './time-zone';

export const GOOGLE_TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';
export const GOOGLE_TASKS_OPENID_SCOPES = 'openid email';
export const GOOGLE_TASKS_LIST_PREFIX = 'sYnX · ';
export const GOOGLE_TASKS_PULL_COOLDOWN_MS = 2 * 60 * 1000;
export const GOOGLE_TASKS_CRON_PULL_INTERVAL_MS = 10 * 60 * 1000;
export const GOOGLE_TASKS_DAILY_USER_QUOTA = 1_000;
export const GOOGLE_TASKS_MAX_RETRY_ATTEMPTS = 8;
export const GOOGLE_TASKS_RETRY_BASE_MS = 30 * 1000;
export const GOOGLE_TASKS_RETRY_MAX_MS = 60 * 60 * 1000;
export const GOOGLE_TASKS_SYNC_REASON = 'google_tasks_sync';
export const GOOGLE_TASKS_TOAST_UPDATED = 'Updated from Google Tasks';
export const GOOGLE_TASKS_MAX_IMPORT_LISTS = 50;

const SYNX_META_PREFIX = '⏰ ';
const SYNX_META_TAG = 'sYnX · ';
const PRIORITY_LABELS: Readonly<Record<string, string>> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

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
  reason?: 'disabled' | 'needs_reconnect' | 'not_connected' | 'not_configured' | 'throttled';
}

export const UpdateGoogleTasksSettingsSchema = v.object({
  syncEnabled: v.optional(v.boolean()),
  listSync: v.optional(
    v.object({
      listId: v.pipe(v.string(), v.trim(), v.minLength(1)),
      enabled: v.boolean(),
    }),
  ),
});

export type UpdateGoogleTasksSettingsInput = v.InferOutput<typeof UpdateGoogleTasksSettingsSchema>;

export const ImportGoogleTaskListsSchema = v.object({
  googleListIds: v.pipe(
    v.array(v.pipe(v.string(), v.trim(), v.minLength(1))),
    v.minLength(1, 'Select at least one list to import'),
    v.maxLength(
      GOOGLE_TASKS_MAX_IMPORT_LISTS,
      `At most ${GOOGLE_TASKS_MAX_IMPORT_LISTS} lists can be imported at once`,
    ),
  ),
});

export type ImportGoogleTaskListsInput = v.InferOutput<typeof ImportGoogleTaskListsSchema>;

export const SyncGoogleTasksRequestSchema = v.object({
  force: v.optional(v.boolean()),
});

export function formatGoogleListTitle(listName: string): string {
  const trimmed = listName.trim() || 'Untitled';
  return trimmed.startsWith(GOOGLE_TASKS_LIST_PREFIX)
    ? trimmed
    : `${GOOGLE_TASKS_LIST_PREFIX}${trimmed}`;
}

export function stripGoogleListPrefix(title: string): string {
  const trimmed = title.trim();
  if (trimmed.startsWith(GOOGLE_TASKS_LIST_PREFIX)) {
    return trimmed.slice(GOOGLE_TASKS_LIST_PREFIX.length).trim() || 'Untitled';
  }
  return trimmed || 'Untitled';
}

function pad2(n: number): string {
  return String(Math.floor(Math.abs(n))).padStart(2, '0');
}

function resolveZone(timeZone?: string | null): string {
  return timeZone && isValidTimeZone(timeZone) ? timeZone : 'UTC';
}

export interface ReminderDateInput {
  epochMs: number;
  timeZone?: string | null;
}

export function formatReminderDateInZone(input: ReminderDateInput): string {
  const w = toWallClock(input.epochMs, resolveZone(input.timeZone));
  return `${w.year}-${pad2(w.month)}-${pad2(w.day)}`;
}

export function formatDueRfc3339(dateStr: string): string {
  return `${dateStr}T00:00:00.000Z`;
}

export function parseGoogleDueDate(due?: string | null): string | null {
  if (!due || typeof due !== 'string') return null;
  const match = due.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

function parseIsoDateParts(dateStr: string): { year: number; month: number; day: number } | null {
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const validRange = month >= 1 && month <= 12 && day >= 1 && day <= 31;
  return validRange ? { year, month, day } : null;
}

function resolveBaseClock(input: { existingReminderAt: number | null | undefined; zone: string }): {
  hour: number;
  minute: number;
  second: number;
} {
  if (input.existingReminderAt != null && Number.isFinite(input.existingReminderAt)) {
    const existing = toWallClock(input.existingReminderAt, input.zone);
    return { hour: existing.hour, minute: existing.minute, second: existing.second };
  }
  return { hour: 9, minute: 0, second: 0 };
}

export interface ApplyDueDateInput {
  newDateStr: string | null;
  existingReminderAt: number | null | undefined;
  timeZone?: string | null;
}

/**
 * Applies a date-only Google Tasks `due` string (`YYYY-MM-DD`) onto a sYnX
 * `reminderAt` epoch ms while preserving the existing local clock time in the
 * user's home time zone. Defaults to 9:00 AM local when no reminder existed.
 */
export function applyGoogleDueDateToReminder(input: ApplyDueDateInput): number | null {
  if (!input.newDateStr) return null;
  const dateParts = parseIsoDateParts(input.newDateStr);
  if (!dateParts) return input.existingReminderAt ?? null;
  const zone = resolveZone(input.timeZone);
  const clock = resolveBaseClock({ existingReminderAt: input.existingReminderAt, zone });
  return fromWallClock({ ...dateParts, ...clock, millisecond: 0 }, zone);
}

function formatClockTime(input: ReminderDateInput): string {
  const zone = resolveZone(input.timeZone);
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(input.epochMs));
  } catch {
    const w = toWallClock(input.epochMs, zone);
    const suffix = w.hour >= 12 ? 'PM' : 'AM';
    const hour12 = w.hour % 12 || 12;
    return `${hour12}:${pad2(w.minute)} ${suffix}`;
  }
}

function formatPriorityMeta(priority?: string | null): string | null {
  if (!priority) return null;
  return PRIORITY_LABELS[priority.toLowerCase()] ?? null;
}

function formatRecurrenceMeta(recurrence?: string | null): string | null {
  if (!recurrence || recurrence === 'none') return null;
  const label = formatRecurrenceLabel(recurrence);
  return label && label.toLowerCase() !== 'none' ? label : null;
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
  const hasReminder = todo.reminderAt != null && Number.isFinite(todo.reminderAt);
  const hasDuration =
    todo.durationMinutes != null &&
    Number.isFinite(todo.durationMinutes) &&
    todo.durationMinutes > 0;
  const parts = [
    hasReminder ? formatClockTime({ epochMs: todo.reminderAt!, timeZone: todo.timeZone }) : null,
    hasDuration ? `${Math.round(todo.durationMinutes!)}m` : null,
    formatPriorityMeta(todo.priority),
    formatRecurrenceMeta(todo.recurrence),
  ].filter((part): part is string => Boolean(part));

  return parts.length > 0 ? `${SYNX_META_PREFIX}${parts.join(' · ')}` : '';
}

function isSynxMetadataLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith(SYNX_META_PREFIX) || trimmed.startsWith(SYNX_META_TAG);
}

export interface MergeNotesInput {
  existingNotes: string | null | undefined;
  metaLine: string;
}

/**
 * Merges the sYnX metadata line into Google Tasks `notes` without erasing any
 * custom notes the user wrote inside Google Tasks.
 */
export function mergeGoogleTaskNotes(input: MergeNotesInput): string {
  const userNotes = extractGoogleTaskUserNotes(input.existingNotes);
  const parts = [input.metaLine.trim(), userNotes].filter(Boolean);
  return parts.join('\n');
}

export function extractGoogleTaskUserNotes(existingNotes: string | null | undefined): string {
  if (!existingNotes) return '';
  return existingNotes
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => !isSynxMetadataLine(line))
    .join('\n')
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

interface FieldDecision<T> {
  value: T;
  applyRemote: boolean;
  pushLocal: boolean;
}

function resolveScalarField<T>(input: {
  localVal: T;
  remoteVal: T;
  baseVal: T;
  localWinsTie: boolean;
}): FieldDecision<T> {
  const { localVal, remoteVal, baseVal, localWinsTie } = input;
  if (localVal === remoteVal) {
    return { value: localVal, applyRemote: false, pushLocal: false };
  }
  const localChanged = localVal !== baseVal;
  const remoteChanged = remoteVal !== baseVal;
  const takeRemote =
    (remoteChanged && !localChanged) || (localChanged === remoteChanged && !localWinsTie);
  return {
    value: takeRemote ? remoteVal : localVal,
    applyRemote: takeRemote,
    pushLocal: !takeRemote,
  };
}

function resolveCompletionField(input: {
  localDone: boolean;
  remoteDone: boolean;
  baseDone: boolean;
}): { value: boolean; applyRemote: boolean; pushLocal: boolean; googleCheckedOff: boolean } {
  const { localDone, remoteDone, baseDone } = input;
  if (localDone === remoteDone) {
    return { value: localDone, applyRemote: false, pushLocal: false, googleCheckedOff: false };
  }
  const localChanged = localDone !== baseDone;
  const remoteChanged = remoteDone !== baseDone;
  if (localChanged && !remoteChanged) {
    return { value: localDone, applyRemote: false, pushLocal: true, googleCheckedOff: false };
  }
  if (remoteChanged && !localChanged) {
    return { value: remoteDone, applyRemote: true, pushLocal: false, googleCheckedOff: remoteDone };
  }
  // Both diverged on completion: check-off wins.
  return {
    value: true,
    applyRemote: !localDone,
    pushLocal: !remoteDone,
    googleCheckedOff: !localDone && remoteDone,
  };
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
  const localWinsTie = local.updatedAt >= remote.updatedAt;

  const text = resolveScalarField({
    localVal: local.text,
    remoteVal: remote.text,
    baseVal: base.text ?? '',
    localWinsTie,
  });
  const due = resolveScalarField({
    localVal: local.dueDate ?? null,
    remoteVal: remote.dueDate ?? null,
    baseVal: base.dueDate ?? null,
    localWinsTie,
  });
  const parent = resolveScalarField({
    localVal: local.parentId ?? null,
    remoteVal: remote.parentId ?? null,
    baseVal: base.parentId ?? null,
    localWinsTie,
  });
  const done = resolveCompletionField({
    localDone: local.completed,
    remoteDone: remote.completed,
    baseDone: Boolean(base.completed),
  });

  const applyToSynx: ConflictResolutionResult['applyToSynx'] = {
    ...(text.applyRemote ? { text: text.value } : {}),
    ...(due.applyRemote ? { dueDate: due.value } : {}),
    ...(parent.applyRemote ? { parentId: parent.value } : {}),
    ...(done.applyRemote ? { completed: done.value } : {}),
  };

  return {
    resolved: {
      text: text.value,
      dueDate: due.value,
      completed: done.value,
      parentId: parent.value,
    },
    applyToSynx,
    pushToGoogle: text.pushLocal || due.pushLocal || parent.pushLocal || done.pushLocal,
    googleCheckedOff: done.googleCheckedOff,
  };
}

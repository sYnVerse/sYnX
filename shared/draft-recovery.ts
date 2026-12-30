import type { PriorityLevel, TodoBaseFields, TodoItem, UpdateTodoInput } from './index';
import { normalizeRecurrence, type RecurrencePattern } from './recurrence';

import {
  EDITABLE_TODO_FIELDS,
  isRecoveredDraftExpired,
  RECOVERED_DRAFT_TTL_MS,
  type EditableTodoField,
} from './draft-recovery-codec';

export {
  EDITABLE_TODO_FIELDS,
  isEditableTodoField,
  isRecoveredDraftExpired,
  parseRecoveredTaskDraft,
  parseRecoveredTaskDraftMap,
  RECOVERED_DRAFT_TTL_DAYS,
  RECOVERED_DRAFT_TTL_MS,
  serializeRecoveredTaskDraft,
  serializeRecoveredTaskDraftMap,
  type EditableTodoField,
} from './draft-recovery-codec';

export const CHANGED_ON_ANOTHER_DEVICE_TOAST = 'Changed on another device';
export const SAVE_FAILED_TOAST = "Couldn't save your changes";
export const TASK_DELETED_TOAST = 'This task was deleted';
export const REOPEN_ACTION_LABEL = 'Reopen';
export const DISMISS_ACTION_LABEL = 'Dismiss';
export const KEEP_MINE_LABEL = 'Keep mine';
export const USE_LATEST_LABEL = 'Use latest';
export const SIGN_OUT_CONFIRM_LABEL = 'Sign out';
export const SIGN_OUT_CANCEL_LABEL = 'Cancel';
export const SIGN_OUT_UNSAVED_TITLE = 'Unsaved edits';
export const UNSAVED_EDIT_BADGE_LABEL = 'Unsaved edit';

export function formatSignOutDraftWarning(count: number): string {
  const safeCount = Math.max(1, Math.floor(count));
  return safeCount === 1
    ? 'You have 1 unsaved edit. Signing out will discard it.'
    : `You have ${safeCount} unsaved edits. Signing out will discard them.`;
}

export const RECOVERED_DRAFT_STORAGE_PREFIX = 'synx_edit_task_recovered_draft:';
export const RECOVERED_DRAFT_SCOPES_KEY = 'synx_edit_task_recovered_draft_scopes';
export const RECOVERED_DRAFT_GUEST_SCOPE = 'guest';

export const SUBTASK_EDITABLE_TODO_FIELDS = ['text', 'priority', 'durationMinutes'] as const;

export type ConflictResolutionChoice = 'mine' | 'latest';

export interface TaskDraftValues {
  text?: string;
  priority?: PriorityLevel;
  reminderAt?: number | null;
  recurrence?: RecurrencePattern;
  durationMinutes?: number | null;
  updateRecurrenceAnchor?: boolean;
}

export interface RecoveredTaskDraft {
  version: 1;
  kind: 'modal' | 'subtaskModal' | 'inlineText';
  todoId: string;
  listId: string;
  userId?: string;
  isGuest?: boolean;
  isSubtask?: boolean;
  dirtyFields: EditableTodoField[];
  draftValues: TaskDraftValues;
  baseFields: TodoBaseFields;
  isConflict: boolean;
  conflictingFields: EditableTodoField[];
  serverTodo?: TodoItem;
  savedAt: number;
}

const FIELD_DISPLAY_LABELS: Record<EditableTodoField, string> = {
  text: 'Description',
  priority: 'Priority',
  reminderAt: 'Reminder',
  recurrence: 'Repeat',
  durationMinutes: 'Duration',
};

export function getFieldDisplayLabel(field: EditableTodoField): string {
  return FIELD_DISPLAY_LABELS[field];
}

export function getRecoveredDraftScope(options: { isGuest?: boolean; userId?: string }): string {
  if (options.isGuest) return RECOVERED_DRAFT_GUEST_SCOPE;
  const trimmed = options.userId?.trim();
  return trimmed ? trimmed : RECOVERED_DRAFT_GUEST_SCOPE;
}

export function getRecoveredDraftStorageKey(scope: string): string {
  return `${RECOVERED_DRAFT_STORAGE_PREFIX}${scope}`;
}

export function isRecoveredDraftStorageKey(key: string): boolean {
  return key.startsWith(RECOVERED_DRAFT_STORAGE_PREFIX);
}

export function isGuestRecoveredDraftStorageKey(key: string): boolean {
  return key === getRecoveredDraftStorageKey(RECOVERED_DRAFT_GUEST_SCOPE);
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

interface DiffAccumulator {
  changes: UpdateTodoInput;
  baseFields: TodoBaseFields;
}

type FieldDiffer = (
  current: TaskDraftValues,
  base: TaskDraftValues,
  acc: DiffAccumulator,
) => boolean;

const FIELD_DIFFERS: Record<EditableTodoField, FieldDiffer> = {
  text(current, base, acc) {
    if (current.text === undefined) return false;
    const next = current.text.trim();
    const baseVal = base.text ?? '';
    if (next === baseVal.trim()) return false;
    acc.changes.text = next;
    acc.baseFields.text = baseVal;
    return true;
  },
  priority(current, base, acc) {
    if (current.priority === undefined) return false;
    const next: PriorityLevel = current.priority || 'none';
    const baseVal: PriorityLevel = base.priority || 'none';
    if (next === baseVal) return false;
    acc.changes.priority = next;
    acc.baseFields.priority = baseVal;
    return true;
  },
  reminderAt(current, base, acc) {
    if (!hasOwn(current, 'reminderAt') || current.reminderAt === undefined) return false;
    const next = current.reminderAt ?? null;
    const baseVal = base.reminderAt ?? null;
    if (next === baseVal) return false;
    acc.changes.reminderAt = next;
    acc.baseFields.reminderAt = baseVal;
    return true;
  },
  recurrence(current, base, acc) {
    if (current.recurrence === undefined) return false;
    const next = normalizeRecurrence(current.recurrence || 'none') ?? 'none';
    const baseVal = normalizeRecurrence(base.recurrence || 'none') ?? 'none';
    if (next === baseVal) return false;
    acc.changes.recurrence = next;
    acc.baseFields.recurrence = baseVal;
    return true;
  },
  durationMinutes(current, base, acc) {
    if (!hasOwn(current, 'durationMinutes') || current.durationMinutes === undefined) return false;
    const next = current.durationMinutes ?? null;
    const baseVal = base.durationMinutes ?? null;
    if (next === baseVal) return false;
    acc.changes.durationMinutes = next;
    acc.baseFields.durationMinutes = baseVal;
    return true;
  },
};

/**
 * Computes only the fields that changed relative to `base`, along with the
 * `baseFields` snapshot for those changed fields.
 */
export function computeDirtyTodoFields(
  current: TaskDraftValues,
  base: TaskDraftValues,
  allowedFields: readonly EditableTodoField[] = EDITABLE_TODO_FIELDS,
): {
  dirtyFields: EditableTodoField[];
  changes: UpdateTodoInput;
  baseFields: TodoBaseFields;
} {
  const dirtyFields: EditableTodoField[] = [];
  const changes: UpdateTodoInput = {};
  const baseFields: TodoBaseFields = {};
  const acc: DiffAccumulator = { changes, baseFields };

  for (const field of allowedFields) {
    if (FIELD_DIFFERS[field](current, base, acc)) {
      dirtyFields.push(field);
    }
  }
  return { dirtyFields, changes, baseFields };
}

function copyDefinedProp<K extends EditableTodoField, T extends Record<K, unknown>>(
  target: Partial<T>,
  source: Partial<T>,
  key: K,
): void {
  const value = source[key];
  if (value !== undefined) target[key] = value;
}

function copyDraftFieldValue(
  target: TaskDraftValues,
  source: TaskDraftValues,
  field: EditableTodoField,
  normalizeRecurrenceValue = false,
): void {
  if (field === 'recurrence' && source.recurrence !== undefined && normalizeRecurrenceValue) {
    target.recurrence = normalizeRecurrence(source.recurrence || 'none') ?? 'none';
    return;
  }
  copyDefinedProp(target, source, field);
}

function copyBaseFieldToBase(
  target: TodoBaseFields,
  source: TodoBaseFields,
  field: EditableTodoField,
): void {
  copyDefinedProp(target, source, field);
}

function copyBaseFieldToDraft(
  target: TaskDraftValues,
  source: TodoBaseFields,
  field: EditableTodoField,
): void {
  const value = source[field];
  if (value === undefined) return;
  if (field === 'text' && source.text !== null) {
    target.text = source.text;
  } else if (field === 'priority' && source.priority !== null) {
    target.priority = source.priority;
  } else if (field === 'reminderAt') {
    target.reminderAt = source.reminderAt;
  } else if (field === 'recurrence' && source.recurrence !== null) {
    target.recurrence = normalizeRecurrence(source.recurrence || 'none') ?? 'none';
  } else if (field === 'durationMinutes') {
    target.durationMinutes = source.durationMinutes;
  }
}

/**
 * Overlays saved draft field values onto the latest server task so untouched
 * fields keep any updates from other devices.
 */
export function applyRecoveredDraftToValues(
  serverValues: TaskDraftValues,
  draft: Pick<RecoveredTaskDraft, 'dirtyFields' | 'draftValues'>,
): TaskDraftValues {
  const next: TaskDraftValues = { ...serverValues };
  for (const field of draft.dirtyFields) {
    copyDraftFieldValue(next, draft.draftValues, field, true);
  }
  return next;
}

/**
 * Computes the `baseFields` snapshot to compare against and submit on modal Save.
 */
export function resolveModalSaveBaseValues<T extends TaskDraftValues>(
  serverBase: T,
  draft: RecoveredTaskDraft | null | undefined,
  resolvedConflictFields?: readonly EditableTodoField[],
): T {
  if (!draft) return serverBase;
  const resolvedSet = resolvedConflictFields ? new Set(resolvedConflictFields) : null;
  const next = { ...serverBase };
  for (const field of draft.dirtyFields) {
    if (draft.isConflict && resolvedSet?.has(field)) continue;
    copyBaseFieldToDraft(next, draft.baseFields, field);
  }
  return next;
}

export function areAllConflictsResolved(
  conflictingFields: readonly EditableTodoField[],
  choices: Partial<Record<EditableTodoField, ConflictResolutionChoice>>,
): boolean {
  if (conflictingFields.length === 0) return true;
  return conflictingFields.every(
    (field) => choices[field] === 'mine' || choices[field] === 'latest',
  );
}

export function getRecoveryToastMessage(draft: Pick<RecoveredTaskDraft, 'isConflict'>): string {
  return draft.isConflict ? CHANGED_ON_ANOTHER_DEVICE_TOAST : SAVE_FAILED_TOAST;
}

export function filterRecoveredDraftFields(
  draft: RecoveredTaskDraft,
  allowedFields: readonly EditableTodoField[],
): RecoveredTaskDraft | null {
  const allowedSet = new Set<EditableTodoField>(allowedFields);
  const keptDirty = draft.dirtyFields.filter((f) => allowedSet.has(f));
  if (keptDirty.length === 0) return null;

  const draftValues: TaskDraftValues = {};
  const baseFields: TodoBaseFields = {};
  for (const field of keptDirty) {
    copyDraftFieldValue(draftValues, draft.draftValues, field);
    copyBaseFieldToBase(baseFields, draft.baseFields, field);
  }
  if (
    keptDirty.includes('reminderAt') &&
    typeof draft.draftValues.updateRecurrenceAnchor === 'boolean'
  ) {
    draftValues.updateRecurrenceAnchor = draft.draftValues.updateRecurrenceAnchor;
  }
  const conflictingFields = draft.isConflict
    ? draft.conflictingFields.filter((f) => allowedSet.has(f))
    : [];
  const stillConflicting = draft.isConflict && conflictingFields.length > 0;

  return {
    ...draft,
    dirtyFields: keptDirty,
    draftValues,
    baseFields,
    isConflict: stillConflicting,
    conflictingFields,
    serverTodo: stillConflicting ? draft.serverTodo : undefined,
  };
}

function pickNewerServerTodo(older?: TodoItem, newer?: TodoItem): TodoItem | undefined {
  if (newer && older) {
    return (newer.version ?? 1) >= (older.version ?? 1) ? newer : older;
  }
  return newer ?? older;
}

/**
 * Merges an older failed draft with a newer draft for the same task so
 * non-overlapping fields from the older save are preserved alongside the newer
 * save's fields.
 */
export function mergeRecoveredTaskDrafts(
  olderDraft: RecoveredTaskDraft,
  newerDraft: RecoveredTaskDraft,
): RecoveredTaskDraft {
  const newerSet = new Set<EditableTodoField>(newerDraft.dirtyFields);
  const olderConflictSet = new Set<EditableTodoField>(
    olderDraft.isConflict ? olderDraft.conflictingFields : [],
  );
  const mergedDirty = [
    ...newerDraft.dirtyFields,
    ...olderDraft.dirtyFields.filter((f) => !newerSet.has(f)),
  ];

  const draftValues: TaskDraftValues = {};
  const baseFields: TodoBaseFields = {};
  for (const field of mergedDirty) {
    const valueSource = newerSet.has(field) ? newerDraft : olderDraft;
    copyDraftFieldValue(draftValues, valueSource.draftValues, field);
    const keepOlderConflictBase =
      olderDraft.isConflict && !newerDraft.isConflict && olderConflictSet.has(field);
    const baseSource = keepOlderConflictBase ? olderDraft : valueSource;
    copyBaseFieldToBase(baseFields, baseSource.baseFields, field);
  }
  if (mergedDirty.includes('reminderAt')) {
    const reminderSource = newerSet.has('reminderAt') ? newerDraft : olderDraft;
    if (typeof reminderSource.draftValues.updateRecurrenceAnchor === 'boolean') {
      draftValues.updateRecurrenceAnchor = reminderSource.draftValues.updateRecurrenceAnchor;
    }
  }

  const olderConflicts = olderDraft.isConflict ? olderDraft.conflictingFields : [];
  const newerConflicts = newerDraft.isConflict ? newerDraft.conflictingFields : [];
  const conflictingFields = Array.from(new Set([...newerConflicts, ...olderConflicts]));
  const isConflict = olderDraft.isConflict || newerDraft.isConflict || conflictingFields.length > 0;

  return {
    ...newerDraft,
    dirtyFields: mergedDirty,
    draftValues,
    baseFields,
    isConflict,
    conflictingFields,
    serverTodo: isConflict
      ? pickNewerServerTodo(olderDraft.serverTodo, newerDraft.serverTodo)
      : undefined,
    savedAt: Math.max(olderDraft.savedAt, newerDraft.savedAt),
  };
}

export function isVersionConflictPayload(data: unknown): data is {
  code: 'version_conflict';
  todo: TodoItem;
  conflictingFields?: string[];
  error?: string;
} {
  if (!isObjectRecord(data)) return false;
  return data.code === 'version_conflict' && isObjectRecord(data.todo);
}

export function isNotFoundErrorPayload(status: number | undefined, data: unknown): boolean {
  if (status === 404) return true;
  if (!isObjectRecord(data)) return false;
  return data.status === 404 || data.code === 'not_found' || data.code === 'NOT_FOUND';
}

export function countRecoveredDraftsByList(
  drafts: Record<string, RecoveredTaskDraft>,
  now: number = Date.now(),
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const draft of Object.values(drafts)) {
    if (!draft?.listId || isRecoveredDraftExpired(draft, now, RECOVERED_DRAFT_TTL_MS)) continue;
    counts[draft.listId] = (counts[draft.listId] ?? 0) + 1;
  }
  return counts;
}

export function hasNonExpiredRecoveredDraftForTodo(
  drafts: Record<string, RecoveredTaskDraft>,
  todoId: string,
  now: number = Date.now(),
): boolean {
  const draft = drafts[todoId];
  return draft != null && !isRecoveredDraftExpired(draft, now, RECOVERED_DRAFT_TTL_MS);
}

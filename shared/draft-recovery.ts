import type {
  PriorityLevel,
  TodoBaseFields,
  TodoItem,
  UpdateTodoInput,
} from "./index";
import { normalizeRecurrence, type RecurrencePattern } from "./recurrence";

export {
  parseRecoveredTaskDraft,
  parseRecoveredTaskDraftMap,
  serializeRecoveredTaskDraft,
  serializeRecoveredTaskDraftMap,
} from "./draft-recovery-codec";

export const CHANGED_ON_ANOTHER_DEVICE_TOAST = "Changed on another device";
export const SAVE_FAILED_TOAST = "Couldn't save your changes";
export const TASK_DELETED_TOAST = "This task was deleted";
export const REOPEN_ACTION_LABEL = "Reopen";
export const DISMISS_ACTION_LABEL = "Dismiss";
export const KEEP_MINE_LABEL = "Keep mine";
export const USE_LATEST_LABEL = "Use latest";
export const SIGN_OUT_CONFIRM_LABEL = "Sign out";
export const SIGN_OUT_CANCEL_LABEL = "Cancel";
export const SIGN_OUT_UNSAVED_TITLE = "Unsaved edits";
export const UNSAVED_EDIT_BADGE_LABEL = "Unsaved edit";

export function formatSignOutDraftWarning(count: number): string {
  const safeCount = Math.max(1, Math.floor(count));
  return safeCount === 1
    ? "You have 1 unsaved edit. Signing out will discard it."
    : `You have ${safeCount} unsaved edits. Signing out will discard them.`;
}

export const RECOVERED_DRAFT_STORAGE_PREFIX = "synx_edit_task_recovered_draft:";
export const RECOVERED_DRAFT_SCOPES_KEY = "synx_edit_task_recovered_draft_scopes";
export const RECOVERED_DRAFT_GUEST_SCOPE = "guest";
export const RECOVERED_DRAFT_TTL_DAYS = 7;
export const RECOVERED_DRAFT_TTL_MS = RECOVERED_DRAFT_TTL_DAYS * 24 * 60 * 60 * 1000;

export const EDITABLE_TODO_FIELDS = [
  "text",
  "priority",
  "reminderAt",
  "recurrence",
  "durationMinutes",
] as const;

export const SUBTASK_EDITABLE_TODO_FIELDS = ["text", "priority", "durationMinutes"] as const;

export type EditableTodoField = (typeof EDITABLE_TODO_FIELDS)[number];
export type ConflictResolutionChoice = "mine" | "latest";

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
  kind: "modal" | "subtaskModal" | "inlineText";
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

const EDITABLE_FIELD_SET = new Set<string>(EDITABLE_TODO_FIELDS);

const FIELD_DISPLAY_LABELS: Record<EditableTodoField, string> = {
  text: "Description",
  priority: "Priority",
  reminderAt: "Reminder",
  recurrence: "Repeat",
  durationMinutes: "Duration",
};

export function getFieldDisplayLabel(field: EditableTodoField): string {
  return FIELD_DISPLAY_LABELS[field];
}

export function isEditableTodoField(value: unknown): value is EditableTodoField {
  return typeof value === "string" && EDITABLE_FIELD_SET.has(value);
}

export function getRecoveredDraftScope(options: {
  isGuest?: boolean;
  userId?: string;
}): string {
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

export function isRecoveredDraftExpired(
  draft: Pick<RecoveredTaskDraft, "savedAt">,
  now: number = Date.now(),
  ttlMs: number = RECOVERED_DRAFT_TTL_MS
): boolean {
  if (typeof draft.savedAt !== "number" || !Number.isFinite(draft.savedAt)) {
    return true;
  }
  return now - draft.savedAt > ttlMs;
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

interface FieldDiff {
  next: unknown;
  base: unknown;
}

function computeFieldDiff(
  field: EditableTodoField,
  current: TaskDraftValues,
  base: TaskDraftValues
): FieldDiff | null {
  switch (field) {
    case "text": {
      if (current.text === undefined) return null;
      const next = current.text.trim();
      return next !== (base.text ?? "").trim() ? { next, base: base.text ?? "" } : null;
    }
    case "priority": {
      if (current.priority === undefined) return null;
      const next: PriorityLevel = current.priority || "none";
      const baseVal: PriorityLevel = base.priority || "none";
      return next !== baseVal ? { next, base: baseVal } : null;
    }
    case "reminderAt": {
      if (!hasOwn(current, "reminderAt") || current.reminderAt === undefined) return null;
      const next = current.reminderAt ?? null;
      const baseVal = base.reminderAt ?? null;
      return next !== baseVal ? { next, base: baseVal } : null;
    }
    case "recurrence": {
      if (current.recurrence === undefined) return null;
      const next = normalizeRecurrence(current.recurrence || "none") ?? "none";
      const baseVal = normalizeRecurrence(base.recurrence || "none") ?? "none";
      return next !== baseVal ? { next, base: baseVal } : null;
    }
    case "durationMinutes": {
      if (!hasOwn(current, "durationMinutes") || current.durationMinutes === undefined) return null;
      const next = current.durationMinutes ?? null;
      const baseVal = base.durationMinutes ?? null;
      return next !== baseVal ? { next, base: baseVal } : null;
    }
  }
}

/**
 * Computes only the fields that changed relative to `base`, along with the
 * `baseFields` snapshot for those changed fields.
 */
export function computeDirtyTodoFields(
  current: TaskDraftValues,
  base: TaskDraftValues,
  allowedFields: readonly EditableTodoField[] = EDITABLE_TODO_FIELDS
): {
  dirtyFields: EditableTodoField[];
  changes: UpdateTodoInput;
  baseFields: TodoBaseFields;
} {
  const dirtyFields: EditableTodoField[] = [];
  const changes: UpdateTodoInput = {};
  const baseFields: TodoBaseFields = {};

  for (const field of allowedFields) {
    const diff = computeFieldDiff(field, current, base);
    if (!diff) continue;
    dirtyFields.push(field);
    (changes as Record<string, unknown>)[field] = diff.next;
    (baseFields as Record<string, unknown>)[field] = diff.base;
  }
  return { dirtyFields, changes, baseFields };
}

function copyTodoFieldValue(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  field: EditableTodoField,
  options?: { normalizeRecurrenceValue?: boolean; skipNullTextPriorityRecurrence?: boolean }
): void {
  const value = source[field];
  if (value === undefined) return;
  if (
    options?.skipNullTextPriorityRecurrence &&
    value === null &&
    (field === "text" || field === "priority" || field === "recurrence")
  ) {
    return;
  }
  target[field] =
    field === "recurrence" && options?.normalizeRecurrenceValue
      ? (normalizeRecurrence((value as RecurrencePattern) || "none") ?? "none")
      : value;
}

/**
 * Overlays saved draft field values onto the latest server task so untouched
 * fields keep any updates from other devices.
 */
export function applyRecoveredDraftToValues(
  serverValues: TaskDraftValues,
  draft: Pick<RecoveredTaskDraft, "dirtyFields" | "draftValues">
): TaskDraftValues {
  const next: TaskDraftValues = { ...serverValues };
  for (const field of draft.dirtyFields) {
    copyTodoFieldValue(
      next as Record<string, unknown>,
      draft.draftValues as Record<string, unknown>,
      field,
      { normalizeRecurrenceValue: true }
    );
  }
  return next;
}

/**
 * Computes the `baseFields` snapshot to compare against and submit on modal Save.
 */
export function resolveModalSaveBaseValues<T extends TaskDraftValues>(
  serverBase: T,
  draft: RecoveredTaskDraft | null | undefined,
  resolvedConflictFields?: readonly EditableTodoField[]
): T {
  if (!draft) return serverBase;
  const resolvedSet = resolvedConflictFields ? new Set(resolvedConflictFields) : null;
  const next = { ...serverBase };
  for (const field of draft.dirtyFields) {
    if (draft.isConflict && resolvedSet?.has(field)) continue;
    copyTodoFieldValue(
      next as Record<string, unknown>,
      draft.baseFields as Record<string, unknown>,
      field,
      { normalizeRecurrenceValue: true, skipNullTextPriorityRecurrence: true }
    );
  }
  return next;
}

export function areAllConflictsResolved(
  conflictingFields: readonly EditableTodoField[],
  choices: Partial<Record<EditableTodoField, ConflictResolutionChoice>>
): boolean {
  if (conflictingFields.length === 0) return true;
  return conflictingFields.every(
    (field) => choices[field] === "mine" || choices[field] === "latest"
  );
}

export function getRecoveryToastMessage(
  draft: Pick<RecoveredTaskDraft, "isConflict">
): string {
  return draft.isConflict ? CHANGED_ON_ANOTHER_DEVICE_TOAST : SAVE_FAILED_TOAST;
}

export function filterRecoveredDraftFields(
  draft: RecoveredTaskDraft,
  allowedFields: readonly EditableTodoField[]
): RecoveredTaskDraft | null {
  const allowedSet = new Set<EditableTodoField>(allowedFields);
  const keptDirty = draft.dirtyFields.filter((f) => allowedSet.has(f));
  if (keptDirty.length === 0) return null;

  const draftValues: TaskDraftValues = {};
  const baseFields: TodoBaseFields = {};
  for (const field of keptDirty) {
    copyTodoFieldValue(
      draftValues as Record<string, unknown>,
      draft.draftValues as Record<string, unknown>,
      field
    );
    copyTodoFieldValue(
      baseFields as Record<string, unknown>,
      draft.baseFields as Record<string, unknown>,
      field
    );
  }
  if (keptDirty.includes("reminderAt") && typeof draft.draftValues.updateRecurrenceAnchor === "boolean") {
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

function pickNewerServerTodo(
  older?: TodoItem,
  newer?: TodoItem
): TodoItem | undefined {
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
  newerDraft: RecoveredTaskDraft
): RecoveredTaskDraft {
  const newerSet = new Set<EditableTodoField>(newerDraft.dirtyFields);
  const olderConflictSet = new Set<EditableTodoField>(
    olderDraft.isConflict ? olderDraft.conflictingFields : []
  );
  const mergedDirty = [
    ...newerDraft.dirtyFields,
    ...olderDraft.dirtyFields.filter((f) => !newerSet.has(f)),
  ];

  const draftValues: TaskDraftValues = {};
  const baseFields: TodoBaseFields = {};
  for (const field of mergedDirty) {
    const valueSource = newerSet.has(field) ? newerDraft : olderDraft;
    copyTodoFieldValue(
      draftValues as Record<string, unknown>,
      valueSource.draftValues as Record<string, unknown>,
      field
    );
    const keepOlderConflictBase =
      olderDraft.isConflict && !newerDraft.isConflict && olderConflictSet.has(field);
    const baseSource = keepOlderConflictBase ? olderDraft : valueSource;
    copyTodoFieldValue(
      baseFields as Record<string, unknown>,
      baseSource.baseFields as Record<string, unknown>,
      field
    );
  }
  if (mergedDirty.includes("reminderAt")) {
    const reminderSource = newerSet.has("reminderAt") ? newerDraft : olderDraft;
    if (typeof reminderSource.draftValues.updateRecurrenceAnchor === "boolean") {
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
    serverTodo: isConflict ? pickNewerServerTodo(olderDraft.serverTodo, newerDraft.serverTodo) : undefined,
    savedAt: Math.max(olderDraft.savedAt, newerDraft.savedAt),
  };
}

export function isVersionConflictPayload(data: unknown): data is {
  code: "version_conflict";
  todo: TodoItem;
  conflictingFields?: string[];
  error?: string;
} {
  if (!data || typeof data !== "object") return false;
  const obj = data as Record<string, unknown>;
  return obj.code === "version_conflict" && Boolean(obj.todo && typeof obj.todo === "object");
}

export function isNotFoundErrorPayload(status: number | undefined, data: unknown): boolean {
  if (status === 404) return true;
  if (!data || typeof data !== "object") return false;
  const obj = data as Record<string, unknown>;
  return obj.status === 404 || obj.code === "not_found" || obj.code === "NOT_FOUND";
}

export function countRecoveredDraftsByList(
  drafts: Record<string, RecoveredTaskDraft>,
  now: number = Date.now()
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
  now: number = Date.now()
): boolean {
  const draft = drafts[todoId];
  return Boolean(draft && !isRecoveredDraftExpired(draft, now, RECOVERED_DRAFT_TTL_MS));
}

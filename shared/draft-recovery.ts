import type {
  PriorityLevel,
  TodoBaseFields,
  TodoItem,
  UpdateTodoInput,
} from "./index";
import { normalizeRecurrence, type RecurrencePattern } from "./recurrence";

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
    if (field === "text") {
      if (current.text === undefined) continue;
      const nextText = current.text.trim();
      const baseText = (base.text ?? "").trim();
      if (nextText !== baseText) {
        dirtyFields.push("text");
        changes.text = nextText;
        baseFields.text = base.text ?? "";
      }
    } else if (field === "priority") {
      if (current.priority === undefined) continue;
      const nextPriority: PriorityLevel = current.priority || "none";
      const basePriority: PriorityLevel = base.priority || "none";
      if (nextPriority !== basePriority) {
        dirtyFields.push("priority");
        changes.priority = nextPriority;
        baseFields.priority = basePriority;
      }
    } else if (field === "reminderAt") {
      if (!Object.prototype.hasOwnProperty.call(current, "reminderAt") || current.reminderAt === undefined) {
        continue;
      }
      const nextReminder = current.reminderAt ?? null;
      const baseReminder = base.reminderAt ?? null;
      if (nextReminder !== baseReminder) {
        dirtyFields.push("reminderAt");
        changes.reminderAt = nextReminder;
        baseFields.reminderAt = baseReminder;
      }
    } else if (field === "recurrence") {
      if (current.recurrence === undefined) continue;
      const nextRecurrence = normalizeRecurrence(current.recurrence || "none") ?? "none";
      const baseRecurrence = normalizeRecurrence(base.recurrence || "none") ?? "none";
      if (nextRecurrence !== baseRecurrence) {
        dirtyFields.push("recurrence");
        changes.recurrence = nextRecurrence;
        baseFields.recurrence = baseRecurrence;
      }
    } else if (field === "durationMinutes") {
      if (
        !Object.prototype.hasOwnProperty.call(current, "durationMinutes") ||
        current.durationMinutes === undefined
      ) {
        continue;
      }
      const nextDuration = current.durationMinutes ?? null;
      const baseDuration = base.durationMinutes ?? null;
      if (nextDuration !== baseDuration) {
        dirtyFields.push("durationMinutes");
        changes.durationMinutes = nextDuration;
        baseFields.durationMinutes = baseDuration;
      }
    }
  }

  return { dirtyFields, changes, baseFields };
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
    if (field === "text" && draft.draftValues.text !== undefined) {
      next.text = draft.draftValues.text;
    } else if (field === "priority" && draft.draftValues.priority !== undefined) {
      next.priority = draft.draftValues.priority;
    } else if (field === "reminderAt" && draft.draftValues.reminderAt !== undefined) {
      next.reminderAt = draft.draftValues.reminderAt;
    } else if (field === "recurrence" && draft.draftValues.recurrence !== undefined) {
      next.recurrence = normalizeRecurrence(draft.draftValues.recurrence || "none") ?? "none";
    } else if (
      field === "durationMinutes" &&
      draft.draftValues.durationMinutes !== undefined
    ) {
      next.durationMinutes = draft.draftValues.durationMinutes;
    }
  }
  return next;
}

/**
 * Computes the `baseFields` snapshot to compare against and submit on modal Save.
 * For reopened non-conflict drafts (or unresolved dirty fields), keeps the
 * original base stored when editing first began so concurrent remote changes
 * still trigger 409 conflict detection. Only fields already resolved via Keep
 * mine (or untouched fields) use `serverBase`.
 */
export function resolveModalSaveBaseValues<T extends TaskDraftValues>(
  serverBase: T,
  draft: RecoveredTaskDraft | null | undefined,
  resolvedConflictFields?: readonly EditableTodoField[]
): T {
  if (!draft) return serverBase;
  const resolvedSet = resolvedConflictFields
    ? new Set<EditableTodoField>(resolvedConflictFields)
    : null;
  const next = { ...serverBase };
  for (const field of draft.dirtyFields) {
    if (draft.isConflict && resolvedSet?.has(field)) {
      continue;
    }
    if (field === "text" && draft.baseFields.text != null) {
      next.text = draft.baseFields.text;
    } else if (field === "priority" && draft.baseFields.priority != null) {
      next.priority = draft.baseFields.priority;
    } else if (field === "recurrence" && draft.baseFields.recurrence != null) {
      next.recurrence = normalizeRecurrence(draft.baseFields.recurrence || "none") ?? "none";
    } else if (
      field === "reminderAt" &&
      draft.baseFields.reminderAt !== undefined
    ) {
      next.reminderAt = draft.baseFields.reminderAt;
    } else if (
      field === "durationMinutes" &&
      draft.baseFields.durationMinutes !== undefined
    ) {
      next.durationMinutes = draft.baseFields.durationMinutes;
    }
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

const DISALLOWED_MAP_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeParsedDraftObject(
  parsed: Partial<RecoveredTaskDraft> | null | undefined,
  now: number,
  ttlMs: number
): { draft: RecoveredTaskDraft | null; expired: boolean } {
  if (!isPlainRecord(parsed)) return { draft: null, expired: false };
  if (parsed.version !== 1) return { draft: null, expired: false };
  if (
    parsed.kind !== "modal" &&
    parsed.kind !== "subtaskModal" &&
    parsed.kind !== "inlineText"
  ) {
    return { draft: null, expired: false };
  }
  if (typeof parsed.todoId !== "string" || !parsed.todoId) return { draft: null, expired: false };
  if (typeof parsed.listId !== "string" || !parsed.listId) return { draft: null, expired: false };
  if (!Array.isArray(parsed.dirtyFields)) return { draft: null, expired: false };
  const dirtyFields = parsed.dirtyFields.filter(isEditableTodoField);
  if (dirtyFields.length === 0) return { draft: null, expired: false };
  if (!isPlainRecord(parsed.draftValues)) {
    return { draft: null, expired: false };
  }
  if (parsed.baseFields !== undefined && !isPlainRecord(parsed.baseFields)) {
    return { draft: null, expired: false };
  }
  if (typeof parsed.savedAt !== "number" || !Number.isFinite(parsed.savedAt)) {
    return { draft: null, expired: true };
  }
  const rawDraftValues = parsed.draftValues as TaskDraftValues;
  const draftValues: TaskDraftValues = { ...rawDraftValues };
  if (rawDraftValues.recurrence !== undefined) {
    draftValues.recurrence = normalizeRecurrence(rawDraftValues.recurrence || "none") ?? "none";
  }
  if (typeof rawDraftValues.updateRecurrenceAnchor === "boolean") {
    draftValues.updateRecurrenceAnchor = rawDraftValues.updateRecurrenceAnchor;
  } else {
    delete draftValues.updateRecurrenceAnchor;
  }
  const candidate: RecoveredTaskDraft = {
    version: 1,
    kind: parsed.kind,
    todoId: parsed.todoId,
    listId: parsed.listId,
    userId: typeof parsed.userId === "string" ? parsed.userId : undefined,
    isGuest: Boolean(parsed.isGuest),
    isSubtask: Boolean(parsed.isSubtask),
    dirtyFields,
    draftValues,
    baseFields: isPlainRecord(parsed.baseFields) ? (parsed.baseFields as TodoBaseFields) : {},
    isConflict: Boolean(parsed.isConflict),
    conflictingFields: Array.isArray(parsed.conflictingFields)
      ? parsed.conflictingFields.filter(isEditableTodoField)
      : [],
    serverTodo: isPlainRecord(parsed.serverTodo)
      ? (parsed.serverTodo as unknown as TodoItem)
      : undefined,
    savedAt: parsed.savedAt,
  };
  if (isRecoveredDraftExpired(candidate, now, ttlMs)) {
    return { draft: null, expired: true };
  }
  return { draft: candidate, expired: false };
}

export function parseRecoveredTaskDraft(
  raw: string | null | undefined,
  now: number = Date.now(),
  ttlMs: number = RECOVERED_DRAFT_TTL_MS
): RecoveredTaskDraft | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as Partial<RecoveredTaskDraft> | null;
    return normalizeParsedDraftObject(parsed, now, ttlMs).draft;
  } catch {
    return null;
  }
}

export function parseRecoveredTaskDraftMap(
  raw: string | null | undefined,
  now: number = Date.now(),
  ttlMs: number = RECOVERED_DRAFT_TTL_MS
): { drafts: Record<string, RecoveredTaskDraft>; pruned: boolean } {
  if (!raw || typeof raw !== "string") return { drafts: {}, pruned: false };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isPlainRecord(parsed)) {
      return { drafts: {}, pruned: true };
    }
    const obj = parsed;
    const rawMap =
      obj.version === 1 && isPlainRecord(obj.drafts)
        ? obj.drafts
        : obj;
    const drafts: Record<string, RecoveredTaskDraft> = {};
    let pruned = false;
    for (const [key, entry] of Object.entries(rawMap)) {
      if (DISALLOWED_MAP_KEYS.has(key)) {
        pruned = true;
        continue;
      }
      const { draft } = normalizeParsedDraftObject(
        entry as Partial<RecoveredTaskDraft> | null | undefined,
        now,
        ttlMs
      );
      if (!draft || draft.todoId !== key || DISALLOWED_MAP_KEYS.has(draft.todoId)) {
        pruned = true;
        continue;
      }
      Object.defineProperty(drafts, key, {
        value: draft,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    return { drafts, pruned };
  } catch {
    return { drafts: {}, pruned: true };
  }
}

export function serializeRecoveredTaskDraft(draft: RecoveredTaskDraft): string {
  return JSON.stringify(draft);
}

export function serializeRecoveredTaskDraftMap(
  drafts: Record<string, RecoveredTaskDraft>
): string | null {
  const entries = Object.keys(drafts);
  if (entries.length === 0) return null;
  return JSON.stringify({ version: 1, drafts });
}

function assignDraftFieldValue(
  target: TaskDraftValues,
  source: TaskDraftValues,
  field: EditableTodoField
): void {
  if (field === "text" && source.text !== undefined) {
    target.text = source.text;
  } else if (field === "priority" && source.priority !== undefined) {
    target.priority = source.priority;
  } else if (field === "recurrence" && source.recurrence !== undefined) {
    target.recurrence = source.recurrence;
  } else if (field === "reminderAt" && source.reminderAt !== undefined) {
    target.reminderAt = source.reminderAt;
  } else if (field === "durationMinutes" && source.durationMinutes !== undefined) {
    target.durationMinutes = source.durationMinutes;
  }
}

function assignBaseFieldValue(
  target: TodoBaseFields,
  source: TodoBaseFields,
  field: EditableTodoField
): void {
  if (field === "text" && source.text !== undefined) {
    target.text = source.text;
  } else if (field === "priority" && source.priority !== undefined) {
    target.priority = source.priority;
  } else if (field === "recurrence" && source.recurrence !== undefined) {
    target.recurrence = source.recurrence;
  } else if (field === "reminderAt" && source.reminderAt !== undefined) {
    target.reminderAt = source.reminderAt;
  } else if (field === "durationMinutes" && source.durationMinutes !== undefined) {
    target.durationMinutes = source.durationMinutes;
  }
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
    assignDraftFieldValue(draftValues, draft.draftValues, field);
    assignBaseFieldValue(baseFields, draft.baseFields, field);
  }
  if (
    keptDirty.includes("reminderAt") &&
    typeof draft.draftValues.updateRecurrenceAnchor === "boolean"
  ) {
    draftValues.updateRecurrenceAnchor = draft.draftValues.updateRecurrenceAnchor;
  }
  const conflictingFields = draft.isConflict
    ? draft.conflictingFields.filter((f) => allowedSet.has(f))
    : [];

  return {
    ...draft,
    dirtyFields: keptDirty,
    draftValues,
    baseFields,
    isConflict: draft.isConflict && conflictingFields.length > 0,
    conflictingFields,
    serverTodo:
      draft.isConflict && conflictingFields.length > 0
        ? draft.serverTodo
        : undefined,
  };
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
  const mergedDirty: EditableTodoField[] = [...newerDraft.dirtyFields];
  for (const field of olderDraft.dirtyFields) {
    if (!newerSet.has(field)) {
      mergedDirty.push(field);
    }
  }

  const draftValues: TaskDraftValues = {};
  const baseFields: TodoBaseFields = {};
  for (const field of mergedDirty) {
    const valueSource = newerSet.has(field) ? newerDraft : olderDraft;
    assignDraftFieldValue(draftValues, valueSource.draftValues, field);
    // If an unresolved conflict already tracked this field and the newer save is a
    // non-conflict (e.g. offline failure), keep the older baseline so conflict state stays intact.
    const baseSource =
      olderDraft.isConflict && !newerDraft.isConflict && olderConflictSet.has(field)
        ? olderDraft
        : valueSource;
    assignBaseFieldValue(baseFields, baseSource.baseFields, field);
  }
  if (mergedDirty.includes("reminderAt")) {
    const reminderSource = newerSet.has("reminderAt") ? newerDraft : olderDraft;
    if (typeof reminderSource.draftValues.updateRecurrenceAnchor === "boolean") {
      draftValues.updateRecurrenceAnchor =
        reminderSource.draftValues.updateRecurrenceAnchor;
    }
  }

  const olderConflicts = olderDraft.isConflict ? olderDraft.conflictingFields : [];
  const newerConflicts = newerDraft.isConflict ? newerDraft.conflictingFields : [];
  const conflictingFields = Array.from(
    new Set<EditableTodoField>([...newerConflicts, ...olderConflicts])
  );
  const isConflict = olderDraft.isConflict || newerDraft.isConflict || conflictingFields.length > 0;

  let serverTodo = newerDraft.serverTodo ?? olderDraft.serverTodo;
  if (newerDraft.serverTodo && olderDraft.serverTodo) {
    serverTodo =
      (newerDraft.serverTodo.version ?? 1) >= (olderDraft.serverTodo.version ?? 1)
        ? newerDraft.serverTodo
        : olderDraft.serverTodo;
  }

  return {
    ...newerDraft,
    dirtyFields: mergedDirty,
    draftValues,
    baseFields,
    isConflict,
    conflictingFields,
    serverTodo: isConflict ? serverTodo : undefined,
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
  return (
    obj.code === "version_conflict" &&
    Boolean(obj.todo && typeof obj.todo === "object")
  );
}

export function isNotFoundErrorPayload(
  status: number | undefined,
  data: unknown
): boolean {
  if (status === 404) return true;
  if (!data || typeof data !== "object") return false;
  const obj = data as Record<string, unknown>;
  if (obj.status === 404) return true;
  return obj.code === "not_found" || obj.code === "NOT_FOUND";
}

export function countRecoveredDraftsByList(
  drafts: Record<string, RecoveredTaskDraft>,
  now: number = Date.now()
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const draft of Object.values(drafts)) {
    if (!draft || !draft.listId || isRecoveredDraftExpired(draft, now, RECOVERED_DRAFT_TTL_MS)) {
      continue;
    }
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
  if (!draft) return false;
  return !isRecoveredDraftExpired(draft, now, RECOVERED_DRAFT_TTL_MS);
}

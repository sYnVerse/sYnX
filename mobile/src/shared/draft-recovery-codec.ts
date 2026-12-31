import type { PriorityLevel, TodoBaseFields, TodoItem } from './index';
import { isValidRecurrence, normalizeRecurrence } from './recurrence';
import type { RecoveredTaskDraft, TaskDraftValues } from './draft-recovery';

export const RECOVERED_DRAFT_TTL_DAYS = 7;
export const RECOVERED_DRAFT_TTL_MS = RECOVERED_DRAFT_TTL_DAYS * 24 * 60 * 60 * 1000;

export const EDITABLE_TODO_FIELDS = [
  'text',
  'priority',
  'reminderAt',
  'recurrence',
  'durationMinutes',
] as const;

export type EditableTodoField = (typeof EDITABLE_TODO_FIELDS)[number];

const EDITABLE_FIELD_SET = new Set<string>(EDITABLE_TODO_FIELDS);

export function isEditableTodoField(value: unknown): value is EditableTodoField {
  return typeof value === 'string' && EDITABLE_FIELD_SET.has(value);
}

export function isRecoveredDraftExpired(
  draft: Pick<RecoveredTaskDraft, 'savedAt'>,
  now: number = Date.now(),
  ttlMs: number = RECOVERED_DRAFT_TTL_MS,
): boolean {
  if (typeof draft.savedAt !== 'number' || !Number.isFinite(draft.savedAt)) {
    return true;
  }
  return now - draft.savedAt > ttlMs;
}

const DISALLOWED_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidDraftKind(kind: unknown): kind is RecoveredTaskDraft['kind'] {
  return kind === 'modal' || kind === 'subtaskModal' || kind === 'inlineText';
}

function normalizeDraftValues(raw: Record<string, unknown>): TaskDraftValues {
  const rawDraftValues = raw as TaskDraftValues;
  const draftValues: TaskDraftValues = { ...rawDraftValues };
  if (rawDraftValues.recurrence !== undefined) {
    draftValues.recurrence = normalizeRecurrence(rawDraftValues.recurrence || 'none') ?? 'none';
  }
  if (typeof rawDraftValues.updateRecurrenceAnchor === 'boolean') {
    draftValues.updateRecurrenceAnchor = rawDraftValues.updateRecurrenceAnchor;
  } else {
    delete draftValues.updateRecurrenceAnchor;
  }
  return draftValues;
}

const PRIORITY_LEVELS = new Set<string>(['low', 'medium', 'high', 'none']);

function isPriorityLevel(value: unknown): value is PriorityLevel {
  return typeof value === 'string' && PRIORITY_LEVELS.has(value);
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || typeof value === 'number';
}

function isNullableRecurrence(value: unknown): value is TodoBaseFields['recurrence'] {
  return value === null || isValidRecurrence(value);
}

function hasTodoStringFields(value: Record<string, unknown>): boolean {
  return (
    typeof value.id === 'string' &&
    typeof value.listId === 'string' &&
    typeof value.text === 'string'
  );
}

function isOptionalBoolean(value: unknown): boolean {
  return value === undefined || value === null || typeof value === 'boolean';
}

function hasTodoMetaFields(value: Record<string, unknown>): boolean {
  return (
    typeof value.completed === 'boolean' &&
    typeof value.createdAt === 'number' &&
    isOptionalBoolean(value.reminderSent)
  );
}

function isTodoItemRecord(value: unknown): value is TodoItem {
  return (
    isPlainRecord(value) &&
    hasTodoStringFields(value) &&
    hasTodoMetaFields(value) &&
    isPriorityLevel(value.priority) &&
    isValidRecurrence(value.recurrence)
  );
}

function parseTodoBaseFields(raw: unknown): TodoBaseFields {
  if (!isPlainRecord(raw)) return {};
  const baseFields: TodoBaseFields = {};
  if (typeof raw.text === 'string') baseFields.text = raw.text;
  if (isPriorityLevel(raw.priority)) baseFields.priority = raw.priority;
  if (isNullableNumber(raw.reminderAt)) baseFields.reminderAt = raw.reminderAt;
  if (isNullableRecurrence(raw.recurrence)) baseFields.recurrence = raw.recurrence;
  if (isNullableNumber(raw.durationMinutes)) baseFields.durationMinutes = raw.durationMinutes;
  return baseFields;
}

function hasValidDraftEnvelope(parsed: unknown): parsed is Record<string, unknown> & {
  version: 1;
  kind: RecoveredTaskDraft['kind'];
  todoId: string;
  listId: string;
  dirtyFields: unknown[];
  draftValues: Record<string, unknown>;
} {
  if (!isPlainRecord(parsed) || parsed.version !== 1) return false;
  if (!isValidDraftKind(parsed.kind)) return false;
  if (typeof parsed.todoId !== 'string' || !parsed.todoId) return false;
  if (typeof parsed.listId !== 'string' || !parsed.listId) return false;
  if (!Array.isArray(parsed.dirtyFields) || !isPlainRecord(parsed.draftValues)) return false;
  return parsed.baseFields === undefined || isPlainRecord(parsed.baseFields);
}

function normalizeParsedDraftObject(
  parsed: unknown,
  now: number,
  ttlMs: number,
): { draft: RecoveredTaskDraft | null; expired: boolean } {
  if (!hasValidDraftEnvelope(parsed)) return { draft: null, expired: false };
  const dirtyFields = parsed.dirtyFields.filter(isEditableTodoField);
  if (dirtyFields.length === 0) return { draft: null, expired: false };
  if (typeof parsed.savedAt !== 'number' || !Number.isFinite(parsed.savedAt)) {
    return { draft: null, expired: true };
  }

  const candidate: RecoveredTaskDraft = {
    version: 1,
    kind: parsed.kind,
    todoId: parsed.todoId,
    listId: parsed.listId,
    userId: typeof parsed.userId === 'string' ? parsed.userId : undefined,
    isGuest: Boolean(parsed.isGuest),
    isSubtask: Boolean(parsed.isSubtask),
    dirtyFields,
    draftValues: normalizeDraftValues(parsed.draftValues),
    baseFields: parseTodoBaseFields(parsed.baseFields),
    isConflict: Boolean(parsed.isConflict),
    conflictingFields: Array.isArray(parsed.conflictingFields)
      ? parsed.conflictingFields.filter(isEditableTodoField)
      : [],
    serverTodo: isTodoItemRecord(parsed.serverTodo) ? parsed.serverTodo : undefined,
    savedAt: parsed.savedAt,
  };
  return isRecoveredDraftExpired(candidate, now, ttlMs)
    ? { draft: null, expired: true }
    : { draft: candidate, expired: false };
}

export function parseRecoveredTaskDraft(
  raw: string | null | undefined,
  now: number = Date.now(),
  ttlMs: number = RECOVERED_DRAFT_TTL_MS,
): RecoveredTaskDraft | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return normalizeParsedDraftObject(parsed, now, ttlMs).draft;
  } catch {
    return null;
  }
}

export function parseRecoveredTaskDraftMap(
  raw: string | null | undefined,
  now: number = Date.now(),
  ttlMs: number = RECOVERED_DRAFT_TTL_MS,
): { drafts: Record<string, RecoveredTaskDraft>; pruned: boolean } {
  if (!raw || typeof raw !== 'string') return { drafts: {}, pruned: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return { drafts: {}, pruned: true };
    const rawMap = parsed.version === 1 && isPlainRecord(parsed.drafts) ? parsed.drafts : parsed;
    const drafts: Record<string, RecoveredTaskDraft> = {};
    let pruned = false;

    for (const [key, entry] of Object.entries(rawMap)) {
      if (DISALLOWED_MAP_KEYS.has(key)) {
        pruned = true;
        continue;
      }
      const { draft } = normalizeParsedDraftObject(entry, now, ttlMs);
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
  drafts: Record<string, RecoveredTaskDraft>,
): string | null {
  if (Object.keys(drafts).length === 0) return null;
  return JSON.stringify({ version: 1, drafts });
}

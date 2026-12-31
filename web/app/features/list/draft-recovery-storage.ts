import { useCallback, useEffect, useRef } from 'react';
import {
  RECOVERED_DRAFT_TTL_MS,
  getRecoveredDraftScope,
  getRecoveredDraftStorageKey,
  isGuestRecoveredDraftStorageKey,
  isRecoveredDraftExpired,
  isRecoveredDraftStorageKey,
  parseRecoveredTaskDraftMap,
  serializeRecoveredTaskDraftMap,
  type RecoveredTaskDraft,
} from '@synx/shared';
import {
  readStoredValue,
  removeStoredValuesMatching,
  writeStoredValueStrict,
} from '~/client-storage';

export const DEFAULT_DRAFT_AUTOSAVE_DEBOUNCE_MS = 400;

export function pruneExpiredDraftMap(
  drafts: Record<string, RecoveredTaskDraft>,
  now: number = Date.now(),
): Record<string, RecoveredTaskDraft> {
  const next: Record<string, RecoveredTaskDraft> = {};
  for (const [key, draft] of Object.entries(drafts)) {
    if (!isRecoveredDraftExpired(draft, now, RECOVERED_DRAFT_TTL_MS)) {
      next[key] = draft;
    }
  }
  return next;
}

export function loadRecoveredDraftMap(
  storageKey: string,
  now: number = Date.now(),
): { drafts: Record<string, RecoveredTaskDraft>; pruned: boolean } {
  const raw = readStoredValue(storageKey);
  return parseRecoveredTaskDraftMap(raw, now, RECOVERED_DRAFT_TTL_MS);
}

export function saveRecoveredDraftToStorage(
  storageKey: string,
  draft: RecoveredTaskDraft,
  now: number = Date.now(),
): boolean {
  const existingParsed = loadRecoveredDraftMap(storageKey, now);
  const nextMap = pruneExpiredDraftMap(
    {
      ...existingParsed.drafts,
      [draft.todoId]: draft,
    },
    now,
  );
  return writeStoredValueStrict(storageKey, serializeRecoveredTaskDraftMap(nextMap));
}

export function removeRecoveredDraftFromStorage(
  storageKey: string,
  todoId: string,
  now: number = Date.now(),
): boolean {
  const existingParsed = loadRecoveredDraftMap(storageKey, now);
  if (
    !Object.prototype.hasOwnProperty.call(existingParsed.drafts, todoId) &&
    !existingParsed.pruned
  ) {
    return true;
  }
  const nextMap = { ...existingParsed.drafts };
  delete nextMap[todoId];
  return writeStoredValueStrict(
    storageKey,
    serializeRecoveredTaskDraftMap(pruneExpiredDraftMap(nextMap, now)),
  );
}

function isNonGuestDraftStorageKey(key: string | null): key is string {
  return key !== null && isRecoveredDraftStorageKey(key) && !isGuestRecoveredDraftStorageKey(key);
}

function countAllNonGuestDrafts(now: number): number {
  if (typeof localStorage === 'undefined') return 0;
  let count = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!isNonGuestDraftStorageKey(key)) continue;
      const { drafts } = loadRecoveredDraftMap(key, now);
      count += Object.keys(drafts).length;
    }
  } catch {
    // Storage unavailable
  }
  return count;
}

export function countWebRecoveredDraftsForSignOut(options?: {
  userId?: string;
  all?: boolean;
  now?: number;
}): number {
  const now = options?.now ?? Date.now();
  if (!options?.all && options?.userId) {
    const key = getRecoveredDraftStorageKey(
      getRecoveredDraftScope({ isGuest: false, userId: options.userId }),
    );
    const { drafts } = loadRecoveredDraftMap(key, now);
    return Object.keys(drafts).length;
  }
  return countAllNonGuestDrafts(now);
}

/**
 * Removes persisted recovery drafts for a signed-out user (or all signed-in
 * accounts when `all` is true or `userId` is omitted), leaving guest drafts intact.
 */
export function purgeWebRecoveredDraftsOnSignOut(options?: {
  userId?: string;
  all?: boolean;
}): void {
  if (!options?.all && options?.userId) {
    const key = getRecoveredDraftStorageKey(
      getRecoveredDraftScope({ isGuest: false, userId: options.userId }),
    );
    writeStoredValueStrict(key, null);
    return;
  }
  removeStoredValuesMatching((key) => isNonGuestDraftStorageKey(key));
}

function persistDraftToTarget(
  draft: RecoveredTaskDraft,
  onSaveDraft: ((draft: RecoveredTaskDraft) => void) | undefined,
  fallbackStorageKey: string | undefined,
): void {
  if (onSaveDraft) {
    onSaveDraft(draft);
  } else if (fallbackStorageKey) {
    saveRecoveredDraftToStorage(fallbackStorageKey, draft);
  }
}

function clearDraftFromTarget(
  onClearDraft: ((todoId: string) => void) | undefined,
  fallbackStorageKey: string | undefined,
  todoId: string,
): void {
  if (onClearDraft) {
    onClearDraft(todoId);
  } else if (fallbackStorageKey) {
    removeRecoveredDraftFromStorage(fallbackStorageKey, todoId);
  }
}

function subscribeDraftFlushListeners(flushNow: () => void): () => void {
  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      flushNow();
    }
  };
  const handlePageHide = () => {
    flushNow();
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', handlePageHide);
  }

  return () => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', handlePageHide);
    }
  };
}

export interface UseTaskDraftAutoSaveOptions {
  enabled: boolean;
  isDirty: boolean;
  todoId: string;
  /** Deterministic representation of the current edited values so every change re-arms the debounce timer. */
  changeKey: string;
  debounceMs?: number;
  buildDraft: () => RecoveredTaskDraft | null;
  onSaveDraft?: (draft: RecoveredTaskDraft) => void;
  onClearDraft?: (todoId: string) => void;
  /** Optional fallback storage key when `onSaveDraft` is not provided. */
  fallbackStorageKey?: string;
  /** True when the current draft represents a 409 conflict or failed save that must not be auto-cleared. */
  preserveExistingDraft?: boolean;
}

function flushLatestDraft(
  current: Omit<UseTaskDraftAutoSaveOptions, 'changeKey' | 'debounceMs'>,
): boolean {
  if (!current.enabled || !current.isDirty) return false;
  const draft = current.buildDraft();
  if (!draft || draft.dirtyFields.length === 0) return false;
  persistDraftToTarget(draft, current.onSaveDraft, current.fallbackStorageKey);
  return true;
}

/**
 * Debounce-saves dirty task edits and flushes synchronously when the tab is
 * backgrounded (`visibilitychange` -> `"hidden"`) or unloaded (`pagehide`),
 * so mobile browsers preserve active edits if the tab is discarded.
 */
export function useTaskDraftAutoSave(options: UseTaskDraftAutoSaveOptions) {
  const {
    enabled,
    isDirty,
    todoId,
    changeKey,
    debounceMs = DEFAULT_DRAFT_AUTOSAVE_DEBOUNCE_MS,
    buildDraft,
    onSaveDraft,
    onClearDraft,
    fallbackStorageKey,
    preserveExistingDraft = false,
  } = options;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSavedByUsRef = useRef(false);
  const latestRef = useRef({
    enabled,
    isDirty,
    todoId,
    buildDraft,
    onSaveDraft,
    onClearDraft,
    fallbackStorageKey,
    preserveExistingDraft,
  });

  useEffect(() => {
    latestRef.current = {
      enabled,
      isDirty,
      todoId,
      buildDraft,
      onSaveDraft,
      onClearDraft,
      fallbackStorageKey,
      preserveExistingDraft,
    };
  });

  const cancelPendingSave = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const flushNow = useCallback(() => {
    cancelPendingSave();
    if (flushLatestDraft(latestRef.current)) autoSavedByUsRef.current = true;
  }, [cancelPendingSave]);

  useEffect(() => {
    if (!enabled || !isDirty) return undefined;
    return subscribeDraftFlushListeners(flushNow);
  }, [enabled, isDirty, flushNow]);

  const savedChangeKeyRef = useRef<string | null>(null);
  useEffect(() => {
    cancelPendingSave();
    if (!enabled) return undefined;
    if (!isDirty) {
      savedChangeKeyRef.current = null;
      if (autoSavedByUsRef.current && !preserveExistingDraft) {
        autoSavedByUsRef.current = false;
        clearDraftFromTarget(latestRef.current.onClearDraft, fallbackStorageKey, todoId);
      }
      return undefined;
    }
    if (savedChangeKeyRef.current === changeKey) {
      return undefined;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      savedChangeKeyRef.current = changeKey;
      flushNow();
    }, debounceMs);
    return () => cancelPendingSave();
  }, [
    enabled,
    isDirty,
    todoId,
    changeKey,
    debounceMs,
    preserveExistingDraft,
    fallbackStorageKey,
    cancelPendingSave,
    flushNow,
  ]);

  const markSavedOrDiscarded = useCallback(() => {
    autoSavedByUsRef.current = false;
    cancelPendingSave();
  }, [cancelPendingSave]);

  return { flushNow, cancelPendingSave, markSavedOrDiscarded };
}

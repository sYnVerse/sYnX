import { useCallback, useEffect, useRef } from "react";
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
} from "@synx/shared";
import {
  readStoredValue,
  removeStoredValuesMatching,
  writeStoredValueStrict,
} from "~/client-storage";

export const DEFAULT_DRAFT_AUTOSAVE_DEBOUNCE_MS = 400;

export function pruneExpiredDraftMap(
  drafts: Record<string, RecoveredTaskDraft>,
  now: number = Date.now()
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
  now: number = Date.now()
): { drafts: Record<string, RecoveredTaskDraft>; pruned: boolean } {
  const raw = readStoredValue(storageKey);
  return parseRecoveredTaskDraftMap(raw, now, RECOVERED_DRAFT_TTL_MS);
}

export function saveRecoveredDraftToStorage(
  storageKey: string,
  draft: RecoveredTaskDraft,
  now: number = Date.now()
): boolean {
  const existingParsed = loadRecoveredDraftMap(storageKey, now);
  const nextMap = pruneExpiredDraftMap(
    {
      ...existingParsed.drafts,
      [draft.todoId]: draft,
    },
    now
  );
  return writeStoredValueStrict(storageKey, serializeRecoveredTaskDraftMap(nextMap));
}

export function removeRecoveredDraftFromStorage(
  storageKey: string,
  todoId: string,
  now: number = Date.now()
): boolean {
  const existingParsed = loadRecoveredDraftMap(storageKey, now);
  if (!Object.prototype.hasOwnProperty.call(existingParsed.drafts, todoId) && !existingParsed.pruned) {
    return true;
  }
  const nextMap = { ...existingParsed.drafts };
  delete nextMap[todoId];
  return writeStoredValueStrict(
    storageKey,
    serializeRecoveredTaskDraftMap(pruneExpiredDraftMap(nextMap, now))
  );
}

export function countWebRecoveredDraftsForSignOut(options?: {
  userId?: string;
  all?: boolean;
  now?: number;
}): number {
  const now = options?.now ?? Date.now();
  if (!options?.all && options?.userId) {
    const key = getRecoveredDraftStorageKey(
      getRecoveredDraftScope({ isGuest: false, userId: options.userId })
    );
    const { drafts } = loadRecoveredDraftMap(key, now);
    return Object.keys(drafts).length;
  }

  if (typeof localStorage === "undefined") return 0;
  let count = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !isRecoveredDraftStorageKey(key) || isGuestRecoveredDraftStorageKey(key)) {
        continue;
      }
      const { drafts } = loadRecoveredDraftMap(key, now);
      count += Object.keys(drafts).length;
    }
  } catch {
    // Storage unavailable
  }
  return count;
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
      getRecoveredDraftScope({ isGuest: false, userId: options.userId })
    );
    writeStoredValueStrict(key, null);
    return;
  }
  removeStoredValuesMatching(
    (key) => isRecoveredDraftStorageKey(key) && !isGuestRecoveredDraftStorageKey(key)
  );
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

/**
 * Debounce-saves dirty task edits and flushes synchronously when the tab is
 * backgrounded (`visibilitychange` -> `"hidden"`) or unloaded (`pagehide`),
 * so mobile browsers preserve active edits if the tab is discarded.
 */
export function useTaskDraftAutoSave({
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
}: UseTaskDraftAutoSaveOptions) {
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
    const current = latestRef.current;
    if (!current.enabled || !current.isDirty) return;
    const draft = current.buildDraft();
    if (!draft || draft.dirtyFields.length === 0) return;

    autoSavedByUsRef.current = true;
    if (current.onSaveDraft) {
      current.onSaveDraft(draft);
    } else if (current.fallbackStorageKey) {
      saveRecoveredDraftToStorage(current.fallbackStorageKey, draft);
    }
  }, [cancelPendingSave]);

  useEffect(() => {
    if (!enabled || !isDirty) {
      return;
    }

    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        flushNow();
      }
    };
    const handlePageHide = () => {
      flushNow();
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", handlePageHide);
    }

    return () => {
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", handlePageHide);
      }
    };
  }, [enabled, isDirty, flushNow]);

  useEffect(() => {
    if (!enabled) {
      cancelPendingSave();
      return;
    }

    if (!isDirty) {
      cancelPendingSave();
      if (autoSavedByUsRef.current && !preserveExistingDraft) {
        autoSavedByUsRef.current = false;
        const clearDraft = latestRef.current.onClearDraft;
        if (clearDraft) {
          clearDraft(todoId);
        } else if (fallbackStorageKey) {
          removeRecoveredDraftFromStorage(fallbackStorageKey, todoId);
        }
      }
      return;
    }

    void changeKey;
    cancelPendingSave();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      flushNow();
    }, debounceMs);

    return () => {
      cancelPendingSave();
    };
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

  return {
    flushNow,
    cancelPendingSave,
    markSavedOrDiscarded,
  };
}

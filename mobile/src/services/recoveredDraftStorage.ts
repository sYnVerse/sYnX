import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  RECOVERED_DRAFT_SCOPES_KEY,
  RECOVERED_DRAFT_TTL_MS,
  countRecoveredDraftsByList,
  getRecoveredDraftScope,
  getRecoveredDraftStorageKey,
  isRecoveredDraftExpired,
  isRecoveredDraftStorageKey,
  parseRecoveredTaskDraftMap,
  serializeRecoveredTaskDraftMap,
  type RecoveredTaskDraft,
} from "../shared";

const scopeQueue = new Map<string, Promise<void>>();

function enqueueScopeOp<T>(scope: string, fn: () => Promise<T>): Promise<T> {
  const prev = scopeQueue.get(scope) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tail = next.then(
    () => {
      if (scopeQueue.get(scope) === tail) {
        scopeQueue.delete(scope);
      }
    },
    () => {
      if (scopeQueue.get(scope) === tail) {
        scopeQueue.delete(scope);
      }
    }
  );
  scopeQueue.set(scope, tail);
  return next;
}

function pruneExpiredMap(
  drafts: Record<string, RecoveredTaskDraft>,
  now: number = Date.now()
): Record<string, RecoveredTaskDraft> {
  const next: Record<string, RecoveredTaskDraft> = {};
  for (const [id, draft] of Object.entries(drafts)) {
    if (!isRecoveredDraftExpired(draft, now, RECOVERED_DRAFT_TTL_MS)) {
      next[id] = draft;
    }
  }
  return next;
}

async function readTrackedScopes(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(RECOVERED_DRAFT_SCOPES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((s): s is string => typeof s === "string" && s.length > 0)
      : [];
  } catch {
    return [];
  }
}

async function writeTrackedScopes(scopes: string[]): Promise<void> {
  try {
    if (scopes.length === 0) {
      await AsyncStorage.removeItem(RECOVERED_DRAFT_SCOPES_KEY);
    } else {
      await AsyncStorage.setItem(RECOVERED_DRAFT_SCOPES_KEY, JSON.stringify(scopes));
    }
  } catch {
    // Non-fatal index maintenance error
  }
}

async function registerScope(scope: string): Promise<void> {
  const scopes = await readTrackedScopes();
  if (!scopes.includes(scope)) {
    await writeTrackedScopes([...scopes, scope]);
  }
}

async function unregisterScope(scope: string): Promise<void> {
  const scopes = await readTrackedScopes();
  if (scopes.includes(scope)) {
    await writeTrackedScopes(scopes.filter((s) => s !== scope));
  }
}

async function readScopeMapUnsafe(
  scope: string,
  now: number = Date.now()
): Promise<Record<string, RecoveredTaskDraft>> {
  const key = getRecoveredDraftStorageKey(scope);
  try {
    const raw = await AsyncStorage.getItem(key);
    const { drafts, pruned } = parseRecoveredTaskDraftMap(
      raw,
      now,
      RECOVERED_DRAFT_TTL_MS
    );
    if (pruned) {
      const serialized = serializeRecoveredTaskDraftMap(drafts);
      if (serialized === null) {
        await AsyncStorage.removeItem(key);
        await unregisterScope(scope);
      } else {
        await AsyncStorage.setItem(key, serialized);
      }
    }
    return drafts;
  } catch {
    return {};
  }
}

export function loadRecoveredDrafts(
  userId?: string,
  now: number = Date.now()
): Promise<Record<string, RecoveredTaskDraft>> {
  const scope = getRecoveredDraftScope({ isGuest: false, userId });
  return enqueueScopeOp(scope, () => readScopeMapUnsafe(scope, now));
}

export async function loadRecoveredDraftCountsByList(options?: {
  userId?: string;
  now?: number;
}): Promise<Record<string, number>> {
  const now = options?.now ?? Date.now();
  const drafts = await loadRecoveredDrafts(options?.userId, now);
  return countRecoveredDraftsByList(drafts, now);
}

export async function countNonExpiredRecoveredDrafts(options?: {
  userId?: string;
  all?: boolean;
  now?: number;
}): Promise<number> {
  const now = options?.now ?? Date.now();
  if (!options?.all && options?.userId) {
    const drafts = await loadRecoveredDrafts(options.userId, now);
    return Object.keys(drafts).length;
  }

  const inflight = Array.from(scopeQueue.values());
  if (inflight.length > 0) {
    await Promise.all(inflight.map((p) => p.catch(() => {})));
  }

  try {
    const scopes = new Set<string>(await readTrackedScopes());
    const storageWithKeys = AsyncStorage as typeof AsyncStorage & {
      getAllKeys?: () => Promise<readonly string[]>;
    };
    if (typeof storageWithKeys.getAllKeys === "function") {
      const allKeys = await storageWithKeys.getAllKeys();
      for (const k of allKeys) {
        if (isRecoveredDraftStorageKey(k)) {
          const scope = k.slice("synx_edit_task_recovered_draft:".length);
          if (scope && scope !== "guest") {
            scopes.add(scope);
          }
        }
      }
    }

    let total = 0;
    for (const scope of scopes) {
      if (scope === "guest") continue;
      const drafts = await enqueueScopeOp(scope, () => readScopeMapUnsafe(scope, now));
      total += Object.keys(drafts).length;
    }
    return total;
  } catch {
    return 0;
  }
}

export function saveRecoveredDraft(draft: RecoveredTaskDraft): Promise<void> {
  const scope = getRecoveredDraftScope({ isGuest: false, userId: draft.userId });
  const key = getRecoveredDraftStorageKey(scope);
  return enqueueScopeOp(scope, async () => {
    try {
      const existing = await readScopeMapUnsafe(scope);
      const next = pruneExpiredMap({ ...existing, [draft.todoId]: draft });
      const serialized = serializeRecoveredTaskDraftMap(next);
      if (serialized === null) return;
      await AsyncStorage.setItem(key, serialized);
      await registerScope(scope);
    } catch (e) {
      console.warn("[recoveredDraftStorage] Failed to save recovered draft:", e);
    }
  });
}

export function removeRecoveredDraft(
  todoId: string,
  userId?: string
): Promise<void> {
  const scope = getRecoveredDraftScope({ isGuest: false, userId });
  const key = getRecoveredDraftStorageKey(scope);
  return enqueueScopeOp(scope, async () => {
    try {
      const existing = await readScopeMapUnsafe(scope);
      if (!Object.prototype.hasOwnProperty.call(existing, todoId)) return;
      const next = { ...existing };
      delete next[todoId];
      const serialized = serializeRecoveredTaskDraftMap(next);
      if (serialized === null) {
        await AsyncStorage.removeItem(key);
        await unregisterScope(scope);
      } else {
        await AsyncStorage.setItem(key, serialized);
      }
    } catch (e) {
      console.warn("[recoveredDraftStorage] Failed to remove recovered draft:", e);
    }
  });
}

export async function clearRecoveredDraftsForUser(userId?: string): Promise<void> {
  if (userId) {
    const scope = getRecoveredDraftScope({ isGuest: false, userId });
    return enqueueScopeOp(scope, async () => {
      try {
        await AsyncStorage.removeItem(getRecoveredDraftStorageKey(scope));
        await unregisterScope(scope);
      } catch (e) {
        console.warn("[recoveredDraftStorage] Failed to clear recovered drafts:", e);
      }
    });
  }

  // Wait for any in-flight per-scope writes before clearing all scopes.
  const inflight = Array.from(scopeQueue.values());
  if (inflight.length > 0) {
    await Promise.all(inflight.map((p) => p.catch(() => {})));
  }

  try {
    const keysToDelete = new Set<string>();
    const trackedScopes = await readTrackedScopes();
    for (const scope of trackedScopes) {
      keysToDelete.add(getRecoveredDraftStorageKey(scope));
    }
    keysToDelete.add(RECOVERED_DRAFT_SCOPES_KEY);

    const storageWithKeys = AsyncStorage as typeof AsyncStorage & {
      getAllKeys?: () => Promise<readonly string[]>;
    };
    if (typeof storageWithKeys.getAllKeys === "function") {
      const allKeys = await storageWithKeys.getAllKeys();
      for (const k of allKeys) {
        if (isRecoveredDraftStorageKey(k)) {
          keysToDelete.add(k);
        }
      }
    }

    const keys = Array.from(keysToDelete);
    if (keys.length > 0) {
      await AsyncStorage.multiRemove(keys);
    }
  } catch (e) {
    console.warn("[recoveredDraftStorage] Failed to clear recovered drafts:", e);
  }
}

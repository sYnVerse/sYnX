import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  RECOVERED_DRAFT_SCOPES_KEY,
  RECOVERED_DRAFT_TTL_MS,
  getRecoveredDraftScope,
  getRecoveredDraftStorageKey,
  isRecoveredDraftExpired,
  isRecoveredDraftStorageKey,
  parseRecoveredTaskDraftMap,
  serializeRecoveredTaskDraftMap,
  type RecoveredTaskDraft,
} from "../shared";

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

export async function loadRecoveredDrafts(
  userId?: string,
  now: number = Date.now()
): Promise<Record<string, RecoveredTaskDraft>> {
  const scope = getRecoveredDraftScope({ isGuest: false, userId });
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

export async function saveRecoveredDraft(draft: RecoveredTaskDraft): Promise<void> {
  const scope = getRecoveredDraftScope({ isGuest: false, userId: draft.userId });
  const key = getRecoveredDraftStorageKey(scope);
  try {
    const existing = await loadRecoveredDrafts(draft.userId);
    const next = pruneExpiredMap({ ...existing, [draft.todoId]: draft });
    const serialized = serializeRecoveredTaskDraftMap(next);
    if (serialized === null) return;
    await AsyncStorage.setItem(key, serialized);
    await registerScope(scope);
  } catch (e) {
    console.warn("[recoveredDraftStorage] Failed to save recovered draft:", e);
  }
}

export async function removeRecoveredDraft(
  todoId: string,
  userId?: string
): Promise<void> {
  const scope = getRecoveredDraftScope({ isGuest: false, userId });
  const key = getRecoveredDraftStorageKey(scope);
  try {
    const existing = await loadRecoveredDrafts(userId);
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
}

export async function clearRecoveredDraftsForUser(userId?: string): Promise<void> {
  try {
    if (userId) {
      const scope = getRecoveredDraftScope({ isGuest: false, userId });
      await AsyncStorage.removeItem(getRecoveredDraftStorageKey(scope));
      await unregisterScope(scope);
      return;
    }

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

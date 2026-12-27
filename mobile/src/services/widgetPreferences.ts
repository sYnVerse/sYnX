import AsyncStorage from '@react-native-async-storage/async-storage';

export const STORAGE_KEY_LAST_ACTIVE_LIST_ID = 'synx_last_active_list_id';
/** Legacy global key retained only for one-time migration. */
export const STORAGE_KEY_PINNED_WIDGET_CONFIG = 'synx_pinned_widget_config';
const STORAGE_KEY_PINNED_WIDGET_CONFIG_PREFIX = `${STORAGE_KEY_PINNED_WIDGET_CONFIG}:`;
export const PINNED_WIDGET_UNPINNED_SENTINEL = JSON.stringify({ unpinned: true });
const STORAGE_KEY_AGENDA_INCLUDE_SHARED_PREFIX = 'synx_agenda_include_shared:';

export interface PinnedWidgetConfig {
  mode: 'list' | 'reminders';
  listId: string;
}

export type PinnedWidgetConfigState =
  | { status: 'pinned'; config: PinnedWidgetConfig }
  | { status: 'unpinned' }
  | { status: 'missing' }
  | { status: 'error' };

function pinnedConfigKey(userId?: string): string | null {
  return userId ? `${STORAGE_KEY_PINNED_WIDGET_CONFIG_PREFIX}${encodeURIComponent(userId)}` : null;
}

function agendaIncludeSharedKey(userId?: string): string | null {
  return userId ? `${STORAGE_KEY_AGENDA_INCLUDE_SHARED_PREFIX}${encodeURIComponent(userId)}` : null;
}

/** Gets the last viewed active list ID from local device storage. */
export async function getLastActiveListId(): Promise<string | null> {
  try {
    const val = await AsyncStorage.getItem(STORAGE_KEY_LAST_ACTIVE_LIST_ID);
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch (e) {
    console.warn('[widgetPreferences] Failed to read last active list id:', e);
    return null;
  }
}

/** Persists the last viewed active list ID. */
export async function setLastActiveListId(listId: string | null): Promise<void> {
  try {
    if (listId && listId.trim().length > 0) {
      await AsyncStorage.setItem(STORAGE_KEY_LAST_ACTIVE_LIST_ID, listId.trim());
    } else {
      await AsyncStorage.removeItem(STORAGE_KEY_LAST_ACTIVE_LIST_ID);
    }
  } catch (e) {
    console.warn('[widgetPreferences] Failed to persist last active list id:', e);
  }
}

function parsePinnedWidgetConfig(raw: string | null): PinnedWidgetConfigState {
  if (!raw) return { status: 'missing' };
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.unpinned === true) return { status: 'unpinned' };
    if (typeof parsed?.listId === 'string' && parsed.listId.trim()) {
      return {
        status: 'pinned',
        config: { mode: parsed.mode === 'reminders' ? 'reminders' : 'list', listId: parsed.listId },
      };
    }
  } catch {
    return { status: 'missing' };
  }
  return { status: 'missing' };
}

/** Reads the pinned state, migrating the legacy global value to this user once. */
export async function getPinnedWidgetConfigState(
  userId?: string,
): Promise<PinnedWidgetConfigState> {
  const key = pinnedConfigKey(userId);
  if (!key) return { status: 'missing' };
  try {
    const stored = await AsyncStorage.getItem(key);
    if (stored !== null) return parsePinnedWidgetConfig(stored);

    const legacy = await AsyncStorage.getItem(STORAGE_KEY_PINNED_WIDGET_CONFIG);
    if (legacy === null) return { status: 'missing' };

    // Preserve explicit unpin as well as a pin; consume the global key only after
    // successfully writing it under the active account.
    await AsyncStorage.setItem(key, legacy);
    await AsyncStorage.removeItem(STORAGE_KEY_PINNED_WIDGET_CONFIG);
    return parsePinnedWidgetConfig(legacy);
  } catch (e) {
    console.warn('[widgetPreferences] Failed to read pinned widget config:', e);
    return { status: 'error' };
  }
}

export async function getPinnedWidgetConfig(userId?: string): Promise<PinnedWidgetConfig | null> {
  const state = await getPinnedWidgetConfigState(userId);
  return state.status === 'pinned' ? state.config : null;
}

/** Passing null stores an explicit unpinned state for the given account. */
export async function setPinnedWidgetConfig(
  config: PinnedWidgetConfig | null,
  userId?: string,
): Promise<void> {
  const key = pinnedConfigKey(userId);
  if (!key) return;
  try {
    await AsyncStorage.setItem(
      key,
      config?.listId ? JSON.stringify(config) : PINNED_WIDGET_UNPINNED_SENTINEL,
    );
  } catch (e) {
    console.warn('[widgetPreferences] Failed to persist pinned widget config:', e);
  }
}

export async function clearPinnedWidgetConfigForUser(userId: string): Promise<void> {
  const key = pinnedConfigKey(userId);
  if (key)
    await AsyncStorage.removeItem(key).catch((e) =>
      console.warn('[widgetPreferences] Failed to clear pinned widget config:', e),
    );
}

export async function clearAllPinnedWidgetConfigs(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    await AsyncStorage.multiRemove(
      keys.filter(
        (key) =>
          key === STORAGE_KEY_PINNED_WIDGET_CONFIG ||
          key.startsWith(STORAGE_KEY_PINNED_WIDGET_CONFIG_PREFIX),
      ),
    );
  } catch (e) {
    console.warn('[widgetPreferences] Failed to clear pinned widget configs:', e);
  }
}

/** Clears non-account widget preferences; pins are explicitly cleared by sign-out policy. */
export async function clearWidgetPreferences(): Promise<void> {
  try {
    await AsyncStorage.removeItem(STORAGE_KEY_LAST_ACTIVE_LIST_ID);
  } catch (e) {
    console.warn('[widgetPreferences] Failed to clear widget preferences:', e);
  }
}

/**
 * Per-account preference for whether AgendaWidget includes shared lists (default: true).
 */
export async function getAgendaIncludeSharedLists(userId?: string): Promise<boolean> {
  const key = agendaIncludeSharedKey(userId);
  if (!key) return true;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw === 'false') return false;
    return true;
  } catch (e) {
    console.warn('[widgetPreferences] Failed to read agenda shared-lists preference:', e);
    return true;
  }
}

export async function setAgendaIncludeSharedLists(
  includeShared: boolean,
  userId?: string,
): Promise<void> {
  const key = agendaIncludeSharedKey(userId);
  if (!key) return;
  try {
    await AsyncStorage.setItem(key, includeShared ? 'true' : 'false');
  } catch (e) {
    console.warn('[widgetPreferences] Failed to persist agenda shared-lists preference:', e);
  }
}

export async function clearAgendaIncludeSharedForUser(userId: string): Promise<void> {
  const key = agendaIncludeSharedKey(userId);
  if (key) {
    await AsyncStorage.removeItem(key).catch((e) =>
      console.warn('[widgetPreferences] Failed to clear agenda shared-lists preference:', e),
    );
  }
}

export async function clearAllAgendaIncludeSharedConfigs(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    await AsyncStorage.multiRemove(
      keys.filter((key) => key.startsWith(STORAGE_KEY_AGENDA_INCLUDE_SHARED_PREFIX)),
    );
  } catch (e) {
    console.warn('[widgetPreferences] Failed to clear agenda shared-lists preferences:', e);
  }
}

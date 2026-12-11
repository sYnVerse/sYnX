import AsyncStorage from "@react-native-async-storage/async-storage";

export const STORAGE_KEY_LAST_ACTIVE_LIST_ID = "synx_last_active_list_id";
export const STORAGE_KEY_PINNED_WIDGET_CONFIG = "synx_pinned_widget_config";
export const PINNED_WIDGET_UNPINNED_SENTINEL = JSON.stringify({ unpinned: true });

export interface PinnedWidgetConfig {
  mode: "list" | "reminders";
  listId: string;
}

export type PinnedWidgetConfigState =
  | { status: "pinned"; config: PinnedWidgetConfig }
  | { status: "unpinned" }
  | { status: "missing" }
  | { status: "error" };

/**
 * Gets the last viewed active list ID from local device storage.
 */
export async function getLastActiveListId(): Promise<string | null> {
  try {
    const val = await AsyncStorage.getItem(STORAGE_KEY_LAST_ACTIVE_LIST_ID);
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch (e) {
    console.warn("[widgetPreferences] Failed to read last active list id:", e);
    return null;
  }
}

/**
 * Persists the last viewed active list ID so widgets and app restart open the correct list.
 */
export async function setLastActiveListId(listId: string | null): Promise<void> {
  try {
    if (listId && listId.trim().length > 0) {
      await AsyncStorage.setItem(STORAGE_KEY_LAST_ACTIVE_LIST_ID, listId.trim());
    } else {
      await AsyncStorage.removeItem(STORAGE_KEY_LAST_ACTIVE_LIST_ID);
    }
  } catch (e) {
    console.warn("[widgetPreferences] Failed to persist last active list id:", e);
  }
}

/**
 * Reads the stored pinned widget state, distinguishing an explicit unpin sentinel
 * from missing or unreadable cold-start storage.
 */
export async function getPinnedWidgetConfigState(): Promise<PinnedWidgetConfigState> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY_PINNED_WIDGET_CONFIG);
    if (!raw) return { status: "missing" };
    const parsed = JSON.parse(raw);
    if (parsed && parsed.unpinned === true) {
      return { status: "unpinned" };
    }
    if (parsed && typeof parsed.listId === "string" && parsed.listId.trim().length > 0) {
      return {
        status: "pinned",
        config: {
          mode: parsed.mode === "reminders" ? "reminders" : "list",
          listId: parsed.listId,
        },
      };
    }
    return { status: "missing" };
  } catch (e) {
    console.warn("[widgetPreferences] Failed to read pinned widget config:", e);
    return { status: "error" };
  }
}

/**
 * Gets the pinned widget configuration (which list is pinned to the PinnedListWidget).
 */
export async function getPinnedWidgetConfig(): Promise<PinnedWidgetConfig | null> {
  const state = await getPinnedWidgetConfigState();
  return state.status === "pinned" ? state.config : null;
}

/**
 * Saves or updates the pinned widget configuration. Passing null records an
 * explicit unpinned sentinel so intentional unpins aren't mistaken for cold-start storage misses.
 */
export async function setPinnedWidgetConfig(config: PinnedWidgetConfig | null): Promise<void> {
  try {
    if (config && config.listId) {
      await AsyncStorage.setItem(STORAGE_KEY_PINNED_WIDGET_CONFIG, JSON.stringify(config));
    } else {
      await AsyncStorage.setItem(STORAGE_KEY_PINNED_WIDGET_CONFIG, PINNED_WIDGET_UNPINNED_SENTINEL);
    }
  } catch (e) {
    console.warn("[widgetPreferences] Failed to persist pinned widget config:", e);
  }
}

/**
 * Clears widget preferences (e.g., on logout).
 */
export async function clearWidgetPreferences(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([
      STORAGE_KEY_LAST_ACTIVE_LIST_ID,
      STORAGE_KEY_PINNED_WIDGET_CONFIG,
    ]);
  } catch (e) {
    console.warn("[widgetPreferences] Failed to clear widget preferences:", e);
  }
}

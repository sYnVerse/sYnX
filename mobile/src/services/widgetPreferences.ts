import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  SELECTABLE_WIDGET_NAMES,
  type SelectableWidgetName,
  type WidgetSelectionMode,
} from '../shared/widget-snapshot';

export const STORAGE_KEY_LAST_ACTIVE_LIST_ID = 'synx_last_active_list_id';
/** Legacy global key retained only for one-time migration. */
export const STORAGE_KEY_PINNED_WIDGET_CONFIG = 'synx_pinned_widget_config';
const STORAGE_KEY_PINNED_WIDGET_CONFIG_PREFIX = `${STORAGE_KEY_PINNED_WIDGET_CONFIG}:`;
export const PINNED_WIDGET_UNPINNED_SENTINEL = JSON.stringify({ unpinned: true });
export const STORAGE_KEY_WIDGET_SELECTIONS_PREFIX = 'synx_widget_selections:';
const STORAGE_KEY_AGENDA_INCLUDE_SHARED_PREFIX = 'synx_agenda_include_shared:';

export interface WidgetSelectionConfig {
  selectedMode: WidgetSelectionMode;
  selectedListId?: string;
  selectedChangedAt: number;
}

export type WidgetSelectionsMap = Partial<Record<SelectableWidgetName, WidgetSelectionConfig>>;

export type WidgetSelectionsState =
  | { status: 'ok'; selections: WidgetSelectionsMap }
  | { status: 'error' };

export function getDefaultWidgetSelection(widgetName: SelectableWidgetName): WidgetSelectionConfig {
  if (widgetName === 'PinnedListWidget') {
    return { selectedMode: 'up-next', selectedChangedAt: 0 };
  }
  return { selectedMode: 'auto', selectedChangedAt: 0 };
}

function widgetSelectionsKey(userId?: string): string | null {
  return userId ? `${STORAGE_KEY_WIDGET_SELECTIONS_PREFIX}${encodeURIComponent(userId)}` : null;
}

function isValidSelectionMode(value: unknown): value is WidgetSelectionMode {
  return value === 'auto' || value === 'up-next' || value === 'list';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readFiniteNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseSingleSelection(raw: unknown): WidgetSelectionConfig | null {
  if (!isPlainRecord(raw) || !isValidSelectionMode(raw.selectedMode)) return null;
  const selectedChangedAt = readFiniteNumber(raw.selectedChangedAt);
  const selectedListId = readTrimmedString(raw.selectedListId);
  if (raw.selectedMode === 'list' && !selectedListId) {
    return { selectedMode: 'auto', selectedChangedAt };
  }
  return {
    selectedMode: raw.selectedMode,
    ...(selectedListId ? { selectedListId } : {}),
    selectedChangedAt,
  };
}

function parseWidgetSelectionsMap(raw: string | null): WidgetSelectionsMap | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return null;
    const map: WidgetSelectionsMap = {};
    for (const name of SELECTABLE_WIDGET_NAMES) {
      const entry = parseSingleSelection(parsed[name]);
      if (entry) map[name] = entry;
    }
    return map;
  } catch {
    return null;
  }
}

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

/** Clears non-account widget preferences; selections/pins are cleared by sign-out policy. */
export async function clearWidgetPreferences(): Promise<void> {
  try {
    await AsyncStorage.removeItem(STORAGE_KEY_LAST_ACTIVE_LIST_ID);
  } catch (e) {
    console.warn('[widgetPreferences] Failed to clear widget preferences:', e);
  }
}

/**
 * Reads per-widget selections for the active account, performing a one-time
 * automatic migration from legacy `pinnedConfig` into `PinnedListWidget`.
 */
export async function getWidgetSelectionsState(userId?: string): Promise<WidgetSelectionsState> {
  const key = widgetSelectionsKey(userId);
  if (!key) return { status: 'ok', selections: {} };
  try {
    const storedRaw = await AsyncStorage.getItem(key);
    if (storedRaw !== null) {
      return { status: 'ok', selections: parseWidgetSelectionsMap(storedRaw) ?? {} };
    }

    const legacyState = await getPinnedWidgetConfigState(userId);
    if (legacyState.status === 'error') {
      return { status: 'error' };
    }
    if (legacyState.status === 'missing') {
      return { status: 'ok', selections: {} };
    }

    const migrated: WidgetSelectionsMap = {};
    if (legacyState.status === 'pinned') {
      migrated.PinnedListWidget = {
        selectedMode: legacyState.config.mode === 'reminders' ? 'up-next' : 'list',
        selectedListId: legacyState.config.listId,
        selectedChangedAt: 1,
      };
    } else if (legacyState.status === 'unpinned') {
      migrated.PinnedListWidget = {
        selectedMode: 'up-next',
        selectedChangedAt: 1,
      };
    }

    // Write the migrated map first, then consume the legacy per-user key.
    await AsyncStorage.setItem(key, JSON.stringify(migrated));
    await clearPinnedWidgetConfigForUser(userId!);
    return { status: 'ok', selections: migrated };
  } catch (e) {
    console.warn('[widgetPreferences] Failed to read widget selections:', e);
    return { status: 'error' };
  }
}

export async function getWidgetSelections(userId?: string): Promise<WidgetSelectionsMap> {
  const state = await getWidgetSelectionsState(userId);
  return state.status === 'ok' ? state.selections : {};
}

export async function getWidgetSelection(
  widgetName: SelectableWidgetName,
  userId?: string,
): Promise<WidgetSelectionConfig> {
  const selections = await getWidgetSelections(userId);
  return selections[widgetName] ?? getDefaultWidgetSelection(widgetName);
}

export async function setWidgetSelection(
  widgetName: SelectableWidgetName,
  config: WidgetSelectionConfig,
  userId?: string,
): Promise<void> {
  const key = widgetSelectionsKey(userId);
  if (!key) return;
  try {
    const state = await getWidgetSelectionsState(userId);
    const current = state.status === 'ok' ? state.selections : {};
    const normalized: WidgetSelectionConfig = {
      selectedMode: config.selectedMode,
      ...(config.selectedListId?.trim() ? { selectedListId: config.selectedListId.trim() } : {}),
      selectedChangedAt:
        typeof config.selectedChangedAt === 'number' && Number.isFinite(config.selectedChangedAt)
          ? config.selectedChangedAt
          : Date.now(),
    };
    const next: WidgetSelectionsMap = {
      ...current,
      [widgetName]: normalized,
    };
    await AsyncStorage.setItem(key, JSON.stringify(next));
  } catch (e) {
    console.warn('[widgetPreferences] Failed to persist widget selection:', e);
  }
}

export async function clearWidgetSelectionsForUser(userId: string): Promise<void> {
  const key = widgetSelectionsKey(userId);
  if (key) {
    await AsyncStorage.removeItem(key).catch((e) =>
      console.warn('[widgetPreferences] Failed to clear widget selections:', e),
    );
  }
}

export async function clearAllWidgetSelections(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    await AsyncStorage.multiRemove(
      keys.filter((key) => key.startsWith(STORAGE_KEY_WIDGET_SELECTIONS_PREFIX)),
    );
  } catch (e) {
    console.warn('[widgetPreferences] Failed to clear all widget selections:', e);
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

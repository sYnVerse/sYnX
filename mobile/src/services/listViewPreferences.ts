import AsyncStorage from '@react-native-async-storage/async-storage';

export type ListsViewMode = 'simple' | 'details';

export const LISTS_VIEW_MODE_STORAGE_KEY = 'synx_lists_view_mode_v1';
export const LISTS_SECTIONS_STORAGE_KEY = 'synx_lists_sections_v1';
const LISTS_SECTIONS_STORAGE_KEY_PREFIX = `${LISTS_SECTIONS_STORAGE_KEY}:`;

export interface ListsSectionPreferences {
  smartViewsExpanded: boolean;
  myListsExpanded: boolean;
  sharedListsExpanded: boolean;
  archivedListsExpanded: boolean;
}

export const DEFAULT_LISTS_SECTION_PREFERENCES: ListsSectionPreferences = {
  smartViewsExpanded: false,
  myListsExpanded: true,
  sharedListsExpanded: false,
  archivedListsExpanded: false,
};

export function getListsSectionStorageKey(userId?: string): string {
  const trimmed = userId?.trim();
  return trimmed
    ? `${LISTS_SECTIONS_STORAGE_KEY_PREFIX}${encodeURIComponent(trimmed)}`
    : LISTS_SECTIONS_STORAGE_KEY;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseListsSectionPreferences(raw: string | null): ListsSectionPreferences {
  if (!raw) return { ...DEFAULT_LISTS_SECTION_PREFERENCES };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return { ...DEFAULT_LISTS_SECTION_PREFERENCES };
    }
    return {
      smartViewsExpanded:
        typeof parsed.smartViewsExpanded === 'boolean'
          ? parsed.smartViewsExpanded
          : DEFAULT_LISTS_SECTION_PREFERENCES.smartViewsExpanded,
      myListsExpanded:
        typeof parsed.myListsExpanded === 'boolean'
          ? parsed.myListsExpanded
          : DEFAULT_LISTS_SECTION_PREFERENCES.myListsExpanded,
      sharedListsExpanded:
        typeof parsed.sharedListsExpanded === 'boolean'
          ? parsed.sharedListsExpanded
          : DEFAULT_LISTS_SECTION_PREFERENCES.sharedListsExpanded,
      archivedListsExpanded:
        typeof parsed.archivedListsExpanded === 'boolean'
          ? parsed.archivedListsExpanded
          : DEFAULT_LISTS_SECTION_PREFERENCES.archivedListsExpanded,
    };
  } catch {
    return { ...DEFAULT_LISTS_SECTION_PREFERENCES };
  }
}

/**
 * Retrieves the preferred Lists screen section collapse/expand states from AsyncStorage.
 * Scoped per account when `userId` is provided; falls back to defaults on read failure.
 */
export async function getListsSectionPreferences(
  userId?: string,
): Promise<ListsSectionPreferences> {
  try {
    const stored = await AsyncStorage.getItem(getListsSectionStorageKey(userId));
    return parseListsSectionPreferences(stored);
  } catch (e) {
    console.error('Failed to read lists section preferences', e);
    return { ...DEFAULT_LISTS_SECTION_PREFERENCES };
  }
}

/**
 * Persists the preferred Lists screen section collapse/expand states to AsyncStorage.
 */
export async function setListsSectionPreferences(
  prefs: ListsSectionPreferences,
  userId?: string,
): Promise<void> {
  try {
    await AsyncStorage.setItem(getListsSectionStorageKey(userId), JSON.stringify(prefs));
  } catch (e) {
    console.error('Failed to save lists section preferences', e);
  }
}

/**
 * Retrieves the preferred Lists screen view mode from AsyncStorage.
 * Defaults to "simple" if unset or on storage read failure.
 */
export async function getListsViewMode(): Promise<ListsViewMode> {
  try {
    const stored = await AsyncStorage.getItem(LISTS_VIEW_MODE_STORAGE_KEY);
    if (stored === 'simple' || stored === 'details') {
      return stored;
    }
    return 'simple';
  } catch (e) {
    console.error('Failed to read lists view mode preference', e);
    return 'simple';
  }
}

/**
 * Persists the preferred Lists screen view mode to AsyncStorage.
 */
export async function setListsViewMode(mode: ListsViewMode): Promise<void> {
  try {
    await AsyncStorage.setItem(LISTS_VIEW_MODE_STORAGE_KEY, mode);
  } catch (e) {
    console.error('Failed to save lists view mode preference', e);
  }
}

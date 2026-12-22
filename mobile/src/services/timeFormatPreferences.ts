import AsyncStorage from "@react-native-async-storage/async-storage";
import type { TimeFormatPreference } from "../shared/reminder-time";

/** App-wide time format preference, saved on this device only (defaults to "auto"). */
export const STORAGE_KEY_TIME_FORMAT = "SYNX_TIME_FORMAT_PREFERENCE";

let currentPreference: TimeFormatPreference = "auto";
let loadPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function isValidTimeFormatPreference(value: unknown): value is TimeFormatPreference {
  return value === "auto" || value === "24h" || value === "12h";
}

function emit(next: TimeFormatPreference) {
  currentPreference = next;
  listeners.forEach((listener) => listener());
}

/** Reads the saved time format setting once; later calls reuse the first read. */
export function loadTimeFormatPreference(): Promise<void> {
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const saved = await AsyncStorage.getItem(STORAGE_KEY_TIME_FORMAT);
        if (isValidTimeFormatPreference(saved)) {
          emit(saved);
        } else if (saved != null) {
          emit("auto");
        }
      } catch (e) {
        console.warn("[timeFormatPreferences] Failed to read time format setting:", e);
      }
    })();
  }
  return loadPromise;
}

export function getTimeFormatPreference(): TimeFormatPreference {
  return currentPreference;
}

export function subscribeTimeFormatPreference(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Sets the preferred time format on this device ("auto" | "24h" | "12h").
 * Updates subscribers right away; storage persistence is best effort.
 */
export async function setTimeFormatPreference(pref: TimeFormatPreference): Promise<void> {
  await loadTimeFormatPreference();
  const next: TimeFormatPreference = isValidTimeFormatPreference(pref) ? pref : "auto";
  emit(next);
  try {
    await AsyncStorage.setItem(STORAGE_KEY_TIME_FORMAT, next);
  } catch (e) {
    console.warn("[timeFormatPreferences] Failed to save time format setting:", e);
  }
}

/** Resets cached state back to defaults (intended for unit tests). */
export function resetTimeFormatPreferenceForTest(): void {
  loadPromise = null;
  currentPreference = "auto";
  listeners.clear();
}

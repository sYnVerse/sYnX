import AsyncStorage from "@react-native-async-storage/async-storage";
import { getCalendars } from "expo-localization";
import { AppState } from "react-native";
import type { TimeFormatPreference } from "../shared/reminder-time";

/** App-wide time format preference, saved on this device only (defaults to "auto"). */
export const STORAGE_KEY_TIME_FORMAT = "SYNX_TIME_FORMAT_PREFERENCE";

/** Device-local override to use the 24-hour clock in native time pickers while display is 12-hour. */
export const STORAGE_KEY_USE_24H_PICKER = "SYNX_USE_24H_PICKER";

let currentPreference: TimeFormatPreference = "auto";
let currentUse24HourPicker = false;
let currentSystemUses24Hour: boolean | null = null;
let systemUses24HourInitialized = false;
let loadPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function isValidTimeFormatPreference(value: unknown): value is TimeFormatPreference {
  return value === "auto" || value === "24h" || value === "12h";
}

function notifyListeners() {
  listeners.forEach((listener) => listener());
}

function emit(next: TimeFormatPreference) {
  currentPreference = next;
  notifyListeners();
}

function emitUse24HourPicker(next: boolean) {
  currentUse24HourPicker = next;
  notifyListeners();
}

/**
 * Reads the OS 24-hour clock setting via `expo-localization`.
 * Returns `null` when unavailable (e.g. unsupported web browser or older runtime).
 */
export function readSystemUses24HourClock(): boolean | null {
  try {
    const uses24 = getCalendars()?.[0]?.uses24hourClock;
    return typeof uses24 === "boolean" ? uses24 : null;
  } catch {
    return null;
  }
}

/** Cached OS 24-hour clock flag, lazily read once so the first render is accurate. */
export function getSystemUses24HourClock(): boolean | null {
  if (!systemUses24HourInitialized) {
    currentSystemUses24Hour = readSystemUses24HourClock();
    systemUses24HourInitialized = true;
  }
  return currentSystemUses24Hour;
}

/** Re-reads the OS 24-hour clock flag and notifies subscribers if it changed. */
export function refreshSystemUses24HourClock(): boolean | null {
  const next = readSystemUses24HourClock();
  const changed = systemUses24HourInitialized && next !== currentSystemUses24Hour;
  currentSystemUses24Hour = next;
  systemUses24HourInitialized = true;
  if (changed) {
    notifyListeners();
  }
  return next;
}

/**
 * Watches app foreground transitions so changing the OS 24-hour clock setting
 * updates "auto" mode immediately upon returning to the app.
 */
export function startSystemTimeFormatListener(): () => void {
  refreshSystemUses24HourClock();
  if (typeof AppState?.addEventListener !== "function") {
    return () => {};
  }
  const sub = AppState.addEventListener("change", (state) => {
    if (state === "active") {
      refreshSystemUses24HourClock();
    }
  });
  return () => {
    sub?.remove?.();
  };
}

/** Reads the saved time format and picker override settings once; later calls reuse the first read. */
export function loadTimeFormatPreference(): Promise<void> {
  if (!loadPromise) {
    loadPromise = (async () => {
      refreshSystemUses24HourClock();
      try {
        const [savedFormat, savedPicker] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEY_TIME_FORMAT),
          AsyncStorage.getItem(STORAGE_KEY_USE_24H_PICKER),
        ]);
        const nextFormat: TimeFormatPreference = isValidTimeFormatPreference(savedFormat)
          ? savedFormat
          : "auto";
        const nextPicker = savedPicker === "true";
        const changed =
          nextFormat !== currentPreference || nextPicker !== currentUse24HourPicker;
        currentPreference = nextFormat;
        currentUse24HourPicker = nextPicker;
        if (changed) {
          notifyListeners();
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

export function getUse24HourPickerPreference(): boolean {
  return currentUse24HourPicker;
}

export function subscribeTimeFormatPreference(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function subscribeUse24HourPickerPreference(listener: () => void): () => void {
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

/**
 * Sets whether native time pickers should use the 24-hour clock when display format is 12-hour.
 * Updates subscribers right away; storage persistence is best effort.
 */
export async function setUse24HourPickerPreference(enabled: boolean): Promise<void> {
  await loadTimeFormatPreference();
  const next = enabled === true;
  emitUse24HourPicker(next);
  try {
    await AsyncStorage.setItem(STORAGE_KEY_USE_24H_PICKER, next ? "true" : "false");
  } catch (e) {
    console.warn("[timeFormatPreferences] Failed to save 24-hour picker setting:", e);
  }
}

/** Resets cached state back to defaults (intended for unit tests). */
export function resetTimeFormatPreferenceForTest(): void {
  loadPromise = null;
  currentPreference = "auto";
  currentUse24HourPicker = false;
  currentSystemUses24Hour = null;
  systemUses24HourInitialized = false;
  listeners.clear();
}

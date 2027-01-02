import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Updates from 'expo-updates';

/** Per-device On-Device AI preference (never synced to cloud). */
export const STORAGE_KEY_ON_DEVICE_AI = 'SYNX_ON_DEVICE_AI_ENABLED';

/**
 * Preview builds (and local dev builds) enable on-device AI by default so
 * supported devices can test Gemini Nano / Apple Foundation Models right away.
 * Production builds stay opt-in until the user enables the toggle.
 */
export function resolveDefaultOnDeviceAiEnabled(
  channel: string | null | undefined = Updates.channel,
  isDev: boolean = typeof __DEV__ !== 'undefined' ? __DEV__ : false,
): boolean {
  if (isDev) return true;
  return (channel ?? '').trim().toLowerCase() === 'preview';
}

let currentEnabled = resolveDefaultOnDeviceAiEnabled();
let loadPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(next: boolean): void {
  currentEnabled = next;
  listeners.forEach((listener) => listener());
}

/** Reads the saved On-Device AI setting once; later calls reuse the first read. */
export function loadOnDeviceAiPreferences(): Promise<void> {
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const saved = await AsyncStorage.getItem(STORAGE_KEY_ON_DEVICE_AI);
        if (saved === 'true' || saved === 'false') {
          emit(saved === 'true');
        }
      } catch {
        // Keep default without leaking details.
      }
    })();
  }
  return loadPromise;
}

export function getOnDeviceAiEnabled(): boolean {
  return currentEnabled;
}

export function subscribeOnDeviceAiPreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Updates the On-Device AI toggle on this device immediately and persists it locally. */
export async function setOnDeviceAiEnabled(enabled: boolean): Promise<void> {
  await loadOnDeviceAiPreferences();
  emit(enabled);
  try {
    await AsyncStorage.setItem(STORAGE_KEY_ON_DEVICE_AI, enabled ? 'true' : 'false');
  } catch {
    // Best-effort local persistence.
  }
}

/** Resets cached state back to defaults (for unit tests). */
export function resetOnDeviceAiPreferencesForTest(defaultEnabled?: boolean): void {
  loadPromise = null;
  currentEnabled = defaultEnabled ?? resolveDefaultOnDeviceAiEnabled();
  listeners.clear();
}

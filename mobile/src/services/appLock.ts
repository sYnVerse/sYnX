import AsyncStorage from "@react-native-async-storage/async-storage";
import * as LocalAuthentication from "expo-local-authentication";

const APP_LOCK_ENABLED_KEY = "@synx_app_lock_enabled";
const UNAVAILABLE_REASON =
  "Set up biometrics or a device screen lock (PIN/pattern) in your device settings to enable App Lock.";

export const APP_LOCK_GRACE_PERIOD_MS = 30_000;

const enabledListeners = new Set<(enabled: boolean) => void>();
let pauseCount = 0;

/**
 * Read the per-device App Lock preference from AsyncStorage (defaults to false).
 */
export async function getAppLockEnabled(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(APP_LOCK_ENABLED_KEY);
    return raw === "true";
  } catch {
    return false;
  }
}

/**
 * Persist the per-device App Lock preference and notify subscribers immediately.
 */
export async function setAppLockEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(APP_LOCK_ENABLED_KEY, enabled ? "true" : "false");
  for (const listener of enabledListeners) {
    listener(enabled);
  }
}

/**
 * Subscribe to changes in the App Lock enabled preference.
 */
export function subscribeAppLockEnabled(listener: (enabled: boolean) => void): () => void {
  enabledListeners.add(listener);
  return () => {
    enabledListeners.delete(listener);
  };
}

/**
 * Increment the reference-counted pause state so external flows (e.g. OAuth browser)
 * do not trigger App Lock when returning to the foreground.
 */
export function pauseAppLock(): void {
  pauseCount += 1;
}

/**
 * Decrement the reference-counted pause state, clamped at 0.
 */
export function resumeAppLock(): void {
  pauseCount = Math.max(0, pauseCount - 1);
}

/**
 * Whether App Lock is currently paused.
 */
export function isAppLockPaused(): boolean {
  return pauseCount > 0;
}

/**
 * Pure helper determining whether returning to the foreground should lock the app.
 */
export function shouldLockOnForeground(params: {
  enabled: boolean;
  isAuthenticated: boolean;
  isPaused: boolean;
  backgroundedAt: number | null;
  now: number;
  gracePeriodMs?: number;
}): boolean {
  const { enabled, isAuthenticated, isPaused, backgroundedAt, now, gracePeriodMs } = params;
  if (!enabled || !isAuthenticated || isPaused || backgroundedAt == null) {
    return false;
  }
  return now - backgroundedAt >= (gracePeriodMs ?? APP_LOCK_GRACE_PERIOD_MS);
}

/**
 * Query device hardware and enrollment status to determine if App Lock can be enabled.
 */
export async function getAppLockAvailability(): Promise<{
  available: boolean;
  hasHardware: boolean;
  isEnrolled: boolean;
  reason?: string;
}> {
  try {
    const [hasHardware, isEnrolled, enrolledLevel] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.getEnrolledLevelAsync(),
    ]);

    const available =
      (hasHardware && isEnrolled) ||
      enrolledLevel !== LocalAuthentication.SecurityLevel.NONE;

    if (!available) {
      return {
        available: false,
        hasHardware,
        isEnrolled,
        reason: UNAVAILABLE_REASON,
      };
    }

    return {
      available: true,
      hasHardware,
      isEnrolled,
    };
  } catch {
    return {
      available: false,
      hasHardware: false,
      isEnrolled: false,
      reason: UNAVAILABLE_REASON,
    };
  }
}

const CANCEL_ERROR_CODES = new Set(["user_cancel", "system_cancel", "app_cancel"]);
const LOCKOUT_ERROR_CODES = new Set(["lockout", "lockout_permanent"]);

/**
 * Prompt the user for biometric or device-credential authentication.
 */
export async function authenticateAppLock(
  promptMessage = "Unlock sYnX"
): Promise<{ success: boolean; cancelled?: boolean; error?: string }> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      disableDeviceFallback: false,
      cancelLabel: "Cancel",
    });

    if (result.success) {
      return { success: true };
    }

    if (CANCEL_ERROR_CODES.has(result.error)) {
      return {
        success: false,
        cancelled: true,
        error: "Authentication cancelled",
      };
    }

    if (LOCKOUT_ERROR_CODES.has(result.error)) {
      return {
        success: false,
        cancelled: false,
        error: "Too many attempts. Try again or use your device PIN.",
      };
    }

    return {
      success: false,
      cancelled: false,
      error: "Authentication failed. Please try again.",
    };
  } catch {
    return {
      success: false,
      cancelled: false,
      error: "Authentication failed. Please try again.",
    };
  }
}

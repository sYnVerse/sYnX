import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';
import {
  deleteProtectedItemAsync,
  getProtectedItemWithResultAsync,
  getSecureStoreAuthCapability,
  setProtectedItemWithResultAsync,
  type ProtectedItemFailureKind,
} from './secureStoreAuth';

const APP_LOCK_ENABLED_KEY = '@synx_app_lock_enabled';
const APP_LOCK_SENTINEL_KEY = 'synx_app_lock_sentinel';
const APP_LOCK_SENTINEL_VALUE = '1';
const APP_LOCK_KEYCHAIN_SERVICE = 'synx_app_lock';
const UNAVAILABLE_REASON =
  'Set up biometrics or a device screen lock (PIN/pattern) in your device settings to enable App Lock.';
const KEY_INVALIDATED_MESSAGE =
  'Your device screen lock changed or was removed. App Lock has been turned off.';
const CANCELLED_MESSAGE = 'Authentication cancelled';
const LOCKOUT_MESSAGE = 'Too many attempts. Try again or use your device PIN.';
const GENERIC_ERROR_MESSAGE = 'Authentication failed. Please try again.';

export const APP_LOCK_GRACE_PERIOD_MS = 30_000;

export type AppLockAuthMethod =
  | 'biometrics_or_device_credentials'
  | 'biometrics'
  | 'device_credentials'
  | 'none';

export interface AppLockAvailability {
  available: boolean;
  hasHardware: boolean;
  isEnrolled: boolean;
  canUseBiometrics: boolean;
  /** True when `expo-secure-store` `deviceCredentials` auth is supported (Android API 30+ / iOS). */
  canUseDeviceCredentials: boolean;
  authMethod: AppLockAuthMethod;
  reason?: string;
}

export type AppLockAuthIntent = 'unlock' | 'enable' | 'disable';

export interface AppLockAuthResult {
  success: boolean;
  cancelled?: boolean;
  recovered?: boolean;
  keyInvalidated?: boolean;
  /** True when recovery already persisted `setAppLockEnabled(false)` (e.g. device screen lock removed). */
  appLockDisabled?: boolean;
  error?: string;
}

const enabledListeners = new Set<(enabled: boolean) => void>();
let pauseCount = 0;

const SUBTITLE_BY_METHOD: Record<AppLockAuthMethod, string> = {
  device_credentials: 'Require device PIN, pattern, or passcode when opening sYnX',
  biometrics: 'Require biometrics when opening sYnX',
  biometrics_or_device_credentials: 'Require biometrics or device PIN/passcode when opening sYnX',
  none: 'Require biometrics or device PIN/passcode when opening sYnX',
};

const GATE_SUBTITLE_BY_METHOD: Record<AppLockAuthMethod, string> = {
  device_credentials: 'Use your device PIN, pattern, or passcode to access your tasks',
  biometrics_or_device_credentials:
    'Use biometrics or your device PIN/passcode to access your tasks',
  biometrics: 'Use biometrics to access your tasks',
  none: 'Authenticate to access your tasks',
};

/**
 * Returns user-facing App Lock subtitle copy matching the device's available auth method.
 */
export function getAppLockSubtitle(authMethod?: AppLockAuthMethod): string {
  return SUBTITLE_BY_METHOD[authMethod ?? 'none'];
}

/**
 * Returns lock-screen prompt copy matching the device's available auth method.
 */
export function getAppLockGateSubtitle(authMethod?: AppLockAuthMethod): string {
  return GATE_SUBTITLE_BY_METHOD[authMethod ?? 'none'];
}

/**
 * Read the per-device App Lock preference from AsyncStorage (defaults to false).
 */
export async function getAppLockEnabled(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(APP_LOCK_ENABLED_KEY);
    return raw === 'true';
  } catch {
    return false;
  }
}

/**
 * Persist the per-device App Lock preference and notify subscribers immediately.
 */
export async function setAppLockEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(APP_LOCK_ENABLED_KEY, enabled ? 'true' : 'false');
  if (!enabled) {
    await deleteProtectedItemAsync(APP_LOCK_SENTINEL_KEY, {
      keychainService: APP_LOCK_KEYCHAIN_SERVICE,
    });
  }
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

async function readLocalAuthState(): Promise<{
  hasHardware: boolean;
  isEnrolled: boolean;
  enrolledLevel: LocalAuthentication.SecurityLevel;
}> {
  try {
    const [hasHardware, isEnrolled, enrolledLevel] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.getEnrolledLevelAsync(),
    ]);
    return { hasHardware, isEnrolled, enrolledLevel };
  } catch {
    return {
      hasHardware: false,
      isEnrolled: false,
      enrolledLevel: LocalAuthentication.SecurityLevel.NONE,
    };
  }
}

function resolveAuthMethod(
  canUseBiometrics: boolean,
  canUseDeviceCredentials: boolean,
  hasLocalDeviceSecret: boolean,
): AppLockAuthMethod {
  if (canUseBiometrics && canUseDeviceCredentials) {
    return 'biometrics_or_device_credentials';
  }
  if (canUseBiometrics) {
    return 'biometrics';
  }
  if (canUseDeviceCredentials || hasLocalDeviceSecret) {
    return 'device_credentials';
  }
  return 'none';
}

/**
 * Query both LocalAuthentication and SecureStore device-credential capability
 * to determine if App Lock can be enabled and which auth methods are available.
 */
export async function getAppLockAvailability(): Promise<AppLockAvailability> {
  const [localAuth, secureStore] = await Promise.all([
    readLocalAuthState(),
    getSecureStoreAuthCapability(),
  ]);

  const hasLocalBiometrics =
    (localAuth.hasHardware && localAuth.isEnrolled) ||
    localAuth.enrolledLevel === LocalAuthentication.SecurityLevel.BIOMETRIC_WEAK ||
    localAuth.enrolledLevel === LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG;
  const hasLocalDeviceSecret = localAuth.enrolledLevel === LocalAuthentication.SecurityLevel.SECRET;

  const canUseBiometrics = hasLocalBiometrics || secureStore.canUseBiometrics;
  const canUseDeviceCredentials = secureStore.available && secureStore.canUseDeviceCredentials;
  const authMethod = resolveAuthMethod(
    canUseBiometrics,
    canUseDeviceCredentials,
    hasLocalDeviceSecret,
  );
  const available = authMethod !== 'none';

  return {
    available,
    hasHardware: localAuth.hasHardware,
    isEnrolled: localAuth.isEnrolled,
    canUseBiometrics,
    canUseDeviceCredentials,
    authMethod,
    ...(available ? {} : { reason: UNAVAILABLE_REASON }),
  };
}

const CANCEL_ERROR_CODES = new Set(['user_cancel', 'system_cancel', 'app_cancel']);
const LOCKOUT_ERROR_CODES = new Set(['lockout', 'lockout_permanent']);
const MISSING_CREDENTIALS_ERROR_CODES = new Set([
  'not_enrolled',
  'passcode_not_set',
  'not_available',
]);

function mapProtectedFailure(kind: ProtectedItemFailureKind): AppLockAuthResult {
  if (kind === 'cancelled') {
    return { success: false, cancelled: true, error: CANCELLED_MESSAGE };
  }
  if (kind === 'lockout') {
    return { success: false, cancelled: false, error: LOCKOUT_MESSAGE };
  }
  if (kind === 'unavailable') {
    return { success: false, cancelled: false, error: UNAVAILABLE_REASON };
  }
  return { success: false, cancelled: false, error: GENERIC_ERROR_MESSAGE };
}

async function authenticateWithLocalAuth(promptMessage: string): Promise<
  | AppLockAuthResult
  | {
      success: false;
      missingCredentials: true;
      error: string;
    }
> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      disableDeviceFallback: false,
      cancelLabel: 'Cancel',
    });

    if (result.success) {
      return { success: true };
    }
    if (CANCEL_ERROR_CODES.has(result.error)) {
      return { success: false, cancelled: true, error: CANCELLED_MESSAGE };
    }
    if (LOCKOUT_ERROR_CODES.has(result.error)) {
      return { success: false, cancelled: false, error: LOCKOUT_MESSAGE };
    }
    if (MISSING_CREDENTIALS_ERROR_CODES.has(result.error)) {
      return { success: false, missingCredentials: true, error: UNAVAILABLE_REASON };
    }
    return { success: false, cancelled: false, error: GENERIC_ERROR_MESSAGE };
  } catch {
    return { success: false, cancelled: false, error: GENERIC_ERROR_MESSAGE };
  }
}

async function clearAppLockSentinel(): Promise<void> {
  await deleteProtectedItemAsync(APP_LOCK_SENTINEL_KEY, {
    keychainService: APP_LOCK_KEYCHAIN_SERVICE,
  });
}

async function handleMissingCredentials(
  intent: AppLockAuthIntent,
  keyInvalidated = false,
): Promise<AppLockAuthResult> {
  if (intent !== 'enable' && (await getAppLockEnabled())) {
    await setAppLockEnabled(false);
    return {
      success: true,
      recovered: true,
      keyInvalidated: true,
      appLockDisabled: true,
      error: KEY_INVALIDATED_MESSAGE,
    };
  }
  return {
    success: false,
    cancelled: false,
    ...(keyInvalidated ? { keyInvalidated: true } : {}),
    error: UNAVAILABLE_REASON,
  };
}

async function fallbackRecoverWithLocalAuth(
  promptMessage: string,
  intent: AppLockAuthIntent,
): Promise<AppLockAuthResult> {
  await clearAppLockSentinel();
  const fallback = await authenticateWithLocalAuth(promptMessage);

  if ('missingCredentials' in fallback) {
    return handleMissingCredentials(intent, true);
  }
  if (!fallback.success) {
    return fallback;
  }

  // On iOS, creating a new SecureStore entry does not prompt, so re-seed silently.
  // On Android, writing with requireAuthentication prompts immediately; skip to avoid double-prompting.
  if (intent !== 'disable' && Platform.OS === 'ios') {
    await setProtectedItemWithResultAsync(APP_LOCK_SENTINEL_KEY, APP_LOCK_SENTINEL_VALUE, {
      authenticationPrompt: promptMessage,
      keychainService: APP_LOCK_KEYCHAIN_SERVICE,
    });
  }
  return { success: true, recovered: true, keyInvalidated: true };
}

async function recoverMissingOrInvalidatedKey(
  promptMessage: string,
  intent: AppLockAuthIntent,
): Promise<AppLockAuthResult> {
  if (Platform.OS === 'android' && intent === 'unlock') {
    const writeFailure = await writeAppLockSentinelWithRetry(promptMessage);
    if (!writeFailure) {
      return { success: true, recovered: true, keyInvalidated: true };
    }
    if (writeFailure === 'unavailable' || writeFailure === 'invalidated') {
      return fallbackRecoverWithLocalAuth(promptMessage, intent);
    }
    return mapProtectedFailure(writeFailure);
  }

  return fallbackRecoverWithLocalAuth(promptMessage, intent);
}

async function writeAppLockSentinelWithRetry(
  promptMessage: string,
): Promise<ProtectedItemFailureKind | null> {
  const options = {
    authenticationPrompt: promptMessage,
    keychainService: APP_LOCK_KEYCHAIN_SERVICE,
  };
  const written = await setProtectedItemWithResultAsync(
    APP_LOCK_SENTINEL_KEY,
    APP_LOCK_SENTINEL_VALUE,
    options,
  );
  if (written.ok) return null;
  if (written.kind !== 'invalidated') return written.kind;

  await clearAppLockSentinel();
  const retry = await setProtectedItemWithResultAsync(
    APP_LOCK_SENTINEL_KEY,
    APP_LOCK_SENTINEL_VALUE,
    options,
  );
  return retry.ok ? null : retry.kind;
}

async function enableWithDeviceCredentials(promptMessage: string): Promise<AppLockAuthResult> {
  // On iOS, clear any stale Keychain sentinel surviving reinstall so SecItemUpdate does not double-prompt.
  if (Platform.OS === 'ios') {
    await clearAppLockSentinel();
  }
  const writeFailure = await writeAppLockSentinelWithRetry(promptMessage);
  if (writeFailure) {
    return mapProtectedFailure(writeFailure);
  }

  // On iOS, creating a new SecureStore entry does not prompt; verify immediately.
  if (Platform.OS === 'ios') {
    const verify = await getProtectedItemWithResultAsync(APP_LOCK_SENTINEL_KEY, {
      authenticationPrompt: promptMessage,
      keychainService: APP_LOCK_KEYCHAIN_SERVICE,
    });
    if (!verify.ok) {
      await clearAppLockSentinel();
      return mapProtectedFailure(verify.kind);
    }
  }
  return { success: true };
}

async function authenticateWithDeviceCredentials(
  promptMessage: string,
  intent: AppLockAuthIntent,
): Promise<AppLockAuthResult> {
  if (intent === 'enable') {
    return enableWithDeviceCredentials(promptMessage);
  }

  const read = await getProtectedItemWithResultAsync(APP_LOCK_SENTINEL_KEY, {
    authenticationPrompt: promptMessage,
    keychainService: APP_LOCK_KEYCHAIN_SERVICE,
  });
  if (!read.ok) {
    return read.kind === 'invalidated'
      ? recoverMissingOrInvalidatedKey(promptMessage, intent)
      : mapProtectedFailure(read.kind);
  }
  return read.value === null
    ? recoverMissingOrInvalidatedKey(promptMessage, intent)
    : { success: true };
}

/**
 * Prompt the user for biometric or device-credential authentication.
 * Uses `expo-local-authentication` when biometrics are available, and falls back
 * to `expo-secure-store` `requireAuthentication: 'deviceCredentials'` on
 * PIN/pattern/password-only devices (Android API 30+).
 */
export async function authenticateAppLock(
  promptMessage = 'Unlock sYnX',
  options?: { intent?: AppLockAuthIntent; availability?: AppLockAvailability },
): Promise<AppLockAuthResult> {
  const intent: AppLockAuthIntent = options?.intent ?? 'unlock';
  const availability = options?.availability ?? (await getAppLockAvailability());

  if (!availability.available) {
    return handleMissingCredentials(intent);
  }

  if (!availability.canUseBiometrics && availability.canUseDeviceCredentials) {
    return authenticateWithDeviceCredentials(promptMessage, intent);
  }

  const result = await authenticateWithLocalAuth(promptMessage);
  return 'missingCredentials' in result ? handleMissingCredentials(intent) : result;
}

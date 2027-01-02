import * as SecureStore from 'expo-secure-store';

export interface SecureStoreAuthCapability {
  available: boolean;
  canUseDeviceCredentials: boolean;
  canUseBiometrics: boolean;
}

export interface ProtectedSecureStoreOptions {
  authenticationPrompt?: string;
  keychainService?: string;
  requireConfirmation?: boolean;
}

export type ProtectedItemFailureKind =
  | 'cancelled'
  | 'lockout'
  | 'invalidated'
  | 'unavailable'
  | 'error';

export type ProtectedWriteResult =
  | { ok: true }
  | { ok: false; kind: ProtectedItemFailureKind; message?: string };

export type ProtectedReadResult =
  | { ok: true; value: string | null }
  | { ok: false; kind: ProtectedItemFailureKind; message?: string };

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return '';
}

const ERROR_PATTERNS: ReadonlyArray<{
  kind: Exclude<ProtectedItemFailureKind, 'unavailable' | 'error'>;
  tokens: readonly string[];
}> = [
  { kind: 'cancelled', tokens: ['cancel', 'dismiss', 'negative button', 'code: 5)'] },
  { kind: 'lockout', tokens: ['lockout', 'too many attempts'] },
  {
    kind: 'invalidated',
    tokens: ['invalidat', 'keypermanentlyinvalidated', 'no such key', 'key not found'],
  },
];

/**
 * Classifies native `expo-secure-store` authentication errors so callers can
 * distinguish user cancellation, lockout, and invalidated keystore keys.
 */
export function classifySecureStoreAuthError(err: unknown): {
  kind: Exclude<ProtectedItemFailureKind, 'unavailable'>;
  message: string;
} {
  const message = extractErrorMessage(err);
  const lower = message.toLowerCase();
  const match = ERROR_PATTERNS.find((pattern) =>
    pattern.tokens.some((token) => lower.includes(token)),
  );
  return { kind: match?.kind ?? 'error', message };
}

/**
 * Checks whether SecureStore and device-credential authentication
 * (biometrics with PIN/pattern/password fallback, Android API 30+) are available.
 */
export async function getSecureStoreAuthCapability(): Promise<SecureStoreAuthCapability> {
  try {
    const available = await SecureStore.isAvailableAsync();
    if (!available) {
      return {
        available: false,
        canUseDeviceCredentials: false,
        canUseBiometrics: false,
      };
    }

    const canUseDeviceCredentials =
      typeof SecureStore.canUseDeviceCredentialsAuthentication === 'function'
        ? SecureStore.canUseDeviceCredentialsAuthentication()
        : false;
    const canUseBiometrics =
      typeof SecureStore.canUseBiometricAuthentication === 'function'
        ? SecureStore.canUseBiometricAuthentication()
        : false;

    return {
      available: true,
      canUseDeviceCredentials,
      canUseBiometrics,
    };
  } catch {
    return {
      available: false,
      canUseDeviceCredentials: false,
      canUseBiometrics: false,
    };
  }
}

/**
 * Builds Expo SDK 59 `SecureStoreOptions` preferring `'deviceCredentials'`
 * so devices with only PIN/pattern/password work seamlessly alongside biometrics.
 */
export function buildDeviceCredentialSecureStoreOptions(
  options?: ProtectedSecureStoreOptions,
): SecureStore.SecureStoreOptions {
  return {
    requireAuthentication: 'deviceCredentials',
    ...(options?.authenticationPrompt
      ? { authenticationPrompt: options.authenticationPrompt }
      : {}),
    ...(options?.keychainService ? { keychainService: options.keychainService } : {}),
    ...(options?.requireConfirmation !== undefined
      ? { requireConfirmation: options.requireConfirmation }
      : {}),
  };
}

async function runProtectedOperation<T>(
  operation: (storeOptions: SecureStore.SecureStoreOptions) => Promise<T>,
  options?: ProtectedSecureStoreOptions,
): Promise<
  { ok: true; value: T } | { ok: false; kind: ProtectedItemFailureKind; message?: string }
> {
  const capability = await getSecureStoreAuthCapability();
  if (!capability.available || !capability.canUseDeviceCredentials) {
    return { ok: false, kind: 'unavailable' };
  }

  try {
    const value = await operation(buildDeviceCredentialSecureStoreOptions(options));
    return { ok: true, value };
  } catch (err) {
    const { kind, message } = classifySecureStoreAuthError(err);
    return { ok: false, kind, message };
  }
}

/**
 * Stores a secret protected by device credentials and reports the classified outcome.
 */
export async function setProtectedItemWithResultAsync(
  key: string,
  value: string,
  options?: ProtectedSecureStoreOptions,
): Promise<ProtectedWriteResult> {
  const result = await runProtectedOperation(
    (storeOptions) => SecureStore.setItemAsync(key, value, storeOptions),
    options,
  );
  return result.ok ? { ok: true } : result;
}

/**
 * Stores a secret protected by device credentials (biometric or PIN/pattern/password fallback).
 * Returns false if device-credential protection is unavailable or the user cancels auth.
 */
export async function setProtectedItemAsync(
  key: string,
  value: string,
  options?: ProtectedSecureStoreOptions,
): Promise<boolean> {
  return (await setProtectedItemWithResultAsync(key, value, options)).ok;
}

/**
 * Reads a secret protected by device credentials and reports the classified outcome.
 */
export async function getProtectedItemWithResultAsync(
  key: string,
  options?: ProtectedSecureStoreOptions,
): Promise<ProtectedReadResult> {
  return runProtectedOperation(
    (storeOptions) => SecureStore.getItemAsync(key, storeOptions),
    options,
  );
}

/**
 * Reads a secret protected by device credentials (biometric or PIN/pattern/password fallback).
 * Returns null if missing, unavailable, invalidated, or authentication was cancelled.
 */
export async function getProtectedItemAsync(
  key: string,
  options?: ProtectedSecureStoreOptions,
): Promise<string | null> {
  const result = await getProtectedItemWithResultAsync(key, options);
  return result.ok ? result.value : null;
}

/**
 * Best-effort removal of a protected SecureStore entry (e.g. when disabling App Lock
 * or clearing an invalidated key).
 */
export async function deleteProtectedItemAsync(
  key: string,
  options?: ProtectedSecureStoreOptions,
): Promise<boolean> {
  try {
    const available = await SecureStore.isAvailableAsync();
    if (!available) return false;
    await SecureStore.deleteItemAsync(key, buildDeviceCredentialSecureStoreOptions(options));
    return true;
  } catch {
    return false;
  }
}

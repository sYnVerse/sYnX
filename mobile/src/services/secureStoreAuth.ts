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

/**
 * Stores a secret protected by device credentials (biometric or PIN/pattern/password fallback).
 * Returns false if device-credential protection is unavailable or the user cancels auth.
 */
export async function setProtectedItemAsync(
  key: string,
  value: string,
  options?: ProtectedSecureStoreOptions,
): Promise<boolean> {
  const capability = await getSecureStoreAuthCapability();
  if (!capability.available || !capability.canUseDeviceCredentials) {
    return false;
  }

  try {
    await SecureStore.setItemAsync(key, value, buildDeviceCredentialSecureStoreOptions(options));
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads a secret protected by device credentials (biometric or PIN/pattern/password fallback).
 * Returns null if missing, unavailable, invalidated, or authentication was cancelled.
 */
export async function getProtectedItemAsync(
  key: string,
  options?: ProtectedSecureStoreOptions,
): Promise<string | null> {
  const capability = await getSecureStoreAuthCapability();
  if (!capability.available || !capability.canUseDeviceCredentials) {
    return null;
  }

  try {
    return await SecureStore.getItemAsync(key, buildDeviceCredentialSecureStoreOptions(options));
  } catch {
    return null;
  }
}

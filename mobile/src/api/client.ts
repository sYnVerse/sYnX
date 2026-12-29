import axios, { AxiosHeaders, type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as Updates from 'expo-updates';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import {
  API_ENDPOINTS,
  X_SYNX_CLIENT_ID_HEADER,
  X_SYNX_DEVICE_ID_HEADER,
  type OverdueRescheduleTarget,
} from '../shared';
import { dispatchMobileApi } from './dispatchMobileApi';
import { MOBILE_APP_VERSION } from '../shared/mobile-version';
import {
  MOBILE_ACCESS_TOKEN_KEY,
  MOBILE_REFRESH_TOKEN_KEY,
  MOBILE_SESSION_ID_KEY,
  MOBILE_ACCOUNTS_STORE_KEY,
  createEmptyMobileAccountStore,
  createSessionRefreshController,
  formatShortAccountId,
  parseMobileAccountStore,
  refreshTokenPair,
  serializeMobileAccountStore,
  shouldSignOutAfterRefreshFailure,
  tryDecodeMobileJwtUser,
  updateMobileAccountTokens,
  type MobileAccountStore,
  type RefreshResult,
  type SessionTokenStore,
} from '../shared/mobile-session';
import { getRuntimeDevTestAuthConfig } from './devTestAuth';

const devTestAuthConfig = getRuntimeDevTestAuthConfig();
export const DEV_TEST_AUTH_ENABLED = devTestAuthConfig.enabled;
export const API_BASE_URL = devTestAuthConfig.apiBaseUrl;
export const OPENAUTH_ISSUER = 'https://auth.christran.io';
export const OPENAUTH_CLIENT_ID = 'synx';
export const OPENAUTH_TOKEN_ENDPOINT = `${OPENAUTH_ISSUER}/token`;

/** @deprecated Prefer MOBILE_ACCESS_TOKEN_KEY — kept for existing imports */
export const TOKEN_KEY = MOBILE_ACCESS_TOKEN_KEY;
export const REFRESH_TOKEN_KEY = MOBILE_REFRESH_TOKEN_KEY;
/** FCM/device push token — distinct from the OAuth access token */
export const DEVICE_PUSH_TOKEN_KEY = 'synx_device_push_token';
/** Stable per-install device identifier for multi-device sync and push exclusion */
export const DEVICE_ID_KEY = 'synx_device_id';

let cachedDeviceId: string | null = null;
let deviceIdInflight: Promise<string | null> | null = null;
let processSyncClientId: string | null = null;

type NetworkStatusListener = (isOnline: boolean) => void;
const networkStatusListeners = new Set<NetworkStatusListener>();
let lastMobileOnlineStatus = true;

export function getMobileOnlineStatus(): boolean {
  return lastMobileOnlineStatus;
}

export function subscribeMobileNetworkStatus(listener: NetworkStatusListener): () => void {
  networkStatusListeners.add(listener);
  return () => {
    networkStatusListeners.delete(listener);
  };
}

export function emitMobileNetworkStatus(isOnline: boolean): void {
  lastMobileOnlineStatus = isOnline;
  for (const listener of networkStatusListeners) {
    try {
      listener(isOnline);
    } catch {
      // Ignore listener errors
    }
  }
}

export function getMobileSyncClientId(): string {
  if (!processSyncClientId) {
    processSyncClientId = generateDeviceId();
  }
  return processSyncClientId;
}

export function buildSyncWsBaseUrl(): string {
  if (API_BASE_URL.startsWith('https://')) {
    return `wss://${API_BASE_URL.slice('https://'.length).replace(/\/+$/, '')}`;
  }
  if (API_BASE_URL.startsWith('http://')) {
    return `ws://${API_BASE_URL.slice('http://'.length).replace(/\/+$/, '')}`;
  }
  return API_BASE_URL.replace(/\/+$/, '');
}

export async function getActiveBearerToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY);
  } catch {
    return null;
  }
}

function generateDeviceId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // Hermes does not expose crypto.randomUUID by default; keep this JS UUID v4 fallback
  // instead of adding a native crypto dependency so the Expo native fingerprint stays intact.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function getOrCreateDeviceId(): Promise<string | null> {
  if (cachedDeviceId) return cachedDeviceId;
  if (!deviceIdInflight) {
    deviceIdInflight = (async () => {
      let existing: string | null = null;
      try {
        existing = await SecureStore.getItemAsync(DEVICE_ID_KEY);
      } catch {
        // Do not overwrite an existing stored device ID or cache null on transient SecureStore failures;
        // returning null lets the next call retry reading SecureStore.
        return null;
      }
      if (existing && existing.trim().length > 0) {
        cachedDeviceId = existing.trim();
        return cachedDeviceId;
      }
      const nextId = generateDeviceId();
      cachedDeviceId = nextId;
      try {
        await SecureStore.setItemAsync(DEVICE_ID_KEY, nextId);
      } catch {
        // Best-effort persistence; keep in-memory ID for this session.
      }
      return nextId;
    })().finally(() => {
      deviceIdInflight = null;
    });
  }
  return deviceIdInflight;
}

declare module 'axios' {
  interface AxiosRequestConfig {
    /**
     * Skip the 401 refresh / sign-out handling below. Used by requests that run
     * during sign-out (push token unregister), so a 401 can never start a
     * sign-out → request → 401 loop.
     */
    skipAuthRefresh?: boolean;
  }
}

type RetriableConfig = InternalAxiosRequestConfig & {
  retryAttempted?: boolean;
  accountUserId?: string | null;
};

function readErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object' || !('response' in err)) return undefined;
  const response = err.response;
  if (!response || typeof response !== 'object' || !('status' in response)) return undefined;
  return typeof response.status === 'number' ? response.status : undefined;
}

function readLegacyConstantsVersion(constants: unknown): LegacyConstantsVersion {
  if (!constants || typeof constants !== 'object') return {};
  const nativeAppVersion =
    'nativeAppVersion' in constants && typeof constants.nativeAppVersion === 'string'
      ? constants.nativeAppVersion
      : null;
  const nativeBuildVersion =
    'nativeBuildVersion' in constants && typeof constants.nativeBuildVersion === 'string'
      ? constants.nativeBuildVersion
      : null;
  return { nativeAppVersion, nativeBuildVersion };
}

function readUpgradeRequiredPayload(data: unknown): {
  code?: string;
  message?: string;
  downloadUrl?: string;
  isBlocking?: boolean;
} {
  if (!data || typeof data !== 'object') return {};
  return {
    code: 'code' in data && typeof data.code === 'string' ? data.code : undefined,
    message: 'message' in data && typeof data.message === 'string' ? data.message : undefined,
    downloadUrl:
      'downloadUrl' in data && typeof data.downloadUrl === 'string' ? data.downloadUrl : undefined,
    isBlocking:
      'isBlocking' in data && typeof data.isBlocking === 'boolean' ? data.isBlocking : undefined,
  };
}

export async function readMobileAccountStore(): Promise<MobileAccountStore> {
  try {
    const raw = await SecureStore.getItemAsync(MOBILE_ACCOUNTS_STORE_KEY);
    return parseMobileAccountStore(raw);
  } catch {
    return createEmptyMobileAccountStore();
  }
}

export async function writeMobileAccountStore(store: MobileAccountStore): Promise<void> {
  if (store.accounts.length === 0) {
    try {
      await SecureStore.deleteItemAsync(MOBILE_ACCOUNTS_STORE_KEY);
    } catch (error) {
      console.warn('Failed to delete mobile account store during sign-out:', error);
    }
    return;
  }
  await SecureStore.setItemAsync(MOBILE_ACCOUNTS_STORE_KEY, serializeMobileAccountStore(store));
}

let accountStoreLock: Promise<unknown> = Promise.resolve();

function withAccountStoreLock<T>(work: () => Promise<T>): Promise<T> {
  const run = accountStoreLock.then(work, work);
  accountStoreLock = run.catch(() => undefined);
  return run;
}

/**
 * Serializes read-modify-write operations on `MOBILE_ACCOUNTS_STORE_KEY`
 * so concurrent sign-in, account switch, sign-out, or background token refresh
 * cannot overwrite each other's changes.
 */
export async function mutateMobileAccountStore<T = MobileAccountStore>(
  mutator: (
    store: MobileAccountStore,
  ) => Promise<{ store: MobileAccountStore; result: T }> | { store: MobileAccountStore; result: T },
): Promise<T> {
  return withAccountStoreLock(async () => {
    const current = await readMobileAccountStore();
    const { store: nextStore, result } = await mutator(current);
    if (nextStore !== current) {
      await writeMobileAccountStore(nextStore);
    }
    return result;
  });
}

/**
 * Serializes read-modify-write token updates against `MOBILE_ACCOUNTS_STORE_KEY`
 * so concurrent refreshes or sign-ins cannot overwrite a freshly rotated token.
 */
export async function updateStoredMobileAccountTokens(
  accountUserId: string,
  patch: {
    accessToken?: string;
    refreshToken?: string | null;
    sessionId?: string | null;
  },
): Promise<MobileAccountStore> {
  return mutateMobileAccountStore((store) => {
    const nextStore = updateMobileAccountTokens(store, accountUserId, patch);
    return { store: nextStore, result: nextStore };
  });
}

export async function getActiveAccountId(): Promise<string | null> {
  const store = await readMobileAccountStore();
  if (store.activeUserId) {
    return store.activeUserId;
  }
  if (store.accounts.length > 0) {
    return null;
  }
  const token = await SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY).catch(() => null);
  return token ? (tryDecodeMobileJwtUser(token)?.userId ?? null) : null;
}

export async function syncActiveAccountTokenPatch(
  patch: {
    accessToken?: string;
    refreshToken?: string | null;
    sessionId?: string | null;
  },
  expectedAccountUserId?: string | null,
): Promise<boolean> {
  try {
    return await mutateMobileAccountStore<boolean>((store) => {
      if (!store.activeUserId) return { store, result: false };
      if (expectedAccountUserId && store.activeUserId !== expectedAccountUserId) {
        console.warn(
          `[auth:refresh] Dropping stale token patch for ${formatShortAccountId(expectedAccountUserId)} (active=${formatShortAccountId(store.activeUserId)})`,
        );
        return { store, result: false };
      }
      const nextStore = updateMobileAccountTokens(store, store.activeUserId, patch);
      return { store: nextStore, result: true };
    });
  } catch {
    return false;
  }
}

export const secureSessionStore: SessionTokenStore = {
  getAccessToken: () => SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY),
  getRefreshToken: () => SecureStore.getItemAsync(MOBILE_REFRESH_TOKEN_KEY),
  setAccessToken: async (token) => {
    await SecureStore.setItemAsync(MOBILE_ACCESS_TOKEN_KEY, token);
    await syncActiveAccountTokenPatch({ accessToken: token });
  },
  setRefreshToken: async (token) => {
    await SecureStore.setItemAsync(MOBILE_REFRESH_TOKEN_KEY, token);
    await syncActiveAccountTokenPatch({ refreshToken: token });
  },
  clearSessionTokens: async () => {
    await SecureStore.deleteItemAsync(MOBILE_ACCESS_TOKEN_KEY);
    await SecureStore.deleteItemAsync(MOBILE_REFRESH_TOKEN_KEY);
    await SecureStore.deleteItemAsync(MOBILE_SESSION_ID_KEY);
  },
};

export const sessionRefresh = createSessionRefreshController({
  store: secureSessionStore,
  tokenEndpoint: OPENAUTH_TOKEN_ENDPOINT,
  clientId: OPENAUTH_CLIENT_ID,
  getAccountId: getActiveAccountId,
  getRefreshTokenForAccount: async (accountId) => {
    return withAccountStoreLock(async () => {
      const store = await readMobileAccountStore();
      if (accountId) {
        if (store.accounts.length > 0) {
          if (store.activeUserId !== accountId) {
            return { active: false, refreshToken: null };
          }
          return {
            active: true,
            refreshToken: store.accounts.find((a) => a.userId === accountId)?.refreshToken ?? null,
          };
        }
        const currentTok = await SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY).catch(
          () => null,
        );
        const currentId = currentTok ? (tryDecodeMobileJwtUser(currentTok)?.userId ?? null) : null;
        if (currentId && currentId !== accountId) {
          return { active: false, refreshToken: null };
        }
      } else if (store.accounts.length > 0 && !store.activeUserId) {
        return { active: false, refreshToken: null };
      }
      const rt = await SecureStore.getItemAsync(MOBILE_REFRESH_TOKEN_KEY).catch(() => null);
      return { active: true, refreshToken: rt };
    });
  },
  commitTokens: async (tokens, rotatedRefreshToken, expectedAccountId) => {
    return mutateMobileAccountStore<boolean>(async (store) => {
      if (expectedAccountId) {
        if (store.accounts.length > 0 && store.activeUserId !== expectedAccountId) {
          if (rotatedRefreshToken && tokens.refreshToken) {
            console.warn(
              `[auth:refresh] Saving rotated token for inactive account ${formatShortAccountId(expectedAccountId)} (active=${formatShortAccountId(store.activeUserId)})`,
            );
            const nextStore = updateMobileAccountTokens(store, expectedAccountId, {
              accessToken: tokens.accessToken,
              refreshToken: tokens.refreshToken,
            });
            return { store: nextStore, result: false };
          }
          console.warn(
            `[auth:refresh] Dropping stale refresh tokens for ${formatShortAccountId(expectedAccountId)} (active=${formatShortAccountId(store.activeUserId)})`,
          );
          return { store, result: false };
        }
        if (store.accounts.length === 0) {
          const currentTok = await SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY).catch(
            () => null,
          );
          const currentId = currentTok
            ? (tryDecodeMobileJwtUser(currentTok)?.userId ?? null)
            : null;
          if (currentId && currentId !== expectedAccountId) {
            console.warn(
              `[auth:refresh] Dropping stale legacy refresh tokens for ${formatShortAccountId(expectedAccountId)}`,
            );
            return { store, result: false };
          }
        }
      }

      await SecureStore.setItemAsync(MOBILE_ACCESS_TOKEN_KEY, tokens.accessToken);
      if (rotatedRefreshToken && tokens.refreshToken) {
        await SecureStore.setItemAsync(MOBILE_REFRESH_TOKEN_KEY, tokens.refreshToken);
      }

      if (!store.activeUserId) {
        return { store, result: true };
      }

      const patch: { accessToken: string; refreshToken?: string | null } = {
        accessToken: tokens.accessToken,
      };
      if (rotatedRefreshToken && tokens.refreshToken) {
        patch.refreshToken = tokens.refreshToken;
      }
      const nextStore = updateMobileAccountTokens(store, store.activeUserId, patch);
      return { store: nextStore, result: true };
    });
  },
});

/**
 * Refreshes a target account's refresh token in-memory before switching to it,
 * without touching SecureStore or the active account store.
 */
export async function refreshTargetAccountTokens(
  targetUserId: string,
  refreshToken: string,
): Promise<RefreshResult> {
  const result = await refreshTokenPair({
    refreshToken,
    tokenEndpoint: OPENAUTH_TOKEN_ENDPOINT,
    clientId: OPENAUTH_CLIENT_ID,
  });
  return { ...result, accountId: targetUserId };
}

const accountRefreshControllers = new Map<
  string,
  ReturnType<typeof createSessionRefreshController>
>();

function getOrCreateAccountRefreshController(accountUserId: string) {
  let controller = accountRefreshControllers.get(accountUserId);
  if (!controller) {
    const accountStore: SessionTokenStore = {
      getAccessToken: async () => {
        const store = await readMobileAccountStore();
        return store.accounts.find((a) => a.userId === accountUserId)?.accessToken ?? null;
      },
      getRefreshToken: async () => {
        const store = await readMobileAccountStore();
        return store.accounts.find((a) => a.userId === accountUserId)?.refreshToken ?? null;
      },
      setAccessToken: async (token) => {
        const nextStore = await updateStoredMobileAccountTokens(accountUserId, {
          accessToken: token,
        });
        if (nextStore.activeUserId === accountUserId) {
          await SecureStore.setItemAsync(MOBILE_ACCESS_TOKEN_KEY, token);
        }
      },
      setRefreshToken: async (token) => {
        const nextStore = await updateStoredMobileAccountTokens(accountUserId, {
          refreshToken: token,
        });
        if (nextStore.activeUserId === accountUserId) {
          await SecureStore.setItemAsync(MOBILE_REFRESH_TOKEN_KEY, token);
        }
      },
      clearSessionTokens: async () => {
        await updateStoredMobileAccountTokens(accountUserId, {
          accessToken: '',
          refreshToken: null,
        });
      },
    };
    controller = createSessionRefreshController({
      store: accountStore,
      tokenEndpoint: OPENAUTH_TOKEN_ENDPOINT,
      clientId: OPENAUTH_CLIENT_ID,
    });
    accountRefreshControllers.set(accountUserId, controller);
  }
  return controller;
}

/**
 * Refreshes the OAuth access token for any signed-in account in `MOBILE_ACCOUNTS_STORE_KEY`
 * (delegating to `sessionRefresh` when the account is currently active).
 * Returns the new access token on success, or `null` if refresh failed.
 */
export async function refreshAccountAccessToken(accountUserId: string): Promise<string | null> {
  const store = await readMobileAccountStore();
  if (store.accounts.length === 0 || store.activeUserId === accountUserId) {
    const refreshed = await sessionRefresh.refresh(accountUserId);
    if (refreshed.ok) {
      void registerMobileSession(refreshed.tokens.accessToken, accountUserId);
      return refreshed.tokens.accessToken;
    }
    return null;
  }

  const controller = getOrCreateAccountRefreshController(accountUserId);
  const refreshed = await controller.refresh();
  if (refreshed.ok) {
    // Do NOT call registerMobileSession for non-active accounts: registerMobileSession
    // reads/writes the active account's MOBILE_SESSION_ID_KEY and would swap the active
    // device session to this background account.
    return refreshed.tokens.accessToken;
  }
  return null;
}

export type AccountRequestAuth = {
  headers?: { Authorization: string };
  skipAuthRefresh?: boolean;
  isNonActiveAccount: boolean;
  accountUserId?: string;
};

export async function resolveAccountRequestAuth(
  accountUserId?: string,
): Promise<AccountRequestAuth> {
  if (!accountUserId) {
    return { isNonActiveAccount: false };
  }
  const store = await readMobileAccountStore();
  if (store.activeUserId === accountUserId) {
    return { isNonActiveAccount: false, accountUserId };
  }
  if (store.accounts.length === 0) {
    const activeToken = await SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY).catch(() => null);
    const decodedUserId = activeToken
      ? (tryDecodeMobileJwtUser(activeToken)?.userId ?? null)
      : null;
    if (decodedUserId && decodedUserId !== accountUserId) {
      return { isNonActiveAccount: true, accountUserId };
    }
    return { isNonActiveAccount: false, accountUserId };
  }
  const match = store.accounts.find((a) => a.userId === accountUserId);
  if (!match?.accessToken) {
    if (match?.refreshToken) {
      const refreshedToken = await refreshAccountAccessToken(accountUserId);
      if (refreshedToken) {
        return {
          headers: { Authorization: `Bearer ${refreshedToken}` },
          skipAuthRefresh: true,
          isNonActiveAccount: true,
          accountUserId,
        };
      }
    }
    return { isNonActiveAccount: true, accountUserId };
  }
  return {
    headers: { Authorization: `Bearer ${match.accessToken}` },
    skipAuthRefresh: true,
    isNonActiveAccount: true,
    accountUserId,
  };
}

/**
 * Runs an Axios request scoped to `accountAuth`. For non-active accounts, if the
 * request returns 401 (expired 15m access token), refreshes that account's token
 * via `refreshAccountAccessToken` and retries once.
 */
export async function executeWithAccountAuth<T>(
  accountAuth: AccountRequestAuth,
  requestFn: (config?: {
    headers?: { Authorization: string };
    skipAuthRefresh?: boolean;
  }) => Promise<T>,
): Promise<T> {
  const initialConfig =
    accountAuth.skipAuthRefresh || accountAuth.headers
      ? {
          ...(accountAuth.skipAuthRefresh ? { skipAuthRefresh: true } : {}),
          ...(accountAuth.headers ? { headers: accountAuth.headers } : {}),
        }
      : undefined;

  try {
    return await requestFn(initialConfig);
  } catch (err: unknown) {
    const status = readErrorStatus(err);
    if (status === 401 && accountAuth.isNonActiveAccount && accountAuth.accountUserId) {
      const freshToken = await refreshAccountAccessToken(accountAuth.accountUserId);
      if (freshToken) {
        accountAuth.headers = { Authorization: `Bearer ${freshToken}` };
        return await requestFn({
          skipAuthRefresh: true,
          headers: { Authorization: `Bearer ${freshToken}` },
        });
      }
    }
    throw err;
  }
}

/** Called when refresh cannot recover the session (invalid / missing refresh token). */
let authFailureHandler: ((expectedAccountId?: string | null) => Promise<void>) | null = null;
let authFailureInflight: Promise<void> | null = null;

export function setAuthFailureHandler(
  handler: ((expectedAccountId?: string | null) => Promise<void>) | null,
) {
  authFailureHandler = handler;
}

async function notifyAuthFailure(expectedAccountId?: string | null) {
  if (!authFailureHandler) return;
  if (expectedAccountId) {
    const activeNow = await getActiveAccountId();
    if (activeNow !== expectedAccountId) {
      console.warn(
        `[auth:failure] Ignoring auth failure for inactive account ${formatShortAccountId(expectedAccountId)} (active=${formatShortAccountId(activeNow)})`,
      );
      return;
    }
  }
  if (!authFailureInflight) {
    authFailureInflight = authFailureHandler(expectedAccountId).finally(() => {
      authFailureInflight = null;
    });
  }
  await authFailureInflight;
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

type LegacyConstantsVersion = {
  nativeAppVersion?: string | null;
  nativeBuildVersion?: string | null;
};

apiClient.interceptors.request.use(
  async (config) => {
    config.headers['X-sYnX-Platform'] = Platform.OS;
    config.headers['X-sYnX-Client-Version'] = MOBILE_APP_VERSION;
    const legacyConstants = readLegacyConstantsVersion(Constants);
    const binaryVersion =
      Application.nativeApplicationVersion ??
      legacyConstants?.nativeAppVersion ??
      Constants.expoConfig?.version;
    const buildVersion =
      Application.nativeBuildVersion ??
      legacyConstants?.nativeBuildVersion ??
      (Constants.expoConfig?.android?.versionCode
        ? String(Constants.expoConfig.android.versionCode)
        : null) ??
      Constants.expoConfig?.ios?.buildNumber ??
      null;
    if (binaryVersion) {
      config.headers['X-sYnX-Binary-Version'] = `${binaryVersion}${
        buildVersion ? ` (${buildVersion})` : ''
      }`;
    }
    if (buildVersion) {
      // Keep X-sYnX-Build-Number for 3.9.0 compatibility; X-App-Build is the new native build header.
      config.headers['X-sYnX-Build-Number'] = buildVersion;
      config.headers['X-App-Build'] = buildVersion;
    }
    if (Updates.runtimeVersion) {
      config.headers['X-sYnX-Runtime-Version'] = Updates.runtimeVersion;
    }
    if (Updates.channel) {
      config.headers['X-sYnX-Channel'] = Updates.channel;
    }
    config.headers['X-sYnX-Update-Id'] = Updates.updateId ?? 'embedded';
    if (Updates.isEmergencyLaunch) {
      config.headers['X-sYnX-Emergency-Launch'] = '1';
    }
    const deviceId = await getOrCreateDeviceId();
    if (deviceId) {
      config.headers[X_SYNX_DEVICE_ID_HEADER] = deviceId;
    }
    config.headers[X_SYNX_CLIENT_ID_HEADER] = getMobileSyncClientId();

    const retriableConfig = config as RetriableConfig;
    if (!config.headers.Authorization) {
      const token = await SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY);
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }
    if (!config.skipAuthRefresh && retriableConfig.accountUserId === undefined) {
      retriableConfig.accountUserId = await getActiveAccountId();
    }
    return config;
  },
  (error) => {
    throw error;
  },
);

type NativeUpdateHandler = (info: {
  downloadUrl?: string;
  isBlocking?: boolean;
  message?: string;
}) => void;
let nativeUpdateHandler: NativeUpdateHandler | null = null;

export function onNativeUpdateRequired(handler: NativeUpdateHandler | null) {
  nativeUpdateHandler = handler;
}

function notifyNativeUpdateRequired(info: {
  downloadUrl?: string;
  isBlocking?: boolean;
  message?: string;
}) {
  if (nativeUpdateHandler) {
    nativeUpdateHandler(info);
  }
}

function readResponseHeader(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  if ('get' in headers && typeof headers.get === 'function') {
    const value: unknown = headers.get(name);
    if (typeof value === 'string') return value;
  }
  const lower = name.toLowerCase();
  const direct: unknown = Reflect.get(headers, lower) ?? Reflect.get(headers, name);
  return typeof direct === 'string' ? direct : undefined;
}

function checkNativeUpdateHeader(headers?: unknown) {
  if (!headers) return;
  const isRequired = readResponseHeader(headers, 'X-sYnX-Native-Update-Required') === '1';
  if (isRequired) {
    const downloadUrl = readResponseHeader(headers, 'X-sYnX-Native-Update-Url');
    notifyNativeUpdateRequired({
      downloadUrl,
    });
  }
}

function checkUpgradeRequiredResponse(error: AxiosError) {
  const status = error.response?.status;
  if (status !== 426) return;

  const data = readUpgradeRequiredPayload(error.response?.data);
  const hasRequiredHeader =
    readResponseHeader(error.response?.headers, 'X-sYnX-Native-Update-Required') === '1';
  if (!hasRequiredHeader && data.code !== 'UPGRADE_REQUIRED') {
    return;
  }

  const downloadUrl =
    data.downloadUrl || readResponseHeader(error.response?.headers, 'X-sYnX-Native-Update-Url');

  notifyNativeUpdateRequired({
    downloadUrl,
    isBlocking: data.isBlocking !== false,
    message: data.message,
  });
}

apiClient.interceptors.response.use(
  (res) => {
    emitMobileNetworkStatus(true);
    checkNativeUpdateHeader(res.headers);
    return res;
  },
  async (error: AxiosError) => {
    if (error.response) {
      emitMobileNetworkStatus(true);
    } else if (error.code !== 'ERR_CANCELED') {
      emitMobileNetworkStatus(false);
    }
    if (error.response?.status === 426) {
      checkUpgradeRequiredResponse(error);
    } else if (error.response?.headers) {
      checkNativeUpdateHeader(error.response.headers);
    }
    const status = error.response?.status;
    const original = error.config as RetriableConfig | undefined;

    if (status !== 401 || !original || original.retryAttempted || original.skipAuthRefresh) {
      throw error;
    }

    original.retryAttempted = true;
    const requestAccountId = original.accountUserId ?? null;
    const activeBeforeRefresh = await getActiveAccountId();
    const expectedAccountId = requestAccountId ?? activeBeforeRefresh;

    if (requestAccountId && activeBeforeRefresh !== requestAccountId) {
      console.warn(
        `[auth:retry] Dropping 401 retry for inactive account ${formatShortAccountId(requestAccountId)} (active=${formatShortAccountId(activeBeforeRefresh)})`,
      );
      throw error;
    }

    const refreshed = await sessionRefresh.refresh(expectedAccountId ?? undefined);
    const activeAfterRefresh = await getActiveAccountId();
    if (expectedAccountId && activeAfterRefresh !== expectedAccountId) {
      console.warn(
        `[auth:retry] Dropping 401 refresh result for ${formatShortAccountId(expectedAccountId)} (active=${formatShortAccountId(activeAfterRefresh)})`,
      );
      throw error;
    }

    if (refreshed.ok) {
      if (refreshed.accountId && activeAfterRefresh && refreshed.accountId !== activeAfterRefresh) {
        console.warn(
          `[auth:retry] Dropping mismatched refresh token for ${formatShortAccountId(refreshed.accountId)} (active=${formatShortAccountId(activeAfterRefresh)})`,
        );
        throw error;
      }
      void registerMobileSession(refreshed.tokens.accessToken, activeAfterRefresh);
      original.headers = original.headers ?? new AxiosHeaders();
      original.headers.Authorization = `Bearer ${refreshed.tokens.accessToken}`;
      original.accountUserId = activeAfterRefresh;
      return apiClient.request(original);
    }

    if (
      refreshed.reason !== 'stale_account' &&
      shouldSignOutAfterRefreshFailure(refreshed.reason)
    ) {
      await notifyAuthFailure(expectedAccountId);
    }

    throw error;
  },
);

/**
 * Registers or refreshes the mobile app's server-side session row in D1 so
 * signing out can immediately revoke the active access token. Best-effort and
 * skipped for local E2E unsigned test tokens.
 */
export async function registerMobileSession(
  accessToken?: string,
  expectedAccountId?: string | null,
): Promise<string | null> {
  if (DEV_TEST_AUTH_ENABLED) return null;
  try {
    const token = accessToken ?? (await SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY));
    if (!token || token.startsWith('e2e_test_session:')) return null;

    const targetAccountId =
      expectedAccountId !== undefined
        ? expectedAccountId
        : (tryDecodeMobileJwtUser(token)?.userId ?? (await getActiveAccountId()));

    if (expectedAccountId) {
      const activeNow = await getActiveAccountId();
      if (activeNow && activeNow !== expectedAccountId) {
        console.warn(
          `[auth:session] Skipping session registration for inactive account ${formatShortAccountId(expectedAccountId)} (active=${formatShortAccountId(activeNow)})`,
        );
        return null;
      }
    }

    const existingSessionId = await SecureStore.getItemAsync(MOBILE_SESSION_ID_KEY);
    const res = await dispatchMobileApi<{ sessionId?: string }>(
      apiClient,
      API_ENDPOINTS.sessions.create(),
      existingSessionId ? { sessionId: existingSessionId } : {},
      {
        skipAuthRefresh: true,
        timeout: 5000,
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    const sessionId =
      res.data && typeof res.data.sessionId === 'string' && res.data.sessionId
        ? res.data.sessionId
        : null;
    if (sessionId) {
      await mutateMobileAccountStore<void>(async (store) => {
        if (store.accounts.length === 0) {
          const currentTok = await SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY).catch(
            () => null,
          );
          const currentId = currentTok
            ? (tryDecodeMobileJwtUser(currentTok)?.userId ?? null)
            : null;
          if (targetAccountId && currentId && currentId !== targetAccountId) {
            console.warn(
              `[auth:session] Skipping sessionId write for inactive account ${formatShortAccountId(targetAccountId)}`,
            );
            return { store, result: undefined };
          }
          await SecureStore.setItemAsync(MOBILE_SESSION_ID_KEY, sessionId);
          return { store, result: undefined };
        }

        if (!targetAccountId || store.activeUserId !== targetAccountId) {
          console.warn(
            `[auth:session] Skipping sessionId write for inactive account ${formatShortAccountId(targetAccountId)} (active=${formatShortAccountId(store.activeUserId)})`,
          );
          return { store, result: undefined };
        }

        await SecureStore.setItemAsync(MOBILE_SESSION_ID_KEY, sessionId);
        const nextStore = updateMobileAccountTokens(store, targetAccountId, { sessionId });
        return { store: nextStore, result: undefined };
      });
    }
    return sessionId;
  } catch (err) {
    const errData: unknown = axios.isAxiosError(err) ? err.response?.data : undefined;
    const errorMessage =
      errData && typeof errData === 'object' && 'error' in errData ? errData.error : undefined;
    if (
      axios.isAxiosError(err) &&
      err.response?.status === 401 &&
      errorMessage === 'Session revoked'
    ) {
      const tokenUserId =
        expectedAccountId ??
        (accessToken ? (tryDecodeMobileJwtUser(accessToken)?.userId ?? null) : null);
      await notifyAuthFailure(tokenUserId);
    }
    return null;
  }
}

/**
 * Revokes a mobile app's server-side session in D1 while the bearer token
 * is still available, before local SecureStore tokens are wiped.
 */
export async function revokeMobileSession(overrides?: {
  accessToken?: string;
  sessionId?: string | null;
}): Promise<void> {
  if (DEV_TEST_AUTH_ENABLED) return;
  try {
    const token =
      overrides?.accessToken ?? (await SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY));
    if (!token || token.startsWith('e2e_test_session:')) return;

    const sessionId =
      overrides && 'sessionId' in overrides
        ? overrides.sessionId
        : await SecureStore.getItemAsync(MOBILE_SESSION_ID_KEY);
    await dispatchMobileApi(
      apiClient,
      API_ENDPOINTS.sessions.revoke(),
      sessionId ? { sessionId } : {},
      {
        skipAuthRefresh: true,
        timeout: 5000,
        headers: { Authorization: `Bearer ${token}` },
      },
    );
  } catch {
    // Best-effort network revocation; local cleanup still clears device credentials.
  }
}

export interface RescheduleOverduePayload {
  target: OverdueRescheduleTarget;
  timeZone?: string;
  listId?: string;
}

export interface RescheduleOverdueResponse {
  updatedCount: number;
  updatedListIds: string[];
  target: OverdueRescheduleTarget;
}

export async function rescheduleOverdue(
  payload: RescheduleOverduePayload,
): Promise<RescheduleOverdueResponse> {
  const res = await dispatchMobileApi<RescheduleOverdueResponse>(
    apiClient,
    API_ENDPOINTS.todos.rescheduleOverdue(),
    payload,
  );
  return res.data;
}

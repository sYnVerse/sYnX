import axios, { type AxiosError, type InternalAxiosRequestConfig } from "axios";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import * as Updates from "expo-updates";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { X_SYNX_DEVICE_ID_HEADER } from "../shared";
import { MOBILE_APP_VERSION } from "../shared/mobile-version";
import {
  MOBILE_ACCESS_TOKEN_KEY,
  MOBILE_REFRESH_TOKEN_KEY,
  MOBILE_SESSION_ID_KEY,
  MOBILE_ACCOUNTS_STORE_KEY,
  createEmptyMobileAccountStore,
  createSessionRefreshController,
  parseMobileAccountStore,
  serializeMobileAccountStore,
  shouldSignOutAfterRefreshFailure,
  updateMobileAccountTokens,
  type MobileAccountStore,
  type SessionTokenStore,
} from "../shared/mobile-session";
import { getRuntimeDevTestAuthConfig } from "./devTestAuth";

const devTestAuthConfig = getRuntimeDevTestAuthConfig();
export const DEV_TEST_AUTH_ENABLED = devTestAuthConfig.enabled;
export const API_BASE_URL = devTestAuthConfig.apiBaseUrl;
export const OPENAUTH_ISSUER = "https://auth.christran.io";
export const OPENAUTH_CLIENT_ID = "synx";
export const OPENAUTH_TOKEN_ENDPOINT = `${OPENAUTH_ISSUER}/token`;

/** @deprecated Prefer MOBILE_ACCESS_TOKEN_KEY — kept for existing imports */
export const TOKEN_KEY = MOBILE_ACCESS_TOKEN_KEY;
export const REFRESH_TOKEN_KEY = MOBILE_REFRESH_TOKEN_KEY;
/** FCM/device push token — distinct from the OAuth access token */
export const DEVICE_PUSH_TOKEN_KEY = "synx_device_push_token";
/** Stable per-install device identifier for multi-device sync and push exclusion */
export const DEVICE_ID_KEY = "synx_device_id";

let cachedDeviceId: string | null = null;
let deviceIdInflight: Promise<string | null> | null = null;

function generateDeviceId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  // Hermes does not expose crypto.randomUUID by default; keep this JS UUID v4 fallback
  // instead of adding a native crypto dependency so the Expo native fingerprint stays intact.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function resetCachedDeviceIdForTesting(): void {
  cachedDeviceId = null;
  deviceIdInflight = null;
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

declare module "axios" {
  interface AxiosRequestConfig {
    /**
     * Skip the 401 refresh / sign-out handling below. Used by requests that run
     * during sign-out (push token unregister), so a 401 can never start a
     * sign-out → request → 401 loop.
     */
    skipAuthRefresh?: boolean;
  }
}

type RetriableConfig = InternalAxiosRequestConfig & { _retry?: boolean };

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
    await SecureStore.deleteItemAsync(MOBILE_ACCOUNTS_STORE_KEY);
    return;
  }
  await SecureStore.setItemAsync(MOBILE_ACCOUNTS_STORE_KEY, serializeMobileAccountStore(store));
}

export async function syncActiveAccountTokenPatch(patch: {
  accessToken?: string;
  refreshToken?: string | null;
  sessionId?: string | null;
}): Promise<void> {
  try {
    const store = await readMobileAccountStore();
    if (!store.activeUserId) return;
    const nextStore = updateMobileAccountTokens(store, store.activeUserId, patch);
    if (nextStore !== store) {
      await writeMobileAccountStore(nextStore);
    }
  } catch {
    // Best-effort sync with multi-account store.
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
});

/** Called when refresh cannot recover the session (invalid / missing refresh token). */
let authFailureHandler: (() => Promise<void>) | null = null;
let authFailureInflight: Promise<void> | null = null;

export function setAuthFailureHandler(handler: (() => Promise<void>) | null) {
  authFailureHandler = handler;
}

async function notifyAuthFailure() {
  if (!authFailureHandler) return;
  if (!authFailureInflight) {
    authFailureInflight = authFailureHandler().finally(() => {
      authFailureInflight = null;
    });
  }
  await authFailureInflight;
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
});

apiClient.interceptors.request.use(
  async (config) => {
    config.headers["X-sYnX-Platform"] = Platform.OS;
    config.headers["X-sYnX-Client-Version"] = MOBILE_APP_VERSION;
    const binaryVersion =
      Application.nativeApplicationVersion ??
      (Constants as any)?.nativeAppVersion ??
      Constants.expoConfig?.version;
    const buildVersion =
      Application.nativeBuildVersion ??
      (Constants as any)?.nativeBuildVersion ??
      (Constants.expoConfig?.android?.versionCode
        ? String(Constants.expoConfig.android.versionCode)
        : null) ??
      (Constants.expoConfig?.ios?.buildNumber ?? null);
    if (binaryVersion) {
      config.headers["X-sYnX-Binary-Version"] = `${binaryVersion}${
        buildVersion ? ` (${buildVersion})` : ""
      }`;
    }
    if (buildVersion) {
      // Keep X-sYnX-Build-Number for 3.9.0 compatibility; X-App-Build is the new native build header.
      config.headers["X-sYnX-Build-Number"] = String(buildVersion);
      config.headers["X-App-Build"] = String(buildVersion);
    }
    if (Updates.runtimeVersion) {
      config.headers["X-sYnX-Runtime-Version"] = Updates.runtimeVersion;
    }
    if (Updates.channel) {
      config.headers["X-sYnX-Channel"] = Updates.channel;
    }
    config.headers["X-sYnX-Update-Id"] = Updates.updateId ?? "embedded";
    if (Updates.isEmergencyLaunch) {
      config.headers["X-sYnX-Emergency-Launch"] = "1";
    }
    const deviceId = await getOrCreateDeviceId();
    if (deviceId) {
      config.headers[X_SYNX_DEVICE_ID_HEADER] = deviceId;
    }

    if (!config.headers.Authorization) {
      const token = await SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY);
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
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

function checkNativeUpdateHeader(headers?: any) {
  if (!headers) return;
  const isRequired =
    headers["x-synx-native-update-required"] === "1" ||
    headers["X-sYnX-Native-Update-Required"] === "1";
  if (isRequired) {
    const downloadUrl =
      headers["x-synx-native-update-url"] ||
      headers["X-sYnX-Native-Update-Url"] ||
      undefined;
    notifyNativeUpdateRequired({
      downloadUrl: typeof downloadUrl === "string" ? downloadUrl : undefined,
    });
  }
}

function checkUpgradeRequiredResponse(error: AxiosError) {
  const status = error.response?.status;
  if (status !== 426) return;

  const data = error.response?.data as
    | { code?: string; message?: string; downloadUrl?: string; isBlocking?: boolean }
    | undefined;
  const downloadUrl =
    (typeof data?.downloadUrl === "string" && data.downloadUrl) ||
    error.response?.headers?.["x-synx-native-update-url"] ||
    error.response?.headers?.["X-sYnX-Native-Update-Url"] ||
    undefined;

  notifyNativeUpdateRequired({
    downloadUrl: typeof downloadUrl === "string" ? downloadUrl : undefined,
    isBlocking: data?.isBlocking !== false,
    message: typeof data?.message === "string" ? data.message : undefined,
  });
}

apiClient.interceptors.response.use(
  (res) => {
    checkNativeUpdateHeader(res.headers);
    return res;
  },
  async (error: AxiosError) => {
    if (error.response?.status === 426) {
      checkUpgradeRequiredResponse(error);
    } else if (error.response?.headers) {
      checkNativeUpdateHeader(error.response.headers);
    }
    const status = error.response?.status;
    const original = error.config as RetriableConfig | undefined;

    if (status !== 401 || !original || original._retry || original.skipAuthRefresh) {
      return Promise.reject(error);
    }

    original._retry = true;

    const refreshed = await sessionRefresh.refresh();
    if (refreshed.ok) {
      void registerMobileSession(refreshed.tokens.accessToken);
      original.headers = original.headers ?? {};
      original.headers.Authorization = `Bearer ${refreshed.tokens.accessToken}`;
      return apiClient.request(original);
    }

    if (shouldSignOutAfterRefreshFailure(refreshed.reason)) {
      await notifyAuthFailure();
    }

    return Promise.reject(error);
  }
);

/**
 * Registers or refreshes the mobile app's server-side session row in D1 so
 * signing out can immediately revoke the active access token. Best-effort and
 * skipped for local E2E unsigned test tokens.
 */
export async function registerMobileSession(accessToken?: string): Promise<string | null> {
  if (DEV_TEST_AUTH_ENABLED) return null;
  try {
    const token = accessToken ?? (await SecureStore.getItemAsync(MOBILE_ACCESS_TOKEN_KEY));
    if (!token || token.startsWith("e2e_test_session:")) return null;

    const existingSessionId = await SecureStore.getItemAsync(MOBILE_SESSION_ID_KEY);
    const res = await apiClient.post(
      "/api/v1/sessions",
      existingSessionId ? { sessionId: existingSessionId } : {},
      {
        skipAuthRefresh: true,
        timeout: 5000,
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    const sessionId =
      res.data && typeof res.data.sessionId === "string" && res.data.sessionId
        ? res.data.sessionId
        : null;
    if (sessionId) {
      await SecureStore.setItemAsync(MOBILE_SESSION_ID_KEY, sessionId);
      await syncActiveAccountTokenPatch({ sessionId });
    }
    return sessionId;
  } catch (err) {
    const axiosErr = err as AxiosError<{ error?: string }> | undefined;
    if (
      axiosErr?.response?.status === 401 &&
      axiosErr.response.data?.error === "Session revoked"
    ) {
      await notifyAuthFailure();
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
    if (!token || token.startsWith("e2e_test_session:")) return;

    const sessionId =
      overrides && "sessionId" in overrides
        ? overrides.sessionId
        : await SecureStore.getItemAsync(MOBILE_SESSION_ID_KEY);
    await apiClient.post(
      "/api/v1/sessions/revoke",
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

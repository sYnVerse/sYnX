import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";
import { AppState, type AppStateStatus } from "react-native";
import * as WebBrowser from "expo-web-browser";
import * as SecureStore from "expo-secure-store";
import { useAuthRequest } from "expo-auth-session";
import {
  apiClient,
  TOKEN_KEY,
  REFRESH_TOKEN_KEY,
  OPENAUTH_ISSUER,
  OPENAUTH_CLIENT_ID,
  OPENAUTH_TOKEN_ENDPOINT,
  mutateMobileAccountStore,
  readMobileAccountStore,
  registerMobileSession,
  revokeMobileSession,
  sessionRefresh,
  setAuthFailureHandler,
} from "../api/client";
import { DEV_TEST_AUTH_ENABLED } from "../api/devTestAuth";
import {
  MAX_MOBILE_ACCOUNTS,
  MOBILE_SESSION_ID_KEY,
  clearAllMobileAccounts,
  migrateLegacyMobileSession,
  removeMobileAccountOnSignOut,
  shouldSignOutAfterRefreshFailure,
  switchMobileAccount,
  updateMobileAccountProfile,
  upsertMobileAccount,
  type MobileAccountStore,
  type StoredMobileAccount,
} from "../shared/mobile-session";
import { checkHomeTimeZone, resetTimeZoneSync } from "../services/timeZoneSync";
import {
  maybePromptDisplayNameSuggestion,
  resetDisplayNameSuggestion,
} from "../services/displayNameSuggestion";
import { setSnoozeMinutesLocal } from "../services/snoozePreferences";
import { clearSignedOutDeviceData } from "../services/signOutCleanup";
import {
  requestPushRegistrationForAccounts,
  setAccountSwitchHandler,
} from "../services/accountSwitchBridge";
import { clearWidgetPreferences } from "../services/widgetPreferences";
import { resetWidgetsLoggedOut } from "../services/widgetSync";

WebBrowser.maybeCompleteAuthSession();

const CLIENT_ID = OPENAUTH_CLIENT_ID;
const REDIRECT_URI = "https://synx.christran.io/mobile/callback";

const TEST_ACCOUNT_SEEDS = [
  { userId: "user_mobile_e2e", email: "mobile-e2e@e2e.local", displayName: "Test Account 1" },
  { userId: "user_mobile_e2e_2", email: "mobile-e2e-2@e2e.local", displayName: "Test Account 2" },
  { userId: "user_mobile_e2e_3", email: "mobile-e2e-3@e2e.local", displayName: "Test Account 3" },
  { userId: "user_mobile_e2e_4", email: "mobile-e2e-4@e2e.local", displayName: "Test Account 4" },
  { userId: "user_mobile_e2e_5", email: "mobile-e2e-5@e2e.local", displayName: "Test Account 5" },
] as const;

export interface AuthUser {
  userId: string;
  email: string;
}

interface AuthContextType {
  token: string | null;
  user: AuthUser | null;
  accounts: StoredMobileAccount[];
  needsAccountSelection: boolean;
  isLoading: boolean;
  login: () => Promise<void>;
  addAccount: () => Promise<void>;
  loginWithTestAccount: () => Promise<void>;
  addTestAccount: (opts?: { userId?: string; email?: string; displayName?: string }) => Promise<void>;
  switchAccount: (targetUserId: string) => Promise<boolean>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  token: null,
  user: null,
  accounts: [],
  needsAccountSelection: false,
  isLoading: true,
  login: async () => {},
  addAccount: async () => {},
  loginWithTestAccount: async () => {},
  addTestAccount: async () => {},
  switchAccount: async () => false,
  logout: async () => {},
  logoutAll: async () => {},
  refreshUser: async () => {},
});

/** Best-effort decode of JWT payload (OpenAuth access tokens are often JWTs). */
function tryDecodeJwtUser(token: string): AuthUser | null {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (padded.length % 4)) % 4;
    const b64 = padded + "=".repeat(padLen);
    if (typeof atob !== "function") return null;
    const json = atob(b64);
    const payload = JSON.parse(json) as Record<string, unknown>;
    const props = (payload.properties as Record<string, unknown>) || payload;
    const userId = String(props.id || props.sub || props.userId || "");
    const email = String(props.email || "");
    if (!userId && !email) return null;
    return { userId: userId || email, email: email || userId };
  } catch {
    return null;
  }
}

async function persistTokenPair(
  accessToken: string,
  refreshToken?: string | null,
  sessionId?: string | null,
) {
  await SecureStore.setItemAsync(TOKEN_KEY, accessToken);
  if (typeof refreshToken === "string" && refreshToken.length > 0) {
    await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken);
  } else if (refreshToken === null) {
    await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY).catch(() => {});
  }
  if (typeof sessionId === "string" && sessionId.length > 0) {
    await SecureStore.setItemAsync(MOBILE_SESSION_ID_KEY, sessionId);
  } else if (sessionId === null) {
    await SecureStore.deleteItemAsync(MOBILE_SESSION_ID_KEY).catch(() => {});
  }
}

function triggerPushRegistrationForStore(store: MobileAccountStore): void {
  if (DEV_TEST_AUTH_ENABLED || store.accounts.length === 0) return;
  requestPushRegistrationForAccounts(
    store.accounts.map((a) => ({ userId: a.userId, accessToken: a.accessToken })),
  );
}

/**
 * Loads the signed-in user from the server settings, falling back to the stored
 * access token's JWT payload. Also checks the home time zone.
 */
async function fetchSessionUser(): Promise<(AuthUser & { displayName?: string | null }) | null> {
  try {
    const res = await apiClient.get("/api/v1/settings");
    const settings = res.data?.settings;
    if (settings) checkHomeTimeZone(settings.timeZone ?? null).catch(() => {});
    // One-time offer of the sign-in provider's name as the display name.
    if (settings) maybePromptDisplayNameSuggestion(settings.suggestedDisplayName);
    if (settings && typeof settings.snoozeMinutes === "number") {
      setSnoozeMinutesLocal(settings.snoozeMinutes).catch(() => {});
    }
    if (settings?.userId || settings?.email) {
      return {
        userId: settings.userId || "",
        email: settings.email || "",
        displayName: settings.displayNameSet ? String(settings.displayName || "") : null,
      };
    }
  } catch {
    // fall through to JWT decode
  }
  const stored = await SecureStore.getItemAsync(TOKEN_KEY);
  return stored ? tryDecodeJwtUser(stored) : null;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accounts, setAccounts] = useState<StoredMobileAccount[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const userRef = useRef<AuthUser | null>(null);
  const tokenRef = useRef<string | null>(null);
  useEffect(() => {
    userRef.current = user;
    tokenRef.current = token;
  }, [user, token]);
  const appStateRef = useRef<AppStateStatus>((AppState.currentState as AppStateStatus | null) ?? "active");
  const silentRefreshInflight = useRef<Promise<void> | null>(null);

  const discovery = {
    authorizationEndpoint: `${OPENAUTH_ISSUER}/authorize`,
    tokenEndpoint: OPENAUTH_TOKEN_ENDPOINT,
  };

  const [request, , promptAsync] = useAuthRequest(
    {
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      responseType: "code",
      usePKCE: true,
    },
    discovery
  );

  const [addAccountRequest, , promptAddAccountAsync] = useAuthRequest(
    {
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      responseType: "code",
      usePKCE: true,
      extraParams: { prompt: "login" },
    },
    discovery
  );

  const applyAccessToken = useCallback((accessToken: string) => {
    setToken((prev) => (prev === accessToken ? prev : accessToken));
    const decoded = tryDecodeJwtUser(accessToken);
    if (decoded) {
      setUser((prev) =>
        prev && prev.userId === decoded.userId && prev.email === decoded.email ? prev : decoded
      );
    }
  }, []);

  const syncAccountToStore = useCallback(async (account: StoredMobileAccount): Promise<MobileAccountStore> => {
    const nextStore = await mutateMobileAccountStore<MobileAccountStore>((existing) => {
      const res = upsertMobileAccount(existing, account, MAX_MOBILE_ACCOUNTS);
      return { store: res.ok ? res.store : existing, result: res.ok ? res.store : existing };
    });
    setAccounts(nextStore.accounts);
    return nextStore;
  }, []);

  const clearLocalSessionState = useCallback(async () => {
    type ClearLocalOutcome =
      | { type: "cleared" }
      | {
          type: "removed";
          outcome: Exclude<ReturnType<typeof removeMobileAccountOnSignOut>, { outcome: "clear_all" }>;
          activeId: string | null;
          activeToken: string | null;
        };
    const fallbackActiveId = userRef.current?.userId ?? null;
    const fallbackToken = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
    const outcome = await mutateMobileAccountStore<ClearLocalOutcome>((store) => {
      const activeId = store.activeUserId ?? fallbackActiveId;
      if (store.accounts.length <= 1) {
        return {
          store: clearAllMobileAccounts(),
          result: { type: "cleared" },
        };
      }
      const activeToken =
        (activeId && store.accounts.find((a) => a.userId === activeId)?.accessToken) ||
        fallbackToken;
      const res = removeMobileAccountOnSignOut(store, activeId);
      if (res.outcome === "auto_switched" || res.outcome === "select_account") {
        return {
          store: res.store,
          result: { type: "removed", outcome: res, activeId, activeToken },
        };
      }
      return {
        store: clearAllMobileAccounts(),
        result: { type: "cleared" },
      };
    });

    if (outcome.type === "removed" && outcome.outcome.outcome === "auto_switched") {
      await clearSignedOutDeviceData({
        keepPushTokenStored: true,
        signedOutUserId: outcome.activeId ?? undefined,
        signedOutAccessToken: outcome.activeToken ?? undefined,
      });
      await persistTokenPair(
        outcome.outcome.nextAccount.accessToken,
        outcome.outcome.nextAccount.refreshToken,
        outcome.outcome.nextAccount.sessionId ?? null,
      );
      resetTimeZoneSync();
      resetDisplayNameSuggestion();
      setAccounts(outcome.outcome.store.accounts);
      applyAccessToken(outcome.outcome.nextAccount.accessToken);
      setUser({
        userId: outcome.outcome.nextAccount.userId,
        email: outcome.outcome.nextAccount.email,
      });
      return;
    }
    if (outcome.type === "removed" && outcome.outcome.outcome === "select_account") {
      await clearSignedOutDeviceData({
        keepPushTokenStored: true,
        signedOutUserId: outcome.activeId ?? undefined,
        signedOutAccessToken: outcome.activeToken ?? undefined,
      });
      resetTimeZoneSync();
      resetDisplayNameSuggestion();
      setAccounts(outcome.outcome.remainingAccounts);
      setToken(null);
      setUser(null);
      return;
    }
    await clearSignedOutDeviceData();
    resetTimeZoneSync();
    resetDisplayNameSuggestion();
    setToken(null);
    setUser(null);
    setAccounts([]);
  }, [applyAccessToken]);

  const refreshUser = useCallback(async () => {
    const loaded = await fetchSessionUser();
    if (loaded) {
      setUser({ userId: loaded.userId, email: loaded.email });
      const updated = await mutateMobileAccountStore<StoredMobileAccount[] | null>((store) => {
        if (store.accounts.length === 0) return { store, result: null };
        const nextStore = updateMobileAccountProfile(store, loaded.userId, {
          email: loaded.email,
          displayName: loaded.displayName ?? null,
        });
        return {
          store: nextStore,
          result: nextStore !== store ? nextStore.accounts : null,
        };
      });
      if (updated) {
        setAccounts(updated);
      }
    }
  }, []);

  /**
   * Silent refresh via refresh_token grant. Shared single-flight with the Axios interceptor.
   * Returns whether an access token is available afterward.
   */
  const silentRefresh = useCallback(async (): Promise<boolean> => {
    if (silentRefreshInflight.current) {
      await silentRefreshInflight.current;
      const access = await SecureStore.getItemAsync(TOKEN_KEY);
      return !!access;
    }

    silentRefreshInflight.current = (async () => {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
      if (!refreshToken) {
        return;
      }

      const result = await sessionRefresh.refresh();
      if (result.ok) {
        applyAccessToken(result.tokens.accessToken);
        const decoded = tryDecodeJwtUser(result.tokens.accessToken);
        if (decoded) {
          const existingSessionId = await SecureStore.getItemAsync(MOBILE_SESSION_ID_KEY).catch(() => null);
          const nextStore = await syncAccountToStore({
            userId: decoded.userId,
            email: decoded.email,
            accessToken: result.tokens.accessToken,
            refreshToken: result.tokens.refreshToken,
            sessionId: existingSessionId,
            updatedAt: Date.now(),
          });
          triggerPushRegistrationForStore(nextStore);
        }
        void registerMobileSession(result.tokens.accessToken);
        return;
      }

      if (shouldSignOutAfterRefreshFailure(result.reason)) {
        await clearLocalSessionState();
      }
    })().finally(() => {
      silentRefreshInflight.current = null;
    });

    await silentRefreshInflight.current;
    const access = await SecureStore.getItemAsync(TOKEN_KEY);
    return !!access;
  }, [applyAccessToken, clearLocalSessionState, syncAccountToStore]);

  useEffect(() => {
    async function loadSession() {
      try {
        let store = await readMobileAccountStore();
        const storedToken = await SecureStore.getItemAsync(TOKEN_KEY);
        const storedRefresh = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
        const storedSessionId = await SecureStore.getItemAsync(MOBILE_SESSION_ID_KEY);

        if (store.accounts.length === 0 && storedToken) {
          const decoded = tryDecodeJwtUser(storedToken);
          store = await mutateMobileAccountStore<MobileAccountStore>((current) => {
            if (current.accounts.length > 0) {
              return { store: current, result: current };
            }
            const migrated = migrateLegacyMobileSession(current, {
              userId: decoded?.userId || "user_mobile_e2e",
              email: decoded?.email || "mobile-e2e@e2e.local",
              accessToken: storedToken,
              refreshToken: storedRefresh,
              sessionId: storedSessionId,
            });
            return { store: migrated, result: migrated };
          });
        }

        if (store.accounts.length > 0 && !store.activeUserId) {
          setAccounts(store.accounts);
          setToken(null);
          setUser(null);
          return;
        }

        if (store.activeUserId) {
          setAccounts(store.accounts);
          const activeAcc = store.accounts.find((a) => a.userId === store.activeUserId);
          if (activeAcc && activeAcc.accessToken !== storedToken) {
            await persistTokenPair(
              activeAcc.accessToken,
              activeAcc.refreshToken,
              activeAcc.sessionId ?? null,
            );
          }
        }

        const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
        if (refreshToken) {
          const ok = await silentRefresh();
          if (ok) return;
        }

        // Legacy installs / dev test tokens: access token only — keep working until expired.
        const currentToken = await SecureStore.getItemAsync(TOKEN_KEY);
        if (currentToken) {
          applyAccessToken(currentToken);
          const activeAcc = store.activeUserId
            ? store.accounts.find((a) => a.userId === store.activeUserId)
            : undefined;
          if (activeAcc) {
            setUser({ userId: activeAcc.userId, email: activeAcc.email });
          }
        }
      } catch (e) {
        console.error("Failed to load session from SecureStore", e);
      } finally {
        setIsLoading(false);
      }
    }
    loadSession();
  }, [applyAccessToken, silentRefresh]);

  // Load the user for each new access token. A response for a token that has
  // since changed (or been signed out) is ignored.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchSessionUser()
      .then(async (loaded) => {
        if (!cancelled && loaded) {
          setUser({ userId: loaded.userId, email: loaded.email });
          const updated = await mutateMobileAccountStore<StoredMobileAccount[] | null>((store) => {
            if (store.accounts.length === 0) return { store, result: null };
            const nextStore = updateMobileAccountProfile(store, loaded.userId, {
              email: loaded.email,
              displayName: loaded.displayName ?? null,
            });
            return {
              store: nextStore,
              result: nextStore !== store ? nextStore.accounts : null,
            };
          });
          if (updated && !cancelled) {
            setAccounts(updated);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Refresh when returning to the foreground (weeks/months of stay-signed-in).
  useEffect(() => {
    const onChange = (next: AppStateStatus) => {
      const prev = appStateRef.current;
      appStateRef.current = next;
      if (prev.match(/inactive|background/) && next === "active") {
        silentRefresh()
          .then((ok) => {
            // Notices travel to another time zone while the app was in the background.
            if (ok) return checkHomeTimeZone();
          })
          .catch(() => {});
      }
    };
    const sub = AppState.addEventListener("change", onChange);
    return () => sub.remove();
  }, [silentRefresh]);

  const switchAccount = useCallback(
    async (targetUserId: string): Promise<boolean> => {
      const switched = await mutateMobileAccountStore<ReturnType<typeof switchMobileAccount>>((store) => {
        const res = switchMobileAccount(store, targetUserId);
        return { store: res.ok ? res.store : store, result: res };
      });
      if (!switched.ok) return false;

      await clearWidgetPreferences().catch(() => {});
      resetWidgetsLoggedOut();
      resetTimeZoneSync();
      resetDisplayNameSuggestion();

      await persistTokenPair(
        switched.account.accessToken,
        switched.account.refreshToken,
        switched.account.sessionId ?? null,
      );
      setAccounts(switched.store.accounts);
      applyAccessToken(switched.account.accessToken);
      setUser({
        userId: switched.account.userId,
        email: switched.account.email,
      });

      if (switched.account.refreshToken) {
        void silentRefresh();
      } else {
        triggerPushRegistrationForStore(switched.store);
      }
      return true;
    },
    [applyAccessToken, silentRefresh],
  );

  useEffect(() => {
    setAccountSwitchHandler(switchAccount);
    return () => setAccountSwitchHandler(null);
  }, [switchAccount]);

  const logout = useCallback(async () => {
    try {
      const fallbackActiveId = userRef.current?.userId ?? null;
      const fallbackToken =
        tokenRef.current ?? (await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null));
      const { activeId, outcome } = await mutateMobileAccountStore<{
        activeId: string | null;
        outcome: ReturnType<typeof removeMobileAccountOnSignOut>;
      }>((store) => {
        const currentActiveId = store.activeUserId ?? fallbackActiveId;
        const res = removeMobileAccountOnSignOut(store, currentActiveId);
        return {
          store:
            res.outcome === "auto_switched" || res.outcome === "select_account"
              ? res.store
              : clearAllMobileAccounts(),
          result: { activeId: currentActiveId, outcome: res },
        };
      });

      if (outcome.outcome === "auto_switched") {
        await clearSignedOutDeviceData({
          keepPushTokenStored: true,
          signedOutUserId: activeId ?? undefined,
          signedOutAccessToken: fallbackToken ?? undefined,
        });
        await persistTokenPair(
          outcome.nextAccount.accessToken,
          outcome.nextAccount.refreshToken,
          outcome.nextAccount.sessionId ?? null,
        );
        resetTimeZoneSync();
        resetDisplayNameSuggestion();
        setAccounts(outcome.store.accounts);
        applyAccessToken(outcome.nextAccount.accessToken);
        setUser({
          userId: outcome.nextAccount.userId,
          email: outcome.nextAccount.email,
        });
        if (outcome.nextAccount.refreshToken) {
          void silentRefresh();
        } else {
          triggerPushRegistrationForStore(outcome.store);
        }
        return;
      }

      if (outcome.outcome === "select_account") {
        await clearSignedOutDeviceData({
          keepPushTokenStored: true,
          signedOutUserId: activeId ?? undefined,
          signedOutAccessToken: fallbackToken ?? undefined,
        });
        resetTimeZoneSync();
        resetDisplayNameSuggestion();
        setAccounts(outcome.remainingAccounts);
        setToken(null);
        setUser(null);
        return;
      }

      await clearSignedOutDeviceData();

      if (!DEV_TEST_AUTH_ENABLED) {
        const logoutUrl = `${OPENAUTH_ISSUER}/logout?client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`;
        try {
          await WebBrowser.openAuthSessionAsync(logoutUrl, REDIRECT_URI);
        } catch (browserErr) {
          console.warn("Central OpenAuth logout browser session warning:", browserErr);
        }
      }

      resetTimeZoneSync();
      resetDisplayNameSuggestion();
      setAccounts([]);
      setToken(null);
      setUser(null);
    } catch (e) {
      console.error("Logout error", e);
    }
  }, [applyAccessToken, silentRefresh]);

  const logoutAll = useCallback(async () => {
    try {
      const store = await mutateMobileAccountStore<MobileAccountStore>((current) => ({
        store: clearAllMobileAccounts(),
        result: current,
      }));
      await Promise.all(
        store.accounts
          .filter((a) => a.userId !== store.activeUserId)
          .map((a) =>
            revokeMobileSession({
              accessToken: a.accessToken,
              sessionId: a.sessionId ?? null,
            }),
          ),
      );
      await clearSignedOutDeviceData({ allAccountsPush: true });

      if (!DEV_TEST_AUTH_ENABLED) {
        const logoutUrl = `${OPENAUTH_ISSUER}/logout?client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`;
        try {
          await WebBrowser.openAuthSessionAsync(logoutUrl, REDIRECT_URI);
        } catch (browserErr) {
          console.warn("Central OpenAuth logout browser session warning:", browserErr);
        }
      }

      resetTimeZoneSync();
      resetDisplayNameSuggestion();
      setAccounts([]);
      setToken(null);
      setUser(null);
    } catch (e) {
      console.error("Logout all error", e);
    }
  }, []);

  // Axios 401 → refresh failed permanently → clear local session (no extra browser).
  useEffect(() => {
    setAuthFailureHandler(async () => {
      await clearLocalSessionState();
    });
    return () => setAuthFailureHandler(null);
  }, [clearLocalSessionState]);

  async function exchangeCodeForToken(code: string, codeVerifier: string) {
    try {
      setIsLoading(true);
      const res = await fetch(OPENAUTH_TOKEN_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: CLIENT_ID,
          code,
          redirect_uri: REDIRECT_URI,
          code_verifier: codeVerifier,
        }).toString(),
      });

      const data = await res.json();
      if (data.access_token) {
        const refreshTok =
          typeof data.refresh_token === "string" && data.refresh_token ? data.refresh_token : null;
        await persistTokenPair(data.access_token, refreshTok, null);
        const decoded = tryDecodeJwtUser(data.access_token);
        const sessionId = await registerMobileSession(data.access_token);
        if (decoded) {
          await clearWidgetPreferences().catch(() => {});
          resetWidgetsLoggedOut();
          resetTimeZoneSync();
          resetDisplayNameSuggestion();
          const nextStore = await syncAccountToStore({
            userId: decoded.userId,
            email: decoded.email,
            accessToken: data.access_token,
            refreshToken: refreshTok,
            sessionId,
            updatedAt: Date.now(),
          });
          triggerPushRegistrationForStore(nextStore);
        }
        applyAccessToken(data.access_token);
      }
    } catch (e) {
      console.error("Code exchange failed", e);
    } finally {
      setIsLoading(false);
    }
  }

  const login = async () => {
    // Persist the sYnID browser session so a rare full re-auth can be a quick sign-in.
    const result = await promptAsync({ preferEphemeralSession: false });
    // Exchange the code right here, in the sign-in handler, with the PKCE
    // verifier of the request that was just prompted. Each sign-in is
    // exchanged exactly once.
    if (result.type === "success" && result.params.code && request?.codeVerifier) {
      await exchangeCodeForToken(result.params.code, request.codeVerifier);
    }
  };

  const addAccount = async () => {
    const store = await readMobileAccountStore();
    if (store.accounts.length >= MAX_MOBILE_ACCOUNTS) {
      return;
    }
    const result = await promptAddAccountAsync({ preferEphemeralSession: false });
    if (result.type === "success" && result.params.code && addAccountRequest?.codeVerifier) {
      await exchangeCodeForToken(result.params.code, addAccountRequest.codeVerifier);
    }
  };

  const loginWithTestAccountInternal = useCallback(async (opts?: {
    userId?: string;
    email?: string;
    displayName?: string;
  }) => {
    if (!DEV_TEST_AUTH_ENABLED) {
      return;
    }
    const existingStore = await readMobileAccountStore();
    let payload: { userId?: string; email?: string; displayName?: string } = {};
    if (opts?.userId) {
      payload = opts;
    } else if (existingStore.accounts.length > 0) {
      const used = new Set(existingStore.accounts.map((a) => a.userId));
      const nextSeed = TEST_ACCOUNT_SEEDS.find((s) => !used.has(s.userId));
      if (!nextSeed) {
        throw new Error(`Maximum ${MAX_MOBILE_ACCOUNTS} accounts reached`);
      }
      payload = {
        userId: nextSeed.userId,
        email: nextSeed.email,
        displayName: nextSeed.displayName,
      };
    }

    setIsLoading(true);
    try {
      const res = await apiClient.post(
        "/api/v1/dev/test-login",
        payload,
        { skipAuthRefresh: true }
      );
      const testToken = res.data?.token;
      if (typeof testToken !== "string" || !testToken) {
        throw new Error("Test login did not return a session token.");
      }
      const userId = String(res.data?.userId || payload.userId || "user_mobile_e2e");
      const email = String(res.data?.email || payload.email || "mobile-e2e@e2e.local");

      await clearWidgetPreferences().catch(() => {});
      resetWidgetsLoggedOut();
      resetTimeZoneSync();
      resetDisplayNameSuggestion();

      await persistTokenPair(testToken, null, null);
      await syncAccountToStore({
        userId,
        email,
        displayName: payload.displayName ?? null,
        accessToken: testToken,
        refreshToken: null,
        sessionId: null,
        updatedAt: Date.now(),
      });
      applyAccessToken(testToken);
      setUser({ userId, email });
    } finally {
      setIsLoading(false);
    }
  }, [applyAccessToken, syncAccountToStore]);

  const loginWithTestAccount = useCallback(async () => {
    await loginWithTestAccountInternal();
  }, [loginWithTestAccountInternal]);

  const addTestAccount = useCallback(
    async (opts?: { userId?: string; email?: string; displayName?: string }) => {
      const store = await readMobileAccountStore();
      if (store.accounts.length >= MAX_MOBILE_ACCOUNTS) {
        throw new Error(`Maximum ${MAX_MOBILE_ACCOUNTS} accounts reached`);
      }
      await loginWithTestAccountInternal(opts);
    },
    [loginWithTestAccountInternal],
  );

  const needsAccountSelection = !token && accounts.length > 0;

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        accounts,
        needsAccountSelection,
        isLoading,
        login,
        addAccount,
        loginWithTestAccount,
        addTestAccount,
        switchAccount,
        logout,
        logoutAll,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);

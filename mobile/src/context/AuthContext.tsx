import * as Sentry from '@sentry/react-native';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as SecureStore from 'expo-secure-store';
import { useAuthRequest } from 'expo-auth-session';
import { callMobileApi } from '../api/callMobileApi';
import {
  TOKEN_KEY,
  REFRESH_TOKEN_KEY,
  OPENAUTH_ISSUER,
  OPENAUTH_CLIENT_ID,
  OPENAUTH_TOKEN_ENDPOINT,
  getActiveAccountId,
  mutateMobileAccountStore,
  readMobileAccountStore,
  refreshTargetAccountTokens,
  registerMobileSession,
  revokeMobileSession,
  sessionRefresh,
  setAuthFailureHandler,
} from '../api/client';
import { DEV_TEST_AUTH_ENABLED } from '../api/devTestAuth';
import {
  MAX_MOBILE_ACCOUNTS,
  MOBILE_SESSION_ID_KEY,
  clearAllMobileAccounts,
  formatSessionExpiredMessage,
  formatShortAccountId,
  mapRefreshFailureToSwitchError,
  migrateLegacyMobileSession,
  removeMobileAccountOnSignOut,
  shouldSignOutAfterRefreshFailure,
  switchMobileAccount,
  tryDecodeMobileJwtUser,
  updateMobileAccountProfile,
  updateMobileAccountTokens,
  upsertMobileAccount,
  type MobileAccountStore,
  type StoredMobileAccount,
  type SwitchAccountResult,
} from '../shared/mobile-session';
import { useToast } from './ToastContext';
import { API_ENDPOINTS } from '../shared';
import { isValidSentryUserId } from '../shared/sentry-scrub';
import { checkHomeTimeZone, resetTimeZoneSync } from '../services/timeZoneSync';
import {
  maybePromptDisplayNameSuggestion,
  resetDisplayNameSuggestion,
} from '../services/displayNameSuggestion';
import { setSnoozeMinutesLocal } from '../services/snoozePreferences';
import { clearSignedOutDeviceData } from '../services/signOutCleanup';
import {
  requestPushRegistrationForAccounts,
  setAccountSwitchHandler,
} from '../services/accountSwitchBridge';
import { clearWidgetPreferences, getWidgetSelectionsState } from '../services/widgetPreferences';
import { resetWidgetsLoggedOut, syncAllWidgets } from '../services/widgetSync';
import { pauseAppLock, resumeAppLock } from '../services/appLock';

WebBrowser.maybeCompleteAuthSession();

const CLIENT_ID = OPENAUTH_CLIENT_ID;
const REDIRECT_URI = 'https://synx.christran.io/mobile/callback';

const TEST_ACCOUNT_SEEDS = [
  { userId: 'user_mobile_e2e', email: 'mobile-e2e@e2e.local', displayName: 'Test Account 1' },
  { userId: 'user_mobile_e2e_2', email: 'mobile-e2e-2@e2e.local', displayName: 'Test Account 2' },
  { userId: 'user_mobile_e2e_3', email: 'mobile-e2e-3@e2e.local', displayName: 'Test Account 3' },
  { userId: 'user_mobile_e2e_4', email: 'mobile-e2e-4@e2e.local', displayName: 'Test Account 4' },
  { userId: 'user_mobile_e2e_5', email: 'mobile-e2e-5@e2e.local', displayName: 'Test Account 5' },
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
  addTestAccount: (opts?: {
    userId?: string;
    email?: string;
    displayName?: string;
  }) => Promise<void>;
  switchAccount: (targetUserId: string) => Promise<SwitchAccountResult>;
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
  switchAccount: async () => ({
    ok: false,
    error: 'account_not_found',
    message: 'Auth provider not mounted.',
  }),
  logout: async () => {},
  logoutAll: async () => {},
  refreshUser: async () => {},
});

const tryDecodeJwtUser = tryDecodeMobileJwtUser;

async function persistTokenPair(
  accessToken: string,
  refreshToken?: string | null,
  sessionId?: string | null,
) {
  await SecureStore.setItemAsync(TOKEN_KEY, accessToken);
  if (typeof refreshToken === 'string' && refreshToken.length > 0) {
    await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken);
  } else if (refreshToken === null) {
    await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY).catch(() => {});
  }
  if (typeof sessionId === 'string' && sessionId.length > 0) {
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
    const res = await callMobileApi<{
      settings?: {
        userId?: string;
        email?: string;
        displayName?: string | null;
        displayNameSet?: boolean;
        timeZone?: string | null;
        suggestedDisplayName?: string | null;
        snoozeMinutes?: number;
      };
    }>(API_ENDPOINTS.settings.get());
    const settings = res.data?.settings;
    if (settings) checkHomeTimeZone(settings.timeZone ?? null).catch(() => {});
    // One-time offer of the sign-in provider's name as the display name.
    if (settings) maybePromptDisplayNameSuggestion(settings.suggestedDisplayName);
    if (settings && typeof settings.snoozeMinutes === 'number') {
      setSnoozeMinutesLocal(settings.snoozeMinutes).catch(() => {});
    }
    if (settings?.userId || settings?.email) {
      return {
        userId: settings.userId || '',
        email: settings.email || '',
        displayName: settings.displayNameSet ? settings.displayName || '' : null,
      };
    }
  } catch {
    // fall through to JWT decode
  }
  const stored = await SecureStore.getItemAsync(TOKEN_KEY);
  return stored ? tryDecodeJwtUser(stored) : null;
}

function syncMobileSentryUser(userId: string | null): void {
  Sentry.setUser(isValidSentryUserId(userId) ? { id: userId } : null);
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { showToast } = useToast();
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accounts, setAccounts] = useState<StoredMobileAccount[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const userRef = useRef<AuthUser | null>(null);
  const tokenRef = useRef<string | null>(null);
  const activeUserId = user?.userId ?? null;
  useEffect(() => {
    syncMobileSentryUser(activeUserId);
  }, [activeUserId]);
  useEffect(() => {
    userRef.current = user;
    tokenRef.current = token;
  }, [user, token]);
  const initialAppState: AppStateStatus =
    AppState.currentState === 'active' ||
    AppState.currentState === 'background' ||
    AppState.currentState === 'inactive' ||
    AppState.currentState === 'extension' ||
    AppState.currentState === 'unknown'
      ? AppState.currentState
      : 'active';
  const appStateRef = useRef<AppStateStatus>(initialAppState);
  const activeAccountIdRef = useRef<string | null>(null);
  const silentRefreshInflight = useRef<{
    accountId: string | null;
    promise: Promise<boolean>;
  } | null>(null);
  const clearLocalSessionInflight = useRef<Promise<boolean> | null>(null);

  const discovery = {
    authorizationEndpoint: `${OPENAUTH_ISSUER}/authorize`,
    tokenEndpoint: OPENAUTH_TOKEN_ENDPOINT,
  };

  const [request, , promptAsync] = useAuthRequest(
    {
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      responseType: 'code',
      usePKCE: true,
    },
    discovery,
  );

  const [addAccountRequest, , promptAddAccountAsync] = useAuthRequest(
    {
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      responseType: 'code',
      usePKCE: true,
      extraParams: { prompt: 'login' },
    },
    discovery,
  );

  const applyAccessToken = useCallback(
    (accessToken: string, expectedUserId?: string | null): boolean => {
      if (expectedUserId && activeAccountIdRef.current !== expectedUserId) {
        console.warn(
          `[auth:refresh] Dropping stale applyAccessToken for ${formatShortAccountId(expectedUserId)} (active=${formatShortAccountId(activeAccountIdRef.current)})`,
        );
        return false;
      }
      const decoded = tryDecodeJwtUser(accessToken);
      if (expectedUserId && decoded?.userId && decoded.userId !== expectedUserId) {
        console.warn(
          `[auth:refresh] Dropping mismatched JWT for ${formatShortAccountId(decoded.userId)} (expected=${formatShortAccountId(expectedUserId)})`,
        );
        return false;
      }
      setToken((prev) => (prev === accessToken ? prev : accessToken));
      if (decoded) {
        setUser((prev) =>
          prev && prev.userId === decoded.userId && prev.email === decoded.email ? prev : decoded,
        );
      }
      return true;
    },
    [],
  );

  const syncAccountToStore = useCallback(
    async (account: StoredMobileAccount): Promise<MobileAccountStore> => {
      const nextStore = await mutateMobileAccountStore((existing) => {
        const res = upsertMobileAccount(existing, account, MAX_MOBILE_ACCOUNTS);
        return { store: res.ok ? res.store : existing, result: res.ok ? res.store : existing };
      });
      setAccounts(nextStore.accounts);
      return nextStore;
    },
    [],
  );

  const clearLocalSessionState = useCallback(
    async (expectedUserId?: string | null) => {
      while (clearLocalSessionInflight.current) {
        const cleaned = await clearLocalSessionInflight.current;
        if (cleaned) {
          return;
        }
      }

      const run = (async (): Promise<boolean> => {
        if (expectedUserId && activeAccountIdRef.current !== expectedUserId) {
          console.warn(
            `[auth:cleanup] Skipping stale cleanup for ${formatShortAccountId(expectedUserId)} (active=${formatShortAccountId(activeAccountIdRef.current)})`,
          );
          return false;
        }

        type ClearLocalOutcome =
          | { type: 'skipped' }
          | { type: 'cleared'; removedEmail: string | null }
          | {
              type: 'removed';
              outcome: Exclude<
                ReturnType<typeof removeMobileAccountOnSignOut>,
                { outcome: 'signed_out' }
              >;
              activeId: string | null;
              activeToken: string | null;
              removedEmail: string | null;
            };
        const fallbackActiveId = activeAccountIdRef.current ?? userRef.current?.userId ?? null;
        const fallbackToken = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
        const outcome = await mutateMobileAccountStore<ClearLocalOutcome>((store) => {
          const activeId = store.activeUserId ?? fallbackActiveId;
          if (expectedUserId && activeId !== expectedUserId) {
            return { store, result: { type: 'skipped' } };
          }
          if (
            !expectedUserId &&
            store.accounts.length === 0 &&
            !tokenRef.current &&
            !activeAccountIdRef.current
          ) {
            return { store, result: { type: 'skipped' } };
          }
          const removedEmail =
            (activeId && store.accounts.find((a) => a.userId === activeId)?.email) ||
            userRef.current?.email ||
            null;
          if (store.accounts.length <= 1) {
            return {
              store: clearAllMobileAccounts(),
              result: { type: 'cleared', removedEmail },
            };
          }
          const activeToken =
            (activeId && store.accounts.find((a) => a.userId === activeId)?.accessToken) ||
            fallbackToken;
          const res = removeMobileAccountOnSignOut(store, activeId);
          if (res.outcome === 'auto_switched' || res.outcome === 'select_account') {
            return {
              store: res.store,
              result: { type: 'removed', outcome: res, activeId, activeToken, removedEmail },
            };
          }
          return {
            store: clearAllMobileAccounts(),
            result: { type: 'cleared', removedEmail },
          };
        });

        if (outcome.type === 'skipped') {
          return false;
        }

        if (outcome.type === 'removed' && outcome.outcome.outcome === 'auto_switched') {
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
          activeAccountIdRef.current = outcome.outcome.nextAccount.userId;
          setAccounts(outcome.outcome.store.accounts);
          applyAccessToken(
            outcome.outcome.nextAccount.accessToken,
            outcome.outcome.nextAccount.userId,
          );
          setUser({
            userId: outcome.outcome.nextAccount.userId,
            email: outcome.outcome.nextAccount.email,
          });
          if (Platform.OS === 'android') {
            await syncAllWidgets(
              undefined,
              { isAccountSwitch: true },
              outcome.outcome.nextAccount.userId,
            );
          }
          showToast(formatSessionExpiredMessage(outcome.removedEmail), 'error');
          return true;
        }
        if (outcome.type === 'removed' && outcome.outcome.outcome === 'select_account') {
          await clearSignedOutDeviceData({
            keepPushTokenStored: true,
            signedOutUserId: outcome.activeId ?? undefined,
            signedOutAccessToken: outcome.activeToken ?? undefined,
          });
          resetTimeZoneSync();
          resetDisplayNameSuggestion();
          activeAccountIdRef.current = null;
          setAccounts(outcome.outcome.remainingAccounts);
          setToken(null);
          setUser(null);
          showToast(formatSessionExpiredMessage(outcome.removedEmail), 'error');
          return true;
        }
        await clearSignedOutDeviceData({ signedOutUserId: fallbackActiveId ?? undefined });
        resetTimeZoneSync();
        resetDisplayNameSuggestion();
        activeAccountIdRef.current = null;
        setToken(null);
        setUser(null);
        setAccounts([]);
        showToast(formatSessionExpiredMessage(outcome.removedEmail), 'error');
        return true;
      })().finally(() => {
        if (clearLocalSessionInflight.current === run) {
          clearLocalSessionInflight.current = null;
        }
      });

      clearLocalSessionInflight.current = run;
      await run;
    },
    [applyAccessToken, showToast],
  );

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
  const silentRefresh = useCallback(
    async (expectedUserId?: string | null): Promise<boolean> => {
      const targetAccountId =
        expectedUserId !== undefined
          ? expectedUserId
          : (activeAccountIdRef.current ?? (await getActiveAccountId()));

      if (
        silentRefreshInflight.current &&
        silentRefreshInflight.current.accountId === targetAccountId
      ) {
        return silentRefreshInflight.current.promise;
      }

      const run = (async (): Promise<boolean> => {
        const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
        if (!refreshToken) {
          return false;
        }

        if (
          targetAccountId &&
          activeAccountIdRef.current &&
          activeAccountIdRef.current !== targetAccountId
        ) {
          console.warn(
            `[auth:refresh] Dropping silentRefresh before request for ${formatShortAccountId(targetAccountId)} (active=${formatShortAccountId(activeAccountIdRef.current)})`,
          );
          return false;
        }

        const result = await sessionRefresh.refresh(targetAccountId ?? undefined);

        if (targetAccountId && activeAccountIdRef.current !== targetAccountId) {
          console.warn(
            `[auth:refresh] Dropping stale silentRefresh result for ${formatShortAccountId(targetAccountId)} (active=${formatShortAccountId(activeAccountIdRef.current)})`,
          );
          return false;
        }

        if (result.ok) {
          if (result.accountId && targetAccountId && result.accountId !== targetAccountId) {
            return false;
          }
          const applied = applyAccessToken(result.tokens.accessToken, targetAccountId);
          if (!applied) return false;

          const decoded = tryDecodeJwtUser(result.tokens.accessToken);
          const accountIdToUpdate = targetAccountId ?? decoded?.userId ?? null;
          if (accountIdToUpdate) {
            const existingSessionId = await SecureStore.getItemAsync(MOBILE_SESSION_ID_KEY).catch(
              () => null,
            );
            const nextStore = await mutateMobileAccountStore<MobileAccountStore | null>((store) => {
              if (store.accounts.length === 0 && decoded) {
                const res = upsertMobileAccount(
                  store,
                  {
                    userId: decoded.userId,
                    email: decoded.email,
                    accessToken: result.tokens.accessToken,
                    refreshToken: result.tokens.refreshToken,
                    sessionId: existingSessionId,
                    updatedAt: Date.now(),
                  },
                  MAX_MOBILE_ACCOUNTS,
                );
                return { store: res.ok ? res.store : store, result: res.ok ? res.store : null };
              }
              if (store.activeUserId !== accountIdToUpdate) {
                console.warn(
                  `[auth:refresh] Dropping silentRefresh store write for ${formatShortAccountId(accountIdToUpdate)} (active=${formatShortAccountId(store.activeUserId)})`,
                );
                return { store, result: null };
              }
              const patched = updateMobileAccountTokens(store, accountIdToUpdate, {
                accessToken: result.tokens.accessToken,
                refreshToken: result.tokens.refreshToken,
                ...(existingSessionId ? { sessionId: existingSessionId } : {}),
              });
              return { store: patched, result: patched };
            });
            if (nextStore) {
              setAccounts(nextStore.accounts);
              triggerPushRegistrationForStore(nextStore);
            }
          }
          void registerMobileSession(result.tokens.accessToken, targetAccountId);
          return true;
        }

        if (result.reason !== 'stale_account' && shouldSignOutAfterRefreshFailure(result.reason)) {
          await clearLocalSessionState(targetAccountId);
        }
        return false;
      })().finally(() => {
        if (silentRefreshInflight.current?.promise === run) {
          silentRefreshInflight.current = null;
        }
      });

      silentRefreshInflight.current = { accountId: targetAccountId, promise: run };
      return run;
    },
    [applyAccessToken, clearLocalSessionState],
  );

  useEffect(() => {
    async function loadSession() {
      try {
        let store = await readMobileAccountStore();
        const storedToken = await SecureStore.getItemAsync(TOKEN_KEY);
        const storedRefresh = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
        const storedSessionId = await SecureStore.getItemAsync(MOBILE_SESSION_ID_KEY);

        if (store.accounts.length === 0 && storedToken) {
          const decoded = tryDecodeJwtUser(storedToken);
          store = await mutateMobileAccountStore((current) => {
            if (current.accounts.length > 0) {
              return { store: current, result: current };
            }
            const migrated = migrateLegacyMobileSession(current, {
              userId: decoded?.userId || 'user_mobile_e2e',
              email: decoded?.email || 'mobile-e2e@e2e.local',
              accessToken: storedToken,
              refreshToken: storedRefresh,
              sessionId: storedSessionId,
            });
            return { store: migrated, result: migrated };
          });
        }

        if (store.accounts.length > 0 && !store.activeUserId) {
          activeAccountIdRef.current = null;
          setAccounts(store.accounts);
          setToken(null);
          setUser(null);
          return;
        }

        if (store.activeUserId) {
          activeAccountIdRef.current = store.activeUserId;
          setAccounts(store.accounts);
          const activeAcc = store.accounts.find((a) => a.userId === store.activeUserId);
          if (activeAcc && activeAcc.accessToken !== storedToken) {
            await persistTokenPair(
              activeAcc.accessToken,
              activeAcc.refreshToken,
              activeAcc.sessionId ?? null,
            );
          }
        } else if (storedToken) {
          activeAccountIdRef.current = tryDecodeJwtUser(storedToken)?.userId ?? null;
        }

        if (activeAccountIdRef.current) {
          await getWidgetSelectionsState(activeAccountIdRef.current);
        }

        const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
        if (refreshToken) {
          const ok = await silentRefresh(activeAccountIdRef.current);
          if (ok) return;
        }

        // Legacy installs / dev test tokens: access token only — keep working until expired.
        const currentToken = await SecureStore.getItemAsync(TOKEN_KEY);
        if (currentToken) {
          applyAccessToken(currentToken, activeAccountIdRef.current);
          const activeAcc = store.activeUserId
            ? store.accounts.find((a) => a.userId === store.activeUserId)
            : undefined;
          if (activeAcc) {
            setUser({ userId: activeAcc.userId, email: activeAcc.email });
          }
        }
      } catch (e) {
        console.error('Failed to load session from SecureStore', e);
      } finally {
        setIsLoading(false);
      }
    }
    void loadSession();
  }, [applyAccessToken, silentRefresh]);

  // Load the user for each new access token. A response for a token that has
  // since changed (or been signed out) is ignored.
  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    fetchSessionUser()
      .then(async (loaded) => {
        if (!cancelled && loaded) {
          if (
            activeAccountIdRef.current &&
            loaded.userId &&
            activeAccountIdRef.current !== loaded.userId
          ) {
            return;
          }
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
      if (prev.match(/inactive|background/) && next === 'active') {
        silentRefresh()
          .then((ok) => {
            // Notices travel to another time zone while the app was in the background.
            if (ok) return checkHomeTimeZone();
            return undefined;
          })
          .catch(() => {});
      }
    };
    const sub = AppState.addEventListener('change', onChange);
    return () => sub.remove();
  }, [silentRefresh]);

  const switchAccount = useCallback(
    async (targetUserId: string): Promise<SwitchAccountResult> => {
      const fromShort = formatShortAccountId(activeAccountIdRef.current);
      const targetShort = formatShortAccountId(targetUserId);
      console.info(`[auth:switch] Starting switch from=${fromShort} to=${targetShort}`);

      const initialStore = await readMobileAccountStore();
      const target = initialStore.accounts.find((a) => a.userId === targetUserId);
      if (!target) {
        console.warn(`[auth:switch] Target account not found: ${targetShort}`);
        return {
          ok: false,
          error: 'account_not_found',
          message: 'That account is no longer signed in on this device.',
        };
      }

      let refreshedTokens: { accessToken: string; refreshToken: string | null } | null = null;
      if (target.refreshToken) {
        console.info(`[auth:switch] Refreshing target account ${targetShort}`);
        const refreshed = await refreshTargetAccountTokens(targetUserId, target.refreshToken);
        if (!refreshed.ok) {
          console.warn(
            `[auth:switch] Target refresh failed for ${targetShort}: ${refreshed.reason}`,
          );
          return {
            ok: false,
            ...mapRefreshFailureToSwitchError(refreshed.reason),
          };
        }
        console.info(
          `[auth:switch] Target refresh succeeded for ${targetShort} (rotated=${refreshed.rotatedRefreshToken})`,
        );
        refreshedTokens = refreshed.tokens;
      }

      console.info(`[auth:switch] Committing atomic switch to ${targetShort}`);
      const prevActiveId = activeAccountIdRef.current;
      const prevUser = userRef.current;
      const prevTokenVal = tokenRef.current;

      try {
        const committed = await mutateMobileAccountStore<{
          result: SwitchAccountResult;
          store: MobileAccountStore;
        }>(async (store) => {
          const baseStore = refreshedTokens
            ? updateMobileAccountTokens(store, targetUserId, {
                accessToken: refreshedTokens.accessToken,
                refreshToken: refreshedTokens.refreshToken,
              })
            : store;
          const switched = switchMobileAccount(baseStore, targetUserId);
          if (!switched.ok) {
            return {
              store,
              result: {
                result: {
                  ok: false,
                  error: 'account_not_found',
                  message: 'That account is no longer signed in on this device.',
                },
                store,
              },
            };
          }

          const prevStoredToken = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
          const prevStoredRefresh = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY).catch(
            () => null,
          );
          const prevStoredSessionId = await SecureStore.getItemAsync(MOBILE_SESSION_ID_KEY).catch(
            () => null,
          );

          try {
            await persistTokenPair(
              switched.account.accessToken,
              switched.account.refreshToken,
              switched.account.sessionId ?? null,
            );
          } catch (persistErr) {
            console.warn(`[auth:switch] Failed persisting tokens for ${targetShort}:`, persistErr);
            if (prevStoredToken) {
              await persistTokenPair(prevStoredToken, prevStoredRefresh, prevStoredSessionId).catch(
                () => {},
              );
            } else {
              await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
              await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY).catch(() => {});
              await SecureStore.deleteItemAsync(MOBILE_SESSION_ID_KEY).catch(() => {});
            }
            return {
              store,
              result: {
                result: {
                  ok: false,
                  error: 'storage_error',
                  message: "Couldn't save the switched account on this device. Please try again.",
                },
                store,
              },
            };
          }

          await clearWidgetPreferences().catch(() => {});
          resetTimeZoneSync();
          resetDisplayNameSuggestion();

          activeAccountIdRef.current = switched.account.userId;
          setAccounts(switched.store.accounts);
          applyAccessToken(switched.account.accessToken, switched.account.userId);
          setUser({
            userId: switched.account.userId,
            email: switched.account.email,
          });

          return {
            store: switched.store,
            result: {
              result: { ok: true, account: switched.account },
              store: switched.store,
            },
          };
        });

        if (committed.result.ok) {
          if (Platform.OS === 'android') {
            await syncAllWidgets(
              undefined,
              { isAccountSwitch: true },
              committed.result.account.userId,
            );
          }
          triggerPushRegistrationForStore(committed.store);
          if (refreshedTokens) {
            void registerMobileSession(
              committed.result.account.accessToken,
              committed.result.account.userId,
            );
          }
          console.info(`[auth:switch] Switch complete to ${targetShort}`);
        } else {
          console.warn(
            `[auth:switch] Switch aborted for ${targetShort}: ${committed.result.error}`,
          );
        }

        return committed.result;
      } catch (err) {
        console.warn(`[auth:switch] Atomic commit failed for ${targetShort}:`, err);
        activeAccountIdRef.current = prevActiveId;
        setToken(prevTokenVal);
        setUser(prevUser);
        setAccounts(initialStore.accounts);
        return {
          ok: false,
          error: 'storage_error',
          message: "Couldn't save the switched account on this device. Please try again.",
        };
      }
    },
    [applyAccessToken],
  );

  useEffect(() => {
    setAccountSwitchHandler(async (userId) => (await switchAccount(userId)).ok);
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
            res.outcome === 'auto_switched' || res.outcome === 'select_account'
              ? res.store
              : clearAllMobileAccounts(),
          result: { activeId: currentActiveId, outcome: res },
        };
      });

      if (outcome.outcome === 'auto_switched') {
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
        activeAccountIdRef.current = outcome.nextAccount.userId;
        setAccounts(outcome.store.accounts);
        applyAccessToken(outcome.nextAccount.accessToken, outcome.nextAccount.userId);
        setUser({
          userId: outcome.nextAccount.userId,
          email: outcome.nextAccount.email,
        });
        if (Platform.OS === 'android') {
          await syncAllWidgets(undefined, { isAccountSwitch: true }, outcome.nextAccount.userId);
        }
        if (outcome.nextAccount.refreshToken) {
          void silentRefresh(outcome.nextAccount.userId);
        } else {
          triggerPushRegistrationForStore(outcome.store);
        }
        return;
      }

      if (outcome.outcome === 'select_account') {
        await clearSignedOutDeviceData({
          keepPushTokenStored: true,
          signedOutUserId: activeId ?? undefined,
          signedOutAccessToken: fallbackToken ?? undefined,
        });
        resetTimeZoneSync();
        resetDisplayNameSuggestion();
        activeAccountIdRef.current = null;
        setAccounts(outcome.remainingAccounts);
        setToken(null);
        setUser(null);
        return;
      }

      await clearSignedOutDeviceData({ signedOutUserId: activeId ?? undefined });

      if (!DEV_TEST_AUTH_ENABLED) {
        const logoutUrl = `${OPENAUTH_ISSUER}/logout?client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`;
        pauseAppLock();
        try {
          await WebBrowser.openAuthSessionAsync(logoutUrl, REDIRECT_URI);
        } catch (browserErr) {
          console.warn('Central OpenAuth logout browser session warning:', browserErr);
        } finally {
          resumeAppLock();
        }
      }

      resetTimeZoneSync();
      resetDisplayNameSuggestion();
      activeAccountIdRef.current = null;
      setAccounts([]);
      setToken(null);
      setUser(null);
    } catch (e) {
      console.error('Logout error', e);
    }
  }, [applyAccessToken, silentRefresh]);

  const logoutAll = useCallback(async () => {
    try {
      const store = await mutateMobileAccountStore((current) => ({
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
        pauseAppLock();
        try {
          await WebBrowser.openAuthSessionAsync(logoutUrl, REDIRECT_URI);
        } catch (browserErr) {
          console.warn('Central OpenAuth logout browser session warning:', browserErr);
        } finally {
          resumeAppLock();
        }
      }

      resetTimeZoneSync();
      resetDisplayNameSuggestion();
      activeAccountIdRef.current = null;
      setAccounts([]);
      setToken(null);
      setUser(null);
    } catch (e) {
      console.error('Logout all error', e);
    }
  }, []);

  // Axios 401 → refresh failed permanently → clear local session (no extra browser).
  useEffect(() => {
    setAuthFailureHandler(async (expectedAccountId) => {
      await clearLocalSessionState(expectedAccountId);
    });
    return () => setAuthFailureHandler(null);
  }, [clearLocalSessionState]);

  async function exchangeCodeForToken(code: string, codeVerifier: string) {
    try {
      setIsLoading(true);
      const res = await fetch(OPENAUTH_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: CLIENT_ID,
          code,
          redirect_uri: REDIRECT_URI,
          code_verifier: codeVerifier,
        }).toString(),
      });

      const data = await res.json();
      if (data.access_token) {
        const refreshTok =
          typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : null;
        await persistTokenPair(data.access_token, refreshTok, null);
        const decoded = tryDecodeJwtUser(data.access_token);
        const prevUserId = activeAccountIdRef.current;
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
            sessionId: null,
            updatedAt: Date.now(),
          });
          activeAccountIdRef.current = decoded.userId;
          triggerPushRegistrationForStore(nextStore);
        }
        await registerMobileSession(data.access_token, decoded?.userId);
        if (
          applyAccessToken(data.access_token, decoded?.userId) &&
          Platform.OS === 'android' &&
          decoded &&
          prevUserId &&
          prevUserId !== decoded.userId
        ) {
          void syncAllWidgets(undefined, { isAccountSwitch: true }, decoded.userId);
        }
      }
    } catch (e) {
      console.error('Code exchange failed', e);
    } finally {
      setIsLoading(false);
    }
  }

  const login = async () => {
    // Persist the sYnID browser session so a rare full re-auth can be a quick sign-in.
    pauseAppLock();
    let result;
    try {
      result = await promptAsync({ preferEphemeralSession: false });
    } finally {
      resumeAppLock();
    }
    // Exchange the code right here, in the sign-in handler, with the PKCE
    // verifier of the request that was just prompted. Each sign-in is
    // exchanged exactly once.
    if (result.type === 'success' && result.params.code && request?.codeVerifier) {
      await exchangeCodeForToken(result.params.code, request.codeVerifier);
    }
  };

  const addAccount = async () => {
    const store = await readMobileAccountStore();
    if (store.accounts.length >= MAX_MOBILE_ACCOUNTS) {
      return;
    }
    pauseAppLock();
    let result;
    try {
      result = await promptAddAccountAsync({ preferEphemeralSession: false });
    } finally {
      resumeAppLock();
    }
    if (result.type === 'success' && result.params.code && addAccountRequest?.codeVerifier) {
      await exchangeCodeForToken(result.params.code, addAccountRequest.codeVerifier);
    }
  };

  const loginWithTestAccountInternal = useCallback(
    async (opts?: { userId?: string; email?: string; displayName?: string }) => {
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
        const res = await callMobileApi<{ token?: string; userId?: string; email?: string }>(
          API_ENDPOINTS.auth.devTestLogin(),
          payload,
          { skipAuthRefresh: true },
        );
        const testToken = res.data?.token;
        if (typeof testToken !== 'string' || !testToken) {
          throw new Error('Test login did not return a session token.');
        }
        const userId = res.data?.userId || payload.userId || 'user_mobile_e2e';
        const email = res.data?.email || payload.email || 'mobile-e2e@e2e.local';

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
        activeAccountIdRef.current = userId;
        applyAccessToken(testToken, userId);
        setUser({ userId, email });
      } finally {
        setIsLoading(false);
      }
    },
    [applyAccessToken, syncAccountToStore],
  );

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

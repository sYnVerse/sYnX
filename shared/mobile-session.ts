/**
 * Mobile OAuth session helpers (access + refresh tokens).
 * Pure logic — storage and fetch are injected so vitest can cover refresh behavior.
 */

export const MOBILE_ACCESS_TOKEN_KEY = "synx_access_token";
export const MOBILE_REFRESH_TOKEN_KEY = "synx_refresh_token";
export const MOBILE_SESSION_ID_KEY = "synx_session_id";
export const MOBILE_ACCOUNTS_STORE_KEY = "synx_mobile_accounts_v1";
export const MAX_MOBILE_ACCOUNTS = 5;

/** Short non-sensitive account identifier for diagnostic logs. */
export function formatShortAccountId(userId: string | null | undefined): string {
  const trimmed = typeof userId === "string" ? userId.trim() : "";
  if (!trimmed) return "none";
  if (trimmed.length <= 12) return trimmed;
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

/** Best-effort decode of JWT payload for mobile OAuth access tokens. */
export function tryDecodeMobileJwtUser(
  token: string,
): { userId: string; email: string } | null {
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

export interface StoredMobileAccount {
  userId: string;
  email: string;
  displayName?: string | null;
  accessToken: string;
  refreshToken: string | null;
  sessionId?: string | null;
  updatedAt: number;
}

export interface MobileAccountStore {
  activeUserId: string | null;
  accounts: StoredMobileAccount[];
}

export function createEmptyMobileAccountStore(): MobileAccountStore {
  return { activeUserId: null, accounts: [] };
}

export function parseMobileAccountStore(raw: string | null | undefined): MobileAccountStore {
  if (!raw) return createEmptyMobileAccountStore();
  try {
    const parsed = JSON.parse(raw) as {
      activeUserId?: unknown;
      accounts?: unknown;
    };
    const accounts: StoredMobileAccount[] = [];
    const seen = new Set<string>();
    if (Array.isArray(parsed?.accounts)) {
      for (const entry of parsed.accounts) {
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Record<string, unknown>;
        const userId = typeof rec.userId === "string" ? rec.userId.trim() : "";
        const email = typeof rec.email === "string" ? rec.email.trim() : "";
        const accessToken = typeof rec.accessToken === "string" ? rec.accessToken : "";
        if (!userId || !accessToken || seen.has(userId)) continue;
        seen.add(userId);
        accounts.push({
          userId,
          email: email || userId,
          displayName: typeof rec.displayName === "string" ? rec.displayName : null,
          accessToken,
          refreshToken: typeof rec.refreshToken === "string" && rec.refreshToken ? rec.refreshToken : null,
          sessionId: typeof rec.sessionId === "string" && rec.sessionId ? rec.sessionId : null,
          updatedAt: typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0,
        });
      }
    }
    const activeCandidate =
      typeof parsed?.activeUserId === "string" && parsed.activeUserId
        ? parsed.activeUserId
        : null;
    const activeUserId =
      activeCandidate && accounts.some((a) => a.userId === activeCandidate)
        ? activeCandidate
        : null;
    return { activeUserId, accounts: accounts.slice(0, MAX_MOBILE_ACCOUNTS) };
  } catch {
    return createEmptyMobileAccountStore();
  }
}

export function serializeMobileAccountStore(store: MobileAccountStore): string {
  return JSON.stringify({
    activeUserId: store.activeUserId,
    accounts: store.accounts.slice(0, MAX_MOBILE_ACCOUNTS),
  });
}

export function getActiveMobileAccount(
  store: MobileAccountStore,
): StoredMobileAccount | null {
  if (!store.activeUserId) return null;
  return store.accounts.find((a) => a.userId === store.activeUserId) ?? null;
}

export function migrateLegacyMobileSession(
  store: MobileAccountStore,
  legacy: {
    userId: string;
    email: string;
    accessToken: string;
    refreshToken?: string | null;
    sessionId?: string | null;
    now?: number;
  },
): MobileAccountStore {
  if (store.accounts.length > 0) return store;
  const now = legacy.now ?? Date.now();
  return {
    activeUserId: legacy.userId,
    accounts: [
      {
        userId: legacy.userId,
        email: legacy.email,
        displayName: null,
        accessToken: legacy.accessToken,
        refreshToken: legacy.refreshToken ?? null,
        sessionId: legacy.sessionId ?? null,
        updatedAt: now,
      },
    ],
  };
}

export function upsertMobileAccount(
  store: MobileAccountStore,
  account: StoredMobileAccount,
  maxAccounts: number = MAX_MOBILE_ACCOUNTS,
): { ok: true; store: MobileAccountStore } | { ok: false; reason: "limit_reached" } {
  const existingIndex = store.accounts.findIndex((a) => a.userId === account.userId);
  if (existingIndex === -1 && store.accounts.length >= maxAccounts) {
    return { ok: false, reason: "limit_reached" };
  }

  const nextAccounts = [...store.accounts];
  if (existingIndex >= 0) {
    const prev = nextAccounts[existingIndex];
    nextAccounts[existingIndex] = {
      ...prev,
      ...account,
      displayName: account.displayName ?? prev.displayName ?? null,
      refreshToken:
        account.refreshToken !== undefined ? account.refreshToken : prev.refreshToken,
      sessionId: account.sessionId !== undefined ? account.sessionId : prev.sessionId,
    };
  } else {
    nextAccounts.push(account);
  }

  nextAccounts.sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    ok: true,
    store: {
      activeUserId: account.userId,
      accounts: nextAccounts,
    },
  };
}

export function switchMobileAccount(
  store: MobileAccountStore,
  targetUserId: string,
  now: number = Date.now(),
): { ok: true; store: MobileAccountStore; account: StoredMobileAccount } | { ok: false } {
  const idx = store.accounts.findIndex((a) => a.userId === targetUserId);
  if (idx === -1) return { ok: false };

  const updated: StoredMobileAccount = {
    ...store.accounts[idx],
    updatedAt: now,
  };
  const nextAccounts = store.accounts.map((a, i) => (i === idx ? updated : a));
  nextAccounts.sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    ok: true,
    account: updated,
    store: {
      activeUserId: updated.userId,
      accounts: nextAccounts,
    },
  };
}

export function updateMobileAccountTokens(
  store: MobileAccountStore,
  userId: string,
  patch: { accessToken?: string; refreshToken?: string | null; sessionId?: string | null },
): MobileAccountStore {
  let changed = false;
  const nextAccounts = store.accounts.map((acc) => {
    if (acc.userId !== userId) return acc;
    changed = true;
    return {
      ...acc,
      ...(patch.accessToken !== undefined ? { accessToken: patch.accessToken } : {}),
      ...(patch.refreshToken !== undefined ? { refreshToken: patch.refreshToken } : {}),
      ...(patch.sessionId !== undefined ? { sessionId: patch.sessionId } : {}),
    };
  });
  return changed ? { ...store, accounts: nextAccounts } : store;
}

export function updateMobileAccountProfile(
  store: MobileAccountStore,
  userId: string,
  patch: { email?: string; displayName?: string | null },
): MobileAccountStore {
  let changed = false;
  const nextAccounts = store.accounts.map((acc) => {
    if (acc.userId !== userId) return acc;
    const nextEmail = patch.email && patch.email.trim() ? patch.email.trim() : acc.email;
    const nextDisplayName =
      patch.displayName !== undefined ? patch.displayName : acc.displayName;
    if (nextEmail === acc.email && nextDisplayName === acc.displayName) return acc;
    changed = true;
    return {
      ...acc,
      email: nextEmail,
      displayName: nextDisplayName,
    };
  });
  return changed ? { ...store, accounts: nextAccounts } : store;
}

export type MobileSignOutOutcome =
  | { outcome: "signed_out"; store: MobileAccountStore }
  | { outcome: "auto_switched"; store: MobileAccountStore; nextAccount: StoredMobileAccount }
  | {
      outcome: "select_account";
      store: MobileAccountStore;
      remainingAccounts: StoredMobileAccount[];
    };

/**
 * Enforces the Issue #270 single-account sign-out contract:
 * - 0 remaining -> standard full sign-out
 * - 1 remaining -> auto-switch straight into that remaining account
 * - 2+ remaining -> clear active selection and prompt the user to pick next account
 */
export function removeMobileAccountOnSignOut(
  store: MobileAccountStore,
  userIdToRemove: string | null | undefined,
): MobileSignOutOutcome {
  const targetId = userIdToRemove ?? store.activeUserId;
  const remaining = targetId
    ? store.accounts.filter((a) => a.userId !== targetId)
    : [...store.accounts];

  if (remaining.length === 0) {
    return { outcome: "signed_out", store: createEmptyMobileAccountStore() };
  }
  if (remaining.length === 1) {
    const nextAccount = remaining[0];
    return {
      outcome: "auto_switched",
      nextAccount,
      store: {
        activeUserId: nextAccount.userId,
        accounts: remaining,
      },
    };
  }
  return {
    outcome: "select_account",
    remainingAccounts: remaining,
    store: {
      activeUserId: null,
      accounts: remaining,
    },
  };
}

export function clearAllMobileAccounts(): MobileAccountStore {
  return createEmptyMobileAccountStore();
}

export type TokenSet = {
  accessToken: string;
  refreshToken: string | null;
};

export type SessionTokenStore = {
  getAccessToken(): Promise<string | null>;
  getRefreshToken(): Promise<string | null>;
  setAccessToken(token: string): Promise<void>;
  setRefreshToken(token: string): Promise<void>;
  clearSessionTokens(): Promise<void>;
};

export type RefreshFailureReason =
  | "no_refresh_token"
  | "invalid_grant"
  | "http_error"
  | "network"
  | "malformed_response"
  | "stale_account";

export type RefreshResult =
  | { ok: true; tokens: TokenSet; rotatedRefreshToken: boolean; accountId?: string | null }
  | { ok: false; reason: RefreshFailureReason; status?: number; accountId?: string | null };

export type SwitchAccountErrorCode =
  | "account_not_found"
  | "session_expired"
  | "network"
  | "refresh_failed"
  | "storage_error";

export type SwitchAccountResult =
  | { ok: true; account: StoredMobileAccount }
  | {
      ok: false;
      error: SwitchAccountErrorCode;
      message: string;
      reason?: RefreshFailureReason;
    };

export function mapRefreshFailureToSwitchError(
  reason: RefreshFailureReason,
): { error: SwitchAccountErrorCode; message: string; reason: RefreshFailureReason } {
  if (reason === "invalid_grant" || reason === "no_refresh_token") {
    return {
      error: "session_expired",
      message: "That account's session expired. Please sign in again.",
      reason,
    };
  }
  if (reason === "network") {
    return {
      error: "network",
      message: "Couldn't switch accounts while offline. Check your connection and try again.",
      reason,
    };
  }
  return {
    error: "refresh_failed",
    message: "Couldn't switch accounts right now. Please try again.",
    reason,
  };
}

export type SessionRefreshController = {
  refresh: (expectedAccountId?: string | null) => Promise<RefreshResult>;
  /** Test/helper: whether a refresh is currently in flight. */
  isRefreshing: () => boolean;
};

/** Formats a user-facing notice when an account's session expires and is cleared. */
export function formatSessionExpiredMessage(email?: string | null): string {
  const trimmed = typeof email === "string" ? email.trim() : "";
  return trimmed
    ? `Session expired for ${trimmed}. Please sign in again.`
    : "Your session expired. Please sign in again.";
}

/**
 * Sign the user out only when the refresh token is missing or the issuer
 * rejected it (invalid / expired / reused). Transient network or 5xx must not.
 */
export function shouldSignOutAfterRefreshFailure(reason: RefreshFailureReason): boolean {
  return reason === "no_refresh_token" || reason === "invalid_grant";
}

function parseTokenError(data: unknown, status: number): RefreshFailureReason {
  const err =
    data && typeof data === "object" && "error" in data
      ? String((data as { error: unknown }).error)
      : "";
  if (
    status === 400 ||
    status === 401 ||
    err === "invalid_grant" ||
    err === "invalid_token" ||
    err === "expired_token"
  ) {
    return "invalid_grant";
  }
  return "http_error";
}

export async function refreshTokenPair(options: {
  refreshToken: string | null | undefined;
  tokenEndpoint: string;
  clientId: string;
  fetchImpl?: typeof fetch;
}): Promise<RefreshResult> {
  const refreshToken = options.refreshToken;
  if (!refreshToken) {
    return { ok: false, reason: "no_refresh_token" };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchImpl(options.tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: options.clientId,
        refresh_token: refreshToken,
      }).toString(),
    });
  } catch {
    return { ok: false, reason: "network" };
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return { ok: false, reason: "malformed_response", status: res.status };
  }

  if (!res.ok) {
    return { ok: false, reason: parseTokenError(data, res.status), status: res.status };
  }

  const accessToken =
    data && typeof data === "object" && "access_token" in data
      ? (data as { access_token: unknown }).access_token
      : null;
  if (typeof accessToken !== "string" || !accessToken) {
    return { ok: false, reason: "malformed_response", status: res.status };
  }

  const nextRefresh =
    data && typeof data === "object" && "refresh_token" in data
      ? (data as { refresh_token: unknown }).refresh_token
      : undefined;
  const rotatedRefreshToken = typeof nextRefresh === "string" && nextRefresh.length > 0;

  return {
    ok: true,
    tokens: {
      accessToken,
      refreshToken: rotatedRefreshToken ? nextRefresh : refreshToken,
    },
    rotatedRefreshToken,
  };
}

export type AccountRefreshTokenLookup = {
  active: boolean;
  refreshToken: string | null;
};

export function createSessionRefreshController(options: {
  store: SessionTokenStore;
  tokenEndpoint: string;
  clientId: string;
  fetchImpl?: typeof fetch;
  getAccountId?: () => Promise<string | null>;
  getRefreshTokenForAccount?: (accountId: string | null) => Promise<AccountRefreshTokenLookup>;
  commitTokens?: (
    tokens: TokenSet,
    rotatedRefreshToken: boolean,
    accountId: string | null,
  ) => Promise<boolean>;
}): SessionRefreshController {
  let inflight: {
    accountId: string | null | undefined;
    promise: Promise<RefreshResult>;
  } | null = null;

  async function performRefresh(taggedAccountId: string | null | undefined): Promise<RefreshResult> {
    const withAccount = <T extends RefreshResult>(result: T): T =>
      taggedAccountId !== undefined ? { ...result, accountId: taggedAccountId } : result;

    let refreshToken: string | null;
    if (options.getRefreshTokenForAccount && taggedAccountId !== undefined) {
      const lookup = await options.getRefreshTokenForAccount(taggedAccountId);
      if (!lookup.active) {
        return { ok: false, reason: "stale_account", accountId: taggedAccountId };
      }
      refreshToken = lookup.refreshToken;
    } else {
      if (options.getAccountId && taggedAccountId !== undefined) {
        const activeBefore = await options.getAccountId();
        if (activeBefore !== taggedAccountId) {
          return { ok: false, reason: "stale_account", accountId: taggedAccountId };
        }
      }
      refreshToken = await options.store.getRefreshToken();
    }

    const result = await refreshTokenPair({
      refreshToken,
      tokenEndpoint: options.tokenEndpoint,
      clientId: options.clientId,
      fetchImpl: options.fetchImpl,
    });

    if (!result.ok) {
      if (options.getAccountId && taggedAccountId !== undefined) {
        const activeAfter = await options.getAccountId();
        if (activeAfter !== taggedAccountId) {
          return { ok: false, reason: "stale_account", accountId: taggedAccountId };
        }
      }
      return withAccount(result);
    }

    if (options.commitTokens) {
      const committed = await options.commitTokens(
        result.tokens,
        result.rotatedRefreshToken,
        taggedAccountId ?? null,
      );
      if (!committed) {
        return { ok: false, reason: "stale_account", accountId: taggedAccountId ?? null };
      }
      return withAccount(result);
    }

    if (options.getAccountId && taggedAccountId !== undefined) {
      const activeAfter = await options.getAccountId();
      if (activeAfter !== taggedAccountId) {
        return { ok: false, reason: "stale_account", accountId: taggedAccountId };
      }
    }

    await options.store.setAccessToken(result.tokens.accessToken);
    if (result.rotatedRefreshToken && result.tokens.refreshToken) {
      await options.store.setRefreshToken(result.tokens.refreshToken);
    }

    const storedRefresh = result.rotatedRefreshToken
      ? result.tokens.refreshToken
      : await options.store.getRefreshToken();

    return withAccount({
      ok: true,
      tokens: { accessToken: result.tokens.accessToken, refreshToken: storedRefresh },
      rotatedRefreshToken: result.rotatedRefreshToken,
    });
  }

  function refresh(expectedAccountId?: string | null): Promise<RefreshResult> {
    if (expectedAccountId === undefined && !options.getAccountId) {
      if (!inflight || inflight.accountId !== undefined) {
        const promise = performRefresh(undefined).finally(() => {
          if (inflight?.promise === promise) {
            inflight = null;
          }
        });
        inflight = { accountId: undefined, promise };
      }
      return inflight.promise;
    }

    return (async () => {
      const resolvedAccountId =
        expectedAccountId !== undefined
          ? expectedAccountId
          : options.getAccountId
            ? await options.getAccountId()
            : undefined;

      if (inflight && inflight.accountId === resolvedAccountId) {
        return inflight.promise;
      }

      const promise = performRefresh(resolvedAccountId).finally(() => {
        if (inflight?.promise === promise) {
          inflight = null;
        }
      });
      inflight = { accountId: resolvedAccountId, promise };
      return promise;
    })();
  }

  return {
    refresh,
    isRefreshing: () => inflight != null,
  };
}

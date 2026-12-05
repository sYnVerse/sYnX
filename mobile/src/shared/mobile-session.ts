/**
 * Mobile OAuth session helpers (access + refresh tokens).
 * Pure logic — storage and fetch are injected so vitest can cover refresh behavior.
 */

export const MOBILE_ACCESS_TOKEN_KEY = "synx_access_token";
export const MOBILE_REFRESH_TOKEN_KEY = "synx_refresh_token";
export const MOBILE_SESSION_ID_KEY = "synx_session_id";
export const MOBILE_ACCOUNTS_STORE_KEY = "synx_mobile_accounts_v1";
export const MAX_MOBILE_ACCOUNTS = 5;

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
  | "malformed_response";

export type RefreshResult =
  | { ok: true; tokens: TokenSet; rotatedRefreshToken: boolean }
  | { ok: false; reason: RefreshFailureReason; status?: number };

export type SessionRefreshController = {
  refresh: () => Promise<RefreshResult>;
  /** Test/helper: whether a refresh is currently in flight. */
  isRefreshing: () => boolean;
};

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

export function createSessionRefreshController(options: {
  store: SessionTokenStore;
  tokenEndpoint: string;
  clientId: string;
  fetchImpl?: typeof fetch;
}): SessionRefreshController {
  let inflight: Promise<RefreshResult> | null = null;

  async function performRefresh(): Promise<RefreshResult> {
    const refreshToken = await options.store.getRefreshToken();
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

    await options.store.setAccessToken(accessToken);
    if (rotatedRefreshToken) {
      await options.store.setRefreshToken(nextRefresh);
    }

    const storedRefresh = rotatedRefreshToken
      ? nextRefresh
      : await options.store.getRefreshToken();

    return {
      ok: true,
      tokens: { accessToken, refreshToken: storedRefresh },
      rotatedRefreshToken,
    };
  }

  async function refresh(): Promise<RefreshResult> {
    if (!inflight) {
      inflight = performRefresh().finally(() => {
        inflight = null;
      });
    }
    return inflight;
  }

  return {
    refresh,
    isRefreshing: () => inflight != null,
  };
}

/**
 * Mobile OAuth session helpers (access + refresh tokens).
 * Pure logic — storage and fetch are injected so vitest can cover refresh behavior.
 */

import type { RefreshFailureReason } from './mobile-session-refresh';

export {
  refreshTokenPair,
  createSessionRefreshController,
  type TokenSet,
  type SessionTokenStore,
  type RefreshFailureReason,
  type RefreshResult,
  type SessionRefreshController,
  type AccountRefreshTokenLookup,
} from './mobile-session-refresh';

export const MOBILE_ACCESS_TOKEN_KEY = 'synx_access_token';
export const MOBILE_REFRESH_TOKEN_KEY = 'synx_refresh_token';
export const MOBILE_SESSION_ID_KEY = 'synx_session_id';
export const MOBILE_ACCOUNTS_STORE_KEY = 'synx_mobile_accounts_v1';
export const MAX_MOBILE_ACCOUNTS = 5;

/** Short non-sensitive account identifier for diagnostic logs. */
export function formatShortAccountId(userId: string | null | undefined): string {
  const trimmed = typeof userId === 'string' ? userId.trim() : '';
  if (!trimmed) return 'none';
  if (trimmed.length <= 12) return trimmed;
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function readClaimString(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(value);
    default:
      return '';
  }
}

/** Best-effort decode of JWT payload for mobile OAuth access tokens. */
export function tryDecodeMobileJwtUser(token: string): { userId: string; email: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length < 2 || typeof atob !== 'function') return null;
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const b64 = padded + '='.repeat((4 - (padded.length % 4)) % 4);
    const payload: unknown = JSON.parse(atob(b64));
    if (!isObjectRecord(payload)) return null;
    const props = isObjectRecord(payload.properties) ? payload.properties : payload;
    const userId = readClaimString(props.id || props.sub || props.userId);
    const email = readClaimString(props.email);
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

function parseStoredAccountEntry(entry: unknown, seen: Set<string>): StoredMobileAccount | null {
  if (!isObjectRecord(entry)) return null;
  const userId = typeof entry.userId === 'string' ? entry.userId.trim() : '';
  const accessToken = typeof entry.accessToken === 'string' ? entry.accessToken : '';
  if (!userId || !accessToken || seen.has(userId)) return null;
  seen.add(userId);
  const email = typeof entry.email === 'string' ? entry.email.trim() : '';
  return {
    userId,
    email: email || userId,
    displayName: typeof entry.displayName === 'string' ? entry.displayName : null,
    accessToken,
    refreshToken:
      typeof entry.refreshToken === 'string' && entry.refreshToken ? entry.refreshToken : null,
    sessionId: typeof entry.sessionId === 'string' && entry.sessionId ? entry.sessionId : null,
    updatedAt:
      typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0,
  };
}

export function parseMobileAccountStore(raw: string | null | undefined): MobileAccountStore {
  if (!raw) return createEmptyMobileAccountStore();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isObjectRecord(parsed)) return createEmptyMobileAccountStore();
    const accounts: StoredMobileAccount[] = [];
    const seen = new Set<string>();
    if (Array.isArray(parsed.accounts)) {
      for (const entry of parsed.accounts) {
        const account = parseStoredAccountEntry(entry, seen);
        if (account) accounts.push(account);
      }
    }
    const candidate = typeof parsed.activeUserId === 'string' ? parsed.activeUserId : null;
    const activeUserId =
      candidate && accounts.some((a) => a.userId === candidate) ? candidate : null;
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

export function getActiveMobileAccount(store: MobileAccountStore): StoredMobileAccount | null {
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
        updatedAt: legacy.now ?? Date.now(),
      },
    ],
  };
}

export function upsertMobileAccount(
  store: MobileAccountStore,
  account: StoredMobileAccount,
  maxAccounts: number = MAX_MOBILE_ACCOUNTS,
): { ok: true; store: MobileAccountStore } | { ok: false; reason: 'limit_reached' } {
  const existingIndex = store.accounts.findIndex((a) => a.userId === account.userId);
  if (existingIndex === -1 && store.accounts.length >= maxAccounts) {
    return { ok: false, reason: 'limit_reached' };
  }

  const nextAccounts = [...store.accounts];
  if (existingIndex >= 0) {
    const prev = nextAccounts[existingIndex];
    nextAccounts[existingIndex] = {
      ...prev,
      ...account,
      displayName: account.displayName ?? prev.displayName ?? null,
      refreshToken: account.refreshToken !== undefined ? account.refreshToken : prev.refreshToken,
      sessionId: account.sessionId !== undefined ? account.sessionId : prev.sessionId,
    };
  } else {
    nextAccounts.push(account);
  }

  nextAccounts.sort((a, b) => b.updatedAt - a.updatedAt);
  return { ok: true, store: { activeUserId: account.userId, accounts: nextAccounts } };
}

export function switchMobileAccount(
  store: MobileAccountStore,
  targetUserId: string,
  now: number = Date.now(),
): { ok: true; store: MobileAccountStore; account: StoredMobileAccount } | { ok: false } {
  const idx = store.accounts.findIndex((a) => a.userId === targetUserId);
  if (idx === -1) return { ok: false };
  const updated: StoredMobileAccount = { ...store.accounts[idx], updatedAt: now };
  const nextAccounts = store.accounts
    .map((a, i) => (i === idx ? updated : a))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    ok: true,
    account: updated,
    store: { activeUserId: updated.userId, accounts: nextAccounts },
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
    const nextEmail = patch.email?.trim() || acc.email;
    const nextDisplayName = patch.displayName !== undefined ? patch.displayName : acc.displayName;
    if (nextEmail === acc.email && nextDisplayName === acc.displayName) return acc;
    changed = true;
    return { ...acc, email: nextEmail, displayName: nextDisplayName };
  });
  return changed ? { ...store, accounts: nextAccounts } : store;
}

export type MobileSignOutOutcome =
  | { outcome: 'signed_out'; store: MobileAccountStore }
  | { outcome: 'auto_switched'; store: MobileAccountStore; nextAccount: StoredMobileAccount }
  | {
      outcome: 'select_account';
      store: MobileAccountStore;
      remainingAccounts: StoredMobileAccount[];
    };

/**
 * Enforces the Issue #270 single-account sign-out contract.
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
    return { outcome: 'signed_out', store: createEmptyMobileAccountStore() };
  }
  if (remaining.length === 1) {
    return {
      outcome: 'auto_switched',
      nextAccount: remaining[0],
      store: { activeUserId: remaining[0].userId, accounts: remaining },
    };
  }
  return {
    outcome: 'select_account',
    remainingAccounts: remaining,
    store: { activeUserId: null, accounts: remaining },
  };
}

export function clearAllMobileAccounts(): MobileAccountStore {
  return createEmptyMobileAccountStore();
}

export type SwitchAccountErrorCode =
  | 'account_not_found'
  | 'session_expired'
  | 'network'
  | 'refresh_failed'
  | 'storage_error';

export type SwitchAccountResult =
  | { ok: true; account: StoredMobileAccount }
  | {
      ok: false;
      error: SwitchAccountErrorCode;
      message: string;
      reason?: RefreshFailureReason;
    };

export function mapRefreshFailureToSwitchError(reason: RefreshFailureReason): {
  error: SwitchAccountErrorCode;
  message: string;
  reason: RefreshFailureReason;
} {
  if (reason === 'invalid_grant' || reason === 'no_refresh_token') {
    return {
      error: 'session_expired',
      message: "That account's session expired. Please sign in again.",
      reason,
    };
  }
  if (reason === 'network') {
    return {
      error: 'network',
      message: "Couldn't switch accounts while offline. Check your connection and try again.",
      reason,
    };
  }
  return {
    error: 'refresh_failed',
    message: "Couldn't switch accounts right now. Please try again.",
    reason,
  };
}

/** Formats a user-facing notice when an account's session expires and is cleared. */
export function formatSessionExpiredMessage(email?: string | null): string {
  const trimmed = typeof email === 'string' ? email.trim() : '';
  return trimmed
    ? `Session expired for ${trimmed}. Please sign in again.`
    : 'Your session expired. Please sign in again.';
}

/**
 * Sign the user out only when the refresh token is missing or rejected.
 */
export function shouldSignOutAfterRefreshFailure(reason: RefreshFailureReason): boolean {
  return reason === 'no_refresh_token' || reason === 'invalid_grant';
}

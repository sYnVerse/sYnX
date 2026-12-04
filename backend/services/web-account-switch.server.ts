import {
  clearAuthRefreshCookie,
  clearAuthSessionIdCookie,
  serializeAccountVaultCookie,
  serializeAuthRefreshCookie,
  serializeAuthSessionCookie,
  serializeAuthSessionIdCookie,
} from "./auth-cookies.server";
import {
  attachTokenToAuthSession,
  isAuthSessionRevoked,
} from "./auth-sessions.server";
import {
  getAuthClient,
  verifyAccessToken,
  type AuthEnv,
} from "./auth.server";
import {
  removeVaultAccount,
  updateVaultAccountTokens,
  type WebAccountSlot,
} from "./account-vault.server";

export type ActivateWebAccountResult =
  | { ok: true; headers: Headers }
  | { ok: false; remaining: WebAccountSlot[] };

/**
 * Activates a stored web account slot by verifying (or silently refreshing) its
 * tokens, keeping the D1 vault slot up to date, and building response `Headers`
 * with the active session cookies. If expired and unrecoverable, removes the
 * stale slot from the vault and returns the remaining slots.
 */
export async function activateWebAccountSlot(
  request: Request,
  env: (AuthEnv & { DB?: D1Database }) | null | undefined,
  vaultId: string,
  slot: WebAccountSlot,
): Promise<ActivateWebAccountResult> {
  const db = env?.DB;
  let activeAccessToken = slot.accessToken;
  let activeRefreshToken = slot.refreshToken;
  let activeSessionId = slot.sessionId;

  let verified = await verifyAccessToken(request, env, activeAccessToken);

  if (!verified && activeRefreshToken) {
    let sessionRevoked = false;
    if (activeSessionId && db) {
      try {
        sessionRevoked = await isAuthSessionRevoked(db, activeSessionId);
      } catch (err) {
        console.error("Failed to check slot session revocation:", err);
      }
    }

    if (!sessionRevoked) {
      try {
        const client = getAuthClient(request, env);
        const refreshed = await client.refresh(activeRefreshToken, {
          access: activeAccessToken || undefined,
        });
        if (!refreshed.err && refreshed.tokens?.access) {
          const nextAccess = refreshed.tokens.access;
          const nextVerified = await verifyAccessToken(request, env, nextAccess);
          if (nextVerified && nextVerified.userId === slot.userId) {
            let attachedSessionId = activeSessionId;
            let attachOk = true;
            if (db) {
              const attached = await attachTokenToAuthSession(db, {
                sessionId: activeSessionId,
                userId: nextVerified.userId,
                source: "web",
                accessToken: nextAccess,
              });
              if (!attached.ok) {
                attachOk = false;
              } else {
                attachedSessionId = attached.sessionId;
              }
            }
            if (attachOk) {
              verified = nextVerified;
              activeAccessToken = nextAccess;
              if (refreshed.tokens.refresh) {
                activeRefreshToken = refreshed.tokens.refresh;
              }
              activeSessionId = attachedSessionId;
            }
          }
        }
      } catch (err) {
        console.error("Account slot silent refresh failed:", err);
      }
    }
  }

  if (!verified) {
    const remaining = db ? await removeVaultAccount(db, vaultId, slot.userId) : [];
    return { ok: false, remaining };
  }

  if (db) {
    try {
      await updateVaultAccountTokens(db, vaultId, slot.userId, {
        accessToken: activeAccessToken,
        refreshToken: activeRefreshToken,
        sessionId: activeSessionId,
        updatedAt: Date.now(),
      });
    } catch (err) {
      console.error("Failed to update vault slot timestamps on switch:", err);
    }
  }

  const headers = new Headers();
  headers.append("Set-Cookie", serializeAuthSessionCookie(request.url, activeAccessToken));
  if (activeRefreshToken) {
    headers.append("Set-Cookie", serializeAuthRefreshCookie(request.url, activeRefreshToken));
  } else {
    headers.append("Set-Cookie", clearAuthRefreshCookie(request.url));
  }
  if (activeSessionId) {
    headers.append("Set-Cookie", serializeAuthSessionIdCookie(request.url, activeSessionId));
  } else {
    headers.append("Set-Cookie", clearAuthSessionIdCookie(request.url));
  }
  headers.append("Set-Cookie", serializeAccountVaultCookie(request.url, vaultId));

  return { ok: true, headers };
}

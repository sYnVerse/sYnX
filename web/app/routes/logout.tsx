import type { Route } from "./+types/logout";
import { href, redirect } from "react-router";
import { RouteErrorBoundary } from "~/components/RouteErrorBoundary";
import {
  buildAuthClearCookieHeaders,
  clearAccountVaultCookie,
  getAuthSettings,
  isLocalTestAuthAllowed,
  isLocalTestToken,
  parseAccountVaultCookie,
  parseAuthSessionCookie,
  parseSessionIdCookie,
  verifyAccessToken,
  type AuthEnv,
} from "@synx/backend/services/auth.server";
import {
  revokeAuthSessionById,
  revokeAuthSessionForToken,
} from "@synx/backend/services/auth-sessions.server";
import {
  clearVault,
  listVaultSlots,
  removeVaultAccount,
} from "@synx/backend/services/account-vault.server";
import { activateWebAccountSlot } from "@synx/backend/services/web-account-switch.server";
import { planLogoutAction, planLogoutLoader } from "@synx/backend/services/logout-policy.server";
import { getCloudflareContext } from "@synx/backend/services/context.server";
import { broadcastSessionRevoked } from "@synx/backend/services/list-sync-broadcast.server";

async function revokeLocalWebSession(
  request: Request,
  env: (AuthEnv & { DB?: D1Database; LIST_SYNC_DO?: Env["LIST_SYNC_DO"] }) | null | undefined,
  execCtx?: { waitUntil?: (p: Promise<unknown>) => void } | null,
): Promise<string | null> {
  const accessToken = parseAuthSessionCookie(request);
  const sessionId = parseSessionIdCookie(request);
  let resolvedUserId: string | null = null;
  let revokedSessionId: string | null = sessionId;

  if (accessToken) {
    try {
      const verified = await verifyAccessToken(request, env, accessToken);
      if (verified) {
        resolvedUserId = verified.userId;
        if (env?.DB && !isLocalTestToken(accessToken)) {
          const result = await revokeAuthSessionForToken(env.DB, {
            token: accessToken,
            userId: verified.userId,
            source: "web",
            sessionId,
            reason: "logout_local",
          });
          revokedSessionId = result.sessionId;
          broadcastSessionRevoked(execCtx, env, resolvedUserId, {
            sessionId: revokedSessionId,
            reason: "Logged out",
          });
          return resolvedUserId;
        }
      }
    } catch (err) {
      console.error("Failed to revoke web token on local logout:", err);
    }
  }

  if (sessionId && env?.DB) {
    try {
      await revokeAuthSessionById(env.DB, sessionId, "logout_local");
      if (!resolvedUserId) {
        const row = await env.DB
          .prepare("SELECT user_id FROM auth_sessions WHERE id = ?")
          .bind(sessionId)
          .first<{ user_id: string }>();
        resolvedUserId = row?.user_id ?? null;
      }
    } catch (err) {
      console.error("Failed to revoke web session by id on local logout:", err);
    }
  }

  if (resolvedUserId) {
    broadcastSessionRevoked(execCtx, env, resolvedUserId, {
      sessionId: revokedSessionId,
      reason: "Logged out",
    });
  }

  return resolvedUserId;
}

async function resolveActiveUserIdForLogout(
  request: Request,
  env: (AuthEnv & { DB?: D1Database }) | null | undefined,
  vaultId: string | null,
): Promise<string | null> {
  const accessToken = parseAuthSessionCookie(request);
  if (accessToken) {
    const verified = await verifyAccessToken(request, env, accessToken).catch(() => null);
    if (verified) return verified.userId;
  }

  const sessionId = parseSessionIdCookie(request);
  if (env?.DB && sessionId) {
    const sessionRow = await env.DB
      .prepare("SELECT user_id FROM auth_sessions WHERE id = ?")
      .bind(sessionId)
      .first<{ user_id: string }>();
    if (sessionRow?.user_id) return sessionRow.user_id;

    if (vaultId) {
      const slotRow = await env.DB
        .prepare("SELECT user_id FROM web_account_slots WHERE vault_id = ? AND session_id = ?")
        .bind(vaultId, sessionId)
        .first<{ user_id: string }>();
      if (slotRow?.user_id) return slotRow.user_id;
    }
  }

  if (env?.DB && vaultId && accessToken) {
    const slotRow = await env.DB
      .prepare("SELECT user_id FROM web_account_slots WHERE vault_id = ? AND access_token = ?")
      .bind(vaultId, accessToken)
      .first<{ user_id: string }>();
    if (slotRow?.user_id) return slotRow.user_id;
  }

  return null;
}

async function isSignOutAllRequested(request: Request): Promise<boolean> {
  const url = new URL(request.url);
  if (url.searchParams.get("all") === "true" || url.searchParams.get("all") === "1") {
    return true;
  }
  if (request.method === "POST") {
    const contentType = request.headers.get("Content-Type") || "";
    if (
      contentType.includes("application/x-www-form-urlencoded") ||
      contentType.includes("multipart/form-data")
    ) {
      try {
        const cloned = request.clone();
        const form = await cloned.formData();
        const val = form.get("all");
        return val === "true" || val === "1";
      } catch {
        return false;
      }
    }
  }
  return false;
}

async function revokeAllVaultSessions(
  db: D1Database,
  vaultId: string,
  env?: Env,
  execCtx?: { waitUntil?: (p: Promise<unknown>) => void } | null,
): Promise<void> {
  try {
    const slots = await listVaultSlots(db, vaultId);
    for (const slot of slots) {
      if (slot.sessionId) {
        await revokeAuthSessionById(db, slot.sessionId, "logout_all").catch(() => {});
      }
      if (env && slot.userId) {
        broadcastSessionRevoked(execCtx, env, slot.userId, {
          sessionId: slot.sessionId ?? null,
          reason: "Signed out of all accounts",
        });
      }
    }
    await clearVault(db, vaultId);
  } catch (err) {
    console.error("Failed to revoke all vault sessions:", err);
  }
}

export const action = async ({ request, context }: Route.ActionArgs) => {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const { env, ctx: execCtx } = getCloudflareContext(context);
  const { clientID, issuer } = getAuthSettings(request, env);
  const forceLocal = isLocalTestAuthAllowed(request, env);
  const url = new URL(request.url);
  const vaultId = parseAccountVaultCookie(request);
  const signOutAll = await isSignOutAllRequested(request);

  if (signOutAll) {
    await revokeLocalWebSession(request, env, execCtx);
    if (vaultId && env.DB) {
      await revokeAllVaultSessions(env.DB, vaultId, env, execCtx);
    }
    const plan = planLogoutAction(request.url, {
      clientID,
      issuer,
      forceLocal,
    });
    const headers = plan.headers ?? new Headers();
    if (vaultId) {
      headers.append("Set-Cookie", clearAccountVaultCookie(request.url));
    }
    return redirect(plan.location, { headers });
  }

  if (vaultId && env.DB) {
    const activeUserId = await resolveActiveUserIdForLogout(request, env, vaultId);
    if (activeUserId) {
      await revokeLocalWebSession(request, env, execCtx);
      const remaining = await removeVaultAccount(env.DB, vaultId, activeUserId);

      if (remaining.length === 1) {
        const activated = await activateWebAccountSlot(request, env, vaultId, remaining[0]);
        if (activated.ok) {
          return redirect(`${href("/")}?switched=1`, { headers: activated.headers });
        }
      } else if (remaining.length >= 2) {
        return redirect(href("/accounts/select"), {
          headers: buildAuthClearCookieHeaders(request.url),
        });
      }
    } else if (url.searchParams.get("local") === "true" || forceLocal) {
      await revokeLocalWebSession(request, env, execCtx);
    }
  } else if (url.searchParams.get("local") === "true" || forceLocal) {
    await revokeLocalWebSession(request, env, execCtx);
  }

  const plan = planLogoutAction(request.url, {
    clientID,
    issuer,
    forceLocal,
  });
  const headers = plan.headers ?? new Headers();
  if (vaultId) {
    headers.append("Set-Cookie", clearAccountVaultCookie(request.url));
  }
  return redirect(plan.location, { headers });
};

export const loader = async ({ request, context }: Route.LoaderArgs) => {
  const { env, ctx: execCtx } = getCloudflareContext(context);
  const forceLocal = isLocalTestAuthAllowed(request, env);
  const url = new URL(request.url);
  const vaultId = parseAccountVaultCookie(request);
  const signOutAll = url.searchParams.get("all") === "true" || url.searchParams.get("all") === "1";

  if (url.searchParams.get("local") === "true" || forceLocal || signOutAll) {
    await revokeLocalWebSession(request, env, execCtx);
    if (signOutAll && vaultId && env.DB) {
      await revokeAllVaultSessions(env.DB, vaultId, env, execCtx);
    }
  }
  const plan = planLogoutLoader(request.url, { forceLocal });
  const headers = plan.headers ? new Headers(plan.headers) : null;
  if (signOutAll && vaultId) {
    const outHeaders = headers ?? new Headers();
    outHeaders.append("Set-Cookie", clearAccountVaultCookie(request.url));
    return redirect(plan.location, { headers: outHeaders });
  }
  return redirect(plan.location, headers ? { headers } : undefined);
};

export default function Logout() {
  return null;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} routeId="logout" preset="auth" />;
}

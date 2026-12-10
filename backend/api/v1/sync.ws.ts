import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { isLocalTestToken, parseSessionIdCookie } from "../../services/auth.server";
import { checkAccessTokenSession } from "../../services/auth-sessions.server";
import { SYNC_INTERNAL_HEADERS } from "../../durable-objects/list-sync-do";
import { cloneSanitizedSyncUpgradeHeaders } from "../../services/list-sync-broadcast.server";
import { X_SYNX_CLIENT_ID_HEADER } from "@synx/shared";

/**
 * GET /api/v1/sync/ws
 * Upgrades an authenticated user (cookie or bearer) to their `user:{userId}` channel in `ListSyncDO`.
 */
export async function loader({ request, context }: ApiRouteArgs) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return Response.json(
      { error: "Expected WebSocket upgrade" },
      { status: 426, headers: { Upgrade: "websocket" } }
    );
  }

  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { env } = getCloudflareContext(context);
  const db = env.DB as D1Database;
  if (!env.LIST_SYNC_DO) {
    return Response.json({ error: "Live sync unavailable" }, { status: 503 });
  }

  let sessionId = parseSessionIdCookie(request);
  if (!sessionId && !isLocalTestToken(user.token)) {
    try {
      const tokenSession = await checkAccessTokenSession(db, user.token);
      if (tokenSession.status === "active") {
        sessionId = tokenSession.sessionId;
      }
    } catch {
      // Non-fatal: continue without sessionId binding
    }
  }

  const url = new URL(request.url);
  const clientId =
    request.headers.get(X_SYNX_CLIENT_ID_HEADER)?.trim() ||
    url.searchParams.get("clientId")?.trim() ||
    "";

  const headers = cloneSanitizedSyncUpgradeHeaders(request.headers);
  headers.set(SYNC_INTERNAL_HEADERS.channel, "user");
  headers.set(SYNC_INTERNAL_HEADERS.userId, user.userId);
  headers.set(SYNC_INTERNAL_HEADERS.isGuest, "0");
  if (sessionId) {
    headers.set(SYNC_INTERNAL_HEADERS.sessionId, sessionId);
  }
  if (clientId) {
    headers.set(SYNC_INTERNAL_HEADERS.clientId, clientId);
  }

  const stub = env.LIST_SYNC_DO.get(env.LIST_SYNC_DO.idFromName(`user:${user.userId}`));
  return stub.fetch(new Request(request.url, { method: "GET", headers }));
}

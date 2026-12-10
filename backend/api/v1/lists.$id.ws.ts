import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { getListAccess } from "../../services/api-helpers.server";
import { isLocalTestToken, parseSessionIdCookie } from "../../services/auth.server";
import { checkAccessTokenSession } from "../../services/auth-sessions.server";
import {
  GUEST_RATE_LIMIT_ERROR,
  guestWriteAllowed,
  isGuestId,
} from "../../services/guest-access.server";
import { parseGuestSessionCookie } from "../../services/auth-cookies.server";
import { SYNC_INTERNAL_HEADERS } from "../../durable-objects/list-sync-do";
import { cloneSanitizedSyncUpgradeHeaders } from "../../services/list-sync-broadcast.server";
import { X_SYNX_CLIENT_ID_HEADER } from "@synx/shared";

/**
 * GET /api/v1/lists/:id/ws
 * Upgrades an authenticated user or a rate-limited guest with read access to `list:{listId}` in `ListSyncDO`.
 */
export async function loader({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return Response.json(
      { error: "Expected WebSocket upgrade" },
      { status: 426, headers: { Upgrade: "websocket" } }
    );
  }

  const listId = params.id;
  if (!listId) {
    return Response.json({ error: "List ID is required" }, { status: 400 });
  }

  const { env } = getCloudflareContext(context);
  const db = env.DB as D1Database;
  if (!env.LIST_SYNC_DO) {
    return Response.json({ error: "Live sync unavailable" }, { status: 503 });
  }

  const user = await getRequestApiAuth(request, context);
  let viewerUserId = "";
  let isGuest = false;
  let sessionId: string | null = null;

  if (user) {
    viewerUserId = user.userId;
    sessionId = parseSessionIdCookie(request);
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
  } else {
    const guestId = parseGuestSessionCookie(request);
    if (!guestId || !isGuestId(guestId)) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    viewerUserId = guestId;
    isGuest = true;
  }

  const access = await getListAccess(db, listId, viewerUserId);
  if (!access.hasAccess || !access.list) {
    return Response.json(
      { error: access.denial === "not_found" ? "List not found" : "Access denied" },
      { status: access.denial === "not_found" ? 404 : 403 }
    );
  }

  if (isGuest) {
    const allowed = await guestWriteAllowed(env, viewerUserId, request);
    if (!allowed) {
      return Response.json({ error: GUEST_RATE_LIMIT_ERROR }, { status: 429 });
    }
  }

  const url = new URL(request.url);
  const clientId =
    request.headers.get(X_SYNX_CLIENT_ID_HEADER)?.trim() ||
    url.searchParams.get("clientId")?.trim() ||
    "";
  const lastSeenRevision = url.searchParams.get("lastSeenRevision")?.trim() || "";

  const headers = cloneSanitizedSyncUpgradeHeaders(request.headers);
  headers.set(SYNC_INTERNAL_HEADERS.channel, "list");
  headers.set(SYNC_INTERNAL_HEADERS.listId, listId);
  headers.set(SYNC_INTERNAL_HEADERS.userId, viewerUserId);
  headers.set(SYNC_INTERNAL_HEADERS.isGuest, isGuest ? "1" : "0");
  headers.set(SYNC_INTERNAL_HEADERS.listRevision, String(Number(access.list.revision ?? 0)));
  if (sessionId) {
    headers.set(SYNC_INTERNAL_HEADERS.sessionId, sessionId);
  }
  if (clientId) {
    headers.set(SYNC_INTERNAL_HEADERS.clientId, clientId);
  }
  if (lastSeenRevision) {
    headers.set(SYNC_INTERNAL_HEADERS.lastSeenRevision, lastSeenRevision);
  }

  const stub = env.LIST_SYNC_DO.get(env.LIST_SYNC_DO.idFromName(`list:${listId}`));
  return stub.fetch(new Request(request.url, { method: "GET", headers }));
}

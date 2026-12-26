import type { ApiRouteArgs } from "../types";
import { DecideDeleteRequestSchema } from "@synx/shared";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";
import {
  deleteRequestActivitySummary,
  logListActivity,
} from "../../services/list-activity.server";
import {
  approvePendingDelete,
  declinePendingDelete,
} from "../../services/pending-deletes.server";
import {
  broadcastListDeleted,
  broadcastListUpdate,
  broadcastUserEvent,
  getListCollaboratorUserIds,
  getRequestClientId,
  getRequestDeviceId,
} from "../../services/list-sync-broadcast.server";

/**
 * POST /api/v1/delete-requests/:id
 * Body: { decision: "approve" | "decline" }
 * Owner only. Approve performs the delete; decline clears the request.
 */
export async function action({  request, params, context  }: ApiRouteArgs<{ id: string }>) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const requestId = params.id;
  if (!requestId) {
    return Response.json({ error: "Request ID is required" }, { status: 400 });
  }

  const bodyResult = await parseJsonBody(request, DecideDeleteRequestSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const { decision } = bodyResult.data;

  const cfCtx = getCloudflareContext(context).ctx;
  const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
  const actorClientId = getRequestClientId(request);
  const actorDeviceId = getRequestDeviceId(request);

  try {
    // Capture share_mode + target_type before approve can delete the list (or
    // decline removes the pending row), so activity logging still has context.
    const pendingMeta = await db
      .prepare(
        `SELECT p.list_id, p.target_type, l.share_mode, l.owner_id
         FROM pending_delete_requests p
         JOIN lists l ON l.id = p.list_id
         WHERE p.id = ?`
      )
      .bind(requestId)
      .first<{
        list_id: string;
        target_type: "task" | "list" | "clear_completed";
        share_mode: string | null;
        owner_id: string;
      }>();

    if (decision === "approve") {
      const collaboratorUserIds =
        pendingMeta?.target_type === "list" && pendingMeta.owner_id === user.userId
          ? await getListCollaboratorUserIds(db, pendingMeta.list_id, pendingMeta.share_mode)
          : [];
      const result = await approvePendingDelete(
        db,
        requestId,
        user.userId,
        env,
        waitUntil
      );
      if (result.kind === "not_found") {
        return Response.json({ error: result.error }, { status: 404 });
      }
      if (result.kind === "forbidden") {
        return Response.json({ error: result.error }, { status: 403 });
      }
      const logPromise = logListActivity(db, {
        listId: result.listId,
        action: "delete_approved",
        actorId: user.userId,
        isOwner: true,
        shareMode: pendingMeta?.share_mode,
        request,
        summary: deleteRequestActivitySummary(result.targetType),
      });
      if (waitUntil) waitUntil(logPromise); else await logPromise;

      if (result.targetType === "list") {
        broadcastListDeleted(cfCtx, env, {
          listId: result.listId,
          ownerId: user.userId,
          collaboratorUserIds,
          actorClientId,
          actorDeviceId,
        });
      } else {
        broadcastListUpdate(cfCtx, env, {
          listId: result.listId,
          ownerId: user.userId,
          shareMode: pendingMeta?.share_mode,
          actorClientId,
          actorDeviceId,
          reason: "delete_approved",
        });
      }
      broadcastUserEvent(cfCtx, env, user.userId, {
        type: "delete_requests_changed",
        listId: result.listId,
        actorClientId,
      });

      return Response.json({
        success: true,
        decision: "approve",
        listId: result.listId,
        targetType: result.targetType,
      });
    }

    const result = await declinePendingDelete(db, requestId, user.userId);
    if (result.kind === "not_found") {
      return Response.json({ error: result.error }, { status: 404 });
    }
    if (result.kind === "forbidden") {
      return Response.json({ error: result.error }, { status: 403 });
    }
    const logPromise = logListActivity(db, {
      listId: result.listId,
      action: "delete_declined",
      actorId: user.userId,
      isOwner: true,
      shareMode: pendingMeta?.share_mode,
      request,
      summary: pendingMeta?.target_type
        ? deleteRequestActivitySummary(pendingMeta.target_type)
        : undefined,
    });
    if (waitUntil) waitUntil(logPromise); else await logPromise;

    broadcastListUpdate(cfCtx, env, {
      listId: result.listId,
      ownerId: user.userId,
      shareMode: pendingMeta?.share_mode,
      actorClientId,
      actorDeviceId,
      reason: "delete_declined",
    });
    broadcastUserEvent(cfCtx, env, user.userId, {
      type: "delete_requests_changed",
      listId: result.listId,
      actorClientId,
    });
    return Response.json({
      success: true,
      decision: "decline",
      listId: result.listId,
    });
  } catch (err: unknown) {
    return internalServerError("delete-requests.$id", "Failed to process delete request", err);
  }
}

import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { UpdateShareModeSchema } from "@synx/shared";
import { serializeListRow, type ListRow } from "../../services/api-helpers.server";
import { runUpdateAndSelect } from "../../services/d1-batch.server";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";
import { logListActivity } from "../../services/list-activity.server";
import {
  broadcastListShareModeChange,
  getRequestClientId,
  getRequestDeviceId,
} from "../../services/list-sync-broadcast.server";

export async function action({  request, params, context  }: ApiRouteArgs<{ id: string }>) {
  if (request.method !== "PUT") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const listId = params.id;
  if (!listId) {
    return Response.json({ error: "List ID is required" }, { status: 400 });
  }

  let listRow: ListRow | null;
  try {
    listRow = await db.prepare("SELECT * FROM lists WHERE id = ?").bind(listId).first<ListRow>();
  } catch (err: unknown) {
    return internalServerError("lists.$id.share-mode", "Failed to load list", err);
  }
  if (!listRow) {
    return Response.json({ error: "List not found" }, { status: 404 });
  }

  if (listRow.owner_id !== user.userId) {
    return Response.json({ error: "Only the list owner can update share mode" }, { status: 403 });
  }

  const bodyResult = await parseJsonBody(request, UpdateShareModeSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const parsed = bodyResult.data;
  const previousShareMode = listRow.share_mode || "private";

  try {
    const updateStmt =
      parsed.shareMode !== previousShareMode
        ? db
            .prepare("UPDATE lists SET share_mode = ?, revision = revision + 1 WHERE id = ?")
            .bind(parsed.shareMode, listId)
        : null;
    const updated = await runUpdateAndSelect<ListRow>(
      db,
      updateStmt,
      db.prepare("SELECT * FROM lists WHERE id = ?").bind(listId)
    );
    if (!updated) {
      return Response.json({ error: "List not found" }, { status: 404 });
    }
    const list = await serializeListRow(db, updated, { viewerUserId: user.userId });

    // Prefer a non-private mode so the transition is recorded when leaving private,
    // and when entering private (activity would otherwise be skipped).
    const shareModeForLog =
      parsed.shareMode !== "private" ? parsed.shareMode : previousShareMode;
    const cfCtx = getCloudflareContext(context).ctx;
    const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
    const logPromise = logListActivity(db, {
      listId,
      action: "list_settings_changed",
      actorId: user.userId,
      isOwner: true,
      shareMode: shareModeForLog,
      request,
      summary: `Share mode: ${previousShareMode} → ${parsed.shareMode}`,
    });
    if (waitUntil) waitUntil(logPromise); else await logPromise;

    if (parsed.shareMode !== previousShareMode) {
      broadcastListShareModeChange(cfCtx, env, {
        listId,
        ownerId: updated.owner_id,
        shareMode: parsed.shareMode,
        revision: Number(updated.revision ?? 0),
        actorClientId: getRequestClientId(request),
        actorDeviceId: getRequestDeviceId(request),
      });
    }

    return Response.json({
      success: true,
      list,
    });
  } catch (err: unknown) {
    return internalServerError("lists.$id.share-mode", "Failed to update share mode", err);
  }
}

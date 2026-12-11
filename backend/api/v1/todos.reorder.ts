import type { ApiRouteArgs } from "../types";
import { ReorderTodosSchema } from "@synx/shared";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { getListAccess } from "../../services/api-helpers.server";
import { InvalidReorderTaskIdsError, TodoManager } from "../../services/to-do-manager";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";
import {
  broadcastListUpdate,
  getRequestClientId,
  getRequestDeviceId,
} from "../../services/list-sync-broadcast.server";

export async function action({ request, context }: ApiRouteArgs) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const { env, ctx: cfCtx } = getCloudflareContext(context);
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const bodyResult = await parseJsonBody(request, ReorderTodosSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const { listId, parentId, orderedIds } = bodyResult.data;
  try {
    const access = await getListAccess(db, listId, user.userId);
    if (!access.list) {
      return Response.json({ error: "List not found" }, { status: 404 });
    }
    if (!access.canEdit) {
      return Response.json({ error: "Edit permission denied for list" }, { status: 403 });
    }

    const normalizedParentId = parentId ?? null;
    if (normalizedParentId) {
      const parentRow = await db
        .prepare("SELECT id FROM todos WHERE id = ? AND list_id = ?")
        .bind(normalizedParentId, listId)
        .first();
      if (!parentRow) {
        return Response.json({ error: "Parent task not found" }, { status: 400 });
      }
    }

    const todoManager = new TodoManager(
      db,
      listId,
      access.list.expiration_ttl ?? undefined,
    );
    const todos = await todoManager.reorder(orderedIds, normalizedParentId);
    broadcastListUpdate(cfCtx, env, {
      listId,
      ownerId: access.list.owner_id,
      shareMode: access.list.share_mode,
      actorClientId: getRequestClientId(request),
      actorDeviceId: getRequestDeviceId(request),
      reason: "tasks_reordered",
      skipUserBroadcast: true,
    });
    return Response.json({ success: true, todos });
  } catch (err: unknown) {
    if (err instanceof InvalidReorderTaskIdsError) {
      return Response.json({ error: err.message }, { status: 400 });
    }
    return internalServerError("todos.reorder", "Failed to reorder todos", err);
  }
}

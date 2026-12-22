import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import {
  InvalidSubtaskParentError,
  TodoManager,
  validateSubtaskParent,
} from "../../services/to-do-manager";
import { CreateTodoSchema, canDeleteTaskDirectly } from "@synx/shared";

import { getListAccess, type ListRow } from "../../services/api-helpers.server";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";
import { isListFull } from "../../services/guest-access.server";
import { getArchivedListMap, unarchiveListIfArchivedOnTaskAdd } from "../../services/list-archives.server";
import { listSharedWithMe } from "../../services/shared-lists.server";
import { logListActivity } from "../../services/list-activity.server";
import {
  listPendingDeletesForList,
  pendingTaskDeleteIds,
  pendingTaskDeleteIdsForLists,
} from "../../services/pending-deletes.server";
import { TASK_LIMIT_ERROR, taskTextError } from "@synx/shared/write-limits";
import {
  getWishlistClaimerTokenHash,
  projectTodoClaimState,
  validateWishlistItemFields,
} from "../../services/wishlist.server";
import {
  broadcastListUpdate,
  broadcastUserEvent,
  getRequestClientId,
  getRequestDeviceId,
} from "../../services/list-sync-broadcast.server";

export async function loader({  request, context  }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  const url = new URL(request.url);
  const scope = url.searchParams.get("scope");
  if (!user && scope === "all") {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const claimerTokenHash = await getWishlistClaimerTokenHash(request);
  if (scope === "all") {
    if (!user) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { results } = await db
      .prepare(
        `SELECT * FROM lists
         WHERE owner_id = ?
         ORDER BY created_at DESC`
      )
      .bind(user.userId)
      .all<ListRow>();
    const rows: ListRow[] = [...(results || [])];
    const ownedIds = new Set(rows.map((r) => r.id));
    const shared = await listSharedWithMe(db, user.userId);
    for (const row of shared) {
      if (!ownedIds.has(row.id)) rows.push(row);
    }

    const archivedAtByListId = await getArchivedListMap(
      db,
      user.userId,
      rows.map((r) => r.id)
    );
    const activeLists = rows.filter((r) => !archivedAtByListId.has(r.id));
    const rawQ = url.searchParams.get("q")?.trim().toLowerCase() ?? "";

    const listById = new Map(activeLists.map((l) => [l.id, l]));
    const activeListIds = activeLists.map((l) => l.id);
    const [allListTodoRows, pendingTaskIds] = await Promise.all([
      TodoManager.listRowsForLists(db, activeListIds),
      pendingTaskDeleteIdsForLists(db, activeListIds),
    ]);
    const mapper = new TodoManager(db, "");
    const allListTodos = allListTodoRows.map((row) => {
      const listRow = listById.get(row.list_id);
      return {
        ...mapper.mapRawRow(row),
        ...projectTodoClaimState(row, listRow, {
          userId: user.userId,
          isLoggedIn: true,
          claimerTokenHash,
        }),
      };
    });
    const todosByListId = new Map<string, typeof allListTodos>();
    for (const todo of allListTodos) {
      let bucket = todosByListId.get(todo.listId);
      if (!bucket) {
        bucket = [];
        todosByListId.set(todo.listId, bucket);
      }
      bucket.push(todo);
    }
    const enrichedTodos = allListTodos
      .filter((t) => !rawQ || t.text.toLowerCase().includes(rawQ))
      .map((t) => {
        const listRow = listById.get(t.listId);
        const isOwner = listRow ? listRow.owner_id === user.userId : false;
        const shareMode = listRow?.share_mode || "private";
        const canEdit = isOwner || shareMode === "public_edit";
        const listTodos = todosByListId.get(t.listId) ?? [];
        return {
          ...t,
          listName: listRow?.name ?? "",
          canEdit,
          isOwner,
          shareMode,
          pendingDelete: pendingTaskIds.has(t.id),
          canDeleteDirectly: canDeleteTaskDirectly({
            tasks: listTodos,
            taskId: t.id,
            userId: user.userId,
            isOwner,
            canEdit,
          }),
        };
      });

    return Response.json({
      success: true,
      todos: enrichedTodos,
    });
  }

  const listId = url.searchParams.get("listId");
  if (!listId) {
    return Response.json(
      user ? { error: "listId query parameter is required" } : { error: "Unauthorized" },
      { status: user ? 400 : 401 }
    );
  }

  const access = await getListAccess(db, listId, user?.userId ?? "");
  if (!user) {
    const isPublicWishlist =
      Boolean(access.list?.is_wishlist) &&
      (access.list?.share_mode === "public_read" || access.list?.share_mode === "public_edit");
    if (!isPublicWishlist) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (!access.hasAccess) {
    return Response.json({ error: "Access denied to list" }, { status: 403 });
  }

  const manager = new TodoManager(db, listId);
  const rawRows = await manager.listRows();
  const todos = rawRows.map((row) => ({
    ...manager.mapRawRow(row),
    ...projectTodoClaimState(row, access.list, {
      userId: user?.userId ?? null,
      isLoggedIn: Boolean(user),
      claimerTokenHash,
    }),
  }));
  const pendingTaskIds = await pendingTaskDeleteIds(db, listId);
  const pendingDeleteRequests = user ? await listPendingDeletesForList(db, listId) : [];
  const todosWithPending = todos.map((t) => ({
    ...t,
    pendingDelete: pendingTaskIds.has(t.id),
    canDeleteDirectly: canDeleteTaskDirectly({
      tasks: todos,
      taskId: t.id,
      userId: user?.userId ?? null,
      isOwner: Boolean(user) && access.isOwner,
      canEdit: Boolean(user) && access.canEdit,
    }),
  }));
  return Response.json({
    success: true,
    todos: todosWithPending,
    pendingDeleteRequests,
    listRevision: Number(access.list?.revision ?? 0),
  });
}

export async function action({  request, context  }: ApiRouteArgs) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const bodyResult = await parseJsonBody(request, CreateTodoSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const parsed = bodyResult.data;

  try {
    const access = await getListAccess(db, parsed.listId, user.userId);
    if (!access.canEdit) {
      return Response.json({ error: "Edit permission denied for list" }, { status: 403 });
    }

    const textError = taskTextError(parsed.text);
    if (textError) {
      return Response.json({ error: textError }, { status: 400 });
    }
    const wishlistValidation = validateWishlistItemFields({
      itemUrl: parsed.itemUrl,
      itemPrice: parsed.itemPrice,
      itemImageUrl: parsed.itemImageUrl,
      itemNotes: parsed.itemNotes,
    });
    if (!wishlistValidation.ok) {
      return Response.json({ error: wishlistValidation.error }, { status: 400 });
    }
    if (parsed.parentId) {
      await validateSubtaskParent(db, parsed.listId, parsed.parentId);
    }
    if (await isListFull(db, parsed.listId)) {
      return Response.json({ error: TASK_LIMIT_ERROR }, { status: 400 });
    }

    const manager = new TodoManager(db, parsed.listId);
    const { todo, listRevision } = await manager.createWithRevision(
      parsed.text,
      parsed.priority,
      parsed.reminderAt,
      parsed.parentId,
      parsed.recurrence,
      parsed.durationMinutes,
      user.userId,
      user.userId,
      wishlistValidation.values
    );

    const cfCtx = getCloudflareContext(context).ctx;
    const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
    const actorClientId = getRequestClientId(request);
    const logPromise = logListActivity(db, {
      listId: parsed.listId,
      taskId: todo.id,
      action: "task_created",
      actorId: user.userId,
      isOwner: access.isOwner,
      shareMode: access.list?.share_mode,
      request,
      summary: parsed.text,
    });
    if (waitUntil) waitUntil(logPromise); else await logPromise;

    const unarchivedList = await unarchiveListIfArchivedOnTaskAdd(db, {
      userId: user.userId,
      listId: parsed.listId,
      isOwner: access.isOwner,
      shareMode: access.list?.share_mode,
      request,
      waitUntil,
    });

    broadcastListUpdate(cfCtx, env, {
      listId: parsed.listId,
      revision: listRevision,
      ownerId: access.list?.owner_id,
      shareMode: access.list?.share_mode,
      actorClientId,
      actorDeviceId: getRequestDeviceId(request),
      reason: "task_created",
      pushUrgency: parsed.reminderAt != null ? "high" : "normal",
    });
    if (unarchivedList) {
      broadcastUserEvent(cfCtx, env, user.userId, {
        type: "list_archived",
        listId: parsed.listId,
        archived: false,
        actorClientId,
      });
    }

    return Response.json({ success: true, todo, unarchivedList, listRevision }, { status: 201 });
  } catch (err: unknown) {
    if (err instanceof InvalidSubtaskParentError) {
      return Response.json(
        err.reason === "parent_not_found"
          ? { error: err.message }
          : { error: err.message, code: err.reason },
        { status: err.statusCode }
      );
    }
    return internalServerError("todos", "Failed to create todo", err);
  }
}

import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { TodoManager } from "../../services/to-do-manager";
import { getListAccess, mapTodoConcurrencyError } from "../../services/api-helpers.server";
import { isListArchivedForUser } from "../../services/list-archives.server";
import {
  deleteRequestActivitySummary,
  logListActivity,
} from "../../services/list-activity.server";
import { requestOrPerformDelete } from "../../services/pending-deletes.server";
import { UpdateTodoSchema } from "@synx/shared";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";
import { taskTextError } from "@synx/shared/write-limits";
import { canEditReminderText } from "@synx/shared/reminder-ownership";
import {
  getWishlistClaimerTokenHash,
  projectTodoClaimState,
  validateWishlistItemFields,
} from "../../services/wishlist.server";
import {
  broadcastListUpdate,
  getRequestClientId,
  getRequestDeviceId,
} from "../../services/list-sync-broadcast.server";

export async function action({  request, params, context  }: ApiRouteArgs<{ id: string }>) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const todoId = params.id;
  if (!todoId) {
    return Response.json({ error: "Todo ID is required" }, { status: 400 });
  }

  let todoRow: {
    list_id: string;
    parent_id: string | null;
    text: string;
    reminder_at: number | null;
    reminder_user_id: string | null;
    version: number | null;
    claimed_at?: number | null;
    claimed_by_user_id?: string | null;
    claimed_by_name?: string | null;
    claimer_token_hash?: string | null;
  } | null;
  let access: Awaited<ReturnType<typeof getListAccess>>;
  try {
    todoRow = await db
      .prepare(
        "SELECT list_id, parent_id, text, reminder_at, reminder_user_id, version, claimed_at, claimed_by_user_id, claimed_by_name, claimer_token_hash FROM todos WHERE id = ?"
      )
      .bind(todoId)
      .first<{
        list_id: string;
        parent_id: string | null;
        text: string;
        reminder_at: number | null;
        reminder_user_id: string | null;
        version: number | null;
        claimed_at: number | null;
        claimed_by_user_id: string | null;
        claimed_by_name: string | null;
        claimer_token_hash: string | null;
      }>();
    if (!todoRow) {
      return Response.json({ error: "Todo not found" }, { status: 404 });
    }

    access = await getListAccess(db, todoRow.list_id, user.userId);
  } catch (err: unknown) {
    return internalServerError("todos.$id", "Failed to load todo", err);
  }
  if (!access.canEdit) {
    return Response.json({ error: "Edit permission denied for list" }, { status: 403 });
  }

  const manager = new TodoManager(db, todoRow.list_id);

  if (request.method === "PUT" || request.method === "PATCH") {
    const bodyResult = await parseJsonBody(request, UpdateTodoSchema);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }
    const parsed = bodyResult.data;

    const trimmedText = parsed.text !== undefined ? parsed.text.trim() : undefined;
    if (trimmedText !== undefined && trimmedText.length === 0) {
      return Response.json({ error: "Text cannot be empty" }, { status: 400 });
    }
    const textError = trimmedText !== undefined ? taskTextError(trimmedText) : null;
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
    // Check reminder ownership against the pre-read row before attempting an atomic update.
    const textChanged =
      trimmedText !== undefined && trimmedText !== todoRow.text.trim();
    const reminderChanged =
      parsed.reminderAt !== undefined &&
      (parsed.reminderAt ?? null) !== (todoRow.reminder_at ?? null);

    if (textChanged && todoRow.reminder_at != null) {
      if (!canEditReminderText(todoRow.reminder_user_id, access.list?.owner_id, user.userId)) {
        return Response.json(
          { error: "Only the user who set the reminder can edit this task's text." },
          { status: 403 }
        );
      }
    }

    const targetListId =
      parsed.listId !== undefined && parsed.listId !== todoRow.list_id
        ? parsed.listId
        : null;
    let destAccess: Awaited<ReturnType<typeof getListAccess>> | null = null;
    if (targetListId) {
      if (todoRow.parent_id != null) {
        return Response.json(
          { error: "Subtasks cannot be moved independently" },
          { status: 400 }
        );
      }
      try {
        destAccess = await getListAccess(db, targetListId, user.userId);
      } catch (err: unknown) {
        return internalServerError("todos.$id", "Failed to load destination list", err);
      }
      if (!destAccess.list) {
        return Response.json({ error: "Destination list not found" }, { status: 404 });
      }
      if (!destAccess.canEdit) {
        return Response.json(
          { error: "Edit permission denied for destination list" },
          { status: 403 }
        );
      }
      if ((await isListArchivedForUser(db, user.userId, targetListId)) != null) {
        return Response.json(
          { error: "Cannot move tasks to an archived list" },
          { status: 400 }
        );
      }
    }

    try {
      let updatedTodo = await manager.updateFields(
        todoId,
        {
          // Only write trimmed text when it actually changed so whitespace-only submissions
          // never mutate a reminder-owned task or store untrimmed text.
          text: textChanged ? trimmedText : undefined,
          priority: parsed.priority,
          // Preserve reminder_user_id and reminder_sent when Mobile re-submits an unchanged reminderAt.
          reminderAt: reminderChanged ? parsed.reminderAt : undefined,
          recurrence: parsed.recurrence,
          durationMinutes: parsed.durationMinutes,
          ...wishlistValidation.values,
        },
        {
          reminderUserId: user.userId,
          baseFields: parsed.baseFields,
          updateRecurrenceAnchor: parsed.updateRecurrenceAnchor,
        }
      );

      if (targetListId) {
        updatedTodo = await manager.moveToList(todoId, targetListId);
      }

      const cfCtx = getCloudflareContext(context).ctx;
      const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
      const actorClientId = getRequestClientId(request);
      const actorDeviceId = getRequestDeviceId(request);

      if (targetListId && destAccess?.list) {
        const sourceListName = access.list?.name ?? "another list";
        const destListName = destAccess.list.name;
        const sourceLog = logListActivity(db, {
          listId: todoRow.list_id,
          taskId: todoId,
          action: "task_edited",
          actorId: user.userId,
          isOwner: access.isOwner,
          shareMode: access.list?.share_mode,
          request,
          summary: `Moved to "${destListName}"`,
        });
        const destLog = logListActivity(db, {
          listId: targetListId,
          taskId: todoId,
          action: "task_edited",
          actorId: user.userId,
          isOwner: destAccess.isOwner,
          shareMode: destAccess.list.share_mode,
          request,
          summary: `Moved from "${sourceListName}"`,
        });
        const combinedLogs = Promise.all([sourceLog, destLog]);
        if (waitUntil) waitUntil(combinedLogs); else await combinedLogs;

        const movePushUrgency =
          todoRow.reminder_at != null || reminderChanged ? "high" : "normal";
        broadcastListUpdate(cfCtx, env, {
          listId: todoRow.list_id,
          ownerId: access.list?.owner_id,
          shareMode: access.list?.share_mode,
          actorClientId,
          actorDeviceId,
          reason: "task_edited",
          pushUrgency: movePushUrgency,
        });
        broadcastListUpdate(cfCtx, env, {
          listId: targetListId,
          ownerId: destAccess.list.owner_id,
          shareMode: destAccess.list.share_mode,
          actorClientId,
          actorDeviceId,
          reason: "task_edited",
          pushUrgency: movePushUrgency,
        });
      } else if (Number(updatedTodo.version ?? 1) !== Number(todoRow.version ?? 1)) {
        const logPromise = logListActivity(db, {
          listId: todoRow.list_id,
          taskId: todoId,
          action: "task_edited",
          actorId: user.userId,
          isOwner: access.isOwner,
          shareMode: access.list?.share_mode,
          request,
          summary: textChanged ? trimmedText : undefined,
        });
        if (waitUntil) waitUntil(logPromise); else await logPromise;

        const reminderAffected =
          reminderChanged ||
          Boolean(
            todoRow.reminder_at != null &&
              (parsed.recurrence !== undefined || textChanged)
          );
        broadcastListUpdate(cfCtx, env, {
          listId: todoRow.list_id,
          ownerId: access.list?.owner_id,
          shareMode: access.list?.share_mode,
          actorClientId,
          actorDeviceId,
          reason: "task_edited",
          pushUrgency: reminderAffected ? "high" : "normal",
        });
      }

      const claimerTokenHash = await getWishlistClaimerTokenHash(request);
      const effectiveList = targetListId && destAccess?.list ? destAccess.list : access.list;
      const projectedTodo = {
        ...updatedTodo,
        ...projectTodoClaimState(todoRow, effectiveList, {
          userId: user.userId,
          isLoggedIn: true,
          claimerTokenHash,
        }),
      };

      return Response.json({ success: true, todo: projectedTodo });
    } catch (err: unknown) {
      const mapped = mapTodoConcurrencyError(err);
      if (mapped) return mapped;
      return internalServerError("todos.$id", "Failed to update todo", err);
    }
  }

  if (request.method === "DELETE") {
    const cfCtx = getCloudflareContext(context).ctx;
    const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
    const result = await requestOrPerformDelete(db, {
      listId: todoRow.list_id,
      userId: user.userId,
      isOwner: access.isOwner,
      canEdit: access.canEdit,
      targetType: "task",
      targetId: todoId,
      env,
      waitUntil,
    });

    if (result.kind === "deleted" || result.kind === "requested") {
      const logPromise = logListActivity(db, {
        listId: todoRow.list_id,
        taskId: todoId,
        action: result.kind === "requested" ? "delete_requested" : "task_deleted",
        actorId: user.userId,
        isOwner: access.isOwner,
        shareMode: access.list?.share_mode,
        request,
        summary:
          result.kind === "requested"
            ? deleteRequestActivitySummary("task", todoRow.text)
            : todoRow.text,
      });
      if (waitUntil) waitUntil(logPromise); else await logPromise;

      if (result.kind === "deleted" || !result.alreadyExisted) {
        broadcastListUpdate(cfCtx, env, {
          listId: todoRow.list_id,
          ownerId: access.list?.owner_id,
          shareMode: access.list?.share_mode,
          actorClientId: getRequestClientId(request),
          actorDeviceId: getRequestDeviceId(request),
          reason: result.kind === "requested" ? "delete_requested" : "task_deleted",
          pushUrgency:
            result.kind === "deleted" && todoRow.reminder_at != null ? "high" : "normal",
          ...(result.kind === "requested" ? { userEventType: "delete_requests_changed" } : {}),
        });
      }
    }

    if (result.kind === "deleted") {
      return Response.json({ success: true });
    }
    if (result.kind === "requested") {
      return Response.json({
        success: true,
        pendingApproval: true,
        alreadyRequested: result.alreadyExisted,
        requestId: result.requestId,
        message: result.message,
      });
    }
    if (result.kind === "not_found") {
      return Response.json({ error: result.error }, { status: 404 });
    }
    if (result.kind === "bad_request") {
      return Response.json({ error: result.error }, { status: 400 });
    }
    return Response.json({ error: result.error }, { status: 403 });
  }

  return Response.json({ error: "Method not allowed" }, { status: 405 });
}

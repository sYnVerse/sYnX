import {
  BatchTodoActionSchema,
  type BatchOpenSubtasksConflict,
  type BatchTodoResponse,
  type BatchTodoSkippedItem,
} from "@synx/shared";
import { MAX_TASKS_PER_LIST } from "@synx/shared/write-limits";
import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import {
  getListAccess,
} from "../../services/api-helpers.server";
import {
  getArchivedListMap,
  isListArchivedForUser,
} from "../../services/list-archives.server";
import {
  deleteRequestActivitySummary,
  logListActivity,
} from "../../services/list-activity.server";
import { requestOrPerformDelete } from "../../services/pending-deletes.server";
import {
  CompletionAttributionError,
  InvalidSubtaskParentError,
  OpenSubtasksError,
  TodoManager,
  TodoNotFoundError,
} from "../../services/to-do-manager";
import { getUserTimeZone } from "../../services/user-profile.server";
import {
  broadcastListUpdate,
  getRequestClientId,
  getRequestDeviceId,
} from "../../services/list-sync-broadcast.server";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";

type ListAccessResult = Awaited<ReturnType<typeof getListAccess>>;

interface BatchTodoRow {
  id: string;
  list_id: string;
  parent_id: string | null;
  text: string;
  reminder_at: number | null;
  reminder_user_id: string | null;
  completed: number;
}

const LIST_QUERY_CHUNK_SIZE = 50;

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

  const bodyResult = await parseJsonBody(request, BatchTodoActionSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const parsed = bodyResult.data;

  const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
  const actorClientId = getRequestClientId(request);
  const actorDeviceId = getRequestDeviceId(request);

  try {
    // Validate destination list up front for move operations.
    let destAccess: ListAccessResult | null = null;
    if (parsed.action === "move") {
      destAccess = await getListAccess(db, parsed.targetListId, user.userId);
      if (!destAccess.list) {
        return Response.json(
          { error: "Destination list not found" },
          { status: 404 }
        );
      }
      if (!destAccess.canEdit) {
        return Response.json(
          { error: "Edit permission denied for destination list" },
          { status: 403 }
        );
      }
      if ((await isListArchivedForUser(db, user.userId, parsed.targetListId)) !== null) {
        return Response.json(
          { error: "Cannot move tasks to an archived list" },
          { status: 400 }
        );
      }
    }

    // Deduplicate IDs while preserving input order.
    const uniqueIds = Array.from(new Set(parsed.ids));

    // Chunked D1 fetch for requested task rows.
    const rowById = new Map<string, BatchTodoRow>();
    for (let i = 0; i < uniqueIds.length; i += LIST_QUERY_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + LIST_QUERY_CHUNK_SIZE);
      const placeholders = chunk.map(() => "?").join(", ");
      const { results } = await db
        .prepare(
          `SELECT id, list_id, parent_id, text, reminder_at, reminder_user_id, completed
           FROM todos
           WHERE id IN (${placeholders})`
        )
        .bind(...chunk)
        .all<BatchTodoRow>();
      for (const row of results || []) {
        rowById.set(row.id, row);
      }
    }

    const skipped: BatchTodoSkippedItem[] = [];
    const loadedRows: BatchTodoRow[] = [];
    for (const id of uniqueIds) {
      const row = rowById.get(id);
      if (!row) {
        skipped.push({ id, reason: "not_found" });
      } else {
        loadedRows.push(row);
      }
    }

    // Cache list access and archive status across distinct lists.
    const distinctListIds = Array.from(new Set(loadedRows.map((r) => r.list_id)));
    const accessByListId = new Map<string, ListAccessResult>();
    await Promise.all(
      distinctListIds.map(async (listId) => {
        const access = await getListAccess(db, listId, user.userId);
        accessByListId.set(listId, access);
      })
    );
    const archivedMap = await getArchivedListMap(db, user.userId, distinctListIds);

    const editableRows: Array<{ row: BatchTodoRow; access: ListAccessResult }> = [];
    for (const row of loadedRows) {
      const access = accessByListId.get(row.list_id);
      if (!access || !access.canEdit) {
        skipped.push({ id: row.id, reason: "forbidden" });
        continue;
      }
      if (archivedMap.has(row.list_id)) {
        skipped.push({ id: row.id, reason: "list_archived" });
        continue;
      }
      editableRows.push({ row, access });
    }

    const managerCache = new Map<string, TodoManager>();
    const getManager = (listId: string): TodoManager => {
      let mgr = managerCache.get(listId);
      if (!mgr) {
        mgr = new TodoManager(db, listId);
        managerCache.set(listId, mgr);
      }
      return mgr;
    };

    const affectedListIds = new Set<string>();
    const highUrgencyLists = new Set<string>();
    const deleteRequestChangedLists = new Set<string>();
    const activityPromises: Array<Promise<unknown>> = [];

    const completedIds: string[] = [];
    const rescheduledIds: string[] = [];
    const alreadyCompletedIds: string[] = [];
    const openSubtasksConflicts: BatchOpenSubtasksConflict[] = [];
    const movedIds: string[] = [];
    const deletedIds: string[] = [];
    const requestedIds: string[] = [];
    const alreadyRequestedIds: string[] = [];

    if (parsed.action === "complete") {
      const completedFlag = parsed.completed ?? true;
      const source = parsed.source ?? "app";
      const timeZoneCache = new Map<string, string | null>();
      const getCachedTimeZone = async (uid: string): Promise<string | null> => {
        if (timeZoneCache.has(uid)) {
          return timeZoneCache.get(uid) ?? null;
        }
        const tz = (await getUserTimeZone(db, uid)) ?? null;
        timeZoneCache.set(uid, tz);
        return tz;
      };

      // Process subtasks before parents when completing, and parents before subtasks when uncompleting.
      const orderedCompleteRows = [...editableRows].sort((a, b) => {
        const aIsSubtask = a.row.parent_id != null ? 1 : 0;
        const bIsSubtask = b.row.parent_id != null ? 1 : 0;
        return completedFlag ? bIsSubtask - aIsSubtask : aIsSubtask - bIsSubtask;
      });

      for (const { row, access } of orderedCompleteRows) {
        const reminderOwnerId = row.reminder_user_id || user.userId;
        const timeZone = await getCachedTimeZone(reminderOwnerId);
        const completerTimeZone =
          reminderOwnerId === user.userId ? timeZone : await getCachedTimeZone(user.userId);
        const manager = getManager(row.list_id);

        try {
          const result = await manager.setCompleted(row.id, completedFlag, {
            timeZone: timeZone ?? undefined,
            completerTimeZone,
            subtaskAction: parsed.subtaskAction,
            userId: user.userId,
            isOwner: access.isOwner,
            source,
          });

          if (result.alreadyCompleted) {
            alreadyCompletedIds.push(row.id);
            continue;
          }

          if (result.rescheduled) {
            rescheduledIds.push(row.id);
          } else {
            completedIds.push(row.id);
          }

          affectedListIds.add(row.list_id);
          if (
            row.reminder_at != null ||
            result.todo?.reminderAt != null ||
            result.rescheduled
          ) {
            highUrgencyLists.add(row.list_id);
          }

          activityPromises.push(
            logListActivity(db, {
              listId: row.list_id,
              taskId: row.id,
              action: completedFlag ? "task_completed" : "task_uncompleted",
              actorId: user.userId,
              isOwner: access.isOwner,
              shareMode: access.list?.share_mode,
              request,
              summary: result.todo?.text ?? row.text,
            })
          );
        } catch (err: unknown) {
          if (err instanceof OpenSubtasksError) {
            openSubtasksConflicts.push({
              id: row.id,
              text: row.text,
              openSubtaskCount: err.openSubtaskCount,
              pendingDeleteCount: err.pendingDeleteCount,
            });
            continue;
          }
          if (err instanceof TodoNotFoundError) {
            skipped.push({ id: row.id, reason: "not_found" });
            continue;
          }
          if (err instanceof CompletionAttributionError) {
            skipped.push({ id: row.id, reason: "forbidden" });
            continue;
          }
          if (err instanceof InvalidSubtaskParentError) {
            skipped.push({ id: row.id, reason: "bad_request" });
            continue;
          }
          throw err;
        }
      }
    } else if (parsed.action === "reschedule") {
      const updateRecurrenceAnchor = parsed.updateRecurrenceAnchor ?? false;
      for (const { row, access } of editableRows) {
        if (row.parent_id != null) {
          skipped.push({ id: row.id, reason: "subtask_cannot_be_rescheduled" });
          continue;
        }
        if ((row.reminder_at ?? null) === parsed.reminderAt && !updateRecurrenceAnchor) {
          continue;
        }
        const manager = getManager(row.list_id);
        try {
          await manager.updateFields(
            row.id,
            { reminderAt: parsed.reminderAt },
            {
              reminderUserId: user.userId,
              updateRecurrenceAnchor,
            }
          );
          rescheduledIds.push(row.id);
          affectedListIds.add(row.list_id);
          if (parsed.reminderAt != null || row.reminder_at != null) {
            highUrgencyLists.add(row.list_id);
          }
          activityPromises.push(
            logListActivity(db, {
              listId: row.list_id,
              taskId: row.id,
              action: "task_edited",
              actorId: user.userId,
              isOwner: access.isOwner,
              shareMode: access.list?.share_mode,
              request,
              summary: row.text,
            })
          );
        } catch (err: unknown) {
          if (err instanceof TodoNotFoundError) {
            skipped.push({ id: row.id, reason: "not_found" });
            continue;
          }
          if (err instanceof CompletionAttributionError) {
            skipped.push({ id: row.id, reason: "forbidden" });
            continue;
          }
          if (err instanceof InvalidSubtaskParentError) {
            skipped.push({ id: row.id, reason: "bad_request" });
            continue;
          }
          throw err;
        }
      }
    } else if (parsed.action === "move") {
      const targetListId = parsed.targetListId;
      if (destAccess?.list) {
        accessByListId.set(targetListId, destAccess);
      }

      const editableIdSet = new Set(editableRows.map((entry) => entry.row.id));
      const candidateParents: Array<{ row: BatchTodoRow; access: ListAccessResult }> = [];
      const dedupedSubtasksByParentId = new Map<string, string[]>();

      for (const entry of editableRows) {
        const { row } = entry;
        if (row.list_id === targetListId) {
          skipped.push({ id: row.id, reason: "already_in_list" });
          continue;
        }
        if (row.parent_id != null && editableIdSet.has(row.parent_id)) {
          // Parent's moveToList automatically moves its subtasks; track in case parent is skipped.
          const list = dedupedSubtasksByParentId.get(row.parent_id) ?? [];
          list.push(row.id);
          dedupedSubtasksByParentId.set(row.parent_id, list);
          continue;
        }
        if (row.parent_id != null) {
          skipped.push({ id: row.id, reason: "subtask_cannot_move_independently" });
          continue;
        }
        candidateParents.push(entry);
      }

      if (candidateParents.length > 0) {
        const countRow = await db
          .prepare("SELECT COUNT(*) AS n FROM todos WHERE list_id = ?")
          .bind(targetListId)
          .first<{ n: number }>();
        let destTaskCount = Number(countRow?.n ?? 0);

        const parentIds = candidateParents.map((c) => c.row.id);
        const subtaskCountByParentId = new Map<string, number>();
        for (let i = 0; i < parentIds.length; i += LIST_QUERY_CHUNK_SIZE) {
          const chunk = parentIds.slice(i, i + LIST_QUERY_CHUNK_SIZE);
          const placeholders = chunk.map(() => "?").join(", ");
          const { results } = await db
            .prepare(
              `SELECT parent_id, COUNT(*) AS cnt
               FROM todos
               WHERE parent_id IN (${placeholders})
               GROUP BY parent_id`
            )
            .bind(...chunk)
            .all<{ parent_id: string; cnt: number }>();
          for (const r of results || []) {
            subtaskCountByParentId.set(r.parent_id, Number(r.cnt));
          }
        }

        const destListName = destAccess?.list?.name ?? "another list";
        for (const { row, access } of candidateParents) {
          const moveCount = 1 + (subtaskCountByParentId.get(row.id) ?? 0);
          if (destTaskCount + moveCount > MAX_TASKS_PER_LIST) {
            skipped.push({ id: row.id, reason: "destination_list_full" });
            for (const childId of dedupedSubtasksByParentId.get(row.id) ?? []) {
              skipped.push({ id: childId, reason: "destination_list_full" });
            }
            continue;
          }

          const manager = getManager(row.list_id);
          try {
            await manager.moveToList(row.id, targetListId);
          } catch (err: unknown) {
            if (err instanceof TodoNotFoundError) {
              skipped.push({ id: row.id, reason: "not_found" });
              for (const childId of dedupedSubtasksByParentId.get(row.id) ?? []) {
                skipped.push({ id: childId, reason: "not_found" });
              }
              continue;
            }
            throw err;
          }

          destTaskCount += moveCount;
          movedIds.push(row.id);
          affectedListIds.add(row.list_id);
          affectedListIds.add(targetListId);
          if (row.reminder_at != null) {
            highUrgencyLists.add(row.list_id);
            highUrgencyLists.add(targetListId);
          }

          const sourceListName = access.list?.name ?? "another list";
          activityPromises.push(
            logListActivity(db, {
              listId: row.list_id,
              taskId: row.id,
              action: "task_edited",
              actorId: user.userId,
              isOwner: access.isOwner,
              shareMode: access.list?.share_mode,
              request,
              summary: `Moved to "${destListName}"`,
            })
          );
          if (destAccess?.list) {
            activityPromises.push(
              logListActivity(db, {
                listId: targetListId,
                taskId: row.id,
                action: "task_edited",
                actorId: user.userId,
                isOwner: destAccess.isOwner,
                shareMode: destAccess.list.share_mode,
                request,
                summary: `Moved from "${sourceListName}"`,
              })
            );
          }
        }
      }
    } else if (parsed.action === "delete") {
      // Process parents before subtasks so cascade-deleted subtasks can be skipped cleanly.
      const orderedDeleteRows = [...editableRows].sort((a, b) => {
        const aIsSubtask = a.row.parent_id != null ? 1 : 0;
        const bIsSubtask = b.row.parent_id != null ? 1 : 0;
        return aIsSubtask - bIsSubtask;
      });
      const deletedIdSet = new Set<string>();

      for (const { row, access } of orderedDeleteRows) {
        if (row.parent_id != null && deletedIdSet.has(row.parent_id)) {
          continue;
        }
        const result = await requestOrPerformDelete(db, {
          listId: row.list_id,
          userId: user.userId,
          isOwner: access.isOwner,
          canEdit: access.canEdit,
          targetType: "task",
          targetId: row.id,
          env,
          waitUntil,
        });

        if (result.kind === "deleted") {
          deletedIds.push(row.id);
          deletedIdSet.add(row.id);
          affectedListIds.add(row.list_id);
          if (row.reminder_at != null) {
            highUrgencyLists.add(row.list_id);
          }
          activityPromises.push(
            logListActivity(db, {
              listId: row.list_id,
              taskId: row.id,
              action: "task_deleted",
              actorId: user.userId,
              isOwner: access.isOwner,
              shareMode: access.list?.share_mode,
              request,
              summary: row.text,
            })
          );
        } else if (result.kind === "requested") {
          if (result.alreadyExisted) {
            alreadyRequestedIds.push(row.id);
          } else {
            requestedIds.push(row.id);
            affectedListIds.add(row.list_id);
            deleteRequestChangedLists.add(row.list_id);
            activityPromises.push(
              logListActivity(db, {
                listId: row.list_id,
                taskId: row.id,
                action: "delete_requested",
                actorId: user.userId,
                isOwner: access.isOwner,
                shareMode: access.list?.share_mode,
                request,
                summary: deleteRequestActivitySummary("task", row.text),
              })
            );
          }
        } else if (result.kind === "not_found") {
          skipped.push({ id: row.id, reason: "not_found" });
        } else if (result.kind === "forbidden") {
          skipped.push({ id: row.id, reason: "forbidden" });
        } else if (result.kind === "bad_request") {
          skipped.push({ id: row.id, reason: "bad_request" });
        }
      }
    }

    if (activityPromises.length > 0) {
      const combinedLogs = Promise.all(activityPromises);
      if (waitUntil) waitUntil(combinedLogs);
      else await combinedLogs;
    }

    const updatedListIds = Array.from(affectedListIds);
    for (const listId of updatedListIds) {
      const access = accessByListId.get(listId);
      broadcastListUpdate(cfCtx, env, {
        listId,
        ownerId: access?.list?.owner_id,
        shareMode: access?.list?.share_mode,
        actorClientId,
        actorDeviceId,
        reason: `batch_${parsed.action}`,
        pushUrgency: highUrgencyLists.has(listId) ? "high" : "normal",
        ...(deleteRequestChangedLists.has(listId)
          ? { userEventType: "delete_requests_changed" }
          : {}),
      });
    }

    const response: BatchTodoResponse = {
      success: true,
      action: parsed.action,
      updatedListIds,
      skipped,
    };

    if (parsed.action === "complete") {
      response.completedIds = completedIds;
      response.rescheduledIds = rescheduledIds;
      response.alreadyCompletedIds = alreadyCompletedIds;
      if (openSubtasksConflicts.length > 0) {
        response.openSubtasksConflicts = openSubtasksConflicts;
      }
    } else if (parsed.action === "reschedule") {
      response.rescheduledIds = rescheduledIds;
    } else if (parsed.action === "move") {
      response.movedIds = movedIds;
    } else if (parsed.action === "delete") {
      response.deletedIds = deletedIds;
      response.requestedIds = requestedIds;
      response.alreadyRequestedIds = alreadyRequestedIds;
    }

    return Response.json(response);
  } catch (err: unknown) {
    return internalServerError("todos.batch", "Failed to process batch todo action", err);
  }
}

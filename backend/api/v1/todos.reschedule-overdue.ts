import {
  RescheduleOverdueSchema,
  computeRescheduledReminderAt,
  getSmartViewBounds,
} from "@synx/shared";
import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { getListAccess, type ListRow } from "../../services/api-helpers.server";
import { getArchivedListMap, isListArchivedForUser } from "../../services/list-archives.server";
import { listSharedWithMe } from "../../services/shared-lists.server";
import {
  broadcastListUpdate,
  getRequestClientId,
  getRequestDeviceId,
} from "../../services/list-sync-broadcast.server";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";

interface OverdueTodoRow {
  id: string;
  list_id: string;
  reminder_at: number;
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

  const bodyResult = await parseJsonBody(request, RescheduleOverdueSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const { target } = bodyResult.data;
  const timeZone = bodyResult.data.timeZone ?? undefined;
  const listId = bodyResult.data.listId?.trim() || undefined;

  try {
    const nowMs = Date.now();
    const { startOfToday } = getSmartViewBounds(nowMs, timeZone);

    const listMetaById = new Map<string, ListRow>();
    const overdueRows: OverdueTodoRow[] = [];

    if (listId) {
      const access = await getListAccess(db, listId, user.userId);
      if (!access.list) {
        return Response.json({ error: "List not found" }, { status: 404 });
      }
      if (!access.canEdit) {
        return Response.json({ error: "Edit permission denied for list" }, { status: 403 });
      }
      if ((await isListArchivedForUser(db, user.userId, listId)) !== null) {
        return Response.json(
          { error: "Cannot reschedule overdue tasks in an archived list" },
          { status: 400 }
        );
      }
      listMetaById.set(access.list.id, access.list);

      const { results } = await db
        .prepare(
          `SELECT id, list_id, reminder_at
           FROM todos
           WHERE list_id = ?
             AND completed = 0
             AND reminder_at IS NOT NULL
             AND reminder_at < ?`
        )
        .bind(listId, startOfToday)
        .all<OverdueTodoRow>();

      for (const row of results || []) {
        overdueRows.push(row);
      }
    } else {
      const ownedRes = await db
        .prepare("SELECT * FROM lists WHERE owner_id = ?")
        .bind(user.userId)
        .all<ListRow>();
      const candidateLists: ListRow[] = [...(ownedRes.results || [])];
      const ownedIds = new Set(candidateLists.map((l) => l.id));

      const sharedLists = await listSharedWithMe(db, user.userId);
      for (const row of sharedLists) {
        if (!ownedIds.has(row.id) && row.share_mode === "public_edit") {
          candidateLists.push(row);
        }
      }

      const archivedAtByListId = await getArchivedListMap(
        db,
        user.userId,
        candidateLists.map((l) => l.id)
      );
      const editableActiveLists = candidateLists.filter(
        (l) => !archivedAtByListId.has(l.id)
      );
      for (const l of editableActiveLists) {
        listMetaById.set(l.id, l);
      }

      const editableListIds = editableActiveLists.map((l) => l.id);
      for (let i = 0; i < editableListIds.length; i += LIST_QUERY_CHUNK_SIZE) {
        const chunk = editableListIds.slice(i, i + LIST_QUERY_CHUNK_SIZE);
        const placeholders = chunk.map(() => "?").join(", ");
        const { results } = await db
          .prepare(
            `SELECT id, list_id, reminder_at
             FROM todos
             WHERE list_id IN (${placeholders})
               AND completed = 0
               AND reminder_at IS NOT NULL
               AND reminder_at < ?`
          )
          .bind(...chunk, startOfToday)
          .all<OverdueTodoRow>();

        for (const row of results || []) {
          overdueRows.push(row);
        }
      }
    }

    if (overdueRows.length === 0) {
      return Response.json({
        updatedCount: 0,
        updatedListIds: [],
        target,
      });
    }

    const affectedListIds = Array.from(new Set(overdueRows.map((row) => row.list_id)));
    const updateStatements: D1PreparedStatement[] = overdueRows.map((row) => {
      const nextReminderAt = computeRescheduledReminderAt(
        Number(row.reminder_at),
        target,
        nowMs,
        timeZone
      );
      return db
        .prepare(
          `UPDATE todos
           SET recurrence_anchor_at = COALESCE(
                 recurrence_anchor_at,
                 CASE WHEN recurrence IS NOT NULL AND recurrence != 'none' THEN reminder_at ELSE NULL END
               ),
               reminder_at = ?,
               reminder_sent = 0,
               reminder_user_id = COALESCE(reminder_user_id, ?),
               version = COALESCE(version, 1) + 1
           WHERE id = ?
             AND list_id = ?
             AND completed = 0
             AND reminder_at IS NOT NULL
             AND reminder_at < ?`
        )
        .bind(nextReminderAt, user.userId, row.id, row.list_id, startOfToday);
    });

    const bumpStatements: D1PreparedStatement[] = affectedListIds.map((affectedListId) =>
      db
        .prepare("UPDATE lists SET revision = COALESCE(revision, 0) + 1 WHERE id = ?")
        .bind(affectedListId)
    );

    const batchResults = await db.batch([...updateStatements, ...bumpStatements]);

    let updatedCount = 0;
    const changedListIdSet = new Set<string>();
    for (let i = 0; i < overdueRows.length; i++) {
      const changes = Number(
        (batchResults[i] as { meta?: { changes?: number } } | undefined)?.meta?.changes ?? 0
      );
      if (changes > 0) {
        updatedCount += changes;
        changedListIdSet.add(overdueRows[i].list_id);
      }
    }

    const updatedListIds =
      changedListIdSet.size > 0 ? Array.from(changedListIdSet) : [];
    const actorClientId = getRequestClientId(request);
    const actorDeviceId = getRequestDeviceId(request);

    for (const updatedListId of updatedListIds) {
      const listRow = listMetaById.get(updatedListId);
      broadcastListUpdate(cfCtx, env, {
        listId: updatedListId,
        ownerId: listRow?.owner_id,
        shareMode: listRow?.share_mode,
        actorClientId,
        actorDeviceId,
        reason: "overdue_rescheduled",
        pushUrgency: "high",
      });
    }

    return Response.json({
      updatedCount,
      updatedListIds,
      target,
    });
  } catch (err: unknown) {
    return internalServerError(
      "todos.reschedule-overdue",
      "Failed to reschedule overdue tasks",
      err
    );
  }
}

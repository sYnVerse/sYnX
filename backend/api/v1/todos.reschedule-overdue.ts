import {
  RescheduleOverdueSchema,
  computeRescheduledReminderAt,
  getSmartViewBounds,
} from '@synx/shared';
import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import {
  computeListAccess,
  isListRow,
  prepareListAccess,
  type ListRow,
} from '../../services/api-helpers.server';
import {
  buildArchivedListMap,
  isArchivedListRow,
  prepareGetArchivedListMap,
  prepareGetArchivedListMapForLists,
} from '../../services/list-archives.server';
import { prepareListSharedWithMe } from '../../services/shared-lists.server';
import { batchTriple, executeD1Reads, isRecordRow } from '../../services/d1-batch.server';
import {
  broadcastListUpdate,
  getRequestClientId,
  getRequestDeviceId,
} from '../../services/list-sync-broadcast.server';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';

interface OverdueTodoRow {
  id: string;
  list_id: string;
  reminder_at: number;
}

function isOverdueTodoRow(row: unknown): row is OverdueTodoRow {
  return (
    isRecordRow(row) &&
    typeof row.id === 'string' &&
    typeof row.list_id === 'string' &&
    typeof row.reminder_at === 'number'
  );
}

const LIST_QUERY_CHUNK_SIZE = 50;

async function loadOverdueForSingleList(params: {
  db: D1Database;
  listId: string;
  userId: string;
  startOfToday: number;
}): Promise<
  | { ok: true; listMetaById: Map<string, ListRow>; overdueRows: OverdueTodoRow[] }
  | { ok: false; response: Response }
> {
  const { db, listId, userId, startOfToday } = params;
  const [listRows, archivedRows, overdueRows] = await batchTriple(
    db,
    prepareListAccess(db, listId),
    prepareGetArchivedListMapForLists(db, { userId, listIds: [listId] })[0],
    db
      .prepare(
        `SELECT id, list_id, reminder_at
         FROM todos
         WHERE list_id = ?
           AND completed = 0
           AND reminder_at IS NOT NULL
           AND reminder_at < ?
           AND EXISTS (
             SELECT 1 FROM lists
             WHERE id = ?
               AND (owner_id = ? OR share_mode = 'public_edit')
           )`,
      )
      .bind(listId, startOfToday, listId, userId),
    isListRow,
    isArchivedListRow,
    isOverdueTodoRow,
  );
  const access = computeListAccess(listRows[0] ?? null, userId);
  if (!access.list) {
    return { ok: false, response: Response.json({ error: 'List not found' }, { status: 404 }) };
  }
  if (!access.canEdit) {
    return {
      ok: false,
      response: Response.json({ error: 'Edit permission denied for list' }, { status: 403 }),
    };
  }
  if (archivedRows.length > 0) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Cannot reschedule overdue tasks in an archived list' },
        { status: 400 },
      ),
    };
  }
  return {
    ok: true,
    listMetaById: new Map([[access.list.id, access.list]]),
    overdueRows,
  };
}

async function loadOverdueAcrossEditableLists(params: {
  db: D1Database;
  userId: string;
  startOfToday: number;
}): Promise<{ listMetaById: Map<string, ListRow>; overdueRows: OverdueTodoRow[] }> {
  const { db, userId, startOfToday } = params;
  const [ownedRows, sharedRows, archivedRows] = await batchTriple(
    db,
    db.prepare('SELECT * FROM lists WHERE owner_id = ?').bind(userId),
    prepareListSharedWithMe(db, userId),
    prepareGetArchivedListMap(db, userId),
    isListRow,
    isListRow,
    isArchivedListRow,
  );
  const candidateLists: ListRow[] = [...ownedRows];
  const ownedIds = new Set(candidateLists.map((l) => l.id));
  for (const row of sharedRows) {
    if (!ownedIds.has(row.id) && row.share_mode === 'public_edit') {
      candidateLists.push(row);
    }
  }

  const archivedAtByListId = buildArchivedListMap(archivedRows);
  const editableActiveLists = candidateLists.filter((l) => !archivedAtByListId.has(l.id));
  const listMetaById = new Map(editableActiveLists.map((l) => [l.id, l]));
  const editableListIds = editableActiveLists.map((l) => l.id);

  const overdueStmts: D1PreparedStatement[] = [];
  for (let i = 0; i < editableListIds.length; i += LIST_QUERY_CHUNK_SIZE) {
    const chunk = editableListIds.slice(i, i + LIST_QUERY_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    overdueStmts.push(
      db
        .prepare(
          `SELECT id, list_id, reminder_at
           FROM todos
           WHERE list_id IN (${placeholders})
             AND completed = 0
             AND reminder_at IS NOT NULL
             AND reminder_at < ?`,
        )
        .bind(...chunk, startOfToday),
    );
  }
  const overdueRows = await executeD1Reads<OverdueTodoRow>(db, overdueStmts);
  return { listMetaById, overdueRows };
}

export async function action({ request, context }: ApiRouteArgs) {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const { env, ctx: cfCtx } = getCloudflareContext(context);
  const db = env.DB;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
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

    let listMetaById: Map<string, ListRow>;
    let overdueRows: OverdueTodoRow[];
    if (listId) {
      const single = await loadOverdueForSingleList({
        db,
        listId,
        userId: user.userId,
        startOfToday,
      });
      if (!single.ok) return single.response;
      listMetaById = single.listMetaById;
      overdueRows = single.overdueRows;
    } else {
      ({ listMetaById, overdueRows } = await loadOverdueAcrossEditableLists({
        db,
        userId: user.userId,
        startOfToday,
      }));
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
      const nextReminderAt = computeRescheduledReminderAt(row.reminder_at, target, nowMs, timeZone);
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
             AND reminder_at < ?`,
        )
        .bind(nextReminderAt, user.userId, row.id, row.list_id, startOfToday);
    });

    const bumpStatements: D1PreparedStatement[] = affectedListIds.map((affectedListId) =>
      db
        .prepare('UPDATE lists SET revision = COALESCE(revision, 0) + 1 WHERE id = ?')
        .bind(affectedListId),
    );

    const batchResults = await db.batch([...updateStatements, ...bumpStatements]);

    let updatedCount = 0;
    const changedListIdSet = new Set<string>();
    for (let i = 0; i < overdueRows.length; i++) {
      const changes = batchResults[i]?.meta?.changes ?? 0;
      if (changes > 0) {
        updatedCount += changes;
        changedListIdSet.add(overdueRows[i].list_id);
      }
    }

    const updatedListIds = changedListIdSet.size > 0 ? Array.from(changedListIdSet) : [];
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
        reason: 'overdue_rescheduled',
        pushUrgency: 'high',
      });
    }

    return Response.json({
      updatedCount,
      updatedListIds,
      target,
    });
  } catch (err: unknown) {
    return internalServerError(
      'todos.reschedule-overdue',
      'Failed to reschedule overdue tasks',
      err,
    );
  }
}

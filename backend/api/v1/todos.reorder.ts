import type { ApiRouteArgs } from '../types';
import { ReorderTodosSchema } from '@synx/shared';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import {
  computeListAccess,
  isListRow,
  prepareListAccess,
  type ListRow,
} from '../../services/api-helpers.server';
import { isRecordRow } from '../../services/d1-batch.server';
import { batchPair } from '../../services/d1-batch.server';
import { InvalidReorderTaskIdsError, TodoManager } from '../../services/to-do-manager';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import {
  broadcastListUpdate,
  getRequestClientId,
  getRequestDeviceId,
} from '../../services/list-sync-broadcast.server';

async function loadReorderAccessAndParent(
  db: D1Database,
  params: { listId: string; userId: string; parentId: string | null },
): Promise<{
  access: ReturnType<typeof computeListAccess>;
  parentExists: boolean;
}> {
  if (!params.parentId) {
    const listRow = await prepareListAccess(db, params.listId).first<ListRow>();
    return { access: computeListAccess(listRow, params.userId), parentExists: true };
  }
  const isIdRow = (row: unknown): row is { id: string } =>
    isRecordRow(row) && typeof row.id === 'string';
  const [listRows, parentRows] = await batchPair(
    db,
    prepareListAccess(db, params.listId),
    db
      .prepare(
        `SELECT id FROM todos
         WHERE id = ? AND list_id = ?
           AND EXISTS (
             SELECT 1 FROM lists
             WHERE id = ? AND (owner_id = ? OR share_mode = 'public_edit')
           )`,
      )
      .bind(params.parentId, params.listId, params.listId, params.userId),
    isListRow,
    isIdRow,
  );
  return {
    access: computeListAccess(listRows[0] ?? null, params.userId),
    parentExists: parentRows.length > 0,
  };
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

  const bodyResult = await parseJsonBody(request, ReorderTodosSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const { listId, parentId, orderedIds } = bodyResult.data;
  try {
    const normalizedParentId = parentId ?? null;
    const { access, parentExists } = await loadReorderAccessAndParent(db, {
      listId,
      userId: user.userId,
      parentId: normalizedParentId,
    });
    if (!access.list) {
      return Response.json({ error: 'List not found' }, { status: 404 });
    }
    if (!access.canEdit) {
      return Response.json({ error: 'Edit permission denied for list' }, { status: 403 });
    }
    if (normalizedParentId && !parentExists) {
      return Response.json({ error: 'Parent task not found' }, { status: 400 });
    }

    const todoManager = new TodoManager(db, listId, access.list.expiration_ttl ?? undefined);
    const todos = await todoManager.reorder(orderedIds, normalizedParentId);
    broadcastListUpdate(cfCtx, env, {
      listId,
      ownerId: access.list.owner_id,
      shareMode: access.list.share_mode,
      actorClientId: getRequestClientId(request),
      actorDeviceId: getRequestDeviceId(request),
      reason: 'tasks_reordered',
      skipUserBroadcast: true,
    });
    return Response.json({ success: true, todos });
  } catch (err: unknown) {
    if (err instanceof InvalidReorderTaskIdsError) {
      return Response.json({ error: err.message }, { status: 400 });
    }
    return internalServerError('todos.reorder', 'Failed to reorder todos', err);
  }
}

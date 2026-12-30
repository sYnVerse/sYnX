import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import {
  InvalidSubtaskParentError,
  TodoManager,
  isTodoRow,
  validateSubtaskParent,
  type TodoRow,
} from '../../services/to-do-manager';
import { CreateTodoSchema, canDeleteTaskDirectly } from '@synx/shared';

import {
  computeListAccess,
  getListAccess,
  isListRow,
  prepareListAccess,
  type ListRow,
} from '../../services/api-helpers.server';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import { isListFull } from '../../services/guest-access.server';
import {
  buildArchivedListMap,
  isArchivedListRow,
  prepareGetArchivedListMap,
  unarchiveListIfArchivedOnTaskAdd,
} from '../../services/list-archives.server';
import { prepareListSharedWithMe } from '../../services/shared-lists.server';
import { logListActivity } from '../../services/list-activity.server';
import { batchTriple, flattenBatchSlice, isRecordRow } from '../../services/d1-batch.server';
import {
  isPendingDeleteRow,
  mapPendingDeleteRow,
  prepareListPendingDeletesForList,
  preparePendingTaskDeleteIds,
  preparePendingTaskDeleteIdsForLists,
  type PendingDeleteRow,
} from '../../services/pending-deletes.server';
import { TASK_LIMIT_ERROR, taskTextError } from '@synx/shared/write-limits';
import {
  getWishlistClaimerTokenHash,
  projectTodoClaimState,
  validateWishlistItemFields,
} from '../../services/wishlist.server';
import {
  broadcastListUpdate,
  broadcastUserEvent,
  getRequestClientId,
  getRequestDeviceId,
} from '../../services/list-sync-broadcast.server';

function mergeUniqueLists(ownedRows: ListRow[], sharedRows: ListRow[]): ListRow[] {
  const rows: ListRow[] = [...ownedRows];
  const ownedIds = new Set(rows.map((r) => r.id));
  for (const row of sharedRows) {
    if (!ownedIds.has(row.id)) rows.push(row);
  }
  return rows;
}

async function loadTodosAndPendingForLists(
  db: D1Database,
  activeListIds: readonly string[],
): Promise<{ todoRows: TodoRow[]; pendingTaskIds: Set<string> }> {
  const todoStmts = TodoManager.prepareListRowsForLists(db, activeListIds);
  const pendingStmts = preparePendingTaskDeleteIdsForLists(db, activeListIds);
  const combinedStmts = [...todoStmts, ...pendingStmts];
  if (combinedStmts.length === 0) {
    return { todoRows: [], pendingTaskIds: new Set() };
  }
  const combinedResults = (await db.batch(combinedStmts)) as Array<{ results?: unknown[] }>;
  const isTargetIdRow = (row: unknown): row is { target_id: string } =>
    isRecordRow(row) && typeof row.target_id === 'string';
  const todoRows = flattenBatchSlice(combinedResults, 0, todoStmts.length, isTodoRow);
  const pendingTaskIds = new Set(
    flattenBatchSlice(combinedResults, todoStmts.length, pendingStmts.length, isTargetIdRow).map(
      (r) => r.target_id,
    ),
  );
  return { todoRows, pendingTaskIds };
}

function groupTodosByListId<T extends { listId: string }>(todos: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const todo of todos) {
    const bucket = map.get(todo.listId) ?? [];
    bucket.push(todo);
    map.set(todo.listId, bucket);
  }
  return map;
}

function projectSingleListPermission(listRow: ListRow | undefined, userId: string) {
  const isOwner = Boolean(listRow && listRow.owner_id === userId);
  const shareMode = listRow?.share_mode || 'private';
  return { isOwner, shareMode, canEdit: isOwner || shareMode === 'public_edit' };
}

function enrichAllScopeTodos(params: {
  mapper: TodoManager;
  todoRows: TodoRow[];
  listById: Map<string, ListRow>;
  pendingTaskIds: Set<string>;
  userId: string;
  rawQ: string;
  claimerTokenHash: string | null;
}) {
  const { mapper, todoRows, listById, pendingTaskIds, userId, rawQ, claimerTokenHash } = params;
  const allListTodos = todoRows.map((row) => ({
    ...mapper.mapRawRow(row),
    ...projectTodoClaimState(row, listById.get(row.list_id), {
      userId,
      isLoggedIn: true,
      claimerTokenHash,
    }),
  }));
  const todosByListId = groupTodosByListId(allListTodos);
  return allListTodos
    .filter((t) => !rawQ || t.text.toLowerCase().includes(rawQ))
    .map((t) => {
      const listRow = listById.get(t.listId);
      const { isOwner, shareMode, canEdit } = projectSingleListPermission(listRow, userId);
      return {
        ...t,
        listName: listRow?.name ?? '',
        canEdit,
        isOwner,
        shareMode,
        pendingDelete: pendingTaskIds.has(t.id),
        canDeleteDirectly: canDeleteTaskDirectly({
          tasks: todosByListId.get(t.listId) ?? [],
          taskId: t.id,
          userId,
          isOwner,
          canEdit,
        }),
      };
    });
}

function checkSingleListAccess(
  access: ReturnType<typeof computeListAccess>,
  hasUser: boolean,
): Response | null {
  if (!hasUser) {
    const shareMode = access.list?.share_mode;
    const isPublicWishlist =
      Boolean(access.list?.is_wishlist) &&
      (shareMode === 'public_read' || shareMode === 'public_edit');
    return isPublicWishlist ? null : Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return access.hasAccess
    ? null
    : Response.json({ error: 'Access denied to list' }, { status: 403 });
}

function hasPendingDeleteShape(
  row: PendingDeleteRow | { target_id: string },
): row is PendingDeleteRow {
  return 'id' in row && 'target_type' in row;
}

function unpackPendingDeletes(
  hasUser: boolean,
  pendingRows: Array<PendingDeleteRow | { target_id: string }>,
) {
  if (!hasUser) {
    return {
      pendingDeleteRequests: [],
      pendingTaskIds: new Set(pendingRows.map((r) => r.target_id)),
    };
  }
  const pendingDeleteRequests = pendingRows.filter(hasPendingDeleteShape).map(mapPendingDeleteRow);
  const pendingTaskIds = new Set(
    pendingDeleteRequests
      .filter((r) => r.targetType === 'task' && r.targetId !== '')
      .map((r) => r.targetId),
  );
  return { pendingDeleteRequests, pendingTaskIds };
}

async function loadAllScopeTodos(params: {
  db: D1Database;
  userId: string;
  rawQ: string;
  claimerTokenHash: string | null;
}): Promise<Response> {
  const { db, userId, rawQ, claimerTokenHash } = params;
  const [ownedRows, sharedRows, archivedRows] = await batchTriple(
    db,
    db.prepare('SELECT * FROM lists WHERE owner_id = ? ORDER BY created_at DESC').bind(userId),
    prepareListSharedWithMe(db, userId),
    prepareGetArchivedListMap(db, userId),
    isListRow,
    isListRow,
    isArchivedListRow,
  );
  const archivedAtByListId = buildArchivedListMap(archivedRows);
  const activeLists = mergeUniqueLists(ownedRows, sharedRows).filter(
    (r) => !archivedAtByListId.has(r.id),
  );
  const listById = new Map(activeLists.map((l) => [l.id, l]));
  const { todoRows, pendingTaskIds } = await loadTodosAndPendingForLists(
    db,
    activeLists.map((l) => l.id),
  );
  const todos = enrichAllScopeTodos({
    mapper: new TodoManager(db, ''),
    todoRows,
    listById,
    pendingTaskIds,
    userId,
    rawQ,
    claimerTokenHash,
  });
  return Response.json({ success: true, todos });
}

async function loadSingleListTodos(params: {
  db: D1Database;
  listId: string;
  user: { userId: string } | null;
  claimerTokenHash: string | null;
}): Promise<Response> {
  const { db, listId, user, claimerTokenHash } = params;
  const authorize = user
    ? { mode: 'user' as const, userId: user.userId }
    : { mode: 'public_wishlist' as const };
  const pendingStmt = user
    ? prepareListPendingDeletesForList(db, listId, { authorizeUserId: user.userId })
    : preparePendingTaskDeleteIds(db, listId, { requirePublicWishlist: true });
  const isPendingOrTargetRow = (row: unknown): row is PendingDeleteRow | { target_id: string } =>
    isPendingDeleteRow(row) || (isRecordRow(row) && typeof row.target_id === 'string');
  const [listRows, rawRows, pendingRows] = await batchTriple(
    db,
    prepareListAccess(db, listId),
    TodoManager.prepareListRows(db, listId, authorize),
    pendingStmt,
    isListRow,
    isTodoRow,
    isPendingOrTargetRow,
  );

  const access = computeListAccess(listRows[0] ?? null, user?.userId ?? '');
  const denial = checkSingleListAccess(access, Boolean(user));
  if (denial) return denial;

  const manager = new TodoManager(db, listId);
  const viewer = { userId: user?.userId ?? null, isLoggedIn: Boolean(user), claimerTokenHash };
  const todos = rawRows.map((row) => ({
    ...manager.mapRawRow(row),
    ...projectTodoClaimState(row, access.list, viewer),
  }));
  const { pendingDeleteRequests, pendingTaskIds } = unpackPendingDeletes(
    Boolean(user),
    pendingRows,
  );
  const todosWithPending = todos.map((t) => ({
    ...t,
    pendingDelete: pendingTaskIds.has(t.id),
    canDeleteDirectly: canDeleteTaskDirectly({
      tasks: todos,
      taskId: t.id,
      userId: viewer.userId,
      isOwner: viewer.isLoggedIn && access.isOwner,
      canEdit: viewer.isLoggedIn && access.canEdit,
    }),
  }));

  return Response.json({
    success: true,
    todos: todosWithPending,
    pendingDeleteRequests,
    listRevision: access.list?.revision ?? 0,
  });
}

function missingListIdResponse(hasUser: boolean): Response {
  return Response.json(
    hasUser ? { error: 'listId query parameter is required' } : { error: 'Unauthorized' },
    { status: hasUser ? 400 : 401 },
  );
}

export async function loader({ request, context }: ApiRouteArgs) {
  const db = getCloudflareContext(context).env.DB;
  const user = await getRequestApiAuth(request, context);
  const url = new URL(request.url);
  const scope = url.searchParams.get('scope');

  if (scope === 'all') {
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    return loadAllScopeTodos({
      db,
      userId: user.userId,
      rawQ: url.searchParams.get('q')?.trim().toLowerCase() ?? '',
      claimerTokenHash: await getWishlistClaimerTokenHash(request),
    });
  }

  const listId = url.searchParams.get('listId');
  if (!listId) return missingListIdResponse(Boolean(user));
  return loadSingleListTodos({
    db,
    listId,
    user,
    claimerTokenHash: await getWishlistClaimerTokenHash(request),
  });
}

function mapCreateTodoError(err: unknown): Response {
  if (err instanceof InvalidSubtaskParentError) {
    const body =
      err.reason === 'parent_not_found'
        ? { error: err.message }
        : { error: err.message, code: err.reason };
    return Response.json(body, { status: err.statusCode });
  }
  return internalServerError('todos', 'Failed to create todo', err);
}

function runOrWaitUntil(
  cfCtx: ReturnType<typeof getCloudflareContext>['ctx'],
  promise: Promise<unknown>,
): Promise<unknown> | void {
  const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
  if (waitUntil) {
    waitUntil(promise);
    return undefined;
  }
  return promise;
}

function buildBroadcastUrgency(reminderAt: number | null | undefined): 'high' | 'normal' {
  return reminderAt != null ? 'high' : 'normal';
}

async function publishTodoCreatedEvents(params: {
  db: D1Database;
  context: ApiRouteArgs['context'];
  request: Request;
  userId: string;
  listId: string;
  todoId: string;
  text: string;
  reminderAt: number | null | undefined;
  listRevision: number;
  access: ReturnType<typeof computeListAccess>;
}): Promise<boolean> {
  const { db, context, request, userId, listId, todoId, text, access } = params;
  const { env, ctx: cfCtx } = getCloudflareContext(context);
  const actorClientId = getRequestClientId(request);
  await runOrWaitUntil(
    cfCtx,
    logListActivity(db, {
      listId,
      taskId: todoId,
      action: 'task_created',
      actorId: userId,
      isOwner: access.isOwner,
      shareMode: access.list?.share_mode,
      request,
      summary: text,
    }),
  );

  const unarchivedList = await unarchiveListIfArchivedOnTaskAdd(db, {
    userId,
    listId,
    isOwner: access.isOwner,
    shareMode: access.list?.share_mode,
    request,
    waitUntil: cfCtx?.waitUntil?.bind(cfCtx),
  });

  broadcastListUpdate(cfCtx, env, {
    listId,
    revision: params.listRevision,
    ownerId: access.list?.owner_id,
    shareMode: access.list?.share_mode,
    actorClientId,
    actorDeviceId: getRequestDeviceId(request),
    reason: 'task_created',
    pushUrgency: buildBroadcastUrgency(params.reminderAt),
  });
  if (unarchivedList) {
    broadcastUserEvent(cfCtx, env, userId, {
      type: 'list_archived',
      listId,
      archived: false,
      actorClientId,
    });
  }
  return unarchivedList;
}

async function validateCreateTodoPayload(
  db: D1Database,
  userId: string,
  parsed: {
    listId: string;
    text: string;
    parentId?: string;
    itemUrl?: string | null;
    itemPrice?: string | null;
    itemImageUrl?: string | null;
    itemNotes?: string | null;
  },
): Promise<
  | {
      ok: true;
      access: ReturnType<typeof computeListAccess>;
      wishlistValues: Extract<
        ReturnType<typeof validateWishlistItemFields>,
        { ok: true }
      >['values'];
    }
  | { ok: false; response: Response }
> {
  const access = await getListAccess(db, parsed.listId, userId);
  if (!access.canEdit) {
    return {
      ok: false,
      response: Response.json({ error: 'Edit permission denied for list' }, { status: 403 }),
    };
  }
  const textError = taskTextError(parsed.text);
  if (textError)
    return { ok: false, response: Response.json({ error: textError }, { status: 400 }) };

  const wishlistValidation = validateWishlistItemFields({
    itemUrl: parsed.itemUrl,
    itemPrice: parsed.itemPrice,
    itemImageUrl: parsed.itemImageUrl,
    itemNotes: parsed.itemNotes,
  });
  if (!wishlistValidation.ok) {
    return {
      ok: false,
      response: Response.json({ error: wishlistValidation.error }, { status: 400 }),
    };
  }
  if (parsed.parentId) await validateSubtaskParent(db, parsed.listId, parsed.parentId);
  if (await isListFull(db, parsed.listId)) {
    return { ok: false, response: Response.json({ error: TASK_LIMIT_ERROR }, { status: 400 }) };
  }
  return { ok: true, access, wishlistValues: wishlistValidation.values };
}

export async function action({ request, context }: ApiRouteArgs) {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }
  const db = getCloudflareContext(context).env.DB;
  const user = await getRequestApiAuth(request, context);
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const bodyResult = await parseJsonBody(request, CreateTodoSchema);
  if (!bodyResult.ok) return bodyResult.response;
  const parsed = bodyResult.data;

  try {
    const checked = await validateCreateTodoPayload(db, user.userId, parsed);
    if (!checked.ok) return checked.response;
    const { todo, listRevision } = await new TodoManager(db, parsed.listId).createWithRevision(
      parsed.text,
      parsed.priority,
      parsed.reminderAt,
      parsed.parentId,
      parsed.recurrence,
      parsed.durationMinutes,
      user.userId,
      user.userId,
      checked.wishlistValues,
    );
    const unarchivedList = await publishTodoCreatedEvents({
      db,
      context,
      request,
      userId: user.userId,
      listId: parsed.listId,
      todoId: todo.id,
      text: parsed.text,
      reminderAt: parsed.reminderAt,
      listRevision,
      access: checked.access,
    });
    return Response.json({ success: true, todo, unarchivedList, listRevision }, { status: 201 });
  } catch (err: unknown) {
    return mapCreateTodoError(err);
  }
}

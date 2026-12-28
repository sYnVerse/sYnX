import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { UpdateListSchema } from '@synx/shared';
import { getListAccess, serializeListRow, type ListRow } from '../../services/api-helpers.server';
import { runUpdateAndSelect } from '../../services/d1-batch.server';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import { deleteRequestActivitySummary, logListActivity } from '../../services/list-activity.server';
import { recordSharedListAccess } from '../../services/shared-lists.server';
import { requestOrPerformDelete } from '../../services/pending-deletes.server';
import { categoryError, listNameError, normalizeOptionalCategory } from '@synx/shared/write-limits';
import {
  broadcastListDeleted,
  broadcastListUpdate,
  getListCollaboratorUserIds,
  getRequestClientId,
  getRequestDeviceId,
} from '../../services/list-sync-broadcast.server';

export async function loader({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  const listId = params.id;
  if (!listId) {
    return Response.json({ error: 'List ID is required' }, { status: 400 });
  }

  const userId = user ? user.userId : '';
  const access = await getListAccess(db, listId, userId);
  if (!access.hasAccess || !access.list) {
    if (access.denial === 'not_found' || !access.list) {
      return Response.json({ error: 'List not found', code: 'NOT_FOUND' }, { status: 404 });
    }
    const hasBearerToken = /^Bearer\s+\S+/i.test(request.headers.get('Authorization') ?? '');
    if (!user && hasBearerToken && !access.hasAccess) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return Response.json(
      {
        error: 'This list is private',
        code: 'PRIVATE_LIST',
        requiresAuth: !user,
      },
      { status: 403 },
    );
  }

  // Signed-in non-owners who can access → remember for "Shared with me"
  if (user && !access.isOwner) {
    await recordSharedListAccess(db, user.userId, listId, access.isOwner);
  }

  const list = await serializeListRow(db, access.list, {
    viewerUserId: userId,
    canEdit: access.canEdit,
  });

  return Response.json({
    success: true,
    list,
  });
}

type ListAccessResult = Awaited<ReturnType<typeof getListAccess>>;
type ListRowNonNull = NonNullable<ListAccessResult['list']>;

function resolveNextWishlistFlags(
  list: ListRowNonNull,
  parsed: { isWishlist?: boolean; hideClaimsFromOwner?: boolean },
) {
  const currentIsWishlist = Boolean(list.is_wishlist);
  const currentHideClaims =
    list.hide_claims_from_owner === undefined || list.hide_claims_from_owner === null
      ? true
      : Boolean(list.hide_claims_from_owner);
  const nextIsWishlist =
    parsed.isWishlist !== undefined ? Boolean(parsed.isWishlist) : currentIsWishlist;
  const nextHideClaims =
    parsed.hideClaimsFromOwner !== undefined
      ? Boolean(parsed.hideClaimsFromOwner)
      : currentHideClaims;
  return {
    currentIsWishlist,
    currentHideClaims,
    nextIsWishlist,
    nextHideClaims,
    wishlistChanged: nextIsWishlist !== currentIsWishlist || nextHideClaims !== currentHideClaims,
  };
}

function runWaitUntilOrAwait(
  cfCtx: ReturnType<typeof getCloudflareContext>['ctx'],
  promise: Promise<void>,
): Promise<void> | void {
  const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
  if (waitUntil) {
    waitUntil(promise);
    return undefined;
  }
  return promise;
}

function buildUpdateActivityLogs(params: {
  db: D1Database;
  listId: string;
  userId: string;
  access: ListAccessResult;
  request: Request;
  nameChanged: boolean;
  newName: string;
  categoryChanged: boolean;
  oldCategory: string | null | undefined;
  newCategory: string | null;
  wishlist: ReturnType<typeof resolveNextWishlistFlags>;
}): Promise<void>[] {
  const { db, listId, userId, access, request, wishlist } = params;
  const shareMode = access.list?.share_mode;
  const base = { listId, actorId: userId, isOwner: access.isOwner, shareMode, request };
  const logJobs: Promise<void>[] = [];

  if (params.nameChanged) {
    logJobs.push(logListActivity(db, { ...base, action: 'list_renamed', summary: params.newName }));
  }
  if (params.categoryChanged) {
    logJobs.push(
      logListActivity(db, {
        ...base,
        action: 'list_settings_changed',
        summary: `Category: ${params.oldCategory || 'None'} → ${params.newCategory || 'None'}`,
      }),
    );
  }
  if (wishlist.wishlistChanged) {
    const parts: string[] = [];
    if (wishlist.nextIsWishlist !== wishlist.currentIsWishlist) {
      parts.push(`Wishlist Mode: ${wishlist.nextIsWishlist ? 'ON' : 'OFF'}`);
    }
    if (wishlist.nextHideClaims !== wishlist.currentHideClaims) {
      parts.push(`Surprise Mode: ${wishlist.nextHideClaims ? 'ON' : 'OFF'}`);
    }
    logJobs.push(
      logListActivity(db, { ...base, action: 'list_settings_changed', summary: parts.join(', ') }),
    );
  }
  return logJobs;
}

async function handleUpdateList(params: {
  db: D1Database;
  env: ReturnType<typeof getCloudflareContext>['env'];
  cfCtx: ReturnType<typeof getCloudflareContext>['ctx'];
  request: Request;
  listId: string;
  userId: string;
  access: ListAccessResult;
  existingList: ListRowNonNull;
}): Promise<Response> {
  const { db, env, cfCtx, request, listId, userId, access, existingList } = params;
  if (!access.isOwner) {
    return Response.json({ error: 'Only the list owner can perform this action' }, { status: 403 });
  }
  const bodyResult = await parseJsonBody(request, UpdateListSchema);
  if (!bodyResult.ok) return bodyResult.response;
  const parsed = bodyResult.data;

  const newName = parsed.name ?? existingList.name;
  const categoryExplicitlyProvided = parsed.category !== undefined;
  const normalizedCategory = categoryExplicitlyProvided
    ? normalizeOptionalCategory(parsed.category)
    : (existingList.category ?? null);
  const limitError =
    (parsed.name !== undefined ? listNameError(parsed.name) : null) ||
    (categoryExplicitlyProvided ? categoryError(normalizedCategory) : null);
  if (limitError) return Response.json({ error: limitError }, { status: 400 });

  const wishlist = resolveNextWishlistFlags(existingList, parsed);
  const nameChanged = parsed.name !== undefined && parsed.name !== existingList.name;
  const categoryChanged =
    categoryExplicitlyProvided && (existingList.category ?? null) !== normalizedCategory;
  const anyChanged = nameChanged || categoryChanged || wishlist.wishlistChanged;

  try {
    const updateStmt = anyChanged
      ? db
          .prepare(
            'UPDATE lists SET name = ?, category = ?, is_wishlist = ?, hide_claims_from_owner = ?, revision = revision + 1 WHERE id = ?',
          )
          .bind(
            newName,
            normalizedCategory,
            wishlist.nextIsWishlist ? 1 : 0,
            wishlist.nextHideClaims ? 1 : 0,
            listId,
          )
      : null;
    const updated = await runUpdateAndSelect<ListRow>(
      db,
      updateStmt,
      db.prepare('SELECT * FROM lists WHERE id = ?').bind(listId),
    );
    if (!updated) return Response.json({ error: 'List not found' }, { status: 404 });
    const list = await serializeListRow(db, updated, { viewerUserId: userId });

    const logJobs = buildUpdateActivityLogs({
      db,
      listId,
      userId,
      access,
      request,
      nameChanged,
      newName,
      categoryChanged,
      oldCategory: existingList.category,
      newCategory: normalizedCategory,
      wishlist,
    });
    if (logJobs.length > 0) {
      await runWaitUntilOrAwait(
        cfCtx,
        Promise.all(logJobs).then(() => undefined),
      );
    }

    if (anyChanged) {
      const reason = nameChanged
        ? 'list_renamed'
        : wishlist.wishlistChanged
          ? 'list_wishlist_changed'
          : 'list_category_changed';
      broadcastListUpdate(cfCtx, env, {
        listId,
        revision: Number(updated.revision ?? 0),
        ownerId: updated.owner_id,
        shareMode: updated.share_mode,
        actorClientId: getRequestClientId(request),
        actorDeviceId: getRequestDeviceId(request),
        reason,
      });
    }

    return Response.json({ success: true, list });
  } catch (err: unknown) {
    return internalServerError('lists.$id', 'Failed to update list', err);
  }
}

async function handleDeleteList(params: {
  db: D1Database;
  env: ReturnType<typeof getCloudflareContext>['env'];
  cfCtx: ReturnType<typeof getCloudflareContext>['ctx'];
  request: Request;
  listId: string;
  userId: string;
  access: ListAccessResult;
  existingList: ListRowNonNull;
}): Promise<Response> {
  const { db, env, cfCtx, request, listId, userId, access, existingList } = params;
  // Owner deletes immediately; collaborators on public_edit request approval.
  if (!access.isOwner && !access.canEdit) {
    return Response.json({ error: 'Only the list owner can perform this action' }, { status: 403 });
  }

  const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
  const shareMode = existingList.share_mode;
  const collaboratorUserIds = access.isOwner
    ? await getListCollaboratorUserIds(db, listId, shareMode)
    : [];
  const result = await requestOrPerformDelete(db, {
    listId,
    userId,
    isOwner: access.isOwner,
    canEdit: access.canEdit,
    targetType: 'list',
    env,
    waitUntil,
  });

  if (result.kind === 'deleted' || result.kind === 'requested') {
    const isRequested = result.kind === 'requested';
    await runWaitUntilOrAwait(
      cfCtx,
      logListActivity(db, {
        listId,
        action: isRequested ? 'delete_requested' : 'list_deleted',
        actorId: userId,
        isOwner: access.isOwner,
        shareMode,
        request,
        summary: isRequested ? deleteRequestActivitySummary('list') : existingList.name,
      }),
    );
    const actorClientId = getRequestClientId(request);
    const actorDeviceId = getRequestDeviceId(request);
    if (!isRequested) {
      broadcastListDeleted(cfCtx, env, {
        listId,
        ownerId: existingList.owner_id,
        collaboratorUserIds,
        actorClientId,
        actorDeviceId,
      });
    } else if (!result.alreadyExisted) {
      broadcastListUpdate(cfCtx, env, {
        listId,
        ownerId: existingList.owner_id,
        shareMode,
        actorClientId,
        actorDeviceId,
        reason: 'delete_requested',
        userEventType: 'delete_requests_changed',
      });
    }
  }

  if (result.kind === 'deleted') return Response.json({ success: true });
  if (result.kind === 'requested') {
    return Response.json({
      success: true,
      pendingApproval: true,
      alreadyRequested: result.alreadyExisted,
      requestId: result.requestId,
      message: result.message,
    });
  }
  return Response.json({ error: result.error }, { status: 403 });
}

export async function action({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  const { env, ctx: cfCtx } = getCloudflareContext(context);
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const listId = params.id;
  if (!listId) {
    return Response.json({ error: 'List ID is required' }, { status: 400 });
  }

  let access: ListAccessResult;
  try {
    access = await getListAccess(db, listId, user.userId);
  } catch (err: unknown) {
    return internalServerError('lists.$id', 'Failed to load list', err);
  }
  if (!access.list) {
    return Response.json({ error: 'List not found' }, { status: 404 });
  }

  const handlerParams = {
    db,
    env,
    cfCtx,
    request,
    listId,
    userId: user.userId,
    access,
    existingList: access.list,
  };
  if (request.method === 'PUT') return handleUpdateList(handlerParams);
  if (request.method === 'DELETE') return handleDeleteList(handlerParams);
  return Response.json({ error: 'Method not allowed' }, { status: 405 });
}

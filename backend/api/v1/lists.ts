import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { CreateListSchema } from '@synx/shared';
import { parseListScope, serializeListRows, type ListRow } from '../../services/api-helpers.server';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import {
  buildArchivedListMap,
  prepareGetArchivedListMap,
  type ArchivedListRow,
} from '../../services/list-archives.server';
import { prepareListSharedWithMe } from '../../services/shared-lists.server';
import { ownerPayload, resolveDisplayName } from '../../services/user-profile.server';
import { flattenBatchSlice } from '../../services/d1-batch.server';
import { categoryError, listNameError, normalizeOptionalCategory } from '@synx/shared/write-limits';
import { broadcastUserEvent, getRequestClientId } from '../../services/list-sync-broadcast.server';

type ArchivedFilter = 'exclude' | 'only' | 'all';

function parseArchivedFilter(raw: string | null): ArchivedFilter {
  if (raw === 'true' || raw === 'only') return 'only';
  if (raw === 'all') return 'all';
  return 'exclude';
}

async function loadScopedListsWithArchives(
  db: D1Database,
  userId: string,
  scope: 'mine' | 'shared' | 'all',
): Promise<{ rows: ListRow[]; archivedAtByListId: Map<string, number> }> {
  const includeMine = scope === 'mine' || scope === 'all';
  const includeShared = scope === 'shared' || scope === 'all';
  const stmts: D1PreparedStatement[] = [];
  if (includeMine) {
    stmts.push(
      db.prepare('SELECT * FROM lists WHERE owner_id = ? ORDER BY created_at DESC').bind(userId),
    );
  }
  if (includeShared) {
    stmts.push(prepareListSharedWithMe(db, userId));
  }
  stmts.push(prepareGetArchivedListMap(db, userId));

  const batchResults = (await db.batch(stmts)) as Array<{ results?: unknown[] }>;
  let offset = 0;
  const rows: ListRow[] = includeMine ? flattenBatchSlice<ListRow>(batchResults, offset++, 1) : [];
  if (includeShared) {
    const ownedIds = new Set(rows.map((r) => r.id));
    for (const row of flattenBatchSlice<ListRow>(batchResults, offset++, 1)) {
      if (!ownedIds.has(row.id)) rows.push(row);
    }
  }
  const archivedAtByListId = buildArchivedListMap(
    flattenBatchSlice<ArchivedListRow>(batchResults, offset, 1),
  );
  return { rows, archivedAtByListId };
}

function applyArchivedFilter(
  rows: ListRow[],
  archivedAtByListId: Map<string, number>,
  archivedFilter: ArchivedFilter,
): ListRow[] {
  if (archivedFilter === 'exclude') {
    return rows.filter((r) => !archivedAtByListId.has(r.id));
  }
  if (archivedFilter === 'only') {
    return rows
      .filter((r) => archivedAtByListId.has(r.id))
      .sort((a, b) => (archivedAtByListId.get(b.id) ?? 0) - (archivedAtByListId.get(a.id) ?? 0));
  }
  return rows;
}

export async function loader({ request, context }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);
  const scope = parseListScope(url.searchParams.get('scope'));
  const archivedFilter = parseArchivedFilter(url.searchParams.get('archived'));

  const { rows: rawRows, archivedAtByListId } = await loadScopedListsWithArchives(
    db,
    user.userId,
    scope,
  );
  const rows = applyArchivedFilter(rawRows, archivedAtByListId, archivedFilter);
  const lists = await serializeListRows(db, rows, user.userId, archivedAtByListId);
  return Response.json({ success: true, lists, scope, archived: archivedFilter });
}

async function insertListAndGetDisplayName(
  db: D1Database,
  params: {
    id: string;
    name: string;
    userId: string;
    createdAt: number;
    category: string | null;
    isWishlist: boolean;
    hideClaimsFromOwner: boolean;
  },
): Promise<string> {
  const [, settingsRes] = (await db.batch([
    db
      .prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode, category, is_wishlist, hide_claims_from_owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        params.id,
        params.name,
        params.userId,
        params.createdAt,
        'private',
        params.category,
        params.isWishlist ? 1 : 0,
        params.hideClaimsFromOwner ? 1 : 0,
      ),
    db.prepare('SELECT display_name FROM user_settings WHERE user_id = ?').bind(params.userId),
  ])) as unknown as [unknown, { results?: Array<{ display_name?: string | null }> }];
  return resolveDisplayName(settingsRes.results?.[0]?.display_name);
}

export async function action({ request, context }: ApiRouteArgs) {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const bodyResult = await parseJsonBody(request, CreateListSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const parsed = bodyResult.data;

  const id = crypto.randomUUID();
  const createdAt = Date.now();
  const category = normalizeOptionalCategory(parsed.category);
  const isWishlist = Boolean(parsed.isWishlist);
  const hideClaimsFromOwner =
    parsed.hideClaimsFromOwner === undefined ? true : Boolean(parsed.hideClaimsFromOwner);
  const limitError = listNameError(parsed.name) || categoryError(category);
  if (limitError) {
    return Response.json({ error: limitError }, { status: 400 });
  }

  try {
    const displayName = await insertListAndGetDisplayName(db, {
      id,
      name: parsed.name,
      userId: user.userId,
      createdAt,
      category,
      isWishlist,
      hideClaimsFromOwner,
    });

    const newList = {
      id,
      name: parsed.name,
      ownerId: user.userId,
      createdAt,
      expirationTtl: null,
      shareMode: 'private',
      category,
      isOwner: true,
      canEdit: true,
      owner: ownerPayload(displayName),
      openTaskCount: 0,
      totalTaskCount: 0,
      allTasksCompleted: false,
      archivedAt: null,
      isArchived: false,
      revision: 0,
      isWishlist,
      hideClaimsFromOwner,
    };

    broadcastUserEvent(getCloudflareContext(context).ctx, env, user.userId, {
      type: 'lists_changed',
      listId: id,
      reason: 'list_created',
      actorClientId: getRequestClientId(request),
    });

    return Response.json({ success: true, list: newList }, { status: 201 });
  } catch (err: unknown) {
    return internalServerError('lists', 'Failed to create list', err);
  }
}

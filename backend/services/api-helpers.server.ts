import {
  buildDisplayNamesMap,
  isDisplayNameRow,
  ownerPayload,
  prepareDisplayNamesForUsers,
  type DisplayNameRow,
} from './user-profile.server';
import {
  buildArchivedListMap,
  isArchivedListRow,
  isListArchivedForUser,
  prepareGetArchivedListMapForLists,
} from './list-archives.server';
import { executeD1Reads, flattenBatchSlice, isRecordRow, type D1RowGuard } from './d1-batch.server';
import {
  CompletionAttributionError,
  InvalidSubtaskParentError,
  OpenSubtasksError,
  TodoNotFoundError,
  VersionConflictError,
} from './to-do-manager';

export function mapTodoConcurrencyError(err: unknown): Response | null {
  if (err instanceof VersionConflictError) {
    return Response.json(
      {
        error: err.message,
        code: err.code,
        todo: err.currentTodo,
        conflictingFields: err.conflictingFields,
      },
      { status: 409 },
    );
  }
  if (err instanceof TodoNotFoundError) {
    return Response.json({ error: err.message, code: 'not_found' }, { status: 404 });
  }
  if (err instanceof CompletionAttributionError) {
    return Response.json({ error: err.message }, { status: 403 });
  }
  if (err instanceof OpenSubtasksError) {
    return Response.json(
      {
        error: err.message,
        code: err.code,
        openSubtaskCount: err.openSubtaskCount,
        pendingDeleteCount: err.pendingDeleteCount,
      },
      { status: 409 },
    );
  }
  if (err instanceof InvalidSubtaskParentError) {
    return Response.json({ error: err.message, code: err.reason }, { status: err.statusCode });
  }
  return null;
}

export type ListAccessDenial = 'not_found' | 'private';

export type ListScope = 'mine' | 'shared' | 'all';

export interface ListRow {
  id: string;
  name: string;
  owner_id: string;
  created_at: number;
  expiration_ttl: number | null;
  share_mode: string | null;
  category: string | null;
  revision?: number | null;
  notifications_muted?: number | boolean | null;
  is_wishlist?: number | boolean | null;
  hide_claims_from_owner?: number | boolean | null;
}

export function isListRow(row: unknown): row is ListRow {
  return (
    isRecordRow(row) &&
    typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    typeof row.owner_id === 'string' &&
    typeof row.created_at === 'number'
  );
}

export function isTodoListIdRow(row: unknown): row is { list_id: string } {
  return isRecordRow(row) && typeof row.list_id === 'string';
}

function isListTaskSummaryRow(row: unknown): row is ListTaskSummaryRow {
  return (
    isRecordRow(row) &&
    typeof row.list_id === 'string' &&
    typeof row.total_count === 'number' &&
    typeof row.open_total_count === 'number' &&
    typeof row.open_top_level_count === 'number'
  );
}

export function parseListScope(raw: string | null): ListScope {
  if (raw === 'shared' || raw === 'all') return raw;
  return 'mine';
}

export function computeListAccess(listRow: ListRow | null | undefined, userId: string) {
  if (!listRow) {
    return {
      list: null,
      hasAccess: false,
      canEdit: false,
      isOwner: false,
      denial: 'not_found' as ListAccessDenial,
    };
  }

  const isOwner = listRow.owner_id === userId;
  const shareMode = listRow.share_mode || 'private';
  const canRead = isOwner || shareMode === 'public_read' || shareMode === 'public_edit';
  const canEdit = isOwner || shareMode === 'public_edit';

  return {
    list: listRow,
    hasAccess: canRead,
    canEdit,
    isOwner,
    denial: canRead ? null : ('private' as ListAccessDenial),
  };
}

export function prepareListAccess(db: D1Database, listId: string): D1PreparedStatement {
  return db.prepare('SELECT * FROM lists WHERE id = ?').bind(listId);
}

export async function getListAccess(db: D1Database, listId: string, userId: string) {
  const listRow = await prepareListAccess(db, listId).first<ListRow>();
  return computeListAccess(listRow, userId);
}

const JOINED_LIST_COLUMNS = `
  l.id AS __list_id,
  l.name AS __list_name,
  l.owner_id AS __list_owner_id,
  l.created_at AS __list_created_at,
  l.expiration_ttl AS __list_expiration_ttl,
  l.share_mode AS __list_share_mode,
  l.category AS __list_category,
  l.revision AS __list_revision,
  l.is_wishlist AS __list_is_wishlist,
  l.hide_claims_from_owner AS __list_hide_claims_from_owner
`;

const JOINED_LIST_KEYS = {
  id: '__list_id',
  name: '__list_name',
  ownerId: '__list_owner_id',
  createdAt: '__list_created_at',
  expirationTtl: '__list_expiration_ttl',
  shareMode: '__list_share_mode',
  category: '__list_category',
  revision: '__list_revision',
  isWishlist: '__list_is_wishlist',
  hideClaimsFromOwner: '__list_hide_claims_from_owner',
} as const;

type JoinedListColumns = {
  [JOINED_LIST_KEYS.id]: string | null;
  [JOINED_LIST_KEYS.name]: string | null;
  [JOINED_LIST_KEYS.ownerId]: string | null;
  [JOINED_LIST_KEYS.createdAt]: number | null;
  [JOINED_LIST_KEYS.expirationTtl]: number | null;
  [JOINED_LIST_KEYS.shareMode]: string | null;
  [JOINED_LIST_KEYS.category]: string | null;
  [JOINED_LIST_KEYS.revision]: number | null;
  [JOINED_LIST_KEYS.isWishlist]: number | boolean | null;
  [JOINED_LIST_KEYS.hideClaimsFromOwner]: number | boolean | null;
};

function extractJoinedListRow(row: JoinedListColumns): ListRow | null {
  const id = row[JOINED_LIST_KEYS.id];
  if (!id) return null;
  const expirationTtl = row[JOINED_LIST_KEYS.expirationTtl];
  return {
    id,
    name: row[JOINED_LIST_KEYS.name] ?? '',
    owner_id: row[JOINED_LIST_KEYS.ownerId] ?? '',
    created_at: row[JOINED_LIST_KEYS.createdAt] ?? 0,
    expiration_ttl: expirationTtl != null ? expirationTtl : null,
    share_mode: row[JOINED_LIST_KEYS.shareMode],
    category: row[JOINED_LIST_KEYS.category],
    revision: row[JOINED_LIST_KEYS.revision],
    is_wishlist: row[JOINED_LIST_KEYS.isWishlist],
    hide_claims_from_owner: row[JOINED_LIST_KEYS.hideClaimsFromOwner],
  };
}

const JOINED_LIST_COLUMN_KEYS: readonly string[] = Object.values(JOINED_LIST_KEYS);

function stripJoinedListColumns<TRow extends object>(row: TRow): TRow {
  const copy = { ...row };
  for (const key of JOINED_LIST_COLUMN_KEYS) {
    if (key in copy) {
      Reflect.deleteProperty(copy, key);
    }
  }
  return copy;
}

export interface TodoReminderOwnerRow {
  list_id: string;
  reminder_user_id?: string | null;
}

export function isTodoReminderOwnerRow(row: unknown): row is TodoReminderOwnerRow {
  if (!isRecordRow(row) || typeof row.list_id !== 'string') return false;
  const owner = row.reminder_user_id;
  return owner === undefined || owner === null || typeof owner === 'string';
}

/**
 * Fetches a todo row alongside its parent list row and computes list access in
 * a single D1 LEFT JOIN round trip.
 */
export async function getTodoWithListAccess<TRow extends object>(
  db: D1Database,
  todoId: string,
  userId: string,
  selectTodoColumns: string,
  isRow?: D1RowGuard<TRow>,
): Promise<{
  todo: TRow | null;
  access: ReturnType<typeof computeListAccess>;
}> {
  const row = await db
    .prepare(
      `SELECT ${selectTodoColumns}, ${JOINED_LIST_COLUMNS}
       FROM todos t
       LEFT JOIN lists l ON l.id = t.list_id
       WHERE t.id = ?`,
    )
    .bind(todoId)
    .first<TRow & JoinedListColumns>();

  if (!row) {
    return { todo: null, access: computeListAccess(null, userId) };
  }
  const listRow = extractJoinedListRow(row);
  const stripped = stripJoinedListColumns(row);
  return {
    todo: isRow ? (isRow(stripped) ? stripped : null) : stripped,
    access: computeListAccess(listRow, userId),
  };
}

export type ListAccessResult = ReturnType<typeof computeListAccess>;

export interface ListTaskSummary {
  openTopLevelCount: number;
  totalCount: number;
  openTotalCount: number;
}

export type SerializeListOptions = {
  viewerUserId: string;
  /** Pre-resolved owner display names keyed by owner_id */
  ownerNames?: Map<string, string>;
  /** Pre-resolved open task counts keyed by list_id */
  openTaskCounts?: Map<string, number>;
  /** Pre-resolved task completion summaries keyed by list_id */
  taskSummaries?: Map<string, ListTaskSummary>;
  /** Pre-resolved archive timestamps for viewerUserId keyed by list_id */
  archivedAtByListId?: Map<string, number>;
  /** Override canEdit (defaults from share mode + ownership) */
  canEdit?: boolean;
};

type ListTaskSummaryRow = {
  list_id: string;
  total_count: number;
  open_total_count: number;
  open_top_level_count: number;
};

function prepareTaskCompletionSummaryForLists(
  db: D1Database,
  listIds: readonly string[],
): { uniqueIds: string[]; statements: D1PreparedStatement[] } {
  const uniqueIds = Array.from(new Set(listIds)).filter(Boolean);
  const statements: D1PreparedStatement[] = [];
  const chunkSize = 50;
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    statements.push(
      db
        .prepare(
          `SELECT list_id,
                  COUNT(*) AS total_count,
                  SUM(CASE WHEN completed = 0 THEN 1 ELSE 0 END) AS open_total_count,
                  SUM(CASE WHEN parent_id IS NULL AND completed = 0 THEN 1 ELSE 0 END) AS open_top_level_count
           FROM todos
           WHERE list_id IN (${placeholders})
           GROUP BY list_id`,
        )
        .bind(...chunk),
    );
  }
  return { uniqueIds, statements };
}

function buildTaskCompletionSummaryMap(
  uniqueIds: readonly string[],
  rows: readonly ListTaskSummaryRow[],
): Map<string, ListTaskSummary> {
  const summaries = new Map<string, ListTaskSummary>();
  for (const id of uniqueIds) {
    summaries.set(id, {
      openTopLevelCount: 0,
      totalCount: 0,
      openTotalCount: 0,
    });
  }
  for (const r of rows) {
    summaries.set(r.list_id, {
      totalCount: r.total_count || 0,
      openTotalCount: r.open_total_count || 0,
      openTopLevelCount: r.open_top_level_count || 0,
    });
  }
  return summaries;
}

/**
 * Batched query for total, open total (tasks + subtasks), and open top-level
 * task counts across a set of lists.
 */
export async function getTaskCompletionSummaryForLists(
  db: D1Database,
  listIds: string[],
): Promise<Map<string, ListTaskSummary>> {
  const { uniqueIds, statements } = prepareTaskCompletionSummaryForLists(db, listIds);
  const rows = await executeD1Reads<ListTaskSummaryRow>(db, statements);
  return buildTaskCompletionSummaryMap(uniqueIds, rows);
}

/**
 * Batched query for open top-level task counts across a set of lists.
 */
export async function getOpenTaskCountsForLists(
  db: D1Database,
  listIds: string[],
): Promise<Map<string, number>> {
  const summaries = await getTaskCompletionSummaryForLists(db, listIds);
  const counts = new Map<string, number>();
  for (const [id, summary] of summaries.entries()) {
    counts.set(id, summary.openTopLevelCount);
  }
  return counts;
}

async function resolveOwnerDisplayName(
  db: D1Database,
  ownerId: string,
  ownerNames?: Map<string, string>,
): Promise<string | undefined> {
  if (ownerNames?.has(ownerId)) return ownerNames.get(ownerId);
  const { unique, statements } = prepareDisplayNamesForUsers(db, [ownerId]);
  const rows = await executeD1Reads<DisplayNameRow>(db, statements);
  return buildDisplayNamesMap(unique, rows).get(ownerId);
}

async function queryListTaskCountsFallback(
  db: D1Database,
  listId: string,
): Promise<{ openTaskCount: number; totalTaskCount: number; openTotalCount: number }> {
  try {
    const rowSummary = await db
      .prepare(
        `SELECT COUNT(*) AS total_count,
                SUM(CASE WHEN completed = 0 THEN 1 ELSE 0 END) AS open_total_count,
                SUM(CASE WHEN parent_id IS NULL AND completed = 0 THEN 1 ELSE 0 END) AS open_top_level_count
         FROM todos
         WHERE list_id = ?`,
      )
      .bind(listId)
      .first<{
        total_count: number;
        open_total_count: number | null;
        open_top_level_count: number | null;
      }>();
    return {
      totalTaskCount: Number(rowSummary?.total_count) || 0,
      openTotalCount: Number(rowSummary?.open_total_count) || 0,
      openTaskCount: Number(rowSummary?.open_top_level_count) || 0,
    };
  } catch {
    return { totalTaskCount: 0, openTotalCount: 0, openTaskCount: 0 };
  }
}

async function resolveListTaskCounts(
  db: D1Database,
  listId: string,
  options: SerializeListOptions,
): Promise<{ openTaskCount: number; totalTaskCount: number; openTotalCount: number }> {
  if (options.taskSummaries) {
    const summary = options.taskSummaries.get(listId);
    return {
      openTaskCount: summary?.openTopLevelCount ?? 0,
      totalTaskCount: summary?.totalCount ?? 0,
      openTotalCount: summary?.openTotalCount ?? 0,
    };
  }
  if (options.openTaskCounts) {
    const count = options.openTaskCounts.get(listId) ?? 0;
    return { openTaskCount: count, totalTaskCount: count, openTotalCount: count };
  }
  return queryListTaskCountsFallback(db, listId);
}

async function resolveArchivedAt(
  db: D1Database,
  listId: string,
  options: SerializeListOptions,
): Promise<number | null> {
  if (options.archivedAtByListId) return options.archivedAtByListId.get(listId) ?? null;
  if (!options.viewerUserId) return null;
  try {
    return await isListArchivedForUser(db, options.viewerUserId, listId);
  } catch {
    return null;
  }
}

function resolveHideClaimsFlag(raw: number | boolean | null | undefined): boolean {
  return raw === undefined || raw === null ? true : Boolean(raw);
}

function formatNotificationsMutedField(
  isOwner: boolean,
  raw: number | boolean | null | undefined,
): { notificationsMuted?: boolean } {
  return !isOwner && raw != null ? { notificationsMuted: Boolean(raw) } : {};
}

/** Map a D1 lists row to the public API list shape (includes additive `owner` and archive state). */
export async function serializeListRow(
  db: D1Database,
  row: ListRow,
  options: SerializeListOptions,
): Promise<Record<string, unknown>> {
  const viewerUserId = options.viewerUserId;
  const isOwner = row.owner_id === viewerUserId;
  const shareMode = row.share_mode || 'private';
  const canEdit =
    options.canEdit !== undefined ? options.canEdit : isOwner || shareMode === 'public_edit';

  const [displayName, counts, archivedAt] = await Promise.all([
    resolveOwnerDisplayName(db, row.owner_id, options.ownerNames),
    resolveListTaskCounts(db, row.id, options),
    resolveArchivedAt(db, row.id, options),
  ]);

  return {
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    createdAt: row.created_at,
    expirationTtl: row.expiration_ttl != null ? row.expiration_ttl : null,
    shareMode,
    category: row.category ?? null,
    isOwner,
    canEdit,
    owner: ownerPayload(displayName),
    ...counts,
    allTasksCompleted: counts.totalTaskCount > 0 && counts.openTotalCount === 0,
    archivedAt,
    isArchived: archivedAt !== null,
    revision: row.revision ?? 0,
    isWishlist: Boolean(row.is_wishlist),
    hideClaimsFromOwner: resolveHideClaimsFlag(row.hide_claims_from_owner),
    ...formatNotificationsMutedField(isOwner, row.notifications_muted),
  };
}

export async function serializeListRows(
  db: D1Database,
  rows: ListRow[],
  viewerUserId: string,
  archivedAtByListId?: Map<string, number>,
): Promise<Record<string, unknown>[]> {
  if (rows.length === 0) return [];
  const ownerIds = rows.map((r) => r.owner_id);
  const listIds = rows.map((r) => r.id);

  const ownerPrep = prepareDisplayNamesForUsers(db, ownerIds);
  const summaryPrep = prepareTaskCompletionSummaryForLists(db, listIds);
  const archivedStmts =
    archivedAtByListId === undefined && viewerUserId
      ? prepareGetArchivedListMapForLists(db, { userId: viewerUserId, listIds })
      : [];

  const allStmts = [...ownerPrep.statements, ...summaryPrep.statements, ...archivedStmts];
  const resultSets =
    allStmts.length === 0 ? [] : ((await db.batch(allStmts)) as Array<{ results?: unknown[] }>);

  const ownerRows = flattenBatchSlice(resultSets, 0, ownerPrep.statements.length, isDisplayNameRow);
  const summaryStart = ownerPrep.statements.length;
  const summaryRows = flattenBatchSlice(
    resultSets,
    summaryStart,
    summaryPrep.statements.length,
    isListTaskSummaryRow,
  );
  const archivedStart = summaryStart + summaryPrep.statements.length;
  const archivedMap =
    archivedAtByListId !== undefined
      ? archivedAtByListId
      : buildArchivedListMap(
          flattenBatchSlice(resultSets, archivedStart, archivedStmts.length, isArchivedListRow),
        );

  const ownerNames = buildDisplayNamesMap(ownerPrep.unique, ownerRows);
  const taskSummaries = buildTaskCompletionSummaryMap(summaryPrep.uniqueIds, summaryRows);
  return Promise.all(
    rows.map((row) =>
      serializeListRow(db, row, {
        viewerUserId,
        ownerNames,
        taskSummaries,
        archivedAtByListId: archivedMap,
      }),
    ),
  );
}

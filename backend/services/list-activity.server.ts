import {
  describeListActivityAction,
  type ListActivityAction,
  type ListActivityActorType,
  type ListActivityEntry,
} from '@synx/shared';
import { sanitizeMcpClientId, sanitizeMcpClientName } from './auth.server';
import { isGuestId } from './guest-access.server';
import { resolveDisplayName } from './user-profile.server';
import { batchPair, isRecordRow } from './d1-batch.server';

export const LIST_ACTIVITY_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
export const LIST_ACTIVITY_DEFAULT_LIMIT = 50;
export const LIST_ACTIVITY_MAX_LIMIT = 100;

const SUMMARY_MAX = 240;
const USER_AGENT_MAX = 200;
const ACTOR_CLIENT_ID_MAX = 128;

export type ListActivityEntryWithClient = ListActivityEntry & {
  actorClientId: string | null;
};

export type LogListActivityInput = {
  listId: string;
  taskId?: string | null;
  action: ListActivityAction;
  actorId: string;
  isOwner: boolean;
  /** When known, skip a share_mode lookup. */
  shareMode?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  /** Verified OAuth client identifier (e.g. `mcp:<clientId>`). Never sourced from request headers. */
  actorClientId?: string | null;
  /** Verified MCP client display name (e.g. `Cursor`, `Claude Code`) from signed JWT claims. */
  mcpClientName?: string | null;
  summary?: string | null;
  request?: Request | null;
};

export function clientMetaFromRequest(request: Request | null | undefined): {
  clientIp: string | null;
  userAgent: string | null;
} {
  if (!request) return { clientIp: null, userAgent: null };
  const ip = request.headers.get('CF-Connecting-IP');
  const ua = request.headers.get('User-Agent') || '';
  return {
    clientIp: ip && ip.trim() ? ip.trim() : null,
    userAgent: ua ? ua.slice(0, USER_AGENT_MAX) : null,
  };
}

export function resolveActorType(actorId: string, isOwner: boolean): ListActivityActorType {
  if (isOwner) return 'owner';
  if (isGuestId(actorId)) return 'guest';
  return 'collaborator';
}

export function trimActivitySummary(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return null;
  return trimmed.length > SUMMARY_MAX ? `${trimmed.slice(0, SUMMARY_MAX - 1)}…` : trimmed;
}

function sanitizeActorClientId(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, '_')
    .slice(0, ACTOR_CLIENT_ID_MAX);
  return cleaned.length > 0 ? cleaned : null;
}

function resolveMcpAttributionSuffix(
  actorClientId: string | null | undefined,
  mcpClientName: string | null | undefined,
): string {
  const safeClientName = sanitizeMcpClientName(mcpClientName);
  if (safeClientName) {
    return `(via MCP: ${safeClientName})`;
  }
  const safeActorClientId = sanitizeActorClientId(actorClientId);
  if (safeActorClientId?.startsWith('mcp:')) {
    const idLabel = sanitizeMcpClientId(safeActorClientId.slice(4));
    return idLabel ? `(via MCP: ${idLabel})` : '(via MCP)';
  }
  return safeActorClientId === 'mcp' ? '(via MCP)' : '';
}

/**
 * Appends verified MCP client attribution (e.g. `(via MCP: Cursor)`) to an
 * activity summary while keeping the final string bounded and never truncating
 * the attribution suffix.
 */
export function formatActivitySummaryWithAttribution(
  rawSummary: string | null | undefined,
  actorClientId: string | null | undefined,
  mcpClientName: string | null | undefined,
): string | null {
  const suffix = resolveMcpAttributionSuffix(actorClientId, mcpClientName);
  if (!suffix) {
    return trimActivitySummary(rawSummary);
  }

  const base = rawSummary == null ? '' : rawSummary.trim().replace(/\s+/g, ' ');
  const boundedSuffix = suffix.length > SUMMARY_MAX ? suffix.slice(0, SUMMARY_MAX) : suffix;
  if (!base) {
    return boundedSuffix;
  }

  const maxBase = SUMMARY_MAX - (suffix.length + 1);
  if (maxBase <= 0) {
    return boundedSuffix;
  }
  const boundedBase = base.length > maxBase ? `${base.slice(0, Math.max(0, maxBase - 1))}…` : base;
  return `${boundedBase} ${suffix}`;
}

export function guestActorShortId(actorId: string): string {
  // guest_<uuid> → first 8 of the uuid
  const rest = actorId.startsWith('guest_') ? actorId.slice('guest_'.length) : actorId;
  return rest.slice(0, 8);
}

function resolveActivityRequestMeta(
  shareMode: string | null | undefined,
  input: LogListActivityInput,
): { clientIp: string | null; userAgent: string | null } {
  if (!shareMode || shareMode === 'private') {
    return { clientIp: null, userAgent: null };
  }
  if (input.request) {
    return clientMetaFromRequest(input.request);
  }
  return { clientIp: input.clientIp ?? null, userAgent: input.userAgent ?? null };
}

async function resolveLogListPolicy(
  db: D1Database,
  input: LogListActivityInput,
): Promise<{ shareMode: string; skipSurpriseClaim: boolean } | null> {
  const isClaimEvent = input.action === 'gift_claimed' || input.action === 'gift_unclaimed';
  if (input.shareMode != null && !isClaimEvent) {
    return { shareMode: input.shareMode, skipSurpriseClaim: false };
  }

  const row = await db
    .prepare('SELECT share_mode, is_wishlist, hide_claims_from_owner FROM lists WHERE id = ?')
    .bind(input.listId)
    .first<{
      share_mode: string | null;
      is_wishlist?: number | boolean | null;
      hide_claims_from_owner?: number | boolean | null;
    }>();
  if (!row) return null;

  const isWishlist = Boolean(row.is_wishlist ?? 0);
  const hideClaimsFromOwner = Boolean(row.hide_claims_from_owner ?? 1);
  return {
    shareMode: input.shareMode ?? (row.share_mode || 'private'),
    skipSurpriseClaim: isClaimEvent && isWishlist && hideClaimsFromOwner,
  };
}

/**
 * Best-effort activity log for all signed-in lists. Private lists omit client IP
 * and user-agent metadata. Never throws; never blocks the caller's success path
 * (callers may still await it after the mutation).
 */
export async function logListActivity(db: D1Database, input: LogListActivityInput): Promise<void> {
  try {
    const policy = await resolveLogListPolicy(db, input);
    if (!policy || policy.skipSurpriseClaim) {
      // Missing list, or Surprise Mode (#489) claim/unclaim event hidden from owner.
      return;
    }

    const meta = resolveActivityRequestMeta(policy.shareMode, input);
    const safeActorClientId = sanitizeActorClientId(input.actorClientId);
    const formattedSummary = formatActivitySummaryWithAttribution(
      input.summary,
      safeActorClientId,
      input.mcpClientName,
    );

    await db
      .prepare(
        `INSERT INTO list_activity
           (id, list_id, task_id, action, actor_type, actor_id, actor_client_id, client_ip, user_agent, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        input.listId,
        input.taskId || null,
        input.action,
        resolveActorType(input.actorId, input.isOwner),
        input.actorId,
        safeActorClientId,
        meta.clientIp,
        meta.userAgent,
        formattedSummary,
        Date.now(),
      )
      .run();
  } catch (e) {
    console.error('[list-activity] Failed to write activity log:', e);
  }
}

/** Delete activity rows older than 90 days. Returns how many rows were removed. */
export async function pruneOldListActivity(
  db: D1Database,
  now: number = Date.now(),
): Promise<number> {
  const cutoff = now - LIST_ACTIVITY_RETENTION_MS;
  const result = await db
    .prepare('DELETE FROM list_activity WHERE created_at < ?')
    .bind(cutoff)
    .run();
  return result.meta?.changes ?? 0;
}

async function fetchOwnerActivityBatch(
  db: D1Database,
  query: { listId: string; ownerId: string; limit: number; before: number | null },
): Promise<{
  list: { id: string; name: string; owner_id: string; share_mode?: string | null } | null;
  rows: ActivityRow[];
}> {
  const listStmt = db
    .prepare('SELECT id, name, owner_id, share_mode FROM lists WHERE id = ?')
    .bind(query.listId);
  // Gate activity rows on ownership in SQL so non-owners never scan list_activity.
  const activityStmt =
    query.before != null
      ? db
          .prepare(
            `SELECT id, list_id, task_id, action, actor_type, actor_id, actor_client_id, client_ip, user_agent, summary, created_at
             FROM list_activity
             WHERE list_id = ? AND created_at < ?
               AND EXISTS (SELECT 1 FROM lists WHERE id = ? AND owner_id = ?)
             ORDER BY created_at DESC
             LIMIT ?`,
          )
          .bind(query.listId, query.before, query.listId, query.ownerId, query.limit)
      : db
          .prepare(
            `SELECT id, list_id, task_id, action, actor_type, actor_id, actor_client_id, client_ip, user_agent, summary, created_at
             FROM list_activity
             WHERE list_id = ?
               AND EXISTS (SELECT 1 FROM lists WHERE id = ? AND owner_id = ?)
             ORDER BY created_at DESC
             LIMIT ?`,
          )
          .bind(query.listId, query.listId, query.ownerId, query.limit);

  const [listRows, rows] = await batchPair(
    db,
    listStmt,
    activityStmt,
    isActivityListRow,
    isActivityRow,
  );
  return { list: listRows[0] ?? null, rows };
}

export async function listActivityForOwner(
  db: D1Database,
  listId: string,
  ownerId: string,
  options: { limit?: number; before?: number | null } = {},
): Promise<
  | { kind: 'ok'; entries: ListActivityEntryWithClient[]; listName: string }
  | { kind: 'forbidden'; error: string }
  | { kind: 'not_found'; error: string }
> {
  const limit = Math.min(
    Math.max(1, options.limit ?? LIST_ACTIVITY_DEFAULT_LIMIT),
    LIST_ACTIVITY_MAX_LIMIT,
  );
  const before = options.before != null && Number.isFinite(options.before) ? options.before : null;

  const { list, rows } = await fetchOwnerActivityBatch(db, { listId, ownerId, limit, before });
  if (!list) {
    return { kind: 'not_found', error: 'List not found' };
  }
  if (list.owner_id !== ownerId) {
    return { kind: 'forbidden', error: 'Only the list owner can view activity' };
  }
  const signedInIds = [
    ...new Set(rows.filter((r) => r.actor_type !== 'guest').map((r) => r.actor_id)),
  ];
  const labels = await resolveActorLabels(db, signedInIds);

  const entries: ListActivityEntryWithClient[] = rows.map((r) => ({
    id: r.id,
    listId: r.list_id,
    taskId: r.task_id,
    action: toListActivityAction(r.action),
    actorType: toListActivityActorType(r.actor_type),
    actorId: r.actor_id,
    actorClientId: r.actor_client_id ?? null,
    actorLabel:
      r.actor_type === 'guest'
        ? `Guest · ${guestActorShortId(r.actor_id)}`
        : labels.get(r.actor_id) || 'sYnX user',
    clientIp: r.client_ip,
    userAgent: r.user_agent,
    summary: r.summary,
    createdAt: r.created_at,
  }));

  return { kind: 'ok', entries, listName: list.name };
}

export function isActivityListRow(
  row: unknown,
): row is { id: string; name: string; owner_id: string; share_mode?: string | null } {
  if (!isRecordRow(row)) return false;
  const hasStrings =
    typeof row.id === 'string' && typeof row.name === 'string' && typeof row.owner_id === 'string';
  const shareMode = row.share_mode;
  return (
    hasStrings && (shareMode === undefined || shareMode === null || typeof shareMode === 'string')
  );
}

function isActivityRow(row: unknown): row is ActivityRow {
  return (
    isRecordRow(row) &&
    typeof row.id === 'string' &&
    typeof row.list_id === 'string' &&
    typeof row.action === 'string' &&
    typeof row.actor_type === 'string' &&
    typeof row.actor_id === 'string' &&
    typeof row.created_at === 'number'
  );
}

const LIST_ACTIVITY_ACTIONS: ReadonlyMap<string, ListActivityAction> = new Map<
  string,
  ListActivityAction
>([
  ['task_created', 'task_created'],
  ['task_edited', 'task_edited'],
  ['task_completed', 'task_completed'],
  ['task_uncompleted', 'task_uncompleted'],
  ['task_deleted', 'task_deleted'],
  ['clear_completed', 'clear_completed'],
  ['list_renamed', 'list_renamed'],
  ['list_settings_changed', 'list_settings_changed'],
  ['list_archived', 'list_archived'],
  ['list_unarchived', 'list_unarchived'],
  ['list_deleted', 'list_deleted'],
  ['delete_requested', 'delete_requested'],
  ['delete_approved', 'delete_approved'],
  ['delete_declined', 'delete_declined'],
  ['gift_claimed', 'gift_claimed'],
  ['gift_unclaimed', 'gift_unclaimed'],
]);

function toListActivityAction(raw: string): ListActivityAction {
  return LIST_ACTIVITY_ACTIONS.get(raw) ?? 'task_edited';
}

function toListActivityActorType(raw: string): ListActivityActorType {
  if (raw === 'owner' || raw === 'guest') return raw;
  return 'collaborator';
}

type ActivityRow = {
  id: string;
  list_id: string;
  task_id: string | null;
  action: string;
  actor_type: string;
  actor_id: string;
  actor_client_id: string | null;
  client_ip: string | null;
  user_agent: string | null;
  summary: string | null;
  created_at: number;
};

/** Prefer display name; fall back to email for signed-in actors. */
async function resolveActorLabels(db: D1Database, userIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (userIds.length === 0) return map;
  const placeholders = userIds.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT user_id, display_name, email FROM user_settings WHERE user_id IN (${placeholders})`,
    )
    .bind(...userIds)
    .all<{ user_id: string; display_name: string | null; email: string | null }>();

  for (const row of results || []) {
    const name = typeof row.display_name === 'string' ? row.display_name.trim() : '';
    const email = typeof row.email === 'string' ? row.email.trim() : '';
    map.set(row.user_id, name || email || resolveDisplayName(null));
  }
  for (const id of userIds) {
    if (!map.has(id)) map.set(id, resolveDisplayName(null));
  }
  return map;
}

/** Convenience summary for delete-request activity rows. */
export function deleteRequestActivitySummary(
  targetType: 'task' | 'list' | 'clear_completed',
  targetLabel?: string | null,
): string {
  if (targetType === 'task') {
    return trimActivitySummary(targetLabel ? `Task: ${targetLabel}` : 'Task') || 'Task';
  }
  if (targetType === 'clear_completed') return 'Clear completed tasks';
  return 'Entire list';
}

export { describeListActivityAction };

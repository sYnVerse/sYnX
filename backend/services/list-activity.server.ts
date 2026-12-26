import {
  describeListActivityAction,
  type ListActivityAction,
  type ListActivityActorType,
  type ListActivityEntry,
} from "@synx/shared";
import { sanitizeMcpClientId, sanitizeMcpClientName } from "./auth.server";
import { isGuestId } from "./guest-access.server";
import { resolveDisplayName } from "./user-profile.server";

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
  const ip = request.headers.get("CF-Connecting-IP");
  const ua = request.headers.get("User-Agent") || "";
  return {
    clientIp: ip && ip.trim() ? ip.trim() : null,
    userAgent: ua ? ua.slice(0, USER_AGENT_MAX) : null,
  };
}

export function resolveActorType(actorId: string, isOwner: boolean): ListActivityActorType {
  if (isOwner) return "owner";
  if (isGuestId(actorId)) return "guest";
  return "collaborator";
}

export function trimActivitySummary(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = String(raw).trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  return trimmed.length > SUMMARY_MAX ? `${trimmed.slice(0, SUMMARY_MAX - 1)}…` : trimmed;
}

function sanitizeActorClientId(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, ACTOR_CLIENT_ID_MAX);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Appends verified MCP client attribution (e.g. `(via MCP: Cursor)`) to an
 * activity summary while keeping the final string bounded and never truncating
 * the attribution suffix.
 */
export function formatActivitySummaryWithAttribution(
  rawSummary: string | null | undefined,
  actorClientId: string | null | undefined,
  mcpClientName: string | null | undefined
): string | null {
  const safeClientName = sanitizeMcpClientName(mcpClientName);
  const safeActorClientId = sanitizeActorClientId(actorClientId);

  let suffix = "";
  if (safeClientName) {
    suffix = `(via MCP: ${safeClientName})`;
  } else if (safeActorClientId && safeActorClientId.startsWith("mcp:")) {
    const idLabel = sanitizeMcpClientId(safeActorClientId.slice(4));
    suffix = idLabel ? `(via MCP: ${idLabel})` : "(via MCP)";
  } else if (safeActorClientId === "mcp") {
    suffix = "(via MCP)";
  }

  if (!suffix) {
    return trimActivitySummary(rawSummary);
  }

  const base = rawSummary == null ? "" : String(rawSummary).trim().replace(/\s+/g, " ");
  if (!base) {
    return suffix.length > SUMMARY_MAX ? suffix.slice(0, SUMMARY_MAX) : suffix;
  }

  const separatorAndSuffix = ` ${suffix}`;
  const maxBase = SUMMARY_MAX - separatorAndSuffix.length;
  if (maxBase <= 0) {
    return suffix.length > SUMMARY_MAX ? suffix.slice(0, SUMMARY_MAX) : suffix;
  }
  const boundedBase =
    base.length > maxBase ? `${base.slice(0, Math.max(0, maxBase - 1))}…` : base;
  return `${boundedBase}${separatorAndSuffix}`;
}

export function guestActorShortId(actorId: string): string {
  // guest_<uuid> → first 8 of the uuid
  const rest = actorId.startsWith("guest_") ? actorId.slice("guest_".length) : actorId;
  return rest.slice(0, 8);
}

/**
 * Best-effort activity log for all signed-in lists. Private lists omit client IP
 * and user-agent metadata. Never throws; never blocks the caller's success path
 * (callers may still await it after the mutation).
 */
export async function logListActivity(
  db: D1Database,
  input: LogListActivityInput
): Promise<void> {
  try {
    let shareMode = input.shareMode;
    let isWishlist: number | boolean | null = null;
    let hideClaimsFromOwner: number | boolean | null = null;
    const isClaimEvent = input.action === "gift_claimed" || input.action === "gift_unclaimed";

    if (shareMode == null || isClaimEvent) {
      const row = await db
        .prepare("SELECT share_mode, is_wishlist, hide_claims_from_owner FROM lists WHERE id = ?")
        .bind(input.listId)
        .first<{
          share_mode: string | null;
          is_wishlist?: number | boolean | null;
          hide_claims_from_owner?: number | boolean | null;
        }>();
      if (!row) return;
      shareMode = shareMode ?? (row.share_mode || "private");
      isWishlist = row.is_wishlist ?? 0;
      hideClaimsFromOwner = row.hide_claims_from_owner ?? 1;
    }

    // Surprise Mode (#489): never record claim/unclaim events in the owner-visible activity log.
    if (isClaimEvent && Boolean(isWishlist) && Boolean(hideClaimsFromOwner)) {
      return;
    }

    const isPrivateList = !shareMode || shareMode === "private";

    const meta = isPrivateList
      ? { clientIp: null, userAgent: null }
      : input.request
        ? clientMetaFromRequest(input.request)
        : { clientIp: input.clientIp ?? null, userAgent: input.userAgent ?? null };

    const safeActorClientId = sanitizeActorClientId(input.actorClientId);
    const formattedSummary = formatActivitySummaryWithAttribution(
      input.summary,
      safeActorClientId,
      input.mcpClientName
    );

    await db
      .prepare(
        `INSERT INTO list_activity
           (id, list_id, task_id, action, actor_type, actor_id, actor_client_id, client_ip, user_agent, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        Date.now()
      )
      .run();
  } catch (e) {
    console.error("[list-activity] Failed to write activity log:", e);
  }
}

/** Delete activity rows older than 90 days. Returns how many rows were removed. */
export async function pruneOldListActivity(
  db: D1Database,
  now: number = Date.now()
): Promise<number> {
  const cutoff = now - LIST_ACTIVITY_RETENTION_MS;
  const result = await db
    .prepare("DELETE FROM list_activity WHERE created_at < ?")
    .bind(cutoff)
    .run();
  return result.meta?.changes ?? 0;
}

export async function listActivityForOwner(
  db: D1Database,
  listId: string,
  ownerId: string,
  options: { limit?: number; before?: number | null } = {}
): Promise<
  | { kind: "ok"; entries: ListActivityEntryWithClient[]; listName: string }
  | { kind: "forbidden"; error: string }
  | { kind: "not_found"; error: string }
> {
  const list = await db
    .prepare("SELECT id, name, owner_id, share_mode FROM lists WHERE id = ?")
    .bind(listId)
    .first<{ id: string; name: string; owner_id: string; share_mode: string | null }>();

  if (!list) {
    return { kind: "not_found", error: "List not found" };
  }
  if (list.owner_id !== ownerId) {
    return { kind: "forbidden", error: "Only the list owner can view activity" };
  }

  const limit = Math.min(
    Math.max(1, options.limit ?? LIST_ACTIVITY_DEFAULT_LIMIT),
    LIST_ACTIVITY_MAX_LIMIT
  );
  const before = options.before != null && Number.isFinite(options.before) ? Number(options.before) : null;

  const { results } =
    before != null
      ? await db
          .prepare(
            `SELECT id, list_id, task_id, action, actor_type, actor_id, actor_client_id, client_ip, user_agent, summary, created_at
             FROM list_activity
             WHERE list_id = ? AND created_at < ?
             ORDER BY created_at DESC
             LIMIT ?`
          )
          .bind(listId, before, limit)
          .all<ActivityRow>()
      : await db
          .prepare(
            `SELECT id, list_id, task_id, action, actor_type, actor_id, actor_client_id, client_ip, user_agent, summary, created_at
             FROM list_activity
             WHERE list_id = ?
             ORDER BY created_at DESC
             LIMIT ?`
          )
          .bind(listId, limit)
          .all<ActivityRow>();

  const rows = results || [];
  const signedInIds = [
    ...new Set(
      rows
        .filter((r) => r.actor_type !== "guest")
        .map((r) => r.actor_id)
    ),
  ];
  const labels = await resolveActorLabels(db, signedInIds);

  const entries: ListActivityEntryWithClient[] = rows.map((r) => ({
    id: r.id,
    listId: r.list_id,
    taskId: r.task_id,
    action: r.action as ListActivityAction,
    actorType: r.actor_type as ListActivityActorType,
    actorId: r.actor_id,
    actorClientId: r.actor_client_id ?? null,
    actorLabel:
      r.actor_type === "guest"
        ? `Guest · ${guestActorShortId(r.actor_id)}`
        : labels.get(r.actor_id) || "sYnX user",
    clientIp: r.client_ip,
    userAgent: r.user_agent,
    summary: r.summary,
    createdAt: Number(r.created_at),
  }));

  return { kind: "ok", entries, listName: list.name };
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
async function resolveActorLabels(
  db: D1Database,
  userIds: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (userIds.length === 0) return map;
  const placeholders = userIds.map(() => "?").join(",");
  const { results } = await db
    .prepare(
      `SELECT user_id, display_name, email FROM user_settings WHERE user_id IN (${placeholders})`
    )
    .bind(...userIds)
    .all<{ user_id: string; display_name: string | null; email: string | null }>();

  for (const row of results || []) {
    const name = typeof row.display_name === "string" ? row.display_name.trim() : "";
    const email = typeof row.email === "string" ? row.email.trim() : "";
    map.set(row.user_id, name || email || resolveDisplayName(null));
  }
  for (const id of userIds) {
    if (!map.has(id)) map.set(id, resolveDisplayName(null));
  }
  return map;
}

/** Convenience summary for delete-request activity rows. */
export function deleteRequestActivitySummary(
  targetType: "task" | "list" | "clear_completed",
  targetLabel?: string | null
): string {
  if (targetType === "task") {
    return trimActivitySummary(targetLabel ? `Task: ${targetLabel}` : "Task") || "Task";
  }
  if (targetType === "clear_completed") return "Clear completed tasks";
  return "Entire list";
}

export { describeListActivityAction };

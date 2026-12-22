import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { CreateListSchema } from "@synx/shared";
import { parseListScope, serializeListRows, type ListRow } from "../../services/api-helpers.server";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";
import { getArchivedListMap } from "../../services/list-archives.server";
import { listSharedWithMe } from "../../services/shared-lists.server";
import { ownerPayload, resolveDisplayName } from "../../services/user-profile.server";
import { categoryError, listNameError, normalizeOptionalCategory } from "@synx/shared/write-limits";
import { broadcastUserEvent, getRequestClientId } from "../../services/list-sync-broadcast.server";

type ArchivedFilter = "exclude" | "only" | "all";

function parseArchivedFilter(raw: string | null): ArchivedFilter {
  if (raw === "true" || raw === "only") return "only";
  if (raw === "all") return "all";
  return "exclude";
}

export async function loader({  request, context  }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const scope = parseListScope(url.searchParams.get("scope"));
  const archivedFilter = parseArchivedFilter(url.searchParams.get("archived"));

  let rows: ListRow[] = [];

  if (scope === "mine" || scope === "all") {
    const { results } = await db
      .prepare(
        `SELECT * FROM lists
         WHERE owner_id = ?
         ORDER BY created_at DESC`
      )
      .bind(user.userId)
      .all<ListRow>();
    rows = rows.concat(results || []);
  }

  if (scope === "shared" || scope === "all") {
    const shared = await listSharedWithMe(db, user.userId);
    // Avoid duplicates if somehow an owned list appears in shared access
    const ownedIds = new Set(rows.map((r) => r.id));
    for (const row of shared) {
      if (!ownedIds.has(row.id)) rows.push(row);
    }
  }

  const archivedAtByListId = await getArchivedListMap(
    db,
    user.userId,
    rows.map((r) => r.id),
  );
  if (archivedFilter === "exclude") {
    rows = rows.filter((r) => !archivedAtByListId.has(r.id));
  } else if (archivedFilter === "only") {
    rows = rows
      .filter((r) => archivedAtByListId.has(r.id))
      .sort(
        (a, b) =>
          (archivedAtByListId.get(b.id) ?? 0) - (archivedAtByListId.get(a.id) ?? 0),
      );
  }

  const lists = await serializeListRows(db, rows, user.userId, archivedAtByListId);
  return Response.json({ success: true, lists, scope, archived: archivedFilter });
}

export async function action({  request, context  }: ApiRouteArgs) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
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
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode, category, is_wishlist, hide_claims_from_owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(
        id,
        parsed.name,
        user.userId,
        createdAt,
        "private",
        category,
        isWishlist ? 1 : 0,
        hideClaimsFromOwner ? 1 : 0
      )
      .run();

    const displayName = resolveDisplayName(
      (
        await db
          .prepare("SELECT display_name FROM user_settings WHERE user_id = ?")
          .bind(user.userId)
          .first<{ display_name?: string | null }>()
      )?.display_name
    );

    const newList = {
      id,
      name: parsed.name,
      ownerId: user.userId,
      createdAt,
      expirationTtl: null,
      shareMode: "private",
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
      type: "lists_changed",
      listId: id,
      reason: "list_created",
      actorClientId: getRequestClientId(request),
    });

    return Response.json({ success: true, list: newList }, { status: 201 });
  } catch (err: unknown) {
    return internalServerError("lists", "Failed to create list", err);
  }
}

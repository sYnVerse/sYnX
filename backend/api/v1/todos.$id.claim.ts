import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { serializeWishlistClaimerCookie } from "../../services/auth-cookies.server";
import { ClaimWishlistItemSchema } from "@synx/shared";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";
import { logListActivity } from "../../services/list-activity.server";
import {
  broadcastListUpdate,
  getRequestClientId,
  getRequestDeviceId,
} from "../../services/list-sync-broadcast.server";
import {
  getWishlistClaimerToken,
  isListWishlist,
  isSurpriseModeActive,
  normalizeClaimerName,
  sha256Hex,
  timingSafeEqualStrings,
} from "../../services/wishlist.server";

interface TodoClaimLookupRow {
  id: string;
  list_id: string;
  text: string;
  claimed_at: number | null;
  claimed_by_user_id: string | null;
  claimed_by_name: string | null;
  claimer_token_hash: string | null;
  owner_id: string;
  share_mode: string | null;
  is_wishlist: number | boolean | null;
  hide_claims_from_owner: number | boolean | null;
  revision: number | null;
}

function isPublicWishlist(row: TodoClaimLookupRow): boolean {
  return (
    isListWishlist(row) &&
    (row.share_mode === "public_read" || row.share_mode === "public_edit")
  );
}

/**
 * POST /api/v1/todos/:id/claim — claim a wishlist gift (guest or signed-in non-owner)
 * DELETE /api/v1/todos/:id/claim — undo a claim (matching signed-in user or guest cookie)
 */
export async function action({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  if (request.method !== "POST" && request.method !== "DELETE") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const todoId = params.id;
  if (!todoId) {
    return Response.json({ error: "Todo ID is required" }, { status: 400 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  let row: TodoClaimLookupRow | null;
  try {
    row = await db
      .prepare(
        `SELECT t.id, t.list_id, t.text, t.claimed_at, t.claimed_by_user_id,
                t.claimed_by_name, t.claimer_token_hash,
                l.owner_id, l.share_mode, l.is_wishlist, l.hide_claims_from_owner, l.revision
         FROM todos t
         JOIN lists l ON l.id = t.list_id
         WHERE t.id = ?`
      )
      .bind(todoId)
      .first<TodoClaimLookupRow>();
  } catch (err: unknown) {
    return internalServerError("todos.$id.claim", "Failed to load wishlist item", err);
  }

  if (!row) {
    return Response.json({ error: "Item not found" }, { status: 404 });
  }

  if (!isPublicWishlist(row)) {
    return Response.json(
      { error: "This item is not on a publicly shared wishlist" },
      { status: 403 }
    );
  }

  if (user && user.userId === row.owner_id) {
    return Response.json(
      { error: "List owners cannot claim items on their own wishlist" },
      { status: 403 }
    );
  }

  const surpriseMode = isSurpriseModeActive(row);
  const cfCtx = getCloudflareContext(context).ctx;
  const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);

  if (request.method === "POST") {
    let rawName: string | null | undefined;
    const contentLength = Number(request.headers.get("Content-Length") || "0");
    const contentType = request.headers.get("Content-Type") || "";
    if (contentLength > 0 || contentType.toLowerCase().includes("application/json")) {
      const bodyResult = await parseJsonBody(request, ClaimWishlistItemSchema, {
        allowEmpty: true,
      });
      if (!bodyResult.ok) {
        return bodyResult.response;
      }
      rawName = bodyResult.data.name;
    }

    let claimedByName = normalizeClaimerName(rawName);
    if (!claimedByName && user) {
      try {
        const settings = await db
          .prepare("SELECT display_name FROM user_settings WHERE user_id = ?")
          .bind(user.userId)
          .first<{ display_name?: string | null }>();
        claimedByName = normalizeClaimerName(settings?.display_name ?? null);
      } catch {
        // Optional display name lookup failure must never block claiming
      }
    }

    let claimedByUserId: string | null = null;
    let claimerTokenHash: string | null = null;
    let newCookieHeader: string | null = null;

    if (user) {
      claimedByUserId = user.userId;
    } else {
      const existingToken = getWishlistClaimerToken(request);
      const token = existingToken ?? crypto.randomUUID();
      if (!existingToken) {
        newCookieHeader = serializeWishlistClaimerCookie(request.url, token);
      }
      claimerTokenHash = await sha256Hex(token);
    }

    const claimedAt = Date.now();
    try {
      const result = await db
        .prepare(
          `UPDATE todos
           SET claimed_at = ?, claimed_by_user_id = ?, claimed_by_name = ?, claimer_token_hash = ?
           WHERE id = ? AND list_id = ? AND claimed_at IS NULL`
        )
        .bind(claimedAt, claimedByUserId, claimedByName, claimerTokenHash, row.id, row.list_id)
        .run();

      const changes = Number((result as { meta?: { changes?: number } })?.meta?.changes ?? 0);
      if (changes === 0) {
        return Response.json(
          { error: "This item has already been claimed", code: "ALREADY_CLAIMED" },
          { status: 409 }
        );
      }
    } catch (err: unknown) {
      return internalServerError("todos.$id.claim", "Failed to claim wishlist item", err);
    }

    if (!surpriseMode) {
      const logPromise = logListActivity(db, {
        listId: row.list_id,
        taskId: row.id,
        action: "gift_claimed",
        actorId: user ? user.userId : "guest_claimer",
        isOwner: false,
        shareMode: row.share_mode,
        request,
        summary: row.text,
      });
      if (waitUntil) waitUntil(logPromise);
      else await logPromise;
    }

    broadcastListUpdate(cfCtx, env, {
      listId: row.list_id,
      revision: Number(row.revision ?? 0),
      ownerId: row.owner_id,
      shareMode: row.share_mode,
      actorClientId: getRequestClientId(request),
      actorDeviceId: getRequestDeviceId(request),
      reason: "gift_claimed",
      pushUrgency: "none",
      skipUserBroadcast: surpriseMode,
      excludeUserId: surpriseMode ? row.owner_id : null,
    });

    const headers = new Headers();
    if (newCookieHeader) {
      headers.append("Set-Cookie", newCookieHeader);
    }

    return Response.json(
      {
        success: true,
        todoId: row.id,
        isClaimed: true,
        claimedAt,
        claimedByName,
        claimedByMe: true,
      },
      { status: 200, headers }
    );
  }

  // DELETE /api/v1/todos/:id/claim
  if (row.claimed_at == null) {
    return Response.json(
      { error: "This item is not currently claimed" },
      { status: 404 }
    );
  }

  const cookieToken = getWishlistClaimerToken(request);
  const cookieTokenHash = cookieToken ? await sha256Hex(cookieToken) : null;

  const matchedUser =
    Boolean(user && row.claimed_by_user_id) && row.claimed_by_user_id === user!.userId;
  const matchedCookie =
    Boolean(cookieTokenHash && row.claimer_token_hash) &&
    timingSafeEqualStrings(row.claimer_token_hash!, cookieTokenHash!);

  if (!matchedUser && !matchedCookie) {
    return Response.json(
      { error: "Only the person who claimed this gift can unclaim it" },
      { status: 403 }
    );
  }

  try {
    const result = matchedUser
      ? await db
          .prepare(
            `UPDATE todos
             SET claimed_at = NULL, claimed_by_user_id = NULL, claimed_by_name = NULL, claimer_token_hash = NULL
             WHERE id = ? AND list_id = ? AND claimed_by_user_id = ?`
          )
          .bind(row.id, row.list_id, user!.userId)
          .run()
      : await db
          .prepare(
            `UPDATE todos
             SET claimed_at = NULL, claimed_by_user_id = NULL, claimed_by_name = NULL, claimer_token_hash = NULL
             WHERE id = ? AND list_id = ? AND claimer_token_hash = ?`
          )
          .bind(row.id, row.list_id, cookieTokenHash!)
          .run();

    const changes = Number((result as { meta?: { changes?: number } })?.meta?.changes ?? 0);
    if (changes === 0) {
      return Response.json(
        { error: "Only the person who claimed this gift can unclaim it" },
        { status: 403 }
      );
    }
  } catch (err: unknown) {
    return internalServerError("todos.$id.claim", "Failed to unclaim wishlist item", err);
  }

  if (!surpriseMode) {
    const logPromise = logListActivity(db, {
      listId: row.list_id,
      taskId: row.id,
      action: "gift_unclaimed",
      actorId: user ? user.userId : "guest_claimer",
      isOwner: false,
      shareMode: row.share_mode,
      request,
      summary: row.text,
    });
    if (waitUntil) waitUntil(logPromise);
    else await logPromise;
  }

  broadcastListUpdate(cfCtx, env, {
    listId: row.list_id,
    revision: Number(row.revision ?? 0),
    ownerId: row.owner_id,
    shareMode: row.share_mode,
    actorClientId: getRequestClientId(request),
    actorDeviceId: getRequestDeviceId(request),
    reason: "gift_unclaimed",
    pushUrgency: "none",
    skipUserBroadcast: surpriseMode,
    excludeUserId: surpriseMode ? row.owner_id : null,
  });

  return Response.json({
    success: true,
    todoId: row.id,
    isClaimed: false,
    claimedAt: null,
    claimedByName: null,
    claimedByMe: false,
  });
}

import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { UpdateListSchema } from "@synx/shared";
import { getListAccess, serializeListRow, type ListRow } from "../../services/api-helpers.server";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";
import {
  deleteRequestActivitySummary,
  logListActivity,
} from "../../services/list-activity.server";
import { recordSharedListAccess } from "../../services/shared-lists.server";
import { requestOrPerformDelete } from "../../services/pending-deletes.server";
import { categoryError, listNameError, normalizeOptionalCategory } from "@synx/shared/write-limits";
import {
  broadcastListDeleted,
  broadcastListUpdate,
  getListCollaboratorUserIds,
  getRequestClientId,
  getRequestDeviceId,
} from "../../services/list-sync-broadcast.server";

export async function loader({  request, params, context  }: ApiRouteArgs<{ id: string }>) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  const listId = params.id;
  if (!listId) {
    return Response.json({ error: "List ID is required" }, { status: 400 });
  }

  const userId = user ? user.userId : "";
  const access = await getListAccess(db, listId, userId);
  if (!access.hasAccess || !access.list) {
    if (access.denial === "not_found" || !access.list) {
      return Response.json(
        { error: "List not found", code: "NOT_FOUND" },
        { status: 404 }
      );
    }
    const hasBearerToken = /^Bearer\s+\S+/i.test(request.headers.get("Authorization") ?? "");
    if (!user && hasBearerToken && !access.hasAccess) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    return Response.json(
      {
        error: "This list is private",
        code: "PRIVATE_LIST",
        requiresAuth: !user,
      },
      { status: 403 }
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

export async function action({  request, params, context  }: ApiRouteArgs<{ id: string }>) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const listId = params.id;
  if (!listId) {
    return Response.json({ error: "List ID is required" }, { status: 400 });
  }

  let access: Awaited<ReturnType<typeof getListAccess>>;
  try {
    access = await getListAccess(db, listId, user.userId);
  } catch (err: unknown) {
    return internalServerError("lists.$id", "Failed to load list", err);
  }
  if (!access.list) {
    return Response.json({ error: "List not found" }, { status: 404 });
  }

  if (request.method === "PUT") {
    if (!access.isOwner) {
      return Response.json({ error: "Only the list owner can perform this action" }, { status: 403 });
    }
    const bodyResult = await parseJsonBody(request, UpdateListSchema);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }
    const parsed = bodyResult.data;

    const newName = parsed.name ?? access.list.name;
    const categoryExplicitlyProvided = parsed.category !== undefined;
    const normalizedCategory = categoryExplicitlyProvided
      ? normalizeOptionalCategory(parsed.category)
      : (access.list.category ?? null);
    const limitError =
      (parsed.name !== undefined ? listNameError(parsed.name) : null) ||
      (categoryExplicitlyProvided ? categoryError(normalizedCategory) : null);
    if (limitError) {
      return Response.json({ error: limitError }, { status: 400 });
    }

    const currentIsWishlist = Boolean(access.list.is_wishlist);
    const currentHideClaims =
      access.list.hide_claims_from_owner === undefined ||
      access.list.hide_claims_from_owner === null
        ? true
        : Boolean(access.list.hide_claims_from_owner);
    const nextIsWishlist =
      parsed.isWishlist !== undefined ? Boolean(parsed.isWishlist) : currentIsWishlist;
    const nextHideClaims =
      parsed.hideClaimsFromOwner !== undefined
        ? Boolean(parsed.hideClaimsFromOwner)
        : currentHideClaims;

    const nameChanged = parsed.name !== undefined && parsed.name !== access.list.name;
    const categoryChanged =
      categoryExplicitlyProvided &&
      (access.list.category ?? null) !== normalizedCategory;
    const wishlistChanged =
      nextIsWishlist !== currentIsWishlist || nextHideClaims !== currentHideClaims;

    try {
      if (nameChanged || categoryChanged || wishlistChanged) {
        await db
          .prepare(
            "UPDATE lists SET name = ?, category = ?, is_wishlist = ?, hide_claims_from_owner = ?, revision = revision + 1 WHERE id = ?"
          )
          .bind(
            newName,
            normalizedCategory,
            nextIsWishlist ? 1 : 0,
            nextHideClaims ? 1 : 0,
            listId
          )
          .run();
      }

      const updated = await db.prepare("SELECT * FROM lists WHERE id = ?").bind(listId).first<ListRow>();
      if (!updated) {
        return Response.json({ error: "List not found" }, { status: 404 });
      }
      const list = await serializeListRow(db, updated, { viewerUserId: user.userId });

      const cfCtx = getCloudflareContext(context).ctx;
      const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
      const shareMode = access.list.share_mode;
      const logJobs: Promise<void>[] = [];
      if (nameChanged) {
        logJobs.push(
          logListActivity(db, {
            listId,
            action: "list_renamed",
            actorId: user.userId,
            isOwner: access.isOwner,
            shareMode,
            request,
            summary: newName,
          })
        );
      }
      if (categoryChanged) {
        const oldCat = access.list.category || "None";
        const newCat = normalizedCategory || "None";
        logJobs.push(
          logListActivity(db, {
            listId,
            action: "list_settings_changed",
            actorId: user.userId,
            isOwner: access.isOwner,
            shareMode,
            request,
            summary: `Category: ${oldCat} → ${newCat}`,
          })
        );
      }
      if (wishlistChanged) {
        const parts: string[] = [];
        if (nextIsWishlist !== currentIsWishlist) {
          parts.push(`Wishlist Mode: ${nextIsWishlist ? "ON" : "OFF"}`);
        }
        if (nextHideClaims !== currentHideClaims) {
          parts.push(`Surprise Mode: ${nextHideClaims ? "ON" : "OFF"}`);
        }
        logJobs.push(
          logListActivity(db, {
            listId,
            action: "list_settings_changed",
            actorId: user.userId,
            isOwner: access.isOwner,
            shareMode,
            request,
            summary: parts.join(", "),
          })
        );
      }
      if (logJobs.length > 0) {
        const logPromise = Promise.all(logJobs).then(() => undefined);
        if (waitUntil) waitUntil(logPromise); else await logPromise;
      }

      if (nameChanged || categoryChanged || wishlistChanged) {
        broadcastListUpdate(cfCtx, env, {
          listId,
          revision: Number(updated.revision ?? 0),
          ownerId: updated.owner_id,
          shareMode: updated.share_mode,
          actorClientId: getRequestClientId(request),
          actorDeviceId: getRequestDeviceId(request),
          reason: nameChanged
            ? "list_renamed"
            : wishlistChanged
              ? "list_wishlist_changed"
              : "list_category_changed",
        });
      }

      return Response.json({
        success: true,
        list,
      });
    } catch (err: unknown) {
      return internalServerError("lists.$id", "Failed to update list", err);
    }
  }

  if (request.method === "DELETE") {
    // Owner deletes immediately; collaborators on public_edit request approval.
    // View-only / private non-owners stay forbidden.
    if (!access.isOwner && !access.canEdit) {
      return Response.json({ error: "Only the list owner can perform this action" }, { status: 403 });
    }

    const cfCtx = getCloudflareContext(context).ctx;
    const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
    const shareMode = access.list.share_mode;
    const collaboratorUserIds = access.isOwner
      ? await getListCollaboratorUserIds(db, listId, shareMode)
      : [];
    const result = await requestOrPerformDelete(db, {
      listId,
      userId: user.userId,
      isOwner: access.isOwner,
      canEdit: access.canEdit,
      targetType: "list",
      env,
      waitUntil,
    });

    if (result.kind === "deleted" || result.kind === "requested") {
      const logPromise = logListActivity(db, {
        listId,
        action: result.kind === "requested" ? "delete_requested" : "list_deleted",
        actorId: user.userId,
        isOwner: access.isOwner,
        shareMode,
        request,
        summary:
          result.kind === "requested"
            ? deleteRequestActivitySummary("list")
            : access.list.name,
      });
      if (waitUntil) waitUntil(logPromise); else await logPromise;

      const actorClientId = getRequestClientId(request);
      const actorDeviceId = getRequestDeviceId(request);
      if (result.kind === "deleted") {
        broadcastListDeleted(cfCtx, env, {
          listId,
          ownerId: access.list.owner_id,
          collaboratorUserIds,
          actorClientId,
          actorDeviceId,
        });
      } else if (!result.alreadyExisted) {
        broadcastListUpdate(cfCtx, env, {
          listId,
          ownerId: access.list.owner_id,
          shareMode,
          actorClientId,
          actorDeviceId,
          reason: "delete_requested",
          userEventType: "delete_requests_changed",
        });
      }
    }

    if (result.kind === "deleted") {
      return Response.json({ success: true });
    }
    if (result.kind === "requested") {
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

  return Response.json({ error: "Method not allowed" }, { status: 405 });
}

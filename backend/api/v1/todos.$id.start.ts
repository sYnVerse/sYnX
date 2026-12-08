import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import {
  TodoManager,
  TodoNotFoundError,
  VersionConflictError,
} from "../../services/to-do-manager";
import { getListAccess } from "../../services/api-helpers.server";
import * as v from "valibot";
import { CancelStartTodoSchema, StartTodoSchema } from "@synx/shared";

/**
 * POST /api/v1/todos/:id/start — starts a running timer on a task.
 * DELETE /api/v1/todos/:id/start — clears a running timer without completing.
 */
export async function action({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  if (request.method !== "POST" && request.method !== "DELETE") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const todoId = params.id;
  if (!todoId) {
    return Response.json({ error: "Todo ID is required" }, { status: 400 });
  }

  const todoRow = await db
    .prepare("SELECT list_id FROM todos WHERE id = ?")
    .bind(todoId)
    .first<{ list_id: string }>();
  if (!todoRow) {
    return Response.json({ error: "Todo not found" }, { status: 404 });
  }

  const access = await getListAccess(db, todoRow.list_id, user.userId);
  if (!access.canEdit) {
    return Response.json({ error: "Edit permission denied for list" }, { status: 403 });
  }

  const manager = new TodoManager(db, todoRow.list_id);

  if (request.method === "DELETE") {
    let expectedVersion: number | undefined;
    let expectedReminderAt: number | null | undefined;
    try {
      const url = new URL(request.url);
      const rawVersion = url.searchParams.get("expectedVersion");
      const rawReminderAt = url.searchParams.get("expectedReminderAt");
      const queryPayload: Record<string, unknown> = {};
      if (rawVersion !== null && rawVersion.trim() !== "") {
        queryPayload.expectedVersion = Number(rawVersion);
      }
      if (rawReminderAt !== null) {
        queryPayload.expectedReminderAt =
          rawReminderAt === "null" || rawReminderAt === "" ? null : Number(rawReminderAt);
      }
      const rawBody = await request.text();
      const bodyPayload = rawBody.trim().length > 0 ? JSON.parse(rawBody) : {};
      const parsed = v.parse(CancelStartTodoSchema, { ...queryPayload, ...bodyPayload });
      expectedVersion = parsed.expectedVersion;
      expectedReminderAt = parsed.expectedReminderAt;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "";
      return Response.json({ error: message || "Invalid cancel-start payload" }, { status: 400 });
    }

    try {
      const todo = await manager.cancelStartTodo(todoId, {
        expectedVersion,
        expectedReminderAt,
      });
      return Response.json({ success: true, todo });
    } catch (err) {
      if (err instanceof VersionConflictError) {
        return Response.json(
          {
            error: err.message,
            code: err.code,
            todo: err.currentTodo,
            ...(err.conflictingFields ? { conflictingFields: err.conflictingFields } : {}),
          },
          { status: 409 }
        );
      }
      if (err instanceof TodoNotFoundError) {
        return Response.json({ error: err.message }, { status: 404 });
      }
      throw err;
    }
  }

  let startedAt: number | undefined;
  let expectedVersion: number | undefined;
  let expectedReminderAt: number | null | undefined;
  try {
    const raw = await request.text();
    if (raw.trim().length > 0) {
      const body = JSON.parse(raw);
      const parsed = v.parse(StartTodoSchema, body);
      startedAt = parsed.startedAt;
      expectedVersion = parsed.expectedVersion;
      expectedReminderAt = parsed.expectedReminderAt;
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "";
    return Response.json(
      { error: message || "Invalid start payload" },
      { status: 400 }
    );
  }

  try {
    const todo = await manager.startTodo(todoId, user.userId, startedAt, {
      expectedVersion,
      expectedReminderAt,
    });
    return Response.json({ success: true, todo });
  } catch (err) {
    if (err instanceof VersionConflictError) {
      return Response.json(
        {
          error: err.message,
          code: err.code,
          todo: err.currentTodo,
          ...(err.conflictingFields ? { conflictingFields: err.conflictingFields } : {}),
        },
        { status: 409 }
      );
    }
    if (err instanceof TodoNotFoundError) {
      return Response.json({ error: err.message }, { status: 404 });
    }
    throw err;
  }
}

import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { getListAccess } from "../../services/api-helpers.server";
import { getUserTimeZone } from "../../services/user-profile.server";
import {
  addCalendarInterval,
  computeTimeStats,
  fromWallClock,
  isValidTimeStatsRange,
  isValidTimeZone,
  toWallClock,
  type TimeStatsCompletionRow,
  type TimeStatsRangeKey,
} from "@synx/shared";

/**
 * GET /api/v1/stats/time?range=7d|30d|90d|all&tz=<IANA>&listId=<id>
 * Returns aggregated time-tracking & focus insights for the authenticated user.
 */
export async function loader({ request, context, url }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const reqUrl = url ?? new URL(request.url);
  const rawRange = reqUrl.searchParams.get("range");
  let range: TimeStatsRangeKey = "7d";
  if (rawRange !== null && rawRange !== "") {
    if (!isValidTimeStatsRange(rawRange)) {
      return Response.json(
        { error: "Invalid range: must be one of 7d, 30d, 90d, all" },
        { status: 400 }
      );
    }
    range = rawRange;
  }

  const rawListId = reqUrl.searchParams.get("listId")?.trim() || null;
  if (rawListId) {
    const access = await getListAccess(db, rawListId, user.userId);
    if (!access.hasAccess) {
      if (access.denial === "not_found") {
        return Response.json({ error: "List not found" }, { status: 404 });
      }
      return Response.json({ error: "Access denied" }, { status: 403 });
    }
  }

  const rawTz = reqUrl.searchParams.get("tz");
  const timeZone =
    rawTz && isValidTimeZone(rawTz)
      ? rawTz
      : (await getUserTimeZone(db, user.userId)) ?? "UTC";

  const nowMs = Date.now();
  let minCompletedAtMs: number | null = null;
  if (range !== "all") {
    const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
    const w = toWallClock(nowMs, timeZone);
    const todayStartMs = fromWallClock(
      { year: w.year, month: w.month, day: w.day, hour: 0, minute: 0, second: 0, millisecond: 0 },
      timeZone
    );
    // Fetch current + previous period (plus 1-day buffer for streak continuity at boundary).
    minCompletedAtMs = addCalendarInterval(todayStartMs, "day", -(days * 2 + 1), timeZone);
  }

  const whereClauses = [
    "tc.voided_at IS NULL",
    "COALESCE(tc.started_by, tc.user_id) = ?",
  ];
  const bindings: unknown[] = [user.userId];

  if (rawListId) {
    whereClauses.push("tc.list_id = ?");
    bindings.push(rawListId);
  }
  if (minCompletedAtMs != null) {
    whereClauses.push("tc.completed_at >= ?");
    bindings.push(minCompletedAtMs);
  }

  const { results } = await db
    .prepare(
      `SELECT tc.todo_id, tc.task_text, tc.list_id, l.name AS list_name,
              tc.completed_at, tc.duration_seconds, tc.estimated_minutes
       FROM task_completions tc
       LEFT JOIN lists l ON l.id = tc.list_id
       WHERE ${whereClauses.join(" AND ")}
       ORDER BY tc.completed_at DESC`
    )
    .bind(...bindings)
    .all<{
      todo_id: string;
      task_text: string;
      list_id: string;
      list_name: string | null;
      completed_at: number;
      duration_seconds: number | null;
      estimated_minutes: number | null;
    }>();

  const rows: TimeStatsCompletionRow[] = (results || []).map((r) => ({
    todoId: r.todo_id,
    taskText: r.task_text,
    listId: r.list_id,
    listName: r.list_name ?? null,
    completedAt: Number(r.completed_at),
    durationSeconds: r.duration_seconds != null ? Number(r.duration_seconds) : null,
    estimatedMinutes: r.estimated_minutes != null ? Number(r.estimated_minutes) : null,
  }));

  const stats = computeTimeStats(rows, {
    range,
    nowMs,
    timeZone,
    listId: rawListId,
  });

  return Response.json(
    { success: true, ...stats },
    { headers: { "Cache-Control": "no-store" } }
  );
}

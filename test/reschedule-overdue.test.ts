import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterContextProvider } from "react-router";
import { env as workerEnv } from "cloudflare:test";
import { handleApiRequest } from "../backend/api/router";
import { cloudflareContext } from "../backend/services/context.server";
import * as authServer from "../backend/services/auth.server";
import * as broadcastServer from "../backend/services/list-sync-broadcast.server";
import { getSmartViewBounds } from "../shared/smart-views";
import { fromWallClock, toWallClock } from "../shared/time-zone";

function createProvider(): RouterContextProvider {
  const provider = new RouterContextProvider();
  provider.set(cloudflareContext, {
    env: { DB: workerEnv.DB } as unknown as Env,
    ctx: { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext,
  });
  return provider;
}

async function callReschedule(
  method: string,
  body?: unknown,
  token = "test-token"
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await handleApiRequest(
    new Request("https://synx.test/api/v1/todos/reschedule-overdue", {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    createProvider()
  );
  if (!res) {
    throw new Error("Expected API router to handle /api/v1/todos/reschedule-overdue");
  }
  return res;
}

describe("POST /api/v1/todos/reschedule-overdue (#397)", () => {
  let db: D1Database;
  const userId = "overdue-user-1";
  const otherOwnerId = "overdue-other-owner";

  beforeEach(async () => {
    db = workerEnv.DB;
    vi.restoreAllMocks();
    vi.spyOn(authServer, "verifyBearerToken").mockResolvedValue({
      userId,
      email: "overdue@example.com",
      token: "test-token",
    });

    await db.exec("DELETE FROM list_archives");
    await db.exec("DELETE FROM shared_list_access");
    await db.exec("DELETE FROM todos");
    await db.exec("DELETE FROM lists");
  });

  afterEach(async () => {
    vi.useRealTimers();
    await db.exec("DELETE FROM list_archives");
    await db.exec("DELETE FROM shared_list_access");
    await db.exec("DELETE FROM todos");
    await db.exec("DELETE FROM lists");
  });

  it("returns 405 for non-POST methods and 401 when unauthenticated", async () => {
    const getRes = await callReschedule("GET");
    expect(getRes.status).toBe(405);

    vi.spyOn(authServer, "verifyBearerToken").mockResolvedValueOnce(null);
    const unauthRes = await callReschedule("POST", { target: "today" }, "");
    expect(unauthRes.status).toBe(401);
  });

  it("returns 400 for invalid target or malformed JSON", async () => {
    const badTarget = await callReschedule("POST", { target: "next_week" });
    expect(badTarget.status).toBe(400);

    const badJsonRes = await handleApiRequest(
      new Request("https://synx.test/api/v1/todos/reschedule-overdue", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-token",
        },
        body: "{bad-json",
      }),
      createProvider()
    );
    expect(badJsonRes?.status).toBe(400);
  });

  it("enforces 404 and 403 guards when listId is provided", async () => {
    const missingRes = await callReschedule("POST", {
      target: "today",
      listId: "missing-list",
    });
    expect(missingRes.status).toBe(404);

    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)"
      )
      .bind("read-only-list", "Read Only", otherOwnerId, 1000, "public_read")
      .run();

    const forbiddenRes = await callReschedule("POST", {
      target: "today",
      listId: "read-only-list",
    });
    expect(forbiddenRes.status).toBe(403);
  });

  it("returns 400 when listId points to a list archived by the user", async () => {
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)"
      )
      .bind("archived-list", "Archived", userId, 1000, "private")
      .run();
    await db
      .prepare("INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)")
      .bind(userId, "archived-list", 1000)
      .run();

    const archivedRes = await callReschedule("POST", {
      target: "today",
      listId: "archived-list",
    });
    expect(archivedRes.status).toBe(400);
    expect(await archivedRes.json()).toEqual({
      error: "Cannot reschedule overdue tasks in an archived list",
    });
  });

  it("reschedules only overdue incomplete reminder tasks in a single list, preserving today-earlier tasks and bumping version/revision", async () => {
    const zone = "America/Los_Angeles";
    const fixedNow = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 14, minute: 20, second: 0, millisecond: 0 },
      zone
    );
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);

    const bounds = getSmartViewBounds(fixedNow, zone);
    const overdueReminder = fromWallClock(
      { year: 2026, month: 6, day: 10, hour: 9, minute: 30, second: 0, millisecond: 0 },
      zone
    );
    const dueEarlierToday = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 10, minute: 0, second: 0, millisecond: 0 },
      zone
    );

    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode, revision) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .bind("list-1", "Inbox", userId, 1000, "private", 3)
      .run();

    await db
      .prepare(
        `INSERT INTO todos (id, list_id, text, completed, created_at, reminder_at, reminder_sent, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind("t-overdue", "list-1", "Overdue", 0, 1000, overdueReminder, 1, 2)
      .run();
    await db
      .prepare(
        `INSERT INTO todos (id, list_id, text, completed, created_at, reminder_at, reminder_sent, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind("t-today-earlier", "list-1", "Due earlier today", 0, 1000, dueEarlierToday, 1, 4)
      .run();
    await db
      .prepare(
        `INSERT INTO todos (id, list_id, text, completed, created_at, reminder_at, reminder_sent, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind("t-today-boundary", "list-1", "At midnight today", 0, 1000, bounds.startOfToday, 0, 1)
      .run();
    await db
      .prepare(
        `INSERT INTO todos (id, list_id, text, completed, created_at, reminder_at, reminder_sent, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind("t-completed-old", "list-1", "Done old", 1, 1000, overdueReminder, 1, 1)
      .run();
    await db
      .prepare(
        `INSERT INTO todos (id, list_id, text, completed, created_at, reminder_at, reminder_sent, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind("t-no-rem", "list-1", "No reminder", 0, 1000, null, 0, 1)
      .run();

    const broadcastSpy = vi.spyOn(broadcastServer, "broadcastListUpdate");

    const res = await callReschedule("POST", {
      target: "today",
      timeZone: zone,
      listId: "list-1",
    });
    expect(res.status).toBe(200);
    const payload = (await res.json()) as {
      updatedCount: number;
      updatedListIds: string[];
      target: string;
    };
    expect(payload).toEqual({
      updatedCount: 1,
      updatedListIds: ["list-1"],
      target: "today",
    });

    const updated = await db
      .prepare(
        "SELECT reminder_at, reminder_sent, reminder_user_id, version FROM todos WHERE id = ?"
      )
      .bind("t-overdue")
      .first<{
        reminder_at: number;
        reminder_sent: number;
        reminder_user_id: string | null;
        version: number;
      }>();
    expect(updated?.reminder_sent).toBe(0);
    expect(updated?.reminder_user_id).toBe(userId);
    expect(updated?.version).toBe(3);
    expect(toWallClock(updated!.reminder_at, zone)).toMatchObject({
      year: 2026,
      month: 6,
      day: 15,
      hour: 15,
      minute: 0,
    });

    const untouchedToday = await db
      .prepare("SELECT reminder_at, version FROM todos WHERE id = ?")
      .bind("t-today-earlier")
      .first<{ reminder_at: number; version: number }>();
    expect(untouchedToday).toEqual({ reminder_at: dueEarlierToday, version: 4 });

    const untouchedBoundary = await db
      .prepare("SELECT reminder_at, version FROM todos WHERE id = ?")
      .bind("t-today-boundary")
      .first<{ reminder_at: number; version: number }>();
    expect(untouchedBoundary).toEqual({ reminder_at: bounds.startOfToday, version: 1 });

    const listRow = await db
      .prepare("SELECT revision FROM lists WHERE id = ?")
      .bind("list-1")
      .first<{ revision: number }>();
    expect(listRow?.revision).toBe(4);

    expect(broadcastSpy).toHaveBeenCalledTimes(1);
    expect(broadcastSpy.mock.calls[0]?.[2]).toMatchObject({
      listId: "list-1",
      reason: "overdue_rescheduled",
    });
  });

  it("reschedules across editable non-archived lists and skips read-only and archived lists", async () => {
    const zone = "UTC";
    const fixedNow = Date.UTC(2026, 5, 15, 11, 0, 0);
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);

    const overdueReminder = Date.UTC(2026, 5, 12, 8, 45, 0);

    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode, revision) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .bind("owned-active", "Owned Active", userId, 1000, "private", 0)
      .run();
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode, revision) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .bind("owned-archived", "Owned Archived", userId, 1000, "private", 0)
      .run();
    await db
      .prepare("INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)")
      .bind(userId, "owned-archived", 1000)
      .run();

    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode, revision) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .bind("shared-edit", "Shared Edit", otherOwnerId, 1000, "public_edit", 5)
      .run();
    await db
      .prepare("INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)")
      .bind(userId, "shared-edit", 1000)
      .run();

    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode, revision) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .bind("shared-read", "Shared Read", otherOwnerId, 1000, "public_read", 2)
      .run();
    await db
      .prepare("INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)")
      .bind(userId, "shared-read", 1000)
      .run();

    const insertTodo =
      "INSERT INTO todos (id, list_id, text, completed, created_at, reminder_at, reminder_sent, version) VALUES (?, ?, ?, 0, 1000, ?, 1, 1)";
    await db.prepare(insertTodo).bind("t-owned", "owned-active", "A", overdueReminder).run();
    await db.prepare(insertTodo).bind("t-arch", "owned-archived", "B", overdueReminder).run();
    await db.prepare(insertTodo).bind("t-edit", "shared-edit", "C", overdueReminder).run();
    await db.prepare(insertTodo).bind("t-read", "shared-read", "D", overdueReminder).run();

    const res = await callReschedule("POST", { target: "tomorrow", timeZone: zone });
    expect(res.status).toBe(200);
    const payload = (await res.json()) as {
      updatedCount: number;
      updatedListIds: string[];
      target: string;
    };
    expect(payload.updatedCount).toBe(2);
    expect(payload.updatedListIds.sort()).toEqual(["owned-active", "shared-edit"]);
    expect(payload.target).toBe("tomorrow");

    const ownedTodo = await db
      .prepare("SELECT reminder_at FROM todos WHERE id = ?")
      .bind("t-owned")
      .first<{ reminder_at: number }>();
    expect(ownedTodo?.reminder_at).toBe(Date.UTC(2026, 5, 16, 8, 45, 0));

    const archivedTodo = await db
      .prepare("SELECT reminder_at FROM todos WHERE id = ?")
      .bind("t-arch")
      .first<{ reminder_at: number }>();
    expect(archivedTodo?.reminder_at).toBe(overdueReminder);

    const readOnlyTodo = await db
      .prepare("SELECT reminder_at FROM todos WHERE id = ?")
      .bind("t-read")
      .first<{ reminder_at: number }>();
    expect(readOnlyTodo?.reminder_at).toBe(overdueReminder);

    const emptyRes = await callReschedule("POST", { target: "today", timeZone: zone });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({
      updatedCount: 0,
      updatedListIds: [],
      target: "today",
    });
  });
});

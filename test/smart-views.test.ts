import { describe, expect, it } from "vitest";
import { RouterContextProvider } from "react-router";
import { handleApiRequest } from "../backend/api/router";
import { cloudflareContext } from "../backend/services/context.server";
import {
  classifySmartViewTask,
  computeRescheduledReminderAt,
  getEditableOverdueTasks,
  getSmartViewBounds,
  getSmartViewCounts,
  groupSmartViewTasks,
  isReminderTimePassedToday,
  type SmartViewTask,
} from "../shared/smart-views";
import { fromWallClock, toWallClock } from "../shared/time-zone";

function makeTask(
  id: string,
  overrides: Partial<SmartViewTask> = {}
): SmartViewTask {
  return {
    id,
    listId: "list-1",
    listName: "Inbox",
    text: `Task ${id}`,
    completed: false,
    priority: "none",
    createdAt: 1000,
    ...overrides,
  };
}

describe("Cross-list Smart Views aggregation (#394)", () => {
  it("excludes completed tasks and tasks without reminderAt", () => {
    const now = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 12, minute: 0, second: 0, millisecond: 0 },
      "America/Los_Angeles"
    );
    const dueToday = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 18, minute: 0, second: 0, millisecond: 0 },
      "America/Los_Angeles"
    );

    const todos: SmartViewTask[] = [
      makeTask("done", { completed: true, reminderAt: dueToday }),
      makeTask("no-rem", { reminderAt: null }),
      makeTask("active", { reminderAt: dueToday }),
    ];

    expect(classifySmartViewTask(todos[0], now, "America/Los_Angeles")).toBeNull();
    expect(classifySmartViewTask(todos[1], now, "America/Los_Angeles")).toBeNull();
    expect(classifySmartViewTask(todos[2], now, "America/Los_Angeles")).toBe("today");

    expect(getSmartViewCounts(todos, now, "America/Los_Angeles")).toEqual({
      overdue: 0,
      today: 1,
      upcoming: 0,
    });
  });

  it("handles timezone-accurate midnight edges, DST, and 7-day upcoming cutoff", () => {
    // 2026-03-08 is US DST spring-forward in America/Los_Angeles (23-hour day)
    const zone = "America/Los_Angeles";
    const now = fromWallClock(
      { year: 2026, month: 3, day: 8, hour: 9, minute: 0, second: 0, millisecond: 0 },
      zone
    );
    const bounds = getSmartViewBounds(now, zone);

    const justBeforeToday = bounds.startOfToday - 1;
    const atStartOfToday = bounds.startOfToday;
    const justBeforeTomorrow = bounds.startOfTomorrow - 1;
    const atStartOfTomorrow = bounds.startOfTomorrow;
    const day7LastMs = bounds.startOfUpcomingEnd - 1;
    const day8StartMs = bounds.startOfUpcomingEnd;

    const todos: SmartViewTask[] = [
      makeTask("overdue-edge", { listId: "l1", listName: "Work", reminderAt: justBeforeToday }),
      makeTask("today-start", { listId: "l2", listName: "Home", reminderAt: atStartOfToday }),
      makeTask("today-end", { listId: "l1", listName: "Work", reminderAt: justBeforeTomorrow }),
      makeTask("upcoming-start", { listId: "l2", listName: "Home", reminderAt: atStartOfTomorrow }),
      makeTask("upcoming-end", { listId: "l1", listName: "Work", reminderAt: day7LastMs }),
      makeTask("beyond-7-days", { listId: "l1", listName: "Work", reminderAt: day8StartMs }),
    ];

    const grouped = groupSmartViewTasks(todos, now, zone);
    expect(grouped.overdue.map((t) => t.id)).toEqual(["overdue-edge"]);
    expect(grouped.today.map((t) => t.id)).toEqual(["today-start", "today-end"]);
    expect(grouped.upcoming.map((t) => t.id)).toEqual(["upcoming-start", "upcoming-end"]);
    expect(classifySmartViewTask(todos[5], now, zone)).toBeNull();
  });

  it("classifies the same UTC instant differently in Asia/Tokyo vs America/Los_Angeles", () => {
    // Task at Dec 15 17:00 UTC (Dec 15 09:00 LA, Dec 16 02:00 Tokyo) when now is Dec 15 14:00 UTC (Dec 15 06:00 LA, Dec 15 23:00 Tokyo)
    const nowUtc = Date.UTC(2026, 11, 15, 14, 0, 0);
    const reminderUtc = Date.UTC(2026, 11, 15, 17, 0, 0);
    const task = makeTask("tz-task", { reminderAt: reminderUtc });
    expect(classifySmartViewTask(task, nowUtc, "America/Los_Angeles")).toBe("today");
    expect(classifySmartViewTask(task, nowUtc, "Asia/Tokyo")).toBe("upcoming");
  });

  it("sorts chronologically and tie-breaks by priority then createdAt, and handles empty lists", () => {
    const now = Date.UTC(2026, 11, 15, 12, 0, 0);
    const t1 = Date.UTC(2026, 11, 15, 14, 0, 0);
    const t2 = Date.UTC(2026, 11, 15, 15, 0, 0);

    const grouped = groupSmartViewTasks(
      [
        makeTask("later", { reminderAt: t2, priority: "high" }),
        makeTask("low-same", { reminderAt: t1, priority: "low", createdAt: 10 }),
        makeTask("high-same", { reminderAt: t1, priority: "high", createdAt: 20 }),
      ],
      now,
      "UTC"
    );

    expect(grouped.today.map((t) => t.id)).toEqual(["high-same", "low-same", "later"]);

    const empty = groupSmartViewTasks([], now, "UTC");
    expect(empty).toEqual({ overdue: [], today: [], upcoming: [] });
  });
});

describe("Overdue triage helpers (#397)", () => {
  const zone = "America/Los_Angeles";

  it("computeRescheduledReminderAt preserves wall-clock time on today when still in the future", () => {
    const now = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 9, minute: 15, second: 0, millisecond: 0 },
      zone
    );
    const original = fromWallClock(
      { year: 2026, month: 6, day: 12, hour: 16, minute: 45, second: 0, millisecond: 0 },
      zone
    );
    const rescheduled = computeRescheduledReminderAt(original, "today", now, zone);
    expect(toWallClock(rescheduled, zone)).toMatchObject({
      year: 2026,
      month: 6,
      day: 15,
      hour: 16,
      minute: 45,
    });
  });

  it("computeRescheduledReminderAt bumps to next top-of-the-hour today when preserved time already passed", () => {
    const now = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 14, minute: 20, second: 0, millisecond: 0 },
      zone
    );
    const original = fromWallClock(
      { year: 2026, month: 6, day: 10, hour: 9, minute: 30, second: 0, millisecond: 0 },
      zone
    );
    const rescheduled = computeRescheduledReminderAt(original, "today", now, zone);
    expect(toWallClock(rescheduled, zone)).toMatchObject({
      year: 2026,
      month: 6,
      day: 15,
      hour: 15,
      minute: 0,
    });
  });

  it("computeRescheduledReminderAt caps at 23:59 during the 23:xx hour and falls back to +15m after 23:59", () => {
    const original = fromWallClock(
      { year: 2026, month: 6, day: 10, hour: 9, minute: 0, second: 0, millisecond: 0 },
      zone
    );

    const now2310 = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 23, minute: 10, second: 0, millisecond: 0 },
      zone
    );
    const capped = computeRescheduledReminderAt(original, "today", now2310, zone);
    expect(toWallClock(capped, zone)).toMatchObject({
      year: 2026,
      month: 6,
      day: 15,
      hour: 23,
      minute: 59,
    });

    const now2359 = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 23, minute: 59, second: 30, millisecond: 0 },
      zone
    );
    const fallback = computeRescheduledReminderAt(original, "today", now2359, zone);
    expect(fallback).toBe(now2359 + 15 * 60 * 1000);
  });

  it("computeRescheduledReminderAt preserves original hour and minute on tomorrow across DST", () => {
    // 2026-03-07 -> 2026-03-08 (US spring-forward)
    const now = fromWallClock(
      { year: 2026, month: 3, day: 7, hour: 20, minute: 0, second: 0, millisecond: 0 },
      zone
    );
    const original = fromWallClock(
      { year: 2026, month: 3, day: 5, hour: 9, minute: 30, second: 0, millisecond: 0 },
      zone
    );
    const rescheduled = computeRescheduledReminderAt(original, "tomorrow", now, zone);
    expect(toWallClock(rescheduled, zone)).toMatchObject({
      year: 2026,
      month: 3,
      day: 8,
      hour: 9,
      minute: 30,
    });
  });

  it("getEditableOverdueTasks enforces strict < startOfToday boundary and excludes completed, unscheduled, and read-only tasks", () => {
    const now = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 12, minute: 0, second: 0, millisecond: 0 },
      zone
    );
    const bounds = getSmartViewBounds(now, zone);

    const tasks: SmartViewTask[] = [
      makeTask("overdue-editable", { reminderAt: bounds.startOfToday - 1, canEdit: true }),
      makeTask("overdue-implicit-edit", { reminderAt: bounds.startOfToday - 60_000 }),
      makeTask("overdue-readonly", { reminderAt: bounds.startOfToday - 1, canEdit: false }),
      makeTask("overdue-completed", { completed: true, reminderAt: bounds.startOfToday - 1 }),
      makeTask("no-reminder", { reminderAt: null }),
      makeTask("today-start", { reminderAt: bounds.startOfToday }),
      makeTask("today-earlier", { reminderAt: now - 1000 }),
    ];

    expect(getEditableOverdueTasks(tasks, now, zone).map((t) => t.id)).toEqual([
      "overdue-editable",
      "overdue-implicit-edit",
    ]);
  });

  it("isReminderTimePassedToday returns true only for incomplete tasks due earlier today", () => {
    const now = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 12, minute: 0, second: 0, millisecond: 0 },
      zone
    );
    const bounds = getSmartViewBounds(now, zone);

    expect(
      isReminderTimePassedToday(
        { completed: false, reminderAt: bounds.startOfToday },
        now,
        zone,
        bounds
      )
    ).toBe(true);
    expect(
      isReminderTimePassedToday(
        { completed: false, reminderAt: now - 1 },
        now,
        zone,
        bounds
      )
    ).toBe(true);
    expect(
      isReminderTimePassedToday(
        { completed: false, reminderAt: now },
        now,
        zone,
        bounds
      )
    ).toBe(false);
    expect(
      isReminderTimePassedToday(
        { completed: false, reminderAt: bounds.startOfToday - 1 },
        now,
        zone,
        bounds
      )
    ).toBe(false);
    expect(
      isReminderTimePassedToday(
        { completed: true, reminderAt: now - 60_000 },
        now,
        zone,
        bounds
      )
    ).toBe(false);
    expect(
      isReminderTimePassedToday({ completed: false, reminderAt: null }, now, zone, bounds)
    ).toBe(false);
  });
});

describe("Smart Views completion router boundary", () => {
  function createRouterContext(): RouterContextProvider {
    const provider = new RouterContextProvider();
    provider.set(cloudflareContext, {
      env: { DB: {} } as unknown as Env,
      ctx: {
        waitUntil: () => {},
        passThroughOnException: () => {},
      } as unknown as ExecutionContext,
    });
    return provider;
  }

  it("matches POST /api/v1/todos/:id/completed (not 405) and rejects PUT with 405", async () => {
    const postRes = await handleApiRequest(
      new Request("https://synx.christran.io/api/v1/todos/task-123/completed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completed: true, source: "web" }),
      }),
      createRouterContext()
    );
    expect(postRes).not.toBeNull();
    expect(postRes!.status).not.toBe(405);
    expect(postRes!.status).not.toBe(404);
    expect(postRes!.status).toBe(401);

    const putRes = await handleApiRequest(
      new Request("https://synx.christran.io/api/v1/todos/task-123/completed", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completed: true, source: "web" }),
      }),
      createRouterContext()
    );
    expect(putRes).not.toBeNull();
    expect(putRes!.status).toBe(405);
    expect(await putRes!.json()).toEqual({ error: "Method not allowed" });
  });
});

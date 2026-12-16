import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterContextProvider } from "react-router";
import { env as workerEnv } from "cloudflare:test";
import { TodoManager } from "../backend/services/to-do-manager";
import { handleApiRequest } from "../backend/api/router";
import { cloudflareContext } from "../backend/services/context.server";
import * as authServer from "../backend/services/auth.server";
import { applySetCompletedLocal, nextReminderAt } from "../shared";

const LA = "America/Los_Angeles";

function wall(ms: number, timeZone = LA): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
}

function createProvider(): RouterContextProvider {
  const provider = new RouterContextProvider();
  provider.set(cloudflareContext, {
    env: { DB: workerEnv.DB } as unknown as Env,
    ctx: { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext,
  });
  return provider;
}

describe("recurrence anchor shared math", () => {
  it("monthly task anchored Dec 1 moved to Dec 16 cycles to Jan 1 then Feb 1", () => {
    const dec1 = Date.parse("2026-12-01T09:00:00-08:00");
    const dec16 = Date.parse("2026-12-16T09:00:00-08:00");

    const first = applySetCompletedLocal(
      {
        completed: false,
        reminderAt: dec16,
        recurrence: "monthly",
        recurrenceAnchorAt: dec1,
      },
      true,
      LA
    );
    expect(first.rescheduled).toBe(true);
    expect(wall(first.todo.reminderAt!)).toBe("Jan 1, 2027, 09:00");
    expect(first.todo.recurrenceAnchorAt).toBe(first.todo.reminderAt);

    const second = applySetCompletedLocal(first.todo, true, LA);
    expect(second.rescheduled).toBe(true);
    expect(wall(second.todo.reminderAt!)).toBe("Feb 1, 2027, 09:00");
    expect(second.todo.recurrenceAnchorAt).toBe(second.todo.reminderAt);
  });

  it("weekly task anchored 3 weeks ago cycles once (+1 week from anchor)", () => {
    const threeWeeksAgo = Date.parse("2026-11-23T09:00:00-08:00");
    const today = Date.parse("2026-12-14T09:00:00-08:00");
    const next = nextReminderAt(today, "weekly", LA, threeWeeksAgo);
    expect(wall(next)).toBe("Nov 30, 2026, 09:00");
  });

  it("preserves local wall-clock time across DST spring-forward and fall-back when using anchor", () => {
    const anchorBeforeSpring = Date.parse("2027-03-08T09:00:00-08:00");
    const movedSpring = Date.parse("2027-03-10T14:00:00-08:00");
    const nextSpring = nextReminderAt(movedSpring, "weekly", LA, anchorBeforeSpring);
    expect(wall(nextSpring)).toBe("Mar 15, 2027, 09:00");

    const anchorBeforeFall = Date.parse("2026-10-26T09:00:00-07:00");
    const movedFall = Date.parse("2026-10-29T15:00:00-07:00");
    const nextFall = nextReminderAt(movedFall, "weekly", LA, anchorBeforeFall);
    expect(wall(nextFall)).toBe("Nov 2, 2026, 09:00");
  });

  it("clamps short months (Jan 31 -> Feb 28/29) when advancing from anchor", () => {
    const jan31NonLeap = Date.parse("2027-01-31T09:00:00-08:00");
    const moved = Date.parse("2027-02-05T09:00:00-08:00");
    expect(wall(nextReminderAt(moved, "monthly", LA, jan31NonLeap))).toBe("Feb 28, 2027, 09:00");

    const jan31Leap = Date.parse("2028-01-31T09:00:00-08:00");
    const movedLeap = Date.parse("2028-02-05T09:00:00-08:00");
    expect(wall(nextReminderAt(movedLeap, "monthly", LA, jan31Leap))).toBe("Feb 29, 2028, 09:00");
  });
});

describe("recurrence anchor backend integration", () => {
  let db: D1Database;
  const userId = "anchor-user-1";
  const listId = "anchor-list-1";

  beforeEach(async () => {
    db = workerEnv.DB;
    vi.restoreAllMocks();
    vi.spyOn(authServer, "verifyBearerToken").mockResolvedValue({
      userId,
      email: "anchor@example.com",
      token: "test-token",
    });

    await db.exec("DELETE FROM task_completions");
    await db.exec("DELETE FROM todos");
    await db.exec("DELETE FROM lists");
    await db
      .prepare("INSERT INTO lists (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(listId, "Anchor List", userId, Date.now())
      .run();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await db.exec("DELETE FROM task_completions");
    await db.exec("DELETE FROM todos");
    await db.exec("DELETE FROM lists");
  });

  it("overdue triage preserves recurrence_anchor_at and completion advances from anchor", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T08:00:00-08:00"));

    const dec1 = Date.parse("2026-12-01T09:00:00-08:00");
    const manager = new TodoManager(db, listId);
    const created = await manager.create("Pay rent", "none", dec1, undefined, "monthly", null, userId, userId);
    expect(created.recurrenceAnchorAt).toBe(dec1);

    const triageRes = await handleApiRequest(
      new Request("https://synx.test/api/v1/todos/reschedule-overdue", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-token",
        },
        body: JSON.stringify({ target: "today", timeZone: LA }),
      }),
      createProvider()
    );
    expect(triageRes?.status).toBe(200);

    const afterTriage = (await manager.list()).find((t) => t.id === created.id) ?? null;
    expect(afterTriage).not.toBeNull();
    expect(wall(afterTriage!.reminderAt!)).toBe("Dec 16, 2026, 09:00");
    expect(afterTriage!.recurrenceAnchorAt).toBe(dec1);

    const completed = await manager.setCompleted(created.id, true, {
      userId,
      timeZone: LA,
      canLogCompletion: true,
    });
    expect(completed.rescheduled).toBe(true);
    expect(wall(completed.todo.reminderAt!)).toBe("Jan 1, 2027, 09:00");
    expect(completed.todo.recurrenceAnchorAt).toBe(completed.todo.reminderAt);
  });

  it("PUT /api/v1/todos/:id respects updateRecurrenceAnchor false vs true and undoRepeatCompletion restores both", async () => {
    const dec1 = Date.parse("2026-12-01T09:00:00-08:00");
    const dec16 = Date.parse("2026-12-16T10:30:00-08:00");
    const dec20 = Date.parse("2026-12-20T09:00:00-08:00");
    const manager = new TodoManager(db, listId);
    const created = await manager.create("Monthly task", "none", dec1, undefined, "monthly", null, userId, userId);

    // Move this occurrence only -> anchor stays Dec 1
    const resOneOff = await handleApiRequest(
      new Request(`https://synx.test/api/v1/todos/${created.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-token",
        },
        body: JSON.stringify({ reminderAt: dec16, updateRecurrenceAnchor: false }),
      }),
      createProvider()
    );
    expect(resOneOff?.status).toBe(200);
    const bodyOneOff = (await resOneOff!.json()) as { todo: { reminderAt: number; recurrenceAnchorAt: number } };
    expect(bodyOneOff.todo.reminderAt).toBe(dec16);
    expect(bodyOneOff.todo.recurrenceAnchorAt).toBe(dec1);

    // Complete -> schedules Jan 1 from Dec 1 anchor
    const completed = await manager.setCompleted(created.id, true, {
      userId,
      timeZone: LA,
      canLogCompletion: true,
    });
    expect(wall(completed.todo.reminderAt!)).toBe("Jan 1, 2027, 09:00");
    expect(completed.todo.recurrenceAnchorAt).toBe(completed.todo.reminderAt);

    // Undo repeat completion -> restores Dec 16 reminderAt AND Dec 1 recurrenceAnchorAt
    const undoRes = await handleApiRequest(
      new Request(`https://synx.test/api/v1/todos/${created.id}/undo-repeat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-token",
        },
        body: JSON.stringify({ completionId: completed.completion!.id }),
      }),
      createProvider()
    );
    expect(undoRes?.status).toBe(200);
    const undoBody = (await undoRes!.json()) as { todo: { reminderAt: number; recurrenceAnchorAt: number } };
    expect(undoBody.todo.reminderAt).toBe(dec16);
    expect(undoBody.todo.recurrenceAnchorAt).toBe(dec1);

    // Update recurring schedule (updateRecurrenceAnchor: true) -> anchor moves to Dec 20
    const resSchedule = await handleApiRequest(
      new Request(`https://synx.test/api/v1/todos/${created.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-token",
        },
        body: JSON.stringify({ reminderAt: dec20, updateRecurrenceAnchor: true }),
      }),
      createProvider()
    );
    expect(resSchedule?.status).toBe(200);
    const bodySchedule = (await resSchedule!.json()) as { todo: { reminderAt: number; recurrenceAnchorAt: number } };
    expect(bodySchedule.todo.reminderAt).toBe(dec20);
    expect(bodySchedule.todo.recurrenceAnchorAt).toBe(dec20);
  });

  it("clears recurrence_anchor_at when recurrence becomes none or reminder is cleared, and initializes when becoming recurring", async () => {
    const dec1 = Date.parse("2026-12-01T09:00:00-08:00");
    const manager = new TodoManager(db, listId);
    const oneOff = await manager.create("One-off", "none", dec1, undefined, "none", null, userId, userId);
    expect(oneOff.recurrenceAnchorAt).toBeUndefined();

    // Becoming recurring initializes anchor = reminderAt
    const becameRecurring = await manager.updateFields(oneOff.id, { recurrence: "weekly" });
    expect(becameRecurring.recurrenceAnchorAt).toBe(dec1);

    // Clearing reminder clears anchor
    const clearedReminder = await manager.updateFields(oneOff.id, { reminderAt: null });
    expect(clearedReminder.recurrenceAnchorAt).toBeUndefined();

    // Setting reminder on recurring task initializes anchor
    const resetReminder = await manager.updateFields(oneOff.id, { reminderAt: dec1 });
    expect(resetReminder.recurrenceAnchorAt).toBe(dec1);

    // Setting recurrence to none clears anchor
    const becameNone = await manager.updateFields(oneOff.id, { recurrence: "none" });
    expect(becameNone.recurrenceAnchorAt).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import {
  classifySmartViewTask,
  getSmartViewBounds,
  getSmartViewCounts,
  groupSmartViewTasks,
  type SmartViewTask,
} from "../shared/smart-views";
import { fromWallClock } from "../shared/time-zone";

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
    // 2026-12-15 16:00:00 UTC is Dec 15 08:00 in LA, but Dec 16 01:00 in Tokyo
    const nowUtc = Date.UTC(2026, 11, 15, 16, 0, 0);
    const taskAtDec15_2300Utc = Date.UTC(2026, 11, 15, 23, 0, 0); // Dec 15 15:00 LA, Dec 16 08:00 Tokyo
    const task = makeTask("tz-task", { reminderAt: taskAtDec15_2300Utc });

    expect(classifySmartViewTask(task, nowUtc, "America/Los_Angeles")).toBe("today");
    expect(classifySmartViewTask(task, nowUtc, "Asia/Tokyo")).toBe("today");

    // Task at Dec 15 17:00 UTC (Dec 15 09:00 LA, Dec 16 02:00 Tokyo) when now is Dec 15 14:00 UTC (Dec 15 06:00 LA, Dec 15 23:00 Tokyo)
    const now2Utc = Date.UTC(2026, 11, 15, 14, 0, 0);
    const reminder2Utc = Date.UTC(2026, 11, 15, 17, 0, 0);
    const task2 = makeTask("tz-task-2", { reminderAt: reminder2Utc });
    expect(classifySmartViewTask(task2, now2Utc, "America/Los_Angeles")).toBe("today");
    expect(classifySmartViewTask(task2, now2Utc, "Asia/Tokyo")).toBe("upcoming");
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

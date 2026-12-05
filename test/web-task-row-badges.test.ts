import { describe, expect, it } from "vitest";
import {
  QUICK_REMINDER_PRESETS,
  getTaskDeleteConfirmMessage,
  getTaskDeleteLabel,
  getTaskRowBadges,
} from "../web/app/features/list/task-row-badges";

describe("web task-row-badges helper (#291)", () => {
  it("omits unset badges and renders only configured fields for parent tasks", () => {
    expect(
      getTaskRowBadges({
        priority: "none",
        durationMinutes: null,
        reminderAt: null,
        recurrence: "none",
      })
    ).toEqual([]);

    const badges = getTaskRowBadges({
      priority: "high",
      durationMinutes: 45,
      reminderAt: Date.now() + 30 * 60_000,
      reminderSent: false,
      recurrence: "biweekly",
    });

    expect(badges.map((b) => b.kind)).toEqual([
      "duration",
      "priority",
      "reminder",
      "recurrence",
    ]);
    expect(badges[0]).toMatchObject({
      testId: "task-badge-duration",
      label: "⏱ 45m",
      ariaLabel: "Duration: 45m — open details",
    });
    expect(badges[1]).toMatchObject({
      testId: "task-badge-priority",
      label: "High",
      ariaLabel: "Priority: High — open details",
      priority: "high",
    });
    expect(badges[2].testId).toBe("task-badge-reminder");
    expect(badges[2].title).toMatch(/^Reminder: /);
    expect(badges[3]).toMatchObject({
      testId: "task-badge-recurrence",
      label: "🔄 Bi-weekly",
      ariaLabel: "Repeat: Bi-weekly — open details",
    });
  });

  it("hides reminder and recurrence badges for subtasks while keeping priority and duration", () => {
    const subBadges = getTaskRowBadges(
      {
        priority: "medium",
        durationMinutes: 15,
        reminderAt: Date.now() + 60_000,
        recurrence: "every:3:days",
      },
      { isSubtask: true }
    );

    expect(subBadges.map((b) => b.kind)).toEqual(["duration", "priority"]);
    expect(subBadges[1].label).toBe("Med");
  });

  it("formats custom recurrence labels cleanly", () => {
    const badges = getTaskRowBadges({
      priority: "none",
      recurrence: "every:3:months",
    });
    expect(badges).toHaveLength(1);
    expect(badges[0].label).toBe("🔄 Every 3 months");
  });

  it("exposes shared-list approval delete wording and quick reminder presets", () => {
    expect(getTaskDeleteLabel(false)).toBe("Delete task");
    expect(getTaskDeleteLabel(true)).toBe("Request delete (owner must approve)");
    expect(
      getTaskDeleteConfirmMessage({
        isSubtask: false,
        hasSubtasks: true,
        deleteNeedsApproval: false,
      })
    ).toBe("Are you sure you want to delete this task and its subtasks?");
    expect(
      getTaskDeleteConfirmMessage({
        isSubtask: false,
        hasSubtasks: true,
        deleteNeedsApproval: true,
      })
    ).toBe("Request owner approval to delete this task?");

    expect(QUICK_REMINDER_PRESETS.map((p) => p.label)).toEqual([
      "+1m",
      "+5m",
      "+15m",
      "+30m",
      "+1h",
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { buildOpenInAppHref } from "../web/app/features/list/url-view-state";
import {
  OPEN_CALENDAR_URL,
  PICK_PINNED_LIST_URL,
  RESERVED_PATHS,
  buildCompleteTaskDeepLink,
  buildInviteDeepLink,
  buildListDeepLink,
  buildQuickAddDeepLink,
  buildSearchDeepLink,
  buildTabDeepLink,
  buildTaskDeepLink,
  buildTimerDeepLink,
  buildViewDeepLink,
  isValidDeepLinkDate,
  parseDeepLinkUrl,
} from "../shared/deep-link";

describe("shared/deep-link expanded suite (#475)", () => {
  describe("backward compatibility for legacy widget & app URLs", () => {
    it("preserves exact shapes for legacy list/task/widget URLs", () => {
      const id = "26f59db4-3add-4d77-8778-18629c01938e";
      expect(parseDeepLinkUrl(`synx://list/${id}`)).toEqual({
        listId: id,
        action: null,
      });
      expect(parseDeepLinkUrl(`synx://list/${id}?action=newTask`)).toEqual({
        listId: id,
        action: "newTask",
      });
      expect(parseDeepLinkUrl(`synx://list/${id}?task=task-1`)).toEqual({
        listId: id,
        taskId: "task-1",
        action: null,
      });
      expect(parseDeepLinkUrl(buildCompleteTaskDeepLink(id, "task-1"))).toEqual({
        listId: id,
        taskId: "task-1",
        action: "completeTask",
      });
      expect(parseDeepLinkUrl("synx://quick-add")).toEqual({
        listId: null,
        action: "newTask",
      });
      expect(parseDeepLinkUrl(`synx://quick-add?listId=${id}`)).toEqual({
        listId: id,
        action: "newTask",
      });
      expect(parseDeepLinkUrl(OPEN_CALENDAR_URL)).toEqual({
        listId: null,
        action: "openCalendar",
      });
      expect(parseDeepLinkUrl("synx://today")).toEqual({
        listId: null,
        action: "openCalendar",
      });
      expect(parseDeepLinkUrl(PICK_PINNED_LIST_URL)).toEqual({
        listId: null,
        action: "pickPinnedList",
      });
      expect(parseDeepLinkUrl("https://synx.christran.io/mobile/callback?code=abc")).toEqual({
        listId: null,
        action: null,
      });
    });

    it("supports https://synx.christran.io/pick-pinned-list for Android App Links", () => {
      expect(parseDeepLinkUrl("https://synx.christran.io/pick-pinned-list")).toEqual({
        listId: null,
        action: "pickPinnedList",
      });
    });
  });

  describe("core tabs", () => {
    it("parses tasks, lists, calendar, and settings tabs on both schemes", () => {
      expect(parseDeepLinkUrl("synx://tasks")).toEqual({
        listId: null,
        action: null,
        tab: "tasks",
      });
      expect(parseDeepLinkUrl("https://synx.christran.io/tasks")).toEqual({
        listId: null,
        action: null,
        tab: "tasks",
      });
      expect(parseDeepLinkUrl("synx://lists?archived=true")).toEqual({
        listId: null,
        action: null,
        tab: "lists",
        archived: true,
      });
      expect(parseDeepLinkUrl("synx://lists?action=newList")).toEqual({
        listId: null,
        action: "newList",
        tab: "lists",
      });
      expect(parseDeepLinkUrl("synx://calendar?date=2026-12-25")).toEqual({
        listId: null,
        action: "openCalendar",
        tab: "calendar",
        date: "2026-12-25",
      });
      expect(parseDeepLinkUrl("https://synx.christran.io/calendar?date=2026-12-25")).toEqual({
        listId: null,
        action: "openCalendar",
        tab: "calendar",
        date: "2026-12-25",
      });
      expect(parseDeepLinkUrl("synx://settings")).toEqual({
        listId: null,
        action: null,
        tab: "settings",
      });
    });

    it("parses settings sub-sections via path or query param and top-level aliases", () => {
      const sections = [
        "account",
        "appearance",
        "themes",
        "tasks",
        "notifications",
        "integrations",
        "calendar",
        "widgets",
        "about",
        "changelog",
        "privacy",
        "terms",
        "support",
        "sync",
        "backup",
      ] as const;

      for (const section of sections) {
        expect(parseDeepLinkUrl(`synx://settings/${section}`)).toEqual({
          listId: null,
          action: null,
          tab: "settings",
          settingsSection: section,
        });
        expect(parseDeepLinkUrl(`https://synx.christran.io/settings?section=${section}`)).toEqual({
          listId: null,
          action: null,
          tab: "settings",
          settingsSection: section,
        });
      }

      expect(parseDeepLinkUrl("synx://themes")).toEqual({
        listId: null,
        action: null,
        tab: "settings",
        settingsSection: "themes",
      });
      expect(parseDeepLinkUrl("https://synx.christran.io/changelog")).toEqual({
        listId: null,
        action: null,
        tab: "settings",
        settingsSection: "changelog",
      });
      // Unknown settings section is ignored cleanly
      expect(parseDeepLinkUrl("synx://settings/does-not-exist")).toEqual({
        listId: null,
        action: null,
        tab: "settings",
      });
    });
  });

  describe("smart views and insights", () => {
    it("parses all view/<kind> and direct routes", () => {
      const views = [
        "today",
        "upcoming",
        "overdue",
        "unscheduled",
        "completed",
        "priority",
        "insights",
        "inbox",
        "focus",
        "wishlist",
      ] as const;

      for (const view of views) {
        expect(parseDeepLinkUrl(`synx://view/${view}`)).toEqual({
          listId: null,
          action: null,
          view,
        });
        expect(parseDeepLinkUrl(`https://synx.christran.io/view/${view}`)).toEqual({
          listId: null,
          action: null,
          view,
        });
      }

      expect(parseDeepLinkUrl("synx://insights")).toEqual({
        listId: null,
        action: null,
        view: "insights",
      });
      expect(parseDeepLinkUrl("https://synx.christran.io/analytics")).toEqual({
        listId: null,
        action: null,
        view: "insights",
      });
      expect(parseDeepLinkUrl("synx://inbox")).toEqual({
        listId: null,
        action: null,
        view: "inbox",
      });
      expect(parseDeepLinkUrl("synx://focus")).toEqual({
        listId: null,
        action: null,
        view: "focus",
      });
      expect(parseDeepLinkUrl("synx://wishlist")).toEqual({
        listId: null,
        action: null,
        view: "wishlist",
      });
      expect(parseDeepLinkUrl("https://synx.christran.io/wishlists")).toEqual({
        listId: null,
        action: null,
        view: "wishlist",
      });
      expect(parseDeepLinkUrl("https://synx.christran.io/list-1?view=overdue&task=t-9")).toEqual({
        listId: "list-1",
        taskId: "t-9",
        action: null,
        view: "overdue",
      });
    });
  });

  describe("task, list, quick-add, search, timer, and future routes", () => {
    it("parses task actions on list/<id> and task/<id>", () => {
      for (const action of [
        "newTask",
        "completeTask",
        "toggleTimer",
        "reschedule",
        "editTask",
        "deleteTask",
      ] as const) {
        expect(
          parseDeepLinkUrl(`synx://list/list-1?task=t-1&action=${action}`)
        ).toEqual({
          listId: "list-1",
          taskId: "t-1",
          action,
        });
      }

      expect(
        parseDeepLinkUrl("synx://task/t-42?listId=list-9&action=editTask")
      ).toEqual({
        listId: "list-9",
        taskId: "t-42",
        action: "editTask",
      });
    });

    it("parses quick-add prefill fields and sanitizes invalid ones", () => {
      expect(
        parseDeepLinkUrl(
          "synx://quick-add?text=Buy%20milk&listId=list-1&due=2026-12-25&priority=HIGH&tags=errands,%20home,%20errands"
        )
      ).toEqual({
        listId: "list-1",
        action: "newTask",
        quickAdd: {
          text: "Buy milk",
          listId: "list-1",
          due: "2026-12-25",
          priority: "high",
          tags: ["errands", "home"],
        },
      });

      expect(
        parseDeepLinkUrl("synx://quick-add?due=2026-02-30&priority=urgent")
      ).toEqual({
        listId: null,
        action: "newTask",
      });
    });

    it("parses search, timer, plan, voice, notifications, reminders, and invite/join", () => {
      expect(parseDeepLinkUrl("synx://search?q=groceries")).toEqual({
        listId: null,
        action: null,
        feature: "search",
        query: "groceries",
      });
      expect(parseDeepLinkUrl("synx://timer?task=t-7&action=start")).toEqual({
        listId: null,
        taskId: "t-7",
        action: "startTimer",
        feature: "timer",
      });
      expect(parseDeepLinkUrl("synx://timer?task=t-7&action=stop")).toEqual({
        listId: null,
        taskId: "t-7",
        action: "stopTimer",
        feature: "timer",
      });
      expect(parseDeepLinkUrl("synx://timer?task=t-7&action=toggle")).toEqual({
        listId: null,
        taskId: "t-7",
        action: "toggleTimer",
        feature: "timer",
      });
      expect(parseDeepLinkUrl("synx://plan-day")).toEqual({
        listId: null,
        action: null,
        feature: "plan",
      });
      expect(parseDeepLinkUrl("synx://voice-add")).toEqual({
        listId: null,
        action: null,
        feature: "voice",
      });
      expect(parseDeepLinkUrl("synx://notifications")).toEqual({
        listId: null,
        action: null,
        feature: "notifications",
      });
      expect(parseDeepLinkUrl("synx://reminders")).toEqual({
        listId: null,
        action: null,
        feature: "reminders",
      });
      expect(parseDeepLinkUrl("synx://invite/tok_123")).toEqual({
        listId: null,
        action: null,
        inviteToken: "tok_123",
        inviteKind: "invite",
      });
      expect(parseDeepLinkUrl("https://synx.christran.io/join/tok_456")).toEqual({
        listId: null,
        action: null,
        inviteToken: "tok_456",
        inviteKind: "join",
      });
    });
  });

  describe("RESERVED_PATHS and validation", () => {
    it("never treats reserved route names as list IDs", () => {
      for (const path of RESERVED_PATHS) {
        const synxResult = parseDeepLinkUrl(`synx://${path}`);
        const webResult = parseDeepLinkUrl(`https://synx.christran.io/${path}`);
        expect(synxResult.listId).toBeNull();
        expect(webResult.listId).toBeNull();
      }
    });

    it("rejects invalid dates, actions, and malformed inputs cleanly", () => {
      expect(isValidDeepLinkDate("2026-12-25")).toBe(true);
      expect(isValidDeepLinkDate("2026-02-29")).toBe(false);
      expect(isValidDeepLinkDate("2026-13-01")).toBe(false);
      expect(isValidDeepLinkDate("not-a-date")).toBe(false);

      expect(parseDeepLinkUrl("synx://calendar?date=2026-02-30")).toEqual({
        listId: null,
        action: "openCalendar",
      });
      expect(parseDeepLinkUrl("synx://list/abc?action=bogusAction")).toEqual({
        listId: "abc",
        action: null,
      });
      expect(parseDeepLinkUrl("")).toEqual({ listId: null, action: null });
      expect(parseDeepLinkUrl(null)).toEqual({ listId: null, action: null });
      expect(parseDeepLinkUrl(undefined)).toEqual({ listId: null, action: null });
    });
  });

  describe("typed URL builders", () => {
    it("round-trips built URLs for both synx:// and https://", () => {
      expect(
        parseDeepLinkUrl(
          buildListDeepLink("list-1", {
            view: "insights",
            taskId: "t-1",
            scheme: "synx",
          })
        )
      ).toEqual({
        listId: "list-1",
        taskId: "t-1",
        view: "insights",
        action: null,
      });

      expect(
        buildListDeepLink("list-1", {
          view: "overdue",
          taskId: "t-1",
          scheme: "https",
        })
      ).toBe("https://synx.christran.io/list/list-1?view=overdue&task=t-1");

      expect(
        parseDeepLinkUrl(
          buildTaskDeepLink("t-9", { listId: "list-2", action: "reschedule" })
        )
      ).toEqual({
        listId: "list-2",
        taskId: "t-9",
        action: "reschedule",
      });

      expect(parseDeepLinkUrl(buildViewDeepLink("upcoming"))).toEqual({
        listId: null,
        action: null,
        view: "upcoming",
      });

      expect(
        parseDeepLinkUrl(buildTabDeepLink("lists", { archived: true, action: "newList" }))
      ).toEqual({
        listId: null,
        action: "newList",
        tab: "lists",
        archived: true,
      });

      expect(
        parseDeepLinkUrl(buildTabDeepLink("calendar", { date: "2026-12-31" }))
      ).toEqual({
        listId: null,
        action: "openCalendar",
        tab: "calendar",
        date: "2026-12-31",
      });

      expect(
        parseDeepLinkUrl(buildTabDeepLink("settings", { section: "themes" }))
      ).toEqual({
        listId: null,
        action: null,
        tab: "settings",
        settingsSection: "themes",
      });

      expect(
        parseDeepLinkUrl(
          buildQuickAddDeepLink({
            text: "Plan trip",
            listId: "list-3",
            due: "2026-12-28",
            priority: "medium",
            tags: ["travel", "fun"],
          })
        )
      ).toEqual({
        listId: "list-3",
        action: "newTask",
        quickAdd: {
          text: "Plan trip",
          listId: "list-3",
          due: "2026-12-28",
          priority: "medium",
          tags: ["travel", "fun"],
        },
      });

      expect(parseDeepLinkUrl(buildSearchDeepLink("milk"))).toEqual({
        listId: null,
        action: null,
        feature: "search",
        query: "milk",
      });

      expect(
        parseDeepLinkUrl(buildTimerDeepLink({ taskId: "t-5", action: "toggle" }))
      ).toEqual({
        listId: null,
        taskId: "t-5",
        action: "toggleTimer",
        feature: "timer",
      });

      expect(
        parseDeepLinkUrl(buildInviteDeepLink("abc-token", { kind: "invite", scheme: "https" }))
      ).toEqual({
        listId: null,
        action: null,
        inviteToken: "abc-token",
        inviteKind: "invite",
      });
    });
  });

  describe("Web Open in App handoff (buildOpenInAppHref)", () => {
    it("uses view deep links for Smart Views and Time Insights when no task is open", () => {
      expect(
        buildOpenInAppHref({
          activeListId: "list-1",
          activeSmartView: "today",
          activeTimeInsights: false,
          detailsTodoId: null,
        })
      ).toBe("synx://view/today");

      expect(
        buildOpenInAppHref({
          activeListId: "list-1",
          activeSmartView: null,
          activeTimeInsights: true,
          detailsTodoId: null,
        })
      ).toBe("synx://view/insights");
    });

    it("preserves list, view, and task when a task details modal is open", () => {
      expect(
        buildOpenInAppHref({
          activeListId: "list-1",
          activeSmartView: "overdue",
          activeTimeInsights: false,
          detailsTodoId: "task-9",
        })
      ).toBe("synx://list/list-1?view=overdue&task=task-9");

      expect(
        buildOpenInAppHref({
          activeListId: "list-1",
          activeSmartView: null,
          activeTimeInsights: false,
          detailsTodoId: "task-9",
        })
      ).toBe("synx://list/list-1?task=task-9");
    });

    it("falls back to active list or tasks tab when no view or task is active", () => {
      expect(
        buildOpenInAppHref({
          activeListId: "list-1",
          activeSmartView: null,
          activeTimeInsights: false,
          detailsTodoId: null,
        })
      ).toBe("synx://list/list-1");

      expect(
        buildOpenInAppHref({
          activeListId: null,
          activeSmartView: null,
          activeTimeInsights: false,
          detailsTodoId: null,
        })
      ).toBe("synx://tasks");
    });
  });
});

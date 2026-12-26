import { describe, expect, it } from "vitest";
import deepLinkRoutingRaw from "../mobile/src/navigation/useDeepLinkRouting.ts?raw";
import { parseDeepLinkUrl } from "../shared/deep-link";

describe("useDeepLinkRouting deep-link routing & cold-start pending resolution (#475)", () => {
  const routingSrc = deepLinkRoutingRaw.replace(/\r\n/g, "\n");

  it("switches to the lists tab when a list+view deep link opens Smart View or Time Insights", () => {
    expect(routingSrc).toContain(
      'setActiveSmartView(null);\n        setActiveTimeInsights(true);\n        switchToTab("lists", { resetHistory: ctx.resetHistory });'
    );
    expect(routingSrc).toContain(
      'setActiveTimeInsights(false);\n        setActiveSmartView(view);\n        switchToTab("lists", { resetHistory: ctx.resetHistory });'
    );
    expect(parseDeepLinkUrl("synx://list/list-1?view=today")).toEqual({
      listId: "list-1",
      view: "today",
      action: null,
    });
  });

  it("queues and resolves pending cold-start requests for timer, task-only, and wishlist links", () => {
    expect(routingSrc).toContain("pendingTimerTaskRequest");
    expect(routingSrc).toContain("pendingTaskOnlyRequest");
    expect(routingSrc).toContain("pendingWishlistRequest");
    expect(routingSrc).toContain("setPendingTimerTaskRequest({");
    expect(routingSrc).toContain("setPendingTaskOnlyRequest({");
    expect(routingSrc).toContain("setPendingWishlistRequest({");
    expect(routingSrc).toContain(
      "if (!pendingTimerTaskRequest || !userId || smartViewsLoading) return;"
    );
    expect(routingSrc).toContain(
      "if (!pendingTaskOnlyRequest || !userId || smartViewsLoading) return;"
    );
    expect(routingSrc).toContain(
      "if (!pendingWishlistRequest || !userId || !allListsFetched) return;"
    );
  });
});

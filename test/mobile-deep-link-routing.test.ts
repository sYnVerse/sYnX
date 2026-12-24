import { describe, expect, it } from "vitest";
import bottomTabNavigatorRaw from "../mobile/src/navigation/BottomTabNavigator.tsx?raw";
import { parseDeepLinkUrl } from "../shared/deep-link";

describe("BottomTabNavigator deep-link routing & cold-start pending resolution (#475)", () => {
  const navigatorSrc = bottomTabNavigatorRaw.replace(/\r\n/g, "\n");

  it("switches to the lists tab when a list+view deep link opens Smart View or Time Insights", () => {
    expect(navigatorSrc).toContain(
      "setActiveSmartView(null);\n          setActiveTimeInsights(true);\n          switchTabWithRefreshRef.current(\"lists\", { recordHistory });"
    );
    expect(navigatorSrc).toContain(
      "setActiveTimeInsights(false);\n          setActiveSmartView(parsed.view);\n          switchTabWithRefreshRef.current(\"lists\", { recordHistory });"
    );
    expect(parseDeepLinkUrl("synx://list/list-1?view=today")).toEqual({
      listId: "list-1",
      view: "today",
      action: null,
    });
  });

  it("queues and resolves pending cold-start requests for timer, task-only, and wishlist links", () => {
    expect(navigatorSrc).toContain("pendingTimerTaskRequest");
    expect(navigatorSrc).toContain("pendingTaskOnlyRequest");
    expect(navigatorSrc).toContain("pendingWishlistRequest");
    expect(navigatorSrc).toContain("setPendingTimerTaskRequest({");
    expect(navigatorSrc).toContain("setPendingTaskOnlyRequest({");
    expect(navigatorSrc).toContain("setPendingWishlistRequest({");
    expect(navigatorSrc).toContain(
      "if (!pendingTimerTaskRequest || !user?.userId || smartViewsLoading) return;"
    );
    expect(navigatorSrc).toContain(
      "if (!pendingTaskOnlyRequest || !user?.userId || smartViewsLoading) return;"
    );
    expect(navigatorSrc).toContain(
      "if (!pendingWishlistRequest || !user?.userId || !allListsFetched) return;"
    );
  });
});

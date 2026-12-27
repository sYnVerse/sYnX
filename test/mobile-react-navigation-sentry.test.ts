import { beforeEach, describe, expect, it, vi } from "vitest";
import appSource from "../mobile/App.tsx?raw";

const navMockState = vi.hoisted(() => {
  const ref = {
    isReady: vi.fn(() => true),
    navigate: vi.fn(),
    resetRoot: vi.fn(),
    getCurrentRoute: vi.fn(() => ({ name: "tasks" })),
    goBack: vi.fn(),
    canGoBack: vi.fn(() => false),
  };
  return { ref };
});

vi.mock("@react-navigation/native", () => ({
  createNavigationContainerRef: () => navMockState.ref,
}));

import {
  TAB_ROUTES,
  buildTabResetState,
  isTabRouteName,
  mapDeepLinkSettingsSection,
  navigateToTab,
  navigationRef,
  resolveDeepLinkTabTarget,
} from "../mobile/src/navigation/navigationRoutes";
import { parseDeepLinkUrl } from "../shared/deep-link";

describe("React Navigation route helpers and dispatch", () => {
  beforeEach(() => {
    navMockState.ref.isReady.mockReset().mockReturnValue(true);
    navMockState.ref.navigate.mockReset();
    navMockState.ref.resetRoot.mockReset();
  });

  it("exports the four core tab routes and validates route names", () => {
    expect(TAB_ROUTES).toEqual(["tasks", "calendar", "lists", "settings"]);
    for (const route of TAB_ROUTES) {
      expect(isTabRouteName(route)).toBe(true);
    }
    expect(isTabRouteName("profile")).toBe(false);
    expect(isTabRouteName(undefined)).toBe(false);
  });

  it("navigates via navigationRef when ready and resets root on cold-start", () => {
    const onBeforeNavigate = vi.fn();

    expect(
      navigateToTab({ tab: "calendar", onBeforeNavigate })
    ).toBe(true);
    expect(onBeforeNavigate).toHaveBeenCalledWith("calendar");
    // oxlint-disable-next-line typescript/unbound-method
    expect(navigationRef.navigate).toHaveBeenCalledWith("calendar");
    // oxlint-disable-next-line typescript/unbound-method
    expect(navigationRef.resetRoot).not.toHaveBeenCalled();

    expect(
      navigateToTab({ tab: "lists", resetHistory: true, onBeforeNavigate })
    ).toBe(true);
    // oxlint-disable-next-line typescript/unbound-method
    expect(navigationRef.resetRoot).toHaveBeenCalledWith(buildTabResetState("lists"));
  });

  it("invokes onBeforeNavigate and returns false when navigationRef is not ready", () => {
    navMockState.ref.isReady.mockReturnValue(false);
    const onBeforeNavigate = vi.fn();

    expect(
      navigateToTab({ tab: "settings", resetHistory: true, onBeforeNavigate })
    ).toBe(false);
    expect(onBeforeNavigate).toHaveBeenCalledWith("settings");
    // oxlint-disable-next-line typescript/unbound-method
    expect(navigationRef.navigate).not.toHaveBeenCalled();
    // oxlint-disable-next-line typescript/unbound-method
    expect(navigationRef.resetRoot).not.toHaveBeenCalled();
  });

  it("maps deep-link routes and settings sections to typed navigator targets", () => {
    expect(mapDeepLinkSettingsSection("sync")).toBe("integrations");
    expect(mapDeepLinkSettingsSection("appearance")).toBe("appearance");
    expect(mapDeepLinkSettingsSection("privacy")).toBe("about");

    expect(resolveDeepLinkTabTarget(parseDeepLinkUrl("synx://pick-pinned-list"))).toEqual({
      tab: "lists",
    });
    expect(resolveDeepLinkTabTarget(parseDeepLinkUrl("synx://settings/calendar"))).toEqual({
      tab: "settings",
      settingsSection: "integrations",
    });
    expect(resolveDeepLinkTabTarget(parseDeepLinkUrl("synx://reminders"))).toEqual({
      tab: "settings",
      settingsSection: "notifications",
    });
    expect(resolveDeepLinkTabTarget(parseDeepLinkUrl("synx://tasks"))).toEqual({
      tab: "tasks",
    });
  });
});

describe("mobile/App.tsx Sentry React Navigation integration wiring", () => {
  it("configures reactNavigationIntegration with TTID and registers navigationRef onReady", () => {
    expect(appSource).toContain("Sentry.reactNavigationIntegration({");
    expect(appSource).toContain("enableTimeToInitialDisplay: true");
    expect(appSource).toContain("integrations: [navigationIntegration]");
    expect(appSource).toContain(
      "navigationIntegration.registerNavigationContainer(navigationRef)"
    );
    expect(appSource).toContain("<BottomTabNavigator onNavigationReady={handleNavigationReady} />");
  });

  it("keeps Sentry.wrap(App) and PII scrubbing intact", () => {
    expect(appSource).toContain("sendDefaultPii: false");
    expect(appSource).toContain("beforeBreadcrumb: scrubBreadcrumb");
    expect(appSource).toContain("beforeSend: scrubEvent");
    expect(appSource).toContain("export default Sentry.wrap(App);");
  });
});

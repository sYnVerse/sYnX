import { test, expect } from "@playwright/test";
import { suppressWhatsNew, waitForHydration } from "./helpers";

test.describe("URL-synced Smart View & Time Insights history (#474)", () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test("syncs ?view= across Back/Forward navigation and preserves view on reload", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForHydration(page);

    const listUrl = new URL(page.url());
    expect(listUrl.searchParams.get("view")).toBeNull();

    // 1. Open Today Smart View
    await page.getByTestId("sidebar-smart-view-today").click();
    await expect(page.getByTestId("smart-view-panel-today")).toBeVisible();
    await expect(page).toHaveURL(/([?&])view=today(&|$)/);

    // 2. Reload on ?view=today preserves Today Smart View
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId("smart-view-panel-today")).toBeVisible();
    await expect(page).toHaveURL(/([?&])view=today(&|$)/);

    // 3. Open Time Insights
    await page.getByTestId("sidebar-time-insights").click();
    await expect(page.getByTestId("time-insights-panel")).toBeVisible();
    await expect(page).toHaveURL(/([?&])view=insights(&|$)/);

    // 4. Reload on ?view=insights preserves Time Insights
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId("time-insights-panel")).toBeVisible();
    await expect(page).toHaveURL(/([?&])view=insights(&|$)/);

    // 5. Browser Back -> Today Smart View
    await page.goBack();
    await expect(page.getByTestId("smart-view-panel-today")).toBeVisible();
    await expect(page.getByTestId("time-insights-panel")).not.toBeVisible();
    await expect(page).toHaveURL(/([?&])view=today(&|$)/);

    // 6. Browser Back -> List
    await page.goBack();
    await expect(page.getByTestId("smart-view-panel-today")).not.toBeVisible();
    await expect(page.getByTestId("time-insights-panel")).not.toBeVisible();
    expect(new URL(page.url()).searchParams.get("view")).toBeNull();

    // 7. Browser Forward -> Today Smart View
    await page.goForward();
    await expect(page.getByTestId("smart-view-panel-today")).toBeVisible();
    await expect(page).toHaveURL(/([?&])view=today(&|$)/);

    // 8. Switch to Upcoming Smart View and verify direct reload
    await page.getByTestId("sidebar-smart-view-upcoming").click();
    await expect(page.getByTestId("smart-view-panel-upcoming")).toBeVisible();
    await expect(page).toHaveURL(/([?&])view=upcoming(&|$)/);
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId("smart-view-panel-upcoming")).toBeVisible();
  });

  test("preserves unrelated query parameters and #hash fragments across ?view= navigation and Back/Forward", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForHydration(page);

    const baseListUrl = new URL(page.url());
    const seededUrl = `${baseListUrl.pathname}?task=keep-me&foo=bar#section-notes`;
    await page.goto(seededUrl);
    await waitForHydration(page);

    // Navigate to Today Smart View
    await page.getByTestId("sidebar-smart-view-today").click();
    await expect(page.getByTestId("smart-view-panel-today")).toBeVisible();
    let current = new URL(page.url());
    expect(current.searchParams.get("view")).toBe("today");
    expect(current.searchParams.get("task")).toBe("keep-me");
    expect(current.searchParams.get("foo")).toBe("bar");
    expect(current.hash).toBe("#section-notes");

    // Navigate to Time Insights
    await page.getByTestId("sidebar-time-insights").click();
    await expect(page.getByTestId("time-insights-panel")).toBeVisible();
    current = new URL(page.url());
    expect(current.searchParams.get("view")).toBe("insights");
    expect(current.searchParams.get("task")).toBe("keep-me");
    expect(current.searchParams.get("foo")).toBe("bar");
    expect(current.hash).toBe("#section-notes");

    // Reload deep-linked ?view=insights with query params and hash
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId("time-insights-panel")).toBeVisible();
    current = new URL(page.url());
    expect(current.searchParams.get("view")).toBe("insights");
    expect(current.searchParams.get("task")).toBe("keep-me");
    expect(current.searchParams.get("foo")).toBe("bar");
    expect(current.hash).toBe("#section-notes");

    // Back -> Today Smart View with params and hash preserved
    await page.goBack();
    await expect(page.getByTestId("smart-view-panel-today")).toBeVisible();
    current = new URL(page.url());
    expect(current.searchParams.get("view")).toBe("today");
    expect(current.searchParams.get("task")).toBe("keep-me");
    expect(current.searchParams.get("foo")).toBe("bar");
    expect(current.hash).toBe("#section-notes");

    // Back -> List with ?view= removed and params + hash preserved
    await page.goBack();
    await expect(page.getByTestId("smart-view-panel-today")).not.toBeVisible();
    current = new URL(page.url());
    expect(current.searchParams.get("view")).toBeNull();
    expect(current.searchParams.get("task")).toBe("keep-me");
    expect(current.searchParams.get("foo")).toBe("bar");
    expect(current.hash).toBe("#section-notes");

    // Forward -> Today Smart View with params and hash preserved
    await page.goForward();
    await expect(page.getByTestId("smart-view-panel-today")).toBeVisible();
    current = new URL(page.url());
    expect(current.searchParams.get("view")).toBe("today");
    expect(current.searchParams.get("task")).toBe("keep-me");
    expect(current.searchParams.get("foo")).toBe("bar");
    expect(current.hash).toBe("#section-notes");
  });
});

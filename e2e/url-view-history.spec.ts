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
  });
});

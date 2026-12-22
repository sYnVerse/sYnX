import { test, expect } from "@playwright/test";
import { addTask, gotoGuestList, suppressWhatsNew } from "./helpers";

test.describe("Mobile web list view declutter (#493)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test("shows first task above the fold and supports compact mobile search, sort, and select controls", async ({
    page,
  }) => {
    await gotoGuestList(page);

    await addTask(page, "Buy coffee beans");
    await addTask(page, "Reply to Sarah");
    await addTask(page, "Book dentist appointment");

    // Blur composer so the mobile default collapsed state is measured.
    await page.getByPlaceholder("What needs to be done?").blur();

    // 1. Composer secondary options are hidden by default on mobile; options toggle reveals them.
    const prioritySelect = page.locator("form select");
    await expect(prioritySelect).not.toBeVisible();
    await expect(page.getByTestId("mobile-composer-options-toggle")).toBeVisible();

    // 2. First task item starts comfortably inside the top half of the 844px mobile viewport.
    const firstTask = page.locator("li").first();
    await expect(firstTask).toBeVisible();
    const firstTaskBox = await firstTask.boundingBox();
    expect(firstTaskBox).not.toBeNull();
    expect(firstTaskBox!.y).toBeLessThan(422);

    // 3. Tapping mobile Search toggle reveals the search input, focuses it, and filters tasks.
    const searchInput = page.getByPlaceholder("Search tasks...");
    await expect(searchInput).not.toBeVisible();
    await page.getByTestId("mobile-toolbar-search-toggle").click();
    await expect(searchInput).toBeVisible();
    await expect(searchInput).toBeFocused();

    await searchInput.fill("coffee");
    await expect(page.locator("li", { hasText: "Buy coffee beans" })).toBeVisible();
    await expect(page.locator("li", { hasText: "Reply to Sarah" })).not.toBeVisible();
    await searchInput.fill("");
    await page.getByTestId("mobile-toolbar-search-toggle").click();
    await expect(searchInput).not.toBeVisible();

    // 4. Tapping mobile Sort & Actions menu changes sort order, switches back to Manual, and enters Select mode.
    const moreToggle = page.getByTestId("mobile-toolbar-more-toggle");
    await moreToggle.click();

    const sortSelect = page.getByLabel("Sort by");
    await expect(sortSelect).toBeVisible();
    await sortSelect.selectOption("priority");
    await expect(sortSelect).toHaveValue("priority");
    await expect(page.getByTestId("mobile-toolbar-more-indicator")).toBeVisible();

    await page.getByTestId("switch-to-manual-sort").click();
    await moreToggle.click();
    await expect(page.getByLabel("Sort by")).toHaveValue("manual");

    await page.getByTestId("list-select-mode-toggle").click();
    await expect(page.getByTestId("list-selection-controls")).toBeVisible();
    await page.getByTestId("list-select-mode-cancel").click();
    await expect(page.getByTestId("list-selection-controls")).not.toBeVisible();
  });
});

test.describe("Mobile landscape list view declutter (#493)", () => {
  test.use({ viewport: { width: 915, height: 412 } });

  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test("collapses sidebar, preserves unclipped header, and keeps compact toolbar and first task accessible", async ({
    page,
  }) => {
    await gotoGuestList(page);

    await addTask(page, "Landscape task 1");
    await addTask(page, "Landscape task 2");
    await page.getByPlaceholder("What needs to be done?").blur();

    // 1. Permanent sidebar collapses into drawer; compact top bar is visible.
    await expect(page.getByTestId("mobile-topbar")).toBeVisible();

    // 2. List header is never clipped or squashed vertically.
    const header = page.getByTestId("list-header");
    await expect(header).toBeVisible();
    const headerBox = await header.boundingBox();
    expect(headerBox).not.toBeNull();
    expect(headerBox!.height).toBeGreaterThanOrEqual(52);
    await expect(header.getByRole("heading", { name: "My Tasks" })).toBeVisible();
    await expect(header.locator(".progress-ring-label")).toBeVisible();

    // 3. Compact toolbar and single-row composer are active on short landscape viewport.
    await expect(page.getByTestId("mobile-composer-options-toggle")).toBeVisible();
    await expect(page.getByTestId("mobile-toolbar-search-toggle")).toBeVisible();
    await expect(page.getByTestId("mobile-toolbar-more-toggle")).toBeVisible();
    await expect(page.getByPlaceholder("Search tasks...")).not.toBeVisible();

    // 4. First task is visible within the 412px landscape viewport.
    const firstTask = page.locator("li").first();
    await expect(firstTask).toBeVisible();
    const firstTaskBox = await firstTask.boundingBox();
    expect(firstTaskBox).not.toBeNull();
    expect(firstTaskBox!.y).toBeLessThan(412);
  });
});

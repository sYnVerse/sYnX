import { test, expect } from "@playwright/test";
import { addTask, gotoGuestList, suppressWhatsNew } from "./helpers";

test.describe("Web Christmas ('Winter Night') theme", () => {
  test("enables Christmas theme from What's New CTA, persists across reloads, and toggles festive animations", async ({ page }) => {
    await gotoGuestList(page);

    // What's New modal opens automatically on first visit for v7.4.0
    const enableBtn = page.getByTestId("whats-new-enable-christmas");
    await expect(enableBtn).toBeVisible();
    await enableBtn.click();

    await expect(page.locator("html")).toHaveAttribute("data-theme", "christmas");
    await expect(page.getByTestId("whats-new-christmas-active")).toBeVisible();
    await page.getByRole("button", { name: "Got it!" }).click();

    await expect(page.getByTestId("christmas-snow-overlay")).toBeVisible();
    await expect(page.getByTestId("christmas-snow-overlay")).toHaveAttribute("data-paused", "false");
    await expect(page.getByTestId("christmas-sleigh-glide")).toBeVisible();
    await expect(page.getByTestId("christmas-snowman")).toBeVisible();

    // Completing a guest task triggers the snowman bounce
    await addTask(page, "Wrap holiday gifts");
    const taskRow = page.locator("li", { hasText: "Wrap holiday gifts" });
    await taskRow.locator("button[type='submit']").first().click();
    await expect(page.getByTestId("christmas-snowman")).toHaveAttribute("data-bouncing", "true");

    // Persistence across reload
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "christmas");
    await expect(page.getByTestId("christmas-snow-overlay")).toBeVisible();

    // Toggle Festive animations off in Settings / Profile modal
    await page.getByTitle("Guest Statistics & Themes").click();
    const toggle = page.getByTestId("festive-animations-toggle");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");

    await expect(page.getByTestId("christmas-snow-overlay")).toHaveCount(0);
    await expect(page.getByTestId("christmas-sleigh-glide")).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId("christmas-snow-overlay")).toHaveCount(0);
  });

  test("disables festive animations when prefers-reduced-motion is reduce", async ({ page }) => {
    await suppressWhatsNew(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await gotoGuestList(page);

    await page.getByTitle("Guest Statistics & Themes").click();
    await page.getByTestId("theme-option-christmas").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "christmas");

    await expect(page.getByText(/OS Reduce Motion is enabled/i)).toBeVisible();
    await expect(page.getByTestId("christmas-snow-overlay")).toHaveCount(0);
    await expect(page.getByTestId("christmas-sleigh-glide")).toHaveCount(0);
  });
});

import { test, expect } from "@playwright/test";
import {
  addTask,
  createTestUser,
  gotoGuestList,
  signInAs,
  suppressWhatsNew,
  waitForHydration,
} from "./helpers";

test.describe("Web Selection Mode & Floating Bulk Action Bar (#397, #447)", () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test("signed-in List View: Select button, Shift+Click range, Escape, Reschedule, Move, Complete with SubtaskCompletionModal, and Bulk Delete Undo + Expiry", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const user = createTestUser("bulk_list");
    await signInAs(page, user);
    const primaryListUrl = page.url();

    await addTask(page, "Alpha task");
    await addTask(page, "Beta task");
    await addTask(page, "Gamma task");
    await addTask(page, "Parent task");

    // Create a second list for bulk move, then return to primary list
    await page.getByRole("button", { name: "Create New List" }).click();
    await page.locator("#create-list-name").fill("Destination List");
    await page.getByRole("button", { name: "Create List", exact: true }).click();
    await expect(page.locator("aside").getByText("Destination List")).toBeVisible();

    await page.goto(primaryListUrl);
    await waitForHydration(page);
    await expect(page.locator("li", { hasText: "Alpha task" })).toBeVisible();

    // Add a subtask to "Parent task"
    const parentRow = page.locator("li", { hasText: "Parent task" }).first();
    await parentRow.getByTitle("Add Subtask").click();
    await page.getByPlaceholder("New subtask name...").fill("Child subtask");
    await page.getByRole("button", { name: "Add", exact: true }).last().click();
    await expect(page.locator("li", { hasText: "Child subtask" })).toBeVisible();

    // 1. Enter Selection Mode via Select button and exit with Escape
    await page.getByTestId("list-select-mode-toggle").click();
    await expect(page.getByTestId("list-selection-controls")).toBeVisible();

    // Verify completion checkboxes & per-row action controls are replaced by selection checkboxes
    await expect(parentRow.getByRole("checkbox")).toBeVisible();
    await expect(parentRow.getByTestId("task-more-actions")).toHaveCount(0);
    await expect(parentRow.getByTestId("task-timer-start")).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("list-selection-controls")).not.toBeVisible();
    await expect(parentRow.getByTestId("task-more-actions")).toBeVisible();

    // 2. Enter Selection Mode via Ctrl/Cmd+Click, then Shift+Click range select (from Gamma task to Alpha task)
    const gammaRow = page.locator("li", { hasText: "Gamma task" }).first();
    const alphaRow = page.locator("li", { hasText: "Alpha task" }).first();
    const modKey = process.platform === "darwin" ? "Meta" : "Control";
    await gammaRow.click({ modifiers: [modKey] });
    await expect(page.getByTestId("bulk-action-bar")).toBeVisible();
    await expect(page.getByTestId("bulk-selected-count")).toHaveText("1 selected");

    await alphaRow.click({ modifiers: ["Shift"] });
    await expect(page.getByTestId("bulk-selected-count")).toHaveText("3 selected");

    // 3. Bulk Reschedule to Tomorrow
    await page.getByTestId("bulk-action-reschedule").click();
    await page.getByTestId("bulk-reschedule-tomorrow").click();
    await expect(page.getByTestId("bulk-action-bar")).not.toBeVisible();
    await expect(page.locator('[role="status"]', { hasText: /Rescheduled 3 tasks/i })).toBeVisible();

    // 4. Bulk Move "Alpha task" to "Destination List"
    await page.getByTestId("list-select-mode-toggle").click();
    await page.locator("li", { hasText: "Alpha task" }).first().click();
    await expect(page.getByTestId("bulk-action-bar")).toBeVisible();
    await page.getByTestId("bulk-action-move").click();
    await page.locator('[data-testid^="bulk-move-list-"]', { hasText: "Destination List" }).click();
    await expect(page.locator("li", { hasText: "Alpha task" })).not.toBeVisible();
    await expect(page.locator('[role="status"]', { hasText: /Moved 1 task/i })).toBeVisible();

    // 5. Bulk Complete "Parent task" + "Beta task" -> triggers SubtaskCompletionModal
    await parentRow.click({ modifiers: [modKey] });
    await page.locator("li", { hasText: "Beta task" }).first().click();
    await expect(page.getByTestId("bulk-selected-count")).toHaveText("2 selected");
    await page.getByTestId("bulk-action-complete").click();

    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "Yes, complete all" }).click();
    await expect(page.getByRole("dialog")).not.toBeVisible();
    await expect(page.locator('[role="status"]', { hasText: /Completed 2 tasks/i })).toBeVisible();

    // 6. Bulk Delete with Undo -> tasks restored and still present after reload
    await gammaRow.click({ modifiers: [modKey] });
    await page.getByTestId("bulk-action-delete").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByTestId("bulk-delete-confirm").click();

    // Optimistically hidden + Undo toast visible
    await expect(page.locator("li", { hasText: "Gamma task" })).not.toBeVisible();
    const undoBtn = page.getByTestId("toast-undo-bulk-delete");
    await expect(undoBtn).toBeVisible();
    await undoBtn.click();

    await expect(page.locator("li", { hasText: "Gamma task" })).toBeVisible();
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator("li", { hasText: "Gamma task" })).toBeVisible();

    // 7. Bulk Delete again -> let 5s timer expire -> stays gone after reload
    await page.locator("li", { hasText: "Gamma task" }).first().click({ modifiers: [modKey] });
    await page.getByTestId("bulk-action-delete").click();
    await page.getByTestId("bulk-delete-confirm").click();
    await expect(page.locator("li", { hasText: "Gamma task" })).not.toBeVisible();

    // Wait for the 5-second Undo window to expire and flush
    await page.waitForTimeout(5800);
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator("li", { hasText: "Gamma task" })).not.toBeVisible();
  });

  test("signed-in Smart View (Today): select multiple tasks across lists and bulk complete", async ({
    page,
  }) => {
    const user = createTestUser("bulk_smart");
    await signInAs(page, user);

    // Create two lists with tasks due Today (using bulk reschedule -> Today for reliability)
    await addTask(page, "Smart item one");
    await page.getByTestId("list-select-mode-toggle").click();
    await page.locator("li", { hasText: "Smart item one" }).first().click();
    await page.getByTestId("bulk-action-reschedule").click();
    await page.getByTestId("bulk-reschedule-today").click();
    await expect(page.locator('[role="status"]', { hasText: /Rescheduled 1 task/i })).toBeVisible();

    await page.getByRole("button", { name: "Create New List" }).click();
    await page.locator("#create-list-name").fill("Second List");
    await page.getByRole("button", { name: "Create List", exact: true }).click();
    await expect(page.locator("aside").getByText("Second List")).toBeVisible();
    await page.locator("aside nav").getByText("Second List").first().click();

    await addTask(page, "Smart item two");
    await page.getByTestId("list-select-mode-toggle").click();
    await page.locator("li", { hasText: "Smart item two" }).first().click();
    await page.getByTestId("bulk-action-reschedule").click();
    await page.getByTestId("bulk-reschedule-today").click();
    await expect(page.locator('[role="status"]', { hasText: /Rescheduled 1 task/i })).toBeVisible();

    // Open Today Smart View
    await page.getByTestId("sidebar-smart-view-today").click();
    await expect(page.getByTestId("smart-view-panel-today")).toBeVisible();
    await expect(page.getByText("Smart item one")).toBeVisible();
    await expect(page.getByText("Smart item two")).toBeVisible();

    // Enter Selection Mode via Select button, Select All, and Complete
    await page.getByTestId("smart-view-select-mode-toggle").click();
    await page.getByTestId("smart-view-select-all").click();
    await expect(page.getByTestId("bulk-selected-count")).toHaveText("2 selected");

    await page.getByTestId("bulk-action-complete").click();
    await expect(page.getByTestId("smart-view-empty-today")).toBeVisible();
  });

  test("Guest Mode: Selection Mode, bulk complete, bulk move, and bulk delete Undo + confirmed expiry", async ({
    page,
  }) => {
    await gotoGuestList(page);

    await page.getByRole("button", { name: "Create New List" }).click();
    await page.locator("#create-list-name").fill("Guest Target");
    await page.getByRole("button", { name: "Create List", exact: true }).click();
    await expect(page.locator("aside").getByText("Guest Target")).toBeVisible();

    await page.locator("aside nav").getByText("My Tasks").first().click();

    await addTask(page, "Guest one");
    await addTask(page, "Guest two");
    await addTask(page, "Guest three");

    // Bulk complete Guest one
    await page.getByTestId("list-select-mode-toggle").click();
    await page.locator("li", { hasText: "Guest one" }).first().click();
    await page.getByTestId("bulk-action-complete").click();
    await expect(page.locator('[role="status"]', { hasText: /Completed 1 task/i })).toBeVisible();

    // Bulk move Guest two to Guest Target
    await page.getByTestId("list-select-mode-toggle").click();
    await page.locator("li", { hasText: "Guest two" }).first().click();
    await page.getByTestId("bulk-action-move").click();
    await page.locator('[data-testid^="bulk-move-list-"]', { hasText: "Guest Target" }).click();
    await expect(page.locator("li", { hasText: "Guest two" })).not.toBeVisible();

    // Bulk delete Guest three -> Undo -> stays present -> delete again -> let expire -> stays gone on reload
    await page.getByTestId("list-select-mode-toggle").click();
    await page.locator("li", { hasText: "Guest three" }).first().click();
    await page.getByTestId("bulk-action-delete").click();
    await page.getByTestId("bulk-delete-confirm").click();

    await expect(page.locator("li", { hasText: "Guest three" })).not.toBeVisible();
    await page.getByTestId("toast-undo-bulk-delete").click();
    await expect(page.locator("li", { hasText: "Guest three" })).toBeVisible();

    await page.getByTestId("list-select-mode-toggle").click();
    await page.locator("li", { hasText: "Guest three" }).first().click();
    await page.getByTestId("bulk-action-delete").click();
    await page.getByTestId("bulk-delete-confirm").click();
    await expect(page.locator("li", { hasText: "Guest three" })).not.toBeVisible();

    await page.waitForTimeout(5500);
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator("li", { hasText: "Guest three" })).not.toBeVisible();
  });
});

import { test, expect } from "@playwright/test";
import { addTask, createTestUser, signInAs, suppressWhatsNew } from "./helpers";

test.describe("Web task/subtask details modal (#105)", () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test("list click opens details with timer, stats, history, and editable fields", async ({
    page,
  }) => {
    const user = createTestUser("web_task_details");
    await signInAs(page, user);

    // Avoid smart-quick-add duration parsing in addTask's wait-for-text helper.
    await addTask(page, "Polish details modal");
    const taskRow = page.locator("li", { hasText: "Polish details modal" });
    await expect(taskRow).toBeVisible();

    await taskRow.locator('[data-testid="task-title"]').click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Edit Task Details" })).toBeVisible();
    await expect(dialog.locator("#edit-task-text")).toHaveValue("Polish details modal");
    await expect(dialog.getByText("Estimated Duration")).toBeVisible();
    await dialog.getByRole("button", { name: "25m", exact: true }).click();
    await expect(dialog.locator('[data-testid="edit-modal-timer-start"]')).toBeVisible();
    await expect(dialog.locator('[data-testid="edit-modal-completion-history"]')).toContainText(
      "No completions logged yet"
    );

    await dialog.locator('[data-testid="edit-modal-timer-start"]').click();
    await expect(dialog.locator('[data-testid="edit-modal-timer-running"]')).toBeVisible();

    await dialog.getByRole("button", { name: "High", exact: true }).click();
    await dialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(dialog).not.toBeVisible();
    await expect(taskRow).toContainText(/High/i);
    await expect(taskRow).toContainText("25m");

    await taskRow.locator('[data-testid="task-timer-running"]').click();
    await taskRow.locator('button[type="submit"]').first().click();
    await page.getByRole("button", { name: /^Completed tasks,/i }).click();

    const completedRow = page.locator("li", { hasText: "Polish details modal" });
    await expect(completedRow.locator('[data-testid="task-completion-stats"]')).toContainText(
      "Took <1 min • est 25"
    );

    await completedRow.locator('[data-testid="task-title"]').click();
    await expect(
      page.getByRole("dialog").getByRole("heading", { name: "Edit Task Details" })
    ).toBeVisible();
    await expect(page.locator('[data-testid="edit-modal-completion-stats"]')).toContainText(
      "Took <1 min • est 25"
    );
    await expect(page.locator('[data-testid="edit-modal-completion-history"]')).toContainText(
      /<1 min|No time logged/
    );

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).not.toBeVisible();
  });

  test("subtask click opens its own details modal", async ({ page }) => {
    const user = createTestUser("web_subtask_details");
    await signInAs(page, user);

    await addTask(page, "Parent for subtask modal");
    const parentRow = page.locator("li", { hasText: "Parent for subtask modal" }).first();
    await parentRow.getByTitle("Add Subtask").click();
    const subtaskInput = page.getByPlaceholder("New subtask name...");
    await subtaskInput.fill("Nested detail item");
    await subtaskInput.press("Enter");

    const subtaskRow = page.locator("li", { hasText: "Nested detail item" });
    await expect(subtaskRow).toBeVisible();
    await subtaskRow.locator('[data-testid="task-title"]').click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Edit Subtask Details" })).toBeVisible();
    await expect(dialog.locator("#edit-task-text")).toHaveValue("Nested detail item");
    await expect(dialog.getByText("Due / Reminder Date & Time")).not.toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).not.toBeVisible();
  });
});

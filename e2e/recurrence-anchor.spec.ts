import { test, expect } from "@playwright/test";
import { addTask, createTestUser, signInAs, suppressWhatsNew } from "./helpers";

function toDatetimeLocal(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

test.describe("Web recurrence anchor scope (#435)", () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test("saving with 'This occurrence only' preserves original cadence while 'Update recurring schedule' shifts it", async ({
    page,
  }) => {
    const user = createTestUser("web_rec_anchor");
    await signInAs(page, user);

    const baseDate = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    baseDate.setHours(9, 0, 0, 0);
    const shiftedDate = new Date(baseDate.getTime() + 2 * 24 * 60 * 60 * 1000);
    const expectedFromAnchor = new Date(baseDate.getTime() + 7 * 24 * 60 * 60 * 1000);
    const expectedFromShifted = new Date(shiftedDate.getTime() + 7 * 24 * 60 * 60 * 1000);

    // 1. "This occurrence only" preserves original weekly cadence
    await addTask(page, "Weekly anchor kept");
    const row1 = page.locator("li", { hasText: "Weekly anchor kept" });
    await expect(row1).toBeVisible();

    await row1.locator('[data-testid="task-title"]').click();
    let dialog = page.getByRole("dialog");
    await dialog.locator("#edit-task-reminder").fill(toDatetimeLocal(baseDate));
    await dialog.getByRole("button", { name: "Weekly", exact: true }).click();
    await dialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(dialog).not.toBeVisible();

    await row1.locator('[data-testid="task-title"]').click();
    dialog = page.getByRole("dialog");
    await dialog.locator("#edit-task-reminder").fill(toDatetimeLocal(shiftedDate));

    const scopeGroup1 = dialog.getByRole("radiogroup", { name: "Reschedule scope" });
    await expect(scopeGroup1).toBeVisible();
    const updateRadio1 = scopeGroup1.getByRole("radio", { name: "Update recurring schedule" });
    const oneOffRadio1 = scopeGroup1.getByRole("radio", { name: "This occurrence only" });
    await expect(updateRadio1).toHaveAttribute("aria-checked", "true");
    await expect(oneOffRadio1).toHaveAttribute("aria-checked", "false");

    await oneOffRadio1.click();
    await expect(oneOffRadio1).toHaveAttribute("aria-checked", "true");
    await dialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(dialog).not.toBeVisible();

    // Complete occurrence -> next reminder advances from original baseDate (+7d)
    await row1.locator('button[type="submit"]').first().click();
    await expect(row1).toBeVisible();
    await row1.locator('[data-testid="task-title"]').click();
    dialog = page.getByRole("dialog");
    await expect(dialog.locator("#edit-task-reminder")).toHaveValue(
      toDatetimeLocal(expectedFromAnchor)
    );
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();

    // 2. "Update recurring schedule" shifts weekly cadence to shiftedDate + 7d
    await addTask(page, "Weekly anchor shifted");
    const row2 = page.locator("li", { hasText: "Weekly anchor shifted" });
    await expect(row2).toBeVisible();

    await row2.locator('[data-testid="task-title"]').click();
    dialog = page.getByRole("dialog");
    await dialog.locator("#edit-task-reminder").fill(toDatetimeLocal(baseDate));
    await dialog.getByRole("button", { name: "Weekly", exact: true }).click();
    await dialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(dialog).not.toBeVisible();

    await row2.locator('[data-testid="task-title"]').click();
    dialog = page.getByRole("dialog");
    await dialog.locator("#edit-task-reminder").fill(toDatetimeLocal(shiftedDate));
    const scopeGroup2 = dialog.getByRole("radiogroup", { name: "Reschedule scope" });
    await expect(scopeGroup2).toBeVisible();
    await expect(
      scopeGroup2.getByRole("radio", { name: "Update recurring schedule" })
    ).toHaveAttribute("aria-checked", "true");
    await dialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(dialog).not.toBeVisible();

    await row2.locator('button[type="submit"]').first().click();
    await expect(row2).toBeVisible();
    await row2.locator('[data-testid="task-title"]').click();
    dialog = page.getByRole("dialog");
    await expect(dialog.locator("#edit-task-reminder")).toHaveValue(
      toDatetimeLocal(expectedFromShifted)
    );
    await page.keyboard.press("Escape");
  });
});

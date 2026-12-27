import { test, expect } from '@playwright/test';
import { addTask, createTestUser, signInAs, suppressWhatsNew } from './helpers';

function toDatetimeLocal(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function addCalendarDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

test.describe('Web recurrence anchor scope (#435)', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test("saving with 'This occurrence only' preserves original cadence while 'Update recurring schedule' shifts it", async ({
    page,
  }) => {
    const user = createTestUser('web_rec_anchor');
    await signInAs(page, user);

    const baseDate = addCalendarDays(new Date(), 14);
    baseDate.setHours(9, 0, 0, 0);
    const shiftedDate = addCalendarDays(baseDate, 2);
    const expectedFromAnchor = addCalendarDays(baseDate, 7);
    const expectedFromShifted = addCalendarDays(shiftedDate, 7);

    // 1. "This occurrence only" preserves original weekly cadence
    await addTask(page, 'Anchor kept task');
    const row1 = page.locator('li', { hasText: 'Anchor kept task' });
    await expect(row1).toBeVisible();

    await row1.locator('[data-testid="task-title"]').click();
    let dialog = page.getByRole('dialog');
    await dialog.locator('#edit-task-reminder').fill(toDatetimeLocal(baseDate));
    await dialog.getByRole('button', { name: 'Weekly', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).not.toBeVisible();

    const reminderBtn1 = row1.locator('button[title^="Reminder: "]');
    await expect(reminderBtn1).toBeVisible();
    const baseTitle1 = await reminderBtn1.getAttribute('title');

    await row1.locator('[data-testid="task-title"]').click();
    dialog = page.getByRole('dialog');
    await dialog.locator('#edit-task-reminder').fill(toDatetimeLocal(shiftedDate));

    const scopeGroup1 = dialog.getByRole('radiogroup', { name: 'Reschedule scope' });
    await expect(scopeGroup1).toBeVisible();
    const updateRadio1 = scopeGroup1.getByRole('radio', { name: 'Update recurring schedule' });
    const oneOffRadio1 = scopeGroup1.getByRole('radio', { name: 'This occurrence only' });
    await expect(updateRadio1).toHaveAttribute('aria-checked', 'true');
    await expect(oneOffRadio1).toHaveAttribute('aria-checked', 'false');

    await oneOffRadio1.click();
    await expect(oneOffRadio1).toHaveAttribute('aria-checked', 'true');
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).not.toBeVisible();

    await expect(reminderBtn1).not.toHaveAttribute('title', baseTitle1!);
    const shiftedTitle1 = await reminderBtn1.getAttribute('title');

    // Complete occurrence -> wait for toast + DOM revalidation before reopening modal
    await row1.locator('button[type="submit"]').first().click();
    await expect(page.locator('[data-testid="toast-undo-repeat"]')).toBeVisible();
    await expect(reminderBtn1).not.toHaveAttribute('title', shiftedTitle1!);

    await row1.locator('[data-testid="task-title"]').click();
    dialog = page.getByRole('dialog');
    await expect(dialog.locator('#edit-task-reminder')).toHaveValue(
      toDatetimeLocal(expectedFromAnchor),
    );
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();

    // 2. "Update recurring schedule" shifts weekly cadence to shiftedDate + 7d
    await addTask(page, 'Anchor shifted task');
    const row2 = page.locator('li', { hasText: 'Anchor shifted task' });
    await expect(row2).toBeVisible();

    await row2.locator('[data-testid="task-title"]').click();
    dialog = page.getByRole('dialog');
    await dialog.locator('#edit-task-reminder').fill(toDatetimeLocal(baseDate));
    await dialog.getByRole('button', { name: 'Weekly', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).not.toBeVisible();

    const reminderBtn2 = row2.locator('button[title^="Reminder: "]');
    await expect(reminderBtn2).toBeVisible();
    const baseTitle2 = await reminderBtn2.getAttribute('title');

    await row2.locator('[data-testid="task-title"]').click();
    dialog = page.getByRole('dialog');
    await dialog.locator('#edit-task-reminder').fill(toDatetimeLocal(shiftedDate));
    const scopeGroup2 = dialog.getByRole('radiogroup', { name: 'Reschedule scope' });
    await expect(scopeGroup2).toBeVisible();
    await expect(
      scopeGroup2.getByRole('radio', { name: 'Update recurring schedule' }),
    ).toHaveAttribute('aria-checked', 'true');
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).not.toBeVisible();

    await expect(reminderBtn2).not.toHaveAttribute('title', baseTitle2!);
    const shiftedTitle2 = await reminderBtn2.getAttribute('title');

    await row2.locator('button[type="submit"]').first().click();
    await expect(page.locator('[data-testid="toast-undo-repeat"]')).toBeVisible();
    await expect(reminderBtn2).not.toHaveAttribute('title', shiftedTitle2!);

    await row2.locator('[data-testid="task-title"]').click();
    dialog = page.getByRole('dialog');
    await expect(dialog.locator('#edit-task-reminder')).toHaveValue(
      toDatetimeLocal(expectedFromShifted),
    );
    await page.keyboard.press('Escape');
  });
});

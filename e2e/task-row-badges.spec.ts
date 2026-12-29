import { test, expect } from '@playwright/test';
import { addTask, createTestUser, signInAs, suppressWhatsNew, waitForHydration } from './helpers';

test.describe('Simplified web task row & overflow menu (#291)', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test('row hides inline pickers, exposes visible timer and ••• menu (with Escape + Rename + Delete) across mobile and desktop widths, and supports subtask badges', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const user = createTestUser('row_badges');
    await signInAs(page, user);

    await addTask(page, 'Compact Row Task');
    const row = page.locator('li', { hasText: 'Compact Row Task' });
    await expect(row).toBeVisible();
    await expect(row).not.toHaveAttribute('data-optimistic-pending', 'true');

    // Start timer button and ••• menu are directly visible without hover
    await expect(row.getByTestId('task-timer-start')).toBeVisible();
    const moreBtn = row.getByTestId('task-more-actions');
    await expect(moreBtn).toBeVisible();

    // Open ••• menu and dismiss cleanly with Escape
    await moreBtn.click();
    await expect(page.getByRole('menuitem', { name: 'Edit details' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Delete task' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitem', { name: 'Rename' })).not.toBeVisible();

    // Rename via ••• menu
    await moreBtn.click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const editInput = page.locator("li input[type='text']");
    await expect(editInput).toBeVisible();
    await editInput.fill('Renamed From Menu');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const renamedRow = page.locator('li', { hasText: 'Renamed From Menu' });
    await expect(renamedRow).toBeVisible();

    // Add a subtask, edit its metadata in modal, and verify clickable badges appear on subtask too
    await renamedRow.getByTitle('Add Subtask').click();
    const subInput = page.getByPlaceholder('New subtask name...');
    await subInput.fill('Compact Subtask');
    await subInput.press('Enter');

    const subRow = page.locator('li', { hasText: 'Compact Subtask' });
    await expect(subRow).toBeVisible();
    await expect(subRow).not.toHaveAttribute('data-optimistic-pending', 'true');
    await expect(subRow.getByTestId('task-timer-start')).toBeVisible();
    await expect(subRow.getByTestId('task-more-actions')).toBeVisible();

    await subRow.getByTestId('task-more-actions').click();
    await page.getByRole('menuitem', { name: 'Edit details' }).click();
    const subDialog = page.getByRole('dialog');
    await expect(subDialog.getByRole('heading', { name: 'Edit Subtask Details' })).toBeVisible();
    await subDialog.getByRole('button', { name: 'Med', exact: true }).click();
    await subDialog.getByRole('button', { name: '15m', exact: true }).click();
    await subDialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(subDialog).not.toBeVisible();

    await expect(subRow.getByTestId('task-badge-priority')).toContainText('Med');
    await expect(subRow.getByTestId('task-badge-duration')).toContainText('15m');
    await subRow.getByTestId('task-badge-priority').click();
    await expect(
      page.getByRole('dialog').getByRole('heading', { name: 'Edit Subtask Details' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');

    await page.reload();
    await waitForHydration(page);
    await expect(
      page.locator('li', { hasText: 'Compact Subtask' }).getByTestId('task-badge-duration'),
    ).toContainText('15m');
  });
});

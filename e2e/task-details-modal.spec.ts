import { test, expect } from '@playwright/test';
import { addTask, createTestUser, signInAs, suppressWhatsNew } from './helpers';

test.describe('Web task/subtask details modal (#105)', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test('list click opens details with timer, stats, history, and editable fields', async ({
    page,
  }) => {
    const user = createTestUser('web_task_details');
    await signInAs(page, user);

    await addTask(page, 'Polish details modal');
    const taskRow = page.locator('li', { hasText: 'Polish details modal' });
    await expect(taskRow).toBeVisible();

    await taskRow.locator('[data-testid="task-title"]').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Edit Task Details' })).toBeVisible();
    await expect(dialog.locator('#edit-task-text')).toHaveValue('Polish details modal');
    await expect(dialog.getByText('Estimated Duration')).toBeVisible();
    await dialog.getByRole('button', { name: '30m', exact: true }).click();
    await expect(dialog.locator('[data-testid="edit-modal-timer-start"]')).toBeVisible();
    await expect(dialog.locator('[data-testid="edit-modal-completion-history"]')).toContainText(
      'No completions logged yet',
    );

    await dialog.locator('[data-testid="edit-modal-timer-start"]').click();
    await expect(dialog.locator('[data-testid="edit-modal-timer-running"]')).toBeVisible();

    await dialog.getByRole('button', { name: 'High', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).not.toBeVisible();
    await expect(taskRow).toContainText(/High/i);
    await expect(taskRow).toContainText('30m');

    // The timer started in the modal is still running; checking off records the time.
    await expect(taskRow.locator('[data-testid="task-timer-running"]')).toBeVisible();
    await taskRow.locator('button[type="submit"]').first().click();
    await page.getByRole('button', { name: /^Completed tasks,/i }).click();

    const completedRow = page.locator('li', { hasText: 'Polish details modal' });
    await expect(completedRow.locator('[data-testid="task-completion-stats"]')).toContainText(
      'Took <1 min • est 30',
    );

    await completedRow.locator('[data-testid="task-title"]').click();
    await expect(
      page.getByRole('dialog').getByRole('heading', { name: 'Edit Task Details' }),
    ).toBeVisible();
    await expect(page.locator('[data-testid="edit-modal-completion-stats"]')).toContainText(
      'Took <1 min • est 30',
    );
    await expect(page.locator('[data-testid="edit-modal-completion-history"]')).toContainText(
      /<1 min|No time logged/,
    );

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();
  });

  test('subtask click opens its own details modal', async ({ page }) => {
    const user = createTestUser('web_subtask_details');
    await signInAs(page, user);

    await addTask(page, 'Parent for subtask modal');
    const parentRow = page.locator('li', { hasText: 'Parent for subtask modal' }).first();
    await parentRow.getByTitle('Add Subtask').click();
    const subtaskInput = page.getByPlaceholder('New subtask name...');
    await subtaskInput.fill('Nested detail item');
    await subtaskInput.press('Enter');

    const subtaskRow = page.locator('li', { hasText: 'Nested detail item' });
    await expect(subtaskRow).toBeVisible();
    await subtaskRow.locator('[data-testid="task-title"]').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Edit Subtask Details' })).toBeVisible();
    await expect(dialog.locator('#edit-task-text')).toHaveValue('Nested detail item');
    await expect(dialog.getByText('Due / Reminder Date & Time')).not.toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Back to parent task' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).not.toBeVisible();
  });

  test('double-click still renames inline without leaving the modal open', async ({ page }) => {
    const user = createTestUser('web_details_dblclick');
    await signInAs(page, user);

    await addTask(page, 'Rename via double click');
    const taskRow = page.locator('li', { hasText: 'Rename via double click' });
    await taskRow.locator('[data-testid="task-title"]').dblclick();
    // While renaming, the text lives in the input's value, so find the row by its input.
    const editInput = page.locator("li input[type='text']");
    await expect(editInput).toBeVisible();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await editInput.fill('Renamed from double click');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('li', { hasText: 'Renamed from double click' })).toBeVisible();
    await expect(page.getByRole('dialog')).not.toBeVisible();
  });

  test('unsaved edits ask before closing or switching to a subtask', async ({ page }) => {
    const user = createTestUser('web_details_unsaved');
    await signInAs(page, user);

    await addTask(page, 'Guarded parent');
    const parentRow = page.locator('li', { hasText: 'Guarded parent' }).first();
    await parentRow.getByTitle('Add Subtask').click();
    const subtaskInput = page.getByPlaceholder('New subtask name...');
    await subtaskInput.fill('Guarded child');
    await subtaskInput.press('Enter');
    await expect(page.locator('li', { hasText: 'Guarded child' })).toBeVisible();

    await parentRow.locator('[data-testid="task-title"]').click();
    const details = page.getByRole('dialog').filter({
      has: page.getByRole('heading', { name: 'Edit Task Details' }),
    });
    await expect(details).toBeVisible();
    const prompt = page.getByRole('dialog').filter({
      has: page.getByRole('heading', { name: 'Unsaved changes' }),
    });

    // Changing the estimate makes the form dirty; an outside click now asks first.
    await details.getByRole('button', { name: '30m', exact: true }).click();
    await page
      .getByRole('button', { name: 'Dismiss', exact: true })
      .click({ position: { x: 4, y: 4 } });
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(prompt).not.toBeVisible();
    await expect(details).toBeVisible();

    // Switching to the subtask asks as well; Discard opens the subtask's details.
    await details.getByRole('button', { name: /Guarded child/ }).click();
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Discard' }).click();
    await expect(
      page.getByRole('dialog').getByRole('heading', { name: 'Edit Subtask Details' }),
    ).toBeVisible();

    // The subtask form is clean, so Close needs no prompt.
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
  });

  test('sets Bi-weekly and custom recurrence intervals in details modal and persists (#301)', async ({
    page,
  }) => {
    const user = createTestUser('web_recurrence_modal');
    await signInAs(page, user);

    await addTask(page, 'Clean gutters');
    const row = page.locator('li', { hasText: 'Clean gutters' });
    await row.locator('[data-testid="task-title"]').click();

    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Bi-weekly', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).not.toBeVisible();
    await expect(row).toContainText(/bi-weekly/i);

    // Switch to custom interval (Every 3 months) and verify persistence across reload.
    await row.locator('[data-testid="task-title"]').click();
    await dialog.getByRole('button', { name: 'Custom', exact: true }).click();
    await dialog.getByLabel('Custom recurrence interval').fill('3');
    await dialog.getByLabel('Custom recurrence unit').selectOption('months');
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).not.toBeVisible();
    await expect(row).toContainText(/every 3 months/i);

    await page.reload();
    await expect(page.locator('li', { hasText: 'Clean gutters' })).toContainText(/every 3 months/i);
  });
});

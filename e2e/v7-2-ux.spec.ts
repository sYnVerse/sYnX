import { test, expect } from '@playwright/test';
import {
  addTask,
  createTestUser,
  getSameDayReminderLocal,
  selectSidebarList,
  signInAs,
  suppressWhatsNew,
  waitForHydration,
} from './helpers';

test.describe('v7.2.0 Guest Mode UX (#393–#398)', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test('covers keyboard shortcuts (#398), cross-list move (#396), Cmd/Ctrl+K (#395), Smart Views (#394), and Insights + Sticky Timer (#393)', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForHydration(page);

    // 1. #398 Global keyboard shortcuts: ? opens cheat sheet, Escape closes, n focuses quick-add, / focuses search
    await page.locator('body').press('?');
    await expect(page.getByRole('heading', { name: 'Keyboard Shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Keyboard Shortcuts' })).not.toBeVisible();

    await page.locator('body').press('n');
    const quickAddInput = page.getByPlaceholder('What needs to be done?');
    await expect(quickAddInput).toBeFocused();
    await quickAddInput.blur();

    await page.locator('body').press('/');
    await expect(page.getByPlaceholder('Search tasks...')).toBeFocused();
    await page.keyboard.press('Escape');

    // 2. Create a second guest list and add a task to the first list
    await page.getByRole('button', { name: 'Create New List' }).click();
    await page.locator('#create-list-name').fill('Target List');
    await page.getByRole('button', { name: 'Create List', exact: true }).click();
    await expect(page.locator('aside').getByText('Target List')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Target List');

    // Switch back to the default list and add a task
    await selectSidebarList(page, 'My Tasks');
    await addTask(page, 'Portable Task');

    // 3. #396 Move task between two guest lists via task edit modal
    const taskRow = page.locator('li', { hasText: 'Portable Task' });
    await taskRow.locator('[data-testid="task-title"]').click();
    await expect(page.getByRole('heading', { name: 'Edit Task' })).toBeVisible();
    const listSelect = page.getByTestId('edit-task-move-list');
    await listSelect.selectOption({ label: 'Target List' });
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('heading', { name: 'Edit Task' })).not.toBeVisible();
    await expect(page.locator('li', { hasText: 'Portable Task' })).not.toBeVisible();

    // 4. #395 Cmd/Ctrl+K quick switcher finds tasks across lists and jumps to them
    const modKey = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(`${modKey}+k`);
    const searchDialog = page.getByRole('dialog');
    const quickInput = searchDialog.getByPlaceholder(/search tasks across lists/i);
    await expect(quickInput).toBeVisible();
    await quickInput.fill('Portable Task');
    await searchDialog
      .getByRole('button', { name: /Portable Task/i })
      .first()
      .click();
    await expect(page.locator('li', { hasText: 'Portable Task' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Edit Task' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Edit Task' })).not.toBeVisible();

    // 5. #394 Smart Views in Sidebar
    await expect(page.getByTestId('sidebar-smart-view-today')).toBeVisible();
    await expect(page.getByTestId('sidebar-smart-view-overdue')).toBeVisible();
    await expect(page.getByTestId('sidebar-smart-view-upcoming')).toBeVisible();
    await page.getByTestId('sidebar-smart-view-today').click();
    await expect(page.getByTestId('smart-view-panel-today')).toBeVisible();

    // 6. #393 Sidebar Insights opens TimeInsightsPanel (Guest Mode prompt) + StickyActiveTimerBar
    await page.getByTestId('sidebar-time-insights').click();
    await expect(page.getByTestId('time-insights-panel')).toBeVisible();
    await expect(page.getByText('Sign in to unlock Time Insights')).toBeVisible();
    await page.getByTestId('time-insights-back').click();

    const movedTaskRow = page.locator('li', { hasText: 'Portable Task' });
    await movedTaskRow.hover();
    await movedTaskRow.locator('[data-testid="task-timer-start"]').click();
    const stickyBar = page.getByTestId('sticky-active-timer-bar');
    await expect(stickyBar).toBeVisible();
    await expect(stickyBar).toContainText('Portable Task');
    await expect(page.getByTestId('sticky-timer-stop')).toBeVisible();
    await expect(page.getByTestId('sticky-timer-complete')).toBeVisible();
    await page.getByTestId('sticky-timer-stop').click();
    await expect(stickyBar).not.toBeVisible();
  });
});

test.describe('v7.2.1 Signed-in Smart View Completion (#437)', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test('completes a task from the Today Smart View via POST /api/v1/todos/:id/completed without 405', async ({
    page,
  }) => {
    const apiErrors: Array<{ method: string; url: string; status: number }> = [];
    page.on('response', (res) => {
      if (res.url().includes('/api/v1/') && res.status() >= 400) {
        apiErrors.push({
          method: res.request().method(),
          url: res.url(),
          status: res.status(),
        });
      }
    });

    const user = createTestUser('smart_view_complete');
    await signInAs(page, user);

    await addTask(page, 'Smart View Complete Task');
    const taskItem = page.locator('li', { hasText: 'Smart View Complete Task' });
    await expect(taskItem).toBeVisible();

    await taskItem.getByTestId('task-title').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Edit Task Details' })).toBeVisible();
    // Use 23:59 on the browser's current local day so this never rolls into tomorrow near midnight
    await dialog.locator('#edit-task-reminder').fill(await getSameDayReminderLocal(page));
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).not.toBeVisible();
    await expect(taskItem.getByTestId('task-badge-reminder')).toBeVisible();

    await page.getByTestId('sidebar-smart-view-today').click();
    const todayPanel = page.getByTestId('smart-view-panel-today');
    await expect(todayPanel).toBeVisible();
    await expect(todayPanel.getByText('Smart View Complete Task')).toBeVisible();

    const completeResponsePromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        /\/api\/v1\/todos\/[^/]+\/completed$/.test(new URL(res.url()).pathname),
    );
    await todayPanel
      .getByRole('button', { name: 'Mark "Smart View Complete Task" complete' })
      .click();
    const completeResponse = await completeResponsePromise;
    expect(completeResponse.status()).toBe(200);

    await expect(todayPanel.getByText('Smart View Complete Task')).not.toBeVisible();
    await expect(page.getByText("Couldn't update task")).not.toBeVisible();
    expect(apiErrors).toEqual([]);
  });
});

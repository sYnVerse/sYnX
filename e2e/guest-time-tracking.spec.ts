import { test, expect } from '@playwright/test';
import {
  addTask,
  createTestUser,
  gotoGuestList,
  signInAs,
  suppressWhatsNew,
  waitForHydration,
} from './helpers';

test.describe('Guest Mode time tracking, usage metrics & sign-in carry-over (#268)', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test('tracks timed check-off stats across reload and shows accurate Usage Metrics in Profile modal', async ({
    page,
  }) => {
    await gotoGuestList(page);
    await addTask(page, 'Guest timed task');
    await addTask(page, 'Guest open task');

    const timedRow = page.locator('li', { hasText: 'Guest timed task' });
    await expect(timedRow).toBeVisible();

    // Start timer on guest task
    await timedRow.hover();
    await timedRow.getByTestId('task-timer-start').click();
    await expect(timedRow.getByTestId('task-timer-running')).toBeVisible();

    // Check off timed task -> records local completion immediately without quick-pick toast
    await timedRow.locator('button[type="submit"]').first().click();
    await page.getByRole('button', { name: /^Completed tasks,/i }).click();
    const statsLine = page
      .locator('li', { hasText: 'Guest timed task' })
      .getByTestId('task-completion-stats');
    await expect(statsLine).toContainText('Took <1 min');

    // Stats persist across reload
    await page.reload();
    await waitForHydration(page);
    await page.getByRole('button', { name: /^Completed tasks,/i }).click();
    await expect(
      page.locator('li', { hasText: 'Guest timed task' }).getByTestId('task-completion-stats'),
    ).toContainText('Took <1 min');

    // Open Profile modal and verify non-zero Usage Metrics (1 List, 2 Tasks, 50% Done)
    await page.getByTitle('Profile, Statistics & Themes').click();
    const accountSection = page.getByTestId('settings-section-account');
    await expect(accountSection).toBeVisible();
    await expect(accountSection.getByText('Usage Metrics')).toBeVisible();
    const metricsGrid = accountSection.locator('div.grid.grid-cols-3');
    await expect(metricsGrid).toContainText('1');
    await expect(metricsGrid).toContainText('Lists');
    await expect(metricsGrid).toContainText('2');
    await expect(metricsGrid).toContainText('Tasks');
    await expect(metricsGrid).toContainText('50%');
    await expect(metricsGrid).toContainText('Done');
  });

  test('supports untimed quick-pick toast for guests and carries history + running timer over on sign-in', async ({
    page,
  }) => {
    await gotoGuestList(page);
    await addTask(page, 'Guest quick pick chore');
    await addTask(page, 'Guest active timer task');

    // 1. Untimed check-off -> "How long did it take?" -> pick 30m
    const untimedRow = page.locator('li', { hasText: 'Guest quick pick chore' });
    await untimedRow.locator('button[type="submit"]').first().click();
    await expect(page.getByRole('status')).toContainText('How long did it take?');
    await page.getByTestId('toast-duration-30').click();
    await expect(page.getByRole('status')).toContainText('Logged 30m');

    await page.getByRole('button', { name: /^Completed tasks,/i }).click();
    await expect(
      page
        .locator('li', { hasText: 'Guest quick pick chore' })
        .getByTestId('task-completion-stats'),
    ).toContainText('Took 30 min');

    // 2. Start timer on an incomplete task to verify startedAt carries over on sign-in
    const activeRow = page.locator('li', { hasText: 'Guest active timer task' });
    await activeRow.hover();
    await activeRow.getByTestId('task-timer-start').click();
    await expect(activeRow.getByTestId('task-timer-running')).toBeVisible();

    // 3. Sign in and import guest list
    const user = createTestUser('guest_time_import');
    await signInAs(page, user);

    const dialog = page.getByRole('dialog', { name: 'Import browser guest lists?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /Import selected/ }).click();
    await expect(dialog).not.toBeVisible();

    // Imported guest completions are cleared from localStorage
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('synx_guest_completions')))
      .toBeNull();

    // Open imported list and verify both completion stats and active running timer survived
    await page.locator('aside nav').getByText('My Tasks (Guest)').click();
    await expect(
      page.locator('li', { hasText: 'Guest active timer task' }).getByTestId('task-timer-running'),
    ).toBeVisible();
    await page.getByRole('button', { name: /^Completed tasks,/i }).click();
    await expect(
      page
        .locator('li', { hasText: 'Guest quick pick chore' })
        .getByTestId('task-completion-stats'),
    ).toContainText('Took 30 min');
  });
});

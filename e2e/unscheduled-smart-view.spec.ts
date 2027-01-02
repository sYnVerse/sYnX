import { test, expect } from '@playwright/test';
import {
  addTask,
  createTestUser,
  gotoGuestList,
  selectSidebarList,
  signInAs,
  suppressWhatsNew,
  waitForHydration,
} from './helpers';

test.describe('Unscheduled Smart View, Inline Subtasks, and Subtask Prompt Parity (#446, #440, #295)', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test('signed-in: cross-list Unscheduled Smart View, inline subtasks, quick-schedule Tomorrow, SubtaskCompletionModal, and Calendar All lists jump', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const user = createTestUser('unscheduled_sv');
    await signInAs(page, user);

    // 1. Create unscheduled parent task with 2 subtasks on primary list
    await addTask(page, 'Review project brief');
    const parentRow = page.locator('li', { hasText: 'Review project brief' }).first();
    await parentRow.getByTitle('Add Subtask').click();
    await page.getByPlaceholder('New subtask name...').fill('Check budget');
    await page.getByRole('button', { name: 'Add', exact: true }).last().click();
    await expect(page.locator('li', { hasText: 'Check budget' })).toBeVisible();

    await parentRow.getByTitle('Add Subtask').click();
    await page.getByPlaceholder('New subtask name...').fill('Check timeline');
    await page.getByRole('button', { name: 'Add', exact: true }).last().click();
    await expect(page.locator('li', { hasText: 'Check timeline' })).toBeVisible();

    // 2. Create a second list with an unscheduled task
    await page.getByRole('button', { name: 'Create New List' }).click();
    await page.locator('#create-list-name').fill('Errands');
    await page.getByRole('button', { name: 'Create List', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Errands');
    await selectSidebarList(page, 'Errands');
    await addTask(page, 'Buy printer paper');

    // 3. Open Unscheduled Smart View from Sidebar
    const unschedSidebarBtn = page.getByTestId('sidebar-smart-view-unscheduled');
    await expect(unschedSidebarBtn).toBeVisible();
    await expect(unschedSidebarBtn).toContainText('2');
    await unschedSidebarBtn.click();

    const unschedPanel = page.getByTestId('smart-view-panel-unscheduled');
    await expect(unschedPanel).toBeVisible();
    await expect(unschedPanel.getByText('Review project brief')).toBeVisible();
    await expect(unschedPanel.getByText('Buy printer paper')).toBeVisible();
    // Subtasks must NOT appear as top-level items
    await expect(unschedPanel.getByText('Check budget')).not.toBeVisible();
    await expect(unschedPanel.getByText('Check timeline')).not.toBeVisible();

    // 4. Expand subtasks inline and check off one subtask without leaving Smart View
    const briefCard = unschedPanel.locator('li[data-testid^="smart-view-task-"]', {
      hasText: 'Review project brief',
    });
    const subtasksToggle = briefCard.locator('[data-testid^="smart-view-subtasks-toggle-"]');
    await expect(subtasksToggle).toContainText('0/2 subtasks');
    await subtasksToggle.click();

    const subtasksList = briefCard.locator('[data-testid^="smart-view-subtasks-list-"]');
    await expect(subtasksList).toBeVisible();
    await expect(subtasksList.getByText('Check budget')).toBeVisible();
    await expect(subtasksList.getByText('Check timeline')).toBeVisible();

    const subCompletePromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        /\/api\/v1\/todos\/[^/]+\/completed$/.test(new URL(res.url()).pathname),
    );
    await subtasksList.getByRole('button', { name: 'Mark "Check budget" complete' }).click();
    expect((await subCompletePromise).status()).toBe(200);
    await expect(subtasksToggle).toContainText('1/2 subtasks');

    // 5. Quick-schedule "Buy printer paper" to Tomorrow -> leaves Unscheduled, moves to Upcoming
    const paperCard = unschedPanel.locator('li[data-testid^="smart-view-task-"]', {
      hasText: 'Buy printer paper',
    });
    const updatePromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'PUT' &&
        /\/api\/v1\/todos\/[^/]+$/.test(new URL(res.url()).pathname),
    );
    await paperCard.locator('[data-testid^="smart-view-quick-tomorrow-"]').click();
    expect((await updatePromise).status()).toBe(200);

    await expect(unschedPanel.getByText('Buy printer paper')).not.toBeVisible();
    await expect(unschedSidebarBtn).toContainText('1');
    await expect(page.getByTestId('sidebar-smart-view-upcoming')).toContainText('1');

    // Verify persistence across reload
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId('sidebar-smart-view-unscheduled')).toContainText('1');
    await expect(page.getByTestId('sidebar-smart-view-upcoming')).toContainText('1');

    await page.getByTestId('sidebar-smart-view-upcoming').click();
    const upcomingPanel = page.getByTestId('smart-view-panel-upcoming');
    await expect(upcomingPanel).toBeVisible();
    await expect(upcomingPanel.getByText('Buy printer paper')).toBeVisible();

    // 6. Return to Unscheduled Smart View and complete parent with open subtask -> SubtaskCompletionModal (#440)
    await page.getByTestId('sidebar-smart-view-unscheduled').click();
    await expect(unschedPanel).toBeVisible();
    await expect(unschedPanel.getByText('Review project brief')).toBeVisible();

    const conflictPromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        /\/api\/v1\/todos\/[^/]+\/completed$/.test(new URL(res.url()).pathname),
    );
    await unschedPanel
      .getByRole('button', { name: 'Mark "Review project brief" complete' })
      .click();
    expect((await conflictPromise).status()).toBe(409);

    const modal = page.getByRole('dialog');
    await expect(modal.getByRole('heading', { name: 'Complete subtasks too?' })).toBeVisible();
    await expect(page.getByText("Couldn't update task")).not.toBeVisible();

    const resolvePromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        /\/api\/v1\/todos\/[^/]+\/completed$/.test(new URL(res.url()).pathname),
    );
    await modal.getByRole('button', { name: 'Yes, complete all' }).click();
    expect((await resolvePromise).status()).toBe(200);

    await expect(modal).not.toBeVisible();
    await expect(page.getByTestId('smart-view-empty-unscheduled')).toBeVisible();

    // 7. Switch to Calendar view and click "All lists" to jump back to Unscheduled Smart View
    await unschedPanel.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: /Calendar/ }).click();
    const allListsBtn = page.getByTestId('calendar-unscheduled-all-lists');
    await expect(allListsBtn).toBeVisible();
    await allListsBtn.click();
    await expect(page.getByTestId('smart-view-panel-unscheduled')).toBeVisible();
  });

  test('guest mode: Unscheduled Smart View, quick-schedule Today/Tomorrow, expandable subtasks, and SubtaskCompletionModal persist across reload', async ({
    page,
  }) => {
    await gotoGuestList(page);

    await addTask(page, 'Clean garage');
    const garageRow = page.locator('li', { hasText: 'Clean garage' }).first();
    await garageRow.getByTitle('Add Subtask').click();
    await page.getByPlaceholder('New subtask name...').fill('Sweep floor');
    await page.getByRole('button', { name: 'Add', exact: true }).last().click();
    await expect(page.locator('li', { hasText: 'Sweep floor' })).toBeVisible();

    await addTask(page, 'Sort mail');
    await addTask(page, 'Water plants');

    await page.getByTestId('sidebar-smart-view-unscheduled').click();
    const unschedPanel = page.getByTestId('smart-view-panel-unscheduled');
    await expect(unschedPanel).toBeVisible();
    await expect(unschedPanel.getByText('Clean garage')).toBeVisible();
    await expect(unschedPanel.getByText('Sort mail')).toBeVisible();
    await expect(unschedPanel.getByText('Water plants')).toBeVisible();
    await expect(unschedPanel.getByText('Sweep floor')).not.toBeVisible();

    // Expand subtasks inline
    const garageCard = unschedPanel.locator('li[data-testid^="smart-view-task-"]', {
      hasText: 'Clean garage',
    });
    await garageCard.locator('[data-testid^="smart-view-subtasks-toggle-"]').click();
    await expect(garageCard.getByText('Sweep floor')).toBeVisible();

    // Quick-schedule Sort mail -> Today, Water plants -> Tomorrow
    const mailCard = unschedPanel.locator('li[data-testid^="smart-view-task-"]', {
      hasText: 'Sort mail',
    });
    await mailCard.locator('[data-testid^="smart-view-quick-today-"]').click();
    await expect(unschedPanel.getByText('Sort mail')).not.toBeVisible();
    await expect(page.getByTestId('sidebar-smart-view-today')).toContainText('1');

    const plantsCard = unschedPanel.locator('li[data-testid^="smart-view-task-"]', {
      hasText: 'Water plants',
    });
    await plantsCard.locator('[data-testid^="smart-view-quick-tomorrow-"]').click();
    await expect(unschedPanel.getByText('Water plants')).not.toBeVisible();
    await expect(page.getByTestId('sidebar-smart-view-upcoming')).toContainText('1');

    // Complete Clean garage -> SubtaskCompletionModal -> No, keep open (promotes Sweep floor)
    await unschedPanel.getByRole('button', { name: 'Mark "Clean garage" complete' }).click();
    const modal = page.getByRole('dialog');
    await expect(modal.getByRole('heading', { name: 'Complete subtasks too?' })).toBeVisible();
    await modal.getByRole('button', { name: 'No, keep open' }).click();
    await expect(modal).not.toBeVisible();

    await expect(unschedPanel.getByText('Clean garage')).not.toBeVisible();
    await expect(unschedPanel.getByText('Sweep floor')).toBeVisible();

    // Reload and verify Guest Mode persistence across all Smart Views
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId('sidebar-smart-view-unscheduled')).toContainText('1');
    await expect(page.getByTestId('sidebar-smart-view-today')).toContainText('1');
    await expect(page.getByTestId('sidebar-smart-view-upcoming')).toContainText('1');

    await page.getByTestId('sidebar-smart-view-unscheduled').click();
    await expect(
      page.getByTestId('smart-view-panel-unscheduled').getByText('Sweep floor'),
    ).toBeVisible();

    await page.getByTestId('sidebar-smart-view-today').click();
    await expect(page.getByTestId('smart-view-panel-today').getByText('Sort mail')).toBeVisible();

    await page.getByTestId('sidebar-smart-view-upcoming').click();
    await expect(
      page.getByTestId('smart-view-panel-upcoming').getByText('Water plants'),
    ).toBeVisible();
  });
});

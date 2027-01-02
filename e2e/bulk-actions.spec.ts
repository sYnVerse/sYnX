import { test, expect, type Locator, type Page, type Response } from '@playwright/test';
import {
  addTask,
  createTestUser,
  gotoGuestList,
  isFormIntentResponse,
  selectSidebarList,
  signInAs,
  suppressWhatsNew,
  waitForHydration,
} from './helpers';

const toDatetimeLocal = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

function computeMonthlyAnchorDates(now = new Date()) {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0);
  const anchorDay = tomorrow.getDate() === 15 ? 18 : 15;
  const anchorMonthOffset = tomorrow.getDate() < anchorDay ? 0 : 1;
  const anchorDate = new Date(
    tomorrow.getFullYear(),
    tomorrow.getMonth() + anchorMonthOffset,
    anchorDay,
    9,
    0,
    0,
    0,
  );
  const expectedNextMonth = new Date(
    anchorDate.getFullYear(),
    anchorDate.getMonth() + 1,
    anchorDay,
    9,
    0,
    0,
    0,
  );
  return { tomorrow, anchorDate, expectedNextMonth };
}

const isBatchTodoResponse = (res: Response): boolean =>
  res.request().method() === 'POST' &&
  new URL(res.url()).pathname === '/api/v1/todos/batch' &&
  res.ok();

async function runBulkActionAndWait(
  page: Page,
  taskRow: Locator,
  trigger: () => Promise<void>,
  toastPattern: RegExp,
): Promise<void> {
  await page.getByTestId('list-select-mode-toggle').click();
  await taskRow.click();
  await Promise.all([page.waitForResponse(isBatchTodoResponse), trigger()]);
  await expect(page.getByRole('status').filter({ hasText: toastPattern })).toBeVisible();
}

async function assertEditReminderValueAfterBulk(
  page: Page,
  taskRow: Locator,
  expectedValue: string,
): Promise<void> {
  await expect(page.getByTestId('bulk-action-bar')).not.toBeVisible();
  await expect(page.getByTestId('list-selection-controls')).not.toBeVisible();
  await taskRow.getByTestId('task-title').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('#edit-task-reminder')).toHaveValue(expectedValue);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
}

test.describe('Web Selection Mode & Floating Bulk Action Bar (#397, #447)', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test('signed-in List View: Select button, Shift+Click range, Escape, Reschedule, Move, Complete with SubtaskCompletionModal, and Bulk Delete Undo + Expiry', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const user = createTestUser('bulk_list');
    await signInAs(page, user);
    const primaryListUrl = page.url();

    await addTask(page, 'Alpha task');
    await addTask(page, 'Beta task');
    await addTask(page, 'Gamma task');
    await addTask(page, 'Parent task');

    // Create a second list for bulk move, then return to primary list
    await page.getByRole('button', { name: 'Create New List' }).click();
    await page.locator('#create-list-name').fill('Destination List');
    await page.getByRole('button', { name: 'Create List', exact: true }).click();
    await expect(page.locator('aside').getByText('Destination List')).toBeVisible();

    await page.goto(primaryListUrl);
    await waitForHydration(page);
    await expect(page.locator('li', { hasText: 'Alpha task' })).toBeVisible();

    // Add a subtask to "Parent task"
    const parentRow = page.locator('li', { hasText: 'Parent task' }).first();
    await parentRow.getByTitle('Add Subtask').click();
    await page.getByPlaceholder('New subtask name...').fill('Child subtask');
    await page.getByRole('button', { name: 'Add', exact: true }).last().click();
    await expect(page.locator('li', { hasText: 'Child subtask' })).toBeVisible();

    // 1. Enter Selection Mode via Select button and exit with Escape
    await page.getByTestId('list-select-mode-toggle').click();
    await expect(page.getByTestId('list-selection-controls')).toBeVisible();

    // Verify completion checkboxes & per-row action controls are replaced by selection checkboxes
    await expect(parentRow.getByRole('checkbox')).toBeVisible();
    await expect(parentRow.getByTestId('task-more-actions')).toHaveCount(0);
    await expect(parentRow.getByTestId('task-timer-start')).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('list-selection-controls')).not.toBeVisible();
    await expect(parentRow.getByTestId('task-more-actions')).toBeVisible();

    // 2. Enter Selection Mode via Ctrl/Cmd+Click, then Shift+Click range select (from Gamma task to Alpha task)
    const gammaRow = page.locator('li', { hasText: 'Gamma task' }).first();
    const alphaRow = page.locator('li', { hasText: 'Alpha task' }).first();
    const modKey = process.platform === 'darwin' ? 'Meta' : 'Control';
    await gammaRow.click({ modifiers: [modKey] });
    await expect(page.getByTestId('bulk-action-bar')).toBeVisible();
    await expect(page.getByTestId('bulk-selected-count')).toHaveText('1 selected');

    await alphaRow.click({ modifiers: ['Shift'] });
    await expect(page.getByTestId('bulk-selected-count')).toHaveText('3 selected');

    // 3. Bulk Reschedule to Tomorrow
    await page.getByTestId('bulk-action-reschedule').click();
    await page.getByTestId('bulk-reschedule-tomorrow').click();
    await expect(page.getByTestId('bulk-action-bar')).not.toBeVisible();
    await expect(
      page.getByRole('status').filter({ hasText: /Rescheduled 3 tasks/i }),
    ).toBeVisible();

    // 4. Bulk Move "Alpha task" to "Destination List"
    await page.getByTestId('list-select-mode-toggle').click();
    await page.locator('li', { hasText: 'Alpha task' }).first().click();
    await expect(page.getByTestId('bulk-action-bar')).toBeVisible();
    await page.getByTestId('bulk-action-move').click();
    await page.locator('[data-testid^="bulk-move-list-"]', { hasText: 'Destination List' }).click();
    await expect(page.locator('li', { hasText: 'Alpha task' })).not.toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: /Moved 1 task/i })).toBeVisible();

    // 5. Bulk Complete "Parent task" + "Beta task" -> triggers SubtaskCompletionModal
    await parentRow.click({ modifiers: [modKey] });
    await page.locator('li', { hasText: 'Beta task' }).first().click();
    await expect(page.getByTestId('bulk-selected-count')).toHaveText('2 selected');
    await page.getByTestId('bulk-action-complete').click();

    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Yes, complete all' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: /Completed 2 tasks/i })).toBeVisible();

    // 6. Bulk Delete with Undo -> tasks restored and still present after reload
    await gammaRow.click({ modifiers: [modKey] });
    await page.getByTestId('bulk-action-delete').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByTestId('bulk-delete-confirm').click();

    // Optimistically hidden + Undo toast visible
    await expect(page.locator('li', { hasText: 'Gamma task' })).not.toBeVisible();
    const undoBtn = page.getByTestId('toast-undo-bulk-delete');
    await expect(undoBtn).toBeVisible();
    await undoBtn.click();

    await expect(page.locator('li', { hasText: 'Gamma task' })).toBeVisible();
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator('li', { hasText: 'Gamma task' })).toBeVisible();

    // 7. Bulk Delete again -> let 5s timer expire -> stays gone after reload
    await page
      .locator('li', { hasText: 'Gamma task' })
      .first()
      .click({ modifiers: [modKey] });
    await page.getByTestId('bulk-action-delete').click();
    await page.getByTestId('bulk-delete-confirm').click();
    await expect(page.locator('li', { hasText: 'Gamma task' })).not.toBeVisible();

    // Wait for the 5-second Undo window to expire and flush
    await page.waitForTimeout(5800);
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator('li', { hasText: 'Gamma task' })).not.toBeVisible();
  });

  test('signed-in Smart View (Today): select multiple tasks across lists and bulk complete', async ({
    page,
  }) => {
    const user = createTestUser('bulk_smart');
    await signInAs(page, user);

    // Create two lists with tasks due Today (using bulk reschedule -> Today for reliability)
    await addTask(page, 'Smart item one');
    await page.getByTestId('list-select-mode-toggle').click();
    await page.locator('li', { hasText: 'Smart item one' }).first().click();
    await page.getByTestId('bulk-action-reschedule').click();
    await page.getByTestId('bulk-reschedule-today').click();
    await expect(page.getByRole('status').filter({ hasText: /Rescheduled 1 task/i })).toBeVisible();

    await page.getByRole('button', { name: 'Create New List' }).click();
    await page.locator('#create-list-name').fill('Second List');
    await page.getByRole('button', { name: 'Create List', exact: true }).click();
    await expect(page.locator('aside').getByText('Second List')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Second List');
    await selectSidebarList(page, 'Second List');

    await addTask(page, 'Smart item two');
    await page.getByTestId('list-select-mode-toggle').click();
    await page.locator('li', { hasText: 'Smart item two' }).first().click();
    await page.getByTestId('bulk-action-reschedule').click();
    await page.getByTestId('bulk-reschedule-today').click();
    await expect(page.getByRole('status').filter({ hasText: /Rescheduled 1 task/i })).toBeVisible();

    // Open Today Smart View
    await page.getByTestId('sidebar-smart-view-today').click();
    await expect(page.getByTestId('smart-view-panel-today')).toBeVisible();
    await expect(page.getByText('Smart item one')).toBeVisible();
    await expect(page.getByText('Smart item two')).toBeVisible();

    // Enter Selection Mode via Select button, Select All, and Complete
    await page.getByTestId('smart-view-select-mode-toggle').click();
    await page.getByTestId('smart-view-select-all').click();
    await expect(page.getByTestId('bulk-selected-count')).toHaveText('2 selected');

    await page.getByTestId('bulk-action-complete').click();
    await expect(page.getByTestId('smart-view-empty-today')).toBeVisible();
  });

  test('Guest Mode: Selection Mode, bulk complete, bulk move, and bulk delete Undo + confirmed expiry', async ({
    page,
  }) => {
    await gotoGuestList(page);

    await page.getByRole('button', { name: 'Create New List' }).click();
    await page.locator('#create-list-name').fill('Guest Target');
    await page.getByRole('button', { name: 'Create List', exact: true }).click();
    await expect(page.locator('aside').getByText('Guest Target')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Guest Target');

    await selectSidebarList(page, 'My Tasks');

    await addTask(page, 'Guest one');
    await addTask(page, 'Guest two');
    await addTask(page, 'Guest three');

    // Bulk complete Guest one
    await page.getByTestId('list-select-mode-toggle').click();
    await page.locator('li', { hasText: 'Guest one' }).first().click();
    await page.getByTestId('bulk-action-complete').click();
    await expect(page.getByRole('status').filter({ hasText: /Completed 1 task/i })).toBeVisible();

    // Bulk move Guest two to Guest Target
    await page.getByTestId('list-select-mode-toggle').click();
    await page.locator('li', { hasText: 'Guest two' }).first().click();
    await page.getByTestId('bulk-action-move').click();
    await page.locator('[data-testid^="bulk-move-list-"]', { hasText: 'Guest Target' }).click();
    await expect(page.locator('li', { hasText: 'Guest two' })).not.toBeVisible();

    // Bulk delete Guest three -> Undo -> stays present -> delete again -> let expire -> stays gone on reload
    await page.getByTestId('list-select-mode-toggle').click();
    await page.locator('li', { hasText: 'Guest three' }).first().click();
    await page.getByTestId('bulk-action-delete').click();
    await page.getByTestId('bulk-delete-confirm').click();

    await expect(page.locator('li', { hasText: 'Guest three' })).not.toBeVisible();
    await page.getByTestId('toast-undo-bulk-delete').click();
    await expect(page.locator('li', { hasText: 'Guest three' })).toBeVisible();

    await page.getByTestId('list-select-mode-toggle').click();
    await page.locator('li', { hasText: 'Guest three' }).first().click();
    await page.getByTestId('bulk-action-delete').click();
    await page.getByTestId('bulk-delete-confirm').click();
    await expect(page.locator('li', { hasText: 'Guest three' })).not.toBeVisible();

    await page.waitForTimeout(5500);
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator('li', { hasText: 'Guest three' })).not.toBeVisible();
  });

  test('Bulk reschedule preserves recurring task schedule anchor (#397, #435)', async ({
    page,
  }) => {
    const user = createTestUser('bulk_anchor');
    await signInAs(page, user);

    const { tomorrow, anchorDate, expectedNextMonth } = computeMonthlyAnchorDates();

    await addTask(page, 'Anchor check task');
    const taskRow = page.locator('li', { hasText: 'Anchor check task' }).first();
    await expect(taskRow).toBeVisible();

    // Set Monthly recurrence anchored on the first anchorDay strictly after tomorrow at 9:00 AM
    await taskRow.getByTestId('task-title').click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('#edit-task-reminder').fill(toDatetimeLocal(anchorDate));
    await dialog.getByRole('button', { name: 'Monthly', exact: true }).click();
    await Promise.all([
      page.waitForResponse((res) => res.ok() && isFormIntentResponse(res, 'updateTodo')),
      dialog.getByRole('button', { name: 'Save Changes' }).click(),
    ]);
    await expect(dialog).not.toBeVisible();

    const reminderBtn = taskRow.locator('button[title^="Reminder: "]');
    await expect(reminderBtn).toBeVisible();
    const anchorTitle = await reminderBtn.getAttribute('title');

    // Bulk-reschedule to Tomorrow and verify reminder moved to Tomorrow 9:00 AM
    await runBulkActionAndWait(
      page,
      taskRow,
      async () => {
        await page.getByTestId('bulk-action-reschedule').click();
        await page.getByTestId('bulk-reschedule-tomorrow').click();
      },
      /Rescheduled 1 task/i,
    );
    await expect(reminderBtn).not.toHaveAttribute('title', anchorTitle!);
    await assertEditReminderValueAfterBulk(page, taskRow, toDatetimeLocal(tomorrow));

    // Bulk-complete and verify it snaps back to the original anchorDate (not tomorrow + 1 month)
    const tomorrowTitle = await reminderBtn.getAttribute('title');
    await runBulkActionAndWait(
      page,
      taskRow,
      () => page.getByTestId('bulk-action-complete').click(),
      /rescheduled 1 recurring/i,
    );
    await expect(reminderBtn).not.toHaveAttribute('title', tomorrowTitle!);
    await assertEditReminderValueAfterBulk(page, taskRow, toDatetimeLocal(anchorDate));

    // Completing the anchored occurrence advances by 1 month along the original anchor cadence
    await runBulkActionAndWait(
      page,
      taskRow,
      () => page.getByTestId('bulk-action-complete').click(),
      /rescheduled 1 recurring/i,
    );
    await expect(reminderBtn).not.toHaveAttribute('title', anchorTitle!);
    await assertEditReminderValueAfterBulk(page, taskRow, toDatetimeLocal(expectedNextMonth));
  });

  test('Shared list collaborator mixed bulk delete (direct + request) with atomic 5s Undo (#397)', async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    await suppressWhatsNew(ownerPage);

    const owner = createTestUser('bulk_owner');
    await signInAs(ownerPage, owner);

    await ownerPage.getByRole('button', { name: 'Create new list' }).click();
    await ownerPage.locator('#create-list-name').fill('Shared Bulk List');
    await ownerPage.getByRole('button', { name: 'Create List', exact: true }).click();
    await ownerPage.locator('aside nav').getByText('Shared Bulk List').click();
    await expect(ownerPage.getByRole('heading', { level: 1 })).toContainText('Shared Bulk List');

    const listUrl = ownerPage.url();
    const listId = listUrl.split('/').pop()!;

    await addTask(ownerPage, 'Owner item');
    await expect(ownerPage.locator('li', { hasText: 'Owner item' })).toBeVisible();

    // Set list to Collaborative (public_edit)
    await ownerPage.getByRole('button', { name: /^Share List/ }).click();
    await ownerPage.getByRole('button', { name: /Collaborative/i }).click();
    await expect(ownerPage.getByRole('button', { name: /^Share List/ })).toContainText(
      'Collaborative',
    );

    // Collaborator opens shared list and adds their own task
    const collabContext = await browser.newContext();
    const collabPage = await collabContext.newPage();
    await suppressWhatsNew(collabPage);

    const collab = createTestUser('bulk_collab');
    await signInAs(collabPage, collab);
    await collabPage.goto(`/${listId}`);
    await waitForHydration(collabPage);
    await expect(collabPage.getByRole('heading', { level: 1 })).toContainText('Shared Bulk List');

    await addTask(collabPage, 'Collab item');
    await expect(collabPage.locator('li', { hasText: 'Collab item' })).toBeVisible();

    // Select both "Owner item" and "Collab item" and tap Delete
    await collabPage.getByTestId('list-select-mode-toggle').click();
    await collabPage.locator('li', { hasText: 'Owner item' }).first().click();
    await collabPage.locator('li', { hasText: 'Collab item' }).first().click();
    await expect(collabPage.getByTestId('bulk-selected-count')).toHaveText('2 selected');

    await collabPage.getByTestId('bulk-action-delete').click();
    const confirmModal = collabPage.getByRole('dialog');
    await expect(confirmModal).toBeVisible();
    await expect(confirmModal).toContainText(
      '1 task will be deleted, and 1 task will send delete requests',
    );
    await expect(confirmModal).toContainText('5 seconds to undo');

    // Confirm -> both tasks optimistically hidden + mixed Undo toast visible -> click Undo
    await collabPage.getByTestId('bulk-delete-confirm').click();
    await expect(collabPage.locator('li', { hasText: 'Owner item' })).not.toBeVisible();
    await expect(collabPage.locator('li', { hasText: 'Collab item' })).not.toBeVisible();
    await expect(
      collabPage.getByRole('status').filter({
        hasText: /Deleting 1 task and sending 1 delete request/i,
      }),
    ).toBeVisible();

    await collabPage.getByTestId('toast-undo-bulk-delete').click();
    await expect(collabPage.locator('li', { hasText: 'Owner item' })).toBeVisible();
    await expect(collabPage.locator('li', { hasText: 'Collab item' })).toBeVisible();

    // Reload and verify both tasks remain with no pending delete request created
    await collabPage.reload();
    await waitForHydration(collabPage);
    await expect(collabPage.locator('li', { hasText: 'Owner item' })).toBeVisible();
    await expect(collabPage.locator('li', { hasText: 'Collab item' })).toBeVisible();
    await expect(
      collabPage.locator('li', { hasText: 'Owner item' }).getByText('Delete requested'),
    ).toHaveCount(0);

    // Repeat Delete -> Confirm -> let 5s Undo timer expire -> reload and verify results
    await collabPage.getByTestId('list-select-mode-toggle').click();
    await collabPage.locator('li', { hasText: 'Owner item' }).first().click();
    await collabPage.locator('li', { hasText: 'Collab item' }).first().click();
    await collabPage.getByTestId('bulk-action-delete').click();
    await collabPage.getByTestId('bulk-delete-confirm').click();
    await expect(collabPage.locator('li', { hasText: 'Owner item' })).not.toBeVisible();
    await expect(collabPage.locator('li', { hasText: 'Collab item' })).not.toBeVisible();

    await collabPage.waitForTimeout(5800);
    await collabPage.reload();
    await waitForHydration(collabPage);

    await expect(collabPage.locator('li', { hasText: 'Collab item' })).not.toBeVisible();
    const ownerRowAfter = collabPage.locator('li', { hasText: 'Owner item' }).first();
    await expect(ownerRowAfter).toBeVisible();
    await expect(ownerRowAfter.getByText('Delete requested')).toBeVisible();

    await ownerContext.close();
    await collabContext.close();
  });
});

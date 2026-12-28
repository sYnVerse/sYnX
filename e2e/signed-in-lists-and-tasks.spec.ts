import { test, expect } from '@playwright/test';
import { addTask, createTestUser, signInAs, suppressWhatsNew, waitForHydration } from './helpers';

test.describe('Signed-in Lists & Tasks Suite', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test('list CRUD, preset category tags, and custom category tags', async ({ page }) => {
    const user = createTestUser('lists');
    await signInAs(page, user);

    // Create a new list with preset category "Work"
    await page.getByRole('button', { name: 'Create new list' }).click();
    await expect(page.getByRole('heading', { name: 'Create New List' })).toBeVisible();

    await page.locator('#create-list-name').fill('Work Deliverables');
    await page.getByRole('button', { name: /Work/i }).click();
    await page.getByRole('button', { name: 'Create List' }).click();

    // Verify list heading and category tag badge in header
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Work Deliverables');
    await expect(page.getByTitle('Edit Category Tag')).toContainText('Work');

    // Click category badge to edit category to Custom
    await page.getByTitle('Edit Category Tag').click();
    await expect(page.getByRole('heading', { name: 'Edit Category Tag' })).toBeVisible();

    await page.getByRole('button', { name: /Custom/i }).click();
    await page.locator('#edit-list-custom-category').fill('Sprint 42');
    await page.getByRole('button', { name: 'Save Category' }).click();

    // Confirm updated custom category tag
    await expect(page.getByTitle('Edit Category Tag')).toContainText('Sprint 42');

    // Header inline rename
    await page.getByTitle('Click to rename').click();
    const titleInput = page.locator('input.font-display');
    await titleInput.fill('Sprint Deliverables');
    await titleInput.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Sprint Deliverables');

    // Sidebar rename
    const listRow = page
      .locator('aside nav')
      .locator('div.group', { hasText: 'Sprint Deliverables' });
    await listRow.hover();
    await listRow.getByTitle('Rename list').click();
    await expect(page.getByRole('heading', { name: 'Rename List' })).toBeVisible();
    await page
      .locator("div.fixed.inset-0 input[placeholder='Enter new list name...']")
      .fill('Final Deliverables');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Final Deliverables');

    // Sidebar delete
    const renamedRow = page
      .locator('aside nav')
      .locator('div.group', { hasText: 'Final Deliverables' });
    await renamedRow.hover();
    await renamedRow.getByTitle('Delete list').click();
    await expect(page.getByRole('heading', { name: 'Delete this list?' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete List', exact: true }).click();

    // Confirm deleted and redirected to primary list
    await expect(page.locator('aside nav').getByText('Final Deliverables')).not.toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).not.toContainText('Final Deliverables');
  });

  test('task & subtask lifecycle: creation, inline edit, subtasks, completed toggles, and clear completed', async ({
    page,
  }) => {
    const user = createTestUser('tasks');
    await signInAs(page, user);

    // 1. Create parent task
    await addTask(page, 'Architecture Refactor');
    const parentTask = page.getByRole('listitem').first();
    await expect(parentTask).toBeVisible();
    await expect(parentTask).toContainText('Architecture Refactor');

    // 2. Edit task text inline via double-click
    await parentTask.getByText('Architecture Refactor').dblclick();
    const editInput = parentTask.locator("input[type='text']");
    await expect(editInput).toBeVisible();
    await editInput.fill('Architecture Overhaul');
    await parentTask.getByRole('button', { name: 'Save' }).click();
    await expect(parentTask).toContainText('Architecture Overhaul');

    // 3. Add subtask
    await parentTask.getByTitle('Add Subtask').click();
    const subtaskInput = page.getByPlaceholder('New subtask name...');
    await subtaskInput.fill('Design Data Flow');
    await subtaskInput.press('Enter');

    const subtaskItem = page.locator('li', { hasText: 'Design Data Flow' });
    await expect(subtaskItem).toBeVisible();

    // 4. Complete subtask -> moves to completed subtasks collapsible section
    await subtaskItem.locator('button[data-checked]').click();
    const completedSubtaskToggle = page.getByRole('button', { name: /Completed subtasks/i });
    await expect(completedSubtaskToggle).toBeVisible();

    // Expand completed subtasks toggle and uncomplete
    await completedSubtaskToggle.click();
    await expect(subtaskItem).toBeVisible();
    await Promise.all([
      page.waitForResponse((resp) => resp.request().method() === 'POST' && resp.ok()),
      subtaskItem.locator('button[data-checked]').click(),
    ]);
    await expect(subtaskItem).toBeVisible();

    // 5. Delete subtask via ••• menu
    await subtaskItem.getByTestId('task-more-actions').click();
    await page.getByRole('menuitem', { name: 'Delete task' }).click();
    await expect(subtaskItem).not.toBeVisible();

    // 6. Complete parent task -> moves to completed tasks collapsible section
    await parentTask.locator('button[data-checked]').first().click();
    const completedTasksToggle = page.getByRole('button', { name: /Completed tasks/i });
    await expect(completedTasksToggle).toBeVisible();

    // 7. Clear completed tasks
    await page.getByRole('button', { name: 'Clear completed' }).click();
    await expect(page.locator('li', { hasText: 'Architecture Overhaul' })).not.toBeVisible();
    await expect(completedTasksToggle).not.toBeVisible();
  });

  test('task details modal: priority, duration, recurrence, quick reminder presets, and clickable row badges (#291)', async ({
    page,
  }) => {
    const user = createTestUser('pickers');
    await signInAs(page, user);

    await addTask(page, 'Task With All Pickers');
    const taskItem = page.locator('li', { hasText: 'Task With All Pickers' });
    await expect(taskItem).toBeVisible();

    // No unset inline picker buttons are rendered on the clean row
    await expect(taskItem.getByTitle('Set Duration')).toHaveCount(0);
    await expect(taskItem.getByTitle('Repeat Settings')).toHaveCount(0);
    await expect(taskItem.getByTitle('Set reminder')).toHaveCount(0);

    // Open details modal and set priority, duration, recurrence, and reminder preset
    await taskItem.getByTestId('task-title').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Edit Task Details' })).toBeVisible();

    await dialog.getByRole('button', { name: 'High', exact: true }).click();
    await dialog.getByRole('button', { name: '45m', exact: true }).click();
    await dialog.getByRole('button', { name: 'Daily', exact: true }).click();
    await dialog.getByRole('button', { name: 'Remind in 15 minutes' }).click();

    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).not.toBeVisible();

    await expect(taskItem.getByTestId('task-badge-priority')).toContainText(/High/i);
    await expect(taskItem.getByTestId('task-badge-duration')).toContainText('45m');
    await expect(taskItem.getByTestId('task-badge-recurrence')).toContainText(/daily/i);
    await expect(taskItem.getByTestId('task-badge-reminder')).toBeVisible();

    // Reload page to confirm all properties persisted in D1
    await page.reload();
    await waitForHydration(page);

    const reloadedItem = page.locator('li', { hasText: 'Task With All Pickers' });
    await expect(reloadedItem).toBeVisible();
    await expect(reloadedItem.getByTestId('task-badge-priority')).toContainText(/High/i);
    await expect(reloadedItem.getByTestId('task-badge-duration')).toContainText('45m');
    await expect(reloadedItem.getByTestId('task-badge-recurrence')).toContainText(/daily/i);
    await expect(reloadedItem.getByTestId('task-badge-reminder')).toBeVisible();

    // Clicking a badge reopens the details modal
    await reloadedItem.getByTestId('task-badge-duration').click();
    await expect(
      page.getByRole('dialog').getByRole('heading', { name: 'Edit Task Details' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();
  });

  test('toolbar sort and filter persistence across reloads', async ({ page }) => {
    const user = createTestUser('sortfilter');
    await signInAs(page, user);

    // Add two tasks and complete one
    await addTask(page, 'First Active Task');
    await addTask(page, 'Second Completed Task');
    const secondTask = page.locator('li', { hasText: 'Second Completed Task' });
    await secondTask.locator('button[data-checked]').click();

    // Change Sort to Priority
    const sortSelect = page.locator("div:has(> span:text('Sort by')) select");
    await sortSelect.selectOption('priority');
    await expect(sortSelect).toHaveValue('priority');

    // Filter to Active -> only active task visible
    await page.getByRole('button', { name: /^Active/ }).click();
    await expect(page.getByRole('button', { name: /^Active/ })).toHaveClass(/bg-themeAccentBg/);
    await expect(page.locator('li', { hasText: 'First Active Task' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Completed tasks/i })).not.toBeVisible();

    // Reload page
    await page.reload();
    await waitForHydration(page);

    // Verify sort is remembered from storage and default All filter restored
    await expect(sortSelect).toHaveValue('priority');
    await expect(page.getByRole('button', { name: /^All/ })).toHaveClass(/bg-themeAccentBg/);
    await expect(page.locator('li', { hasText: 'First Active Task' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Completed tasks/i })).toBeVisible();
  });

  test('calendar view: unscheduled list, quick add date cell, edit task and clear date', async ({
    page,
  }) => {
    const user = createTestUser('calendar');
    await signInAs(page, user);

    // Create an unscheduled task in List view
    await addTask(page, 'Unscheduled Background Task');

    // Switch to Calendar View
    await page.getByRole('button', { name: '📅 Calendar' }).click();
    await expect(page.getByRole('heading', { name: /Unscheduled Tasks/ })).toBeVisible();
    await expect(page.getByText('Unscheduled Background Task')).toBeVisible();

    // Quick add task on today's date cell
    const todayCell = page.locator('div.ring-1.ring-themeAccentRing\\/40');
    await todayCell.hover();
    const plusBtn = todayCell.getByTitle('Add task on this day');
    await plusBtn.click();

    await expect(page.getByRole('heading', { name: 'Quick Add Task' })).toBeVisible();
    await page.locator('#quick-add-task-text').fill('Scheduled Calendar Event');
    await page.getByRole('button', { name: 'Add Task', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Quick Add Task' })).not.toBeVisible();

    // Verify the scheduled event appears on the cell
    const eventBtn = todayCell.getByRole('button', { name: 'Scheduled Calendar Event' });
    await expect(eventBtn).toBeVisible();

    // Click event to open EditTaskModal
    await eventBtn.dispatchEvent('click');
    await expect(page.getByRole('heading', { name: 'Edit Task Details' })).toBeVisible();

    // Click Clear Date to unschedule it
    await page.getByRole('button', { name: 'Clear Date' }).click();
    await page.getByRole('button', { name: 'Save Changes' }).click();

    // Confirm it moved to the Unscheduled Tasks panel
    await expect(page.getByRole('heading', { name: /Unscheduled Tasks/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Scheduled Calendar Event' })).toBeVisible();

    // Switch back to List view
    await page.getByRole('button', { name: '📝 List' }).click();
    await expect(page.locator('li', { hasText: 'Scheduled Calendar Event' })).toBeVisible();
  });

  test('optimistic check-off shows checked state while pending and reverts visibly on error (#170)', async ({
    page,
  }) => {
    const user = createTestUser('optimistic_rollback');
    await signInAs(page, user);

    await addTask(page, 'Optimistic Fail Task');
    const listId = new URL(page.url()).pathname.slice(1);

    let failNextSetCompleted = true;
    let releaseRequest!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRequest = resolve;
    });

    await page.route(
      (url) => url.pathname === `/${listId}.data` || url.pathname === `/${listId}`,
      async (route) => {
        const req = route.request();
        if (req.method() !== 'POST') {
          await route.continue();
          return;
        }
        const params = new URLSearchParams(req.postData() ?? '');
        if (failNextSetCompleted && params.get('intent') === 'setCompleted') {
          failNextSetCompleted = false;
          // Force a real 404/error response through React Router's action pipeline
          params.set('id', 'nonexistent-task-id');
          await gate;
          await route.continue({ postData: params.toString() });
          return;
        }
        await route.continue();
      },
    );

    const taskItem = page.locator('li', { hasText: 'Optimistic Fail Task' });
    const checkbox = taskItem.locator('button[data-checked]');
    await expect(checkbox).toHaveAttribute('data-checked', 'false');

    // Click check-off and verify optimistic state updates immediately while request is held
    await checkbox.click();
    await expect(checkbox).toHaveAttribute('data-checked', 'true');

    // Release failed write -> reverts checkbox and shows visible error toast
    releaseRequest();
    await expect(checkbox).toHaveAttribute('data-checked', 'false');
    await expect(page.getByRole('status')).toContainText("Couldn't save, change undone");

    // Retrying normally succeeds and moves task to Completed
    await checkbox.click();
    await expect(page.getByRole('button', { name: /Completed tasks, 1/ })).toBeVisible();
  });

  test('subtask completion prompt supports Cancel, No (promote), and Yes (complete all) (#213)', async ({
    page,
  }) => {
    const user = createTestUser('subtask_prompt');
    await signInAs(page, user);

    // 1. Parent task with open subtasks and one already-completed subtask
    await addTask(page, 'Release Prep');
    const releaseParent = page.locator('li', { hasText: 'Release Prep' });
    await expect(releaseParent).toBeVisible();

    for (const subTitle of ['Open Sub A', 'Open Sub B', 'Done Sub C']) {
      await releaseParent.getByTitle('Add Subtask').click();
      const subtaskInput = page.getByPlaceholder('New subtask name...');
      await subtaskInput.fill(subTitle);
      await subtaskInput.press('Enter');
      await expect(page.locator('li', { hasText: subTitle })).toBeVisible();
    }

    // Complete "Done Sub C" so it stays attached to the parent
    await page.locator('li', { hasText: 'Done Sub C' }).locator('button[data-checked]').click();
    await expect(page.getByRole('button', { name: /Completed subtasks, 1/ })).toBeVisible();

    // Check off parent -> Cancel leaves everything unchanged
    await releaseParent.locator('button[data-checked]').first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Complete subtasks too?');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).not.toBeVisible();
    await expect(releaseParent.locator('button[data-checked]').first()).toHaveAttribute(
      'data-checked',
      'false',
    );

    // Check off parent -> "No, keep open" completes parent and promotes open subtasks to top level
    await releaseParent.locator('button[data-checked]').first().click();
    await expect(dialog).toBeVisible();
    const promoteDone = page.waitForResponse(
      (resp) => resp.request().method() === 'POST' && resp.status() === 200,
    );
    await dialog.getByRole('button', { name: 'No, keep open' }).click();
    await expect(dialog).not.toBeVisible();
    await promoteDone;

    const completedToggle = page.getByRole('button', { name: /Completed tasks, 1/ });
    await expect(completedToggle).toBeVisible();
    await expect(page.locator('li', { hasText: 'Open Sub A' })).toBeVisible();
    await expect(page.locator('li', { hasText: 'Open Sub B' })).toBeVisible();

    // Expanding Completed shows "Release Prep" still holds its 1 already-completed subtask
    await completedToggle.click();
    await expect(page.locator('li', { hasText: 'Release Prep' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Completed subtasks, 1/ })).toBeVisible();

    // 2. Second parent -> "Yes, complete all" marks parent and open subtasks complete
    await addTask(page, 'Deploy Flow');
    const deployParent = page.locator('li', { hasText: 'Deploy Flow' });
    await deployParent.getByTitle('Add Subtask').click();
    const deploySubInput = page.getByPlaceholder('New subtask name...');
    await deploySubInput.fill('Run Smoke');
    await deploySubInput.press('Enter');
    await expect(page.locator('li', { hasText: 'Run Smoke' })).toBeVisible();

    await deployParent.locator('button[data-checked]').first().click();
    await expect(dialog).toBeVisible();
    const completeAllDone = page.waitForResponse(
      (resp) => resp.request().method() === 'POST' && resp.status() === 200,
    );
    await dialog.getByRole('button', { name: 'Yes, complete all' }).click();
    await expect(dialog).not.toBeVisible();

    await expect(page.getByRole('button', { name: /Completed tasks, 2/ })).toBeVisible();
    await expect(page.locator('li', { hasText: 'Run Smoke' })).not.toBeVisible();
    await completeAllDone;

    // Reload to confirm persistence in D1
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByRole('button', { name: /Completed tasks, 2/ })).toBeVisible();
    await expect(page.locator('li', { hasText: 'Open Sub A' })).toBeVisible();
    await expect(page.locator('li', { hasText: 'Open Sub B' })).toBeVisible();
  });
});

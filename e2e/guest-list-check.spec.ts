import { test, expect } from '@playwright/test';
import { gotoGuestList, suppressWhatsNew, waitForHydration } from './helpers';

test.describe('List page smoke tests', () => {
  test.beforeEach(async ({ page }) => {
    // Suppress the auto-opening What's New modal during smoke tests
    await suppressWhatsNew(page);
  });

  test('creates a new list', async ({ page }) => {
    await gotoGuestList(page);

    // Open the create list dialog from the sidebar
    await page.getByRole('button', { name: 'Create new list' }).click();
    await expect(page.getByRole('heading', { name: 'Create New List' })).toBeVisible();

    // Fill in the list name and submit
    await page.locator('#create-list-name').fill('Groceries');
    await page.getByRole('button', { name: 'Create List' }).click();

    // The dialog should close and the page should navigate to the new list
    await expect(page.getByRole('heading', { name: 'Create New List' })).not.toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Groceries');
    await expect(page.locator('aside').getByText('Groceries')).toBeVisible();
  });

  test('adds a task, marks it complete, and deletes it', async ({ page }) => {
    await gotoGuestList(page);

    // Add a new task
    const taskInput = page.getByPlaceholder('What needs to be done?');
    await taskInput.fill('Buy milk');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(taskInput).toHaveValue('');

    // Verify task appears in the list
    const taskItem = page.locator('li', { hasText: 'Buy milk' });
    await expect(taskItem).toBeVisible();

    // Mark task complete
    const checkbox = taskItem.locator('button[data-checked]');
    await checkbox.click();

    // The completed task moves to the Completed section at the bottom
    const completedToggle = page.getByRole('button', { name: /Completed tasks, 1/ });
    await expect(completedToggle).toBeVisible();

    // Expand the completed section to see the task
    await completedToggle.click();
    await expect(taskItem).toBeVisible();
    await expect(taskItem.locator("button[data-checked='true']")).toBeVisible();

    // Delete the task via ••• menu
    await taskItem.getByTestId('task-more-actions').click();
    await page.getByRole('menuitem', { name: 'Delete task' }).click();
    await expect(page.getByText('Buy milk')).not.toBeVisible();
    await expect(page.getByRole('button', { name: /Completed tasks/ })).not.toBeVisible();
  });

  test('adds a subtask and checks that it moves to the Completed section once completed', async ({
    page,
  }) => {
    await gotoGuestList(page);

    // Add a parent task and wait for the create fetcher to finish clearing the input
    const taskInput = page.getByPlaceholder('What needs to be done?');
    await taskInput.fill('Parent task');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(taskInput).toHaveValue('');

    const parentTask = page.locator('li', { hasText: 'Parent task' });
    await expect(parentTask).toBeVisible();

    // Open subtask input
    await parentTask.getByRole('button', { name: 'Add Subtask' }).click();
    const subtaskInput = page.getByPlaceholder('New subtask name...');
    await expect(subtaskInput).toBeVisible();

    // Fill and submit the subtask
    await subtaskInput.fill('Subtask 1');
    await subtaskInput.press('Enter');

    // Verify subtask is visible under parent
    const subtaskItem = page.locator('li', { hasText: 'Subtask 1' });
    await expect(subtaskItem).toBeVisible();

    // Mark subtask as complete
    const subtaskCheckbox = subtaskItem.locator('button[data-checked]');
    await subtaskCheckbox.click();

    // Completed subtask moves to the completed subtask section (collapsed by default)
    const subtaskCompletedToggle = page.getByRole('button', { name: /Completed subtasks, 1/ });
    await expect(subtaskCompletedToggle).toBeVisible();
    await expect(subtaskItem).not.toBeVisible();

    // Expand completed subtasks section and verify subtask is there and checked
    await subtaskCompletedToggle.click();
    await expect(subtaskItem).toBeVisible();
    await expect(subtaskItem.locator("button[data-checked='true']")).toBeVisible();
  });

  test('changes the sort and confirms the list remembers it after a reload', async ({ page }) => {
    await gotoGuestList(page);

    const sortSelect = page.locator("div:has(> span:text-is('Sort by')) select");
    await expect(sortSelect).toHaveValue('reminder');

    // Change sort to Alphabetical
    await sortSelect.selectOption('alphabetical');
    await expect(sortSelect).toHaveValue('alphabetical');

    // Reload the page and verify sort selection persists
    await page.reload();
    await waitForHydration(page);
    await expect(sortSelect).toHaveValue('alphabetical');
  });

  test('switches to the calendar view and back', async ({ page }) => {
    await gotoGuestList(page);

    // Calendar elements should not be visible in list view
    await expect(page.getByRole('button', { name: 'Today', exact: true })).not.toBeVisible();

    // Switch to calendar view
    await page.getByRole('button', { name: '📅 Calendar' }).click();
    await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeVisible();
    await expect(page.getByText('Sun', { exact: true })).toBeVisible();

    // Switch back to list view
    await page.getByRole('button', { name: '📝 List' }).click();
    await expect(page.getByRole('button', { name: 'Today', exact: true })).not.toBeVisible();
  });

  test('opens overflow menu on the bottom-most item without getting clipped inside the scrolling list (#140)', async ({
    page,
  }) => {
    await gotoGuestList(page);

    const taskInput = page.getByPlaceholder('What needs to be done?');
    const addButton = page.getByRole('button', { name: 'Add', exact: true });
    for (let i = 1; i <= 6; i++) {
      await taskInput.fill(`Task item ${i}`);
      await addButton.click();
      await expect(page.locator('li', { hasText: `Task item ${i}` })).toBeVisible();
      await expect(taskInput).toHaveValue('');
    }

    const lastTask = page.locator('li', { hasText: 'Task item 6' });
    await lastTask.scrollIntoViewIfNeeded();

    // Open ••• overflow menu on the last task
    await lastTask.getByTestId('task-more-actions').click();

    // The FloatingPopover options should be fully visible and not clipped by the viewport
    const deleteOption = page.getByRole('menuitem', { name: 'Delete task' });
    await expect(deleteOption).toBeVisible();

    const box = await deleteOption.boundingBox();
    expect(box).not.toBeNull();
    const viewport = page.viewportSize();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);

    // Clicking Edit details lets us update priority and shows the clickable High badge
    await page.getByRole('menuitem', { name: 'Edit details' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'High', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(lastTask.getByTestId('task-badge-priority')).toContainText(/High/i);
  });

  test('opens overflow menu and details modal cleanly on narrow mobile viewport (#138)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await gotoGuestList(page);

    const taskInput = page.getByPlaceholder('What needs to be done?');
    await taskInput.fill('Narrow screen task');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.locator('li', { hasText: 'Narrow screen task' })).toBeVisible();

    const taskItem = page.locator('li', { hasText: 'Narrow screen task' });
    const moreButton = taskItem.getByTestId('task-more-actions');
    await expect(moreButton).toBeVisible();
    await moreButton.click();

    // Overflow popover items must fit cleanly inside the 360px narrow viewport
    const editDetailsItem = page.getByRole('menuitem', { name: 'Edit details' });
    await expect(editDetailsItem).toBeVisible();

    const box = await editDetailsItem.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360);

    // Open details modal, set duration 5m, and confirm duration badge appears
    await editDetailsItem.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: '5m', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(taskItem.getByTestId('task-badge-duration')).toContainText('5m');
  });

  test('creates a list with no category by default, allows adding a category tag, and clearing it back to none (#139)', async ({
    page,
  }) => {
    await gotoGuestList(page);

    // Open create list modal
    await page.getByRole('button', { name: 'Create new list' }).click();
    await expect(page.getByRole('heading', { name: 'Create New List' })).toBeVisible();

    // Verify "None" is selected by default
    const noneChip = page.getByRole('button', { name: '🚫 None' });
    await expect(noneChip).toBeVisible();

    // Fill in name and create
    await page.locator('#create-list-name').fill('No Tag List');
    await page.getByRole('button', { name: 'Create List' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toContainText('No Tag List');

    // The uncategorized list header should show "+ Add Tag" button and no category tag
    const addTagButton = page.getByRole('button', { name: '+ Add Tag' });
    await expect(addTagButton).toBeVisible();

    // Click "+ Add Tag" to open category dialog
    await addTagButton.click();
    await expect(page.getByRole('heading', { name: 'Edit Category Tag' })).toBeVisible();

    // Select "Shopping" tag and save
    const shoppingChip = page.getByRole('button', { name: '🛒 Shopping' });
    await shoppingChip.click();
    await page.getByRole('button', { name: 'Save Category' }).click();

    // Header now shows the category tag
    const categoryTag = page.getByRole('button', { name: '🛒 Shopping' });
    await expect(categoryTag).toBeVisible();
    await expect(addTagButton).not.toBeVisible();

    // Click category tag to open Edit Category Tag dialog again
    await categoryTag.click();
    await expect(page.getByRole('heading', { name: 'Edit Category Tag' })).toBeVisible();

    // Clear category tag by clicking "None"
    const editNoneChip = page.getByRole('button', { name: '🚫 None' });
    await editNoneChip.click();
    await page.getByRole('button', { name: 'Save Category' }).click();

    // Verify tag is cleared and "+ Add Tag" is back
    await expect(categoryTag).not.toBeVisible();
    await expect(page.getByRole('button', { name: '+ Add Tag' })).toBeVisible();
  });

  test('shows route ErrorBoundary UI on loader and action failures (#169)', async ({ page }) => {
    await gotoGuestList(page);

    // Create a second list so we can trigger a client-side navigation loader failure to /$id
    await page.getByRole('button', { name: 'Create new list' }).click();
    await page.locator('#create-list-name').fill('Error Boundary Target');
    await page.getByRole('button', { name: 'Create List' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Error Boundary Target');
    const secondListPath = new URL(page.url()).pathname;

    // Switch back to the original list
    await page.locator('aside nav').getByText('My Tasks').first().click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('My Tasks');

    // Simulate a 500 loader failure for the target list's .data request
    await page.route('**/*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname === `${secondListPath}.data`) {
        await route.fulfill({
          status: 500,
          contentType: 'text/plain',
          body: 'Simulated loader failure',
        });
        return;
      }
      await route.continue();
    });

    await page.locator('aside nav').getByText('Error Boundary Target').first().click();

    const boundary = page.getByTestId('route-error-boundary');
    await expect(boundary).toBeVisible();
    await expect(boundary).toHaveAttribute('data-route-id', '$id');
    await expect(boundary.getByRole('heading', { name: "Couldn't load this list" })).toBeVisible();
    await expect(boundary.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(boundary.getByRole('link', { name: 'Go to my list' })).toBeVisible();

    // Unroute and recover back home
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await boundary.getByRole('link', { name: 'Go to my list' }).click();
    await page.waitForURL((url) => url.pathname === '/', { timeout: 15000 });
    await waitForHydration(page);

    // Trigger a real server action failure on /?index (text/plain POST causes request.formData() to throw)
    await page.evaluate(() => {
      const form = document.createElement('form');
      form.method = 'post';
      form.action = window.location.pathname === '/' ? '/?index' : window.location.pathname;
      form.enctype = 'text/plain';
      const input = document.createElement('input');
      input.name = 'intent';
      input.value = 'create';
      form.appendChild(input);
      document.body.appendChild(form);
      form.submit();
    });

    await expect(boundary).toBeVisible();
    await expect(boundary).toHaveAttribute('data-route-id', '_index');
  });
});

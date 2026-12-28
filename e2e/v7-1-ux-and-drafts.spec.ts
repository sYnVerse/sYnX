import { test, expect } from '@playwright/test';
import { addTask, createTestUser, signInAs, suppressWhatsNew, waitForHydration } from './helpers';

test.describe('v7.1.0 / v7.1.1 UX improvements and sign-out draft warning (#391)', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test('smarter focus & rapid-add shortcuts: Enter blurs, Shift/Mod+Enter keeps focus, EditTaskModal does not auto-focus', async ({
    page,
  }) => {
    await signInAs(page, createTestUser('v71_focus'));

    const taskInput = page.getByPlaceholder('What needs to be done?');

    // 1. Plain Enter submits and blurs the Add Task input
    await taskInput.click();
    await expect(taskInput).toBeFocused();
    await taskInput.fill('Plain enter task');
    await taskInput.press('Enter');
    await expect(page.locator('li', { hasText: 'Plain enter task' })).toBeVisible();
    await expect(taskInput).not.toBeFocused();

    // 2. Shift+Enter submits while keeping focus for rapid entry
    await taskInput.click();
    await taskInput.fill('Shift enter task');
    await taskInput.press('Shift+Enter');
    await expect(page.locator('li', { hasText: 'Shift enter task' })).toBeVisible();
    await expect(taskInput).toHaveValue('');
    await expect(taskInput).toBeFocused();

    // 3. Ctrl/Cmd+Enter submits while keeping focus
    const modEnter = process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter';
    await taskInput.fill('Modifier enter task');
    await taskInput.press(modEnter);
    await expect(page.locator('li', { hasText: 'Modifier enter task' })).toBeVisible();
    await expect(taskInput).toHaveValue('');
    await expect(taskInput).toBeFocused();

    // 4. Opening EditTaskModal does not auto-focus the title field
    await page
      .locator('li', { hasText: 'Plain enter task' })
      .locator('[data-testid="task-title"]')
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#edit-task-text')).not.toBeFocused();
  });

  test('list dialog keyboard & validation: Enter submits Create/Rename/Edit Category, blank/whitespace disabled, category persists', async ({
    page,
  }) => {
    await signInAs(page, createTestUser('v71_lists'));

    // 1. Create New List dialog: blank & whitespace disable submit, category persists, Enter submits
    await page.getByRole('button', { name: 'Create new list' }).click();
    await expect(page.getByRole('heading', { name: 'Create New List' })).toBeVisible();

    const createNameInput = page.locator('#create-list-name');
    const createSubmit = page.getByRole('button', { name: 'Create List' });
    await expect(createSubmit).toBeDisabled();

    await createNameInput.fill('   ');
    await expect(createSubmit).toBeDisabled();

    await createNameInput.fill('Keyboard List');
    await page.getByRole('button', { name: /Work/i }).click();
    await createNameInput.press('Enter');

    await expect(page.getByRole('heading', { name: 'Create New List' })).not.toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Keyboard List');
    await expect(page.getByTitle('Edit Category Tag')).toContainText('Work');

    // 2. Rename List dialog: whitespace disables submit, Enter submits
    const listRow = page.locator('aside nav').locator('div.group', { hasText: 'Keyboard List' });
    await listRow.hover();
    await listRow.getByTitle('Rename list').click();
    await expect(page.getByRole('heading', { name: 'Rename List' })).toBeVisible();

    const renameInput = page.locator(
      "div.fixed.inset-0 input[placeholder='Enter new list name...']",
    );
    const renameSubmit = page.getByRole('button', { name: 'Save Changes' });
    await renameInput.fill('   ');
    await expect(renameSubmit).toBeDisabled();

    await renameInput.fill('Keyboard List Renamed');
    await renameInput.press('Enter');

    await expect(page.getByRole('heading', { name: 'Rename List' })).not.toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Keyboard List Renamed');

    // 3. Edit Category Tag dialog: Enter submits custom category
    await page.getByTitle('Edit Category Tag').click();
    await expect(page.getByRole('heading', { name: 'Edit Category Tag' })).toBeVisible();

    await page.getByRole('button', { name: /Custom/i }).click();
    const customCatInput = page.locator('#edit-list-custom-category');
    await customCatInput.fill('Sprint 99');
    await customCatInput.press('Enter');

    await expect(page.getByRole('heading', { name: 'Edit Category Tag' })).not.toBeVisible();
    await expect(page.getByTitle('Edit Category Tag')).toContainText('Sprint 99');
  });

  test('unsaved draft badge, sidebar draft count, and sign-out draft warning modal', async ({
    browser,
  }) => {
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    await suppressWhatsNew(ownerPage);
    await signInAs(ownerPage, createTestUser('v71_draft_owner'));

    await ownerPage.getByRole('button', { name: /^Share List/ }).click();
    await ownerPage.getByRole('button', { name: /Collaborative/i }).click();
    await expect(ownerPage.getByRole('button', { name: /^Share List/ })).toContainText(
      'Collaborative',
    );
    const listId = ownerPage.url().split('/').pop()!;

    await addTask(ownerPage, 'Draft indicator task');

    const collabContext = await browser.newContext();
    const collabPage = await collabContext.newPage();
    await suppressWhatsNew(collabPage);
    const collabUser = createTestUser('v71_draft_collab');
    await signInAs(collabPage, collabUser);
    await collabPage.goto(`/${listId}`);
    await waitForHydration(collabPage);

    // Both open EditTaskModal before either saves
    await ownerPage
      .locator('li', { hasText: 'Draft indicator task' })
      .locator('[data-testid="task-title"]')
      .click();
    await collabPage
      .locator('li', { hasText: 'Draft indicator task' })
      .locator('[data-testid="task-title"]')
      .click();

    // Owner saves first and wait for server persistence before collaborator submits stale modal
    const ownerDialog = ownerPage.getByRole('dialog');
    await ownerDialog.locator('#edit-task-text').fill('Owner saved first');
    await Promise.all([
      ownerPage.waitForResponse((resp) => resp.request().method() === 'POST' && resp.ok()),
      ownerDialog.getByRole('button', { name: 'Save Changes' }).click(),
    ]);
    await expect(ownerDialog).not.toBeVisible();
    await expect(ownerPage.locator('li', { hasText: 'Owner saved first' })).toBeVisible();

    // Collaborator saves stale modal -> 409 conflict creates recovered draft
    const collabDialog = collabPage.getByRole('dialog');
    await collabDialog.locator('#edit-task-text').fill('Collab unsaved draft');
    await collabDialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(collabDialog).not.toBeVisible();

    // Task row shows clickable "Unsaved edit" badge and sidebar shows per-list count "1"
    const draftBadge = collabPage.locator('[data-testid^="unsaved-draft-badge-"]').first();
    await expect(draftBadge).toBeVisible();
    await expect(draftBadge).toHaveText('Unsaved edit');

    const sidebarDraftCount = collabPage.getByTestId(`unsaved-draft-count-${listId}`);
    await expect(sidebarDraftCount).toBeVisible();
    await expect(sidebarDraftCount).toHaveText('1');

    // Clicking "Unsaved edit" badge opens the recovery dialog
    await draftBadge.click();
    const recoveryDialog = collabPage.getByRole('dialog');
    await expect(recoveryDialog).toBeVisible();
    await expect(recoveryDialog.getByTestId('conflict-field-text')).toBeVisible();

    // Reloading dismisses the modal without discarding the persisted draft from localStorage
    await collabPage.reload();
    await waitForHydration(collabPage);
    await expect(draftBadge).toBeVisible();
    await expect(sidebarDraftCount).toHaveText('1');

    // Sign-out warning modal: Cancel keeps user signed in with drafts intact
    await collabPage.locator('aside').getByTitle('Sign Out').click();
    await expect(collabPage.locator('#sign-out-unsaved-title')).toBeVisible();
    await collabPage.getByTestId('sign-out-cancel-btn').click();
    await expect(collabPage.locator('#sign-out-unsaved-title')).not.toBeVisible();
    await expect(collabPage).toHaveURL(new RegExp(`/${listId}$`));
    await expect(draftBadge).toBeVisible();
    await expect(sidebarDraftCount).toHaveText('1');

    // Confirming Sign Out logs out and purges recovered drafts
    await collabPage.locator('aside').getByTitle('Sign Out').click();
    await expect(collabPage.locator('#sign-out-unsaved-title')).toBeVisible();
    await collabPage.getByTestId('sign-out-confirm-btn').click();
    await expect(collabPage.locator('aside').getByText('Unsaved Guest')).toBeVisible({
      timeout: 15000,
    });

    // Sign back in as the same user and confirm drafts were purged
    await signInAs(collabPage, collabUser, { redirectTo: `/${listId}` });
    await expect(collabPage.locator('[data-testid^="unsaved-draft-badge-"]')).toHaveCount(0);
    await expect(collabPage.getByTestId(`unsaved-draft-count-${listId}`)).toHaveCount(0);

    await ownerContext.close();
    await collabContext.close();
  });

  test('auto-saves clean edits without mid-typing banner and restores draft after reload', async ({
    page,
  }) => {
    await suppressWhatsNew(page);
    await signInAs(page, createTestUser('v71_autosave'));

    await addTask(page, 'Auto-save guard task');
    await page
      .locator('li', { hasText: 'Auto-save guard task' })
      .locator('[data-testid="task-title"]')
      .click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.locator('#edit-task-text').fill('Auto-save guard task edited');

    // Wait past the 400ms auto-save debounce; no false "Restored unsaved draft" banner appears mid-typing
    await page.waitForTimeout(550);
    await expect(dialog.getByTestId('edit-modal-restored-draft-banner')).not.toBeVisible();

    // Reloading preserves the auto-saved draft and shows the "Unsaved edit" badge
    await page.reload();
    await waitForHydration(page);
    const draftBadge = page.locator('[data-testid^="unsaved-draft-badge-"]').first();
    await expect(draftBadge).toBeVisible();

    // Opening via the badge restores the edited text and shows the restored-draft banner
    await draftBadge.click();
    const restoredDialog = page.getByRole('dialog');
    await expect(restoredDialog).toBeVisible();
    await expect(restoredDialog.getByTestId('edit-modal-restored-draft-banner')).toBeVisible();
    await expect(restoredDialog.locator('#edit-task-text')).toHaveValue(
      'Auto-save guard task edited',
    );

    // Discarding the restored draft clears the banner and reverts to server text
    await restoredDialog.getByTestId('edit-modal-discard-draft-btn').click();
    await expect(restoredDialog.getByTestId('edit-modal-restored-draft-banner')).not.toBeVisible();
    await expect(restoredDialog.locator('#edit-task-text')).toHaveValue('Auto-save guard task');
  });
});

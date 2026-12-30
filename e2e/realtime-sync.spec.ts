import { test, expect } from '@playwright/test';
import {
  addTask,
  createTestUser,
  gotoGuestList,
  signInAs,
  suppressWhatsNew,
  waitForHydration,
} from './helpers';

test.describe('Stage 1c: atomic modal saves and Reopen draft recovery', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test('atomic modal save sends one updateTodo request with only dirty fields + baseFields', async ({
    page,
  }) => {
    const user = createTestUser('atomic_save');
    await signInAs(page, user);
    await addTask(page, 'Atomic task');

    const postPayloads: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'POST' && !req.url().includes('/api/')) {
        postPayloads.push(req.postData() || '');
      }
    });

    const row = page.locator('li', { hasText: 'Atomic task' });
    await row.locator('[data-testid="task-title"]').click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('#edit-task-text').fill('Atomic task updated');
    await dialog.getByRole('button', { name: 'High', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).not.toBeVisible();

    await expect(page.locator('li', { hasText: 'Atomic task updated' })).toContainText(/High/i);

    const updateRequests = postPayloads.filter((body) => body.includes('intent=updateTodo'));
    expect(updateRequests).toHaveLength(1);
    const params = new URLSearchParams(updateRequests[0]);
    expect(params.get('text')).toBe('Atomic task updated');
    expect(params.get('priority')).toBe('high');
    expect(params.has('durationMinutes')).toBe(false);
    expect(params.has('reminderAt')).toBe(false);
    expect(params.has('recurrence')).toBe(false);
    expect(JSON.parse(params.get('baseFields') || '{}')).toEqual({
      text: 'Atomic task',
      priority: 'none',
    });
  });

  test('two clients editing different fields of the same task both save without conflict', async ({
    browser,
  }) => {
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    await suppressWhatsNew(ownerPage);

    const owner = createTestUser('merge_owner');
    await signInAs(ownerPage, owner);

    await ownerPage.getByRole('button', { name: /^Share List/ }).click();
    await ownerPage.getByRole('button', { name: /Collaborative/i }).click();
    await expect(ownerPage.getByRole('button', { name: /^Share List/ })).toContainText(
      'Collaborative',
    );
    const listUrl = ownerPage.url();
    const listId = listUrl.split('/').pop();

    await addTask(ownerPage, 'Merge fields task');

    const collabContext = await browser.newContext();
    const collabPage = await collabContext.newPage();
    await suppressWhatsNew(collabPage);
    await signInAs(collabPage, createTestUser('merge_collab'));
    await collabPage.goto(`/${listId}`);
    await waitForHydration(collabPage);

    // Both open the details modal before either saves
    await ownerPage
      .locator('li', { hasText: 'Merge fields task' })
      .locator('[data-testid="task-title"]')
      .click();
    await collabPage
      .locator('li', { hasText: 'Merge fields task' })
      .locator('[data-testid="task-title"]')
      .click();

    // Owner changes priority -> High and saves
    const ownerDialog = ownerPage.getByRole('dialog');
    await ownerDialog.getByRole('button', { name: 'High', exact: true }).click();
    await ownerDialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(ownerDialog).not.toBeVisible();
    await expect(ownerPage.locator('li', { hasText: 'Merge fields task' })).toContainText(/High/i);

    // Collaborator (stale modal) changes duration -> 30m and saves -> succeeds with no conflict!
    const collabDialog = collabPage.getByRole('dialog');
    await collabDialog.getByRole('button', { name: '30m', exact: true }).click();
    await collabDialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(collabDialog).not.toBeVisible();
    await expect(collabPage.locator('li', { hasText: 'Merge fields task' })).toContainText('30m');
    await expect(collabPage.getByText('Changed on another device')).not.toBeVisible();

    await collabPage.reload();
    await waitForHydration(collabPage);
    const mergedRow = collabPage.locator('li', { hasText: 'Merge fields task' });
    await expect(mergedRow).toContainText(/High/i);
    await expect(mergedRow).toContainText('30m');

    await ownerContext.close();
    await collabContext.close();
  });

  test('signed-in field-level conflict persists across reload, gates Save on Keep mine / Use latest, and supports inline rename Reopen', async ({
    browser,
  }) => {
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    await suppressWhatsNew(ownerPage);
    await signInAs(ownerPage, createTestUser('conflict_owner'));

    await ownerPage.getByRole('button', { name: /^Share List/ }).click();
    await ownerPage.getByRole('button', { name: /Collaborative/i }).click();
    await expect(ownerPage.getByRole('button', { name: /^Share List/ })).toContainText(
      'Collaborative',
    );
    const listId = ownerPage.url().split('/').pop();

    await addTask(ownerPage, 'Conflict modal task');
    await addTask(ownerPage, 'Inline conflict task');

    const collabContext = await browser.newContext();
    const collabPage = await collabContext.newPage();
    await suppressWhatsNew(collabPage);
    await signInAs(collabPage, createTestUser('conflict_collab'));
    await collabPage.goto(`/${listId}`);
    await waitForHydration(collabPage);

    // Both open modal on "Conflict modal task"
    await ownerPage
      .locator('li', { hasText: 'Conflict modal task' })
      .locator('[data-testid="task-title"]')
      .click();
    await collabPage
      .locator('li', { hasText: 'Conflict modal task' })
      .locator('[data-testid="task-title"]')
      .click();

    // Owner updates text first
    await ownerPage.getByRole('dialog').locator('#edit-task-text').fill('Owner modal text');
    await ownerPage.getByRole('dialog').getByRole('button', { name: 'Save Changes' }).click();
    await expect(ownerPage.locator('li', { hasText: 'Owner modal text' })).toBeVisible();

    // Collaborator updates text + priority -> hits 409!
    const collabDialog = collabPage.getByRole('dialog');
    await collabDialog.locator('#edit-task-text').fill('Collab modal text');
    await collabDialog.getByRole('button', { name: 'High', exact: true }).click();
    await collabDialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(collabDialog).not.toBeVisible();

    await expect(collabPage.getByText('Changed on another device')).toBeVisible();
    await expect(collabPage.getByTestId('toast-reopen')).toBeVisible();

    // Reload collaborator page -> toast + draft survive reload!
    await collabPage.reload();
    await waitForHydration(collabPage);
    await expect(collabPage.getByText('Changed on another device')).toBeVisible();

    await collabPage.getByTestId('toast-reopen').click();
    const reopenedDialog = collabPage.getByRole('dialog');
    await expect(reopenedDialog).toBeVisible();
    await expect(reopenedDialog.getByTestId('conflict-field-text')).toBeVisible();
    await expect(reopenedDialog.getByTestId('conflict-field-text')).toContainText(
      'Owner modal text',
    );
    await expect(reopenedDialog.getByRole('button', { name: 'Save Changes' })).toBeDisabled();

    await reopenedDialog.getByTestId('conflict-keep-mine-text').click();
    await expect(reopenedDialog.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
    await reopenedDialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(reopenedDialog).not.toBeVisible();

    await expect(collabPage.locator('li', { hasText: 'Collab modal text' })).toBeVisible();
    await expect(collabPage.locator('li', { hasText: 'Collab modal text' })).toContainText(/High/i);

    // Inline rename conflict in TodoItem
    await collabPage
      .locator('li', { hasText: 'Inline conflict task' })
      .locator('[data-testid="task-title"]')
      .dblclick();
    const collabInlineInput = collabPage.locator("li input[type='text']");
    await collabInlineInput.fill('Collab inline text');

    // Owner renames the task first
    await ownerPage
      .locator('li', { hasText: 'Inline conflict task' })
      .locator('[data-testid="task-title"]')
      .dblclick();
    await ownerPage.locator("li input[type='text']").fill('Owner inline text');
    await ownerPage.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(ownerPage.locator('li', { hasText: 'Owner inline text' })).toBeVisible();

    // Collaborator submits stale inline rename -> 409 toast with Reopen -> reopens inline editor with typed text!
    await collabPage.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(collabPage.getByText('Changed on another device')).toBeVisible();
    await collabPage.getByTestId('toast-reopen').click();
    await expect(collabPage.locator("li input[type='text']")).toHaveValue('Collab inline text');

    await ownerContext.close();
    await collabContext.close();
  });

  test('guest gets Reopen only when localStorage write fails and never sees conflict UI', async ({
    page,
  }) => {
    await gotoGuestList(page);
    await addTask(page, 'Guest local task');

    await page
      .locator('li', { hasText: 'Guest local task' })
      .locator('[data-testid="task-title"]')
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // Simulate localStorage quota failure for guest list key
    await page.evaluate(() => {
      // oxlint-disable-next-line typescript/unbound-method -- invoked via .call(this, ...)
      const origSetItem = Storage.prototype.setItem;
      Object.defineProperty(window, 'restoreSynxStorageSetItem', {
        value: () => {
          Storage.prototype.setItem = origSetItem;
        },
        configurable: true,
      });
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key === 'synx_guest_lists') {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        return origSetItem.call(this, key, value);
      };
    });

    await dialog.locator('#edit-task-text').fill('Guest unsaved edit');
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).not.toBeVisible();

    await expect(page.getByText("Couldn't save your changes")).toBeVisible();
    await expect(page.getByTestId('toast-reopen')).toBeVisible();

    // Restore storage, reopen, and confirm draft is restored without conflict UI
    await page.evaluate(() => {
      const restore: unknown = Object.getOwnPropertyDescriptor(
        window,
        'restoreSynxStorageSetItem',
      )?.value;
      if (typeof restore === 'function') {
        restore();
      }
    });

    await page.getByTestId('toast-reopen').click();
    const reopened = page.getByRole('dialog');
    await expect(reopened).toBeVisible();
    await expect(reopened.locator('#edit-task-text')).toHaveValue('Guest unsaved edit');
    await expect(reopened.getByTestId('edit-modal-conflict-banner')).not.toBeVisible();

    await reopened.getByRole('button', { name: 'Save Changes' }).click();
    await expect(reopened).not.toBeVisible();
    await expect(page.locator('li', { hasText: 'Guest unsaved edit' })).toBeVisible();
  });
});

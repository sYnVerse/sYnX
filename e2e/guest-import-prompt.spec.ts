import { test, expect } from '@playwright/test';
import {
  addTask,
  createTestUser,
  gotoGuestList,
  signInAs,
  suppressWhatsNew,
  waitForHydration,
} from './helpers';

test.describe('Web guest list import checklist prompt on sign-in (#269)', () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test('lets user selectively import lists, keeps unchecked list in localStorage, and does not re-prompt on reload', async ({
    page,
  }) => {
    await gotoGuestList(page);
    await addTask(page, 'Guest Home Task');

    // Create a second guest list
    await page.getByRole('button', { name: 'Create new list' }).click();
    await page.locator('#create-list-name').fill('Keep Local List');
    await page.getByRole('button', { name: 'Create List' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Keep Local List');
    await addTask(page, 'Local Only Task');

    const user = createTestUser('selective_import');
    await signInAs(page, user);

    const dialog = page.getByRole('dialog', { name: 'Import browser guest lists?' });
    await expect(dialog).toBeVisible();

    // Both checked by default; uncheck "Keep Local List"
    const importBtn = dialog.getByRole('button', { name: 'Import selected (2)' });
    await expect(importBtn).toBeVisible();
    await dialog
      .locator('label', { hasText: 'Keep Local List' })
      .locator("input[type='checkbox']")
      .uncheck();
    await expect(dialog.getByRole('button', { name: 'Import selected (1)' })).toBeVisible();

    await dialog.getByRole('button', { name: 'Import selected (1)' }).click();
    await expect(dialog).not.toBeVisible();

    // "My Tasks" collides with the fresh account's default list so it imports as "My Tasks (Guest)";
    // "Keep Local List" was unchecked so it is NOT in the account.
    await expect(page.locator('aside nav').getByText('Keep Local List')).toHaveCount(0);
    await expect(page.locator('aside nav').getByText('My Tasks (Guest)')).toBeVisible();
    await page.locator('aside nav').getByText('My Tasks (Guest)').click();
    await expect(page.getByText('Guest Home Task')).toBeVisible();

    // Unchecked list remains in localStorage
    const remainingRaw = await page.evaluate(() => window.localStorage.getItem('synx_guest_lists'));
    expect(remainingRaw).toContain('Keep Local List');
    expect(remainingRaw).not.toContain('Guest Home Task');

    // Reloading does NOT re-prompt for the unchecked list
    await page.reload();
    await waitForHydration(page);
    await expect(
      page.getByRole('dialog', { name: 'Import browser guest lists?' }),
    ).not.toBeVisible();

    // Signing out restores access to "Keep Local List"
    await page.locator("aside form[action='/logout'] button").click();
    await expect(page.locator('aside nav').getByText('Keep Local List')).toBeVisible();
  });

  test('disambiguates duplicate list names with (Guest) when account already has matching list', async ({
    page,
  }) => {
    // 1. Pre-create "Work" in account, then sign out
    const user = createTestUser('dup_import');
    await signInAs(page, user);
    await page.getByRole('button', { name: 'Create new list' }).click();
    await page.locator('#create-list-name').fill('Work');
    await page.getByRole('button', { name: 'Create List' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Work');
    await page.locator("aside form[action='/logout'] button").click();
    await expect(page.locator('aside').getByText('Unsaved Guest')).toBeVisible();
    await expect(page).toHaveURL(/\/(guest_.*)?$/);

    // 2. Create guest list also named "Work"
    await page.getByRole('button', { name: 'Create new list' }).click();
    await page.locator('#create-list-name').fill('Work');
    await page.getByRole('button', { name: 'Create List' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Work');
    await addTask(page, 'Guest Work Task');

    // 3. Sign back into same account and import -> creates "Work (Guest)"
    await signInAs(page, user);
    const dialog = page.getByRole('dialog', { name: 'Import browser guest lists?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /Import selected/ }).click();
    await expect(dialog).not.toBeVisible();

    await expect(page.locator('aside nav').getByText('Work (Guest)')).toBeVisible();
    await page.locator('aside nav').getByText('Work (Guest)').click();
    await expect(page.getByText('Guest Work Task')).toBeVisible();
  });

  test('skip keeps guest lists in localStorage without re-prompting, and failed import preserves localStorage', async ({
    page,
  }) => {
    await gotoGuestList(page);
    await addTask(page, 'Preserved On Error');

    const user = createTestUser('skip_or_fail');
    await signInAs(page, user);
    const listId = new URL(page.url()).pathname.slice(1);

    const dialog = page.getByRole('dialog', { name: 'Import browser guest lists?' });
    await expect(dialog).toBeVisible();

    // Simulate server failure when migrating
    let failOnce = true;
    await page.route(
      (url) => url.pathname === `/${listId}.data` || url.pathname === `/${listId}`,
      async (route) => {
        const req = route.request();
        if (
          req.method() === 'POST' &&
          failOnce &&
          (req.postData() ?? '').includes('migrateGuestLists')
        ) {
          failOnce = false;
          const params = new URLSearchParams(req.postData() ?? '');
          params.set('guestLists', '{invalid-json');
          await route.continue({ postData: params.toString() });
          return;
        }
        await route.continue();
      },
    );

    await dialog.getByRole('button', { name: /Import selected/ }).click();
    await expect(page.getByRole('status')).toContainText("Couldn't import your guest lists");
    // Guest lists remain intact in localStorage and modal stays open so user isn't lose data
    const afterErrorRaw = await page.evaluate(() =>
      window.localStorage.getItem('synx_guest_lists'),
    );
    expect(afterErrorRaw).toContain('Preserved On Error');
    await expect(dialog).toBeVisible();

    // Clicking Skip keeps lists in localStorage and does not nag again on reload
    await dialog.getByRole('button', { name: 'Skip for now' }).click();
    await expect(dialog).not.toBeVisible();
    expect(await page.evaluate(() => window.localStorage.getItem('synx_guest_lists'))).toContain(
      'Preserved On Error',
    );

    await page.reload();
    await waitForHydration(page);
    await expect(dialog).not.toBeVisible();
  });
});

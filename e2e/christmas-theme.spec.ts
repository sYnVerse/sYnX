import { test, expect } from '@playwright/test';
import { addTask, gotoGuestList, suppressWhatsNew, waitForHydration } from './helpers';

test.describe("Web System default & Christmas ('Winter Night') theme", () => {
  test('defaults to system theme (dark->midnight, light->pastel) on a fresh session', async ({
    page,
  }) => {
    await suppressWhatsNew(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await gotoGuestList(page);

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
    await expect(page.getByTestId('christmas-snow-overlay')).toHaveCount(0);

    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'pastel');
    await expect(page.getByTestId('christmas-snow-overlay')).toHaveCount(0);
  });

  test('switches to Christmas theme, persists across reload, and toggles festive animations', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem('last_seen_changelog_version')) {
        localStorage.setItem('last_seen_changelog_version', 'v7.3.0');
      }
    });
    await page.emulateMedia({ colorScheme: 'dark' });
    await gotoGuestList(page);

    // Fresh session defaults to system (dark -> midnight)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
    const enableBtn = page.getByTestId('whats-new-enable-christmas');
    await expect(enableBtn).toBeVisible();
    await enableBtn.click();

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'christmas');
    await expect(page.getByTestId('whats-new-christmas-active')).toBeVisible();
    await page.getByRole('button', { name: 'Got it!' }).click();

    await expect(page.getByTestId('christmas-snow-overlay')).toBeVisible();
    await expect(page.getByTestId('christmas-snow-overlay')).toHaveAttribute(
      'data-paused',
      'false',
    );
    await expect(page.getByTestId('christmas-sleigh-glide')).toBeVisible();
    await expect(page.getByTestId('christmas-snowman')).toBeVisible();

    // Completing a guest task triggers the snowman bounce
    await addTask(page, 'Wrap holiday gifts');
    const taskRow = page.locator('li', { hasText: 'Wrap holiday gifts' });
    await taskRow.locator("button[type='submit']").first().click();
    await expect(page.getByTestId('christmas-snowman')).toHaveAttribute('data-bouncing', 'true');

    // Explicit Christmas preference persists across reload
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'christmas');
    await expect(page.getByTestId('christmas-snow-overlay')).toBeVisible();

    // Toggle Festive animations off in Settings / Profile modal
    await page.getByTitle('Guest Statistics & Themes').click();
    await page.getByTestId('settings-nav-appearance').click();
    const toggle = page.getByTestId('festive-animations-toggle');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

    await expect(page.getByTestId('christmas-snow-overlay')).toHaveCount(0);
    await expect(page.getByTestId('christmas-sleigh-glide')).toHaveCount(0);

    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId('christmas-snow-overlay')).toHaveCount(0);

    // Switching away to Midnight Indigo persists across reload
    await page.getByTitle('Guest Statistics & Themes').click();
    await page.getByTestId('settings-nav-appearance').click();
    await page.getByRole('button', { name: /Midnight Indigo/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
  });

  test("enables Christmas theme from What's New CTA when user previously chose another theme", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('synx_theme', 'midnight');
      if (!localStorage.getItem('last_seen_changelog_version')) {
        localStorage.setItem('last_seen_changelog_version', 'v7.3.0');
      }
    });
    await gotoGuestList(page);

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
    const enableBtn = page.getByTestId('whats-new-enable-christmas');
    await expect(enableBtn).toBeVisible();
    await enableBtn.click();

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'christmas');
    await expect(page.getByTestId('whats-new-christmas-active')).toBeVisible();
  });

  test('disables festive animations when prefers-reduced-motion is reduce', async ({ page }) => {
    await suppressWhatsNew(page);
    await page.addInitScript(() => {
      localStorage.setItem('synx_theme', 'christmas');
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoGuestList(page);

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'christmas');
    await page.getByTitle('Guest Statistics & Themes').click();
    await page.getByTestId('settings-nav-appearance').click();
    await expect(page.getByText(/OS Reduce Motion is enabled/i)).toBeVisible();
    await expect(page.getByTestId('christmas-snow-overlay')).toHaveCount(0);
    await expect(page.getByTestId('christmas-sleigh-glide')).toHaveCount(0);
  });

  test('switches back to System theme from Settings and tracks OS color scheme changes', async ({
    page,
  }) => {
    await suppressWhatsNew(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await gotoGuestList(page);

    // Switch to an explicit theme (Christmas) first
    await page.getByTitle('Guest Statistics & Themes').click();
    await page.getByTestId('settings-nav-appearance').click();
    await page.getByTestId('theme-option-christmas').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'christmas');
    expect(await page.evaluate(() => localStorage.getItem('synx_theme'))).toBe('christmas');

    // Reopen Settings -> Appearance and switch back to System
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('theme-option-system')).toHaveCount(0);
    await page.getByTitle('Guest Statistics & Themes').click();
    await page.getByTestId('settings-nav-appearance').click();
    await page.getByTestId('theme-option-system').click();

    await expect.poll(() => page.evaluate(() => localStorage.getItem('synx_theme'))).toBe('system');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');

    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'pastel');

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
  });
});

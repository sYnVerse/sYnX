import type { Page } from '@playwright/test';
import { randomBytes } from 'crypto';
import { WEB_VERSION } from '../web/app/constants/changelog';

export interface TestUser {
  userId: string;
  email: string;
  displayName?: string;
}

export function createTestUser(prefix = 'user'): TestUser {
  const nonce = `${Date.now()}_${randomBytes(4).toString('hex')}`;
  return {
    userId: `e2e_${prefix}_${nonce}`,
    email: `e2e_${prefix}_${nonce}@example.com`,
    displayName: `E2E ${prefix} ${nonce.slice(-4)}`,
  };
}

export async function suppressWhatsNew(page: Page): Promise<void> {
  await page.addInitScript((version) => {
    window.localStorage.setItem('last_seen_changelog_version', version);
  }, WEB_VERSION);
}

export async function waitForHydration(page: Page): Promise<void> {
  await page.locator('html[data-hydrated="true"]').waitFor({ state: 'attached', timeout: 15000 });
}

export async function gotoGuestList(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForURL((url) => url.pathname === '/', { timeout: 15000 });
  await waitForHydration(page);
}

export async function signInAs(
  page: Page,
  user?: TestUser,
  options?: { redirectTo?: string; suggestedName?: string },
): Promise<TestUser> {
  const resolved = user ?? createTestUser();
  const searchParams = new URLSearchParams({
    test_login: 'true',
    test_user_id: resolved.userId,
    test_email: resolved.email,
  });
  if (resolved.displayName) {
    searchParams.set('test_display_name', resolved.displayName);
  }
  if (options?.suggestedName) {
    searchParams.set('test_suggested_name', options.suggestedName);
  }
  if (options?.redirectTo) {
    searchParams.set('redirectTo', options.redirectTo);
  }
  await page.goto(`/login?${searchParams.toString()}`);
  await page.waitForURL((url) => !url.pathname.startsWith('/login') && url.pathname !== '/', {
    timeout: 15000,
  });
  await waitForHydration(page);
  return resolved;
}

export function formatSameDayReminderLocal(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T23:59`;
}

export async function getSameDayReminderLocal(page: Page): Promise<string> {
  const { year, month, day } = await page.evaluate(() => {
    const now = new Date();
    return {
      year: now.getFullYear(),
      month: now.getMonth(),
      day: now.getDate(),
    };
  });
  return formatSameDayReminderLocal(new Date(year, month, day));
}

export async function addTask(page: Page, text: string): Promise<void> {
  await waitForHydration(page);
  const taskInput = page.getByPlaceholder('What needs to be done?');
  const addButton = page.getByRole('button', { name: 'Add', exact: true });
  await taskInput.fill(text);
  await addButton.click();
  await page
    .locator('li:not([data-optimistic-pending="true"])', { hasText: text })
    .first()
    .waitFor({ state: 'visible' });
  // Wait until input has been reset after submission
  await page.waitForFunction(
    () => {
      const input = document.querySelector("input[name='text']");
      return input instanceof HTMLInputElement && input.value === '';
    },
    null,
    { timeout: 5000 },
  );
}

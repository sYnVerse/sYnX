import { test, expect, type Page } from "@playwright/test";
import {
  addTask,
  createTestUser,
  gotoGuestList,
  signInAs,
  suppressWhatsNew,
  waitForHydration,
  type TestUser,
} from "./helpers";

async function addAccountInSameSession(page: Page, user: TestUser): Promise<void> {
  const searchParams = new URLSearchParams({
    test_login: "true",
    addAccount: "1",
    test_user_id: user.userId,
    test_email: user.email,
  });
  if (user.displayName) {
    searchParams.set("test_display_name", user.displayName);
  }
  await page.goto(`/login?${searchParams.toString()}`);
  await page.waitForURL(
    (url) => !url.pathname.startsWith("/login") && url.pathname !== "/",
    { timeout: 15000 }
  );
  await waitForHydration(page);
}

test.describe("Web multi-account switcher & sign-out chooser (#270)", () => {
  test.beforeEach(async ({ page }) => {
    await suppressWhatsNew(page);
  });

  test("switches among 3 accounts with data isolation, suppresses #269 prompt, and enforces 2+/1/0 sign-out rules", async ({
    page,
  }) => {
    const userA = createTestUser("acct_a");
    const userB = createTestUser("acct_b");
    const userC = createTestUser("acct_c");

    // Seed a guest list first so we verify switching suppresses #269's import modal
    await gotoGuestList(page);
    await addTask(page, "Guest Stays Local");

    // Sign in Account A -> skip guest import -> add A's task
    await signInAs(page, userA);
    const importDialog = page.getByRole("dialog", { name: "Import browser guest lists?" });
    await expect(importDialog).toBeVisible();
    await importDialog.getByRole("button", { name: "Skip for now" }).click();
    await expect(importDialog).not.toBeVisible();
    await addTask(page, "Task Owned By A");

    // Add Account B -> addAccount suppresses import prompt -> add B's task
    await addAccountInSameSession(page, userB);
    await expect(page.locator("aside").getByText(userB.displayName!)).toBeVisible();
    await expect(importDialog).not.toBeVisible();
    await addTask(page, "Task Owned By B");

    // Add Account C -> addAccount suppresses import prompt -> add C's task
    await addAccountInSameSession(page, userC);
    await expect(page.locator("aside").getByText(userC.displayName!)).toBeVisible();
    await expect(importDialog).not.toBeVisible();
    await addTask(page, "Task Owned By C");

    // Open Profile Modal -> verify Accounts (3/5) and switch to Account A
    await page.getByRole("button", { name: "Profile, Statistics & Themes" }).click();
    await expect(page.getByText("Accounts (3/5)")).toBeVisible();
    await page.getByTestId(`switch-account-${userA.userId}`).click();

    await page.waitForURL(
      (url) => url.pathname !== "/" && !url.searchParams.has("switched"),
      { timeout: 15000 }
    );
    await waitForHydration(page);
    await expect(page.locator("aside").getByText(userA.displayName!)).toBeVisible();
    await expect(page.getByText("Task Owned By A")).toBeVisible();
    await expect(page.getByText("Task Owned By B")).toHaveCount(0);
    // Guest import prompt is suppressed on account switch even though guest list is still in localStorage
    await expect(importDialog).not.toBeVisible();

    // Switch back to Account C
    await page.getByRole("button", { name: "Profile, Statistics & Themes" }).click();
    await page.getByTestId(`switch-account-${userC.userId}`).click();
    await waitForHydration(page);
    await expect(page.getByText("Task Owned By C")).toBeVisible();

    // Sign out Account C with 2 remaining (A & B) -> prompted on /accounts/select
    await page.getByRole("button", { name: "Profile, Statistics & Themes" }).click();
    await page.getByTestId("sign-out-btn").click();
    await page.waitForURL((url) => url.pathname === "/accounts/select", { timeout: 15000 });
    await expect(page.getByRole("heading", { name: "Choose an account" })).toBeVisible();
    await expect(page.getByTestId(`select-account-${userA.userId}`)).toBeVisible();
    await expect(page.getByTestId(`select-account-${userB.userId}`)).toBeVisible();
    await expect(page.getByTestId(`select-account-${userC.userId}`)).toHaveCount(0);

    // Choose Account A from chooser -> signs into A
    await page.getByTestId(`select-account-${userA.userId}`).click();
    await waitForHydration(page);
    await expect(page.locator("aside").getByText(userA.displayName!)).toBeVisible();
    await expect(page.getByText("Task Owned By A")).toBeVisible();

    // Sign out Account A with 1 remaining (B) -> auto-switches straight into B without chooser
    await page.locator("aside form[action='/logout'] button").click();
    await waitForHydration(page);
    expect(new URL(page.url()).pathname).not.toBe("/accounts/select");
    await expect(page.locator("aside").getByText(userB.displayName!)).toBeVisible();
    await expect(page.getByText("Task Owned By B")).toBeVisible();

    // Sign out last account B (0 remaining) -> drops to guest mode
    await page.locator("aside form[action='/logout'] button").click();
    await expect(page.locator("aside").getByText("Unsaved Guest")).toBeVisible();
  });

  test("enforces max 5 accounts and supports Sign out of all accounts", async ({ page }) => {
    const users = Array.from({ length: 5 }, (_, idx) => createTestUser(`cap_${idx + 1}`));
    await signInAs(page, users[0]);
    for (let i = 1; i < users.length; i++) {
      await addAccountInSameSession(page, users[i]);
    }

    await page.getByRole("button", { name: "Profile, Statistics & Themes" }).click();
    await expect(page.getByText("Accounts (5/5)")).toBeVisible();
    await expect(page.getByTestId("add-account-btn")).toBeDisabled();
    await expect(page.getByTestId("add-account-btn")).toContainText("Maximum 5 accounts reached");

    // Sign out of all accounts clears vault and drops straight to guest
    await page.getByTestId("sign-out-all-btn").click();
    await expect(page.locator("aside").getByText("Unsaved Guest")).toBeVisible();
    await page.goto("/accounts/select");
    await expect(page.locator("aside").getByText("Unsaved Guest")).toBeVisible();
  });
});

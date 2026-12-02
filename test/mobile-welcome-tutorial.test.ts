import { describe, it, expect, vi, beforeEach } from "vitest";
import navigatorSource from "../mobile/src/navigation/BottomTabNavigator.tsx?raw";
import settingsSource from "../mobile/src/screens/SettingsScreen.tsx?raw";
import tasksSource from "../mobile/src/screens/TasksScreen.tsx?raw";
import modalSource from "../mobile/src/components/WelcomeTutorialModal.tsx?raw";

const mocks = vi.hoisted(() => {
  const storage = new Map<string, string>();
  const state = { failReads: false };
  const asyncStorage = {
    default: {
      getItem: vi.fn(async (k: string) => {
        if (state.failReads) throw new Error("storage unavailable");
        return storage.get(k) ?? null;
      }),
      setItem: vi.fn(async (k: string, v: string) => {
        storage.set(k, v);
      }),
      removeItem: vi.fn(async (k: string) => {
        storage.delete(k);
      }),
    },
  };
  return { storage, state, asyncStorage };
});

vi.mock("@react-native-async-storage/async-storage", () => mocks.asyncStorage);
vi.mock("../node_modules/@react-native-async-storage/async-storage", () => mocks.asyncStorage);

import {
  WELCOME_COMPLETED_KEY,
  isWelcomeSettled,
  markWelcomeCompleted,
  shouldShowWelcomeTutorial,
  waitUntilWelcomeSettled,
} from "../mobile/src/services/welcomeTutorial";

const CHANGELOG_KEY = "last_seen_changelog_version";

/** Slice of the navigator's signed-out branch (from `if (!token)` to the list-loading branch). */
function signedOutBranch(): string {
  const start = navigatorSource.indexOf("if (!token) {");
  const end = navigatorSource.indexOf("if (listLoading || !activeListId)");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return navigatorSource.slice(start, end);
}

describe("welcome tour storage (issue 197)", () => {
  beforeEach(() => {
    mocks.storage.clear();
    mocks.state.failReads = false;
    mocks.asyncStorage.default.setItem.mockClear();
  });

  it("shows the tour on a fresh install", async () => {
    expect(await shouldShowWelcomeTutorial()).toBe(true);
    expect(await isWelcomeSettled()).toBe(false);
  });

  it("does not show again once skipped or finished", async () => {
    await markWelcomeCompleted();
    expect(mocks.storage.get(WELCOME_COMPLETED_KEY)).toBe("1");
    expect(await shouldShowWelcomeTutorial()).toBe(false);
    expect(await isWelcomeSettled()).toBe(true);
  });

  it("skips the tour for upgrades that already saw What's New, and records it", async () => {
    mocks.storage.set(CHANGELOG_KEY, "3.9.0");
    expect(await shouldShowWelcomeTutorial()).toBe(false);
    expect(mocks.storage.get(WELCOME_COMPLETED_KEY)).toBe("1");
  });

  it("completing the tour does not touch the What's New version", async () => {
    await markWelcomeCompleted();
    expect(mocks.storage.has(CHANGELOG_KEY)).toBe(false);
  });

  it("fails open when storage cannot be read, so the tour never blocks the app", async () => {
    mocks.state.failReads = true;
    expect(await isWelcomeSettled()).toBe(true);
    expect(await shouldShowWelcomeTutorial()).toBe(false);
  });

  it("waitUntilWelcomeSettled resolves once the tour is completed", async () => {
    vi.useFakeTimers();
    try {
      let resolved = false;
      const waiting = waitUntilWelcomeSettled(10_000).then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(resolved).toBe(false);
      await markWelcomeCompleted();
      await vi.advanceTimersByTimeAsync(1_000);
      await waiting;
      expect(resolved).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("welcome tour placement", () => {
  it("shows on the signed-out screen on first launch, before sign-in", () => {
    const branch = signedOutBranch();
    expect(branch).toContain("<WelcomeTutorialModal");
    expect(branch).toContain("visible={showSignedOutWelcome}");
    expect(branch).toContain("onComplete={handleCompleteSignedOutWelcome}");
    // Only decided by the shared first-install check, and only while signed out.
    expect(navigatorSource).toContain("if (isLoading || token) return;");
    expect(navigatorSource).toContain("shouldShowWelcomeTutorial()");
  });

  it("records the tour as done when dismissed before sign-in, so it is not shown again after sign-in", () => {
    const handler = navigatorSource.slice(
      navigatorSource.indexOf("const handleCompleteSignedOutWelcome"),
      navigatorSource.indexOf("const handleTestLogin"),
    );
    expect(handler).toContain("await markWelcomeCompleted();");
    expect(handler).toContain("setShowSignedOutWelcome(false);");
    // After sign-in, TasksScreen only shows the tour if it is still unsettled.
    expect(tasksSource).toContain("if (await shouldShowWelcomeTutorial())");
  });

  it("keeps the order welcome tour, then What's New", () => {
    const check = tasksSource.slice(tasksSource.indexOf("async function checkFirstRunModals"));
    expect(check.indexOf("shouldShowWelcomeTutorial()")).toBeLessThan(check.indexOf("openChangelogIfNeeded()"));
    const complete = tasksSource.slice(tasksSource.indexOf("const handleCompleteWelcome"));
    expect(complete.indexOf("markWelcomeCompleted()")).toBeLessThan(complete.indexOf("openChangelogIfNeeded()"));
  });

  it("can be reopened from Settings without resetting What's New or soft-asks", () => {
    expect(settingsSource).toContain("Welcome tour");
    expect(settingsSource).toContain('accessibilityLabel="Open welcome tour"');
    expect(settingsSource).toContain("setShowWelcomeTour(true)");
    expect(settingsSource).toContain(
      "<WelcomeTutorialModal visible={showWelcomeTour} onComplete={() => setShowWelcomeTour(false)} />",
    );
    // Reopening only toggles local state; it must not clear any stored first-run flags.
    expect(settingsSource).not.toContain("synx_welcome_completed");
    expect(settingsSource).not.toMatch(/removeItem\(\s*["']last_seen_changelog_version/);
  });

  it("uses a theme color for the primary button text", () => {
    expect(modalSource).toContain("color: theme.onAccent");
    expect(modalSource).not.toContain('"#FFFFFF"');
  });
});

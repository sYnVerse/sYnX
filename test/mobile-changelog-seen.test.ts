import { describe, it, expect, vi, beforeEach } from "vitest";
import pushPromptSource from "../mobile/src/context/PushPromptContext.tsx?raw";
import navigatorSource from "../mobile/src/navigation/BottomTabNavigator.tsx?raw";
import tasksSource from "../mobile/src/screens/TasksScreen.tsx?raw";
import welcomeSource from "../mobile/src/services/welcomeTutorial.ts?raw";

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

import { MOBILE_VERSION } from "../mobile/src/constants/changelog";
import {
  CHANGELOG_KEY,
  isChangelogSettled,
  markChangelogSeen,
  subscribeChangelogSettled,
  waitUntilChangelogSettled,
} from "../mobile/src/services/changelogSeen";

describe("What's New settlement (direct event)", () => {
  // Completing What's New is an event: waiters are notified, never polled.

  beforeEach(() => {
    mocks.storage.clear();
    mocks.state.failReads = false;
    mocks.asyncStorage.default.getItem.mockClear();
    mocks.asyncStorage.default.setItem.mockClear();
  });

  it("is unsettled when What's New has never been seen", async () => {
    expect(await isChangelogSettled()).toBe(false);
  });

  it("is unsettled when a previous version was seen", async () => {
    mocks.storage.set(CHANGELOG_KEY, "v4.0.1");
    expect(await isChangelogSettled()).toBe(false);
  });

  it("is settled once the current version is marked seen", async () => {
    await markChangelogSeen();
    expect(mocks.storage.get(CHANGELOG_KEY)).toBe(MOBILE_VERSION);
    expect(await isChangelogSettled()).toBe(true);
  });

  it("fails open when storage cannot be read, so soft-asks are not blocked", async () => {
    mocks.state.failReads = true;
    expect(await isChangelogSettled()).toBe(true);
  });

  it("notifies subscribers when What's New is marked seen, and stops after unsubscribe", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeChangelogSettled(listener);
    await markChangelogSeen();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    await markChangelogSeen();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("waitUntilChangelogSettled resolves on the completion event, without polling", async () => {
    vi.useFakeTimers();
    try {
      let resolved = false;
      const wait = waitUntilChangelogSettled();
      void wait.settled.then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(resolved).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      const readsBefore = mocks.asyncStorage.default.getItem.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(mocks.asyncStorage.default.getItem.mock.calls.length).toBe(readsBefore);

      await markChangelogSeen();
      await wait.settled;
      expect(resolved).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waitUntilChangelogSettled resolves right away when What's New is already seen", async () => {
    mocks.storage.set(CHANGELOG_KEY, MOBILE_VERSION);
    await expect(waitUntilChangelogSettled().settled).resolves.toBeUndefined();
  });

  it("cancel stops waiting and drops the listener", async () => {
    const wait = waitUntilChangelogSettled();
    wait.cancel();
    await expect(wait.settled).resolves.toBeUndefined();
  });
});

describe("What's New wiring", () => {
  it("soft-asks wait on the What's New completion event instead of polling", () => {
    expect(pushPromptSource).toContain("const changelogWait = waitUntilChangelogSettled();");
    expect(pushPromptSource).toContain("await changelogWait.settled;");
    expect(pushPromptSource).toContain("changelogWait.cancel();");
    expect(pushPromptSource).not.toContain("setTimeout");
  });

  it("dismissing What's New and finishing the tour for a new install both mark it seen after closing", () => {
    expect(navigatorSource).toContain("const handleDismissChangelog");
    expect(navigatorSource).toContain("await markChangelogSeen();");
    expect(navigatorSource).toContain("onDismiss={handleChangelogDismissed}");
    expect(navigatorSource).toContain("const isAuthenticatedShellReady");
    expect(navigatorSource.indexOf("setShowChangelog(false)")).toBeLessThan(
      navigatorSource.indexOf("await markChangelogSeen();")
    );
    expect(tasksSource).not.toContain("ChangelogModal");
    expect(tasksSource).not.toContain("WelcomeTutorialModal");
    expect(tasksSource).not.toContain("checkFirstRunModals");
    expect(welcomeSource).toContain("await markChangelogSeen();");
    expect(welcomeSource).toContain("await markWelcomeCompleted();");
  });
});

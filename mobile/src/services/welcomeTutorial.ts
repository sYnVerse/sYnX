import AsyncStorage from "@react-native-async-storage/async-storage";

/** Device-local flag: welcome / mini tutorial completed or skipped. */
export const WELCOME_COMPLETED_KEY = "synx_welcome_completed";

/** Same key What's New uses — presence means this install already ran an older version. */
const CHANGELOG_KEY = "last_seen_changelog_version";

/**
 * Welcome is settled once completed/skipped, or for upgrades that already saw What's New.
 * Soft-asks use this so they do not depend on TasksScreen having run the show check first.
 */
export async function isWelcomeSettled(): Promise<boolean> {
  try {
    const value = await AsyncStorage.getItem(WELCOME_COMPLETED_KEY);
    if (value === "1") {
      return true;
    }

    // Existing installs that already saw What's New never need the tour.
    const lastSeenChangelog = await AsyncStorage.getItem(CHANGELOG_KEY);
    if (lastSeenChangelog != null) {
      await markWelcomeCompleted();
      return true;
    }

    return false;
  } catch {
    // Fail open so soft-asks are not blocked forever.
    return true;
  }
}

export async function markWelcomeCompleted(): Promise<void> {
  try {
    await AsyncStorage.setItem(WELCOME_COMPLETED_KEY, "1");
  } catch {
    // Best effort.
  }
}

/**
 * True only for a true first-time install (no prior What's New seen).
 * Upgraders who already have a changelog key are marked complete without showing the tour.
 */
export async function shouldShowWelcomeTutorial(): Promise<boolean> {
  try {
    return !(await isWelcomeSettled());
  } catch {
    return false;
  }
}

export async function waitUntilWelcomeSettled(maxMs = 180_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    if (await isWelcomeSettled()) return;
    await new Promise((r) => setTimeout(r, 400));
  }
}

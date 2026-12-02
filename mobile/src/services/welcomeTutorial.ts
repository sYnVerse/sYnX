import AsyncStorage from "@react-native-async-storage/async-storage";

/** Device-local flag: welcome / mini tutorial completed or skipped. */
export const WELCOME_COMPLETED_KEY = "synx_welcome_completed";

/** Same key What's New uses — presence means this install already ran an older version. */
const CHANGELOG_KEY = "last_seen_changelog_version";

export async function isWelcomeSettled(): Promise<boolean> {
  try {
    const value = await AsyncStorage.getItem(WELCOME_COMPLETED_KEY);
    return value === "1";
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
    if (await isWelcomeSettled()) {
      return false;
    }

    const lastSeenChangelog = await AsyncStorage.getItem(CHANGELOG_KEY);
    if (lastSeenChangelog != null) {
      await markWelcomeCompleted();
      return false;
    }

    return true;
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

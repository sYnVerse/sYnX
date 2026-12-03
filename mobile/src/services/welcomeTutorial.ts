import AsyncStorage from "@react-native-async-storage/async-storage";
import { MOBILE_VERSION } from "../constants/changelog";

/** Device-local flag: welcome / mini tutorial completed or skipped. */
export const WELCOME_COMPLETED_KEY = "synx_welcome_completed";

/** Same key What's New uses — presence means this install already ran an older version. */
const CHANGELOG_KEY = "last_seen_changelog_version";

type WelcomeSettledListener = () => void;
const settledListeners = new Set<WelcomeSettledListener>();

/**
 * Subscribe to the moment the welcome tour is marked done in this app session.
 * Returns an unsubscribe function.
 */
export function subscribeWelcomeSettled(listener: WelcomeSettledListener): () => void {
  settledListeners.add(listener);
  return () => {
    settledListeners.delete(listener);
  };
}

function emitWelcomeSettled(): void {
  for (const listener of Array.from(settledListeners)) {
    try {
      listener();
    } catch {
      // One bad listener must not stop the others.
    }
  }
}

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

    // Existing installs that already saw What's New never get the automatic tour.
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

/** Marks the tour done and notifies anyone waiting on it (see `waitUntilWelcomeSettled`). */
export async function markWelcomeCompleted(): Promise<void> {
  try {
    await AsyncStorage.setItem(WELCOME_COMPLETED_KEY, "1");
  } catch {
    // Best effort.
  }
  emitWelcomeSettled();
}

/**
 * Called when a new install skips or finishes the automatic tour. New installs see only the
 * tour, so the current version's What's New is marked as seen too; upgrades keep getting
 * What's New because they never see the automatic tour.
 */
export async function completeWelcomeForNewInstall(): Promise<void> {
  try {
    await AsyncStorage.setItem(CHANGELOG_KEY, MOBILE_VERSION);
  } catch {
    // Best effort; worst case What's New also shows once.
  }
  await markWelcomeCompleted();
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

export interface WelcomeSettledWait {
  /** Resolves once the tour is settled, or when `cancel` is called. */
  settled: Promise<void>;
  /** Stops waiting and drops the listener; `settled` then resolves. */
  cancel: () => void;
}

/**
 * Waits for the welcome tour to be settled: right away if storage already says so,
 * otherwise when `markWelcomeCompleted` runs. No polling. Callers that unmount should call
 * `cancel` and check their own cancelled state after `settled` resolves.
 */
export function waitUntilWelcomeSettled(): WelcomeSettledWait {
  let finish: () => void = () => {};
  const settled = new Promise<void>((resolve) => {
    let done = false;
    let unsubscribe: () => void = () => {};
    finish = () => {
      if (done) return;
      done = true;
      unsubscribe();
      resolve();
    };
    // Subscribe before reading storage so a completion in between is not missed.
    unsubscribe = subscribeWelcomeSettled(finish);
    void isWelcomeSettled().then((isSettled) => {
      if (isSettled) finish();
    });
  });
  return { settled, cancel: () => finish() };
}

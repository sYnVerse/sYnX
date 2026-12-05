import AsyncStorage from "@react-native-async-storage/async-storage";
import { MOBILE_VERSION } from "../constants/changelog";

/** Same key What's New uses to record the last version the user has dismissed. */
export const CHANGELOG_KEY = "last_seen_changelog_version";

type ChangelogSettledListener = () => void;
const settledListeners = new Set<ChangelogSettledListener>();

/**
 * Subscribe to the moment What's New is marked seen in this app session.
 * Returns an unsubscribe function.
 */
export function subscribeChangelogSettled(listener: ChangelogSettledListener): () => void {
  settledListeners.add(listener);
  return () => {
    settledListeners.delete(listener);
  };
}

function emitChangelogSettled(): void {
  for (const listener of Array.from(settledListeners)) {
    try {
      listener();
    } catch {
      // One bad listener must not stop the others.
    }
  }
}

/** True when this install has already dismissed What's New for the current version. */
export async function isChangelogSettled(): Promise<boolean> {
  try {
    const lastSeen = await AsyncStorage.getItem(CHANGELOG_KEY);
    return lastSeen === MOBILE_VERSION;
  } catch {
    // Fail open so soft-asks are not blocked forever.
    return true;
  }
}

/** Marks the current version's What's New as seen and notifies anyone waiting on it. */
export async function markChangelogSeen(): Promise<void> {
  try {
    await AsyncStorage.setItem(CHANGELOG_KEY, MOBILE_VERSION);
  } catch {
    // Best effort.
  }
  emitChangelogSettled();
}

export interface ChangelogSettledWait {
  /** Resolves once What's New is settled, or when `cancel` is called. */
  settled: Promise<void>;
  /** Stops waiting and drops the listener; `settled` then resolves. */
  cancel: () => void;
}

/**
 * Waits for What's New to be settled: right away if storage already says so,
 * otherwise when `markChangelogSeen` runs. There is no timer and no repeated storage read. Callers that unmount should call
 * `cancel` and check their own cancelled state after `settled` resolves.
 */
export function waitUntilChangelogSettled(): ChangelogSettledWait {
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
    unsubscribe = subscribeChangelogSettled(finish);
    void isChangelogSettled().then((isSettled) => {
      if (isSettled) finish();
    });
  });
  return { settled, cancel: () => finish() };
}

import type { MobileUpdateNotificationTap } from '../shared';

type UpdateNotificationListener = (tap: MobileUpdateNotificationTap) => void;

const listeners = new Set<UpdateNotificationListener>();
let pendingTap: MobileUpdateNotificationTap | null = null;

/**
 * Hands OTA / native build push notification taps to the authenticated app
 * shell so cold-launch taps aren't lost before UI listeners mount.
 */
export function requestMobileUpdateNotificationAction(tap: MobileUpdateNotificationTap): void {
  if (listeners.size === 0) {
    pendingTap = tap;
    return;
  }
  pendingTap = null;
  for (const listener of listeners) {
    listener(tap);
  }
}

export function subscribeToUpdateNotificationRequests(
  listener: UpdateNotificationListener,
): () => void {
  listeners.add(listener);
  if (pendingTap) {
    const tap = pendingTap;
    pendingTap = null;
    listener(tap);
  }
  return () => {
    listeners.delete(listener);
  };
}

export function resetUpdateNotificationRequestsForTests(): void {
  listeners.clear();
  pendingTap = null;
}

import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({ values: new Map<string, string>() }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storage.values.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => void storage.values.set(key, value)),
    removeItem: vi.fn(async (key: string) => void storage.values.delete(key)),
    getAllKeys: vi.fn(async () => [...storage.values.keys()]),
    multiRemove: vi.fn(async (keys: string[]) => keys.forEach((key) => storage.values.delete(key))),
  },
}));
vi.mock('../mobile/src/api/client', () => ({
  revokeMobileSession: vi.fn(async () => {}),
  secureSessionStore: { clearSessionTokens: vi.fn(async () => {}) },
}));
vi.mock('../mobile/src/services/notifications', () => ({
  releasePushTokenForSignOut: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/storage', () => ({
  clearPersistedQueryCache: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/widgetSync', () => ({ resetWidgetsLoggedOut: vi.fn() }));
vi.mock('../mobile/src/services/wearSync', () => ({
  clearWearTasksLoggedOut: vi.fn(async () => true),
}));
vi.mock('../mobile/src/services/snoozePreferences', () => ({
  clearSnoozePreferences: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/recoveredDraftStorage', () => ({
  clearRecoveredDraftsForUser: vi.fn(async () => {}),
}));

import {
  getPinnedWidgetConfig,
  setPinnedWidgetConfig,
  STORAGE_KEY_PINNED_WIDGET_CONFIG,
} from '../mobile/src/services/widgetPreferences';
import { clearSignedOutDeviceData } from '../mobile/src/services/signOutCleanup';

describe('per-account pinned widget preferences', () => {
  beforeEach(() => storage.values.clear());

  it("persists each account's pin across switches", async () => {
    const pinA = { mode: 'list' as const, listId: 'list-a' };
    const pinB = { mode: 'reminders' as const, listId: 'list-b' };
    await setPinnedWidgetConfig(pinA, 'user-a');
    await setPinnedWidgetConfig(pinB, 'user-b');

    expect(await getPinnedWidgetConfig('user-b')).toEqual(pinB);
    expect(await getPinnedWidgetConfig('user-a')).toEqual(pinA);
  });

  it("shows an unpinned account as empty without erasing another account's pin", async () => {
    const pinA = { mode: 'list' as const, listId: 'list-a' };
    await setPinnedWidgetConfig(pinA, 'user-a');

    expect(await getPinnedWidgetConfig('user-b')).toBeNull();
    expect(await getPinnedWidgetConfig('user-a')).toEqual(pinA);
  });

  it('migrates the legacy global pin to the first active user that loads it', async () => {
    const legacyPin = { mode: 'reminders', listId: 'legacy-list' };
    storage.values.set(STORAGE_KEY_PINNED_WIDGET_CONFIG, JSON.stringify(legacyPin));

    expect(await getPinnedWidgetConfig('user-a')).toEqual(legacyPin);
    expect(storage.values.has(STORAGE_KEY_PINNED_WIDGET_CONFIG)).toBe(false);
    expect(await getPinnedWidgetConfig('user-b')).toBeNull();
  });

  it("clears only the signed-out user's pin, and clears every pin on sign-out-all", async () => {
    const pin = { mode: 'list' as const, listId: 'saved' };
    await setPinnedWidgetConfig(pin, 'user-a');
    await setPinnedWidgetConfig(pin, 'user-b');

    await clearSignedOutDeviceData({ signedOutUserId: 'user-a' });
    expect(await getPinnedWidgetConfig('user-a')).toBeNull();
    expect(await getPinnedWidgetConfig('user-b')).toEqual(pin);

    await clearSignedOutDeviceData({ allAccountsPush: true });
    expect(await getPinnedWidgetConfig('user-b')).toBeNull();
  });
});

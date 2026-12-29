import type { UserSettingsSyncScope } from '../shared';

type UserSettingsChangedListener = (scope: UserSettingsSyncScope) => void;

const listeners = new Set<UserSettingsChangedListener>();

export function subscribeUserSettingsChanged(listener: UserSettingsChangedListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyUserSettingsChanged(scope: UserSettingsSyncScope): void {
  for (const listener of [...listeners]) {
    try {
      listener(scope);
    } catch {
      // Keep notifying other listeners if one fails.
    }
  }
}

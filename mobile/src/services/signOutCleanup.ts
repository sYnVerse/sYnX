import { revokeMobileSession, secureSessionStore } from '../api/client';
import { releasePushTokenForSignOut } from './notifications';
import { clearPersistedQueryCache } from './storage';
import {
  clearAgendaIncludeSharedForUser,
  clearAllAgendaIncludeSharedConfigs,
  clearAllPinnedWidgetConfigs,
  clearAllWidgetSelections,
  clearPinnedWidgetConfigForUser,
  clearWidgetPreferences,
  clearWidgetSelectionsForUser,
} from './widgetPreferences';
import { resetWidgetsLoggedOut } from './widgetSync';
import { clearWearTasksLoggedOut } from './wearSync';
import { clearSnoozePreferences } from './snoozePreferences';
import { clearRecoveredDraftsForUser } from './recoveredDraftStorage';

export interface ClearSignedOutDeviceOptions {
  keepPushTokenStored?: boolean;
  signedOutUserId?: string;
  signedOutAccessToken?: string;
  allAccountsPush?: boolean;
}

/**
 * Removes the signed-out user's data from this device. Used by both a manual
 * sign-out and a sign-out after the session can no longer be refreshed.
 */
export async function clearSignedOutDeviceData(
  options?: ClearSignedOutDeviceOptions,
): Promise<void> {
  // Stop pushes to this device for the signed-out user (best effort, never
  // waits on the network). Keep zero-arg invocation compatible with existing unit tests.
  if (options) {
    await releasePushTokenForSignOut({
      keepLocalToken: options.keepPushTokenStored,
      userId: options.signedOutUserId,
      accessToken: options.signedOutAccessToken,
      allAccounts: options.allAccountsPush,
    });
  } else {
    await releasePushTokenForSignOut();
  }
  // Revoke the server-side mobile session before deleting the access token.
  await revokeMobileSession();
  await secureSessionStore.clearSessionTokens();
  await clearPersistedQueryCache();
  await clearWidgetPreferences();
  if (options?.allAccountsPush) {
    await clearAllPinnedWidgetConfigs();
    await clearAllWidgetSelections();
    await clearAllAgendaIncludeSharedConfigs();
  } else if (options?.signedOutUserId) {
    await clearPinnedWidgetConfigForUser(options.signedOutUserId);
    await clearWidgetSelectionsForUser(options.signedOutUserId);
    await clearAgendaIncludeSharedForUser(options.signedOutUserId);
  }
  await clearSnoozePreferences();
  await clearRecoveredDraftsForUser(
    options?.allAccountsPush ? undefined : options?.signedOutUserId,
  );
  resetWidgetsLoggedOut();
  await clearWearTasksLoggedOut();
}

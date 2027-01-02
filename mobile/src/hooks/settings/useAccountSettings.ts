import { useState, useEffect, useRef, useCallback } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { MAX_MOBILE_ACCOUNTS } from '../../shared/mobile-session';
import { getLocalTimeZone } from '../../shared';
import { confirmSignOutWithDraftWarning } from '../../services/signOutConfirmation';
import {
  getKnownHomeTimeZone,
  setHomeTimeZone,
  subscribeHomeTimeZone,
} from '../../services/timeZoneSync';
import {
  acceptDisplayNameSuggestion,
  dismissDisplayNameSuggestion,
  subscribeDisplayNameSuggestion,
} from '../../services/displayNameSuggestion';
import {
  authenticateAppLock,
  getAppLockAvailability,
  getAppLockEnabled,
  setAppLockEnabled,
  subscribeAppLockEnabled,
  type AppLockAuthMethod,
  type AppLockAuthResult,
  type AppLockAvailability,
} from '../../services/appLock';
import { getErrorMessage } from '../../utils/feedback';
import { showAppAlert } from '../../utils/appAlert';
import type { SettingsSectionActions } from './useNotificationsSettings';

export interface InitialAccountSettings {
  displayName: string;
  avatarUrl: string | null;
  suggestedName: string | null;
  homeTimeZone: string | null | undefined;
}

export interface UseAccountSettingsOptions {
  initialAccount: InitialAccountSettings;
  accountLoaded: boolean;
  onSaveDisplayName: (displayName: string) => Promise<boolean>;
  onDirtyChange?: (isDirty: boolean) => void;
  onRegisterActions?: (actions: SettingsSectionActions | null) => void;
  onDisplayNameChange?: (displayName: string) => void;
  triggerImpact: () => void;
}

export function computeAccountInitials(displayName: string, email?: string | null): string {
  const nameForInitials = displayName.trim();
  return (
    nameForInitials
      ? nameForInitials
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => Array.from(w)[0] ?? '')
          .join('')
      : (email || '').split('@')[0].slice(0, 2)
  ).toUpperCase();
}

function useHydrateAccountSettings(input: {
  accountLoaded: boolean;
  initialAccount: InitialAccountSettings;
  displayName: string;
  hydratedRef: React.MutableRefObject<boolean>;
  latestSavedDisplayNameRef: React.MutableRefObject<string>;
  setDisplayName: (v: string) => void;
  setAvatarUrl: (v: string | null) => void;
  setSuggestedName: (v: string | null) => void;
  setHomeTimeZoneState: (v: string | null | undefined) => void;
  onDirtyChange?: (isDirty: boolean) => void;
}): void {
  const {
    accountLoaded,
    initialAccount,
    displayName,
    hydratedRef,
    latestSavedDisplayNameRef,
    setDisplayName,
    setAvatarUrl,
    setSuggestedName,
    setHomeTimeZoneState,
    onDirtyChange,
  } = input;

  useEffect(() => {
    if (!accountLoaded) return;
    if (!hydratedRef.current) {
      hydratedRef.current = true;
      latestSavedDisplayNameRef.current = initialAccount.displayName;
      setDisplayName(initialAccount.displayName);
      setAvatarUrl(initialAccount.avatarUrl);
      setSuggestedName(initialAccount.suggestedName);
      setHomeTimeZoneState(initialAccount.homeTimeZone ?? getKnownHomeTimeZone());
      onDirtyChange?.(false);
      return;
    }
    setAvatarUrl(initialAccount.avatarUrl);
    setSuggestedName(initialAccount.suggestedName);
    setHomeTimeZoneState(initialAccount.homeTimeZone ?? getKnownHomeTimeZone());
    if (displayName === latestSavedDisplayNameRef.current) {
      latestSavedDisplayNameRef.current = initialAccount.displayName;
      setDisplayName(initialAccount.displayName);
    }
  }, [
    accountLoaded,
    displayName,
    hydratedRef,
    initialAccount,
    latestSavedDisplayNameRef,
    onDirtyChange,
    setAvatarUrl,
    setDisplayName,
    setHomeTimeZoneState,
    setSuggestedName,
  ]);
}

const APP_LOCK_UNAVAILABLE_FALLBACK =
  'Set up biometrics or a device screen lock (PIN/pattern) in your device settings to enable App Lock.';

interface AppLockToggleParams {
  nextEnabled: boolean;
  setAvailable: (v: boolean) => void;
  setAuthMethod: (v: AppLockAuthMethod) => void;
  setUnavailableReason: (v: string | undefined) => void;
  setEnabled: (v: boolean) => void;
  showToast: (msg: string, tone?: 'error' | 'success' | 'info') => void;
  showError: (msg: string) => void;
  showSuccess: (msg: string) => void;
  triggerImpact: () => void;
}

async function refreshAppLockAvailability(
  params: Pick<AppLockToggleParams, 'setAvailable' | 'setAuthMethod' | 'setUnavailableReason'>,
): Promise<AppLockAvailability> {
  const availability = await getAppLockAvailability();
  params.setAvailable(availability.available);
  params.setAuthMethod(availability.authMethod);
  params.setUnavailableReason(availability.reason);
  return availability;
}

async function finishAppLockRecoveryDisable(
  params: AppLockToggleParams,
  recoveryMessage: string | undefined,
): Promise<void> {
  await refreshAppLockAvailability(params);
  params.setEnabled(false);
  params.triggerImpact();
  if (recoveryMessage) {
    params.showToast(recoveryMessage, 'info');
  } else {
    params.showSuccess('App Lock disabled');
  }
}

async function resolveAvailabilityForEnable(
  params: AppLockToggleParams,
): Promise<AppLockAvailability | null> {
  const availability = await refreshAppLockAvailability(params);
  if (!availability.available) {
    params.showError(availability.reason || APP_LOCK_UNAVAILABLE_FALLBACK);
    return null;
  }
  return availability;
}

async function authenticateForAppLockToggle(
  nextEnabled: boolean,
  availability: AppLockAvailability | undefined,
): Promise<AppLockAuthResult> {
  const intent = nextEnabled ? 'enable' : 'disable';
  return authenticateAppLock(`Confirm to ${intent} App Lock`, { intent, availability });
}

async function finalizeAppLockToggle(
  params: AppLockToggleParams,
  auth: AppLockAuthResult,
): Promise<void> {
  if (!auth.success) {
    if (!auth.cancelled) params.showError(auth.error || 'Authentication failed');
    return;
  }
  if (auth.appLockDisabled && !params.nextEnabled) {
    await finishAppLockRecoveryDisable(params, auth.error);
    return;
  }
  await setAppLockEnabled(params.nextEnabled);
  params.setEnabled(params.nextEnabled);
  params.triggerImpact();
  params.showSuccess(params.nextEnabled ? 'App Lock enabled' : 'App Lock disabled');
}

async function performAppLockToggle(params: AppLockToggleParams): Promise<void> {
  const availability = params.nextEnabled ? await resolveAvailabilityForEnable(params) : undefined;
  if (availability === null) {
    return;
  }
  const auth = await authenticateForAppLockToggle(params.nextEnabled, availability);
  await finalizeAppLockToggle(params, auth);
}

function useAppLockSubscriptionEffect(setters: {
  setEnabled: (v: boolean) => void;
  setAvailable: (v: boolean) => void;
  setAuthMethod: (v: AppLockAuthMethod) => void;
  setUnavailableReason: (v: string | undefined) => void;
}): void {
  const { setEnabled, setAvailable, setAuthMethod, setUnavailableReason } = setters;
  useEffect(() => {
    let active = true;
    const loadAvailability = () => {
      getAppLockAvailability()
        .then((availability) => {
          if (!active) return;
          setAvailable(availability.available);
          setAuthMethod(availability.authMethod);
          setUnavailableReason(availability.reason);
        })
        .catch(() => {});
    };

    getAppLockEnabled()
      .then((enabled) => {
        if (active) setEnabled(enabled);
      })
      .catch(() => {});
    loadAvailability();

    const unsubscribe = subscribeAppLockEnabled(setEnabled);
    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') loadAvailability();
    });
    return () => {
      active = false;
      unsubscribe();
      appStateSub.remove();
    };
  }, [setAuthMethod, setAvailable, setEnabled, setUnavailableReason]);
}

function useAppLockSettingsState(input: {
  showToast: (msg: string, tone?: 'error' | 'success' | 'info') => void;
  showError: (msg: string) => void;
  showSuccess: (msg: string) => void;
  triggerImpact: () => void;
}) {
  const { showToast, showError, showSuccess, triggerImpact } = input;
  const [appLockEnabled, setAppLockEnabledState] = useState(false);
  const [appLockBusy, setAppLockBusy] = useState(false);
  const [appLockAvailable, setAppLockAvailable] = useState(true);
  const [appLockAuthMethod, setAppLockAuthMethod] = useState<AppLockAuthMethod>(
    'biometrics_or_device_credentials',
  );
  const [appLockUnavailableReason, setAppLockUnavailableReason] = useState<string | undefined>(
    undefined,
  );

  useAppLockSubscriptionEffect({
    setEnabled: setAppLockEnabledState,
    setAvailable: setAppLockAvailable,
    setAuthMethod: setAppLockAuthMethod,
    setUnavailableReason: setAppLockUnavailableReason,
  });

  const handleToggleAppLock = useCallback(
    async (nextEnabled: boolean) => {
      if (appLockBusy) return;
      setAppLockBusy(true);
      try {
        await performAppLockToggle({
          nextEnabled,
          setAvailable: setAppLockAvailable,
          setAuthMethod: setAppLockAuthMethod,
          setUnavailableReason: setAppLockUnavailableReason,
          setEnabled: setAppLockEnabledState,
          showToast,
          showError,
          showSuccess,
          triggerImpact,
        });
      } catch (e: unknown) {
        showError(getErrorMessage(e, "Couldn't update App Lock"));
      } finally {
        setAppLockBusy(false);
      }
    },
    [appLockBusy, showError, showSuccess, showToast, triggerImpact],
  );

  return {
    appLockEnabled,
    appLockBusy,
    appLockAvailable,
    appLockAuthMethod,
    appLockUnavailableReason,
    handleToggleAppLock,
  };
}

export function useAccountSettings({
  initialAccount,
  accountLoaded,
  onSaveDisplayName,
  onDirtyChange,
  onRegisterActions,
  onDisplayNameChange,
  triggerImpact,
}: UseAccountSettingsOptions) {
  const { user, accounts, logout, logoutAll, switchAccount, addAccount, addTestAccount } =
    useAuth();
  const { showToast, showError, showSuccess } = useToast();

  const [displayName, setDisplayName] = useState(initialAccount.displayName);
  // Provider photo from sYnID (Google, GitHub, Microsoft work/school); initials show when unset or it fails to load.
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAccount.avatarUrl);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  // Provider name offered as the display name until accepted or dismissed (server flags).
  const [suggestedName, setSuggestedName] = useState<string | null>(initialAccount.suggestedName);
  const [suggestionBusy, setSuggestionBusy] = useState(false);

  const [homeTimeZone, setHomeTimeZoneState] = useState<string | null | undefined>(
    initialAccount.homeTimeZone ?? getKnownHomeTimeZone(),
  );
  const [homeTimeZoneBusy, setHomeTimeZoneBusy] = useState(false);
  const deviceTimeZone = getLocalTimeZone();

  const [switchingUserId, setSwitchingUserId] = useState<string | null>(null);
  const {
    appLockEnabled,
    appLockBusy,
    appLockAvailable,
    appLockAuthMethod,
    appLockUnavailableReason,
    handleToggleAppLock,
  } = useAppLockSettingsState({ showToast, showError, showSuccess, triggerImpact });

  const hydrated = useRef(accountLoaded);
  const latestSavedDisplayName = useRef(initialAccount.displayName);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useHydrateAccountSettings({
    accountLoaded,
    initialAccount,
    displayName,
    hydratedRef: hydrated,
    latestSavedDisplayNameRef: latestSavedDisplayName,
    setDisplayName,
    setAvatarUrl,
    setSuggestedName,
    setHomeTimeZoneState,
    onDirtyChange,
  });

  useEffect(() => subscribeHomeTimeZone(setHomeTimeZoneState), []);

  // Answered here or in the one-time prompt: hide the offer and show a saved name.
  useEffect(
    () =>
      subscribeDisplayNameSuggestion((outcome) => {
        setSuggestedName(null);
        if (outcome.kind === 'accepted') {
          // Already saved on the server, so it isn't an unsaved edit.
          latestSavedDisplayName.current = outcome.displayName;
          setDisplayName(outcome.displayName);
          onDisplayNameChange?.(outcome.displayName);
        }
      }),
    [onDisplayNameChange],
  );

  const persistDisplayName = useCallback(async (): Promise<boolean> => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const trimmed = displayName.trim();
    const ok = await onSaveDisplayName(trimmed);
    if (ok) {
      latestSavedDisplayName.current = trimmed;
      onDirtyChange?.(false);
      onDisplayNameChange?.(trimmed);
    }
    return ok;
  }, [displayName, onDirtyChange, onDisplayNameChange, onSaveDisplayName]);

  const resetDisplayName = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const saved = latestSavedDisplayName.current;
    setDisplayName(saved);
    onDirtyChange?.(false);
    onDisplayNameChange?.(saved);
  }, [onDirtyChange, onDisplayNameChange]);

  useEffect(() => {
    if (!hydrated.current) return undefined;
    const dirty = displayName.trim() !== latestSavedDisplayName.current;
    onDirtyChange?.(dirty);
    if (!dirty) return undefined;

    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void persistDisplayName();
    }, 700);

    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [displayName, onDirtyChange, persistDisplayName]);

  useEffect(() => {
    onRegisterActions?.({ save: persistDisplayName, reset: resetDisplayName });
    return () => {
      onRegisterActions?.(null);
    };
  }, [onRegisterActions, persistDisplayName, resetDisplayName]);

  useEffect(
    () => () => {
      onDirtyChange?.(false);
    },
    [onDirtyChange],
  );

  const handleChangeDisplayName = useCallback((value: string) => {
    const next = value.slice(0, 64);
    setDisplayName(next);
  }, []);

  const handleSuggestion = useCallback(
    async (accept: boolean) => {
      if (suggestionBusy) return;
      triggerImpact();
      setSuggestionBusy(true);
      try {
        if (accept) {
          const saved = await acceptDisplayNameSuggestion();
          if (saved) showSuccess('Display name saved');
        } else {
          await dismissDisplayNameSuggestion();
        }
      } catch (e: unknown) {
        showError(getErrorMessage(e, "Couldn't update display name"));
      } finally {
        setSuggestionBusy(false);
      }
    },
    [showError, showSuccess, suggestionBusy, triggerImpact],
  );

  const handleUseDeviceTimeZone = useCallback(async () => {
    if (!deviceTimeZone || homeTimeZoneBusy) return;
    triggerImpact();
    setHomeTimeZoneBusy(true);
    try {
      await setHomeTimeZone(deviceTimeZone);
    } catch (e: unknown) {
      showError(getErrorMessage(e, "Couldn't update home time zone"));
    } finally {
      setHomeTimeZoneBusy(false);
    }
  }, [deviceTimeZone, homeTimeZoneBusy, showError, triggerImpact]);

  const handleSwitchAccount = useCallback(
    async (userId: string) => {
      if (switchingUserId !== null) return;
      triggerImpact();
      setSwitchingUserId(userId);
      try {
        const result = await switchAccount(userId);
        if (!result.ok) {
          showError(result.message);
        }
      } catch (e) {
        showError(getErrorMessage(e, 'Failed to switch accounts.'));
      } finally {
        setSwitchingUserId(null);
      }
    },
    [showError, switchAccount, switchingUserId, triggerImpact],
  );

  const handleAddAccountPress = useCallback(() => {
    triggerImpact();
    if (accounts.length >= MAX_MOBILE_ACCOUNTS) {
      showError(`You can sign in to up to ${MAX_MOBILE_ACCOUNTS} accounts at once.`);
      return;
    }
    addAccount().catch((e) => {
      showError(getErrorMessage(e, 'Failed to add account.'));
    });
  }, [accounts.length, addAccount, showError, triggerImpact]);

  const handleAddTestAccountPress = useCallback(() => {
    triggerImpact();
    if (accounts.length >= MAX_MOBILE_ACCOUNTS) {
      showError(`You can sign in to up to ${MAX_MOBILE_ACCOUNTS} accounts at once.`);
      return;
    }
    addTestAccount().catch((e) => {
      showError(getErrorMessage(e, 'Failed to add test account.'));
    });
  }, [accounts.length, addTestAccount, showError, triggerImpact]);

  const confirmLogout = useCallback(() => {
    triggerImpact();
    void confirmSignOutWithDraftWarning({
      userId: user?.userId,
      onConfirm: () => logout(),
      onNoDrafts: () => {
        showAppAlert('Log out?', "You'll need to sign in with sYnID again to access your lists.", [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Log Out',
            style: 'destructive',
            onPress: () => logout(),
          },
        ]);
      },
    });
  }, [logout, triggerImpact, user?.userId]);

  const confirmLogoutAll = useCallback(() => {
    triggerImpact();
    void confirmSignOutWithDraftWarning({
      all: true,
      onConfirm: () => logoutAll(),
      onNoDrafts: () => {
        showAppAlert(
          'Sign out of all accounts?',
          'All signed-in accounts on this device will be removed.',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Sign Out All',
              style: 'destructive',
              onPress: () => logoutAll(),
            },
          ],
        );
      },
    });
  }, [logoutAll, triggerImpact]);

  const accountInitials = computeAccountInitials(displayName, user?.email);

  return {
    user,
    accounts,
    displayName,
    handleChangeDisplayName,
    avatarUrl,
    failedAvatarUrl,
    setFailedAvatarUrl,
    accountInitials,
    suggestedName,
    suggestionBusy,
    handleSuggestion,
    homeTimeZone,
    deviceTimeZone,
    homeTimeZoneBusy,
    handleUseDeviceTimeZone,
    switchingUserId,
    handleSwitchAccount,
    handleAddAccountPress,
    handleAddTestAccountPress,
    confirmLogout,
    confirmLogoutAll,
    appLockEnabled,
    appLockBusy,
    appLockAvailable,
    appLockAuthMethod,
    appLockUnavailableReason,
    handleToggleAppLock,
  };
}

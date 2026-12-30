import { useState, useEffect, useRef, useCallback } from 'react';
import { AppState, Linking } from 'react-native';
import {
  getPushPermissionStatus,
  hasStoredPushToken,
  isPushDisabledByUser,
  setPushDisabledByUser,
  registerPushTokenIfPermitted,
  requestAndRegisterPush,
  unregisterPushToken,
  type PushPermissionStatus,
} from '../../services/notifications';
import {
  updateSnoozeMinutesPreference,
  useSnoozePreferences,
} from '../../services/snoozePreferences';
import { useToast } from '../../context/ToastContext';
import { showAppAlert } from '../../utils/appAlert';
import {
  derivePushSettingsState,
  findPhoneCarrier,
  formatReminderSnoozeLabel,
  NO_PHONE_CARRIER_LABEL,
  parseCustomSnoozeMinutesInput,
  REMINDER_SNOOZE_PRESET_MINUTES,
} from '../../shared';
import { getErrorMessage } from '../../utils/feedback';

export interface NotificationChannelsState {
  emailEnabled: boolean;
  smsEnabled: boolean;
  phoneNumber: string;
  phoneCarrier: string;
  discordWebhookUrl: string;
}

export interface SettingsSectionActions {
  save: () => Promise<boolean>;
  reset: () => void;
}

export interface UseNotificationsSettingsOptions {
  initialChannels: NotificationChannelsState;
  channelsLoaded: boolean;
  onSaveChannels: (channels: NotificationChannelsState) => Promise<boolean>;
  onDirtyChange?: (isDirty: boolean) => void;
  onRegisterActions?: (actions: SettingsSectionActions | null) => void;
  onSummaryChange?: (summary: string) => void;
  triggerImpact: () => void;
}

function isNotificationChannelsEqual(
  a: NotificationChannelsState,
  b: NotificationChannelsState,
): boolean {
  return (
    a.emailEnabled === b.emailEnabled &&
    a.smsEnabled === b.smsEnabled &&
    a.phoneNumber === b.phoneNumber &&
    a.phoneCarrier === b.phoneCarrier &&
    a.discordWebhookUrl === b.discordWebhookUrl
  );
}

export function formatNotificationsSummary(params: {
  pushEnabled: boolean;
  pushStatusLabel: string;
  emailEnabled: boolean;
  smsEnabled: boolean;
  discordWebhookUrl: string;
}): string {
  const activeChannels: string[] = [];
  if (params.emailEnabled) activeChannels.push('Email');
  if (params.smsEnabled) activeChannels.push('SMS');
  if (params.discordWebhookUrl.trim()) activeChannels.push('Discord');
  if (activeChannels.length > 0) {
    return `${params.pushEnabled ? 'Push On' : params.pushStatusLabel} · ${activeChannels.join(', ')}`;
  }
  return params.pushEnabled ? 'Push On' : params.pushStatusLabel;
}

function getInitialCustomSnoozeInput(snoozeMinutes: number): string {
  return (REMINDER_SNOOZE_PRESET_MINUTES as readonly number[]).includes(snoozeMinutes)
    ? ''
    : String(snoozeMinutes);
}

function useHydrateNotificationChannels(input: {
  channelsLoaded: boolean;
  initialChannels: NotificationChannelsState;
  current: NotificationChannelsState;
  hydratedRef: React.MutableRefObject<boolean>;
  latestSavedRef: React.MutableRefObject<NotificationChannelsState>;
  setters: {
    setEmailEnabled: (v: boolean) => void;
    setSmsEnabled: (v: boolean) => void;
    setPhoneNumber: (v: string) => void;
    setPhoneCarrier: (v: string) => void;
    setDiscordWebhookUrl: (v: string) => void;
  };
  onDirtyChange?: (isDirty: boolean) => void;
}): void {
  const {
    channelsLoaded,
    initialChannels,
    current,
    hydratedRef,
    latestSavedRef,
    setters,
    onDirtyChange,
  } = input;
  const { setEmailEnabled, setSmsEnabled, setPhoneNumber, setPhoneCarrier, setDiscordWebhookUrl } =
    setters;
  useEffect(() => {
    if (!channelsLoaded) return;
    const apply = (next: NotificationChannelsState) => {
      setEmailEnabled(next.emailEnabled);
      setSmsEnabled(next.smsEnabled);
      setPhoneNumber(next.phoneNumber);
      setPhoneCarrier(next.phoneCarrier);
      setDiscordWebhookUrl(next.discordWebhookUrl);
    };
    if (!hydratedRef.current) {
      hydratedRef.current = true;
      latestSavedRef.current = initialChannels;
      apply(initialChannels);
      onDirtyChange?.(false);
      return;
    }
    if (isNotificationChannelsEqual(current, latestSavedRef.current)) {
      latestSavedRef.current = initialChannels;
      apply(initialChannels);
    }
  }, [
    channelsLoaded,
    current,
    hydratedRef,
    initialChannels,
    latestSavedRef,
    onDirtyChange,
    setDiscordWebhookUrl,
    setEmailEnabled,
    setPhoneCarrier,
    setPhoneNumber,
    setSmsEnabled,
  ]);
}

export function useNotificationsSettings({
  initialChannels,
  channelsLoaded,
  onSaveChannels,
  onDirtyChange,
  onRegisterActions,
  onSummaryChange,
  triggerImpact,
}: UseNotificationsSettingsOptions) {
  const { showError, showSuccess } = useToast();
  const { snoozeMinutes } = useSnoozePreferences();

  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushPermissionStatus>('undetermined');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushHydrated, setPushHydrated] = useState(false);

  const [customSnoozeInput, setCustomSnoozeInput] = useState(() =>
    getInitialCustomSnoozeInput(snoozeMinutes),
  );
  const [syncedSnoozeMinutes, setSyncedSnoozeMinutes] = useState(snoozeMinutes);
  if (syncedSnoozeMinutes !== snoozeMinutes) {
    const prevExpected = getInitialCustomSnoozeInput(syncedSnoozeMinutes);
    setSyncedSnoozeMinutes(snoozeMinutes);
    if (customSnoozeInput === prevExpected) {
      setCustomSnoozeInput(getInitialCustomSnoozeInput(snoozeMinutes));
    }
  }
  const [customSnoozeError, setCustomSnoozeError] = useState<string | null>(null);
  const [snoozeBusy, setSnoozeBusy] = useState(false);

  const [emailEnabled, setEmailEnabled] = useState(initialChannels.emailEnabled);
  const [smsEnabled, setSmsEnabled] = useState(initialChannels.smsEnabled);
  const [phoneNumber, setPhoneNumber] = useState(initialChannels.phoneNumber);
  const [phoneCarrier, setPhoneCarrier] = useState(initialChannels.phoneCarrier);
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState(initialChannels.discordWebhookUrl);
  const [savingRemote, setSavingRemote] = useState(false);
  const [showCarrierPicker, setShowCarrierPicker] = useState(false);

  const hydrated = useRef(channelsLoaded);
  const latestSaved = useRef<NotificationChannelsState>(initialChannels);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useHydrateNotificationChannels({
    channelsLoaded,
    initialChannels,
    current: { emailEnabled, smsEnabled, phoneNumber, phoneCarrier, discordWebhookUrl },
    hydratedRef: hydrated,
    latestSavedRef: latestSaved,
    setters: {
      setEmailEnabled,
      setSmsEnabled,
      setPhoneNumber,
      setPhoneCarrier,
      setDiscordWebhookUrl,
    },
    onDirtyChange,
  });

  const refreshPushState = useCallback(async () => {
    const status = await getPushPermissionStatus();
    setPushStatus(status);
    const stored = await hasStoredPushToken();
    const userDisabled = await isPushDisabledByUser();
    const derived = derivePushSettingsState({
      permission: status,
      hasStoredToken: stored,
      userDisabled,
    });

    if (derived.shouldUnregisterStaleToken) {
      await unregisterPushToken();
    }
    if (derived.shouldAutoRegister) {
      const token = await registerPushTokenIfPermitted();
      setPushEnabled(Boolean(token));
      return;
    }
    setPushEnabled(derived.pushEnabled);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function initPushState() {
      try {
        await refreshPushState();
      } catch (e) {
        if (!cancelled) {
          console.error('Failed to read push state', e);
        }
      } finally {
        if (!cancelled) {
          setPushHydrated(true);
        }
      }
    }
    void initPushState();
    return () => {
      cancelled = true;
    };
  }, [refreshPushState]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void refreshPushState();
    });
    return () => subscription.remove();
  }, [refreshPushState]);

  const handlePushToggle = useCallback(
    async (val: boolean) => {
      triggerImpact();
      setPushBusy(true);
      try {
        if (val) {
          await setPushDisabledByUser(false);
          if (pushStatus === 'blocked') {
            showAppAlert(
              'Notifications blocked',
              'Notifications are turned off for sYnX in system settings. Open Settings to enable them.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Open Settings',
                  onPress: () => {
                    Linking.openSettings().catch(() => {});
                  },
                },
              ],
            );
            return;
          }
          const token = await requestAndRegisterPush();
          await refreshPushState();
          if (token) {
            showSuccess('Notifications enabled');
          } else {
            const status = await getPushPermissionStatus();
            if (status === 'blocked' || status === 'denied') {
              showError('Notifications were not enabled');
            }
          }
        } else {
          await setPushDisabledByUser(true);
          await unregisterPushToken();
          setPushEnabled(false);
          // Keep OS permission as-is; we just stop registering the token
          showSuccess('Device notifications turned off in sYnX');
        }
      } finally {
        setPushBusy(false);
        await refreshPushState();
      }
    },
    [pushStatus, refreshPushState, showError, showSuccess, triggerImpact],
  );

  const handleSelectSnoozePreset = useCallback(
    async (minutes: number) => {
      if (snoozeBusy) return;
      triggerImpact();
      setCustomSnoozeError(null);
      setCustomSnoozeInput('');
      setSnoozeBusy(true);
      try {
        await updateSnoozeMinutesPreference(minutes);
        showSuccess(`Default snooze set to ${formatReminderSnoozeLabel(minutes)}`);
      } catch (e: unknown) {
        showError(getErrorMessage(e, "Couldn't update snooze duration"));
      } finally {
        setSnoozeBusy(false);
      }
    },
    [showError, showSuccess, snoozeBusy, triggerImpact],
  );

  const handleApplyCustomSnooze = useCallback(async () => {
    if (snoozeBusy) return;
    triggerImpact();
    const parsed = parseCustomSnoozeMinutesInput(customSnoozeInput);
    if (!parsed.ok) {
      setCustomSnoozeError(parsed.error);
      return;
    }
    setCustomSnoozeError(null);
    setSnoozeBusy(true);
    try {
      const saved = await updateSnoozeMinutesPreference(parsed.minutes);
      setCustomSnoozeInput(
        (REMINDER_SNOOZE_PRESET_MINUTES as readonly number[]).includes(saved) ? '' : String(saved),
      );
      showSuccess(`Default snooze set to ${formatReminderSnoozeLabel(saved)}`);
    } catch (e: unknown) {
      showError(getErrorMessage(e, "Couldn't update snooze duration"));
    } finally {
      setSnoozeBusy(false);
    }
  }, [customSnoozeInput, showError, showSuccess, snoozeBusy, triggerImpact]);

  const handleChangeCustomSnoozeInput = useCallback(
    (val: string) => {
      setCustomSnoozeInput(val);
      if (customSnoozeError) setCustomSnoozeError(null);
    },
    [customSnoozeError],
  );

  const persistChannels = useCallback(async (): Promise<boolean> => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    setSavingRemote(true);
    try {
      const payload: NotificationChannelsState = {
        emailEnabled,
        smsEnabled,
        phoneNumber,
        phoneCarrier,
        discordWebhookUrl,
      };
      const ok = await onSaveChannels(payload);
      if (ok) {
        latestSaved.current = payload;
        onDirtyChange?.(false);
      }
      return ok;
    } finally {
      setSavingRemote(false);
    }
  }, [
    discordWebhookUrl,
    emailEnabled,
    onDirtyChange,
    onSaveChannels,
    phoneCarrier,
    phoneNumber,
    smsEnabled,
  ]);

  const resetChannels = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const s = latestSaved.current;
    setEmailEnabled(s.emailEnabled);
    setSmsEnabled(s.smsEnabled);
    setPhoneNumber(s.phoneNumber);
    setPhoneCarrier(s.phoneCarrier);
    setDiscordWebhookUrl(s.discordWebhookUrl);
    onDirtyChange?.(false);
  }, [onDirtyChange]);

  // Autosave notification channel settings (debounced)
  useEffect(() => {
    if (!hydrated.current) return undefined;
    const dirty =
      emailEnabled !== latestSaved.current.emailEnabled ||
      smsEnabled !== latestSaved.current.smsEnabled ||
      phoneNumber !== latestSaved.current.phoneNumber ||
      phoneCarrier !== latestSaved.current.phoneCarrier ||
      discordWebhookUrl !== latestSaved.current.discordWebhookUrl;
    onDirtyChange?.(dirty);
    if (!dirty) return undefined;

    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void persistChannels();
    }, 700);

    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [
    discordWebhookUrl,
    emailEnabled,
    onDirtyChange,
    persistChannels,
    phoneCarrier,
    phoneNumber,
    smsEnabled,
  ]);

  useEffect(() => {
    onRegisterActions?.({ save: persistChannels, reset: resetChannels });
    return () => {
      onRegisterActions?.(null);
    };
  }, [onRegisterActions, persistChannels, resetChannels]);

  useEffect(
    () => () => {
      onDirtyChange?.(false);
    },
    [onDirtyChange],
  );

  const pushStatusLabel = derivePushSettingsState({
    permission: pushStatus,
    hasStoredToken: pushEnabled,
    userDisabled: !pushEnabled && pushStatus === 'granted',
  }).statusLabel;

  useEffect(() => {
    if (!pushHydrated) return;
    onSummaryChange?.(
      formatNotificationsSummary({
        pushEnabled,
        pushStatusLabel,
        emailEnabled,
        smsEnabled,
        discordWebhookUrl,
      }),
    );
  }, [
    discordWebhookUrl,
    emailEnabled,
    onSummaryChange,
    pushEnabled,
    pushHydrated,
    pushStatusLabel,
    smsEnabled,
  ]);

  // Unknown saved values (none today) show as-is so saving never drops them.
  const carrierLabel = phoneCarrier
    ? (findPhoneCarrier(phoneCarrier)?.label ?? phoneCarrier)
    : NO_PHONE_CARRIER_LABEL;

  return {
    pushEnabled,
    pushStatus,
    pushStatusLabel,
    pushBusy,
    handlePushToggle,
    snoozeMinutes,
    customSnoozeInput,
    handleChangeCustomSnoozeInput,
    customSnoozeError,
    snoozeBusy,
    handleSelectSnoozePreset,
    handleApplyCustomSnooze,
    emailEnabled,
    setEmailEnabled,
    smsEnabled,
    setSmsEnabled,
    phoneNumber,
    setPhoneNumber,
    phoneCarrier,
    setPhoneCarrier,
    carrierLabel,
    showCarrierPicker,
    setShowCarrierPicker,
    discordWebhookUrl,
    setDiscordWebhookUrl,
    savingRemote,
  };
}

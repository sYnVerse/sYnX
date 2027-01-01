import { useEffect, useMemo, useState } from 'react';
import type { FetcherWithComponents } from 'react-router';
import { useStoredValue } from '~/client-storage';
import { useRegisterUnsavedChanges } from '~/hooks/useUnsavedChangesGuard';
import { getLocalTimeZone, isValidTimeZone, listTimeZones } from '@synx/shared';

interface SettingsData {
  emailEnabled?: boolean;
  smsEnabled?: boolean;
  phoneNumber?: string;
  phoneCarrier?: string;
  discordWebhookUrl?: string;
  displayName?: string;
  displayNameSet?: boolean;
  timeZone?: string | null;
  avatarUrl?: string | null;
  suggestedDisplayName?: string | null;
  archiveSuggestionsEnabled?: boolean;
}

interface UseProfileSettingsOptions {
  settings?: SettingsData;
  providerProfile?: Promise<{
    avatarUrl: string | null;
    suggestedDisplayName: string | null;
  } | null>;
  hydrated: boolean;
  isProfileOpen: boolean;
  setIsProfileOpen: (open: boolean) => void;
  settingsFetcher: FetcherWithComponents<unknown>;
  suggestionFetcher: FetcherWithComponents<unknown>;
  timeZoneFetcher: FetcherWithComponents<unknown>;
  showToast: (message: string) => void;
}

interface InitialProfileSettings {
  emailEnabled: boolean;
  smsEnabled: boolean;
  phoneInput: string;
  phoneCarrier: string;
  discordEnabled: boolean;
  discordInput: string;
  displayNameInput: string;
  homeTimeZone: string;
}

// Strips "+1" prefix if present to display only 10 digits in input
export const getDisplayPhone = (phone?: string) => {
  if (!phone) return '';
  const cleaned = phone.trim().replace(/\D/g, '');
  if (cleaned.length === 11 && cleaned.startsWith('1')) {
    return cleaned.substring(1);
  }
  return cleaned;
};

const EMPTY_PROFILE_SETTINGS: InitialProfileSettings = {
  emailEnabled: false,
  smsEnabled: false,
  phoneInput: '',
  phoneCarrier: '',
  discordEnabled: false,
  discordInput: '',
  displayNameInput: '',
  homeTimeZone: '',
};

function extractNotificationSettings(settings: SettingsData) {
  const discordInput = settings.discordWebhookUrl ?? '';
  return {
    emailEnabled: settings.emailEnabled ?? false,
    smsEnabled: settings.smsEnabled ?? false,
    phoneInput: getDisplayPhone(settings.phoneNumber),
    phoneCarrier: settings.phoneCarrier ?? '',
    discordEnabled: !!discordInput,
    discordInput,
  };
}

function extractInitialProfileSettings(settings?: SettingsData): InitialProfileSettings {
  if (!settings) return EMPTY_PROFILE_SETTINGS;
  const displayNameInput = settings.displayNameSet ? (settings.displayName ?? '') : '';
  return {
    ...extractNotificationSettings(settings),
    displayNameInput,
    homeTimeZone: settings.timeZone ?? '',
  };
}

function serializeProfileSettings(initial: InitialProfileSettings): string {
  return JSON.stringify([
    initial.emailEnabled,
    initial.smsEnabled,
    initial.phoneInput,
    initial.phoneCarrier,
    initial.discordEnabled,
    initial.discordInput,
    initial.displayNameInput,
    initial.homeTimeZone,
  ]);
}

function isProfileSettingsDirty(
  current: InitialProfileSettings,
  initial: InitialProfileSettings,
): boolean {
  return (
    current.emailEnabled !== initial.emailEnabled ||
    current.smsEnabled !== initial.smsEnabled ||
    current.phoneInput !== initial.phoneInput ||
    current.phoneCarrier !== initial.phoneCarrier ||
    current.discordEnabled !== initial.discordEnabled ||
    current.discordInput !== initial.discordInput ||
    current.displayNameInput !== initial.displayNameInput ||
    current.homeTimeZone.trim() !== initial.homeTimeZone
  );
}

function syncFieldIfUntouched<T>(current: T, prev: T, next: T, setter: (value: T) => void) {
  if (current === prev && prev !== next) {
    setter(next);
  }
}

export function useProfileSettings({
  settings,
  providerProfile,
  hydrated,
  isProfileOpen,
  setIsProfileOpen,
  settingsFetcher,
  suggestionFetcher,
  timeZoneFetcher,
  showToast,
}: UseProfileSettingsOptions) {
  const initial = extractInitialProfileSettings(settings);

  const [emailEnabled, setEmailEnabled] = useState(initial.emailEnabled);
  const [smsEnabled, setSmsEnabled] = useState(initial.smsEnabled);
  const [phoneInput, setPhoneInput] = useState(initial.phoneInput);
  const [phoneCarrier, setPhoneCarrier] = useState(initial.phoneCarrier);
  const [discordEnabled, setDiscordEnabled] = useState(initial.discordEnabled);
  const [discordInput, setDiscordInput] = useState(initial.discordInput);
  const [displayNameInput, setDisplayNameInput] = useState(initial.displayNameInput);
  const [homeTimeZoneInput, setHomeTimeZoneInput] = useState(initial.homeTimeZone);

  const [deferredSuggestion, setDeferredSuggestion] = useState<string | null>(null);
  const [savedSmartQuickAdd, setSavedSmartQuickAdd] = useStoredValue('synx_smart_quick_add');
  const smartQuickAddEnabled = savedSmartQuickAdd !== 'false';
  const setSmartQuickAddEnabled = (enabled: boolean) => {
    setSavedSmartQuickAdd(enabled ? 'true' : 'false');
  };

  const initialArchiveSuggestionsEnabled = settings?.archiveSuggestionsEnabled !== false;
  const [archiveSuggestionsEnabled, setArchiveSuggestionsState] = useState(
    initialArchiveSuggestionsEnabled,
  );
  const [syncedArchiveSuggestions, setSyncedArchiveSuggestions] = useState(
    initialArchiveSuggestionsEnabled,
  );
  if (syncedArchiveSuggestions !== initialArchiveSuggestionsEnabled) {
    setSyncedArchiveSuggestions(initialArchiveSuggestionsEnabled);
    setArchiveSuggestionsState(initialArchiveSuggestionsEnabled);
  }
  const setArchiveSuggestionsEnabled = (enabled: boolean) => {
    setArchiveSuggestionsState(enabled);
    void suggestionFetcher.submit(
      { intent: 'setArchiveSuggestions', enabled: enabled ? 'true' : 'false' },
      { method: 'post' },
    );
  };

  useEffect(() => {
    if (!providerProfile) return undefined;
    let cancelled = false;
    providerProfile
      .then((p) => {
        if (!cancelled && p?.suggestedDisplayName) {
          setDeferredSuggestion(p.suggestedDisplayName);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [providerProfile]);

  const [nameSuggestionHandled, setNameSuggestionHandled] = useState(false);
  const activeSuggestion = deferredSuggestion ?? settings?.suggestedDisplayName ?? null;
  const pendingNameSuggestion =
    !nameSuggestionHandled && !settings?.displayNameSet ? activeSuggestion : null;

  const acceptNameSuggestion = (name: string) => {
    void suggestionFetcher.submit({ intent: 'acceptSuggestedDisplayName' }, { method: 'post' });
    setDisplayNameInput(name);
    setNameSuggestionHandled(true);
    showToast('✓ Display name saved');
  };

  const dismissNameSuggestion = () => {
    void suggestionFetcher.submit({ intent: 'dismissSuggestedDisplayName' }, { method: 'post' });
    setNameSuggestionHandled(true);
  };

  const timeZoneOptions = useMemo(() => (hydrated ? listTimeZones() : []), [hydrated]);
  const browserTimeZone = useMemo(() => (hydrated ? getLocalTimeZone() : undefined), [hydrated]);
  const [showUnsavedPrompt, setShowUnsavedPrompt] = useState(false);

  const isSettingsDirty = isProfileSettingsDirty(
    {
      emailEnabled,
      smsEnabled,
      phoneInput,
      phoneCarrier,
      discordEnabled,
      discordInput,
      displayNameInput,
      homeTimeZone: homeTimeZoneInput,
    },
    initial,
  );

  const resetSettings = () => {
    setEmailEnabled(initial.emailEnabled);
    setSmsEnabled(initial.smsEnabled);
    setPhoneInput(initial.phoneInput);
    setPhoneCarrier(initial.phoneCarrier);
    setDiscordEnabled(initial.discordEnabled);
    setDiscordInput(initial.discordInput);
    setDisplayNameInput(initial.displayNameInput);
    setHomeTimeZoneInput(initial.homeTimeZone);
  };

  /** Validates and saves the home time zone if it changed. False if invalid. */
  const saveHomeTimeZone = () => {
    const zone = homeTimeZoneInput.trim();
    if (zone === initial.homeTimeZone) return true;
    if (!isValidTimeZone(zone)) {
      showToast('⚠️ Pick a home time zone from the list');
      return false;
    }
    void timeZoneFetcher.submit({ intent: 'setTimeZone', timeZone: zone }, { method: 'post' });
    return true;
  };

  const handleSaveSettings = () => {
    const cleanPhone = phoneInput.replace(/\D/g, '');
    if (smsEnabled && cleanPhone.length !== 10) {
      showToast('⚠️ Phone number must be exactly 10 digits!');
      return false;
    }
    if (!saveHomeTimeZone()) return false;
    void settingsFetcher.submit(
      {
        intent: 'updateSettings',
        emailEnabled: emailEnabled ? 'true' : 'false',
        smsEnabled: smsEnabled ? 'true' : 'false',
        phoneNumber: smsEnabled ? `+1${cleanPhone}` : '',
        phoneCarrier: smsEnabled ? phoneCarrier : '',
        discordWebhookUrl: discordEnabled ? discordInput : '',
        displayName: displayNameInput.trim(),
      },
      { method: 'post' },
    );
    showToast('✓ Saved Preferences!');
    return true;
  };

  const requestCloseProfile = () => {
    if (isSettingsDirty) {
      setShowUnsavedPrompt(true);
    } else {
      setIsProfileOpen(false);
    }
  };

  useRegisterUnsavedChanges('profile-settings', isProfileOpen && isSettingsDirty);

  // Sync form fields when the saved settings snapshot changes. Comparing each
  // input against the previously synced snapshot lets background loader updates
  // (e.g., initTimeZone populating homeTimeZone) flow into untouched fields
  // without marking the form dirty or overwriting unsaved local edits.
  const savedSettingsKey = serializeProfileSettings(initial);
  const [syncedSettings, setSyncedSettings] = useState(initial);
  if (serializeProfileSettings(syncedSettings) !== savedSettingsKey) {
    setSyncedSettings(initial);
    if (!isProfileOpen) {
      resetSettings();
    } else {
      syncFieldIfUntouched(
        emailEnabled,
        syncedSettings.emailEnabled,
        initial.emailEnabled,
        setEmailEnabled,
      );
      syncFieldIfUntouched(
        smsEnabled,
        syncedSettings.smsEnabled,
        initial.smsEnabled,
        setSmsEnabled,
      );
      syncFieldIfUntouched(
        phoneInput,
        syncedSettings.phoneInput,
        initial.phoneInput,
        setPhoneInput,
      );
      syncFieldIfUntouched(
        phoneCarrier,
        syncedSettings.phoneCarrier,
        initial.phoneCarrier,
        setPhoneCarrier,
      );
      syncFieldIfUntouched(
        discordEnabled,
        syncedSettings.discordEnabled,
        initial.discordEnabled,
        setDiscordEnabled,
      );
      syncFieldIfUntouched(
        discordInput,
        syncedSettings.discordInput,
        initial.discordInput,
        setDiscordInput,
      );
      syncFieldIfUntouched(
        displayNameInput,
        syncedSettings.displayNameInput,
        initial.displayNameInput,
        setDisplayNameInput,
      );
      syncFieldIfUntouched(
        homeTimeZoneInput.trim(),
        syncedSettings.homeTimeZone,
        initial.homeTimeZone,
        setHomeTimeZoneInput,
      );
    }
  }

  return {
    emailEnabled,
    setEmailEnabled,
    smsEnabled,
    setSmsEnabled,
    phoneInput,
    setPhoneInput,
    phoneCarrier,
    setPhoneCarrier,
    discordEnabled,
    setDiscordEnabled,
    discordInput,
    setDiscordInput,
    displayNameInput,
    setDisplayNameInput,
    homeTimeZoneInput,
    setHomeTimeZoneInput,
    pendingNameSuggestion,
    acceptNameSuggestion,
    dismissNameSuggestion,
    timeZoneOptions,
    browserTimeZone,
    showUnsavedPrompt,
    setShowUnsavedPrompt,
    isSettingsDirty,
    resetSettings,
    handleSaveSettings,
    requestCloseProfile,
    smartQuickAddEnabled,
    setSmartQuickAddEnabled,
    archiveSuggestionsEnabled,
    setArchiveSuggestionsEnabled,
  };
}

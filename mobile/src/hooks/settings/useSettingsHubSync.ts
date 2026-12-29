import { useState, useEffect, useRef, useCallback } from 'react';
import { callMobileApi } from '../../api/callMobileApi';
import { setArchiveSuggestionsEnabledLocal } from '../../services/archivePreferences';
import { setSnoozeMinutesLocal } from '../../services/snoozePreferences';
import { getKnownHomeTimeZone } from '../../services/timeZoneSync';
import { subscribeDisplayNameSuggestion } from '../../services/displayNameSuggestion';
import { subscribeUserSettingsChanged } from '../../services/userSettingsSync';
import { API_ENDPOINTS, resolveReminderSnoozeMinutes } from '../../shared';
import { getErrorMessage } from '../../utils/feedback';
import type { NotificationChannelsState } from './useNotificationsSettings';
import type { InitialAccountSettings } from './useAccountSettings';

export interface RemoteSettingsSnapshot extends NotificationChannelsState {
  displayName: string;
}

export interface RemoteSettingsPayload {
  emailEnabled?: boolean;
  smsEnabled?: boolean;
  phoneNumber?: string;
  phoneCarrier?: string;
  discordWebhookUrl?: string;
  displayNameSet?: boolean;
  displayName?: string;
  avatarUrl?: string | null;
  suggestedDisplayName?: string | null;
  timeZone?: string | null;
  archiveSuggestionsEnabled?: boolean;
  snoozeMinutes?: number;
}

export const EMPTY_REMOTE_SETTINGS: RemoteSettingsSnapshot = {
  emailEnabled: false,
  smsEnabled: false,
  phoneNumber: '',
  phoneCarrier: '',
  discordWebhookUrl: '',
  displayName: '',
};

function parseRemoteSettings(raw: RemoteSettingsPayload): {
  snapshot: RemoteSettingsSnapshot;
  channels: NotificationChannelsState;
  account: InitialAccountSettings;
  avatarUrl: string | null;
} {
  const snapshot: RemoteSettingsSnapshot = {
    emailEnabled: Boolean(raw.emailEnabled),
    smsEnabled: Boolean(raw.smsEnabled),
    phoneNumber: raw.phoneNumber || '',
    phoneCarrier: raw.phoneCarrier || '',
    discordWebhookUrl: raw.discordWebhookUrl || '',
    displayName: raw.displayNameSet ? String(raw.displayName || '') : '',
  };
  const avatarUrl = typeof raw.avatarUrl === 'string' ? raw.avatarUrl : null;
  const suggestedName =
    typeof raw.suggestedDisplayName === 'string' ? raw.suggestedDisplayName : null;
  return {
    snapshot,
    channels: {
      emailEnabled: snapshot.emailEnabled,
      smsEnabled: snapshot.smsEnabled,
      phoneNumber: snapshot.phoneNumber,
      phoneCarrier: snapshot.phoneCarrier,
      discordWebhookUrl: snapshot.discordWebhookUrl,
    },
    account: {
      displayName: snapshot.displayName,
      avatarUrl,
      suggestedName,
      homeTimeZone: raw.timeZone ?? null,
    },
    avatarUrl,
  };
}

export interface UseSettingsHubSyncOptions {
  userId?: string;
  isDirtyRef: React.MutableRefObject<boolean>;
  onLoadedClean: () => void;
  refreshHubPermissionSummaries: (channels: NotificationChannelsState) => Promise<void>;
  showError: (message: string) => void;
}

export function useSettingsHubSync({
  userId,
  isDirtyRef,
  onLoadedClean,
  refreshHubPermissionSummaries,
  showError,
}: UseSettingsHubSyncOptions) {
  const latestRemote = useRef<RemoteSettingsSnapshot>(EMPTY_REMOTE_SETTINGS);
  const onLoadedCleanRef = useRef(onLoadedClean);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [remoteLoaded, setRemoteLoaded] = useState(false);
  const [initialChannels, setInitialChannels] =
    useState<NotificationChannelsState>(EMPTY_REMOTE_SETTINGS);
  const [initialAccount, setInitialAccount] = useState<InitialAccountSettings>({
    displayName: '',
    avatarUrl: null,
    suggestedName: null,
    homeTimeZone: getKnownHomeTimeZone(),
  });
  const [hubDisplayName, setHubDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  useEffect(() => {
    onLoadedCleanRef.current = onLoadedClean;
  }, [onLoadedClean]);

  const applyLoadedSettings = useCallback(
    (raw: RemoteSettingsPayload) => {
      const parsed = parseRemoteSettings(raw);
      latestRemote.current = parsed.snapshot;
      setInitialChannels(parsed.channels);
      setInitialAccount(parsed.account);
      setHubDisplayName(parsed.snapshot.displayName);
      setAvatarUrl(parsed.avatarUrl);
      setRemoteLoaded(true);

      if (typeof raw.archiveSuggestionsEnabled === 'boolean') {
        void setArchiveSuggestionsEnabledLocal(raw.archiveSuggestionsEnabled);
      }
      if (!isDirtyRef.current) {
        if (typeof raw.snoozeMinutes === 'number') {
          const resolvedSnooze = resolveReminderSnoozeMinutes(raw.snoozeMinutes);
          void setSnoozeMinutesLocal(resolvedSnooze);
        }
        onLoadedCleanRef.current();
      }
    },
    [isDirtyRef],
  );

  const cancelInFlightLoad = useCallback(() => {
    requestSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  }, []);

  const loadHubSettings = useCallback(async () => {
    abortControllerRef.current?.abort();
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    abortControllerRef.current = controller;
    const requestId = ++requestSeqRef.current;

    try {
      const res = await callMobileApi<{ settings?: RemoteSettingsPayload }>(
        API_ENDPOINTS.settings.get(),
        undefined,
        controller ? { signal: controller.signal } : undefined,
      );
      if (requestId !== requestSeqRef.current) return;
      if (res.data.settings) {
        applyLoadedSettings(res.data.settings);
      }
    } catch (e) {
      if (requestId !== requestSeqRef.current || controller?.signal.aborted) return;
      console.error('Failed to load settings', e);
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    }

    if (requestId !== requestSeqRef.current) return;
    await refreshHubPermissionSummaries(latestRemote.current);
  }, [applyLoadedSettings, refreshHubPermissionSummaries]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void loadHubSettings();
    });
    return () => {
      cancelled = true;
      cancelInFlightLoad();
    };
  }, [cancelInFlightLoad, loadHubSettings, userId]);

  useEffect(
    () =>
      subscribeUserSettingsChanged(() => {
        void loadHubSettings();
      }),
    [loadHubSettings],
  );

  useEffect(
    () =>
      subscribeDisplayNameSuggestion((outcome) => {
        if (outcome.kind === 'accepted') {
          latestRemote.current = {
            ...latestRemote.current,
            displayName: outcome.displayName,
          };
          setHubDisplayName(outcome.displayName);
          setInitialAccount((prev) => ({
            ...prev,
            displayName: outcome.displayName,
            suggestedName: null,
          }));
        } else {
          setInitialAccount((prev) => ({ ...prev, suggestedName: null }));
        }
      }),
    [],
  );

  const saveRemotePatch = useCallback(
    async (patch: Partial<RemoteSettingsSnapshot>): Promise<boolean> => {
      try {
        const payload: RemoteSettingsSnapshot = {
          ...latestRemote.current,
          ...patch,
        };
        await callMobileApi(API_ENDPOINTS.settings.update(), payload);
        latestRemote.current = payload;
        setInitialChannels({
          emailEnabled: payload.emailEnabled,
          smsEnabled: payload.smsEnabled,
          phoneNumber: payload.phoneNumber,
          phoneCarrier: payload.phoneCarrier,
          discordWebhookUrl: payload.discordWebhookUrl,
        });
        setInitialAccount((prev) => ({ ...prev, displayName: payload.displayName }));
        return true;
      } catch (e: unknown) {
        showError(getErrorMessage(e, 'Failed to save settings'));
        return false;
      }
    },
    [showError],
  );

  const handleSaveChannels = useCallback(
    (channels: NotificationChannelsState) => saveRemotePatch(channels),
    [saveRemotePatch],
  );

  const handleSaveDisplayName = useCallback(
    (displayName: string) => saveRemotePatch({ displayName }),
    [saveRemotePatch],
  );

  return {
    latestRemote,
    remoteLoaded,
    setRemoteLoaded,
    initialChannels,
    initialAccount,
    hubDisplayName,
    setHubDisplayName,
    avatarUrl,
    loadHubSettings,
    handleSaveChannels,
    handleSaveDisplayName,
  };
}

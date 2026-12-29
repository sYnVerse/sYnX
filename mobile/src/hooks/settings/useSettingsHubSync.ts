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
    displayName: raw.displayNameSet ? raw.displayName || '' : '',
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

function syncRemotePreferences(raw: RemoteSettingsPayload, isDirty: boolean): void {
  if (typeof raw.archiveSuggestionsEnabled === 'boolean') {
    void setArchiveSuggestionsEnabledLocal(raw.archiveSuggestionsEnabled);
  }
  if (!isDirty && typeof raw.snoozeMinutes === 'number') {
    void setSnoozeMinutesLocal(resolveReminderSnoozeMinutes(raw.snoozeMinutes));
  }
}

function useSettingsSuggestionSync(params: {
  onAccepted: (displayName: string) => void;
  onDismissed: () => void;
}): void {
  const { onAccepted, onDismissed } = params;
  useEffect(
    () =>
      subscribeDisplayNameSuggestion((outcome) => {
        if (outcome.kind === 'accepted') {
          onAccepted(outcome.displayName);
          return;
        }
        onDismissed();
      }),
    [onAccepted, onDismissed],
  );
}

function useSettingsRemotePatch(params: {
  getLatestRemote: () => RemoteSettingsSnapshot;
  onSaved: (snapshot: RemoteSettingsSnapshot) => void;
  showError: (message: string) => void;
}) {
  const { getLatestRemote, onSaved, showError } = params;
  const saveRemotePatch = useCallback(
    async (patch: Partial<RemoteSettingsSnapshot>): Promise<boolean> => {
      try {
        const payload: RemoteSettingsSnapshot = { ...getLatestRemote(), ...patch };
        await callMobileApi(API_ENDPOINTS.settings.update(), payload);
        onSaved(payload);
        return true;
      } catch (e: unknown) {
        showError(getErrorMessage(e, 'Failed to save settings'));
        return false;
      }
    },
    [getLatestRemote, onSaved, showError],
  );

  const handleSaveChannels = useCallback(
    (channels: NotificationChannelsState) => saveRemotePatch(channels),
    [saveRemotePatch],
  );

  const handleSaveDisplayName = useCallback(
    (displayName: string) => saveRemotePatch({ displayName }),
    [saveRemotePatch],
  );

  return { handleSaveChannels, handleSaveDisplayName };
}

function startAbortableRequest(
  abortControllerRef: React.MutableRefObject<AbortController | null>,
  requestSeqRef: React.MutableRefObject<number>,
): { controller: AbortController | null; requestId: number } {
  abortControllerRef.current?.abort();
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  abortControllerRef.current = controller;
  return { controller, requestId: ++requestSeqRef.current };
}

function isAbortIgnored(
  requestId: number,
  requestSeqRef: React.MutableRefObject<number>,
  controller: AbortController | null,
): boolean {
  return requestId !== requestSeqRef.current || Boolean(controller?.signal.aborted);
}

async function runHubSettingsFetch(params: {
  abortControllerRef: React.MutableRefObject<AbortController | null>;
  requestSeqRef: React.MutableRefObject<number>;
  activeUserIdRef: React.MutableRefObject<string | undefined>;
  targetUserId: string | undefined;
  latestRemote: React.MutableRefObject<RemoteSettingsSnapshot>;
  applyLoadedSettings: (raw: RemoteSettingsPayload) => void;
  refreshHubPermissionSummaries: (channels: NotificationChannelsState) => Promise<void>;
}): Promise<void> {
  const { abortControllerRef, requestSeqRef, latestRemote, applyLoadedSettings } = params;
  const { controller, requestId } = startAbortableRequest(abortControllerRef, requestSeqRef);
  const config = controller ? { signal: controller.signal } : undefined;
  const isStale = () =>
    requestId !== requestSeqRef.current || params.targetUserId !== params.activeUserIdRef.current;
  try {
    const res = await callMobileApi<{ settings?: RemoteSettingsPayload }>(
      API_ENDPOINTS.settings.get(),
      undefined,
      config,
    );
    if (isStale()) return;
    if (res.data.settings) applyLoadedSettings(res.data.settings);
  } catch (e) {
    if (isStale() || isAbortIgnored(requestId, requestSeqRef, controller)) return;
    console.error('Failed to load settings', e);
  } finally {
    if (abortControllerRef.current === controller) abortControllerRef.current = null;
  }
  if (isStale()) return;
  await params.refreshHubPermissionSummaries(latestRemote.current);
}

function useSettingsRequestLoader(params: {
  userId?: string;
  latestRemote: React.MutableRefObject<RemoteSettingsSnapshot>;
  applyLoadedSettings: (raw: RemoteSettingsPayload) => void;
  refreshHubPermissionSummaries: (channels: NotificationChannelsState) => Promise<void>;
}) {
  const { userId, latestRemote, applyLoadedSettings, refreshHubPermissionSummaries } = params;
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeUserIdRef = useRef<string | undefined>(userId);

  const cancelInFlightLoad = useCallback(() => {
    requestSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  }, []);

  const loadHubSettings = useCallback(
    () =>
      runHubSettingsFetch({
        abortControllerRef,
        requestSeqRef,
        activeUserIdRef,
        targetUserId: userId,
        latestRemote,
        applyLoadedSettings,
        refreshHubPermissionSummaries,
      }),
    [applyLoadedSettings, latestRemote, refreshHubPermissionSummaries, userId],
  );

  useEffect(() => {
    activeUserIdRef.current = userId;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void loadHubSettings();
    });
    return () => {
      cancelled = true;
      cancelInFlightLoad();
    };
  }, [cancelInFlightLoad, loadHubSettings, userId]);

  useEffect(() => subscribeUserSettingsChanged(() => void loadHubSettings()), [loadHubSettings]);

  return loadHubSettings;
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
      syncRemotePreferences(raw, isDirtyRef.current);
      if (!isDirtyRef.current) onLoadedCleanRef.current();
    },
    [isDirtyRef],
  );

  const getLatestRemote = useCallback(() => latestRemote.current, []);

  const handleRemoteSaved = useCallback((payload: RemoteSettingsSnapshot) => {
    latestRemote.current = payload;
    setInitialChannels({
      emailEnabled: payload.emailEnabled,
      smsEnabled: payload.smsEnabled,
      phoneNumber: payload.phoneNumber,
      phoneCarrier: payload.phoneCarrier,
      discordWebhookUrl: payload.discordWebhookUrl,
    });
    setInitialAccount((prev) => ({ ...prev, displayName: payload.displayName }));
  }, []);

  const handleSuggestionAccepted = useCallback((displayName: string) => {
    latestRemote.current = { ...latestRemote.current, displayName };
    setHubDisplayName(displayName);
    setInitialAccount((prev) => ({ ...prev, displayName, suggestedName: null }));
  }, []);

  const handleSuggestionDismissed = useCallback(() => {
    setInitialAccount((prev) => ({ ...prev, suggestedName: null }));
  }, []);

  const loadHubSettings = useSettingsRequestLoader({
    userId,
    latestRemote,
    applyLoadedSettings,
    refreshHubPermissionSummaries,
  });
  useSettingsSuggestionSync({
    onAccepted: handleSuggestionAccepted,
    onDismissed: handleSuggestionDismissed,
  });
  const { handleSaveChannels, handleSaveDisplayName } = useSettingsRemotePatch({
    getLatestRemote,
    onSaved: handleRemoteSaved,
    showError,
  });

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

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

function pickChannels(snapshot: RemoteSettingsSnapshot): NotificationChannelsState {
  return {
    emailEnabled: snapshot.emailEnabled,
    smsEnabled: snapshot.smsEnabled,
    phoneNumber: snapshot.phoneNumber,
    phoneCarrier: snapshot.phoneCarrier,
    discordWebhookUrl: snapshot.discordWebhookUrl,
  };
}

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
    channels: pickChannels(snapshot),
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

interface HubSettingsFetchContext {
  abortControllerRef: React.MutableRefObject<AbortController | null>;
  requestSeqRef: React.MutableRefObject<number>;
  activeUserIdRef: React.MutableRefObject<string | undefined>;
  targetUserId: string | undefined;
  getLatestRemote: () => RemoteSettingsSnapshot;
  applyLoadedSettings: (raw: RemoteSettingsPayload) => void;
  refreshHubPermissionSummaries: (channels: NotificationChannelsState) => Promise<void>;
}

function isFetchStale(ctx: HubSettingsFetchContext, requestId: number): boolean {
  return (
    requestId !== ctx.requestSeqRef.current || ctx.targetUserId !== ctx.activeUserIdRef.current
  );
}

function logSettingsFetchError(
  ctx: HubSettingsFetchContext,
  requestId: number,
  controller: AbortController | null,
  error: unknown,
): void {
  if (isFetchStale(ctx, requestId) || controller?.signal.aborted) return;
  console.error('Failed to load settings', error);
}

async function runHubSettingsFetch(ctx: HubSettingsFetchContext): Promise<void> {
  const { controller, requestId } = startAbortableRequest(
    ctx.abortControllerRef,
    ctx.requestSeqRef,
  );
  const config = controller ? { signal: controller.signal } : undefined;
  try {
    const res = await callMobileApi<{ settings?: RemoteSettingsPayload }>(
      API_ENDPOINTS.settings.get(),
      undefined,
      config,
    );
    if (!isFetchStale(ctx, requestId) && res.data.settings) {
      ctx.applyLoadedSettings(res.data.settings);
    }
  } catch (e) {
    logSettingsFetchError(ctx, requestId, controller, e);
  } finally {
    if (ctx.abortControllerRef.current === controller) ctx.abortControllerRef.current = null;
  }
  if (!isFetchStale(ctx, requestId)) {
    await ctx.refreshHubPermissionSummaries(ctx.getLatestRemote());
  }
}

function useSettingsRequestLoader(params: {
  userId?: string;
  getLatestRemote: () => RemoteSettingsSnapshot;
  applyLoadedSettings: (raw: RemoteSettingsPayload) => void;
  refreshHubPermissionSummaries: (channels: NotificationChannelsState) => Promise<void>;
}) {
  const { userId, getLatestRemote, applyLoadedSettings, refreshHubPermissionSummaries } = params;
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
        getLatestRemote,
        applyLoadedSettings,
        refreshHubPermissionSummaries,
      }),
    [applyLoadedSettings, getLatestRemote, refreshHubPermissionSummaries, userId],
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

function useSettingsHubState(
  isDirtyRef: React.MutableRefObject<boolean>,
  onLoadedClean: () => void,
) {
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

  const getLatestRemote = useCallback(() => latestRemote.current, []);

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

  const handleRemoteSaved = useCallback((payload: RemoteSettingsSnapshot) => {
    latestRemote.current = payload;
    setInitialChannels(pickChannels(payload));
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

  return {
    latestRemote,
    remoteLoaded,
    setRemoteLoaded,
    initialChannels,
    initialAccount,
    hubDisplayName,
    setHubDisplayName,
    avatarUrl,
    getLatestRemote,
    applyLoadedSettings,
    handleRemoteSaved,
    handleSuggestionAccepted,
    handleSuggestionDismissed,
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
  const state = useSettingsHubState(isDirtyRef, onLoadedClean);
  const loadHubSettings = useSettingsRequestLoader({
    userId,
    getLatestRemote: state.getLatestRemote,
    applyLoadedSettings: state.applyLoadedSettings,
    refreshHubPermissionSummaries,
  });
  useSettingsSuggestionSync({
    onAccepted: state.handleSuggestionAccepted,
    onDismissed: state.handleSuggestionDismissed,
  });
  const { handleSaveChannels, handleSaveDisplayName } = useSettingsRemotePatch({
    getLatestRemote: state.getLatestRemote,
    onSaved: state.handleRemoteSaved,
    showError,
  });

  return {
    latestRemote: state.latestRemote,
    remoteLoaded: state.remoteLoaded,
    setRemoteLoaded: state.setRemoteLoaded,
    initialChannels: state.initialChannels,
    initialAccount: state.initialAccount,
    hubDisplayName: state.hubDisplayName,
    setHubDisplayName: state.setHubDisplayName,
    avatarUrl: state.avatarUrl,
    loadHubSettings,
    handleSaveChannels,
    handleSaveDisplayName,
  };
}

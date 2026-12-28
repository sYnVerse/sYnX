import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Linking from 'expo-linking';
import { showAppAlert } from '../utils/appAlert';
import type { ToastOptions } from '../context/ToastContext';
import { subscribeToUpdateNotificationRequests } from '../services/updateNotificationRequests';
import {
  checkForUpdate,
  checkNativeAppUpdate,
  clearSkippedOtaUpdateToast,
  getNativeUpdateOpenAction,
  getUpdateState,
  hydrateSkippedOtaUpdateId,
  reloadToApplyUpdate,
  skipPendingOtaUpdateToast,
  subscribeUpdateState,
  type UpdateState,
} from '../services/updates';
import {
  APP_UPDATE_NOTIFICATION_KIND_OTA,
  isAllowedIosUpdateUrl,
  isAllowedUpdateDownloadUrl,
  shouldShowPendingOtaToast,
} from '../shared';
import type { TabRouteName } from './navigationRoutes';

export interface SettingsDirtyActions {
  save: () => Promise<boolean>;
  reset: () => void;
}

export interface UseUpdatePromptsOptions {
  token: string | null;
  activeTab: TabRouteName;
  activeListId: string | null;
  listLoading: boolean;
  settingsDirty: boolean;
  settingsActions: SettingsDirtyActions | null;
  onNavigateTab: (tab: TabRouteName) => void;
  showToast: (message: string, tone?: 'info' | 'success' | 'error', options?: ToastOptions) => void;
  showError: (message: string) => void;
  dismissToast: (id: string) => void;
}

async function tryOpenUrls(urls: readonly string[]): Promise<boolean> {
  if (typeof Linking.openURL !== 'function') return false;
  for (const url of urls) {
    try {
      await Linking.openURL(url);
      return true;
    } catch (err) {
      console.warn('[updates] Could not open update URL:', url, err);
    }
  }
  return false;
}

async function handleOtaNotificationTap(options: {
  onBumpOpenSeq: () => void;
  onOpenSettings: () => void;
  showError: (msg: string) => void;
}): Promise<void> {
  await clearSkippedOtaUpdateToast();
  options.onBumpOpenSeq();
  const result = await checkForUpdate({ manual: true });
  if (result.isNativeUpdateRequired) {
    options.onOpenSettings();
    return;
  }
  if (!result.hasUpdate && result.error) {
    options.showError(result.error);
    options.onOpenSettings();
  }
}

async function handleNativeNotificationTap(options: {
  downloadUrl?: string | null;
  onOpenSettings: () => void;
}): Promise<void> {
  const nativeResult = await checkNativeAppUpdate();
  const directUrl = options.downloadUrl?.trim();
  const isAllowedDirectUrl =
    Platform.OS === 'ios'
      ? isAllowedIosUpdateUrl(directUrl)
      : isAllowedUpdateDownloadUrl(directUrl);
  if (directUrl && isAllowedDirectUrl) {
    const opened = await tryOpenUrls([directUrl]);
    if (opened) return;
  }
  const action = getNativeUpdateOpenAction(nativeResult, {
    platform: Platform.OS,
    channel: getUpdateState().channel,
  });
  if (action.type === 'open_urls' && (await tryOpenUrls(action.urls))) {
    return;
  }
  options.onOpenSettings();
}

function showUnsavedSettingsRestartAlert(options: {
  settingsActions: SettingsDirtyActions;
  runReload: () => Promise<void>;
}): void {
  showAppAlert(
    'Unsaved Settings',
    'You have unsaved changes. Would you like to save or discard your changes before restarting?',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Discard & Restart',
        style: 'destructive',
        onPress: () => {
          options.settingsActions.reset();
          void options.runReload();
        },
      },
      {
        text: 'Save & Restart',
        onPress: async () => {
          if (await options.settingsActions.save()) void options.runReload();
        },
      },
    ],
  );
}

function useAppResumeSequence(): {
  appOpenSeq: number;
  bumpOpenSeq: () => void;
} {
  const [appOpenSeq, setAppOpenSeq] = useState(1);
  const appStateRef = useRef(AppState.currentState);
  const bumpOpenSeq = useCallback(() => setAppOpenSeq((seq) => seq + 1), []);

  useEffect(() => {
    appStateRef.current = AppState.currentState;
    const sub = AppState.addEventListener('change', (nextState) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;
      const resumed = prev === 'background' || prev === 'inactive';
      if (resumed && nextState === 'active') bumpOpenSeq();
    });
    return () => sub.remove();
  }, [bumpOpenSeq]);

  return { appOpenSeq, bumpOpenSeq };
}

function useUpdateNotificationListener(options: {
  onNavigateTab: (tab: TabRouteName) => void;
  showError: (message: string) => void;
  onBumpOpenSeq: () => void;
}): void {
  const navigateRef = useRef(options.onNavigateTab);
  useEffect(() => {
    navigateRef.current = options.onNavigateTab;
  }, [options.onNavigateTab]);

  useEffect(() => {
    return subscribeToUpdateNotificationRequests((tap) => {
      const openSettings = () => navigateRef.current('settings');
      if (tap.kind === APP_UPDATE_NOTIFICATION_KIND_OTA) {
        void handleOtaNotificationTap({
          onBumpOpenSeq: options.onBumpOpenSeq,
          onOpenSettings: openSettings,
          showError: options.showError,
        });
        return;
      }
      void handleNativeNotificationTap({
        downloadUrl: tap.downloadUrl,
        onOpenSettings: openSettings,
      });
    });
  }, [options.onBumpOpenSeq, options.showError]);
}

function canPresentOtaToast(options: {
  token: string | null;
  listLoading: boolean;
  activeListId: string | null;
  updateState: UpdateState;
}): boolean {
  const { token, listLoading, activeListId, updateState } = options;
  if (!token || !updateState.isUpdatePending) return false;
  if (listLoading || !activeListId || !updateState.skippedOtaUpdateLoaded) return false;
  return shouldShowPendingOtaToast({
    isUpdatePending: updateState.isUpdatePending,
    pendingUpdateId: updateState.pendingUpdateId,
    skippedUpdateId: updateState.skippedOtaUpdateId,
    isNativeBlocking: updateState.nativeUpdate.isBlocking,
  });
}

function showPendingOtaToast(options: {
  updateState: UpdateState;
  showToast: UseUpdatePromptsOptions['showToast'];
  onRestart: () => void;
  onSkip: (pendingId: string | null) => void;
}): void {
  const { updateState, showToast, onRestart, onSkip } = options;
  const message = updateState.isRollBackToEmbedded
    ? 'Rollback update ready to apply'
    : 'Update downloaded — restart to apply';
  showToast(message, 'info', {
    id: 'ota-pending-update',
    durationMs: null,
    actions: [
      { label: 'Restart', testID: 'ota-toast-restart', onPress: onRestart },
      {
        label: 'Skip',
        variant: 'ghost',
        testID: 'ota-toast-skip',
        onPress: () => onSkip(updateState.pendingUpdateId),
      },
    ],
  });
}

function usePendingOtaToast(options: {
  updateState: UpdateState;
  appOpenSeq: number;
  hookOptions: UseUpdatePromptsOptions;
}): void {
  const { updateState, appOpenSeq, hookOptions } = options;
  const {
    token,
    activeTab,
    activeListId,
    listLoading,
    settingsDirty,
    settingsActions,
    showToast,
    showError,
    dismissToast,
  } = hookOptions;
  const promptedOpenKeyRef = useRef<string | null>(null);
  const otaToastShownRef = useRef(false);

  const executeRestart = useCallback(async () => {
    const runReload = async () => {
      if (!(await reloadToApplyUpdate())) showError('Could not restart app.');
    };
    if (activeTab === 'settings' && settingsDirty && settingsActions) {
      showUnsavedSettingsRestartAlert({ settingsActions, runReload });
      return;
    }
    await runReload();
  }, [activeTab, settingsActions, settingsDirty, showError]);

  const executeRestartRef = useRef(executeRestart);
  useEffect(() => {
    executeRestartRef.current = executeRestart;
  }, [executeRestart]);

  useEffect(() => {
    if (!token) promptedOpenKeyRef.current = null;
    if (!canPresentOtaToast({ token, listLoading, activeListId, updateState })) {
      if (otaToastShownRef.current) {
        otaToastShownRef.current = false;
        dismissToast('ota-pending-update');
      }
      return;
    }
    const promptKey = `${appOpenSeq}:${updateState.pendingUpdateId ?? '__pending__'}`;
    if (promptedOpenKeyRef.current === promptKey) return;

    promptedOpenKeyRef.current = promptKey;
    otaToastShownRef.current = true;
    showPendingOtaToast({
      updateState,
      showToast,
      onRestart: () => {
        otaToastShownRef.current = false;
        void executeRestartRef.current();
      },
      onSkip: (pendingId) => {
        otaToastShownRef.current = false;
        void skipPendingOtaUpdateToast(pendingId);
      },
    });
  }, [activeListId, appOpenSeq, dismissToast, listLoading, showToast, token, updateState]);
}

export function useUpdatePrompts(options: UseUpdatePromptsOptions): UpdateState {
  const [updateState, setUpdateState] = useState<UpdateState>(getUpdateState);
  const { appOpenSeq, bumpOpenSeq } = useAppResumeSequence();

  useEffect(() => {
    void hydrateSkippedOtaUpdateId();
    return subscribeUpdateState(setUpdateState);
  }, []);

  useUpdateNotificationListener({
    onNavigateTab: options.onNavigateTab,
    showError: options.showError,
    onBumpOpenSeq: bumpOpenSeq,
  });

  usePendingOtaToast({
    updateState,
    appOpenSeq,
    hookOptions: options,
  });

  return updateState;
}

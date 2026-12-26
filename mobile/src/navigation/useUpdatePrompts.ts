import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import * as Linking from "expo-linking";
import { showAppAlert } from "../utils/appAlert";
import type { ToastOptions } from "../context/ToastContext";
import { subscribeToUpdateNotificationRequests } from "../services/updateNotificationRequests";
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
} from "../services/updates";
import {
  APP_UPDATE_NOTIFICATION_KIND_OTA,
  isAllowedUpdateDownloadUrl,
  shouldShowPendingOtaToast,
} from "../shared";
import type { TabRouteName } from "./navigationRoutes";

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
  showToast: (
    message: string,
    tone?: "info" | "success" | "error",
    options?: ToastOptions
  ) => void;
  showError: (message: string) => void;
  dismissToast: (id: string) => void;
}

async function tryOpenUrls(urls: readonly string[]): Promise<boolean> {
  if (typeof Linking.openURL !== "function") return false;
  for (const url of urls) {
    try {
      await Linking.openURL(url);
      return true;
    } catch (err) {
      console.warn("[updates] Could not open update URL:", url, err);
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
  if (directUrl && isAllowedUpdateDownloadUrl(directUrl)) {
    const opened = await tryOpenUrls([directUrl]);
    if (opened) return;
  }
  const action = getNativeUpdateOpenAction(nativeResult, {
    platform: Platform.OS,
    channel: getUpdateState().channel,
  });
  if (action.type === "open_urls" && (await tryOpenUrls(action.urls))) {
    return;
  }
  options.onOpenSettings();
}

export function useUpdatePrompts(options: UseUpdatePromptsOptions): UpdateState {
  const {
    token,
    activeTab,
    activeListId,
    listLoading,
    settingsDirty,
    settingsActions,
    onNavigateTab,
    showToast,
    showError,
    dismissToast,
  } = options;

  const [updateState, setUpdateState] = useState<UpdateState>(getUpdateState);
  const [appOpenSeq, setAppOpenSeq] = useState(1);
  const promptedOpenKeyRef = useRef<string | null>(null);
  const otaToastShownRef = useRef(false);
  const appStateRef = useRef(AppState.currentState);
  const onNavigateTabRef = useRef(onNavigateTab);

  useEffect(() => {
    onNavigateTabRef.current = onNavigateTab;
  }, [onNavigateTab]);

  useEffect(() => {
    void hydrateSkippedOtaUpdateId();
    return subscribeUpdateState(setUpdateState);
  }, []);

  useEffect(() => {
    appStateRef.current = AppState.currentState;
    const sub = AppState.addEventListener("change", (nextState) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;
      if ((prev === "background" || prev === "inactive") && nextState === "active") {
        setAppOpenSeq((seq) => seq + 1);
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    return subscribeToUpdateNotificationRequests((tap) => {
      const openSettings = () => onNavigateTabRef.current("settings");
      if (tap.kind === APP_UPDATE_NOTIFICATION_KIND_OTA) {
        void handleOtaNotificationTap({
          onBumpOpenSeq: () => setAppOpenSeq((seq) => seq + 1),
          onOpenSettings: openSettings,
          showError,
        });
        return;
      }
      void handleNativeNotificationTap({
        downloadUrl: tap.downloadUrl,
        onOpenSettings: openSettings,
      });
    });
  }, [showError]);

  const executeOtaRestart = useCallback(async () => {
    const runReload = async () => {
      const ok = await reloadToApplyUpdate();
      if (!ok) showError("Could not restart app.");
    };

    if (activeTab === "settings" && settingsDirty && settingsActions) {
      showAppAlert(
        "Unsaved Settings",
        "You have unsaved changes. Would you like to save or discard your changes before restarting?",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Discard & Restart",
            style: "destructive",
            onPress: () => {
              settingsActions.reset();
              void runReload();
            },
          },
          {
            text: "Save & Restart",
            onPress: async () => {
              if (await settingsActions.save()) void runReload();
            },
          },
        ]
      );
      return;
    }
    await runReload();
  }, [activeTab, settingsDirty, settingsActions, showError]);

  const executeOtaRestartRef = useRef(executeOtaRestart);
  useEffect(() => {
    executeOtaRestartRef.current = executeOtaRestart;
  }, [executeOtaRestart]);

  useEffect(() => {
    const hideOtaToast = () => {
      if (!otaToastShownRef.current) return;
      otaToastShownRef.current = false;
      dismissToast("ota-pending-update");
    };

    if (!token) {
      promptedOpenKeyRef.current = null;
      hideOtaToast();
      return;
    }
    if (!updateState.isUpdatePending || listLoading || !activeListId) {
      hideOtaToast();
      return;
    }
    if (!updateState.skippedOtaUpdateLoaded) return;

    const canShow = shouldShowPendingOtaToast({
      isUpdatePending: updateState.isUpdatePending,
      pendingUpdateId: updateState.pendingUpdateId,
      skippedUpdateId: updateState.skippedOtaUpdateId,
      isNativeBlocking: updateState.nativeUpdate.isBlocking,
    });
    if (!canShow) {
      hideOtaToast();
      return;
    }

    const pendingId = updateState.pendingUpdateId;
    const promptKey = `${appOpenSeq}:${pendingId ?? "__pending__"}`;
    if (promptedOpenKeyRef.current === promptKey) return;

    promptedOpenKeyRef.current = promptKey;
    otaToastShownRef.current = true;
    const message = updateState.isRollBackToEmbedded
      ? "Rollback update ready to apply"
      : "Update downloaded — restart to apply";

    showToast(message, "info", {
      id: "ota-pending-update",
      durationMs: null,
      actions: [
        {
          label: "Restart",
          testID: "ota-toast-restart",
          onPress: () => {
            otaToastShownRef.current = false;
            void executeOtaRestartRef.current();
          },
        },
        {
          label: "Skip",
          variant: "ghost",
          testID: "ota-toast-skip",
          onPress: () => {
            otaToastShownRef.current = false;
            void skipPendingOtaUpdateToast(pendingId);
          },
        },
      ],
    });
  }, [
    token,
    listLoading,
    activeListId,
    updateState.isUpdatePending,
    updateState.pendingUpdateId,
    updateState.skippedOtaUpdateId,
    updateState.skippedOtaUpdateLoaded,
    updateState.isRollBackToEmbedded,
    updateState.nativeUpdate.isBlocking,
    appOpenSeq,
    showToast,
    dismissToast,
  ]);

  return updateState;
}

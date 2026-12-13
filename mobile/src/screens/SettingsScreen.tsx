import React, { useState, useEffect, useEffectEvent, useRef, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Platform,
  Alert,
  AppState,
  BackHandler,
  Linking,
  Image,
} from "react-native";
import * as Haptics from "expo-haptics";
import {
  Palette,
  Bell,
  Calendar as CalendarIcon,
  Sparkles,
  Info,
  ChevronLeft,
  ChevronRight,
} from "lucide-react-native";
import { confirmSignOutWithDraftWarning } from "../services/signOutConfirmation";
import {
  getUpdateState,
  reloadToApplyUpdate,
  subscribeUpdateState,
  useUpdatesBridge,
  type UpdateState,
} from "../services/updates";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../api/client";
import {
  getPushPermissionStatus,
  hasStoredPushToken,
  isPushDisabledByUser,
  setPushDisabledByUser,
  registerPushTokenIfPermitted,
  requestAndRegisterPush,
  unregisterPushToken,
  type PushPermissionStatus,
} from "../services/notifications";
import { useTheme } from "../context/ThemeContext";
import { useTaskSortPreferences } from "../hooks/useTaskSortPreferences";
import { setArchiveSuggestionsEnabledLocal } from "../services/archivePreferences";
import { setSnoozeMinutesLocal } from "../services/snoozePreferences";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "../context/ToastContext";
import { getCachedListName } from "../services/listNames";
import type { TodoItem } from "../shared";
import {
  getLocalTimeZone,
  REMINDER_SNOOZE_PRESET_MINUTES,
  resolveReminderSnoozeMinutes,
  TASK_SORT_OPTIONS,
  derivePushSettingsState,
  deriveCalendarSettingsState,
} from "../shared";
import {
  getKnownHomeTimeZone,
  setHomeTimeZone,
  subscribeHomeTimeZone,
} from "../services/timeZoneSync";
import {
  acceptDisplayNameSuggestion,
  dismissDisplayNameSuggestion,
  subscribeDisplayNameSuggestion,
} from "../services/displayNameSuggestion";
import { MOBILE_VERSION } from "../constants/changelog";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getTabScreenBottomPadding, type ThemeMode } from "../theme/theme";
import { getErrorMessage } from "../utils/feedback";
import {
  isCalendarSyncEnabled,
  setCalendarSyncEnabled,
  subscribeCalendarSyncEnabled,
  checkCalendarPermissions,
  requestCalendarPermissions,
  getOrCreateSynxCalendar,
  describeCalendarPermission,
  getAvailableCalendars,
  getTargetCalendar,
  setSelectedCalendarId,
  openCalendarApp,
  syncAllTasksToNativeCalendar,
  getCompletedEventBehavior,
  setCompletedEventBehavior,
  DEFAULT_COMPLETED_EVENT_BEHAVIOR,
  type AvailableCalendar,
  type CompletedEventBehavior,
} from "../services/calendar";
import { AccountSettingsSection } from "../components/settings/AccountSettingsSection";
import { AppearanceSettingsSection } from "../components/settings/AppearanceSettingsSection";
import { TasksSettingsSection } from "../components/settings/TasksSettingsSection";
import { NotificationsSettingsSection } from "../components/settings/NotificationsSettingsSection";
import { IntegrationsSettingsSection } from "../components/settings/IntegrationsSettingsSection";
import { AboutSettingsSection } from "../components/settings/AboutSettingsSection";
import { settingsStyles as styles } from "../components/settings/settingsStyles";

export type SettingsSectionId =
  | "account"
  | "appearance"
  | "tasks"
  | "notifications"
  | "integrations"
  | "about";

const SECTION_TITLES: Record<SettingsSectionId, string> = {
  account: "Account",
  appearance: "Appearance",
  tasks: "Tasks",
  notifications: "Notifications",
  integrations: "Integrations",
  about: "About",
};

const THEME_SUMMARY_LABELS: Record<ThemeMode, string> = {
  system: "System",
  dark: "Dark",
  light: "Light",
};

interface SettingsScreenProps {
  onDirtyChange?: (isDirty: boolean) => void;
  onRegisterActions?: (actions: { save: () => Promise<boolean>; reset: () => void } | null) => void;
  resetToHubSignal?: number;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  onDirtyChange,
  onRegisterActions,
  resetToHubSignal,
}) => {
  const { logout, logoutAll, user } = useAuth();
  const { theme, themeMode, hapticsEnabled } = useTheme();
  const { appDefault: taskSortMode } = useTaskSortPreferences();
  const { showError, showSuccess } = useToast();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const [activeSection, setActiveSection] = useState<SettingsSectionId | null>(null);
  const [activeSectionUserId, setActiveSectionUserId] = useState(user?.userId);
  if (activeSectionUserId !== user?.userId) {
    setActiveSectionUserId(user?.userId);
    setActiveSection(null);
  }

  const [customSnoozeInput, setCustomSnoozeInput] = useState("");
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [smsEnabled, setSmsEnabled] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [phoneCarrier, setPhoneCarrier] = useState("");
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState("");
  const [displayName, setDisplayName] = useState("");
  // Provider photo from sYnID (Google, GitHub, Microsoft work/school); initials show when unset or it fails to load.
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  // Provider name offered as the display name until accepted or dismissed (server flags).
  const [suggestedName, setSuggestedName] = useState<string | null>(null);
  const [suggestionBusy, setSuggestionBusy] = useState(false);
  const [savingRemote, setSavingRemote] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushPermissionStatus>("undetermined");
  const [pushBusy, setPushBusy] = useState(false);
  const [calendarSync, setCalendarSync] = useState(false);
  const [calendarPermission, setCalendarPermission] = useState<string>("Not Granted");
  const [calendarPermissionGranted, setCalendarPermissionGranted] = useState(true);
  const [targetCalendar, setTargetCalendar] = useState<AvailableCalendar | null>(null);
  const [completedBehavior, setCompletedBehaviorState] = useState<CompletedEventBehavior>(
    DEFAULT_COMPLETED_EVENT_BEHAVIOR
  );
  const [availableCalendars, setAvailableCalendars] = useState<AvailableCalendar[]>([]);
  const [showCalendarPicker, setShowCalendarPicker] = useState(false);
  const [homeTimeZone, setHomeTimeZoneState] = useState<string | null | undefined>(getKnownHomeTimeZone());
  const [homeTimeZoneBusy, setHomeTimeZoneBusy] = useState(false);
  const deviceTimeZone = getLocalTimeZone();

  useUpdatesBridge();
  const [updateState, setUpdateState] = useState<UpdateState>(getUpdateState());
  const [reloadingUpdate, setReloadingUpdate] = useState(false);

  useEffect(() => {
    return subscribeUpdateState(setUpdateState);
  }, []);

  // Reset to the top-level Settings hub when the user re-taps the Settings tab.
  const [prevResetSignal, setPrevResetSignal] = useState(resetToHubSignal);
  if (prevResetSignal !== resetToHubSignal) {
    setPrevResetSignal(resetToHubSignal);
    if (resetToHubSignal) setActiveSection(null);
  }

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydrated = useRef(false);
  const latestRemote = useRef({
    emailEnabled: false,
    smsEnabled: false,
    phoneNumber: "",
    phoneCarrier: "",
    discordWebhookUrl: "",
    displayName: "",
  });

  const triggerImpact = () => {
    if (hapticsEnabled && Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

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

  // Tells the parent the form is clean without making the load below depend on
  // the parent's callback, so settings load once when the screen opens.
  const markLoadedClean = useEffectEvent(() => {
    onDirtyChange?.(false);
  });

  useEffect(() => {
    hydrated.current = false;
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    async function loadSettings() {
      try {
        const res = await apiClient.get("/api/v1/settings");
        if (res.data.settings) {
          const loaded = {
            emailEnabled: Boolean(res.data.settings.emailEnabled),
            smsEnabled: Boolean(res.data.settings.smsEnabled),
            phoneNumber: res.data.settings.phoneNumber || "",
            phoneCarrier: res.data.settings.phoneCarrier || "",
            discordWebhookUrl: res.data.settings.discordWebhookUrl || "",
            displayName: res.data.settings.displayNameSet
              ? String(res.data.settings.displayName || "")
              : "",
          };
          latestRemote.current = loaded;
          setEmailEnabled(loaded.emailEnabled);
          setSmsEnabled(loaded.smsEnabled);
          setPhoneNumber(loaded.phoneNumber);
          setPhoneCarrier(loaded.phoneCarrier);
          setDiscordWebhookUrl(loaded.discordWebhookUrl);
          setDisplayName(loaded.displayName);
          setHomeTimeZoneState(res.data.settings.timeZone ?? null);
          setAvatarUrl(typeof res.data.settings.avatarUrl === "string" ? res.data.settings.avatarUrl : null);
          setSuggestedName(
            typeof res.data.settings.suggestedDisplayName === "string"
              ? res.data.settings.suggestedDisplayName
              : null
          );
          if (typeof res.data.settings.archiveSuggestionsEnabled === "boolean") {
            void setArchiveSuggestionsEnabledLocal(
              res.data.settings.archiveSuggestionsEnabled
            );
          }
          if (typeof res.data.settings.snoozeMinutes === "number") {
            const resolvedSnooze = resolveReminderSnoozeMinutes(
              res.data.settings.snoozeMinutes
            );
            void setSnoozeMinutesLocal(resolvedSnooze);
            if (
              !(REMINDER_SNOOZE_PRESET_MINUTES as readonly number[]).includes(
                resolvedSnooze
              )
            ) {
              setCustomSnoozeInput(String(resolvedSnooze));
            }
          }
          markLoadedClean();
        }
      } catch (e) {
        console.error("Failed to load settings", e);
      }

      try {
        await refreshPushState();
      } catch (e) {
        console.error("Failed to read push state", e);
      }

      try {
        const syncEnabled = await isCalendarSyncEnabled();
        setCalendarSync(syncEnabled);
        setCompletedBehaviorState(await getCompletedEventBehavior());
        const permission = await checkCalendarPermissions();
        setCalendarPermission(describeCalendarPermission(permission));
        setCalendarPermissionGranted(permission.granted);
        if (syncEnabled && permission.granted) {
          const target = await getTargetCalendar();
          setTargetCalendar(target);
        }
      } catch (e) {
        console.error("Failed to read calendar settings", e);
      }

      hydrated.current = true;
    }
    loadSettings();
  }, [refreshPushState, user?.userId]);

  useEffect(() => subscribeHomeTimeZone(setHomeTimeZoneState), []);

  // Answered here or in the one-time prompt: hide the offer and show a saved name.
  useEffect(
    () =>
      subscribeDisplayNameSuggestion((outcome) => {
        setSuggestedName(null);
        if (outcome.kind === "accepted") {
          // Already saved on the server, so it isn't an unsaved edit.
          latestRemote.current = { ...latestRemote.current, displayName: outcome.displayName };
          setDisplayName(outcome.displayName);
        }
      }),
    []
  );

  const handleSuggestion = async (accept: boolean) => {
    if (suggestionBusy) return;
    triggerImpact();
    setSuggestionBusy(true);
    try {
      if (accept) {
        const saved = await acceptDisplayNameSuggestion();
        if (saved) showSuccess("Display name saved");
      } else {
        await dismissDisplayNameSuggestion();
      }
    } catch (e: any) {
      showError(getErrorMessage(e, "Couldn't update display name"));
    } finally {
      setSuggestionBusy(false);
    }
  };

  const handleUseDeviceTimeZone = async () => {
    if (!deviceTimeZone || homeTimeZoneBusy) return;
    triggerImpact();
    setHomeTimeZoneBusy(true);
    try {
      await setHomeTimeZone(deviceTimeZone);
    } catch (e: any) {
      showError(getErrorMessage(e, "Couldn't update home time zone"));
    } finally {
      setHomeTimeZoneBusy(false);
    }
  };

  const persistRemoteSettings = useCallback(async (): Promise<boolean> => {
    setSavingRemote(true);
    try {
      const payload = {
        emailEnabled,
        smsEnabled,
        phoneNumber,
        phoneCarrier,
        discordWebhookUrl,
        displayName: displayName.trim(),
      };
      await apiClient.put("/api/v1/settings", payload);
      latestRemote.current = payload;
      onDirtyChange?.(false);
      return true;
    } catch (e: any) {
      showError(getErrorMessage(e, "Failed to save settings"));
      return false;
    } finally {
      setSavingRemote(false);
    }
  }, [emailEnabled, smsEnabled, phoneNumber, phoneCarrier, discordWebhookUrl, displayName, onDirtyChange, showError]);

  // Autosave notification settings (debounced)
  useEffect(() => {
    if (!hydrated.current) return;
    const dirty =
      emailEnabled !== latestRemote.current.emailEnabled ||
      smsEnabled !== latestRemote.current.smsEnabled ||
      phoneNumber !== latestRemote.current.phoneNumber ||
      phoneCarrier !== latestRemote.current.phoneCarrier ||
      discordWebhookUrl !== latestRemote.current.discordWebhookUrl ||
      displayName !== latestRemote.current.displayName;
    onDirtyChange?.(dirty);
    if (!dirty) return;

    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      persistRemoteSettings();
    }, 700);

    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [
    emailEnabled,
    smsEnabled,
    phoneNumber,
    phoneCarrier,
    discordWebhookUrl,
    displayName,
    persistRemoteSettings,
    onDirtyChange,
  ]);

  const resetSettings = useCallback(() => {
    const s = latestRemote.current;
    setEmailEnabled(s.emailEnabled);
    setSmsEnabled(s.smsEnabled);
    setPhoneNumber(s.phoneNumber);
    setPhoneCarrier(s.phoneCarrier);
    setDiscordWebhookUrl(s.discordWebhookUrl);
    setDisplayName(s.displayName);
    onDirtyChange?.(false);
  }, [onDirtyChange]);

  const executeReload = async () => {
    setReloadingUpdate(true);
    try {
      const ok = await reloadToApplyUpdate();
      if (!ok) {
        showError("Could not restart app.");
      }
    } catch (e: any) {
      showError(getErrorMessage(e, "Restart failed"));
    } finally {
      setReloadingUpdate(false);
    }
  };

  const handleApplyUpdate = () => {
    triggerImpact();
    const isDirty =
      emailEnabled !== latestRemote.current.emailEnabled ||
      smsEnabled !== latestRemote.current.smsEnabled ||
      phoneNumber !== latestRemote.current.phoneNumber ||
      phoneCarrier !== latestRemote.current.phoneCarrier ||
      discordWebhookUrl !== latestRemote.current.discordWebhookUrl ||
      displayName !== latestRemote.current.displayName;

    if (isDirty) {
      Alert.alert(
        "Unsaved Settings",
        "You have unsaved changes. Would you like to save or discard your changes before restarting?",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Discard & Restart",
            style: "destructive",
            onPress: () => {
              resetSettings();
              void executeReload();
            },
          },
          {
            text: "Save & Restart",
            onPress: async () => {
              const saved = await persistRemoteSettings();
              if (saved) {
                void executeReload();
              }
            },
          },
        ]
      );
    } else {
      Alert.alert(
        "Restart sYnX",
        "The app will restart to apply the latest update.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Restart Now",
            onPress: () => {
              void executeReload();
            },
          },
        ]
      );
    }
  };

  const requestReturnToHub = useCallback(() => {
    const isDirty =
      hydrated.current &&
      (emailEnabled !== latestRemote.current.emailEnabled ||
        smsEnabled !== latestRemote.current.smsEnabled ||
        phoneNumber !== latestRemote.current.phoneNumber ||
        phoneCarrier !== latestRemote.current.phoneCarrier ||
        discordWebhookUrl !== latestRemote.current.discordWebhookUrl ||
        displayName !== latestRemote.current.displayName);

    if (!isDirty) {
      setActiveSection(null);
      return;
    }

    Alert.alert(
      "Unsaved Settings",
      "You have unsaved notification setting changes. Would you like to save or discard your changes?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: () => {
            resetSettings();
            setActiveSection(null);
          },
        },
        {
          text: "Save",
          onPress: async () => {
            const saved = await persistRemoteSettings();
            if (saved) {
              setActiveSection(null);
            }
          },
        },
      ]
    );
  }, [
    emailEnabled,
    smsEnabled,
    phoneNumber,
    phoneCarrier,
    discordWebhookUrl,
    displayName,
    resetSettings,
    persistRemoteSettings,
  ]);

  // Android hardware back returns from any section sub-view to the Settings menu hub.
  useEffect(() => {
    if (activeSection === null) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      requestReturnToHub();
      return true;
    });
    return () => subscription.remove();
  }, [activeSection, requestReturnToHub]);

  useEffect(() => {
    if (onRegisterActions) {
      onRegisterActions({ save: persistRemoteSettings, reset: resetSettings });
    }
    return () => {
      onRegisterActions?.(null);
    };
  }, [persistRemoteSettings, resetSettings, onRegisterActions]);

  const handlePushToggle = async (val: boolean) => {
    triggerImpact();
    setPushBusy(true);
    try {
      if (val) {
        await setPushDisabledByUser(false);
        if (pushStatus === "blocked") {
          Alert.alert(
            "Notifications blocked",
            "Notifications are turned off for sYnX in system settings. Open Settings to enable them.",
            [
              { text: "Cancel", style: "cancel" },
              {
                text: "Open Settings",
                onPress: () => {
                  Linking.openSettings().catch(() => {});
                },
              },
            ]
          );
          return;
        }
        const token = await requestAndRegisterPush();
        await refreshPushState();
        if (token) {
          showSuccess("Notifications enabled");
        } else {
          const status = await getPushPermissionStatus();
          if (status === "blocked" || status === "denied") {
            showError("Notifications were not enabled");
          }
        }
      } else {
        await setPushDisabledByUser(true);
        await unregisterPushToken();
        setPushEnabled(false);
        // Keep OS permission as-is; we just stop registering the token
        showSuccess("Device notifications turned off in sYnX");
      }
    } finally {
      setPushBusy(false);
      await refreshPushState();
    }
  };

  const syncExistingTasks = useCallback(async () => {
    try {
      const allQueries = queryClient.getQueriesData<TodoItem[]>({ queryKey: ["todos"] });
      const allTasks: TodoItem[] = [];
      for (const [, tasks] of allQueries) {
        if (Array.isArray(tasks)) {
          allTasks.push(...tasks);
        }
      }
      if (allTasks.length > 0) {
        await syncAllTasksToNativeCalendar(allTasks, (listId) =>
          getCachedListName(queryClient, listId)
        );
      }
    } catch (e) {
      console.warn("Failed to sync existing tasks to native calendar", e);
    }
  }, [queryClient]);

  const enableCalendarSync = useCallback(async () => {
    setCalendarPermission("Granted");
    setCalendarPermissionGranted(true);
    await setCalendarSyncEnabled(true);
    setCalendarSync(true);
    const target = await getTargetCalendar();
    setTargetCalendar(target);

    await syncExistingTasks();

    if (Platform.OS === "android" && (target?.isDedicated || target?.isLocal)) {
      Alert.alert(
        "Calendar Sync Enabled",
        "Tasks with reminders will sync to 'sYnX Tasks'.\n\nGoogle Calendar hides local calendars by default. In Google Calendar: go to Settings → Manage accounts → Non-Google accounts, and toggle on sYnX.",
        [
          { text: "OK" },
          { text: "Open Calendar", onPress: () => openCalendarApp() },
        ]
      );
    } else {
      Alert.alert(
        "Calendar Sync Enabled",
        `Tasks with reminders will automatically sync to your "${target?.title || "device"}" calendar.`
      );
    }
  }, [syncExistingTasks]);

  const handleOpenCalendarPicker = async () => {
    triggerImpact();
    const cals = await getAvailableCalendars();
    setAvailableCalendars(cals);
    setShowCalendarPicker(true);
  };

  const handleSelectCalendar = async (cal: AvailableCalendar) => {
    triggerImpact();
    setShowCalendarPicker(false);
    await setSelectedCalendarId(cal.id);
    setTargetCalendar(cal);
    await syncExistingTasks();

    if (Platform.OS === "android" && (cal.isDedicated || cal.isLocal)) {
      Alert.alert(
        "Target Calendar Updated",
        `Target set to "${cal.title}".\n\nGoogle Calendar hides local calendars by default. In Google Calendar: go to Settings → Manage accounts → Non-Google accounts, and toggle on sYnX.`,
        [
          { text: "OK" },
          { text: "Open Calendar", onPress: () => openCalendarApp() },
        ]
      );
    } else {
      showSuccess(`Target calendar set to "${cal.title}"`);
    }
  };

  const handleCreateDedicatedCalendar = async () => {
    triggerImpact();
    setShowCalendarPicker(false);
    const dedicatedId = await getOrCreateSynxCalendar();
    if (dedicatedId) {
      await setSelectedCalendarId(dedicatedId);
      const target = await getTargetCalendar();
      setTargetCalendar(target);
      await syncExistingTasks();

      if (Platform.OS === "android") {
        Alert.alert(
          "Dedicated Calendar Created",
          "Tasks will sync to 'sYnX Tasks'.\n\nGoogle Calendar hides local calendars by default. In Google Calendar: go to Settings → Manage accounts → Non-Google accounts, and toggle on sYnX.",
          [
            { text: "OK" },
            { text: "Open Calendar", onPress: () => openCalendarApp() },
          ]
        );
      } else {
        showSuccess("Dedicated 'sYnX Tasks' calendar created");
      }
    }
  };

  // Set when the user leaves for system settings to grant calendar access, so sync turns on
  // automatically once they come back with access granted.
  const pendingCalendarEnable = useRef(false);

  useEffect(() => {
    return subscribeCalendarSyncEnabled((enabled) => {
      setCalendarSync(enabled);
    });
  }, []);

  // Re-check calendar access when the app returns to the foreground (e.g. after the user
  // changes it in system settings) so the toggle and label stay accurate.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", async (state) => {
      if (state !== "active") return;
      void refreshPushState();
      try {
        const syncEnabled = await isCalendarSyncEnabled();
        setCalendarSync(syncEnabled);
        const permission = await checkCalendarPermissions();
        setCalendarPermission(describeCalendarPermission(permission));
        setCalendarPermissionGranted(permission.granted);
        if (permission.granted && pendingCalendarEnable.current) {
          pendingCalendarEnable.current = false;
          await enableCalendarSync();
        } else if (!permission.granted) {
          pendingCalendarEnable.current = false;
        }
      } catch (e) {
        console.error("Failed to re-check calendar permission", e);
      }
    });
    return () => subscription.remove();
  }, [enableCalendarSync, refreshPushState]);

  const handleSelectCompletedBehavior = async (behavior: CompletedEventBehavior) => {
    if (behavior === completedBehavior) return;
    triggerImpact();
    const previous = completedBehavior;
    setCompletedBehaviorState(behavior);
    const ok = await setCompletedEventBehavior(behavior);
    if (!ok) {
      setCompletedBehaviorState(previous);
      showError("Couldn't save calendar setting");
    }
  };

  const handleToggleCalendarSync = async (val: boolean) => {
    triggerImpact();
    if (val) {
      let permission = await checkCalendarPermissions();
      if (!permission.granted && permission.canAskAgain) {
        permission = await requestCalendarPermissions();
      }
      if (!permission.granted) {
        setCalendarPermission(describeCalendarPermission(permission));
        if (permission.status === "denied" && !permission.canAskAgain) {
          Alert.alert(
            "Calendar Access Needed",
            "Calendar access is turned off for sYnX. Open Settings and allow Calendar access to sync task reminders to your device calendar.",
            [
              { text: "Cancel", style: "cancel" },
              {
                text: "Open Settings",
                onPress: () => {
                  pendingCalendarEnable.current = true;
                  Linking.openSettings().catch((e) => {
                    pendingCalendarEnable.current = false;
                    console.error("Failed to open system settings", e);
                  });
                },
              },
            ]
          );
        } else {
          Alert.alert(
            "Permission Denied",
            "Calendar access is required to sync task reminders to your device calendar."
          );
        }
        return;
      }
      await enableCalendarSync();
    } else {
      pendingCalendarEnable.current = false;
      await setCalendarSyncEnabled(false);
      setCalendarSync(false);
    }
  };

  const confirmLogout = () => {
    triggerImpact();
    void confirmSignOutWithDraftWarning({
      userId: user?.userId,
      onConfirm: () => logout(),
      onNoDrafts: () => {
        Alert.alert("Log out?", "You'll need to sign in with sYnID again to access your lists.", [
          { text: "Cancel", style: "cancel" },
          {
            text: "Log Out",
            style: "destructive",
            onPress: () => logout(),
          },
        ]);
      },
    });
  };

  const confirmLogoutAll = () => {
    triggerImpact();
    void confirmSignOutWithDraftWarning({
      all: true,
      onConfirm: () => logoutAll(),
      onNoDrafts: () => {
        Alert.alert(
          "Sign out of all accounts?",
          "All signed-in accounts on this device will be removed.",
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Sign Out All",
              style: "destructive",
              onPress: () => logoutAll(),
            },
          ]
        );
      },
    });
  };

  const pushStatusLabel = derivePushSettingsState({
    permission: pushStatus,
    hasStoredToken: pushEnabled,
    userDisabled: !pushEnabled && pushStatus === "granted",
  }).statusLabel;

  const { isWarningVisible: calendarWarningVisible } = deriveCalendarSettingsState({
    syncEnabled: calendarSync,
    permissionGranted: calendarPermissionGranted,
  });

  const nameForInitials = displayName.trim();
  const accountInitials = (
    nameForInitials
      ? nameForInitials
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => Array.from(w)[0] ?? "")
          .join("")
      : (user?.email || "").split("@")[0].slice(0, 2)
  ).toUpperCase();

  const activeTaskOrderLabel =
    TASK_SORT_OPTIONS.find((opt) => opt.value === taskSortMode)?.label ?? "Manual";

  const activeChannels: string[] = [];
  if (emailEnabled) activeChannels.push("Email");
  if (smsEnabled) activeChannels.push("SMS");
  if (discordWebhookUrl.trim()) activeChannels.push("Discord");
  const notificationsSummary =
    activeChannels.length > 0
      ? `${pushEnabled ? "Push On" : pushStatusLabel} · ${activeChannels.join(", ")}`
      : pushEnabled
        ? "Push On"
        : pushStatusLabel;

  const integrationsSummary = calendarSync
    ? `On · ${targetCalendar?.title || "sYnX Tasks"}`
    : "Off";

  const hasUpdateBadge =
    updateState.isUpdatePending || updateState.nativeUpdate.isUpdateRequired;
  const updateBadgeText = updateState.nativeUpdate.isUpdateRequired
    ? "Update required"
    : updateState.isRollBackToEmbedded
      ? "Rollback ready"
      : "Update ready";

  const openSection = (section: SettingsSectionId) => {
    triggerImpact();
    setActiveSection(section);
  };

  if (activeSection !== null) {
    return (
      <ScrollView
        style={[styles.container, { backgroundColor: theme.bg }]}
        contentContainerStyle={{ paddingBottom: getTabScreenBottomPadding(insets.bottom) }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.subHeader}>
          <TouchableOpacity
            testID="settings-back-btn"
            style={[
              styles.backBtn,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
            onPress={() => {
              triggerImpact();
              requestReturnToHub();
            }}
            accessibilityRole="button"
            accessibilityLabel="Back to Settings"
          >
            <ChevronLeft size={16} color={theme.accent} />
            <Text style={[styles.backBtnText, { color: theme.accent }]}>Settings</Text>
          </TouchableOpacity>
          <Text style={[styles.subHeaderTitle, { color: theme.textPrimary }]} numberOfLines={1}>
            {SECTION_TITLES[activeSection]}
          </Text>
        </View>

        {activeSection === "account" && (
          <AccountSettingsSection
            displayName={displayName}
            onChangeDisplayName={setDisplayName}
            avatarUrl={avatarUrl}
            failedAvatarUrl={failedAvatarUrl}
            onAvatarError={setFailedAvatarUrl}
            accountInitials={accountInitials}
            suggestedName={suggestedName}
            suggestionBusy={suggestionBusy}
            onHandleSuggestion={handleSuggestion}
            homeTimeZone={homeTimeZone}
            deviceTimeZone={deviceTimeZone}
            homeTimeZoneBusy={homeTimeZoneBusy}
            onUseDeviceTimeZone={handleUseDeviceTimeZone}
            onConfirmLogout={confirmLogout}
            onConfirmLogoutAll={confirmLogoutAll}
            triggerImpact={triggerImpact}
          />
        )}

        {activeSection === "appearance" && (
          <AppearanceSettingsSection triggerImpact={triggerImpact} />
        )}

        {activeSection === "tasks" && (
          <TasksSettingsSection triggerImpact={triggerImpact} />
        )}

        {activeSection === "notifications" && (
          <NotificationsSettingsSection
            pushEnabled={pushEnabled}
            pushStatus={pushStatus}
            pushStatusLabel={pushStatusLabel}
            pushBusy={pushBusy}
            onTogglePush={handlePushToggle}
            emailEnabled={emailEnabled}
            onChangeEmailEnabled={setEmailEnabled}
            smsEnabled={smsEnabled}
            onChangeSmsEnabled={setSmsEnabled}
            phoneNumber={phoneNumber}
            onChangePhoneNumber={setPhoneNumber}
            phoneCarrier={phoneCarrier}
            onChangePhoneCarrier={setPhoneCarrier}
            discordWebhookUrl={discordWebhookUrl}
            onChangeDiscordWebhookUrl={setDiscordWebhookUrl}
            savingRemote={savingRemote}
            customSnoozeInput={customSnoozeInput}
            onChangeCustomSnoozeInput={setCustomSnoozeInput}
            triggerImpact={triggerImpact}
          />
        )}

        {activeSection === "integrations" && (
          <IntegrationsSettingsSection
            calendarSync={calendarSync}
            calendarPermission={calendarPermission}
            calendarWarningVisible={calendarWarningVisible}
            targetCalendar={targetCalendar}
            completedBehavior={completedBehavior}
            availableCalendars={availableCalendars}
            showCalendarPicker={showCalendarPicker}
            onCloseCalendarPicker={() => setShowCalendarPicker(false)}
            onToggleCalendarSync={handleToggleCalendarSync}
            onOpenCalendarPicker={handleOpenCalendarPicker}
            onSelectCalendar={handleSelectCalendar}
            onCreateDedicatedCalendar={handleCreateDedicatedCalendar}
            onSelectCompletedBehavior={handleSelectCompletedBehavior}
          />
        )}

        {activeSection === "about" && (
          <AboutSettingsSection
            updateState={updateState}
            reloadingUpdate={reloadingUpdate}
            onApplyUpdate={handleApplyUpdate}
            triggerImpact={triggerImpact}
          />
        )}
      </ScrollView>
    );
  }

  const menuRows: {
    id: Exclude<SettingsSectionId, "account">;
    title: string;
    summary: string;
    icon: React.ReactNode;
    badge?: string;
    badgeWarn?: boolean;
  }[] = [
    {
      id: "appearance",
      title: "Appearance",
      summary: THEME_SUMMARY_LABELS[themeMode],
      icon: <Palette size={18} color={theme.accent} />,
    },
    {
      id: "tasks",
      title: "Tasks",
      summary: activeTaskOrderLabel,
      icon: <Sparkles size={18} color={theme.accent} />,
    },
    {
      id: "notifications",
      title: "Notifications",
      summary: notificationsSummary,
      icon: <Bell size={18} color={theme.accent} />,
    },
    {
      id: "integrations",
      title: "Integrations",
      summary: integrationsSummary,
      icon: <CalendarIcon size={18} color={theme.accent} />,
      badge: calendarWarningVisible ? "Permission off" : undefined,
      badgeWarn: calendarWarningVisible,
    },
    {
      id: "about",
      title: "About",
      summary: MOBILE_VERSION,
      icon: <Info size={18} color={theme.accent} />,
      badge: hasUpdateBadge ? updateBadgeText : undefined,
      badgeWarn: updateState.nativeUpdate.isUpdateRequired,
    },
  ];

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: theme.bg }]}
      contentContainerStyle={{ paddingBottom: getTabScreenBottomPadding(insets.bottom) }}
      keyboardShouldPersistTaps="handled"
    >
      {/* Pinned Account profile summary card */}
      <TouchableOpacity
        testID="settings-menu-account"
        style={[
          styles.accountHubCard,
          { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
        ]}
        onPress={() => openSection("account")}
        accessibilityRole="button"
        accessibilityLabel="Account"
      >
        <View
          style={[styles.avatar, { backgroundColor: theme.accentLight, borderColor: theme.accent }]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {avatarUrl && failedAvatarUrl !== avatarUrl ? (
            <Image
              source={{ uri: avatarUrl }}
              style={styles.avatarImage}
              onError={() => setFailedAvatarUrl(avatarUrl)}
            />
          ) : (
            <Text style={[styles.avatarInitials, { color: theme.accent }]}>{accountInitials}</Text>
          )}
        </View>
        <View style={styles.accountText}>
          <Text style={[styles.accountHubName, { color: theme.textPrimary }]} numberOfLines={1}>
            {displayName.trim() || user?.email || "sYnID user"}
          </Text>
          <Text style={[styles.accountHubEmail, { color: theme.textMuted }]} numberOfLines={1}>
            {user?.email || "sYnID user"}
          </Text>
        </View>
        <ChevronRight size={18} color={theme.textMuted} />
      </TouchableOpacity>

      {/* Five single-word menu rows */}
      <View style={[styles.menuCard, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        {menuRows.map((row, idx) => (
          <React.Fragment key={row.id}>
            {idx > 0 ? (
              <View style={[styles.menuDivider, { backgroundColor: theme.cardBorder }]} />
            ) : null}
            <TouchableOpacity
              testID={`settings-menu-${row.id}`}
              style={styles.menuRow}
              onPress={() => openSection(row.id)}
              accessibilityRole="button"
              accessibilityLabel={row.title}
            >
              <View style={[styles.menuIconWrap, { backgroundColor: theme.accentLight }]}>
                {row.icon}
              </View>
              <View style={styles.menuRowBody}>
                <Text style={[styles.menuRowTitle, { color: theme.textPrimary }]}>{row.title}</Text>
                <Text style={[styles.menuRowSummary, { color: theme.textMuted }]} numberOfLines={1}>
                  {row.summary}
                </Text>
              </View>
              {row.badge ? (
                <View
                  style={[
                    styles.menuBadge,
                    row.badgeWarn
                      ? {
                          backgroundColor: "rgba(217, 119, 6, 0.14)",
                          borderColor: "rgba(217, 119, 6, 0.4)",
                        }
                      : {
                          backgroundColor: theme.accentLight,
                          borderColor: theme.accent,
                        },
                  ]}
                >
                  <Text
                    style={[
                      styles.menuBadgeText,
                      { color: row.badgeWarn ? "#d97706" : theme.accent },
                    ]}
                  >
                    {row.badge}
                  </Text>
                </View>
              ) : null}
              <ChevronRight size={18} color={theme.textMuted} />
            </TouchableOpacity>
          </React.Fragment>
        ))}
      </View>
    </ScrollView>
  );
};

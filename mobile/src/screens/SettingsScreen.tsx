import React, { useState, useEffect, useEffectEvent, useRef, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  Switch,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Platform,
  Alert,
  ActivityIndicator,
  AppState,
  Linking,
  Image,
} from "react-native";
import * as Haptics from "expo-haptics";
import {
  Palette,
  Vibrate,
  Bell,
  Smartphone,
  LogOut,
  Check,
  Calendar as CalendarIcon,
  Sparkles,
  User,
  ExternalLink,
  Globe,
  Info,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  AlertTriangle,
  Archive,
} from "lucide-react-native";
import { confirmSignOutWithDraftWarning } from "../services/signOutConfirmation";
import {
  checkForUpdate,
  getUpdateState,
  reloadToApplyUpdate,
  subscribeUpdateState,
  useUpdatesBridge,
  formatShortId,
  type UpdateState,
} from "../services/updates";
import { useAuth } from "../context/AuthContext";
import { apiClient, DEV_TEST_AUTH_ENABLED } from "../api/client";
import { MAX_MOBILE_ACCOUNTS } from "../shared/mobile-session";
import {
  getPushPermissionStatus,
  hasStoredPushToken,
  isPushDisabledByUser,
  setPushDisabledByUser,
  openAppSystemSettings,
  registerPushTokenIfPermitted,
  requestAndRegisterPush,
  unregisterPushToken,
  type PushPermissionStatus,
} from "../services/notifications";
import { useTheme } from "../context/ThemeContext";
import { useTaskSortPreferences } from "../hooks/useTaskSortPreferences";
import { setAppTaskSortMode } from "../services/taskSortPreferences";
import { useQuickAddPreferences } from "../hooks/useQuickAddPreferences";
import { setSmartQuickAddEnabled } from "../services/quickAddPreferences";
import {
  setArchiveSuggestionsEnabledLocal,
  updateArchiveSuggestionsPreference,
  useArchivePreferences,
} from "../services/archivePreferences";
import {
  setSnoozeMinutesLocal,
  updateSnoozeMinutesPreference,
  useSnoozePreferences,
} from "../services/snoozePreferences";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "../context/ToastContext";
import { getCachedListName } from "../services/listNames";
import type { TodoItem } from "../shared";
import {
  describeTimeZone,
  findPhoneCarrier,
  formatReminderSnoozeLabel,
  getLocalTimeZone,
  NO_PHONE_CARRIER_LABEL,
  parseCustomSnoozeMinutesInput,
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
  suggestionMessage,
} from "../services/displayNameSuggestion";
import { CalendarPickerModal } from "../components/CalendarPickerModal";
import { PhoneCarrierPickerModal } from "../components/PhoneCarrierPickerModal";
import { ChangelogModal } from "../components/ChangelogModal";
import { WelcomeTutorialModal } from "../components/WelcomeTutorialModal";
import { MOBILE_APP_VERSION, MOBILE_VERSION } from "../constants/changelog";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  typography,
  spacing,
  MIN_TOUCH_TARGET,
  getTabScreenBottomPadding,
  type ThemeMode,
} from "../theme/theme";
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

const COMPLETED_BEHAVIOR_OPTIONS: { value: CompletedEventBehavior; label: string; description: string }[] = [
  {
    value: "mark_done",
    label: "Mark as done",
    description: "Keep the event, add ✅ to its title and the completion date to its description",
  },
  {
    value: "delete",
    label: "Delete event",
    description: "Remove the event from your calendar",
  },
];

interface SettingsScreenProps {
  onDirtyChange?: (isDirty: boolean) => void;
  onRegisterActions?: (actions: { save: () => Promise<boolean>; reset: () => void } | null) => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({ onDirtyChange, onRegisterActions }) => {
  const { logout, logoutAll, user, accounts, switchAccount, addAccount, addTestAccount } = useAuth();
  const { theme, themeMode, setThemeMode, hapticsEnabled, setHapticsEnabled } = useTheme();
  const { appDefault: taskSortMode } = useTaskSortPreferences();
  const smartQuickAddEnabled = useQuickAddPreferences();
  const { archiveSuggestionsEnabled } = useArchivePreferences();
  const { snoozeMinutes } = useSnoozePreferences();
  const [customSnoozeInput, setCustomSnoozeInput] = useState("");
  const [customSnoozeError, setCustomSnoozeError] = useState<string | null>(null);
  const [snoozeBusy, setSnoozeBusy] = useState(false);
  const { showError, showSuccess } = useToast();
  const insets = useSafeAreaInsets();

  const [emailEnabled, setEmailEnabled] = useState(false);
  const [smsEnabled, setSmsEnabled] = useState(false);
  const [showChangelog, setShowChangelog] = useState(false);
  /** Reopens the welcome tour on demand; does not touch What's New or soft-ask state. */
  const [showWelcomeTour, setShowWelcomeTour] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [phoneCarrier, setPhoneCarrier] = useState("");
  // Unknown saved values (none today) show as-is so saving never drops them.
  const carrierLabel = phoneCarrier
    ? findPhoneCarrier(phoneCarrier)?.label ?? phoneCarrier
    : NO_PHONE_CARRIER_LABEL;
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
  const queryClient = useQueryClient();
  const [targetCalendar, setTargetCalendar] = useState<AvailableCalendar | null>(null);
  const [completedBehavior, setCompletedBehaviorState] = useState<CompletedEventBehavior>(
    DEFAULT_COMPLETED_EVENT_BEHAVIOR
  );
  const [availableCalendars, setAvailableCalendars] = useState<AvailableCalendar[]>([]);
  const [showCalendarPicker, setShowCalendarPicker] = useState(false);
  const [showCarrierPicker, setShowCarrierPicker] = useState(false);
  const [homeTimeZone, setHomeTimeZoneState] = useState<string | null | undefined>(getKnownHomeTimeZone());
  const [homeTimeZoneBusy, setHomeTimeZoneBusy] = useState(false);
  const deviceTimeZone = getLocalTimeZone();

  useUpdatesBridge();
  const [updateState, setUpdateState] = useState<UpdateState>(getUpdateState());
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [reloadingUpdate, setReloadingUpdate] = useState(false);
  const [switchingUserId, setSwitchingUserId] = useState<string | null>(null);

  useEffect(() => {
    return subscribeUpdateState(setUpdateState);
  }, []);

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

  const handleCheckForUpdates = async () => {
    if (checkingUpdate || updateState.isChecking || updateState.isDownloading) return;
    triggerImpact();
    setCheckingUpdate(true);
    try {
      const result = await checkForUpdate({ manual: true });
      if (result.hasUpdate) {
        showSuccess(
          result.isRollBack
            ? "Rollback downloaded! Restart to apply."
            : "Update downloaded! Restart to apply."
        );
      } else if (result.isNativeUpdateRequired) {
        showError(
          result.nativeUpdateMessage ||
            "Native app update required: Over-The-Air updates are no longer supported on this build."
        );
      } else if (result.error) {
        showError(result.error);
      } else {
        showSuccess("sYnX is up to date.");
      }
    } catch (e: any) {
      showError(getErrorMessage(e, "Check failed"));
    } finally {
      setCheckingUpdate(false);
    }
  };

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
              { text: "Open Settings", onPress: () => openAppSystemSettings() },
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

  const handleSelectSnoozePreset = async (minutes: number) => {
    if (snoozeBusy) return;
    triggerImpact();
    setCustomSnoozeError(null);
    setCustomSnoozeInput("");
    setSnoozeBusy(true);
    try {
      await updateSnoozeMinutesPreference(minutes);
      showSuccess(`Default snooze set to ${formatReminderSnoozeLabel(minutes)}`);
    } catch (e: unknown) {
      showError(getErrorMessage(e, "Couldn't update snooze duration"));
    } finally {
      setSnoozeBusy(false);
    }
  };

  const handleApplyCustomSnooze = async () => {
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
        (REMINDER_SNOOZE_PRESET_MINUTES as readonly number[]).includes(saved)
          ? ""
          : String(saved)
      );
      showSuccess(`Default snooze set to ${formatReminderSnoozeLabel(saved)}`);
    } catch (e: unknown) {
      showError(getErrorMessage(e, "Couldn't update snooze duration"));
    } finally {
      setSnoozeBusy(false);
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
          ],
        );
      },
    });
  };

  const handleAddAccountPress = () => {
    triggerImpact();
    if (accounts.length >= MAX_MOBILE_ACCOUNTS) {
      showError(`You can sign in to up to ${MAX_MOBILE_ACCOUNTS} accounts at once.`);
      return;
    }
    addAccount().catch((e) => {
      showError(getErrorMessage(e, "Failed to add account."));
    });
  };

  const handleAddTestAccountPress = () => {
    triggerImpact();
    if (accounts.length >= MAX_MOBILE_ACCOUNTS) {
      showError(`You can sign in to up to ${MAX_MOBILE_ACCOUNTS} accounts at once.`);
      return;
    }
    addTestAccount().catch((e) => {
      showError(getErrorMessage(e, "Failed to add test account."));
    });
  };

  const themeOptions: { mode: ThemeMode; label: string; preview: string; previewBorder?: boolean }[] = [
    { mode: "system", label: "System", preview: "auto" },
    { mode: "dark", label: "Modern Glass Dark", preview: "#0F172A" },
    { mode: "light", label: "Light Pastel", preview: "#FAF7F2", previewBorder: true },
  ];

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

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: theme.bg }]}
      contentContainerStyle={{ paddingBottom: getTabScreenBottomPadding(insets.bottom) }}
      keyboardShouldPersistTaps="handled"
    >
      {/* Account */}
      <View style={styles.sectionHeader}>
        <User size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Account</Text>
      </View>
      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <Text style={[styles.subLabel, { color: theme.textMuted }]}>SIGNED IN WITH SYNID</Text>
        <View style={styles.accountRow}>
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
            <Text style={[styles.accountEmail, { color: theme.textPrimary }]} maxFontSizeMultiplier={1.35}>
              {user?.email || "sYnID user"}
            </Text>
            {user?.userId ? (
              <Text style={[styles.accountId, { color: theme.textMuted }]} numberOfLines={1}>
                ID: {user.userId}
              </Text>
            ) : null}
          </View>
        </View>

        <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>DISPLAY NAME</Text>
        {suggestedName && !displayName.trim() ? (
          <View
            style={[styles.suggestionCard, { backgroundColor: theme.accentLight, borderColor: theme.accent }]}
            accessibilityRole="summary"
          >
            <Text style={[styles.suggestionText, { color: theme.textPrimary }]}>
              {suggestionMessage(suggestedName)}
            </Text>
            <View style={styles.suggestionActions}>
              <TouchableOpacity
                style={[styles.suggestionBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                onPress={() => handleSuggestion(true)}
                disabled={suggestionBusy}
                accessibilityRole="button"
              >
                <Text style={[styles.suggestionBtnText, { color: "#fff" }]}>Use this name</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.suggestionBtn, { borderColor: theme.inputBorder }]}
                onPress={() => handleSuggestion(false)}
                disabled={suggestionBusy}
                accessibilityRole="button"
              >
                <Text style={[styles.suggestionBtnText, { color: theme.textMuted }]}>No thanks</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: theme.inputBg,
              borderColor: theme.inputBorder,
              color: theme.textPrimary,
            },
          ]}
          value={displayName}
          onChangeText={(t) => setDisplayName(t.slice(0, 64))}
          placeholder="sYnX user"
          placeholderTextColor={theme.inputPlaceholder}
          maxLength={64}
          autoCapitalize="words"
          autoCorrect={false}
          accessibilityLabel="Display name"
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          Shown on lists you share. Your email is never shared with others.
        </Text>

        {/* Signed-in Accounts Switcher (#270) */}
        <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>
          ACCOUNTS ({Math.max(accounts.length, user ? 1 : 0)}/{MAX_MOBILE_ACCOUNTS})
        </Text>
        <View style={{ gap: 8, marginTop: 6 }}>
          {(accounts.length > 0
            ? accounts
            : user
              ? [
                  {
                    userId: user.userId,
                    email: user.email,
                    displayName: displayName.trim() || null,
                    accessToken: "",
                    refreshToken: null,
                    updatedAt: 0,
                  },
                ]
              : []
          ).map((acc) => {
            const isActive = acc.userId === user?.userId;
            const isSwitching = switchingUserId === acc.userId;
            return (
              <TouchableOpacity
                key={acc.userId}
                testID={
                  isActive
                    ? "settings-active-account-row"
                    : `settings-switch-account-${acc.userId}`
                }
                disabled={isActive || switchingUserId !== null}
                onPress={async () => {
                  if (switchingUserId !== null) return;
                  triggerImpact();
                  setSwitchingUserId(acc.userId);
                  try {
                    const result = await switchAccount(acc.userId);
                    if (!result.ok) {
                      showError(result.message);
                    }
                  } catch (e) {
                    showError(getErrorMessage(e, "Failed to switch accounts."));
                  } finally {
                    setSwitchingUserId(null);
                  }
                }}
                style={[
                  styles.switcherRow,
                  {
                    backgroundColor: isActive ? theme.accentLight : theme.inputBg,
                    borderColor: isActive ? theme.accent : theme.inputBorder,
                  },
                ]}
                accessibilityRole={isActive ? "text" : "button"}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.switcherTitle, { color: theme.textPrimary }]} numberOfLines={1}>
                    {acc.displayName?.trim() || acc.email}
                  </Text>
                  <Text style={[styles.switcherEmail, { color: theme.textMuted }]} numberOfLines={1}>
                    {acc.email}
                  </Text>
                </View>
                {isActive ? (
                  <View style={[styles.activeBadge, { backgroundColor: theme.accent }]}>
                    <Text style={styles.activeBadgeText}>Active</Text>
                  </View>
                ) : isSwitching ? (
                  <ActivityIndicator size="small" color={theme.accent} />
                ) : (
                  <Text style={[styles.switchLabel, { color: theme.accent }]}>Switch</Text>
                )}
              </TouchableOpacity>
            );
          })}

          <TouchableOpacity
            testID="settings-add-account-btn"
            style={[
              styles.linkBtn,
              {
                borderColor: theme.inputBorder,
                backgroundColor: theme.inputBg,
                opacity: accounts.length >= MAX_MOBILE_ACCOUNTS ? 0.5 : 1,
              },
            ]}
            disabled={accounts.length >= MAX_MOBILE_ACCOUNTS}
            onPress={handleAddAccountPress}
            accessibilityRole="button"
            accessibilityLabel="Add Account"
          >
            <Text style={[styles.linkBtnText, { color: theme.accent }]}>
              {accounts.length >= MAX_MOBILE_ACCOUNTS
                ? `Maximum ${MAX_MOBILE_ACCOUNTS} Accounts Reached`
                : "+ Add Account"}
            </Text>
          </TouchableOpacity>

          {DEV_TEST_AUTH_ENABLED ? (
            <TouchableOpacity
              testID="settings-add-test-account-btn"
              style={[
                styles.linkBtn,
                {
                  borderColor: theme.inputBorder,
                  backgroundColor: theme.inputBg,
                  opacity: accounts.length >= MAX_MOBILE_ACCOUNTS ? 0.5 : 1,
                },
              ]}
              disabled={accounts.length >= MAX_MOBILE_ACCOUNTS}
              onPress={handleAddTestAccountPress}
              accessibilityRole="button"
              accessibilityLabel="Add Test Account"
            >
              <Text style={[styles.linkBtnText, { color: theme.accent }]}>
                Add Test Account
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>HOME TIME ZONE</Text>
        <Text style={[styles.label, { color: theme.textPrimary }]} accessibilityLabel="Home time zone">
          {homeTimeZone ? `${describeTimeZone(homeTimeZone)} (${homeTimeZone})` : "Not set yet"}
        </Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          Repeating tasks stay at the same local time in this zone, even when the clocks change.
        </Text>
        {deviceTimeZone && homeTimeZone !== undefined && deviceTimeZone !== homeTimeZone ? (
          <TouchableOpacity
            style={[styles.linkBtn, { borderColor: theme.inputBorder, backgroundColor: theme.inputBg, marginTop: 8 }]}
            onPress={handleUseDeviceTimeZone}
            disabled={homeTimeZoneBusy}
            accessibilityRole="button"
            accessibilityLabel={`Use this phone's time zone, ${deviceTimeZone}`}
          >
            {homeTimeZoneBusy ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <Globe size={14} color={theme.accent} />
            )}
            <Text style={[styles.linkBtnText, { color: theme.accent }]}>
              Use this phone&apos;s zone ({deviceTimeZone})
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Appearance */}
      <View style={styles.sectionHeader}>
        <Palette size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Appearance & Haptics</Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <Text style={[styles.subLabel, { color: theme.textMuted }]}>THEME PREFERENCE</Text>
        <View style={styles.themeRow}>
          {themeOptions.map((opt) => {
            const selected = themeMode === opt.mode;
            return (
              <TouchableOpacity
                key={opt.mode}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`Theme ${opt.label}`}
                style={[
                  styles.themeOption,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  selected && { backgroundColor: theme.accentLight, borderColor: theme.accent, borderWidth: 2 },
                ]}
                onPress={() => {
                  triggerImpact();
                  setThemeMode(opt.mode);
                }}
              >
                {opt.preview === "auto" ? (
                  <View style={styles.systemPreview}>
                    <View style={[styles.systemHalf, { backgroundColor: "#0F172A" }]} />
                    <View style={[styles.systemHalf, { backgroundColor: "#FAF7F2" }]} />
                  </View>
                ) : (
                  <View
                    style={[
                      styles.colorPreviewCircle,
                      {
                        backgroundColor: opt.preview,
                        borderColor: opt.previewBorder ? "#CBD5E1" : "transparent",
                        borderWidth: opt.previewBorder ? 1 : 0,
                      },
                    ]}
                  />
                )}
                <Text style={[styles.themeOptionText, { color: theme.textPrimary }]}>{opt.label}</Text>
                {selected && <Check size={14} color={theme.accent} />}
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.switchRow}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            <Vibrate size={18} color={theme.textSecondary} />
            <Text style={[styles.label, { color: theme.textPrimary }]}>Tactile Haptic Feedback</Text>
          </View>
          <Switch
            value={hapticsEnabled}
            onValueChange={(val) => {
              triggerImpact();
              setHapticsEnabled(val);
            }}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={hapticsEnabled ? theme.accent : theme.textMuted}
            accessibilityLabel="Tactile haptic feedback"
          />
        </View>

        <View style={styles.switchRow}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            <Sparkles size={18} color={theme.textSecondary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: theme.textPrimary }]}>Smart Quick Add</Text>
              <Text style={[styles.hint, { color: theme.textMuted }]}>
                Detect dates, times, repeats, priority, and duration as you type
              </Text>
            </View>
          </View>
          <Switch
            value={smartQuickAddEnabled}
            onValueChange={(val) => {
              triggerImpact();
              void setSmartQuickAddEnabled(val);
            }}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={smartQuickAddEnabled ? theme.accent : theme.textMuted}
            accessibilityLabel="Smart quick add"
            testID="settings-smart-quick-add-switch"
          />
        </View>

        <View style={styles.switchRow}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            <Archive size={18} color={theme.textSecondary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: theme.textPrimary }]}>
                Suggest archiving completed lists
              </Text>
              <Text style={[styles.hint, { color: theme.textMuted }]}>
                Prompt to archive when you finish the last task in a list
              </Text>
            </View>
          </View>
          <Switch
            value={archiveSuggestionsEnabled}
            onValueChange={(val) => {
              triggerImpact();
              void updateArchiveSuggestionsPreference(val).catch((e) => {
                showError(getErrorMessage(e, "Couldn't update archive suggestions setting"));
              });
            }}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={archiveSuggestionsEnabled ? theme.accent : theme.textMuted}
            accessibilityLabel="Suggest archiving completed lists"
            testID="settings-archive-suggestions-switch"
          />
        </View>

        <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>TASK ORDER</Text>
        <View style={styles.themeRow} accessibilityRole="radiogroup" accessibilityLabel="Task order">
          {TASK_SORT_OPTIONS.map((opt) => {
            const selected = taskSortMode === opt.value;
            return (
              <TouchableOpacity
                key={opt.value}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`Task order: ${opt.label}`}
                accessibilityHint={opt.description}
                style={[
                  styles.themeOption,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  selected && { backgroundColor: theme.accentLight, borderColor: theme.accent, borderWidth: 2 },
                ]}
                onPress={() => {
                  triggerImpact();
                  void setAppTaskSortMode(opt.value);
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.themeOptionText, { color: theme.textPrimary }]}>{opt.label}</Text>
                  <Text style={[styles.hint, { color: theme.textMuted }]}>{opt.description}</Text>
                </View>
                {selected && <Check size={14} color={theme.accent} />}
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={[styles.hint, { color: theme.textMuted, marginTop: -8 }]}>
          Applies to all your lists on this phone. To change one list, edit it on the Lists tab.
        </Text>
      </View>

      {/* Device Calendar */}
      <View style={styles.sectionHeader}>
        <CalendarIcon size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Device Calendar Integration</Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <View style={styles.switchRow}>
          <Text style={[styles.label, { color: theme.textPrimary, flex: 1 }]}>
            Sync Tasks to Device Calendar
          </Text>
          <Switch
            value={calendarSync}
            onValueChange={handleToggleCalendarSync}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={calendarSync ? theme.accent : theme.textMuted}
            accessibilityLabel="Sync tasks to device calendar"
          />
        </View>
        {calendarWarningVisible && (
          <View style={[styles.calendarWarningCard, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}>
            <View style={styles.guidanceHeader}>
              <Info size={16} color={theme.accent} />
              <Text style={[styles.guidanceTitle, { color: theme.textPrimary }]}>
                Calendar access is off in system settings
              </Text>
            </View>
            <Text style={[styles.hint, { color: theme.textMuted, marginBottom: 12 }]}>
              Tasks cannot sync to your calendar while permission is off.
            </Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <TouchableOpacity
                style={[styles.linkBtn, { flex: 1, borderColor: theme.inputBorder, backgroundColor: theme.cardBg }]}
                onPress={() => Linking.openSettings()}
                accessibilityRole="button"
                accessibilityLabel="Open system settings"
              >
                <ExternalLink size={14} color={theme.accent} />
                <Text style={[styles.linkBtnText, { color: theme.accent }]}>Open settings</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.linkBtn, { flex: 1, borderColor: theme.inputBorder, backgroundColor: theme.cardBg }]}
                onPress={() => handleToggleCalendarSync(false)}
                accessibilityRole="button"
                accessibilityLabel="Turn sync off"
              >
                <Text style={[styles.linkBtnText, { color: theme.textMuted }]}>Turn sync off</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
        {calendarSync ? (
          <>
            <TouchableOpacity
              style={[
                styles.calendarTargetRow,
                { borderTopColor: theme.cardBorder, backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={handleOpenCalendarPicker}
              accessibilityRole="button"
              accessibilityLabel="Change target calendar"
            >
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={[styles.subLabel, { color: theme.textMuted }]}>TARGET CALENDAR</Text>
                <Text style={[styles.calendarTargetName, { color: theme.textPrimary }]} numberOfLines={1}>
                  {targetCalendar?.title || "sYnX Tasks"}
                  {targetCalendar?.sourceName ? ` (${targetCalendar.sourceName})` : ""}
                </Text>
              </View>
              <View
                style={[
                  styles.changeBadge,
                  { backgroundColor: theme.accentLight, borderColor: theme.accent },
                ]}
              >
                <Text style={[styles.changeBadgeText, { color: theme.accent }]}>Change</Text>
                <ChevronRight size={14} color={theme.accent} />
              </View>
            </TouchableOpacity>

            <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>WHEN A TASK IS DONE</Text>
            <View style={styles.themeRow} accessibilityRole="radiogroup" accessibilityLabel="When a task is done">
              {COMPLETED_BEHAVIOR_OPTIONS.map((opt) => {
                const selected = completedBehavior === opt.value;
                return (
                  <TouchableOpacity
                    key={opt.value}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`When a task is done: ${opt.label}`}
                    accessibilityHint={opt.description}
                    style={[
                      styles.themeOption,
                      { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                      selected && { backgroundColor: theme.accentLight, borderColor: theme.accent, borderWidth: 2 },
                    ]}
                    onPress={() => handleSelectCompletedBehavior(opt.value)}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.themeOptionText, { color: theme.textPrimary }]}>{opt.label}</Text>
                      <Text style={[styles.hint, { color: theme.textMuted }]}>{opt.description}</Text>
                    </View>
                    {selected && <Check size={14} color={theme.accent} />}
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Guidance banner for Android when syncing to a dedicated local calendar */}
            {Platform.OS === "android" && (targetCalendar?.isDedicated || targetCalendar?.isLocal) ? (
              <View
                style={[
                  styles.calendarGuidanceCard,
                  {
                    backgroundColor: "rgba(245, 158, 11, 0.08)",
                    borderColor: "rgba(245, 158, 11, 0.3)",
                  },
                ]}
              >
                <View style={styles.guidanceHeader}>
                  <Info size={16} color="#D97706" />
                  <Text style={[styles.guidanceTitle, { color: "#D97706" }]}>
                    Google Calendar Setup Required
                  </Text>
                </View>
                <Text style={[styles.guidanceText, { color: theme.textPrimary }]}>
                  Google Calendar hides local calendars by default. To display sYnX tasks:
                </Text>
                <View style={styles.guidanceSteps}>
                  <Text style={[styles.guidanceStep, { color: theme.textMuted }]}>
                    1. Open the Google Calendar app
                  </Text>
                  <Text style={[styles.guidanceStep, { color: theme.textMuted }]}>
                    2. Tap <Text style={{ fontWeight: "700", color: theme.textPrimary }}>☰ Menu → Settings → Manage accounts</Text>
                  </Text>
                  <Text style={[styles.guidanceStep, { color: theme.textMuted }]}>
                    3. Under <Text style={{ fontWeight: "700", color: theme.textPrimary }}>Non-Google accounts</Text>, toggle on{" "}
                    <Text style={{ fontWeight: "700", color: theme.textPrimary }}>sYnX</Text>
                  </Text>
                </View>
                <TouchableOpacity
                  style={[styles.openCalendarBtn, { backgroundColor: theme.accent }]}
                  onPress={() => openCalendarApp()}
                  accessibilityRole="button"
                  accessibilityLabel="Open Calendar App"
                >
                  <ExternalLink size={14} color="#FFFFFF" />
                  <Text style={styles.openCalendarBtnText}>Open Calendar App</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <Text style={[styles.hint, { color: theme.textMuted, marginTop: 8 }]}>
                {targetCalendar?.title
                  ? `Tasks with reminders automatically sync to "${targetCalendar.title}".`
                  : "Tasks with reminders will automatically sync to your selected calendar."}
              </Text>
            )}
          </>
        ) : (
          <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 4 }]}>
            Permission status: {calendarPermission}
          </Text>
        )}
      </View>

      {/* Push notifications */}
      <View style={styles.sectionHeader}>
        <Smartphone size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Device Notifications</Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <View style={styles.switchRow}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={[styles.label, { color: theme.textPrimary }]}>Push notifications</Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}>Status: {pushStatusLabel}</Text>
          </View>
          {pushBusy ? (
            <ActivityIndicator color={theme.accent} />
          ) : (
            <Switch
              value={pushEnabled}
              onValueChange={handlePushToggle}
              trackColor={{ false: theme.inputBg, true: theme.accentLight }}
              thumbColor={pushEnabled ? theme.accent : theme.textMuted}
              accessibilityLabel="Push notifications"
            />
          )}
        </View>

        {(pushStatus === "blocked" || pushStatus === "denied") && (
          <View style={{ marginTop: 8 }}>
            <Text style={[styles.hint, { color: theme.textMuted, marginBottom: 8 }]}>
              {pushStatus === "blocked"
                ? "Notifications are blocked for sYnX. Enable them in system settings to receive reminders."
                : "Notifications are off. You can enable them here or in system settings."}
            </Text>
            <TouchableOpacity
              style={[styles.linkBtn, { borderColor: theme.inputBorder, backgroundColor: theme.inputBg }]}
              onPress={() => openAppSystemSettings()}
              accessibilityRole="button"
              accessibilityLabel="Open system settings"
            >
              <ExternalLink size={14} color={theme.accent} />
              <Text style={[styles.linkBtnText, { color: theme.accent }]}>Open system settings</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={[styles.aboutDivider, { backgroundColor: theme.cardBorder }]} />

        <View style={styles.snoozeHeaderRow}>
          <Text style={[styles.subLabel, { color: theme.textMuted }]}>DEFAULT SNOOZE DURATION</Text>
          {snoozeBusy ? <ActivityIndicator size="small" color={theme.accent} /> : null}
        </View>
        <Text style={[styles.hint, { color: theme.textMuted, marginBottom: 10 }]}>
          Delay reminder notifications by {formatReminderSnoozeLabel(snoozeMinutes)} when you tap Snooze.
        </Text>

        <View
          style={styles.snoozePresetRow}
          accessibilityRole="radiogroup"
          accessibilityLabel="Default snooze duration"
        >
          {REMINDER_SNOOZE_PRESET_MINUTES.map((mins) => {
            const selected = snoozeMinutes === mins;
            return (
              <TouchableOpacity
                key={mins}
                disabled={snoozeBusy}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`Snooze for ${mins} minutes`}
                testID={`settings-snooze-preset-${mins}`}
                style={[
                  styles.snoozePresetChip,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  selected && {
                    backgroundColor: theme.accentLight,
                    borderColor: theme.accent,
                    borderWidth: 2,
                  },
                ]}
                onPress={() => {
                  void handleSelectSnoozePreset(mins);
                }}
              >
                <Text
                  style={[
                    styles.snoozePresetText,
                    { color: selected ? theme.accent : theme.textPrimary },
                  ]}
                >
                  {formatReminderSnoozeLabel(mins)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 12 }]}>
          Custom (1–1,440 min)
        </Text>
        <View style={styles.snoozeCustomRow}>
          <TextInput
            style={[
              styles.input,
              styles.snoozeCustomInput,
              {
                color: theme.textPrimary,
                backgroundColor: theme.inputBg,
                borderColor: customSnoozeError ? theme.danger : theme.inputBorder,
              },
            ]}
            placeholder="Minutes (1–1440)"
            placeholderTextColor={theme.inputPlaceholder}
            keyboardType="number-pad"
            maxLength={4}
            value={customSnoozeInput}
            onChangeText={(val) => {
              setCustomSnoozeInput(val);
              if (customSnoozeError) setCustomSnoozeError(null);
            }}
            onSubmitEditing={() => {
              void handleApplyCustomSnooze();
            }}
            returnKeyType="done"
            accessibilityLabel="Custom snooze minutes"
            testID="settings-snooze-custom-input"
          />
          <TouchableOpacity
            disabled={snoozeBusy}
            style={[
              styles.snoozeApplyBtn,
              {
                backgroundColor: theme.accent,
                opacity: snoozeBusy ? 0.7 : 1,
              },
            ]}
            onPress={() => {
              void handleApplyCustomSnooze();
            }}
            accessibilityRole="button"
            accessibilityLabel="Apply custom snooze duration"
            testID="settings-snooze-custom-apply"
          >
            <Text style={styles.snoozeApplyBtnText}>Apply</Text>
          </TouchableOpacity>
        </View>
        {customSnoozeError ? (
          <Text
            style={[styles.snoozeErrorText, { color: theme.danger }]}
            testID="settings-snooze-error"
          >
            {customSnoozeError}
          </Text>
        ) : null}
      </View>

      {/* Reminder channels */}
      <View style={styles.sectionHeader}>
        <Bell size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Reminder Channels</Text>
        {savingRemote ? (
          <ActivityIndicator size="small" color={theme.accent} style={{ marginLeft: 8 }} />
        ) : null}
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <View style={styles.switchRow}>
          <Text style={[styles.label, { color: theme.textPrimary }]}>Email notifications</Text>
          <Switch
            value={emailEnabled}
            onValueChange={(val) => {
              triggerImpact();
              setEmailEnabled(val);
            }}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={emailEnabled ? theme.accent : theme.textMuted}
            accessibilityLabel="Email notifications"
          />
        </View>

        <View style={styles.switchRow}>
          <Text style={[styles.label, { color: theme.textPrimary }]}>SMS notifications</Text>
          <Switch
            value={smsEnabled}
            onValueChange={(val) => {
              triggerImpact();
              setSmsEnabled(val);
            }}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={smsEnabled ? theme.accent : theme.textMuted}
            accessibilityLabel="SMS notifications"
          />
        </View>

        {smsEnabled && (
          <>
            <Text style={[styles.subLabel, { color: theme.textMuted }]}>Phone Number</Text>
            <TextInput
              style={[
                styles.input,
                { color: theme.textPrimary, backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              placeholder="e.g. +12345678901"
              placeholderTextColor={theme.inputPlaceholder}
              value={phoneNumber}
              onChangeText={setPhoneNumber}
              keyboardType="phone-pad"
              textContentType="telephoneNumber"
              autoComplete="tel"
              accessibilityLabel="Phone number"
            />

            <Text style={[styles.subLabel, { color: theme.textMuted }]}>Phone Carrier</Text>
            <TouchableOpacity
              style={[
                styles.calendarTargetRow,
                styles.carrierField,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={() => {
                triggerImpact();
                setShowCarrierPicker(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Phone carrier: ${carrierLabel}. Change`}
            >
              <Text
                style={[styles.calendarTargetName, { color: theme.textPrimary, flex: 1, marginTop: 0 }]}
                numberOfLines={1}
              >
                {carrierLabel}
              </Text>
              <View
                style={[
                  styles.changeBadge,
                  { backgroundColor: theme.accentLight, borderColor: theme.accent },
                ]}
              >
                <Text style={[styles.changeBadgeText, { color: theme.accent }]}>Change</Text>
                <ChevronRight size={14} color={theme.accent} />
              </View>
            </TouchableOpacity>
          </>
        )}

        <Text style={[styles.subLabel, { color: theme.textMuted }]}>Discord Webhook URL</Text>
        <TextInput
          style={[
            styles.input,
            { color: theme.textPrimary, backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
          ]}
          placeholder="https://discord.com/api/webhooks/..."
          placeholderTextColor={theme.inputPlaceholder}
          value={discordWebhookUrl}
          onChangeText={setDiscordWebhookUrl}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Discord webhook URL"
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>Changes save automatically.</Text>
      </View>

      {/* About */}
      <View style={styles.sectionHeader}>
        <Sparkles size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>About & Release Notes</Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <TouchableOpacity
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingVertical: 4,
            minHeight: MIN_TOUCH_TARGET,
          }}
          onPress={() => {
            triggerImpact();
            setShowChangelog(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="View what's new"
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View
              style={{
                backgroundColor: theme.badgeSuccessBg,
                borderWidth: 1,
                borderColor: theme.badgeSuccessBorder,
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 6,
              }}
            >
              <Text style={{ color: theme.badgeSuccessFg, fontSize: typography.xs, fontWeight: "800" }}>
                {MOBILE_VERSION}
              </Text>
            </View>
            <Text style={[styles.label, { color: theme.textPrimary, fontWeight: "700" }]}>
              What&apos;s new? / Version Log
            </Text>
          </View>
          <Text style={{ color: theme.accent, fontSize: typography.sm, fontWeight: "700" }}>View</Text>
        </TouchableOpacity>

        <View style={[styles.aboutDivider, { backgroundColor: theme.cardBorder }]} />

        <TouchableOpacity
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingVertical: 4,
            minHeight: MIN_TOUCH_TARGET,
          }}
          onPress={() => {
            triggerImpact();
            setShowWelcomeTour(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="Open welcome tour"
        >
          <Text style={[styles.label, { color: theme.textPrimary, fontWeight: "700" }]}>
            Welcome tour
          </Text>
          <Text style={{ color: theme.accent, fontSize: typography.sm, fontWeight: "700" }}>View</Text>
        </TouchableOpacity>

        <View style={[styles.aboutDivider, { backgroundColor: theme.cardBorder }]} />

        {updateState.isEmergencyLaunch && (
          <View
            style={[
              styles.emergencyBanner,
              {
                backgroundColor: "rgba(239, 68, 68, 0.12)",
                borderColor: "rgba(239, 68, 68, 0.35)",
              },
            ]}
          >
            <AlertTriangle size={16} color={theme.danger} />
            <Text style={[styles.emergencyBannerText, { color: theme.danger }]}>
              Safe Mode: Embedded build loaded after launch crash
            </Text>
          </View>
        )}

        {updateState.nativeUpdate.isUpdateRequired && (
          <View
            style={[
              styles.emergencyBanner,
              {
                backgroundColor: "rgba(217, 119, 6, 0.12)",
                borderColor: "rgba(217, 119, 6, 0.35)",
              },
            ]}
          >
            <AlertTriangle size={16} color="#d97706" />
            <Text style={[styles.emergencyBannerText, { color: "#d97706" }]}>
              {updateState.nativeUpdate.message ||
                "Native update required: Over-The-Air updates are no longer supported on this build."}
            </Text>
          </View>
        )}

        <View style={[styles.diagContainer, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}>
          <View style={styles.diagRow}>
            <Text style={[styles.diagLabel, { color: theme.textMuted }]}>Native Binary</Text>
            <Text
              style={[
                styles.diagValue,
                {
                  color: updateState.nativeUpdate.isUpdateRequired
                    ? "#d97706"
                    : theme.textPrimary,
                },
              ]}
            >
              {updateState.nativeAppVersion || MOBILE_APP_VERSION}
              {updateState.nativeBuildVersion ? ` (${updateState.nativeBuildVersion})` : ""}
              {updateState.nativeUpdate.isUpdateRequired ? " (Outdated)" : ""}
            </Text>
          </View>
          <View style={styles.diagRow}>
            <Text style={[styles.diagLabel, { color: theme.textMuted }]}>Release Channel</Text>
            <Text style={[styles.diagValue, { color: theme.textPrimary }]}>
              {updateState.channel ?? "embedded"}
            </Text>
          </View>
          <View style={styles.diagRow}>
            <Text style={[styles.diagLabel, { color: theme.textMuted }]}>Runtime Fingerprint</Text>
            <Text
              style={[
                styles.diagValue,
                {
                  color:
                    updateState.nativeUpdate.reason === "runtime_mismatch"
                      ? "#d97706"
                      : theme.textPrimary,
                },
              ]}
            >
              {formatShortId(updateState.runtimeVersion, "embedded")}
              {updateState.nativeUpdate.reason === "runtime_mismatch"
                ? " (OTA unsupported)"
                : ""}
            </Text>
          </View>
          <View style={styles.diagRow}>
            <Text style={[styles.diagLabel, { color: theme.textMuted }]}>Active Update</Text>
            <Text style={[styles.diagValue, { color: theme.textPrimary }]}>
              {updateState.isEmbeddedLaunch
                ? "Embedded Bundle"
                : `OTA: ${formatShortId(updateState.updateId, "Unknown")}`}
            </Text>
          </View>
        </View>

        {updateState.nativeUpdate.isUpdateRequired && (
          <TouchableOpacity
            style={[
              styles.updateActionBtn,
              {
                backgroundColor: "#d97706",
                marginBottom: spacing.sm,
              },
            ]}
            onPress={() => {
              triggerImpact();
              const url =
                updateState.nativeUpdate.downloadUrl ||
                "https://synx.christran.io/download/android";
              Linking.openURL(url).catch((err) => {
                console.warn("[updates] Could not open download URL:", err);
              });
            }}
            accessibilityRole="button"
            accessibilityLabel="Install native update"
          >
            <ExternalLink size={16} color="#FFFFFF" />
            <Text style={[styles.updateActionBtnText, { color: "#FFFFFF" }]}>
              Install Native Update
            </Text>
          </TouchableOpacity>
        )}

        {updateState.isUpdatePending ? (
          <TouchableOpacity
            style={[
              styles.updateActionBtn,
              {
                backgroundColor: updateState.isRollBackToEmbedded
                  ? "#d97706"
                  : theme.accent,
              },
            ]}
            onPress={handleApplyUpdate}
            disabled={reloadingUpdate}
            accessibilityRole="button"
            accessibilityLabel={
              updateState.isRollBackToEmbedded
                ? "Rollback ready. Restart sYnX to apply."
                : "Update ready. Restart sYnX to apply."
            }
          >
            {reloadingUpdate ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <RotateCcw size={16} color="#FFFFFF" />
            )}
            <Text style={[styles.updateActionBtnText, { color: "#FFFFFF" }]}>
              {updateState.isRollBackToEmbedded
                ? "Restart to Apply Rollback"
                : "Restart to Apply Update"}
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[
              styles.updateActionBtn,
              {
                backgroundColor: theme.inputBg,
                borderColor: theme.inputBorder,
                borderWidth: 1,
              },
            ]}
            onPress={handleCheckForUpdates}
            disabled={checkingUpdate || updateState.isChecking || updateState.isDownloading}
            accessibilityRole="button"
            accessibilityLabel="Check for updates"
          >
            {checkingUpdate || updateState.isChecking || updateState.isDownloading ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <RefreshCw size={15} color={theme.accent} />
            )}
            <Text style={[styles.updateActionBtnText, { color: theme.accent }]}>
              {updateState.isDownloading
                ? "Downloading update..."
                : checkingUpdate || updateState.isChecking
                ? "Checking for updates..."
                : "Check for Updates"}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <PhoneCarrierPickerModal
        visible={showCarrierPicker}
        onClose={() => setShowCarrierPicker(false)}
        selectedCarrier={phoneCarrier}
        onSelectCarrier={(carrierId) => {
          setPhoneCarrier(carrierId);
          setShowCarrierPicker(false);
        }}
      />

      <CalendarPickerModal
        visible={showCalendarPicker}
        onClose={() => setShowCalendarPicker(false)}
        calendars={availableCalendars}
        selectedCalendarId={targetCalendar?.id}
        onSelectCalendar={handleSelectCalendar}
        onCreateDedicatedCalendar={handleCreateDedicatedCalendar}
      />

      <ChangelogModal visible={showChangelog} onClose={() => setShowChangelog(false)} />
      <WelcomeTutorialModal visible={showWelcomeTour} onComplete={() => setShowWelcomeTour(false)} />

      <TouchableOpacity
        style={[styles.logoutBtn, { backgroundColor: theme.danger }]}
        onPress={confirmLogout}
        accessibilityRole="button"
        accessibilityLabel="Log out of sYnID"
      >
        <LogOut size={18} color="#FFFFFF" />
        <Text style={styles.logoutText}>Log Out of sYnID</Text>
      </TouchableOpacity>

      {accounts.length >= 2 ? (
        <TouchableOpacity
          testID="settings-sign-out-all-btn"
          style={[
            styles.logoutAllBtn,
            { borderColor: theme.danger, backgroundColor: "transparent" },
          ]}
          onPress={confirmLogoutAll}
          accessibilityRole="button"
          accessibilityLabel="Sign out of all accounts"
        >
          <Text style={[styles.logoutAllText, { color: theme.danger }]}>
            Sign Out of All Accounts ({accounts.length})
          </Text>
        </TouchableOpacity>
      ) : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginVertical: 10,
  },
  sectionTitle: {
    fontSize: typography.md,
    fontWeight: "700",
  },
  card: {
    padding: spacing.md,
    borderRadius: 20,
    borderWidth: 1,
    marginBottom: 14,
    elevation: 3,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
  },
  subLabel: {
    fontSize: typography.xs,
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  suggestionCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
  },
  suggestionText: {
    fontSize: typography.sm,
    lineHeight: 20,
  },
  suggestionActions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
  },
  suggestionBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: "center",
  },
  suggestionBtnText: {
    fontSize: typography.sm,
    fontWeight: "600",
  },
  accountRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  accountText: {
    flex: 1,
    minWidth: 0,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  avatarImage: {
    width: 48,
    height: 48,
  },
  avatarInitials: {
    fontSize: typography.md,
    fontWeight: "700",
  },
  accountEmail: {
    fontSize: typography.lg,
    fontWeight: "700",
  },
  accountId: {
    fontSize: typography.xs,
    marginTop: 4,
  },
  themeRow: {
    gap: 8,
    marginBottom: 16,
  },
  themeOption: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
    minHeight: MIN_TOUCH_TARGET,
  },
  colorPreviewCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  systemPreview: {
    width: 20,
    height: 20,
    borderRadius: 10,
    overflow: "hidden",
    flexDirection: "row",
  },
  systemHalf: {
    flex: 1,
    height: "100%",
  },
  themeOptionText: {
    flex: 1,
    fontSize: typography.sm,
    fontWeight: "600",
  },
  switchRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    minHeight: MIN_TOUCH_TARGET,
  },
  label: {
    fontSize: typography.sm,
    fontWeight: "500",
  },
  hint: {
    fontSize: typography.xs,
    marginTop: 2,
  },
  input: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    fontSize: typography.sm,
    marginBottom: 8,
    minHeight: MIN_TOUCH_TARGET,
  },
  carrierField: {
    marginTop: 0,
    marginBottom: 12,
  },
  linkBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  linkBtnText: {
    fontWeight: "700",
    fontSize: typography.sm,
  },
  logoutBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    padding: 14,
    borderRadius: 16,
    marginTop: 12,
    marginBottom: 20,
    gap: 8,
    minHeight: MIN_TOUCH_TARGET + 4,
  },
  logoutText: {
    color: "#FFFFFF",
    fontSize: typography.md,
    fontWeight: "700",
  },
  logoutAllBtn: {
    marginTop: 4,
    marginBottom: 20,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  logoutAllText: {
    fontSize: typography.sm,
    fontWeight: "700",
  },
  switcherRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    gap: 10,
  },
  switcherTitle: {
    fontSize: typography.sm,
    fontWeight: "700",
  },
  switcherEmail: {
    fontSize: typography.xs,
    marginTop: 1,
  },
  activeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  activeBadgeText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "700",
  },
  switchLabel: {
    fontSize: typography.xs,
    fontWeight: "700",
  },
  calendarTargetRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 12,
    minHeight: MIN_TOUCH_TARGET,
  },
  calendarTargetName: {
    fontSize: typography.sm,
    fontWeight: "600",
    marginTop: 2,
  },
  changeBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  changeBadgeText: {
    fontSize: typography.xs,
    fontWeight: "700",
  },
  calendarGuidanceCard: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  calendarWarningCard: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  guidanceHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 6,
  },
  guidanceTitle: {
    fontSize: typography.sm,
    fontWeight: "700",
  },
  guidanceText: {
    fontSize: typography.xs,
    lineHeight: 16,
    marginBottom: 6,
  },
  guidanceSteps: {
    gap: 4,
    marginBottom: 10,
    paddingLeft: 4,
  },
  guidanceStep: {
    fontSize: typography.xs,
    lineHeight: 16,
  },
  openCalendarBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 8,
    minHeight: MIN_TOUCH_TARGET,
  },
  openCalendarBtnText: {
    fontSize: typography.sm,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  aboutDivider: {
    height: 1,
    marginVertical: 12,
  },
  snoozeHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  snoozePresetRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  snoozePresetChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
  snoozePresetText: {
    fontSize: typography.sm,
    fontWeight: "600",
  },
  snoozeCustomRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 6,
  },
  snoozeCustomInput: {
    flex: 1,
    marginBottom: 0,
  },
  snoozeApplyBtn: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
  snoozeApplyBtnText: {
    color: "#FFFFFF",
    fontSize: typography.sm,
    fontWeight: "700",
  },
  snoozeErrorText: {
    fontSize: typography.xs,
    fontWeight: "600",
    marginTop: 6,
  },
  diagContainer: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    gap: 6,
    marginBottom: 10,
  },
  diagRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  diagLabel: {
    fontSize: typography.xs,
    fontWeight: "500",
  },
  diagValue: {
    fontSize: typography.xs,
    fontWeight: "700",
  },
  emergencyBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 8,
    borderWidth: 1,
    padding: 8,
    marginBottom: 10,
  },
  emergencyBannerText: {
    fontSize: typography.xs,
    fontWeight: "700",
    flex: 1,
  },
  updateActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    minHeight: MIN_TOUCH_TARGET,
  },
  updateActionBtnText: {
    fontSize: typography.sm,
    fontWeight: "700",
  },
});
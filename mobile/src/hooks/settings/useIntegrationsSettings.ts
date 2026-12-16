import { useState, useEffect, useRef, useCallback } from "react";
import { AppState, Linking, Platform } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "../../context/ToastContext";
import { getCachedListName } from "../../services/listNames";
import { deriveCalendarSettingsState, type TodoItem } from "../../shared";
import { showAppAlert } from "../../utils/appAlert";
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
} from "../../services/calendar";

export interface UseIntegrationsSettingsOptions {
  onSummaryChange?: (summary: string, warningVisible: boolean) => void;
  triggerImpact: () => void;
}

export function useIntegrationsSettings({
  onSummaryChange,
  triggerImpact,
}: UseIntegrationsSettingsOptions) {
  const { showError, showSuccess } = useToast();
  const queryClient = useQueryClient();

  const [calendarSync, setCalendarSync] = useState(false);
  const [calendarPermission, setCalendarPermission] = useState<string>("Not Granted");
  const [calendarPermissionGranted, setCalendarPermissionGranted] = useState(true);
  const [targetCalendar, setTargetCalendar] = useState<AvailableCalendar | null>(null);
  const [completedBehavior, setCompletedBehaviorState] = useState<CompletedEventBehavior>(
    DEFAULT_COMPLETED_EVENT_BEHAVIOR
  );
  const [availableCalendars, setAvailableCalendars] = useState<AvailableCalendar[]>([]);
  const [showCalendarPicker, setShowCalendarPicker] = useState(false);

  // Set when the user leaves for system settings to grant calendar access, so sync turns on
  // automatically once they come back with access granted.
  const pendingCalendarEnable = useRef(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadCalendarSettings() {
      try {
        const syncEnabled = await isCalendarSyncEnabled();
        if (cancelled) return;
        setCalendarSync(syncEnabled);
        const behavior = await getCompletedEventBehavior();
        if (cancelled) return;
        setCompletedBehaviorState(behavior);
        const permission = await checkCalendarPermissions();
        if (cancelled) return;
        setCalendarPermission(describeCalendarPermission(permission));
        setCalendarPermissionGranted(permission.granted);
        if (syncEnabled && permission.granted) {
          const target = await getTargetCalendar();
          if (!cancelled) {
            setTargetCalendar(target);
          }
        }
      } catch (e) {
        console.error("Failed to read calendar settings", e);
      } finally {
        if (!cancelled) {
          setHydrated(true);
        }
      }
    }
    void loadCalendarSettings();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return subscribeCalendarSyncEnabled((enabled) => {
      setCalendarSync(enabled);
    });
  }, []);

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
      showAppAlert(
        "Calendar Sync Enabled",
        "Tasks with reminders will sync to 'sYnX Tasks'.\n\nGoogle Calendar hides local calendars by default. In Google Calendar: go to Settings → Manage accounts → Non-Google accounts, and toggle on sYnX.",
        [
          { text: "OK" },
          { text: "Open Calendar", onPress: () => openCalendarApp() },
        ]
      );
    } else {
      showAppAlert(
        "Calendar Sync Enabled",
        `Tasks with reminders will automatically sync to your "${target?.title || "device"}" calendar.`
      );
    }
  }, [syncExistingTasks]);

  // Re-check calendar access when the app returns to the foreground (e.g. after the user
  // changes it in system settings) so the toggle and label stay accurate.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", async (state) => {
      if (state !== "active") return;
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
  }, [enableCalendarSync]);

  const handleToggleCalendarSync = useCallback(
    async (val: boolean) => {
      triggerImpact();
      if (val) {
        let permission = await checkCalendarPermissions();
        if (!permission.granted && permission.canAskAgain) {
          permission = await requestCalendarPermissions();
        }
        if (!permission.granted) {
          setCalendarPermission(describeCalendarPermission(permission));
          if (permission.status === "denied" && !permission.canAskAgain) {
            showAppAlert(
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
            showAppAlert(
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
    },
    [enableCalendarSync, triggerImpact]
  );

  const handleOpenCalendarPicker = useCallback(async () => {
    triggerImpact();
    const cals = await getAvailableCalendars();
    setAvailableCalendars(cals);
    setShowCalendarPicker(true);
  }, [triggerImpact]);

  const handleCloseCalendarPicker = useCallback(() => {
    setShowCalendarPicker(false);
  }, []);

  const handleSelectCalendar = useCallback(
    async (cal: AvailableCalendar) => {
      triggerImpact();
      setShowCalendarPicker(false);
      await setSelectedCalendarId(cal.id);
      setTargetCalendar(cal);
      await syncExistingTasks();

      if (Platform.OS === "android" && (cal.isDedicated || cal.isLocal)) {
        showAppAlert(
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
    },
    [showSuccess, syncExistingTasks, triggerImpact]
  );

  const handleCreateDedicatedCalendar = useCallback(async () => {
    triggerImpact();
    setShowCalendarPicker(false);
    const dedicatedId = await getOrCreateSynxCalendar();
    if (dedicatedId) {
      await setSelectedCalendarId(dedicatedId);
      const target = await getTargetCalendar();
      setTargetCalendar(target);
      await syncExistingTasks();

      if (Platform.OS === "android") {
        showAppAlert(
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
  }, [showSuccess, syncExistingTasks, triggerImpact]);

  const handleSelectCompletedBehavior = useCallback(
    async (behavior: CompletedEventBehavior) => {
      if (behavior === completedBehavior) return;
      triggerImpact();
      const previous = completedBehavior;
      setCompletedBehaviorState(behavior);
      const ok = await setCompletedEventBehavior(behavior);
      if (!ok) {
        setCompletedBehaviorState(previous);
        showError("Couldn't save calendar setting");
      }
    },
    [completedBehavior, showError, triggerImpact]
  );

  const { isWarningVisible: calendarWarningVisible } = deriveCalendarSettingsState({
    syncEnabled: calendarSync,
    permissionGranted: calendarPermissionGranted,
  });

  useEffect(() => {
    if (!hydrated) return;
    const summary = calendarSync ? `On · ${targetCalendar?.title || "sYnX Tasks"}` : "Off";
    onSummaryChange?.(summary, calendarWarningVisible);
  }, [calendarSync, calendarWarningVisible, hydrated, onSummaryChange, targetCalendar]);

  return {
    calendarSync,
    calendarPermission,
    calendarWarningVisible,
    targetCalendar,
    completedBehavior,
    availableCalendars,
    showCalendarPicker,
    handleCloseCalendarPicker,
    handleToggleCalendarSync,
    handleOpenCalendarPicker,
    handleSelectCalendar,
    handleCreateDedicatedCalendar,
    handleSelectCompletedBehavior,
  };
}

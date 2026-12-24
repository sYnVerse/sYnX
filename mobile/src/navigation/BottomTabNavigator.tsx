import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from "react";
import {
  AppState,
  BackHandler,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Platform,
} from "react-native";
import * as Linking from "expo-linking";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { TasksScreen } from "../screens/TasksScreen";
import { CalendarScreen } from "../screens/CalendarScreen";
import { ListsScreen } from "../screens/ListsScreen";
import { SettingsScreen, type SettingsSectionId } from "../screens/SettingsScreen";
import { FloatingTabBar, TabType } from "../components/FloatingTabBar";
import { SmartViewPane } from "../components/SmartViewPane";
import { StickyActiveTimerBar } from "../components/StickyActiveTimerBar";
import { TimeInsightsPane } from "../components/TimeInsightsPane";
import { ForgottenTimerModal } from "../components/ForgottenTimerModal";
import {
  clearAllActiveTimerNotifications,
  syncActiveTimerNotifications,
} from "../services/activeTimerNotification";
import { TaskModal } from "../components/TaskModal";
import { useSmartViews } from "../hooks/useSmartViews";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { callMobileApi } from "../api/callMobileApi";
import { DEV_TEST_AUTH_ENABLED } from "../api/devTestAuth";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ScreenContainer } from "../components/ScreenContainer";
import { useResponsiveLayout } from "../hooks/useResponsiveLayout";
import { showAppAlert } from "../utils/appAlert";
import { pushTabHistory, resolveHardwareBack, resolveTabSwitch } from "../utils/tabHistory";
import { NativeUpdateBanner } from "../components/NativeUpdateBanner";
import { ChangelogModal } from "../components/ChangelogModal";
import { WelcomeTutorialModal } from "../components/WelcomeTutorialModal";
import { ChristmasSnowOverlay } from "../components/ChristmasSnowOverlay";
import { PushPromptProvider } from "../context/PushPromptContext";
import { useToast } from "../context/ToastContext";
import { typography } from "../theme/theme";
import {
  APP_UPDATE_NOTIFICATION_KIND_OTA,
  SYNC_WS_CLOSE_NOT_FOUND,
  isAllowedUpdateDownloadUrl,
  parseDeepLinkUrl,
  type PriorityLevel,
  type RecurrencePattern,
  type SmartViewKind,
  type SmartViewTask,
  type DeepLinkAction,
  type DeepLinkSettingsSection,
  shouldShowPendingOtaToast,
  shouldShowSettingsUpdateBadge,
  type TodoList,
  API_ENDPOINTS,
} from "../shared";
import { getLastActiveListId, setLastActiveListId } from "../services/widgetPreferences";
import { syncActiveList } from "../services/widgetSync";
import { completeWelcomeForNewInstall, shouldShowWelcomeTutorial } from "../services/welcomeTutorial";
import { isChangelogSettled, markChangelogSeen } from "../services/changelogSeen";
import { subscribeToTaskCompleteRequests } from "../services/taskCompleteRequests";
import { subscribeToUpdateNotificationRequests } from "../services/updateNotificationRequests";
import { setNotificationNavigationHandler } from "../services/accountSwitchBridge";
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
import { confirmSignOutWithDraftWarning } from "../services/signOutConfirmation";
import {
  useMobileRealtimeSync,
  verifyMobileSessionAfterRevoke,
} from "../services/realtimeSync";
import { MAX_MOBILE_ACCOUNTS } from "../shared/mobile-session";

async function fetchOrCreateActiveListId(): Promise<string> {
  const res = await callMobileApi<{ lists?: { id: string }[] }>(API_ENDPOINTS.lists.list());
  const lists = (res.data.lists || []) as { id: string }[];
  if (lists.length > 0) {
    return lists[0].id;
  }

  const created = await callMobileApi<{ list?: { id?: string } }>(API_ENDPOINTS.lists.create(), {
    name: "🎓 My Tasks",
  });
  const newId = created.data?.list?.id as string | undefined;
  if (!newId) {
    throw new Error("Could not create a default list.");
  }
  return newId;
}

function mapDeepLinkSettingsSection(
  section: DeepLinkSettingsSection
): SettingsSectionId {
  switch (section) {
    case "account":
      return "account";
    case "appearance":
    case "themes":
      return "appearance";
    case "tasks":
      return "tasks";
    case "notifications":
      return "notifications";
    case "integrations":
    case "calendar":
    case "widgets":
    case "sync":
    case "backup":
      return "integrations";
    case "about":
    case "changelog":
    case "privacy":
    case "terms":
    case "support":
      return "about";
  }
}

const MainAppContent: React.FC = () => {
  const {
    token,
    user,
    accounts,
    needsAccountSelection,
    login,
    addAccount,
    loginWithTestAccount,
    addTestAccount,
    switchAccount,
    logoutAll,
    isLoading,
  } = useAuth();
  const { theme, festiveAnimationsActive, isAppActive } = useTheme();
  const { showToast, showError, dismissToast } = useToast();
  const [testLoginError, setTestLoginError] = useState<string | null>(null);
  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { width, isTwoPane, paneGap } = useResponsiveLayout();
  const [activeTab, setActiveTab] = useState<TabType>("tasks");
  const [settingsResetCount, setSettingsResetCount] = useState(0);
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [updateState, setUpdateState] = useState<UpdateState>(getUpdateState);
  const [appOpenSeq, setAppOpenSeq] = useState(1);
  const promptedOpenKeyRef = useRef<string | null>(null);
  const otaToastShownRef = useRef(false);
  const appStateRef = useRef(AppState.currentState);
  const activeListIdRef = useRef<string | null>(null);
  const activeTabRef = useRef<TabType>(activeTab);
  const tabHistoryRef = useRef<TabType[]>([]);
  const switchTabWithRefreshRef = useRef<
    (targetTab: TabType, options?: { recordHistory?: boolean }) => void
  >(() => {});
  const accountSwitchEpochRef = useRef(0);
  useEffect(() => {
    activeListIdRef.current = activeListId;
  }, [activeListId]);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  /**
   * One-shot "open the new task form" request from a widget or quick-add link.
   * Cleared as soon as TasksScreen handles it, so later list opens (which remount
   * TasksScreen) don't reopen the form.
   */
  const [newTaskRequest, setNewTaskRequest] = useState<{
    id: number;
    listId: string | null;
    prefill?: {
      text?: string;
      priority?: PriorityLevel;
      dueDate?: string;
    };
  } | null>(null);
  const clearNewTaskRequest = useCallback(() => setNewTaskRequest(null), []);
  /**
   * One-shot request from a widget task row tap (`synx://list/<listId>?task=<taskId>`).
   * `complete` is set by `action=completeTask` (a widget checkbox or reminder Complete
   * on a task with open subtasks): check the task off, asking about its subtasks first.
   */
  const [openTaskRequest, setOpenTaskRequest] = useState<{
    id: number;
    listId: string;
    taskId: string;
    complete?: boolean;
  } | null>(null);
  const clearOpenTaskRequest = useCallback(() => setOpenTaskRequest(null), []);
  /** One-shot request from the Pinned List widget's switch button to choose its list. */
  const [pickPinnedListRequest, setPickPinnedListRequest] = useState<number | null>(null);
  const clearPickPinnedListRequest = useCallback(() => setPickPinnedListRequest(null), []);
  const [calendarDateRequest, setCalendarDateRequest] = useState<{ id: number; date: string } | null>(null);
  const clearCalendarDateRequest = useCallback(() => setCalendarDateRequest(null), []);
  const [settingsSectionRequest, setSettingsSectionRequest] = useState<{
    id: number;
    section: SettingsSectionId;
  } | null>(null);
  const clearSettingsSectionRequest = useCallback(() => setSettingsSectionRequest(null), []);
  const [listsSearchQueryRequest, setListsSearchQueryRequest] = useState<{
    id: number;
    query: string;
  } | null>(null);
  const clearListsSearchQueryRequest = useCallback(() => setListsSearchQueryRequest(null), []);
  const [newListRequestId, setNewListRequestId] = useState<number | null>(null);
  const clearNewListRequest = useCallback(() => setNewListRequestId(null), []);
  const [showArchivedRequestId, setShowArchivedRequestId] = useState<number | null>(null);
  const clearShowArchivedRequest = useCallback(() => setShowArchivedRequestId(null), []);
  const [pendingTimerTaskRequest, setPendingTimerTaskRequest] = useState<{
    id: number;
    taskId: string;
    action: DeepLinkAction | null;
  } | null>(null);
  const [pendingTaskOnlyRequest, setPendingTaskOnlyRequest] = useState<{
    id: number;
    taskId: string;
    action: DeepLinkAction | null;
    isColdStart: boolean;
  } | null>(null);
  const [pendingWishlistRequest, setPendingWishlistRequest] = useState<{
    id: number;
    isColdStart: boolean;
  } | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [settingsActions, setSettingsActions] = useState<{ save: () => Promise<boolean>; reset: () => void } | null>(null);
  const [activeSmartView, setActiveSmartView] = useState<SmartViewKind | null>(null);
  const [activeTimeInsights, setActiveTimeInsights] = useState(false);
  const [editingSmartTask, setEditingSmartTask] = useState<SmartViewTask | null>(null);
  const {
    data: allListsData = [],
    isFetched: allListsFetched,
  } = useQuery<TodoList[]>({
    queryKey: ["lists", "all"],
    queryFn: async () => {
      const res = await callMobileApi<{ lists?: TodoList[] }>(API_ENDPOINTS.lists.listAll());
      return (res.data?.lists ?? []) as TodoList[];
    },
    enabled: Boolean(user?.userId),
  });
  const {
    sourceTodos: allSmartSourceTodos,
    isLoading: smartViewsLoading,
    nowMs: smartViewNowMs,
    timeZone: smartViewTimeZone,
    counts: smartViewCounts,
    groups: smartViewGroups,
    subtasksByParentId,
    toggleComplete: toggleSmartComplete,
    toggleTimer: toggleSmartTimer,
    saveEditedTask: saveSmartEditedTask,
    rescheduleOverdue: rescheduleSmartOverdue,
    isReschedulingOverdue,
    quickScheduleTask,
    quickSchedulingIds,
  } = useSmartViews();

  const availableSmartViewLists = useMemo(
    () =>
      allListsData
        .filter(
          (l) =>
            !l.archivedAt &&
            !l.isArchived &&
            (l.ownerId === user?.userId || l.shareMode === "public_edit")
        )
        .map((l) => ({ id: l.id, name: l.name })),
    [allListsData, user?.userId]
  );

  const runningTimers = useMemo(
    () =>
      allSmartSourceTodos
        .filter(
          (t): t is SmartViewTask & { startedAt: number } =>
            t.startedAt != null && !t.completed
        )
        .sort((a, b) => b.startedAt - a.startedAt),
    [allSmartSourceTodos]
  );

  useEffect(() => {
    void syncActiveTimerNotifications(runningTimers);
  }, [runningTimers]);

  useEffect(() => {
    return () => {
      void clearAllActiveTimerNotifications();
    };
  }, []);

  /**
   * Survives logout/login so deep-linked shared lists are not overwritten by owned-list resolve.
   * Kept in state for rendering (the signed-out screen) and mirrored in a ref so async list
   * resolution can see a deep link that arrives while it is in flight.
   */
  const [pendingDeepLinkListId, setPendingDeepLinkListIdState] = useState<string | null>(null);
  const pendingDeepLinkListIdRef = useRef<string | null>(null);
  const setPendingDeepLinkListId = useCallback((listId: string | null) => {
    pendingDeepLinkListIdRef.current = listId;
    setPendingDeepLinkListIdState(listId);
  }, []);

  const applyDeepLinkedList = useCallback((listId: string, options?: { isColdStart?: boolean }) => {
    setPendingDeepLinkListId(listId);
    activeListIdRef.current = listId;
    setActiveListId(listId);
    switchTabWithRefreshRef.current("tasks", { recordHistory: !options?.isColdStart });
    setListError(null);
    setListLoading(false);
  }, [setPendingDeepLinkListId]);

  const allSmartSourceTodosRef = useRef(allSmartSourceTodos);
  const allListsDataRef = useRef(allListsData);
  const toggleSmartTimerRef = useRef(toggleSmartTimer);
  useEffect(() => {
    allSmartSourceTodosRef.current = allSmartSourceTodos;
    allListsDataRef.current = allListsData;
    toggleSmartTimerRef.current = toggleSmartTimer;
  }, [allSmartSourceTodos, allListsData, toggleSmartTimer]);

  const handleDeepLink = useCallback(
    (url: string | null, options?: { isColdStart?: boolean }) => {
      if (!url) return;
      const isColdStart = Boolean(options?.isColdStart);
      const recordHistory = !isColdStart;
      const parsed = parseDeepLinkUrl(url);
      const requestId = Date.now();

      if (parsed.action === "pickPinnedList") {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        switchTabWithRefreshRef.current("lists", { recordHistory });
        setPickPinnedListRequest(requestId);
        return;
      }

      if (parsed.action === "openCalendar" || parsed.tab === "calendar") {
        switchTabWithRefreshRef.current("calendar", { recordHistory });
        if (parsed.date) {
          setCalendarDateRequest({ id: requestId, date: parsed.date });
        }
        return;
      }

      if (parsed.tab === "settings") {
        switchTabWithRefreshRef.current("settings", { recordHistory });
        if (parsed.settingsSection) {
          setSettingsSectionRequest({
            id: requestId,
            section: mapDeepLinkSettingsSection(parsed.settingsSection),
          });
        }
        return;
      }

      if (parsed.feature === "notifications" || parsed.feature === "reminders") {
        switchTabWithRefreshRef.current("settings", { recordHistory });
        setSettingsSectionRequest({ id: requestId, section: "notifications" });
        return;
      }

      if (parsed.feature === "search") {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        switchTabWithRefreshRef.current("lists", { recordHistory });
        setListsSearchQueryRequest({ id: requestId, query: parsed.query ?? "" });
        return;
      }

      // Future-only reserved routes: parse safely and fall back without throwing.
      if (parsed.feature === "plan" || parsed.feature === "voice" || parsed.inviteToken) {
        return;
      }

      if (parsed.feature === "timer") {
        if (parsed.taskId) {
          const targetTask = allSmartSourceTodosRef.current.find(
            (t) => t.id === parsed.taskId
          );
          if (targetTask) {
            const isRunning = targetTask.startedAt != null && !targetTask.completed;
            const shouldToggle =
              parsed.action === "toggleTimer" ||
              parsed.action === null ||
              (parsed.action === "startTimer" && !isRunning) ||
              (parsed.action === "stopTimer" && isRunning);
            if (shouldToggle) {
              void toggleSmartTimerRef.current(targetTask);
            }
          } else {
            setPendingTimerTaskRequest({
              id: requestId,
              taskId: parsed.taskId,
              action: parsed.action,
            });
          }
        }
        return;
      }

      if (parsed.tab === "lists") {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        switchTabWithRefreshRef.current("lists", { recordHistory });
        if (parsed.action === "newList") {
          setNewListRequestId(requestId);
        }
        if (parsed.archived) {
          setShowArchivedRequestId(requestId);
        }
        return;
      }

      if (parsed.view && !parsed.listId && !parsed.taskId) {
        if (parsed.view === "insights") {
          setActiveSmartView(null);
          setActiveTimeInsights(true);
          switchTabWithRefreshRef.current("lists", { recordHistory });
          return;
        }
        if (
          parsed.view === "today" ||
          parsed.view === "upcoming" ||
          parsed.view === "overdue" ||
          parsed.view === "unscheduled"
        ) {
          setActiveTimeInsights(false);
          setActiveSmartView(parsed.view);
          switchTabWithRefreshRef.current("lists", { recordHistory });
          return;
        }
        if (parsed.view === "wishlist") {
          const wishlist = allListsDataRef.current.find(
            (l) => l.isWishlist && !l.archivedAt && !l.isArchived
          );
          if (wishlist) {
            setActiveSmartView(null);
            setActiveTimeInsights(false);
            applyDeepLinkedList(wishlist.id, { isColdStart });
          } else {
            setPendingWishlistRequest({ id: requestId, isColdStart });
            switchTabWithRefreshRef.current("lists", { recordHistory });
          }
          return;
        }
        // Reserved future view kinds (completed, priority, inbox, focus): fall back cleanly.
        switchTabWithRefreshRef.current("lists", { recordHistory });
        return;
      }

      if (
        parsed.taskId &&
        (parsed.action === "toggleTimer" ||
          parsed.action === "startTimer" ||
          parsed.action === "stopTimer")
      ) {
        const targetTask = allSmartSourceTodosRef.current.find(
          (t) => t.id === parsed.taskId
        );
        if (targetTask) {
          const isRunning = targetTask.startedAt != null && !targetTask.completed;
          const shouldToggle =
            parsed.action === "toggleTimer" ||
            (parsed.action === "startTimer" && !isRunning) ||
            (parsed.action === "stopTimer" && isRunning);
          if (shouldToggle) {
            void toggleSmartTimerRef.current(targetTask);
          }
          return;
        }
        setPendingTimerTaskRequest({
          id: requestId,
          taskId: parsed.taskId,
          action: parsed.action,
        });
        return;
      }

      if (parsed.listId) {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        applyDeepLinkedList(parsed.listId, { isColdStart });
      } else if (parsed.tab === "tasks") {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        switchTabWithRefreshRef.current("tasks", { recordHistory });
      }

      if (parsed.action === "newTask") {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        if (!parsed.listId) {
          switchTabWithRefreshRef.current("tasks", { recordHistory });
        }
        setOpenTaskRequest(null);
        setNewTaskRequest({
          id: requestId,
          listId: parsed.listId ?? null,
          ...(parsed.quickAdd
            ? {
                prefill: {
                  text: parsed.quickAdd.text,
                  priority: parsed.quickAdd.priority,
                  dueDate: parsed.quickAdd.due,
                },
              }
            : {}),
        });
      } else if (parsed.taskId) {
        const resolvedListId =
          parsed.listId ??
          allSmartSourceTodosRef.current.find((t) => t.id === parsed.taskId)?.listId ??
          null;
        if (resolvedListId) {
          if (!parsed.listId) {
            setActiveSmartView(null);
            setActiveTimeInsights(false);
            applyDeepLinkedList(resolvedListId, { isColdStart });
          }
          setNewTaskRequest(null);
          setOpenTaskRequest({
            id: requestId,
            listId: resolvedListId,
            taskId: parsed.taskId,
            ...(parsed.action === "completeTask" ? { complete: true } : {}),
          });
        } else {
          setPendingTaskOnlyRequest({
            id: requestId,
            taskId: parsed.taskId,
            action: parsed.action,
            isColdStart,
          });
        }
      } else if (parsed.view) {
        if (parsed.view === "insights") {
          setActiveSmartView(null);
          setActiveTimeInsights(true);
          switchTabWithRefreshRef.current("lists", { recordHistory });
        } else if (
          parsed.view === "today" ||
          parsed.view === "upcoming" ||
          parsed.view === "overdue" ||
          parsed.view === "unscheduled"
        ) {
          setActiveTimeInsights(false);
          setActiveSmartView(parsed.view);
          switchTabWithRefreshRef.current("lists", { recordHistory });
        }
      }
    },
    [applyDeepLinkedList]
  );

  useEffect(() => {
    if (!pendingTimerTaskRequest || !user?.userId || smartViewsLoading) return;
    const targetTask = allSmartSourceTodos.find(
      (t) => t.id === pendingTimerTaskRequest.taskId
    );
    const shouldClear = !targetTask && allListsFetched && allSmartSourceTodos.length > 0;
    if (!targetTask && !shouldClear) return;
    const request = pendingTimerTaskRequest;
    const handle = setTimeout(() => {
      setPendingTimerTaskRequest((current) => (current?.id === request.id ? null : current));
      if (!targetTask) return;
      const isRunning = targetTask.startedAt != null && !targetTask.completed;
      const shouldToggle =
        request.action === "toggleTimer" ||
        request.action === null ||
        (request.action === "startTimer" && !isRunning) ||
        (request.action === "stopTimer" && isRunning);
      if (shouldToggle) {
        void toggleSmartTimerRef.current(targetTask);
      }
    }, 0);
    return () => clearTimeout(handle);
  }, [
    allListsFetched,
    allSmartSourceTodos,
    pendingTimerTaskRequest,
    smartViewsLoading,
    user?.userId,
  ]);

  useEffect(() => {
    if (!pendingTaskOnlyRequest || !user?.userId || smartViewsLoading) return;
    const targetTask = allSmartSourceTodos.find(
      (t) => t.id === pendingTaskOnlyRequest.taskId
    );
    const shouldClear = !targetTask && allListsFetched && allSmartSourceTodos.length > 0;
    if (!targetTask && !shouldClear) return;
    const request = pendingTaskOnlyRequest;
    const handle = setTimeout(() => {
      setPendingTaskOnlyRequest((current) => (current?.id === request.id ? null : current));
      if (!targetTask) return;
      setActiveSmartView(null);
      setActiveTimeInsights(false);
      applyDeepLinkedList(targetTask.listId, {
        isColdStart: request.isColdStart,
      });
      setNewTaskRequest(null);
      setOpenTaskRequest({
        id: request.id,
        listId: targetTask.listId,
        taskId: targetTask.id,
        ...(request.action === "completeTask" ? { complete: true } : {}),
      });
    }, 0);
    return () => clearTimeout(handle);
  }, [
    allListsFetched,
    allSmartSourceTodos,
    applyDeepLinkedList,
    pendingTaskOnlyRequest,
    smartViewsLoading,
    user?.userId,
  ]);

  useEffect(() => {
    if (!pendingWishlistRequest || !user?.userId || !allListsFetched) return;
    const wishlist = allListsData.find(
      (l) => l.isWishlist && !l.archivedAt && !l.isArchived
    );
    const request = pendingWishlistRequest;
    const handle = setTimeout(() => {
      setPendingWishlistRequest((current) => (current?.id === request.id ? null : current));
      if (wishlist) {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        applyDeepLinkedList(wishlist.id, {
          isColdStart: request.isColdStart,
        });
      }
    }, 0);
    return () => clearTimeout(handle);
  }, [
    allListsData,
    allListsFetched,
    applyDeepLinkedList,
    pendingWishlistRequest,
    user?.userId,
  ]);

  // Reminder Complete on a task with open subtasks asks the app to show the question.
  useEffect(
    () => subscribeToTaskCompleteRequests((url) => handleDeepLink(url, { isColdStart: false })),
    [handleDeepLink]
  );

  useEffect(() => {
    setNotificationNavigationHandler((target) => {
      if (target.listId) {
        applyDeepLinkedList(target.listId, { isColdStart: false });
        if (target.todoId) {
          setNewTaskRequest(null);
          setOpenTaskRequest({
            id: Date.now(),
            listId: target.listId,
            taskId: target.todoId,
          });
        }
      }
    });
    return () => setNotificationNavigationHandler(null);
  }, [applyDeepLinkedList]);

  useEffect(() => {
    Linking.getInitialURL().then((url) => {
      handleDeepLink(url, { isColdStart: true });
    });

    const subscription = Linking.addEventListener("url", (event) => {
      handleDeepLink(event.url, { isColdStart: false });
    });

    return () => {
      subscription.remove();
    };
  }, [handleDeepLink]);

  useEffect(() => {
    if (activeListId) {
      setLastActiveListId(activeListId);
      syncActiveList(activeListId, undefined, undefined, queryClient).catch(() => {});
    }
  }, [activeListId, queryClient]);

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
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    return subscribeToUpdateNotificationRequests((tap) => {
      if (tap.kind === APP_UPDATE_NOTIFICATION_KIND_OTA) {
        void (async () => {
          await clearSkippedOtaUpdateToast();
          setAppOpenSeq((seq) => seq + 1);
          const result = await checkForUpdate({ manual: true });
          if (result.isNativeUpdateRequired) {
            switchTabWithRefreshRef.current("settings", { recordHistory: true });
            return;
          }
          if (!result.hasUpdate) {
            if (result.error) {
              showError(result.error);
              switchTabWithRefreshRef.current("settings", { recordHistory: true });
            }
          }
        })();
        return;
      }

      void (async () => {
        const nativeResult = await checkNativeAppUpdate();
        const directUrl = tap.downloadUrl?.trim();
        if (isAllowedUpdateDownloadUrl(directUrl) && typeof Linking.openURL === "function") {
          try {
            await Linking.openURL(directUrl);
            return;
          } catch (err) {
            console.warn("[updates] Could not open update notification URL:", directUrl, err);
          }
        }
        const action = getNativeUpdateOpenAction(nativeResult, {
          platform: Platform.OS,
          channel: getUpdateState().channel,
        });
        if (action.type === "open_urls" && typeof Linking.openURL === "function") {
          for (const url of action.urls) {
            try {
              await Linking.openURL(url);
              return;
            } catch (err) {
              console.warn("[updates] Could not open fallback update URL:", url, err);
            }
          }
        }
        switchTabWithRefreshRef.current("settings", { recordHistory: true });
      })();
    });
  }, [showError]);

  const executeOtaRestartFromToast = useCallback(async () => {
    const runReload = async () => {
      const ok = await reloadToApplyUpdate();
      if (!ok) {
        showError("Could not restart app.");
      }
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
              const saved = await settingsActions.save();
              if (saved) {
                void runReload();
              }
            },
          },
        ]
      );
      return;
    }

    await runReload();
  }, [activeTab, settingsDirty, settingsActions, showError]);

  const executeOtaRestartRef = useRef(executeOtaRestartFromToast);
  useEffect(() => {
    executeOtaRestartRef.current = executeOtaRestartFromToast;
  }, [executeOtaRestartFromToast]);

  useEffect(() => {
    const hideOtaToast = () => {
      if (otaToastShownRef.current) {
        otaToastShownRef.current = false;
        dismissToast("ota-pending-update");
      }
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

    if (!updateState.skippedOtaUpdateLoaded) {
      return;
    }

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
    if (promptedOpenKeyRef.current === promptKey) {
      return;
    }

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

  const switchTabWithRefresh = (
    targetTab: TabType,
    options?: { recordHistory?: boolean }
  ) => {
    const { nextTab, nextHistory } = resolveTabSwitch(
      { activeTab: activeTabRef.current, tabHistory: tabHistoryRef.current },
      targetTab,
      options
    );
    tabHistoryRef.current = nextHistory;
    if (!isTwoPane && nextTab !== "lists") {
      setActiveSmartView(null);
    }
    activeTabRef.current = nextTab;
    setActiveTab(nextTab);
    if (nextTab === "lists") {
      queryClient.invalidateQueries({ queryKey: ["lists"] });
    } else if ((nextTab === "tasks" || nextTab === "calendar") && activeListIdRef.current) {
      queryClient.invalidateQueries({ queryKey: ["todos", activeListIdRef.current] });
      queryClient.invalidateQueries({ queryKey: ["list_meta", activeListIdRef.current] });
    }
  };
  useLayoutEffect(() => {
    switchTabWithRefreshRef.current = switchTabWithRefresh;
  });

  const confirmUnsavedSettingsIfNeeded = (proceed: () => void) => {
    if (activeTab === "settings" && settingsDirty && settingsActions) {
      showAppAlert(
        "Unsaved Settings",
        "You have unsaved setting changes. Would you like to save or discard your changes?",
        [
          {
            text: "Cancel",
            style: "cancel",
          },
          {
            text: "Discard",
            style: "destructive",
            onPress: () => {
              settingsActions.reset();
              proceed();
            },
          },
          {
            text: "Save",
            onPress: async () => {
              const saved = await settingsActions.save();
              if (saved) {
                proceed();
              }
            },
          },
        ]
      );
    } else {
      proceed();
    }
  };

  const handleTabSwitch = (targetTab: TabType) => {
    if (activeTab === targetTab) {
      if (targetTab === "settings" && !isTwoPane) {
        confirmUnsavedSettingsIfNeeded(() => setSettingsResetCount((c) => c + 1));
      } else if (targetTab === "lists" && !isTwoPane) {
        setActiveSmartView(null);
      }
      return;
    }
    confirmUnsavedSettingsIfNeeded(() => switchTabWithRefresh(targetTab));
  };

  // Delegate through a ref so the root BackHandler stays registered at the bottom
  // of React Native's LIFO listener stack across tab switches.
  const handleRootBackRef = useRef<() => boolean>(() => false);
  useEffect(() => {
    handleRootBackRef.current = () => {
      const preview = resolveHardwareBack({
        isAuthenticated: Boolean(token),
        tabHistory: tabHistoryRef.current,
      });
      if (!preview.handled) {
        return false;
      }
      confirmUnsavedSettingsIfNeeded(() => {
        const decision = resolveHardwareBack({
          isAuthenticated: Boolean(token),
          tabHistory: tabHistoryRef.current,
        });
        tabHistoryRef.current = decision.nextHistory;
        if (decision.targetTab) {
          switchTabWithRefresh(decision.targetTab, { recordHistory: false });
        }
      });
      return true;
    };
  });

  useEffect(() => {
    if (typeof BackHandler?.addEventListener !== "function") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () =>
      handleRootBackRef.current()
    );
    return () => sub.remove();
  }, []);

  const recoverFromRemovedList = useCallback(
    async (
      listIdToReplace: string,
      opts?: { reasonCode?: number; notifyUser?: boolean; clearMatchingDeepLink?: boolean }
    ) => {
      if (opts?.clearMatchingDeepLink && pendingDeepLinkListIdRef.current === listIdToReplace) {
        setPendingDeepLinkListId(null);
      }
      await setLastActiveListId(null);
      queryClient.removeQueries({ queryKey: ["todos", listIdToReplace] });
      queryClient.removeQueries({ queryKey: ["list_meta", listIdToReplace] });
      queryClient.removeQueries({ queryKey: ["delete-requests", listIdToReplace] });
      void queryClient.invalidateQueries({ queryKey: ["lists"] });

      if (!pendingDeepLinkListIdRef.current && activeListIdRef.current === listIdToReplace) {
        try {
          const fallbackId = await fetchOrCreateActiveListId();
          if (!pendingDeepLinkListIdRef.current && activeListIdRef.current === listIdToReplace) {
            activeListIdRef.current = fallbackId;
            setActiveListId(fallbackId);
            if (opts?.notifyUser) {
              showToast(
                opts.reasonCode === SYNC_WS_CLOSE_NOT_FOUND || opts.reasonCode === 404
                  ? "This list was deleted"
                  : "You no longer have access to this list",
                "info"
              );
            }
          }
        } catch (fallbackErr: any) {
          if (activeListIdRef.current === listIdToReplace) {
            activeListIdRef.current = null;
            setActiveListId(null);
            setListError(
              fallbackErr?.response?.data?.error ||
                fallbackErr?.message ||
                "Failed to load your lists."
            );
          }
        }
      }
    },
    [queryClient, setPendingDeepLinkListId, showToast]
  );

  const resolveActiveList = useCallback(async (options?: { bypassCache?: boolean }) => {
    const resolveEpoch = accountSwitchEpochRef.current;
    const bypassCache = Boolean(options?.bypassCache);
    // Prefer a pending deep-linked list over inventing/picking an owned list.
    if (pendingDeepLinkListIdRef.current) {
      const deepLinkedId = pendingDeepLinkListIdRef.current;
      activeListIdRef.current = deepLinkedId;
      setActiveListId(deepLinkedId);
      setListLoading(false);
      setListError(null);
      return;
    }

    const hasMountedList = Boolean(activeListIdRef.current);
    if (!hasMountedList) {
      setListLoading(true);
    }
    setListError(null);

    const refreshListMetaInBackground = (listIdToVerify: string) => {
      callMobileApi<{ list?: TodoList }>(API_ENDPOINTS.lists.get(listIdToVerify))
        .then(async (res) => {
          if (accountSwitchEpochRef.current !== resolveEpoch) return;
          const refreshedList = res.data?.list as TodoList | undefined;
          if (refreshedList) {
            queryClient.setQueryData(["list_meta", listIdToVerify], refreshedList);
            if (refreshedList.isArchived && !pendingDeepLinkListIdRef.current) {
              await recoverFromRemovedList(listIdToVerify);
            }
          }
        })
        .catch(async (e: any) => {
          if (accountSwitchEpochRef.current !== resolveEpoch) return;
          if (e?.response?.status === 403 || e?.response?.status === 404) {
            await recoverFromRemovedList(listIdToVerify);
          }
        });
    };

    try {
      if (!bypassCache) {
        const lastId = await getLastActiveListId();
        if (accountSwitchEpochRef.current !== resolveEpoch) return;
        if (lastId) {
          const cachedMeta = queryClient.getQueryData<TodoList>(["list_meta", lastId]);
          const cachedIsArchived = Boolean(cachedMeta?.isArchived);
          const hasCachedListData =
            !cachedIsArchived &&
            Boolean(
              cachedMeta ||
                queryClient.getQueryData(["todos", lastId]) ||
                queryClient
                  .getQueryData<TodoList[]>(["lists", "all"])
                  ?.some((l) => l.id === lastId && !l.isArchived)
            );
          if (hasCachedListData) {
            const resolved = pendingDeepLinkListIdRef.current ?? lastId;
            activeListIdRef.current = resolved;
            setActiveListId(resolved);
            setListLoading(false);
            if (!pendingDeepLinkListIdRef.current) {
              refreshListMetaInBackground(lastId);
            }
            return;
          }

          if (cachedIsArchived && !pendingDeepLinkListIdRef.current) {
            await setLastActiveListId(null);
            if (accountSwitchEpochRef.current !== resolveEpoch) return;
          } else {
            try {
              const res = await callMobileApi<{ list?: TodoList }>(API_ENDPOINTS.lists.get(lastId));
              if (accountSwitchEpochRef.current !== resolveEpoch) return;
              const fetchedList = res.data?.list as TodoList | undefined;
              if (fetchedList) {
                queryClient.setQueryData(["list_meta", lastId], fetchedList);
              }
              if (fetchedList?.isArchived && !pendingDeepLinkListIdRef.current) {
                await setLastActiveListId(null);
                if (accountSwitchEpochRef.current !== resolveEpoch) return;
              } else {
                const resolved = pendingDeepLinkListIdRef.current ?? lastId;
                activeListIdRef.current = resolved;
                setActiveListId(resolved);
                return;
              }
            } catch (e: any) {
              if (accountSwitchEpochRef.current !== resolveEpoch) return;
              if (e?.response?.status === 403 || e?.response?.status === 404) {
                await setLastActiveListId(null);
                if (accountSwitchEpochRef.current !== resolveEpoch) return;
              } else {
                // Keep lastId if offline/network error
                const resolved = pendingDeepLinkListIdRef.current ?? lastId;
                activeListIdRef.current = resolved;
                setActiveListId(resolved);
                return;
              }
            }
          }
        }

        const cachedLists = queryClient.getQueryData<TodoList[]>(["lists", "all"]);
        const firstActiveCached = cachedLists?.find((l) => !l.isArchived);
        if (firstActiveCached && !pendingDeepLinkListIdRef.current) {
          const cachedFirstId = firstActiveCached.id;
          activeListIdRef.current = cachedFirstId;
          setActiveListId(cachedFirstId);
          setListLoading(false);
          refreshListMetaInBackground(cachedFirstId);
          return;
        }
      }

      const id = await fetchOrCreateActiveListId();
      if (accountSwitchEpochRef.current !== resolveEpoch) return;
      // Deep link may have arrived while we were resolving.
      const resolved = pendingDeepLinkListIdRef.current ?? id;
      activeListIdRef.current = resolved;
      setActiveListId(resolved);
    } catch (e: any) {
      if (accountSwitchEpochRef.current !== resolveEpoch) return;
      console.error("Failed to resolve active list", e);
      if (!activeListIdRef.current) {
        setActiveListId(null);
        setListError(e.response?.data?.error || e.message || "Failed to load your lists.");
      }
    } finally {
      if (accountSwitchEpochRef.current === resolveEpoch) {
        setListLoading(false);
      }
    }
  }, [queryClient, recoverFromRemovedList]);

  // On sign-out, clear the active list during render (React's "adjust state when a
  // prop changes" pattern). Keep the pending deep link so post-login we reopen the
  // shared list.
  const [prevToken, setPrevToken] = useState(token);
  if (token !== prevToken) {
    setPrevToken(token);
    if (!token) {
      setActiveListId(null);
      setActiveTab("tasks");
      setListError(null);
      setListLoading(false);
    }
  }

  const { syncStatusText } = useMobileRealtimeSync({
    enabled: Boolean(token) && !isLoading,
    userId: user?.userId ?? null,
    activeListId,
    queryClient,
    onListRemoved: (removedListId, reasonCode) => {
      void recoverFromRemovedList(removedListId, {
        reasonCode,
        notifyUser: true,
        clearMatchingDeepLink: true,
      });
    },
    onSessionRevoked: () => {
      void verifyMobileSessionAfterRevoke();
    },
  });

  const isSignedIn = Boolean(token);
  const wasSignedInRef = useRef(false);
  const prevActiveUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    return () => {
      accountSwitchEpochRef.current += 1;
    };
  }, []);
  useEffect(() => {
    if (!isSignedIn) {
      accountSwitchEpochRef.current += 1;
      wasSignedInRef.current = false;
      prevActiveUserIdRef.current = null;
      activeListIdRef.current = null;
      tabHistoryRef.current = [];
      return;
    }
    const nextUserId = user?.userId ?? null;
    if (!wasSignedInRef.current) {
      accountSwitchEpochRef.current += 1;
      wasSignedInRef.current = true;
      prevActiveUserIdRef.current = nextUserId;
      void resolveActiveList();
      return;
    }
    if (nextUserId && prevActiveUserIdRef.current && nextUserId !== prevActiveUserIdRef.current) {
      const switchEpoch = ++accountSwitchEpochRef.current;
      prevActiveUserIdRef.current = nextUserId;
      pendingDeepLinkListIdRef.current = null;
      setPendingDeepLinkListId(null);
      activeListIdRef.current = null;
      setActiveListId(null);
      tabHistoryRef.current = [];
      setActiveTab("tasks");
      void (async () => {
        await queryClient.cancelQueries();
        if (accountSwitchEpochRef.current !== switchEpoch) return;
        queryClient.clear();
        await setLastActiveListId(null);
        if (accountSwitchEpochRef.current !== switchEpoch) return;
        await resolveActiveList({ bypassCache: true });
      })();
      return;
    }
    if (nextUserId && !prevActiveUserIdRef.current) {
      prevActiveUserIdRef.current = nextUserId;
    }
    // Token refreshed (e.g. silent refresh on app resume) while already signed in:
    // refresh cached data in the background without unmounting active screens or drafts.
    queryClient.invalidateQueries({ queryKey: ["lists"] });
    const currentListId = activeListIdRef.current;
    if (currentListId) {
      queryClient.invalidateQueries({ queryKey: ["todos", currentListId] });
      queryClient.invalidateQueries({ queryKey: ["list_meta", currentListId] });
    }
  }, [isSignedIn, token, user?.userId, resolveActiveList, queryClient, setPendingDeepLinkListId]);

  const selectOwnedOrOtherList = (id: string, options?: { stayOnListsTab?: boolean }) => {
    // Explicit user selection clears deep-link priority.
    setPendingDeepLinkListId(null);
    activeListIdRef.current = id;
    setActiveListId(id);
    if (!options?.stayOnListsTab) {
      handleTabSwitch("tasks");
    }
  };

  const goToMyLists = useCallback(async () => {
    setPendingDeepLinkListId(null);
    setActiveTab((prev) => {
      if (prev !== "lists") {
        tabHistoryRef.current = pushTabHistory(tabHistoryRef.current, prev, "lists");
      }
      return "lists";
    });
    try {
      const id = await fetchOrCreateActiveListId();
      activeListIdRef.current = id;
      setActiveListId(id);
      queryClient.invalidateQueries({ queryKey: ["lists"] });
    } catch (e) {
      console.error("Failed to return to owned lists", e);
    }
  }, [queryClient, setPendingDeepLinkListId]);

  // First launch on a fresh install: show the welcome tour over the signed-out screen,
  // before sign-in. Once it is skipped or finished it is settled for good, so it does not
  // come back after sign-in, after sign-out, or for upgrades that already saw What's New.
  const [showSignedOutWelcome, setShowSignedOutWelcome] = useState(false);
  useEffect(() => {
    if (isLoading || token) return;
    let cancelled = false;
    void shouldShowWelcomeTutorial().then((show) => {
      if (!cancelled && show) setShowSignedOutWelcome(true);
    });
    return () => {
      cancelled = true;
    };
  }, [isLoading, token]);
  const handleCompleteSignedOutWelcome = useCallback(async () => {
    // New installs see only the tour, so this also marks the current What's New as seen.
    await completeWelcomeForNewInstall();
    setShowSignedOutWelcome(false);
  }, []);

  const [showWelcome, setShowWelcome] = useState(false);
  const [showChangelog, setShowChangelog] = useState(false);
  const pendingChangelogSeenRef = useRef(false);
  const pendingWelcomeCompleteRef = useRef(false);

  const isAuthenticatedShellReady = Boolean(token) && !isLoading && !listLoading && Boolean(activeListId);

  const openChangelogIfNeeded = useCallback(async () => {
    if (!(await isChangelogSettled())) {
      setShowChangelog(true);
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticatedShellReady) return;
    let cancelled = false;
    async function checkFirstRunModals() {
      // The welcome tour normally runs on the signed-out screen. This is a fallback for
      // new installs that reach the main app without seeing it (for example, a restored
      // session). New installs see only the tour; upgrades see only What's New.
      // Both helpers handle their own storage errors.
      if (await shouldShowWelcomeTutorial()) {
        if (!cancelled) setShowWelcome(true);
        return;
      }
      if (!cancelled) {
        await openChangelogIfNeeded();
      }
    }
    void checkFirstRunModals();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticatedShellReady, openChangelogIfNeeded]);

  useEffect(() => {
    return () => {
      if (pendingChangelogSeenRef.current) {
        pendingChangelogSeenRef.current = false;
        void markChangelogSeen();
      }
      if (pendingWelcomeCompleteRef.current) {
        pendingWelcomeCompleteRef.current = false;
        void completeWelcomeForNewInstall();
      }
    };
  }, []);

  const handleCompleteWelcome = async () => {
    // Close the modal first; on iOS, wait for Modal.onDismiss so soft-ask modals never
    // collide with the dismissing modal transition.
    setShowWelcome(false);
    if (Platform.OS === "ios") {
      pendingWelcomeCompleteRef.current = true;
      return;
    }
    // Marks the current What's New as seen too, so it does not follow the tour.
    await completeWelcomeForNewInstall();
  };

  const handleWelcomeDismissed = () => {
    if (!pendingWelcomeCompleteRef.current) return;
    pendingWelcomeCompleteRef.current = false;
    void completeWelcomeForNewInstall();
  };

  const handleDismissChangelog = async () => {
    // Close the modal first; on iOS, wait for Modal.onDismiss so soft-ask modals never
    // collide with the dismissing modal transition.
    setShowChangelog(false);
    if (Platform.OS === "ios") {
      pendingChangelogSeenRef.current = true;
      return;
    }
    await markChangelogSeen();
  };

  const handleChangelogDismissed = () => {
    if (!pendingChangelogSeenRef.current) return;
    pendingChangelogSeenRef.current = false;
    void markChangelogSeen();
  };

  const handleTestLogin = async () => {
    if (!DEV_TEST_AUTH_ENABLED) return;
    setTestLoginError(null);
    try {
      await loginWithTestAccount();
    } catch (e: any) {
      setTestLoginError(e?.response?.data?.error || e?.message || "Test sign in failed.");
    }
  };

  const handleAddTestAccount = async () => {
    if (!DEV_TEST_AUTH_ENABLED) return;
    setTestLoginError(null);
    try {
      await addTestAccount();
    } catch (e: any) {
      setTestLoginError(e?.response?.data?.error || e?.message || "Test sign in failed.");
    }
  };

  if (isLoading) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.bg }]}>
        <ActivityIndicator color={theme.accent} size="large" />
        <Text style={[styles.loadingText, { color: theme.textMuted, marginTop: 12 }]}>Loading sYnX...</Text>
      </View>
    );
  }

  if (!token) {
    if (needsAccountSelection) {
      return (
        <SafeAreaView
          testID="mobile-account-select-screen"
          style={[styles.centered, { backgroundColor: theme.bg }]}
        >
          <Text style={[styles.title, { color: theme.textPrimary }]}>Choose an account</Text>
          <Text style={[styles.subtitle, { color: theme.textMuted }]} maxFontSizeMultiplier={1.4}>
            Select which signed-in account to continue with.
          </Text>
          <View style={styles.accountSelectList}>
            {accounts.map((acc) => {
              const isSwitching = switchingAccountId === acc.userId;
              return (
                <TouchableOpacity
                  key={acc.userId}
                  testID={`select-account-btn-${acc.userId}`}
                  disabled={switchingAccountId !== null}
                  style={[
                    styles.accountSelectCard,
                    { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                  ]}
                  onPress={async () => {
                    if (switchingAccountId !== null) return;
                    setSwitchingAccountId(acc.userId);
                    try {
                      const result = await switchAccount(acc.userId);
                      if (!result.ok) {
                        showError(result.message);
                      }
                    } catch (e: unknown) {
                      const msg =
                        e instanceof Error && e.message ? e.message : "Failed to switch accounts.";
                      showError(msg);
                    } finally {
                      setSwitchingAccountId(null);
                    }
                  }}
                  accessibilityRole="button"
                >
                  <View style={styles.accountSelectInfo}>
                    <Text
                      style={[styles.accountSelectName, { color: theme.textPrimary }]}
                      numberOfLines={1}
                    >
                      {acc.displayName?.trim() || acc.email}
                    </Text>
                    <Text
                      style={[styles.accountSelectEmail, { color: theme.textMuted }]}
                      numberOfLines={1}
                    >
                      {acc.email}
                    </Text>
                  </View>
                  {isSwitching ? (
                    <ActivityIndicator size="small" color={theme.accent} />
                  ) : (
                    <Text style={[styles.accountSelectAction, { color: theme.accent }]}>
                      Continue
                    </Text>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
          {accounts.length < MAX_MOBILE_ACCOUNTS ? (
            <>
              <TouchableOpacity
                testID="select-add-account-btn"
                style={[
                  styles.testLoginBtn,
                  { borderColor: theme.cardBorder, backgroundColor: theme.surface, width: "100%", maxWidth: 360 },
                ]}
                onPress={addAccount}
                accessibilityRole="button"
              >
                <Text style={[styles.testLoginBtnText, { color: theme.textPrimary }]}>
                  Add Another Account
                </Text>
              </TouchableOpacity>
              {DEV_TEST_AUTH_ENABLED ? (
                <TouchableOpacity
                  testID="select-add-test-account-btn"
                  style={[
                    styles.testLoginBtn,
                    { borderColor: theme.cardBorder, backgroundColor: theme.surface, width: "100%", maxWidth: 360 },
                  ]}
                  onPress={handleAddTestAccount}
                  accessibilityRole="button"
                >
                  <Text style={[styles.testLoginBtnText, { color: theme.textPrimary }]}>
                    Add Test Account
                  </Text>
                </TouchableOpacity>
              ) : null}
            </>
          ) : null}
          <TouchableOpacity
            testID="select-sign-out-all-btn"
            style={[
              styles.testLoginBtn,
              { borderColor: theme.danger, backgroundColor: "transparent", width: "100%", maxWidth: 360, marginTop: 16 },
            ]}
            onPress={() => {
              void confirmSignOutWithDraftWarning({
                all: true,
                onConfirm: () => logoutAll(),
                onNoDrafts: () => logoutAll(),
              });
            }}
            accessibilityRole="button"
          >
            <Text style={[styles.testLoginBtnText, { color: theme.danger }]}>
              Sign Out of All Accounts
            </Text>
          </TouchableOpacity>
        </SafeAreaView>
      );
    }

    return (
      <SafeAreaView style={[styles.centered, { backgroundColor: theme.bg }]}>
        <Text style={[styles.title, { color: theme.textPrimary }]}>sYnX</Text>
        <Text style={[styles.subtitle, { color: theme.textMuted }]} maxFontSizeMultiplier={1.4}>
          {pendingDeepLinkListId
            ? "Sign in to open this shared list."
            : "Sync your tasks. Execute your day."}
        </Text>
        <TouchableOpacity style={[styles.loginBtn, { backgroundColor: theme.accent }]} onPress={login}>
          <Text style={styles.loginBtnText}>Sign In with sYnID</Text>
        </TouchableOpacity>
        {DEV_TEST_AUTH_ENABLED ? (
          <>
            <TouchableOpacity
              testID="dev-test-login-button"
              style={[
                styles.testLoginBtn,
                { borderColor: theme.cardBorder, backgroundColor: theme.surface },
              ]}
              onPress={handleTestLogin}
              accessibilityRole="button"
              accessibilityLabel="Test Sign In"
            >
              <Text style={[styles.testLoginBtnText, { color: theme.textPrimary }]}>
                Test Sign In
              </Text>
            </TouchableOpacity>
            {testLoginError ? (
              <Text style={[styles.testLoginError, { color: theme.danger }]}>
                {testLoginError}
              </Text>
            ) : null}
          </>
        ) : null}
        <WelcomeTutorialModal
          visible={showSignedOutWelcome}
          onComplete={handleCompleteSignedOutWelcome}
        />
      </SafeAreaView>
    );
  }

  if (listLoading || !activeListId) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.bg }]}>
        {listError ? (
          <>
            <Text style={[styles.subtitle, { color: theme.textMuted }]}>{listError}</Text>
            <TouchableOpacity style={[styles.loginBtn, { backgroundColor: theme.accent }]} onPress={() => void resolveActiveList()}>
              <Text style={styles.loginBtnText}>Retry</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <ActivityIndicator color={theme.accent} size="large" />
            <Text style={[styles.loadingText, { color: theme.textMuted, marginTop: 12 }]}>Loading your lists...</Text>
          </>
        )}
      </View>
    );
  }

  const showTasksOrListsShell = activeTab === "tasks" || activeTab === "lists";
  const listsSidebarWidth = Math.min(340, Math.max(260, width * 0.34));

  // Soft-ask / silent token refresh only once the authenticated main shell is up
  // (not over login or list-loading). PushPromptProvider waits for welcome + What's New.
  return (
    <PushPromptProvider enabled>
      <View style={[styles.container, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
        <NativeUpdateBanner />
        <ScreenContainer style={styles.content} maxWidth={840} expandForTwoPane={isTwoPane}>
          {showTasksOrListsShell && (
            <View style={[styles.twoPaneShell, isTwoPane && styles.twoPaneShellRow]}>
              {isTwoPane || activeTab === "lists" ? (
                <View
                  key="lists-pane"
                  testID={isTwoPane ? "two-pane-lists-sidebar" : undefined}
                  style={
                    isTwoPane
                      ? [
                          styles.listsSidebarPane,
                          {
                            width: listsSidebarWidth,
                            paddingRight: paneGap / 2,
                            marginRight: paneGap / 2,
                            borderRightColor: theme.cardBorder,
                          },
                        ]
                      : styles.tasksMainPane
                  }
                >
                  <ListsScreen
                    activeListId={activeListId}
                    isTwoPane={isTwoPane}
                    hasActiveTimer={runningTimers.length > 0}
                    activeSmartView={activeSmartView}
                    onSelectSmartView={(kind) => {
                      if (kind !== null) setActiveTimeInsights(false);
                      setActiveSmartView(kind);
                    }}
                    activeTimeInsights={activeTimeInsights}
                    onSelectTimeInsights={(active) => {
                      if (active) setActiveSmartView(null);
                      setActiveTimeInsights(active);
                    }}
                    onSelectList={
                      isTwoPane
                        ? (id, opts) => {
                            setActiveSmartView(null);
                            setActiveTimeInsights(false);
                            selectOwnedOrOtherList(id, {
                              ...opts,
                              stayOnListsTab: opts?.stayOnListsTab ?? true,
                            });
                          }
                        : selectOwnedOrOtherList
                    }
                    onSelectTask={(listId, taskId) => {
                      setActiveSmartView(null);
                      setActiveTimeInsights(false);
                      selectOwnedOrOtherList(listId);
                      setOpenTaskRequest({ id: Date.now(), listId, taskId });
                    }}
                    pickPinnedListRequestId={pickPinnedListRequest}
                    onPickPinnedListHandled={clearPickPinnedListRequest}
                    searchQueryRequest={listsSearchQueryRequest}
                    onSearchQueryRequestHandled={clearListsSearchQueryRequest}
                    newListRequestId={newListRequestId}
                    onNewListRequestHandled={clearNewListRequest}
                    showArchivedRequestId={showArchivedRequestId}
                    onShowArchivedRequestHandled={clearShowArchivedRequest}
                  />
                </View>
              ) : null}
              {isTwoPane || activeTab === "tasks" ? (
                <View key="tasks-pane" style={styles.tasksMainPane}>
                  {isTwoPane && activeTimeInsights ? (
                    <TimeInsightsPane
                      onSelectList={(listId) => {
                        setActiveTimeInsights(false);
                        selectOwnedOrOtherList(listId, { stayOnListsTab: true });
                      }}
                    />
                  ) : isTwoPane && activeSmartView ? (
                    <>
                      <SmartViewPane
                        kind={activeSmartView}
                        tasks={smartViewGroups[activeSmartView]}
                        subtasksByParentId={subtasksByParentId}
                        isLoading={smartViewsLoading}
                        nowMs={smartViewNowMs}
                        timeZone={smartViewTimeZone}
                        onSelectList={(listId) => {
                          setActiveSmartView(null);
                          selectOwnedOrOtherList(listId, { stayOnListsTab: true });
                        }}
                        onToggleComplete={(task) => void toggleSmartComplete(task)}
                        onEditTask={(task) => setEditingSmartTask(task)}
                        onToggleTimer={(task) => void toggleSmartTimer(task)}
                        onRescheduleOverdue={(target) => void rescheduleSmartOverdue(target)}
                        isReschedulingOverdue={isReschedulingOverdue}
                        onQuickSchedule={(task, target) => void quickScheduleTask(task, target)}
                        quickSchedulingIds={quickSchedulingIds}
                        availableLists={availableSmartViewLists}
                        hasActiveTimer={runningTimers.length > 0}
                      />
                      <TaskModal
                        visible={!!editingSmartTask}
                        isEditing
                        isSubtask={Boolean(editingSmartTask?.parentId)}
                        taskId={editingSmartTask?.id}
                        currentListId={editingSmartTask?.listId}
                        availableLists={availableSmartViewLists}
                        initialText={editingSmartTask?.text}
                        initialPriority={
                          (editingSmartTask?.priority as PriorityLevel) ?? "none"
                        }
                        initialRecurrence={
                          (editingSmartTask?.recurrence as RecurrencePattern) ?? "none"
                        }
                        initialDurationMinutes={
                          editingSmartTask?.durationMinutes ?? null
                        }
                        initialReminderAt={editingSmartTask?.reminderAt ?? undefined}
                        onClose={() => setEditingSmartTask(null)}
                        onSave={async (updated, editMeta) => {
                          if (!editingSmartTask) return;
                          const payload = editMeta ? editMeta.payload : updated;
                          await saveSmartEditedTask(
                            editingSmartTask,
                            payload as Record<string, unknown>
                          );
                        }}
                      />
                    </>
                  ) : (
                    <TasksScreen
                      listId={activeListId}
                      hasActiveTimer={runningTimers.length > 0}
                      newTaskRequestId={
                        newTaskRequest && (!newTaskRequest.listId || newTaskRequest.listId === activeListId)
                          ? newTaskRequest.id
                          : undefined
                      }
                      newTaskPrefill={
                        newTaskRequest && (!newTaskRequest.listId || newTaskRequest.listId === activeListId)
                          ? newTaskRequest.prefill
                          : undefined
                      }
                      onNewTaskRequestHandled={clearNewTaskRequest}
                      openTaskRequest={
                        openTaskRequest && openTaskRequest.listId === activeListId
                          ? {
                              id: openTaskRequest.id,
                              taskId: openTaskRequest.taskId,
                              ...(openTaskRequest.complete ? { complete: true } : {}),
                            }
                          : undefined
                      }
                      onOpenTaskRequestHandled={clearOpenTaskRequest}
                      onGoToMyLists={goToMyLists}
                      onSwitchLists={isTwoPane ? undefined : () => handleTabSwitch("lists")}
                    />
                  )}
                </View>
              ) : null}
            </View>
          )}
          {activeTab === "calendar" && (
            <CalendarScreen
              listId={activeListId}
              unscheduledCount={smartViewCounts.unscheduled}
              onOpenUnscheduled={() => {
                setActiveTimeInsights(false);
                setActiveSmartView("unscheduled");
                handleTabSwitch("lists");
              }}
              initialDateRequest={calendarDateRequest}
              onInitialDateRequestHandled={clearCalendarDateRequest}
            />
          )}
          {activeTab === "settings" && (
            <SettingsScreen
              onDirtyChange={setSettingsDirty}
              onRegisterActions={setSettingsActions}
              resetToHubSignal={settingsResetCount}
              sectionRequest={settingsSectionRequest}
              onSectionRequestHandled={clearSettingsSectionRequest}
            />
          )}
        </ScreenContainer>

        <StickyActiveTimerBar<SmartViewTask & { startedAt: number }>
          runningTimers={runningTimers}
          onComplete={(task) => void toggleSmartComplete(task)}
          onStop={(task) => void toggleSmartTimer(task)}
          onOpenTask={(task) => {
            setActiveSmartView(null);
            setActiveTimeInsights(false);
            selectOwnedOrOtherList(task.listId);
            setOpenTaskRequest({ id: Date.now(), listId: task.listId, taskId: task.id });
          }}
        />

        <ForgottenTimerModal />

        <WelcomeTutorialModal
          visible={showWelcome}
          onComplete={handleCompleteWelcome}
          onDismiss={handleWelcomeDismissed}
        />
        <ChangelogModal
          visible={showChangelog}
          onClose={handleDismissChangelog}
          onDismiss={handleChangelogDismissed}
        />

        <FloatingTabBar
          activeTab={activeTab}
          onTabChange={handleTabSwitch}
          settingsBadge={shouldShowSettingsUpdateBadge({
            isUpdatePending: updateState.isUpdatePending,
            isNativeUpdateRequired: updateState.nativeUpdate.isUpdateRequired,
          })}
        />

        <ChristmasSnowOverlay
          active={Boolean(festiveAnimationsActive)}
          paused={!isAppActive}
        />

        {syncStatusText ? (
          <View
            pointerEvents="none"
            testID="mobile-sync-status-pill"
            accessibilityLiveRegion="polite"
            style={[
              styles.syncStatusPill,
              {
                bottom: insets.bottom + 84,
                backgroundColor: theme.cardBg,
                borderColor: theme.cardBorder,
              },
            ]}
          >
            <Text style={[styles.syncStatusText, { color: theme.textMuted }]}>
              {syncStatusText}
            </Text>
          </View>
        ) : null}
      </View>
    </PushPromptProvider>
  );
};

export const BottomTabNavigator: React.FC = () => {
  return <MainAppContent />;
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
  },
  twoPaneShell: {
    flex: 1,
  },
  twoPaneShellRow: {
    flexDirection: "row",
  },
  listsSidebarPane: {
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  tasksMainPane: {
    flex: 1,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  title: {
    fontSize: typography.display,
    fontWeight: "800",
    marginBottom: 8,
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: typography.md,
    textAlign: "center",
    marginBottom: 24,
  },
  loginBtn: {
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 16,
    elevation: 4,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
  },
  loginBtnText: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "700",
  },
  testLoginBtn: {
    marginTop: 12,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 14,
    borderWidth: 1,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  testLoginBtnText: {
    fontSize: 15,
    fontWeight: "600",
  },
  testLoginError: {
    marginTop: 10,
    fontSize: 13,
    textAlign: "center",
  },
  loadingText: {
    fontSize: 15,
    fontWeight: "500",
  },
  accountSelectList: {
    width: "100%",
    maxWidth: 360,
    gap: 10,
    marginBottom: 8,
  },
  accountSelectCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
  },
  accountSelectInfo: {
    flex: 1,
  },
  accountSelectName: {
    fontSize: 15,
    fontWeight: "700",
  },
  accountSelectEmail: {
    fontSize: 12,
    marginTop: 2,
  },
  accountSelectAction: {
    fontSize: 13,
    fontWeight: "700",
  },
  syncStatusPill: {
    position: "absolute",
    alignSelf: "center",
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    zIndex: 20,
  },
  syncStatusText: {
    fontSize: 12,
    fontWeight: "600",
  },
});

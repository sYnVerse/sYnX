import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { StickyActiveTimerBar } from '../components/StickyActiveTimerBar';
import { ForgottenTimerModal } from '../components/ForgottenTimerModal';
import { ScreenContainer } from '../components/ScreenContainer';
import { NativeUpdateBanner } from '../components/NativeUpdateBanner';
import { ChangelogModal } from '../components/ChangelogModal';
import { WelcomeTutorialModal } from '../components/WelcomeTutorialModal';
import { ChristmasSnowOverlay } from '../components/ChristmasSnowOverlay';
import { PushPromptProvider } from '../context/PushPromptContext';
import { useSmartViews } from '../hooks/useSmartViews';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { callMobileApi } from '../api/callMobileApi';
import { DEV_TEST_AUTH_ENABLED } from '../api/devTestAuth';
import {
  clearAllActiveTimerNotifications,
  syncActiveTimerNotifications,
} from '../services/activeTimerNotification';
import {
  completeWelcomeForNewInstall,
  shouldShowWelcomeTutorial,
} from '../services/welcomeTutorial';
import { isChangelogSettled, markChangelogSeen } from '../services/changelogSeen';
import { useMainAppRealtimeSync } from '../hooks/useGoogleTasksMobileIntegration';
import { showAppAlert } from '../utils/appAlert';
import { getErrorMessage } from '../utils/feedback';
import {
  API_ENDPOINTS,
  shouldShowSettingsUpdateBadge,
  type SmartViewKind,
  type SmartViewTask,
  type TodoList,
} from '../shared';
import { AccountSelectionGate, ListErrorGate, LoadingGate, SignedOutGate } from './AuthGates';
import {
  isTabRouteName,
  navigateToTab,
  navigationRef,
  type RootTabParamList,
  type TabRouteName,
} from './navigationRoutes';
import {
  CalendarTabScreen,
  ListsTabScreen,
  NavigationTabBar,
  NavigatorShellContext,
  SettingsTabScreen,
  TasksTabScreen,
  useUnsavedSettingsBackGuard,
  type NavigatorShellContextValue,
} from './TabShellScreens';
import { fetchOrCreateActiveListId, useActiveListResolution } from './useActiveListResolution';
import { useDeepLinkRouting } from './useDeepLinkRouting';
import { useUpdatePrompts, type SettingsDirtyActions } from './useUpdatePrompts';

export { navigationRef, type RootTabParamList, type TabRouteName } from './navigationRoutes';

const Tab = createBottomTabNavigator<RootTabParamList>();

export interface BottomTabNavigatorProps {
  onNavigationReady?: () => void;
}

function useFirstRunModals(options: {
  isLoading: boolean;
  token: string | null;
  isShellReady: boolean;
}) {
  const { isLoading, token, isShellReady } = options;
  const [showSignedOutWelcome, setShowSignedOutWelcome] = useState(false);
  const [showWelcome, setShowWelcome] = useState(false);
  const [showChangelog, setShowChangelog] = useState(false);
  const pendingChangelogSeenRef = useRef(false);
  const pendingWelcomeCompleteRef = useRef(false);

  useEffect(() => {
    if (isLoading || token) return undefined;
    let cancelled = false;
    void shouldShowWelcomeTutorial().then((show) => {
      if (!cancelled && show) setShowSignedOutWelcome(true);
    });
    return () => {
      cancelled = true;
    };
  }, [isLoading, token]);

  useEffect(() => {
    if (!isShellReady) return undefined;
    let cancelled = false;
    const check = async () => {
      if (await shouldShowWelcomeTutorial()) {
        if (!cancelled) setShowWelcome(true);
        return;
      }
      if (!cancelled && !(await isChangelogSettled())) {
        setShowChangelog(true);
      }
    };
    void check();
    return () => {
      cancelled = true;
    };
  }, [isShellReady]);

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

  const handleCompleteSignedOutWelcome = useCallback(async () => {
    await completeWelcomeForNewInstall();
    setShowSignedOutWelcome(false);
  }, []);

  const handleCompleteWelcome = useCallback(async () => {
    setShowWelcome(false);
    if (Platform.OS === 'ios') {
      pendingWelcomeCompleteRef.current = true;
      return;
    }
    await completeWelcomeForNewInstall();
  }, []);

  const handleWelcomeDismissed = useCallback(() => {
    if (!pendingWelcomeCompleteRef.current) return;
    pendingWelcomeCompleteRef.current = false;
    void completeWelcomeForNewInstall();
  }, []);

  const handleDismissChangelog = useCallback(async () => {
    setShowChangelog(false);
    if (Platform.OS === 'ios') {
      pendingChangelogSeenRef.current = true;
      return;
    }
    await markChangelogSeen();
  }, []);

  const handleChangelogDismissed = useCallback(() => {
    if (!pendingChangelogSeenRef.current) return;
    pendingChangelogSeenRef.current = false;
    void markChangelogSeen();
  }, []);

  return {
    showSignedOutWelcome,
    handleCompleteSignedOutWelcome,
    showWelcome,
    handleCompleteWelcome,
    handleWelcomeDismissed,
    showChangelog,
    handleDismissChangelog,
    handleChangelogDismissed,
  };
}

function isLeavingSettingsOnPhone(
  isTwoPane: boolean,
  fromTab: TabRouteName,
  toTab: TabRouteName,
): boolean {
  if (isTwoPane) return false;
  if (fromTab !== 'settings') return false;
  return toTab !== 'settings';
}

function promptUnsavedSettings(options: { actions: SettingsDirtyActions; proceed: () => void }) {
  showAppAlert(
    'Unsaved Settings',
    'You have unsaved setting changes. Would you like to save or discard your changes?',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          options.actions.reset();
          options.proceed();
        },
      },
      {
        text: 'Save',
        onPress: async () => {
          if (await options.actions.save()) options.proceed();
        },
      },
    ],
  );
}

function SyncStatusPill(props: {
  text: string | null;
  bottom: number;
  backgroundColor: string;
  borderColor: string;
  color: string;
}) {
  if (!props.text) return null;
  return (
    <View
      pointerEvents="none"
      testID="mobile-sync-status-pill"
      accessibilityLiveRegion="polite"
      style={[
        styles.syncStatusPill,
        {
          bottom: props.bottom,
          backgroundColor: props.backgroundColor,
          borderColor: props.borderColor,
        },
      ]}
    >
      <Text style={[styles.syncStatusText, { color: props.color }]}>{props.text}</Text>
    </View>
  );
}

interface NavigatorShellValueParams {
  activeTab: TabRouteName;
  activeListId: string | null;
  width: number;
  isTwoPane: boolean;
  paneGap: number;
  runningTimersCount: number;
  activeSmartView: SmartViewKind | null;
  setActiveSmartView: Dispatch<SetStateAction<SmartViewKind | null>>;
  activeTimeInsights: boolean;
  setActiveTimeInsights: Dispatch<SetStateAction<boolean>>;
  selectOwnedOrOtherList: (id: string, opts?: { stayOnListsTab?: boolean }) => void;
  clearListsSubViews: () => void;
  deepLinks: ReturnType<typeof useDeepLinkRouting>;
  handleTabSwitch: (targetTab: TabRouteName) => void;
  switchToTab: (targetTab: TabRouteName, options?: { resetHistory?: boolean }) => void;
  smartViews: ReturnType<typeof useSmartViews>;
  availableSmartViewLists: { id: string; name: string }[];
  editingSmartTask: SmartViewTask | null;
  setEditingSmartTask: Dispatch<SetStateAction<SmartViewTask | null>>;
  goToMyLists: () => Promise<void>;
  setSettingsDirty: Dispatch<SetStateAction<boolean>>;
  setSettingsActions: Dispatch<SetStateAction<SettingsDirtyActions | null>>;
  settingsResetCount: number;
}

function useSmartViewShellFields(params: {
  smartViews: ReturnType<typeof useSmartViews>;
  availableSmartViewLists: { id: string; name: string }[];
  editingSmartTask: SmartViewTask | null;
  setEditingSmartTask: Dispatch<SetStateAction<SmartViewTask | null>>;
}) {
  const { smartViews, availableSmartViewLists, editingSmartTask, setEditingSmartTask } = params;
  return useMemo(
    () => ({
      smartViewGroups: smartViews.groups,
      subtasksByParentId: smartViews.subtasksByParentId,
      smartViewsLoading: smartViews.isLoading,
      smartViewNowMs: smartViews.nowMs,
      smartViewTimeZone: smartViews.timeZone,
      unscheduledCount: smartViews.counts.unscheduled,
      onToggleSmartComplete: (task: SmartViewTask) => void smartViews.toggleComplete(task),
      onToggleSmartTimer: (task: SmartViewTask) => void smartViews.toggleTimer(task),
      onRescheduleOverdue: (target: Parameters<typeof smartViews.rescheduleOverdue>[0]) =>
        void smartViews.rescheduleOverdue(target),
      isReschedulingOverdue: smartViews.isReschedulingOverdue,
      onQuickSchedule: (
        task: SmartViewTask,
        target: Parameters<typeof smartViews.quickScheduleTask>[1],
      ) => void smartViews.quickScheduleTask(task, target),
      quickSchedulingIds: smartViews.quickSchedulingIds,
      availableSmartViewLists,
      editingSmartTask,
      setEditingSmartTask,
      onSaveSmartEditedTask: async (
        task: SmartViewTask,
        payload: Parameters<typeof smartViews.saveEditedTask>[1],
      ) => {
        await smartViews.saveEditedTask(task, payload);
      },
    }),
    [availableSmartViewLists, editingSmartTask, setEditingSmartTask, smartViews],
  );
}

function useNavigatorShellValue(params: NavigatorShellValueParams): NavigatorShellContextValue {
  const {
    activeTab,
    activeListId,
    width,
    isTwoPane,
    paneGap,
    runningTimersCount,
    activeSmartView,
    setActiveSmartView,
    activeTimeInsights,
    setActiveTimeInsights,
    selectOwnedOrOtherList,
    clearListsSubViews,
    deepLinks,
    handleTabSwitch,
    switchToTab,
    smartViews,
    availableSmartViewLists,
    editingSmartTask,
    setEditingSmartTask,
    goToMyLists,
    setSettingsDirty,
    setSettingsActions,
    settingsResetCount,
  } = params;

  const smartViewFields = useSmartViewShellFields({
    smartViews,
    availableSmartViewLists,
    editingSmartTask,
    setEditingSmartTask,
  });

  return useMemo<NavigatorShellContextValue>(
    () => ({
      activeTab,
      activeListId: activeListId ?? '',
      width,
      isTwoPane,
      paneGap,
      hasActiveTimer: runningTimersCount > 0,
      activeSmartView,
      onSelectSmartView: setActiveSmartView,
      activeTimeInsights,
      onSelectTimeInsights: setActiveTimeInsights,
      selectOwnedOrOtherList,
      onOpenTaskFromLists: (listId, taskId) => {
        clearListsSubViews();
        selectOwnedOrOtherList(listId);
        deepLinks.setOpenTaskRequest({ id: Date.now(), listId, taskId });
      },
      pickWidgetListRequest: deepLinks.pickWidgetListRequest,
      clearPickWidgetListRequest: deepLinks.clearPickWidgetListRequest,
      listsSearchQueryRequest: deepLinks.listsSearchQueryRequest,
      clearListsSearchQueryRequest: deepLinks.clearListsSearchQueryRequest,
      newListRequestId: deepLinks.newListRequestId,
      clearNewListRequest: deepLinks.clearNewListRequest,
      onCreateNewList: () => {
        clearListsSubViews();
        handleTabSwitch('lists');
        deepLinks.requestNewListDeferred();
      },
      showArchivedRequestId: deepLinks.showArchivedRequestId,
      clearShowArchivedRequest: deepLinks.clearShowArchivedRequest,
      ...smartViewFields,
      newTaskRequest: deepLinks.newTaskRequest,
      clearNewTaskRequest: deepLinks.clearNewTaskRequest,
      openTaskRequest: deepLinks.openTaskRequest,
      clearOpenTaskRequest: deepLinks.clearOpenTaskRequest,
      onGoToMyLists: goToMyLists,
      handleTabSwitch,
      calendarDateRequest: deepLinks.calendarDateRequest,
      clearCalendarDateRequest: deepLinks.clearCalendarDateRequest,
      onOpenUnscheduled: () => {
        setActiveTimeInsights(false);
        setActiveSmartView('unscheduled');
        switchToTab('lists');
      },
      setSettingsDirty,
      setSettingsActions,
      settingsResetCount,
      settingsSectionRequest: deepLinks.settingsSectionRequest,
      clearSettingsSectionRequest: deepLinks.clearSettingsSectionRequest,
    }),
    [
      activeListId,
      activeSmartView,
      activeTab,
      activeTimeInsights,
      clearListsSubViews,
      deepLinks,
      goToMyLists,
      handleTabSwitch,
      isTwoPane,
      paneGap,
      runningTimersCount,
      selectOwnedOrOtherList,
      setActiveSmartView,
      setActiveTimeInsights,
      setSettingsActions,
      setSettingsDirty,
      settingsResetCount,
      smartViewFields,
      switchToTab,
      width,
    ],
  );
}

const MainAppContent: React.FC<BottomTabNavigatorProps> = ({ onNavigationReady }) => {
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
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { width, isTwoPane, paneGap } = useResponsiveLayout();

  const [activeTab, setActiveTab] = useState<TabRouteName>('tasks');
  const activeTabRef = useRef<TabRouteName>(activeTab);
  const [settingsResetCount, setSettingsResetCount] = useState(0);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [settingsActions, setSettingsActions] = useState<SettingsDirtyActions | null>(null);
  const [activeSmartView, setActiveSmartView] = useState<SmartViewKind | null>(null);
  const [activeTimeInsights, setActiveTimeInsights] = useState(false);
  const [editingSmartTask, setEditingSmartTask] = useState<SmartViewTask | null>(null);
  const [testLoginError, setTestLoginError] = useState<string | null>(null);
  const clearListsSubViews = useCallback(() => {
    setActiveSmartView(null);
    setActiveTimeInsights(false);
  }, []);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const invalidateTabData = useCallback(
    (tab: TabRouteName, currentListId: string | null) => {
      if (tab === 'lists') {
        void queryClient.invalidateQueries({ queryKey: ['lists'] });
        return;
      }
      if ((tab === 'tasks' || tab === 'calendar') && currentListId) {
        void queryClient.invalidateQueries({ queryKey: ['todos', currentListId] });
        void queryClient.invalidateQueries({ queryKey: ['list_meta', currentListId] });
      }
    },
    [queryClient],
  );

  const resetTabToTasks = useCallback(() => {
    clearListsSubViews();
    activeTabRef.current = 'tasks';
    setActiveTab('tasks');
    if (navigationRef.isReady()) {
      navigationRef.resetRoot({ index: 0, routes: [{ name: 'tasks' }] });
    }
  }, [clearListsSubViews]);

  const listState = useActiveListResolution({
    token,
    userId: user?.userId,
    queryClient,
    showToast,
    onAccountSwitched: resetTabToTasks,
  });

  const {
    activeListId,
    activeListIdRef,
    listLoading,
    setListLoading,
    listError,
    setListError,
    pendingDeepLinkListId,
    setPendingDeepLinkListId,
    commitActiveListId,
    recoverFromRemovedList,
    resolveActiveList,
    clearForSignOut,
  } = listState;

  const [prevToken, setPrevToken] = useState(token);
  if (token !== prevToken) {
    setPrevToken(token);
    if (!token) {
      clearForSignOut();
      setActiveTab('tasks');
      clearListsSubViews();
    }
  }

  const applyTabTransition = useCallback(
    (nextTab: TabRouteName) => {
      if (isLeavingSettingsOnPhone(isTwoPane, activeTabRef.current, nextTab)) {
        setSettingsResetCount((c) => c + 1);
      }
      if (!isTwoPane && nextTab !== 'lists') clearListsSubViews();
      activeTabRef.current = nextTab;
      setActiveTab(nextTab);
      invalidateTabData(nextTab, activeListIdRef.current);
    },
    [activeListIdRef, clearListsSubViews, invalidateTabData, isTwoPane],
  );

  const switchToTab = useCallback(
    (targetTab: TabRouteName, options?: { resetHistory?: boolean }) => {
      navigateToTab({
        tab: targetTab,
        resetHistory: options?.resetHistory,
        onBeforeNavigate: applyTabTransition,
      });
    },
    [applyTabTransition],
  );
  const switchToTabRef = useRef(switchToTab);
  useLayoutEffect(() => {
    switchToTabRef.current = switchToTab;
  });

  const applyDeepLinkedList = useCallback(
    (listId: string, options?: { isColdStart?: boolean }) => {
      setPendingDeepLinkListId(listId);
      commitActiveListId(listId);
      switchToTabRef.current('tasks', { resetHistory: Boolean(options?.isColdStart) });
      setListError(null);
      setListLoading(false);
    },
    [commitActiveListId, setListError, setListLoading, setPendingDeepLinkListId],
  );

  const { data: allListsData = [], isFetched: allListsFetched } = useQuery<TodoList[]>({
    queryKey: ['lists', 'all'],
    queryFn: async () => {
      const res = await callMobileApi<{ lists?: TodoList[] }>(API_ENDPOINTS.lists.listAll());
      return res.data?.lists ?? [];
    },
    enabled: Boolean(user?.userId),
  });

  const smartViews = useSmartViews();
  const availableSmartViewLists = useMemo(
    () =>
      allListsData
        .filter(
          (l) =>
            !l.archivedAt &&
            !l.isArchived &&
            (l.ownerId === user?.userId || l.shareMode === 'public_edit'),
        )
        .map((l) => ({ id: l.id, name: l.name })),
    [allListsData, user?.userId],
  );

  const runningTimers = useMemo(
    () =>
      smartViews.sourceTodos
        .filter(
          (t): t is SmartViewTask & { startedAt: number } => t.startedAt != null && !t.completed,
        )
        .sort((a, b) => b.startedAt - a.startedAt),
    [smartViews.sourceTodos],
  );

  useEffect(() => {
    void syncActiveTimerNotifications(runningTimers);
  }, [runningTimers]);
  useEffect(() => () => void clearAllActiveTimerNotifications(), []);

  const deepLinks = useDeepLinkRouting({
    userId: user?.userId,
    allListsData,
    allListsFetched,
    allSmartSourceTodos: smartViews.sourceTodos,
    smartViewsLoading: smartViews.isLoading,
    toggleSmartTimer: smartViews.toggleTimer,
    applyDeepLinkedList,
    switchToTab: (tab, opts) => switchToTabRef.current(tab, opts),
    setActiveSmartView,
    setActiveTimeInsights,
  });

  const updateState = useUpdatePrompts({
    token,
    activeTab,
    activeListId,
    listLoading,
    settingsDirty,
    settingsActions,
    onNavigateTab: (tab) => switchToTabRef.current(tab),
    showToast,
    showError,
    dismissToast,
  });

  const confirmUnsavedIfNeeded = useCallback(
    (proceed: () => void) => {
      if (activeTab === 'settings' && settingsDirty && settingsActions) {
        promptUnsavedSettings({ actions: settingsActions, proceed });
        return;
      }
      proceed();
    },
    [activeTab, settingsActions, settingsDirty],
  );

  const handleTabSwitch = useCallback(
    (targetTab: TabRouteName) => {
      if (activeTab === targetTab) {
        if (targetTab === 'settings' && !isTwoPane) {
          confirmUnsavedIfNeeded(() => setSettingsResetCount((c) => c + 1));
        } else if (targetTab === 'lists' && !isTwoPane) {
          clearListsSubViews();
        }
        return;
      }
      confirmUnsavedIfNeeded(() => switchToTab(targetTab));
    },
    [activeTab, clearListsSubViews, confirmUnsavedIfNeeded, isTwoPane, switchToTab],
  );

  useUnsavedSettingsBackGuard({
    activeTab,
    settingsDirty,
    hasActions: Boolean(settingsActions),
    onConfirmLeave: () => {
      confirmUnsavedIfNeeded(() => {
        if (navigationRef.isReady() && navigationRef.canGoBack()) {
          navigationRef.goBack();
        }
      });
    },
  });

  const { syncStatusText } = useMainAppRealtimeSync({
    token,
    isLoading,
    user,
    activeListId,
    queryClient,
    showToast,
    onListRemoved: (removedListId, reasonCode) => {
      void recoverFromRemovedList(removedListId, {
        reasonCode,
        notifyUser: true,
        clearMatchingDeepLink: true,
      });
    },
  });

  const selectOwnedOrOtherList = useCallback(
    (id: string, opts?: { stayOnListsTab?: boolean }) => {
      setPendingDeepLinkListId(null);
      commitActiveListId(id);
      if (!opts?.stayOnListsTab) handleTabSwitch('tasks');
    },
    [commitActiveListId, handleTabSwitch, setPendingDeepLinkListId],
  );

  const goToMyLists = useCallback(async () => {
    setPendingDeepLinkListId(null);
    clearListsSubViews();
    switchToTab('lists');
    try {
      const id = await fetchOrCreateActiveListId();
      commitActiveListId(id);
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
    } catch (e) {
      console.error('Failed to return to owned lists', e);
    }
  }, [clearListsSubViews, commitActiveListId, queryClient, setPendingDeepLinkListId, switchToTab]);

  const firstRun = useFirstRunModals({
    isLoading,
    token,
    isShellReady: Boolean(token) && !isLoading && !listLoading && Boolean(activeListId),
  });

  const handleTestAuth = useCallback(async (action: () => Promise<void>) => {
    if (!DEV_TEST_AUTH_ENABLED) return;
    setTestLoginError(null);
    try {
      await action();
    } catch (e: unknown) {
      setTestLoginError(getErrorMessage(e, 'Test sign in failed.'));
    }
  }, []);

  const handleStateChange = useCallback(() => {
    const nextRoute = navigationRef.getCurrentRoute()?.name;
    if (!isTabRouteName(nextRoute) || nextRoute === activeTabRef.current) return;
    applyTabTransition(nextRoute);
  }, [applyTabTransition]);

  const settingsBadge = shouldShowSettingsUpdateBadge({
    isUpdatePending: updateState.isUpdatePending,
    isNativeUpdateRequired: updateState.nativeUpdate.isUpdateRequired,
  });

  const renderTabBar = useCallback(
    (tabBarProps: BottomTabBarProps) => (
      <NavigationTabBar
        tabBarProps={tabBarProps}
        onSelectTab={handleTabSwitch}
        settingsBadge={settingsBadge}
      />
    ),
    [handleTabSwitch, settingsBadge],
  );

  const shellValue = useNavigatorShellValue({
    activeTab,
    activeListId,
    width,
    isTwoPane,
    paneGap,
    runningTimersCount: runningTimers.length,
    activeSmartView,
    setActiveSmartView,
    activeTimeInsights,
    setActiveTimeInsights,
    selectOwnedOrOtherList,
    clearListsSubViews,
    deepLinks,
    handleTabSwitch,
    switchToTab,
    smartViews,
    availableSmartViewLists,
    editingSmartTask,
    setEditingSmartTask,
    goToMyLists,
    setSettingsDirty,
    setSettingsActions,
    settingsResetCount,
  });

  if (isLoading) return <LoadingGate />;

  if (!token) {
    if (needsAccountSelection) {
      return (
        <AccountSelectionGate
          accounts={accounts}
          onSwitchAccount={switchAccount}
          onAddAccount={addAccount}
          onAddTestAccount={() => handleTestAuth(addTestAccount)}
          onLogoutAll={logoutAll}
          onError={showError}
        />
      );
    }
    return (
      <SignedOutGate
        hasPendingSharedLink={Boolean(pendingDeepLinkListId)}
        onLogin={login}
        onTestLogin={() => handleTestAuth(loginWithTestAccount)}
        testLoginError={testLoginError}
        showWelcome={firstRun.showSignedOutWelcome}
        onCompleteWelcome={firstRun.handleCompleteSignedOutWelcome}
      />
    );
  }

  if (listLoading || !activeListId) {
    return listError ? (
      <ListErrorGate message={listError} onRetry={() => void resolveActiveList()} />
    ) : (
      <LoadingGate label="Loading your lists..." />
    );
  }

  return (
    <PushPromptProvider enabled>
      <NavigatorShellContext.Provider value={shellValue}>
        <View style={[styles.container, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
          <NativeUpdateBanner />
          <ScreenContainer style={styles.content} maxWidth={840} expandForTwoPane={isTwoPane}>
            <NavigationContainer
              ref={navigationRef}
              onReady={onNavigationReady}
              onStateChange={handleStateChange}
            >
              <Tab.Navigator
                initialRouteName={activeTab}
                backBehavior="history"
                screenOptions={{
                  headerShown: false,
                  lazy: true,
                  animation: 'none',
                  sceneStyle: { backgroundColor: theme.bg },
                }}
                tabBar={renderTabBar}
              >
                <Tab.Screen name="tasks" component={TasksTabScreen} />
                <Tab.Screen name="calendar" component={CalendarTabScreen} />
                <Tab.Screen name="lists" component={ListsTabScreen} />
                <Tab.Screen name="settings" component={SettingsTabScreen} />
              </Tab.Navigator>
            </NavigationContainer>
          </ScreenContainer>

          <StickyActiveTimerBar<SmartViewTask & { startedAt: number }>
            runningTimers={runningTimers}
            onComplete={(task) => void smartViews.toggleComplete(task)}
            onStop={(task) => void smartViews.toggleTimer(task)}
            onOpenTask={(task) => {
              clearListsSubViews();
              selectOwnedOrOtherList(task.listId);
              deepLinks.setOpenTaskRequest({
                id: Date.now(),
                listId: task.listId,
                taskId: task.id,
              });
            }}
          />

          <ForgottenTimerModal />
          <WelcomeTutorialModal
            visible={firstRun.showWelcome}
            onComplete={firstRun.handleCompleteWelcome}
            onDismiss={firstRun.handleWelcomeDismissed}
          />
          <ChangelogModal
            visible={firstRun.showChangelog}
            onClose={firstRun.handleDismissChangelog}
            onDismiss={firstRun.handleChangelogDismissed}
          />
          <ChristmasSnowOverlay active={festiveAnimationsActive} paused={!isAppActive} />
          <SyncStatusPill
            text={syncStatusText}
            bottom={insets.bottom + 84}
            backgroundColor={theme.cardBg}
            borderColor={theme.cardBorder}
            color={theme.textMuted}
          />
        </View>
      </NavigatorShellContext.Provider>
    </PushPromptProvider>
  );
};

export const BottomTabNavigator: React.FC<BottomTabNavigatorProps> = ({ onNavigationReady }) => {
  return <MainAppContent onNavigationReady={onNavigationReady} />;
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
  },
  syncStatusPill: {
    position: 'absolute',
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    zIndex: 20,
  },
  syncStatusText: {
    fontSize: 12,
    fontWeight: '600',
  },
});

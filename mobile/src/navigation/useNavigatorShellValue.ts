import { useMemo, type Dispatch, type SetStateAction } from 'react';
import type { useSmartViews } from '../hooks/useSmartViews';
import type { SmartViewKind, SmartViewTask } from '../shared';
import type { TabRouteName } from './navigationRoutes';
import type { NavigatorShellContextValue } from './TabShellScreens';
import type { useDeepLinkRouting } from './useDeepLinkRouting';
import type { SettingsDirtyActions } from './useUpdatePrompts';

export interface NavigatorShellValueParams {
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

type SmartViewsState = ReturnType<typeof useSmartViews>;
type DeepLinksState = ReturnType<typeof useDeepLinkRouting>;

function buildCoreFields(params: {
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
}) {
  return {
    activeTab: params.activeTab,
    activeListId: params.activeListId ?? '',
    width: params.width,
    isTwoPane: params.isTwoPane,
    paneGap: params.paneGap,
    hasActiveTimer: params.runningTimersCount > 0,
    activeSmartView: params.activeSmartView,
    onSelectSmartView: params.setActiveSmartView,
    activeTimeInsights: params.activeTimeInsights,
    onSelectTimeInsights: params.setActiveTimeInsights,
    selectOwnedOrOtherList: params.selectOwnedOrOtherList,
  };
}

function buildDeepLinkFields(
  deepLinks: DeepLinksState,
  clearListsSubViews: () => void,
  selectOwnedOrOtherList: (id: string, opts?: { stayOnListsTab?: boolean }) => void,
  handleTabSwitch: (targetTab: TabRouteName) => void,
) {
  return {
    onOpenTaskFromLists: (listId: string, taskId: string) => {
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
    newTaskRequest: deepLinks.newTaskRequest,
    clearNewTaskRequest: deepLinks.clearNewTaskRequest,
    openTaskRequest: deepLinks.openTaskRequest,
    clearOpenTaskRequest: deepLinks.clearOpenTaskRequest,
    calendarDateRequest: deepLinks.calendarDateRequest,
    clearCalendarDateRequest: deepLinks.clearCalendarDateRequest,
    settingsSectionRequest: deepLinks.settingsSectionRequest,
    clearSettingsSectionRequest: deepLinks.clearSettingsSectionRequest,
  };
}

function buildSmartViewFields(
  smartViews: SmartViewsState,
  availableSmartViewLists: { id: string; name: string }[],
  editingSmartTask: SmartViewTask | null,
  setEditingSmartTask: Dispatch<SetStateAction<SmartViewTask | null>>,
) {
  return {
    smartViewGroups: smartViews.groups,
    subtasksByParentId: smartViews.subtasksByParentId,
    smartViewsLoading: smartViews.isLoading,
    smartViewNowMs: smartViews.nowMs,
    smartViewTimeZone: smartViews.timeZone,
    unscheduledCount: smartViews.counts.unscheduled,
    onToggleSmartComplete: (task: SmartViewTask) => void smartViews.toggleComplete(task),
    onToggleSmartTimer: (task: SmartViewTask) => void smartViews.toggleTimer(task),
    onRescheduleOverdue: (target: Parameters<SmartViewsState['rescheduleOverdue']>[0]) =>
      void smartViews.rescheduleOverdue(target),
    isReschedulingOverdue: smartViews.isReschedulingOverdue,
    onQuickSchedule: (
      task: SmartViewTask,
      target: Parameters<SmartViewsState['quickScheduleTask']>[1],
    ) => void smartViews.quickScheduleTask(task, target),
    quickSchedulingIds: smartViews.quickSchedulingIds,
    availableSmartViewLists,
    editingSmartTask,
    setEditingSmartTask,
    onSaveSmartEditedTask: async (
      task: SmartViewTask,
      payload: Parameters<SmartViewsState['saveEditedTask']>[1],
    ) => {
      await smartViews.saveEditedTask(task, payload);
    },
  };
}

function buildNavigationSettingsFields(params: {
  goToMyLists: () => Promise<void>;
  handleTabSwitch: (targetTab: TabRouteName) => void;
  setActiveTimeInsights: Dispatch<SetStateAction<boolean>>;
  setActiveSmartView: Dispatch<SetStateAction<SmartViewKind | null>>;
  switchToTab: (targetTab: TabRouteName, options?: { resetHistory?: boolean }) => void;
  setSettingsDirty: Dispatch<SetStateAction<boolean>>;
  setSettingsActions: Dispatch<SetStateAction<SettingsDirtyActions | null>>;
  settingsResetCount: number;
}) {
  return {
    onGoToMyLists: params.goToMyLists,
    handleTabSwitch: params.handleTabSwitch,
    onOpenUnscheduled: () => {
      params.setActiveTimeInsights(false);
      params.setActiveSmartView('unscheduled');
      params.switchToTab('lists');
    },
    setSettingsDirty: params.setSettingsDirty,
    setSettingsActions: params.setSettingsActions,
    settingsResetCount: params.settingsResetCount,
  };
}

function useCoreShellFields(params: NavigatorShellValueParams) {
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
  } = params;

  return useMemo(
    () =>
      buildCoreFields({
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
      }),
    [
      activeListId,
      activeSmartView,
      activeTab,
      activeTimeInsights,
      isTwoPane,
      paneGap,
      runningTimersCount,
      selectOwnedOrOtherList,
      setActiveSmartView,
      setActiveTimeInsights,
      width,
    ],
  );
}

function useDeepLinkShellFields(params: NavigatorShellValueParams) {
  const { deepLinks, clearListsSubViews, selectOwnedOrOtherList, handleTabSwitch } = params;
  return useMemo(
    () =>
      buildDeepLinkFields(deepLinks, clearListsSubViews, selectOwnedOrOtherList, handleTabSwitch),
    [clearListsSubViews, deepLinks, handleTabSwitch, selectOwnedOrOtherList],
  );
}

function useSmartViewShellFields(params: NavigatorShellValueParams) {
  const { smartViews, availableSmartViewLists, editingSmartTask, setEditingSmartTask } = params;
  return useMemo(
    () =>
      buildSmartViewFields(
        smartViews,
        availableSmartViewLists,
        editingSmartTask,
        setEditingSmartTask,
      ),
    [availableSmartViewLists, editingSmartTask, setEditingSmartTask, smartViews],
  );
}

function useNavigationSettingsShellFields(params: NavigatorShellValueParams) {
  const {
    goToMyLists,
    handleTabSwitch,
    setActiveTimeInsights,
    setActiveSmartView,
    switchToTab,
    setSettingsDirty,
    setSettingsActions,
    settingsResetCount,
  } = params;

  return useMemo(
    () =>
      buildNavigationSettingsFields({
        goToMyLists,
        handleTabSwitch,
        setActiveTimeInsights,
        setActiveSmartView,
        switchToTab,
        setSettingsDirty,
        setSettingsActions,
        settingsResetCount,
      }),
    [
      goToMyLists,
      handleTabSwitch,
      setActiveSmartView,
      setActiveTimeInsights,
      setSettingsActions,
      setSettingsDirty,
      settingsResetCount,
      switchToTab,
    ],
  );
}

export function useNavigatorShellValue(
  params: NavigatorShellValueParams,
): NavigatorShellContextValue {
  const core = useCoreShellFields(params);
  const deepLinkFields = useDeepLinkShellFields(params);
  const smartViewFields = useSmartViewShellFields(params);
  const navigationSettingsFields = useNavigationSettingsShellFields(params);

  return useMemo<NavigatorShellContextValue>(
    () => ({
      ...core,
      ...deepLinkFields,
      ...smartViewFields,
      ...navigationSettingsFields,
    }),
    [core, deepLinkFields, navigationSettingsFields, smartViewFields],
  );
}

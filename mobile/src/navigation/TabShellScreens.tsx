import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { TasksScreen } from '../screens/TasksScreen';
import { CalendarScreen } from '../screens/CalendarScreen';
import { ListsScreen } from '../screens/ListsScreen';
import { SettingsScreen, type SettingsSectionId } from '../screens/SettingsScreen';
import { FloatingTabBar } from '../components/FloatingTabBar';
import { SmartViewPane } from '../components/SmartViewPane';
import { TimeInsightsPane } from '../components/TimeInsightsPane';
import { TaskModal } from '../components/TaskModal';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import {
  canAddSmartTaskSubtask,
  canStartSmartTaskTimer,
  createSmartTaskSubtask,
  parseSmartTaskPriority,
  parseSmartTaskRecurrence,
} from '../utils/smartTaskEditorActions';
import type {
  OverdueRescheduleTarget,
  QuickScheduleTarget,
  SmartViewKind,
  SmartViewTask,
} from '../shared';
import { isTabRouteName, type TabRouteName } from './navigationRoutes';
import type { NewTaskRequest, OpenTaskRequest, PickWidgetListRequest } from './useDeepLinkRouting';
import type { SettingsDirtyActions } from './useUpdatePrompts';

export interface NavigatorShellContextValue {
  activeTab: TabRouteName;
  activeListId: string;
  width: number;
  isTwoPane: boolean;
  paneGap: number;
  hasActiveTimer: boolean;
  activeSmartView: SmartViewKind | null;
  onSelectSmartView: (kind: SmartViewKind | null) => void;
  activeTimeInsights: boolean;
  onSelectTimeInsights: (active: boolean) => void;
  selectOwnedOrOtherList: (id: string, options?: { stayOnListsTab?: boolean }) => void;
  onOpenTaskFromLists: (listId: string, taskId: string) => void;
  pickWidgetListRequest: PickWidgetListRequest | null;
  clearPickWidgetListRequest: () => void;
  listsSearchQueryRequest: { id: number; query: string } | null;
  clearListsSearchQueryRequest: () => void;
  newListRequestId: number | null;
  clearNewListRequest: () => void;
  onCreateNewList: () => void;
  showArchivedRequestId: number | null;
  clearShowArchivedRequest: () => void;
  smartViewGroups: Record<SmartViewKind, SmartViewTask[]>;
  subtasksByParentId: Record<string, SmartViewTask[]>;
  smartViewsLoading: boolean;
  smartViewNowMs: number;
  smartViewTimeZone: string | undefined;
  unscheduledCount: number;
  onToggleSmartComplete: (task: SmartViewTask) => void;
  onToggleSmartTimer: (task: SmartViewTask) => void;
  onRescheduleOverdue: (target: OverdueRescheduleTarget) => void;
  isReschedulingOverdue: boolean;
  onQuickSchedule: (task: SmartViewTask, target: QuickScheduleTarget) => void;
  quickSchedulingIds: ReadonlySet<string>;
  availableSmartViewLists: { id: string; name: string }[];
  editingSmartTask: SmartViewTask | null;
  setEditingSmartTask: (task: SmartViewTask | null) => void;
  onSaveSmartEditedTask: (task: SmartViewTask, payload: Record<string, unknown>) => Promise<void>;
  newTaskRequest: NewTaskRequest | null;
  clearNewTaskRequest: () => void;
  openTaskRequest: OpenTaskRequest | null;
  clearOpenTaskRequest: () => void;
  onGoToMyLists: () => Promise<void>;
  handleTabSwitch: (tab: TabRouteName) => void;
  calendarDateRequest: { id: number; date: string } | null;
  clearCalendarDateRequest: () => void;
  onOpenUnscheduled: () => void;
  setSettingsDirty: (dirty: boolean) => void;
  setSettingsActions: (actions: SettingsDirtyActions | null) => void;
  settingsResetCount: number;
  settingsSectionRequest: { id: number; section: SettingsSectionId } | null;
  clearSettingsSectionRequest: () => void;
}

export const NavigatorShellContext = createContext<NavigatorShellContextValue | null>(null);

function useShell(): NavigatorShellContextValue {
  const ctx = useContext(NavigatorShellContext);
  if (!ctx) {
    throw new Error('NavigatorShellContext is missing.');
  }
  return ctx;
}

function buildListsSelectHandler(shell: NavigatorShellContextValue) {
  if (!shell.isTwoPane) return shell.selectOwnedOrOtherList;
  return (id: string, opts?: { stayOnListsTab?: boolean }) => {
    shell.onSelectSmartView(null);
    shell.onSelectTimeInsights(false);
    shell.selectOwnedOrOtherList(id, {
      ...opts,
      stayOnListsTab: opts?.stayOnListsTab ?? true,
    });
  };
}

const ListsPaneContent: React.FC = () => {
  const shell = useShell();
  return (
    <ListsScreen
      activeListId={shell.activeListId}
      isTwoPane={shell.isTwoPane}
      hasActiveTimer={shell.hasActiveTimer}
      activeSmartView={shell.activeSmartView}
      onSelectSmartView={(kind) => {
        if (kind !== null) shell.onSelectTimeInsights(false);
        shell.onSelectSmartView(kind);
      }}
      activeTimeInsights={shell.activeTimeInsights}
      onSelectTimeInsights={(active) => {
        if (active) shell.onSelectSmartView(null);
        shell.onSelectTimeInsights(active);
      }}
      onSelectList={buildListsSelectHandler(shell)}
      onSelectTask={shell.onOpenTaskFromLists}
      pickWidgetListRequest={shell.pickWidgetListRequest}
      onPickWidgetListHandled={shell.clearPickWidgetListRequest}
      searchQueryRequest={shell.listsSearchQueryRequest}
      onSearchQueryRequestHandled={shell.clearListsSearchQueryRequest}
      newListRequestId={shell.newListRequestId}
      onNewListRequestHandled={shell.clearNewListRequest}
      showArchivedRequestId={shell.showArchivedRequestId}
      onShowArchivedRequestHandled={shell.clearShowArchivedRequest}
    />
  );
};

const TimeInsightsMainPane: React.FC<{ shell: NavigatorShellContextValue }> = ({ shell }) => (
  <TimeInsightsPane
    onSelectList={(listId) => {
      shell.onSelectTimeInsights(false);
      shell.selectOwnedOrOtherList(listId, { stayOnListsTab: true });
    }}
  />
);

const SmartTaskEditorModal: React.FC<{ shell: NavigatorShellContextValue }> = ({ shell }) => {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [creatingSubtaskForParent, setCreatingSubtaskForParent] = useState<SmartViewTask | null>(
    null,
  );
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const editing = shell.editingSmartTask;
  const priority = parseSmartTaskPriority(editing?.priority);
  const recurrence = parseSmartTaskRecurrence(editing?.recurrence);

  return (
    <>
      <TaskModal
        visible={Boolean(editing)}
        isEditing
        isSubtask={Boolean(editing?.parentId)}
        taskId={editing?.id}
        currentListId={editing?.listId}
        availableLists={shell.availableSmartViewLists}
        initialText={editing?.text}
        initialPriority={priority}
        initialRecurrence={recurrence}
        initialDurationMinutes={editing?.durationMinutes ?? null}
        initialReminderAt={editing?.reminderAt ?? undefined}
        isCompleted={Boolean(editing?.completed)}
        isTimerRunning={editing?.startedAt != null}
        onStartTimer={
          editing && canStartSmartTaskTimer(editing)
            ? () => {
                shell.onToggleSmartTimer(editing);
                shell.setEditingSmartTask({ ...editing, startedAt: Date.now() });
              }
            : undefined
        }
        onAddSubtask={
          editing && canAddSmartTaskSubtask(editing)
            ? () => {
                const parent = editing;
                setTimeout(() => {
                  if (!isMountedRef.current) return;
                  setCreatingSubtaskForParent(parent);
                }, 120);
              }
            : undefined
        }
        onClose={() => shell.setEditingSmartTask(null)}
        onSave={async (updated, editMeta) => {
          if (!editing) return;
          const payload = editMeta ? { ...editMeta.payload } : { ...updated };
          await shell.onSaveSmartEditedTask(editing, payload);
        }}
      />
      <TaskModal
        visible={Boolean(creatingSubtaskForParent)}
        isSubtask
        parentTaskTitle={creatingSubtaskForParent?.text}
        currentListId={creatingSubtaskForParent?.listId}
        availableLists={shell.availableSmartViewLists}
        onClose={() => setCreatingSubtaskForParent(null)}
        onSave={async (draft) => {
          if (!creatingSubtaskForParent) return;
          await createSmartTaskSubtask(queryClient, creatingSubtaskForParent, draft);
          showToast('Subtask added', 'success');
        }}
      />
    </>
  );
};

const SmartViewMainPane: React.FC<{
  shell: NavigatorShellContextValue;
  kind: SmartViewKind;
}> = ({ shell, kind }) => (
  <>
    <SmartViewPane
      kind={kind}
      tasks={shell.smartViewGroups[kind]}
      subtasksByParentId={shell.subtasksByParentId}
      isLoading={shell.smartViewsLoading}
      nowMs={shell.smartViewNowMs}
      timeZone={shell.smartViewTimeZone}
      onSelectList={(listId) => {
        shell.onSelectSmartView(null);
        shell.selectOwnedOrOtherList(listId, { stayOnListsTab: true });
      }}
      onToggleComplete={shell.onToggleSmartComplete}
      onEditTask={shell.setEditingSmartTask}
      onToggleTimer={shell.onToggleSmartTimer}
      onRescheduleOverdue={shell.onRescheduleOverdue}
      isReschedulingOverdue={shell.isReschedulingOverdue}
      onQuickSchedule={shell.onQuickSchedule}
      quickSchedulingIds={shell.quickSchedulingIds}
      availableLists={shell.availableSmartViewLists}
      hasActiveTimer={shell.hasActiveTimer}
    />
    <SmartTaskEditorModal shell={shell} />
  </>
);

function resolveOpenTaskRequest(shell: NavigatorShellContextValue) {
  const req = shell.openTaskRequest;
  if (!req || req.listId !== shell.activeListId) return undefined;
  return {
    id: req.id,
    taskId: req.taskId,
    ...(req.complete ? { complete: true } : {}),
  };
}

function resolveMatchingNewTask(shell: NavigatorShellContextValue) {
  const req = shell.newTaskRequest;
  if (!req) return undefined;
  if (req.listId && req.listId !== shell.activeListId) return undefined;
  return req;
}

const TasksListMainPane: React.FC<{ shell: NavigatorShellContextValue }> = ({ shell }) => {
  const newTask = resolveMatchingNewTask(shell);
  return (
    <TasksScreen
      listId={shell.activeListId}
      hasActiveTimer={shell.hasActiveTimer}
      newTaskRequestId={newTask?.id}
      newTaskPrefill={newTask?.prefill}
      onNewTaskRequestHandled={shell.clearNewTaskRequest}
      openTaskRequest={resolveOpenTaskRequest(shell)}
      onOpenTaskRequestHandled={shell.clearOpenTaskRequest}
      onGoToMyLists={shell.onGoToMyLists}
      onSwitchLists={shell.isTwoPane ? undefined : () => shell.handleTabSwitch('lists')}
      onSelectList={shell.isTwoPane ? undefined : (id) => shell.selectOwnedOrOtherList(id)}
      onCreateList={shell.isTwoPane ? undefined : shell.onCreateNewList}
    />
  );
};

const TasksMainContent: React.FC = () => {
  const shell = useShell();
  if (shell.isTwoPane && shell.activeTimeInsights) {
    return <TimeInsightsMainPane shell={shell} />;
  }
  if (shell.isTwoPane && shell.activeSmartView) {
    return <SmartViewMainPane shell={shell} kind={shell.activeSmartView} />;
  }
  return <TasksListMainPane shell={shell} />;
};

const TwoPaneWorkspace: React.FC = () => {
  const shell = useShell();
  const { theme } = useTheme();
  const listsSidebarWidth = Math.min(340, Math.max(260, shell.width * 0.34));

  return (
    <View style={[styles.twoPaneShell, styles.twoPaneShellRow]}>
      <View
        key="lists-pane"
        testID="two-pane-lists-sidebar"
        style={[
          styles.listsSidebarPane,
          {
            width: listsSidebarWidth,
            paddingRight: shell.paneGap / 2,
            marginRight: shell.paneGap / 2,
            borderRightColor: theme.cardBorder,
          },
        ]}
      >
        <ListsPaneContent />
      </View>
      <View key="tasks-pane" style={styles.tasksMainPane}>
        <TasksMainContent />
      </View>
    </View>
  );
};

const DualPaneAwareTabScreen: React.FC<{ role: 'tasks' | 'lists' }> = ({ role }) => {
  const shell = useShell();
  if (shell.isTwoPane) {
    const ownsWorkspace =
      role === 'lists' ? shell.activeTab === 'lists' : shell.activeTab !== 'lists';
    return ownsWorkspace ? <TwoPaneWorkspace /> : null;
  }
  return (
    <View style={styles.tasksMainPane}>
      {role === 'lists' ? <ListsPaneContent /> : <TasksMainContent />}
    </View>
  );
};

export const TasksTabScreen: React.FC = () => <DualPaneAwareTabScreen role="tasks" />;
export const ListsTabScreen: React.FC = () => <DualPaneAwareTabScreen role="lists" />;

export const CalendarTabScreen: React.FC = () => {
  const shell = useShell();
  return (
    <CalendarScreen
      listId={shell.activeListId}
      unscheduledCount={shell.unscheduledCount}
      onOpenUnscheduled={shell.onOpenUnscheduled}
      initialDateRequest={shell.calendarDateRequest}
      onInitialDateRequestHandled={shell.clearCalendarDateRequest}
    />
  );
};

export const SettingsTabScreen: React.FC = () => {
  const shell = useShell();
  return (
    <SettingsScreen
      onDirtyChange={shell.setSettingsDirty}
      onRegisterActions={shell.setSettingsActions}
      resetToHubSignal={shell.settingsResetCount}
      sectionRequest={shell.settingsSectionRequest}
      onSectionRequestHandled={shell.clearSettingsSectionRequest}
    />
  );
};

export interface NavigationTabBarProps {
  tabBarProps: BottomTabBarProps;
  onSelectTab: (tab: TabRouteName) => void;
  settingsBadge: boolean;
}

export const NavigationTabBar: React.FC<NavigationTabBarProps> = ({
  tabBarProps,
  onSelectTab,
  settingsBadge,
}) => {
  const currentName = tabBarProps.state.routes[tabBarProps.state.index]?.name;
  const activeTab: TabRouteName = isTabRouteName(currentName) ? currentName : 'tasks';
  return (
    <FloatingTabBar activeTab={activeTab} onTabChange={onSelectTab} settingsBadge={settingsBadge} />
  );
};

export interface UnsavedSettingsBackGuardOptions {
  activeTab: TabRouteName;
  settingsDirty: boolean;
  hasActions: boolean;
  onConfirmLeave: () => void;
}

function shouldBlockSettingsBack(options: UnsavedSettingsBackGuardOptions): boolean {
  if (options.activeTab !== 'settings') return false;
  if (!options.settingsDirty) return false;
  return options.hasActions;
}

export function useUnsavedSettingsBackGuard(options: UnsavedSettingsBackGuardOptions): void {
  const shouldBlock = shouldBlockSettingsBack(options);
  const handlerRef = useRef<() => boolean>(() => false);
  useEffect(() => {
    handlerRef.current = () => {
      if (!shouldBlock) return false;
      options.onConfirmLeave();
      return true;
    };
  });

  useEffect(() => {
    if (!shouldBlock || typeof BackHandler?.addEventListener !== 'function') {
      return undefined;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => handlerRef.current());
    return () => sub.remove();
  }, [shouldBlock]);
}

const styles = StyleSheet.create({
  twoPaneShell: {
    flex: 1,
  },
  twoPaneShellRow: {
    flexDirection: 'row',
  },
  listsSidebarPane: {
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  tasksMainPane: {
    flex: 1,
  },
});

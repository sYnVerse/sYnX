import React, { createContext, useContext, useEffect, useRef } from "react";
import { BackHandler, StyleSheet, View } from "react-native";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { TasksScreen } from "../screens/TasksScreen";
import { CalendarScreen } from "../screens/CalendarScreen";
import { ListsScreen } from "../screens/ListsScreen";
import { SettingsScreen, type SettingsSectionId } from "../screens/SettingsScreen";
import { FloatingTabBar } from "../components/FloatingTabBar";
import { SmartViewPane } from "../components/SmartViewPane";
import { TimeInsightsPane } from "../components/TimeInsightsPane";
import { TaskModal } from "../components/TaskModal";
import { useTheme } from "../context/ThemeContext";
import type {
  OverdueRescheduleTarget,
  PriorityLevel,
  QuickScheduleTarget,
  RecurrencePattern,
  SmartViewKind,
  SmartViewTask,
} from "../shared";
import {
  isTabRouteName,
  type TabRouteName,
} from "./navigationRoutes";
import type { NewTaskRequest, OpenTaskRequest } from "./useDeepLinkRouting";
import type { SettingsDirtyActions } from "./useUpdatePrompts";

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
  pickPinnedListRequest: number | null;
  clearPickPinnedListRequest: () => void;
  listsSearchQueryRequest: { id: number; query: string } | null;
  clearListsSearchQueryRequest: () => void;
  newListRequestId: number | null;
  clearNewListRequest: () => void;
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
  onSaveSmartEditedTask: (
    task: SmartViewTask,
    payload: Record<string, unknown>
  ) => Promise<void>;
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

export const NavigatorShellContext = createContext<NavigatorShellContextValue | null>(
  null
);

function useShell(): NavigatorShellContextValue {
  const ctx = useContext(NavigatorShellContext);
  if (!ctx) {
    throw new Error("NavigatorShellContext is missing.");
  }
  return ctx;
}

const ListsPaneContent: React.FC = () => {
  const shell = useShell();
  const handleSelectList = shell.isTwoPane
    ? (id: string, opts?: { stayOnListsTab?: boolean }) => {
        shell.onSelectSmartView(null);
        shell.onSelectTimeInsights(false);
        shell.selectOwnedOrOtherList(id, {
          ...opts,
          stayOnListsTab: opts?.stayOnListsTab ?? true,
        });
      }
    : shell.selectOwnedOrOtherList;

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
      onSelectList={handleSelectList}
      onSelectTask={shell.onOpenTaskFromLists}
      pickPinnedListRequestId={shell.pickPinnedListRequest}
      onPickPinnedListHandled={shell.clearPickPinnedListRequest}
      searchQueryRequest={shell.listsSearchQueryRequest}
      onSearchQueryRequestHandled={shell.clearListsSearchQueryRequest}
      newListRequestId={shell.newListRequestId}
      onNewListRequestHandled={shell.clearNewListRequest}
      showArchivedRequestId={shell.showArchivedRequestId}
      onShowArchivedRequestHandled={shell.clearShowArchivedRequest}
    />
  );
};

const TasksMainContent: React.FC = () => {
  const shell = useShell();

  if (shell.isTwoPane && shell.activeTimeInsights) {
    return (
      <TimeInsightsPane
        onSelectList={(listId) => {
          shell.onSelectTimeInsights(false);
          shell.selectOwnedOrOtherList(listId, { stayOnListsTab: true });
        }}
      />
    );
  }

  if (shell.isTwoPane && shell.activeSmartView) {
    const editing = shell.editingSmartTask;
    return (
      <>
        <SmartViewPane
          kind={shell.activeSmartView}
          tasks={shell.smartViewGroups[shell.activeSmartView]}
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
        <TaskModal
          visible={Boolean(editing)}
          isEditing
          isSubtask={Boolean(editing?.parentId)}
          taskId={editing?.id}
          currentListId={editing?.listId}
          availableLists={shell.availableSmartViewLists}
          initialText={editing?.text}
          initialPriority={(editing?.priority as PriorityLevel) ?? "none"}
          initialRecurrence={(editing?.recurrence as RecurrencePattern) ?? "none"}
          initialDurationMinutes={editing?.durationMinutes ?? null}
          initialReminderAt={editing?.reminderAt ?? undefined}
          onClose={() => shell.setEditingSmartTask(null)}
          onSave={async (updated, editMeta) => {
            if (!editing) return;
            const payload = editMeta ? editMeta.payload : updated;
            await shell.onSaveSmartEditedTask(
              editing,
              payload as Record<string, unknown>
            );
          }}
        />
      </>
    );
  }

  const matchesNewTask =
    shell.newTaskRequest &&
    (!shell.newTaskRequest.listId || shell.newTaskRequest.listId === shell.activeListId);
  const matchesOpenTask =
    shell.openTaskRequest && shell.openTaskRequest.listId === shell.activeListId;

  return (
    <TasksScreen
      listId={shell.activeListId}
      hasActiveTimer={shell.hasActiveTimer}
      newTaskRequestId={matchesNewTask ? shell.newTaskRequest?.id : undefined}
      newTaskPrefill={matchesNewTask ? shell.newTaskRequest?.prefill : undefined}
      onNewTaskRequestHandled={shell.clearNewTaskRequest}
      openTaskRequest={
        matchesOpenTask && shell.openTaskRequest
          ? {
              id: shell.openTaskRequest.id,
              taskId: shell.openTaskRequest.taskId,
              ...(shell.openTaskRequest.complete ? { complete: true } : {}),
            }
          : undefined
      }
      onOpenTaskRequestHandled={shell.clearOpenTaskRequest}
      onGoToMyLists={shell.onGoToMyLists}
      onSwitchLists={shell.isTwoPane ? undefined : () => shell.handleTabSwitch("lists")}
    />
  );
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

export const TasksTabScreen: React.FC = () => {
  const shell = useShell();
  if (shell.isTwoPane) {
    return shell.activeTab === "lists" ? null : <TwoPaneWorkspace />;
  }
  return (
    <View style={styles.tasksMainPane}>
      <TasksMainContent />
    </View>
  );
};

export const ListsTabScreen: React.FC = () => {
  const shell = useShell();
  if (shell.isTwoPane) {
    return shell.activeTab === "lists" ? <TwoPaneWorkspace /> : null;
  }
  return (
    <View style={styles.tasksMainPane}>
      <ListsPaneContent />
    </View>
  );
};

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
  const activeTab: TabRouteName = isTabRouteName(currentName) ? currentName : "tasks";
  return (
    <FloatingTabBar
      activeTab={activeTab}
      onTabChange={onSelectTab}
      settingsBadge={settingsBadge}
    />
  );
};

export interface UnsavedSettingsBackGuardOptions {
  activeTab: TabRouteName;
  settingsDirty: boolean;
  hasActions: boolean;
  onConfirmLeave: () => void;
}

export function useUnsavedSettingsBackGuard(
  options: UnsavedSettingsBackGuardOptions
): void {
  const handlerRef = useRef<() => boolean>(() => false);
  useEffect(() => {
    handlerRef.current = () => {
      if (options.activeTab !== "settings" || !options.settingsDirty || !options.hasActions) {
        return false;
      }
      options.onConfirmLeave();
      return true;
    };
  });

  useEffect(() => {
    if (
      options.activeTab !== "settings" ||
      !options.settingsDirty ||
      !options.hasActions ||
      typeof BackHandler?.addEventListener !== "function"
    ) {
      return;
    }
    const sub = BackHandler.addEventListener("hardwareBackPress", () =>
      handlerRef.current()
    );
    return () => sub.remove();
  }, [options.activeTab, options.settingsDirty, options.hasActions]);
}

const styles = StyleSheet.create({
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
});

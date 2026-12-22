import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Play,
  Square,
} from "lucide-react-native";
import { getMobileOnlineStatus } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { ChristmasSparkleBurst } from "./ChristmasSparkleBurst";
import { useToast } from "../context/ToastContext";
import { promptOpenSubtasksAlert } from "../hooks/useSetTodoCompleted";
import { useTaskSelection } from "../hooks/useTaskSelection";
import { useTimeStats } from "../hooks/useTimeStats";
import { useTimeFormatPreference } from "../hooks/useTimeFormatPreference";
import {
  formatLoggedTodayBadge,
  getSmartViewBounds,
  isReminderTimePassedToday,
  reminderNotificationIdentifier,
  type OverdueRescheduleTarget,
  type QuickScheduleTarget,
  type SmartViewKind,
  type SmartViewTask,
} from "../shared";
import {
  FLOATING_TAB_BAR_HEIGHT,
  MIN_TOUCH_TARGET,
  spacing,
  typography,
} from "../theme/theme";
import { showAppAlert } from "../utils/appAlert";
import {
  createPendingBulkDeleteController,
  executeMobileBatchTodoAction,
  formatBatchResultToast,
  formatBulkDeleteCopy,
  type AggregatedMobileBatchResult,
  type BulkDeleteTargetSummary,
} from "../utils/batchActions";
import { isTempTodoId } from "../utils/optimisticIds";
import { BulkActionBar } from "./BulkActionBar";

export interface SmartViewPaneProps {
  kind: SmartViewKind;
  tasks: SmartViewTask[];
  subtasksByParentId?: Record<string, SmartViewTask[]>;
  isLoading?: boolean;
  nowMs?: number;
  timeZone?: string;
  onBack?: () => void;
  onSelectList: (listId: string) => void;
  onToggleComplete: (task: SmartViewTask) => void;
  onEditTask: (task: SmartViewTask) => void;
  onToggleTimer: (task: SmartViewTask) => void;
  onRescheduleOverdue?: (target: OverdueRescheduleTarget) => void | Promise<void>;
  isReschedulingOverdue?: boolean;
  onQuickSchedule?: (
    task: SmartViewTask,
    target: QuickScheduleTarget
  ) => void | Promise<void>;
  quickSchedulingIds?: ReadonlySet<string>;
  availableLists?: readonly { id: string; name: string }[];
  hasActiveTimer?: boolean;
}

/**
 * Filters Bulk Move destination lists for cross-list Smart Views:
 * if all selected tasks belong to a single list, exclude that list;
 * if they span multiple lists, keep all editable non-archived lists.
 */
export function filterSmartViewMoveLists(
  availableLists: readonly { id: string; name: string }[],
  selectedTasks: readonly Pick<SmartViewTask, "listId">[]
): { id: string; name: string }[] {
  const sourceListIds = new Set(selectedTasks.map((t) => t.listId));
  if (sourceListIds.size === 1) {
    const [singleListId] = Array.from(sourceListIds);
    return availableLists.filter((l) => l.id !== singleListId);
  }
  return [...availableLists];
}

/**
 * Computes direct vs. delete-request and subtask counts for SmartViewTask selections.
 */
export function summarizeSmartViewBulkDeleteTargets(
  selectedTasks: readonly Pick<
    SmartViewTask,
    "id" | "canDeleteDirectly" | "isOwner"
  >[],
  subtasksByParentId?: Record<string, SmartViewTask[]>
): BulkDeleteTargetSummary {
  let directCount = 0;
  let requestCount = 0;
  let subtaskCount = 0;

  for (const task of selectedTasks) {
    const canDeleteDirectly =
      task.canDeleteDirectly !== undefined
        ? task.canDeleteDirectly
        : Boolean(task.isOwner);
    if (canDeleteDirectly) {
      directCount += 1;
    } else {
      requestCount += 1;
    }
    const subtasks = subtasksByParentId?.[task.id];
    if (subtasks?.length) {
      subtaskCount += subtasks.length;
    }
  }

  return {
    directCount,
    requestCount,
    subtaskCount,
    totalCount: selectedTasks.length,
  };
}

const VIEW_LABELS: Record<
  SmartViewKind,
  { title: string; emptyTitle: string; emptyBody: string }
> = {
  today: {
    title: "Today",
    emptyTitle: "Nothing due today",
    emptyBody: "Tasks with a reminder scheduled for today will appear here.",
  },
  overdue: {
    title: "Overdue",
    emptyTitle: "All caught up",
    emptyBody: "No overdue tasks across your lists.",
  },
  upcoming: {
    title: "Upcoming",
    emptyTitle: "Clear week ahead",
    emptyBody: "Tasks due over the next 7 days will appear here.",
  },
  unscheduled: {
    title: "Unscheduled",
    emptyTitle: "No unscheduled tasks",
    emptyBody: "Tasks without a scheduled reminder across all your lists will appear here.",
  },
};

function formatReminderLabel(reminderAt?: number | null, use24Hour?: boolean): string {
  if (!reminderAt) return "";
  try {
    const timeOptions: Intl.DateTimeFormatOptions =
      typeof use24Hour === "boolean"
        ? use24Hour
          ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
          : { hour: "numeric", minute: "2-digit", hour12: true }
        : { hour: "numeric", minute: "2-digit" };
    return new Date(reminderAt).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      ...timeOptions,
    });
  } catch {
    return "";
  }
}

export const SmartViewPane: React.FC<SmartViewPaneProps> = ({
  kind,
  tasks,
  subtasksByParentId,
  isLoading = false,
  nowMs,
  timeZone,
  onBack,
  onSelectList,
  onToggleComplete,
  onEditTask,
  onToggleTimer,
  onRescheduleOverdue,
  isReschedulingOverdue = false,
  onQuickSchedule,
  quickSchedulingIds,
  availableLists = [],
  hasActiveTimer = false,
}) => {
  const { theme, isChristmasTheme, festiveAnimationsActive } = useTheme();
  const { use24Hour } = useTimeFormatPreference();
  const [sparkleState, setSparkleState] = useState<{ taskId: string; seq: number } | null>(null);
  const triggerSmartTaskCompletion = useCallback(
    (target: SmartViewTask) => {
      const hasOpenSubtasks = (subtasksByParentId?.[target.id] ?? []).some(
        (s) => !s.completed
      );
      if (!target.completed && !hasOpenSubtasks && festiveAnimationsActive) {
        setSparkleState((prev) => ({
          taskId: target.id,
          seq: (prev?.seq ?? 0) + 1,
        }));
      }
      onToggleComplete(target);
    },
    [festiveAnimationsActive, onToggleComplete, subtasksByParentId]
  );
  const { user } = useAuth();
  const { showToast, dismissToast } = useToast();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const meta = VIEW_LABELS[kind];
  const { data: timeStats } = useTimeStats({
    range: "7d",
    enabled: kind === "today" && Boolean(user?.userId),
  });
  const todaySeconds =
    kind === "today" && timeStats?.dailySeries?.length
      ? timeStats.dailySeries[timeStats.dailySeries.length - 1]?.totalSeconds ?? 0
      : 0;
  const loggedTodayBadge =
    kind === "today" ? formatLoggedTodayBadge(todaySeconds) : null;

  const [expandedParentIds, setExpandedParentIds] = useState<Set<string>>(
    () => new Set()
  );
  const toggleExpanded = useCallback((taskId: string) => {
    setExpandedParentIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  }, []);

  const [pendingHiddenDeleteIds, setPendingHiddenDeleteIds] = useState<Set<string>>(
    () => new Set()
  );
  const [bulkBusy, setBulkBusy] = useState(false);
  const [pendingDeleteController] = useState(() =>
    createPendingBulkDeleteController()
  );

  const visibleTasks = useMemo(
    () => tasks.filter((t) => !pendingHiddenDeleteIds.has(t.id)),
    [pendingHiddenDeleteIds, tasks]
  );

  const selectableVisibleIds = useMemo(
    () =>
      visibleTasks
        .filter((t) => t.canEdit !== false && !isTempTodoId(t.id))
        .map((t) => t.id),
    [visibleTasks]
  );

  const {
    isSelectionMode,
    selectedIds,
    selectedIdList,
    selectedCount,
    isAllSelected,
    enterSelectionMode,
    exitSelectionMode,
    toggleSelect,
    selectAll,
    deselectAll,
  } = useTaskSelection(selectableVisibleIds);

  const prevKindRef = useRef(kind);
  useEffect(() => {
    if (prevKindRef.current === kind) return;
    prevKindRef.current = kind;
    exitSelectionMode();
    void pendingDeleteController.flush();
    dismissToast("bulk-delete-undo");
  }, [dismissToast, exitSelectionMode, kind, pendingDeleteController]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "background" || nextState === "inactive") {
        void pendingDeleteController.flush();
        dismissToast("bulk-delete-undo");
      }
    });
    return () => {
      sub.remove();
      void pendingDeleteController.flush();
    };
  }, [dismissToast, pendingDeleteController]);

  useEffect(() => {
    if (!isSelectionMode && !onBack) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (isSelectionMode) {
        exitSelectionMode();
        return true;
      }
      if (onBack) {
        onBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [exitSelectionMode, isSelectionMode, onBack]);

  const selectedTasks = useMemo(
    () => visibleTasks.filter((t) => selectedIds.has(t.id)),
    [selectedIds, visibleTasks]
  );

  const eligibleMoveLists = useMemo(
    () => filterSmartViewMoveLists(availableLists, selectedTasks),
    [availableLists, selectedTasks]
  );

  const invalidateAfterBatch = useCallback(
    async (updatedListIds: readonly string[]) => {
      const targetListIds = new Set<string>([
        ...updatedListIds,
        ...selectedTasks.map((t) => t.listId),
      ]);
      await Promise.all([
        ...Array.from(targetListIds).map((id) =>
          queryClient.invalidateQueries({ queryKey: ["todos", id] })
        ),
        queryClient.invalidateQueries({ queryKey: ["todos", "all"] }),
        queryClient.invalidateQueries({ queryKey: ["lists"] }),
        queryClient.invalidateQueries({ queryKey: ["smart-views"] }),
      ]);
      void import("../services/widgetSync")
        .then(({ syncAllWidgets }) => syncAllWidgets(queryClient))
        .catch(() => {});
    },
    [queryClient, selectedTasks]
  );

  const reconcileBatchNotifications = useCallback(
    async (
      action: "complete" | "reschedule" | "move" | "delete",
      ids: readonly string[],
      reminderAt?: number | null,
      moveTarget?: { listId: string; listName: string }
    ) => {
      if (ids.length === 0) return;
      const { cancelLocalNotification, scheduleLocalNotification } = await import(
        "../services/notifications"
      );
      if (action === "complete" || action === "delete" || reminderAt === null) {
        await Promise.all(
          ids.map((id) =>
            cancelLocalNotification(reminderNotificationIdentifier(id)).catch(() => {})
          )
        );
        return;
      }
      const taskById = new Map(tasks.map((t) => [t.id, t]));
      if (action === "reschedule" && typeof reminderAt === "number") {
        await Promise.all(
          ids.map(async (id) => {
            const notifId = reminderNotificationIdentifier(id);
            if (reminderAt <= Date.now()) {
              await cancelLocalNotification(notifId).catch(() => {});
              return;
            }
            const task = taskById.get(id);
            if (!task) return;
            await scheduleLocalNotification(
              notifId,
              task.listName || "Reminder",
              task.text,
              reminderAt,
              {
                todoId: id,
                listId: task.listId,
                accountUserId: user?.userId,
                recurrence: task.recurrence,
                expectedReminderAt: reminderAt,
              }
            ).catch(() => {});
          })
        );
        return;
      }
      if (action === "move" && moveTarget) {
        const currentMs = Date.now();
        await Promise.all(
          ids.map(async (id) => {
            const task = taskById.get(id);
            if (
              !task ||
              typeof task.reminderAt !== "number" ||
              task.reminderAt <= currentMs
            ) {
              return;
            }
            const notifId = reminderNotificationIdentifier(id);
            await scheduleLocalNotification(
              notifId,
              moveTarget.listName || "Reminder",
              task.text,
              task.reminderAt,
              {
                todoId: id,
                listId: moveTarget.listId,
                accountUserId: user?.userId,
                recurrence: task.recurrence,
                expectedReminderAt: task.reminderAt,
              }
            ).catch(() => {});
          })
        );
      }
    },
    [tasks, user?.userId]
  );

  const showBatchOutcomeToast = useCallback(
    (result: AggregatedMobileBatchResult) => {
      const msg = formatBatchResultToast(result);
      showToast(msg, result.failedError ? "error" : "success");
    },
    [showToast]
  );

  const handleBulkComplete = useCallback(async () => {
    if (selectedIdList.length === 0 || bulkBusy) return;
    if (!getMobileOnlineStatus()) {
      showToast("You're offline. Connect to run bulk actions.", "error");
      return;
    }
    setBulkBusy(true);
    try {
      const firstResult = await executeMobileBatchTodoAction({
        action: "complete",
        ids: selectedIdList,
        completed: true,
        source: "app",
      });

      if (firstResult.openSubtasksConflicts.length > 0 && !firstResult.failedError) {
        const conflictIds = firstResult.openSubtasksConflicts.map((c) => c.id);
        const totalOpen = firstResult.openSubtasksConflicts.reduce(
          (sum, c) => sum + Math.max(1, c.openSubtaskCount),
          0
        );
        const totalPendingDelete = firstResult.openSubtasksConflicts.reduce(
          (sum, c) => sum + Math.max(0, c.pendingDeleteCount),
          0
        );

        if (
          firstResult.completedIds.length > 0 ||
          firstResult.rescheduledIds.length > 0
        ) {
          await reconcileBatchNotifications("complete", [
            ...firstResult.completedIds,
            ...firstResult.rescheduledIds,
          ]);
          await invalidateAfterBatch(firstResult.updatedListIds);
        }

        setBulkBusy(false);
        promptOpenSubtasksAlert(
          totalOpen,
          (subtaskAction) => {
            void (async () => {
              if (!getMobileOnlineStatus()) {
                showToast("You're offline. Connect to run bulk actions.", "error");
                return;
              }
              setBulkBusy(true);
              try {
                const followUp = await executeMobileBatchTodoAction({
                  action: "complete",
                  ids: conflictIds,
                  completed: true,
                  subtaskAction,
                  source: "app",
                });
                const combined: AggregatedMobileBatchResult = {
                  ...followUp,
                  completedIds: [
                    ...firstResult.completedIds,
                    ...followUp.completedIds,
                  ],
                  rescheduledIds: [
                    ...firstResult.rescheduledIds,
                    ...followUp.rescheduledIds,
                  ],
                  alreadyCompletedIds: [
                    ...firstResult.alreadyCompletedIds,
                    ...followUp.alreadyCompletedIds,
                  ],
                  skipped: [...firstResult.skipped, ...followUp.skipped],
                  updatedListIds: Array.from(
                    new Set([
                      ...firstResult.updatedListIds,
                      ...followUp.updatedListIds,
                    ])
                  ),
                };
                await reconcileBatchNotifications("complete", [
                  ...followUp.completedIds,
                  ...followUp.rescheduledIds,
                ]);
                await invalidateAfterBatch(combined.updatedListIds);
                showBatchOutcomeToast(combined);
                exitSelectionMode();
              } finally {
                setBulkBusy(false);
              }
            })();
          },
          totalPendingDelete,
          () => {
            if (
              firstResult.completedIds.length > 0 ||
              firstResult.rescheduledIds.length > 0
            ) {
              showBatchOutcomeToast(firstResult);
              exitSelectionMode();
            }
          }
        );
        return;
      }

      await reconcileBatchNotifications("complete", [
        ...firstResult.completedIds,
        ...firstResult.rescheduledIds,
      ]);
      await invalidateAfterBatch(firstResult.updatedListIds);
      showBatchOutcomeToast(firstResult);
      if (!firstResult.failedError) {
        exitSelectionMode();
      }
    } finally {
      setBulkBusy(false);
    }
  }, [
    bulkBusy,
    exitSelectionMode,
    invalidateAfterBatch,
    reconcileBatchNotifications,
    selectedIdList,
    showBatchOutcomeToast,
    showToast,
  ]);

  const handleBulkReschedule = useCallback(
    async (reminderAt: number | null) => {
      if (selectedIdList.length === 0 || bulkBusy) return;
      if (!getMobileOnlineStatus()) {
        showToast("You're offline. Connect to run bulk actions.", "error");
        return;
      }
      setBulkBusy(true);
      try {
        const result = await executeMobileBatchTodoAction({
          action: "reschedule",
          ids: selectedIdList,
          reminderAt,
          updateRecurrenceAnchor: false,
        });
        await reconcileBatchNotifications(
          "reschedule",
          result.rescheduledIds,
          reminderAt
        );
        await invalidateAfterBatch(result.updatedListIds);
        showBatchOutcomeToast(result);
        if (!result.failedError) {
          exitSelectionMode();
        }
      } finally {
        setBulkBusy(false);
      }
    },
    [
      bulkBusy,
      exitSelectionMode,
      invalidateAfterBatch,
      reconcileBatchNotifications,
      selectedIdList,
      showBatchOutcomeToast,
      showToast,
    ]
  );

  const handleBulkMove = useCallback(
    async (targetListId: string) => {
      if (selectedIdList.length === 0 || bulkBusy) return;
      if (!getMobileOnlineStatus()) {
        showToast("You're offline. Connect to run bulk actions.", "error");
        return;
      }
      setBulkBusy(true);
      try {
        const result = await executeMobileBatchTodoAction({
          action: "move",
          ids: selectedIdList,
          targetListId,
        });
        if (result.movedIds.length > 0) {
          const destList =
            eligibleMoveLists.find((l) => l.id === targetListId) ??
            availableLists.find((l) => l.id === targetListId);
          await reconcileBatchNotifications("move", result.movedIds, undefined, {
            listId: targetListId,
            listName: destList?.name || "Reminder",
          });
        }
        await invalidateAfterBatch(result.updatedListIds);
        showBatchOutcomeToast(result);
        if (!result.failedError) {
          exitSelectionMode();
        }
      } finally {
        setBulkBusy(false);
      }
    },
    [
      availableLists,
      bulkBusy,
      eligibleMoveLists,
      exitSelectionMode,
      invalidateAfterBatch,
      reconcileBatchNotifications,
      selectedIdList,
      showBatchOutcomeToast,
      showToast,
    ]
  );

  const scheduleBulkDelete = useCallback(
    (idsToDelete: string[], undoToastMessage: string) => {
      const idSet = new Set(idsToDelete);
      setPendingHiddenDeleteIds((prev) => {
        const next = new Set(prev);
        for (const id of idsToDelete) next.add(id);
        return next;
      });
      exitSelectionMode();

      pendingDeleteController.schedule({
        ids: idsToDelete,
        durationMs: 5000,
        onRestore: () => {
          setPendingHiddenDeleteIds((prev) => {
            const next = new Set(prev);
            for (const id of idSet) next.delete(id);
            return next;
          });
        },
        onCommit: async (commitIds) => {
          const result = await executeMobileBatchTodoAction({
            action: "delete",
            ids: commitIds,
          });
          const deletedSet = new Set(result.deletedIds);
          setPendingHiddenDeleteIds((prev) => {
            const next = new Set(prev);
            for (const id of commitIds) {
              if (!deletedSet.has(id)) {
                next.delete(id);
              }
            }
            return next;
          });

          if (result.deletedIds.length > 0) {
            await reconcileBatchNotifications("delete", result.deletedIds);
          }

          if (
            result.deletedIds.length > 0 ||
            result.requestedIds.length > 0 ||
            result.alreadyRequestedIds.length > 0
          ) {
            await invalidateAfterBatch(result.updatedListIds);
          }

          if (result.deletedIds.length > 0) {
            setPendingHiddenDeleteIds((prev) => {
              const next = new Set(prev);
              for (const id of result.deletedIds) {
                next.delete(id);
              }
              return next;
            });
          }

          if (
            (result.failedError ||
              result.requestedIds.length > 0 ||
              result.alreadyRequestedIds.length > 0 ||
              result.skipped.length > 0) &&
            !pendingDeleteController.hasPending()
          ) {
            showBatchOutcomeToast(result);
          }
        },
      });

      showToast(undoToastMessage, "info", {
        id: "bulk-delete-undo",
        durationMs: 5000,
        actions: [
          {
            label: "Undo",
            testID: "toast-undo-bulk-delete",
            variant: "primary",
            onPress: () => {
              pendingDeleteController.undo();
            },
          },
        ],
      });
    },
    [
      exitSelectionMode,
      invalidateAfterBatch,
      pendingDeleteController,
      reconcileBatchNotifications,
      showBatchOutcomeToast,
      showToast,
    ]
  );

  const handleBulkDelete = useCallback(() => {
    if (selectedIdList.length === 0 || bulkBusy) return;
    if (!getMobileOnlineStatus()) {
      showToast("You're offline. Connect to run bulk actions.", "error");
      return;
    }
    const summary = summarizeSmartViewBulkDeleteTargets(
      selectedTasks,
      subtasksByParentId
    );
    const copy = formatBulkDeleteCopy(summary);
    showAppAlert(copy.confirmTitle, copy.confirmMessage, [
      { text: "Cancel", style: "cancel" },
      {
        text: copy.confirmButtonLabel,
        style: "destructive",
        onPress: () => {
          scheduleBulkDelete(selectedIdList, copy.undoToastMessage);
        },
      },
    ]);
  }, [
    bulkBusy,
    scheduleBulkDelete,
    selectedIdList,
    selectedTasks,
    showToast,
    subtasksByParentId,
  ]);

  const hasEditableOverdue =
    kind === "overdue" &&
    Boolean(onRescheduleOverdue) &&
    visibleTasks.some((t) => t.canEdit !== false);
  const todayBounds =
    kind === "today" && nowMs != null ? getSmartViewBounds(nowMs, timeZone) : undefined;
  const warningColor = theme.warning ?? "#F59E0B";
  const bulkBarVisible = isSelectionMode && selectedCount > 0;

  return (
    <View
      style={[styles.container, { backgroundColor: theme.bg }]}
      testID={`smart-view-pane-${kind}`}
    >
      <View style={styles.header}>
        {isSelectionMode ? (
          <>
            <Text
              style={[styles.title, { color: theme.textPrimary }]}
              maxFontSizeMultiplier={1.35}
            >
              {selectedCount} selected
            </Text>
            <TouchableOpacity
              testID="smart-view-select-all-btn"
              onPress={() => (isAllSelected ? deselectAll() : selectAll())}
              accessibilityRole="button"
              accessibilityLabel={isAllSelected ? "Deselect all" : "Select all"}
              style={[
                styles.headerActionBtn,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
            >
              <Text style={[styles.headerActionText, { color: theme.textPrimary }]}>
                {isAllSelected ? "Deselect all" : "Select all"}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="smart-view-selection-done-btn"
              onPress={exitSelectionMode}
              accessibilityRole="button"
              accessibilityLabel="Done selecting"
              style={[
                styles.headerActionBtn,
                { backgroundColor: theme.accent, borderColor: theme.accent },
              ]}
            >
              <Text style={[styles.headerActionText, { color: "#FFFFFF" }]}>
                Done
              </Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            {onBack ? (
              <TouchableOpacity
                testID="smart-view-back-btn"
                style={[
                  styles.backBtn,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                ]}
                onPress={onBack}
                accessibilityRole="button"
                accessibilityLabel="Back to lists"
              >
                <ArrowLeft size={16} color={theme.textPrimary} />
              </TouchableOpacity>
            ) : null}
            <Text
              style={[styles.title, { color: theme.textPrimary }]}
              maxFontSizeMultiplier={1.35}
            >
              {meta.title}
            </Text>
            <View
              style={[
                styles.countPill,
                {
                  backgroundColor:
                    kind === "overdue" && visibleTasks.length > 0
                      ? theme.danger + "22"
                      : theme.accentLight,
                  borderColor:
                    kind === "overdue" && visibleTasks.length > 0
                      ? theme.danger
                      : theme.accent,
                },
              ]}
            >
              <Text
                style={[
                  styles.countText,
                  {
                    color:
                      kind === "overdue" && visibleTasks.length > 0
                        ? theme.danger
                        : theme.accent,
                  },
                ]}
              >
                {visibleTasks.length}
              </Text>
            </View>
            {loggedTodayBadge ? (
              <View
                style={[
                  styles.loggedTodayPill,
                  {
                    backgroundColor: `${theme.accent}22`,
                    borderColor: `${theme.accent}44`,
                  },
                ]}
              >
                <Text style={[styles.loggedTodayText, { color: theme.accent }]}>
                  {loggedTodayBadge}
                </Text>
              </View>
            ) : null}
            {selectableVisibleIds.length > 0 ? (
              <TouchableOpacity
                testID="smart-view-select-mode-btn"
                onPress={() => enterSelectionMode()}
                accessibilityRole="button"
                accessibilityLabel="Select tasks"
                style={[
                  styles.headerActionBtn,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                ]}
              >
                <Text style={[styles.headerActionText, { color: theme.textPrimary }]}>
                  Select
                </Text>
              </TouchableOpacity>
            ) : null}
          </>
        )}
      </View>

      {hasEditableOverdue && onRescheduleOverdue && !isSelectionMode ? (
        <View style={styles.triageBar} testID="smart-view-overdue-actions">
          <TouchableOpacity
            testID="smart-view-reschedule-today"
            disabled={isReschedulingOverdue}
            onPress={() => void onRescheduleOverdue("today")}
            accessibilityRole="button"
            accessibilityLabel="Move all overdue tasks to Today"
            hitSlop={6}
            style={[
              styles.triageBtn,
              {
                backgroundColor: `${theme.danger}22`,
                borderColor: theme.danger,
                opacity: isReschedulingOverdue ? 0.55 : 1,
              },
            ]}
          >
            <Text style={[styles.triageBtnText, { color: theme.danger }]}>
              Move all to Today
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="smart-view-reschedule-tomorrow"
            disabled={isReschedulingOverdue}
            onPress={() => void onRescheduleOverdue("tomorrow")}
            accessibilityRole="button"
            accessibilityLabel="Move all overdue tasks to Tomorrow"
            hitSlop={6}
            style={[
              styles.triageBtn,
              {
                backgroundColor: theme.inputBg,
                borderColor: theme.inputBorder,
                opacity: isReschedulingOverdue ? 0.55 : 1,
              },
            ]}
          >
            <Text style={[styles.triageBtnText, { color: theme.textPrimary }]}>
              Tomorrow
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {isLoading && visibleTasks.length === 0 ? (
        <View style={styles.centerState}>
          <ActivityIndicator size="small" color={theme.accent} />
          <Text style={[styles.emptyBody, { color: theme.textMuted }]}>
            Loading {meta.title.toLowerCase()} tasks...
          </Text>
        </View>
      ) : visibleTasks.length === 0 ? (
        <View style={styles.centerState} testID="smart-view-empty">
          <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
            {meta.emptyTitle}
          </Text>
          <Text style={[styles.emptyBody, { color: theme.textMuted }]}>
            {meta.emptyBody}
          </Text>
        </View>
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            bulkBarVisible && {
              paddingBottom:
                (hasActiveTimer ? 210 : 140) + Math.max(insets.bottom, 12),
            },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {visibleTasks.map((task) => {
            const canEdit = task.canEdit !== false;
            const isRunning = task.startedAt != null;
            const isSelected = isSelectionMode && selectedIds.has(task.id);
            const isQuickScheduling = Boolean(quickSchedulingIds?.has(task.id));
            const subtasks = subtasksByParentId?.[task.id] ?? [];
            const isExpanded = expandedParentIds.has(task.id);
            const completedSubtaskCount = subtasks.filter((s) => s.completed).length;

            return (
              <View
                key={task.id}
                testID={`smart-view-row-${task.id}`}
                style={[
                  styles.rowCard,
                  {
                    backgroundColor: isSelected ? theme.accentLight : theme.cardBg,
                    borderColor: isSelected ? theme.accent : theme.cardBorder,
                    opacity: isSelectionMode && !canEdit ? 0.55 : 1,
                  },
                ]}
              >
                <View style={styles.rowMain}>
                  <TouchableOpacity
                    testID={`smart-view-complete-${task.id}`}
                    disabled={!canEdit}
                    onPress={() =>
                      isSelectionMode
                        ? toggleSelect(task.id)
                        : triggerSmartTaskCompletion(task)
                    }
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityRole="checkbox"
                    accessibilityState={{
                      checked: isSelectionMode ? isSelected : task.completed,
                    }}
                    accessibilityLabel={
                      isSelectionMode
                        ? `Select ${task.text}`
                        : `Complete ${task.text}`
                    }
                    style={[
                      styles.checkbox,
                      {
                        borderColor: !canEdit
                          ? theme.cardBorder
                          : !isSelectionMode && task.completed && isChristmasTheme
                          ? theme.success
                          : theme.accent,
                        backgroundColor: (
                          isSelectionMode ? isSelected : task.completed
                        )
                          ? !isSelectionMode && isChristmasTheme
                            ? theme.success
                            : theme.accent
                          : "transparent",
                        opacity: canEdit ? 1 : 0.5,
                      },
                    ]}
                  >
                    {(isSelectionMode ? isSelected : task.completed) ? (
                      <Check size={12} color="#FFFFFF" />
                    ) : null}
                    <ChristmasSparkleBurst
                      triggerSeq={sparkleState?.taskId === task.id ? sparkleState.seq : 0}
                      enabled={Boolean(festiveAnimationsActive)}
                    />
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.rowBody}
                    disabled={isSelectionMode && !canEdit}
                    onPress={() => {
                      if (isSelectionMode) {
                        if (canEdit) toggleSelect(task.id);
                        return;
                      }
                      if (canEdit) {
                        onEditTask(task);
                      } else {
                        onSelectList(task.listId);
                      }
                    }}
                    onLongPress={() => {
                      if (canEdit && !isTempTodoId(task.id)) {
                        enterSelectionMode(task.id);
                      }
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={task.text}
                  >
                    <Text
                      style={[styles.taskText, { color: theme.textPrimary }]}
                      numberOfLines={2}
                      maxFontSizeMultiplier={1.3}
                    >
                      {task.text}
                    </Text>
                    <View style={styles.metaRow}>
                      <TouchableOpacity
                        testID={`smart-view-list-badge-${task.id}`}
                        disabled={isSelectionMode}
                        onPress={() => onSelectList(task.listId)}
                        accessibilityRole="button"
                        accessibilityLabel={`Open list ${task.listName}`}
                        style={[
                          styles.listBadge,
                          {
                            backgroundColor: theme.accentLight,
                            borderColor: theme.accent,
                          },
                        ]}
                      >
                        <Text
                          style={[styles.listBadgeText, { color: theme.accent }]}
                          numberOfLines={1}
                        >
                          {task.listName}
                        </Text>
                      </TouchableOpacity>
                      {task.reminderAt != null
                        ? (() => {
                            const passedToday =
                              kind === "today" &&
                              nowMs != null &&
                              isReminderTimePassedToday(
                                task,
                                nowMs,
                                timeZone,
                                todayBounds
                              );
                            return (
                              <Text
                                testID={
                                  passedToday
                                    ? `smart-view-reminder-passed-${task.id}`
                                    : `smart-view-reminder-${task.id}`
                                }
                                style={[
                                  styles.reminderText,
                                  {
                                    color:
                                      kind === "overdue"
                                        ? theme.danger
                                        : passedToday
                                          ? warningColor
                                          : theme.textMuted,
                                    fontWeight:
                                      kind === "overdue" || passedToday
                                        ? "600"
                                        : "400",
                                  },
                                ]}
                              >
                                {formatReminderLabel(task.reminderAt, use24Hour)}
                              </Text>
                            );
                          })()
                        : null}
                      {subtasks.length > 0 ? (
                        <TouchableOpacity
                          testID={`smart-view-subtasks-toggle-${task.id}`}
                          onPress={() => toggleExpanded(task.id)}
                          accessibilityRole="button"
                          accessibilityLabel={`${completedSubtaskCount} of ${subtasks.length} ${subtasks.length === 1 ? "subtask" : "subtasks"}`}
                          style={[
                            styles.subtaskPill,
                            {
                              backgroundColor: theme.inputBg,
                              borderColor: theme.inputBorder,
                            },
                          ]}
                        >
                          {isExpanded ? (
                            <ChevronDown size={12} color={theme.textSecondary} />
                          ) : (
                            <ChevronRight size={12} color={theme.textSecondary} />
                          )}
                          <Text
                            style={[
                              styles.subtaskPillText,
                              { color: theme.textSecondary },
                            ]}
                          >
                            {`${completedSubtaskCount}/${subtasks.length} ${subtasks.length === 1 ? "subtask" : "subtasks"}`}
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </TouchableOpacity>

                  {!isSelectionMode && canEdit ? (
                    <TouchableOpacity
                      testID={`smart-view-timer-${task.id}`}
                      onPress={() => onToggleTimer(task)}
                      accessibilityRole="button"
                      accessibilityLabel={isRunning ? "Stop timer" : "Start timer"}
                      style={[
                        styles.timerBtn,
                        {
                          backgroundColor: isRunning
                            ? theme.accentLight
                            : theme.inputBg,
                          borderColor: isRunning
                            ? theme.accent
                            : theme.inputBorder,
                        },
                      ]}
                    >
                      {isRunning ? (
                        <Square size={14} color={theme.accent} />
                      ) : (
                        <Play size={14} color={theme.textSecondary} />
                      )}
                    </TouchableOpacity>
                  ) : null}
                </View>

                {!isSelectionMode &&
                kind === "unscheduled" &&
                canEdit &&
                onQuickSchedule ? (
                  <View style={styles.quickScheduleGroup}>
                    <TouchableOpacity
                      testID={`smart-view-quick-today-${task.id}`}
                      disabled={isQuickScheduling}
                      onPress={() => void onQuickSchedule(task, "today")}
                      accessibilityRole="button"
                      accessibilityLabel={`Schedule ${task.text} for Today`}
                      style={[
                        styles.quickScheduleBtn,
                        {
                          backgroundColor: theme.accentLight,
                          borderColor: theme.accent,
                          opacity: isQuickScheduling ? 0.55 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.quickScheduleText,
                          { color: theme.accent },
                        ]}
                      >
                        Today
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      testID={`smart-view-quick-tomorrow-${task.id}`}
                      disabled={isQuickScheduling}
                      onPress={() => void onQuickSchedule(task, "tomorrow")}
                      accessibilityRole="button"
                      accessibilityLabel={`Schedule ${task.text} for Tomorrow`}
                      style={[
                        styles.quickScheduleBtn,
                        {
                          backgroundColor: theme.inputBg,
                          borderColor: theme.inputBorder,
                          opacity: isQuickScheduling ? 0.55 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.quickScheduleText,
                          { color: theme.textPrimary },
                        ]}
                      >
                        Tomorrow
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : null}

                {isExpanded && subtasks.length > 0 ? (
                  <View
                    testID={`smart-view-subtasks-list-${task.id}`}
                    style={[
                      styles.subtaskList,
                      { borderTopColor: theme.cardBorder },
                    ]}
                  >
                    {subtasks.map((sub) => {
                      const subCanEdit = sub.canEdit !== false;
                      const subCompleteDisabled = !subCanEdit || isSelectionMode;
                      return (
                        <View
                          key={sub.id}
                          testID={`smart-view-subtask-${sub.id}`}
                          style={styles.subtaskRow}
                        >
                          <TouchableOpacity
                            testID={`smart-view-subtask-complete-${sub.id}`}
                            disabled={subCompleteDisabled}
                            onPress={() => triggerSmartTaskCompletion(sub)}
                            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: sub.completed }}
                            accessibilityLabel={`Complete ${sub.text}`}
                            style={[
                              styles.subtaskCheckbox,
                              {
                                borderColor: subCompleteDisabled
                                  ? theme.cardBorder
                                  : sub.completed && isChristmasTheme
                                  ? theme.success
                                  : theme.accent,
                                backgroundColor: sub.completed
                                  ? isChristmasTheme
                                    ? theme.success
                                    : theme.accent
                                  : "transparent",
                                opacity: subCompleteDisabled ? 0.5 : 1,
                              },
                            ]}
                          >
                            {sub.completed ? (
                              <Check size={10} color="#FFFFFF" />
                            ) : null}
                            <ChristmasSparkleBurst
                              triggerSeq={sparkleState?.taskId === sub.id ? sparkleState.seq : 0}
                              enabled={Boolean(festiveAnimationsActive)}
                            />
                          </TouchableOpacity>
                          <TouchableOpacity
                            testID={`smart-view-subtask-title-${sub.id}`}
                            disabled={isSelectionMode}
                            onPress={() => {
                              if (isSelectionMode) return;
                              if (subCanEdit) {
                                onEditTask(sub);
                              } else {
                                onSelectList(sub.listId);
                              }
                            }}
                            style={styles.subtaskTitleBtn}
                            accessibilityRole="button"
                            accessibilityLabel={sub.text}
                          >
                            <Text
                              style={[
                                styles.subtaskText,
                                {
                                  color: sub.completed
                                    ? theme.textMuted
                                    : theme.textPrimary,
                                  textDecorationLine: sub.completed
                                    ? "line-through"
                                    : "none",
                                },
                              ]}
                              numberOfLines={2}
                            >
                              {sub.text}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            );
          })}
        </ScrollView>
      )}

      <BulkActionBar
        visible={bulkBarVisible}
        selectedCount={selectedCount}
        isBusy={bulkBusy}
        availableLists={eligibleMoveLists}
        bottomOffset={
          hasActiveTimer
            ? FLOATING_TAB_BAR_HEIGHT + Math.max(insets.bottom, 12) + 74
            : undefined
        }
        onComplete={() => void handleBulkComplete()}
        onReschedule={(reminderAt) => void handleBulkReschedule(reminderAt)}
        onMoveToList={(targetListId) => void handleBulkMove(targetListId)}
        onDelete={handleBulkDelete}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: typography.xl,
    fontWeight: "800",
    flex: 1,
  },
  countPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  countText: {
    fontSize: typography.xs,
    fontWeight: "800",
  },
  loggedTodayPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  loggedTodayText: {
    fontSize: typography.xs,
    fontWeight: "700",
  },
  headerActionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    minHeight: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  headerActionText: {
    fontSize: typography.xs,
    fontWeight: "700",
  },
  triageBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  triageBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  triageBtnText: {
    fontSize: typography.xs,
    fontWeight: "700",
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xxl,
    gap: 10,
  },
  rowCard: {
    padding: spacing.sm,
    borderRadius: 14,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
    gap: 8,
  },
  rowMain: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  taskText: {
    fontSize: typography.sm,
    fontWeight: "600",
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  listBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  listBadgeText: {
    fontSize: 11,
    fontWeight: "700",
  },
  reminderText: {
    fontSize: typography.xs,
  },
  subtaskPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  subtaskPillText: {
    fontSize: 11,
    fontWeight: "600",
  },
  quickScheduleGroup: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    marginLeft: 32,
    gap: 6,
  },
  quickScheduleBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    minHeight: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  quickScheduleText: {
    fontSize: 11,
    fontWeight: "700",
  },
  subtaskList: {
    marginLeft: 32,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  subtaskRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 28,
  },
  subtaskCheckbox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  subtaskTitleBtn: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 2,
  },
  subtaskText: {
    fontSize: typography.xs,
    fontWeight: "500",
  },
  timerBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  centerState: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xxl,
    alignItems: "center",
    gap: 6,
  },
  emptyTitle: {
    fontSize: typography.md,
    fontWeight: "700",
  },
  emptyBody: {
    fontSize: typography.xs,
    textAlign: "center",
  },
});

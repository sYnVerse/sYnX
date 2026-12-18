import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { callMobileApi } from "../api/callMobileApi";
import { getMobileOnlineStatus, rescheduleOverdue as apiRescheduleOverdue } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import {
  API_ENDPOINTS,
  computeQuickScheduleReminderAt,
  getLocalTimeZone,
  getSmartViewCounts,
  groupSmartViewTasks,
  groupSubtasksByParentId,
  isForgottenTimer,
  reminderNotificationIdentifier,
  type OverdueRescheduleTarget,
  type PriorityLevel,
  type QuickScheduleTarget,
  type RecurrencePattern,
  type SmartViewTask,
  type SubtaskCompletionAction,
} from "../shared";
import { getErrorMessage } from "../utils/feedback";
import { promptForgottenTimerAdjustment } from "../utils/forgottenTimerPrompt";
import { parseOpenSubtasksConflict, promptOpenSubtasksAlert } from "./useSetTodoCompleted";

// Shared across hook instances (e.g. ListsScreen Smart View pane and BottomTabNavigator sticky timer bar).
const inFlightToggleCompleteIds = new Set<string>();
const inFlightSubtaskRetryIds = new Set<string>();

export function useSmartViews(options?: {
  fallbackLists?: {
    id: string;
    name: string;
    isArchived?: boolean;
    ownerId?: string;
    shareMode?: string;
  }[];
}) {
  const { user } = useAuth();
  const { showError, showSuccess, showToast } = useToast();
  const queryClient = useQueryClient();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isReschedulingOverdue, setIsReschedulingOverdue] = useState(false);
  const [quickSchedulingIds, setQuickSchedulingIds] = useState<Set<string>>(
    () => new Set()
  );

  useEffect(() => {
    const updateNow = () => setNowMs(Date.now());
    const intervalId = setInterval(updateNow, 60_000);
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        updateNow();
      }
    });
    return () => {
      clearInterval(intervalId);
      subscription.remove();
    };
  }, []);

  const {
    data: allTodosData,
    isLoading,
    refetch,
  } = useQuery<SmartViewTask[]>({
    queryKey: ["todos", "all"],
    queryFn: async () => {
      const res = await callMobileApi<{ todos?: SmartViewTask[] }>(API_ENDPOINTS.todos.listAll());
      return res.data.todos ?? [];
    },
    enabled: Boolean(user?.userId),
  });

  const sourceTodos: SmartViewTask[] = useMemo(() => {
    if (allTodosData !== undefined) {
      return allTodosData;
    }
    const activeLists = (options?.fallbackLists ?? []).filter(
      (l) => !l.isArchived
    );
    const cached: SmartViewTask[] = [];
    for (const list of activeLists) {
      const listTodos =
        queryClient.getQueryData<
          {
            id: string;
            text: string;
            completed: boolean;
            priority?: PriorityLevel;
            recurrence?: RecurrencePattern;
            reminderAt?: number;
            durationMinutes?: number;
            startedAt?: number;
            parentId?: string;
            createdAt?: number;
          }[]
        >(["todos", list.id]) ?? [];
      for (const t of listTodos) {
        cached.push({
          id: t.id,
          listId: list.id,
          listName: list.name,
          text: t.text,
          completed: t.completed,
          priority: t.priority,
          recurrence: t.recurrence,
          reminderAt: t.reminderAt ?? null,
          durationMinutes: t.durationMinutes ?? null,
          startedAt: t.startedAt ?? null,
          parentId: t.parentId ?? null,
          createdAt: t.createdAt,
          canEdit:
            list.ownerId === user?.userId ||
            list.shareMode === "public_edit",
          isOwner: list.ownerId === user?.userId,
        });
      }
    }
    return cached;
  }, [allTodosData, options?.fallbackLists, queryClient, user?.userId]);

  const timeZone = getLocalTimeZone();
  const counts = useMemo(
    () => getSmartViewCounts(sourceTodos, nowMs, timeZone),
    [nowMs, sourceTodos, timeZone]
  );
  const groups = useMemo(
    () => groupSmartViewTasks(sourceTodos, nowMs, timeZone),
    [nowMs, sourceTodos, timeZone]
  );
  const subtasksByParentId = useMemo(
    () => groupSubtasksByParentId(sourceTodos),
    [sourceTodos]
  );

  const syncCachesAndWidgets = useCallback(
    async (listIds: string[]) => {
      for (const id of listIds) {
        await queryClient.invalidateQueries({ queryKey: ["todos", id] });
      }
      await queryClient.invalidateQueries({ queryKey: ["todos", "all"] });
      await queryClient.invalidateQueries({ queryKey: ["time-stats"] });
      void import("../services/widgetSync")
        .then(({ syncAllWidgets }) => syncAllWidgets(queryClient))
        .catch(() => {});
    },
    [queryClient]
  );

  const submitToggleComplete = useCallback(
    async (task: SmartViewTask, subtaskAction?: SubtaskCompletionAction) => {
      if (subtaskAction && inFlightSubtaskRetryIds.has(task.id)) {
        return;
      }
      if (subtaskAction) {
        inFlightSubtaskRetryIds.add(task.id);
      }
      try {
        const res = await callMobileApi<{ completion?: { id?: string; durationSeconds?: number | null } }>(
          API_ENDPOINTS.todos.setCompleted(task.id),
          {
            completed: !task.completed,
            ...(task.recurrence && task.recurrence !== "none"
              ? { expectedReminderAt: task.reminderAt ?? null }
              : {}),
            ...(subtaskAction ? { subtaskAction } : {}),
            source: "app",
          }
        );
        const completion = res.data?.completion as
          | { id?: string; durationSeconds?: number | null }
          | undefined;
        if (
          !task.completed &&
          completion?.id &&
          completion.durationSeconds != null &&
          isForgottenTimer(completion.durationSeconds, task.durationMinutes)
        ) {
          promptForgottenTimerAdjustment({
            completionId: completion.id,
            todoId: task.id,
            taskText: task.text,
            elapsedSeconds: completion.durationSeconds,
            estimatedMinutes: task.durationMinutes ?? null,
            queryClient,
          });
        }
        await syncCachesAndWidgets([task.listId]);
      } catch (err) {
        if (!subtaskAction) {
          throw err;
        }
        showError(getErrorMessage(err, "Couldn't update task"));
      } finally {
        if (subtaskAction) {
          inFlightSubtaskRetryIds.delete(task.id);
          inFlightToggleCompleteIds.delete(task.id);
        }
      }
    },
    [queryClient, showError, syncCachesAndWidgets]
  );

  const toggleComplete = useCallback(
    async (task: SmartViewTask) => {
      if (task.canEdit === false) return;
      if (inFlightToggleCompleteIds.has(task.id)) return;
      inFlightToggleCompleteIds.add(task.id);
      let keepLockUntilPromptSettles = false;
      try {
        await submitToggleComplete(task);
      } catch (err) {
        if (!task.completed) {
          const conflict = parseOpenSubtasksConflict(err, queryClient, task.listId, task.id);
          if (conflict) {
            keepLockUntilPromptSettles = true;
            queryClient.invalidateQueries({ queryKey: ["todos", task.listId] }).catch(() => {});
            let actionSelected = false;
            const releasePromptLock = () => {
              if (actionSelected) return;
              inFlightToggleCompleteIds.delete(task.id);
            };
            promptOpenSubtasksAlert(
              conflict.openCount,
              (selectedAction) => {
                actionSelected = true;
                void submitToggleComplete(task, selectedAction);
              },
              conflict.pendingDeleteCount,
              releasePromptLock
            );
            return;
          }
        }
        showError(getErrorMessage(err, "Couldn't update task"));
      } finally {
        if (!keepLockUntilPromptSettles) {
          inFlightToggleCompleteIds.delete(task.id);
        }
      }
    },
    [queryClient, showError, submitToggleComplete]
  );

  const toggleTimer = useCallback(
    async (task: SmartViewTask) => {
      if (task.canEdit === false) return;
      try {
        if (task.startedAt != null) {
          await callMobileApi(API_ENDPOINTS.todos.cancelStart(task.id));
        } else {
          await callMobileApi(API_ENDPOINTS.todos.start(task.id), {
            startedAt: Date.now(),
          });
        }
        await syncCachesAndWidgets([task.listId]);
      } catch (err) {
        showError(getErrorMessage(err, "Couldn't update timer"));
      }
    },
    [showError, syncCachesAndWidgets]
  );

  const saveEditedTask = useCallback(
    async (task: SmartViewTask, payload: Record<string, unknown>) => {
      try {
        await callMobileApi(API_ENDPOINTS.todos.update(task.id), payload);
        const targetListId =
          typeof payload.listId === "string" && payload.listId !== task.listId
            ? payload.listId
            : null;
        await syncCachesAndWidgets(
          targetListId ? [task.listId, targetListId] : [task.listId]
        );
      } catch (err) {
        showError(getErrorMessage(err, "Couldn't save task"));
        throw err;
      }
    },
    [showError, syncCachesAndWidgets]
  );

  const rescheduleOverdue = useCallback(
    async (target: OverdueRescheduleTarget) => {
      if (isReschedulingOverdue) return;
      if (!getMobileOnlineStatus()) {
        showError("You're offline. Connect to reschedule overdue tasks.");
        return;
      }
      setIsReschedulingOverdue(true);
      try {
        const result = await apiRescheduleOverdue({ target, timeZone });
        const count = result?.updatedCount ?? 0;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["todos"] }),
          queryClient.invalidateQueries({ queryKey: ["smart-views"] }),
          queryClient.invalidateQueries({ queryKey: ["lists"] }),
        ]);
        void import("../services/widgetSync")
          .then(({ syncAllWidgets }) => syncAllWidgets(queryClient))
          .catch(() => {});
        const targetLabel = target === "today" ? "Today" : "Tomorrow";
        if (count > 0) {
          showSuccess(
            `Rescheduled ${count} overdue task${count === 1 ? "" : "s"} to ${targetLabel}`
          );
        } else {
          showToast("No overdue tasks to reschedule", "info");
        }
      } catch (err) {
        showError(getErrorMessage(err, "Couldn't reschedule overdue tasks"));
      } finally {
        setIsReschedulingOverdue(false);
      }
    },
    [isReschedulingOverdue, queryClient, showError, showSuccess, showToast, timeZone]
  );

  const quickScheduleTask = useCallback(
    async (task: SmartViewTask, target: QuickScheduleTarget) => {
      if (task.canEdit === false) return;
      if (quickSchedulingIds.has(task.id)) return;
      if (!getMobileOnlineStatus()) {
        showError("You're offline. Connect to schedule tasks.");
        return;
      }

      setQuickSchedulingIds((prev) => {
        const next = new Set(prev);
        next.add(task.id);
        return next;
      });

      try {
        const reminderAt = computeQuickScheduleReminderAt(
          target,
          Date.now(),
          timeZone
        );
        await callMobileApi(API_ENDPOINTS.todos.update(task.id), {
          reminderAt,
        });

        queryClient.setQueryData<SmartViewTask[]>(
          ["todos", "all"],
          (prev) =>
            prev
              ? prev.map((t) => (t.id === task.id ? { ...t, reminderAt } : t))
              : prev
        );

        if (reminderAt > Date.now()) {
          void import("../services/notifications")
            .then(({ scheduleLocalNotification }) =>
              scheduleLocalNotification(
                reminderNotificationIdentifier(task.id),
                task.listName || "Reminder",
                task.text,
                reminderAt,
                {
                  todoId: task.id,
                  listId: task.listId,
                  accountUserId: user?.userId,
                  recurrence: task.recurrence,
                  expectedReminderAt: reminderAt,
                }
              )
            )
            .catch(() => {});
        }

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["todos", task.listId] }),
          queryClient.invalidateQueries({ queryKey: ["todos", "all"] }),
          queryClient.invalidateQueries({ queryKey: ["lists"] }),
          queryClient.invalidateQueries({ queryKey: ["smart-views"] }),
        ]);

        void import("../services/widgetSync")
          .then(({ syncAllWidgets }) => syncAllWidgets(queryClient))
          .catch(() => {});

        const targetLabel =
          target === "today"
            ? "Today"
            : target === "tomorrow"
              ? "Tomorrow"
              : "Next Week";
        showSuccess(`Scheduled for ${targetLabel}`);
      } catch (err) {
        showError(getErrorMessage(err, "Couldn't schedule task"));
      } finally {
        setQuickSchedulingIds((prev) => {
          if (!prev.has(task.id)) return prev;
          const next = new Set(prev);
          next.delete(task.id);
          return next;
        });
      }
    },
    [
      queryClient,
      quickSchedulingIds,
      showError,
      showSuccess,
      timeZone,
      user?.userId,
    ]
  );

  return {
    sourceTodos,
    isLoading,
    refetchAllTodos: refetch,
    nowMs,
    timeZone,
    counts,
    groups,
    subtasksByParentId,
    toggleComplete,
    toggleTimer,
    saveEditedTask,
    rescheduleOverdue,
    isReschedulingOverdue,
    quickScheduleTask,
    quickSchedulingIds: quickSchedulingIds as ReadonlySet<string>,
  };
}

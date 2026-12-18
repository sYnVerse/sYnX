import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState, Platform } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { callMobileApi } from "../api/callMobileApi";
import { getMobileOnlineStatus, rescheduleOverdue as apiRescheduleOverdue } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { useToast } from "../context/ToastContext";
import {
  API_ENDPOINTS,
  applySetCompletedLocal,
  applySetCompletedWithSubtasksLocal,
  computeQuickScheduleReminderAt,
  getIncompleteSubtasks,
  getLocalTimeZone,
  getSmartViewCounts,
  groupSmartViewTasks,
  groupSubtasksByParentId,
  isForgottenTimer,
  reminderNotificationIdentifier,
  shouldPromptSubtaskCompletion,
  type OverdueRescheduleTarget,
  type PriorityLevel,
  type QuickScheduleTarget,
  type RecurrencePattern,
  type SmartViewTask,
  type SubtaskCompletionAction,
  type TodoItem,
} from "../shared";
import { getErrorMessage, triggerErrorHaptic } from "../utils/feedback";
import { promptForgottenTimerAdjustment } from "../utils/forgottenTimerPrompt";
import {
  findTodoInCache,
  parseOpenSubtasksConflict,
  patchTodosCache,
  promptOpenSubtasksAlert,
  restoreTodoInCache,
} from "./useSetTodoCompleted";

// Shared across hook instances (e.g. ListsScreen Smart View pane and BottomTabNavigator sticky timer bar).
const inFlightToggleCompleteIds = new Set<string>();
const inFlightSubtaskRetryIds = new Set<string>();

function mergeConfirmedSmartViewTask(
  existing: SmartViewTask,
  confirmed: TodoItem
): SmartViewTask {
  return {
    ...existing,
    ...confirmed,
    parentId: confirmed.parentId ?? null,
    reminderAt: confirmed.reminderAt ?? null,
    durationMinutes: confirmed.durationMinutes ?? null,
    startedAt: confirmed.startedAt ?? null,
    listName: existing.listName,
    canEdit: existing.canEdit,
    isOwner: existing.isOwner,
    shareMode: existing.shareMode,
    canDeleteDirectly:
      confirmed.canDeleteDirectly ?? existing.canDeleteDirectly,
    pendingDelete: confirmed.pendingDelete ?? existing.pendingDelete,
  };
}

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
  const { hapticsEnabled } = useTheme();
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
      await Promise.all([
        ...listIds.map((id) =>
          queryClient.invalidateQueries({ queryKey: ["todos", id] })
        ),
        queryClient.invalidateQueries({ queryKey: ["todos", "all"] }),
        queryClient.invalidateQueries({ queryKey: ["time-stats"] }),
      ]);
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

      const targetCompleted = !task.completed;
      const prevAllTodos =
        typeof queryClient.getQueryData === "function"
          ? queryClient.getQueryData<SmartViewTask[]>(["todos", "all"])
          : undefined;
      const prevAllItem = prevAllTodos?.find((t) => t.id === task.id);
      const prevListTodos =
        typeof queryClient.getQueryData === "function"
          ? queryClient.getQueryData<TodoItem[]>(["todos", task.listId])
          : undefined;
      const prevListItem = findTodoInCache(prevListTodos, task.id);

      const applyOptimistic = () => {
        if (typeof queryClient.setQueryData !== "function") return;
        queryClient.setQueryData<SmartViewTask[]>(["todos", "all"], (old) => {
          if (!old) return old;
          return subtaskAction
            ? applySetCompletedWithSubtasksLocal(
                old,
                task.id,
                targetCompleted,
                subtaskAction,
                timeZone
              )
            : old.map((item) =>
                item.id === task.id
                  ? applySetCompletedLocal(item, targetCompleted, timeZone).todo
                  : item
              );
        });
        queryClient.setQueryData<TodoItem[]>(["todos", task.listId], (old) => {
          if (!old) return old;
          return subtaskAction
            ? applySetCompletedWithSubtasksLocal(
                old,
                task.id,
                targetCompleted,
                subtaskAction,
                timeZone
              )
            : patchTodosCache(
                old,
                task.id,
                (item) => applySetCompletedLocal(item, targetCompleted, timeZone).todo
              );
        });
      };

      const rollbackCaches = () => {
        if (typeof queryClient.setQueryData !== "function") return;
        if (subtaskAction) {
          queryClient.setQueryData<SmartViewTask[] | undefined>(
            ["todos", "all"],
            prevAllTodos
          );
          queryClient.setQueryData<TodoItem[] | undefined>(
            ["todos", task.listId],
            prevListTodos
          );
          return;
        }
        if (prevAllTodos === undefined) {
          queryClient.setQueryData<SmartViewTask[] | undefined>(
            ["todos", "all"],
            undefined
          );
        } else if (prevAllItem) {
          queryClient.setQueryData<SmartViewTask[]>(["todos", "all"], (old) => {
            if (!old) return prevAllTodos;
            if (!old.some((t) => t.id === task.id)) {
              const origIdx = prevAllTodos.findIndex((t) => t.id === task.id);
              const insertAt = origIdx >= 0 ? Math.min(origIdx, old.length) : 0;
              return [...old.slice(0, insertAt), prevAllItem, ...old.slice(insertAt)];
            }
            return old.map((t) => (t.id === task.id ? prevAllItem : t));
          });
        }
        if (prevListTodos !== undefined || prevListItem !== undefined) {
          restoreTodoInCache(queryClient, task.listId, task.id, {
            listSnapshot: prevListTodos,
            itemSnapshot: prevListItem,
          });
        } else {
          queryClient.setQueryData<TodoItem[] | undefined>(
            ["todos", task.listId],
            undefined
          );
        }
      };

      try {
        if (hapticsEnabled && Platform.OS !== "web") {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
            () => {}
          );
        }
        applyOptimistic();
        await Promise.all([
          typeof queryClient.cancelQueries === "function"
            ? queryClient.cancelQueries({ queryKey: ["todos", "all"] })
            : Promise.resolve(),
          typeof queryClient.cancelQueries === "function"
            ? queryClient.cancelQueries({ queryKey: ["todos", task.listId] })
            : Promise.resolve(),
        ]);
        applyOptimistic();

        const res = await callMobileApi<{
          todo?: TodoItem;
          rescheduled?: boolean;
          alreadyCompleted?: boolean;
          updatedSubtasks?: TodoItem[];
          completion?: { id?: string; durationSeconds?: number | null } | null;
        }>(API_ENDPOINTS.todos.setCompleted(task.id), {
          completed: targetCompleted,
          ...(task.recurrence && task.recurrence !== "none"
            ? { expectedReminderAt: task.reminderAt ?? null }
            : {}),
          ...(subtaskAction ? { subtaskAction } : {}),
          source: "app",
        });

        const confirmedTodo = res.data?.todo;
        const updatedSubtasks = res.data?.updatedSubtasks ?? [];
        if (typeof queryClient.setQueryData === "function") {
          const subtaskMap = new Map(updatedSubtasks.map((st) => [st.id, st]));
          if (confirmedTodo || updatedSubtasks.length > 0) {
            queryClient.setQueryData<SmartViewTask[]>(["todos", "all"], (old) => {
              if (!old) return old;
              return old.map((item) => {
                if (confirmedTodo && item.id === confirmedTodo.id) {
                  return mergeConfirmedSmartViewTask(item, confirmedTodo);
                }
                const updatedSub = subtaskMap.get(item.id);
                if (updatedSub) {
                  return mergeConfirmedSmartViewTask(item, updatedSub);
                }
                return item;
              });
            });
          }
          if (confirmedTodo) {
            if (updatedSubtasks.length > 0 || subtaskAction) {
              queryClient.setQueryData<TodoItem[]>(["todos", task.listId], (old) => {
                if (!old) return old;
                return old.map((item) => {
                  const updatedSub = subtaskMap.get(item.id);
                  if (updatedSub) {
                    return {
                      ...updatedSub,
                      subtasks: item.subtasks,
                    };
                  }
                  if (item.id === confirmedTodo.id) {
                    return {
                      ...item,
                      ...confirmedTodo,
                      subtasks: item.subtasks
                        ?.filter(
                          (s) => !(subtaskAction === "promote" && subtaskMap.has(s.id))
                        )
                        .map((s) => subtaskMap.get(s.id) ?? s),
                    };
                  }
                  if (
                    item.subtasks?.some(
                      (s) => s.id === confirmedTodo.id || subtaskMap.has(s.id)
                    )
                  ) {
                    return {
                      ...item,
                      subtasks: item.subtasks.map((s) => {
                        if (s.id === confirmedTodo.id) {
                          return { ...s, ...confirmedTodo };
                        }
                        return subtaskMap.get(s.id) ?? s;
                      }),
                    };
                  }
                  return item;
                });
              });
            } else {
              queryClient.setQueryData<TodoItem[]>(["todos", task.listId], (old) =>
                patchTodosCache(old, confirmedTodo.id, (item) => ({
                  ...item,
                  ...confirmedTodo,
                  subtasks: item.subtasks ?? confirmedTodo.subtasks,
                }))
              );
            }
          }
        }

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
        void syncCachesAndWidgets([task.listId]);
      } catch (err) {
        rollbackCaches();
        if (!subtaskAction) {
          throw err;
        }
        triggerErrorHaptic(hapticsEnabled);
        showError(getErrorMessage(err, "Couldn't update task"));
      } finally {
        if (subtaskAction) {
          inFlightSubtaskRetryIds.delete(task.id);
          inFlightToggleCompleteIds.delete(task.id);
        }
      }
    },
    [hapticsEnabled, queryClient, showError, syncCachesAndWidgets, timeZone]
  );

  const toggleComplete = useCallback(
    async (task: SmartViewTask) => {
      if (task.canEdit === false) return;
      if (inFlightToggleCompleteIds.has(task.id)) return;
      inFlightToggleCompleteIds.add(task.id);
      let keepLockUntilPromptSettles = false;

      const openSubtasksPrompt = (
        openCount: number,
        pendingDeleteCount: number
      ) => {
        keepLockUntilPromptSettles = true;
        let settled = false;
        const releasePromptLock = () => {
          if (settled) return;
          settled = true;
          inFlightToggleCompleteIds.delete(task.id);
        };
        try {
          promptOpenSubtasksAlert(
            openCount,
            (selectedAction) => {
              settled = true;
              void submitToggleComplete(task, selectedAction);
            },
            pendingDeleteCount,
            releasePromptLock
          );
        } catch (err) {
          keepLockUntilPromptSettles = false;
          releasePromptLock();
          throw err;
        }
      };

      try {
        const desiredCompleted = !task.completed;
        if (shouldPromptSubtaskCompletion(task, desiredCompleted, sourceTodos)) {
          const incompleteSubtasks = getIncompleteSubtasks(task, sourceTodos);
          const pendingDeleteCount = incompleteSubtasks.filter(
            (st) => st.pendingDelete
          ).length;
          openSubtasksPrompt(incompleteSubtasks.length, pendingDeleteCount);
          return;
        }
        const cachedListTodos =
          typeof queryClient.getQueryData === "function"
            ? queryClient.getQueryData<TodoItem[]>(["todos", task.listId])
            : undefined;
        if (
          cachedListTodos &&
          shouldPromptSubtaskCompletion(task, desiredCompleted, cachedListTodos)
        ) {
          const incompleteSubtasks = getIncompleteSubtasks(task, cachedListTodos);
          const pendingDeleteCount = incompleteSubtasks.filter(
            (st) => st.pendingDelete
          ).length;
          openSubtasksPrompt(incompleteSubtasks.length, pendingDeleteCount);
          return;
        }
        await submitToggleComplete(task);
      } catch (err) {
        if (!task.completed) {
          const conflict = parseOpenSubtasksConflict(
            err,
            queryClient,
            task.listId,
            task.id
          );
          if (conflict) {
            queryClient
              .invalidateQueries({ queryKey: ["todos", task.listId] })
              .catch(() => {});
            openSubtasksPrompt(conflict.openCount, conflict.pendingDeleteCount);
            return;
          }
        }
        triggerErrorHaptic(hapticsEnabled);
        showError(getErrorMessage(err, "Couldn't update task"));
      } finally {
        if (!keepLockUntilPromptSettles) {
          inFlightToggleCompleteIds.delete(task.id);
        }
      }
    },
    [hapticsEnabled, queryClient, showError, sourceTodos, submitToggleComplete]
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

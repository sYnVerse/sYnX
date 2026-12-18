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
  computeRescheduledReminderAt,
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
import {
  getErrorMessage,
  triggerErrorHaptic,
  triggerImpactHaptic,
} from "../utils/feedback";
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
const inFlightToggleTimerIds = new Set<string>();
let deferredAllTodosInvalidation = false;

export function resetSmartViewLocksForTest(): void {
  inFlightToggleCompleteIds.clear();
  inFlightSubtaskRetryIds.clear();
  inFlightToggleTimerIds.clear();
  deferredAllTodosInvalidation = false;
}

async function cancelTodoQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  listIds: readonly string[]
): Promise<void> {
  if (typeof queryClient.cancelQueries !== "function") return;
  const uniqueListIds = Array.from(new Set(listIds));
  await Promise.all([
    queryClient.cancelQueries({ queryKey: ["todos", "all"] }),
    ...uniqueListIds.map((id) =>
      queryClient.cancelQueries({ queryKey: ["todos", id] })
    ),
  ]);
}

function restoreSmartViewTaskItem(
  queryClient: ReturnType<typeof useQueryClient>,
  taskId: string,
  prevAllTodos: SmartViewTask[] | undefined,
  prevAllItem: SmartViewTask | undefined
): void {
  if (typeof queryClient.setQueryData !== "function") return;
  if (prevAllTodos === undefined) {
    queryClient.setQueryData<SmartViewTask[] | undefined>(
      ["todos", "all"],
      undefined
    );
    return;
  }
  if (!prevAllItem) return;
  queryClient.setQueryData<SmartViewTask[]>(["todos", "all"], (old) => {
    if (!old) return prevAllTodos;
    if (!old.some((t) => t.id === taskId)) {
      const origIdx = prevAllTodos.findIndex((t) => t.id === taskId);
      const insertAt = origIdx >= 0 ? Math.min(origIdx, old.length) : 0;
      return [...old.slice(0, insertAt), prevAllItem, ...old.slice(insertAt)];
    }
    return old.map((t) => (t.id === taskId ? prevAllItem : t));
  });
}

function restoreListTodoItem(
  queryClient: ReturnType<typeof useQueryClient>,
  listId: string,
  taskId: string,
  prevListTodos: TodoItem[] | undefined,
  prevListItem: TodoItem | undefined
): void {
  if (typeof queryClient.setQueryData !== "function") return;
  if (prevListTodos !== undefined || prevListItem !== undefined) {
    restoreTodoInCache(queryClient, listId, taskId, {
      listSnapshot: prevListTodos,
      itemSnapshot: prevListItem,
    });
  } else {
    queryClient.setQueryData<TodoItem[] | undefined>(
      ["todos", listId],
      undefined
    );
  }
}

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
  const { hapticsEnabled, notifyTaskCompleted } = useTheme();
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
    async (
      listIds: string[],
      syncOptions?: { skipAllTodos?: boolean }
    ) => {
      const skipAllTodos = Boolean(syncOptions?.skipAllTodos);
      if (skipAllTodos) {
        deferredAllTodosInvalidation = true;
      } else {
        deferredAllTodosInvalidation = false;
      }
      await Promise.all([
        ...listIds.map((id) =>
          queryClient.invalidateQueries({ queryKey: ["todos", id] })
        ),
        ...(skipAllTodos
          ? []
          : [queryClient.invalidateQueries({ queryKey: ["todos", "all"] })]),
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
        restoreSmartViewTaskItem(queryClient, task.id, prevAllTodos, prevAllItem);
        restoreListTodoItem(
          queryClient,
          task.listId,
          task.id,
          prevListTodos,
          prevListItem
        );
      };

      try {
        if (targetCompleted) {
          notifyTaskCompleted?.();
        }
        if (hapticsEnabled && Platform.OS !== "web") {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
            () => {}
          );
        }
        applyOptimistic();
        await cancelTodoQueries(queryClient, [task.listId]);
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
        inFlightToggleCompleteIds.delete(task.id);
        void syncCachesAndWidgets([task.listId], {
          skipAllTodos: inFlightToggleCompleteIds.size > 0,
        });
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
          if (deferredAllTodosInvalidation && inFlightToggleCompleteIds.size === 0) {
            deferredAllTodosInvalidation = false;
            void queryClient.invalidateQueries({ queryKey: ["todos", "all"] });
          }
        }
      }
    },
    [hapticsEnabled, notifyTaskCompleted, queryClient, showError, syncCachesAndWidgets, timeZone]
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
          if (deferredAllTodosInvalidation && inFlightToggleCompleteIds.size === 0) {
            deferredAllTodosInvalidation = false;
            void queryClient.invalidateQueries({ queryKey: ["todos", "all"] });
          }
        }
      }
    },
    [hapticsEnabled, queryClient, showError, sourceTodos, submitToggleComplete]
  );

  const toggleTimer = useCallback(
    async (task: SmartViewTask) => {
      if (task.canEdit === false) return;
      if (inFlightToggleTimerIds.has(task.id)) return;
      inFlightToggleTimerIds.add(task.id);

      const isStopping = task.startedAt != null;
      const nextStartedAt = isStopping ? null : Date.now();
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
        queryClient.setQueryData<SmartViewTask[]>(["todos", "all"], (old) =>
          old
            ? old.map((item) =>
                item.id === task.id ? { ...item, startedAt: nextStartedAt } : item
              )
            : old
        );
        queryClient.setQueryData<TodoItem[]>(["todos", task.listId], (old) =>
          patchTodosCache(old, task.id, (item) => ({
            ...item,
            startedAt: nextStartedAt,
          }))
        );
      };

      try {
        triggerImpactHaptic(hapticsEnabled);
        applyOptimistic();
        await cancelTodoQueries(queryClient, [task.listId]);
        applyOptimistic();

        const res = isStopping
          ? await callMobileApi<{ todo?: TodoItem }>(
              API_ENDPOINTS.todos.cancelStart(task.id)
            )
          : await callMobileApi<{ todo?: TodoItem }>(
              API_ENDPOINTS.todos.start(task.id),
              { startedAt: nextStartedAt }
            );

        const confirmedTodo = res.data?.todo;
        if (confirmedTodo && typeof queryClient.setQueryData === "function") {
          queryClient.setQueryData<SmartViewTask[]>(["todos", "all"], (old) =>
            old
              ? old.map((item) =>
                  item.id === confirmedTodo.id
                    ? mergeConfirmedSmartViewTask(item, confirmedTodo)
                    : item
                )
              : old
          );
          queryClient.setQueryData<TodoItem[]>(["todos", task.listId], (old) =>
            patchTodosCache(old, confirmedTodo.id, (item) => ({
              ...item,
              ...confirmedTodo,
              subtasks: item.subtasks ?? confirmedTodo.subtasks,
            }))
          );
        }

        void syncCachesAndWidgets([task.listId]);
      } catch (err) {
        restoreSmartViewTaskItem(queryClient, task.id, prevAllTodos, prevAllItem);
        restoreListTodoItem(
          queryClient,
          task.listId,
          task.id,
          prevListTodos,
          prevListItem
        );
        triggerErrorHaptic(hapticsEnabled);
        showError(getErrorMessage(err, "Couldn't update timer"));
      } finally {
        inFlightToggleTimerIds.delete(task.id);
      }
    },
    [hapticsEnabled, queryClient, showError, syncCachesAndWidgets]
  );

  const saveEditedTask = useCallback(
    async (task: SmartViewTask, payload: Record<string, unknown>) => {
      const targetListId =
        typeof payload.listId === "string" && payload.listId !== task.listId
          ? payload.listId
          : null;
      const destListId = targetListId ?? task.listId;
      const affectedListIds = targetListId
        ? [task.listId, targetListId]
        : [task.listId];

      const prevAllTodos =
        typeof queryClient.getQueryData === "function"
          ? queryClient.getQueryData<SmartViewTask[]>(["todos", "all"])
          : undefined;
      const prevSourceListTodos =
        typeof queryClient.getQueryData === "function"
          ? queryClient.getQueryData<TodoItem[]>(["todos", task.listId])
          : undefined;
      const prevTargetListTodos =
        targetListId && typeof queryClient.getQueryData === "function"
          ? queryClient.getQueryData<TodoItem[]>(["todos", targetListId])
          : undefined;

      const resolvedTargetListName = targetListId
        ? options?.fallbackLists?.find((l) => l.id === targetListId)?.name ??
          (typeof queryClient.getQueryData === "function"
            ? queryClient
                .getQueryData<{ id: string; name: string }[]>(["lists"])
                ?.find((l) => l.id === targetListId)?.name
            : undefined)
        : undefined;

      const buildSmartPatch = (item: SmartViewTask): SmartViewTask => ({
        ...item,
        ...(typeof payload.text === "string" ? { text: payload.text } : {}),
        ...(typeof payload.priority === "string"
          ? { priority: payload.priority }
          : {}),
        ...(typeof payload.recurrence === "string"
          ? { recurrence: payload.recurrence }
          : {}),
        ...("reminderAt" in payload
          ? {
              reminderAt:
                (payload.reminderAt as number | null | undefined) ?? null,
            }
          : {}),
        ...("durationMinutes" in payload
          ? {
              durationMinutes:
                (payload.durationMinutes as number | null | undefined) ?? null,
            }
          : {}),
        ...(targetListId
          ? {
              listId: targetListId,
              ...(resolvedTargetListName
                ? { listName: resolvedTargetListName }
                : {}),
            }
          : {}),
      });

      const buildListPatch = (item: TodoItem): TodoItem => ({
        ...item,
        ...(typeof payload.text === "string" ? { text: payload.text } : {}),
        ...(typeof payload.priority === "string"
          ? { priority: payload.priority as PriorityLevel }
          : {}),
        ...(typeof payload.recurrence === "string"
          ? { recurrence: payload.recurrence as RecurrencePattern }
          : {}),
        ...("reminderAt" in payload
          ? {
              reminderAt:
                (payload.reminderAt as number | null | undefined) ?? undefined,
            }
          : {}),
        ...("durationMinutes" in payload
          ? {
              durationMinutes:
                (payload.durationMinutes as number | null | undefined) ?? null,
            }
          : {}),
        ...(targetListId ? { listId: targetListId } : {}),
      });

      const applyOptimistic = () => {
        if (typeof queryClient.setQueryData !== "function") return;
        queryClient.setQueryData<SmartViewTask[]>(["todos", "all"], (old) =>
          old
            ? old.map((item) => {
                if (item.id === task.id) return buildSmartPatch(item);
                if (targetListId && item.parentId === task.id) {
                  return {
                    ...item,
                    listId: targetListId,
                    ...(resolvedTargetListName
                      ? { listName: resolvedTargetListName }
                      : {}),
                  };
                }
                return item;
              })
            : old
        );

        if (!targetListId) {
          queryClient.setQueryData<TodoItem[]>(["todos", task.listId], (old) =>
            patchTodosCache(old, task.id, buildListPatch)
          );
          return;
        }

        const movedFromSource: TodoItem[] = [];
        queryClient.setQueryData<TodoItem[]>(["todos", task.listId], (old) => {
          if (!old) return old;
          const remaining: TodoItem[] = [];
          for (const item of old) {
            if (item.id === task.id) {
              movedFromSource.push(buildListPatch(item));
              continue;
            }
            if (item.parentId === task.id) {
              movedFromSource.push({ ...item, listId: targetListId });
              continue;
            }
            remaining.push(item);
          }
          return remaining;
        });

        queryClient.setQueryData<TodoItem[]>(["todos", targetListId], (old) => {
          if (!old) return old;
          const fallbackItem: TodoItem = {
            id: task.id,
            listId: targetListId,
            text:
              typeof payload.text === "string" ? payload.text : task.text,
            completed: task.completed,
            createdAt: task.createdAt ?? Date.now(),
            priority: ((payload.priority as PriorityLevel | undefined) ??
              (task.priority as PriorityLevel | undefined) ??
              "none") as PriorityLevel,
            reminderAt:
              "reminderAt" in payload
                ? ((payload.reminderAt as number | null | undefined) ??
                  undefined)
                : (task.reminderAt ?? undefined),
            reminderSent: false,
            parentId: task.parentId ?? null,
            recurrence: ((payload.recurrence as RecurrencePattern | undefined) ??
              (task.recurrence as RecurrencePattern | undefined) ??
              "none") as RecurrencePattern,
            durationMinutes:
              "durationMinutes" in payload
                ? ((payload.durationMinutes as number | null | undefined) ??
                  null)
                : (task.durationMinutes ?? null),
            startedAt: task.startedAt ?? null,
          };
          const toInsert =
            movedFromSource.length > 0 ? movedFromSource : [fallbackItem];
          const existingIds = new Set(old.map((t) => t.id));
          const deduped = toInsert.filter((t) => !existingIds.has(t.id));
          return deduped.length > 0 ? [...old, ...deduped] : old;
        });
      };

      const rollbackCaches = () => {
        if (typeof queryClient.setQueryData !== "function") return;
        queryClient.setQueryData<SmartViewTask[] | undefined>(
          ["todos", "all"],
          prevAllTodos
        );
        queryClient.setQueryData<TodoItem[] | undefined>(
          ["todos", task.listId],
          prevSourceListTodos
        );
        if (targetListId) {
          queryClient.setQueryData<TodoItem[] | undefined>(
            ["todos", targetListId],
            prevTargetListTodos
          );
        }
      };

      try {
        applyOptimistic();
        await cancelTodoQueries(queryClient, affectedListIds);
        applyOptimistic();

        const res = await callMobileApi<{ todo?: TodoItem }>(
          API_ENDPOINTS.todos.update(task.id),
          payload
        );
        const confirmedTodo = res.data?.todo;
        if (confirmedTodo && typeof queryClient.setQueryData === "function") {
          queryClient.setQueryData<SmartViewTask[]>(["todos", "all"], (old) =>
            old
              ? old.map((item) =>
                  item.id === confirmedTodo.id
                    ? {
                        ...mergeConfirmedSmartViewTask(item, confirmedTodo),
                        ...(resolvedTargetListName && targetListId
                          ? { listName: resolvedTargetListName }
                          : {}),
                      }
                    : item
                )
              : old
          );
          queryClient.setQueryData<TodoItem[]>(["todos", destListId], (old) =>
            patchTodosCache(old, confirmedTodo.id, (item) => ({
              ...item,
              ...confirmedTodo,
              subtasks: item.subtasks ?? confirmedTodo.subtasks,
            }))
          );
        }
        void syncCachesAndWidgets(affectedListIds);
      } catch (err) {
        rollbackCaches();
        triggerErrorHaptic(hapticsEnabled);
        showError(getErrorMessage(err, "Couldn't save task"));
        throw err;
      }
    },
    [
      hapticsEnabled,
      options?.fallbackLists,
      queryClient,
      showError,
      syncCachesAndWidgets,
    ]
  );

  const rescheduleOverdue = useCallback(
    async (target: OverdueRescheduleTarget) => {
      if (isReschedulingOverdue) return;
      if (!getMobileOnlineStatus()) {
        showError("You're offline. Connect to reschedule overdue tasks.");
        return;
      }
      setIsReschedulingOverdue(true);

      const now = Date.now();
      const nextReminderById = new Map<string, number>();
      const affectedListIds = new Set<string>();
      for (const task of groups.overdue) {
        if (task.canEdit === false || task.reminderAt == null) continue;
        nextReminderById.set(
          task.id,
          computeRescheduledReminderAt(task.reminderAt, target, now, timeZone)
        );
        affectedListIds.add(task.listId);
      }
      const affectedListIdList = Array.from(affectedListIds);

      const prevAllTodos =
        typeof queryClient.getQueryData === "function"
          ? queryClient.getQueryData<SmartViewTask[]>(["todos", "all"])
          : undefined;
      const prevListSnapshots = new Map<string, TodoItem[] | undefined>();
      if (typeof queryClient.getQueryData === "function") {
        for (const listId of affectedListIdList) {
          prevListSnapshots.set(
            listId,
            queryClient.getQueryData<TodoItem[]>(["todos", listId])
          );
        }
      }

      const applyOptimistic = () => {
        if (
          typeof queryClient.setQueryData !== "function" ||
          nextReminderById.size === 0
        ) {
          return;
        }
        queryClient.setQueryData<SmartViewTask[]>(["todos", "all"], (old) =>
          old
            ? old.map((item) => {
                const nextAt = nextReminderById.get(item.id);
                return nextAt !== undefined
                  ? { ...item, reminderAt: nextAt }
                  : item;
              })
            : old
        );
        for (const listId of affectedListIdList) {
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
            old
              ? old.map((item) => {
                  const nextAt = nextReminderById.get(item.id);
                  return nextAt !== undefined
                    ? { ...item, reminderAt: nextAt }
                    : item;
                })
              : old
          );
        }
      };

      const rollbackCaches = () => {
        if (typeof queryClient.setQueryData !== "function") return;
        queryClient.setQueryData<SmartViewTask[] | undefined>(
          ["todos", "all"],
          prevAllTodos
        );
        for (const [listId, snapshot] of prevListSnapshots) {
          queryClient.setQueryData<TodoItem[] | undefined>(
            ["todos", listId],
            snapshot
          );
        }
      };

      try {
        triggerImpactHaptic(hapticsEnabled);
        applyOptimistic();
        await cancelTodoQueries(queryClient, affectedListIdList);
        applyOptimistic();

        const result = await apiRescheduleOverdue({ target, timeZone });
        const count = result?.updatedCount ?? 0;
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: ["todos"] }),
          queryClient.invalidateQueries({ queryKey: ["smart-views"] }),
          queryClient.invalidateQueries({ queryKey: ["lists"] }),
        ])
          .then(() =>
            import("../services/widgetSync").then(({ syncAllWidgets }) =>
              syncAllWidgets(queryClient)
            )
          )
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
        rollbackCaches();
        triggerErrorHaptic(hapticsEnabled);
        showError(getErrorMessage(err, "Couldn't reschedule overdue tasks"));
      } finally {
        setIsReschedulingOverdue(false);
      }
    },
    [
      groups.overdue,
      hapticsEnabled,
      isReschedulingOverdue,
      queryClient,
      showError,
      showSuccess,
      showToast,
      timeZone,
    ]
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

      const reminderAt = computeQuickScheduleReminderAt(
        target,
        Date.now(),
        timeZone
      );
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
        queryClient.setQueryData<SmartViewTask[]>(["todos", "all"], (prev) =>
          prev
            ? prev.map((t) => (t.id === task.id ? { ...t, reminderAt } : t))
            : prev
        );
        queryClient.setQueryData<TodoItem[]>(["todos", task.listId], (prev) =>
          patchTodosCache(prev, task.id, (item) => ({ ...item, reminderAt }))
        );
      };

      try {
        triggerImpactHaptic(hapticsEnabled);
        applyOptimistic();
        await cancelTodoQueries(queryClient, [task.listId]);
        applyOptimistic();

        const res = await callMobileApi<{ todo?: TodoItem }>(
          API_ENDPOINTS.todos.update(task.id),
          { reminderAt }
        );
        const confirmedTodo = res.data?.todo;
        if (confirmedTodo && typeof queryClient.setQueryData === "function") {
          queryClient.setQueryData<SmartViewTask[]>(["todos", "all"], (prev) =>
            prev
              ? prev.map((t) =>
                  t.id === confirmedTodo.id
                    ? mergeConfirmedSmartViewTask(t, confirmedTodo)
                    : t
                )
              : prev
          );
          queryClient.setQueryData<TodoItem[]>(["todos", task.listId], (prev) =>
            patchTodosCache(prev, confirmedTodo.id, (item) => ({
              ...item,
              ...confirmedTodo,
              subtasks: item.subtasks ?? confirmedTodo.subtasks,
            }))
          );
        }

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

        void Promise.all([
          queryClient.invalidateQueries({ queryKey: ["todos", task.listId] }),
          queryClient.invalidateQueries({ queryKey: ["todos", "all"] }),
          queryClient.invalidateQueries({ queryKey: ["lists"] }),
          queryClient.invalidateQueries({ queryKey: ["smart-views"] }),
        ])
          .then(() =>
            import("../services/widgetSync").then(({ syncAllWidgets }) =>
              syncAllWidgets(queryClient)
            )
          )
          .catch(() => {});

        const targetLabel =
          target === "today"
            ? "Today"
            : target === "tomorrow"
              ? "Tomorrow"
              : "Next Week";
        showSuccess(`Scheduled for ${targetLabel}`);
      } catch (err) {
        restoreSmartViewTaskItem(queryClient, task.id, prevAllTodos, prevAllItem);
        restoreListTodoItem(
          queryClient,
          task.listId,
          task.id,
          prevListTodos,
          prevListItem
        );
        triggerErrorHaptic(hapticsEnabled);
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
      hapticsEnabled,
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

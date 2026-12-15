import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import {
  getLocalTimeZone,
  getSmartViewCounts,
  groupSmartViewTasks,
  type PriorityLevel,
  type RecurrencePattern,
  type SmartViewTask,
} from "../shared";
import { getErrorMessage } from "../utils/feedback";

export function useSmartViews(options?: {
  fallbackLists?: { id: string; name: string; isArchived?: boolean }[];
}) {
  const { user } = useAuth();
  const { showError } = useToast();
  const queryClient = useQueryClient();
  const [mountNow] = useState(() => Date.now());

  const {
    data: allTodosData,
    isLoading,
    refetch,
  } = useQuery<SmartViewTask[]>({
    queryKey: ["todos", "all"],
    queryFn: async () => {
      const res = await apiClient.get("/api/v1/todos?scope=all");
      return (res.data.todos ?? []) as SmartViewTask[];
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
          canEdit: true,
        });
      }
    }
    return cached;
  }, [allTodosData, options?.fallbackLists, queryClient]);

  const timeZone = getLocalTimeZone();
  const counts = useMemo(
    () => getSmartViewCounts(sourceTodos, mountNow, timeZone),
    [mountNow, sourceTodos, timeZone]
  );
  const groups = useMemo(
    () => groupSmartViewTasks(sourceTodos, mountNow, timeZone),
    [mountNow, sourceTodos, timeZone]
  );

  const syncCachesAndWidgets = useCallback(
    async (listIds: string[]) => {
      for (const id of listIds) {
        await queryClient.invalidateQueries({ queryKey: ["todos", id] });
      }
      await queryClient.invalidateQueries({ queryKey: ["todos", "all"] });
      void import("../services/widgetSync")
        .then(({ syncAllWidgets }) => syncAllWidgets(queryClient))
        .catch(() => {});
    },
    [queryClient]
  );

  const toggleComplete = useCallback(
    async (task: SmartViewTask) => {
      if (task.canEdit === false) return;
      try {
        await apiClient.put(`/api/v1/todos/${task.id}/completed`, {
          completed: !task.completed,
          ...(task.recurrence && task.recurrence !== "none"
            ? { expectedReminderAt: task.reminderAt ?? null }
            : {}),
          source: "app",
        });
        await syncCachesAndWidgets([task.listId]);
      } catch (err) {
        showError(getErrorMessage(err, "Couldn't update task"));
      }
    },
    [showError, syncCachesAndWidgets]
  );

  const toggleTimer = useCallback(
    async (task: SmartViewTask) => {
      if (task.canEdit === false) return;
      try {
        if (task.startedAt != null) {
          await apiClient.delete(`/api/v1/todos/${task.id}/start`);
        } else {
          await apiClient.post(`/api/v1/todos/${task.id}/start`, {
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
        await apiClient.put(`/api/v1/todos/${task.id}`, payload);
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

  return {
    sourceTodos,
    isLoading,
    refetchAllTodos: refetch,
    counts,
    groups,
    toggleComplete,
    toggleTimer,
    saveEditedTask,
  };
}

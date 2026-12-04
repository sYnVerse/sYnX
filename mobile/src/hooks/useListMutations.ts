import { useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import type { ShareMode, TodoList } from "../shared";
import { useTheme } from "../context/ThemeContext";
import { useToast } from "../context/ToastContext";
import { getErrorMessage, triggerErrorHaptic, triggerImpactHaptic } from "../utils/feedback";

export interface UseListMutationsOptions {
  onUpdateSuccess?: (updatedList: TodoList) => void;
  onShareModeSuccess?: (updatedList: TodoList) => void;
  onArchiveOptimistic?: (id: string, remainingActive: TodoList[]) => void;
  onArchiveSuccess?: (id: string) => void;
  onArchiveErrorRollback?: (id: string) => void;
  onUnarchiveSuccess?: (id: string) => void;
  onDeleteOptimistic?: (id: string, remainingActive: TodoList[], deletesDirectly: boolean) => void;
  onDeleteSuccess?: (result: { id: string; pendingApproval: boolean; message?: string }) => void;
  onDeleteErrorRollback?: (id: string) => void;
  onRemoveSharedOptimistic?: (id: string, remainingActive: TodoList[]) => void;
  onRemoveSharedSuccess?: (id: string) => void;
  onRemoveSharedErrorRollback?: (id: string) => void;
}

type ListCacheSnapshot = {
  previousListsAll: TodoList[] | undefined;
  previousListsArchived: TodoList[] | undefined;
  previousListMeta: TodoList | undefined;
};

type UpdateListVars = { id: string; name: string; category?: string | null };
type UpdateListContext = ListCacheSnapshot & { fallbackList?: TodoList };

type ShareModeVars = { id: string; shareMode: ShareMode };
type ShareModeContext = { id: string; seq: number };

type ArchiveListResult = { id: string; archivedAt: number };
type ArchiveListContext = ListCacheSnapshot & { id: string };

type UnarchiveListContext = ListCacheSnapshot & { id: string };

type DeleteListVars = string | { id: string; deletesDirectly?: boolean };
type DeleteListResult = { id: string; pendingApproval: boolean; message?: string };
type DeleteListContext = ListCacheSnapshot & { id: string; deletesDirectly: boolean };

type RemoveSharedContext = ListCacheSnapshot & { id: string };

function patchListEntry(
  list: TodoList,
  id: string,
  patch: Partial<TodoList>
): TodoList {
  return list.id === id ? { ...list, ...patch } : list;
}

/**
 * Optimistic mutations for list metadata, sharing mode, archiving, unarchiving,
 * owner deletion, and removing shared lists, with multi-cache rollback and tap-time haptics.
 */
export function useListMutations(options?: UseListMutationsOptions) {
  const { hapticsEnabled } = useTheme();
  const { showError, showSuccess } = useToast();
  const queryClient = useQueryClient();

  const shareModeSeqByIdRef = useRef<Map<string, number>>(new Map());
  const shareModeInFlightByIdRef = useRef<Map<string, number>>(new Map());
  const shareModeBaselineByIdRef = useRef<Map<string, ListCacheSnapshot>>(new Map());

  const captureListSnapshot = (id: string): ListCacheSnapshot => ({
    previousListsAll: queryClient.getQueryData<TodoList[]>(["lists", "all"]),
    previousListsArchived: queryClient.getQueryData<TodoList[]>(["lists", "archived"]),
    previousListMeta: queryClient.getQueryData<TodoList>(["list_meta", id]),
  });

  const restoreListSnapshot = (id: string, snapshot: ListCacheSnapshot | undefined) => {
    if (!snapshot) return;
    queryClient.setQueryData<TodoList[] | undefined>(
      ["lists", "all"],
      snapshot.previousListsAll
    );
    queryClient.setQueryData<TodoList[] | undefined>(
      ["lists", "archived"],
      snapshot.previousListsArchived
    );
    queryClient.setQueryData<TodoList | undefined>(
      ["list_meta", id],
      snapshot.previousListMeta
    );
  };

  const updateListMutation = useMutation<
    TodoList | undefined,
    unknown,
    UpdateListVars,
    UpdateListContext
  >({
    mutationFn: async ({ id, name, category }: UpdateListVars) => {
      const res = await apiClient.put(`/api/v1/lists/${id}`, { name, category });
      return res.data?.list as TodoList | undefined;
    },
    onMutate: async ({ id, name, category }) => {
      triggerImpactHaptic(hapticsEnabled);
      const snapshot = captureListSnapshot(id);
      const target =
        snapshot.previousListsAll?.find((l) => l.id === id) ??
        snapshot.previousListsArchived?.find((l) => l.id === id) ??
        snapshot.previousListMeta;

      const applyPatch = () => {
        const nextCategory = category ?? null;
        queryClient.setQueryData<TodoList[]>(["lists", "all"], (old) =>
          old ? old.map((l) => patchListEntry(l, id, { name, category: nextCategory })) : old
        );
        queryClient.setQueryData<TodoList[]>(["lists", "archived"], (old) =>
          old ? old.map((l) => patchListEntry(l, id, { name, category: nextCategory })) : old
        );
        queryClient.setQueryData<TodoList>(["list_meta", id], (old) =>
          old ? { ...old, name, category: nextCategory } : old
        );
      };

      applyPatch();
      await queryClient.cancelQueries({ queryKey: ["lists"] });
      await queryClient.cancelQueries({ queryKey: ["list_meta", id] });
      applyPatch();

      return {
        ...snapshot,
        fallbackList: target
          ? { ...target, name, category: category ?? null }
          : undefined,
      };
    },
    onSuccess: (updatedList, variables, context) => {
      const nextPatch: Partial<TodoList> = updatedList
        ? updatedList
        : { name: variables.name, category: variables.category ?? null };
      queryClient.setQueryData<TodoList[]>(["lists", "all"], (old) =>
        old ? old.map((l) => patchListEntry(l, variables.id, nextPatch)) : old
      );
      queryClient.setQueryData<TodoList[]>(["lists", "archived"], (old) =>
        old ? old.map((l) => patchListEntry(l, variables.id, nextPatch)) : old
      );
      queryClient.setQueryData<TodoList>(["list_meta", variables.id], (old) =>
        old ? { ...old, ...nextPatch } : updatedList
      );
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      queryClient.invalidateQueries({ queryKey: ["list_meta", variables.id] });
      showSuccess("List updated");
      const resolved =
        updatedList ??
        context?.fallbackList ??
        ({
          id: variables.id,
          name: variables.name,
          category: variables.category ?? null,
        } as TodoList);
      options?.onUpdateSuccess?.(resolved);
    },
    onError: (e, variables, context) => {
      restoreListSnapshot(variables.id, context);
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't update list"));
    },
  });

  const shareModeMutation = useMutation<TodoList, unknown, ShareModeVars, ShareModeContext>({
    mutationFn: async ({ id, shareMode }: ShareModeVars) => {
      const res = await apiClient.put(`/api/v1/lists/${id}/share-mode`, { shareMode });
      return res.data?.list as TodoList;
    },
    onMutate: async ({ id, shareMode }) => {
      triggerImpactHaptic(hapticsEnabled);
      const seq = (shareModeSeqByIdRef.current.get(id) ?? 0) + 1;
      shareModeSeqByIdRef.current.set(id, seq);

      const prevCount = shareModeInFlightByIdRef.current.get(id) ?? 0;
      if (!shareModeBaselineByIdRef.current.has(id)) {
        shareModeBaselineByIdRef.current.set(id, captureListSnapshot(id));
      }
      shareModeInFlightByIdRef.current.set(id, prevCount + 1);

      const applyPatch = () => {
        queryClient.setQueryData<TodoList[]>(["lists", "all"], (old) =>
          old ? old.map((l) => patchListEntry(l, id, { shareMode })) : old
        );
        queryClient.setQueryData<TodoList[]>(["lists", "archived"], (old) =>
          old ? old.map((l) => patchListEntry(l, id, { shareMode })) : old
        );
        queryClient.setQueryData<TodoList>(["list_meta", id], (old) =>
          old ? { ...old, shareMode } : old
        );
      };

      applyPatch();
      await queryClient.cancelQueries({ queryKey: ["lists"] });
      await queryClient.cancelQueries({ queryKey: ["list_meta", id] });
      if (shareModeSeqByIdRef.current.get(id) === seq) {
        applyPatch();
      }
      return { id, seq };
    },
    onSuccess: (updatedList, variables, context) => {
      const existingBaseline = shareModeBaselineByIdRef.current.get(variables.id);
      if (updatedList && existingBaseline) {
        shareModeBaselineByIdRef.current.set(variables.id, {
          previousListsAll: existingBaseline.previousListsAll?.map((l) =>
            l.id === updatedList.id ? { ...l, ...updatedList } : l
          ),
          previousListsArchived: existingBaseline.previousListsArchived?.map((l) =>
            l.id === updatedList.id ? { ...l, ...updatedList } : l
          ),
          previousListMeta: existingBaseline.previousListMeta
            ? { ...existingBaseline.previousListMeta, ...updatedList }
            : updatedList,
        });
      }
      if (context?.seq !== shareModeSeqByIdRef.current.get(variables.id)) return;
      if (updatedList) {
        queryClient.setQueryData<TodoList[]>(["lists", "all"], (old) =>
          old ? old.map((l) => (l.id === updatedList.id ? updatedList : l)) : old
        );
        queryClient.setQueryData<TodoList[]>(["lists", "archived"], (old) =>
          old ? old.map((l) => (l.id === updatedList.id ? updatedList : l)) : old
        );
        queryClient.setQueryData<TodoList>(["list_meta", updatedList.id], updatedList);
        queryClient.invalidateQueries({ queryKey: ["lists"] });
        queryClient.invalidateQueries({ queryKey: ["list_meta", updatedList.id] });
        options?.onShareModeSuccess?.(updatedList);
      }
    },
    onError: (e, variables, context) => {
      if (context?.seq !== shareModeSeqByIdRef.current.get(variables.id)) return;
      restoreListSnapshot(variables.id, shareModeBaselineByIdRef.current.get(variables.id));
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't update sharing"));
    },
    onSettled: (_data, _error, variables) => {
      const nextCount = Math.max(0, (shareModeInFlightByIdRef.current.get(variables.id) ?? 1) - 1);
      if (nextCount === 0) {
        shareModeInFlightByIdRef.current.delete(variables.id);
        shareModeBaselineByIdRef.current.delete(variables.id);
      } else {
        shareModeInFlightByIdRef.current.set(variables.id, nextCount);
      }
    },
  });

  const archiveListMutation = useMutation<
    ArchiveListResult,
    unknown,
    string,
    ArchiveListContext
  >({
    mutationFn: async (id: string) => {
      const res = await apiClient.post(`/api/v1/lists/${id}/archive`);
      return { id, archivedAt: (res.data?.archivedAt as number | undefined) ?? Date.now() };
    },
    onMutate: async (id: string) => {
      triggerImpactHaptic(hapticsEnabled);
      const snapshot = captureListSnapshot(id);
      const target =
        snapshot.previousListsAll?.find((l) => l.id === id) ?? snapshot.previousListMeta;
      const optimisticArchivedAt = Date.now();
      const remainingActive = snapshot.previousListsAll
        ? snapshot.previousListsAll.filter((l) => l.id !== id)
        : [];

      const applyArchive = () => {
        queryClient.setQueryData<TodoList[]>(["lists", "all"], (old) =>
          old ? old.filter((l) => l.id !== id) : old
        );
        if (target) {
          const archivedEntry: TodoList = {
            ...target,
            isArchived: true,
            archivedAt: optimisticArchivedAt,
          };
          queryClient.setQueryData<TodoList[]>(["lists", "archived"], (old) => {
            if (!old) return old;
            return old.some((l) => l.id === id)
              ? old.map((l) => (l.id === id ? archivedEntry : l))
              : [archivedEntry, ...old];
          });
        }
        queryClient.setQueryData<TodoList>(["list_meta", id], (old) =>
          old ? { ...old, isArchived: true, archivedAt: optimisticArchivedAt } : old
        );
      };

      applyArchive();
      await queryClient.cancelQueries({ queryKey: ["lists"] });
      await queryClient.cancelQueries({ queryKey: ["list_meta", id] });
      applyArchive();

      options?.onArchiveOptimistic?.(id, remainingActive);
      return { id, ...snapshot };
    },
    onSuccess: ({ id: archivedId, archivedAt }) => {
      queryClient.setQueryData<TodoList>(["list_meta", archivedId], (old) =>
        old ? { ...old, isArchived: true, archivedAt } : old
      );
      queryClient.setQueryData<TodoList[]>(["lists", "archived"], (old) =>
        old ? old.map((l) => (l.id === archivedId ? { ...l, isArchived: true, archivedAt } : l)) : old
      );
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      queryClient.invalidateQueries({ queryKey: ["list_meta", archivedId] });
      options?.onArchiveSuccess?.(archivedId);
    },
    onError: (e, id, context) => {
      restoreListSnapshot(id, context);
      options?.onArchiveErrorRollback?.(id);
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't archive list"));
    },
  });

  const unarchiveListMutation = useMutation<string, unknown, string, UnarchiveListContext>({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/api/v1/lists/${id}/archive`);
      return id;
    },
    onMutate: async (id: string) => {
      triggerImpactHaptic(hapticsEnabled);
      const snapshot = captureListSnapshot(id);
      const target =
        snapshot.previousListsArchived?.find((l) => l.id === id) ?? snapshot.previousListMeta;

      const applyUnarchive = () => {
        queryClient.setQueryData<TodoList[]>(["lists", "archived"], (old) =>
          old ? old.filter((l) => l.id !== id) : old
        );
        if (target) {
          const activeEntry: TodoList = {
            ...target,
            isArchived: false,
            archivedAt: null,
          };
          queryClient.setQueryData<TodoList[]>(["lists", "all"], (old) => {
            if (!old) return old;
            return old.some((l) => l.id === id)
              ? old.map((l) => (l.id === id ? activeEntry : l))
              : [...old, activeEntry];
          });
        }
        queryClient.setQueryData<TodoList>(["list_meta", id], (old) =>
          old ? { ...old, isArchived: false, archivedAt: null } : old
        );
      };

      applyUnarchive();
      await queryClient.cancelQueries({ queryKey: ["lists"] });
      await queryClient.cancelQueries({ queryKey: ["list_meta", id] });
      applyUnarchive();

      return { id, ...snapshot };
    },
    onSuccess: (unarchivedId) => {
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      queryClient.invalidateQueries({ queryKey: ["list_meta", unarchivedId] });
      options?.onUnarchiveSuccess?.(unarchivedId);
    },
    onError: (e, id, context) => {
      restoreListSnapshot(id, context);
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't unarchive list"));
    },
  });

  const deleteListMutation = useMutation<
    DeleteListResult,
    unknown,
    DeleteListVars,
    DeleteListContext
  >({
    mutationFn: async (vars: DeleteListVars) => {
      const id = typeof vars === "string" ? vars : vars.id;
      const res = await apiClient.delete(`/api/v1/lists/${id}`);
      return {
        id,
        pendingApproval: Boolean(res.data?.pendingApproval),
        message: res.data?.message as string | undefined,
      };
    },
    onMutate: async (vars: DeleteListVars) => {
      triggerImpactHaptic(hapticsEnabled);
      const id = typeof vars === "string" ? vars : vars.id;
      const snapshot = captureListSnapshot(id);
      const target =
        snapshot.previousListsAll?.find((l) => l.id === id) ??
        snapshot.previousListsArchived?.find((l) => l.id === id) ??
        snapshot.previousListMeta;
      const deletesDirectly =
        typeof vars === "object" && typeof vars.deletesDirectly === "boolean"
          ? vars.deletesDirectly
          : target
            ? target.isOwner !== false
            : true;
      const remainingActive =
        deletesDirectly && snapshot.previousListsAll
          ? snapshot.previousListsAll.filter((l) => l.id !== id)
          : (snapshot.previousListsAll ?? []);

      if (deletesDirectly) {
        const applyDelete = () => {
          queryClient.setQueryData<TodoList[]>(["lists", "all"], (old) =>
            old ? old.filter((l) => l.id !== id) : old
          );
          queryClient.setQueryData<TodoList[]>(["lists", "archived"], (old) =>
            old ? old.filter((l) => l.id !== id) : old
          );
        };
        applyDelete();
        await queryClient.cancelQueries({ queryKey: ["lists"] });
        applyDelete();
      }
      options?.onDeleteOptimistic?.(id, remainingActive, deletesDirectly);
      return { id, ...snapshot, deletesDirectly };
    },
    onSuccess: (result, _vars, context) => {
      if (result.pendingApproval) {
        if (context?.deletesDirectly) {
          restoreListSnapshot(result.id, context);
        }
        queryClient.invalidateQueries({ queryKey: ["delete-requests", result.id] });
        options?.onDeleteSuccess?.(result);
        return;
      }
      queryClient.setQueryData<TodoList[]>(["lists", "all"], (old) =>
        old ? old.filter((l) => l.id !== result.id) : old
      );
      queryClient.setQueryData<TodoList[]>(["lists", "archived"], (old) =>
        old ? old.filter((l) => l.id !== result.id) : old
      );
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      queryClient.invalidateQueries({ queryKey: ["todos", result.id] });
      options?.onDeleteSuccess?.(result);
    },
    onError: (e, vars, context) => {
      const id = typeof vars === "string" ? vars : vars.id;
      restoreListSnapshot(id, context);
      options?.onDeleteErrorRollback?.(id);
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't delete list"));
    },
  });

  const removeSharedMutation = useMutation<string, unknown, string, RemoveSharedContext>({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/api/v1/lists/${id}/shared`);
      return id;
    },
    onMutate: async (id: string) => {
      triggerImpactHaptic(hapticsEnabled);
      const snapshot = captureListSnapshot(id);
      const remainingActive = snapshot.previousListsAll
        ? snapshot.previousListsAll.filter((l) => l.id !== id)
        : [];
      const applyRemove = () => {
        queryClient.setQueryData<TodoList[]>(["lists", "all"], (old) =>
          old ? old.filter((l) => l.id !== id) : old
        );
        queryClient.setQueryData<TodoList[]>(["lists", "archived"], (old) =>
          old ? old.filter((l) => l.id !== id) : old
        );
      };
      applyRemove();
      await queryClient.cancelQueries({ queryKey: ["lists"] });
      applyRemove();
      options?.onRemoveSharedOptimistic?.(id, remainingActive);
      return { id, ...snapshot };
    },
    onSuccess: (removedId) => {
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      options?.onRemoveSharedSuccess?.(removedId);
    },
    onError: (e, id, context) => {
      restoreListSnapshot(id, context);
      options?.onRemoveSharedErrorRollback?.(id);
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't remove shared list"));
    },
  });

  return {
    updateListMutation,
    shareModeMutation,
    archiveListMutation,
    unarchiveListMutation,
    deleteListMutation,
    removeSharedMutation,
  };
}

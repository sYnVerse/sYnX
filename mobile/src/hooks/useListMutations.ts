import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { callMobileApi } from '../api/callMobileApi';
import { API_ENDPOINTS, getSharedNameNotice, type ShareMode, type TodoList } from '../shared';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { getErrorMessage, triggerErrorHaptic, triggerImpactHaptic } from '../utils/feedback';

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

type UpdateListVars = {
  id: string;
  name: string;
  category?: string | null;
  isWishlist?: boolean;
  hideClaimsFromOwner?: boolean;
};
type UpdateListBaseline = {
  name: string;
  category: string | null;
  isWishlist?: boolean;
  hideClaimsFromOwner?: boolean;
};
type UpdateListContext = { id: string; seq: number; fallbackList?: TodoList };

type ShareModeVars = { id: string; shareMode: ShareMode; notifySharedName?: boolean };
type ShareModeBaseline = { shareMode: ShareMode };
type ShareModeContext = { id: string; seq: number };

type TargetedListRemovalSnapshot = {
  listItem?: TodoList;
  activeIndex: number;
  archivedIndex: number;
  prevMetaArchived?: boolean;
  prevMetaArchivedAt?: number | null;
};

type ArchiveListResult = { id: string; archivedAt: number };
type ArchiveListContext = TargetedListRemovalSnapshot & { id: string };
type UnarchiveListContext = TargetedListRemovalSnapshot & { id: string };

type DeleteListVars = string | { id: string; deletesDirectly?: boolean };
type DeleteListResult = { id: string; pendingApproval: boolean; message?: string };
type DeleteListContext = TargetedListRemovalSnapshot & { id: string; deletesDirectly: boolean };

type RemoveSharedContext = TargetedListRemovalSnapshot & { id: string };
type SetSharedNotificationsMutedVars = { id: string; notificationsMuted: boolean };
type SetSharedNotificationsMutedContext = { id: string; previousMuted: boolean };

function patchListEntry(list: TodoList, id: string, patch: Partial<TodoList>): TodoList {
  return list.id === id ? { ...list, ...patch } : list;
}

function insertListAtClampedIndex(
  items: TodoList[] | undefined,
  entry: TodoList | undefined,
  index: number,
): TodoList[] | undefined {
  if (!entry || index < 0) return items;
  if (!items) return [entry];
  if (items.some((l) => l.id === entry.id)) return items;
  const next = [...items];
  const clamped = Math.max(0, Math.min(index, next.length));
  next.splice(clamped, 0, entry);
  return next;
}

/**
 * Optimistic mutations for list metadata, sharing mode, archiving, unarchiving,
 * owner deletion, and removing shared lists, with sequence-guarded field updates,
 * targeted single-list rollbacks, and tap-time haptics.
 */
export function useListMutations(options?: UseListMutationsOptions) {
  const { hapticsEnabled } = useTheme();
  const { showError, showSuccess } = useToast();
  const queryClient = useQueryClient();

  const updateSeqByIdRef = useRef<Map<string, number>>(new Map());
  const updateInFlightByIdRef = useRef<Map<string, number>>(new Map());
  const updateBaselineByIdRef = useRef<Map<string, UpdateListBaseline>>(new Map());

  const shareModeSeqByIdRef = useRef<Map<string, number>>(new Map());
  const shareModeInFlightByIdRef = useRef<Map<string, number>>(new Map());
  const shareModeBaselineByIdRef = useRef<Map<string, ShareModeBaseline>>(new Map());

  const findCachedList = (id: string): TodoList | undefined => {
    const all = queryClient.getQueryData<TodoList[]>(['lists', 'all']);
    const archived = queryClient.getQueryData<TodoList[]>(['lists', 'archived']);
    const meta = queryClient.getQueryData<TodoList>(['list_meta', id]);
    return all?.find((l) => l.id === id) ?? archived?.find((l) => l.id === id) ?? meta;
  };

  const captureTargetedListSnapshot = (id: string): TargetedListRemovalSnapshot => {
    const all = queryClient.getQueryData<TodoList[]>(['lists', 'all']);
    const archived = queryClient.getQueryData<TodoList[]>(['lists', 'archived']);
    const meta = queryClient.getQueryData<TodoList>(['list_meta', id]);
    const activeIndex = all ? all.findIndex((l) => l.id === id) : -1;
    const archivedIndex = archived ? archived.findIndex((l) => l.id === id) : -1;
    const listItem =
      (activeIndex >= 0 ? all?.[activeIndex] : undefined) ??
      (archivedIndex >= 0 ? archived?.[archivedIndex] : undefined) ??
      meta;
    return {
      listItem,
      activeIndex,
      archivedIndex,
      prevMetaArchived: meta?.isArchived,
      prevMetaArchivedAt: meta?.archivedAt ?? null,
    };
  };

  const updateListMutation = useMutation<
    TodoList | undefined,
    unknown,
    UpdateListVars,
    UpdateListContext
  >({
    mutationFn: async ({ id, name, category, isWishlist, hideClaimsFromOwner }: UpdateListVars) => {
      const payload: Record<string, unknown> = { name, category };
      if (isWishlist !== undefined) payload.isWishlist = isWishlist;
      if (hideClaimsFromOwner !== undefined) payload.hideClaimsFromOwner = hideClaimsFromOwner;
      const res = await callMobileApi<{ list?: TodoList }>(API_ENDPOINTS.lists.update(id), payload);
      return res.data?.list;
    },
    onMutate: async ({ id, name, category, isWishlist, hideClaimsFromOwner }) => {
      triggerImpactHaptic(hapticsEnabled);
      const seq = (updateSeqByIdRef.current.get(id) ?? 0) + 1;
      updateSeqByIdRef.current.set(id, seq);

      const target = findCachedList(id);
      const prevCount = updateInFlightByIdRef.current.get(id) ?? 0;
      if (!updateBaselineByIdRef.current.has(id) && target) {
        updateBaselineByIdRef.current.set(id, {
          name: target.name,
          category: target.category ?? null,
          isWishlist: target.isWishlist,
          hideClaimsFromOwner: target.hideClaimsFromOwner,
        });
      }
      updateInFlightByIdRef.current.set(id, prevCount + 1);

      const applyPatch = () => {
        const nextCategory = category ?? null;
        const patch: Partial<TodoList> = {
          name,
          category: nextCategory,
          ...(isWishlist !== undefined ? { isWishlist } : {}),
          ...(hideClaimsFromOwner !== undefined ? { hideClaimsFromOwner } : {}),
        };
        queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
          old ? old.map((l) => patchListEntry(l, id, patch)) : old,
        );
        queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
          old ? old.map((l) => patchListEntry(l, id, patch)) : old,
        );
        queryClient.setQueryData<TodoList>(['list_meta', id], (old) =>
          old ? { ...old, ...patch } : old,
        );
      };

      applyPatch();
      await queryClient.cancelQueries({ queryKey: ['lists'] });
      await queryClient.cancelQueries({ queryKey: ['list_meta', id] });
      if (updateSeqByIdRef.current.get(id) === seq) {
        applyPatch();
      }

      return {
        id,
        seq,
        fallbackList: target
          ? {
              ...target,
              name,
              category: category ?? null,
              ...(isWishlist !== undefined ? { isWishlist } : {}),
              ...(hideClaimsFromOwner !== undefined ? { hideClaimsFromOwner } : {}),
            }
          : undefined,
      };
    },
    onSuccess: (updatedList, variables, context) => {
      const nextName = updatedList?.name ?? variables.name;
      const nextCategory =
        updatedList !== undefined ? (updatedList.category ?? null) : (variables.category ?? null);
      if (updateBaselineByIdRef.current.has(variables.id)) {
        updateBaselineByIdRef.current.set(variables.id, {
          name: nextName,
          category: nextCategory,
        });
      }
      if (context?.seq !== updateSeqByIdRef.current.get(variables.id)) return;

      const nextPatch: Partial<TodoList> = updatedList
        ? updatedList
        : { name: variables.name, category: variables.category ?? null };
      queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
        old ? old.map((l) => patchListEntry(l, variables.id, nextPatch)) : old,
      );
      queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
        old ? old.map((l) => patchListEntry(l, variables.id, nextPatch)) : old,
      );
      queryClient.setQueryData<TodoList>(['list_meta', variables.id], (old) =>
        old ? { ...old, ...nextPatch } : updatedList,
      );
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      void queryClient.invalidateQueries({ queryKey: ['list_meta', variables.id] });
      showSuccess('List updated');
      const resolved: TodoList = updatedList ??
        context?.fallbackList ?? {
          id: variables.id,
          name: variables.name,
          category: variables.category ?? null,
          ownerId: '',
          createdAt: Date.now(),
          shareMode: 'private',
        };
      options?.onUpdateSuccess?.(resolved);
    },
    onError: (e, variables, context) => {
      if (context?.seq !== updateSeqByIdRef.current.get(variables.id)) return;
      const baseline = updateBaselineByIdRef.current.get(variables.id);
      if (baseline) {
        const revertPatch: Partial<TodoList> = {
          name: baseline.name,
          category: baseline.category,
          ...(baseline.isWishlist !== undefined ? { isWishlist: baseline.isWishlist } : {}),
          ...(baseline.hideClaimsFromOwner !== undefined
            ? { hideClaimsFromOwner: baseline.hideClaimsFromOwner }
            : {}),
        };
        queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
          old ? old.map((l) => patchListEntry(l, variables.id, revertPatch)) : old,
        );
        queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
          old ? old.map((l) => patchListEntry(l, variables.id, revertPatch)) : old,
        );
        queryClient.setQueryData<TodoList>(['list_meta', variables.id], (old) =>
          old ? { ...old, ...revertPatch } : old,
        );
      }
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      void queryClient.invalidateQueries({ queryKey: ['list_meta', variables.id] });
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't update list"));
    },
    onSettled: (_data, _error, variables) => {
      const nextCount = Math.max(0, (updateInFlightByIdRef.current.get(variables.id) ?? 1) - 1);
      if (nextCount === 0) {
        updateInFlightByIdRef.current.delete(variables.id);
        updateBaselineByIdRef.current.delete(variables.id);
      } else {
        updateInFlightByIdRef.current.set(variables.id, nextCount);
      }
    },
  });

  const shareModeMutation = useMutation<
    TodoList | undefined,
    unknown,
    ShareModeVars,
    ShareModeContext
  >({
    mutationFn: async ({ id, shareMode }: ShareModeVars) => {
      const res = await callMobileApi<{ list?: TodoList }>(API_ENDPOINTS.lists.shareMode(id), {
        shareMode,
      });
      return res.data?.list;
    },
    onMutate: async ({ id, shareMode }) => {
      triggerImpactHaptic(hapticsEnabled);
      const seq = (shareModeSeqByIdRef.current.get(id) ?? 0) + 1;
      shareModeSeqByIdRef.current.set(id, seq);

      const prevCount = shareModeInFlightByIdRef.current.get(id) ?? 0;
      if (!shareModeBaselineByIdRef.current.has(id)) {
        const target = findCachedList(id);
        shareModeBaselineByIdRef.current.set(id, {
          shareMode: target?.shareMode ?? 'private',
        });
      }
      shareModeInFlightByIdRef.current.set(id, prevCount + 1);

      const applyPatch = () => {
        queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
          old ? old.map((l) => patchListEntry(l, id, { shareMode })) : old,
        );
        queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
          old ? old.map((l) => patchListEntry(l, id, { shareMode })) : old,
        );
        queryClient.setQueryData<TodoList>(['list_meta', id], (old) =>
          old ? { ...old, shareMode } : old,
        );
      };

      applyPatch();
      await queryClient.cancelQueries({ queryKey: ['lists'] });
      await queryClient.cancelQueries({ queryKey: ['list_meta', id] });
      if (shareModeSeqByIdRef.current.get(id) === seq) {
        applyPatch();
      }
      return { id, seq };
    },
    onSuccess: (updatedList, variables, context) => {
      if (updatedList && shareModeBaselineByIdRef.current.has(variables.id)) {
        shareModeBaselineByIdRef.current.set(variables.id, {
          shareMode: updatedList.shareMode,
        });
      }
      if (context?.seq !== shareModeSeqByIdRef.current.get(variables.id)) return;
      if (updatedList) {
        queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
          old ? old.map((l) => (l.id === updatedList.id ? { ...l, ...updatedList } : l)) : old,
        );
        queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
          old ? old.map((l) => (l.id === updatedList.id ? { ...l, ...updatedList } : l)) : old,
        );
        queryClient.setQueryData<TodoList>(['list_meta', updatedList.id], (old) =>
          old ? { ...old, ...updatedList } : updatedList,
        );
        void queryClient.invalidateQueries({ queryKey: ['lists'] });
        void queryClient.invalidateQueries({ queryKey: ['list_meta', updatedList.id] });
        if (
          variables.notifySharedName &&
          updatedList.shareMode &&
          updatedList.shareMode !== 'private'
        ) {
          showSuccess(getSharedNameNotice(updatedList.shareMode));
        }
        options?.onShareModeSuccess?.(updatedList);
      }
    },
    onError: (e, variables, context) => {
      if (context?.seq !== shareModeSeqByIdRef.current.get(variables.id)) return;
      const baseline = shareModeBaselineByIdRef.current.get(variables.id);
      if (baseline) {
        queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
          old
            ? old.map((l) => patchListEntry(l, variables.id, { shareMode: baseline.shareMode }))
            : old,
        );
        queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
          old
            ? old.map((l) => patchListEntry(l, variables.id, { shareMode: baseline.shareMode }))
            : old,
        );
        queryClient.setQueryData<TodoList>(['list_meta', variables.id], (old) =>
          old ? { ...old, shareMode: baseline.shareMode } : old,
        );
      }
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

  const archiveListMutation = useMutation<ArchiveListResult, unknown, string, ArchiveListContext>({
    mutationFn: async (id: string) => {
      const res = await callMobileApi<{ archivedAt?: number }>(API_ENDPOINTS.lists.archive(id));
      return { id, archivedAt: res.data?.archivedAt ?? Date.now() };
    },
    onMutate: async (id: string) => {
      triggerImpactHaptic(hapticsEnabled);
      const snapshot = captureTargetedListSnapshot(id);
      const target = snapshot.listItem;
      const optimisticArchivedAt = Date.now();
      const all = queryClient.getQueryData<TodoList[]>(['lists', 'all']);
      const remainingActive = all ? all.filter((l) => l.id !== id) : [];

      const applyArchive = () => {
        queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
          old ? old.filter((l) => l.id !== id) : old,
        );
        if (target) {
          const archivedEntry: TodoList = {
            ...target,
            isArchived: true,
            archivedAt: optimisticArchivedAt,
          };
          queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) => {
            if (!old) return old;
            return old.some((l) => l.id === id)
              ? old.map((l) => (l.id === id ? archivedEntry : l))
              : [archivedEntry, ...old];
          });
        }
        queryClient.setQueryData<TodoList>(['list_meta', id], (old) =>
          old ? { ...old, isArchived: true, archivedAt: optimisticArchivedAt } : old,
        );
      };

      applyArchive();
      await queryClient.cancelQueries({ queryKey: ['lists'] });
      await queryClient.cancelQueries({ queryKey: ['list_meta', id] });
      applyArchive();

      options?.onArchiveOptimistic?.(id, remainingActive);
      return { id, ...snapshot };
    },
    onSuccess: ({ id: archivedId, archivedAt }) => {
      queryClient.setQueryData<TodoList>(['list_meta', archivedId], (old) =>
        old ? { ...old, isArchived: true, archivedAt } : old,
      );
      queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
        old
          ? old.map((l) => (l.id === archivedId ? { ...l, isArchived: true, archivedAt } : l))
          : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      void queryClient.invalidateQueries({ queryKey: ['list_meta', archivedId] });
      options?.onArchiveSuccess?.(archivedId);
    },
    onError: (e, id, context) => {
      if (context) {
        queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
          old ? old.filter((l) => l.id !== id) : old,
        );
        if (context.listItem && context.activeIndex >= 0) {
          queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
            insertListAtClampedIndex(old, context.listItem, context.activeIndex),
          );
        }
        queryClient.setQueryData<TodoList>(['list_meta', id], (old) =>
          old
            ? {
                ...old,
                isArchived: Boolean(context.prevMetaArchived),
                archivedAt: context.prevMetaArchivedAt ?? null,
              }
            : old,
        );
      }
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      options?.onArchiveErrorRollback?.(id);
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't archive list"));
    },
  });

  const unarchiveListMutation = useMutation<string, unknown, string, UnarchiveListContext>({
    mutationFn: async (id: string) => {
      await callMobileApi(API_ENDPOINTS.lists.unarchive(id));
      return id;
    },
    onMutate: async (id: string) => {
      triggerImpactHaptic(hapticsEnabled);
      const snapshot = captureTargetedListSnapshot(id);
      const target = snapshot.listItem;

      const applyUnarchive = () => {
        queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
          old ? old.filter((l) => l.id !== id) : old,
        );
        if (target) {
          const activeEntry: TodoList = {
            ...target,
            isArchived: false,
            archivedAt: null,
          };
          queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) => {
            if (!old) return old;
            return old.some((l) => l.id === id)
              ? old.map((l) => (l.id === id ? activeEntry : l))
              : [...old, activeEntry];
          });
        }
        queryClient.setQueryData<TodoList>(['list_meta', id], (old) =>
          old ? { ...old, isArchived: false, archivedAt: null } : old,
        );
      };

      applyUnarchive();
      await queryClient.cancelQueries({ queryKey: ['lists'] });
      await queryClient.cancelQueries({ queryKey: ['list_meta', id] });
      applyUnarchive();

      return { id, ...snapshot };
    },
    onSuccess: (unarchivedId) => {
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      void queryClient.invalidateQueries({ queryKey: ['list_meta', unarchivedId] });
      options?.onUnarchiveSuccess?.(unarchivedId);
    },
    onError: (e, id, context) => {
      if (context) {
        queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
          old ? old.filter((l) => l.id !== id) : old,
        );
        if (context.listItem && context.archivedIndex >= 0) {
          queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
            insertListAtClampedIndex(old, context.listItem, context.archivedIndex),
          );
        }
        queryClient.setQueryData<TodoList>(['list_meta', id], (old) =>
          old
            ? {
                ...old,
                isArchived: context.prevMetaArchived ?? true,
                archivedAt: context.prevMetaArchivedAt ?? null,
              }
            : old,
        );
      }
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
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
      const id = typeof vars === 'string' ? vars : vars.id;
      const res = await callMobileApi<{ pendingApproval?: boolean; message?: string }>(
        API_ENDPOINTS.lists.delete(id),
      );
      return {
        id,
        pendingApproval: Boolean(res.data?.pendingApproval),
        message: res.data?.message,
      };
    },
    onMutate: async (vars: DeleteListVars) => {
      triggerImpactHaptic(hapticsEnabled);
      const id = typeof vars === 'string' ? vars : vars.id;
      const snapshot = captureTargetedListSnapshot(id);
      const deletesDirectly =
        typeof vars === 'object' && typeof vars.deletesDirectly === 'boolean'
          ? vars.deletesDirectly
          : snapshot.listItem
            ? snapshot.listItem.isOwner !== false
            : true;
      const all = queryClient.getQueryData<TodoList[]>(['lists', 'all']);
      const remainingActive = deletesDirectly && all ? all.filter((l) => l.id !== id) : (all ?? []);

      if (deletesDirectly) {
        const applyDelete = () => {
          queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
            old ? old.filter((l) => l.id !== id) : old,
          );
          queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
            old ? old.filter((l) => l.id !== id) : old,
          );
        };
        applyDelete();
        await queryClient.cancelQueries({ queryKey: ['lists'] });
        applyDelete();
      }
      options?.onDeleteOptimistic?.(id, remainingActive, deletesDirectly);
      return { id, ...snapshot, deletesDirectly };
    },
    onSuccess: (result, _vars, context) => {
      if (result.pendingApproval) {
        if (context?.deletesDirectly) {
          if (context.listItem && context.activeIndex >= 0) {
            queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
              insertListAtClampedIndex(old, context.listItem, context.activeIndex),
            );
          }
          if (context.listItem && context.archivedIndex >= 0) {
            queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
              insertListAtClampedIndex(old, context.listItem, context.archivedIndex),
            );
          }
        }
        void queryClient.invalidateQueries({ queryKey: ['delete-requests', result.id] });
        options?.onDeleteSuccess?.(result);
        return;
      }
      queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
        old ? old.filter((l) => l.id !== result.id) : old,
      );
      queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
        old ? old.filter((l) => l.id !== result.id) : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      void queryClient.invalidateQueries({ queryKey: ['todos', result.id] });
      options?.onDeleteSuccess?.(result);
    },
    onError: (e, vars, context) => {
      const id = typeof vars === 'string' ? vars : vars.id;
      if (context?.deletesDirectly) {
        if (context.listItem && context.activeIndex >= 0) {
          queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
            insertListAtClampedIndex(old, context.listItem, context.activeIndex),
          );
        }
        if (context.listItem && context.archivedIndex >= 0) {
          queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
            insertListAtClampedIndex(old, context.listItem, context.archivedIndex),
          );
        }
      }
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      options?.onDeleteErrorRollback?.(id);
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't delete list"));
    },
  });

  const removeSharedMutation = useMutation<string, unknown, string, RemoveSharedContext>({
    mutationFn: async (id: string) => {
      await callMobileApi(API_ENDPOINTS.lists.leaveShared(id));
      return id;
    },
    onMutate: async (id: string) => {
      triggerImpactHaptic(hapticsEnabled);
      const snapshot = captureTargetedListSnapshot(id);
      const all = queryClient.getQueryData<TodoList[]>(['lists', 'all']);
      const remainingActive = all ? all.filter((l) => l.id !== id) : [];
      const applyRemove = () => {
        queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
          old ? old.filter((l) => l.id !== id) : old,
        );
        queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
          old ? old.filter((l) => l.id !== id) : old,
        );
      };
      applyRemove();
      await queryClient.cancelQueries({ queryKey: ['lists'] });
      applyRemove();
      options?.onRemoveSharedOptimistic?.(id, remainingActive);
      return { id, ...snapshot };
    },
    onSuccess: (removedId) => {
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      options?.onRemoveSharedSuccess?.(removedId);
    },
    onError: (e, id, context) => {
      if (context) {
        if (context.listItem && context.activeIndex >= 0) {
          queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
            insertListAtClampedIndex(old, context.listItem, context.activeIndex),
          );
        }
        if (context.listItem && context.archivedIndex >= 0) {
          queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
            insertListAtClampedIndex(old, context.listItem, context.archivedIndex),
          );
        }
      }
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      options?.onRemoveSharedErrorRollback?.(id);
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't remove shared list"));
    },
  });

  const setSharedNotificationsMutedMutation = useMutation<
    { id: string; notificationsMuted: boolean },
    unknown,
    SetSharedNotificationsMutedVars,
    SetSharedNotificationsMutedContext
  >({
    mutationFn: async ({ id, notificationsMuted }) => {
      await callMobileApi(API_ENDPOINTS.lists.updateSharedPreferences(id), {
        body: { notificationsMuted },
      });
      return { id, notificationsMuted };
    },
    onMutate: async ({ id, notificationsMuted }) => {
      triggerImpactHaptic(hapticsEnabled);
      const all = queryClient.getQueryData<TodoList[]>(['lists', 'all']);
      const archived = queryClient.getQueryData<TodoList[]>(['lists', 'archived']);
      const existing = all?.find((l) => l.id === id) ?? archived?.find((l) => l.id === id);
      const previousMuted = Boolean(existing?.notificationsMuted);
      const applyPatch = (muted: boolean) => {
        queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
          old ? old.map((l) => patchListEntry(l, id, { notificationsMuted: muted })) : old,
        );
        queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
          old ? old.map((l) => patchListEntry(l, id, { notificationsMuted: muted })) : old,
        );
      };
      applyPatch(notificationsMuted);
      await queryClient.cancelQueries({ queryKey: ['lists'] });
      applyPatch(notificationsMuted);
      return { id, previousMuted };
    },
    onSuccess: ({ notificationsMuted }) => {
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      showSuccess(
        notificationsMuted
          ? 'Notifications muted for this list'
          : 'Notifications unmuted for this list',
      );
    },
    onError: (e, { id }, context) => {
      if (context) {
        queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
          old
            ? old.map((l) => patchListEntry(l, id, { notificationsMuted: context.previousMuted }))
            : old,
        );
        queryClient.setQueryData<TodoList[]>(['lists', 'archived'], (old) =>
          old
            ? old.map((l) => patchListEntry(l, id, { notificationsMuted: context.previousMuted }))
            : old,
        );
      }
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't update notification preference"));
    },
  });

  return {
    updateListMutation,
    shareModeMutation,
    archiveListMutation,
    unarchiveListMutation,
    deleteListMutation,
    removeSharedMutation,
    setSharedNotificationsMutedMutation,
  };
}

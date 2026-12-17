import { useCallback, useMemo, useState } from "react";

export interface UseTaskSelectionReturn {
  isSelectionMode: boolean;
  selectedIds: Set<string>;
  selectedIdList: string[];
  selectedCount: number;
  isAllSelected: boolean;
  enterSelectionMode: (initialId?: string) => void;
  exitSelectionMode: () => void;
  toggleSelect: (id: string) => void;
  selectAll: () => void;
  deselectAll: () => void;
}

/**
 * Pure selection pruning helper: intersects `rawSelectedIds` with `visibleIdSet`.
 */
export function pruneSelectedIds(
  rawSelectedIds: ReadonlySet<string>,
  visibleIdSet: ReadonlySet<string>
): Set<string> {
  if (rawSelectedIds.size === 0 || visibleIdSet.size === 0) {
    return new Set();
  }
  const next = new Set<string>();
  for (const id of rawSelectedIds) {
    if (visibleIdSet.has(id)) {
      next.add(id);
    }
  }
  return next;
}

/**
 * Manages Selection Mode state and automatic pruning against currently visible
 * selectable task IDs.
 */
export function useTaskSelection(
  selectableVisibleIds: readonly string[]
): UseTaskSelectionReturn {
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [rawSelectedIds, setRawSelectedIds] = useState<Set<string>>(() => new Set());

  const visibleIdSet = useMemo(
    () => new Set(selectableVisibleIds),
    [selectableVisibleIds]
  );

  const selectedIds = useMemo(() => {
    if (!isSelectionMode || rawSelectedIds.size === 0) return new Set<string>();
    return pruneSelectedIds(rawSelectedIds, visibleIdSet);
  }, [isSelectionMode, rawSelectedIds, visibleIdSet]);

  const enterSelectionMode = useCallback(
    (initialId?: string) => {
      setIsSelectionMode(true);
      if (initialId && visibleIdSet.has(initialId)) {
        setRawSelectedIds(new Set([initialId]));
      } else {
        setRawSelectedIds(new Set());
      }
    },
    [visibleIdSet]
  );

  const exitSelectionMode = useCallback(() => {
    setIsSelectionMode(false);
    setRawSelectedIds(new Set());
  }, []);

  const toggleSelect = useCallback(
    (id: string) => {
      if (!visibleIdSet.has(id)) return;
      setIsSelectionMode(true);
      setRawSelectedIds((prev) => {
        const next = pruneSelectedIds(prev, visibleIdSet);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        return next;
      });
    },
    [visibleIdSet]
  );

  const selectAll = useCallback(() => {
    setIsSelectionMode(true);
    setRawSelectedIds(new Set(selectableVisibleIds));
  }, [selectableVisibleIds]);

  const deselectAll = useCallback(() => {
    setRawSelectedIds(new Set());
  }, []);

  const selectedIdList = useMemo(() => Array.from(selectedIds), [selectedIds]);
  const selectedCount = selectedIds.size;
  const isAllSelected =
    selectableVisibleIds.length > 0 &&
    selectableVisibleIds.every((id) => selectedIds.has(id));

  return {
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
  };
}

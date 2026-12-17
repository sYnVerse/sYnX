import { useCallback, useMemo, useState } from "react";

export interface UseTaskSelectionReturn {
  isSelectionMode: boolean;
  selectedIds: Set<string>;
  selectedIdList: string[];
  selectedCount: number;
  isAllSelected: boolean;
  enterSelectionMode: (initialId?: string) => void;
  exitSelectionMode: () => void;
  toggleSelect: (id: string, opts?: { shiftKey?: boolean }) => void;
  selectAll: () => void;
  deselectAll: () => void;
}

/**
 * Manages Selection Mode state, anchor-based Shift+Click range selection,
 * and automatic pruning against currently visible selectable task IDs.
 */
export function useTaskSelection(
  selectableVisibleIds: readonly string[]
): UseTaskSelectionReturn {
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [rawSelectedIds, setRawSelectedIds] = useState<Set<string>>(() => new Set());
  const [anchorId, setAnchorId] = useState<string | null>(null);

  const visibleIdSet = useMemo(
    () => new Set(selectableVisibleIds),
    [selectableVisibleIds]
  );

  const selectedIds = useMemo(() => {
    if (!isSelectionMode || rawSelectedIds.size === 0) return new Set<string>();
    const next = new Set<string>();
    for (const id of rawSelectedIds) {
      if (visibleIdSet.has(id)) {
        next.add(id);
      }
    }
    return next;
  }, [isSelectionMode, rawSelectedIds, visibleIdSet]);

  const enterSelectionMode = useCallback(
    (initialId?: string) => {
      setIsSelectionMode(true);
      if (initialId && visibleIdSet.has(initialId)) {
        setRawSelectedIds(new Set([initialId]));
        setAnchorId(initialId);
      } else {
        setRawSelectedIds(new Set());
        setAnchorId(null);
      }
    },
    [visibleIdSet]
  );

  const exitSelectionMode = useCallback(() => {
    setIsSelectionMode(false);
    setRawSelectedIds(new Set());
    setAnchorId(null);
  }, []);

  const toggleSelect = useCallback(
    (id: string, opts?: { shiftKey?: boolean }) => {
      if (!visibleIdSet.has(id)) return;
      setIsSelectionMode(true);

      if (opts?.shiftKey && anchorId && visibleIdSet.has(anchorId)) {
        const anchorIndex = selectableVisibleIds.indexOf(anchorId);
        const targetIndex = selectableVisibleIds.indexOf(id);
        if (anchorIndex !== -1 && targetIndex !== -1) {
          const start = Math.min(anchorIndex, targetIndex);
          const end = Math.max(anchorIndex, targetIndex);
          setRawSelectedIds((prev) => {
            const next = new Set<string>();
            for (const existing of prev) {
              if (visibleIdSet.has(existing)) next.add(existing);
            }
            for (let i = start; i <= end; i += 1) {
              next.add(selectableVisibleIds[i]);
            }
            return next;
          });
          return;
        }
      }

      setRawSelectedIds((prev) => {
        const next = new Set<string>();
        for (const existing of prev) {
          if (visibleIdSet.has(existing)) next.add(existing);
        }
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        return next;
      });
      setAnchorId(id);
    },
    [anchorId, selectableVisibleIds, visibleIdSet]
  );

  const selectAll = useCallback(() => {
    setIsSelectionMode(true);
    setRawSelectedIds(new Set(selectableVisibleIds));
    setAnchorId(selectableVisibleIds[0] ?? null);
  }, [selectableVisibleIds]);

  const deselectAll = useCallback(() => {
    setRawSelectedIds(new Set());
    setAnchorId(null);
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

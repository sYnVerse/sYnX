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

function pruneToVisible(
  source: ReadonlySet<string>,
  visibleIdSet: ReadonlySet<string>
): Set<string> {
  const next = new Set<string>();
  for (const id of source) {
    if (visibleIdSet.has(id)) {
      next.add(id);
    }
  }
  return next;
}

function computeRangeSelection(
  prev: ReadonlySet<string>,
  visibleIds: readonly string[],
  visibleIdSet: ReadonlySet<string>,
  anchorId: string,
  targetId: string
): Set<string> | null {
  const anchorIndex = visibleIds.indexOf(anchorId);
  const targetIndex = visibleIds.indexOf(targetId);
  if (anchorIndex === -1 || targetIndex === -1) return null;

  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  const next = pruneToVisible(prev, visibleIdSet);
  for (let i = start; i <= end; i += 1) {
    next.add(visibleIds[i]);
  }
  return next;
}

function canPerformRangeSelect(
  opts: { shiftKey?: boolean } | undefined,
  anchorId: string | null,
  visibleIdSet: ReadonlySet<string>,
  selectableVisibleIds: readonly string[],
  targetId: string
): anchorId is string {
  if (!opts?.shiftKey || !anchorId || !visibleIdSet.has(anchorId)) return false;
  return selectableVisibleIds.indexOf(anchorId) !== -1 && selectableVisibleIds.indexOf(targetId) !== -1;
}

function toggleSingleSelection(
  prev: ReadonlySet<string>,
  visibleIdSet: ReadonlySet<string>,
  id: string
): Set<string> {
  const next = pruneToVisible(prev, visibleIdSet);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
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
    return pruneToVisible(rawSelectedIds, visibleIdSet);
  }, [isSelectionMode, rawSelectedIds, visibleIdSet]);

  const enterSelectionMode = useCallback(
    (initialId?: string) => {
      setIsSelectionMode(true);
      const hasValidInitial = Boolean(initialId && visibleIdSet.has(initialId));
      setRawSelectedIds(hasValidInitial && initialId ? new Set([initialId]) : new Set());
      setAnchorId(hasValidInitial && initialId ? initialId : null);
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

      if (canPerformRangeSelect(opts, anchorId, visibleIdSet, selectableVisibleIds, id)) {
        setRawSelectedIds(
          (prev) =>
            computeRangeSelection(prev, selectableVisibleIds, visibleIdSet, anchorId, id) ?? prev
        );
        return;
      }

      setRawSelectedIds((prev) => toggleSingleSelection(prev, visibleIdSet, id));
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

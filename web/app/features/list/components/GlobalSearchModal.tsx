import { useEffect, useMemo, useRef, useState } from "react";
import { WebModal } from "~/components/WebModal";
import {
  searchCrossList,
  splitHighlightSegments,
  type GlobalSearchList,
  type GlobalSearchResults,
  type GlobalSearchTodo,
  type TextMatchRange,
} from "@synx/shared";

export type GlobalSearchNavItem =
  | { kind: "list"; id: string; list: GlobalSearchList; matchRanges: TextMatchRange[] }
  | { kind: "task"; id: string; todo: GlobalSearchTodo; isSubtask: boolean; matchRanges: TextMatchRange[] }
  | { kind: "quick_add"; id: string; text: string };

/**
 * Flattens grouped cross-list search results into a keyboard-navigable item list.
 */
export function buildGlobalSearchItems(
  results: GlobalSearchResults,
  query: string,
  options: { canQuickAdd?: boolean } = {}
): GlobalSearchNavItem[] {
  const items: GlobalSearchNavItem[] = [];
  for (const entry of results.lists) {
    items.push({
      kind: "list",
      id: `list:${entry.list.id}`,
      list: entry.list,
      matchRanges: entry.matchRanges,
    });
  }
  for (const group of results.taskGroups) {
    for (const taskMatch of group.tasks) {
      items.push({
        kind: "task",
        id: `task:${taskMatch.item.id}`,
        todo: taskMatch.item,
        isSubtask: taskMatch.isSubtask,
        matchRanges: taskMatch.matchRanges,
      });
    }
  }
  const trimmed = query.trim();
  if (trimmed && options.canQuickAdd) {
    items.push({
      kind: "quick_add",
      id: "quick_add",
      text: trimmed,
    });
  }
  return items;
}

/**
 * Steps the active keyboard selection index with wrap-around.
 */
export function stepGlobalSearchIndex(
  currentIndex: number,
  direction: "up" | "down",
  totalCount: number
): number {
  if (totalCount <= 0) return -1;
  if (direction === "down") {
    return currentIndex < 0 || currentIndex >= totalCount - 1 ? 0 : currentIndex + 1;
  }
  return currentIndex <= 0 ? totalCount - 1 : currentIndex - 1;
}

function HighlightedText({
  text,
  ranges,
}: {
  text: string;
  ranges: ReadonlyArray<TextMatchRange>;
}) {
  const segments = splitHighlightSegments(text, ranges);
  return (
    <>
      {segments.map((seg, idx) =>
        seg.matched ? (
          <mark
            key={idx}
            className="bg-themeAccentBg text-themeAccentText rounded px-0.5 font-semibold"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        )
      )}
    </>
  );
}

export interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  isLoggedIn: boolean;
  lists: GlobalSearchList[];
  guestTodos?: GlobalSearchTodo[];
  activeListName?: string;
  canQuickAdd?: boolean;
  onSelectList: (listId: string) => void;
  onSelectTask: (todo: GlobalSearchTodo) => void;
  onQuickAdd?: (text: string) => void;
}

/**
 * Cmd/Ctrl+K quick switcher and cross-list task search dialog.
 */
export function GlobalSearchModal({
  open,
  onClose,
  isLoggedIn,
  lists,
  guestTodos = [],
  activeListName = "current list",
  canQuickAdd = false,
  onSelectList,
  onSelectTask,
  onQuickAdd,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [serverTodos, setServerTodos] = useState<GlobalSearchTodo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prevOpen, setPrevOpen] = useState(open);
  const inputRef = useRef<HTMLInputElement>(null);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) {
      setQuery("");
      setSelectedIndex(0);
      setLoadError(null);
      setIsLoading(false);
    }
  }

  useEffect(() => {
    if (!open) return;

    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 0);

    if (!isLoggedIn) {
      return () => clearTimeout(focusTimer);
    }

    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setIsLoading(true);
      setLoadError(null);
      return fetch("/api/v1/todos?scope=all")
        .then(async (res) => {
          if (!res.ok) {
            throw new Error("Failed to load tasks");
          }
          return (await res.json()) as { todos?: GlobalSearchTodo[] };
        })
        .then((data) => {
          if (!cancelled) {
            setServerTodos(Array.isArray(data.todos) ? data.todos : []);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setLoadError("Couldn't load all tasks");
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsLoading(false);
          }
        });
    });

    return () => {
      cancelled = true;
      clearTimeout(focusTimer);
    };
  }, [open, isLoggedIn]);

  const allTodos = isLoggedIn ? serverTodos : guestTodos;

  const results = useMemo(
    () => searchCrossList({ lists, todos: allTodos, query }),
    [lists, allTodos, query]
  );

  const navItems = useMemo(
    () => buildGlobalSearchItems(results, query, { canQuickAdd }),
    [results, query, canQuickAdd]
  );

  const navIndexById = useMemo(() => {
    const map = new Map<string, number>();
    navItems.forEach((item, index) => {
      map.set(item.id, index);
    });
    return map;
  }, [navItems]);

  const clampedIndex =
    navItems.length === 0
      ? -1
      : Math.min(Math.max(selectedIndex, 0), navItems.length - 1);

  const activateItem = (item: GlobalSearchNavItem | undefined) => {
    if (!item) return;
    if (item.kind === "list") {
      onSelectList(item.list.id);
      onClose();
    } else if (item.kind === "task") {
      onSelectTask(item.todo);
      onClose();
    } else if (item.kind === "quick_add") {
      onQuickAdd?.(item.text);
      onClose();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex(stepGlobalSearchIndex(clampedIndex, "down", navItems.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex(stepGlobalSearchIndex(clampedIndex, "up", navItems.length));
    } else if (e.key === "Enter") {
      if (clampedIndex >= 0 && navItems[clampedIndex]) {
        e.preventDefault();
        activateItem(navItems[clampedIndex]);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  const trimmedQuery = query.trim();
  const hasListOrTaskMatches =
    results.lists.length > 0 || results.taskGroups.length > 0;
  const quickAddIdx = navIndexById.get("quick_add") ?? -1;

  return (
    <WebModal
      open={open}
      onRequestClose={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="global-search-title"
      panelClassName="max-w-xl w-full p-0 overflow-hidden"
    >
      <div className="p-4 border-b border-white/[0.06] flex items-center gap-3">
        <svg
          className="w-4 h-4 text-slate-400 shrink-0"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
          />
        </svg>
        <input
          ref={inputRef}
          id="global-search-title"
          type="text"
          data-testid="global-search-input"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Search tasks across lists, jump to a list, or quick-add..."
          aria-label="Global search and quick switcher"
          className="w-full bg-transparent text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
        />
        <kbd className="hidden sm:inline-flex px-1.5 py-0.5 text-[10px] font-mono text-slate-400 bg-slate-900 border border-white/10 rounded">
          Esc
        </kbd>
      </div>

      <div className="max-h-96 overflow-y-auto p-3 space-y-4">
        {isLoading && serverTodos.length === 0 && trimmedQuery && (
          <p className="text-xs text-slate-400 px-2 py-2">Searching tasks...</p>
        )}

        {loadError && (
          <p className="text-xs text-rose-400 px-2 py-1">{loadError}</p>
        )}

        {results.lists.length > 0 && (
          <div>
            <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-2 mb-1.5">
              Lists
            </h3>
            <ul className="space-y-1">
              {results.lists.map((entry) => {
                const idx = navIndexById.get(`list:${entry.list.id}`) ?? -1;
                const isSelected = idx === clampedIndex;
                return (
                  <li key={entry.list.id}>
                    <button
                      type="button"
                      data-testid={`global-search-list-${entry.list.id}`}
                      onClick={() => activateItem(navItems[idx])}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-themeAccentBg text-themeAccentText"
                          : "text-slate-200 hover:bg-white/[0.04]"
                      }`}
                    >
                      <span className="truncate font-medium">
                        <HighlightedText
                          text={entry.list.name}
                          ranges={entry.matchRanges}
                        />
                      </span>
                      <span className="text-[10px] text-slate-500 shrink-0">
                        Jump to list
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {results.taskGroups.map((group) => (
          <div key={group.listId}>
            <div className="flex items-center justify-between px-2 mb-1.5">
              <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 truncate">
                {group.listName}
              </h3>
              <span className="text-[10px] text-slate-500">
                {group.tasks.length}
              </span>
            </div>
            <ul className="space-y-1">
              {group.tasks.map((taskMatch) => {
                const idx = navIndexById.get(`task:${taskMatch.item.id}`) ?? -1;
                const isSelected = idx === clampedIndex;
                return (
                  <li key={taskMatch.item.id}>
                    <button
                      type="button"
                      data-testid={`global-search-task-${taskMatch.item.id}`}
                      onClick={() => activateItem(navItems[idx])}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-themeAccentBg text-themeAccentText"
                          : "text-slate-200 hover:bg-white/[0.04]"
                      }`}
                    >
                      <span
                        className={`truncate ${
                          taskMatch.item.completed
                            ? "line-through text-slate-500"
                            : ""
                        }`}
                      >
                        {taskMatch.isSubtask && (
                          <span className="text-[10px] text-slate-500 mr-1.5">
                            ↳
                          </span>
                        )}
                        <HighlightedText
                          text={taskMatch.item.text}
                          ranges={taskMatch.matchRanges}
                        />
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06] text-slate-400 shrink-0">
                        {group.listName}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}

        {trimmedQuery && !hasListOrTaskMatches && !isLoading && (
          <p
            className="text-xs text-slate-400 px-2 py-3 text-center"
            data-testid="global-search-empty"
          >
            No matching lists or tasks for &ldquo;{trimmedQuery}&rdquo;.
          </p>
        )}

        {trimmedQuery && canQuickAdd && (
          <div className="pt-1 border-t border-white/[0.06]">
            <button
              type="button"
              data-testid="global-search-quick-add"
              onClick={() => activateItem(navItems[quickAddIdx])}
              className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                quickAddIdx === clampedIndex
                  ? "bg-themeAccentBg text-themeAccentText"
                  : "text-slate-200 hover:bg-white/[0.04]"
              }`}
            >
              <span className="truncate font-medium">
                + Quick-add &ldquo;{trimmedQuery}&rdquo; to {activeListName}
              </span>
              <span className="text-[10px] text-slate-500 shrink-0">
                Enter
              </span>
            </button>
          </div>
        )}
      </div>
    </WebModal>
  );
}

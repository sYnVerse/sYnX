import type { PriorityLevel } from "./index";

export interface GlobalSearchList {
  id: string;
  name: string;
}

export interface GlobalSearchTodo {
  id: string;
  listId: string;
  listName: string;
  text: string;
  completed: boolean;
  priority?: PriorityLevel | (string & {});
  parentId?: string | null;
  reminderAt?: number | null;
  canEdit?: boolean;
  isOwner?: boolean;
  shareMode?: string;
}

export interface TextMatchRange {
  start: number;
  end: number;
}

export interface TextHighlightSegment {
  text: string;
  matched: boolean;
}

export interface GlobalSearchListMatch {
  list: GlobalSearchList;
  matchRanges: TextMatchRange[];
}

export interface GlobalSearchTaskMatch {
  item: GlobalSearchTodo;
  isSubtask: boolean;
  matchRanges: TextMatchRange[];
}

export interface GlobalSearchListGroup {
  listId: string;
  listName: string;
  tasks: GlobalSearchTaskMatch[];
}

export interface GlobalSearchResults {
  lists: GlobalSearchListMatch[];
  taskGroups: GlobalSearchListGroup[];
  totalTaskMatches: number;
}

/**
 * Finds all non-overlapping case-insensitive substring match ranges for `query` in `text`.
 */
export function findCaseInsensitiveMatches(
  text: string,
  query: string
): TextMatchRange[] {
  const trimmed = query.trim();
  if (!trimmed || !text) return [];

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  const ranges: TextMatchRange[] = [];

  let offset = 0;
  while (offset < lowerText.length) {
    const idx = lowerText.indexOf(lowerQuery, offset);
    if (idx === -1) break;
    ranges.push({ start: idx, end: idx + lowerQuery.length });
    offset = idx + lowerQuery.length;
  }
  return ranges;
}

/**
 * Splits `text` into highlighted and non-highlighted segments for UI rendering.
 */
export function splitHighlightSegments(
  text: string,
  ranges: ReadonlyArray<TextMatchRange>
): TextHighlightSegment[] {
  if (!text) return [];
  if (!ranges || ranges.length === 0) {
    return [{ text, matched: false }];
  }

  const segments: TextHighlightSegment[] = [];
  let cursor = 0;
  for (const range of ranges) {
    const start = Math.max(cursor, Math.min(range.start, text.length));
    const end = Math.max(start, Math.min(range.end, text.length));
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), matched: false });
    }
    if (end > start) {
      segments.push({ text: text.slice(start, end), matched: true });
    }
    cursor = end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matched: false });
  }
  return segments;
}

function matchRank(text: string, lowerQuery: string): number {
  const lower = text.trim().toLowerCase();
  if (lower === lowerQuery) return 0;
  if (lower.startsWith(lowerQuery)) return 1;
  return 2;
}

/**
 * Performs cross-list search across lists and tasks/subtasks, deduplicating by ID,
 * prioritizing incomplete tasks and exact/prefix matches, and grouping tasks by list.
 */
export function searchCrossList(input: {
  lists: ReadonlyArray<GlobalSearchList>;
  todos: ReadonlyArray<GlobalSearchTodo>;
  query: string;
}): GlobalSearchResults {
  const trimmed = input.query.trim();
  const lowerQuery = trimmed.toLowerCase();

  if (!trimmed) {
    return {
      lists: input.lists.map((list) => ({ list, matchRanges: [] })),
      taskGroups: [],
      totalTaskMatches: 0,
    };
  }

  const matchedLists: GlobalSearchListMatch[] = [];
  const seenListIds = new Set<string>();
  for (const list of input.lists) {
    if (seenListIds.has(list.id)) continue;
    const matchRanges = findCaseInsensitiveMatches(list.name, trimmed);
    if (matchRanges.length > 0) {
      seenListIds.add(list.id);
      matchedLists.push({ list, matchRanges });
    }
  }
  matchedLists.sort((a, b) => {
    const rankDiff =
      matchRank(a.list.name, lowerQuery) - matchRank(b.list.name, lowerQuery);
    if (rankDiff !== 0) return rankDiff;
    return a.list.name.localeCompare(b.list.name);
  });

  const matchedTasks: GlobalSearchTaskMatch[] = [];
  const seenTodoIds = new Set<string>();
  for (const item of input.todos) {
    if (seenTodoIds.has(item.id)) continue;
    const matchRanges = findCaseInsensitiveMatches(item.text, trimmed);
    if (matchRanges.length > 0) {
      seenTodoIds.add(item.id);
      matchedTasks.push({
        item,
        isSubtask: Boolean(item.parentId),
        matchRanges,
      });
    }
  }

  matchedTasks.sort((a, b) => {
    if (a.item.completed !== b.item.completed) {
      return a.item.completed ? 1 : -1;
    }
    const rankDiff =
      matchRank(a.item.text, lowerQuery) - matchRank(b.item.text, lowerQuery);
    if (rankDiff !== 0) return rankDiff;
    return a.item.text.localeCompare(b.item.text);
  });

  const groupsByListId = new Map<string, GlobalSearchListGroup>();
  for (const taskMatch of matchedTasks) {
    const { listId, listName } = taskMatch.item;
    let group = groupsByListId.get(listId);
    if (!group) {
      group = {
        listId,
        listName: listName || "List",
        tasks: [],
      };
      groupsByListId.set(listId, group);
    }
    group.tasks.push(taskMatch);
  }

  return {
    lists: matchedLists,
    taskGroups: Array.from(groupsByListId.values()),
    totalTaskMatches: matchedTasks.length,
  };
}

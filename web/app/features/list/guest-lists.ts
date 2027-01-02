import type { Todo } from '@synx/backend/services/to-do-manager';
import {
  applySetCompletedLocal,
  applySetCompletedWithSubtasksLocal,
  getIncompleteSubtasks,
  isRecurring,
  shouldPromptSubtaskCompletion,
} from '@synx/shared';
import { MAX_TASKS_PER_LIST } from '@synx/shared/write-limits';
import {
  chunkBatchIds,
  createEmptyAggregatedBatchResult,
  type AggregatedBatchResult,
  type BatchActionPayload,
} from './batch-actions';

export const GUEST_STORAGE_KEY = 'synx_guest_lists';

export interface GuestList {
  id: string;
  name: string;
  owner_id: string;
  created_at: number;
  expiration_ttl?: number | null;
  share_mode?: string | null;
  category?: string | null;
  owner_display_name?: string;
  archived_at?: number | null;
  revision?: number;
  notifications_muted?: number | boolean | null;
  is_wishlist?: number | boolean | null;
  hide_claims_from_owner?: number | boolean | null;
  todos: Todo[];
}

/**
 * Parses the stored guest lists. Falls back to a single empty "My Tasks"
 * list when nothing usable is stored. Pure: the fallback's created_at is 0
 * and gets stamped when the guest first changes something.
 */
export function parseGuestLists(raw: string | null, guestId: string): GuestList[] {
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch (e) {
      console.error('Failed to load guest lists from localStorage:', e);
    }
  }
  return [
    {
      id: guestId || 'guest_default',
      name: 'My Tasks',
      owner_id: guestId || 'guest',
      created_at: 0,
      share_mode: 'private',
      todos: [],
    },
  ];
}

/**
 * Pure Guest Mode implementation of batch todo actions (`complete`, `reschedule`,
 * `move`, `delete`) mirroring `POST /api/v1/todos/batch` semantics.
 */
function collectCompletedSnapshots(
  todos: readonly Todo[],
  parent: Todo,
  subtaskAction: 'complete' | 'promote',
): Todo[] {
  if (subtaskAction !== 'complete') return [parent];
  return todos.filter(
    (item) => item.id === parent.id || (item.parentId === parent.id && !item.completed),
  );
}

function collectCascadeDeletedIds(todos: readonly Todo[], parentId: string): string[] {
  return todos
    .filter((item) => item.id === parentId || item.parentId === parentId)
    .map((i) => i.id);
}

export function applyGuestBatchAction(
  lists: GuestList[],
  payload: BatchActionPayload,
): {
  updatedLists: GuestList[];
  result: AggregatedBatchResult;
  completedTodos: Todo[];
  deletedTodoIds: string[];
  movedTodoIds: string[];
} {
  const uniqueIds = chunkBatchIds(payload.ids, Number.MAX_SAFE_INTEGER).flat();
  const clearedReminder = payload.action === 'reschedule' ? payload.reminderAt === null : undefined;
  const result = createEmptyAggregatedBatchResult(
    payload.action,
    uniqueIds.length,
    clearedReminder,
  );
  result.processedCount = uniqueIds.length;
  result.remainingCount = 0;

  const completedTodos: Todo[] = [];
  const deletedTodoIds: string[] = [];
  const movedTodoIds: string[] = [];

  if (uniqueIds.length === 0) {
    return { updatedLists: lists, result, completedTodos, deletedTodoIds, movedTodoIds };
  }

  const nextLists = lists.map((l) => ({ ...l, todos: [...l.todos] }));
  const updatedListIdSet = new Set<string>();

  const findTodo = (
    id: string,
  ): { listIndex: number; todoIndex: number; list: GuestList; todo: Todo } | null => {
    for (let li = 0; li < nextLists.length; li += 1) {
      const list = nextLists[li];
      const ti = list.todos.findIndex((t) => t.id === id);
      if (ti !== -1) {
        return { listIndex: li, todoIndex: ti, list, todo: list.todos[ti] };
      }
    }
    return null;
  };

  if (payload.action === 'complete') {
    const completedFlag = payload.completed ?? true;
    const orderedIds = [...uniqueIds].sort((a, b) => {
      const aIsSubtask = findTodo(a)?.todo.parentId != null ? 1 : 0;
      const bIsSubtask = findTodo(b)?.todo.parentId != null ? 1 : 0;
      return completedFlag ? bIsSubtask - aIsSubtask : aIsSubtask - bIsSubtask;
    });

    for (const id of orderedIds) {
      const found = findTodo(id);
      if (!found) {
        result.skipped.push({ id, reason: 'not_found' });
        continue;
      }
      const { listIndex, list, todo } = found;
      if (list.archived_at) {
        result.skipped.push({ id, reason: 'list_archived' });
        continue;
      }

      if (completedFlag && !isRecurring(todo.recurrence)) {
        if (todo.completed) {
          result.alreadyCompletedIds.push(id);
          continue;
        }
        if (shouldPromptSubtaskCompletion(todo, true, list.todos)) {
          if (!payload.subtaskAction) {
            const incomplete = getIncompleteSubtasks(todo, list.todos);
            result.openSubtasksConflicts.push({
              id: todo.id,
              text: todo.text,
              openSubtaskCount: incomplete.length,
              pendingDeleteCount: 0,
            });
            continue;
          }
          const updatedTodos = applySetCompletedWithSubtasksLocal(
            list.todos,
            todo.id,
            true,
            payload.subtaskAction,
          );
          if (updatedTodos) {
            completedTodos.push(
              ...collectCompletedSnapshots(list.todos, todo, payload.subtaskAction),
            );
            nextLists[listIndex] = { ...list, todos: updatedTodos };
            result.completedIds.push(id);
            updatedListIdSet.add(list.id);
            continue;
          }
        }
      }

      if (!completedFlag && todo.parentId) {
        const parent = list.todos.find((t) => t.id === todo.parentId);
        if (parent?.completed) {
          result.skipped.push({ id, reason: 'bad_request' });
          continue;
        }
      }

      const applied = applySetCompletedLocal(todo, completedFlag);
      if (completedFlag && (applied.rescheduled || !todo.completed)) {
        completedTodos.push(todo);
      }
      nextLists[listIndex] = {
        ...list,
        todos: list.todos.map((t) => (t.id === id ? applied.todo : t)),
      };
      if (applied.rescheduled) {
        result.rescheduledIds.push(id);
      } else {
        result.completedIds.push(id);
      }
      updatedListIdSet.add(list.id);
    }
  } else if (payload.action === 'reschedule') {
    const updateRecurrenceAnchor = payload.updateRecurrenceAnchor ?? false;
    const nextReminderAt = payload.reminderAt ?? undefined;

    for (const id of uniqueIds) {
      const found = findTodo(id);
      if (!found) {
        result.skipped.push({ id, reason: 'not_found' });
        continue;
      }
      const { listIndex, list, todo } = found;
      if (list.archived_at) {
        result.skipped.push({ id, reason: 'list_archived' });
        continue;
      }
      if (todo.parentId != null) {
        result.skipped.push({ id, reason: 'subtask_cannot_be_rescheduled' });
        continue;
      }
      if ((todo.reminderAt ?? null) === payload.reminderAt && !updateRecurrenceAnchor) {
        continue;
      }

      const nextAnchor =
        !isRecurring(todo.recurrence) || nextReminderAt == null
          ? undefined
          : updateRecurrenceAnchor
            ? nextReminderAt
            : (todo.recurrenceAnchorAt ?? todo.reminderAt ?? nextReminderAt);

      nextLists[listIndex] = {
        ...list,
        todos: list.todos.map((t) =>
          t.id === id
            ? {
                ...t,
                reminderAt: nextReminderAt,
                reminderSent: nextReminderAt != null ? false : undefined,
                recurrenceAnchorAt: nextAnchor,
              }
            : t,
        ),
      };
      result.rescheduledIds.push(id);
      updatedListIdSet.add(list.id);
    }
  } else if (payload.action === 'move') {
    const destListIndex = nextLists.findIndex((l) => l.id === payload.targetListId);
    if (destListIndex === -1 || nextLists[destListIndex].archived_at) {
      const reason = destListIndex === -1 ? 'not_found' : 'list_archived';
      for (const id of uniqueIds) {
        result.skipped.push({ id, reason });
      }
      return { updatedLists: lists, result, completedTodos, deletedTodoIds, movedTodoIds };
    }

    const foundById = new Map<string, NonNullable<ReturnType<typeof findTodo>>>();
    for (const id of uniqueIds) {
      const found = findTodo(id);
      if (!found) {
        result.skipped.push({ id, reason: 'not_found' });
      } else if (found.list.archived_at) {
        result.skipped.push({ id, reason: 'list_archived' });
      } else {
        foundById.set(id, found);
      }
    }

    const candidateParents: Array<NonNullable<ReturnType<typeof findTodo>>> = [];
    const dedupedSubtasksByParentId = new Map<string, string[]>();

    for (const id of uniqueIds) {
      const found = foundById.get(id);
      if (!found) continue;
      if (found.list.id === payload.targetListId) {
        result.skipped.push({ id, reason: 'already_in_list' });
        continue;
      }
      if (found.todo.parentId != null && foundById.has(found.todo.parentId)) {
        const list = dedupedSubtasksByParentId.get(found.todo.parentId) ?? [];
        list.push(id);
        dedupedSubtasksByParentId.set(found.todo.parentId, list);
        continue;
      }
      if (found.todo.parentId != null) {
        result.skipped.push({ id, reason: 'subtask_cannot_move_independently' });
        continue;
      }
      candidateParents.push(found);
    }

    let destTaskCount = nextLists[destListIndex].todos.length;
    for (const entry of candidateParents) {
      const sourceListIndex = nextLists.findIndex((l) => l.id === entry.list.id);
      if (sourceListIndex === -1) continue;
      const sourceList = nextLists[sourceListIndex];
      const movedItems = sourceList.todos
        .filter((t) => t.id === entry.todo.id || t.parentId === entry.todo.id)
        .map((t) => ({ ...t, listId: payload.targetListId }));

      if (destTaskCount + movedItems.length > MAX_TASKS_PER_LIST) {
        result.skipped.push({ id: entry.todo.id, reason: 'destination_list_full' });
        for (const childId of dedupedSubtasksByParentId.get(entry.todo.id) ?? []) {
          result.skipped.push({ id: childId, reason: 'destination_list_full' });
        }
        continue;
      }

      const movedIdSet = new Set(movedItems.map((t) => t.id));
      for (const movedId of movedIdSet) movedTodoIds.push(movedId);
      nextLists[sourceListIndex] = {
        ...sourceList,
        todos: sourceList.todos.filter((t) => !movedIdSet.has(t.id)),
      };
      nextLists[destListIndex] = {
        ...nextLists[destListIndex],
        todos: [...nextLists[destListIndex].todos, ...movedItems],
      };
      destTaskCount += movedItems.length;
      result.movedIds.push(entry.todo.id);
      updatedListIdSet.add(sourceList.id);
      updatedListIdSet.add(payload.targetListId);
    }
  } else if (payload.action === 'delete') {
    const initialIds = new Set<string>();
    for (const l of lists) {
      for (const t of l.todos) {
        initialIds.add(t.id);
      }
    }

    for (const id of uniqueIds) {
      if (!initialIds.has(id)) {
        result.skipped.push({ id, reason: 'not_found' });
        continue;
      }
      const found = findTodo(id);
      if (!found) {
        // Already cascade-deleted when its parent in the same batch was removed.
        continue;
      }
      if (found.list.archived_at) {
        result.skipped.push({ id, reason: 'list_archived' });
        continue;
      }
      const { listIndex, list } = found;
      deletedTodoIds.push(...collectCascadeDeletedIds(list.todos, id));
      nextLists[listIndex] = {
        ...list,
        todos: list.todos.filter((t) => t.id !== id && t.parentId !== id),
      };
      result.deletedIds.push(id);
      updatedListIdSet.add(list.id);
    }
  }

  result.updatedListIds = Array.from(updatedListIdSet);
  return { updatedLists: nextLists, result, completedTodos, deletedTodoIds, movedTodoIds };
}

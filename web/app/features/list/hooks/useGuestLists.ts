import { useCallback, useMemo } from 'react';
import {
  readStoredValue,
  useHydrated,
  useStoredValue,
  writeStoredValue,
  writeStoredValueStrict,
} from '~/client-storage';
import {
  applyOptimisticReorder,
  applySetCompletedLocal,
  applySetCompletedWithSubtasksLocal,
  applyStartTodoLocal,
  computeRescheduledReminderAt,
  getLocalTimeZone,
  getSmartViewBounds,
  isRecurring,
  normalizeRecurrence,
  type OverdueRescheduleTarget,
  type RecurrencePattern,
  type TaskCompletionStats,
} from '@synx/shared';
import type { Todo } from '@synx/backend/services/to-do-manager';
import type { GuestActionPayload, GuestCompletionCallbackPayload } from '~/guest-context';
import {
  GUEST_STORAGE_KEY,
  applyGuestBatchAction,
  parseGuestLists,
  type GuestList,
} from '../guest-lists';
import {
  GUEST_COMPLETIONS_STORAGE_KEY,
  appendGuestCompletions,
  computeGuestCompletionStatsByTodoId,
  createGuestCompletionRecord,
  moveGuestCompletionsToList,
  parseGuestCompletions,
  removeGuestCompletionsForList,
  removeGuestCompletionsForTodos,
  serializeGuestCompletions,
  updateGuestCompletionDurationMinutes,
  type GuestCompletionRecord,
} from '../guest-completions';
import type { AggregatedBatchResult, BatchActionPayload } from '../batch-actions';
import { parseImportableGuestLists } from '../guest-import-dismissal';

interface UseGuestListsOptions {
  isLoggedIn: boolean;
  userId: string;
  serverLists: GuestList[];
  activeListId: string | undefined;
  isIndexRedirecting?: boolean;
}

const EMPTY_GUEST_LISTS: GuestList[] = [];
const EMPTY_GUEST_COMPLETIONS: GuestCompletionRecord[] = [];
const EMPTY_COMPLETION_STATS: Record<string, TaskCompletionStats> = {};
const EMPTY_TODOS: Todo[] = [];

function writeGuestCompletions(records: readonly GuestCompletionRecord[]) {
  writeStoredValue(GUEST_COMPLETIONS_STORAGE_KEY, serializeGuestCompletions(records));
}

function recordCompletionsFromTodos(
  todos: readonly Todo[],
  nowMs: number,
  timeZone: string | undefined,
): GuestCompletionRecord[] {
  if (todos.length === 0) return [];
  const created = todos.map((todo) =>
    createGuestCompletionRecord(todo, { completedAt: nowMs, timeZone: timeZone ?? null }),
  );
  const existing = parseGuestCompletions(readStoredValue(GUEST_COMPLETIONS_STORAGE_KEY));
  writeGuestCompletions(appendGuestCompletions(existing, created));
  return created;
}

function deleteCompletionsForTodos(todoIds: readonly string[]) {
  if (todoIds.length === 0) return;
  const existing = parseGuestCompletions(readStoredValue(GUEST_COMPLETIONS_STORAGE_KEY));
  if (existing.length === 0) return;
  const next = removeGuestCompletionsForTodos(existing, todoIds);
  if (next.length !== existing.length) {
    writeGuestCompletions(next);
  }
}

function deleteCompletionsForList(listId: string) {
  if (!listId) return;
  const existing = parseGuestCompletions(readStoredValue(GUEST_COMPLETIONS_STORAGE_KEY));
  if (existing.length === 0) return;
  const next = removeGuestCompletionsForList(existing, listId);
  if (next.length !== existing.length) {
    writeGuestCompletions(next);
  }
}

function collectSubtaskCompletionSnapshots(
  todos: readonly Todo[],
  parent: Todo,
  subtaskAction: 'complete' | 'promote' | undefined,
): Todo[] {
  const snapshots: Todo[] = [parent];
  if (subtaskAction !== 'complete' || isRecurring(parent.recurrence)) {
    return snapshots;
  }
  for (const st of todos) {
    if (st.parentId === parent.id && !st.completed) snapshots.push(st);
  }
  return snapshots;
}

function applyGuestSetCompletedOnList(
  list: GuestList,
  params: {
    todoId: string | undefined;
    completed: boolean;
    subtaskAction: 'complete' | 'promote' | undefined;
    timeZone: string | undefined;
    now: number;
  },
): { list: GuestList; snapshots: Todo[]; callback: GuestCompletionCallbackPayload | null } {
  const target = list.todos.find((t) => t.id === params.todoId);
  if (target && !params.completed && target.parentId) {
    const parent = list.todos.find((t) => t.id === target.parentId);
    if (parent?.completed) return { list, snapshots: [], callback: null };
  }
  const willRecord = Boolean(
    target && params.completed && (isRecurring(target.recurrence) || !target.completed),
  );
  const snapshots =
    willRecord && target
      ? collectSubtaskCompletionSnapshots(list.todos, target, params.subtaskAction)
      : [];
  if (params.subtaskAction) {
    const updatedTodos =
      applySetCompletedWithSubtasksLocal(
        list.todos,
        String(params.todoId),
        params.completed,
        params.subtaskAction,
        params.timeZone,
      ) ?? list.todos;
    const nextTarget = target ? updatedTodos.find((t) => t.id === target.id) : undefined;
    const callback =
      willRecord && target && nextTarget
        ? {
            todo: nextTarget,
            rescheduled: isRecurring(target.recurrence),
            completion: { id: '', durationSeconds: null },
          }
        : null;
    return { list: { ...list, todos: updatedTodos }, snapshots, callback };
  }
  let callback: GuestCompletionCallbackPayload | null = null;
  const updatedTodos = list.todos.map((t) => {
    if (t.id !== params.todoId) return t;
    const applied = applySetCompletedLocal(t, params.completed, params.timeZone, params.now);
    if (willRecord) {
      callback = {
        todo: applied.todo,
        rescheduled: applied.rescheduled,
        completion: { id: '', durationSeconds: null },
      };
    }
    return applied.todo;
  });
  return { list: { ...list, todos: updatedTodos }, snapshots, callback };
}

function relocateCompletionsToList(todoIds: readonly string[], targetListId: string) {
  if (todoIds.length === 0 || !targetListId) return;
  const existing = parseGuestCompletions(readStoredValue(GUEST_COMPLETIONS_STORAGE_KEY));
  if (existing.length === 0) return;
  writeGuestCompletions(moveGuestCompletionsToList(existing, todoIds, targetListId));
}

export function useGuestLists({
  isLoggedIn,
  userId,
  serverLists,
  activeListId,
  isIndexRedirecting = false,
}: UseGuestListsOptions) {
  const hydrated = useHydrated();
  const [storedGuestLists] = useStoredValue(GUEST_STORAGE_KEY);
  const [storedGuestCompletions] = useStoredValue(GUEST_COMPLETIONS_STORAGE_KEY);

  // Guest lists live in localStorage, so they are empty until hydration.
  const guestLists = useMemo(
    () => (hydrated && !isLoggedIn ? parseGuestLists(storedGuestLists, userId) : EMPTY_GUEST_LISTS),
    [hydrated, isLoggedIn, storedGuestLists, userId],
  );

  const guestCompletions = useMemo(
    () =>
      hydrated && !isLoggedIn
        ? parseGuestCompletions(storedGuestCompletions)
        : EMPTY_GUEST_COMPLETIONS,
    [hydrated, isLoggedIn, storedGuestCompletions],
  );

  // Importable guest lists present in localStorage once signed in (prompted cleanly in UI).
  const importableGuestLists = useMemo(
    () =>
      hydrated && isLoggedIn && !isIndexRedirecting
        ? parseImportableGuestLists(storedGuestLists)
        : EMPTY_GUEST_LISTS,
    [hydrated, isLoggedIn, isIndexRedirecting, storedGuestLists],
  );

  const isSharedServerList = serverLists.some(
    (l) => l.id === activeListId && l.owner_id !== userId,
  );
  const lists = isLoggedIn || isSharedServerList ? serverLists : guestLists;
  const activeListMeta = lists.find((l) => l.id === activeListId) || lists[0];
  const effectiveActiveListId = activeListMeta ? activeListMeta.id : activeListId;
  const activeTodos: Todo[] | undefined = activeListMeta?.todos;
  const todos: Todo[] = activeTodos ?? EMPTY_TODOS;

  const guestCompletionStatsByTodoId = useMemo(
    () =>
      hydrated && !isLoggedIn && !isSharedServerList
        ? computeGuestCompletionStatsByTodoId(guestCompletions, todos)
        : EMPTY_COMPLETION_STATS,
    [hydrated, isLoggedIn, isSharedServerList, guestCompletions, todos],
  );

  const handleGuestAction = useCallback(
    (intent: string, payload: GuestActionPayload = {}): boolean => {
      if (isLoggedIn) return true;
      // Task changes on a shared list go to the server. List changes (create,
      // rename, delete, category) always target the guest's own local lists.
      const isListIntent =
        intent === 'createList' ||
        intent === 'renameList' ||
        intent === 'deleteList' ||
        intent === 'updateListCategory';
      if (isSharedServerList && !isListIntent) return true;
      // Read the latest stored lists (not the render's copy) so back-to-back
      // actions build on each other. Stamp the fallback list on first change.
      const now = Date.now();
      const prevLists = parseGuestLists(readStoredValue(GUEST_STORAGE_KEY), userId).map((l) =>
        l.created_at ? l : { ...l, created_at: now },
      );
      let targetListId = payload.listId || effectiveActiveListId;
      let targetList = prevLists.find((l) => l.id === targetListId);
      if (!targetList && prevLists.length > 0) {
        targetList = prevLists[0];
        targetListId = targetList.id;
      }

      let updatedLists = [...prevLists];
      const completionState: { callback: GuestCompletionCallbackPayload | null } = {
        callback: null,
      };
      let completionSnapshots: Todo[] = [];
      let deletedTodoIds: string[] = [];
      let deletedListId = '';
      let movedCompletionIds: { todoIds: string[]; targetListId: string } | null = null;
      const localTimeZone = getLocalTimeZone();

      switch (intent) {
        case 'create': {
          const rawParentId = payload.parentId || null;
          const parentTask = rawParentId
            ? (targetList?.todos || []).find((t) => t.id === rawParentId)
            : undefined;
          // Never attach subtasks to completed tasks, missing parents, or another subtask.
          const targetParentId =
            rawParentId && parentTask && !parentTask.completed && !parentTask.parentId
              ? rawParentId
              : null;
          if (rawParentId && !targetParentId) {
            break;
          }
          const scopeOrders: number[] = [];
          for (const t of targetList?.todos || []) {
            if ((t.parentId ?? null) === targetParentId && typeof t.sortOrder === 'number') {
              scopeOrders.push(t.sortOrder);
            }
          }
          const nextSortOrder = scopeOrders.length > 0 ? Math.min(...scopeOrders) - 1 : 0;
          const recurrence = normalizeRecurrence(payload.recurrence || 'none') ?? 'none';
          const reminderAt = payload.reminderAt ? payload.reminderAt : undefined;
          const newTodo: Todo = {
            id: crypto.randomUUID(),
            listId: targetListId || userId || 'guest_default',
            text: payload.text || '',
            completed: false,
            createdAt: Date.now(),
            priority: payload.priority || 'none',
            reminderAt,
            reminderSent: reminderAt ? false : undefined,
            parentId: targetParentId ?? undefined,
            recurrence,
            recurrenceAnchorAt:
              isRecurring(recurrence) && reminderAt != null ? reminderAt : undefined,
            durationMinutes: payload.durationMinutes ?? undefined,
            sortOrder: nextSortOrder,
            ...(payload.itemUrl !== undefined ? { itemUrl: payload.itemUrl } : {}),
            ...(payload.itemPrice !== undefined ? { itemPrice: payload.itemPrice } : {}),
            ...(payload.itemImageUrl !== undefined ? { itemImageUrl: payload.itemImageUrl } : {}),
            ...(payload.itemNotes !== undefined ? { itemNotes: payload.itemNotes } : {}),
          };
          if (prevLists.length === 0) {
            const defaultList: GuestList = {
              id: targetListId || userId || 'guest_default',
              name: 'My Tasks',
              owner_id: userId,
              created_at: Date.now(),
              share_mode: 'private',
              todos: [newTodo],
            };
            updatedLists = [defaultList];
          } else {
            updatedLists = prevLists.map((l) =>
              l.id === targetListId ? { ...l, todos: [newTodo, ...l.todos] } : l,
            );
          }
          break;
        }
        case 'toggle': {
          updatedLists = prevLists.map((l) => {
            if (l.id !== targetListId) return l;
            const updatedTodos = l.todos.map((t) => {
              if (t.id !== payload.id) return t;
              const applied = applySetCompletedLocal(t, !t.completed, localTimeZone, now);
              if (!t.completed) {
                completionSnapshots = [t];
                completionState.callback = {
                  todo: applied.todo,
                  rescheduled: applied.rescheduled,
                  completion: { id: '', durationSeconds: null },
                };
              }
              return applied.todo;
            });
            return { ...l, todos: updatedTodos };
          });
          break;
        }
        case 'setCompleted': {
          const desiredCompleted = Boolean(payload.completed);
          updatedLists = prevLists.map((l) => {
            if (l.id !== targetListId) return l;
            const applied = applyGuestSetCompletedOnList(l, {
              todoId: payload.id,
              completed: desiredCompleted,
              subtaskAction: payload.subtaskAction,
              timeZone: localTimeZone,
              now,
            });
            if (applied.snapshots.length > 0) completionSnapshots = applied.snapshots;
            if (applied.callback) completionState.callback = applied.callback;
            return applied.list;
          });
          break;
        }
        case 'start': {
          const startedAt =
            typeof payload.startedAt === 'number' && Number.isFinite(payload.startedAt)
              ? payload.startedAt
              : Date.now();
          updatedLists = prevLists.map((l) => {
            if (l.id !== targetListId) return l;
            return {
              ...l,
              todos: l.todos.map((t) =>
                t.id === payload.id ? applyStartTodoLocal(t, startedAt) : t,
              ),
            };
          });
          break;
        }
        case 'cancelStart': {
          updatedLists = prevLists.map((l) => {
            if (l.id !== targetListId) return l;
            return {
              ...l,
              todos: l.todos.map((t) => (t.id === payload.id ? applyStartTodoLocal(t, null) : t)),
            };
          });
          break;
        }
        case 'delete': {
          updatedLists = prevLists.map((l) => {
            if (l.id !== targetListId) return l;
            deletedTodoIds = l.todos
              .filter((t) => t.id === payload.id || t.parentId === payload.id)
              .map((t) => t.id);
            return {
              ...l,
              todos: l.todos.filter((t) => t.id !== payload.id && t.parentId !== payload.id),
            };
          });
          break;
        }
        case 'updatePriority': {
          updatedLists = prevLists.map((l) => {
            if (l.id !== targetListId) return l;
            return {
              ...l,
              todos: l.todos.map((t) =>
                t.id === payload.id ? { ...t, priority: payload.priority || 'none' } : t,
              ),
            };
          });
          break;
        }
        case 'updateText': {
          updatedLists = prevLists.map((l) => {
            if (l.id !== targetListId) return l;
            return {
              ...l,
              todos: l.todos.map((t) =>
                t.id === payload.id ? { ...t, text: payload.text || t.text } : t,
              ),
            };
          });
          return writeStoredValueStrict(GUEST_STORAGE_KEY, JSON.stringify(updatedLists));
        }
        case 'updateReminder': {
          const nextReminderAt = payload.reminderAt ? payload.reminderAt : undefined;
          updatedLists = prevLists.map((l) => {
            if (l.id !== targetListId) return l;
            return {
              ...l,
              todos: l.todos.map((t) => {
                if (t.id !== payload.id) return t;
                const nextAnchor =
                  !isRecurring(t.recurrence) || nextReminderAt == null
                    ? undefined
                    : payload.updateRecurrenceAnchor === false
                      ? (t.recurrenceAnchorAt ?? t.reminderAt ?? nextReminderAt)
                      : nextReminderAt;
                return {
                  ...t,
                  reminderAt: nextReminderAt,
                  reminderSent: nextReminderAt ? false : undefined,
                  recurrenceAnchorAt: nextAnchor,
                };
              }),
            };
          });
          break;
        }
        case 'updateRecurrence': {
          const nextRecurrence = normalizeRecurrence(payload.recurrence || 'none') ?? 'none';
          updatedLists = prevLists.map((l) => {
            if (l.id !== targetListId) return l;
            return {
              ...l,
              todos: l.todos.map((t) => {
                if (t.id !== payload.id) return t;
                const recurrenceChanged = nextRecurrence !== t.recurrence;
                const nextAnchor =
                  !isRecurring(nextRecurrence) || t.reminderAt == null
                    ? undefined
                    : recurrenceChanged || t.recurrenceAnchorAt == null
                      ? t.reminderAt
                      : t.recurrenceAnchorAt;
                return {
                  ...t,
                  recurrence: nextRecurrence,
                  recurrenceAnchorAt: nextAnchor,
                };
              }),
            };
          });
          break;
        }
        case 'updateDuration': {
          updatedLists = prevLists.map((l) => {
            if (l.id !== targetListId) return l;
            return {
              ...l,
              todos: l.todos.map((t) =>
                t.id === payload.id
                  ? { ...t, durationMinutes: payload.durationMinutes ?? undefined }
                  : t,
              ),
            };
          });
          break;
        }
        case 'updateTodo': {
          const hasText =
            Object.prototype.hasOwnProperty.call(payload, 'text') &&
            typeof payload.text === 'string' &&
            payload.text.trim().length > 0;
          const hasPriority =
            Object.prototype.hasOwnProperty.call(payload, 'priority') &&
            payload.priority !== undefined;
          const hasReminder = Object.prototype.hasOwnProperty.call(payload, 'reminderAt');
          const hasRecurrence =
            Object.prototype.hasOwnProperty.call(payload, 'recurrence') &&
            payload.recurrence !== undefined;
          const hasDuration = Object.prototype.hasOwnProperty.call(payload, 'durationMinutes');
          const nextRecurrence = hasRecurrence
            ? (normalizeRecurrence(payload.recurrence || 'none') ?? 'none')
            : undefined;
          const nextTargetListId =
            payload.targetListId && payload.targetListId !== targetListId
              ? payload.targetListId
              : null;
          const destinationExists = nextTargetListId
            ? prevLists.some((l) => l.id === nextTargetListId)
            : false;

          const applyTodoUpdates = (t: GuestList['todos'][number]) => {
            const nextReminderAt = hasReminder
              ? payload.reminderAt
                ? payload.reminderAt
                : undefined
              : t.reminderAt;
            const effectiveRecurrence: RecurrencePattern =
              hasRecurrence && nextRecurrence ? nextRecurrence : (t.recurrence ?? 'none');
            const recurrenceChanged = effectiveRecurrence !== (t.recurrence ?? 'none');
            const reminderChanged = nextReminderAt !== t.reminderAt;
            let nextAnchor: number | undefined;
            if (!isRecurring(effectiveRecurrence) || nextReminderAt == null) {
              nextAnchor = undefined;
            } else if (recurrenceChanged) {
              nextAnchor = nextReminderAt;
            } else if (t.recurrenceAnchorAt == null) {
              nextAnchor =
                payload.updateRecurrenceAnchor === false
                  ? (t.reminderAt ?? nextReminderAt)
                  : nextReminderAt;
            } else if (reminderChanged && payload.updateRecurrenceAnchor !== false) {
              nextAnchor = nextReminderAt;
            } else {
              nextAnchor = t.recurrenceAnchorAt;
            }

            return {
              ...t,
              ...(hasText ? { text: payload.text!.trim() } : {}),
              ...(hasPriority ? { priority: payload.priority || 'none' } : {}),
              ...(hasReminder
                ? {
                    reminderAt: nextReminderAt,
                    reminderSent: nextReminderAt ? false : undefined,
                  }
                : {}),
              ...(hasRecurrence && nextRecurrence ? { recurrence: nextRecurrence } : {}),
              recurrenceAnchorAt: nextAnchor,
              ...(hasDuration ? { durationMinutes: payload.durationMinutes ?? undefined } : {}),
            };
          };

          const sourceList = prevLists.find((l) => l.id === targetListId);
          const targetItem = (sourceList?.todos ?? []).find((t) => t.id === payload.id);

          if (nextTargetListId && destinationExists && targetItem && !targetItem.parentId) {
            const movedItems = (sourceList?.todos ?? [])
              .filter((t) => t.id === payload.id || t.parentId === payload.id)
              .map((t) =>
                t.id === payload.id
                  ? { ...applyTodoUpdates(t), listId: nextTargetListId }
                  : { ...t, listId: nextTargetListId },
              );
            const movedIds = new Set(movedItems.map((t) => t.id));
            movedCompletionIds = {
              todoIds: Array.from(movedIds),
              targetListId: nextTargetListId,
            };
            updatedLists = prevLists.map((l) => {
              if (l.id === targetListId) {
                return { ...l, todos: l.todos.filter((t) => !movedIds.has(t.id)) };
              }
              if (l.id === nextTargetListId) {
                return { ...l, todos: [...l.todos, ...movedItems] };
              }
              return l;
            });
          } else {
            updatedLists = prevLists.map((l) => {
              if (l.id !== targetListId) return l;
              return {
                ...l,
                todos: l.todos.map((t) => (t.id === payload.id ? applyTodoUpdates(t) : t)),
              };
            });
          }
          const persisted = writeStoredValueStrict(GUEST_STORAGE_KEY, JSON.stringify(updatedLists));
          if (persisted && movedCompletionIds) {
            relocateCompletionsToList(movedCompletionIds.todoIds, movedCompletionIds.targetListId);
          }
          return persisted;
        }
        case 'reorderTasks': {
          const orderedIds = Array.isArray(payload.orderedIds) ? payload.orderedIds : [];
          const targetParent = payload.parentId ?? null;
          if (orderedIds.length > 0) {
            updatedLists = prevLists.map((l) => {
              if (l.id !== targetListId) return l;
              return {
                ...l,
                todos: applyOptimisticReorder(l.todos, orderedIds, targetParent) ?? l.todos,
              };
            });
          }
          break;
        }
        case 'clearCompleted': {
          updatedLists = prevLists.map((l) => {
            if (l.id !== targetListId) return l;
            const deletedIds = new Set(l.todos.filter((t) => t.completed).map((t) => t.id));
            return {
              ...l,
              todos: l.todos
                .filter((t) => !t.completed)
                .map((t) =>
                  t.parentId && deletedIds.has(t.parentId) ? { ...t, parentId: undefined } : t,
                ),
            };
          });
          break;
        }
        case 'createList': {
          const trimmedCategory = payload.category?.trim();
          const newList: GuestList = {
            id: payload.id || crypto.randomUUID(),
            name: payload.name || 'My Tasks',
            owner_id: userId,
            created_at: Date.now(),
            share_mode: 'private',
            ...(trimmedCategory ? { category: trimmedCategory } : {}),
            ...(payload.isWishlist
              ? {
                  is_wishlist: true,
                  hide_claims_from_owner: payload.hideClaimsFromOwner ?? true,
                }
              : {}),
            todos: [],
          };
          updatedLists = [...prevLists, newList];
          break;
        }
        case 'renameList': {
          updatedLists = prevLists.map((l) =>
            l.id === payload.listId ? { ...l, name: payload.newName || l.name } : l,
          );
          break;
        }
        case 'deleteList': {
          deletedListId = payload.listId || '';
          updatedLists = prevLists.filter((l) => l.id !== payload.listId);
          break;
        }
        case 'updateListCategory': {
          updatedLists = prevLists.map((l) =>
            l.id === payload.id
              ? {
                  ...l,
                  category: payload.category,
                  ...(payload.isWishlist !== undefined ? { is_wishlist: payload.isWishlist } : {}),
                  ...(payload.hideClaimsFromOwner !== undefined
                    ? { hide_claims_from_owner: payload.hideClaimsFromOwner }
                    : {}),
                }
              : l,
          );
          break;
        }
      }

      writeStoredValue(GUEST_STORAGE_KEY, JSON.stringify(updatedLists));
      if (completionSnapshots.length > 0) {
        const created = recordCompletionsFromTodos(completionSnapshots, now, localTimeZone);
        if (completionState.callback && created[0]) {
          payload.onCompleted?.({
            ...completionState.callback,
            completion: {
              id: created[0].id,
              durationSeconds: created[0].durationSeconds,
            },
          });
        }
      }
      if (deletedTodoIds.length > 0) {
        deleteCompletionsForTodos(deletedTodoIds);
      }
      if (deletedListId) {
        deleteCompletionsForList(deletedListId);
      }
      return true;
    },
    [isLoggedIn, isSharedServerList, effectiveActiveListId, userId],
  );

  const rescheduleOverdue = useCallback(
    (target: OverdueRescheduleTarget, listId?: string): number => {
      const nowMs = Date.now();
      const timeZone = getLocalTimeZone();
      const { startOfToday } = getSmartViewBounds(nowMs, timeZone);
      const prevLists = parseGuestLists(readStoredValue(GUEST_STORAGE_KEY), userId);

      let updatedCount = 0;
      const updatedLists = prevLists.map((list) => {
        if (listId && list.id !== listId) return list;
        let listChanged = false;
        const nextTodos = list.todos.map((t) => {
          if (
            t.completed ||
            t.reminderAt == null ||
            !Number.isFinite(t.reminderAt) ||
            t.reminderAt >= startOfToday
          ) {
            return t;
          }
          updatedCount += 1;
          listChanged = true;
          return {
            ...t,
            reminderAt: computeRescheduledReminderAt(t.reminderAt, target, nowMs, timeZone),
            reminderSent: false,
            recurrenceAnchorAt: isRecurring(t.recurrence)
              ? (t.recurrenceAnchorAt ?? t.reminderAt)
              : undefined,
          };
        });
        return listChanged ? { ...list, todos: nextTodos } : list;
      });

      if (updatedCount > 0) {
        writeStoredValue(GUEST_STORAGE_KEY, JSON.stringify(updatedLists));
      }
      return updatedCount;
    },
    [userId],
  );

  const batchAction = useCallback(
    (payload: BatchActionPayload): AggregatedBatchResult => {
      const prevLists = parseGuestLists(readStoredValue(GUEST_STORAGE_KEY), userId);
      const { updatedLists, result, completedTodos, deletedTodoIds, movedTodoIds } =
        applyGuestBatchAction(prevLists, payload);
      if (result.updatedListIds.length > 0) {
        const now = Date.now();
        const stamped = updatedLists.map((l) => (l.created_at ? l : { ...l, created_at: now }));
        writeStoredValue(GUEST_STORAGE_KEY, JSON.stringify(stamped));
        if (completedTodos.length > 0) {
          recordCompletionsFromTodos(completedTodos, now, getLocalTimeZone());
        }
        if (deletedTodoIds.length > 0) {
          deleteCompletionsForTodos(deletedTodoIds);
        }
        if (payload.action === 'move' && movedTodoIds.length > 0) {
          relocateCompletionsToList(movedTodoIds, payload.targetListId);
        }
      }
      return result;
    },
    [userId],
  );

  const setGuestCompletionDuration = useCallback(
    (completionId: string, durationMinutes: number): boolean => {
      if (isLoggedIn || isSharedServerList) return false;
      const existing = parseGuestCompletions(readStoredValue(GUEST_COMPLETIONS_STORAGE_KEY));
      const { records, updated } = updateGuestCompletionDurationMinutes(
        existing,
        completionId,
        durationMinutes,
      );
      if (updated) {
        writeGuestCompletions(records);
      }
      return updated;
    },
    [isLoggedIn, isSharedServerList],
  );

  // Guests on someone else's shared list can edit tasks but not reminders.
  const canSetReminders = isLoggedIn || !isSharedServerList;
  const activeListOwnerId = activeListMeta?.owner_id;
  const guestContextValue = useMemo(
    () => ({
      isLoggedIn,
      canSetReminders,
      currentUserId: userId,
      listOwnerId: activeListOwnerId,
      onGuestAction: handleGuestAction,
    }),
    [isLoggedIn, canSetReminders, userId, activeListOwnerId, handleGuestAction],
  );

  return {
    hydrated,
    guestLists,
    guestCompletions,
    guestCompletionStatsByTodoId,
    importableGuestLists,
    lists,
    activeListMeta,
    effectiveActiveListId,
    isSharedServerList,
    todos,
    canSetReminders,
    activeListOwnerId,
    guestContextValue,
    handleGuestAction,
    rescheduleOverdue,
    batchAction,
    setGuestCompletionDuration,
  };
}

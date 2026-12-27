import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: vi.fn(),
}));
import {
  BATCH_TODO_MAX_IDS,
  type BatchTodoActionInput,
  type BatchTodoResponse,
  type TodoItem,
} from '../shared';
import {
  chunkBatchIds,
  createPendingBulkDeleteController,
  executeMobileBatchTodoAction,
  formatBatchResultToast,
  formatBulkDeleteCopy,
  getBulkReschedulePresets,
  summarizeBulkDeleteTargets,
} from '../mobile/src/utils/batchActions';
import { pruneSelectedIds } from '../mobile/src/hooks/useTaskSelection';

function makeTodo(overrides: Partial<TodoItem> & { id: string }): TodoItem {
  return {
    listId: 'list-1',
    text: `Task ${overrides.id}`,
    completed: false,
    createdAt: 1_700_000_000_000,
    priority: 'none',
    reminderSent: false,
    recurrence: 'none',
    ...overrides,
  };
}

describe('mobile batchActions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('chunkBatchIds', () => {
    it('deduplicates IDs while preserving order and chunks into slices of 100', () => {
      const ids = Array.from({ length: 230 }, (_, i) => `todo-${i + 1}`);
      ids.splice(10, 0, 'todo-1', 'todo-2', '');

      const chunks = chunkBatchIds(ids, BATCH_TODO_MAX_IDS);
      expect(chunks.map((c) => c.length)).toEqual([100, 100, 30]);
      expect(chunks[0][0]).toBe('todo-1');
      expect(chunks[2][29]).toBe('todo-230');
    });

    it('returns empty array for empty or invalid input', () => {
      expect(chunkBatchIds(['', ''])).toEqual([]);
      expect(chunkBatchIds([])).toEqual([]);
    });
  });

  describe('executeMobileBatchTodoAction', () => {
    it('executes sequential 100-item chunks and aggregates all response fields', async () => {
      const ids = Array.from({ length: 230 }, (_, i) => `t-${i + 1}`);
      const seenChunks: number[] = [];

      const executor = vi.fn(async (body: BatchTodoActionInput): Promise<BatchTodoResponse> => {
        seenChunks.push(body.ids.length);
        return {
          success: true,
          action: 'complete',
          updatedListIds: ['list-1'],
          completedIds: body.ids.slice(0, body.ids.length - 1),
          rescheduledIds: [body.ids[body.ids.length - 1]],
          alreadyCompletedIds: [],
          openSubtasksConflicts: [],
          skipped: [],
        };
      });

      const result = await executeMobileBatchTodoAction(
        { action: 'complete', ids, completed: true, source: 'app' },
        { executor },
      );

      expect(seenChunks).toEqual([100, 100, 30]);
      expect(executor).toHaveBeenCalledTimes(3);
      expect(result.failedError).toBeUndefined();
      expect(result.processedCount).toBe(230);
      expect(result.remainingCount).toBe(0);
      expect(result.completedIds).toHaveLength(227);
      expect(result.rescheduledIds).toHaveLength(3);
      expect(result.updatedListIds).toEqual(['list-1']);
    });

    it('stops on first failed chunk and preserves partial progress', async () => {
      const ids = Array.from({ length: 230 }, (_, i) => `t-${i + 1}`);
      let callIndex = 0;

      const executor = vi.fn(async (body: BatchTodoActionInput): Promise<BatchTodoResponse> => {
        callIndex += 1;
        if (callIndex === 2) {
          throw { response: { status: 500, data: { error: 'Server busy' } } };
        }
        return {
          success: true,
          action: 'move',
          updatedListIds: ['list-1', 'list-2'],
          movedIds: body.ids,
          skipped: [],
        };
      });

      const result = await executeMobileBatchTodoAction(
        { action: 'move', ids, targetListId: 'list-2' },
        { executor },
      );

      expect(executor).toHaveBeenCalledTimes(2);
      expect(result.failedError).toBe('Server busy');
      expect(result.processedCount).toBe(100);
      expect(result.remainingCount).toBe(130);
      expect(result.movedIds).toHaveLength(100);
      expect(result.updatedListIds).toEqual(['list-1', 'list-2']);
      expect(formatBatchResultToast(result)).toBe(
        'Moved 100 tasks; failed to process remaining 130',
      );
    });
  });

  describe('formatBatchResultToast', () => {
    it('formats complete with recurring tasks and skipped items', () => {
      const msg = formatBatchResultToast({
        action: 'complete',
        totalRequested: 5,
        processedCount: 5,
        remainingCount: 0,
        updatedListIds: ['list-1'],
        completedIds: ['1', '2'],
        rescheduledIds: ['3'],
        alreadyCompletedIds: [],
        openSubtasksConflicts: [],
        movedIds: [],
        deletedIds: [],
        requestedIds: [],
        alreadyRequestedIds: [],
        skipped: [{ id: '4', reason: 'forbidden' }],
      });
      expect(msg).toBe('Completed 2 tasks; rescheduled 1 recurring; 1 skipped');
    });

    it('formats reschedule with skipped subtasks and clear reminder', () => {
      expect(
        formatBatchResultToast({
          action: 'reschedule',
          totalRequested: 3,
          processedCount: 3,
          remainingCount: 0,
          clearedReminder: false,
          updatedListIds: ['list-1'],
          completedIds: [],
          rescheduledIds: ['1', '2'],
          alreadyCompletedIds: [],
          openSubtasksConflicts: [],
          movedIds: [],
          deletedIds: [],
          requestedIds: [],
          alreadyRequestedIds: [],
          skipped: [{ id: '3', reason: 'subtask_cannot_be_rescheduled' }],
        }),
      ).toBe('Rescheduled 2 tasks; 1 subtask skipped');

      expect(
        formatBatchResultToast({
          action: 'reschedule',
          totalRequested: 1,
          processedCount: 1,
          remainingCount: 0,
          clearedReminder: true,
          updatedListIds: ['list-1'],
          completedIds: [],
          rescheduledIds: ['1'],
          alreadyCompletedIds: [],
          openSubtasksConflicts: [],
          movedIds: [],
          deletedIds: [],
          requestedIds: [],
          alreadyRequestedIds: [],
          skipped: [],
        }),
      ).toBe('Cleared reminders on 1 task');
    });

    it('formats move with destination list full', () => {
      expect(
        formatBatchResultToast({
          action: 'move',
          totalRequested: 3,
          processedCount: 3,
          remainingCount: 0,
          updatedListIds: ['list-1', 'list-2'],
          completedIds: [],
          rescheduledIds: [],
          alreadyCompletedIds: [],
          openSubtasksConflicts: [],
          movedIds: ['1'],
          deletedIds: [],
          requestedIds: [],
          alreadyRequestedIds: [],
          skipped: [
            { id: '2', reason: 'destination_list_full' },
            { id: '3', reason: 'subtask_cannot_move_independently' },
          ],
        }),
      ).toBe('Moved 1 task; 1 subtask cannot move alone; 1 skipped (destination list full)');
    });

    it('formats delete with direct deletes and collaborator requests', () => {
      expect(
        formatBatchResultToast({
          action: 'delete',
          totalRequested: 3,
          processedCount: 3,
          remainingCount: 0,
          updatedListIds: ['list-1'],
          completedIds: [],
          rescheduledIds: [],
          alreadyCompletedIds: [],
          openSubtasksConflicts: [],
          movedIds: [],
          deletedIds: ['1', '2'],
          requestedIds: ['3'],
          alreadyRequestedIds: [],
          skipped: [],
        }),
      ).toBe('Deleted 2 tasks; sent 1 delete request');
    });
  });

  describe('getBulkReschedulePresets', () => {
    it('computes morning today (9:00 AM), tomorrow, and next Monday (+7d on Monday)', () => {
      // Monday Dec 14, 2026 at 7:30 AM local
      const mondayMorning = new Date(2026, 11, 14, 7, 30, 0, 0).getTime();
      const presets = getBulkReschedulePresets(mondayMorning);

      expect(presets.today).toBe(new Date(2026, 11, 14, 9, 0, 0, 0).getTime());
      expect(presets.tomorrow).toBe(new Date(2026, 11, 15, 9, 0, 0, 0).getTime());
      expect(presets.nextWeek).toBe(new Date(2026, 11, 21, 9, 0, 0, 0).getTime());
    });

    it('rolls today to next full hour after 9 AM and clamps to 23:59:59 late night', () => {
      // Wednesday Dec 16, 2026 at 2:15 PM local
      const afternoon = new Date(2026, 11, 16, 14, 15, 0, 0).getTime();
      const p1 = getBulkReschedulePresets(afternoon);
      expect(p1.today).toBe(new Date(2026, 11, 16, 15, 0, 0, 0).getTime());
      expect(p1.nextWeek).toBe(new Date(2026, 11, 21, 9, 0, 0, 0).getTime());

      // 23:59:30 -> 23:59:59 of same day
      const late = new Date(2026, 11, 16, 23, 59, 30, 0).getTime();
      const p2 = getBulkReschedulePresets(late);
      expect(p2.today).toBe(new Date(2026, 11, 16, 23, 59, 59, 0).getTime());
    });

    it('respects an explicit timeZone', () => {
      // 2026-12-17T07:15:00Z = 2026-12-16 23:15:00 in America/Los_Angeles (PST, UTC-8)
      const laLate = Date.UTC(2026, 11, 17, 7, 15, 0, 0);
      const presets = getBulkReschedulePresets(laLate, 'America/Los_Angeles');
      expect(presets.today).toBe(Date.UTC(2026, 11, 17, 7, 59, 59, 0));
      // Tomorrow 9:00 AM PST = 17:00 UTC on 2026-12-17
      expect(presets.tomorrow).toBe(Date.UTC(2026, 11, 17, 17, 0, 0, 0));
    });
  });

  describe('createPendingBulkDeleteController', () => {
    it('cancels cleanly on Undo without calling onCommit', async () => {
      const controller = createPendingBulkDeleteController();
      const onRestore = vi.fn();
      const onCommit = vi.fn();

      controller.schedule({
        ids: ['a', 'b'],
        durationMs: 5000,
        onRestore,
        onCommit,
      });

      expect(controller.hasPending()).toBe(true);
      expect(controller.getPendingIds()).toEqual(['a', 'b']);

      expect(controller.undo()).toBe(true);
      expect(onRestore).toHaveBeenCalledTimes(1);
      expect(controller.hasPending()).toBe(false);

      await vi.advanceTimersByTimeAsync(10_000);
      expect(onCommit).not.toHaveBeenCalled();
    });

    it('flushes once on timer expiry and never double-flushes on manual flush', async () => {
      const controller = createPendingBulkDeleteController();
      const onRestore = vi.fn();
      const onCommit = vi.fn(async () => {});

      controller.schedule({
        ids: ['a', 'b'],
        durationMs: 5000,
        onRestore,
        onCommit,
      });

      await vi.advanceTimersByTimeAsync(5000);
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenCalledWith(['a', 'b']);
      expect(controller.hasPending()).toBe(false);

      await controller.flush();
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(controller.undo()).toBe(false);
    });

    it('flushes once on early flush (background/unmount) and ignores timer afterwards', async () => {
      const controller = createPendingBulkDeleteController();
      const onCommit = vi.fn(async () => {});

      controller.schedule({
        ids: ['x'],
        durationMs: 5000,
        onRestore: vi.fn(),
        onCommit,
      });

      await Promise.all([controller.flush(), controller.flush()]);
      expect(onCommit).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(6000);
      expect(onCommit).toHaveBeenCalledTimes(1);
    });
  });

  describe('bulk delete target summary & selection pruning', () => {
    it('summarizes direct deletes, collaborator requests, and subtasks', () => {
      const tasks: TodoItem[] = [
        makeTodo({
          id: '1',
          canDeleteDirectly: true,
          subtasks: [makeTodo({ id: '1a', parentId: '1' })],
        }),
        makeTodo({
          id: '2',
          canDeleteDirectly: false,
        }),
      ];
      const summary = summarizeBulkDeleteTargets(tasks, {
        isOwner: false,
        currentUserId: 'user-2',
      });
      expect(summary).toEqual({
        directCount: 1,
        requestCount: 1,
        subtaskCount: 1,
        totalCount: 2,
      });

      const copy = formatBulkDeleteCopy(summary);
      expect(copy.confirmTitle).toBe('Delete 2 tasks?');
      expect(copy.confirmMessage).toContain('1 task will be deleted immediately');
      expect(copy.confirmMessage).toContain('1 will be sent as delete request');
      expect(copy.confirmMessage).toContain('1 subtask');
      expect(copy.confirmMessage).toContain('5 seconds');
    });

    it('uses singular grammar and button label when requestCount === 1', () => {
      const copy = formatBulkDeleteCopy({
        directCount: 0,
        requestCount: 1,
        subtaskCount: 0,
        totalCount: 1,
      });
      expect(copy.confirmMessage).toContain('This task was');
      expect(copy.confirmMessage).not.toContain('These task was');
      expect(copy.confirmButtonLabel).toBe('Send Request');

      const pluralCopy = formatBulkDeleteCopy({
        directCount: 0,
        requestCount: 2,
        subtaskCount: 0,
        totalCount: 2,
      });
      expect(pluralCopy.confirmMessage).toContain('These tasks were');
      expect(pluralCopy.confirmButtonLabel).toBe('Send Requests');
    });

    it('prunes selection against visible selectable IDs', () => {
      const raw = new Set(['a', 'b', 'temp-1']);
      const visible = new Set(['a', 'c']);
      const pruned = pruneSelectedIds(raw, visible);
      expect(Array.from(pruned)).toEqual(['a']);
    });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chunkBatchIds,
  createPendingBulkDeleteController,
  executeBatchTodoAction,
  formatBatchResultToast,
  getBulkReschedulePresets,
  type BatchApiFetcher,
} from '../web/app/features/list/batch-actions';
import { applyGuestBatchAction, type GuestList } from '../web/app/features/list/guest-lists';

function makeGuestLists(): GuestList[] {
  return [
    {
      id: 'list-a',
      name: 'Inbox',
      owner_id: 'guest',
      created_at: 1000,
      share_mode: 'private',
      todos: [
        {
          id: 't1',
          listId: 'list-a',
          text: 'Simple task',
          completed: false,
          priority: 'none',
          createdAt: 1000,
        },
        {
          id: 't2',
          listId: 'list-a',
          text: 'Recurring task',
          completed: false,
          priority: 'none',
          createdAt: 1001,
          recurrence: 'daily',
          reminderAt: 1_700_000_000_000,
          recurrenceAnchorAt: 1_700_000_000_000,
        },
        {
          id: 'p1',
          listId: 'list-a',
          text: 'Parent with subtask',
          completed: false,
          priority: 'none',
          createdAt: 1002,
        },
        {
          id: 's1',
          listId: 'list-a',
          parentId: 'p1',
          text: 'Open subtask',
          completed: false,
          priority: 'none',
          createdAt: 1003,
        },
        {
          id: 'p2',
          listId: 'list-a',
          text: 'Another parent',
          completed: false,
          priority: 'none',
          createdAt: 1004,
        },
        {
          id: 's2',
          listId: 'list-a',
          parentId: 'p2',
          text: 'Standalone subtask',
          completed: false,
          priority: 'none',
          createdAt: 1005,
        },
      ],
    },
    {
      id: 'list-b',
      name: 'Work',
      owner_id: 'guest',
      created_at: 1000,
      share_mode: 'private',
      todos: [],
    },
  ];
}

describe('web batch-actions (#397, #447)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('chunks >100 IDs into sequential 100-item slices and aggregates all response fields', async () => {
    const ids = Array.from({ length: 230 }, (_, i) => `task-${i + 1}`);
    expect(chunkBatchIds(ids).map((c) => c.length)).toEqual([100, 100, 30]);

    const calls: string[][] = [];
    const mockFetcher = vi.fn<BatchApiFetcher>(async (_endpoint, opts) => {
      const idsInBody =
        opts?.body &&
        typeof opts.body === 'object' &&
        'ids' in opts.body &&
        Array.isArray(opts.body.ids)
          ? opts.body.ids.filter((id): id is string => typeof id === 'string')
          : [];
      calls.push(idsInBody);
      const chunkIdx = calls.length;
      return new Response(
        JSON.stringify({
          success: true,
          action: 'complete',
          updatedListIds: [`list-${chunkIdx}`, 'list-shared'],
          completedIds: idsInBody.slice(0, idsInBody.length - 1),
          rescheduledIds: [idsInBody[idsInBody.length - 1]],
          alreadyCompletedIds: [],
          openSubtasksConflicts: [],
          skipped: chunkIdx === 3 ? [{ id: 'task-230', reason: 'forbidden' }] : [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const result = await executeBatchTodoAction(
      { action: 'complete', ids, completed: true, source: 'web' },
      { fetcher: mockFetcher },
    );

    expect(calls.map((c) => c.length)).toEqual([100, 100, 30]);
    expect(result.totalRequested).toBe(230);
    expect(result.processedCount).toBe(230);
    expect(result.remainingCount).toBe(0);
    expect(result.failedError).toBeUndefined();
    expect(result.completedIds).toHaveLength(227);
    expect(result.rescheduledIds).toHaveLength(3);
    expect(result.updatedListIds).toEqual(['list-1', 'list-shared', 'list-2', 'list-3']);
    expect(result.skipped).toEqual([{ id: 'task-230', reason: 'forbidden' }]);
  });

  it('stops on the first failed HTTP chunk and reports partial progress', async () => {
    const ids = Array.from({ length: 125 }, (_, i) => `task-${i + 1}`);
    let attempt = 0;
    const mockFetcher = vi.fn<BatchApiFetcher>(async (_endpoint, opts) => {
      attempt += 1;
      const idsInBody =
        opts?.body &&
        typeof opts.body === 'object' &&
        'ids' in opts.body &&
        Array.isArray(opts.body.ids)
          ? opts.body.ids.filter((id): id is string => typeof id === 'string')
          : [];
      if (attempt === 1) {
        return new Response(
          JSON.stringify({
            success: true,
            action: 'complete',
            updatedListIds: ['list-a'],
            completedIds: idsInBody,
            skipped: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'Server busy' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const result = await executeBatchTodoAction(
      { action: 'complete', ids, completed: true, source: 'web' },
      { fetcher: mockFetcher },
    );

    expect(mockFetcher).toHaveBeenCalledTimes(2);
    expect(result.processedCount).toBe(100);
    expect(result.remainingCount).toBe(25);
    expect(result.completedIds).toHaveLength(100);
    expect(result.failedError).toBe('Server busy');
    expect(formatBatchResultToast(result)).toBe(
      'Completed 100 tasks; failed to process remaining 25',
    );
  });

  it('formats concise partial-result toast summaries across mixed outcomes', () => {
    expect(
      formatBatchResultToast({
        action: 'reschedule',
        totalRequested: 3,
        processedCount: 3,
        remainingCount: 0,
        updatedListIds: ['list-a'],
        completedIds: [],
        rescheduledIds: ['t1', 't2'],
        alreadyCompletedIds: [],
        openSubtasksConflicts: [],
        movedIds: [],
        deletedIds: [],
        requestedIds: [],
        alreadyRequestedIds: [],
        skipped: [{ id: 's1', reason: 'subtask_cannot_be_rescheduled' }],
      }),
    ).toBe('⏰ Rescheduled 2 tasks; 1 subtask skipped');

    expect(
      formatBatchResultToast({
        action: 'delete',
        totalRequested: 3,
        processedCount: 3,
        remainingCount: 0,
        updatedListIds: ['list-a'],
        completedIds: [],
        rescheduledIds: [],
        alreadyCompletedIds: [],
        openSubtasksConflicts: [],
        movedIds: [],
        deletedIds: ['t1', 't2'],
        requestedIds: ['t3'],
        alreadyRequestedIds: [],
        skipped: [],
      }),
    ).toBe('🗑 Deleted 2 tasks; sent 1 delete request');

    expect(
      formatBatchResultToast({
        action: 'move',
        totalRequested: 2,
        processedCount: 2,
        remainingCount: 0,
        updatedListIds: ['list-a', 'list-b'],
        completedIds: [],
        rescheduledIds: [],
        alreadyCompletedIds: [],
        openSubtasksConflicts: [],
        movedIds: ['t1'],
        deletedIds: [],
        requestedIds: [],
        alreadyRequestedIds: [],
        skipped: [{ id: 's2', reason: 'subtask_cannot_move_independently' }],
      }),
    ).toBe('📁 Moved 1 task; 1 subtask cannot move alone');
  });

  describe('Guest Mode applyGuestBatchAction', () => {
    it('completes normal and recurring tasks, detects openSubtasksConflicts, and supports complete/promote', () => {
      const lists = makeGuestLists();

      // Step 1: complete t1, t2 (recurring), and p1 (has open subtask s1) without subtaskAction
      const first = applyGuestBatchAction(lists, {
        action: 'complete',
        ids: ['t1', 't2', 'p1'],
        completed: true,
        source: 'web',
      });

      expect(first.result.completedIds).toEqual(['t1']);
      expect(first.result.rescheduledIds).toEqual(['t2']);
      expect(first.result.openSubtasksConflicts).toEqual([
        { id: 'p1', text: 'Parent with subtask', openSubtaskCount: 1, pendingDeleteCount: 0 },
      ]);
      // p1 remains incomplete until user resolves conflict
      const p1Before = first.updatedLists[0].todos.find((t) => t.id === 'p1');
      expect(p1Before?.completed).toBe(false);

      // Step 2a: resolve p1 with subtaskAction: "complete"
      const resolvedComplete = applyGuestBatchAction(first.updatedLists, {
        action: 'complete',
        ids: ['p1'],
        completed: true,
        subtaskAction: 'complete',
        source: 'web',
      });
      expect(resolvedComplete.result.completedIds).toEqual(['p1']);
      expect(resolvedComplete.updatedLists[0].todos.find((t) => t.id === 'p1')?.completed).toBe(
        true,
      );
      expect(resolvedComplete.updatedLists[0].todos.find((t) => t.id === 's1')?.completed).toBe(
        true,
      );

      // Step 2b: resolve p2 (with s2) with subtaskAction: "promote"
      const resolvedPromote = applyGuestBatchAction(first.updatedLists, {
        action: 'complete',
        ids: ['p2'],
        completed: true,
        subtaskAction: 'promote',
        source: 'web',
      });
      expect(resolvedPromote.result.completedIds).toEqual(['p2']);
      const promotedSub = resolvedPromote.updatedLists[0].todos.find((t) => t.id === 's2');
      expect(promotedSub?.completed).toBe(false);
      expect(promotedSub?.parentId).toBeUndefined();
    });

    it('reschedules parents while preserving recurrenceAnchorAt and skipping subtasks', () => {
      const lists = makeGuestLists();
      const targetReminder = 1_700_500_000_000;

      const { updatedLists, result } = applyGuestBatchAction(lists, {
        action: 'reschedule',
        ids: ['t1', 't2', 's1'],
        reminderAt: targetReminder,
        updateRecurrenceAnchor: false,
      });

      expect(result.rescheduledIds).toEqual(['t1', 't2']);
      expect(result.skipped).toEqual([{ id: 's1', reason: 'subtask_cannot_be_rescheduled' }]);
      const t2 = updatedLists[0].todos.find((t) => t.id === 't2');
      expect(t2?.reminderAt).toBe(targetReminder);
      // Anchor preserved from original recurrenceAnchorAt!
      expect(t2?.recurrenceAnchorAt).toBe(1_700_000_000_000);
    });

    it('moves parents with their subtasks (deduped) and skips standalone subtasks', () => {
      const lists = makeGuestLists();

      const { updatedLists, result } = applyGuestBatchAction(lists, {
        action: 'move',
        ids: ['p1', 's1', 's2'],
        targetListId: 'list-b',
      });

      expect(result.movedIds).toEqual(['p1']);
      expect(result.skipped).toEqual([{ id: 's2', reason: 'subtask_cannot_move_independently' }]);
      expect(updatedLists[0].todos.map((t) => t.id)).toEqual(['t1', 't2', 'p2', 's2']);
      expect(updatedLists[1].todos.map((t) => t.id)).toEqual(['p1', 's1']);
      expect(updatedLists[1].todos.every((t) => t.listId === 'list-b')).toBe(true);
    });

    it('completes parent and open subtask together in parent-first order with zero openSubtasksConflicts, and uncompletes in subtask-first order', () => {
      const lists = makeGuestLists();

      const completeRes = applyGuestBatchAction(lists, {
        action: 'complete',
        ids: ['p1', 's1'],
        completed: true,
        source: 'web',
      });
      expect(completeRes.result.openSubtasksConflicts).toEqual([]);
      expect(completeRes.result.completedIds).toEqual(['s1', 'p1']);
      expect(completeRes.updatedLists[0].todos.find((t) => t.id === 'p1')?.completed).toBe(true);
      expect(completeRes.updatedLists[0].todos.find((t) => t.id === 's1')?.completed).toBe(true);

      const uncompleteRes = applyGuestBatchAction(completeRes.updatedLists, {
        action: 'complete',
        ids: ['s1', 'p1'],
        completed: false,
        source: 'web',
      });
      expect(uncompleteRes.result.skipped).toEqual([]);
      expect(uncompleteRes.result.completedIds).toEqual(['p1', 's1']);
      expect(uncompleteRes.updatedLists[0].todos.find((t) => t.id === 'p1')?.completed).toBe(false);
      expect(uncompleteRes.updatedLists[0].todos.find((t) => t.id === 's1')?.completed).toBe(false);
    });

    it('deletes tasks and cascades to subtasks', () => {
      const lists = makeGuestLists();

      const { updatedLists, result } = applyGuestBatchAction(lists, {
        action: 'delete',
        ids: ['p1', 't1'],
      });

      expect(result.deletedIds).toEqual(['p1', 't1']);
      expect(updatedLists[0].todos.map((t) => t.id)).toEqual(['t2', 'p2', 's2']);
    });
  });

  describe('createPendingBulkDeleteController', () => {
    it('cancels cleanly on Undo with zero API calls and restores hidden state', () => {
      const controller = createPendingBulkDeleteController();
      const onRestore = vi.fn();
      const onCommit = vi.fn();

      controller.schedule({
        ids: ['t1', 't2'],
        durationMs: 5000,
        onRestore,
        onCommit,
      });

      expect(controller.hasPending()).toBe(true);
      expect(controller.undo()).toBe(true);
      expect(onRestore).toHaveBeenCalledTimes(1);
      expect(controller.hasPending()).toBe(false);

      vi.advanceTimersByTime(6000);
      expect(onCommit).not.toHaveBeenCalled();
    });

    it('flushes once on timer expiry and never double-flushes', async () => {
      const controller = createPendingBulkDeleteController();
      const onRestore = vi.fn();
      const onCommit = vi.fn();

      controller.schedule({
        ids: ['t1', 't2'],
        durationMs: 5000,
        onRestore,
        onCommit,
      });

      await vi.advanceTimersByTimeAsync(5000);
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenCalledWith(['t1', 't2'], { keepalive: false });

      await controller.flush({ keepalive: true });
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(controller.undo()).toBe(false);
    });

    it('flushes immediately with keepalive: true on unload and ignores subsequent timer/flush', async () => {
      const controller = createPendingBulkDeleteController();
      const onRestore = vi.fn();
      const onCommit = vi.fn();

      controller.schedule({
        ids: ['t1'],
        durationMs: 5000,
        onRestore,
        onCommit,
      });

      await controller.flush({ keepalive: true });
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenCalledWith(['t1'], { keepalive: true });

      await vi.advanceTimersByTimeAsync(6000);
      expect(onCommit).toHaveBeenCalledTimes(1);
    });
  });

  describe('getBulkReschedulePresets', () => {
    it('computes Today (9 AM before 9 AM, next hour after 9 AM), Tomorrow (9 AM), and Next week on a weekday', () => {
      // Wednesday, 2026-04-15 07:30:00 local
      const morning = new Date(2026, 3, 15, 7, 30, 0, 0).getTime();
      const morningPresets = getBulkReschedulePresets(morning);
      expect(morningPresets.today).toBe(new Date(2026, 3, 15, 9, 0, 0, 0).getTime());
      expect(morningPresets.tomorrow).toBe(new Date(2026, 3, 16, 9, 0, 0, 0).getTime());
      // Next Monday is 2026-04-20
      expect(morningPresets.nextWeek).toBe(new Date(2026, 3, 20, 9, 0, 0, 0).getTime());

      // Wednesday, 2026-04-15 14:20:00 local
      const afternoon = new Date(2026, 3, 15, 14, 20, 0, 0).getTime();
      const afternoonPresets = getBulkReschedulePresets(afternoon);
      expect(afternoonPresets.today).toBe(new Date(2026, 3, 15, 15, 0, 0, 0).getTime());
      expect(afternoonPresets.tomorrow).toBe(new Date(2026, 3, 16, 9, 0, 0, 0).getTime());
      expect(afternoonPresets.nextWeek).toBe(new Date(2026, 3, 20, 9, 0, 0, 0).getTime());
    });

    it('resolves Next week to next Monday (+7 days) at 9:00 AM local when called on a Monday', () => {
      // Monday, 2026-04-13 10:00:00 local
      const monday = new Date(2026, 3, 13, 10, 0, 0, 0).getTime();
      const presets = getBulkReschedulePresets(monday);
      expect(presets.nextWeek).toBe(new Date(2026, 3, 20, 9, 0, 0, 0).getTime());
    });

    it('clamps Today to 23:59:59.000 of the current local day when called at 23:15:00 or 23:59:30 and respects explicit timeZone', () => {
      const lateNight = new Date(2026, 3, 15, 23, 59, 30, 0).getTime();
      const presets = getBulkReschedulePresets(lateNight);
      const todayDate = new Date(presets.today);
      expect(todayDate.getFullYear()).toBe(2026);
      expect(todayDate.getMonth()).toBe(3);
      expect(todayDate.getDate()).toBe(15);
      expect(presets.today).toBe(new Date(2026, 3, 15, 23, 59, 59, 0).getTime());

      // 2026-04-16T06:15:00Z = 2026-04-15 23:15:00 in America/Los_Angeles (PDT, UTC-7)
      const laLate = Date.UTC(2026, 3, 16, 6, 15, 0, 0);
      const laPresets = getBulkReschedulePresets(laLate, 'America/Los_Angeles');
      expect(laPresets.today).toBe(Date.UTC(2026, 3, 16, 6, 59, 59, 0));
      // Tomorrow 9:00 AM PDT = 16:00 UTC on 2026-04-16
      expect(laPresets.tomorrow).toBe(Date.UTC(2026, 3, 16, 16, 0, 0, 0));
    });
  });
});

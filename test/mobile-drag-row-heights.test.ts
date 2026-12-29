import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  DEFAULT_TASK_ROW_HEIGHT,
  SUBTASK_COMPLETED_HEADER_HEIGHT,
  buildExpandedSubtaskSpanMap,
  resolveListReorderDragWithHeights,
  resolvePriorityModeDragWithHeights,
  type SubtaskRowShape,
} from '../mobile/src/utils/dragRowHeights';
import { API_ENDPOINTS, type SmartViewTask, type TodoItem } from '../shared';

vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: vi.fn(async () => ({ data: { todo: { id: 'sub-new' } } })),
}));

import { callMobileApi } from '../mobile/src/api/callMobileApi';
import {
  canAddSmartTaskSubtask,
  canStartSmartTaskTimer,
  createSmartTaskSubtask,
  parseSmartTaskPriority,
  parseSmartTaskRecurrence,
} from '../mobile/src/utils/smartTaskEditorActions';

function makeTask(overrides: Partial<TodoItem> & Pick<TodoItem, 'id'>): TodoItem {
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

function makeSmartTask(overrides: Partial<SmartViewTask> = {}): SmartViewTask {
  return {
    id: 'st-1',
    listId: 'list-1',
    listName: 'Work',
    text: 'Draft spec',
    completed: false,
    priority: 'medium',
    recurrence: 'daily',
    reminderAt: null,
    durationMinutes: null,
    startedAt: null,
    parentId: null,
    canEdit: true,
    isOwner: true,
    ...overrides,
  };
}

describe('height-based drag targeting', () => {
  it('crosses tall badged rows and short plain rows based on measured heights', () => {
    const siblings = [makeTask({ id: 'a' }), makeTask({ id: 'b' }), makeTask({ id: 'c' })];
    // Row b has badges and is 84pt tall; row c is plain 48pt.
    const heights = { a: 48, b: 84, c: 48 };

    // 38pt down is less than half of b (42pt) -> stays at index 0.
    expect(
      resolveListReorderDragWithHeights(siblings, 'a', 38, {
        sortMode: 'manual',
        rowHeights: heights,
      }),
    ).toEqual({ kind: 'none' });
    // 46pt down passes midpoint of b (42pt) -> moves to index 1.
    expect(
      resolveListReorderDragWithHeights(siblings, 'a', 46, {
        sortMode: 'manual',
        rowHeights: heights,
      }),
    ).toEqual({
      kind: 'reorder',
      targetIndex: 1,
      orderedIds: ['b', 'a', 'c'],
      positionInGroup: 2,
      groupSize: 3,
    });
    // 100pt down is past b (84pt) but before midpoint of c (84 + 24 = 108pt) -> stays at index 1.
    expect(
      resolveListReorderDragWithHeights(siblings, 'a', 100, {
        sortMode: 'manual',
        rowHeights: heights,
      }),
    ).toEqual({
      kind: 'reorder',
      targetIndex: 1,
      orderedIds: ['b', 'a', 'c'],
      positionInGroup: 2,
      groupSize: 3,
    });
    // 112pt down crosses c -> moves to index 2.
    expect(
      resolveListReorderDragWithHeights(siblings, 'a', 112, {
        sortMode: 'manual',
        rowHeights: heights,
      }),
    ).toEqual({
      kind: 'reorder',
      targetIndex: 2,
      orderedIds: ['b', 'c', 'a'],
      positionInGroup: 3,
      groupSize: 3,
    });
  });

  it('accounts for expanded inline subtasks sitting between parent tasks', () => {
    const parents = [makeTask({ id: 'p1' }), makeTask({ id: 'p2' })];
    const heights = { p1: DEFAULT_TASK_ROW_HEIGHT, p2: 48, s1: 42, s2: 42 };
    const visualRows: SubtaskRowShape[] = [
      { kind: 'task', task: { id: 'p1' } },
      { kind: 'task', task: { id: 'p2' } },
      { kind: 'subtask', task: { id: 's1' } },
      { kind: 'subtask', task: { id: 's2' } },
      { kind: 'subtask-completed-header' },
    ];
    const extra = buildExpandedSubtaskSpanMap(visualRows, heights);
    expect(extra).toEqual({ p2: 84 + SUBTASK_COMPLETED_HEADER_HEIGHT });

    // p2 + its 2 subtasks + completed header span 48 + 84 + 34 = 166pt (midpoint 83pt).
    const dragOpts = {
      sortMode: 'manual' as const,
      rowHeights: heights,
      fallbackStepPx: 48,
      extraSpanById: extra,
    };
    expect(resolveListReorderDragWithHeights(parents, 'p1', 70, dragOpts)).toEqual({
      kind: 'none',
    });
    expect(resolveListReorderDragWithHeights(parents, 'p1', 85, dragOpts)).toEqual({
      kind: 'reorder',
      targetIndex: 1,
      orderedIds: ['p2', 'p1'],
      positionInGroup: 2,
      groupSize: 2,
    });
  });

  it('reorders within a priority tier using measured heights and promotes/demotes past boundaries', () => {
    const tasks = [
      makeTask({ id: 'h1', priority: 'high' }),
      makeTask({ id: 'h2', priority: 'high' }),
      makeTask({ id: 'l1', priority: 'low' }),
    ];
    const heights = { h1: 48, h2: 80, l1: 48 };

    // Inside high tier: 42pt crosses h2 (midpoint 40pt).
    expect(resolvePriorityModeDragWithHeights(tasks, 'h1', 42, { rowHeights: heights })).toEqual({
      kind: 'reorder',
      targetIndex: 1,
      orderedGroupIds: ['h2', 'h1'],
      positionInGroup: 2,
      groupSize: 2,
    });
    // Past h2 (80pt) by 44pt -> demotes to medium.
    expect(resolvePriorityModeDragWithHeights(tasks, 'h1', 124, { rowHeights: heights })).toEqual({
      kind: 'priority',
      nextPriority: 'medium',
    });
    // Single-item tier l1 dragged up 44pt -> promotes to medium.
    expect(resolvePriorityModeDragWithHeights(tasks, 'l1', -44, { rowHeights: heights })).toEqual({
      kind: 'priority',
      nextPriority: 'medium',
    });
  });
});

describe('smart-view editor Start timer and Add subtask helpers', () => {
  it('enforces the same eligibility rules as TasksScreen', () => {
    expect(canStartSmartTaskTimer(makeSmartTask())).toBe(true);
    expect(canStartSmartTaskTimer(makeSmartTask({ completed: true }))).toBe(false);
    expect(canStartSmartTaskTimer(makeSmartTask({ startedAt: 123 }))).toBe(false);
    expect(canStartSmartTaskTimer(makeSmartTask({ canEdit: false }))).toBe(false);
    expect(canStartSmartTaskTimer(makeSmartTask({ id: 'temp_123' }))).toBe(false);
    expect(canStartSmartTaskTimer(makeSmartTask({ parentId: 'parent-1' }))).toBe(true);

    expect(canAddSmartTaskSubtask(makeSmartTask())).toBe(true);
    expect(canAddSmartTaskSubtask(makeSmartTask({ parentId: 'parent-1' }))).toBe(false);
    expect(canAddSmartTaskSubtask(makeSmartTask({ completed: true }))).toBe(false);
    expect(canAddSmartTaskSubtask(makeSmartTask({ canEdit: false }))).toBe(false);
    expect(canAddSmartTaskSubtask(makeSmartTask({ id: 'temp_123' }))).toBe(false);
  });

  it('safely parses priority and recurrence values', () => {
    expect(parseSmartTaskPriority('high')).toBe('high');
    expect(parseSmartTaskPriority('invalid')).toBe('none');
    expect(parseSmartTaskRecurrence('weekly')).toBe('weekly');
    expect(parseSmartTaskRecurrence('every:3:days')).toBe('every:3:days');
    expect(parseSmartTaskRecurrence('bogus')).toBe('none');
  });

  it('creates a subtask under the parent task and invalidates related caches', async () => {
    const qc = new QueryClient();
    const invalidateQueries = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue(undefined);
    const parent = makeSmartTask({ id: 'p-9', listId: 'l-4' });

    await createSmartTaskSubtask(qc, parent, {
      text: 'Write tests',
      priority: 'low',
      durationMinutes: 20,
    });

    expect(callMobileApi).toHaveBeenCalledWith(API_ENDPOINTS.todos.create(), {
      listId: 'l-4',
      parentId: 'p-9',
      text: 'Write tests',
      priority: 'low',
      durationMinutes: 20,
      recurrence: 'none',
    });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'l-4'] });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['todos', 'all'] });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['lists'] });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['smart-views'] });
  });
});

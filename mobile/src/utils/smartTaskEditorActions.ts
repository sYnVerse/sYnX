import type { QueryClient } from '@tanstack/react-query';
import { callMobileApi } from '../api/callMobileApi';
import {
  API_ENDPOINTS,
  normalizeRecurrence,
  type PriorityLevel,
  type RecurrencePattern,
  type SmartViewTask,
} from '../shared';
import { isTempTodoId } from './optimisticIds';

const PRIORITY_MAP: Record<string, PriorityLevel> = {
  none: 'none',
  low: 'low',
  medium: 'medium',
  high: 'high',
};

export function parseSmartTaskPriority(value: unknown): PriorityLevel {
  return typeof value === 'string' ? (PRIORITY_MAP[value] ?? 'none') : 'none';
}

export function parseSmartTaskRecurrence(value: unknown): RecurrencePattern {
  return normalizeRecurrence(value) ?? 'none';
}

export function canStartSmartTaskTimer(task: SmartViewTask | null | undefined): boolean {
  return Boolean(
    task &&
    task.canEdit !== false &&
    !task.completed &&
    task.startedAt == null &&
    !isTempTodoId(task.id),
  );
}

export function canAddSmartTaskSubtask(task: SmartViewTask | null | undefined): boolean {
  return Boolean(
    task && task.canEdit !== false && !task.parentId && !task.completed && !isTempTodoId(task.id),
  );
}

export async function createSmartTaskSubtask(
  queryClient: QueryClient,
  parent: SmartViewTask,
  draft: { text: string; priority: PriorityLevel; durationMinutes?: number | null },
): Promise<void> {
  await callMobileApi(API_ENDPOINTS.todos.create(), {
    listId: parent.listId,
    parentId: parent.id,
    text: draft.text,
    priority: draft.priority,
    durationMinutes: draft.durationMinutes ?? null,
    recurrence: 'none',
  });
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['todos', parent.listId] }),
    queryClient.invalidateQueries({ queryKey: ['todos', 'all'] }),
    queryClient.invalidateQueries({ queryKey: ['lists'] }),
    queryClient.invalidateQueries({ queryKey: ['smart-views'] }),
  ]);
}

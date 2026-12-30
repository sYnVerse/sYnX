import type { SubtaskCompletionAction, TodoItem } from './index';
import type { PendingNotificationOp } from './reminder-notifications';
import type { WidgetPendingOp } from './widget-snapshot';

export const SYNX_OFFLINE_OUTBOX_KEY = 'SYNX_OFFLINE_OUTBOX';
export const SYNX_PENDING_NOTIFICATION_OPS_KEY = 'SYNX_PENDING_NOTIFICATION_OPS';

export type OutboxCompletePayload = {
  completed: boolean;
  subtaskAction?: SubtaskCompletionAction;
  source?: 'widget' | 'notification' | 'app';
};

export type OutboxSnoozePayload = {
  reminderAt: number;
  title?: string;
  body?: string;
};

export type OutboxOp =
  | {
      opId: string;
      listId?: string;
      todoId: string;
      baseFields?: Record<string, unknown>;
      expectedReminderAt?: number | null;
      accountUserId?: string;
      kind: 'complete';
      at: number;
      payload: OutboxCompletePayload;
    }
  | {
      opId: string;
      listId?: string;
      todoId: string;
      baseFields?: Record<string, unknown>;
      expectedReminderAt?: number | null;
      accountUserId?: string;
      kind: 'snooze';
      at: number;
      payload: OutboxSnoozePayload;
    };

export type OutboxReplayStatus = 'applied' | 'conflict' | 'rejected' | 'open_subtasks' | 'retry';

export type OutboxReplayOutcome =
  | { op: OutboxOp; status: 'applied'; todo?: TodoItem }
  | { op: OutboxOp; status: 'conflict'; todo?: TodoItem }
  | { op: OutboxOp; status: 'rejected' }
  | { op: OutboxOp; status: 'open_subtasks'; todo?: TodoItem; openSubtaskCount?: number }
  | { op: OutboxOp; status: 'retry' };

const TERMINAL_4XX_STATUSES = new Set([400, 403, 404, 409, 410, 422]);

/**
 * Classifies an HTTP failure when replaying an offline outbox op.
 */
export function classifyOutboxReplayError(
  status: number | undefined,
  code?: string,
): Exclude<OutboxReplayStatus, 'applied'> {
  if (status === 409 && code === 'open_subtasks') return 'open_subtasks';
  if (status === 409 && code === 'version_conflict') return 'conflict';
  if (status !== undefined && TERMINAL_4XX_STATUSES.has(status)) return 'rejected';
  return 'retry';
}

function outboxScopeKey(op: Pick<OutboxOp, 'accountUserId' | 'todoId'>): string {
  return `${op.accountUserId ?? ''}::${op.todoId}`;
}

function outboxScopeKindKey(op: Pick<OutboxOp, 'accountUserId' | 'todoId' | 'kind'>): string {
  return `${outboxScopeKey(op)}::${op.kind}`;
}

export interface ReconciledOutboxGroup {
  op: OutboxOp;
  sourceOps: OutboxOp[];
}

function coalesceSameKindOp(prevOp: OutboxOp, nextOp: OutboxOp): OutboxOp {
  if (prevOp.kind !== 'snooze' || nextOp.kind !== 'snooze') return nextOp;
  const coalesced: Extract<OutboxOp, { kind: 'snooze' }> = { ...nextOp };
  if (prevOp.expectedReminderAt !== undefined) {
    coalesced.expectedReminderAt = prevOp.expectedReminderAt;
  } else {
    delete coalesced.expectedReminderAt;
  }
  return coalesced;
}

/**
 * Groups consecutive same-kind queued outbox ops per `(accountUserId, todoId)` while
 * preserving causal ordering when op types differ.
 */
export function reconcileOutboxOpGroups(ops: readonly OutboxOp[]): ReconciledOutboxGroup[] {
  const ordered = ops
    .map((op, idx) => ({ op, idx }))
    .sort((a, b) => a.op.at - b.op.at || a.idx - b.idx);
  const groups: { op: OutboxOp; idx: number; sourceOps: OutboxOp[] }[] = [];
  const lastGroupIdxByScope = new Map<string, number>();

  for (const entry of ordered) {
    const key = outboxScopeKey(entry.op);
    const prevIdx = lastGroupIdxByScope.get(key);
    const prev = prevIdx !== undefined ? groups[prevIdx] : undefined;

    if (prev && prev.op.kind === entry.op.kind) {
      prev.op = coalesceSameKindOp(prev.op, entry.op);
      prev.idx = entry.idx;
      prev.sourceOps.push(entry.op);
      continue;
    }
    groups.push({ op: entry.op, idx: entry.idx, sourceOps: [entry.op] });
    lastGroupIdxByScope.set(key, groups.length - 1);
  }

  return groups
    .sort((a, b) => a.op.at - b.op.at || a.idx - b.idx)
    .map(({ op, sourceOps }) => ({ op, sourceOps }));
}

/**
 * Collapses consecutive same-kind queued ops per `(accountUserId, todoId)`.
 */
export function reconcileOutboxOps(ops: readonly OutboxOp[]): OutboxOp[] {
  return reconcileOutboxOpGroups(ops).map((group) => group.op);
}

/**
 * Removes ops that were handled during a replay pass without dropping newer taps.
 */
export function removeHandledOutboxOps(
  current: readonly OutboxOp[],
  handled: readonly OutboxOp[],
): OutboxOp[] {
  if (handled.length === 0) return [...current];
  const handledOpIds = new Set<string>();
  const maxHandledAtByScopeKind = new Map<string, number>();
  for (const op of handled) {
    if (op.opId) handledOpIds.add(op.opId);
    const key = outboxScopeKindKey(op);
    const prev = maxHandledAtByScopeKind.get(key);
    if (prev === undefined || op.at > prev) maxHandledAtByScopeKind.set(key, op.at);
  }
  return current.filter((op) => {
    if (op.opId && handledOpIds.has(op.opId)) return false;
    const maxAt = maxHandledAtByScopeKind.get(outboxScopeKindKey(op));
    return maxAt === undefined || op.at >= maxAt;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function parseExpectedReminderAt(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function parseCommonOutboxFields(item: Record<string, unknown>) {
  const todoId = nonEmptyString(item.todoId);
  const at = typeof item.at === 'number' && Number.isFinite(item.at) ? item.at : null;
  if (!todoId || at === null) return null;
  const listId = nonEmptyString(item.listId);
  const accountUserId = nonEmptyString(item.accountUserId);
  const baseFields = asRecord(item.baseFields) ?? undefined;
  const expectedReminderAt = parseExpectedReminderAt(item.expectedReminderAt);
  return {
    todoId,
    at,
    ...(listId ? { listId } : {}),
    ...(accountUserId ? { accountUserId } : {}),
    ...(baseFields ? { baseFields } : {}),
    ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
  };
}

function parseOutboxOpEntry(entry: unknown): OutboxOp | null {
  const item = asRecord(entry);
  const payload = asRecord(item?.payload);
  if (!item || !payload) return null;
  const common = parseCommonOutboxFields(item);
  if (!common) return null;

  if (item.kind === 'complete' && typeof payload.completed === 'boolean') {
    const source =
      payload.source === 'widget' || payload.source === 'notification' || payload.source === 'app'
        ? payload.source
        : undefined;
    const subtaskAction =
      payload.subtaskAction === 'complete' || payload.subtaskAction === 'promote'
        ? payload.subtaskAction
        : undefined;
    return {
      ...common,
      opId: nonEmptyString(item.opId) ?? `outbox:complete:${common.todoId}:${common.at}`,
      kind: 'complete',
      payload: {
        completed: payload.completed,
        ...(subtaskAction ? { subtaskAction } : {}),
        ...(source ? { source } : {}),
      },
    };
  }

  if (
    item.kind === 'snooze' &&
    typeof payload.reminderAt === 'number' &&
    Number.isFinite(payload.reminderAt)
  ) {
    const title = nonEmptyString(payload.title);
    const body = nonEmptyString(payload.body);
    return {
      ...common,
      opId: nonEmptyString(item.opId) ?? `outbox:snooze:${common.todoId}:${common.at}`,
      kind: 'snooze',
      payload: {
        reminderAt: payload.reminderAt,
        ...(title ? { title } : {}),
        ...(body ? { body } : {}),
      },
    };
  }
  return null;
}

/**
 * Safely parses a persisted JSON array of `OutboxOp` records.
 */
export function extractOutboxOps(raw: unknown): OutboxOp[] {
  if (!Array.isArray(raw)) return [];
  const ops: OutboxOp[] = [];
  for (const entry of raw) {
    const parsed = parseOutboxOpEntry(entry);
    if (parsed) ops.push(parsed);
  }
  return ops;
}

/**
 * Adapts an Android Glance widget pending check-off op into a canonical `OutboxOp`.
 */
export function fromWidgetPendingOp(op: WidgetPendingOp, accountUserId?: string): OutboxOp {
  return {
    opId: op.opId ?? `widget:${op.listId}:${op.todoId}:${op.at}`,
    listId: op.listId,
    todoId: op.todoId,
    ...(accountUserId ? { accountUserId } : {}),
    ...(op.expectedReminderAt !== undefined ? { expectedReminderAt: op.expectedReminderAt } : {}),
    kind: 'complete',
    at: op.at,
    payload: { completed: op.completed, source: 'widget' },
  };
}

/**
 * Adapts a legacy or notification `PendingNotificationOp` into a canonical `OutboxOp`.
 */
export function fromPendingNotificationOp(op: PendingNotificationOp): OutboxOp {
  const common = {
    ...(op.listId ? { listId: op.listId } : {}),
    todoId: op.todoId,
    ...(op.accountUserId ? { accountUserId: op.accountUserId } : {}),
    ...(op.expectedReminderAt !== undefined ? { expectedReminderAt: op.expectedReminderAt } : {}),
    at: op.at,
  };
  if (op.kind === 'complete') {
    return {
      ...common,
      opId: op.opId ?? `notif:complete:${op.todoId}:${op.at}`,
      kind: 'complete',
      payload: {
        completed: true,
        ...(op.subtaskAction ? { subtaskAction: op.subtaskAction } : {}),
        source: 'notification',
      },
    };
  }
  return {
    ...common,
    opId: op.opId ?? `notif:snooze:${op.todoId}:${op.at}`,
    kind: 'snooze',
    payload: {
      reminderAt: op.reminderAt,
      ...(op.title ? { title: op.title } : {}),
      ...(op.body ? { body: op.body } : {}),
    },
  };
}

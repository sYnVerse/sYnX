import type { SubtaskCompletionAction, TodoItem } from "./index";
import type { PendingNotificationOp } from "./reminder-notifications";
import type { WidgetPendingOp } from "./widget-snapshot";

export const SYNX_OFFLINE_OUTBOX_KEY = "SYNX_OFFLINE_OUTBOX";
export const SYNX_PENDING_NOTIFICATION_OPS_KEY = "SYNX_PENDING_NOTIFICATION_OPS";

export type OutboxCompletePayload = {
  completed: boolean;
  subtaskAction?: SubtaskCompletionAction;
  source?: "widget" | "notification" | "app";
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
      kind: "complete";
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
      kind: "snooze";
      at: number;
      payload: OutboxSnoozePayload;
    };

export type OutboxReplayStatus =
  | "applied"
  | "conflict"
  | "rejected"
  | "open_subtasks"
  | "retry";

export type OutboxReplayOutcome =
  | { op: OutboxOp; status: "applied"; todo?: TodoItem }
  | { op: OutboxOp; status: "conflict"; todo?: TodoItem }
  | { op: OutboxOp; status: "rejected" }
  | { op: OutboxOp; status: "open_subtasks"; todo?: TodoItem; openSubtaskCount?: number }
  | { op: OutboxOp; status: "retry" };

/**
 * Classifies an HTTP failure when replaying an offline outbox op.
 * - `409 open_subtasks` -> `"open_subtasks"` (prompt user in-app)
 * - `409 version_conflict` -> `"conflict"` (terminal; refresh client state)
 * - Other terminal 4xx (`400`/`403`/`404`/`409`/`410`/`422`) -> `"rejected"`
 * - Missing status, `401`, `408`, `429`, `5xx` -> `"retry"`
 */
export function classifyOutboxReplayError(
  status: number | undefined,
  code?: string
): Exclude<OutboxReplayStatus, "applied"> {
  if (status === 409 && code === "open_subtasks") return "open_subtasks";
  if (status === 409 && code === "version_conflict") return "conflict";
  if (
    status === 400 ||
    status === 403 ||
    status === 404 ||
    status === 409 ||
    status === 410 ||
    status === 422
  ) {
    return "rejected";
  }
  return "retry";
}

function outboxScopeKey(op: Pick<OutboxOp, "accountUserId" | "todoId">): string {
  return `${op.accountUserId ?? ""}::${op.todoId}`;
}

function outboxScopeKindKey(
  op: Pick<OutboxOp, "accountUserId" | "todoId" | "kind">
): string {
  return `${outboxScopeKey(op)}::${op.kind}`;
}

export interface ReconciledOutboxGroup {
  op: OutboxOp;
  sourceOps: OutboxOp[];
}

/**
 * Groups consecutive same-kind queued outbox ops per `(accountUserId, todoId)` while
 * preserving causal ordering when op types differ (e.g., `complete` followed by `snooze`).
 */
export function reconcileOutboxOpGroups(
  ops: readonly OutboxOp[]
): ReconciledOutboxGroup[] {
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
      let nextOp = entry.op;
      if (prev.op.kind === "snooze" && entry.op.kind === "snooze") {
        const coalesced: Extract<OutboxOp, { kind: "snooze" }> = { ...entry.op };
        if (prev.op.expectedReminderAt !== undefined) {
          coalesced.expectedReminderAt = prev.op.expectedReminderAt;
        } else {
          delete coalesced.expectedReminderAt;
        }
        nextOp = coalesced;
      }
      prev.op = nextOp;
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
 * Collapses consecutive same-kind queued ops per `(accountUserId, todoId)` while
 * preserving causal ordering when op kinds differ (`complete` followed by `snooze`).
 * Consecutive `"snooze"` ops keep the earlier snooze's `expectedReminderAt` while
 * adopting the newer snooze's target `payload.reminderAt`.
 */
export function reconcileOutboxOps(ops: readonly OutboxOp[]): OutboxOp[] {
  return reconcileOutboxOpGroups(ops).map((group) => group.op);
}

/**
 * Removes ops that were handled during a replay pass without dropping newer taps
 * queued while the drain was in flight (including distinct ops queued in the same
 * millisecond or different-kind ops still awaiting replay).
 */
export function removeHandledOutboxOps(
  current: readonly OutboxOp[],
  handled: readonly OutboxOp[]
): OutboxOp[] {
  if (handled.length === 0) return [...current];
  const handledOpIds = new Set<string>();
  const maxHandledAtByScopeKind = new Map<string, number>();
  for (const op of handled) {
    if (op.opId) handledOpIds.add(op.opId);
    const key = outboxScopeKindKey(op);
    const prev = maxHandledAtByScopeKind.get(key);
    if (prev === undefined || op.at > prev) {
      maxHandledAtByScopeKind.set(key, op.at);
    }
  }
  return current.filter((op) => {
    if (op.opId && handledOpIds.has(op.opId)) return false;
    const maxAt = maxHandledAtByScopeKind.get(outboxScopeKindKey(op));
    if (maxAt !== undefined && op.at < maxAt) return false;
    return true;
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Safely parses a persisted JSON array of `OutboxOp` records.
 */
export function extractOutboxOps(raw: unknown): OutboxOp[] {
  if (!Array.isArray(raw)) return [];
  const ops: OutboxOp[] = [];
  for (const entry of raw) {
    const item = asRecord(entry);
    if (!item) continue;
    const todoId = nonEmptyString(item.todoId);
    const at = typeof item.at === "number" && Number.isFinite(item.at) ? item.at : null;
    if (!todoId || at === null) continue;
    const listId = nonEmptyString(item.listId);
    const accountUserId = nonEmptyString(item.accountUserId);
    const baseFields = asRecord(item.baseFields) ?? undefined;
    const expectedReminderAt =
      (typeof item.expectedReminderAt === "number" && Number.isFinite(item.expectedReminderAt)) ||
      item.expectedReminderAt === null
        ? item.expectedReminderAt
        : undefined;
    const payload = asRecord(item.payload);
    if (!payload) continue;

    if (item.kind === "complete" && typeof payload.completed === "boolean") {
      const opId = nonEmptyString(item.opId) ?? `outbox:complete:${todoId}:${at}`;
      const source =
        payload.source === "widget" || payload.source === "notification" || payload.source === "app"
          ? payload.source
          : undefined;
      const subtaskAction =
        payload.subtaskAction === "complete" || payload.subtaskAction === "promote"
          ? payload.subtaskAction
          : undefined;
      ops.push({
        opId,
        todoId,
        ...(listId ? { listId } : {}),
        ...(accountUserId ? { accountUserId } : {}),
        ...(baseFields ? { baseFields } : {}),
        ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
        kind: "complete",
        at,
        payload: {
          completed: payload.completed,
          ...(subtaskAction ? { subtaskAction } : {}),
          ...(source ? { source } : {}),
        },
      });
    } else if (
      item.kind === "snooze" &&
      typeof payload.reminderAt === "number" &&
      Number.isFinite(payload.reminderAt)
    ) {
      const opId = nonEmptyString(item.opId) ?? `outbox:snooze:${todoId}:${at}`;
      const title = nonEmptyString(payload.title);
      const body = nonEmptyString(payload.body);
      ops.push({
        opId,
        todoId,
        ...(listId ? { listId } : {}),
        ...(accountUserId ? { accountUserId } : {}),
        ...(baseFields ? { baseFields } : {}),
        ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
        kind: "snooze",
        at,
        payload: {
          reminderAt: payload.reminderAt,
          ...(title ? { title } : {}),
          ...(body ? { body } : {}),
        },
      });
    }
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
    kind: "complete",
    at: op.at,
    payload: {
      completed: op.completed,
      source: "widget",
    },
  };
}

/**
 * Adapts a legacy or notification `PendingNotificationOp` into a canonical `OutboxOp`.
 * Preserves omitted `expectedReminderAt` on legacy snooze ops so they still replay cleanly.
 */
export function fromPendingNotificationOp(op: PendingNotificationOp): OutboxOp {
  if (op.kind === "complete") {
    return {
      opId: op.opId ?? `notif:complete:${op.todoId}:${op.at}`,
      ...(op.listId ? { listId: op.listId } : {}),
      todoId: op.todoId,
      ...(op.accountUserId ? { accountUserId: op.accountUserId } : {}),
      ...(op.expectedReminderAt !== undefined ? { expectedReminderAt: op.expectedReminderAt } : {}),
      kind: "complete",
      at: op.at,
      payload: {
        completed: true,
        ...(op.subtaskAction ? { subtaskAction: op.subtaskAction } : {}),
        source: "notification",
      },
    };
  }
  return {
    opId: op.opId ?? `notif:snooze:${op.todoId}:${op.at}`,
    ...(op.listId ? { listId: op.listId } : {}),
    todoId: op.todoId,
    ...(op.accountUserId ? { accountUserId: op.accountUserId } : {}),
    ...(op.expectedReminderAt !== undefined ? { expectedReminderAt: op.expectedReminderAt } : {}),
    kind: "snooze",
    at: op.at,
    payload: {
      reminderAt: op.reminderAt,
      ...(op.title ? { title: op.title } : {}),
      ...(op.body ? { body: op.body } : {}),
    },
  };
}

import {
  API_ENDPOINTS,
  BATCH_TODO_MAX_IDS,
  type ApiEndpoint,
  type BatchOpenSubtasksConflict,
  type BatchTodoActionInput,
  type BatchTodoResponse,
  type BatchTodoSkippedItem,
  type CompletionSource,
  type SubtaskCompletionAction,
} from "@synx/shared";
import { callWebApi, type CallWebApiOptions } from "~/lib/api-client";

export type BatchActionPayload =
  | {
      action: "complete";
      ids: string[];
      completed?: boolean;
      subtaskAction?: SubtaskCompletionAction;
      source?: CompletionSource;
    }
  | {
      action: "reschedule";
      ids: string[];
      reminderAt: number | null;
      updateRecurrenceAnchor?: boolean;
    }
  | {
      action: "move";
      ids: string[];
      targetListId: string;
    }
  | {
      action: "delete";
      ids: string[];
    };

export interface AggregatedBatchResult {
  action: "complete" | "reschedule" | "move" | "delete";
  totalRequested: number;
  processedCount: number;
  remainingCount: number;
  failedError?: string;
  clearedReminder?: boolean;
  updatedListIds: string[];
  completedIds: string[];
  rescheduledIds: string[];
  alreadyCompletedIds: string[];
  openSubtasksConflicts: BatchOpenSubtasksConflict[];
  movedIds: string[];
  deletedIds: string[];
  requestedIds: string[];
  alreadyRequestedIds: string[];
  skipped: BatchTodoSkippedItem[];
}

export type BatchApiFetcher = (
  endpoint: ApiEndpoint,
  options?: CallWebApiOptions
) => Promise<Response>;

/**
 * Deduplicates task IDs while preserving order and slices them into chunks
 * of at most `chunkSize` (default `BATCH_TODO_MAX_IDS` = 100).
 */
export function chunkBatchIds(
  ids: readonly string[],
  chunkSize: number = BATCH_TODO_MAX_IDS
): string[][] {
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of ids) {
    if (typeof raw !== "string" || raw.length === 0 || seen.has(raw)) continue;
    seen.add(raw);
    unique.push(raw);
  }
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += safeSize) {
    chunks.push(unique.slice(i, i + safeSize));
  }
  return chunks;
}

function buildChunkBody(
  payload: BatchActionPayload,
  chunkIds: string[]
): BatchTodoActionInput {
  switch (payload.action) {
    case "complete":
      return {
        action: "complete",
        ids: chunkIds,
        ...(payload.completed !== undefined ? { completed: payload.completed } : {}),
        ...(payload.subtaskAction !== undefined
          ? { subtaskAction: payload.subtaskAction }
          : {}),
        ...(payload.source !== undefined ? { source: payload.source } : {}),
      };
    case "reschedule":
      return {
        action: "reschedule",
        ids: chunkIds,
        reminderAt: payload.reminderAt,
        ...(payload.updateRecurrenceAnchor !== undefined
          ? { updateRecurrenceAnchor: payload.updateRecurrenceAnchor }
          : {}),
      };
    case "move":
      return {
        action: "move",
        ids: chunkIds,
        targetListId: payload.targetListId,
      };
    case "delete":
      return {
        action: "delete",
        ids: chunkIds,
      };
  }
}

export function createEmptyAggregatedBatchResult(
  action: BatchActionPayload["action"],
  totalRequested: number,
  clearedReminder?: boolean
): AggregatedBatchResult {
  return {
    action,
    totalRequested,
    processedCount: 0,
    remainingCount: totalRequested,
    ...(clearedReminder !== undefined ? { clearedReminder } : {}),
    updatedListIds: [],
    completedIds: [],
    rescheduledIds: [],
    alreadyCompletedIds: [],
    openSubtasksConflicts: [],
    movedIds: [],
    deletedIds: [],
    requestedIds: [],
    alreadyRequestedIds: [],
    skipped: [],
  };
}

/**
 * Executes a batch todo mutation sequentially in chunks of at most
 * `BATCH_TODO_MAX_IDS` (100), stopping on the first failed HTTP chunk so
 * partial progress across completed chunks is preserved and reported.
 */
export async function executeBatchTodoAction(
  payload: BatchActionPayload,
  options?: {
    keepalive?: boolean;
    fetcher?: BatchApiFetcher;
    chunkSize?: number;
  }
): Promise<AggregatedBatchResult> {
  const chunks = chunkBatchIds(payload.ids, options?.chunkSize ?? BATCH_TODO_MAX_IDS);
  const totalRequested = chunks.reduce((sum, c) => sum + c.length, 0);
  const clearedReminder =
    payload.action === "reschedule" ? payload.reminderAt === null : undefined;
  const result = createEmptyAggregatedBatchResult(
    payload.action,
    totalRequested,
    clearedReminder
  );

  if (chunks.length === 0) {
    result.remainingCount = 0;
    return result;
  }

  const fetcher = options?.fetcher ?? callWebApi;
  const updatedListIdSet = new Set<string>();

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const body = buildChunkBody(payload, chunk);
    let res: Response;
    try {
      res = await fetcher(API_ENDPOINTS.todos.batch(), {
        body,
        keepalive: options?.keepalive,
      });
    } catch (err: unknown) {
      result.failedError =
        err instanceof Error && err.message ? err.message : "Network error";
      break;
    }

    if (!res.ok) {
      let errorMessage = `Request failed (${res.status})`;
      try {
        const errData = (await res.json()) as { error?: string } | null;
        if (errData?.error) errorMessage = errData.error;
      } catch {
        // Keep HTTP status fallback
      }
      result.failedError = errorMessage;
      break;
    }

    let data: BatchTodoResponse;
    try {
      data = (await res.json()) as BatchTodoResponse;
    } catch {
      result.failedError = "Invalid server response";
      break;
    }

    result.processedCount += chunk.length;
    result.remainingCount = Math.max(0, totalRequested - result.processedCount);

    for (const listId of data.updatedListIds ?? []) {
      updatedListIdSet.add(listId);
    }
    if (data.completedIds?.length) result.completedIds.push(...data.completedIds);
    if (data.rescheduledIds?.length) result.rescheduledIds.push(...data.rescheduledIds);
    if (data.alreadyCompletedIds?.length) {
      result.alreadyCompletedIds.push(...data.alreadyCompletedIds);
    }
    if (data.openSubtasksConflicts?.length) {
      result.openSubtasksConflicts.push(...data.openSubtasksConflicts);
    }
    if (data.movedIds?.length) result.movedIds.push(...data.movedIds);
    if (data.deletedIds?.length) result.deletedIds.push(...data.deletedIds);
    if (data.requestedIds?.length) result.requestedIds.push(...data.requestedIds);
    if (data.alreadyRequestedIds?.length) {
      result.alreadyRequestedIds.push(...data.alreadyRequestedIds);
    }
    if (data.skipped?.length) result.skipped.push(...data.skipped);
  }

  result.updatedListIds = Array.from(updatedListIdSet);
  return result;
}

function pluralTask(count: number): string {
  return count === 1 ? "task" : "tasks";
}

function formatSkippedDetails(skipped: readonly BatchTodoSkippedItem[]): string[] {
  if (skipped.length === 0) return [];
  const counts = new Map<string, number>();
  for (const item of skipped) {
    counts.set(item.reason, (counts.get(item.reason) ?? 0) + 1);
  }
  const parts: string[] = [];
  const subtaskResched = counts.get("subtask_cannot_be_rescheduled") ?? 0;
  if (subtaskResched > 0) {
    parts.push(`${subtaskResched} ${subtaskResched === 1 ? "subtask" : "subtasks"} skipped`);
  }
  const subtaskMove = counts.get("subtask_cannot_move_independently") ?? 0;
  if (subtaskMove > 0) {
    parts.push(`${subtaskMove} ${subtaskMove === 1 ? "subtask" : "subtasks"} cannot move alone`);
  }
  const destFull = counts.get("destination_list_full") ?? 0;
  if (destFull > 0) {
    parts.push(`${destFull} skipped (destination list full)`);
  }
  const alreadyInList = counts.get("already_in_list") ?? 0;
  if (alreadyInList > 0) {
    parts.push(`${alreadyInList} already in list`);
  }
  const other =
    (counts.get("forbidden") ?? 0) +
    (counts.get("list_archived") ?? 0) +
    (counts.get("not_found") ?? 0) +
    (counts.get("bad_request") ?? 0);
  if (other > 0) {
    parts.push(`${other} skipped`);
  }
  return parts;
}

/**
 * Formats a concise, human-readable toast summary for an aggregated batch result.
 */
export function formatBatchResultToast(result: AggregatedBatchResult): string {
  if (result.failedError) {
    const succeededCount =
      result.completedIds.length +
      result.rescheduledIds.length +
      result.movedIds.length +
      result.deletedIds.length +
      result.requestedIds.length;
    const verbMap: Record<AggregatedBatchResult["action"], string> = {
      complete: "Completed",
      reschedule: result.clearedReminder ? "Cleared reminders on" : "Rescheduled",
      move: "Moved",
      delete: "Processed",
    };
    if (succeededCount > 0 && result.remainingCount > 0) {
      return `${verbMap[result.action]} ${succeededCount} ${pluralTask(succeededCount)}; failed to process remaining ${result.remainingCount}`;
    }
    if (result.processedCount > 0 && result.remainingCount > 0) {
      return `Processed ${result.processedCount} ${pluralTask(result.processedCount)}; failed to process remaining ${result.remainingCount}`;
    }
    return result.failedError;
  }

  const skipParts = formatSkippedDetails(result.skipped);

  switch (result.action) {
    case "complete": {
      const completedCount = result.completedIds.length;
      const rescheduledCount = result.rescheduledIds.length;
      const parts: string[] = [];
      if (completedCount > 0) {
        parts.push(`✓ Completed ${completedCount} ${pluralTask(completedCount)}`);
      }
      if (rescheduledCount > 0) {
        parts.push(
          completedCount > 0
            ? `rescheduled ${rescheduledCount} recurring`
            : `↻ Rescheduled ${rescheduledCount} recurring ${pluralTask(rescheduledCount)}`
        );
      }
      if (parts.length === 0 && result.alreadyCompletedIds.length > 0) {
        parts.push(
          `${result.alreadyCompletedIds.length} ${pluralTask(result.alreadyCompletedIds.length)} already completed`
        );
      }
      parts.push(...skipParts);
      return parts.length > 0 ? parts.join("; ") : "No tasks updated";
    }
    case "reschedule": {
      const count = result.rescheduledIds.length;
      const parts: string[] = [];
      if (count > 0) {
        parts.push(
          result.clearedReminder
            ? `⏰ Cleared reminders on ${count} ${pluralTask(count)}`
            : `⏰ Rescheduled ${count} ${pluralTask(count)}`
        );
      }
      parts.push(...skipParts);
      return parts.length > 0 ? parts.join("; ") : "No reminders changed";
    }
    case "move": {
      const count = result.movedIds.length;
      const parts: string[] = [];
      if (count > 0) {
        parts.push(`📁 Moved ${count} ${pluralTask(count)}`);
      }
      parts.push(...skipParts);
      return parts.length > 0 ? parts.join("; ") : "No tasks moved";
    }
    case "delete": {
      const deletedCount = result.deletedIds.length;
      const requestedCount = result.requestedIds.length;
      const alreadyReqCount = result.alreadyRequestedIds.length;
      const parts: string[] = [];
      if (deletedCount > 0) {
        parts.push(`🗑 Deleted ${deletedCount} ${pluralTask(deletedCount)}`);
      }
      if (requestedCount > 0) {
        parts.push(
          deletedCount > 0
            ? `sent ${requestedCount} delete ${requestedCount === 1 ? "request" : "requests"}`
            : `📩 Sent ${requestedCount} delete ${requestedCount === 1 ? "request" : "requests"}`
        );
      }
      if (alreadyReqCount > 0 && deletedCount === 0 && requestedCount === 0) {
        parts.push(
          `${alreadyReqCount} delete ${alreadyReqCount === 1 ? "request" : "requests"} already pending`
        );
      }
      parts.push(...skipParts);
      return parts.length > 0 ? parts.join("; ") : "No tasks deleted";
    }
  }
}

export interface BulkReschedulePresets {
  today: number;
  tomorrow: number;
  nextWeek: number;
}

/**
 * Computes quick-pick reminder timestamps in the user's local timezone:
 * - Today: 9:00 AM today if still in the future, otherwise next full hour (or 23:59)
 * - Tomorrow: 9:00 AM tomorrow
 * - Next week: next Monday at 9:00 AM (+7 days if today is Monday)
 */
export function getBulkReschedulePresets(nowMs: number = Date.now()): BulkReschedulePresets {
  const now = new Date(nowMs);

  const todayNine = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    9,
    0,
    0,
    0
  ).getTime();
  let today = todayNine;
  if (today <= nowMs) {
    if (now.getHours() < 23) {
      today = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        now.getHours() + 1,
        0,
        0,
        0
      ).getTime();
    } else {
      const endOfMinute = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        23,
        59,
        0,
        0
      ).getTime();
      const endOfDay = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        23,
        59,
        59,
        0
      ).getTime();
      today = endOfMinute > nowMs ? endOfMinute : endOfDay;
    }
  }

  const tomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    9,
    0,
    0,
    0
  ).getTime();

  const dayOfWeek = now.getDay(); // 0 = Sun, 1 = Mon, ...
  const daysUntilNextMonday = ((8 - dayOfWeek) % 7) || 7;
  const nextWeek = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + daysUntilNextMonday,
    9,
    0,
    0,
    0
  ).getTime();

  return { today, tomorrow, nextWeek };
}

export interface PendingBulkDeleteParams {
  ids: string[];
  durationMs?: number;
  onRestore: () => void;
  onCommit: (ids: string[], opts: { keepalive: boolean }) => Promise<void> | void;
}

export interface PendingBulkDeleteController {
  schedule: (params: PendingBulkDeleteParams) => void;
  undo: () => boolean;
  flush: (opts?: { keepalive?: boolean }) => Promise<void>;
  hasPending: () => boolean;
  getPendingIds: () => string[];
}

/**
 * Manages the atomic 5-second Undo window for bulk delete.
 * Guarantees idempotent single-flush on timer expiry, navigation, or page unload,
 * and clean cancellation on Undo before any commit callback runs.
 */
export function createPendingBulkDeleteController(): PendingBulkDeleteController {
  let pending: {
    ids: string[];
    onRestore: () => void;
    onCommit: (ids: string[], opts: { keepalive: boolean }) => Promise<void> | void;
    timerId: ReturnType<typeof setTimeout> | null;
    settled: boolean;
  } | null = null;

  const flush = async (opts?: { keepalive?: boolean }): Promise<void> => {
    const current = pending;
    if (!current || current.settled) return;
    current.settled = true;
    if (current.timerId !== null) {
      clearTimeout(current.timerId);
      current.timerId = null;
    }
    pending = null;
    await current.onCommit(current.ids, { keepalive: Boolean(opts?.keepalive) });
  };

  const schedule = (params: PendingBulkDeleteParams): void => {
    if (pending && !pending.settled) {
      void flush({ keepalive: false });
    }
    const durationMs = params.durationMs ?? 5000;
    const entry: NonNullable<typeof pending> = {
      ids: [...params.ids],
      onRestore: params.onRestore,
      onCommit: params.onCommit,
      timerId: null,
      settled: false,
    };
    entry.timerId = setTimeout(() => {
      void flush({ keepalive: false });
    }, durationMs);
    pending = entry;
  };

  const undo = (): boolean => {
    const current = pending;
    if (!current || current.settled) return false;
    current.settled = true;
    if (current.timerId !== null) {
      clearTimeout(current.timerId);
      current.timerId = null;
    }
    pending = null;
    current.onRestore();
    return true;
  };

  const hasPending = (): boolean => Boolean(pending && !pending.settled);
  const getPendingIds = (): string[] => (pending && !pending.settled ? [...pending.ids] : []);

  return {
    schedule,
    undo,
    flush,
    hasPending,
    getPendingIds,
  };
}

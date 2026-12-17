import {
  API_ENDPOINTS,
  BATCH_TODO_MAX_IDS,
  type BatchOpenSubtasksConflict,
  type BatchTodoActionInput,
  type BatchTodoResponse,
  type BatchTodoSkippedItem,
  type CompletionSource,
  type SubtaskCompletionAction,
  type TodoItem,
} from "../shared";
import { callMobileApi } from "../api/callMobileApi";

export type MobileBatchActionPayload =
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

export interface AggregatedMobileBatchResult {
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

export type MobileBatchExecutor = (body: BatchTodoActionInput) => Promise<BatchTodoResponse>;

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
  payload: MobileBatchActionPayload,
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
  action: MobileBatchActionPayload["action"],
  totalRequested: number,
  clearedReminder?: boolean
): AggregatedMobileBatchResult {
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

function extractMobileBatchErrorMessage(error: unknown): string {
  const err = error as {
    response?: { status?: number; data?: { error?: string } };
    message?: string;
  };
  if (err?.response?.data?.error && typeof err.response.data.error === "string") {
    return err.response.data.error;
  }
  if (typeof err?.response?.status === "number") {
    return `Request failed (${err.response.status})`;
  }
  if (err?.message && typeof err.message === "string") {
    return err.message;
  }
  return "Network error";
}

async function defaultBatchExecutor(body: BatchTodoActionInput): Promise<BatchTodoResponse> {
  const res = await callMobileApi<BatchTodoResponse>(API_ENDPOINTS.todos.batch(), body);
  return res.data;
}

/**
 * Executes a batch todo mutation sequentially in chunks of at most
 * `BATCH_TODO_MAX_IDS` (100), stopping on the first failed chunk so
 * partial progress across completed chunks is preserved and reported.
 */
export async function executeMobileBatchTodoAction(
  payload: MobileBatchActionPayload,
  options?: {
    executor?: MobileBatchExecutor;
    chunkSize?: number;
  }
): Promise<AggregatedMobileBatchResult> {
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

  const executor = options?.executor ?? defaultBatchExecutor;
  const updatedListIdSet = new Set<string>();

  for (const chunk of chunks) {
    const body = buildChunkBody(payload, chunk);
    let data: BatchTodoResponse;
    try {
      data = await executor(body);
    } catch (err: unknown) {
      result.failedError = extractMobileBatchErrorMessage(err);
      break;
    }

    if (!data || typeof data !== "object") {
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
export function formatBatchResultToast(result: AggregatedMobileBatchResult): string {
  if (result.failedError) {
    const succeededCount =
      result.completedIds.length +
      result.rescheduledIds.length +
      result.movedIds.length +
      result.deletedIds.length +
      result.requestedIds.length;
    const verbMap: Record<AggregatedMobileBatchResult["action"], string> = {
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
        parts.push(`Completed ${completedCount} ${pluralTask(completedCount)}`);
      }
      if (rescheduledCount > 0) {
        parts.push(
          completedCount > 0
            ? `rescheduled ${rescheduledCount} recurring`
            : `Rescheduled ${rescheduledCount} recurring ${pluralTask(rescheduledCount)}`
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
            ? `Cleared reminders on ${count} ${pluralTask(count)}`
            : `Rescheduled ${count} ${pluralTask(count)}`
        );
      }
      parts.push(...skipParts);
      return parts.length > 0 ? parts.join("; ") : "No reminders changed";
    }
    case "move": {
      const count = result.movedIds.length;
      const parts: string[] = [];
      if (count > 0) {
        parts.push(`Moved ${count} ${pluralTask(count)}`);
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
        parts.push(`Deleted ${deletedCount} ${pluralTask(deletedCount)}`);
      }
      if (requestedCount > 0) {
        parts.push(
          deletedCount > 0
            ? `sent ${requestedCount} delete ${requestedCount === 1 ? "request" : "requests"}`
            : `Sent ${requestedCount} delete ${requestedCount === 1 ? "request" : "requests"}`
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
 * - Today: 9:00 AM today if still in the future, otherwise next full hour (clamped to 23:59:59 of current local day)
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
      today = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        23,
        59,
        59,
        0
      ).getTime();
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
  const daysUntilNextMonday = (8 - dayOfWeek) % 7 || 7;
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
  onCommit: (ids: string[]) => Promise<void> | void;
}

export interface PendingBulkDeleteController {
  schedule: (params: PendingBulkDeleteParams) => void;
  undo: () => boolean;
  flush: () => Promise<void>;
  hasPending: () => boolean;
  getPendingIds: () => string[];
}

/**
 * Manages the atomic 5-second Undo window for bulk delete.
 * Guarantees idempotent single-flush on timer expiry, navigation/blur, or AppState backgrounding,
 * and clean cancellation on Undo before any commit callback runs.
 */
export function createPendingBulkDeleteController(): PendingBulkDeleteController {
  let pending: {
    ids: string[];
    onRestore: () => void;
    onCommit: (ids: string[]) => Promise<void> | void;
    timerId: ReturnType<typeof setTimeout> | null;
    settled: boolean;
  } | null = null;

  const flush = async (): Promise<void> => {
    const current = pending;
    if (!current || current.settled) return;
    current.settled = true;
    if (current.timerId !== null) {
      clearTimeout(current.timerId);
      current.timerId = null;
    }
    pending = null;
    await current.onCommit(current.ids);
  };

  const schedule = (params: PendingBulkDeleteParams): void => {
    if (pending && !pending.settled) {
      void flush();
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
      void flush();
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

export interface BulkDeleteTargetSummary {
  directCount: number;
  requestCount: number;
  subtaskCount: number;
  totalCount: number;
}

/**
 * Summarizes how many selected tasks will be deleted immediately vs. sent as
 * collaborator delete requests, plus how many subtasks will also be deleted.
 */
export function summarizeBulkDeleteTargets(
  selectedTasks: readonly TodoItem[],
  opts: { isOwner: boolean; currentUserId?: string | null }
): BulkDeleteTargetSummary {
  let directCount = 0;
  let requestCount = 0;
  let subtaskCount = 0;

  for (const task of selectedTasks) {
    const canDeleteDirectly =
      task.canDeleteDirectly !== undefined
        ? task.canDeleteDirectly
        : opts.isOwner || (Boolean(opts.currentUserId) && task.createdBy === opts.currentUserId);
    if (canDeleteDirectly) {
      directCount += 1;
    } else {
      requestCount += 1;
    }
    if (task.subtasks?.length) {
      subtaskCount += task.subtasks.length;
    }
  }

  return {
    directCount,
    requestCount,
    subtaskCount,
    totalCount: selectedTasks.length,
  };
}

/**
 * Formats the confirmation alert title/message and pending Undo toast copy
 * for bulk delete (direct deletes, collaborator delete requests, or mixed).
 */
export function formatBulkDeleteCopy(summary: BulkDeleteTargetSummary): {
  confirmTitle: string;
  confirmMessage: string;
  confirmButtonLabel: string;
  undoToastMessage: string;
} {
  const { directCount, requestCount, subtaskCount, totalCount } = summary;
  const subtaskNote =
    subtaskCount > 0
      ? ` This will also delete ${subtaskCount} ${subtaskCount === 1 ? "subtask" : "subtasks"}.`
      : "";
  const undoNote = " You can tap Undo within 5 seconds to restore.";

  if (directCount > 0 && requestCount > 0) {
    return {
      confirmTitle: `Delete ${totalCount} ${pluralTask(totalCount)}?`,
      confirmMessage: `${directCount} ${pluralTask(directCount)} will be deleted immediately and ${requestCount} will be sent as delete ${requestCount === 1 ? "request" : "requests"} to the list owner.${subtaskNote}${undoNote}`,
      confirmButtonLabel: "Delete & Request",
      undoToastMessage: `Deleting ${directCount} & requesting ${requestCount}…`,
    };
  }

  if (requestCount > 0) {
    return {
      confirmTitle: `Request deletion of ${requestCount} ${pluralTask(requestCount)}?`,
      confirmMessage: `These ${requestCount === 1 ? "task was" : "tasks were"} created by another member, so delete ${requestCount === 1 ? "request" : "requests"} will be sent to the list owner.${subtaskNote}${undoNote}`,
      confirmButtonLabel: "Send Requests",
      undoToastMessage: `Sending ${requestCount} delete ${requestCount === 1 ? "request" : "requests"}…`,
    };
  }

  return {
    confirmTitle: `Delete ${directCount} ${pluralTask(directCount)}?`,
    confirmMessage: `Are you sure you want to delete ${directCount === 1 ? "this task" : `these ${directCount} tasks`}?${subtaskNote}${undoNote}`,
    confirmButtonLabel: "Delete",
    undoToastMessage: `Deleted ${directCount} ${pluralTask(directCount)}`,
  };
}

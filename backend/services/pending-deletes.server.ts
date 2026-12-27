import {
  describeDeleteTarget,
  isOwnTaskTree,
  type DeleteTargetType,
  type PendingDeleteRequest,
  type TaskCreatorInfo,
} from "@synx/shared";
import {
  TodoManager,
  assertD1Success,
  buildPromoteOrphanedSubtasksStatements,
  hasStatementChanged,
  prepareBumpListRevision,
  runD1Batch,
  type TodoRow,
} from "./to-do-manager";
import { sendFCMPushNotification } from "./fcm.server";
import {
  captureAndEnqueueListDelete,
  captureAndEnqueueTodoDeletes,
  type GoogleTasksEnv,
} from "./google-tasks-sync.server";
import { sendApnsPushNotification, type ApnsEnv } from "./apns.server";

export type { DeleteTargetType, PendingDeleteRequest };
export { describeDeleteTarget };

export const DELETE_REQUEST_MESSAGE =
  "Delete request sent. The list owner must approve it.";

export const DELETE_REQUEST_ALREADY_MESSAGE =
  "A delete request for this is already waiting for the list owner.";

export const CLEAR_COMPLETED_PARTIAL_MESSAGE =
  "Your completed tasks were cleared. A delete request was sent for completed tasks others added; the list owner must approve it.";

export const CLEAR_COMPLETED_PARTIAL_ALREADY_MESSAGE =
  "Your completed tasks were cleared. A delete request for completed tasks others added is already waiting for the list owner.";

/** The todos columns loadTaskCreators reads. */
type TaskCreatorRow = Pick<TodoRow, "id" | "parent_id" | "created_by" | "completed">;

/** A task's id, parent and creator, plus whether it's completed. */
export interface TaskCreatorWithStatus extends TaskCreatorInfo {
  completed: boolean;
}

/** id, parent and creator for every task on a list (for own-task checks). */
export async function loadTaskCreators(
  db: D1Database,
  listId: string
): Promise<TaskCreatorWithStatus[]> {
  const { results } = await db
    .prepare("SELECT id, parent_id, created_by, completed FROM todos WHERE list_id = ?")
    .bind(listId)
    .all<TaskCreatorRow>();
  return (results || []).map((r) => ({
    id: r.id,
    parentId: r.parent_id,
    createdBy: r.created_by,
    completed: Boolean(r.completed),
  }));
}

type PendingRow = {
  id: string;
  list_id: string;
  list_name: string;
  requester_id: string;
  target_type: DeleteTargetType;
  target_id: string;
  target_label: string | null;
  created_at: number;
};

function mapRow(row: PendingRow): PendingDeleteRequest {
  return {
    id: row.id,
    listId: row.list_id,
    listName: row.list_name,
    requesterId: row.requester_id,
    targetType: row.target_type,
    targetId: row.target_id || "",
    targetLabel: row.target_label,
    createdAt: Number(row.created_at),
  };
}

function normalizeTargetId(targetType: DeleteTargetType, targetId?: string | null): string {
  if (targetType === "task") return targetId || "";
  return "";
}

type RequestOrPerformDeleteResult =
  | { kind: "deleted" }
  | {
      kind: "requested";
      requestId: string;
      alreadyExisted: boolean;
      message: string;
      /** Clear Completed only: how many of the caller's own completed tasks were deleted right away. */
      deletedOwnCount?: number;
    }
  | { kind: "forbidden"; error: string }
  | { kind: "not_found"; error: string }
  | { kind: "bad_request"; error: string };

async function runStatementWithOptionalRevisionBump(
  db: D1Database,
  listId: string,
  statement: D1PreparedStatement,
  alreadyBumped: boolean
): Promise<boolean> {
  if (alreadyBumped) {
    assertD1Success(await statement.run());
    return true;
  }
  const batchRes = await runD1Batch(db, [
    statement,
    prepareBumpListRevision(db, listId, { onlyIfPreviousChanged: true }),
  ]);
  return hasStatementChanged(batchRes[0]);
}

async function handleClearCompletedRequest(
  db: D1Database,
  listId: string,
  userId: string,
  env?: unknown,
  waitUntil?: (promise: Promise<unknown>) => void
): Promise<{ done: true } | { done: false; deletedOwnCount: number; deletedOwnBumped: boolean }> {
  const tasks = await loadTaskCreators(db, listId);
  const completed = tasks.filter((t) => t.completed);
  const ownIds = completed
    .filter((t) => isOwnTaskTree(tasks, t.id, userId))
    .map((t) => t.id);

  let deletedOwnBumped = false;
  if (ownIds.length > 0) {
    deletedOwnBumped = await deleteTasksById(db, listId, ownIds, env, waitUntil);
  }
  if (ownIds.length === completed.length) {
    // Nothing added by others is left to clear, so any earlier request is moot.
    const clearReqStmt = db
      .prepare(
        `DELETE FROM pending_delete_requests
         WHERE list_id = ? AND target_type = 'clear_completed'`
      )
      .bind(listId);
    await runStatementWithOptionalRevisionBump(db, listId, clearReqStmt, deletedOwnBumped);
    return { done: true };
  }
  return { done: false, deletedOwnCount: ownIds.length, deletedOwnBumped };
}

function findExistingPendingRequest(
  db: D1Database,
  listId: string,
  targetType: DeleteTargetType,
  targetId: string
): Promise<{ id: string } | null> {
  return db
    .prepare(
      `SELECT id FROM pending_delete_requests
       WHERE list_id = ? AND target_type = ? AND target_id = ?`
    )
    .bind(listId, targetType, targetId)
    .first<{ id: string }>();
}

function buildRequestedResult(
  requestId: string,
  alreadyExisted: boolean,
  partialClear: boolean,
  deletedOwnCount?: number
): RequestOrPerformDeleteResult {
  const message = alreadyExisted
    ? partialClear
      ? CLEAR_COMPLETED_PARTIAL_ALREADY_MESSAGE
      : DELETE_REQUEST_ALREADY_MESSAGE
    : partialClear
      ? CLEAR_COMPLETED_PARTIAL_MESSAGE
      : DELETE_REQUEST_MESSAGE;
  return {
    kind: "requested",
    requestId,
    alreadyExisted,
    message,
    ...(deletedOwnCount !== undefined ? { deletedOwnCount } : {}),
  };
}

async function createOrReusePendingDeleteRequest(params: {
  db: D1Database;
  listId: string;
  userId: string;
  targetType: DeleteTargetType;
  targetId: string;
  deletedOwnCount?: number;
  deletedOwnBumped: boolean;
  env?: unknown;
  waitUntil?: (promise: Promise<unknown>) => void;
}): Promise<RequestOrPerformDeleteResult> {
  const { db, listId, userId, targetType, targetId, deletedOwnCount, deletedOwnBumped, env, waitUntil } = params;
  const partialClear = deletedOwnCount !== undefined && deletedOwnCount > 0;

  const existing = await findExistingPendingRequest(db, listId, targetType, targetId);
  if (existing) {
    return buildRequestedResult(existing.id, true, partialClear, deletedOwnCount);
  }

  const requestId = crypto.randomUUID();
  const insertStmt = db
    .prepare(
      `INSERT INTO pending_delete_requests
         (id, list_id, requester_id, target_type, target_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(requestId, listId, userId, targetType, targetId, Date.now());

  try {
    await runStatementWithOptionalRevisionBump(db, listId, insertStmt, deletedOwnBumped);
  } catch (e: unknown) {
    // Race: another request landed first — treat as already pending.
    const raced = await findExistingPendingRequest(db, listId, targetType, targetId);
    if (raced) {
      return buildRequestedResult(raced.id, true, partialClear, deletedOwnCount);
    }
    throw e;
  }

  const notifyPromise = notifyOwnerOfDeleteRequest(db, env, listId, targetType, targetId).catch(
    (err) => console.error("[pending-deletes] notify failed:", err)
  );
  if (waitUntil) waitUntil(notifyPromise);
  else await notifyPromise;

  return buildRequestedResult(requestId, false, partialClear, deletedOwnCount);
}

/**
 * Owner deletes immediately. On a public_edit list a collaborator deletes a
 * task right away when they added it and every subtask under it; any other
 * task, the rest of Clear Completed, and the whole list become a pending
 * request the owner must approve. Tasks with no recorded creator count as
 * added by someone else. Everyone else is forbidden.
 */
export async function requestOrPerformDelete(
  db: D1Database,
  options: {
    listId: string;
    userId: string;
    isOwner: boolean;
    canEdit: boolean;
    targetType: DeleteTargetType;
    targetId?: string | null;
    env?: unknown;
    waitUntil?: (promise: Promise<unknown>) => void;
  }
): Promise<RequestOrPerformDeleteResult> {
  const { listId, userId, isOwner, canEdit, targetType, env, waitUntil } = options;
  const targetId = normalizeTargetId(targetType, options.targetId);

  if (targetType === "task" && !targetId) {
    return { kind: "bad_request", error: "Task ID is required" };
  }
  if (isOwner) {
    await performDelete(db, listId, targetType, targetId, undefined, env, waitUntil);
    return { kind: "deleted" };
  }
  if (!canEdit) {
    return { kind: "forbidden", error: "Edit permission denied for list" };
  }

  if (targetType === "task") {
    const todo = await db
      .prepare("SELECT id, text FROM todos WHERE id = ? AND list_id = ?")
      .bind(targetId, listId)
      .first<{ id: string; text: string }>();
    if (!todo) return { kind: "not_found", error: "Todo not found" };
    const tasks = await loadTaskCreators(db, listId);
    if (isOwnTaskTree(tasks, targetId, userId)) {
      await performDelete(db, listId, "task", targetId, undefined, env, waitUntil);
      return { kind: "deleted" };
    }
  }

  let deletedOwnCount: number | undefined;
  let deletedOwnBumped = false;
  if (targetType === "clear_completed") {
    const cleared = await handleClearCompletedRequest(db, listId, userId, env, waitUntil);
    if (cleared.done) return { kind: "deleted" };
    deletedOwnCount = cleared.deletedOwnCount;
    deletedOwnBumped = cleared.deletedOwnBumped;
  }

  return createOrReusePendingDeleteRequest({
    db, listId, userId, targetType, targetId, deletedOwnCount, deletedOwnBumped, env, waitUntil,
  });
}

/** Delete specific tasks (and, by cascade, their subtasks) and any task delete requests for them. */
export async function deleteTasksById(
  db: D1Database,
  listId: string,
  ids: string[],
  env?: unknown,
  waitUntil?: (p: Promise<unknown>) => void
): Promise<boolean> {
  if (ids.length === 0) return false;
  if (env) {
    await captureAndEnqueueTodoDeletes({
      db,
      ctx: waitUntil ? { waitUntil } : null,
      env: env as GoogleTasksEnv,
      todoIds: ids,
    });
  }
  const promoteStmts = await buildPromoteOrphanedSubtasksStatements(db, listId, ids);
  const cleanupReqStmt = db
    .prepare(
      `DELETE FROM pending_delete_requests
       WHERE list_id = ?
         AND target_type = 'task'
         AND target_id NOT IN (SELECT id FROM todos WHERE list_id = ?)`
    )
    .bind(listId, listId);

  const statements: D1PreparedStatement[] = [...promoteStmts];
  statements.push(
    db
      .prepare(`DELETE FROM todos WHERE list_id = ? AND id IN (SELECT value FROM json_each(?))`)
      .bind(listId, JSON.stringify(ids))
  );
  const deleteStmtIndex = statements.length - 1;
  statements.push(prepareBumpListRevision(db, listId, { onlyIfPreviousChanged: true }));
  statements.push(cleanupReqStmt);

  const results = await runD1Batch(db, statements);
  return (
    hasStatementChanged(results[deleteStmtIndex]) ||
    results.slice(0, deleteStmtIndex).some(hasStatementChanged)
  );
}

async function performDelete(
  db: D1Database,
  listId: string,
  targetType: DeleteTargetType,
  targetId: string,
  approvedRequestId?: string,
  env?: unknown,
  waitUntil?: (p: Promise<unknown>) => void
): Promise<boolean> {
  const manager = new TodoManager(db, listId);
  const gCtx = waitUntil ? { waitUntil } : null;
  if (targetType === "task") {
    if (env && targetId) {
      await captureAndEnqueueTodoDeletes({
        db,
        ctx: gCtx,
        env: env as GoogleTasksEnv,
        todoIds: [targetId],
      });
    }
    const todoBumped = await manager.delete(targetId);
    const reqStmt = db
      .prepare(
        `DELETE FROM pending_delete_requests
         WHERE list_id = ?
           AND (
             (? IS NOT NULL AND id = ?)
             OR (target_type = 'task' AND (target_id = ? OR target_id NOT IN (SELECT id FROM todos WHERE list_id = ?)))
           )`
      )
      .bind(listId, approvedRequestId ?? null, approvedRequestId ?? null, targetId, listId);
    if (todoBumped) {
      assertD1Success(await reqStmt.run());
      return true;
    }
    const batchRes = await runD1Batch(db, [
      reqStmt,
      prepareBumpListRevision(db, listId, { onlyIfPreviousChanged: true }),
    ]);
    return hasStatementChanged(batchRes[0]);
  }
  if (targetType === "clear_completed") {
    if (env) {
      const completedRows = await db
        .prepare("SELECT id FROM todos WHERE list_id = ? AND completed = 1")
        .bind(listId)
        .all<{ id: string }>();
      const completedIds = (completedRows.results || []).map((r) => r.id);
      if (completedIds.length > 0) {
        await captureAndEnqueueTodoDeletes({
          db,
          ctx: gCtx,
          env: env as GoogleTasksEnv,
          todoIds: completedIds,
        });
      }
    }
    const todoBumped = await manager.clearCompleted();
    const cleanupReqStmt = db
      .prepare(
        `DELETE FROM pending_delete_requests
         WHERE list_id = ?
           AND (
             (? IS NOT NULL AND id = ?)
             OR target_type = 'clear_completed'
             OR (target_type = 'task' AND target_id NOT IN (SELECT id FROM todos WHERE list_id = ?))
           )`
      )
      .bind(listId, approvedRequestId ?? null, approvedRequestId ?? null, listId);
    if (todoBumped) {
      assertD1Success(await cleanupReqStmt.run());
      return true;
    }
    const batchRes = await runD1Batch(db, [
      cleanupReqStmt,
      prepareBumpListRevision(db, listId, { onlyIfPreviousChanged: true }),
    ]);
    return hasStatementChanged(batchRes[0]);
  }
  // list — cascades to todos and pending_delete_requests
  if (env) {
    await captureAndEnqueueListDelete({ db, ctx: gCtx, env: env as GoogleTasksEnv, listId });
  }
  if (approvedRequestId) {
    await runD1Batch(db, [
      db.prepare("DELETE FROM pending_delete_requests WHERE id = ?").bind(approvedRequestId),
      db.prepare("DELETE FROM lists WHERE id = ?").bind(listId),
    ]);
  } else {
    assertD1Success(await db.prepare("DELETE FROM lists WHERE id = ?").bind(listId).run());
  }
  return false;
}

type PushDispatchEnv = ApnsEnv & { FIREBASE_SERVICE_ACCOUNT_JSON?: string; DB?: D1Database };
type DeviceTokenTarget = { token: string; platform?: string | null; channel?: string | null };

function sendPlatformPushNotification(
  device: DeviceTokenTarget,
  payload: { title: string; body: string; data: Record<string, string> },
  env: PushDispatchEnv
): Promise<boolean> {
  if (device.platform === "ios") {
    return sendApnsPushNotification(device.token, payload, env, { channel: device.channel });
  }
  return sendFCMPushNotification(device.token, payload, env);
}

async function notifyOwnerOfDeleteRequest(
  db: D1Database,
  env: unknown,
  listId: string,
  targetType: DeleteTargetType,
  targetId: string
): Promise<void> {
  if (!env) return;

  const list = await db
    .prepare("SELECT name, owner_id FROM lists WHERE id = ?")
    .bind(listId)
    .first<{ name: string; owner_id: string }>();
  if (!list) return;

  let targetLabel: string | null = null;
  if (targetType === "task" && targetId) {
    const todo = await db
      .prepare("SELECT text FROM todos WHERE id = ?")
      .bind(targetId)
      .first<{ text: string }>();
    targetLabel = todo?.text ?? null;
  }

  const summary = describeDeleteTarget(targetType, targetLabel);
  const { results } = await db
    .prepare("SELECT token, platform, channel FROM device_tokens WHERE user_id = ?")
    .bind(list.owner_id)
    .all<{ token: string; platform?: string | null; channel?: string | null }>();
  const tokens = results || [];
  if (tokens.length === 0) return;

  const pushPayload = {
    title: "Delete request",
    body: `Someone asked to delete ${summary} on "${list.name}"`,
    data: { listId, accountUserId: list.owner_id, type: "delete_request" },
  };
  const pushEnv = env as PushDispatchEnv;
  await Promise.all(
    tokens.map((device) => sendPlatformPushNotification(device, pushPayload, pushEnv))
  );
}

const SELECT_WITH_LABEL = `
  SELECT
    p.id,
    p.list_id,
    l.name AS list_name,
    p.requester_id,
    p.target_type,
    p.target_id,
    t.text AS target_label,
    p.created_at
  FROM pending_delete_requests p
  JOIN lists l ON l.id = p.list_id
  LEFT JOIN todos t ON t.id = p.target_id AND p.target_type = 'task'
`;

export async function listPendingDeletesForList(
  db: D1Database,
  listId: string
): Promise<PendingDeleteRequest[]> {
  const { results } = await db
    .prepare(`${SELECT_WITH_LABEL} WHERE p.list_id = ? ORDER BY p.created_at ASC`)
    .bind(listId)
    .all<PendingRow>();
  return (results || []).map(mapRow);
}

export async function listPendingDeletesForOwner(
  db: D1Database,
  ownerId: string
): Promise<PendingDeleteRequest[]> {
  const { results } = await db
    .prepare(
      `${SELECT_WITH_LABEL}
       WHERE l.owner_id = ?
       ORDER BY p.created_at ASC`
    )
    .bind(ownerId)
    .all<PendingRow>();
  return (results || []).map(mapRow);
}

export async function getPendingDeleteById(
  db: D1Database,
  requestId: string
): Promise<(PendingDeleteRequest & { ownerId: string }) | null> {
  const row = await db
    .prepare(
      `SELECT
         p.id,
         p.list_id,
         l.name AS list_name,
         p.requester_id,
         p.target_type,
         p.target_id,
         t.text AS target_label,
         p.created_at,
         l.owner_id
       FROM pending_delete_requests p
       JOIN lists l ON l.id = p.list_id
       LEFT JOIN todos t ON t.id = p.target_id AND p.target_type = 'task'
       WHERE p.id = ?`
    )
    .bind(requestId)
    .first<PendingRow & { owner_id: string }>();
  if (!row) return null;
  return { ...mapRow(row), ownerId: row.owner_id };
}

export async function approvePendingDelete(
  db: D1Database,
  requestId: string,
  ownerId: string,
  env?: unknown,
  waitUntil?: (p: Promise<unknown>) => void
): Promise<
  | { kind: "approved"; listId: string; targetType: DeleteTargetType }
  | { kind: "forbidden"; error: string }
  | { kind: "not_found"; error: string }
> {
  const row = await db
    .prepare(
      `SELECT p.id, p.list_id, p.target_type, p.target_id, l.owner_id
       FROM pending_delete_requests p
       JOIN lists l ON l.id = p.list_id
       WHERE p.id = ?`
    )
    .bind(requestId)
    .first<{
      id: string;
      list_id: string;
      target_type: DeleteTargetType;
      target_id: string;
      owner_id: string;
    }>();

  if (!row) {
    return { kind: "not_found", error: "Delete request not found" };
  }
  if (row.owner_id !== ownerId) {
    return { kind: "forbidden", error: "Only the list owner can approve delete requests" };
  }

  try {
    await performDelete(
      db,
      row.list_id,
      row.target_type,
      row.target_id || "",
      requestId,
      env,
      waitUntil
    );
  } catch (e) {
    // Target may already be gone or failed mid-delete; clear the request and bump atomically.
    console.error("[pending-deletes] approve performDelete:", e);
    const cleanupStmts: D1PreparedStatement[] = [
      db.prepare("DELETE FROM pending_delete_requests WHERE id = ?").bind(requestId),
    ];
    if (row.target_type !== "list") {
      cleanupStmts.push(
        prepareBumpListRevision(db, row.list_id, { onlyIfPreviousChanged: true })
      );
    }
    await runD1Batch(db, cleanupStmts);
  }

  return { kind: "approved", listId: row.list_id, targetType: row.target_type };
}

export async function declinePendingDelete(
  db: D1Database,
  requestId: string,
  ownerId: string
): Promise<
  | { kind: "declined"; listId: string }
  | { kind: "forbidden"; error: string }
  | { kind: "not_found"; error: string }
> {
  const row = await db
    .prepare(
      `SELECT p.id, p.list_id, l.owner_id
       FROM pending_delete_requests p
       JOIN lists l ON l.id = p.list_id
       WHERE p.id = ?`
    )
    .bind(requestId)
    .first<{ id: string; list_id: string; owner_id: string }>();

  if (!row) {
    return { kind: "not_found", error: "Delete request not found" };
  }
  if (row.owner_id !== ownerId) {
    return { kind: "forbidden", error: "Only the list owner can decline delete requests" };
  }

  await runD1Batch(db, [
    db.prepare("DELETE FROM pending_delete_requests WHERE id = ?").bind(requestId),
    prepareBumpListRevision(db, row.list_id, { onlyIfPreviousChanged: true }),
  ]);
  return { kind: "declined", listId: row.list_id };
}

/** Task ids on a list that already have a pending delete request. */
export async function pendingTaskDeleteIds(
  db: D1Database,
  listId: string
): Promise<Set<string>> {
  const { results } = await db
    .prepare(
      `SELECT target_id FROM pending_delete_requests
       WHERE list_id = ? AND target_type = 'task' AND target_id != ''`
    )
    .bind(listId)
    .all<{ target_id: string }>();
  return new Set((results || []).map((r) => r.target_id));
}

/** Task ids across multiple lists that already have a pending delete request. */
export async function pendingTaskDeleteIdsForLists(
  db: D1Database,
  listIds: readonly string[]
): Promise<Set<string>> {
  const ids = new Set<string>();
  if (listIds.length === 0) return ids;
  const CHUNK_SIZE = 50;
  for (let i = 0; i < listIds.length; i += CHUNK_SIZE) {
    const chunk = listIds.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(", ");
    const { results } = await db
      .prepare(
        `SELECT target_id FROM pending_delete_requests
         WHERE list_id IN (${placeholders}) AND target_type = 'task' AND target_id != ''`
      )
      .bind(...chunk)
      .all<{ target_id: string }>();
    for (const row of results || []) {
      ids.add(row.target_id);
    }
  }
  return ids;
}

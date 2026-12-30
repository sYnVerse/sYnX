import * as v from 'valibot';
import {
  PriorityLevelSchema,
  RecurrencePatternSchema,
  getSmartViewBounds,
  groupSmartViewTasks,
  searchCrossList,
  type PriorityLevel,
  type SmartViewKind,
} from '@synx/shared';
import { canEditReminderText } from '@synx/shared/reminder-ownership';
import { isValidTimeZone } from '@synx/shared/time-zone';
import {
  MAX_CATEGORY_LENGTH,
  MAX_LIST_NAME_LENGTH,
  MAX_TASK_TEXT_LENGTH,
  MAX_WISHLIST_NOTES_LENGTH,
  MAX_WISHLIST_PRICE_LENGTH,
  MAX_WISHLIST_URL_LENGTH,
  TASK_LIMIT_ERROR,
  categoryError,
  listNameError,
  normalizeOptionalCategory,
  taskTextError,
} from '@synx/shared/write-limits';
import { batchPair } from './d1-batch.server';
import {
  computeListAccess,
  getListAccess,
  getTodoWithListAccess,
  prepareListAccess,
  serializeListRows,
  type ListRow,
} from './api-helpers.server';
import { sanitizeMcpClientId, sanitizeMcpClientName } from './auth.server';
import { isListFull } from './guest-access.server';
import { logListActivity } from './list-activity.server';
import {
  buildArchivedListMap,
  prepareGetArchivedListMap,
  unarchiveListIfArchivedOnTaskAdd,
  type ArchivedListRow,
} from './list-archives.server';
import { broadcastListUpdate, broadcastUserEvent } from './list-sync-broadcast.server';
import { prepareListSharedWithMe } from './shared-lists.server';
import {
  CompletionAttributionError,
  InvalidSubtaskParentError,
  OpenSubtasksError,
  TodoManager,
  TodoNotFoundError,
  VersionConflictError,
  validateSubtaskParent,
  type Todo,
  type TodoRow,
} from './to-do-manager';
import { getUserTimeZone, ownerPayload, resolveDisplayName } from './user-profile.server';
import {
  isListWishlist,
  isSurpriseModeActive,
  projectTodoClaimState,
  validateWishlistItemFields,
} from './wishlist.server';
import type { ListSyncDO } from '../durable-objects/list-sync-do';
import type { ApnsEnv } from './apns.server';

export const MCP_ACTOR_CLIENT_ID = 'mcp';

export type McpScope = 'lists:read' | 'lists:write' | 'tasks:read' | 'tasks:write';

/**
 * Required OAuth 2.1 scope for each MCP tool. Enforced whenever the verified
 * sYnID access token carries an explicit `scope` claim.
 */
export const MCP_TOOL_REQUIRED_SCOPES: Readonly<Record<string, McpScope>> = {
  synx_list_lists: 'lists:read',
  synx_create_list: 'lists:write',
  synx_list_tasks: 'tasks:read',
  synx_get_smart_view: 'tasks:read',
  synx_search_tasks: 'tasks:read',
  synx_add_task: 'tasks:write',
  synx_update_task: 'tasks:write',
  synx_complete_task: 'tasks:write',
};

export function resolveMcpActorClientId(clientId: string | null | undefined): string {
  const safe = sanitizeMcpClientId(clientId);
  return safe ? `mcp:${safe}` : MCP_ACTOR_CLIENT_ID;
}

function resolveMcpAttribution(user: McpToolContext['user']): {
  actorClientId: string;
  mcpClientName: string | null;
} {
  return {
    actorClientId: resolveMcpActorClientId(user.clientId),
    mcpClientName: sanitizeMcpClientName(user.clientName),
  };
}

export interface McpToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: McpToolAnnotations;
}

export interface McpToolContext {
  env: ApnsEnv & {
    DB: D1Database;
    LIST_SYNC_DO?: DurableObjectNamespace<ListSyncDO>;
    FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  };
  ctx: {
    waitUntil?: (promise: Promise<unknown>) => void;
  } | null;
  request: Request;
  user: {
    userId: string;
    email: string;
    clientId?: string | null;
    clientName?: string | null;
  };
}

export interface McpToolCallResult {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

function okResult(payload: Record<string, unknown>): McpToolCallResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function errorResult(message: string): McpToolCallResult {
  return {
    content: [{ type: 'text', text: message }],
    isError: true,
  };
}

const NonEmptyIdSchema = v.pipe(
  v.string('Must be a non-empty string'),
  v.trim(),
  v.minLength(1, 'Must be a non-empty string'),
  v.maxLength(128, 'ID is too long'),
);

const DueDateInputSchema = v.optional(
  v.nullable(v.union([v.string(), v.pipe(v.number(), v.finite())])),
);

const ListListsArgsSchema = v.strictObject({
  scope: v.optional(v.picklist(['mine', 'shared', 'all']), 'all'),
  includeArchived: v.optional(v.boolean(), false),
});

const CreateListArgsSchema = v.strictObject({
  name: v.pipe(v.string('name is required'), v.trim(), v.minLength(1, 'List name cannot be empty')),
  category: v.optional(v.nullable(v.string())),
  isWishlist: v.optional(v.boolean(), false),
  hideClaimsFromOwner: v.optional(v.boolean(), true),
});

const ListTasksArgsSchema = v.strictObject({
  listId: NonEmptyIdSchema,
  completed: v.optional(v.boolean()),
  includeSubtasks: v.optional(v.boolean(), true),
  limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(500)), 200),
});

const SmartViewArgsSchema = v.strictObject({
  view: v.picklist(['today', 'upcoming', 'overdue', 'unscheduled']),
  timeZone: v.optional(v.string()),
  limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(200)), 100),
});

const SearchTasksArgsSchema = v.strictObject({
  query: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(200))),
  priority: v.optional(PriorityLevelSchema),
  completed: v.optional(v.boolean()),
  listId: v.optional(NonEmptyIdSchema),
  includeArchived: v.optional(v.boolean(), false),
  limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(200)), 50),
});

const DurationMinutesSchema = v.optional(
  v.nullable(
    v.pipe(
      v.number(),
      v.integer('durationMinutes must be an integer'),
      v.minValue(1, 'durationMinutes must be at least 1'),
      v.maxValue(720, 'durationMinutes must be 720 or less'),
    ),
  ),
);

const AddTaskArgsSchema = v.strictObject({
  listId: NonEmptyIdSchema,
  text: v.pipe(v.string('text is required'), v.trim(), v.minLength(1, 'Task text cannot be empty')),
  priority: v.optional(PriorityLevelSchema, 'none'),
  dueDate: DueDateInputSchema,
  notes: v.optional(v.nullable(v.string())),
  itemUrl: v.optional(v.nullable(v.string())),
  itemPrice: v.optional(v.nullable(v.string())),
  durationMinutes: DurationMinutesSchema,
  recurrence: v.optional(RecurrencePatternSchema, 'none'),
  parentId: v.optional(NonEmptyIdSchema),
});

const UpdateTaskArgsSchema = v.strictObject({
  taskId: NonEmptyIdSchema,
  text: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1, 'Task text cannot be empty'))),
  priority: v.optional(PriorityLevelSchema),
  dueDate: DueDateInputSchema,
  completed: v.optional(v.boolean()),
  notes: v.optional(v.nullable(v.string())),
  itemUrl: v.optional(v.nullable(v.string())),
  itemPrice: v.optional(v.nullable(v.string())),
  durationMinutes: DurationMinutesSchema,
  recurrence: v.optional(RecurrencePatternSchema),
});

const CompleteTaskArgsSchema = v.strictObject({
  taskId: NonEmptyIdSchema,
  completed: v.optional(v.boolean(), true),
  subtaskAction: v.optional(v.picklist(['complete', 'promote'])),
});

export const MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    name: 'synx_list_lists',
    description:
      "List the authenticated user's sYnX task and wishlist lists, including category, wishlist mode, archived flag, and share mode.",
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        scope: {
          type: 'string',
          enum: ['mine', 'shared', 'all'],
          description:
            'Which lists to return: owned (`mine`), shared with the user (`shared`), or both (`all`). Defaults to `all`.',
        },
        includeArchived: {
          type: 'boolean',
          description: 'Include archived lists. Defaults to false.',
        },
      },
    },
    annotations: {
      title: 'List sYnX lists',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'synx_create_list',
    description:
      'Create a new standard sYnX list or Wishlist Mode gift list for the authenticated user.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_LIST_NAME_LENGTH,
          description: 'Display name for the new list.',
        },
        category: {
          anyOf: [{ type: 'string', maxLength: MAX_CATEGORY_LENGTH }, { type: 'null' }],
          description: 'Optional category tag.',
        },
        isWishlist: {
          type: 'boolean',
          description: 'Enable Wishlist Mode for gift items. Defaults to false.',
        },
        hideClaimsFromOwner: {
          type: 'boolean',
          description:
            'Enable Surprise Mode (hides gift claims from the list owner). Defaults to true.',
        },
      },
    },
    annotations: {
      title: 'Create a sYnX list',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'synx_list_tasks',
    description:
      'List tasks in a specific accessible sYnX list. Enforces Wishlist Surprise Mode so owners never see claim status or claimer identities.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['listId'],
      properties: {
        listId: {
          type: 'string',
          minLength: 1,
          description: 'ID of the sYnX list to inspect.',
        },
        completed: {
          type: 'boolean',
          description:
            'Optional filter: true for completed tasks only, false for incomplete tasks only.',
        },
        includeSubtasks: {
          type: 'boolean',
          description: 'Include subtasks in the result. Defaults to true.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: 'Maximum number of tasks to return. Defaults to 200.',
        },
      },
    },
    annotations: {
      title: 'List tasks in a sYnX list',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'synx_get_smart_view',
    description:
      'Query incomplete top-level tasks across active accessible lists for a Smart View (`today`, `upcoming`, `overdue`, or `unscheduled`).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['view'],
      properties: {
        view: {
          type: 'string',
          enum: ['today', 'upcoming', 'overdue', 'unscheduled'],
          description: 'Smart View bucket to query.',
        },
        timeZone: {
          type: 'string',
          description:
            "Optional IANA time zone (e.g. `America/Los_Angeles`). Defaults to the user's saved time zone or UTC.",
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'Maximum number of tasks to return. Defaults to 100.',
        },
      },
    },
    annotations: {
      title: 'Get Smart View tasks',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'synx_search_tasks',
    description:
      'Search tasks across accessible sYnX lists by keyword, priority, completion status, or list ID. Enforces Wishlist Surprise Mode privacy.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: {
          type: 'string',
          maxLength: 200,
          description: 'Optional case-insensitive keyword to match against task text.',
        },
        priority: {
          type: 'string',
          enum: ['low', 'medium', 'high', 'none'],
          description: 'Optional priority filter.',
        },
        completed: {
          type: 'boolean',
          description: 'Optional completion status filter.',
        },
        listId: {
          type: 'string',
          minLength: 1,
          description: 'Optional list ID to restrict the search to a single accessible list.',
        },
        includeArchived: {
          type: 'boolean',
          description:
            'Include tasks from archived lists when searching across all lists. Defaults to false.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'Maximum number of matching tasks to return. Defaults to 50.',
        },
      },
    },
    annotations: {
      title: 'Search tasks across lists',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'synx_add_task',
    description:
      'Add a new task (or wishlist item) to an editable sYnX list. Broadcasts live updates to web and mobile clients.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['listId', 'text'],
      properties: {
        listId: {
          type: 'string',
          minLength: 1,
          description: 'ID of the destination list (must be owned or publicly editable).',
        },
        text: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_TASK_TEXT_LENGTH,
          description: 'Task title or gift item name.',
        },
        priority: {
          type: 'string',
          enum: ['low', 'medium', 'high', 'none'],
          description: 'Priority level. Defaults to `none`.',
        },
        dueDate: {
          anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'null' }],
          description:
            'Optional due/reminder timestamp as an ISO-8601 string or epoch milliseconds.',
        },
        notes: {
          anyOf: [{ type: 'string', maxLength: MAX_WISHLIST_NOTES_LENGTH }, { type: 'null' }],
          description: 'Optional notes for the task or wishlist item.',
        },
        itemUrl: {
          anyOf: [{ type: 'string', maxLength: MAX_WISHLIST_URL_LENGTH }, { type: 'null' }],
          description: 'Optional http/https product URL for wishlist items.',
        },
        itemPrice: {
          anyOf: [{ type: 'string', maxLength: MAX_WISHLIST_PRICE_LENGTH }, { type: 'null' }],
          description: 'Optional price label (e.g. `$49.99`) for wishlist items.',
        },
        durationMinutes: {
          anyOf: [{ type: 'integer', minimum: 1, maximum: 720 }, { type: 'null' }],
          description: 'Optional estimated duration in minutes.',
        },
        recurrence: {
          type: 'string',
          description:
            'Optional recurrence pattern (e.g. `none`, `daily`, `weekly`, `monthly`, `yearly`, or `every:<N>:<unit>`).',
        },
        parentId: {
          type: 'string',
          minLength: 1,
          description: 'Optional parent task ID to create this item as a subtask.',
        },
      },
    },
    annotations: {
      title: 'Add a task to a sYnX list',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'synx_update_task',
    description:
      "Update an existing sYnX task's text, priority, due date, completion state, notes, or wishlist metadata.",
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['taskId'],
      properties: {
        taskId: {
          type: 'string',
          minLength: 1,
          description: 'ID of the task to update.',
        },
        text: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_TASK_TEXT_LENGTH,
          description: 'Updated task text.',
        },
        priority: {
          type: 'string',
          enum: ['low', 'medium', 'high', 'none'],
          description: 'Updated priority level.',
        },
        dueDate: {
          anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'null' }],
          description:
            'Updated due/reminder timestamp (ISO-8601 string or epoch ms). Pass null to clear.',
        },
        completed: {
          type: 'boolean',
          description:
            'Optional completion state update. Recurring tasks advance to their next occurrence while preserving schedule anchors.',
        },
        notes: {
          anyOf: [{ type: 'string', maxLength: MAX_WISHLIST_NOTES_LENGTH }, { type: 'null' }],
          description: 'Updated notes. Pass null to clear.',
        },
        itemUrl: {
          anyOf: [{ type: 'string', maxLength: MAX_WISHLIST_URL_LENGTH }, { type: 'null' }],
          description: 'Updated http/https product URL. Pass null to clear.',
        },
        itemPrice: {
          anyOf: [{ type: 'string', maxLength: MAX_WISHLIST_PRICE_LENGTH }, { type: 'null' }],
          description: 'Updated price label. Pass null to clear.',
        },
        durationMinutes: {
          anyOf: [{ type: 'integer', minimum: 1, maximum: 720 }, { type: 'null' }],
          description: 'Updated estimated duration in minutes. Pass null to clear.',
        },
        recurrence: {
          type: 'string',
          description: 'Updated recurrence pattern.',
        },
      },
    },
    annotations: {
      title: 'Update a sYnX task',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'synx_complete_task',
    description:
      'Mark a sYnX task complete or incomplete while preserving recurring task schedule anchors and syncing changes live.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['taskId'],
      properties: {
        taskId: {
          type: 'string',
          minLength: 1,
          description: 'ID of the task to complete or reopen.',
        },
        completed: {
          type: 'boolean',
          description: 'Desired completion state. Defaults to true.',
        },
        subtaskAction: {
          type: 'string',
          enum: ['complete', 'promote'],
          description: 'Optional handling when completing a parent task with open subtasks.',
        },
      },
    },
    annotations: {
      title: 'Complete or reopen a sYnX task',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
] as const;

const KNOWN_TOOL_NAMES = new Set(MCP_TOOL_DEFINITIONS.map((t) => t.name));

export function isKnownMcpTool(name: string): boolean {
  return KNOWN_TOOL_NAMES.has(name);
}

function parseDueDateInput(
  raw: string | number | null | undefined,
): { ok: true; value: number | null | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null) return { ok: true, value: null };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) {
      return {
        ok: false,
        error: 'dueDate must be a valid non-negative epoch millisecond timestamp.',
      };
    }
    return { ok: true, value: Math.round(raw) };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    return {
      ok: false,
      error: 'dueDate must be a valid ISO-8601 date string or epoch milliseconds.',
    };
  }
  return { ok: true, value: parsed };
}

function formatIsoOrNull(epochMs: number | null | undefined): string | null {
  if (epochMs == null || !Number.isFinite(epochMs)) return null;
  return new Date(epochMs).toISOString();
}

function projectMcpList(row: Record<string, unknown>) {
  const owner = row.owner as { displayName?: string } | undefined;
  return {
    id: row.id,
    name: row.name,
    category: row.category ?? null,
    isWishlist: Boolean(row.isWishlist),
    hideClaimsFromOwner:
      row.hideClaimsFromOwner === undefined ? true : Boolean(row.hideClaimsFromOwner),
    archived: Boolean(row.isArchived),
    shareMode: row.shareMode ?? 'private',
    isOwner: Boolean(row.isOwner),
    canEdit: Boolean(row.canEdit),
    openTaskCount: Number(row.openTaskCount ?? 0),
    totalTaskCount: Number(row.totalTaskCount ?? 0),
    allTasksCompleted: Boolean(row.allTasksCompleted),
    ownerDisplayName: owner?.displayName ?? 'sYnX user',
    createdAt: Number(row.createdAt ?? 0),
  };
}

/**
 * Projects a D1 todo row or mapped Todo into a safe MCP payload:
 * - Never exposes internal user IDs (`claimed_by_user_id`, `claimer_token_hash`, `createdBy`, `reminderUserId`, `startedBy`).
 * - Strictly enforces Wishlist Surprise Mode: when the caller is the list owner
 *   and Surprise Mode is enabled, claim fields are completely omitted.
 */
function projectMcpTask(
  mapped: Todo,
  rawClaimRow: TodoRow | null,
  list: ListRow | null | undefined,
  viewerUserId: string,
  extra?: { listName?: string },
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: mapped.id,
    listId: mapped.listId,
    ...(extra?.listName !== undefined ? { listName: extra.listName } : {}),
    text: mapped.text,
    completed: Boolean(mapped.completed),
    priority: mapped.priority ?? 'none',
    dueAt: mapped.reminderAt ?? null,
    dueDate: formatIsoOrNull(mapped.reminderAt),
    recurrence: mapped.recurrence ?? 'none',
    durationMinutes: mapped.durationMinutes ?? null,
    parentId: mapped.parentId ?? null,
    createdAt: mapped.createdAt,
  };

  if (mapped.itemUrl != null) base.itemUrl = mapped.itemUrl;
  if (mapped.itemPrice != null) base.itemPrice = mapped.itemPrice;
  if (mapped.itemNotes != null) base.notes = mapped.itemNotes;

  const isWishlist = isListWishlist(list);
  const isOwner = Boolean(list && list.owner_id === viewerUserId);
  const surpriseActive = isOwner && isSurpriseModeActive(list);

  // Surprise Mode guardrail: never leak claim status or claimer identity to the owner.
  if (isWishlist && !surpriseActive && rawClaimRow) {
    const claim = projectTodoClaimState(rawClaimRow, list, {
      userId: viewerUserId,
      isLoggedIn: true,
    });
    base.isClaimed = claim.isClaimed;
    base.claimedByName = claim.claimedByName;
    base.claimedAt = claim.claimedAt;
    base.claimedByMe = claim.claimedByMe;
  }

  return base;
}

function formatValidationError(
  issues: readonly [v.BaseIssue<unknown>, ...v.BaseIssue<unknown>[]],
): string {
  const first = issues[0];
  const path = v.getDotPath(first);
  return path
    ? `Invalid argument "${path}": ${first.message}`
    : `Invalid arguments: ${first.message}`;
}

function mapDomainError(err: unknown): McpToolCallResult | null {
  if (err instanceof TodoNotFoundError) {
    return errorResult('Task not found or access denied.');
  }
  if (err instanceof CompletionAttributionError) {
    return errorResult(err.message);
  }
  if (err instanceof OpenSubtasksError) {
    return errorResult(err.message);
  }
  if (err instanceof InvalidSubtaskParentError) {
    return errorResult(err.message);
  }
  if (err instanceof VersionConflictError) {
    return errorResult(err.message);
  }
  return null;
}

async function fetchAccessibleLists(
  db: D1Database,
  userId: string,
  scope: 'mine' | 'shared' | 'all',
  includeArchived: boolean,
): Promise<{ rows: ListRow[]; archivedAtByListId: Map<string, number> }> {
  const includeMine = scope === 'mine' || scope === 'all';
  const includeShared = scope === 'shared' || scope === 'all';
  const stmts: D1PreparedStatement[] = [];
  if (includeMine) {
    stmts.push(
      db
        .prepare(
          `SELECT * FROM lists
           WHERE owner_id = ?
           ORDER BY created_at DESC`,
        )
        .bind(userId),
    );
  }
  if (includeShared) {
    stmts.push(prepareListSharedWithMe(db, userId));
  }
  stmts.push(prepareGetArchivedListMap(db, userId));

  const batchResults = (await db.batch(stmts)) as Array<{ results?: unknown[] }>;
  let offset = 0;
  let rows: ListRow[] = [];

  if (includeMine) {
    rows = rows.concat((batchResults[offset++]?.results || []) as ListRow[]);
  }

  if (includeShared) {
    const shared = (batchResults[offset++]?.results || []) as ListRow[];
    const seenIds = new Set(rows.map((r) => r.id));
    for (const row of shared) {
      if (!seenIds.has(row.id)) rows.push(row);
    }
  }

  const archivedAtByListId = buildArchivedListMap(
    (batchResults[offset]?.results || []) as ArchivedListRow[],
  );
  if (!includeArchived) {
    rows = rows.filter((r) => !archivedAtByListId.has(r.id));
  }

  return { rows, archivedAtByListId };
}

async function handleListLists(
  rawArgs: unknown,
  toolCtx: McpToolContext,
): Promise<McpToolCallResult> {
  const parsed = v.safeParse(ListListsArgsSchema, rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.issues));
  }

  const { rows, archivedAtByListId } = await fetchAccessibleLists(
    toolCtx.env.DB,
    toolCtx.user.userId,
    parsed.output.scope,
    parsed.output.includeArchived,
  );

  const serialized = await serializeListRows(
    toolCtx.env.DB,
    rows,
    toolCtx.user.userId,
    archivedAtByListId,
  );

  const lists = serialized.map(projectMcpList);
  return okResult({ lists, count: lists.length });
}

async function insertListAndResolveDisplayName(
  db: D1Database,
  params: {
    id: string;
    name: string;
    userId: string;
    createdAt: number;
    category: string | null;
    isWishlist: boolean;
    hideClaimsFromOwner: boolean;
  },
): Promise<string> {
  const [, settingsRes] = (await db.batch([
    db
      .prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode, category, is_wishlist, hide_claims_from_owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        params.id,
        params.name,
        params.userId,
        params.createdAt,
        'private',
        params.category,
        params.isWishlist ? 1 : 0,
        params.hideClaimsFromOwner ? 1 : 0,
      ),
    db.prepare('SELECT display_name FROM user_settings WHERE user_id = ?').bind(params.userId),
  ])) as unknown as [unknown, { results?: Array<{ display_name?: string | null }> }];
  return resolveDisplayName(settingsRes.results?.[0]?.display_name);
}

async function handleCreateList(
  rawArgs: unknown,
  toolCtx: McpToolContext,
): Promise<McpToolCallResult> {
  const parsed = v.safeParse(CreateListArgsSchema, rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.issues));
  }

  const name = parsed.output.name;
  const category = normalizeOptionalCategory(parsed.output.category);
  const limitError = listNameError(name) || categoryError(category);
  if (limitError) {
    return errorResult(limitError);
  }

  const id = crypto.randomUUID();
  const createdAt = Date.now();
  const isWishlist = Boolean(parsed.output.isWishlist);
  const hideClaimsFromOwner =
    parsed.output.hideClaimsFromOwner === undefined
      ? true
      : Boolean(parsed.output.hideClaimsFromOwner);

  const displayName = await insertListAndResolveDisplayName(toolCtx.env.DB, {
    id,
    name,
    userId: toolCtx.user.userId,
    createdAt,
    category,
    isWishlist,
    hideClaimsFromOwner,
  });

  const { actorClientId } = resolveMcpAttribution(toolCtx.user);
  broadcastUserEvent(toolCtx.ctx, toolCtx.env, toolCtx.user.userId, {
    type: 'lists_changed',
    listId: id,
    reason: 'list_created',
    actorClientId,
  });

  const owner = ownerPayload(displayName);
  return okResult({
    list: {
      id,
      name,
      category,
      isWishlist,
      hideClaimsFromOwner,
      archived: false,
      shareMode: 'private',
      isOwner: true,
      canEdit: true,
      openTaskCount: 0,
      totalTaskCount: 0,
      allTasksCompleted: false,
      ownerDisplayName: owner.displayName,
      createdAt,
    },
  });
}

async function loadAccessibleListWithRows(
  db: D1Database,
  listId: string,
  userId: string,
): Promise<{ access: ReturnType<typeof computeListAccess>; rawRows: TodoRow[] }> {
  const [listRows, rawRows] = await batchPair<ListRow, TodoRow>(
    db,
    prepareListAccess(db, listId),
    TodoManager.prepareListRows(db, listId, { mode: 'user', userId }),
  );
  return {
    access: computeListAccess(listRows[0] ?? null, userId),
    rawRows,
  };
}

async function handleListTasks(
  rawArgs: unknown,
  toolCtx: McpToolContext,
): Promise<McpToolCallResult> {
  const parsed = v.safeParse(ListTasksArgsSchema, rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.issues));
  }

  const { access, rawRows } = await loadAccessibleListWithRows(
    toolCtx.env.DB,
    parsed.output.listId,
    toolCtx.user.userId,
  );
  if (!access.hasAccess || !access.list) {
    return errorResult('List not found or access denied.');
  }

  const manager = new TodoManager(toolCtx.env.DB, parsed.output.listId);

  const filtered = rawRows.filter((row) => {
    if (!parsed.output.includeSubtasks && row.parent_id != null) return false;
    if (parsed.output.completed !== undefined) {
      return Boolean(row.completed) === parsed.output.completed;
    }
    return true;
  });

  const limited = filtered.slice(0, parsed.output.limit);
  const tasks = limited.map((row) =>
    projectMcpTask(manager.mapRawRow(row), row, access.list, toolCtx.user.userId),
  );

  return okResult({
    listId: access.list.id,
    listName: access.list.name,
    isWishlist: isListWishlist(access.list),
    surpriseModeActive: access.isOwner && isSurpriseModeActive(access.list),
    tasks,
    count: tasks.length,
    total: filtered.length,
    truncated: filtered.length > limited.length,
  });
}

async function handleGetSmartView(
  rawArgs: unknown,
  toolCtx: McpToolContext,
): Promise<McpToolCallResult> {
  const parsed = v.safeParse(SmartViewArgsSchema, rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.issues));
  }

  let timeZone = parsed.output.timeZone;
  if (timeZone !== undefined && !isValidTimeZone(timeZone)) {
    return errorResult('Invalid IANA time zone.');
  }
  if (!timeZone) {
    timeZone = (await getUserTimeZone(toolCtx.env.DB, toolCtx.user.userId)) ?? 'UTC';
  }

  const { rows: activeLists } = await fetchAccessibleLists(
    toolCtx.env.DB,
    toolCtx.user.userId,
    'all',
    false,
  );
  const listById = new Map(activeLists.map((l) => [l.id, l]));
  const rawTodos = await TodoManager.listRowsForLists(
    toolCtx.env.DB,
    activeLists.map((l) => l.id),
  );

  const mapper = new TodoManager(toolCtx.env.DB, '');
  const rawById = new Map<string, TodoRow>();
  const mappedById = new Map<string, Todo>();

  const smartTasks = rawTodos.map((row) => {
    const mapped = mapper.mapRawRow(row);
    rawById.set(row.id, row);
    mappedById.set(row.id, mapped);
    const listRow = listById.get(row.list_id);
    return {
      id: mapped.id,
      listId: mapped.listId,
      listName: listRow?.name ?? '',
      text: mapped.text,
      completed: mapped.completed,
      priority: mapped.priority,
      recurrence: mapped.recurrence,
      recurrenceAnchorAt: mapped.recurrenceAnchorAt ?? null,
      reminderAt: mapped.reminderAt ?? null,
      durationMinutes: mapped.durationMinutes ?? null,
      parentId: mapped.parentId ?? null,
      createdAt: mapped.createdAt,
    };
  });

  const nowMs = Date.now();
  const bounds = getSmartViewBounds(nowMs, timeZone);
  const grouped = groupSmartViewTasks(smartTasks, nowMs, timeZone);
  const view = parsed.output.view as SmartViewKind;
  const matched = grouped[view];
  const limited = matched.slice(0, parsed.output.limit);

  const tasks = limited.map((item) => {
    const mapped = mappedById.get(item.id)!;
    const raw = rawById.get(item.id) ?? null;
    const listRow = listById.get(item.listId);
    return projectMcpTask(mapped, raw, listRow, toolCtx.user.userId, {
      listName: listRow?.name ?? '',
    });
  });

  return okResult({
    view,
    timeZone: bounds.timeZone,
    bounds: {
      startOfToday: new Date(bounds.startOfToday).toISOString(),
      startOfTomorrow: new Date(bounds.startOfTomorrow).toISOString(),
      startOfUpcomingEnd: new Date(bounds.startOfUpcomingEnd).toISOString(),
    },
    tasks,
    count: tasks.length,
    total: matched.length,
    truncated: matched.length > limited.length,
  });
}

async function handleSearchTasks(
  rawArgs: unknown,
  toolCtx: McpToolContext,
): Promise<McpToolCallResult> {
  const parsed = v.safeParse(SearchTasksArgsSchema, rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.issues));
  }

  let candidateLists: ListRow[];
  if (parsed.output.listId) {
    const access = await getListAccess(toolCtx.env.DB, parsed.output.listId, toolCtx.user.userId);
    if (!access.hasAccess || !access.list) {
      return errorResult('List not found or access denied.');
    }
    candidateLists = [access.list];
  } else {
    const fetched = await fetchAccessibleLists(
      toolCtx.env.DB,
      toolCtx.user.userId,
      'all',
      parsed.output.includeArchived,
    );
    candidateLists = fetched.rows;
  }

  const listById = new Map(candidateLists.map((l) => [l.id, l]));
  const rawTodos = await TodoManager.listRowsForLists(
    toolCtx.env.DB,
    candidateLists.map((l) => l.id),
  );
  const mapper = new TodoManager(toolCtx.env.DB, '');

  const rawById = new Map<string, TodoRow>();
  const mappedById = new Map<string, Todo>();
  const searchable: Array<{
    id: string;
    listId: string;
    listName: string;
    text: string;
    completed: boolean;
    priority: PriorityLevel;
    parentId: string | null;
    reminderAt: number | null;
  }> = [];

  for (const row of rawTodos) {
    const mapped = mapper.mapRawRow(row);
    if (parsed.output.priority !== undefined && mapped.priority !== parsed.output.priority) {
      continue;
    }
    if (parsed.output.completed !== undefined && mapped.completed !== parsed.output.completed) {
      continue;
    }
    rawById.set(row.id, row);
    mappedById.set(row.id, mapped);
    searchable.push({
      id: mapped.id,
      listId: mapped.listId,
      listName: listById.get(mapped.listId)?.name ?? '',
      text: mapped.text,
      completed: mapped.completed,
      priority: mapped.priority,
      parentId: mapped.parentId ?? null,
      reminderAt: mapped.reminderAt ?? null,
    });
  }

  let orderedIds: string[];
  const query = parsed.output.query?.trim() ?? '';
  if (query.length > 0) {
    const results = searchCrossList({
      lists: candidateLists.map((l) => ({ id: l.id, name: l.name })),
      todos: searchable,
      query,
    });
    orderedIds = results.taskGroups.flatMap((g) => g.tasks.map((t) => t.item.id));
  } else {
    orderedIds = searchable.map((t) => t.id);
  }

  const limitedIds = orderedIds.slice(0, parsed.output.limit);
  const tasks = limitedIds.map((id) => {
    const mapped = mappedById.get(id)!;
    const raw = rawById.get(id) ?? null;
    const listRow = listById.get(mapped.listId);
    return projectMcpTask(mapped, raw, listRow, toolCtx.user.userId, {
      listName: listRow?.name ?? '',
    });
  });

  return okResult({
    query: query || null,
    tasks,
    count: tasks.length,
    total: orderedIds.length,
    truncated: orderedIds.length > limitedIds.length,
  });
}

async function handleAddTask(
  rawArgs: unknown,
  toolCtx: McpToolContext,
): Promise<McpToolCallResult> {
  const parsed = v.safeParse(AddTaskArgsSchema, rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.issues));
  }

  const access = await getListAccess(toolCtx.env.DB, parsed.output.listId, toolCtx.user.userId);
  if (!access.list || !access.canEdit) {
    return errorResult('List not found or edit permission denied.');
  }

  const textError = taskTextError(parsed.output.text);
  if (textError) {
    return errorResult(textError);
  }

  const dueResult = parseDueDateInput(parsed.output.dueDate);
  if (!dueResult.ok) {
    return errorResult(dueResult.error);
  }

  const wishlistValidation = validateWishlistItemFields({
    itemUrl: parsed.output.itemUrl,
    itemPrice: parsed.output.itemPrice,
    itemNotes: parsed.output.notes,
  });
  if (!wishlistValidation.ok) {
    return errorResult(wishlistValidation.error);
  }

  try {
    if (parsed.output.parentId) {
      await validateSubtaskParent(toolCtx.env.DB, parsed.output.listId, parsed.output.parentId);
    }
    if (await isListFull(toolCtx.env.DB, parsed.output.listId)) {
      return errorResult(TASK_LIMIT_ERROR);
    }

    const manager = new TodoManager(toolCtx.env.DB, parsed.output.listId);
    const { todo, listRevision } = await manager.createWithRevision(
      parsed.output.text,
      parsed.output.priority,
      dueResult.value ?? null,
      parsed.output.parentId,
      parsed.output.recurrence,
      parsed.output.durationMinutes ?? null,
      toolCtx.user.userId,
      toolCtx.user.userId,
      wishlistValidation.values,
    );

    const waitUntil = toolCtx.ctx?.waitUntil?.bind(toolCtx.ctx);
    const { actorClientId, mcpClientName } = resolveMcpAttribution(toolCtx.user);
    const logPromise = logListActivity(toolCtx.env.DB, {
      listId: parsed.output.listId,
      taskId: todo.id,
      action: 'task_created',
      actorId: toolCtx.user.userId,
      isOwner: access.isOwner,
      shareMode: access.list.share_mode,
      actorClientId,
      mcpClientName,
      request: toolCtx.request,
      summary: parsed.output.text,
    });
    if (waitUntil) waitUntil(logPromise);
    else await logPromise;

    const unarchivedList = await unarchiveListIfArchivedOnTaskAdd(toolCtx.env.DB, {
      userId: toolCtx.user.userId,
      listId: parsed.output.listId,
      isOwner: access.isOwner,
      shareMode: access.list.share_mode,
      actorClientId,
      mcpClientName,
      request: toolCtx.request,
      waitUntil,
    });

    broadcastListUpdate(toolCtx.ctx, toolCtx.env, {
      listId: parsed.output.listId,
      revision: listRevision,
      ownerId: access.list.owner_id,
      shareMode: access.list.share_mode,
      actorClientId,
      reason: 'task_created',
      pushUrgency: dueResult.value != null ? 'high' : 'normal',
    });

    if (unarchivedList) {
      broadcastUserEvent(toolCtx.ctx, toolCtx.env, toolCtx.user.userId, {
        type: 'list_archived',
        listId: parsed.output.listId,
        archived: false,
        actorClientId,
      });
    }

    return okResult({
      task: projectMcpTask(todo, null, access.list, toolCtx.user.userId, {
        listName: access.list.name,
      }),
      unarchivedList,
    });
  } catch (err) {
    const mapped = mapDomainError(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function requireEditableTask(
  db: D1Database,
  taskId: string,
  userId: string,
): Promise<{
  todoRow: TodoRow;
  access: ReturnType<typeof computeListAccess> & { list: ListRow };
} | null> {
  const { todo, access } = await getTodoWithListAccess<TodoRow>(db, taskId, userId, 't.*');
  if (!todo || !access.list || !access.canEdit) return null;
  return {
    todoRow: todo,
    access: access as ReturnType<typeof computeListAccess> & { list: ListRow },
  };
}

async function handleUpdateTask(
  rawArgs: unknown,
  toolCtx: McpToolContext,
): Promise<McpToolCallResult> {
  const parsed = v.safeParse(UpdateTaskArgsSchema, rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.issues));
  }

  const data = parsed.output;
  const hasFieldUpdate =
    data.text !== undefined ||
    data.priority !== undefined ||
    data.dueDate !== undefined ||
    data.notes !== undefined ||
    data.itemUrl !== undefined ||
    data.itemPrice !== undefined ||
    data.durationMinutes !== undefined ||
    data.recurrence !== undefined;

  if (!hasFieldUpdate && data.completed === undefined) {
    return errorResult('Provide at least one field to update.');
  }

  const editable = await requireEditableTask(toolCtx.env.DB, data.taskId, toolCtx.user.userId);
  if (!editable) {
    return errorResult('Task not found or edit permission denied.');
  }
  const { todoRow, access } = editable;

  const textError = data.text !== undefined ? taskTextError(data.text) : null;
  if (textError) {
    return errorResult(textError);
  }

  const dueResult = parseDueDateInput(data.dueDate);
  if (!dueResult.ok) {
    return errorResult(dueResult.error);
  }

  const wishlistValidation = validateWishlistItemFields({
    itemUrl: data.itemUrl,
    itemPrice: data.itemPrice,
    itemNotes: data.notes,
  });
  if (!wishlistValidation.ok) {
    return errorResult(wishlistValidation.error);
  }

  const textChanged = data.text !== undefined && data.text !== todoRow.text.trim();
  const reminderChanged =
    dueResult.value !== undefined && (dueResult.value ?? null) !== (todoRow.reminder_at ?? null);

  if (textChanged && todoRow.reminder_at != null) {
    if (!canEditReminderText(todoRow.reminder_user_id, access.list.owner_id, toolCtx.user.userId)) {
      return errorResult("Only the user who set the reminder can edit this task's text.");
    }
  }

  try {
    const manager = new TodoManager(toolCtx.env.DB, todoRow.list_id);
    const waitUntil = toolCtx.ctx?.waitUntil?.bind(toolCtx.ctx);
    const { actorClientId, mcpClientName } = resolveMcpAttribution(toolCtx.user);
    let updatedTodo: Todo = manager.mapRawRow(todoRow);
    let rescheduled = false;
    let shouldBroadcast = false;
    let broadcastReason = 'task_edited';
    let pushUrgency: 'high' | 'normal' = 'normal';

    if (hasFieldUpdate) {
      const updated = await manager.updateFields(
        data.taskId,
        {
          text: textChanged ? data.text : undefined,
          priority: data.priority,
          reminderAt: reminderChanged ? dueResult.value : undefined,
          recurrence: data.recurrence,
          durationMinutes: data.durationMinutes,
          ...wishlistValidation.values,
        },
        {
          reminderUserId: toolCtx.user.userId,
        },
      );
      updatedTodo = updated;
      if (Number(updated.version ?? 1) !== Number(todoRow.version ?? 1)) {
        shouldBroadcast = true;
        pushUrgency =
          reminderChanged ||
          Boolean(todoRow.reminder_at != null && (data.recurrence !== undefined || textChanged))
            ? 'high'
            : 'normal';
        const logPromise = logListActivity(toolCtx.env.DB, {
          listId: todoRow.list_id,
          taskId: data.taskId,
          action: 'task_edited',
          actorId: toolCtx.user.userId,
          isOwner: access.isOwner,
          shareMode: access.list.share_mode,
          actorClientId,
          mcpClientName,
          request: toolCtx.request,
          summary: textChanged ? data.text : undefined,
        });
        if (waitUntil) waitUntil(logPromise);
        else await logPromise;
      }
    }

    if (data.completed !== undefined) {
      const reminderOwnerId = todoRow.reminder_user_id || toolCtx.user.userId;
      const [timeZone, completerTimeZone] = await Promise.all([
        getUserTimeZone(toolCtx.env.DB, reminderOwnerId),
        reminderOwnerId === toolCtx.user.userId
          ? undefined
          : getUserTimeZone(toolCtx.env.DB, toolCtx.user.userId),
      ]);
      const completionResult = await manager.setCompleted(data.taskId, data.completed, {
        timeZone,
        completerTimeZone:
          reminderOwnerId === toolCtx.user.userId ? timeZone : (completerTimeZone ?? null),
        userId: toolCtx.user.userId,
        isOwner: access.isOwner,
        source: 'api',
      });
      updatedTodo = completionResult.todo;
      rescheduled = completionResult.rescheduled;
      if (!completionResult.alreadyCompleted) {
        shouldBroadcast = true;
        broadcastReason = data.completed ? 'task_completed' : 'task_uncompleted';
        if (updatedTodo.reminderAt != null || rescheduled) {
          pushUrgency = 'high';
        }
        const logPromise = logListActivity(toolCtx.env.DB, {
          listId: todoRow.list_id,
          taskId: data.taskId,
          action: data.completed ? 'task_completed' : 'task_uncompleted',
          actorId: toolCtx.user.userId,
          isOwner: access.isOwner,
          shareMode: access.list.share_mode,
          actorClientId,
          mcpClientName,
          request: toolCtx.request,
          summary: updatedTodo.text,
        });
        if (waitUntil) waitUntil(logPromise);
        else await logPromise;
      }
    }

    if (shouldBroadcast) {
      broadcastListUpdate(toolCtx.ctx, toolCtx.env, {
        listId: todoRow.list_id,
        ownerId: access.list.owner_id,
        shareMode: access.list.share_mode,
        actorClientId,
        reason: broadcastReason,
        pushUrgency,
      });
    }

    return okResult({
      task: projectMcpTask(updatedTodo, todoRow, access.list, toolCtx.user.userId, {
        listName: access.list.name,
      }),
      rescheduled,
    });
  } catch (err) {
    const mapped = mapDomainError(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handleCompleteTask(
  rawArgs: unknown,
  toolCtx: McpToolContext,
): Promise<McpToolCallResult> {
  const parsed = v.safeParse(CompleteTaskArgsSchema, rawArgs);
  if (!parsed.success) {
    return errorResult(formatValidationError(parsed.issues));
  }

  const editable = await requireEditableTask(
    toolCtx.env.DB,
    parsed.output.taskId,
    toolCtx.user.userId,
  );
  if (!editable) {
    return errorResult('Task not found or edit permission denied.');
  }
  const { todoRow, access } = editable;

  const reminderOwnerId = todoRow.reminder_user_id || toolCtx.user.userId;
  const [timeZone, completerTimeZone] = await Promise.all([
    getUserTimeZone(toolCtx.env.DB, reminderOwnerId),
    reminderOwnerId === toolCtx.user.userId
      ? undefined
      : getUserTimeZone(toolCtx.env.DB, toolCtx.user.userId),
  ]);

  try {
    const manager = new TodoManager(toolCtx.env.DB, todoRow.list_id);
    const result = await manager.setCompleted(parsed.output.taskId, parsed.output.completed, {
      timeZone,
      completerTimeZone:
        reminderOwnerId === toolCtx.user.userId ? timeZone : (completerTimeZone ?? null),
      subtaskAction: parsed.output.subtaskAction,
      userId: toolCtx.user.userId,
      isOwner: access.isOwner,
      source: 'api',
    });

    if (!result.alreadyCompleted) {
      const waitUntil = toolCtx.ctx?.waitUntil?.bind(toolCtx.ctx);
      const { actorClientId, mcpClientName } = resolveMcpAttribution(toolCtx.user);
      const logPromise = logListActivity(toolCtx.env.DB, {
        listId: todoRow.list_id,
        taskId: parsed.output.taskId,
        action: parsed.output.completed ? 'task_completed' : 'task_uncompleted',
        actorId: toolCtx.user.userId,
        isOwner: access.isOwner,
        shareMode: access.list.share_mode,
        actorClientId,
        mcpClientName,
        request: toolCtx.request,
        summary: result.todo.text,
      });
      if (waitUntil) waitUntil(logPromise);
      else await logPromise;

      broadcastListUpdate(toolCtx.ctx, toolCtx.env, {
        listId: todoRow.list_id,
        ownerId: access.list.owner_id,
        shareMode: access.list.share_mode,
        actorClientId,
        reason: parsed.output.completed ? 'task_completed' : 'task_uncompleted',
        pushUrgency: result.todo.reminderAt != null || result.rescheduled ? 'high' : 'normal',
      });
    }

    return okResult({
      task: projectMcpTask(result.todo, todoRow, access.list, toolCtx.user.userId, {
        listName: access.list.name,
      }),
      rescheduled: result.rescheduled,
      alreadyCompleted: Boolean(result.alreadyCompleted),
    });
  } catch (err) {
    const mapped = mapDomainError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function callMcpTool(
  name: string,
  rawArgs: unknown,
  toolCtx: McpToolContext,
): Promise<McpToolCallResult> {
  const args = rawArgs === undefined ? {} : rawArgs;
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    return errorResult('Tool arguments must be a JSON object.');
  }

  switch (name) {
    case 'synx_list_lists':
      return handleListLists(args, toolCtx);
    case 'synx_create_list':
      return handleCreateList(args, toolCtx);
    case 'synx_list_tasks':
      return handleListTasks(args, toolCtx);
    case 'synx_get_smart_view':
      return handleGetSmartView(args, toolCtx);
    case 'synx_search_tasks':
      return handleSearchTasks(args, toolCtx);
    case 'synx_add_task':
      return handleAddTask(args, toolCtx);
    case 'synx_update_task':
      return handleUpdateTask(args, toolCtx);
    case 'synx_complete_task':
      return handleCompleteTask(args, toolCtx);
    default:
      return errorResult(`Unknown tool: ${name}`);
  }
}

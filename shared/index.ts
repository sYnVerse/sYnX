import * as v from 'valibot';
import { isValidRecurrence, normalizeRecurrence, type RecurrencePattern } from './recurrence';
import { isAllowedIosUpdateUrl, isAllowedUpdateDownloadUrl } from './native-update';
import { isValidReminderSnoozeMinutes } from './reminder-notifications';
import { isValidTimeZone } from './time-zone';

// Share mode enum definition
export type ShareMode = 'private' | 'public_read' | 'public_edit';

export const ShareModeSchema = v.picklist(['private', 'public_read', 'public_edit']);

// Priority enum definition
export type PriorityLevel = 'low' | 'medium' | 'high' | 'none';

export const PriorityLevelSchema = v.picklist(['low', 'medium', 'high', 'none']);

// Recurrence schema definition (presets + every:<N>:<unit> custom intervals)
export const RecurrencePatternSchema = v.pipe(
  v.string(),
  v.check((value) => isValidRecurrence(value), 'Invalid recurrence pattern'),
  v.transform((value) => normalizeRecurrence(value)!),
);

// Todo item data structure
export interface TodoItem {
  id: string;
  listId: string;
  text: string;
  completed: boolean;
  createdAt: number;
  priority: PriorityLevel;
  reminderAt?: number;
  reminderSent: boolean;
  reminderUserId?: string;
  parentId?: string | null;
  recurrence: RecurrencePattern;
  recurrenceAnchorAt?: number | null;
  durationMinutes?: number | null;
  startedAt?: number | null;
  startedBy?: string | null;
  sortOrder?: number | null;
  subtasks?: TodoItem[];
  /** True when a collaborator has requested deleting this task (awaits owner). */
  pendingDelete?: boolean;
  /** Signed-in user who added the task (null for tasks added before this was recorded). */
  createdBy?: string | null;
  /**
   * True when the signed-in caller's delete removes the task right away
   * (owner, or a collaborator who added it and all its subtasks). False means
   * a delete becomes a request the list owner must approve.
   */
  canDeleteDirectly?: boolean;
  /** Monotonic per-task version for ordering and catch-up (starts at 1). */
  version?: number;
  /** Wishlist Mode (#489) optional gift metadata & viewer-scoped claim state. */
  itemUrl?: string | null;
  itemPrice?: string | null;
  itemImageUrl?: string | null;
  itemNotes?: string | null;
  isClaimed?: boolean;
  claimedByName?: string | null;
  claimedAt?: number | null;
  claimedByMe?: boolean;
}

export type DeleteTargetType = 'task' | 'list' | 'clear_completed';

/** Pending collaborator delete request awaiting list-owner approval. */
export interface PendingDeleteRequest {
  id: string;
  listId: string;
  listName: string;
  requesterId: string;
  targetType: DeleteTargetType;
  targetId: string;
  targetLabel: string | null;
  createdAt: number;
}

/** Short human label for a pending delete target (UI + push copy). */
export function describeDeleteTarget(
  targetType: DeleteTargetType,
  targetLabel?: string | null,
): string {
  if (targetType === 'task') {
    return targetLabel ? `task "${targetLabel}"` : 'a task';
  }
  if (targetType === 'clear_completed') {
    return 'completed tasks';
  }
  return 'this list';
}

/** Actions recorded in the shared-list activity log (owner-only). */
export type ListActivityAction =
  | 'task_created'
  | 'task_edited'
  | 'task_completed'
  | 'task_uncompleted'
  | 'task_deleted'
  | 'clear_completed'
  | 'list_renamed'
  | 'list_settings_changed'
  | 'list_archived'
  | 'list_unarchived'
  | 'list_deleted'
  | 'delete_requested'
  | 'delete_approved'
  | 'delete_declined'
  | 'gift_claimed'
  | 'gift_unclaimed';

export type ListActivityActorType = 'owner' | 'collaborator' | 'guest';

export interface ListActivityEntry {
  id: string;
  listId: string;
  taskId: string | null;
  action: ListActivityAction;
  actorType: ListActivityActorType;
  actorId: string;
  /** Display name, email, or "Guest · …" — never shown to non-owners. */
  actorLabel: string;
  /** Present only for the list owner. */
  clientIp: string | null;
  userAgent: string | null;
  summary: string | null;
  createdAt: number;
}

/** Short UI label for an activity action. */
export function describeListActivityAction(action: ListActivityAction): string {
  switch (action) {
    case 'task_created':
      return 'Added a task';
    case 'task_edited':
      return 'Edited a task';
    case 'task_completed':
      return 'Completed a task';
    case 'task_uncompleted':
      return 'Marked a task incomplete';
    case 'task_deleted':
      return 'Deleted a task';
    case 'clear_completed':
      return 'Cleared completed tasks';
    case 'list_renamed':
      return 'Renamed the list';
    case 'list_settings_changed':
      return 'Changed list settings';
    case 'list_archived':
      return 'Archived the list';
    case 'list_unarchived':
      return 'Unarchived the list';
    case 'list_deleted':
      return 'Deleted the list';
    case 'delete_requested':
      return 'Requested a delete';
    case 'delete_approved':
      return 'Approved a delete request';
    case 'delete_declined':
      return 'Declined a delete request';
    case 'gift_claimed':
      return 'Claimed a gift';
    case 'gift_unclaimed':
      return 'Unclaimed a gift';
    default:
      return 'Made a change';
  }
}

/** Public owner summary on list payloads — display name only (never email). */
export interface ListOwner {
  displayName: string;
}

export type ListScope = 'mine' | 'shared' | 'all';

// List data structure
export interface TodoList {
  id: string;
  name: string;
  ownerId: string;
  createdAt: number;
  expirationTtl?: number | null;
  shareMode: ShareMode;
  category?: string | null;
  isOwner?: boolean;
  canEdit?: boolean;
  /** Additive: present on newer API responses */
  owner?: ListOwner;
  /** Additive: count of open top-level tasks in this list */
  openTaskCount?: number;
  /** Additive: timestamp when the caller archived this list (null/undefined if active) */
  archivedAt?: number | null;
  /** Additive: true when archived for the current signed-in user */
  isArchived?: boolean;
  /** Additive: count of all tasks and subtasks in this list */
  totalTaskCount?: number;
  /** Additive: true when totalTaskCount > 0 and every task and subtask is completed */
  allTasksCompleted?: boolean;
  /** Monotonic per-list revision for ordering and catch-up (starts at 0). */
  revision?: number;
  /** Additive: true when a collaborator has muted reminder notifications for this shared list */
  notificationsMuted?: boolean;
  /** Additive: Wishlist Mode flag (independent of category) */
  isWishlist?: boolean;
  /** Additive: Surprise Mode flag — hides claims from list owner when true */
  hideClaimsFromOwner?: boolean;
}

export type SyncConflictCode = 'version_conflict';

export const X_SYNX_DEVICE_ID_HEADER = 'X-sYnX-Device-Id';

// User settings data structure
export interface UserSettings {
  userId: string;
  email?: string;
  /** Resolved display name (default "sYnX user" when unset) */
  displayName?: string;
  displayNameSet?: boolean;
  emailEnabled: boolean;
  smsEnabled: boolean;
  phoneNumber: string;
  phoneCarrier: string;
  discordWebhookUrl: string;
  /** Preferred reminder snooze duration in minutes (defaults to 10 when unset). */
  snoozeMinutes?: number;
}

// API Schemas & Request Payloads
export const CreateTodoSchema = v.object({
  text: v.pipe(v.string(), v.minLength(1, 'Text cannot be empty')),
  listId: v.pipe(v.string(), v.minLength(1, 'List ID is required')),
  priority: v.optional(PriorityLevelSchema, 'none'),
  reminderAt: v.optional(v.nullable(v.number())),
  parentId: v.optional(v.string()),
  recurrence: v.optional(RecurrencePatternSchema, 'none'),
  durationMinutes: v.optional(v.nullable(v.number())),
  itemUrl: v.optional(v.nullable(v.string())),
  itemPrice: v.optional(v.nullable(v.string())),
  itemImageUrl: v.optional(v.nullable(v.string())),
  itemNotes: v.optional(v.nullable(v.string())),
});

export type CreateTodoInput = v.InferOutput<typeof CreateTodoSchema>;

export const TodoBaseFieldsSchema = v.object({
  text: v.optional(v.string()),
  priority: v.optional(PriorityLevelSchema),
  reminderAt: v.optional(v.nullable(v.number())),
  recurrence: v.optional(v.nullable(RecurrencePatternSchema)),
  durationMinutes: v.optional(v.nullable(v.number())),
});

export type TodoBaseFields = v.InferOutput<typeof TodoBaseFieldsSchema>;

export const StartTodoBaseFieldsSchema = v.object({
  startedAt: v.optional(v.nullable(v.number())),
  reminderAt: v.optional(v.nullable(v.number())),
});

export type StartTodoBaseFields = v.InferOutput<typeof StartTodoBaseFieldsSchema>;

export const SetTodoCompletedBaseFieldsSchema = v.object({
  completed: v.optional(v.boolean()),
  reminderAt: v.optional(v.nullable(v.number())),
  recurrence: v.optional(v.nullable(RecurrencePatternSchema)),
  startedAt: v.optional(v.nullable(v.number())),
});

export type SetTodoCompletedBaseFields = v.InferOutput<typeof SetTodoCompletedBaseFieldsSchema>;

export const UndoRepeatBaseFieldsSchema = v.object({
  completed: v.optional(v.boolean()),
  reminderAt: v.optional(v.nullable(v.number())),
  reminderSent: v.optional(v.nullable(v.boolean())),
  startedAt: v.optional(v.nullable(v.number())),
});

export type UndoRepeatBaseFields = v.InferOutput<typeof UndoRepeatBaseFieldsSchema>;

export const UpdateTodoSchema = v.object({
  text: v.optional(v.pipe(v.string(), v.minLength(1))),
  priority: v.optional(PriorityLevelSchema),
  reminderAt: v.optional(v.nullable(v.number())),
  recurrence: v.optional(RecurrencePatternSchema),
  durationMinutes: v.optional(v.nullable(v.number())),
  listId: v.optional(v.pipe(v.string(), v.minLength(1))),
  updateRecurrenceAnchor: v.optional(v.boolean()),
  itemUrl: v.optional(v.nullable(v.string())),
  itemPrice: v.optional(v.nullable(v.string())),
  itemImageUrl: v.optional(v.nullable(v.string())),
  itemNotes: v.optional(v.nullable(v.string())),
  baseFields: v.optional(TodoBaseFieldsSchema),
});

export type UpdateTodoInput = v.InferOutput<typeof UpdateTodoSchema>;

export const SubtaskCompletionActionSchema = v.picklist(['complete', 'promote']);

export type SubtaskCompletionAction = v.InferOutput<typeof SubtaskCompletionActionSchema>;

export const CompletionSourceSchema = v.picklist(['app', 'widget', 'web', 'api']);

export type CompletionSource = v.InferOutput<typeof CompletionSourceSchema>;

export const StartTodoSchema = v.object({
  startedAt: v.optional(v.number()),
  baseFields: v.optional(StartTodoBaseFieldsSchema),
  expectedReminderAt: v.optional(v.nullable(v.number())),
});

export type StartTodoInput = v.InferOutput<typeof StartTodoSchema>;

export const CancelStartTodoSchema = v.object({
  baseStartedAt: v.optional(v.nullable(v.number())),
  expectedReminderAt: v.optional(v.nullable(v.number())),
});

export type CancelStartTodoInput = v.InferOutput<typeof CancelStartTodoSchema>;

export interface TaskCompletionEntry {
  id: string;
  todoId: string;
  listId: string;
  taskText: string;
  userId: string;
  startedBy: string | null;
  startedAt: number | null;
  completedAt: number;
  durationSeconds: number | null;
  estimatedMinutes: number | null;
  timeZone: string | null;
  source: CompletionSource;
}

export interface TaskCompletionStats {
  count: number;
  timedCount: number;
  averageSeconds: number | null;
  medianSeconds: number | null;
  lastDurationSeconds: number | null;
  estimatedMinutes: number | null;
  entries: TaskCompletionEntry[];
}

/** Explicit done-state payload for POST /api/v1/todos/:id/completed */
export const SetTodoCompletedSchema = v.object({
  completed: v.boolean(),
  subtaskAction: v.optional(SubtaskCompletionActionSchema),
  completedAt: v.optional(v.number()),
  expectedReminderAt: v.optional(v.nullable(v.number())),
  baseFields: v.optional(SetTodoCompletedBaseFieldsSchema),
  source: v.optional(CompletionSourceSchema),
  opId: v.optional(v.string()),
});

export type SetTodoCompletedInput = v.InferOutput<typeof SetTodoCompletedSchema>;

export const CreateListSchema = v.object({
  name: v.pipe(v.string(), v.minLength(1, 'List name cannot be empty')),
  category: v.optional(v.nullable(v.string())),
  isWishlist: v.optional(v.boolean()),
  hideClaimsFromOwner: v.optional(v.boolean()),
});

export type CreateListInput = v.InferOutput<typeof CreateListSchema>;

export const UpdateListSchema = v.object({
  name: v.optional(v.pipe(v.string(), v.minLength(1))),
  category: v.optional(v.nullable(v.string())),
  isWishlist: v.optional(v.boolean()),
  hideClaimsFromOwner: v.optional(v.boolean()),
});

export type UpdateListInput = v.InferOutput<typeof UpdateListSchema>;

export const ClaimWishlistItemSchema = v.object({
  name: v.optional(v.nullable(v.string())),
});

export type ClaimWishlistItemInput = v.InferOutput<typeof ClaimWishlistItemSchema>;

export const UnfurlWishlistUrlSchema = v.object({
  url: v.pipe(v.string(), v.trim(), v.minLength(1, 'URL is required'), v.maxLength(2048)),
});

export type UnfurlWishlistUrlInput = v.InferOutput<typeof UnfurlWishlistUrlSchema>;

export interface UnfurlWishlistResult {
  ok: boolean;
  partial?: boolean;
  blocked?: boolean;
  url?: string;
  domain?: string;
  title?: string | null;
  imageUrl?: string | null;
  price?: string | null;
  notes?: string | null;
}

export const UpdateShareModeSchema = v.object({
  shareMode: ShareModeSchema,
});

export type UpdateShareModeInput = v.InferOutput<typeof UpdateShareModeSchema>;

export const UpdateSharedListPreferencesSchema = v.object({
  notificationsMuted: v.boolean(),
});

export type UpdateSharedListPreferencesInput = v.InferOutput<
  typeof UpdateSharedListPreferencesSchema
>;

export const RegisterDeviceTokenSchema = v.object({
  token: v.pipe(v.string(), v.minLength(1, 'Push token is required')),
  platform: v.pipe(v.string(), v.minLength(1, 'Platform is required')),
  channel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(64)))),
  runtimeVersion: v.optional(
    v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(128))),
  ),
  appVersion: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(64)))),
  buildVersion: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1)))),
  deviceId: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(128)))),
});

export type RegisterDeviceTokenInput = v.InferOutput<typeof RegisterDeviceTokenSchema>;

export const NotifyMobileUpdateSchema = v.pipe(
  v.object({
    kind: v.picklist(['ota', 'native_build']),
    platform: v.optional(v.picklist(['android', 'ios']), 'android'),
    channel: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(64)),
    runtimeVersion: v.optional(
      v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(128))),
    ),
    updateId: v.optional(
      v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(128))),
    ),
    appVersion: v.optional(
      v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(64))),
    ),
    buildVersion: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1)))),
    /**
     * Runtimes that are receiving a separate OTA push in the same run. Native build
     * pushes skip devices on these runtimes so a device never gets two pushes.
     */
    excludeRuntimeVersions: v.optional(
      v.nullable(
        v.pipe(
          v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(128))),
          v.maxLength(8),
        ),
      ),
    ),
    /**
     * Explicit override to bypass the quiet-hours delivery window for critical
     * security or hotfix notifications.
     */
    urgent: v.optional(v.boolean(), false),
    downloadUrl: v.optional(
      v.nullable(
        v.pipe(
          v.string(),
          v.trim(),
          v.minLength(1),
          v.maxLength(1024),
          v.check(
            (value) => isAllowedUpdateDownloadUrl(value) || isAllowedIosUpdateUrl(value),
            'downloadUrl must be an https:// URL on an allowed download host',
          ),
        ),
      ),
    ),
  }),
  v.forward(
    v.check(
      (input) =>
        !input.downloadUrl ||
        (input.platform === 'ios'
          ? isAllowedIosUpdateUrl(input.downloadUrl)
          : isAllowedUpdateDownloadUrl(input.downloadUrl)),
      'downloadUrl is not allowed for the target platform',
    ),
    ['downloadUrl'],
  ),
);

export type NotifyMobileUpdateInput = v.InferOutput<typeof NotifyMobileUpdateSchema>;

export const SetCompletionDurationSchema = v.object({
  durationMinutes: v.pipe(
    v.number(),
    v.integer('durationMinutes must be an integer'),
    v.minValue(1, 'durationMinutes must be at least 1'),
    v.maxValue(720, 'durationMinutes must be 720 or less'),
  ),
});

export type SetCompletionDurationInput = v.InferOutput<typeof SetCompletionDurationSchema>;

export const UpdateCompletionDurationSchema = v.object({
  durationMinutes: v.nullable(
    v.pipe(
      v.number(),
      v.integer('durationMinutes must be an integer'),
      v.minValue(1, 'durationMinutes must be at least 1'),
      v.maxValue(720, 'durationMinutes must be 720 or less'),
    ),
  ),
});

export type UpdateCompletionDurationInput = v.InferOutput<typeof UpdateCompletionDurationSchema>;

export const UndoRepeatSchema = v.object({
  completionId: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(128))),
  baseFields: v.optional(UndoRepeatBaseFieldsSchema),
});

export type UndoRepeatInput = v.InferOutput<typeof UndoRepeatSchema>;

export const ReorderTodosSchema = v.object({
  listId: v.pipe(v.string(), v.trim(), v.minLength(1, 'List ID is required')),
  parentId: v.optional(v.nullable(v.string())),
  orderedIds: v.pipe(
    v.array(v.pipe(v.string(), v.trim(), v.minLength(1))),
    v.minLength(1, 'At least one task ID is required'),
  ),
});

export type ReorderTodosInput = v.InferOutput<typeof ReorderTodosSchema>;

export const OverdueRescheduleTargetSchema = v.picklist(
  ['today', 'tomorrow'],
  'target must be "today" or "tomorrow"',
);

export const RescheduleOverdueSchema = v.object({
  target: OverdueRescheduleTargetSchema,
  timeZone: v.optional(v.nullable(v.string())),
  listId: v.optional(v.nullable(v.string())),
});

export type RescheduleOverdueInput = v.InferOutput<typeof RescheduleOverdueSchema>;

export const BATCH_TODO_MAX_IDS = 100;

const BatchTodoIdsSchema = v.pipe(
  v.array(v.pipe(v.string(), v.minLength(1))),
  v.minLength(1, 'At least one task ID is required'),
  v.maxLength(BATCH_TODO_MAX_IDS, `At most ${BATCH_TODO_MAX_IDS} task IDs are allowed`),
);

export const BatchTodoActionSchema = v.variant('action', [
  v.object({
    action: v.literal('complete'),
    ids: BatchTodoIdsSchema,
    completed: v.optional(v.boolean()),
    subtaskAction: v.optional(SubtaskCompletionActionSchema),
    source: v.optional(CompletionSourceSchema),
  }),
  v.object({
    action: v.literal('reschedule'),
    ids: BatchTodoIdsSchema,
    reminderAt: v.nullable(v.pipe(v.number(), v.finite())),
    updateRecurrenceAnchor: v.optional(v.boolean()),
  }),
  v.object({
    action: v.literal('move'),
    ids: BatchTodoIdsSchema,
    targetListId: v.pipe(v.string(), v.minLength(1, 'Target list ID is required')),
  }),
  v.object({
    action: v.literal('delete'),
    ids: BatchTodoIdsSchema,
  }),
]);

export type BatchTodoActionInput = v.InferOutput<typeof BatchTodoActionSchema>;

export type BatchTodoSkipReason =
  | 'not_found'
  | 'forbidden'
  | 'list_archived'
  | 'already_in_list'
  | 'subtask_cannot_move_independently'
  | 'subtask_cannot_be_rescheduled'
  | 'destination_list_full'
  | 'bad_request';

export type BatchTodoSkippedItem = {
  id: string;
  reason: BatchTodoSkipReason;
};

export type BatchOpenSubtasksConflict = {
  id: string;
  text: string;
  openSubtaskCount: number;
  pendingDeleteCount: number;
};

export interface BatchTodoResponse {
  success: boolean;
  action: 'complete' | 'reschedule' | 'move' | 'delete';
  updatedListIds: string[];
  completedIds?: string[];
  rescheduledIds?: string[];
  alreadyCompletedIds?: string[];
  openSubtasksConflicts?: BatchOpenSubtasksConflict[];
  movedIds?: string[];
  deletedIds?: string[];
  requestedIds?: string[];
  alreadyRequestedIds?: string[];
  skipped: BatchTodoSkippedItem[];
}

export const DecideDeleteRequestSchema = v.object({
  decision: v.picklist(['approve', 'decline'], 'decision must be "approve" or "decline"'),
});

export type DecideDeleteRequestInput = v.InferOutput<typeof DecideDeleteRequestSchema>;

export const DisplayNameSuggestionActionSchema = v.object({
  action: v.picklist(['accept', 'dismiss'], 'action must be accept or dismiss'),
});

export type DisplayNameSuggestionActionInput = v.InferOutput<
  typeof DisplayNameSuggestionActionSchema
>;

export const UpdateTimeZoneSchema = v.object({
  timeZone: v.pipe(
    v.string('Invalid time zone'),
    v.check((value) => isValidTimeZone(value), 'Invalid time zone'),
  ),
  onlyIfUnset: v.optional(v.boolean()),
});

export type UpdateTimeZoneInput = v.InferOutput<typeof UpdateTimeZoneSchema>;

const SettingsBoolSchema = v.union([
  v.boolean(),
  v.literal('true'),
  v.literal('false'),
  v.literal(1),
  v.literal(0),
]);

export const UpdateSettingsSchema = v.object({
  emailEnabled: v.optional(v.nullable(SettingsBoolSchema)),
  smsEnabled: v.optional(v.nullable(SettingsBoolSchema)),
  phoneNumber: v.optional(v.nullable(v.string())),
  phoneCarrier: v.optional(v.nullable(v.string())),
  discordWebhookUrl: v.optional(v.nullable(v.string())),
  displayName: v.optional(v.nullable(v.string())),
  archiveSuggestionsEnabled: v.optional(v.nullable(SettingsBoolSchema)),
  snoozeMinutes: v.optional(
    v.nullable(
      v.custom<number>(
        (value) => isValidReminderSnoozeMinutes(value),
        'Snooze duration must be a whole number of minutes between 1 and 1,440',
      ),
    ),
  ),
});

export type UpdateSettingsInput = v.InferOutput<typeof UpdateSettingsSchema>;

export const SessionBodySchema = v.object({
  sessionId: v.optional(
    v.nullable(
      v.pipe(
        v.string(),
        v.transform((value) => {
          const trimmed = value.trim();
          return trimmed.length > 0 ? trimmed : null;
        }),
      ),
    ),
  ),
});

export type SessionBodyInput = v.InferOutput<typeof SessionBodySchema>;

export const UnregisterDeviceTokenSchema = v.object({
  token: v.optional(v.nullable(v.string())),
  userId: v.optional(v.nullable(v.string())),
  allAccounts: v.optional(v.nullable(v.boolean())),
});

export type UnregisterDeviceTokenInput = v.InferOutput<typeof UnregisterDeviceTokenSchema>;

export const DevTestLoginSchema = v.object({
  userId: v.optional(
    v.pipe(
      v.string('Invalid test user ID: ID cannot be empty'),
      v.trim(),
      v.minLength(1, 'Invalid test user ID: ID cannot be empty'),
      v.check(
        (id) => id !== 'guest' && !id.startsWith('guest_'),
        'Invalid test user ID: guest IDs cannot be used for authenticated sessions',
      ),
    ),
  ),
  email: v.optional(
    v.pipe(
      v.string('Invalid test email: must be a valid email address'),
      v.trim(),
      v.check((val) => val.includes('@'), 'Invalid test email: must be a valid email address'),
    ),
  ),
  displayName: v.optional(v.nullable(v.string())),
});

export type DevTestLoginInput = v.InferOutput<typeof DevTestLoginSchema>;

export * from './categories';

export * from './changelog';
export * from './global-search';
export * from './google-tasks';
export * from './smart-views';

export * from './deep-link';

export * from './draft-recovery';

export * from './list-archive';

export * from './list-permissions';

export * from './mcp';

export * from './mobile-ux';

export * from './mobile-version';

export * from './offline-outbox';

export * from './phone-carriers';

export * from './recurrence';

export * from './reminder-notifications';

export * from './reminder-time';

export * from './sync-events';

export * from './task-sort';

export * from './task-priority-drag';

export * from './task-progress';

export * from './task-sections';

export * from './time-zone';

export * from './time-stats';

export * from './time-tracking';

export * from './todo-completed';

export * from './wear-snapshot';

export * from './wear-version';

export * from './widget-snapshot';

export * from './native-update';

export * from './api-endpoints';

export * from './wishlist-html';

export * from './wishlist-store';

export * from './wishlist-url';

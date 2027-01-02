import { href } from 'react-router';
import { getFormString, type ListActionContext } from './context';
import { redirect } from './context';
import {
  deleteRequestActivitySummary,
  listActivityForOwner,
} from '@synx/backend/services/list-activity.server';
import {
  normalizeGuestEstimateMinutes,
  normalizeGuestStartedAt,
  prepareGuestMigrationCompletions,
  prepareGuestMigrationTodos,
  resolveImportedListTitle,
} from '@synx/backend/services/guest-migration';
import {
  sanitizeDisplayNameInput,
  setUserTimeZoneWithResult,
} from '@synx/backend/services/user-profile.server';
import {
  acceptSuggestedDisplayName,
  dismissSuggestedDisplayName,
} from '@synx/backend/services/provider-profile.server';
import { removeSharedListAccess } from '@synx/backend/services/shared-lists.server';
import {
  approvePendingDelete,
  declinePendingDelete,
} from '@synx/backend/services/pending-deletes.server';
import { isRecurring } from '@synx/shared';
import {
  MAX_LIST_NAME_LENGTH,
  MAX_TASKS_PER_LIST,
  MAX_TASK_TEXT_LENGTH,
  normalizeOptionalCategory,
  phoneSettingsError,
} from '@synx/shared/write-limits';
import { prepareBumpListRevision, type Todo } from '@synx/backend/services/to-do-manager';
import {
  broadcastListDeleted,
  broadcastListUpdate,
  broadcastUserEvent,
  getListCollaboratorUserIds,
} from '@synx/backend/services/list-sync-broadcast.server';

export async function handleListActivity(ctx: ListActionContext) {
  const { isLoggedIn, formData, activeListId, db, userId } = ctx;
  if (!isLoggedIn) {
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }
  const listId = getFormString(formData, 'listId') || activeListId;
  const beforeRaw = formData.get('before');
  const before =
    typeof beforeRaw === 'string' && beforeRaw !== '' && Number.isFinite(Number(beforeRaw))
      ? Number(beforeRaw)
      : null;
  const result = await listActivityForOwner(db, listId, userId, { limit: 50, before });
  if (result.kind === 'not_found') {
    return Response.json({ error: result.error }, { status: 404 });
  }
  if (result.kind === 'forbidden') {
    return Response.json({ error: result.error }, { status: 403 });
  }
  return Response.json({ success: true, entries: result.entries, listName: result.listName });
}

function parseOptionalGuestCompletions(formData: FormData): unknown[] {
  const rawCompletions = getFormString(formData, 'guestCompletions');
  if (!rawCompletions) return [];
  try {
    const parsed: unknown = JSON.parse(rawCompletions);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.warn('Ignoring malformed guestCompletions payload during migration:', e);
    return [];
  }
}

function prepareGuestTodoInsert(
  db: D1Database,
  params: {
    todo: Partial<Todo> & { text: string };
    todoId: string;
    listId: string;
    parentId: string | null;
    userId: string;
    sortOrder: number;
    nowMs: number;
  },
): D1PreparedStatement {
  const { todo, todoId, listId, parentId, userId, sortOrder, nowMs } = params;
  const recurrence = todo.recurrence || 'none';
  const recurrenceAnchorAt =
    isRecurring(recurrence) && todo.reminderAt != null
      ? (todo.recurrenceAnchorAt ?? todo.reminderAt)
      : null;
  const durationMinutes = normalizeGuestEstimateMinutes(todo.durationMinutes);
  const startedAt = normalizeGuestStartedAt(todo.startedAt, Boolean(todo.completed), nowMs);
  const startedBy = startedAt !== null ? userId : null;
  return db
    .prepare(
      `INSERT INTO todos (
        id, list_id, text, completed, created_at, priority, reminder_at, reminder_sent,
        reminder_user_id, parent_id, recurrence, recurrence_anchor_at, duration_minutes,
        started_at, started_by, created_by, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      todoId,
      listId,
      todo.text.slice(0, MAX_TASK_TEXT_LENGTH),
      todo.completed ? 1 : 0,
      todo.createdAt || nowMs,
      todo.priority && todo.priority !== 'none' ? todo.priority : null,
      todo.reminderAt ?? null,
      todo.reminderSent ? 1 : todo.reminderAt ? 0 : null,
      todo.reminderAt ? userId : null,
      parentId,
      recurrence,
      recurrenceAnchorAt,
      durationMinutes,
      startedAt,
      startedBy,
      userId,
      sortOrder,
    );
}

function prepareGuestCompletionInsert(
  db: D1Database,
  completion: ReturnType<typeof prepareGuestMigrationCompletions>[number],
  userId: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO task_completions (
        id, todo_id, list_id, task_text, user_id, started_by, started_at,
        completed_at, duration_seconds, estimated_minutes, time_zone, source, op_id, voided_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'web', ?, NULL
      WHERE NOT EXISTS (
        SELECT 1 FROM task_completions
        WHERE todo_id = ?
          AND COALESCE(started_by, user_id) = ?
          AND completed_at = ?
          AND voided_at IS NULL
      )`,
    )
    .bind(
      completion.id,
      completion.todoId,
      completion.listId,
      completion.taskText,
      userId,
      completion.startedAt !== null ? userId : null,
      completion.startedAt,
      completion.completedAt,
      completion.durationSeconds,
      completion.estimatedMinutes,
      completion.timeZone,
      completion.opId,
      completion.todoId,
      userId,
      completion.completedAt,
    );
}

async function runBatchedStatements(
  db: D1Database,
  statements: D1PreparedStatement[],
  trailingStatement?: D1PreparedStatement,
): Promise<void> {
  const BATCH_SIZE = 50;
  if (statements.length === 0) {
    if (trailingStatement) await db.batch([trailingStatement]);
    return;
  }
  for (let i = 0; i < statements.length; i += BATCH_SIZE) {
    const chunk = statements.slice(i, i + BATCH_SIZE);
    if (trailingStatement && i + BATCH_SIZE >= statements.length) {
      chunk.push(trailingStatement);
    }
    await db.batch(chunk);
  }
}

export async function handleMigrateGuestLists(ctx: ListActionContext) {
  const { isLoggedIn, formData, db, userId, env, waitUntil, actorClientId } = ctx;
  const importedIds: string[] = [];
  if (isLoggedIn) {
    const rawLists = getFormString(formData, 'guestLists');
    if (rawLists) {
      try {
        const parsedLists: unknown = JSON.parse(rawLists);
        const guestLists = Array.isArray(parsedLists)
          ? parsedLists.filter(
              (
                item,
              ): item is {
                id?: unknown;
                name?: unknown;
                created_at?: unknown;
                category?: unknown;
                todos?: unknown[];
              } => typeof item === 'object' && item !== null,
            )
          : [];
        const rawCompletions = parseOptionalGuestCompletions(formData);
        const { results: existingRows } = await db
          .prepare('SELECT name FROM lists WHERE owner_id = ?')
          .bind(userId)
          .all<{ name: string }>();
        const takenTitles = (existingRows || []).map((r) => r.name);
        const nowMs = Date.now();

        for (const gList of guestLists) {
          const guestListId = typeof gList.id === 'string' ? gList.id : '';
          const rawName = (typeof gList.name === 'string' ? gList.name : 'My Tasks').trim();
          const todos = (Array.isArray(gList.todos) ? gList.todos : [])
            .filter(
              (todo): todo is Partial<Todo> & { text: string } =>
                typeof todo === 'object' &&
                todo !== null &&
                'text' in todo &&
                typeof todo.text === 'string' &&
                todo.text.trim().length > 0,
            )
            .slice(0, MAX_TASKS_PER_LIST);
          if ((rawName || 'My Tasks') === 'My Tasks' && todos.length === 0) {
            if (guestListId) importedIds.push(guestListId);
            continue;
          }

          const listName = resolveImportedListTitle(
            rawName || 'My Tasks',
            takenTitles,
            MAX_LIST_NAME_LENGTH,
          );
          takenTitles.push(listName);
          const category = normalizeOptionalCategory(gList.category);

          const newListId = crypto.randomUUID();
          await db
            .prepare(
              'INSERT INTO lists (id, name, owner_id, created_at, expiration_ttl, category) VALUES (?, ?, ?, ?, NULL, ?)',
            )
            .bind(newListId, listName, userId, Number(gList.created_at) || nowMs, category)
            .run();

          // Fresh ids parents-first (no nested/dangling subtasks) inserted in batches.
          const prepared = prepareGuestMigrationTodos(todos);
          const todoIdMap = new Map<string, string>();
          const todoTextByGuestId = new Map<string, string>();
          const statements: D1PreparedStatement[] = prepared.map(
            ({ todo, id: todoId, parentId: mappedParentId }, index) => {
              if (typeof todo.id === 'string' && todo.id.trim()) {
                todoIdMap.set(todo.id.trim(), todoId);
                todoTextByGuestId.set(todo.id.trim(), todo.text);
              }
              const sortOrder =
                typeof todo.sortOrder === 'number' && Number.isFinite(todo.sortOrder)
                  ? Math.round(todo.sortOrder)
                  : index;
              return prepareGuestTodoInsert(db, {
                todo,
                todoId,
                listId: newListId,
                parentId: mappedParentId,
                userId,
                sortOrder,
                nowMs,
              });
            },
          );
          await runBatchedStatements(
            db,
            statements,
            prepareBumpListRevision(db, newListId, { onlyIfPreviousChanged: true }),
          );

          if (rawCompletions.length > 0 && todoIdMap.size > 0) {
            const preparedCompletions = prepareGuestMigrationCompletions({
              rawCompletions,
              userId,
              listId: newListId,
              todoIdMap,
              todoTextByGuestId,
              nowMs,
            });
            const completionStatements = preparedCompletions.map((c) =>
              prepareGuestCompletionInsert(db, c, userId),
            );
            await runBatchedStatements(db, completionStatements);
          }

          if (guestListId) {
            importedIds.push(guestListId);
          }
        }
      } catch (e) {
        console.error('Failed to migrate guest lists to D1:', e);
        return Response.json(
          {
            success: false,
            importedIds,
            error: "Couldn't import your guest lists. Please try again.",
          },
          { status: 500 },
        );
      }
    }
  }
  if (importedIds.length > 0) {
    broadcastUserEvent({ waitUntil }, env, userId, {
      type: 'lists_changed',
      reason: 'guest_lists_imported',
      actorClientId,
    });
  }
  return Response.json({ success: true, importedIds });
}

export async function handleSetTimeZone(ctx: ListActionContext) {
  const { isLoggedIn, db, userId, email, formData, env, waitUntil, actorClientId } = ctx;
  if (!isLoggedIn) {
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }
  const { timeZone: stored, changed } = await setUserTimeZoneWithResult(
    db,
    userId,
    email,
    formData.get('timeZone'),
    { onlyIfUnset: false },
  );
  if (!stored) {
    return Response.json({ error: 'Invalid time zone' }, { status: 400 });
  }
  if (changed) {
    broadcastUserEvent({ waitUntil }, env, userId, {
      type: 'user_settings_changed',
      scope: 'account',
      actorClientId,
    });
  }
  return Response.json({ success: true, timeZone: stored });
}

export async function handleInitTimeZone(ctx: ListActionContext) {
  const { isLoggedIn, db, userId, email, formData, env, waitUntil, actorClientId } = ctx;
  if (!isLoggedIn) {
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }
  const { timeZone: stored, changed } = await setUserTimeZoneWithResult(
    db,
    userId,
    email,
    formData.get('timeZone'),
    { onlyIfUnset: true },
  );
  if (!stored) {
    return Response.json({ error: 'Invalid time zone' }, { status: 400 });
  }
  if (changed) {
    broadcastUserEvent({ waitUntil }, env, userId, {
      type: 'user_settings_changed',
      scope: 'account',
      actorClientId,
    });
  }
  return Response.json({ success: true, timeZone: stored });
}

export async function handleAcceptSuggestedDisplayName(ctx: ListActionContext) {
  const { isLoggedIn, db, userId, env, waitUntil, actorClientId } = ctx;
  if (!isLoggedIn) {
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }
  const saved = await acceptSuggestedDisplayName(db, userId);
  if (saved) {
    broadcastUserEvent({ waitUntil }, env, userId, {
      type: 'user_settings_changed',
      scope: 'account',
      actorClientId,
    });
  }
  return Response.json({ success: saved });
}

export async function handleDismissSuggestedDisplayName(ctx: ListActionContext) {
  const { isLoggedIn, db, userId, env, waitUntil, actorClientId } = ctx;
  if (!isLoggedIn) {
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }
  await dismissSuggestedDisplayName(db, userId);
  broadcastUserEvent({ waitUntil }, env, userId, {
    type: 'user_settings_changed',
    scope: 'account',
    actorClientId,
  });
  return Response.json({ success: true });
}

export async function handleSetArchiveSuggestions(ctx: ListActionContext) {
  const { isLoggedIn, db, userId, email, formData, env, waitUntil, actorClientId } = ctx;
  if (!isLoggedIn) {
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }
  const enabled = formData.get('enabled') !== 'false';
  await db
    .prepare(
      `INSERT INTO user_settings (user_id, email, archive_suggestions_enabled)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         archive_suggestions_enabled = excluded.archive_suggestions_enabled`,
    )
    .bind(userId, email || '', enabled ? 1 : 0)
    .run();
  broadcastUserEvent({ waitUntil }, env, userId, {
    type: 'user_settings_changed',
    scope: 'tasks',
    actorClientId,
  });
  return Response.json({ success: true, archiveSuggestionsEnabled: enabled });
}

export async function handleUpdateSettings(ctx: ListActionContext) {
  const { isLoggedIn, formData, db, userId, email, env, waitUntil, actorClientId } = ctx;
  if (!isLoggedIn) {
    return Response.json(
      { error: 'Sign in required to configure notification settings' },
      { status: 401 },
    );
  }

  const emailEnabled = formData.get('emailEnabled') === 'true';
  const smsEnabled = formData.get('smsEnabled') === 'true';
  const phoneNumber = getFormString(formData, 'phoneNumber');
  const phoneCarrier = getFormString(formData, 'phoneCarrier');
  const discordWebhookUrlRaw = getFormString(formData, 'discordWebhookUrl');
  const discordWebhookUrl = discordWebhookUrlRaw.trim();
  const displayName = sanitizeDisplayNameInput(formData.get('displayName'));

  const phoneError = phoneSettingsError(phoneNumber.trim(), phoneCarrier.trim());
  if (phoneError) {
    return Response.json({ error: phoneError }, { status: 400 });
  }

  if (discordWebhookUrl) {
    const DISCORD_WEBHOOK_REGEX =
      /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/i;
    if (!DISCORD_WEBHOOK_REGEX.test(discordWebhookUrl)) {
      return Response.json({ error: 'Invalid Discord Webhook URL format' }, { status: 400 });
    }
  }

  try {
    await db
      .prepare(
        `INSERT INTO user_settings (user_id, email, email_enabled, sms_enabled, phone_number, phone_carrier, discord_webhook_url, display_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         email = excluded.email,
         email_enabled = excluded.email_enabled,
         sms_enabled = excluded.sms_enabled,
         phone_number = excluded.phone_number,
         phone_carrier = excluded.phone_carrier,
         discord_webhook_url = excluded.discord_webhook_url,
         display_name = excluded.display_name`,
      )
      .bind(
        userId,
        email || '',
        emailEnabled ? 1 : 0,
        smsEnabled ? 1 : 0,
        phoneNumber.trim(),
        phoneCarrier.trim(),
        discordWebhookUrl,
        displayName,
      )
      .run();
  } catch (e) {
    console.error('Failed to update settings in database:', e);
    return Response.json({ error: 'Failed to update settings' }, { status: 500 });
  }

  broadcastUserEvent({ waitUntil }, env, userId, {
    type: 'user_settings_changed',
    scope: 'all',
    actorClientId,
  });

  return Response.json({ success: true });
}

export async function handleRemoveSharedList(ctx: ListActionContext) {
  const { isLoggedIn, formData, db, userId, activeListId, env, waitUntil, actorClientId } = ctx;
  if (!isLoggedIn) {
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }
  const listId = getFormString(formData, 'listId');
  if (!listId) {
    return Response.json({ error: 'List ID is required' }, { status: 400 });
  }
  const removed = await removeSharedListAccess(db, userId, listId);
  if (removed) {
    broadcastUserEvent({ waitUntil }, env, userId, {
      type: 'lists_changed',
      listId,
      reason: 'shared_list_removed',
      actorClientId,
    });
  }
  const remainingOwned = await db
    .prepare('SELECT id FROM lists WHERE owner_id = ? ORDER BY created_at ASC LIMIT 1')
    .bind(userId)
    .first<{ id: string }>();
  if (activeListId === listId) {
    return redirect(remainingOwned?.id ? href('/:id', { id: remainingOwned.id }) : href('/'));
  }
  return Response.json({ success: true });
}

export async function handleApproveDeleteRequest(ctx: ListActionContext) {
  const {
    isLoggedIn,
    formData,
    db,
    userId,
    env,
    waitUntil,
    actorClientId,
    actorDeviceId,
    scheduleActivityLog,
    activeListId,
  } = ctx;
  if (!isLoggedIn) {
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }
  const requestId = getFormString(formData, 'requestId');
  if (!requestId) {
    return Response.json({ error: 'Request ID is required' }, { status: 400 });
  }
  const pendingMeta = await db
    .prepare(
      `SELECT p.list_id, p.target_type, p.target_id, l.share_mode, t.text AS target_label
       FROM pending_delete_requests p
       JOIN lists l ON l.id = p.list_id
       LEFT JOIN todos t ON t.id = p.target_id AND p.target_type = 'task'
       WHERE p.id = ?`,
    )
    .bind(requestId)
    .first<{
      list_id: string;
      target_type: 'task' | 'list' | 'clear_completed';
      target_id: string;
      share_mode: string | null;
      target_label: string | null;
    }>();

  const collaboratorUserIds =
    pendingMeta?.target_type === 'list'
      ? await getListCollaboratorUserIds(db, pendingMeta.list_id, pendingMeta.share_mode)
      : [];

  const result = await approvePendingDelete(db, requestId, userId, env, waitUntil);
  if (result.kind === 'not_found') {
    return Response.json({ error: result.error }, { status: 404 });
  }
  if (result.kind === 'forbidden') {
    return Response.json({ error: result.error }, { status: 403 });
  }
  scheduleActivityLog({
    listId: result.listId,
    taskId: pendingMeta?.target_type === 'task' ? pendingMeta.target_id : null,
    action: 'delete_approved',
    actorId: userId,
    isOwner: true,
    shareMode: pendingMeta?.share_mode,
    summary: deleteRequestActivitySummary(result.targetType, pendingMeta?.target_label),
  });
  if (result.targetType === 'list') {
    broadcastListDeleted({ waitUntil }, env, {
      listId: result.listId,
      ownerId: userId,
      collaboratorUserIds,
      actorClientId,
      actorDeviceId,
    });
  } else {
    broadcastListUpdate({ waitUntil }, env, {
      listId: result.listId,
      ownerId: userId,
      shareMode: pendingMeta?.share_mode,
      actorClientId,
      actorDeviceId,
      reason: 'delete_approved',
    });
  }
  broadcastUserEvent({ waitUntil }, env, userId, {
    type: 'delete_requests_changed',
    listId: result.listId,
    actorClientId,
  });
  if (result.targetType === 'list' && activeListId === result.listId) {
    const firstList = await db
      .prepare('SELECT id FROM lists WHERE owner_id = ? ORDER BY created_at ASC LIMIT 1')
      .bind(userId)
      .first<{ id: string }>();
    return redirect(firstList ? href('/:id', { id: firstList.id }) : href('/'));
  }
  return Response.json({ success: true, approved: true });
}

export async function handleDeclineDeleteRequest(ctx: ListActionContext) {
  const {
    isLoggedIn,
    formData,
    db,
    userId,
    env,
    waitUntil,
    actorClientId,
    actorDeviceId,
    scheduleActivityLog,
  } = ctx;
  if (!isLoggedIn) {
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }
  const requestId = getFormString(formData, 'requestId');
  if (!requestId) {
    return Response.json({ error: 'Request ID is required' }, { status: 400 });
  }
  const pendingMeta = await db
    .prepare(
      `SELECT p.list_id, p.target_type, p.target_id, l.share_mode, t.text AS target_label
       FROM pending_delete_requests p
       JOIN lists l ON l.id = p.list_id
       LEFT JOIN todos t ON t.id = p.target_id AND p.target_type = 'task'
       WHERE p.id = ?`,
    )
    .bind(requestId)
    .first<{
      list_id: string;
      target_type: 'task' | 'list' | 'clear_completed';
      target_id: string;
      share_mode: string | null;
      target_label: string | null;
    }>();

  const result = await declinePendingDelete(db, requestId, userId);
  if (result.kind === 'not_found') {
    return Response.json({ error: result.error }, { status: 404 });
  }
  if (result.kind === 'forbidden') {
    return Response.json({ error: result.error }, { status: 403 });
  }
  scheduleActivityLog({
    listId: result.listId,
    taskId: pendingMeta?.target_type === 'task' ? pendingMeta.target_id : null,
    action: 'delete_declined',
    actorId: userId,
    isOwner: true,
    shareMode: pendingMeta?.share_mode,
    summary: pendingMeta
      ? deleteRequestActivitySummary(pendingMeta.target_type, pendingMeta.target_label)
      : undefined,
  });
  broadcastListUpdate({ waitUntil }, env, {
    listId: result.listId,
    ownerId: userId,
    shareMode: pendingMeta?.share_mode,
    actorClientId,
    actorDeviceId,
    reason: 'delete_declined',
  });
  broadcastUserEvent({ waitUntil }, env, userId, {
    type: 'delete_requests_changed',
    listId: result.listId,
    actorClientId,
  });
  return Response.json({ success: true, declined: true });
}

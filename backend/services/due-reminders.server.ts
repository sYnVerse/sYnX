import { REMINDER_NOTIFICATION_CATEGORY, reminderNotificationIdentifier } from '@synx/shared';

/** A due reminder joined with the settings of the user it goes to. */
export interface DueReminderRow {
  id: string;
  listId: string;
  text: string;
  reminderAt: number;
  recurrence?: string | null;
  userId: string;
  listName: string | null;
  email: string | null;
  emailEnabled: number | boolean | null;
  smsEnabled: number | boolean | null;
  phoneNumber: string | null;
  phoneCarrier: string | null;
  discordWebhookUrl: string | null;
}

/**
 * Marks due reminders as handled only when zero eligible non-archived,
 * non-muted recipients remain so reminders that came due while archived are
 * not delivered late after unarchive without suppressing other collaborators.
 */
export async function suppressDueRemindersForArchivedRecipients(
  db: D1Database,
  now: number,
): Promise<number> {
  const result = await db
    .prepare(
      `UPDATE todos
       SET reminder_sent = 1
       WHERE completed = 0
         AND reminder_at IS NOT NULL
         AND (reminder_sent IS NULL OR reminder_sent = 0)
         AND reminder_at <= ?
         AND NOT EXISTS (
           SELECT 1
           FROM lists l
           LEFT JOIN list_archives la
             ON la.list_id = l.id
            AND la.user_id = COALESCE(todos.reminder_user_id, l.owner_id)
           LEFT JOIN shared_list_access sla_mute
             ON sla_mute.list_id = l.id
            AND sla_mute.user_id = COALESCE(todos.reminder_user_id, l.owner_id)
           WHERE l.id = todos.list_id
             AND la.list_id IS NULL
             AND (COALESCE(todos.reminder_user_id, l.owner_id) = l.owner_id OR COALESCE(sla_mute.notifications_muted, 0) = 0)
         )
         AND NOT EXISTS (
           SELECT 1
           FROM lists l
           LEFT JOIN list_archives la
             ON la.list_id = l.id
            AND la.user_id = l.owner_id
           WHERE l.id = todos.list_id
             AND l.share_mode = 'public_edit'
             AND la.list_id IS NULL
         )
         AND NOT EXISTS (
           SELECT 1
           FROM lists l
           JOIN shared_list_access sla
             ON sla.list_id = l.id
            AND sla.notifications_muted = 0
           LEFT JOIN list_archives la
             ON la.list_id = l.id
            AND la.user_id = sla.user_id
           WHERE l.id = todos.list_id
             AND l.share_mode = 'public_edit'
             AND la.list_id IS NULL
         )`,
    )
    .bind(now)
    .run();
  return result.meta?.changes ?? 0;
}

/**
 * Unsent reminders on open tasks that are due at `now`, with each eligible
 * recipient's notification settings. Always includes reminder_user_id (falling
 * back to the list owner). On public_edit lists, also fans out to the list
 * owner and all non-muted collaborators in shared_list_access (deduped).
 * Reminders are excluded only for recipients who archived that list.
 */
export async function getDueReminderRecipients(
  db: D1Database,
  now: number,
): Promise<DueReminderRow[]> {
  const { results } = await db
    .prepare(`
    WITH due_todos AS (
      SELECT
        t.id, t.list_id, t.text, t.reminder_at, t.recurrence, t.reminder_user_id,
        l.owner_id, l.name as list_name, l.share_mode
      FROM todos t
      JOIN lists l ON t.list_id = l.id
      WHERE t.completed = 0
        AND t.reminder_at IS NOT NULL
        AND (t.reminder_sent IS NULL OR t.reminder_sent = 0)
        AND t.reminder_at <= ?
    ),
    recipients AS (
      SELECT id AS todo_id, COALESCE(reminder_user_id, owner_id) AS user_id
      FROM due_todos
      UNION
      SELECT id AS todo_id, owner_id AS user_id
      FROM due_todos
      WHERE share_mode = 'public_edit'
      UNION
      SELECT dt.id AS todo_id, sla.user_id AS user_id
      FROM due_todos dt
      JOIN shared_list_access sla
        ON sla.list_id = dt.list_id
       AND sla.notifications_muted = 0
      WHERE dt.share_mode = 'public_edit'
    )
    SELECT
      dt.id, dt.list_id as listId, dt.text, dt.reminder_at as reminderAt, dt.recurrence as recurrence,
      r.user_id as userId, dt.list_name as listName,
      s.email, s.email_enabled as emailEnabled, s.sms_enabled as smsEnabled,
      s.phone_number as phoneNumber, s.phone_carrier as phoneCarrier, s.discord_webhook_url as discordWebhookUrl
    FROM due_todos dt
    JOIN recipients r ON r.todo_id = dt.id
    LEFT JOIN user_settings s ON r.user_id = s.user_id
    LEFT JOIN list_archives la ON la.list_id = dt.list_id AND la.user_id = r.user_id
    LEFT JOIN shared_list_access sla_mute ON sla_mute.list_id = dt.list_id AND sla_mute.user_id = r.user_id
    WHERE la.list_id IS NULL
      AND (r.user_id = dt.owner_id OR COALESCE(sla_mute.notifications_muted, 0) = 0)
  `)
    .bind(now)
    .all<DueReminderRow>();
  return results || [];
}

/** Builds the FCM notification payload dispatched by the reminder cron. */
export function buildDueReminderFcmPayload(
  reminder: Pick<DueReminderRow, 'id' | 'listId' | 'userId' | 'text' | 'reminderAt' | 'recurrence'>,
  listTitle: string,
  categoryId: string = REMINDER_NOTIFICATION_CATEGORY,
) {
  return {
    title: listTitle,
    body: reminder.text,
    categoryId,
    data: {
      todoId: reminder.id,
      listId: reminder.listId,
      accountUserId: reminder.userId,
      reminderAt: String(reminder.reminderAt),
      tag: reminderNotificationIdentifier(reminder.id),
      ...(reminder.recurrence && reminder.recurrence !== 'none'
        ? { recurrence: reminder.recurrence }
        : {}),
    },
  };
}

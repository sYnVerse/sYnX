import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getAuthSettings } from '../../services/auth.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { providerProfileFields, syncProviderProfile } from '../../services/provider-profile.server';
import {
  resolveDisplayName,
  sanitizeDisplayNameInput,
  syncUserProfileOnSignIn,
} from '../../services/user-profile.server';
import {
  UpdateSettingsSchema,
  resolveReminderSnoozeMinutes,
  resolveSettingsUpdateScope,
} from '@synx/shared';
import { phoneSettingsError } from '@synx/shared/write-limits';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import { broadcastUserEvent, getRequestClientId } from '../../services/list-sync-broadcast.server';

interface UserSettingsRow {
  user_id: string;
  email: string | null;
  email_enabled: number | boolean | null;
  sms_enabled: number | boolean | null;
  phone_number: string | null;
  phone_carrier: string | null;
  discord_webhook_url: string | null;
  display_name: string | null;
  time_zone: string | null;
  avatar_url?: string | null;
  suggested_display_name?: string | null;
  display_name_suggestion_dismissed?: number | null;
  archive_suggestions_enabled?: number | boolean | null;
  snooze_minutes?: number | null;
}

function serializeSettingsResponse(
  user: { userId: string; email: string },
  row: UserSettingsRow | null | undefined,
) {
  return {
    userId: user.userId,
    email: user.email,
    displayName: resolveDisplayName(row?.display_name),
    /** True when the user has explicitly set a display name (not the default). */
    displayNameSet: Boolean(row?.display_name && String(row.display_name).trim()),
    emailEnabled: row ? Boolean(row.email_enabled) : false,
    smsEnabled: row ? Boolean(row.sms_enabled) : false,
    phoneNumber: row ? row.phone_number || '' : '',
    phoneCarrier: row ? row.phone_carrier || '' : '',
    discordWebhookUrl: row ? row.discord_webhook_url || '' : '',
    /** Home time zone (IANA) for repeating reminders, or null until a device sets it. */
    timeZone: row?.time_zone || null,
    /** Whether completed-list archive suggestions are enabled for this account. */
    archiveSuggestionsEnabled:
      row?.archive_suggestions_enabled === undefined || row?.archive_suggestions_enabled === null
        ? true
        : Boolean(row.archive_suggestions_enabled),
    /** Default notification snooze duration in minutes (null means 10 minutes). */
    snoozeMinutes: resolveReminderSnoozeMinutes(row?.snooze_minutes),
    /** Provider photo URL and suggested display name (null when unknown or not applicable). */
    ...providerProfileFields(row),
  };
}

export async function loader({ request, context }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await syncUserProfileOnSignIn(db, user.userId, user.email);
  // Throttled, best-effort provider photo / suggested name (never sets displayName).
  await syncProviderProfile(db, {
    userId: user.userId,
    email: user.email,
    accessToken: user.token,
    issuer: getAuthSettings(request, env).issuer,
    onProfileChanged: () => {
      broadcastUserEvent(getCloudflareContext(context).ctx, env, user.userId, {
        type: 'user_settings_changed',
        scope: 'account',
      });
    },
  });

  const row = await db
    .prepare('SELECT * FROM user_settings WHERE user_id = ?')
    .bind(user.userId)
    .first<UserSettingsRow>();

  return Response.json({ success: true, settings: serializeSettingsResponse(user, row) });
}

const DISCORD_WEBHOOK_REGEX =
  /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/i;

const NOTIFICATION_FIELD_KEYS = [
  'emailEnabled',
  'smsEnabled',
  'phoneNumber',
  'phoneCarrier',
  'discordWebhookUrl',
] as const;

interface ParsedNotificationFields {
  emailEnabled: boolean;
  smsEnabled: boolean;
  phoneNumber: string;
  phoneCarrier: string;
  discordWebhookUrl: string;
  displayName: string | null | undefined;
}

function parseBoolFlag(value: unknown): boolean {
  return value === true || value === 'true' || value === 1;
}

function validateNotificationSettings(
  body: Record<string, unknown>,
  hasDisplayNameField: boolean,
): { ok: true; data: ParsedNotificationFields } | { ok: false; response: Response } {
  const phoneNumber = typeof body.phoneNumber === 'string' ? body.phoneNumber.trim() : '';
  const phoneCarrier = typeof body.phoneCarrier === 'string' ? body.phoneCarrier.trim() : '';
  const discordWebhookUrl =
    typeof body.discordWebhookUrl === 'string' ? body.discordWebhookUrl.trim() : '';

  const phoneError = phoneSettingsError(phoneNumber, phoneCarrier);
  if (phoneError) {
    return { ok: false, response: Response.json({ error: phoneError }, { status: 400 }) };
  }
  if (discordWebhookUrl && !DISCORD_WEBHOOK_REGEX.test(discordWebhookUrl)) {
    return {
      ok: false,
      response: Response.json({ error: 'Invalid Discord Webhook URL format' }, { status: 400 }),
    };
  }

  return {
    ok: true,
    data: {
      emailEnabled: parseBoolFlag(body.emailEnabled),
      smsEnabled: parseBoolFlag(body.smsEnabled),
      phoneNumber,
      phoneCarrier,
      discordWebhookUrl,
      displayName: hasDisplayNameField ? sanitizeDisplayNameInput(body.displayName) : undefined,
    },
  };
}

function prepareUpsertNotificationSettings(
  db: D1Database,
  user: { userId: string; email: string },
  fields: ParsedNotificationFields,
  includeDisplayName: boolean,
): D1PreparedStatement {
  const baseBindings = [
    user.userId,
    user.email || '',
    fields.emailEnabled ? 1 : 0,
    fields.smsEnabled ? 1 : 0,
    fields.phoneNumber,
    fields.phoneCarrier,
    fields.discordWebhookUrl,
  ];
  if (includeDisplayName) {
    return db
      .prepare(
        `INSERT INTO user_settings (user_id, email, email_enabled, sms_enabled, phone_number, phone_carrier, discord_webhook_url, display_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           email_enabled = excluded.email_enabled,
           sms_enabled = excluded.sms_enabled,
           phone_number = excluded.phone_number,
           phone_carrier = excluded.phone_carrier,
           discord_webhook_url = excluded.discord_webhook_url,
           display_name = excluded.display_name`,
      )
      .bind(...baseBindings, fields.displayName);
  }
  return db
    .prepare(
      `INSERT INTO user_settings (user_id, email, email_enabled, sms_enabled, phone_number, phone_carrier, discord_webhook_url)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         email_enabled = excluded.email_enabled,
         sms_enabled = excluded.sms_enabled,
         phone_number = excluded.phone_number,
         phone_carrier = excluded.phone_carrier,
         discord_webhook_url = excluded.discord_webhook_url`,
    )
    .bind(...baseBindings);
}

function prepareOptionalPreferenceUpdates(
  db: D1Database,
  userId: string,
  options: {
    hasArchiveSuggestionsField: boolean;
    archiveSuggestionsEnabled: unknown;
    hasSnoozeMinutesField: boolean;
    snoozeMinutes: number | null | undefined;
  },
): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [];
  if (options.hasArchiveSuggestionsField) {
    stmts.push(
      db
        .prepare('UPDATE user_settings SET archive_suggestions_enabled = ? WHERE user_id = ?')
        .bind(parseBoolFlag(options.archiveSuggestionsEnabled) ? 1 : 0, userId),
    );
  }
  if (options.hasSnoozeMinutesField && options.snoozeMinutes !== undefined) {
    stmts.push(
      db
        .prepare('UPDATE user_settings SET snooze_minutes = ? WHERE user_id = ?')
        .bind(options.snoozeMinutes, userId),
    );
  }
  return stmts;
}

async function persistSettingsBatch(
  db: D1Database,
  params: {
    user: { userId: string; email: string };
    validatedFields: ParsedNotificationFields | null;
    hasDisplayNameField: boolean;
    hasArchiveSuggestionsField: boolean;
    archiveSuggestionsEnabled: unknown;
    hasSnoozeMinutesField: boolean;
    snoozeMinutes: number | null | undefined;
  },
): Promise<UserSettingsRow | null> {
  const { user, validatedFields } = params;
  const stmts: D1PreparedStatement[] = [
    validatedFields
      ? prepareUpsertNotificationSettings(db, user, validatedFields, params.hasDisplayNameField)
      : db
          .prepare('INSERT OR IGNORE INTO user_settings (user_id, email) VALUES (?, ?)')
          .bind(user.userId, user.email || ''),
    ...prepareOptionalPreferenceUpdates(db, user.userId, params),
    db.prepare('SELECT * FROM user_settings WHERE user_id = ?').bind(user.userId),
  ];
  const batchResults = (await db.batch(stmts)) as Array<{ results?: UserSettingsRow[] }>;
  return batchResults[batchResults.length - 1]?.results?.[0] ?? null;
}

function broadcastSettingsUpdated(
  context: ApiRouteArgs['context'],
  env: ReturnType<typeof getCloudflareContext>['env'],
  request: Request,
  userId: string,
  changed: {
    hasDisplayNameField: boolean;
    hasNotificationFields: boolean;
    hasSnoozeMinutesField: boolean;
    hasArchiveSuggestionsField: boolean;
  },
): void {
  const scope = resolveSettingsUpdateScope({
    hasAccountFields: changed.hasDisplayNameField,
    hasNotificationFields: changed.hasNotificationFields || changed.hasSnoozeMinutesField,
    hasTaskFields: changed.hasArchiveSuggestionsField,
  });
  broadcastUserEvent(getCloudflareContext(context).ctx, env, userId, {
    type: 'user_settings_changed',
    scope,
    actorClientId: getRequestClientId(request),
  });
}

export async function action({ request, context }: ApiRouteArgs) {
  if (request.method !== 'PUT') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const bodyResult = await parseJsonBody(request, UpdateSettingsSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.data;
  const hasOwn = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

  const hasNotificationFields = NOTIFICATION_FIELD_KEYS.some(hasOwn);
  const hasDisplayNameField = hasOwn('displayName');
  const hasArchiveSuggestionsField = hasOwn('archiveSuggestionsEnabled');
  const hasSnoozeMinutesField = hasOwn('snoozeMinutes');
  const isPartialPreferencesOnly =
    !hasNotificationFields &&
    !hasDisplayNameField &&
    (hasArchiveSuggestionsField || hasSnoozeMinutesField);

  let validatedFields: ParsedNotificationFields | null = null;
  if (!isPartialPreferencesOnly) {
    const validated = validateNotificationSettings(body, hasDisplayNameField);
    if (!validated.ok) return validated.response;
    validatedFields = validated.data;
  }

  try {
    const row = await persistSettingsBatch(db, {
      user,
      validatedFields,
      hasDisplayNameField,
      hasArchiveSuggestionsField,
      archiveSuggestionsEnabled: body.archiveSuggestionsEnabled,
      hasSnoozeMinutesField,
      snoozeMinutes: hasSnoozeMinutesField ? body.snoozeMinutes : undefined,
    });

    broadcastSettingsUpdated(context, env, request, user.userId, {
      hasDisplayNameField,
      hasNotificationFields,
      hasSnoozeMinutesField,
      hasArchiveSuggestionsField,
    });

    return Response.json({
      success: true,
      settings: serializeSettingsResponse(user, row),
    });
  } catch (err: unknown) {
    return internalServerError('settings', 'Failed to update settings', err);
  }
}

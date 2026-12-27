import { createRequestHandler, type ServerBuild } from "react-router";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore This file won’t exist if it hasn’t yet been built
import * as build from "virtual:react-router/server-build";
import { getLoadContext } from "./load-context";

import { sendFCMPushNotification } from "./services/fcm.server";
import { sendApnsPushNotification } from "./services/apns.server";
import { buildReminderEmailHtml, sanitizeEmailSubject } from "./services/html-escape.server";
import {
  finalizeWorkerResponse,
  maybeNativeUpgradeRequiredResponse,
  unexpectedErrorResponse,
} from "./services/worker-response.server";
import {
  buildDueReminderFcmPayload,
  getDueReminderRecipients,
  suppressDueRemindersForArchivedRecipients,
  type DueReminderRow,
} from "./services/due-reminders.server";
import { deleteExpiredGuestLists } from "./services/guest-access.server";
import { pruneOldListActivity } from "./services/list-activity.server";
import { pruneVoidedTaskCompletions } from "./services/to-do-manager";
import { pruneExpiredAuthSessions } from "./services/auth-sessions.server";
import { processGoogleSyncCron } from "./services/google-tasks-sync.server";
import {
  processScheduledUpdateNotifications,
  type UpdateNotifyEnv,
} from "./services/update-notify-queue.server";
import { phoneCarrierGatewayDomain } from "@synx/shared/phone-carriers";
import { REMINDER_NOTIFICATION_CATEGORY } from "@synx/shared";
import { handleApiRequest } from "./api/router";
import { handleMcpWorkerRequest } from "./services/mcp-server.server";

export { ListSyncDO } from "./durable-objects/list-sync-do";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const handleRequest = createRequestHandler(build as any as ServerBuild);

async function enqueueDueReminderMobilePushes(
  db: D1Database,
  reminder: DueReminderRow,
  listTitle: string,
  env: Env,
  promises: Promise<unknown>[]
): Promise<void> {
  try {
    const queryRes = await db
      .prepare("SELECT token, platform, channel FROM device_tokens WHERE user_id = ?")
      .bind(reminder.userId)
      .all();
    const tokens = (queryRes.results || []) as {
      token: string;
      platform?: string | null;
      channel?: string | null;
    }[];
    if (tokens.length === 0) return;

    const pushPayload = buildDueReminderFcmPayload(
      reminder,
      listTitle,
      REMINDER_NOTIFICATION_CATEGORY
    );
    for (const device of tokens) {
      promises.push(
        device.platform === "ios"
          ? sendApnsPushNotification(device.token, pushPayload, env, {
              channel: device.channel,
            })
          : sendFCMPushNotification(device.token, pushPayload, env)
      );
    }
  } catch (pushErr) {
    console.error("[Cron] Failed to fetch or dispatch mobile device tokens:", pushErr);
  }
}

async function runHourlyMaintenance(db: D1Database, env: Env, ctx: ExecutionContext, now: number): Promise<void> {
  // Delete expired guest lists created in D1 before guest lists moved to browser,
  // and prune old activity, voided completions, and expired auth sessions.
  try {
    const deleted = await deleteExpiredGuestLists(db, now, { env, ctx });
    if (deleted > 0) console.log(`[Cron] Deleted ${deleted} expired guest list(s).`);
  } catch (e) {
    console.error("[Cron] Failed to delete expired guest lists:", e);
  }
  try {
    const pruned = await pruneOldListActivity(db, now);
    if (pruned > 0) console.log(`[Cron] Pruned ${pruned} list activity row(s) older than 90 days.`);
  } catch (e) {
    console.error("[Cron] Failed to prune list activity:", e);
  }
  try {
    const prunedCompletions = await pruneVoidedTaskCompletions(db, now);
    if (prunedCompletions > 0) {
      console.log(`[Cron] Pruned ${prunedCompletions} voided task completion row(s) older than 30 days.`);
    }
  } catch (e) {
    console.error("[Cron] Failed to prune voided task completions:", e);
  }
  try {
    const { sessionsDeleted, tokensDeleted } = await pruneExpiredAuthSessions(db, now);
    if (sessionsDeleted > 0 || tokensDeleted > 0) {
      console.log(
        `[Cron] Pruned ${sessionsDeleted} expired/revoked auth session(s) and ${tokensDeleted} expired token(s).`,
      );
    }
  } catch (e) {
    console.error("[Cron] Failed to prune auth sessions:", e);
  }
}

function sendResendEmail(
  apiKey: string,
  payload: Record<string, unknown>,
  label: string,
  recipient: string
): Promise<void> {
  return fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  })
    .then((res) => {
      if (!res.ok) {
        console.error(`[Cron] ${label} failed with status ${res.status}:`, res.statusText);
      } else {
        console.log(`[Cron] ${label} sent successfully to ${recipient}.`);
      }
    })
    .catch((err) => console.error(`[Cron] ${label} fetch error:`, err));
}

function enqueueEmailNotification(
  reminder: DueReminderRow,
  emailSubject: string,
  emailHtml: string,
  env: Env,
  promises: Promise<unknown>[]
): void {
  if (!reminder.email || !reminder.emailEnabled) return;
  if (!env.RESEND_API_KEY) {
    console.warn(`[Cron] Skipped email to ${reminder.email} because RESEND_API_KEY is missing.`);
    return;
  }
  console.log(`[Cron] Sending email notification to ${reminder.email}...`);
  promises.push(
    sendResendEmail(
      env.RESEND_API_KEY,
      {
        from: "sYnX Reminders <no-reply@synx.christran.io>",
        to: [reminder.email],
        subject: emailSubject,
        html: emailHtml,
      },
      "Resend email",
      reminder.email
    )
  );
}

function enqueueCarrierGatewaySms(
  reminder: DueReminderRow,
  emailSubject: string,
  env: Env,
  promises: Promise<unknown>[]
): void {
  if (!env.RESEND_API_KEY) {
    console.warn(`[Cron] Skipped SMS gateway for ${reminder.phoneNumber} because RESEND_API_KEY is missing.`);
    return;
  }
  const domain = phoneCarrierGatewayDomain(reminder.phoneCarrier);
  if (!domain) {
    console.error(`[Cron] Unknown carrier: ${reminder.phoneCarrier}`);
    return;
  }
  const cleanPhone = reminder.phoneNumber!.replace(/\D/g, "");
  const displayPhone = cleanPhone.length > 10 ? cleanPhone.substring(cleanPhone.length - 10) : cleanPhone;
  const gatewayEmail = `${displayPhone}@${domain}`;
  console.log(`[Cron] Sending SMS via Email-to-Text gateway: ${gatewayEmail}...`);
  promises.push(
    sendResendEmail(
      env.RESEND_API_KEY,
      {
        from: "sYnX Reminders <no-reply@synx.christran.io>",
        to: [gatewayEmail],
        subject: emailSubject,
        text: reminder.text,
      },
      "Email-to-Text SMS",
      gatewayEmail
    )
  );
}

function enqueueTwilioSms(
  reminder: DueReminderRow,
  listTitle: string,
  env: Env,
  promises: Promise<unknown>[]
): void {
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM_NUMBER) {
    console.warn(`[Cron] Skipped SMS for ${reminder.phoneNumber} because neither carrier nor Twilio config is available.`);
    return;
  }
  console.log(`[Cron] Sending SMS via Twilio to ${reminder.phoneNumber}...`);
  const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`;
  const auth = btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`);
  const formData = new URLSearchParams({
    To: reminder.phoneNumber!,
    From: env.TWILIO_FROM_NUMBER,
    Body: `[${listTitle}] ${reminder.text}`,
  });
  promises.push(
    fetch(twilioUrl, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: formData.toString(),
    })
      .then((res) => {
        if (!res.ok) {
          console.error(`[Cron] Twilio SMS failed with status ${res.status}:`, res.statusText);
        } else {
          console.log(`[Cron] Twilio SMS sent successfully to ${reminder.phoneNumber}.`);
        }
      })
      .catch((err) => console.error("[Cron] Twilio fetch error:", err))
  );
}

function enqueueDiscordNotification(
  reminder: DueReminderRow,
  listTitle: string,
  promises: Promise<unknown>[]
): void {
  if (!reminder.discordWebhookUrl) return;
  promises.push(
    fetch(reminder.discordWebhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: `⏰ **${listTitle}:** ${reminder.text}` }),
    })
      .then((res) => {
        if (!res.ok) console.error("Discord Webhook failed:", res.statusText);
      })
      .catch((err) => console.error("Discord fetch error:", err))
  );
}

async function processDueReminder(
  db: D1Database,
  reminder: DueReminderRow,
  env: Env,
  ctx: ExecutionContext
): Promise<void> {
  const promises: Promise<unknown>[] = [];
  const listTitle = (reminder.listName && String(reminder.listName).trim()) || "Reminder";
  const emailSubject = sanitizeEmailSubject(listTitle);
  const emailHtml = buildReminderEmailHtml(reminder.text);

  console.log(
    `[Cron] Processing reminder ID: ${reminder.id}. Email Enabled: ${Boolean(reminder.emailEnabled)}, SMS Enabled: ${Boolean(reminder.smsEnabled)}`
  );

  enqueueEmailNotification(reminder, emailSubject, emailHtml, env, promises);
  if (reminder.phoneNumber && reminder.smsEnabled) {
    if (reminder.phoneCarrier) {
      enqueueCarrierGatewaySms(reminder, emailSubject, env, promises);
    } else {
      enqueueTwilioSms(reminder, listTitle, env, promises);
    }
  }
  enqueueDiscordNotification(reminder, listTitle, promises);
  await enqueueDueReminderMobilePushes(db, reminder, listTitle, env, promises);

  if (promises.length > 0) {
    ctx.waitUntil(Promise.all(promises));
  }
}

async function markRemindersSent(db: D1Database, todoIds: Set<string>): Promise<void> {
  for (const todoId of todoIds) {
    try {
      await db.prepare("UPDATE todos SET reminder_sent = 1 WHERE id = ?").bind(todoId).run();
      console.log(`[Cron] Marked reminder ID ${todoId} as sent in database.`);
    } catch (e) {
      console.error("[Cron] Failed to mark reminder sent:", e);
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    try {
      const loadContext = getLoadContext({
        request,
        context: {
          cloudflare: {
            cf: request.cf,
            ctx,
            caches,
            env,
          },
        },
      });
      // Hard-block outdated native clients before any route handler runs so
      // creates/updates/deletes are not saved and then answered with 426.
      const upgradeRequired = maybeNativeUpgradeRequiredResponse(request, env);
      if (upgradeRequired) {
        return upgradeRequired;
      }

      const apiResponse = await handleApiRequest(request, loadContext);
      const mcpResponse = apiResponse ? null : await handleMcpWorkerRequest(request, loadContext);
      const response =
        apiResponse ?? mcpResponse ?? (await handleRequest(request, loadContext));
      return finalizeWorkerResponse(request, response, env);
    } catch (error) {
      console.log(error);
      return unexpectedErrorResponse();
    }
  },

  async scheduled(event, env: Env, ctx) {
    const db = env.DB;
    const now = Date.now();
    const isTopOfHour = new Date(event.scheduledTime).getUTCMinutes() === 0;

    console.log(`[Cron] Scheduled job started at ${new Date(now).toISOString()}`);

    if (isTopOfHour) {
      await runHourlyMaintenance(db, env, ctx, now);
    }

    // Process Google Tasks retry queue and poll stale connected users in batches.
    ctx.waitUntil(
      processGoogleSyncCron({ db, env, ctx, now, pruneOAuthStates: isTopOfHour }).catch((e) => {
        console.error("[Cron] Google Tasks sync error:", e);
      })
    );

    // Dispatch deferred release/OTA/native-build push notifications whose delivery window has opened.
    ctx.waitUntil(
      processScheduledUpdateNotifications({
        db,
        env: env as unknown as UpdateNotifyEnv,
        now,
      }).catch((e) => {
        console.error("[Cron] Scheduled update notifications error:", e);
      })
    );

    // Suppress due reminders whose recipient archived that list so they aren't sent late after unarchive
    try {
      const suppressed = await suppressDueRemindersForArchivedRecipients(db, now);
      if (suppressed > 0) {
        console.log(`[Cron] Suppressed ${suppressed} due reminder(s) for archived list(s).`);
      }
    } catch (e) {
      console.error("[Cron] Failed to suppress archived-list reminders:", e);
    }

    let dueReminders: DueReminderRow[] = [];
    try {
      dueReminders = await getDueReminderRecipients(db, now);
      console.log(`[Cron] Found ${dueReminders.length} due reminders.`);
    } catch (e) {
      console.error("[Cron] Failed to query due reminders:", e);
      return;
    }

    if (dueReminders.length === 0) return;

    if (!env.RESEND_API_KEY) {
      console.warn("[Cron] WARNING: RESEND_API_KEY is not defined in the environment. Email and Email-to-Text notifications will be skipped.");
    }

    const sentTodoIds = new Set<string>();
    for (const reminder of dueReminders) {
      await processDueReminder(db, reminder, env, ctx);
      sentTodoIds.add(reminder.id);
    }
    await markRemindersSent(db, sentTodoIds);
  }
} satisfies ExportedHandler<Env>;

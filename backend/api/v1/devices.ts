import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import {
  RegisterDeviceTokenSchema,
  UnregisterDeviceTokenSchema,
  X_SYNX_DEVICE_ID_HEADER,
  parseBuildNumber,
} from '@synx/shared';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';

/** FCM and APNs tokens are a few hundred characters at most. */
const MAX_PUSH_TOKEN_LENGTH = 1024;

/** Trims a metadata string and drops it when empty or longer than the stored-field limit. */
function trimNonEmpty(value: unknown, maxLength = 128): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= maxLength ? trimmed : null;
}

/** Parsed DELETE payload for unregistering one or all accounts for a device token. */
interface PushDeleteRequest {
  token: string;
  userId?: string;
  allAccounts?: boolean;
}

type ReadPushDeleteResult =
  | { ok: true; data: PushDeleteRequest | null }
  | { ok: false; response: Response };

function parseBoolQueryParam(params: URLSearchParams, name: string): boolean | undefined {
  const val = params.get(name);
  if (val === 'true' || val === '1') return true;
  return undefined;
}

function readOptionalTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Reads push token + optional account scope from query params or JSON body. */
async function readPushDeleteRequest(request: Request): Promise<ReadPushDeleteResult> {
  const params = new URL(request.url).searchParams;
  let tokenCandidate: unknown = params.get('token');
  let userIdCandidate: unknown = params.get('userId');
  let allAccountsCandidate: boolean | undefined = parseBoolQueryParam(params, 'allAccounts');

  const needsBody = !tokenCandidate || !userIdCandidate || allAccountsCandidate === undefined;
  if (needsBody) {
    const parsedBody = await parseJsonBody(request, UnregisterDeviceTokenSchema, {
      allowEmpty: true,
    });
    if (!parsedBody.ok) {
      return parsedBody;
    }
    const body = parsedBody.data;
    if (body) {
      tokenCandidate = tokenCandidate || body.token;
      userIdCandidate = userIdCandidate || body.userId;
      if (allAccountsCandidate === undefined && typeof body.allAccounts === 'boolean') {
        allAccountsCandidate = body.allAccounts;
      }
    }
  }

  const token = readOptionalTrimmedString(tokenCandidate);
  if (!token || token.length > MAX_PUSH_TOKEN_LENGTH) return { ok: true, data: null };
  const userId = readOptionalTrimmedString(userIdCandidate);

  return {
    ok: true,
    data: {
      token,
      ...(userId ? { userId } : {}),
      ...(allAccountsCandidate ? { allAccounts: true } : {}),
    },
  };
}

async function deletePushToken(
  db: D1Database,
  parsed: PushDeleteRequest,
  request: Request,
  context: ApiRouteArgs['context'],
): Promise<void> {
  try {
    if (parsed.allAccounts) {
      await db.prepare('DELETE FROM device_tokens WHERE token = ?').bind(parsed.token).run();
      return;
    }
    const user = await getRequestApiAuth(request, context).catch(() => null);
    const targetUserId = user?.userId ?? parsed.userId;
    if (targetUserId) {
      await db
        .prepare('DELETE FROM device_tokens WHERE token = ? AND user_id = ?')
        .bind(parsed.token, targetUserId)
        .run();
      return;
    }
    await db.prepare('DELETE FROM device_tokens WHERE token = ?').bind(parsed.token).run();
  } catch (err) {
    console.error('[devices] Failed to unregister push token:', err);
  }
}

async function handleDeleteDevice(
  db: D1Database,
  request: Request,
  context: ApiRouteArgs['context'],
): Promise<Response> {
  // Unregistering must work after the session has expired (sign-out, forced
  // sign-out), so the device's push token is enough on its own. With a valid
  // session (or explicit userId for an expired multi-account slot), delete is
  // scoped to that user unless allAccounts is true. Malformed JSON or invalid
  // body field types return 400; empty or missing-token requests return 204.
  const deleteResult = await readPushDeleteRequest(request);
  if (!deleteResult.ok) {
    return deleteResult.response;
  }
  if (deleteResult.data) {
    await deletePushToken(db, deleteResult.data, request, context);
  }
  return new Response(null, { status: 204 });
}

function readBuildVersion(headers: Headers, explicit: number | null | undefined): number | null {
  return (
    explicit ??
    parseBuildNumber(
      headers.get('X-App-Build') ||
        headers.get('X-sYnX-Build-Number') ||
        headers.get('X-sYnX-Binary-Version'),
    )
  );
}

async function handleRegisterDevice(
  db: D1Database,
  request: Request,
  userId: string,
): Promise<Response> {
  const bodyResult = await parseJsonBody(request, RegisterDeviceTokenSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const parsed = bodyResult.data;
  const headers = request.headers;
  const rawChannel =
    trimNonEmpty(parsed.channel, 64) ?? trimNonEmpty(headers.get('X-sYnX-Channel'), 64);

  try {
    await db
      .prepare(
        `INSERT INTO device_tokens (id, user_id, token, platform, updated_at, channel, runtime_version, app_version, build_version, device_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, token) DO UPDATE SET
           platform = excluded.platform,
           updated_at = excluded.updated_at,
           channel = COALESCE(excluded.channel, device_tokens.channel),
           runtime_version = COALESCE(excluded.runtime_version, device_tokens.runtime_version),
           app_version = COALESCE(excluded.app_version, device_tokens.app_version),
           build_version = COALESCE(excluded.build_version, device_tokens.build_version),
           device_id = COALESCE(excluded.device_id, device_tokens.device_id)`,
      )
      .bind(
        crypto.randomUUID(),
        userId,
        parsed.token,
        parsed.platform,
        Date.now(),
        rawChannel ? rawChannel.toLowerCase() : null,
        trimNonEmpty(parsed.runtimeVersion, 128) ??
          trimNonEmpty(headers.get('X-sYnX-Runtime-Version'), 128),
        trimNonEmpty(parsed.appVersion, 64) ??
          trimNonEmpty(headers.get('X-sYnX-Client-Version'), 64),
        readBuildVersion(headers, parsed.buildVersion),
        trimNonEmpty(parsed.deviceId) ?? trimNonEmpty(headers.get(X_SYNX_DEVICE_ID_HEADER)),
      )
      .run();

    return Response.json({ success: true }, { status: 201 });
  } catch (err: unknown) {
    return internalServerError('devices', 'Failed to register push token', err);
  }
}

export async function action({ request, context }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;

  if (request.method === 'DELETE') {
    return handleDeleteDevice(db, request, context);
  }

  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (request.method === 'POST') {
    return handleRegisterDevice(db, request, user.userId);
  }

  return Response.json({ error: 'Method not allowed' }, { status: 405 });
}

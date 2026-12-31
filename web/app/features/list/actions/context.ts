import type { TodoManager } from '@synx/backend/services/to-do-manager';
import { mapTodoConcurrencyError } from '@synx/backend/services/api-helpers.server';
import type { logListActivity } from '@synx/backend/services/list-activity.server';
import * as v from 'valibot';

export interface ListActionContext {
  request: Request;
  db: D1Database;
  env: Env;
  userId: string;
  email: string | null;
  isLoggedIn: boolean;
  activeListId: string;
  formData: FormData;
  intent: string;
  hasOwnership: boolean;
  isCollaborative: boolean;
  activeShareMode: string | null;
  listOwnerId: string | null;
  todoManager: TodoManager;
  scheduleActivityLog: (input: Parameters<typeof logListActivity>[1]) => void;
  waitUntil?: (promise: Promise<unknown>) => void;
  actorClientId?: string | null;
  actorDeviceId?: string | null;
}

export type ListActionHandler = (ctx: ListActionContext) => unknown;

export function getFormString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

export function getOptionalFormString(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  return typeof value === 'string' ? value : undefined;
}

export function parsePriorityLevel(raw: unknown): 'low' | 'medium' | 'high' | 'none' {
  if (raw === 'low' || raw === 'medium' || raw === 'high' || raw === 'none') {
    return raw;
  }
  return 'none';
}

export function parseConcurrencyOptions<
  TSchema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>,
>(
  formData: FormData,
  schema: TSchema,
): { ok: true; baseFields?: v.InferOutput<TSchema> } | { ok: false; response: Response } {
  let baseFields: v.InferOutput<TSchema> | undefined;
  const rawBase = formData.get('baseFields');
  if (rawBase !== null) {
    if (typeof rawBase !== 'string') {
      return {
        ok: false,
        response: Response.json({ error: 'Invalid baseFields' }, { status: 400 }),
      };
    }
    if (rawBase.trim() !== '') {
      try {
        baseFields = v.parse(schema, JSON.parse(rawBase));
      } catch {
        return {
          ok: false,
          response: Response.json({ error: 'Invalid baseFields' }, { status: 400 }),
        };
      }
    }
  }

  return { ok: true, baseFields };
}

export function parseOptionalBaseStartedAt(
  formData: FormData,
): { ok: true; baseStartedAt?: number | null } | { ok: false; response: Response } {
  const raw = formData.get('baseStartedAt');
  if (raw === null) return { ok: true, baseStartedAt: undefined };
  if (typeof raw !== 'string') {
    return {
      ok: false,
      response: Response.json({ error: 'Invalid baseStartedAt' }, { status: 400 }),
    };
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === 'null') {
    return { ok: true, baseStartedAt: null };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return {
      ok: false,
      response: Response.json({ error: 'Invalid baseStartedAt' }, { status: 400 }),
    };
  }
  return { ok: true, baseStartedAt: parsed };
}

export function parseOptionalExpectedReminderAt(
  formData: FormData,
  options: { emptyAsNull?: boolean } = {},
): { ok: true; value: number | null | undefined } | { ok: false; response: Response } {
  const raw = formData.get('expectedReminderAt');
  if (raw === null) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== 'string') {
    return {
      ok: false,
      response: Response.json({ error: 'Invalid expectedReminderAt' }, { status: 400 }),
    };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, value: options.emptyAsNull ? null : undefined };
  }
  if (trimmed === 'null') {
    return { ok: true, value: null };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return {
      ok: false,
      response: Response.json({ error: 'Invalid expectedReminderAt' }, { status: 400 }),
    };
  }
  return { ok: true, value: parsed };
}

export { mapTodoConcurrencyError as mapConcurrencyError };

// Local redirect helper so action handlers and dispatch maps can be loaded and
// tested under Vitest/Miniflare without importing @remix-run/cloudflare runtime,
// which fails in the worker test environment on createCookieFactory.
export function redirect(url: string, init?: number | ResponseInit): Response {
  let responseInit = init;
  if (typeof responseInit === 'number') {
    responseInit = { status: responseInit };
  } else if (typeof responseInit === 'undefined') {
    responseInit = { status: 302 };
  }
  const headers = new Headers(responseInit.headers);
  headers.set('Location', url);
  return new Response(null, {
    ...responseInit,
    status: responseInit.status || 302,
    headers,
  });
}

import {
  TodoNotFoundError,
  VersionConflictError,
  type TodoManager,
} from "@synx/backend/services/to-do-manager";
import type { logListActivity } from "@synx/backend/services/list-activity.server";
import { TodoBaseFieldsSchema, type TodoBaseFields } from "@synx/shared";
import * as v from "valibot";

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
}

export type ListActionHandler = (ctx: ListActionContext) => Promise<unknown> | unknown;

export function parseOptionalExpectedVersion(formData: FormData): number | undefined {
  const raw = formData.get("expectedVersion");
  if (typeof raw !== "string" || raw.trim() === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return undefined;
  return parsed;
}

export function parseOptionalBaseFields(formData: FormData): TodoBaseFields | undefined {
  const raw = formData.get("baseFields");
  if (typeof raw !== "string" || raw.trim() === "") return undefined;
  try {
    return v.parse(TodoBaseFieldsSchema, JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export function parseConcurrencyOptions(
  formData: FormData,
  options: { includeBaseFields?: boolean } = {}
): { ok: true; expectedVersion?: number; baseFields?: TodoBaseFields } | { ok: false; response: Response } {
  const rawVersion = formData.get("expectedVersion");
  let expectedVersion: number | undefined;
  if (rawVersion !== null) {
    if (typeof rawVersion !== "string") {
      return { ok: false, response: Response.json({ error: "Invalid expectedVersion" }, { status: 400 }) };
    }
    if (rawVersion.trim() !== "") {
      const parsed = Number(rawVersion);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return { ok: false, response: Response.json({ error: "Invalid expectedVersion" }, { status: 400 }) };
      }
      expectedVersion = parsed;
    }
  }

  let baseFields: TodoBaseFields | undefined;
  if (options.includeBaseFields) {
    const rawBase = formData.get("baseFields");
    if (rawBase !== null) {
      if (typeof rawBase !== "string") {
        return { ok: false, response: Response.json({ error: "Invalid baseFields" }, { status: 400 }) };
      }
      if (rawBase.trim() !== "") {
        try {
          baseFields = v.parse(TodoBaseFieldsSchema, JSON.parse(rawBase));
        } catch {
          return { ok: false, response: Response.json({ error: "Invalid baseFields" }, { status: 400 }) };
        }
      }
    }
  }

  return { ok: true, expectedVersion, baseFields };
}

export function parseOptionalExpectedReminderAt(
  formData: FormData,
  options: { emptyAsNull?: boolean } = {}
): { ok: true; value: number | null | undefined } | { ok: false; response: Response } {
  const raw = formData.get("expectedReminderAt");
  if (raw === null) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== "string") {
    return { ok: false, response: Response.json({ error: "Invalid expectedReminderAt" }, { status: 400 }) };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: true, value: options.emptyAsNull ? null : undefined };
  }
  if (trimmed === "null") {
    return { ok: true, value: null };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { ok: false, response: Response.json({ error: "Invalid expectedReminderAt" }, { status: 400 }) };
  }
  return { ok: true, value: parsed };
}

export function mapConcurrencyError(err: unknown): Response | null {
  if (err instanceof VersionConflictError) {
    return Response.json(
      {
        error: err.message,
        code: err.code,
        todo: err.currentTodo,
        ...(err.conflictingFields ? { conflictingFields: err.conflictingFields } : {}),
      },
      { status: 409 }
    );
  }
  if (err instanceof TodoNotFoundError) {
    return Response.json({ error: err.message }, { status: 404 });
  }
  return null;
}

// Local redirect helper so action handlers and dispatch maps can be loaded and
// tested under Vitest/Miniflare without importing @remix-run/cloudflare runtime,
// which fails in the worker test environment on createCookieFactory.
export function redirect(url: string, init?: number | ResponseInit): Response {
  let responseInit = init;
  if (typeof responseInit === "number") {
    responseInit = { status: responseInit };
  } else if (typeof responseInit === "undefined") {
    responseInit = { status: 302 };
  }
  const headers = new Headers(responseInit.headers);
  headers.set("Location", url);
  return new Response(null, {
    ...responseInit,
    status: responseInit.status || 302,
    headers,
  });
}


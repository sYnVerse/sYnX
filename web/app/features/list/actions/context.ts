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


import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { createExecutionContext, env } from 'cloudflare:test';

let currentApiUser: { userId: string; email: string; token: string } | null = null;
vi.mock('../backend/services/auth-context.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../backend/services/auth-context.server')>();
  return {
    ...actual,
    getRequestApiAuth: vi.fn(async () => currentApiUser),
  };
});

import { cloudflareContext } from '../backend/services/context.server';
import { TodoManager } from '../backend/services/to-do-manager';
import { action as listsAction } from '../backend/api/v1/lists';
import { action as listByIdAction } from '../backend/api/v1/lists.$id';
import { action as listShareModeAction } from '../backend/api/v1/lists.$id.share-mode';
import { action as todosAction } from '../backend/api/v1/todos';
import { action as todoByIdAction } from '../backend/api/v1/todos.$id';
import { action as todoCompletedAction } from '../backend/api/v1/todos.$id.completed';
import { action as todoStartAction } from '../backend/api/v1/todos.$id.start';
import { action as todoUndoRepeatAction } from '../backend/api/v1/todos.$id.undo-repeat';
import { action as todosReorderAction } from '../backend/api/v1/todos.reorder';
import { action as completionDurationAction } from '../backend/api/v1/completions.$id.duration';
import { action as settingsAction } from '../backend/api/v1/settings';
import { action as settingsTimeZoneAction } from '../backend/api/v1/settings.time-zone';
import { action as displayNameSuggestionAction } from '../backend/api/v1/settings.display-name-suggestion';
import { action as deleteRequestByIdAction } from '../backend/api/v1/delete-requests.$id';
import { action as devicesAction } from '../backend/api/v1/devices';
import { action as updateNotifyAction } from '../backend/api/v1/mobile.update-notify';
import { action as sessionsAction } from '../backend/api/v1/sessions';
import { action as sessionsRevokeAction } from '../backend/api/v1/sessions.revoke';
import { action as devTestLoginAction } from '../backend/api/v1/dev.test-login';

const OWNER_ID = 'validation-owner';
const LIST_ID = 'validation-list';

function makeContext(dbOverride?: D1Database, envOverrides: Record<string, unknown> = {}) {
  currentApiUser = {
    userId: OWNER_ID,
    email: `${OWNER_ID}@example.com`,
    token: 'test-bearer-token',
  };
  const ctx = new RouterContextProvider();
  ctx.set(cloudflareContext, {
    env: Object.assign({}, env, envOverrides, { DB: dbOverride ?? env.DB }),
    ctx: createExecutionContext(),
  });
  return ctx;
}

function jsonReq(
  url: string,
  method: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
}

function makeFailingWriteDb(
  realDb: D1Database,
  secretMsg = 'D1_ERROR: SQLITE_BUSY: secret',
): D1Database {
  const shouldFailSql = (sql: string) => /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql);
  const fail = async () => {
    throw new Error(secretMsg);
  };
  function wrapFailingStmt(stmt: D1PreparedStatement): D1PreparedStatement {
    return new Proxy(stmt, {
      get(target, prop) {
        if (prop === 'bind') {
          return () => wrapFailingStmt(target);
        }
        if (prop === 'first' || prop === 'run' || prop === 'all' || prop === 'raw') {
          return fail;
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }
  return new Proxy(realDb, {
    get(target, prop) {
      if (prop === 'prepare') {
        return (sql: string) =>
          shouldFailSql(sql) ? wrapFailingStmt(target.prepare(sql)) : target.prepare(sql);
      }
      if (prop === 'batch' || prop === 'exec' || prop === 'dump') {
        return fail;
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function makeAlwaysFailingDb(
  realDb: D1Database,
  secretMsg = 'D1_ERROR: SQLITE_BUSY: secret',
): D1Database {
  const fail = async () => {
    throw new Error(secretMsg);
  };
  function wrapFailingStmt(stmt: D1PreparedStatement): D1PreparedStatement {
    return new Proxy(stmt, {
      get(target, prop) {
        if (prop === 'bind') {
          return () => wrapFailingStmt(target);
        }
        if (prop === 'first' || prop === 'run' || prop === 'all' || prop === 'raw') {
          return fail;
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }
  return new Proxy(realDb, {
    get(target, prop) {
      if (prop === 'prepare') {
        return (sql: string) => wrapFailingStmt(target.prepare(sql));
      }
      if (prop === 'batch' || prop === 'exec' || prop === 'dump') {
        return fail;
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

async function expectValidation400(res: Response, expectedPath: string) {
  expect(res.status).toBe(400);
  const body = await res.json<{
    error: string;
    issues?: Array<{ path: string; message: string }>;
  }>();
  expect(typeof body.error).toBe('string');
  expect(body.error.length).toBeGreaterThan(0);
  expect(Array.isArray(body.issues)).toBe(true);
  expect(body.issues!.some((issue) => issue.path === expectedPath)).toBe(true);
}

async function expectMalformedJson400(res: Response) {
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: 'Invalid JSON body' });
}

async function expectInternal500(res: Response, secretText = 'D1_ERROR') {
  expect(res.status).toBe(500);
  const text = await res.text();
  expect(text).not.toContain(secretText);
  expect(text).not.toContain('SQLITE_BUSY');
  expect(JSON.parse(text)).toEqual({ error: 'Internal server error' });
}

describe('API v1 request-body validation and 500 error handling (#318)', () => {
  let db: D1Database;
  let manager: TodoManager;

  beforeEach(async () => {
    db = env.DB;
    await db
      .prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(LIST_ID, 'Validation List', OWNER_ID, Date.now(), 'private')
      .run();
    manager = new TodoManager(db, LIST_ID);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.exec('DELETE FROM auth_session_tokens');
    await db.exec('DELETE FROM auth_sessions');
    await db.exec('DELETE FROM device_tokens');
    await db.exec('DELETE FROM user_settings');
    await db.exec('DELETE FROM list_activity');
    await db.exec('DELETE FROM pending_delete_requests');
    await db.exec('DELETE FROM task_completions');
    await db.exec('DELETE FROM list_archives');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
  });

  it('validates POST /api/v1/lists, PUT /api/v1/lists/:id, and PUT /api/v1/lists/:id/share-mode consistently', async () => {
    const ctx = makeContext();

    // Valid
    const createOk = await listsAction({
      request: jsonReq('https://synx.test/api/v1/lists', 'POST', { name: 'Groceries' }),
      params: {},
      context: ctx,
      url: new URL('https://synx.test/api/v1/lists'),
      pattern: '/api/v1/lists',
    });
    expect(createOk.status).toBe(201);

    // Malformed JSON
    await expectMalformedJson400(
      await listsAction({
        request: jsonReq('https://synx.test/api/v1/lists', 'POST', '{bad'),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/lists'),
        pattern: '/api/v1/lists',
      }),
    );
    await expectMalformedJson400(
      await listByIdAction({
        request: jsonReq(`https://synx.test/api/v1/lists/${LIST_ID}`, 'PUT', '{bad'),
        params: { id: LIST_ID },
        context: ctx,
        url: new URL(`https://synx.test/api/v1/lists/${LIST_ID}`),
        pattern: '/api/v1/lists/:id',
      }),
    );
    await expectMalformedJson400(
      await listShareModeAction({
        request: jsonReq(`https://synx.test/api/v1/lists/${LIST_ID}/share-mode`, 'PUT', '{bad'),
        params: { id: LIST_ID },
        context: ctx,
        url: new URL(`https://synx.test/api/v1/lists/${LIST_ID}/share-mode`),
        pattern: '/api/v1/lists/:id/share-mode',
      }),
    );

    // Valibot validation failures with structured issues
    await expectValidation400(
      await listsAction({
        request: jsonReq('https://synx.test/api/v1/lists', 'POST', { name: '' }),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/lists'),
        pattern: '/api/v1/lists',
      }),
      'name',
    );
    await expectValidation400(
      await listByIdAction({
        request: jsonReq(`https://synx.test/api/v1/lists/${LIST_ID}`, 'PUT', { name: '' }),
        params: { id: LIST_ID },
        context: ctx,
        url: new URL(`https://synx.test/api/v1/lists/${LIST_ID}`),
        pattern: '/api/v1/lists/:id',
      }),
      'name',
    );
    await expectValidation400(
      await listShareModeAction({
        request: jsonReq(`https://synx.test/api/v1/lists/${LIST_ID}/share-mode`, 'PUT', {
          shareMode: 'world_writable',
        }),
        params: { id: LIST_ID },
        context: ctx,
        url: new URL(`https://synx.test/api/v1/lists/${LIST_ID}/share-mode`),
        pattern: '/api/v1/lists/:id/share-mode',
      }),
      'shareMode',
    );
  });

  it('validates todos, todos/:id, todos/:id/completed, todos/reorder, and completions/:id/duration', async () => {
    const ctx = makeContext();
    const t1 = await manager.create('Task one');
    const t2 = await manager.create('Task two');

    // POST /api/v1/todos
    await expectMalformedJson400(
      await todosAction({
        request: jsonReq('https://synx.test/api/v1/todos', 'POST', '{bad'),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/todos'),
        pattern: '/api/v1/todos',
      }),
    );
    await expectValidation400(
      await todosAction({
        request: jsonReq('https://synx.test/api/v1/todos', 'POST', { listId: LIST_ID, text: '' }),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/todos'),
        pattern: '/api/v1/todos',
      }),
      'text',
    );

    // PUT /api/v1/todos/:id
    await expectMalformedJson400(
      await todoByIdAction({
        request: jsonReq(`https://synx.test/api/v1/todos/${t1.id}`, 'PUT', '{bad'),
        params: { id: t1.id },
        context: ctx,
        url: new URL(`https://synx.test/api/v1/todos/${t1.id}`),
        pattern: '/api/v1/todos/:id',
      }),
    );
    await expectValidation400(
      await todoByIdAction({
        request: jsonReq(`https://synx.test/api/v1/todos/${t1.id}`, 'PUT', { priority: 'urgent' }),
        params: { id: t1.id },
        context: ctx,
        url: new URL(`https://synx.test/api/v1/todos/${t1.id}`),
        pattern: '/api/v1/todos/:id',
      }),
      'priority',
    );

    // Preserved 409 version_conflict on PUT /api/v1/todos/:id
    await manager.updateFields(t1.id, { text: 'Server edit' });
    const conflictRes = await todoByIdAction({
      request: jsonReq(`https://synx.test/api/v1/todos/${t1.id}`, 'PUT', {
        text: 'Stale edit',
        baseFields: { text: 'Task one' },
      }),
      params: { id: t1.id },
      context: ctx,
      url: new URL(`https://synx.test/api/v1/todos/${t1.id}`),
      pattern: '/api/v1/todos/:id',
    });
    expect(conflictRes.status).toBe(409);
    const conflictJson = await conflictRes.json<{
      code: string;
      conflictingFields: string[];
    }>();
    expect(conflictJson.code).toBe('version_conflict');
    expect(conflictJson.conflictingFields).toEqual(['text']);

    // Preserved 409 open_subtasks on POST /api/v1/todos/:id/completed
    await manager.create('Open sub', 'none', undefined, t2.id);
    const openSubRes = await todoCompletedAction({
      request: jsonReq(`https://synx.test/api/v1/todos/${t2.id}/completed`, 'POST', {
        completed: true,
      }),
      params: { id: t2.id },
      context: ctx,
      url: new URL(`https://synx.test/api/v1/todos/${t2.id}/completed`),
      pattern: '/api/v1/todos/:id/completed',
    });
    expect(openSubRes.status).toBe(409);
    expect((await openSubRes.json<{ code: string }>()).code).toBe('open_subtasks');

    // POST /api/v1/todos/reorder: validation failure, malformed JSON, and preserved domain 400
    await expectMalformedJson400(
      await todosReorderAction({
        request: jsonReq('https://synx.test/api/v1/todos/reorder', 'POST', '{bad'),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/todos/reorder'),
        pattern: '/api/v1/todos/reorder',
      }),
    );
    await expectValidation400(
      await todosReorderAction({
        request: jsonReq('https://synx.test/api/v1/todos/reorder', 'POST', {
          listId: LIST_ID,
          orderedIds: [],
        }),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/todos/reorder'),
        pattern: '/api/v1/todos/reorder',
      }),
      'orderedIds',
    );
    const invalidIdsRes = await todosReorderAction({
      request: jsonReq('https://synx.test/api/v1/todos/reorder', 'POST', {
        listId: LIST_ID,
        orderedIds: ['missing-task-id'],
      }),
      params: {},
      context: ctx,
      url: new URL('https://synx.test/api/v1/todos/reorder'),
      pattern: '/api/v1/todos/reorder',
    });
    expect(invalidIdsRes.status).toBe(400);
    expect(await invalidIdsRes.json()).toEqual({ error: 'Invalid reorder task IDs' });

    // POST /api/v1/completions/:id/duration
    await expectValidation400(
      await completionDurationAction({
        request: jsonReq('https://synx.test/api/v1/completions/comp-1/duration', 'POST', {
          durationMinutes: 0,
        }),
        params: { id: 'comp-1' },
        context: ctx,
        url: new URL('https://synx.test/api/v1/completions/comp-1/duration'),
        pattern: '/api/v1/completions/:id/duration',
      }),
      'durationMinutes',
    );
  });

  it('supports empty bodies and query-param merging on todos/:id/start and todos/:id/undo-repeat', async () => {
    const ctx = makeContext();
    const task = await manager.create(
      'Timer & repeat',
      'none',
      Date.now() + 60_000,
      undefined,
      'daily',
    );

    // POST start with empty body -> 200
    const startEmpty = await todoStartAction({
      request: new Request(`https://synx.test/api/v1/todos/${task.id}/start`, { method: 'POST' }),
      params: { id: task.id },
      context: ctx,
      url: new URL(`https://synx.test/api/v1/todos/${task.id}/start`),
      pattern: '/api/v1/todos/:id/start',
    });
    expect(startEmpty.status).toBe(200);

    // POST start with malformed non-empty JSON -> 400
    await expectMalformedJson400(
      await todoStartAction({
        request: jsonReq(`https://synx.test/api/v1/todos/${task.id}/start`, 'POST', '{bad'),
        params: { id: task.id },
        context: ctx,
        url: new URL(`https://synx.test/api/v1/todos/${task.id}/start`),
        pattern: '/api/v1/todos/:id/start',
      }),
    );

    // DELETE start with invalid query param -> 400 with issues
    await expectValidation400(
      await todoStartAction({
        request: new Request(
          `https://synx.test/api/v1/todos/${task.id}/start?baseStartedAt=not-a-number`,
          { method: 'DELETE' },
        ),
        params: { id: task.id },
        context: ctx,
        url: new URL(`https://synx.test/api/v1/todos/${task.id}/start?baseStartedAt=not-a-number`),
        pattern: '/api/v1/todos/:id/start',
      }),
      'baseStartedAt',
    );

    // DELETE start with stale baseStartedAt query param -> 409 version_conflict
    const staleDelete = await todoStartAction({
      request: new Request(`https://synx.test/api/v1/todos/${task.id}/start?baseStartedAt=12345`, {
        method: 'DELETE',
      }),
      params: { id: task.id },
      context: ctx,
      url: new URL(`https://synx.test/api/v1/todos/${task.id}/start?baseStartedAt=12345`),
      pattern: '/api/v1/todos/:id/start',
    });
    expect(staleDelete.status).toBe(409);
    expect((await staleDelete.json<{ code: string }>()).code).toBe('version_conflict');

    // DELETE start with empty body -> 200
    const cancelEmpty = await todoStartAction({
      request: new Request(`https://synx.test/api/v1/todos/${task.id}/start`, { method: 'DELETE' }),
      params: { id: task.id },
      context: ctx,
      url: new URL(`https://synx.test/api/v1/todos/${task.id}/start`),
      pattern: '/api/v1/todos/:id/start',
    });
    expect(cancelEmpty.status).toBe(200);

    // Complete recurring task, then undo-repeat with empty body -> 200
    await manager.setCompleted(task.id, true, { userId: OWNER_ID, isOwner: true });
    await expectMalformedJson400(
      await todoUndoRepeatAction({
        request: jsonReq(`https://synx.test/api/v1/todos/${task.id}/undo-repeat`, 'POST', '{bad'),
        params: { id: task.id },
        context: ctx,
        url: new URL(`https://synx.test/api/v1/todos/${task.id}/undo-repeat`),
        pattern: '/api/v1/todos/:id/undo-repeat',
      }),
    );
    await expectValidation400(
      await todoUndoRepeatAction({
        request: jsonReq(`https://synx.test/api/v1/todos/${task.id}/undo-repeat`, 'POST', {
          completionId: '',
        }),
        params: { id: task.id },
        context: ctx,
        url: new URL(`https://synx.test/api/v1/todos/${task.id}/undo-repeat`),
        pattern: '/api/v1/todos/:id/undo-repeat',
      }),
      'completionId',
    );
    const undoEmpty = await todoUndoRepeatAction({
      request: new Request(`https://synx.test/api/v1/todos/${task.id}/undo-repeat`, {
        method: 'POST',
      }),
      params: { id: task.id },
      context: ctx,
      url: new URL(`https://synx.test/api/v1/todos/${task.id}/undo-repeat`),
      pattern: '/api/v1/todos/:id/undo-repeat',
    });
    expect(undoEmpty.status).toBe(200);
    expect((await undoEmpty.json<{ undone: boolean }>()).undone).toBe(true);
  });

  it('validates settings, time-zone, display-name-suggestion, delete-requests, devices, and update-notify with Valibot', async () => {
    const ctx = makeContext(undefined, { MOBILE_UPDATE_NOTIFY_SECRET: 'notify-secret' });

    // settings.ts
    await expectMalformedJson400(
      await settingsAction({
        request: jsonReq('https://synx.test/api/v1/settings', 'PUT', '{bad'),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/settings'),
        pattern: '/api/v1/settings',
      }),
    );
    await expectValidation400(
      await settingsAction({
        request: jsonReq('https://synx.test/api/v1/settings', 'PUT', { snoozeMinutes: 0 }),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/settings'),
        pattern: '/api/v1/settings',
      }),
      'snoozeMinutes',
    );

    // settings.time-zone.ts
    const tzOk = await settingsTimeZoneAction({
      request: jsonReq('https://synx.test/api/v1/settings/time-zone', 'PUT', {
        timeZone: 'America/Los_Angeles',
      }),
      params: {},
      context: ctx,
      url: new URL('https://synx.test/api/v1/settings/time-zone'),
      pattern: '/api/v1/settings/time-zone',
    });
    expect(tzOk.status).toBe(200);
    await expectValidation400(
      await settingsTimeZoneAction({
        request: jsonReq('https://synx.test/api/v1/settings/time-zone', 'PUT', {
          timeZone: 'Mars/Olympus_Mons',
        }),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/settings/time-zone'),
        pattern: '/api/v1/settings/time-zone',
      }),
      'timeZone',
    );

    // settings.display-name-suggestion.ts
    const suggestionOk = await displayNameSuggestionAction({
      request: jsonReq('https://synx.test/api/v1/settings/display-name-suggestion', 'POST', {
        action: 'dismiss',
      }),
      params: {},
      context: ctx,
      url: new URL('https://synx.test/api/v1/settings/display-name-suggestion'),
      pattern: '/api/v1/settings/display-name-suggestion',
    });
    expect(suggestionOk.status).toBe(200);
    await expectValidation400(
      await displayNameSuggestionAction({
        request: jsonReq('https://synx.test/api/v1/settings/display-name-suggestion', 'POST', {
          action: 'ignore',
        }),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/settings/display-name-suggestion'),
        pattern: '/api/v1/settings/display-name-suggestion',
      }),
      'action',
    );

    // delete-requests.$id.ts
    await expectMalformedJson400(
      await deleteRequestByIdAction({
        request: jsonReq('https://synx.test/api/v1/delete-requests/req-1', 'POST', '{bad'),
        params: { id: 'req-1' },
        context: ctx,
        url: new URL('https://synx.test/api/v1/delete-requests/req-1'),
        pattern: '/api/v1/delete-requests/:id',
      }),
    );
    await expectValidation400(
      await deleteRequestByIdAction({
        request: jsonReq('https://synx.test/api/v1/delete-requests/req-1', 'POST', {
          decision: 'maybe',
        }),
        params: { id: 'req-1' },
        context: ctx,
        url: new URL('https://synx.test/api/v1/delete-requests/req-1'),
        pattern: '/api/v1/delete-requests/:id',
      }),
      'decision',
    );

    // devices.ts (POST & DELETE)
    await expectMalformedJson400(
      await devicesAction({
        request: jsonReq('https://synx.test/api/v1/devices', 'POST', '{bad'),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/devices'),
        pattern: '/api/v1/devices',
      }),
    );
    await expectValidation400(
      await devicesAction({
        request: jsonReq('https://synx.test/api/v1/devices', 'POST', { token: '' }),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/devices'),
        pattern: '/api/v1/devices',
      }),
      'token',
    );
    await expectMalformedJson400(
      await devicesAction({
        request: jsonReq('https://synx.test/api/v1/devices', 'DELETE', '{bad'),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/devices'),
        pattern: '/api/v1/devices',
      }),
    );
    await expectValidation400(
      await devicesAction({
        request: jsonReq('https://synx.test/api/v1/devices', 'DELETE', {
          token: 'push-tok',
          allAccounts: 'yes',
        }),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/devices'),
        pattern: '/api/v1/devices',
      }),
      'allAccounts',
    );
    await db
      .prepare(
        'INSERT INTO device_tokens (id, user_id, token, platform, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind('dev-q1', OWNER_ID, 'push-query-tok', 'android', Date.now())
      .run();
    const deleteViaQuery = await devicesAction({
      request: new Request('https://synx.test/api/v1/devices?token=push-query-tok', {
        method: 'DELETE',
      }),
      params: {},
      context: ctx,
      url: new URL('https://synx.test/api/v1/devices?token=push-query-tok'),
      pattern: '/api/v1/devices',
    });
    expect(deleteViaQuery.status).toBe(204);
    const remainingDev = await db
      .prepare('SELECT id FROM device_tokens WHERE token = ?')
      .bind('push-query-tok')
      .first();
    expect(remainingDev).toBeNull();

    // mobile.update-notify.ts
    await expectMalformedJson400(
      await updateNotifyAction({
        request: jsonReq('https://synx.test/api/v1/mobile/update-notify', 'POST', '{bad', {
          Authorization: 'Bearer notify-secret',
        }),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/mobile/update-notify'),
        pattern: '/api/v1/mobile/update-notify',
      }),
    );
    await expectValidation400(
      await updateNotifyAction({
        request: jsonReq(
          'https://synx.test/api/v1/mobile/update-notify',
          'POST',
          { kind: 'invalid', channel: 'preview' },
          { Authorization: 'Bearer notify-secret' },
        ),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/mobile/update-notify'),
        pattern: '/api/v1/mobile/update-notify',
      }),
      'kind',
    );
  });

  it('returns generic 500 Internal server error on simulated D1 failures across routes (never 400 or raw DB text)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const task = await manager.create('Will fail on write');

    const alwaysFailCtx = makeContext(makeAlwaysFailingDb(db));
    const writeFailCtx = makeContext(makeFailingWriteDb(db));

    // Routes whose DB failure happens right after parseJsonBody
    await expectInternal500(
      await listsAction({
        request: jsonReq('https://synx.test/api/v1/lists', 'POST', { name: 'New List' }),
        params: {},
        context: alwaysFailCtx,
        url: new URL('https://synx.test/api/v1/lists'),
        pattern: '/api/v1/lists',
      }),
    );
    await expectInternal500(
      await todosAction({
        request: jsonReq('https://synx.test/api/v1/todos', 'POST', {
          listId: LIST_ID,
          text: 'Task',
        }),
        params: {},
        context: alwaysFailCtx,
        url: new URL('https://synx.test/api/v1/todos'),
        pattern: '/api/v1/todos',
      }),
    );
    await expectInternal500(
      await settingsAction({
        request: jsonReq('https://synx.test/api/v1/settings', 'PUT', { snoozeMinutes: 15 }),
        params: {},
        context: alwaysFailCtx,
        url: new URL('https://synx.test/api/v1/settings'),
        pattern: '/api/v1/settings',
      }),
    );
    await expectInternal500(
      await settingsTimeZoneAction({
        request: jsonReq('https://synx.test/api/v1/settings/time-zone', 'PUT', {
          timeZone: 'UTC',
        }),
        params: {},
        context: alwaysFailCtx,
        url: new URL('https://synx.test/api/v1/settings/time-zone'),
        pattern: '/api/v1/settings/time-zone',
      }),
    );
    await expectInternal500(
      await deleteRequestByIdAction({
        request: jsonReq('https://synx.test/api/v1/delete-requests/req-1', 'POST', {
          decision: 'approve',
        }),
        params: { id: 'req-1' },
        context: alwaysFailCtx,
        url: new URL('https://synx.test/api/v1/delete-requests/req-1'),
        pattern: '/api/v1/delete-requests/:id',
      }),
    );
    await expectInternal500(
      await devicesAction({
        request: jsonReq('https://synx.test/api/v1/devices', 'POST', {
          token: 'tok-1',
          platform: 'android',
        }),
        params: {},
        context: alwaysFailCtx,
        url: new URL('https://synx.test/api/v1/devices'),
        pattern: '/api/v1/devices',
      }),
    );

    // Routes that pass pre-read checks then fail on D1 write/batch
    await expectInternal500(
      await listByIdAction({
        request: jsonReq(`https://synx.test/api/v1/lists/${LIST_ID}`, 'PUT', { name: 'Renamed' }),
        params: { id: LIST_ID },
        context: writeFailCtx,
        url: new URL(`https://synx.test/api/v1/lists/${LIST_ID}`),
        pattern: '/api/v1/lists/:id',
      }),
    );
    await expectInternal500(
      await listShareModeAction({
        request: jsonReq(`https://synx.test/api/v1/lists/${LIST_ID}/share-mode`, 'PUT', {
          shareMode: 'public_read',
        }),
        params: { id: LIST_ID },
        context: writeFailCtx,
        url: new URL(`https://synx.test/api/v1/lists/${LIST_ID}/share-mode`),
        pattern: '/api/v1/lists/:id/share-mode',
      }),
    );
    await expectInternal500(
      await todoByIdAction({
        request: jsonReq(`https://synx.test/api/v1/todos/${task.id}`, 'PUT', {
          text: 'Updated text',
        }),
        params: { id: task.id },
        context: writeFailCtx,
        url: new URL(`https://synx.test/api/v1/todos/${task.id}`),
        pattern: '/api/v1/todos/:id',
      }),
    );
    await expectInternal500(
      await todoCompletedAction({
        request: jsonReq(`https://synx.test/api/v1/todos/${task.id}/completed`, 'POST', {
          completed: true,
        }),
        params: { id: task.id },
        context: writeFailCtx,
        url: new URL(`https://synx.test/api/v1/todos/${task.id}/completed`),
        pattern: '/api/v1/todos/:id/completed',
      }),
    );
    const task2 = await manager.create('Second task for reorder');
    await expectInternal500(
      await todosReorderAction({
        request: jsonReq('https://synx.test/api/v1/todos/reorder', 'POST', {
          listId: LIST_ID,
          orderedIds: [task2.id, task.id],
        }),
        params: {},
        context: writeFailCtx,
        url: new URL('https://synx.test/api/v1/todos/reorder'),
        pattern: '/api/v1/todos/reorder',
      }),
    );

    expect(errorSpy).toHaveBeenCalled();
  });

  it('validates sessions, sessions/revoke, and dev/test-login with allowEmpty and 500 D1 failure handling', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ctx = makeContext();
    const alwaysFailCtx = makeContext(makeAlwaysFailingDb(db));

    // POST /api/v1/sessions (empty body, valid body, malformed JSON, validation failure, 500 D1 failure)
    const sessionEmpty = await sessionsAction({
      request: new Request('https://synx.test/api/v1/sessions', { method: 'POST' }),
      params: {},
      context: ctx,
      url: new URL('https://synx.test/api/v1/sessions'),
      pattern: '/api/v1/sessions',
    });
    expect(sessionEmpty.status).toBe(200);
    const { sessionId } = await sessionEmpty.json<{ sessionId: string }>();
    expect(typeof sessionId).toBe('string');

    const sessionValid = await sessionsAction({
      request: jsonReq('https://synx.test/api/v1/sessions', 'POST', { sessionId }),
      params: {},
      context: ctx,
      url: new URL('https://synx.test/api/v1/sessions'),
      pattern: '/api/v1/sessions',
    });
    expect(sessionValid.status).toBe(200);
    expect(await sessionValid.json()).toEqual({ sessionId });

    await expectMalformedJson400(
      await sessionsAction({
        request: jsonReq('https://synx.test/api/v1/sessions', 'POST', '{bad'),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/sessions'),
        pattern: '/api/v1/sessions',
      }),
    );
    await expectValidation400(
      await sessionsAction({
        request: jsonReq('https://synx.test/api/v1/sessions', 'POST', { sessionId: 123 }),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/sessions'),
        pattern: '/api/v1/sessions',
      }),
      'sessionId',
    );
    await expectInternal500(
      await sessionsAction({
        request: new Request('https://synx.test/api/v1/sessions', { method: 'POST' }),
        params: {},
        context: alwaysFailCtx,
        url: new URL('https://synx.test/api/v1/sessions'),
        pattern: '/api/v1/sessions',
      }),
    );

    // POST /api/v1/sessions/revoke (valid body, empty body, malformed JSON, validation failure, 500 D1 failure)
    const revokeValid = await sessionsRevokeAction({
      request: jsonReq('https://synx.test/api/v1/sessions/revoke', 'POST', { sessionId }),
      params: {},
      context: ctx,
      url: new URL('https://synx.test/api/v1/sessions/revoke'),
      pattern: '/api/v1/sessions/revoke',
    });
    expect(revokeValid.status).toBe(200);
    expect(await revokeValid.json()).toEqual({ revoked: true, sessionId });

    const revokeEmpty = await sessionsRevokeAction({
      request: new Request('https://synx.test/api/v1/sessions/revoke', { method: 'POST' }),
      params: {},
      context: ctx,
      url: new URL('https://synx.test/api/v1/sessions/revoke'),
      pattern: '/api/v1/sessions/revoke',
    });
    expect(revokeEmpty.status).toBe(200);

    await expectMalformedJson400(
      await sessionsRevokeAction({
        request: jsonReq('https://synx.test/api/v1/sessions/revoke', 'POST', '{bad'),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/sessions/revoke'),
        pattern: '/api/v1/sessions/revoke',
      }),
    );
    await expectValidation400(
      await sessionsRevokeAction({
        request: jsonReq('https://synx.test/api/v1/sessions/revoke', 'POST', { sessionId: 123 }),
        params: {},
        context: ctx,
        url: new URL('https://synx.test/api/v1/sessions/revoke'),
        pattern: '/api/v1/sessions/revoke',
      }),
      'sessionId',
    );
    await expectInternal500(
      await sessionsRevokeAction({
        request: new Request('https://synx.test/api/v1/sessions/revoke', { method: 'POST' }),
        params: {},
        context: alwaysFailCtx,
        url: new URL('https://synx.test/api/v1/sessions/revoke'),
        pattern: '/api/v1/sessions/revoke',
      }),
    );

    // POST /api/v1/dev/test-login (empty body, valid body, malformed JSON, validation failure, 500 D1 failure)
    const devCtx = makeContext(undefined, { ALLOW_DEV_TEST_AUTH: 'true' });
    const devFailCtx = makeContext(makeAlwaysFailingDb(db), { ALLOW_DEV_TEST_AUTH: 'true' });

    const devEmpty = await devTestLoginAction({
      request: new Request('http://127.0.0.1:8787/api/v1/dev/test-login', { method: 'POST' }),
      params: {},
      context: devCtx,
      url: new URL('http://127.0.0.1:8787/api/v1/dev/test-login'),
      pattern: '/api/v1/dev/test-login',
    });
    expect(devEmpty.status).toBe(200);
    expect(await devEmpty.json<{ userId: string; email: string }>()).toMatchObject({
      userId: 'user_mobile_e2e',
      email: 'user_mobile_e2e@e2e.local',
    });

    const devValid = await devTestLoginAction({
      request: jsonReq('http://127.0.0.1:8787/api/v1/dev/test-login', 'POST', {
        userId: 'qa_user',
        email: 'qa@example.com',
        displayName: ' QA User ',
      }),
      params: {},
      context: devCtx,
      url: new URL('http://127.0.0.1:8787/api/v1/dev/test-login'),
      pattern: '/api/v1/dev/test-login',
    });
    expect(devValid.status).toBe(200);
    expect(await devValid.json<{ userId: string; email: string }>()).toMatchObject({
      userId: 'qa_user',
      email: 'qa@example.com',
    });

    await expectMalformedJson400(
      await devTestLoginAction({
        request: jsonReq('http://127.0.0.1:8787/api/v1/dev/test-login', 'POST', '{bad'),
        params: {},
        context: devCtx,
        url: new URL('http://127.0.0.1:8787/api/v1/dev/test-login'),
        pattern: '/api/v1/dev/test-login',
      }),
    );
    await expectValidation400(
      await devTestLoginAction({
        request: jsonReq('http://127.0.0.1:8787/api/v1/dev/test-login', 'POST', {
          userId: 'guest',
        }),
        params: {},
        context: devCtx,
        url: new URL('http://127.0.0.1:8787/api/v1/dev/test-login'),
        pattern: '/api/v1/dev/test-login',
      }),
      'userId',
    );
    await expectValidation400(
      await devTestLoginAction({
        request: jsonReq('http://127.0.0.1:8787/api/v1/dev/test-login', 'POST', {
          email: 'not-an-email',
        }),
        params: {},
        context: devCtx,
        url: new URL('http://127.0.0.1:8787/api/v1/dev/test-login'),
        pattern: '/api/v1/dev/test-login',
      }),
      'email',
    );
    await expectInternal500(
      await devTestLoginAction({
        request: new Request('http://127.0.0.1:8787/api/v1/dev/test-login', { method: 'POST' }),
        params: {},
        context: devFailCtx,
        url: new URL('http://127.0.0.1:8787/api/v1/dev/test-login'),
        pattern: '/api/v1/dev/test-login',
      }),
    );

    expect(errorSpy).toHaveBeenCalled();
  });
});

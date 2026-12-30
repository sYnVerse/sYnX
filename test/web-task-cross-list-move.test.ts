import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:test';
import { TodoManager } from '../backend/services/to-do-manager';
import { handleUpdateTodoFields } from '../web/app/features/list/actions/task-fields.server';

describe('web task-fields.server cross-list move (#396)', () => {
  const ownerId = 'owner-move-1';
  const otherId = 'owner-move-2';
  const sourceListId = 'list-src';
  const destListId = 'list-dest';
  const privateListId = 'list-private-other';

  beforeEach(async () => {
    await workerEnv.DB.exec('DELETE FROM list_activity');
    await workerEnv.DB.exec('DELETE FROM list_archives');
    await workerEnv.DB.exec('DELETE FROM todos');
    await workerEnv.DB.exec('DELETE FROM lists');

    const now = Date.now();
    await workerEnv.DB.prepare(
      'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(sourceListId, 'Source', ownerId, now, 'private')
      .run();
    await workerEnv.DB.prepare(
      'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(destListId, 'Destination', ownerId, now, 'private')
      .run();
    await workerEnv.DB.prepare(
      'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(privateListId, 'Other Private', otherId, now, 'private')
      .run();
  });

  afterEach(async () => {
    await workerEnv.DB.exec('DELETE FROM list_activity');
    await workerEnv.DB.exec('DELETE FROM list_archives');
    await workerEnv.DB.exec('DELETE FROM todos');
    await workerEnv.DB.exec('DELETE FROM lists');
  });

  function buildContext(formData: FormData, userId = ownerId) {
    return {
      request: new Request('https://synx.christran.io/', { method: 'POST' }),
      formData,
      db: workerEnv.DB,
      env: workerEnv,
      activeListId: sourceListId,
      isLoggedIn: true,
      userId,
      email: 'u@example.com',
      intent: 'updateTodoFields',
      isCollaborative: false,
      listOwnerId: ownerId,
      hasOwnership: userId === ownerId,
      activeShareMode: 'private',
      todoManager: new TodoManager(workerEnv.DB, sourceListId),
      scheduleActivityLog: vi.fn(),
      waitUntil: undefined,
      actorClientId: 'client-1',
      actorDeviceId: 'device-1',
    };
  }

  it('moves a parent task and cascades subtasks to targetListId', async () => {
    const manager = new TodoManager(workerEnv.DB, sourceListId);
    const parent = await manager.create('Parent task');
    const sub = await manager.create('Child subtask', 'none', null, parent.id);

    const fd = new FormData();
    fd.set('id', parent.id);
    fd.set('targetListId', destListId);

    const res = await handleUpdateTodoFields(buildContext(fd));
    expect(res).not.toBeInstanceOf(Response);
    expect(res).toMatchObject({ success: true });

    const srcTodos = await new TodoManager(workerEnv.DB, sourceListId).list();
    const destTodos = await new TodoManager(workerEnv.DB, destListId).list();
    expect(srcTodos).toHaveLength(0);
    expect(destTodos.map((t) => t.id).sort()).toEqual([parent.id, sub.id].sort());
  });

  it('enforces destination list permission and existence checks', async () => {
    const manager = new TodoManager(workerEnv.DB, sourceListId);
    const parent = await manager.create('Task');

    const missingFd = new FormData();
    missingFd.set('id', parent.id);
    missingFd.set('targetListId', 'does-not-exist');
    const missingRes = await handleUpdateTodoFields(buildContext(missingFd));
    expect(missingRes).toBeInstanceOf(Response);
    if (!(missingRes instanceof Response)) throw new Error('Expected Response');
    expect(missingRes.status).toBe(404);

    const deniedFd = new FormData();
    deniedFd.set('id', parent.id);
    deniedFd.set('targetListId', privateListId);
    const deniedRes = await handleUpdateTodoFields(buildContext(deniedFd));
    expect(deniedRes).toBeInstanceOf(Response);
    if (!(deniedRes instanceof Response)) throw new Error('Expected Response');
    expect(deniedRes.status).toBe(403);
  });

  it('rejects moving a subtask independently', async () => {
    const manager = new TodoManager(workerEnv.DB, sourceListId);
    const parent = await manager.create('Parent');
    const sub = await manager.create('Subtask', 'none', null, parent.id);

    const fd = new FormData();
    fd.set('id', sub.id);
    fd.set('targetListId', destListId);

    const res = await handleUpdateTodoFields(buildContext(fd));
    expect(res).toBeInstanceOf(Response);
    if (!(res instanceof Response)) throw new Error('Expected Response');
    expect(res.status).toBe(400);
  });
});

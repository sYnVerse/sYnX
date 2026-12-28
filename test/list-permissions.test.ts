import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { RouterContextProvider } from 'react-router';
import { cloudflareContext } from '../backend/services/context.server';
import { loader as listByIdLoader } from '../backend/api/v1/lists.$id';
import {
  canDeleteTaskDirectly,
  canEditList,
  getListPermissionPresentation,
  isOwnTaskTree,
  getShareModeLabel,
} from '../shared/list-permissions';

describe('getListPermissionPresentation', () => {
  it('shows private copy for owners', () => {
    const p = getListPermissionPresentation({
      shareMode: 'private',
      isOwner: true,
      canEdit: true,
    });
    expect(p.label).toBe('Private');
    expect(p.icon).toBe('lock');
    expect(p.tone).toBe('private');
    expect(p.description).toMatch(/Only you/i);
  });

  it('shows view-only copy for non-owners on public_read', () => {
    const p = getListPermissionPresentation({
      shareMode: 'public_read',
      isOwner: false,
      canEdit: false,
    });
    expect(p.label).toBe('View-Only');
    expect(p.icon).toBe('eye');
    expect(p.tone).toBe('view_only');
    expect(p.description).toMatch(/Editing is disabled/i);
  });

  it('includes owner display name in non-owner view-only copy', () => {
    const p = getListPermissionPresentation({
      shareMode: 'public_read',
      isOwner: false,
      canEdit: false,
      ownerDisplayName: 'Chris',
    });
    expect(p.description).toMatch(/Shared by Chris/i);
    expect(p.description).not.toContain('@');
  });

  it('shows owner-facing view-only sharing status', () => {
    const p = getListPermissionPresentation({
      shareMode: 'public_read',
      isOwner: true,
      canEdit: true,
    });
    expect(p.label).toBe('View-Only');
    expect(p.description).toMatch(/Anyone with the link can view/i);
  });

  it('shows collaborative copy for non-owners on public_edit', () => {
    const p = getListPermissionPresentation({
      shareMode: 'public_edit',
      isOwner: false,
      canEdit: true,
    });
    expect(p.label).toBe('Collaborative');
    expect(p.icon).toBe('users');
    expect(p.tone).toBe('collaborative');
    expect(p.description).toMatch(/shared collaborative|collaborative list/i);
  });

  it('includes owner display name in non-owner collaborative copy', () => {
    const p = getListPermissionPresentation({
      shareMode: 'public_edit',
      isOwner: false,
      canEdit: true,
      ownerDisplayName: 'Ada',
    });
    expect(p.description).toMatch(/Shared by Ada/i);
  });

  it('shows collaborative sharing status for owners', () => {
    const p = getListPermissionPresentation({
      shareMode: 'public_edit',
      isOwner: true,
      canEdit: true,
    });
    expect(p.label).toBe('Collaborative');
    expect(p.description).toMatch(/signed-in users can edit/i);
  });
});

describe('getShareModeLabel', () => {
  it('maps modes to picker labels', () => {
    expect(getShareModeLabel('private')).toBe('Private');
    expect(getShareModeLabel('public_read')).toBe('View-Only');
    expect(getShareModeLabel('public_edit')).toBe('Collaborative');
  });
});

describe('canEditList', () => {
  it('allows owners to edit any list regardless of share mode or sign-in state', () => {
    expect(canEditList('private', true, true)).toBe(true);
    expect(canEditList('public_read', true, true)).toBe(true);
    expect(canEditList('public_edit', true, true)).toBe(true);
  });

  it('requires sign-in for non-owners on collaborative lists', () => {
    expect(canEditList('public_edit', false, true)).toBe(true);
    expect(canEditList('public_edit', false, false)).toBe(false);
  });

  it('disallows non-owners on view-only and private lists even when signed in', () => {
    expect(canEditList('public_read', false, true)).toBe(false);
    expect(canEditList('private', false, true)).toBe(false);
    expect(canEditList('public_read', false, false)).toBe(false);
    expect(canEditList('private', false, false)).toBe(false);
  });
});

describe('canDeleteTaskDirectly / isOwnTaskTree', () => {
  const me = 'user-me';
  const other = 'user-other';
  const tasks = [
    { id: 'mine', parentId: null, createdBy: me },
    { id: 'theirs', parentId: null, createdBy: other },
    { id: 'legacy', parentId: null, createdBy: null },
    { id: 'mine-mixed', parentId: null, createdBy: me },
    { id: 'mixed-sub', parentId: 'mine-mixed', createdBy: other },
    { id: 'mine-clean', parentId: null, createdBy: me },
    { id: 'clean-sub', parentId: 'mine-clean', createdBy: me },
    { id: 'clean-subsub', parentId: 'clean-sub', createdBy: me },
  ];
  const collab = (taskId: string) =>
    canDeleteTaskDirectly({ tasks, taskId, userId: me, isOwner: false, canEdit: true });

  it('lets a collaborator delete a task they added', () => {
    expect(collab('mine')).toBe(true);
  });

  it('needs approval for a task someone else added', () => {
    expect(collab('theirs')).toBe(false);
  });

  it("treats tasks with no recorded creator as someone else's", () => {
    expect(collab('legacy')).toBe(false);
  });

  it('needs approval when a subtask was added by someone else', () => {
    expect(collab('mine-mixed')).toBe(false);
    expect(collab('mine-clean')).toBe(true);
    expect(collab('clean-sub')).toBe(true);
  });

  it('always lets the owner delete directly', () => {
    expect(
      canDeleteTaskDirectly({ tasks, taskId: 'theirs', userId: me, isOwner: true, canEdit: true }),
    ).toBe(true);
  });

  it("never lets people who can't edit delete", () => {
    expect(
      canDeleteTaskDirectly({ tasks, taskId: 'mine', userId: me, isOwner: false, canEdit: false }),
    ).toBe(false);
  });

  it('needs a signed-in user and an existing task', () => {
    expect(isOwnTaskTree(tasks, 'mine', null)).toBe(false);
    expect(isOwnTaskTree(tasks, 'mine', '')).toBe(false);
    expect(isOwnTaskTree(tasks, 'missing', me)).toBe(false);
  });
});

describe('GET /api/v1/lists/:id private list auth responses (#355)', () => {
  const privateListId = 'priv-list-auth-355';

  function makeContext() {
    const ctx = new RouterContextProvider();
    ctx.set(cloudflareContext, {
      env: env as unknown as Env,
      ctx: { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext,
    });
    return ctx;
  }

  beforeEach(async () => {
    await env.DB.prepare('DELETE FROM lists WHERE id = ?').bind(privateListId).run();
    await env.DB.prepare(
      'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(privateListId, 'Private List', 'owner-355', Date.now(), 'private')
      .run();
  });

  it('returns 401 when an invalid or expired Bearer token is sent for a private list', async () => {
    const request = new Request(`https://example.com/api/v1/lists/${privateListId}`, {
      headers: { Authorization: 'Bearer expired-or-invalid-token' },
    });
    const response = await listByIdLoader({
      request,
      params: { id: privateListId },
      context: makeContext(),
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it('still returns 403 with requiresAuth: true when no Authorization header is sent', async () => {
    const request = new Request(`https://example.com/api/v1/lists/${privateListId}`);
    const response = await listByIdLoader({
      request,
      params: { id: privateListId },
      context: makeContext(),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: 'This list is private',
      code: 'PRIVATE_LIST',
      requiresAuth: true,
    });
  });
});

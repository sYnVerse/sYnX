import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { env } from 'cloudflare:test';

let currentApiUser: { userId: string; email: string; token: string } | null = null;
vi.mock('../backend/services/auth-context.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../backend/services/auth-context.server')>();
  return {
    ...actual,
    getRequestApiAuth: vi.fn(async () => currentApiUser),
  };
});

import { cloudflareContext } from '../backend/services/context.server';
import { action as claimAction } from '../backend/api/v1/todos.$id.claim';
import { action as todoByIdAction } from '../backend/api/v1/todos.$id';
import { loader as todosLoader } from '../backend/api/v1/todos';
import { action as unfurlAction } from '../backend/api/v1/wishlist.unfurl';
import { logListActivity } from '../backend/services/list-activity.server';
import { sha256Hex, validateWishlistItemFields } from '../backend/services/wishlist.server';
import {
  isChallengePageTitle,
  parseWishlistHtmlMetadata,
  unfurlWishlistUrl,
  validateUnfurlTargetUrl,
} from '../backend/services/wishlist-unfurl.server';
import {
  extractTitleFromProductUrl,
  getWishlistStorePill,
  splitWishlistShareText,
  stripWishlistTrackingParams,
} from '@synx/shared';

function makeContext(user: { userId: string; email: string; token: string } | null) {
  currentApiUser = user;
  const ctx = new RouterContextProvider();
  ctx.set(cloudflareContext, {
    env: { ...env } as unknown as Env,
    ctx: { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext,
  });
  return ctx;
}

function extractCookie(res: Response, name: string): string | null {
  const setCookie = res.headers.get('Set-Cookie');
  if (!setCookie) return null;
  const re = new RegExp(`${name}=([^;]+)`);
  const match = setCookie.match(re);
  return match ? decodeURIComponent(match[1]) : null;
}

describe('Wishlist Mode (#489)', () => {
  let db: D1Database;
  const now = 1_700_000_000_000;
  const ownerId = 'owner-wl-1';
  const otherUserA = 'user-wl-a';
  const otherUserB = 'user-wl-b';
  const listId = 'wishlist-1';
  const todoId = 'gift-1';

  beforeEach(async () => {
    db = env.DB;
  });

  afterEach(async () => {
    currentApiUser = null;
    await db.exec('DELETE FROM pending_delete_requests');
    await db.exec('DELETE FROM list_activity');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
    await db.exec('DELETE FROM user_settings');
  });

  async function seedWishlist(
    options: {
      id?: string;
      shareMode?: string;
      isWishlist?: number;
      hideClaims?: number;
    } = {},
  ) {
    await db
      .prepare(
        `INSERT INTO lists (id, name, owner_id, created_at, share_mode, is_wishlist, hide_claims_from_owner)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        options.id ?? listId,
        'Christmas Wishlist',
        ownerId,
        now - 10_000,
        options.shareMode ?? 'public_read',
        options.isWishlist ?? 1,
        options.hideClaims ?? 1,
      )
      .run();
  }

  async function seedGift(id = todoId, targetListId = listId) {
    await db
      .prepare(
        `INSERT INTO todos (id, list_id, text, completed, created_at, item_url, item_price)
         VALUES (?, ?, ?, 0, ?, ?, ?)`,
      )
      .bind(
        id,
        targetListId,
        'Sony WH-1000XM5',
        now - 5_000,
        'https://www.amazon.com/dp/B09XS7JWHH',
        '$348.00',
      )
      .run();
  }

  describe('Guest claiming, cookie undo, and authorization', () => {
    it('issues HttpOnly Secure cookie, hashes token in D1, prevents duplicates, and enforces undo ownership', async () => {
      await seedWishlist({ shareMode: 'public_read', isWishlist: 1, hideClaims: 1 });
      await seedGift();

      // 1. Guest claims gift
      const claimReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '  Aunt May  ' }),
      });
      const claimRes = await claimAction({
        request: claimReq,
        params: { id: todoId },
        context: makeContext(null),
        url: new URL(claimReq.url),
        pattern: '/api/v1/todos/:id/claim',
      });
      expect(claimRes.status).toBe(200);
      const setCookie = claimRes.headers.get('Set-Cookie') || '';
      expect(setCookie).toContain('synx_wishlist_claimer=');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).toContain('Secure');

      const claimToken = extractCookie(claimRes, 'synx_wishlist_claimer');
      expect(claimToken).toBeTruthy();

      const claimBody = (await claimRes.json()) as Record<string, unknown>;
      expect(claimBody.isClaimed).toBe(true);
      expect(claimBody.claimedByName).toBe('Aunt May');
      expect(claimBody.claimedByMe).toBe(true);
      expect(claimBody).not.toHaveProperty('claimerTokenHash');
      expect(claimBody).not.toHaveProperty('claimer_token_hash');
      expect(claimBody).not.toHaveProperty('claimedByUserId');
      expect(claimBody).not.toHaveProperty('claimed_by_user_id');

      // Token in D1 must be SHA-256 hex digest, never raw UUID
      const row = await db
        .prepare('SELECT claimer_token_hash, claimed_by_name, claimed_at FROM todos WHERE id = ?')
        .bind(todoId)
        .first<{ claimer_token_hash: string; claimed_by_name: string; claimed_at: number }>();
      expect(row?.claimed_by_name).toBe('Aunt May');
      expect(row?.claimed_at).toBeTypeOf('number');
      expect(row?.claimer_token_hash).not.toBe(claimToken);
      expect(row?.claimer_token_hash).toBe(await sha256Hex(claimToken!));

      // 2. Duplicate claim rejected with 409
      const dupReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Uncle Ben' }),
      });
      const dupRes = await claimAction({
        request: dupReq,
        params: { id: todoId },
        context: makeContext(null),
        url: new URL(dupReq.url),
        pattern: '/api/v1/todos/:id/claim',
      });
      expect(dupRes.status).toBe(409);

      // 3. Wrong cookie cannot unclaim (403)
      const wrongReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}/claim`, {
        method: 'DELETE',
        headers: { Cookie: `synx_wishlist_claimer=${crypto.randomUUID()}` },
      });
      const wrongRes = await claimAction({
        request: wrongReq,
        params: { id: todoId },
        context: makeContext(null),
        url: new URL(wrongReq.url),
        pattern: '/api/v1/todos/:id/claim',
      });
      expect(wrongRes.status).toBe(403);

      // 4. Matching guest cookie can unclaim
      const undoReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}/claim`, {
        method: 'DELETE',
        headers: { Cookie: `synx_wishlist_claimer=${claimToken}` },
      });
      const undoRes = await claimAction({
        request: undoReq,
        params: { id: todoId },
        context: makeContext(null),
        url: new URL(undoReq.url),
        pattern: '/api/v1/todos/:id/claim',
      });
      expect(undoRes.status).toBe(200);
      const afterRow = await db
        .prepare('SELECT claimed_at, claimer_token_hash FROM todos WHERE id = ?')
        .bind(todoId)
        .first<{ claimed_at: number | null; claimer_token_hash: string | null }>();
      expect(afterRow?.claimed_at).toBeNull();
      expect(afterRow?.claimer_token_hash).toBeNull();
    });

    it('blocks list owner from claiming their own wishlist item (403)', async () => {
      await seedWishlist({ shareMode: 'public_read', isWishlist: 1, hideClaims: 1 });
      await seedGift();

      const req = new Request(`https://synx.christran.io/api/v1/todos/${todoId}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Owner' }),
      });
      const res = await claimAction({
        request: req,
        params: { id: todoId },
        context: makeContext({ userId: ownerId, email: 'owner@example.com', token: 'tok' }),
        url: new URL(req.url),
        pattern: '/api/v1/todos/:id/claim',
      });
      expect(res.status).toBe(403);
    });

    it('allows signed-in non-owner to claim and unclaim, rejecting other users', async () => {
      await seedWishlist({ shareMode: 'public_edit', isWishlist: 1, hideClaims: 1 });
      await seedGift();

      const claimReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Chris' }),
      });
      const claimRes = await claimAction({
        request: claimReq,
        params: { id: todoId },
        context: makeContext({ userId: otherUserA, email: 'a@example.com', token: 'tok-a' }),
        url: new URL(claimReq.url),
        pattern: '/api/v1/todos/:id/claim',
      });
      expect(claimRes.status).toBe(200);

      // Different signed-in user gets 403 on DELETE
      const otherUndoReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}/claim`, {
        method: 'DELETE',
      });
      const otherUndoRes = await claimAction({
        request: otherUndoReq,
        params: { id: todoId },
        context: makeContext({ userId: otherUserB, email: 'b@example.com', token: 'tok-b' }),
        url: new URL(otherUndoReq.url),
        pattern: '/api/v1/todos/:id/claim',
      });
      expect(otherUndoRes.status).toBe(403);

      // Original claimer can unclaim
      const undoReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}/claim`, {
        method: 'DELETE',
      });
      const undoRes = await claimAction({
        request: undoReq,
        params: { id: todoId },
        context: makeContext({ userId: otherUserA, email: 'a@example.com', token: 'tok-a' }),
        url: new URL(undoReq.url),
        pattern: '/api/v1/todos/:id/claim',
      });
      expect(undoRes.status).toBe(200);
    });
  });

  describe('Surprise Mode stripping & activity suppression', () => {
    it('hides claim state from owner when hide_claims_from_owner = 1 and reveals when 0', async () => {
      await seedWishlist({ shareMode: 'public_read', isWishlist: 1, hideClaims: 1 });
      await seedGift();

      // Claim as signed-in non-owner
      const claimReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Secret Santa' }),
      });
      await claimAction({
        request: claimReq,
        params: { id: todoId },
        context: makeContext({ userId: otherUserA, email: 'a@example.com', token: 'tok-a' }),
        url: new URL(claimReq.url),
        pattern: '/api/v1/todos/:id/claim',
      });

      // Activity log must be empty while Surprise Mode is active
      const activityRows = await db
        .prepare('SELECT action FROM list_activity WHERE list_id = ?')
        .bind(listId)
        .all();
      expect(activityRows.results).toHaveLength(0);

      // Even direct logListActivity calls with gift_claimed must no-op under Surprise Mode
      await logListActivity(db, {
        listId,
        taskId: todoId,
        action: 'gift_claimed',
        actorId: otherUserA,
        isOwner: false,
        shareMode: 'public_read',
      });
      const activityAfterDirect = await db
        .prepare('SELECT action FROM list_activity WHERE list_id = ?')
        .bind(listId)
        .all();
      expect(activityAfterDirect.results).toHaveLength(0);

      // Owner GET sees stripped claim state
      const ownerReadReq = new Request(`https://synx.christran.io/api/v1/todos?listId=${listId}`);
      const ownerReadRes = await todosLoader({
        request: ownerReadReq,
        params: {},
        context: makeContext({ userId: ownerId, email: 'owner@example.com', token: 'tok-o' }),
        url: new URL(ownerReadReq.url),
        pattern: '/api/v1/todos',
      });
      const ownerData = (await ownerReadRes.json()) as {
        todos: Array<{
          isClaimed: boolean;
          claimedByName: string | null;
          claimedAt: number | null;
          claimedByMe: boolean;
        }>;
      };
      expect(ownerData.todos[0].isClaimed).toBe(false);
      expect(ownerData.todos[0].claimedByName).toBeNull();
      expect(ownerData.todos[0].claimedAt).toBeNull();
      expect(ownerData.todos[0].claimedByMe).toBe(false);

      // Guest GET sees claimed state (claimedByMe: false)
      const guestReadReq = new Request(`https://synx.christran.io/api/v1/todos?listId=${listId}`);
      const guestReadRes = await todosLoader({
        request: guestReadReq,
        params: {},
        context: makeContext(null),
        url: new URL(guestReadReq.url),
        pattern: '/api/v1/todos',
      });
      const guestData = (await guestReadRes.json()) as {
        todos: Array<{ isClaimed: boolean; claimedByName: string | null; claimedByMe: boolean }>;
      };
      expect(guestData.todos[0].isClaimed).toBe(true);
      expect(guestData.todos[0].claimedByName).toBe('Secret Santa');
      expect(guestData.todos[0].claimedByMe).toBe(false);

      // Toggle Surprise Mode OFF -> owner can now see who claimed what
      await db
        .prepare('UPDATE lists SET hide_claims_from_owner = 0 WHERE id = ?')
        .bind(listId)
        .run();
      const ownerRevealRes = await todosLoader({
        request: ownerReadReq,
        params: {},
        context: makeContext({ userId: ownerId, email: 'owner@example.com', token: 'tok-o' }),
        url: new URL(ownerReadReq.url),
        pattern: '/api/v1/todos',
      });
      const ownerRevealData = (await ownerRevealRes.json()) as {
        todos: Array<{ isClaimed: boolean; claimedByName: string | null }>;
      };
      expect(ownerRevealData.todos[0].isClaimed).toBe(true);
      expect(ownerRevealData.todos[0].claimedByName).toBe('Secret Santa');
    });

    it('does not leak pendingDeleteRequests to anonymous guests on GET /api/v1/todos', async () => {
      await seedWishlist({ shareMode: 'public_read', isWishlist: 1, hideClaims: 1 });
      await seedGift();
      await db
        .prepare(
          `INSERT INTO pending_delete_requests (id, list_id, requester_id, target_type, target_id, created_at)
           VALUES (?, ?, ?, 'task', ?, ?)`,
        )
        .bind('pdr-1', listId, otherUserA, todoId, now)
        .run();

      const guestReadReq = new Request(`https://synx.christran.io/api/v1/todos?listId=${listId}`);
      const guestReadRes = await todosLoader({
        request: guestReadReq,
        params: {},
        context: makeContext(null),
        url: new URL(guestReadReq.url),
        pattern: '/api/v1/todos',
      });
      expect(guestReadRes.status).toBe(200);
      const guestData = (await guestReadRes.json()) as { pendingDeleteRequests: unknown[] };
      expect(guestData.pendingDeleteRequests).toEqual([]);
    });

    it('allows POST /api/v1/todos/:id/claim with Content-Type: application/json and empty body', async () => {
      await seedWishlist({ shareMode: 'public_read', isWishlist: 1, hideClaims: 1 });
      await seedGift();

      const req = new Request(`https://synx.christran.io/api/v1/todos/${todoId}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '',
      });
      const res = await claimAction({
        request: req,
        params: { id: todoId },
        context: makeContext(null),
        url: new URL(req.url),
        pattern: '/api/v1/todos/:id/claim',
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { isClaimed: boolean; claimedByName: string | null };
      expect(body.isClaimed).toBe(true);
      expect(body.claimedByName).toBeNull();
    });

    it('preserves viewer-scoped claim state on PATCH /api/v1/todos/:id', async () => {
      await seedWishlist({ shareMode: 'public_edit', isWishlist: 1, hideClaims: 1 });
      await seedGift();

      // Claim as otherUserA
      const claimReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Alice' }),
      });
      await claimAction({
        request: claimReq,
        params: { id: todoId },
        context: makeContext({ userId: otherUserA, email: 'a@example.com', token: 'tok-a' }),
        url: new URL(claimReq.url),
        pattern: '/api/v1/todos/:id/claim',
      });

      // Collaborator PATCH keeps isClaimed: true, claimedByMe: true
      const collabPatchReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemNotes: 'Blue color preferred' }),
      });
      const collabPatchRes = await todoByIdAction({
        request: collabPatchReq,
        params: { id: todoId },
        context: makeContext({ userId: otherUserA, email: 'a@example.com', token: 'tok-a' }),
        url: new URL(collabPatchReq.url),
        pattern: '/api/v1/todos/:id',
      });
      expect(collabPatchRes.status).toBe(200);
      const collabBody = (await collabPatchRes.json()) as {
        todo: { isClaimed: boolean; claimedByName: string | null; claimedByMe: boolean };
      };
      expect(collabBody.todo.isClaimed).toBe(true);
      expect(collabBody.todo.claimedByName).toBe('Alice');
      expect(collabBody.todo.claimedByMe).toBe(true);

      // Owner PATCH while Surprise Mode ON still strips claim state
      const ownerHiddenReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemPrice: '$329.00' }),
      });
      const ownerHiddenRes = await todoByIdAction({
        request: ownerHiddenReq,
        params: { id: todoId },
        context: makeContext({ userId: ownerId, email: 'owner@example.com', token: 'tok-o' }),
        url: new URL(ownerHiddenReq.url),
        pattern: '/api/v1/todos/:id',
      });
      expect(ownerHiddenRes.status).toBe(200);
      const ownerHiddenBody = (await ownerHiddenRes.json()) as {
        todo: { isClaimed: boolean; claimedByName: string | null; claimedByMe: boolean };
      };
      expect(ownerHiddenBody.todo.isClaimed).toBe(false);
      expect(ownerHiddenBody.todo.claimedByName).toBeNull();
      expect(ownerHiddenBody.todo.claimedByMe).toBe(false);

      // Owner PATCH after Surprise Mode OFF preserves claim state
      await db
        .prepare('UPDATE lists SET hide_claims_from_owner = 0 WHERE id = ?')
        .bind(listId)
        .run();
      const ownerVisibleReq = new Request(`https://synx.christran.io/api/v1/todos/${todoId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemPrice: '$319.00' }),
      });
      const ownerVisibleRes = await todoByIdAction({
        request: ownerVisibleReq,
        params: { id: todoId },
        context: makeContext({ userId: ownerId, email: 'owner@example.com', token: 'tok-o' }),
        url: new URL(ownerVisibleReq.url),
        pattern: '/api/v1/todos/:id',
      });
      expect(ownerVisibleRes.status).toBe(200);
      const ownerVisibleBody = (await ownerVisibleRes.json()) as {
        todo: { isClaimed: boolean; claimedByName: string | null; claimedByMe: boolean };
      };
      expect(ownerVisibleBody.todo.isClaimed).toBe(true);
      expect(ownerVisibleBody.todo.claimedByName).toBe('Alice');
      expect(ownerVisibleBody.todo.claimedByMe).toBe(false);
    });
  });

  describe('Wishlist metadata validation', () => {
    it('allows http/https item_url and https-only item_image_url', () => {
      const ok = validateWishlistItemFields({
        itemUrl: 'https://www.amazon.com/dp/B09XS7JWHH?tag=abc-20&ref=sr_1_1',
        itemImageUrl: 'https://images.example.com/item.jpg',
        itemPrice: '$49.99',
        itemNotes: 'Matte black',
      });
      expect(ok.ok).toBe(true);
      if (ok.ok) {
        expect(ok.values.itemUrl).toBe('https://www.amazon.com/dp/B09XS7JWHH');
        expect(ok.values.itemImageUrl).toBe('https://images.example.com/item.jpg');
      }

      const badImage = validateWishlistItemFields({
        itemImageUrl: 'http://images.example.com/insecure.jpg',
      });
      expect(badImage.ok).toBe(false);

      const badUrl = validateWishlistItemFields({
        itemUrl: 'javascript:alert(1)',
      });
      expect(badUrl.ok).toBe(false);
    });
  });

  describe('OpenGraph unfurl SSRF guards, WAF detection, & HTML parsing', () => {
    it('blocks private, loopback, link-local, metadata, and non-http(s) URLs', () => {
      expect(validateUnfurlTargetUrl('file:///etc/passwd')).toBeNull();
      expect(validateUnfurlTargetUrl('ftp://example.com/item')).toBeNull();
      expect(validateUnfurlTargetUrl('http://localhost:8787')).toBeNull();
      expect(validateUnfurlTargetUrl('http://127.0.0.1/secret')).toBeNull();
      expect(validateUnfurlTargetUrl('http://10.0.0.1/admin')).toBeNull();
      expect(validateUnfurlTargetUrl('http://172.16.0.5/internal')).toBeNull();
      expect(validateUnfurlTargetUrl('http://192.168.1.1/router')).toBeNull();
      expect(validateUnfurlTargetUrl('http://169.254.169.254/latest/meta-data')).toBeNull();
      expect(validateUnfurlTargetUrl('http://[::1]/loopback')).toBeNull();
      expect(validateUnfurlTargetUrl('http://[::127.0.0.1]/')).toBeNull();
      expect(validateUnfurlTargetUrl('http://[::2]/')).toBeNull();
      expect(validateUnfurlTargetUrl('http://[ff02::1]/')).toBeNull();
      expect(validateUnfurlTargetUrl('http://[64:ff9b::127.0.0.1]/')).toBeNull();
      expect(validateUnfurlTargetUrl('http://[fc00::1]/ula')).toBeNull();
      expect(validateUnfurlTargetUrl('http://[fe80::1]/ll')).toBeNull();
      expect(validateUnfurlTargetUrl('http://metadata.google.internal/')).toBeNull();
      expect(validateUnfurlTargetUrl('http://service.local/api')).toBeNull();
      expect(validateUnfurlTargetUrl('https://www.amazon.com/dp/B09XS7JWHH')).not.toBeNull();
    });

    it('rejects unauthenticated requests to POST /api/v1/wishlist/unfurl', async () => {
      const req = new Request('https://synx.christran.io/api/v1/wishlist/unfurl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://example.com/product' }),
      });
      const res = await unfurlAction({
        request: req,
        params: {},
        context: makeContext(null),
        url: new URL(req.url),
        pattern: '/api/v1/wishlist/unfurl',
      });
      expect(res.status).toBe(401);
    });

    it('blocks redirect targets pointing to internal IPs and cancels redirect body', async () => {
      const cancelSpy = vi.fn(async () => {});
      const mockFetch = vi.fn(async () => {
        const res = new Response('redirecting...', {
          status: 302,
          headers: { Location: 'http://127.0.0.1/admin' },
        });
        if (res.body) {
          vi.spyOn(res.body, 'cancel').mockImplementation(cancelSpy);
        }
        return res;
      }) as unknown as typeof fetch;

      const result = await unfurlWishlistUrl('https://public.example.com/go', mockFetch);
      expect(result.ok).toBe(false);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    });

    it('detects common WAF/CAPTCHA challenge page titles and HTTP block codes', async () => {
      for (const title of [
        'Robot Check',
        'Sorry! Something went wrong!',
        'Amazon.com',
        'Access Denied',
        'Just a moment...',
        'Attention Required! | Cloudflare',
        'Verify you are human',
        'Pardon Our Interruption',
      ]) {
        expect(isChallengePageTitle(title)).toBe(true);
      }

      const blockedFetch = vi.fn(
        async () =>
          new Response('<html><title>Robot Check</title></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          }),
      ) as unknown as typeof fetch;
      const result = await unfurlWishlistUrl(
        'https://www.amazon.com/Sony-WH-1000XM5-Headphones/dp/B09XS7JWHH?tag=foo-20&ref=sr_1_1',
        blockedFetch,
      );
      expect(result.ok).toBe(true);
      expect(result.partial).toBe(true);
      expect(result.blocked).toBe(true);
      expect(result.title).toBe('Sony WH 1000XM5 Headphones');
      expect(result.url).toBe('https://www.amazon.com/Sony-WH-1000XM5-Headphones/dp/B09XS7JWHH');
      expect(result.domain).toBe('amazon.com');

      const status403Fetch = vi.fn(
        async () => new Response('Denied', { status: 403 }),
      ) as unknown as typeof fetch;
      const walmart = await unfurlWishlistUrl(
        'https://www.walmart.com/ip/Apple-AirPods-Pro-2nd-Gen/5689919121',
        status403Fetch,
      );
      expect(walmart.ok).toBe(true);
      expect(walmart.partial).toBe(true);
      expect(walmart.blocked).toBe(true);
      expect(walmart.title).toBe('Apple AirPods Pro 2nd Gen');
      expect(walmart.domain).toBe('walmart.com');
    });

    it('parses OG tags, JSON-LD Product offers, and Amazon selectors', () => {
      const ogHtml = `
        <html>
          <head>
            <meta property="og:title" content="Keychron Q1 Pro" />
            <meta property="og:image" content="https://cdn.keychron.com/q1.jpg" />
            <meta property="product:price:amount" content="199.00" />
            <meta property="product:price:currency" content="USD" />
            <meta property="og:description" content="Wireless mechanical keyboard" />
          </head>
        </html>
      `;
      const og = parseWishlistHtmlMetadata(ogHtml, 'https://keychron.com/products/q1-pro');
      expect(og.blocked).toBe(false);
      expect(og.title).toBe('Keychron Q1 Pro');
      expect(og.imageUrl).toBe('https://cdn.keychron.com/q1.jpg');
      expect(og.price).toBe('$199.00');
      expect(og.notes).toBe('Wireless mechanical keyboard');

      const jsonLdHtml = `
        <html>
          <head>
            <title>Store Item</title>
            <script type="application/ld+json">
              {"@type":"Product","name":"LEGO Star Wars","image":"https://lego.com/img.png","offers":{"price":"159.99","priceCurrency":"USD"}}
            </script>
          </head>
        </html>
      `;
      const ld = parseWishlistHtmlMetadata(jsonLdHtml, 'https://lego.com/product/star-wars');
      expect(ld.price).toBe('$159.99');
      expect(ld.imageUrl).toBe('https://lego.com/img.png');

      const amazonHtml = `
        <html>
          <head><title>Sony Headphones - Amazon</title></head>
          <body>
            <span id="productTitle">  Sony WH-1000XM5 Wireless  </span>
            <img id="landingImage" data-old-hires="https://m.media-amazon.com/images/sony.jpg" />
            <span class="a-price"><span class="a-offscreen">$348.00</span></span>
          </body>
        </html>
      `;
      const amz = parseWishlistHtmlMetadata(amazonHtml, 'https://amazon.com/dp/B09XS7JWHH');
      expect(amz.title).toBe('Sony WH-1000XM5 Wireless');
      expect(amz.imageUrl).toBe('https://m.media-amazon.com/images/sony.jpg');
      expect(amz.price).toBe('$348.00');
    });

    it('decodes HTML entities in a single pass without double-unescaping', () => {
      const html = `
        <html>
          <head>
            <meta property="og:title" content="Cable &amp;lt;USB-C&amp;gt; &amp;quot;Pro&amp;quot;" />
            <meta property="og:description" content="5 &lt; 10 &amp; &#39;fast&#39; &#x2122;" />
          </head>
        </html>
      `;
      const parsed = parseWishlistHtmlMetadata(html, 'https://example.com/product/cable');
      expect(parsed.title).toBe('Cable &lt;USB-C&gt; &quot;Pro&quot;');
      expect(parsed.notes).toBe("5 < 10 & 'fast' ™");
    });

    it('parses Amazon selectors past 256 KB of leading HTML', () => {
      const padding = '<!-- padding -->'.repeat(20_000); // ~320 KB
      const amazonHtml = `
        <html>
          <head><title>Sony Headphones - Amazon</title></head>
          <body>
            ${padding}
            <span id="productTitle">Sony WH-1000XM5 Wireless</span>
            <img id="landingImage" data-old-hires="https://m.media-amazon.com/images/sony.jpg" />
            <span class="a-price"><span class="a-offscreen">$348.00</span></span>
          </body>
        </html>
      `;
      expect(amazonHtml.length).toBeGreaterThan(256 * 1024);
      const parsed = parseWishlistHtmlMetadata(amazonHtml, 'https://www.amazon.com/dp/B09XS7JWHH');
      expect(parsed.blocked).toBe(false);
      expect(parsed.title).toBe('Sony WH-1000XM5 Wireless');
      expect(parsed.imageUrl).toBe('https://m.media-amazon.com/images/sony.jpg');
      expect(parsed.price).toBe('$348.00');
    });

    it('retries once with WhatsApp/2.24.0 A on 403/503/challenge and succeeds on product HTML', async () => {
      const productHtml = `
        <html>
          <head>
            <meta property="og:title" content="Keychron Q1 Pro" />
            <meta property="og:image" content="https://cdn.keychron.com/q1.jpg" />
            <meta property="product:price:amount" content="199.00" />
            <meta property="product:price:currency" content="USD" />
          </head>
        </html>
      `;

      for (const firstResponseFactory of [
        () => new Response('Denied', { status: 403 }),
        () => new Response('Unavailable', { status: 503 }),
        () =>
          new Response('<html><title>Robot Check</title></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          }),
      ]) {
        const seenUserAgents: string[] = [];
        const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
          const headers = init?.headers as Record<string, string> | undefined;
          seenUserAgents.push(headers?.['User-Agent'] ?? '');
          if (seenUserAgents.length === 1) {
            return firstResponseFactory();
          }
          return new Response(productHtml, {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        }) as unknown as typeof fetch;

        const result = await unfurlWishlistUrl(
          'https://www.example.com/products/q1-pro',
          mockFetch,
        );
        expect(mockFetch).toHaveBeenCalledTimes(2);
        expect(seenUserAgents[0]).toContain('sYnXWishlistBot/1.0');
        expect(seenUserAgents[1]).toBe('WhatsApp/2.24.0 A');
        expect(result.ok).toBe(true);
        expect(result.blocked).toBe(false);
        expect(result.partial).toBe(false);
        expect(result.title).toBe('Keychron Q1 Pro');
        expect(result.price).toBe('$199.00');
        expect(result.imageUrl).toBe('https://cdn.keychron.com/q1.jpg');
      }
    });

    it('follows up to 5 redirects before parsing the destination page', async () => {
      let calls = 0;
      const mockFetch = vi.fn(async () => {
        calls++;
        if (calls <= 5) {
          return new Response('redirect', {
            status: 302,
            headers: { Location: `https://example.com/hop-${calls}` },
          });
        }
        return new Response(
          `<html><head><meta property="og:title" content="Final Product" /><meta property="product:price:amount" content="49.99" /></head></html>`,
          { status: 200, headers: { 'Content-Type': 'text/html' } },
        );
      }) as unknown as typeof fetch;

      const result = await unfurlWishlistUrl('https://a.co/d/abc123', mockFetch);
      expect(mockFetch).toHaveBeenCalledTimes(6);
      expect(result.ok).toBe(true);
      expect(result.title).toBe('Final Product');
      expect(result.price).toBe('$49.99');
      expect(result.url).toBe('https://example.com/hop-5');
    });
  });

  describe('Shared URL helpers & store pill derivation', () => {
    it('splits combined Share-sheet text + URL', () => {
      expect(splitWishlistShareText('Sony WH-1000XM5 Headphones https://a.co/d/abc123')).toEqual({
        title: 'Sony WH-1000XM5 Headphones',
        url: 'https://a.co/d/abc123',
      });

      expect(splitWishlistShareText('https://target.com/p/item/-/A-12345')).toEqual({
        title: null,
        url: 'https://target.com/p/item/-/A-12345',
      });

      expect(splitWishlistShareText('Coffee mug')).toEqual({
        title: 'Coffee mug',
        url: null,
      });
    });

    it('strips tracking params and extracts slugs across major retailers', () => {
      expect(
        stripWishlistTrackingParams(
          'https://www.amazon.com/Some-Product/dp/B09XS7JWHH/ref=sr_1_1?tag=mytag-20&utm_source=x&dib=1&dib_tag=se&qid=99&sr=8-1',
        ),
      ).toBe('https://www.amazon.com/Some-Product/dp/B09XS7JWHH');

      expect(
        extractTitleFromProductUrl(
          'https://www.amazon.com/Sony-WH-1000XM5-Headphones/dp/B09XS7JWHH',
        ),
      ).toBe('Sony WH 1000XM5 Headphones');
      expect(
        extractTitleFromProductUrl(
          'https://www.walmart.com/ip/Ninja-Creami-Ice-Cream-Maker/12345678',
        ),
      ).toBe('Ninja Creami Ice Cream Maker');
      expect(
        extractTitleFromProductUrl('https://www.target.com/p/kitchenaid-stand-mixer/-/A-12345678'),
      ).toBe('kitchenaid stand mixer');
      expect(
        extractTitleFromProductUrl('https://www.bestbuy.com/site/apple-macbook-air-13/6509650.p'),
      ).toBe('apple macbook air 13');
      expect(
        extractTitleFromProductUrl('https://www.homedepot.com/p/dewalt-20v-max-drill/312345678'),
      ).toBe('dewalt 20v max drill');
      expect(
        extractTitleFromProductUrl('https://keychron.com/products/keychron-q1-pro-keyboard'),
      ).toBe('keychron q1 pro keyboard');
    });

    it('derives curated store pills, fallback hostnames, and rejects invalid URLs', () => {
      expect(getWishlistStorePill('https://a.co/d/xyz')).toMatchObject({
        domain: 'a.co',
        label: 'Amazon',
        accent: 'amber',
        isCurated: true,
      });
      expect(getWishlistStorePill('https://m.amazon.com/dp/B09XS7JWHH')).toMatchObject({
        domain: 'amazon.com',
        label: 'Amazon',
        isCurated: true,
      });
      expect(getWishlistStorePill('https://www.target.com/p/x/-/A-1')).toMatchObject({
        domain: 'target.com',
        label: 'Target',
        accent: 'red',
        isCurated: true,
      });
      expect(getWishlistStorePill('https://shop.bestbuy.com/site/x/1.p')).toMatchObject({
        domain: 'bestbuy.com',
        label: 'Best Buy',
        isCurated: true,
      });
      expect(getWishlistStorePill('https://www.keychron.com/products/q1')).toMatchObject({
        domain: 'keychron.com',
        label: 'keychron.com',
        accent: 'neutral',
        isCurated: false,
      });
      expect(getWishlistStorePill('javascript:alert(1)')).toBeNull();
      expect(getWishlistStorePill('')).toBeNull();
      expect(getWishlistStorePill(null)).toBeNull();
    });
  });
});

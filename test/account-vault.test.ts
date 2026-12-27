import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { env } from 'cloudflare:test';
import {
  MAX_WEB_ACCOUNTS,
  clearVault,
  countVaultAccounts,
  generateVaultId,
  getVaultAccount,
  listVaultAccounts,
  removeVaultAccount,
  updateVaultAccountTokens,
  upsertVaultAccount,
} from '../backend/services/account-vault.server';
import {
  ACCOUNT_VAULT_COOKIE,
  clearAccountVaultCookie,
  parseAccountVaultCookie,
  parsePkceCookie,
  parseSafeRedirectTo,
  serializeAccountVaultCookie,
  serializePkceCookie,
} from '../backend/services/auth-cookies.server';
import { shouldResolveWebAuth } from '../backend/services/auth-context.server';
import { mintLocalTestToken } from '../backend/services/auth.server';
import { activateWebAccountSlot } from '../backend/services/web-account-switch.server';

describe('Web multi-account vault & cookies (#270)', () => {
  const db = env.DB;
  let vaultId: string;

  beforeEach(async () => {
    vaultId = generateVaultId();
    await db.exec('DELETE FROM web_account_slots; DELETE FROM user_settings;');
  });

  afterEach(async () => {
    await db.exec('DELETE FROM web_account_slots; DELETE FROM user_settings;');
  });

  it('enforces MAX_WEB_ACCOUNTS = 5 and allows updating existing slots when full', async () => {
    for (let i = 1; i <= MAX_WEB_ACCOUNTS; i++) {
      const res = await upsertVaultAccount(db, {
        vaultId,
        userId: `user-${i}`,
        email: `user-${i}@example.com`,
        displayName: `User ${i}`,
        accessToken: `tok-${i}`,
        refreshToken: `ref-${i}`,
        sessionId: `sess-${i}`,
        updatedAt: 1000 + i,
      });
      expect(res).toEqual({ ok: true });
    }
    expect(await countVaultAccounts(db, vaultId)).toBe(5);

    const sixth = await upsertVaultAccount(db, {
      vaultId,
      userId: 'user-6',
      email: 'user-6@example.com',
      displayName: 'User 6',
      accessToken: 'tok-6',
      refreshToken: 'ref-6',
      sessionId: 'sess-6',
      updatedAt: 2000,
    });
    expect(sixth).toEqual({ ok: false, reason: 'limit_reached' });

    // Re-signing into an already linked account succeeds even at 5/5
    const refreshExisting = await upsertVaultAccount(db, {
      vaultId,
      userId: 'user-2',
      email: 'user-2@example.com',
      displayName: 'User Two',
      accessToken: 'tok-2-new',
      refreshToken: null,
      sessionId: null,
      updatedAt: 3000,
    });
    expect(refreshExisting).toEqual({ ok: true });
    const updatedSlot = await getVaultAccount(db, vaultId, 'user-2');
    expect(updatedSlot?.accessToken).toBe('tok-2-new');
    expect(updatedSlot?.refreshToken).toBe('ref-2');
  });

  it('listVaultAccounts joins user_settings for displayName/avatarUrl and omits sensitive tokens', async () => {
    await db
      .prepare(
        'INSERT INTO user_settings (user_id, email, display_name, avatar_url) VALUES (?, ?, ?, ?)',
      )
      .bind('user-a', 'a@example.com', 'Alice Settings', 'https://cdn.example.com/a.png')
      .run();

    await upsertVaultAccount(db, {
      vaultId,
      userId: 'user-a',
      email: 'a@example.com',
      displayName: 'Old Alice',
      accessToken: 'secret-access-token',
      refreshToken: 'secret-refresh-token',
      sessionId: 'secret-session-id',
      updatedAt: 2000,
    });
    await upsertVaultAccount(db, {
      vaultId,
      userId: 'user-b',
      email: 'b@example.com',
      displayName: null,
      accessToken: 'secret-access-b',
      refreshToken: null,
      sessionId: null,
      updatedAt: 3000,
    });

    const accounts = await listVaultAccounts(db, vaultId);
    expect(accounts).toEqual([
      {
        userId: 'user-b',
        email: 'b@example.com',
        displayName: 'sYnX user',
        avatarUrl: null,
      },
      {
        userId: 'user-a',
        email: 'a@example.com',
        displayName: 'Alice Settings',
        avatarUrl: 'https://cdn.example.com/a.png',
      },
    ]);
    for (const acc of accounts) {
      expect('accessToken' in acc).toBe(false);
      expect('refreshToken' in acc).toBe(false);
      expect('sessionId' in acc).toBe(false);
    }
  });

  it('updates rotated tokens, removes accounts in MRU order, and clears entire vault', async () => {
    for (const [id, ts] of [
      ['u1', 100],
      ['u2', 200],
      ['u3', 300],
    ] as const) {
      await upsertVaultAccount(db, {
        vaultId,
        userId: id,
        email: `${id}@example.com`,
        displayName: id.toUpperCase(),
        accessToken: `a-${id}`,
        refreshToken: `r-${id}`,
        sessionId: `s-${id}`,
        updatedAt: ts,
      });
    }

    await updateVaultAccountTokens(db, vaultId, 'u1', {
      accessToken: 'a-u1-rotated',
      refreshToken: 'r-u1-rotated',
      updatedAt: 400,
    });

    const remainingAfterU3 = await removeVaultAccount(db, vaultId, 'u3');
    expect(remainingAfterU3.map((s) => s.userId)).toEqual(['u1', 'u2']);
    expect(remainingAfterU3[0].accessToken).toBe('a-u1-rotated');

    await clearVault(db, vaultId);
    expect(await countVaultAccounts(db, vaultId)).toBe(0);
  });

  it('handles host-only ACCOUNT_VAULT_COOKIE, PKCE addAccount flag, and safe redirect exclusions', () => {
    const cookie = serializeAccountVaultCookie('https://synx.christran.io/', 'vault-123');
    expect(cookie).toContain(`${ACCOUNT_VAULT_COOKIE}=vault-123`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Secure');
    expect(cookie).not.toContain('Domain=');

    const cleared = clearAccountVaultCookie('https://synx.christran.io/');
    expect(cleared).toContain(`${ACCOUNT_VAULT_COOKIE}=;`);
    expect(cleared).toContain('Max-Age=0');
    expect(cleared).not.toContain('Domain=');

    const req = new Request('https://synx.christran.io/', {
      headers: {
        Cookie: `${ACCOUNT_VAULT_COOKIE}=vault-123`,
      },
    });
    expect(parseAccountVaultCookie(req)).toBe('vault-123');

    const pkceCookie = serializePkceCookie('https://synx.christran.io/', {
      state: 'st-1',
      verifier: 'ver-1',
      redirectTo: '/list/123',
      addAccount: true,
    });
    const pkceReq = new Request('https://synx.christran.io/callback', {
      headers: { Cookie: pkceCookie.split(';')[0] },
    });
    expect(parsePkceCookie(pkceReq)).toEqual({
      state: 'st-1',
      verifier: 'ver-1',
      redirectTo: '/list/123',
      addAccount: true,
    });

    expect(parseSafeRedirectTo('/accounts/switch')).toBeUndefined();
    expect(parseSafeRedirectTo('/accounts/select')).toBeUndefined();
    expect(shouldResolveWebAuth('/accounts/switch')).toBe(false);
    expect(shouldResolveWebAuth('/accounts/select')).toBe(false);
    expect(shouldResolveWebAuth('/accounts/select.data')).toBe(false);
  });

  it('activateWebAccountSlot verifies stored local test tokens and drops unrecoverable slots', async () => {
    const localEnv = { ...env, DB: db, ALLOW_DEV_TEST_AUTH: 'true' };
    const tokenA = mintLocalTestToken({ userId: 'user-a', email: 'a@e2e.local' });
    await upsertVaultAccount(db, {
      vaultId,
      userId: 'user-a',
      email: 'a@e2e.local',
      displayName: 'Alice',
      accessToken: tokenA,
      refreshToken: null,
      sessionId: null,
      updatedAt: 1000,
    });
    await upsertVaultAccount(db, {
      vaultId,
      userId: 'user-bad',
      email: 'bad@e2e.local',
      displayName: 'Expired',
      accessToken: 'invalid-token',
      refreshToken: null,
      sessionId: null,
      updatedAt: 2000,
    });

    const badSlot = (await getVaultAccount(db, vaultId, 'user-bad'))!;
    const badRes = await activateWebAccountSlot(
      new Request('http://127.0.0.1:8787/accounts/switch'),
      localEnv,
      vaultId,
      badSlot,
    );
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.remaining.map((r) => r.userId)).toEqual(['user-a']);
    }

    const goodSlot = (await getVaultAccount(db, vaultId, 'user-a'))!;
    const goodRes = await activateWebAccountSlot(
      new Request('http://127.0.0.1:8787/accounts/switch'),
      localEnv,
      vaultId,
      goodSlot,
    );
    expect(goodRes.ok).toBe(true);
    if (goodRes.ok) {
      const setCookies = goodRes.headers.getSetCookie?.() ?? [];
      expect(
        setCookies.some((c) => c.includes(`synx_auth_session=${encodeURIComponent(tokenA)}`)),
      ).toBe(true);
      expect(setCookies.some((c) => c.includes(`${ACCOUNT_VAULT_COOKIE}=${vaultId}`))).toBe(true);
    }
  });
});

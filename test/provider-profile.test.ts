import { describe, it, expect, vi } from 'vitest';
import { env } from 'cloudflare:test';
import {
  acceptSuggestedDisplayName,
  dismissSuggestedDisplayName,
  fetchProviderProfile,
  providerProfileFields,
  sanitizeProviderAvatarUrl,
  syncProviderProfile,
} from '../backend/services/provider-profile.server';
import { getSharedNameNotice, isMakingListPublic } from '../shared';

const ISSUER = 'https://auth.example.test';

function mockFetch(fn: (...args: Parameters<typeof fetch>) => Promise<Response>): typeof fetch {
  return Object.assign(fn, {
    preconnect: () => {},
  });
}

function jsonFetch(status: number, body: unknown): typeof fetch {
  return mockFetch(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
  );
}

async function settingsRow(userId: string) {
  return env.DB.prepare('SELECT * FROM user_settings WHERE user_id = ?').bind(userId).first<any>();
}

describe('provider avatar allowlist', () => {
  it('keeps https Google/GitHub photos and drops anything else', () => {
    expect(sanitizeProviderAvatarUrl('https://lh3.googleusercontent.com/a/x=s96-c')).toBe(
      'https://lh3.googleusercontent.com/a/x=s96-c',
    );
    expect(sanitizeProviderAvatarUrl('https://avatars.githubusercontent.com/u/1?v=4')).toBe(
      'https://avatars.githubusercontent.com/u/1?v=4',
    );
    expect(sanitizeProviderAvatarUrl('http://lh3.googleusercontent.com/a/x')).toBeNull();
    expect(sanitizeProviderAvatarUrl('https://googleusercontent.com.evil.test/a')).toBeNull();
    expect(sanitizeProviderAvatarUrl('javascript:alert(1)')).toBeNull();
  });
});

describe('sYnID-hosted avatars (Microsoft work/school photos)', () => {
  it('accepts only auth.christran.io/avatar/<32 hex> URLs', () => {
    const key = '0123456789abcdef0123456789abcdef';
    expect(sanitizeProviderAvatarUrl(`https://auth.christran.io/avatar/${key}`)).toBe(
      `https://auth.christran.io/avatar/${key}`,
    );
    expect(sanitizeProviderAvatarUrl(`http://auth.christran.io/avatar/${key}`)).toBeNull();
    expect(sanitizeProviderAvatarUrl('https://auth.christran.io/userinfo')).toBeNull();
    expect(sanitizeProviderAvatarUrl(`https://auth.christran.io/avatar/${key}?x=1`)).toBeNull();
    expect(sanitizeProviderAvatarUrl(`https://evil.test/avatar/${key}`)).toBeNull();
  });
});

describe('fetchProviderProfile', () => {
  it('returns null when sYnID has no /userinfo yet (404) or errors', async () => {
    expect(
      await fetchProviderProfile(ISSUER, 't', jsonFetch(404, { error: 'not_found' })),
    ).toBeNull();
    const failing = mockFetch(async () => {
      throw new Error('network down');
    });
    expect(await fetchProviderProfile(ISSUER, 't', failing)).toBeNull();
  });
});

describe('syncProviderProfile and the display name suggestion', () => {
  it('stores photo and suggestion without ever setting display_name', async () => {
    const userId = 'provider-user-1';
    await syncProviderProfile(env.DB, {
      userId,
      email: 'p1@example.com',
      accessToken: 't',
      issuer: ISSUER,
      fetchImpl: jsonFetch(200, {
        name: '  Ada Lovelace ',
        picture: 'https://lh3.googleusercontent.com/a/ada',
      }),
    });
    const row = await settingsRow(userId);
    expect(row.display_name).toBeNull();
    expect(row.suggested_display_name).toBe('Ada Lovelace');
    expect(providerProfileFields(row)).toEqual({
      avatarUrl: 'https://lh3.googleusercontent.com/a/ada',
      suggestedDisplayName: 'Ada Lovelace',
    });

    expect(await acceptSuggestedDisplayName(env.DB, userId)).toBe(true);
    const accepted = await settingsRow(userId);
    expect(accepted.display_name).toBe('Ada Lovelace');
    expect(providerProfileFields(accepted).suggestedDisplayName).toBeNull();
  });

  it('never replaces a display name the user set, and dismiss stops the offer', async () => {
    const userId = 'provider-user-2';
    await env.DB.prepare(
      'INSERT INTO user_settings (user_id, email, display_name) VALUES (?, ?, ?)',
    )
      .bind(userId, 'p2@example.com', 'Chosen Name')
      .run();
    await syncProviderProfile(env.DB, {
      userId,
      email: 'p2@example.com',
      accessToken: 't',
      issuer: ISSUER,
      fetchImpl: jsonFetch(200, { name: 'Provider Name', picture: null }),
    });
    expect(await acceptSuggestedDisplayName(env.DB, userId)).toBe(false);
    expect((await settingsRow(userId)).display_name).toBe('Chosen Name');

    const other = 'provider-user-3';
    await syncProviderProfile(env.DB, {
      userId: other,
      email: 'p3@example.com',
      accessToken: 't',
      issuer: ISSUER,
      fetchImpl: jsonFetch(200, { name: 'Grace', picture: null }),
    });
    await dismissSuggestedDisplayName(env.DB, other);
    expect(providerProfileFields(await settingsRow(other)).suggestedDisplayName).toBeNull();
  });

  it('skips the network inside the throttle window', async () => {
    const userId = 'provider-user-4';
    let calls = 0;
    const counting = mockFetch(async () => {
      calls += 1;
      return new Response('{}', { status: 404 });
    });
    const base = {
      userId,
      email: 'p4@example.com',
      accessToken: 't',
      issuer: ISSUER,
      fetchImpl: counting,
    };
    await syncProviderProfile(env.DB, { ...base, now: 1_000_000 });
    await syncProviderProfile(env.DB, { ...base, now: 1_000_000 + 60_000 });
    expect(calls).toBe(1);
  });

  it('notifies onProfileChanged only when visible avatar or suggested name changes', async () => {
    const userId = 'provider-user-5';
    const onProfileChanged = vi.fn();

    await syncProviderProfile(env.DB, {
      userId,
      email: 'p5@example.com',
      accessToken: 't',
      issuer: ISSUER,
      now: 10_000,
      fetchImpl: jsonFetch(200, {
        name: 'First Name',
        picture: 'https://lh3.googleusercontent.com/a/one',
      }),
      onProfileChanged,
    });
    expect(onProfileChanged).toHaveBeenCalledTimes(1);

    // Same values (forced past throttle) -> no callback
    await syncProviderProfile(env.DB, {
      userId,
      email: 'p5@example.com',
      accessToken: 't',
      issuer: ISSUER,
      force: true,
      now: 20_000,
      fetchImpl: jsonFetch(200, {
        name: 'First Name',
        picture: 'https://lh3.googleusercontent.com/a/one',
      }),
      onProfileChanged,
    });
    expect(onProfileChanged).toHaveBeenCalledTimes(1);

    // Updated avatar -> triggers callback
    await syncProviderProfile(env.DB, {
      userId,
      email: 'p5@example.com',
      accessToken: 't',
      issuer: ISSUER,
      force: true,
      now: 30_000,
      fetchImpl: jsonFetch(200, {
        name: 'First Name',
        picture: 'https://lh3.googleusercontent.com/a/two',
      }),
      onProfileChanged,
    });
    expect(onProfileChanged).toHaveBeenCalledTimes(2);

    // Hidden suggestion update (user dismissed suggestion) with same avatar -> no callback
    await dismissSuggestedDisplayName(env.DB, userId);
    await syncProviderProfile(env.DB, {
      userId,
      email: 'p5@example.com',
      accessToken: 't',
      issuer: ISSUER,
      force: true,
      now: 40_000,
      fetchImpl: jsonFetch(200, {
        name: 'Second Name',
        picture: 'https://lh3.googleusercontent.com/a/two',
      }),
      onProfileChanged,
    });
    expect(onProfileChanged).toHaveBeenCalledTimes(2);

    // Failed fetch -> no callback
    await syncProviderProfile(env.DB, {
      userId,
      email: 'p5@example.com',
      accessToken: 't',
      issuer: ISSUER,
      force: true,
      now: 50_000,
      fetchImpl: jsonFetch(404, { error: 'not_found' }),
      onProfileChanged,
    });
    expect(onProfileChanged).toHaveBeenCalledTimes(2);
  });
});

describe('shared list name notice', () => {
  it('flags Private → shared and mentions the display name, never email', () => {
    expect(isMakingListPublic('private', 'public_read')).toBe(true);
    expect(isMakingListPublic('public_read', 'public_edit')).toBe(false);
    expect(getSharedNameNotice('public_edit', 'Chris')).toContain('"Chris"');
    expect(getSharedNameNotice('private')).toContain('anyone with the link');
  });
});

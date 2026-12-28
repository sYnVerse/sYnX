import { describe, expect, it } from 'vitest';
import { buildDefaultMeta, buildListPageMeta, SITE_URL } from '../web/app/lib/seo';
import { shouldAutoOpenChangelog } from '../web/app/features/list/changelog-visibility';

function findMeta(
  descriptors: ReturnType<typeof buildListPageMeta>,
  predicate: (d: Record<string, unknown>) => boolean,
) {
  return descriptors.find((d) => predicate(d as Record<string, unknown>)) as
    | Record<string, unknown>
    | undefined;
}

describe('SEO meta builders', () => {
  it('emits canonical, OG, and Twitter tags for default pages', () => {
    const meta = buildDefaultMeta({ canonicalUrl: `${SITE_URL}/` });
    expect(findMeta(meta, (d) => d.property === 'og:url')?.content).toBe(`${SITE_URL}/`);
    expect(findMeta(meta, (d) => d.tagName === 'link' && d.rel === 'canonical')?.href).toBe(
      `${SITE_URL}/`,
    );
    expect(findMeta(meta, (d) => d.name === 'twitter:card')?.content).toBe('summary_large_image');
    expect(findMeta(meta, (d) => d.property === 'og:image')?.content).toBe(
      `${SITE_URL}/og-image.png`,
    );
    expect(findMeta(meta, (d) => d.name === 'robots')).toBeUndefined();
  });

  it('includes list title and noindex for publicly shared standard lists', () => {
    const meta = buildListPageMeta(
      {
        activeListId: 'list-1',
        lists: [
          {
            id: 'list-1',
            name: 'Weekend Trip Packing',
            share_mode: 'edit',
            is_wishlist: false,
          },
        ],
      },
      'list-1',
    );

    expect(findMeta(meta, (d) => d.name === 'robots')?.content).toBe('noindex, nofollow');
    expect(findMeta(meta, (d) => 'title' in d)?.title).toBe('Weekend Trip Packing | sYnX');
    expect(findMeta(meta, (d) => d.property === 'og:title')?.content).toBe(
      'Weekend Trip Packing | sYnX',
    );
    expect(findMeta(meta, (d) => d.property === 'og:description')?.content).toBe(
      'Collaborate in real time on this list with sYnX.',
    );
  });

  it('tailors OG copy for publicly viewable Wishlist Mode lists', () => {
    const meta = buildListPageMeta(
      {
        activeListId: 'wish-1',
        lists: [
          {
            id: 'wish-1',
            name: 'Chris Birthday Wishlist',
            share_mode: 'view',
            is_wishlist: true,
          },
        ],
      },
      'wish-1',
    );

    expect(findMeta(meta, (d) => d.name === 'robots')?.content).toBe('noindex, nofollow');
    expect(findMeta(meta, (d) => 'title' in d)?.title).toBe(
      'Chris Birthday Wishlist — Wishlist on sYnX',
    );
    expect(findMeta(meta, (d) => d.property === 'og:description')?.content).toBe(
      'View and claim items on this wishlist with sYnX.',
    );
  });

  it('NEVER leaks list title for private lists', () => {
    const meta = buildListPageMeta(
      {
        activeListId: 'priv-1',
        lists: [
          {
            id: 'priv-1',
            name: 'Secret Surprise Party Plan',
            share_mode: 'private',
            is_wishlist: false,
          },
        ],
      },
      'priv-1',
    );

    const serialized = JSON.stringify(meta);
    expect(serialized).not.toContain('Secret Surprise Party Plan');
    expect(findMeta(meta, (d) => d.name === 'robots')?.content).toBe('noindex, nofollow');
    expect(findMeta(meta, (d) => 'title' in d)?.title).toBe('Shared List | sYnX');
    expect(findMeta(meta, (d) => d.property === 'og:description')?.content).toBe(
      'Sign in to view this list on sYnX.',
    );
  });

  it('falls back safely with noindex when list is missing or loader data is absent', () => {
    const meta = buildListPageMeta(undefined, 'missing-id');
    expect(findMeta(meta, (d) => d.name === 'robots')?.content).toBe('noindex, nofollow');
    expect(findMeta(meta, (d) => 'title' in d)?.title).toBe('Shared List | sYnX');
    expect(findMeta(meta, (d) => d.property === 'og:description')?.content).toBe(
      'Sign in to view this list on sYnX.',
    );
  });
});

describe('shouldAutoOpenChangelog', () => {
  it('suppresses auto-open for brand-new visitors with no prior saved version', () => {
    expect(
      shouldAutoOpenChangelog({
        hydrated: true,
        isIndexRedirecting: false,
        lastSeenVersion: null,
        currentVersion: 'v7.5.0',
      }),
    ).toBe(false);
    expect(
      shouldAutoOpenChangelog({
        hydrated: true,
        isIndexRedirecting: false,
        lastSeenVersion: undefined,
        currentVersion: 'v7.5.0',
      }),
    ).toBe(false);
  });

  it('auto-opens for returning users whose saved version differs from current', () => {
    expect(
      shouldAutoOpenChangelog({
        hydrated: true,
        isIndexRedirecting: false,
        lastSeenVersion: 'v7.4.0',
        currentVersion: 'v7.5.0',
      }),
    ).toBe(true);
  });

  it('does not auto-open when already on current version, unhydrated, or redirecting', () => {
    expect(
      shouldAutoOpenChangelog({
        hydrated: true,
        isIndexRedirecting: false,
        lastSeenVersion: 'v7.5.0',
        currentVersion: 'v7.5.0',
      }),
    ).toBe(false);
    expect(
      shouldAutoOpenChangelog({
        hydrated: false,
        isIndexRedirecting: false,
        lastSeenVersion: 'v7.4.0',
        currentVersion: 'v7.5.0',
      }),
    ).toBe(false);
    expect(
      shouldAutoOpenChangelog({
        hydrated: true,
        isIndexRedirecting: true,
        lastSeenVersion: 'v7.4.0',
        currentVersion: 'v7.5.0',
      }),
    ).toBe(false);
  });
});

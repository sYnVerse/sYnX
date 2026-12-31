import { expect, test } from '@playwright/test';
import { WEB_VERSION } from '../web/app/constants/changelog';
import { gotoGuestList, waitForHydration } from './helpers';

test.describe('Lighthouse & SEO Phase 1', () => {
  test('home page hydrates with zero console/page errors on desktop and mobile', async ({
    browser,
  }) => {
    for (const vp of [
      { name: 'desktop', width: 1280, height: 800 },
      { name: 'mobile', width: 390, height: 844 },
    ]) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
      });
      page.on('pageerror', (err) => {
        errors.push(`PAGEERROR: ${err.message}`);
      });

      await page.goto('/', { waitUntil: 'networkidle' });
      await waitForHydration(page);
      expect(errors, `${vp.name} console/page errors`).toEqual([]);

      // Anonymous guest stays on / and remains crawlable (no noindex meta)
      expect(new URL(page.url()).pathname).toBe('/');
      await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);

      // First-time visitor should NOT see auto-opened What's New modal,
      // and last_seen_changelog_version should be seeded to WEB_VERSION.
      await expect(page.getByRole('button', { name: 'Got it!' })).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('last_seen_changelog_version')))
        .toBe(WEB_VERSION);

      // Empty state heading should be h2 (no skipped h1 -> h3)
      await expect(page.locator('h2', { hasText: 'No tasks in this list' })).toBeVisible();

      // Priority select should have an accessible name
      if (vp.name === 'desktop') {
        await expect(page.getByLabel('Task priority')).toBeVisible();
      } else {
        const sidebarBtn = page.getByRole('button', { name: 'Open sidebar' });
        await expect(sidebarBtn).toBeVisible();
        await expect(sidebarBtn).toHaveAttribute('aria-expanded', 'false');
        await sidebarBtn.click();
        await expect(page.getByRole('button', { name: 'Close sidebar' })).toHaveAttribute(
          'aria-expanded',
          'true',
        );
      }

      await context.close();
    }
  });

  test("returning user sees What's New modal with accessible close button", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('last_seen_changelog_version', 'v7.4.0');
    });
    await gotoGuestList(page);

    await expect(page.getByRole('heading', { level: 2, name: "What's new?" })).toBeVisible();
    const closeBtn = page.getByRole('button', { name: "Close what's new" });
    await expect(closeBtn).toBeVisible();
    await closeBtn.click();
    await expect(page.getByRole('heading', { level: 2, name: "What's new?" })).toHaveCount(0);
  });

  test('/features renders SSR marketing page with canonical, OG tags, and JSON-LD', async ({
    page,
  }) => {
    const response = await page.goto('/features', { waitUntil: 'networkidle' });
    expect(response?.status()).toBe(200);

    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'Sync your tasks. Execute your day.',
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://synx.christran.io/features',
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://synx.christran.io/og-image.png',
    );
    const jsonLd = await page.locator('script[type="application/ld+json"]').textContent();
    expect(jsonLd).toContain('"@type":"SoftwareApplication"');

    // Brand icons, manifest, and theme-color rendered by web/app/root.tsx
    for (const selector of [
      'link[rel="icon"][type="image/svg+xml"][href="/favicon.svg"]',
      'link[rel="icon"][href="/favicon.ico"][sizes="any"]',
      'link[rel="icon"][sizes="32x32"][href="/favicon-32x32.png"]',
      'link[rel="icon"][sizes="16x16"][href="/favicon-16x16.png"]',
      'link[rel="apple-touch-icon"][sizes="180x180"][href="/apple-touch-icon.png"]',
      'link[rel="mask-icon"][href="/safari-pinned-tab.svg"][color="#10B981"]',
      'link[rel="manifest"][href="/manifest.webmanifest"]',
      'meta[name="theme-color"][content="#0B1021"]',
    ]) {
      await expect(page.locator(selector), selector).toHaveCount(1);
    }
  });

  test('guest and shared list routes emit noindex, nofollow', async ({ page }) => {
    for (const path of ['/guest_test123', '/list/nonexistent']) {
      await page.goto(path, { waitUntil: 'networkidle' });
      await expect(page.locator('meta[name="robots"]'), `${path} robots meta`).toHaveAttribute(
        'content',
        'noindex, nofollow',
      );
    }
  });

  test('static discovery assets return 200 with expected content types', async ({ request }) => {
    const assets: Array<{
      path: string;
      contentType: RegExp;
      contains?: string;
      cacheControl?: RegExp;
    }> = [
      {
        path: '/robots.txt',
        contentType: /text\/plain/i,
        contains: 'Sitemap: https://synx.christran.io/sitemap.xml',
      },
      {
        path: '/sitemap.xml',
        contentType: /(application|text)\/xml/i,
        contains: 'https://synx.christran.io/features',
      },
      { path: '/llms.txt', contentType: /text\/plain/i, contains: '# sYnX' },
      {
        path: '/manifest.webmanifest',
        contentType: /(manifest\+json|json)/i,
        contains: '"short_name": "sYnX"',
      },
      {
        path: '/sw.js',
        contentType: /(text|application)\/javascript/i,
        contains: 'self.skipWaiting()',
        cacheControl: /\bno-cache\b/i,
      },
      { path: '/screenshots/desktop-wide.png', contentType: /image\/png/i },
      { path: '/screenshots/mobile-narrow.png', contentType: /image\/png/i },
      { path: '/favicon.svg', contentType: /image\/svg\+xml/i, contains: '<svg' },
      { path: '/favicon.ico', contentType: /image\/(x-icon|vnd\.microsoft\.icon)/i },
      { path: '/favicon-16x16.png', contentType: /image\/png/i },
      { path: '/favicon-32x32.png', contentType: /image\/png/i },
      { path: '/apple-touch-icon.png', contentType: /image\/png/i },
      { path: '/icon-192.png', contentType: /image\/png/i },
      { path: '/icon-512.png', contentType: /image\/png/i },
      { path: '/icon-512-maskable.png', contentType: /image\/png/i },
      {
        path: '/safari-pinned-tab.svg',
        contentType: /image\/svg\+xml/i,
        contains: 'fill="#000000"',
      },
      { path: '/og-image.png', contentType: /image\/png/i },
      { path: '/fonts/inter-latin.woff2', contentType: /font\/woff2|octet-stream/i },
      { path: '/fonts/outfit-latin.woff2', contentType: /font\/woff2|octet-stream/i },
    ];

    for (const asset of assets) {
      const res = await request.get(asset.path);
      expect(res.status(), `${asset.path} status`).toBe(200);
      const ct = res.headers()['content-type'] || '';
      expect(ct, `${asset.path} content-type (${ct})`).toMatch(asset.contentType);
      expect(ct, `${asset.path} should not be HTML`).not.toMatch(/text\/html/i);
      if (asset.cacheControl) {
        expect(res.headers()['cache-control'] || '', `${asset.path} cache-control`).toMatch(
          asset.cacheControl,
        );
      }
      if (asset.contains) {
        expect(await res.text(), `${asset.path} body`).toContain(asset.contains);
      }
    }
  });
});

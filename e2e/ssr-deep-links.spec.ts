import { expect, test } from '@playwright/test';

test.describe('SSR deep-link regression (SYNX-SERVER-8 / #624)', () => {
  const ssrUrls = [
    '/calendar?date=2026-12-25',
    '/calendar?date=2026-12-30',
    '/calendar?q=milk',
    '/calendar?action=newTask',
    '/list-1?view=overdue&task=t-9',
    '/calendar?date=2026-12-25&q=milk&task=missing-id',
  ];

  for (const url of ssrUrls) {
    test(`SSR renders ${url} with HTTP 200 and no Too many re-renders`, async ({ request }) => {
      const res = await request.get(url);
      expect(res.status()).toBe(200);
      const html = await res.text();
      expect(html).not.toContain('Too many re-renders');
      expect(html).toContain('sYnX');
    });
  }
});

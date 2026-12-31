import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { describe, expect, it } from 'vitest';
import PrivacyPolicyPage from '../web/app/routes/privacy';

describe('PrivacyPolicyPage SSR (#631)', () => {
  it('renders updated date and Sentry error monitoring disclosure', () => {
    const Stub = createRoutesStub([
      {
        path: '/privacy',
        Component: PrivacyPolicyPage,
      },
    ]);

    const html = renderToString(createElement(Stub, { initialEntries: ['/privacy'] }));

    expect(html).toContain('Last updated: December 30, 2026');
    expect(html).toContain('Error Monitoring &amp; Diagnostics');
    expect(html).toContain('href="https://sentry.io/privacy/"');
    expect(html).toContain('Functional Software, Inc.');
    expect(html).toContain('opaque internal sYnID account UUID');
    expect(html).toContain('user.id');
    expect(html).toContain('Guest and unauthenticated sessions do not attach any user ID.');
    expect(html).toContain('Google Tasks Integration &amp; Limited Use Disclosure');
  });

  it('links to the full sYnVerse Privacy Policy in the intro and footer (#633)', () => {
    const Stub = createRoutesStub([
      {
        path: '/privacy',
        Component: PrivacyPolicyPage,
      },
    ]);

    const html = renderToString(createElement(Stub, { initialEntries: ['/privacy'] }));

    const matches = html.match(/href="https:\/\/christran\.io\/privacy"/g) ?? [];
    expect(matches.length).toBe(2);
    expect(html).toContain('sYnVerse Privacy Policy at christran.io/privacy');
    expect(html).toContain('Full Privacy Policy');
  });
});

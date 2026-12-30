import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import appJson from '../mobile/app.json';

const reactHookMode = vi.hoisted(() => ({ useClientSnapshot: false }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useSyncExternalStore: <T>(
      subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
      getServerSnapshot?: () => T,
    ) => {
      if (reactHookMode.useClientSnapshot) {
        return getSnapshot();
      }
      return actual.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
    },
  };
});

import MobileCallback, {
  buildAndroidCallbackIntentUrl,
  getClientCallbackIntentUrl,
  isAndroidUserAgent,
  loader,
  meta,
} from '../web/app/routes/mobile.callback';

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

describe('/mobile/callback route and Android Intent fallback (#457)', () => {
  afterEach(() => {
    reactHookMode.useClientSnapshot = false;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('constructs the Android intent fallback URL targeting mobile/app.json package and App Link path', () => {
    const viewFilter = appJson.expo.android.intentFilters.find((f) => f.action === 'VIEW');
    const callbackRule = viewFilter?.data.find((d) => d.pathPrefix === '/mobile/callback');
    expect(appJson.expo.android.package).toBe('io.christran.synx');
    expect(callbackRule?.scheme).toBe('https');
    expect(callbackRule?.host).toBe('synx.christran.io');

    expect(buildAndroidCallbackIntentUrl('?code=auth-code-123&state=csrf-state-456')).toBe(
      'intent://synx.christran.io/mobile/callback?code=auth-code-123&state=csrf-state-456#Intent;scheme=https;package=io.christran.synx;end',
    );
    expect(buildAndroidCallbackIntentUrl('code=auth-code-123&state=csrf-state-456')).toBe(
      'intent://synx.christran.io/mobile/callback?code=auth-code-123&state=csrf-state-456#Intent;scheme=https;package=io.christran.synx;end',
    );
    expect(buildAndroidCallbackIntentUrl('')).toBe(
      'intent://synx.christran.io/mobile/callback#Intent;scheme=https;package=io.christran.synx;end',
    );
    expect(buildAndroidCallbackIntentUrl('?')).toBe(
      'intent://synx.christran.io/mobile/callback#Intent;scheme=https;package=io.christran.synx;end',
    );
  });

  it('gates the Android intent URL to Android user agents', () => {
    expect(isAndroidUserAgent(ANDROID_UA)).toBe(true);
    expect(isAndroidUserAgent(IOS_UA)).toBe(false);
    expect(isAndroidUserAgent(DESKTOP_UA)).toBe(false);
    expect(isAndroidUserAgent(null)).toBe(false);
    expect(isAndroidUserAgent(undefined)).toBe(false);

    vi.stubGlobal('window', {
      location: { search: '?code=secret-code&state=state-1' },
      navigator: { userAgent: ANDROID_UA },
    });
    expect(getClientCallbackIntentUrl()).toBe(
      'intent://synx.christran.io/mobile/callback?code=secret-code&state=state-1#Intent;scheme=https;package=io.christran.synx;end',
    );

    vi.stubGlobal('window', {
      location: { search: '?code=secret-code&state=state-1' },
      navigator: { userAgent: IOS_UA },
    });
    expect(getClientCallbackIntentUrl()).toBeNull();

    vi.stubGlobal('window', {
      location: { search: '?code=secret-code&state=state-1' },
      navigator: { userAgent: DESKTOP_UA },
    });
    expect(getClientCallbackIntentUrl()).toBeNull();
  });

  it('returns no-store and no-referrer headers from loader without leaking code or state', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const secretCode = 'secret-oauth-code-999';
    const secretState = 'secret-oauth-state-888';
    const request = new Request(
      `https://synx.christran.io/mobile/callback?code=${secretCode}&state=${secretState}`,
    );

    const response: Response = await Reflect.apply(loader, undefined, [
      {
        request,
        params: {},
        context: {},
        url: new URL(request.url),
        pattern: '/mobile/callback',
      },
    ]);

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');

    const bodyText = await response.text();
    expect(JSON.parse(bodyText)).toEqual({ ok: true });
    expect(bodyText).not.toContain(secretCode);
    expect(bodyText).not.toContain(secretState);

    const logged = logSpy.mock.calls.flat().join(' ');
    expect(logged).toContain('code present: true');
    expect(logged).not.toContain(secretCode);
    expect(logged).not.toContain(secretState);
  });

  it('sets no-referrer meta and never serializes intent URL or auth code into SSR HTML', () => {
    expect(Reflect.apply(meta, undefined, [{}])).toEqual([
      { name: 'referrer', content: 'no-referrer' },
    ]);

    const html = renderToStaticMarkup(createElement(MobileCallback));
    expect(html).toContain('Sign-in handoff complete.');
    expect(html).toContain('If the app did not open automatically, switch back to it manually.');
    expect(html).not.toContain('tap below');
    expect(html).not.toContain('intent://');
    expect(html).not.toContain('Open sYnX');
  });

  it('renders the Open sYnX intent anchor on Android clients and omits it on non-Android clients', () => {
    reactHookMode.useClientSnapshot = true;

    vi.stubGlobal('window', {
      location: { search: '?code=android-code-1&state=android-state-2' },
      navigator: { userAgent: ANDROID_UA },
    });
    const androidHtml = renderToStaticMarkup(createElement(MobileCallback));
    expect(androidHtml).toContain(
      'If the app did not open automatically, tap below or switch back to it manually.',
    );
    expect(androidHtml).toContain(
      'href="intent://synx.christran.io/mobile/callback?code=android-code-1&amp;state=android-state-2#Intent;scheme=https;package=io.christran.synx;end"',
    );
    expect(androidHtml).toContain('rel="noreferrer"');
    expect(androidHtml).toContain('>Open sYnX</a>');

    vi.stubGlobal('window', {
      location: { search: '?code=desktop-code-1&state=desktop-state-2' },
      navigator: { userAgent: DESKTOP_UA },
    });
    const desktopHtml = renderToStaticMarkup(createElement(MobileCallback));
    expect(desktopHtml).toContain(
      'If the app did not open automatically, switch back to it manually.',
    );
    expect(desktopHtml).not.toContain('tap below');
    expect(desktopHtml).not.toContain('intent://');
    expect(desktopHtml).not.toContain('Open sYnX');
  });
});

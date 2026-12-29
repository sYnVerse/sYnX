import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFirst, collectText } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const stateStore: unknown[] = [];
  const stateSetters: ReturnType<typeof vi.fn>[] = [];
  let stateCursor = 0;

  const resetHooks = () => {
    stateStore.length = 0;
    stateSetters.length = 0;
    stateCursor = 0;
  };
  const beginRender = () => {
    stateCursor = 0;
  };

  const isZeroArgFn = (value: unknown): value is () => unknown => typeof value === 'function';
  const isUnaryFn = (value: unknown): value is (prev: unknown) => unknown =>
    typeof value === 'function';
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: (initial: unknown) => {
      const idx = stateCursor++;
      if (!(idx in stateStore)) {
        stateStore[idx] = isZeroArgFn(initial) ? initial() : initial;
        const setter = vi.fn((next: unknown) => {
          stateStore[idx] = isUnaryFn(next) ? next(stateStore[idx]) : next;
        });
        stateSetters[idx] = setter;
      }
      return [stateStore[idx], stateSetters[idx]];
    },
    useEffect: () => {},
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
    useMemo: <T>(fn: () => T) => fn(),
    useRef: <T>(initial: T) => ({ current: initial }),
  };
  react.default = react;

  const getStringAsync = vi.fn<() => Promise<string>>().mockResolvedValue('');
  const setStringAsync = vi.fn().mockResolvedValue(true);
  const callMobileApi = vi.fn();

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TextInput = function TextInput() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const ScrollView = function ScrollView() {
    return null;
  };
  const Image = function Image() {
    return null;
  };
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };

  const reactNative = {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ScrollView,
    Image,
    ActivityIndicator,
    Platform: { OS: 'android' as const },
    StyleSheet: {
      create: <T>(styles: T) => styles,
    },
  };

  return {
    jsx,
    jsxRuntime,
    react,
    stateStore,
    stateSetters,
    resetHooks,
    beginRender,
    getStringAsync,
    setStringAsync,
    callMobileApi,
    reactNative,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('react-native', () => mocks.reactNative);

vi.mock('expo-clipboard', () => ({
  getStringAsync: mocks.getStringAsync,
  setStringAsync: mocks.setStringAsync,
}));

vi.mock('expo-device', () => ({
  manufacturer: 'Google',
  modelName: 'Pixel 8',
  osName: 'Android',
  osVersion: '14',
}));

vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  impactAsync: vi.fn(),
  notificationAsync: vi.fn(),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    hapticsEnabled: true,
    theme: {
      surface: '#ffffff',
      cardBorder: '#e2e8f0',
      inputBg: '#f8fafc',
      inputBorder: '#cbd5e1',
      textPrimary: '#0f172a',
      textMuted: '#64748b',
      accent: '#6366f1',
      danger: '#ef4444',
    },
  }),
}));

vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: mocks.callMobileApi,
}));

vi.mock('../mobile/src/components/MobileModal', () => ({
  MobileModal: ({ visible, children }: { visible: boolean; children: unknown }) =>
    visible ? mocks.jsx('MobileModal', { children }) : null,
}));

vi.mock('../web/app/components/WebModal', () => ({
  WebModal: ({ open, children }: { open: boolean; children: unknown }) =>
    open ? mocks.jsx('WebModal', { children }) : null,
}));

import { unfurlWishlistUrlClient } from '../mobile/src/services/wishlistClientUnfurl';
import { WishlistItemModal as MobileWishlistItemModal } from '../mobile/src/components/WishlistItemModal';
import { WishlistItemModal as WebWishlistItemModal } from '../web/app/features/list/components/WishlistItemModal';

describe('mobile wishlistClientUnfurl', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('extracts Amazon title, image, and price from HTML', async () => {
    const html = `
      <html>
        <head><title>Sony Headphones - Amazon</title></head>
        <body>
          <span id="productTitle">Sony WH-1000XM5 Wireless</span>
          <img id="landingImage" data-old-hires="https://m.media-amazon.com/images/sony.jpg" />
          <span class="a-price"><span class="a-offscreen">$348.00</span></span>
        </body>
      </html>
    `;
    const mockFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(html, {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
    );

    const result = await unfurlWishlistUrlClient(
      'https://www.amazon.com/dp/B09XS7JWHH?tag=abc-20',
      mockFetch,
    );
    expect(result.ok).toBe(true);
    expect(result.partial).toBe(false);
    expect(result.blocked).toBe(false);
    expect(result.url).toBe('https://www.amazon.com/dp/B09XS7JWHH');
    expect(result.title).toBe('Sony WH-1000XM5 Wireless');
    expect(result.imageUrl).toBe('https://m.media-amazon.com/images/sony.jpg');
    expect(result.price).toBe('$348.00');
  });

  it('returns blocked: true on challenge pages and HTTP 403/503 responses', async () => {
    const challengeFetch = vi.fn<typeof fetch>(
      async () =>
        new Response('<html><title>Robot Check</title></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
    );
    expect(
      await unfurlWishlistUrlClient('https://www.amazon.com/dp/B09XS7JWHH', challengeFetch),
    ).toMatchObject({ ok: false, blocked: true });

    const forbiddenFetch = vi.fn<typeof fetch>(
      async () => new Response('Forbidden', { status: 403 }),
    );
    expect(
      await unfurlWishlistUrlClient('https://www.bestbuy.com/site/item/123.p', forbiddenFetch),
    ).toMatchObject({ ok: false, blocked: true });
  });

  it('handles invalid URLs and network errors gracefully without throwing', async () => {
    expect(await unfurlWishlistUrlClient('javascript:alert(1)')).toEqual({
      ok: false,
      blocked: false,
    });

    const failingFetch = vi.fn<typeof fetch>(async () => {
      throw new Error('Network down');
    });
    expect(await unfurlWishlistUrlClient('https://example.com/product', failingFetch)).toEqual({
      ok: false,
      blocked: false,
    });
  });
});

function isElementLike(
  node: unknown,
): node is { type: unknown; props?: Record<string, unknown> } {
  return typeof node === 'object' && node !== null && 'type' in node;
}

function isComponentFn(value: unknown): value is (props: Record<string, unknown>) => unknown {
  return typeof value === 'function';
}

function renderFunctionTree(node: unknown): unknown {
  if (!isElementLike(node)) return node;
  if (isComponentFn(node.type)) {
    return node.type(node.props ?? {});
  }
  return node;
}

describe('WishlistItemModal Paste button & mobile fallback', () => {
  const originalFetch = globalThis.fetch;
  const originalNavigator = globalThis.navigator;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resetHooks();
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true,
      writable: true,
    });
  });

  it('Mobile WishlistItemModal enables Paste when empty, falls back to client unfurl on blocked Worker response', async () => {
    mocks.getStringAsync.mockResolvedValueOnce(
      'https://www.amazon.com/Sony-WH-1000XM5/dp/B09XS7JWHH?tag=foo-20',
    );
    mocks.callMobileApi.mockResolvedValueOnce({
      data: {
        ok: true,
        partial: true,
        blocked: true,
        url: 'https://www.amazon.com/Sony-WH-1000XM5/dp/B09XS7JWHH',
        domain: 'amazon.com',
        title: 'Sony WH 1000XM5',
        imageUrl: null,
        price: null,
        notes: null,
      },
    });
    const clientHtml = `
      <html>
        <head><title>Sony Headphones - Amazon</title></head>
        <body>
          <span id="productTitle">Sony WH-1000XM5 Wireless</span>
          <img id="landingImage" data-old-hires="https://m.media-amazon.com/images/sony.jpg" />
          <span class="a-price"><span class="a-offscreen">$348.00</span></span>
        </body>
      </html>
    `;
    globalThis.fetch = vi.fn<typeof fetch>(
      async () =>
        new Response(clientHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
    );

    mocks.beginRender();
    const wrapper = MobileWishlistItemModal({
      visible: true,
      editingItem: null,
      onClose: vi.fn(),
      onSave: vi.fn(),
    });
    const tree = renderFunctionTree(wrapper);

    const pasteBtn = findFirst(
      tree,
      (el) => el.props?.accessibilityLabel === 'Paste product link from clipboard',
    );
    expect(pasteBtn).not.toBeNull();
    expect(pasteBtn!.props.disabled).toBe(false);
    expect(collectText(pasteBtn)).toContain('Paste');

    const onPress = pasteBtn?.props.onPress;
    expect(typeof onPress).toBe('function');
    if (typeof onPress === 'function') {
      await Reflect.apply(onPress, undefined, []);
    }
    // Flush async unfurl promises
    await new Promise((r) => setTimeout(r, 10));

    expect(mocks.getStringAsync).toHaveBeenCalledTimes(1);
    expect(mocks.callMobileApi).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    // Client-side recovery populated price and imageUrl
    expect(mocks.stateStore[2]).toBe('$348.00');
    expect(mocks.stateStore[3]).toBe('https://m.media-amazon.com/images/sony.jpg');
    // No fallback hint when full details recovered
    expect(mocks.stateStore[6]).toBeNull();
  });

  it('Mobile WishlistItemModal shows hint when clipboard is empty or lacks a valid URL', async () => {
    mocks.getStringAsync.mockResolvedValueOnce('just some plain text');

    mocks.beginRender();
    const wrapper = MobileWishlistItemModal({
      visible: true,
      editingItem: null,
      onClose: vi.fn(),
      onSave: vi.fn(),
    });
    const tree = renderFunctionTree(wrapper);
    const pasteBtn = findFirst(
      tree,
      (el) => el.props?.accessibilityLabel === 'Paste product link from clipboard',
    );
    expect(pasteBtn).not.toBeNull();

    const onPress = pasteBtn?.props.onPress;
    expect(typeof onPress).toBe('function');
    if (typeof onPress === 'function') {
      await Reflect.apply(onPress, undefined, []);
    }
    await new Promise((r) => setTimeout(r, 10));
    expect(mocks.stateStore[6]).toBe("Clipboard doesn't contain a valid http:// or https:// link.");
  });

  it('Web WishlistItemModal enables Paste when empty, reads clipboard, unfurls, and handles errors', async () => {
    const readText = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('https://www.example.com/products/q1')
      .mockResolvedValueOnce('no link here')
      .mockRejectedValueOnce(new Error('Permission denied'));

    Object.defineProperty(globalThis, 'navigator', {
      value: { clipboard: { readText } },
      configurable: true,
      writable: true,
    });
    globalThis.fetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            partial: false,
            url: 'https://www.example.com/products/q1',
            title: 'Keychron Q1',
            price: '$199.00',
            imageUrl: 'https://cdn.example.com/q1.jpg',
            notes: 'Mechanical keyboard',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );

    mocks.beginRender();
    const wrapper = WebWishlistItemModal({
      open: true,
      editingTodo: null,
      isLoggedIn: true,
      onClose: vi.fn(),
      onSave: vi.fn(),
    });
    const tree = renderFunctionTree(wrapper);
    const pasteBtn = findFirst(
      tree,
      (el) => el.props?.['aria-label'] === 'Paste product link from clipboard',
    );
    expect(pasteBtn).not.toBeNull();
    expect(pasteBtn!.props.disabled).toBe(false);
    expect(collectText(pasteBtn)).toContain('Paste');

    const onClick = pasteBtn?.props.onClick;
    expect(typeof onClick).toBe('function');

    // 1. Valid clipboard URL triggers unfurl
    if (typeof onClick === 'function') await Reflect.apply(onClick, undefined, []);
    await new Promise((r) => setTimeout(r, 10));
    expect(readText).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/v1/wishlist/unfurl',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(mocks.stateStore[0]).toBe('Keychron Q1');
    expect(mocks.stateStore[2]).toBe('$199.00');

    // 2. Invalid clipboard text shows hint
    if (typeof onClick === 'function') await Reflect.apply(onClick, undefined, []);
    expect(mocks.stateStore[6]).toBe(
      "Clipboard doesn't contain a valid http:// or https:// product link.",
    );

    // 3. Denied clipboard access shows permission hint
    if (typeof onClick === 'function') await Reflect.apply(onClick, undefined, []);
    expect(mocks.stateStore[6]).toBe(
      'Clipboard access was denied — paste the link directly into the field.',
    );
  });
});

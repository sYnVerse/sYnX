import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const PUBLIC_DIR = path.resolve(process.cwd(), 'web/public');
const MANIFEST_PATH = path.join(PUBLIC_DIR, 'manifest.webmanifest');
const SW_PATH = path.join(PUBLIC_DIR, 'sw.js');
const HEADERS_PATH = path.join(PUBLIC_DIR, '_headers');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface ManifestAsset {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
  form_factor?: string;
  label?: string;
}

interface WebManifest {
  id?: string;
  name?: string;
  short_name?: string;
  description?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  theme_color?: string;
  background_color?: string;
  icons?: ManifestAsset[];
  screenshots?: ManifestAsset[];
}

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.length, `${filePath} should be a valid PNG`).toBeGreaterThanOrEqual(24);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE), `${filePath} PNG signature`).toBe(true);
  expect(buf.subarray(12, 16).toString('ascii'), `${filePath} IHDR chunk`).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function isPlainObject(value: unknown): value is WebManifest {
  if (typeof value !== 'object') return false;
  if (value === null) return false;
  return !Array.isArray(value);
}

function loadManifest(): WebManifest {
  const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!isPlainObject(parsed)) {
    throw new Error('manifest.webmanifest must be a JSON object');
  }
  return parsed;
}

function loadServiceWorkerHarness() {
  const listeners = new Map<string, (event: unknown) => void>();
  const skipWaiting = vi.fn(() => Promise.resolve());
  const claim = vi.fn(() => Promise.resolve());
  const caches = {
    open: vi.fn(),
    match: vi.fn(),
    keys: vi.fn(),
    delete: vi.fn(),
  };

  const selfMock = {
    location: new URL('https://synx.christran.io/sw.js'),
    skipWaiting,
    clients: { claim },
    addEventListener: vi.fn((type: string, handler: (event: unknown) => void) => {
      listeners.set(type, handler);
    }),
  };

  const source = fs.readFileSync(SW_PATH, 'utf8');
  vm.runInNewContext(source, {
    self: selfMock,
    caches,
    URL,
  });

  return { listeners, skipWaiting, claim, caches };
}

describe('web PWA manifest', () => {
  it('declares id, scope, start_url, display, icons, and wide + narrow screenshots', () => {
    const manifest = loadManifest();

    expect(manifest.id).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.name).toBe('sYnX');
    expect(manifest.short_name).toBe('sYnX');
    expect(manifest.description?.trim().length).toBeGreaterThan(0);

    const icons = manifest.icons ?? [];
    expect(icons.some((icon) => icon.sizes === '192x192' && icon.type === 'image/png')).toBe(true);
    expect(
      icons.some((icon) => icon.sizes === '512x512' && icon.type === 'image/png' && !icon.purpose),
    ).toBe(true);
    expect(
      icons.some(
        (icon) =>
          icon.sizes === '512x512' && icon.type === 'image/png' && icon.purpose === 'maskable',
      ),
    ).toBe(true);

    const screenshots = manifest.screenshots ?? [];
    expect(screenshots.some((shot) => shot.form_factor === 'wide')).toBe(true);
    expect(screenshots.some((shot) => shot.form_factor === 'narrow')).toBe(true);
  });

  it('references existing PNG icons and screenshots with exact declared dimensions', () => {
    const manifest = loadManifest();
    const assets = [...(manifest.icons ?? []), ...(manifest.screenshots ?? [])];
    expect(assets.length).toBeGreaterThan(0);

    for (const asset of assets) {
      expect(asset.src.startsWith('/'), `${asset.src} must be root-relative`).toBe(true);
      expect(asset.type).toBe('image/png');
      const filePath = path.join(PUBLIC_DIR, asset.src.slice(1));
      expect(fs.existsSync(filePath), `${filePath} must exist`).toBe(true);
      const { width, height } = readPngDimensions(filePath);
      expect(`${width}x${height}`, `${asset.src} actual dimensions`).toBe(asset.sizes);
    }

    const screenshots = manifest.screenshots ?? [];
    for (const shot of screenshots.filter((s) => s.form_factor === 'wide')) {
      const { width, height } = readPngDimensions(path.join(PUBLIC_DIR, shot.src.slice(1)));
      expect(width, `${shot.src} wide screenshot width > height`).toBeGreaterThan(height);
    }
    for (const shot of screenshots.filter((s) => s.form_factor === 'narrow')) {
      const { width, height } = readPngDimensions(path.join(PUBLIC_DIR, shot.src.slice(1)));
      expect(height, `${shot.src} narrow screenshot height > width`).toBeGreaterThan(width);
    }
  });
});

describe('web PWA service worker', () => {
  it('exists with Cache-Control: no-cache configured in _headers', () => {
    expect(fs.existsSync(SW_PATH)).toBe(true);
    expect(fs.existsSync(HEADERS_PATH)).toBe(true);
    const headersFile = fs.readFileSync(HEADERS_PATH, 'utf8');
    const lines = headersFile.split('\n');
    const swSectionIndex = lines.findIndex((line) => line.trim() === '/sw.js');
    expect(swSectionIndex).toBeGreaterThanOrEqual(0);
    const swHeaderLines: string[] = [];
    for (let i = swSectionIndex + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (!/^[ \t]+\S/.test(line)) {
        break;
      }
      swHeaderLines.push(line.trim());
    }
    expect(swHeaderLines.some((line) => /^Cache-Control:\s*no-cache\b/i.test(line))).toBe(true);
  });

  it('registers install and activate handlers that skip waiting and claim clients', async () => {
    const { listeners, skipWaiting, claim } = loadServiceWorkerHarness();
    const installHandler = listeners.get('install');
    const activateHandler = listeners.get('activate');
    expect(installHandler).toBeTypeOf('function');
    expect(activateHandler).toBeTypeOf('function');

    const installPromises: Promise<unknown>[] = [];
    installHandler?.({
      waitUntil: (promise: Promise<unknown>) => installPromises.push(promise),
    });
    expect(skipWaiting).toHaveBeenCalledTimes(1);
    await Promise.all(installPromises);

    const activatePromises: Promise<unknown>[] = [];
    activateHandler?.({
      waitUntil: (promise: Promise<unknown>) => activatePromises.push(promise),
    });
    expect(claim).toHaveBeenCalledTimes(1);
    await Promise.all(activatePromises);
  });

  it('passes through requests without intercepting or caching API, auth, MCP, login, logout, or WebSocket traffic', () => {
    const { listeners, caches } = loadServiceWorkerHarness();
    const fetchHandler = listeners.get('fetch');
    expect(fetchHandler).toBeTypeOf('function');

    const requests = [
      new Request('https://synx.christran.io/api', { method: 'GET' }),
      new Request('https://synx.christran.io/api/v1/lists', { method: 'GET' }),
      new Request('https://synx.christran.io/auth', { method: 'GET' }),
      new Request('https://synx.christran.io/auth/callback', { method: 'GET' }),
      new Request('https://synx.christran.io/mcp', { method: 'GET' }),
      new Request('https://synx.christran.io/mcp/messages', { method: 'POST' }),
      new Request('https://synx.christran.io/login', { method: 'GET' }),
      new Request('https://synx.christran.io/logout', { method: 'GET' }),
      new Request('https://synx.christran.io/api/v1/lists/1/ws', {
        method: 'GET',
        headers: { Upgrade: 'websocket' },
      }),
      new Request('https://synx.christran.io/todos', { method: 'POST' }),
      new Request('https://example.com/resource', { method: 'GET' }),
      new Request('https://synx.christran.io/', { method: 'GET' }),
    ];

    for (const request of requests) {
      const respondWith = vi.fn();
      fetchHandler?.({ request, respondWith });
      expect(respondWith, `${request.method} ${request.url}`).not.toHaveBeenCalled();
    }

    expect(caches.open).not.toHaveBeenCalled();
    expect(caches.match).not.toHaveBeenCalled();
  });
});

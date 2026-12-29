import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazy } from 'react';

type LazyFactory = Parameters<typeof lazy>[0];

const { capturedFactories } = vi.hoisted(() => ({
  capturedFactories: new WeakMap<object, LazyFactory>(),
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    lazy<
      T extends (Parameters<typeof actual.lazy>[0] extends () => Promise<{ default: infer C }>
        ? C
        : never),
    >(factory: () => Promise<{ default: T }>) {
      const component = actual.lazy(factory);
      capturedFactories.set(component, factory);
      return component;
    },
  };
});

import {
  CHUNK_RELOAD_COOLDOWN_MS,
  CHUNK_RELOAD_STORAGE_KEY,
  isDynamicImportError,
  lazyWithRetry,
  tryRecoverFromChunkError,
} from '../web/app/utils/lazyWithRetry';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: vi.fn((key: string) => store.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store.set(key, value);
    }),
  };
}

function invokeLazyFactory(component: object): ReturnType<LazyFactory> {
  const factory = capturedFactories.get(component);
  if (!factory) {
    throw new Error('Expected lazyWithRetry to register its loader with React.lazy');
  }
  return factory();
}

describe('isDynamicImportError', () => {
  it('matches stale-chunk errors across Chromium, Firefox, Safari, and webpack', () => {
    expect(
      isDynamicImportError(
        new TypeError(
          'Failed to fetch dynamically imported module: https://synx.christran.io/assets/WhatsNewModal-0srROwfH.js',
        ),
      ),
    ).toBe(true);
    expect(isDynamicImportError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(
      isDynamicImportError(
        new TypeError(
          'error loading dynamically imported module: https://synx.christran.io/assets/app.js',
        ),
      ),
    ).toBe(true);

    const chunkError = new Error('Loading chunk 42 failed.');
    chunkError.name = 'ChunkLoadError';
    expect(isDynamicImportError(chunkError)).toBe(true);

    expect(isDynamicImportError('ChunkLoadError: Loading CSS chunk failed')).toBe(true);
    expect(
      isDynamicImportError({
        name: 'TypeError',
        message: 'Failed to fetch dynamically imported module',
      }),
    ).toBe(true);
  });

  it('returns false for ordinary errors and non-error values', () => {
    expect(isDynamicImportError(new Error('Network request failed'))).toBe(false);
    expect(
      isDynamicImportError(new TypeError("Cannot read properties of undefined (reading 'id')")),
    ).toBe(false);
    expect(isDynamicImportError('Something went wrong')).toBe(false);
    expect(isDynamicImportError(null)).toBe(false);
    expect(isDynamicImportError(undefined)).toBe(false);
    expect(isDynamicImportError(42)).toBe(false);
    expect(isDynamicImportError({})).toBe(false);
  });
});

describe('tryRecoverFromChunkError', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns false during SSR when window is undefined', () => {
    const storage = createMemoryStorage();
    const reload = vi.fn();
    expect(
      tryRecoverFromChunkError(new TypeError('Failed to fetch dynamically imported module'), {
        storage,
        reload,
        now: () => 1_000,
      }),
    ).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('returns false for non-chunk errors even in a browser environment', () => {
    const reload = vi.fn();
    const storage = createMemoryStorage();
    vi.stubGlobal('window', { location: { reload }, sessionStorage: storage });

    expect(
      tryRecoverFromChunkError(new Error('Ordinary runtime error'), {
        storage,
        reload,
        now: () => 1_000,
      }),
    ).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('reloads once on stale-chunk error, suppresses reload during cooldown, and retries after cooldown', () => {
    const defaultReload = vi.fn();
    const storage = createMemoryStorage();
    vi.stubGlobal('window', { location: { reload: defaultReload }, sessionStorage: storage });

    const error = new TypeError(
      'Failed to fetch dynamically imported module: https://synx.christran.io/assets/WhatsNewModal-0srROwfH.js',
    );
    const t0 = 100_000;

    expect(tryRecoverFromChunkError(error, { now: () => t0 })).toBe(true);
    expect(defaultReload).toHaveBeenCalledTimes(1);
    expect(storage.store.get(CHUNK_RELOAD_STORAGE_KEY)).toBe(String(t0));

    // Within 30s cooldown: suppress reload
    expect(tryRecoverFromChunkError(error, { now: () => t0 + CHUNK_RELOAD_COOLDOWN_MS - 1 })).toBe(
      false,
    );
    expect(defaultReload).toHaveBeenCalledTimes(1);

    // At or after 30s cooldown: allow reload again
    expect(tryRecoverFromChunkError(error, { now: () => t0 + CHUNK_RELOAD_COOLDOWN_MS })).toBe(
      true,
    );
    expect(defaultReload).toHaveBeenCalledTimes(2);
    expect(storage.store.get(CHUNK_RELOAD_STORAGE_KEY)).toBe(String(t0 + CHUNK_RELOAD_COOLDOWN_MS));
  });

  it('handles throwing sessionStorage gracefully without reloading in a loop', () => {
    const reload = vi.fn();
    const throwingStorage = {
      getItem: vi.fn(() => {
        throw new Error('SecurityError');
      }),
      setItem: vi.fn(() => {
        throw new Error('QuotaExceededError');
      }),
    };
    vi.stubGlobal('window', { location: { reload }, sessionStorage: throwingStorage });

    const error = new TypeError('Importing a module script failed.');
    expect(tryRecoverFromChunkError(error, { storage: throwingStorage, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();

    // Getter itself throwing SecurityError
    const windowWithBlockedStorage = {
      location: { reload },
      get sessionStorage(): Storage {
        throw new Error('SecurityError');
      },
    };
    vi.stubGlobal('window', windowWithBlockedStorage);
    expect(tryRecoverFromChunkError(error, { reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload when setItem fails after getItem succeeds', () => {
    const reload = vi.fn();
    const readOnlyStorage = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(() => {
        throw new Error('QuotaExceededError');
      }),
    };
    vi.stubGlobal('window', { location: { reload }, sessionStorage: readOnlyStorage });

    const error = new TypeError('Failed to fetch dynamically imported module');
    expect(tryRecoverFromChunkError(error, { storage: readOnlyStorage, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('lazyWithRetry', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resolves normal lazy imports unchanged', async () => {
    const DummyComponent = () => null;
    const factory = vi.fn(async () => ({ default: DummyComponent }));
    const LazyComponent = lazyWithRetry(factory);

    const resolved = await invokeLazyFactory(LazyComponent);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(resolved).toEqual({ default: DummyComponent });
  });

  it('triggers reload once and returns a pending promise on first stale-chunk error, then rethrows within cooldown', async () => {
    const reload = vi.fn();
    const storage = createMemoryStorage();
    vi.stubGlobal('window', { location: { reload }, sessionStorage: storage });

    const staleError = new TypeError(
      'Failed to fetch dynamically imported module: https://synx.christran.io/assets/WhatsNewModal-0srROwfH.js',
    );
    let now = 50_000;

    const FirstLazy = lazyWithRetry(
      async () => {
        throw staleError;
      },
      { storage, reload, now: () => now },
    );

    const firstResult = await Promise.race([
      invokeLazyFactory(FirstLazy).then(
        () => 'resolved',
        () => 'rejected',
      ),
      new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 10)),
    ]);

    expect(firstResult).toBe('pending');
    expect(reload).toHaveBeenCalledTimes(1);

    // Second attempt inside cooldown window rethrows instead of looping
    now += 5_000;
    const SecondLazy = lazyWithRetry(
      async () => {
        throw staleError;
      },
      { storage, reload, now: () => now },
    );

    await expect(invokeLazyFactory(SecondLazy)).rejects.toBe(staleError);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('rethrows non-chunk errors immediately without reloading', async () => {
    const reload = vi.fn();
    const storage = createMemoryStorage();
    vi.stubGlobal('window', { location: { reload }, sessionStorage: storage });

    const ordinaryError = new Error('Unexpected module evaluation bug');
    const LazyComponent = lazyWithRetry(
      async () => {
        throw ordinaryError;
      },
      { storage, reload },
    );

    await expect(invokeLazyFactory(LazyComponent)).rejects.toBe(ordinaryError);
    expect(reload).not.toHaveBeenCalled();
  });
});

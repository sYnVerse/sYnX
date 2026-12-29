import { lazy, type LazyExoticComponent } from 'react';

type LazyComponent = Parameters<typeof lazy>[0] extends () => Promise<{ default: infer C }>
  ? C
  : never;

export const CHUNK_RELOAD_STORAGE_KEY = 'synx:chunk-reload-at';
export const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

const DYNAMIC_IMPORT_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'error loading dynamically imported module',
  'chunkloaderror',
] as const;

export interface TryRecoverFromChunkErrorOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  reload?: () => void;
  now?: () => number;
}

function readStringProp(target: object, key: string): string {
  const value: unknown = Reflect.get(target, key);
  return typeof value === 'string' ? value : '';
}

function readErrorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (!error || typeof error !== 'object') return '';
  return `${readStringProp(error, 'name')} ${readStringProp(error, 'message')}`;
}

export function isDynamicImportError(error: unknown): boolean {
  const text = readErrorText(error).toLowerCase();
  return Boolean(text) && DYNAMIC_IMPORT_ERROR_PATTERNS.some((pattern) => text.includes(pattern));
}

function getDefaultSessionStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function defaultReload(): void {
  window.location.reload();
}

function isWithinReloadCooldown(rawLastReloadAt: string | null, now: number): boolean {
  if (rawLastReloadAt === null) return false;
  const lastReloadAt = Number(rawLastReloadAt);
  return (
    Number.isFinite(lastReloadAt) &&
    now >= lastReloadAt &&
    now - lastReloadAt < CHUNK_RELOAD_COOLDOWN_MS
  );
}

function tryRecordChunkReload(storage: Pick<Storage, 'getItem' | 'setItem'>, now: number): boolean {
  try {
    if (isWithinReloadCooldown(storage.getItem(CHUNK_RELOAD_STORAGE_KEY), now)) {
      return false;
    }
    storage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
    return true;
  } catch {
    // Restricted storage (e.g. SecurityError or QuotaExceededError) cannot
    // persist the cooldown timestamp, so skip auto-reload to avoid loops.
    return false;
  }
}

export function tryRecoverFromChunkError(
  error: unknown,
  options: TryRecoverFromChunkErrorOptions = {},
): boolean {
  if (typeof window === 'undefined' || !isDynamicImportError(error)) return false;

  const storage = options.storage ?? getDefaultSessionStorage();
  if (!storage) return false;

  const now = options.now ? options.now() : Date.now();
  if (!tryRecordChunkReload(storage, now)) return false;

  const reload = options.reload ?? defaultReload;
  reload();
  return true;
}

export function lazyWithRetry<T extends LazyComponent>(
  factory: () => Promise<{ default: T }>,
  options?: TryRecoverFromChunkErrorOptions,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await factory();
    } catch (error) {
      if (tryRecoverFromChunkError(error, options)) {
        // Keep React suspended while the browser reloads so ErrorBoundary does
        // not flash and Sentry does not capture a transient post-deploy error.
        return new Promise<{ default: T }>(() => {});
      }
      throw error;
    }
  });
}

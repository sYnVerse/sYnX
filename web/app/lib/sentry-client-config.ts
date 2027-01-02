import { scrubEvent, type ScrubbableEvent } from '@synx/shared/sentry-scrub';

export interface WebSentryEnvironmentInput {
  explicitEnvironment?: unknown;
  hostname?: string;
  isDev?: boolean;
}

interface ExceptionLike {
  type?: string;
  value?: string;
}

interface EventWithExceptionTypes extends ScrubbableEvent {
  exception?: {
    values?: ExceptionLike[];
  };
}

const UNLOAD_FETCH_ERROR_PATTERNS: RegExp[] = [
  /^failed to fetch\b/i,
  /^load failed\b/i,
  /^networkerror when attempting to fetch resource\b/i,
  /^the operation was aborted\b/i,
  /^cancelled$/i,
];

function normalizeHostname(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname.endsWith('.localhost')
  );
}

function readNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveEnvironmentFromHostname(rawHostname: string | undefined): string | undefined {
  const hostname = normalizeHostname(rawHostname);
  if (!hostname) return undefined;
  if (isLoopbackHostname(hostname)) return 'development';
  if (hostname.endsWith('.workers.dev')) return 'preview';
  if (hostname === 'synx.christran.io') return 'production';
  return undefined;
}

/**
 * Resolves the Sentry environment for the web browser bundle:
 * 1. Explicit `VITE_SENTRY_ENVIRONMENT` build override (e.g. `e2e`, `preview`).
 * 2. Runtime hostname (`localhost`/`127.0.0.1`/`::1` -> `development`,
 *    `*.workers.dev` -> `preview`, `synx.christran.io` -> `production`).
 * 3. Vite dev/prod fallback.
 */
export function resolveWebSentryEnvironment(input: WebSentryEnvironmentInput): string {
  return (
    readNonEmptyString(input.explicitEnvironment) ??
    resolveEnvironmentFromHostname(input.hostname) ??
    (input.isDev ? 'development' : 'production')
  );
}

function isAbortedFetchException(exception: ExceptionLike): boolean {
  if (exception.type === 'AbortError') return true;
  if (exception.type && exception.type !== 'TypeError') return false;
  const value = exception.value?.trim() ?? '';
  return UNLOAD_FETCH_ERROR_PATTERNS.some((pattern) => pattern.test(value));
}

export function isUnloadAbortedFetchEvent(event: EventWithExceptionTypes): boolean {
  const values = event.exception?.values;
  if (!values || values.length === 0) return false;
  return values.every(isAbortedFetchException);
}

export interface UnloadEventTargetLike {
  addEventListener: (type: string, listener: () => void) => void;
}

/**
 * Tracks whether the current document is in the middle of unloading so
 * browser-aborted in-flight fetches during navigation/reload can be filtered
 * without hiding real network failures on active pages.
 */
export function trackPageUnloading(
  target: UnloadEventTargetLike | undefined = typeof window !== 'undefined' ? window : undefined,
): () => boolean {
  let unloading = false;
  if (target) {
    const markUnloading = () => {
      unloading = true;
    };
    const clearUnloading = () => {
      unloading = false;
    };
    target.addEventListener('beforeunload', markUnloading);
    target.addEventListener('pagehide', markUnloading);
    target.addEventListener('pageshow', clearUnloading);
  }
  return () => unloading;
}

export function createWebSentryBeforeSend(isPageUnloading: () => boolean) {
  return <T extends EventWithExceptionTypes>(event: T): T | null => {
    if (isPageUnloading() && isUnloadAbortedFetchEvent(event)) {
      return null;
    }
    return scrubEvent(event);
  };
}

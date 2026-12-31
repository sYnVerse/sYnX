import { href, isRouteErrorResponse } from 'react-router';
import { isDynamicImportError } from '~/utils/lazyWithRetry';

export type RouteErrorPreset = 'list' | 'index' | 'auth' | 'mobileCallback' | 'root';

export interface DescribedRouteError {
  statusLabel: string;
  title: string;
  message: string;
}

const PRESET_COPY: Record<
  RouteErrorPreset,
  {
    title: string;
    message: string;
    homeHref: string;
    homeLabel: string;
  }
> = {
  list: {
    title: "Couldn't load this list",
    message:
      'We ran into a problem loading or saving this list. Try reloading, or return to your primary list.',
    homeHref: href('/'),
    homeLabel: 'Go to my list',
  },
  index: {
    title: "Couldn't open your tasks",
    message: 'We ran into a problem loading the workspace. Please try again in a moment.',
    homeHref: href('/'),
    homeLabel: 'Reload home',
  },
  auth: {
    title: 'Sign-in hit a snag',
    message:
      "We couldn't complete that authentication request. Please return and try signing in again.",
    homeHref: href('/'),
    homeLabel: 'Go to home',
  },
  mobileCallback: {
    title: 'Mobile sign-in handoff failed',
    message: 'Return to the sYnX app and start sign-in again if the handoff did not complete.',
    homeHref: href('/'),
    homeLabel: 'Open sYnX web',
  },
  root: {
    title: 'Something went wrong',
    message: 'An unexpected error occurred while rendering this page.',
    homeHref: href('/'),
    homeLabel: 'Go to home',
  },
};

function isFrameworkDebugString(value: string): boolean {
  return (
    /^(?:[A-Z][A-Za-z]*Error|Error):/.test(value) ||
    value.startsWith('No route matches URL ') ||
    (value.startsWith('You made a ') && value.includes('for route "'))
  );
}

function extractResponseDetail(data: unknown): string | null {
  if (data instanceof Error) {
    return null;
  }
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed || isFrameworkDebugString(trimmed)) {
      return null;
    }
    return trimmed;
  }
  if (!data || typeof data !== 'object') {
    return null;
  }
  for (const key of ['error', 'message'] as const) {
    if (!(key in data)) continue;
    const value: unknown = Reflect.get(data, key);
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    return isFrameworkDebugString(trimmed) ? null : trimmed;
  }
  return null;
}

function describeHttpError(
  status: number,
  statusText: string | undefined,
  detail: string | null,
  preset: RouteErrorPreset,
): DescribedRouteError {
  if (status === 404) {
    return {
      statusLabel: '404 Not Found',
      title: preset === 'list' ? 'List not found' : 'Page not found',
      message: detail ?? "This list or page doesn't exist or is no longer available.",
    };
  }
  if (status === 401) {
    return {
      statusLabel: '401 Unauthorized',
      title: 'Sign-in required',
      message: detail ?? 'Please sign in and try again.',
    };
  }
  if (status === 403) {
    return {
      statusLabel: '403 Forbidden',
      title: 'Access denied',
      message: detail ?? "You don't have permission to access this resource.",
    };
  }
  const defaults = PRESET_COPY[preset];
  const trimmedStatusText = statusText?.trim();
  return {
    statusLabel: trimmedStatusText ? `${status} ${trimmedStatusText}` : `${status}`,
    title: defaults.title,
    message: detail ?? defaults.message,
  };
}

export function describeRouteError(
  error: unknown,
  preset: RouteErrorPreset = 'root',
): DescribedRouteError {
  if (isRouteErrorResponse(error)) {
    const isInternal = 'internal' in error && error.internal === true;
    const detail = isInternal ? null : extractResponseDetail(error.data);
    return describeHttpError(error.status, error.statusText, detail, preset);
  }

  if (isDynamicImportError(error)) {
    return {
      statusLabel: 'Update available',
      title: 'New version available',
      message: 'A newer version of sYnX is available. Reload to continue.',
    };
  }

  // Avoid surfacing raw internal Error messages (e.g. D1 SQL details) to users.
  const defaults = PRESET_COPY[preset];
  return {
    statusLabel: 'Error',
    title: defaults.title,
    message: defaults.message,
  };
}

export interface RouteErrorBoundaryProps {
  error: unknown;
  routeId: string;
  preset?: RouteErrorPreset;
}

export function RouteErrorBoundary({ error, routeId, preset = 'root' }: RouteErrorBoundaryProps) {
  const copy = PRESET_COPY[preset];
  const described = describeRouteError(error, preset);
  const isChunkError = !isRouteErrorResponse(error) && isDynamicImportError(error);

  return (
    <main
      role="main"
      data-testid="route-error-boundary"
      data-route-id={routeId}
      aria-labelledby="route-error-heading"
      className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6 font-sans"
    >
      <div className="max-w-md w-full rounded-2xl border border-white/10 bg-slate-900/90 p-6 shadow-2xl space-y-4 text-left">
        <div className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30">
          {described.statusLabel}
        </div>
        <h1 id="route-error-heading" className="text-xl font-bold tracking-tight text-white">
          {described.title}
        </h1>
        <p className="text-sm text-slate-300 leading-relaxed">{described.message}</p>
        <div className="pt-2 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              if (isChunkError) {
                window.location.reload();
              } else {
                window.location.assign(window.location.pathname + window.location.search);
              }
            }}
            className="px-4 py-2 rounded-lg text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer"
          >
            {isChunkError ? 'Reload' : 'Try again'}
          </button>
          <a
            href={copy.homeHref}
            className="px-4 py-2 rounded-lg text-sm font-semibold border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 transition-colors"
          >
            {copy.homeLabel}
          </a>
        </div>
      </div>
    </main>
  );
}

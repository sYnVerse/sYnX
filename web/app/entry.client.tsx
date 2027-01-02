import * as Sentry from '@sentry/react-router';
import {
  RESTRICTIVE_DATA_COLLECTION,
  scrubBreadcrumb,
  scrubEvent,
  scrubSpan,
} from '@synx/shared/sentry-scrub';
import { startTransition, StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { HydratedRouter } from 'react-router/dom';
import { installWebSyncFetchHeader } from './features/list/realtime-client-id';

declare const SYNX_SENTRY_RELEASE: string | undefined;

const sentryDsn = import.meta.env.VITE_SENTRY_DSN;
const sentryRelease =
  typeof SYNX_SENTRY_RELEASE === 'string' && SYNX_SENTRY_RELEASE.trim().length > 0
    ? SYNX_SENTRY_RELEASE.trim()
    : undefined;

if (sentryDsn) {
  Sentry.init({
    dsn: sentryDsn,
    enabled: Boolean(sentryDsn),
    ...(sentryRelease ? { release: sentryRelease } : {}),
    dataCollection: RESTRICTIVE_DATA_COLLECTION,
    integrations: [
      Sentry.reactRouterTracingIntegration(),
      Sentry.replayIntegration({
        maskAllText: true,
        maskAllInputs: true,
        blockAllMedia: true,
        networkCaptureBodies: false,
      }),
    ],
    tracesSampleRate: import.meta.env.DEV ? 1.0 : 0.1,
    tracePropagationTargets: [/^\//, /^https:\/\/synx\.christran\.io\/api/],
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1.0,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSendSpan: scrubSpan,
    beforeSend: scrubEvent,
  });
}

installWebSyncFetchHeader();

function registerServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  const register = () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Ignore registration failures in restricted or private browsing contexts.
    });
  };

  const scheduleRegistration = () => {
    if ('requestIdleCallback' in window && typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(register);
    } else {
      window.setTimeout(register, 0);
    }
  };

  if (document.readyState === 'complete') {
    scheduleRegistration();
  } else {
    window.addEventListener('load', scheduleRegistration, { once: true });
  }
}

registerServiceWorker();

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <HydratedRouter onError={Sentry.sentryOnError} />
    </StrictMode>,
  );
});

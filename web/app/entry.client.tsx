import * as Sentry from '@sentry/react-router';
import { RESTRICTIVE_DATA_COLLECTION, scrubBreadcrumb, scrubSpan } from '@synx/shared/sentry-scrub';
import { startTransition, StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { HydratedRouter } from 'react-router/dom';
import { installWebSyncFetchHeader } from './features/list/realtime-client-id';
import {
  createWebSentryBeforeSend,
  resolveWebSentryEnvironment,
  trackPageUnloading,
} from './lib/sentry-client-config';

declare const SYNX_SENTRY_RELEASE: string | undefined;

const sentryDsn = import.meta.env.VITE_SENTRY_DSN;
const sentryRelease =
  typeof SYNX_SENTRY_RELEASE === 'string' && SYNX_SENTRY_RELEASE.trim().length > 0
    ? SYNX_SENTRY_RELEASE.trim()
    : undefined;
const sentryEnvironment = resolveWebSentryEnvironment({
  explicitEnvironment: import.meta.env.VITE_SENTRY_ENVIRONMENT,
  hostname: typeof window !== 'undefined' ? window.location.hostname : undefined,
  isDev: import.meta.env.DEV,
});

if (sentryDsn) {
  const isPageUnloading = trackPageUnloading();
  Sentry.init({
    dsn: sentryDsn,
    enabled: Boolean(sentryDsn),
    environment: sentryEnvironment,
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
    tracesSampleRate: sentryEnvironment === 'development' ? 1.0 : 0.1,
    tracePropagationTargets: [/^\//, /^https:\/\/synx\.christran\.io\/api/],
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1.0,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSendSpan: scrubSpan,
    beforeSend: createWebSentryBeforeSend(isPageUnloading),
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

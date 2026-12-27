import * as Sentry from "@sentry/react-router/cloudflare";
import type {
  EntryContext,
  HandleErrorFunction,
  RouterContextProvider,
} from "react-router";
import { isRouteErrorResponse, ServerRouter } from "react-router";
import { renderToReadableStream } from "react-dom/server";

export const streamTimeout = 5_000;

const sentryHandleRequest = Sentry.createSentryHandleRequest({
  ServerRouter,
  renderToReadableStream,
  streamTimeout,
});

export default function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  routerContext: EntryContext,
  loadContext: RouterContextProvider,
) {
  if (request.method.toUpperCase() === "HEAD") {
    return new Response(null, {
      status: responseStatusCode,
      headers: responseHeaders,
    });
  }

  return sentryHandleRequest(
    request,
    responseStatusCode,
    responseHeaders,
    routerContext,
    loadContext,
  );
}

// Always log SSR errors because SENTRY_DSN lives on the Workers `env` binding
// (not reliably populated on `process.env` at module load time).
const sentryHandleError = Sentry.createSentryHandleError({
  logErrors: true,
});

export const handleError: HandleErrorFunction = (error, args) => {
  if (args.request.signal.aborted) {
    return;
  }
  if (isRouteErrorResponse(error) && error.status < 500) {
    return;
  }
  return sentryHandleError(error, args);
};

export const instrumentations = [Sentry.createSentryServerInstrumentation()];

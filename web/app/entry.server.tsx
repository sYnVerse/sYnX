import * as Sentry from "@sentry/react-router/cloudflare";
import type {
  EntryContext,
  HandleErrorFunction,
  RouterContextProvider,
} from "react-router";
import { ServerRouter } from "react-router";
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

export const handleError: HandleErrorFunction = Sentry.createSentryHandleError({
  logErrors: false,
});

export const instrumentations = [Sentry.createSentryServerInstrumentation()];

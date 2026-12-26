import { beforeEach, describe, expect, it, vi } from "vitest";
import { isRouteErrorResponse, RouterContextProvider } from "react-router";

const { sentryHandleErrorMock, createSentryHandleErrorMock } = vi.hoisted(() => {
  const handleErrorMock = vi.fn();
  return {
    sentryHandleErrorMock: handleErrorMock,
    createSentryHandleErrorMock: vi.fn(() => handleErrorMock),
  };
});

vi.mock("@sentry/react-router/cloudflare", () => ({
  createSentryHandleRequest: vi.fn(() => vi.fn()),
  createSentryHandleError: createSentryHandleErrorMock,
  createSentryServerInstrumentation: vi.fn(() => ({})),
}));

import { handleError } from "../web/app/entry.server";

function makeErrorResponse(
  status: number,
  statusText: string,
  data: unknown,
  internal = true,
) {
  const error = { status, statusText, data, internal };
  expect(isRouteErrorResponse(error)).toBe(true);
  return error;
}

function makeArgs(aborted = false) {
  const controller = new AbortController();
  if (aborted) controller.abort();
  return {
    request: new Request("https://synx.christran.io/test", {
      signal: controller.signal,
    }),
    params: {},
    context: new RouterContextProvider(),
  };
}

describe("entry.server handleError", () => {
  beforeEach(() => {
    sentryHandleErrorMock.mockClear();
  });

  it("creates Sentry handleError with logErrors enabled", () => {
    expect(createSentryHandleErrorMock).toHaveBeenCalledTimes(1);
    expect(createSentryHandleErrorMock).toHaveBeenCalledWith({
      logErrors: true,
    });
  });

  it("skips Sentry reporting for 404 and 405 route ErrorResponses", () => {
    const notFound = makeErrorResponse(
      404,
      "Not Found",
      new Error('No route matches URL "/.git/config"'),
    );
    const methodNotAllowed = makeErrorResponse(
      405,
      "Method Not Allowed",
      new Error('You made a POST request to "/" but did not provide an `action`'),
    );

    handleError(notFound, makeArgs());
    handleError(methodNotAllowed, makeArgs());

    expect(sentryHandleErrorMock).not.toHaveBeenCalled();
  });

  it("skips Sentry reporting when the request signal is aborted", () => {
    const error = new Error("Upstream failure");
    const serverError = makeErrorResponse(500, "Internal Server Error", "boom");

    handleError(error, makeArgs(true));
    handleError(serverError, makeArgs(true));

    expect(sentryHandleErrorMock).not.toHaveBeenCalled();
  });

  it("forwards 5xx route ErrorResponses and unexpected Errors to Sentry", () => {
    const serverError = makeErrorResponse(
      500,
      "Internal Server Error",
      "boom",
      false,
    );
    const serverArgs = makeArgs();
    handleError(serverError, serverArgs);

    const runtimeError = new Error("D1 query failed");
    const runtimeArgs = makeArgs();
    handleError(runtimeError, runtimeArgs);

    expect(sentryHandleErrorMock).toHaveBeenCalledTimes(2);
    expect(sentryHandleErrorMock).toHaveBeenNthCalledWith(
      1,
      serverError,
      serverArgs,
    );
    expect(sentryHandleErrorMock).toHaveBeenNthCalledWith(
      2,
      runtimeError,
      runtimeArgs,
    );
  });
});

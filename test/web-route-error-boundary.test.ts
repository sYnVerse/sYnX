import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describeRouteError } from '../web/app/components/RouteErrorBoundary';
import * as idRoute from '../web/app/routes/$id';
import * as listIdRoute from '../web/app/routes/list.$id';
import * as indexRoute from '../web/app/routes/_index';
import * as loginRoute from '../web/app/routes/login';
import * as callbackRoute from '../web/app/routes/callback';
import * as mobileCallbackRoute from '../web/app/routes/mobile.callback';
import * as logoutRoute from '../web/app/routes/logout';
import * as rootRoute from '../web/app/root';

function makeRouteErrorResponse(
  status: number,
  statusText: string,
  data: unknown,
  internal = false,
) {
  return {
    status,
    statusText,
    data,
    internal,
  };
}

describe('route ErrorBoundary components (#169)', () => {
  it('describes React Router ErrorResponse statuses clearly', () => {
    expect(
      describeRouteError(makeRouteErrorResponse(404, 'Not Found', 'List does not exist'), 'list'),
    ).toEqual({
      statusLabel: '404 Not Found',
      title: 'List not found',
      message: 'List does not exist',
    });

    expect(
      describeRouteError(
        makeRouteErrorResponse(403, 'Forbidden', { error: 'Private list' }),
        'list',
      ),
    ).toEqual({
      statusLabel: '403 Forbidden',
      title: 'Access denied',
      message: 'Private list',
    });

    expect(
      describeRouteError(makeRouteErrorResponse(503, 'Service Unavailable', ''), 'auth'),
    ).toEqual({
      statusLabel: '503 Service Unavailable',
      title: 'Sign-in hit a snag',
      message:
        "We couldn't complete that authentication request. Please return and try signing in again.",
    });
  });

  it('sanitizes raw Error instances so internal details do not leak to users', () => {
    const described = describeRouteError(
      new Error('D1_ERROR: SQLITE_CONSTRAINT in users table'),
      'list',
    );
    expect(described.statusLabel).toBe('Error');
    expect(described.title).toBe("Couldn't load this list");
    expect(described.message).not.toContain('D1_ERROR');
    expect(described.message).not.toContain('SQLITE');
  });

  it('does not expose React Router internal ErrorResponse debug messages or route IDs', () => {
    const internal404 = describeRouteError(
      makeRouteErrorResponse(404, 'Not Found', new Error('No route matches URL "/a/b"'), true),
      'root',
    );
    expect(internal404.statusLabel).toBe('404 Not Found');
    expect(internal404.title).toBe('Page not found');
    expect(internal404.message).not.toContain('No route matches URL');

    const internal405 = describeRouteError(
      makeRouteErrorResponse(
        405,
        'Method Not Allowed',
        new Error(
          'You made a POST request to "/mobile/callback" but did not provide an `action` for route "routes/mobile.callback"',
        ),
        true,
      ),
      'mobileCallback',
    );
    expect(internal405.statusLabel).toBe('405 Method Not Allowed');
    expect(internal405.message).not.toContain('routes/mobile.callback');

    // Even a non-internal ErrorResponse with Error data should not surface Error.message.
    const errorData = describeRouteError(
      makeRouteErrorResponse(500, 'Internal Server Error', new Error('secret stack info'), false),
      'list',
    );
    expect(errorData.message).not.toContain('secret stack info');

    // Client-hydrated / single-fetch serialized ErrorResponse strings have internal=false and
    // stringified Error.toString() payloads.
    const hydrated404 = describeRouteError(
      makeRouteErrorResponse(404, 'Not Found', 'Error: No route matches URL "/a/b"', false),
      'root',
    );
    expect(hydrated404.statusLabel).toBe('404 Not Found');
    expect(hydrated404.title).toBe('Page not found');
    expect(hydrated404.message).not.toContain('No route matches URL');

    const hydrated405 = describeRouteError(
      makeRouteErrorResponse(
        405,
        'Method Not Allowed',
        'Error: You made a POST request to "/mobile/callback" but did not provide an `action` for route "routes/mobile.callback", so there is no way to handle the request.',
        false,
      ),
      'mobileCallback',
    );
    expect(hydrated405.statusLabel).toBe('405 Method Not Allowed');
    expect(hydrated405.message).not.toContain('routes/mobile.callback');
  });

  it('exports ErrorBoundary from $id and API-adjacent UI routes plus root', () => {
    const routes = [
      {
        routeId: '$id',
        mod: idRoute,
        expectedTitle: 'Couldn&#x27;t load this list',
        render: () =>
          renderToStaticMarkup(
            createElement(idRoute.ErrorBoundary, {
              params: { id: 'list-1' },
              loaderData: undefined,
              actionData: undefined,
              error: new Error('Boom'),
            }),
          ),
      },
      {
        routeId: 'list.$id',
        mod: listIdRoute,
        expectedTitle: 'Couldn&#x27;t load this list',
        render: () =>
          renderToStaticMarkup(
            createElement(listIdRoute.ErrorBoundary, {
              params: { id: 'list-1' },
              loaderData: undefined,
              actionData: undefined,
              error: new Error('Boom'),
            }),
          ),
      },
      {
        routeId: '_index',
        mod: indexRoute,
        expectedTitle: 'Couldn&#x27;t open your tasks',
        render: () =>
          renderToStaticMarkup(
            createElement(indexRoute.ErrorBoundary, {
              params: {},
              loaderData: undefined,
              actionData: undefined,
              error: new Error('Boom'),
            }),
          ),
      },
      {
        routeId: 'login',
        mod: loginRoute,
        expectedTitle: 'Sign-in hit a snag',
        render: () =>
          renderToStaticMarkup(
            createElement(loginRoute.ErrorBoundary, {
              params: {},
              loaderData: undefined,
              actionData: undefined,
              error: new Error('Boom'),
            }),
          ),
      },
      {
        routeId: 'callback',
        mod: callbackRoute,
        expectedTitle: 'Sign-in hit a snag',
        render: () =>
          renderToStaticMarkup(
            createElement(callbackRoute.ErrorBoundary, {
              params: {},
              loaderData: undefined,
              actionData: undefined,
              error: new Error('Boom'),
            }),
          ),
      },
      {
        routeId: 'mobile.callback',
        mod: mobileCallbackRoute,
        expectedTitle: 'Mobile sign-in handoff failed',
        render: () =>
          renderToStaticMarkup(
            createElement(mobileCallbackRoute.ErrorBoundary, {
              params: {},
              loaderData: undefined,
              actionData: undefined,
              error: new Error('Boom'),
            }),
          ),
      },
      {
        routeId: 'logout',
        mod: logoutRoute,
        expectedTitle: 'Sign-in hit a snag',
        render: () =>
          renderToStaticMarkup(
            createElement(logoutRoute.ErrorBoundary, {
              params: {},
              loaderData: undefined,
              actionData: undefined,
              error: new Error('Boom'),
            }),
          ),
      },
      {
        routeId: 'root',
        mod: rootRoute,
        expectedTitle: 'Something went wrong',
        render: () =>
          renderToStaticMarkup(
            createElement(rootRoute.ErrorBoundary, {
              params: {},
              loaderData: undefined,
              actionData: undefined,
              error: new Error('Boom'),
            }),
          ),
      },
    ] as const;

    for (const { routeId, mod, expectedTitle, render } of routes) {
      expect(typeof mod.ErrorBoundary, `${routeId} must export ErrorBoundary`).toBe('function');
      const html = render();
      expect(html).toContain('data-testid="route-error-boundary"');
      expect(html).toContain(`data-route-id="${routeId}"`);
      expect(html).toContain(expectedTitle);
      expect(html).toContain('Try again');
      expect(html).toContain('href="/"');
    }
  });
});

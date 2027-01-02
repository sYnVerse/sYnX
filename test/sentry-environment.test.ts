import { describe, expect, it } from 'vitest';
import { resolveServerSentryEnvironment } from '../backend/instrument.server';
import {
  createWebSentryBeforeSend,
  isUnloadAbortedFetchEvent,
  resolveWebSentryEnvironment,
  trackPageUnloading,
  type UnloadEventTargetLike,
} from '../web/app/lib/sentry-client-config';

function createFakeEventTarget() {
  const listeners = new Map<string, Array<() => void>>();
  const target: UnloadEventTargetLike = {
    addEventListener(type, listener) {
      const existing = listeners.get(type) ?? [];
      existing.push(listener);
      listeners.set(type, existing);
    },
  };
  return {
    target,
    dispatch(type: string) {
      for (const listener of listeners.get(type) ?? []) {
        listener();
      }
    },
  };
}

describe('resolveWebSentryEnvironment', () => {
  it('prefers explicit VITE_SENTRY_ENVIRONMENT when non-empty', () => {
    expect(
      resolveWebSentryEnvironment({
        explicitEnvironment: ' e2e ',
        hostname: '127.0.0.1',
        isDev: false,
      }),
    ).toBe('e2e');
    expect(
      resolveWebSentryEnvironment({
        explicitEnvironment: 'staging',
        hostname: 'synx.christran.io',
        isDev: false,
      }),
    ).toBe('staging');
  });

  it('ignores blank explicit environment values and falls back to hostname', () => {
    expect(
      resolveWebSentryEnvironment({
        explicitEnvironment: '   ',
        hostname: '127.0.0.1',
        isDev: false,
      }),
    ).toBe('development');
  });

  it('infers development for loopback hostnames', () => {
    for (const hostname of ['localhost', '127.0.0.1', '::1', '[::1]', 'app.localhost']) {
      expect(resolveWebSentryEnvironment({ hostname, isDev: false })).toBe('development');
    }
  });

  it('infers preview for Cloudflare workers.dev hostnames', () => {
    expect(
      resolveWebSentryEnvironment({
        hostname: 'pr-661-synx.synverse.workers.dev',
        isDev: false,
      }),
    ).toBe('preview');
  });

  it('infers production for synx.christran.io and falls back to isDev otherwise', () => {
    expect(
      resolveWebSentryEnvironment({
        hostname: 'synx.christran.io',
        isDev: true,
      }),
    ).toBe('production');
    expect(resolveWebSentryEnvironment({ hostname: undefined, isDev: true })).toBe('development');
    expect(resolveWebSentryEnvironment({ hostname: undefined, isDev: false })).toBe('production');
  });
});

describe('resolveServerSentryEnvironment', () => {
  it('prefers explicit SENTRY_ENVIRONMENT over ALLOW_DEV_TEST_AUTH', () => {
    expect(
      resolveServerSentryEnvironment({
        SENTRY_ENVIRONMENT: ' preview ',
        ALLOW_DEV_TEST_AUTH: 'true',
      }),
    ).toBe('preview');
  });

  it('returns e2e when ALLOW_DEV_TEST_AUTH is enabled without an explicit environment', () => {
    expect(
      resolveServerSentryEnvironment({
        SENTRY_ENVIRONMENT: '',
        ALLOW_DEV_TEST_AUTH: 'true',
      }),
    ).toBe('e2e');
  });

  it('defaults to production otherwise', () => {
    expect(resolveServerSentryEnvironment({})).toBe('production');
    expect(resolveServerSentryEnvironment({ ALLOW_DEV_TEST_AUTH: 'false' })).toBe('production');
  });
});

describe('web Sentry unload-aborted fetch filtering', () => {
  it('recognizes browser fetch-abort exception shapes only', () => {
    expect(
      isUnloadAbortedFetchEvent({
        exception: { values: [{ type: 'TypeError', value: 'Failed to fetch (127.0.0.1:8787)' }] },
      }),
    ).toBe(true);
    expect(
      isUnloadAbortedFetchEvent({
        exception: { values: [{ type: 'TypeError', value: 'Load failed' }] },
      }),
    ).toBe(true);
    expect(
      isUnloadAbortedFetchEvent({
        exception: {
          values: [{ type: 'TypeError', value: 'NetworkError when attempting to fetch resource.' }],
        },
      }),
    ).toBe(true);
    expect(
      isUnloadAbortedFetchEvent({
        exception: { values: [{ type: 'AbortError', value: 'signal is aborted' }] },
      }),
    ).toBe(true);
    expect(
      isUnloadAbortedFetchEvent({
        exception: {
          values: [{ type: 'TypeError', value: 'Cannot read properties of undefined' }],
        },
      }),
    ).toBe(false);
    expect(
      isUnloadAbortedFetchEvent({
        exception: { values: [{ type: 'ReferenceError', value: 'Failed to fetch' }] },
      }),
    ).toBe(false);
    expect(isUnloadAbortedFetchEvent({ message: 'Failed to fetch' })).toBe(false);
  });

  it('drops fetch-abort errors only while unloading, resets on pageshow, and keeps scrubbing active events', () => {
    const fake = createFakeEventTarget();
    const isUnloading = trackPageUnloading(fake.target);
    const beforeSend = createWebSentryBeforeSend(isUnloading);

    const fetchError = () => ({
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'Failed to fetch https://synx.christran.io/api/v1/todos?token=secret',
          },
        ],
      },
      user: { id: 'not-a-uuid', email: 'user@example.com' },
    });

    // Active page: preserved and scrubbed
    const activeResult = beforeSend(fetchError());
    expect(activeResult).not.toBeNull();
    expect(activeResult?.user).toBeUndefined();
    expect(activeResult?.exception?.values?.[0]?.value).toBe(
      'Failed to fetch https://synx.christran.io/api/v1/todos',
    );

    // During beforeunload/pagehide: fetch-abort error is dropped
    fake.dispatch('beforeunload');
    expect(beforeSend(fetchError())).toBeNull();

    // Non-fetch errors during unload are still reported and scrubbed
    const syntaxEvent = beforeSend({
      exception: { values: [{ type: 'ReferenceError', value: 'foo is not defined' }] },
      extra: { token: 'secret-value' },
    });
    expect(syntaxEvent).not.toBeNull();
    expect(syntaxEvent?.extra?.token).toBe('[Filtered]');

    // Back-forward cache restore (pageshow) re-enables reporting
    fake.dispatch('pageshow');
    expect(beforeSend(fetchError())).not.toBeNull();

    // pagehide also marks unloading
    fake.dispatch('pagehide');
    expect(beforeSend(fetchError())).toBeNull();
  });
});

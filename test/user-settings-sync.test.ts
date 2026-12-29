import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createExecutionContext, env } from 'cloudflare:test';
import { TodoManager } from '../backend/services/to-do-manager';
import { RouterContextProvider } from 'react-router';
import {
  USER_SETTINGS_SYNC_SCOPES,
  X_SYNX_CLIENT_ID_HEADER,
  parseSyncServerEvent,
  resolveSettingsUpdateScope,
} from '../shared/sync-events';
import * as providerProfile from '../backend/services/provider-profile.server';
import { cloudflareContext } from '../backend/services/context.server';
import { handleApiRequest } from '../backend/api/router';
import {
  handleAcceptSuggestedDisplayName,
  handleDismissSuggestedDisplayName,
  handleInitTimeZone,
  handleSetArchiveSuggestions,
  handleSetTimeZone,
  handleUpdateSettings,
} from '../web/app/features/list/actions/account.server';
import type { ListActionContext } from '../web/app/features/list/actions/context';

function makeFakeListSyncDo() {
  const userEvents: Array<{ channel: string; event: unknown }> = [];
  const originalIdFromName = env.LIST_SYNC_DO.idFromName.bind(env.LIST_SYNC_DO);
  const originalGet = env.LIST_SYNC_DO.get.bind(env.LIST_SYNC_DO);
  const idToName = new Map<string, string>();
  vi.spyOn(env.LIST_SYNC_DO, 'idFromName').mockImplementation((name: string) => {
    const id = originalIdFromName(name);
    idToName.set(id.toString(), name);
    return id;
  });
  vi.spyOn(env.LIST_SYNC_DO, 'get').mockImplementation((id: DurableObjectId) => {
    const stub = originalGet(id);
    const channel = idToName.get(id.toString()) ?? id.toString();
    vi.spyOn(stub, 'broadcastUser').mockImplementation(async (event: unknown) => {
      userEvents.push({ channel, event });
    });
    vi.spyOn(stub, 'broadcastList').mockResolvedValue(undefined);
    vi.spyOn(stub, 'closeListDeleted').mockResolvedValue(undefined);
    vi.spyOn(stub, 'enforceListAccess').mockResolvedValue(undefined);
    vi.spyOn(stub, 'revokeSession').mockResolvedValue(undefined);
    return stub;
  });
  return { ns: env.LIST_SYNC_DO, userEvents };
}

function makeCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = createExecutionContext();
  const waitUntil = (p: Promise<unknown>) => {
    pending.push(p);
  };
  vi.spyOn(ctx, 'waitUntil').mockImplementation(waitUntil);
  const flush = async () => {
    await Promise.allSettled(pending);
    pending.length = 0;
  };
  return { ctx, flush, waitUntil };
}

function makeApiHarness(testUser: string, testEmail: string) {
  const { userEvents } = makeFakeListSyncDo();
  const { ctx, flush } = makeCtx();
  const testEnv: Env = {
    ...env,
    ALLOW_DEV_TEST_AUTH: 'true',
  };
  const routerCtx = new RouterContextProvider();
  routerCtx.set(cloudflareContext, { env: testEnv, ctx });
  const authHeader = `Bearer e2e_test_session:${encodeURIComponent(testUser)}:${encodeURIComponent(testEmail)}`;

  const send = async (
    path: string,
    method: string,
    body?: Record<string, unknown>,
    clientId?: string,
  ) => {
    const headers: Record<string, string> = {
      Authorization: authHeader,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (clientId) headers[X_SYNX_CLIENT_ID_HEADER] = clientId;
    const res = await handleApiRequest(
      new Request(`http://127.0.0.1:8788${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      routerCtx,
    );
    await flush();
    return res!;
  };

  return { send, userEvents };
}

describe('user_settings_changed sync contract (#572)', () => {
  it('parses valid scopes, defaults omitted scope to all, and rejects invalid scopes', () => {
    for (const scope of USER_SETTINGS_SYNC_SCOPES) {
      expect(
        parseSyncServerEvent(
          JSON.stringify({
            type: 'user_settings_changed',
            scope,
            actorClientId: 'dev-1',
          }),
        ),
      ).toEqual({
        type: 'user_settings_changed',
        scope,
        actorClientId: 'dev-1',
      });
    }

    expect(parseSyncServerEvent(JSON.stringify({ type: 'user_settings_changed' }))).toEqual({
      type: 'user_settings_changed',
      scope: 'all',
    });

    expect(
      parseSyncServerEvent(JSON.stringify({ type: 'user_settings_changed', scope: 'invalid' })),
    ).toBeNull();
  });

  it('resolves narrowest sync scope for single-category updates and all for multi-category updates', () => {
    expect(resolveSettingsUpdateScope({ hasAccountFields: true })).toBe('account');
    expect(resolveSettingsUpdateScope({ hasNotificationFields: true })).toBe('notifications');
    expect(resolveSettingsUpdateScope({ hasTaskFields: true })).toBe('tasks');
    expect(resolveSettingsUpdateScope({ hasAppearanceFields: true })).toBe('appearance');
    expect(resolveSettingsUpdateScope({ hasIntegrationFields: true })).toBe('integrations');
    expect(
      resolveSettingsUpdateScope({ hasAccountFields: true, hasNotificationFields: true }),
    ).toBe('all');
    expect(resolveSettingsUpdateScope({})).toBe('all');
  });
});

describe('backend and web user settings broadcast emission (#572)', () => {
  const TEST_USER = 'user-sync-572';
  const TEST_EMAIL = 'sync572@example.com';

  beforeEach(async () => {
    await env.DB.prepare('DELETE FROM user_settings WHERE user_id = ?').bind(TEST_USER).run();
    await env.DB.prepare(
      'INSERT INTO user_settings (user_id, email, suggested_display_name, display_name_suggestion_dismissed) VALUES (?, ?, ?, 0)',
    )
      .bind(TEST_USER, TEST_EMAIL, 'Suggested Chris')
      .run();
  });

  it('broadcasts scoped user_settings_changed from PUT /api/v1/settings', async () => {
    const { send, userEvents } = makeApiHarness(TEST_USER, TEST_EMAIL);

    expect(
      (await send('/api/v1/settings', 'PUT', { archiveSuggestionsEnabled: false }, 'mob-1')).status,
    ).toBe(200);
    expect((await send('/api/v1/settings', 'PUT', { snoozeMinutes: 15 }, 'mob-1')).status).toBe(
      200,
    );
    expect(
      (
        await send(
          '/api/v1/settings',
          'PUT',
          {
            emailEnabled: true,
            smsEnabled: false,
            phoneNumber: '',
            phoneCarrier: '',
            discordWebhookUrl: '',
            displayName: 'Chris',
          },
          'mob-2',
        )
      ).status,
    ).toBe(200);

    expect(userEvents).toEqual([
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'tasks', actorClientId: 'mob-1' },
      },
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'notifications', actorClientId: 'mob-1' },
      },
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'all', actorClientId: 'mob-2' },
      },
    ]);
  });

  it('broadcasts account scope from time-zone and display-name-suggestion routes and skips invalid writes', async () => {
    const { send, userEvents } = makeApiHarness(TEST_USER, TEST_EMAIL);

    expect(
      (
        await send(
          '/api/v1/settings/time-zone',
          'PUT',
          { timeZone: 'America/Los_Angeles' },
          'mob-3',
        )
      ).status,
    ).toBe(200);
    expect(
      (await send('/api/v1/settings/time-zone', 'PUT', { timeZone: 'Mars/Olympus_Mons' })).status,
    ).toBe(400);
    expect(
      (
        await send(
          '/api/v1/settings/display-name-suggestion',
          'POST',
          { action: 'dismiss' },
          'mob-4',
        )
      ).status,
    ).toBe(200);

    expect(userEvents).toEqual([
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'account', actorClientId: 'mob-3' },
      },
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'account', actorClientId: 'mob-4' },
      },
    ]);
  });

  it('broadcasts user_settings_changed from web account server actions', async () => {
    const { ns, userEvents } = makeFakeListSyncDo();
    const { waitUntil, flush } = makeCtx();

    const makeActionCtx = (form: Record<string, string>, clientId: string): ListActionContext => {
      const formData = new FormData();
      for (const [k, v] of Object.entries(form)) formData.set(k, v);
      return {
        request: new Request('https://synx.test/list-1', { method: 'POST', body: formData }),
        isLoggedIn: true,
        db: env.DB,
        userId: TEST_USER,
        email: TEST_EMAIL,
        formData,
        env: { ...env, LIST_SYNC_DO: ns },
        intent: '',
        hasOwnership: false,
        isCollaborative: false,
        activeShareMode: null,
        listOwnerId: null,
        todoManager: new TodoManager(env.DB, 'list-1'),
        waitUntil,
        actorClientId: clientId,
        actorDeviceId: null,
        activeListId: 'list-1',
        scheduleActivityLog: vi.fn(),
      };
    };

    await handleSetTimeZone(makeActionCtx({ timeZone: 'America/New_York' }, 'web-1'));
    await handleSetArchiveSuggestions(makeActionCtx({ enabled: 'false' }, 'web-2'));
    await handleAcceptSuggestedDisplayName(makeActionCtx({}, 'web-3'));
    await handleDismissSuggestedDisplayName(makeActionCtx({}, 'web-4'));
    await handleUpdateSettings(
      makeActionCtx({ emailEnabled: 'true', smsEnabled: 'false', displayName: 'Chris T' }, 'web-5'),
    );
    await flush();

    expect(userEvents).toEqual([
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'account', actorClientId: 'web-1' },
      },
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'tasks', actorClientId: 'web-2' },
      },
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'account', actorClientId: 'web-3' },
      },
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'account', actorClientId: 'web-4' },
      },
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'all', actorClientId: 'web-5' },
      },
    ]);
  });

  it('skips broadcasting when initTimeZone or onlyIfUnset finds an existing time zone', async () => {
    const { ns, userEvents } = makeFakeListSyncDo();
    const { waitUntil, flush } = makeCtx();

    const makeActionCtx = (form: Record<string, string>, clientId: string): ListActionContext => {
      const formData = new FormData();
      for (const [k, v] of Object.entries(form)) formData.set(k, v);
      return {
        request: new Request('https://synx.test/list-1', { method: 'POST', body: formData }),
        isLoggedIn: true,
        db: env.DB,
        userId: TEST_USER,
        email: TEST_EMAIL,
        formData,
        env: { ...env, LIST_SYNC_DO: ns },
        intent: '',
        hasOwnership: false,
        isCollaborative: false,
        activeShareMode: null,
        listOwnerId: null,
        todoManager: new TodoManager(env.DB, 'list-1'),
        waitUntil,
        actorClientId: clientId,
        actorDeviceId: null,
        activeListId: 'list-1',
        scheduleActivityLog: vi.fn(),
      };
    };

    const first = await handleInitTimeZone(
      makeActionCtx({ timeZone: 'America/Los_Angeles' }, 'web-init-1'),
    );
    expect(await first.json()).toEqual({ success: true, timeZone: 'America/Los_Angeles' });

    const second = await handleInitTimeZone(
      makeActionCtx({ timeZone: 'Asia/Tokyo' }, 'web-init-2'),
    );
    expect(await second.json()).toEqual({ success: true, timeZone: 'America/Los_Angeles' });

    const sameExplicit = await handleSetTimeZone(
      makeActionCtx({ timeZone: 'America/Los_Angeles' }, 'web-set-same'),
    );
    expect(await sameExplicit.json()).toEqual({ success: true, timeZone: 'America/Los_Angeles' });

    const { send, userEvents: apiEvents } = makeApiHarness(TEST_USER, TEST_EMAIL);
    const apiRes = await send(
      '/api/v1/settings/time-zone',
      'PUT',
      { timeZone: 'Europe/London', onlyIfUnset: true },
      'mob-init-1',
    );
    expect(await apiRes.json()).toEqual({ success: true, timeZone: 'America/Los_Angeles' });

    await flush();

    expect(userEvents).toEqual([
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'account', actorClientId: 'web-init-1' },
      },
    ]);
    expect(apiEvents).toEqual([]);
  });

  it('broadcasts account scope from GET /api/v1/settings when provider profile sync changes', async () => {
    const { send, userEvents } = makeApiHarness(TEST_USER, TEST_EMAIL);
    const spy = vi
      .spyOn(providerProfile, 'syncProviderProfile')
      .mockImplementationOnce(async (_db, input) => {
        input.onProfileChanged?.();
      })
      .mockResolvedValueOnce();

    try {
      expect((await send('/api/v1/settings', 'GET')).status).toBe(200);
      expect((await send('/api/v1/settings', 'GET')).status).toBe(200);
    } finally {
      spy.mockRestore();
    }

    expect(userEvents).toEqual([
      {
        channel: `user:${TEST_USER}`,
        event: { type: 'user_settings_changed', scope: 'account' },
      },
    ]);
  });
});

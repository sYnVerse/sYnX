import { describe, expect, it } from 'vitest';
import { resolveCronMonitorSlug, resolveServerSentryRelease } from '../backend/instrument.server';
import {
  RESTRICTIVE_DATA_COLLECTION,
  isValidSentryUserId,
  scrubBreadcrumb,
  scrubContexts,
  scrubEvent,
  scrubExceptionValues,
  scrubRecord,
  scrubRequest,
  scrubSpan,
  scrubString,
  scrubUser,
  scrubValue,
  stripUrlQueryAndHash,
} from '@synx/shared/sentry-scrub';

const VALID_USER_UUID = '550e8400-e29b-41d4-a716-446655440000';
const UPPERCASE_USER_UUID = '550E8400-E29B-41D4-A716-446655440000';

const FAKE_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzEyMzQ1NiJ9.signature_abcdef1234';

describe('sentry-scrub', () => {
  it('disables all 11 Sentry v11 dataCollection categories', () => {
    expect(RESTRICTIVE_DATA_COLLECTION).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    });
  });

  it('strips query and hash from explicit URLs', () => {
    expect(stripUrlQueryAndHash('https://synx.christran.io/api/lists?token=abc#section')).toBe(
      'https://synx.christran.io/api/lists',
    );
    expect(stripUrlQueryAndHash('/api/lists#top')).toBe('/api/lists');
    expect(stripUrlQueryAndHash('/api/lists?a=1')).toBe('/api/lists');
    expect(stripUrlQueryAndHash('/api/lists')).toBe('/api/lists');
  });

  it('scrubs inline URLs, Bearer tokens, and JWTs while preserving plain-text punctuation', () => {
    expect(
      scrubString(
        `Request to https://synx.christran.io/api/tasks?token=secret#frag with Bearer my-secret.tok and ${FAKE_JWT}`,
      ),
    ).toBe('Request to https://synx.christran.io/api/tasks with [Filtered] and [Filtered]');
    expect(scrubString('Is task #42 done? Yes #confirmed')).toBe(
      'Is task #42 done? Yes #confirmed',
    );
  });

  it('redacts task/list titles, notes, descriptions, headers, cookies, and provider secrets', () => {
    const scrubbed = scrubRecord({
      title: 'Buy groceries',
      list_title: 'Weekend errands',
      listName: 'Private list',
      notes: 'Gate code 1234',
      note: 'Secret note',
      description: 'Call doctor',
      text: 'Task body text',
      task: { id: 't1' },
      todo: 'Pay rent',
      subtasks: ['a', 'b'],
      authorization: 'Bearer secret',
      cookie: 'sid=abc',
      'set-cookie': 'sid=xyz',
      'x-csrf-token': 'csrf123',
      discord_webhook: 'https://discord.com/api/webhooks/123',
      fcm_token: 'fcm-abc',
      twilio_auth_token: 'tw-secret',
      resend_api_key: 're_secret',
      firebase_service_account_json: '{}',
      url: 'https://synx.christran.io/lists/1?share=secret#item',
      status: 200,
    });

    for (const key of [
      'title',
      'list_title',
      'listName',
      'notes',
      'note',
      'description',
      'text',
      'task',
      'todo',
      'subtasks',
      'authorization',
      'cookie',
      'set-cookie',
      'x-csrf-token',
      'discord_webhook',
      'fcm_token',
      'twilio_auth_token',
      'resend_api_key',
      'firebase_service_account_json',
    ]) {
      expect(scrubbed[key], key).toBe('[Filtered]');
    }
    expect(scrubbed.url).toBe('https://synx.christran.io/lists/1');
    expect(scrubbed.status).toBe(200);
  });

  it('scrubs nested arrays/objects and caps recursion depth', () => {
    expect(scrubValue([{ content: 'secret', ok: true }])).toEqual([
      { content: '[Filtered]', ok: true },
    ]);

    let deep: Record<string, unknown> = { secret: 'top-secret' };
    for (let i = 0; i < 8; i++) {
      deep = { child: deep };
    }
    const scrubbed = scrubValue(deep);
    let cursor: unknown = scrubbed;
    for (let i = 0; i < 7; i++) {
      cursor =
        typeof cursor === 'object' && cursor !== null && 'child' in cursor
          ? cursor.child
          : undefined;
    }
    expect(cursor).toBe('[Filtered]');
  });

  it('deletes cookies, data, query_string, headers, and env from request and strips URL', () => {
    const req = {
      url: 'https://synx.christran.io/api/lists?token=secret#frag',
      method: 'POST',
      cookies: { sid: 'secret' },
      data: { title: 'Buy milk' },
      query_string: 'token=secret',
      headers: { Authorization: 'Bearer abc', Cookie: 'sid=secret' },
      env: { SENTRY_DSN: 'https://secret@ingest', RESEND_API_KEY: 're_123' },
    };
    scrubRequest(req);
    expect(req).toEqual({
      url: 'https://synx.christran.io/api/lists',
      method: 'POST',
    });
    expect('env' in req).toBe(false);
    expect('headers' in req).toBe(false);
    expect('cookies' in req).toBe(false);
    expect('data' in req).toBe(false);
    expect('query_string' in req).toBe(false);
  });

  it('scrubs exception values and contexts without leaking sensitive context keys', () => {
    expect(
      scrubExceptionValues([{ value: `Auth failed for Bearer abc123 (${FAKE_JWT})` }, {}]),
    ).toEqual([{ value: 'Auth failed for [Filtered] ([Filtered])' }, {}]);

    const contexts = scrubContexts({
      note: { raw: 'private' },
      app: { title: 'Private app', version: '1.0.0' },
      trace: { trace_id: 'abc', extra: 'Bearer secret_tok' },
    });
    expect(contexts).toEqual({
      app: { title: '[Filtered]', version: '1.0.0' },
      trace: { trace_id: 'abc', extra: '[Filtered]' },
    });
    expect('note' in contexts).toBe(false);
  });

  it('scrubs breadcrumbs while preserving plain-text ? and # in messages', () => {
    const crumb = scrubBreadcrumb({
      category: 'ui.click',
      message: 'Retry task #7? https://synx.christran.io/tasks/7?edit=1#notes',
      data: {
        title: 'Secret task',
        notes: 'Private note',
        headers: { Authorization: 'Bearer abc' },
        cookies: { sid: 'xyz' },
        params: { id: '7' },
        body: { text: 'hello' },
        from: '/lists?filter=secret#top',
        to: 'https://synx.christran.io/lists/2?share=tok',
        status_code: 401,
      },
    });

    expect(crumb.message).toBe('Retry task #7? https://synx.christran.io/tasks/7');
    expect(crumb.data).toEqual({
      title: '[Filtered]',
      notes: '[Filtered]',
      headers: '[Filtered]',
      cookies: '[Filtered]',
      params: '[Filtered]',
      body: '[Filtered]',
      from: '/lists',
      to: 'https://synx.christran.io/lists/2',
      status_code: 401,
    });
  });

  it('scrubs spans and preserves plain-text ? and # in span names', () => {
    const plainSpan = scrubSpan({
      name: 'Is task #12 ready?',
      attributes: {
        'http.request.header.authorization': 'Bearer secret',
        'http.response.header.set-cookie': 'sid=abc',
        'http.request.body': '{"title":"secret"}',
        'http.response.body': '{"notes":"secret"}',
        'url.query': 'token=abc',
        'url.fragment': 'section',
        'user.email': 'user@example.com',
        'client.address': '1.2.3.4',
        'db.statement.parameters': '["secret"]',
        'db.query.parameter.0': 'secret',
        title: 'Secret task',
        'url.full': 'https://synx.christran.io/api/tasks?token=abc#h',
        'http.method': 'GET',
        detail: `Bearer tok123 on https://synx.christran.io/x?a=1`,
      },
    });

    expect(plainSpan.name).toBe('Is task #12 ready?');
    expect(plainSpan.attributes).toEqual({
      'url.full': 'https://synx.christran.io/api/tasks',
      'http.method': 'GET',
      detail: '[Filtered] on https://synx.christran.io/x',
    });

    const dbSpan = scrubSpan({
      name: 'SELECT * FROM todos WHERE list_id = ?',
      attributes: {
        'db.query.text': 'SELECT * FROM todos WHERE list_id = ?',
        'db.system.name': 'cloudflare-d1',
        'db.query.parameter.0': 'list-secret-id',
      },
    });
    expect(dbSpan.attributes).toEqual({
      'db.query.text': 'SELECT * FROM todos WHERE list_id = ?',
      'db.system.name': 'cloudflare-d1',
    });

    const urlSpan = scrubSpan({
      name: 'GET https://synx.christran.io/api/lists?token=secret#frag',
    });
    expect(urlSpan).toEqual({
      name: 'GET https://synx.christran.io/api/lists',
      attributes: {},
    });
  });

  it('resolves server Sentry release precedence and cron monitor slugs', () => {
    const cfMeta = { id: 'cf-uuid-123', tag: '', timestamp: '' };
    expect(
      resolveServerSentryRelease(
        { SENTRY_RELEASE: 'env-sha', CF_VERSION_METADATA: cfMeta },
        'build-sha',
      ),
    ).toBe('env-sha');
    expect(resolveServerSentryRelease({ CF_VERSION_METADATA: cfMeta }, 'build-sha')).toBe(
      'build-sha',
    );
    expect(resolveServerSentryRelease({ CF_VERSION_METADATA: cfMeta }, undefined)).toBe(
      'cf-uuid-123',
    );
    expect(resolveCronMonitorSlug('* * * * *')).toBe('synx-scheduled-minute');
    expect(resolveCronMonitorSlug('0 0 * * *')).toBeUndefined();
  });

  it('preserves allowlisted MCP span metadata while stripping MCP payload attributes', () => {
    const mcpSpan = scrubSpan({
      name: 'tools/call synx_add_task',
      attributes: {
        'mcp.method.name': 'tools/call',
        'mcp.tool.name': 'synx_add_task',
        'mcp.transport': 'http',
        'network.transport': 'tcp',
        'mcp.client.id': 'claude-desktop',
        'mcp.protocol.version': '2025-06-18',
        'mcp.request.argument.title': 'Secret task',
        'mcp.request.arguments': '{"title":"secret"}',
        'mcp.tool.result.content': 'Secret wishlist item',
        'mcp.tool.output': '{"items":["ring"]}',
        'mcp.prompt.result.message_content': 'Private prompt output',
        'mcp.resource.uri': 'synx://private/list-1',
        'mcp.logging.message': 'Bearer tok-secret',
        authorization: 'Bearer tok-secret',
      },
    });

    expect(mcpSpan).toEqual({
      name: 'tools/call synx_add_task',
      attributes: {
        'mcp.method.name': 'tools/call',
        'mcp.tool.name': 'synx_add_task',
        'mcp.transport': 'http',
        'network.transport': 'tcp',
        'mcp.client.id': 'claude-desktop',
        'mcp.protocol.version': '2025-06-18',
      },
    });
  });

  it('validates opaque sYnID user UUIDs and rejects emails, guest IDs, and non-strings', () => {
    expect(isValidSentryUserId(VALID_USER_UUID)).toBe(true);
    expect(isValidSentryUserId(UPPERCASE_USER_UUID)).toBe(true);

    for (const invalid of [
      'user@example.com',
      'guest_550e8400-e29b-41d4-a716-446655440000',
      'guest-550e8400-e29b-41d4-a716-446655440000',
      'u1',
      '',
      ` ${VALID_USER_UUID} `,
      '550e8400-e29b-41d4-a716-44665544000g',
      null,
      undefined,
      12345,
      { id: VALID_USER_UUID },
    ]) {
      expect(isValidSentryUserId(invalid), JSON.stringify(invalid)).toBe(false);
    }
  });

  it('preserves only { id } for valid UUID users and strips all PII fields', () => {
    const scrubbed = scrubUser({
      id: VALID_USER_UUID,
      email: 'user@example.com',
      username: 'alice',
      ip_address: '203.0.113.10',
      name: 'Alice Example',
      geo: { city: 'San Francisco', country_code: 'US' },
      segment: 'beta',
    });
    expect(scrubbed).toEqual({ id: VALID_USER_UUID });
    expect(Object.keys(scrubbed ?? {})).toEqual(['id']);

    expect(scrubUser({ id: UPPERCASE_USER_UUID, email: 'upper@example.com' })).toEqual({
      id: UPPERCASE_USER_UUID,
    });

    const event = scrubEvent({
      user: {
        id: VALID_USER_UUID,
        email: 'user@example.com',
        username: 'alice',
        ip_address: '203.0.113.10',
        name: 'Alice Example',
        geo: { city: 'San Francisco' },
      },
      message: 'Boom',
    });
    expect(event.user).toEqual({ id: VALID_USER_UUID });
    expect(Object.keys(event.user ?? {})).toEqual(['id']);
  });

  it('deletes event.user when id is missing, non-string, or not a valid UUID', () => {
    for (const badUser of [
      undefined,
      null,
      VALID_USER_UUID,
      [VALID_USER_UUID],
      {},
      { email: 'user@example.com' },
      { id: 'user@example.com' },
      { id: 'guest_550e8400-e29b-41d4-a716-446655440000' },
      { id: 'guest-123' },
      { id: '' },
      { id: 123 },
      { id: ` ${VALID_USER_UUID} ` },
    ]) {
      expect(scrubUser(badUser)).toBeUndefined();
      const event = scrubEvent({ user: badUser, message: 'Boom' });
      expect('user' in event, JSON.stringify(badUser)).toBe(false);
    }
  });

  it('scrubs full error events end-to-end', () => {
    const event = scrubEvent({
      user: { id: 'u1', email: 'user@example.com' },
      message: `Failed with Bearer abc on https://synx.christran.io/api?k=v`,
      exception: { values: [{ value: `Token ${FAKE_JWT}` }] },
      request: {
        url: 'https://synx.christran.io/lists/1?invite=secret#top',
        cookies: { sid: '1' },
        headers: { cookie: 'sid=1' },
        query_string: 'invite=secret',
        data: { notes: 'private' },
        env: { SENTRY_DSN: 'secret' },
      },
      extra: {
        description: 'Buy anniversary gift',
        nested: { task: 'secret', ok: true },
      },
      contexts: {
        device: { model: 'Pixel', email: 'x@y.com' },
        payload: { secret: 'x' },
      },
      tags: {
        list_name: 'Personal',
        token: 'abc',
        env: 'production',
      },
      breadcrumbs: [
        {
          message: 'Opened item #3?',
          data: { title: 'Secret', url: 'https://synx.christran.io/i/3?a=1' },
        },
      ],
    });

    expect('user' in event).toBe(false);
    expect(event.message).toBe('Failed with [Filtered] on https://synx.christran.io/api');
    expect(event.exception?.values).toEqual([{ value: 'Token [Filtered]' }]);
    expect(event.request).toEqual({ url: 'https://synx.christran.io/lists/1' });
    expect('env' in (event.request ?? {})).toBe(false);
    expect(event.extra).toEqual({
      description: '[Filtered]',
      nested: { task: '[Filtered]', ok: true },
    });
    expect(event.contexts).toEqual({
      device: { model: 'Pixel', email: '[Filtered]' },
    });
    expect(event.tags).toEqual({
      list_name: '[Filtered]',
      token: '[Filtered]',
      env: 'production',
    });
    expect(event.breadcrumbs).toEqual([
      {
        message: 'Opened item #3?',
        data: { title: '[Filtered]', url: 'https://synx.christran.io/i/3' },
      },
    ]);
  });
});

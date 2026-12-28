import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ENDPOINTS, type ApiEndpoint } from '../shared/api-endpoints';
import { callWebApi } from '../web/app/lib/api-client';
import { toggleSmartViewTimer } from '../web/app/features/list/smart-view-actions';

describe('callWebApi', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses endpoint.method and endpoint.path with omitted body and options', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await callWebApi(API_ENDPOINTS.todos.listAll());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/todos?scope=all');
    expect(init).toEqual({ method: 'GET' });
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
  });

  it('serializes JSON body and sets Content-Type: application/json by default', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await callWebApi(API_ENDPOINTS.todos.create(), {
      body: { text: 'Buy milk', listId: 'l1' },
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/todos');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ text: 'Buy milk', listId: 'l1' }));
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
  });

  it('preserves custom headers and does not overwrite an explicit Content-Type', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await callWebApi(API_ENDPOINTS.todos.update('todo-1'), {
      body: { text: 'Updated' },
      headers: {
        'Content-Type': 'application/merge-patch+json',
        'X-Client-Trace': 'trace-123',
      },
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('PUT');
    const headers = new Headers(init.headers);
    expect(headers.get('Content-Type')).toBe('application/merge-patch+json');
    expect(headers.get('X-Client-Trace')).toBe('trace-123');
  });

  it('supports headers without a body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await callWebApi(API_ENDPOINTS.lists.listAll(), {
      headers: { 'X-Requested-With': 'synx-web' },
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    const headers = new Headers(init.headers);
    expect(headers.get('X-Requested-With')).toBe('synx-web');
    expect(headers.has('Content-Type')).toBe(false);
  });

  it('sends JSON body on DELETE requests when provided', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const endpoint: ApiEndpoint = { method: 'DELETE', path: '/api/v1/todos/t1' };
    await callWebApi(endpoint, { body: { reason: 'cleanup' } });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/todos/t1');
    expect(init.method).toBe('DELETE');
    expect(init.body).toBe(JSON.stringify({ reason: 'cleanup' }));
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
  });

  it('forwards credentials and AbortSignal', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();

    await callWebApi(API_ENDPOINTS.stats.time('range=7d'), {
      credentials: 'include',
      signal: controller.signal,
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/stats/time?range=7d');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('include');
    expect(init.signal).toBe(controller.signal);
  });

  it('toggleSmartViewTimer picks todos.start (POST) vs todos.cancelStart (DELETE) on the shared /start path', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })),
      );
    vi.stubGlobal('fetch', fetchMock);

    const onSuccess = vi.fn();
    const onError = vi.fn();

    await toggleSmartViewTimer(
      {
        id: 'todo-1',
        listId: 'list-1',
        listName: 'Inbox',
        text: 'Start me',
        completed: false,
        startedAt: null,
        canEdit: true,
      },
      1000,
      { onSuccess, onError },
    );

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/v1/todos/todo-1/start',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ startedAt: 1000 }),
      }),
    );

    await toggleSmartViewTimer(
      {
        id: 'todo-1',
        listId: 'list-1',
        listName: 'Inbox',
        text: 'Stop me',
        completed: false,
        startedAt: 1000,
        canEdit: true,
      },
      2000,
      { onSuccess, onError },
    );

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/v1/todos/todo-1/start',
      expect.objectContaining({
        method: 'DELETE',
      }),
    );
    expect(onSuccess).toHaveBeenCalledTimes(2);
    expect(onError).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_ENDPOINTS, type ApiEndpoint } from "../shared/api-endpoints";
import { callWebApi } from "../web/app/lib/api-client";

const mocks = vi.hoisted(() => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("../mobile/src/api/client", () => ({
  apiClient: mocks.apiClient,
}));

import { callMobileApi } from "../mobile/src/api/callMobileApi";

describe("callWebApi", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses endpoint.method and endpoint.path with omitted body and options", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await callWebApi(API_ENDPOINTS.todos.listAll());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/todos?scope=all");
    expect(init).toEqual({ method: "GET" });
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
  });

  it("serializes JSON body and sets Content-Type: application/json by default", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await callWebApi(API_ENDPOINTS.todos.create(), {
      body: { text: "Buy milk", listId: "l1" },
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/todos");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ text: "Buy milk", listId: "l1" }));
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
  });

  it("preserves custom headers and does not overwrite an explicit Content-Type", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await callWebApi(API_ENDPOINTS.todos.update("todo-1"), {
      body: { text: "Updated" },
      headers: {
        "Content-Type": "application/merge-patch+json",
        "X-Client-Trace": "trace-123",
      },
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("PUT");
    const headers = new Headers(init.headers);
    expect(headers.get("Content-Type")).toBe("application/merge-patch+json");
    expect(headers.get("X-Client-Trace")).toBe("trace-123");
  });

  it("supports headers without a body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await callWebApi(API_ENDPOINTS.lists.listAll(), {
      headers: { "X-Requested-With": "synx-web" },
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    const headers = new Headers(init.headers);
    expect(headers.get("X-Requested-With")).toBe("synx-web");
    expect(headers.has("Content-Type")).toBe(false);
  });

  it("sends JSON body on DELETE requests when provided", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const endpoint: ApiEndpoint = { method: "DELETE", path: "/api/v1/todos/t1" };
    await callWebApi(endpoint, { body: { reason: "cleanup" } });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/todos/t1");
    expect(init.method).toBe("DELETE");
    expect(init.body).toBe(JSON.stringify({ reason: "cleanup" }));
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
  });

  it("forwards credentials and AbortSignal", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    await callWebApi(API_ENDPOINTS.stats.time("range=7d"), {
      credentials: "include",
      signal: controller.signal,
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/stats/time?range=7d");
    expect(init.method).toBe("GET");
    expect(init.credentials).toBe("include");
    expect(init.signal).toBe(controller.signal);
  });
});

describe("callMobileApi", () => {
  beforeEach(() => {
    mocks.apiClient.get.mockReset().mockResolvedValue({ data: {} });
    mocks.apiClient.post.mockReset().mockResolvedValue({ data: {} });
    mocks.apiClient.put.mockReset().mockResolvedValue({ data: {} });
    mocks.apiClient.patch.mockReset().mockResolvedValue({ data: {} });
    mocks.apiClient.delete.mockReset().mockResolvedValue({ data: {} });
  });

  it("dispatches GET with and without config passthrough", async () => {
    await callMobileApi(API_ENDPOINTS.todos.listAll());
    expect(mocks.apiClient.get).toHaveBeenCalledWith("/api/v1/todos?scope=all");

    const controller = new AbortController();
    await callMobileApi(API_ENDPOINTS.stats.time("range=30d"), undefined, {
      timeout: 5000,
      signal: controller.signal,
      headers: { "X-Custom": "1" },
    });
    expect(mocks.apiClient.get).toHaveBeenLastCalledWith("/api/v1/stats/time?range=30d", {
      timeout: 5000,
      signal: controller.signal,
      headers: { "X-Custom": "1" },
    });
  });

  it("dispatches POST, PUT, and PATCH with body, omitted body, and config passthrough", async () => {
    await callMobileApi(API_ENDPOINTS.todos.create(), { text: "Task" });
    expect(mocks.apiClient.post).toHaveBeenCalledWith("/api/v1/todos", { text: "Task" });

    await callMobileApi(API_ENDPOINTS.lists.archive("l1"));
    expect(mocks.apiClient.post).toHaveBeenLastCalledWith("/api/v1/lists/l1/archive");

    await callMobileApi(
      API_ENDPOINTS.sessions.create(),
      { sessionId: "s1" },
      { timeout: 5000, headers: { Authorization: "Bearer tok" } }
    );
    expect(mocks.apiClient.post).toHaveBeenLastCalledWith(
      "/api/v1/sessions",
      { sessionId: "s1" },
      { timeout: 5000, headers: { Authorization: "Bearer tok" } }
    );

    await callMobileApi(API_ENDPOINTS.todos.update("t1"), { text: "Edited" });
    expect(mocks.apiClient.put).toHaveBeenCalledWith("/api/v1/todos/t1", { text: "Edited" });

    await callMobileApi(
      API_ENDPOINTS.todos.update("t1"),
      { text: "Edited" },
      { timeout: 3000 }
    );
    expect(mocks.apiClient.put).toHaveBeenLastCalledWith(
      "/api/v1/todos/t1",
      { text: "Edited" },
      { timeout: 3000 }
    );

    await callMobileApi(API_ENDPOINTS.completions.updateDuration("c1"), { durationMinutes: 15 });
    expect(mocks.apiClient.patch).toHaveBeenCalledWith("/api/v1/completions/c1/duration", {
      durationMinutes: 15,
    });

    await callMobileApi(
      API_ENDPOINTS.completions.updateDuration("c1"),
      undefined,
      { headers: { "X-Retry": "1" } }
    );
    expect(mocks.apiClient.patch).toHaveBeenLastCalledWith(
      "/api/v1/completions/c1/duration",
      undefined,
      { headers: { "X-Retry": "1" } }
    );
  });

  it("dispatches DELETE with omitted body, config passthrough, and DELETE body via config.data", async () => {
    await callMobileApi(API_ENDPOINTS.lists.unarchive("l1"));
    expect(mocks.apiClient.delete).toHaveBeenCalledWith("/api/v1/lists/l1/archive");

    await callMobileApi(API_ENDPOINTS.todos.cancelStart("t1"), undefined, {
      params: { baseStartedAt: "12345" },
    });
    expect(mocks.apiClient.delete).toHaveBeenLastCalledWith("/api/v1/todos/t1/start", {
      params: { baseStartedAt: "12345" },
    });

    await callMobileApi(
      API_ENDPOINTS.devices.unregister(),
      { token: "expo-push-token" },
      { timeout: 4000 }
    );
    expect(mocks.apiClient.delete).toHaveBeenLastCalledWith("/api/v1/devices", {
      timeout: 4000,
      data: { token: "expo-push-token" },
    });
  });
});

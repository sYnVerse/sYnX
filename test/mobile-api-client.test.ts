import { beforeEach, describe, expect, it, vi } from "vitest";
import { API_ENDPOINTS } from "../shared/api-endpoints";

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

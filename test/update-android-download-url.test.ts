import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  main,
  hasCloudflareCredentials,
  resolveDownloadUrl,
} from "../mobile/scripts/update-android-download-url.js";
import {
  buildApkObjectKey,
  buildPublicApkUrl,
  pruneOldApksInR2,
  uploadApkFromUrlToR2,
} from "../mobile/scripts/r2-apk-storage.js";
import { loader as downloadAndroidLoader } from "../web/app/routes/download.android";
import { RouterContextProvider } from "react-router";
import { cloudflareContext } from "../backend/services/context.server";

describe("update-android-download-url script", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("detects missing Cloudflare credentials", () => {
    expect(hasCloudflareCredentials({})).toBe(false);
    expect(
      hasCloudflareCredentials({
        CLOUDFLARE_API_TOKEN: "token",
        CLOUDFLARE_ACCOUNT_ID: "acct",
      })
    ).toBe(true);
  });

  it("skips when Cloudflare credentials are absent", async () => {
    const result = await main({
      BUILD_ID: "build-1",
      BUILD_STATUS: "success",
    });
    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("missing_cloudflare_credentials");
  });

  it("uses a concrete ANDROID_DOWNLOAD_URL without calling Expo", async () => {
    const url = await resolveDownloadUrl({
      ANDROID_DOWNLOAD_URL: "https://expo.dev/artifacts/eas/preview.apk",
    });
    expect(url).toBe("https://expo.dev/artifacts/eas/preview.apk");
  });

  it("uploads APK to R2, prunes older APKs to last 2, and writes R2 URL to Worker secret", async () => {
    const calls: { method: string; url: string; headers?: Record<string, string> }[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || "GET";
      calls.push({
        method,
        url,
        headers: init?.headers as Record<string, string> | undefined,
      });
      const parsed = new URL(url);

      if (parsed.hostname === "api.expo.dev") {
        return {
          ok: true,
          json: async () => ({
            data: {
              builds: {
                byId: {
                  appVersion: "5.1.0",
                  artifacts: { buildUrl: "https://expo.dev/artifacts/eas/from-graphql.apk" },
                },
              },
            },
          }),
          text: async () => "",
        } as Response;
      }
      if (parsed.hostname === "expo.dev") {
        return {
          ok: true,
          arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
        } as unknown as Response;
      }
      if (parsed.hostname === "api.cloudflare.com" && parsed.pathname.includes("/r2/buckets/mobile-apk/objects")) {
        if (method === "GET") {
          return {
            ok: true,
            json: async () => ({
              result: [
                { key: "synx/synx-5.1.0-build-ab.apk", last_modified: "2026-12-11T10:00:00Z" },
                { key: "synx/synx-5.0.1-old1.apk", last_modified: "2026-12-10T10:00:00Z" },
                { key: "synx/synx-5.0.0-old2.apk", last_modified: "2026-12-09T10:00:00Z" },
              ],
            }),
            text: async () => "",
          } as Response;
        }
        return { ok: true, json: async () => ({ success: true }), text: async () => "" } as Response;
      }
      if (parsed.hostname === "api.cloudflare.com" && parsed.pathname.includes("/workers/scripts/")) {
        return {
          ok: true,
          json: async () => ({ success: true }),
          text: async () => "",
        } as Response;
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const result = await main(
      {
        BUILD_ID: "build-abc-1234",
        BUILD_STATUS: "success",
        EXPO_TOKEN: "expo-token",
        CLOUDFLARE_API_TOKEN: "cf-token",
        CLOUDFLARE_ACCOUNT_ID: "acct-1",
      },
      fetchImpl as any
    );

    expect(result.skipped).toBe(false);
    if (!("downloadUrl" in result)) throw new Error("expected downloadUrl");
    expect(result.downloadUrl).toBe("https://apk.christran.io/synx/synx-5.1.0-build-ab.apk");
    const putCall = calls.find(
      (c) =>
        c.method === "PUT" &&
        c.url.includes("/r2/buckets/mobile-apk/objects/synx/synx-5.1.0-build-ab.apk")
    );
    expect(putCall).toBeDefined();
    expect(putCall?.headers?.["Content-Type"]).toBe("application/vnd.android.package-archive");
    expect(putCall?.headers?.["Content-Disposition"]).toBe(
      'attachment; filename="synx-5.1.0-build-ab.apk"'
    );
    expect(putCall?.headers?.["Cache-Control"]).toBe("public, max-age=31536000, immutable");
    expect(
      calls.some(
        (c) =>
          c.method === "DELETE" &&
          c.url.includes("/r2/buckets/mobile-apk/objects/synx/synx-5.0.0-old2.apk")
      )
    ).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.method === "DELETE" &&
          c.url.includes("/r2/buckets/mobile-apk/objects/synx/synx-5.0.1-old1.apk")
      )
    ).toBe(false);
  });

  it("throws when R2 upload fails without writing Expo URL to Worker secret", async () => {
    const secretWriteSpy = vi.fn();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsed = new URL(url);
      if (parsed.hostname === "api.expo.dev") {
        return {
          ok: true,
          json: async () => ({
            data: {
              builds: {
                byId: {
                  appVersion: "5.1.0",
                  artifacts: { buildUrl: "https://expo.dev/artifacts/eas/from-graphql.apk" },
                },
              },
            },
          }),
          text: async () => "",
        } as Response;
      }
      if (parsed.hostname === "expo.dev") {
        return {
          ok: true,
          arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        } as unknown as Response;
      }
      if (parsed.pathname.includes("/r2/buckets/")) {
        return { ok: false, status: 502, text: async () => "bad gateway" } as Response;
      }
      if (parsed.pathname.includes("/workers/scripts/")) {
        secretWriteSpy();
      }
      throw new Error(`Unexpected fetch: ${init?.method || "GET"} ${url}`);
    });

    await expect(
      main(
        {
          BUILD_ID: "build-abc",
          BUILD_STATUS: "success",
          EXPO_TOKEN: "expo-token",
          CLOUDFLARE_API_TOKEN: "cf-token",
          CLOUDFLARE_ACCOUNT_ID: "acct-1",
        },
        fetchImpl as any
      )
    ).rejects.toThrow(/Cloudflare R2 upload HTTP 502/);
    expect(secretWriteSpy).not.toHaveBeenCalled();
  });

  it("throws when Cloudflare secret write fails so the job can exit non-zero", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsed = new URL(url);
      const method = init?.method || "GET";
      if (parsed.hostname === "api.expo.dev") {
        return {
          ok: true,
          json: async () => ({
            data: {
              builds: {
                byId: {
                  appVersion: "5.1.0",
                  artifacts: { buildUrl: "https://expo.dev/artifacts/eas/from-graphql.apk" },
                },
              },
            },
          }),
          text: async () => "",
        } as Response;
      }
      if (parsed.hostname === "expo.dev") {
        return {
          ok: true,
          arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        } as unknown as Response;
      }
      if (parsed.pathname.includes("/r2/buckets/")) {
        if (method === "GET") {
          return { ok: true, json: async () => ({ result: [] }), text: async () => "" } as Response;
        }
        return { ok: true, json: async () => ({ success: true }), text: async () => "" } as Response;
      }
      if (parsed.hostname === "api.cloudflare.com") {
        return {
          ok: false,
          status: 500,
          json: async () => ({ success: false }),
          text: async () => "internal error",
        } as Response;
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      main(
        {
          BUILD_ID: "build-abc",
          BUILD_STATUS: "success",
          EXPO_TOKEN: "expo-token",
          CLOUDFLARE_API_TOKEN: "cf-token",
          CLOUDFLARE_ACCOUNT_ID: "acct-1",
        },
        fetchImpl as any
      )
    ).rejects.toThrow(/Cloudflare secrets API HTTP 500/);
  });

  it("builds deterministic R2 object keys and public URLs and prunes beyond keepCount", async () => {
    const key = buildApkObjectKey({ appVersion: "5.1.0", buildId: "12345678-90ab-cdef" });
    expect(key).toBe("synx/synx-5.1.0-12345678.apk");
    expect(buildPublicApkUrl(key)).toBe("https://apk.christran.io/synx/synx-5.1.0-12345678.apk");

    const deletedUrls: string[] = [];
    const pruneFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method || "GET") === "GET") {
        return {
          ok: true,
          json: async () => ({
            result: [
              { key: "synx/synx-5.0.0-oldest.apk", uploaded: "2026-12-08T00:00:00Z" },
              { key: "synx/synx-5.1.0-newest.apk", uploaded: "2026-12-11T00:00:00Z" },
              { key: "synx/synx-5.0.1-middle.apk", uploaded: "2026-12-10T00:00:00Z" },
            ],
          }),
        } as Response;
      }
      deletedUrls.push(url);
      return { ok: true, text: async () => "" } as Response;
    });

    const res = await pruneOldApksInR2({
      prefix: "synx/",
      keepCount: 2,
      accountId: "acct-1",
      apiToken: "cf-tok",
      fetchImpl: pruneFetch as any,
    });
    expect(res.kept).toEqual(["synx/synx-5.1.0-newest.apk", "synx/synx-5.0.1-middle.apk"]);
    expect(res.deleted).toEqual(["synx/synx-5.0.0-oldest.apk"]);
    expect(deletedUrls).toHaveLength(1);
    expect(deletedUrls[0]).toContain("synx/synx-5.0.0-oldest.apk");
  });

  it("sends sanitized Content-Disposition and immutable Cache-Control headers on uploadApkFromUrlToR2 PUT", async () => {
    const putHeaders: Record<string, string>[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://expo.dev/")) {
        return {
          ok: true,
          arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
        } as unknown as Response;
      }
      putHeaders.push((init?.headers || {}) as Record<string, string>);
      return { ok: true, text: async () => "" } as Response;
    });

    await uploadApkFromUrlToR2({
      sourceUrl: "https://expo.dev/artifacts/eas/build.apk",
      objectKey: 'synx/my "app" (5.7.0).apk',
      accountId: "acct-1",
      apiToken: "cf-token",
      fetchImpl: fetchImpl as any,
    });

    for (const objectKey of ["synx/", "synx/..", "synx/."]) {
      await uploadApkFromUrlToR2({
        sourceUrl: "https://expo.dev/artifacts/eas/build.apk",
        objectKey,
        accountId: "acct-1",
        apiToken: "cf-token",
        fetchImpl: fetchImpl as any,
      });
    }

    expect(putHeaders[0]).toMatchObject({
      Authorization: "Bearer cf-token",
      "Content-Type": "application/vnd.android.package-archive",
      "Content-Disposition": 'attachment; filename="myapp5.7.0.apk"',
      "Cache-Control": "public, max-age=31536000, immutable",
    });
    for (const headers of putHeaders.slice(1)) {
      expect(headers).toMatchObject({
        "Content-Disposition": 'attachment; filename="synx.apk"',
        "Cache-Control": "public, max-age=31536000, immutable",
      });
    }
  });

  it("redirects /download/android?direct=1 to ANDROID_DOWNLOAD_URL and returns 503 when unset or self-referencing", async () => {
    const makeCtx = (envVars: Record<string, string | undefined>) => {
      const ctx = new RouterContextProvider();
      ctx.set(cloudflareContext, {
        env: envVars as unknown as Env,
        ctx: { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext,
      });
      return ctx;
    };
    const directRequest = new Request("https://synx.christran.io/download/android?direct=1");

    const okRes = (await downloadAndroidLoader({
      request: directRequest,
      context: makeCtx({ ANDROID_DOWNLOAD_URL: "https://apk.christran.io/synx/synx-5.1.0-12345678.apk" }),
    } as any)) as Response;
    expect(okRes.status).toBe(302);
    expect(okRes.headers.get("Location")).toBe(
      "https://apk.christran.io/synx/synx-5.1.0-12345678.apk"
    );

    const unsetRes = (await downloadAndroidLoader({
      request: directRequest,
      context: makeCtx({}),
    } as any)) as Response;
    expect(unsetRes.status).toBe(503);

    const selfRefRes = (await downloadAndroidLoader({
      request: directRequest,
      context: makeCtx({ ANDROID_DOWNLOAD_URL: "https://synx.christran.io/download/android" }),
    } as any)) as Response;
    expect(selfRefRes.status).toBe(503);
  });

  it("rejects expired or non-FINISHED builds in fetchExpoBuildArtifactUrl", async () => {
    const expiredFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: {
          builds: {
            byId: {
              status: "FINISHED",
              expirationDate: "2025-01-01T00:00:00.000Z",
              artifacts: { buildUrl: "https://expo.dev/artifacts/eas/expired.apk" },
            },
          },
        },
      }),
      text: async () => "",
    }));

    await expect(
      resolveDownloadUrl({ BUILD_ID: "build-old", EXPO_TOKEN: "expo-token" }, expiredFetch as any)
    ).rejects.toThrow(/expired/);

    const unfinishedFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: {
          builds: {
            byId: {
              status: "IN_PROGRESS",
              artifacts: { buildUrl: "https://expo.dev/artifacts/eas/in-progress.apk" },
            },
          },
        },
      }),
      text: async () => "",
    }));

    await expect(
      resolveDownloadUrl({ BUILD_ID: "build-running", EXPO_TOKEN: "expo-token" }, unfinishedFetch as any)
    ).rejects.toThrow(/IN_PROGRESS/);
  });

  it("stops R2 pagination when is_truncated is false even if a trailing cursor is present", async () => {
    const listFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        result: [{ key: "synx/synx-5.1.0-build-1.apk", last_modified: "2026-12-12T00:00:00Z" }],
        result_info: { is_truncated: false, cursor: "stale-trailing-cursor" },
      }),
      text: async () => "",
    }));

    const res = await pruneOldApksInR2({
      accountId: "acct-1",
      apiToken: "cf-token",
      keepCount: 2,
      fetchImpl: listFetch as any,
    });

    expect(listFetch).toHaveBeenCalledTimes(1);
    expect(res.kept).toEqual(["synx/synx-5.1.0-build-1.apk"]);
    expect(res.deleted).toEqual([]);
  });

  it("writes MOBILE_LATEST_APP_VERSION, MOBILE_LATEST_BUILD_VERSION, and MOBILE_LATEST_RUNTIME_VERSION secrets when provided", async () => {
    const secretWrites: Array<{ name: string; text: string }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsed = new URL(url);
      if (parsed.hostname === "api.cloudflare.com" && parsed.pathname.includes("/workers/scripts/")) {
        const payload = JSON.parse(String(init?.body || "{}"));
        secretWrites.push({ name: payload.name, text: payload.text });
        return {
          ok: true,
          json: async () => ({ success: true }),
          text: async () => "",
        } as Response;
      }
      throw new Error(`Unexpected fetch: ${init?.method || "GET"} ${url}`);
    });

    const result = await main(
      {
        BUILD_ID: "build-520",
        BUILD_STATUS: "success",
        ANDROID_DOWNLOAD_URL: "https://apk.christran.io/synx/synx-5.2.0-build-52.apk",
        APP_VERSION: "5.2.0",
        APP_BUILD_VERSION: "52",
        RUNTIME_VERSION: "rt-hash-520",
        CLOUDFLARE_API_TOKEN: "cf-token",
        CLOUDFLARE_ACCOUNT_ID: "acct-1",
      },
      fetchImpl as any
    );

    expect(result.skipped).toBe(false);
    expect(secretWrites).toEqual([
      { name: "ANDROID_DOWNLOAD_URL", text: "https://apk.christran.io/synx/synx-5.2.0-build-52.apk" },
      { name: "MOBILE_LATEST_APP_VERSION", text: "5.2.0" },
      { name: "MOBILE_LATEST_BUILD_VERSION", text: "52" },
      { name: "MOBILE_LATEST_RUNTIME_VERSION", text: "rt-hash-520" },
    ]);
  });

  it("skips empty metadata secrets and only writes non-empty ones", async () => {
    const secretWrites: Array<{ name: string; text: string }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsed = new URL(url);
      if (parsed.hostname === "api.cloudflare.com" && parsed.pathname.includes("/workers/scripts/")) {
        const payload = JSON.parse(String(init?.body || "{}"));
        secretWrites.push({ name: payload.name, text: payload.text });
        return {
          ok: true,
          json: async () => ({ success: true }),
          text: async () => "",
        } as Response;
      }
      throw new Error(`Unexpected fetch: ${init?.method || "GET"} ${url}`);
    });

    await main(
      {
        BUILD_ID: "build-520",
        BUILD_STATUS: "success",
        ANDROID_DOWNLOAD_URL: "https://apk.christran.io/synx/synx-5.2.0-build-52.apk",
        APP_VERSION: "5.2.0",
        APP_BUILD_VERSION: "",
        RUNTIME_VERSION: "   ",
        CLOUDFLARE_API_TOKEN: "cf-token",
        CLOUDFLARE_ACCOUNT_ID: "acct-1",
      },
      fetchImpl as any
    );

    expect(secretWrites).toEqual([
      { name: "ANDROID_DOWNLOAD_URL", text: "https://apk.christran.io/synx/synx-5.2.0-build-52.apk" },
      { name: "MOBILE_LATEST_APP_VERSION", text: "5.2.0" },
    ]);
  });

  it("still succeeds, exports download_url, and warns if a MOBILE_LATEST_* secret write fails", async () => {
    const fs = await import("node:fs");
    const easOutputFile = "/tmp/eas-output-test.txt";
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsed = new URL(url);
      if (parsed.hostname === "api.cloudflare.com" && parsed.pathname.includes("/workers/scripts/")) {
        const payload = JSON.parse(String(init?.body || "{}"));
        if (payload.name === "MOBILE_LATEST_BUILD_VERSION") {
          return {
            ok: false,
            status: 500,
            text: async () => "transient metadata error",
          } as Response;
        }
        return {
          ok: true,
          json: async () => ({ success: true }),
          text: async () => "",
        } as Response;
      }
      throw new Error(`Unexpected fetch: ${init?.method || "GET"} ${url}`);
    });

    try {
      const result = await main(
        {
          BUILD_ID: "build-520",
          BUILD_STATUS: "success",
          ANDROID_DOWNLOAD_URL: "https://apk.christran.io/synx/synx-5.2.0-build-52.apk",
          APP_VERSION: "5.2.0",
          APP_BUILD_VERSION: "52",
          RUNTIME_VERSION: "rt-hash-520",
          EAS_OUTPUT: easOutputFile,
          CLOUDFLARE_API_TOKEN: "cf-token",
          CLOUDFLARE_ACCOUNT_ID: "acct-1",
        },
        fetchImpl as any
      );

      expect(result.skipped).toBe(false);
      if ("updatedSecrets" in result) {
        expect(result.updatedSecrets).toEqual([
          "ANDROID_DOWNLOAD_URL",
          "MOBILE_LATEST_APP_VERSION",
          "MOBILE_LATEST_RUNTIME_VERSION",
        ]);
      }
      expect(fs.readFileSync(easOutputFile, "utf8")).toContain(
        "download_url=https://apk.christran.io/synx/synx-5.2.0-build-52.apk"
      );
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("failed to update MOBILE_LATEST_BUILD_VERSION secret")
      );
    } finally {
      warnSpy.mockRestore();
      if (fs.existsSync(easOutputFile)) {
        fs.unlinkSync(easOutputFile);
      }
    }
  });
});

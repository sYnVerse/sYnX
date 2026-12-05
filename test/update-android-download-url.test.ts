import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  main,
  hasCloudflareCredentials,
  resolveDownloadUrl,
} from "../mobile/scripts/update-android-download-url.js";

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

  it("updates the Worker secret when credentials and artifact URL are available", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const hostname = new URL(url).hostname;
      if (hostname === "api.expo.dev") {
        return {
          ok: true,
          json: async () => ({
            data: {
              builds: {
                byId: {
                  artifacts: { buildUrl: "https://expo.dev/artifacts/eas/from-graphql.apk" },
                },
              },
            },
          }),
          text: async () => "",
        } as Response;
      }
      if (hostname === "api.cloudflare.com") {
        return {
          ok: true,
          json: async () => ({ success: true }),
          text: async () => "",
        } as Response;
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const result = await main(
      {
        BUILD_ID: "build-abc",
        BUILD_STATUS: "success",
        EXPO_TOKEN: "expo-token",
        CLOUDFLARE_API_TOKEN: "cf-token",
        CLOUDFLARE_ACCOUNT_ID: "acct-1",
      },
      fetchImpl as any
    );

    expect(result.skipped).toBe(false);
    expect(result.downloadUrl).toBe("https://expo.dev/artifacts/eas/from-graphql.apk");
    expect(fetchImpl).toHaveBeenCalled();
  });

  it("throws when Cloudflare secret write fails so the job can exit non-zero", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const hostname = new URL(url).hostname;
      if (hostname === "api.expo.dev") {
        return {
          ok: true,
          json: async () => ({
            data: {
              builds: {
                byId: {
                  artifacts: { buildUrl: "https://expo.dev/artifacts/eas/from-graphql.apk" },
                },
              },
            },
          }),
          text: async () => "",
        } as Response;
      }
      if (hostname === "api.cloudflare.com") {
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
});

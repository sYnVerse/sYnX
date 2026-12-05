import crypto from "node:crypto";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  body,
  main,
  parseUpdateRuntimeVersion,
  fetchBuildArtifactUrl,
  normalizePrivateKey,
  loadPrivateKey,
  createAppJwt,
  getInstallationToken,
  INVALID_PRIVATE_KEY_CODE,
} from "../mobile/scripts/post-build-comment.js";

function verifyJwtSignature(jwt: string, publicKey: string): boolean {
  const [header, payload, signature] = jwt.split(".");
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${header}.${payload}`);
  verifier.end();
  return verifier.verify(publicKey, Buffer.from(signature, "base64url"));
}

function derToPem(der: ArrayBuffer, label: "PRIVATE KEY" | "PUBLIC KEY"): string {
  const b64 = Buffer.from(der).toString("base64");
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`;
}

async function generateEphemeralRsaPemPair(): Promise<{ privateKey: string; publicKey: string }> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"]
  );
  const [pkcs8, spki] = await Promise.all([
    crypto.subtle.exportKey("pkcs8", pair.privateKey),
    crypto.subtle.exportKey("spki", pair.publicKey),
  ]);
  return {
    privateKey: derToPem(pkcs8, "PRIVATE KEY"),
    publicKey: derToPem(spki, "PUBLIC KEY"),
  };
}

describe("post-build-comment script", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("parseUpdateRuntimeVersion", () => {
    it("parses runtimeVersion from updates_json array string", () => {
      const jsonStr = JSON.stringify([
        { id: "up-1", runtimeVersion: "runtime-hash-123", group: "grp-1" },
      ]);
      expect(parseUpdateRuntimeVersion(jsonStr)).toBe("runtime-hash-123");
    });

    it("parses runtimeVersion from updates_json object", () => {
      expect(parseUpdateRuntimeVersion({ runtimeVersion: "obj-runtime-456" })).toBe("obj-runtime-456");
    });

    it("returns null for empty, invalid, or missing updates_json", () => {
      expect(parseUpdateRuntimeVersion(null)).toBeNull();
      expect(parseUpdateRuntimeVersion("")).toBeNull();
      expect(parseUpdateRuntimeVersion("invalid-json")).toBeNull();
      expect(parseUpdateRuntimeVersion("[]")).toBeNull();
    });
  });

  describe("body() - Over-The-Air (OTA) updates", () => {
    it("formats successful OTA update comment with channel, update ID, runtime version, and Settings note", () => {
      const output = body({
        UPDATE_ID: "grp-456-abc",
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: "96f181b3dda58a5e307683b2593458d40c72a86c" }]),
        UPDATE_CHANNEL: "preview",
        RUNTIME_VERSION: "96f181b3dda58a5e307683b2593458d40c72a86c",
        COMMIT_SHA: "abcdef1234567890",
        MATCHED_BUILD_ID: "build-111-222",
      });

      expect(output).toContain("### 🚀 Over-The-Air (OTA) preview update published");
      expect(output).toContain("- **Channel**: `preview`");
      expect(output).toContain("- **Runtime Version**: `96f181b3dda58a5e307683b2593458d40c72a86c`");
      expect(output).toContain("- **Update Group ID**: `grp-456-abc`");
      expect(output).toContain("- **Base Preview Build**: [build-11](https://expo.dev/accounts/chris-tran/projects/synx/builds/build-111-222)");
      expect(output).toContain(
        "Devices running the preview build will automatically receive this update on next app launch, or you can check immediately via **Settings > About & Release Notes > Check for updates**."
      );
      expect(output).toContain("Commit `abcdef1`");
    });

    it("uses published runtime from UPDATES_JSON even if RUNTIME_VERSION is absent", () => {
      const output = body({
        UPDATE_ID: "grp-789-xyz",
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: "published-runtime-hash" }]),
        FINGERPRINT_HASH: "published-runtime-hash",
        COMMIT_SHA: "1234567890abcdef",
      });

      expect(output).toContain("- **Channel**: `preview`");
      expect(output).toContain("- **Runtime Version**: `published-runtime-hash`");
      expect(output).toContain("- **Update Group ID**: `grp-789-xyz`");
      expect(output).toContain("Commit `1234567`");
    });

    it("flags runtime version mismatch if published runtime differs from native preview APK fingerprint", () => {
      const output = body({
        UPDATE_ID: "grp-mismatch",
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: "runtime-without-google-services" }]),
        FINGERPRINT_HASH: "runtime-with-google-services",
        COMMIT_SHA: "abcdef123456",
      });

      expect(output).toContain("### ⚠️ Over-The-Air (OTA) runtime version mismatch");
      expect(output).toContain("- **Published Runtime**: `runtime-without-google-services`");
      expect(output).toContain("- **Expected Runtime (Preview APK)**: `runtime-with-google-services`");
      expect(output).toContain("The published update targets a runtime version that does not match the native preview APK");
    });

    it("formats OTA update failure comment with workflow link", () => {
      const output = body({
        UPDATE_STATUS: "failure",
        WORKFLOW_URL: "https://expo.dev/accounts/chris-tran/projects/synx/workflows/wf-999",
        FINGERPRINT_HASH: "fp-fail-hash",
        COMMIT_SHA: "deadbeef123456",
      });

      expect(output).toContain("### ❌ Over-The-Air (OTA) preview update failed");
      expect(output).toContain("[Workflow run](https://expo.dev/accounts/chris-tran/projects/synx/workflows/wf-999)");
      expect(output).toContain("- **Runtime Version**: `fp-fail-hash`");
      expect(output).toContain("Commit `deadbee`");
    });
  });

  describe("body() - Native Android preview APK builds", () => {
    it("formats successful APK build comment with direct link and embedded QR code", () => {
      const output = body({
        BUILD_ID: "bld-555-666",
        BUILD_STATUS: "success",
        APP_VERSION: "3.7.0",
        APP_BUILD_VERSION: "45",
        RUNTIME_VERSION: "native-runtime-abc",
        COMMIT_SHA: "fedcba0987654321",
      });

      expect(output).toContain("### 📱 Android preview build ready v3.7.0 (45)");
      expect(output).toContain(
        "**[Open build page to install or download the APK](${buildUrl})**".replace("${buildUrl}", "https://expo.dev/accounts/chris-tran/projects/synx/builds/bld-555-666")
      );
      expect(output).toContain("https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=");
      expect(output).toContain("![Scan to install APK](");
      expect(output).toContain("Scan the QR code above or open the link on your Android device to install the APK.");
      expect(output).toContain("- Native Runtime Fingerprint: `native-runtime-abc`");
      expect(output).toContain("Commit `fedcba0`");
    });

    it("formats failed APK build comment with build logs and workflow run URL", () => {
      const output = body({
        BUILD_ID: "bld-fail-123",
        BUILD_STATUS: "errored",
        WORKFLOW_URL: "https://expo.dev/workflows/wf-fail",
        RUNTIME_VERSION: "fp-fail",
        COMMIT_SHA: "aaaa111122223333",
      });

      expect(output).toContain("### ❌ Android preview build errored");
      expect(output).toContain("[Build logs](https://expo.dev/accounts/chris-tran/projects/synx/builds/bld-fail-123)");
      expect(output).toContain("[Workflow run](https://expo.dev/workflows/wf-fail)");
      expect(output).toContain("- Native Runtime Fingerprint: `fp-fail`");
      expect(output).toContain("Commit `aaaa111`");
    });

    it("uses direct APK artifact URL for link and QR code while keeping the Expo build page link when BUILD_ARTIFACT_URL is set", () => {
      const apkUrl = "https://expo.dev/artifacts/eas/SZmfWwdkEbW3qbWvEKQg5tD-bzcRjvpwbkCf9A1qgqM.apk";
      const output = body({
        BUILD_ID: "bld-555-666",
        BUILD_STATUS: "success",
        BUILD_ARTIFACT_URL: `  ${apkUrl}  `,
        APP_VERSION: "3.9.0",
        APP_BUILD_VERSION: "31",
        RUNTIME_VERSION: "native-runtime-abc",
        COMMIT_SHA: "fedcba0987654321",
      });

      expect(output).toContain(`**[Download APK](${apkUrl})**`);
      expect(output).toContain(encodeURIComponent(apkUrl));
      expect(output).toContain(
        "- **Expo Build**: [bld-555-](https://expo.dev/accounts/chris-tran/projects/synx/builds/bld-555-666)"
      );
    });

    it("falls back to Expo build page when BUILD_ARTIFACT_URL is whitespace or invalid", () => {
      const output = body({
        BUILD_ID: "bld-555-666",
        BUILD_STATUS: "success",
        BUILD_ARTIFACT_URL: "   ",
        APP_VERSION: "3.9.0",
        APP_BUILD_VERSION: "31",
      });

      expect(output).toContain(
        "**[Open build page to install or download the APK](https://expo.dev/accounts/chris-tran/projects/synx/builds/bld-555-666)**"
      );
      expect(output).not.toContain("**[Download APK]");
    });

    it("includes both build page and direct APK download link for Base Preview Build in OTA comments when MATCHED_BUILD_ARTIFACT_URL is set", () => {
      const apkUrl = "https://expo.dev/artifacts/eas/SZmfWwdkEbW3qbWvEKQg5tD-bzcRjvpwbkCf9A1qgqM.apk";
      const output = body({
        UPDATE_ID: "grp-456-abc",
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: "rt-123" }]),
        RUNTIME_VERSION: "rt-123",
        MATCHED_BUILD_ID: "build-111-222",
        MATCHED_BUILD_ARTIFACT_URL: apkUrl,
      });

      expect(output).toContain(
        `- **Base Preview Build**: [build-11](https://expo.dev/accounts/chris-tran/projects/synx/builds/build-111-222) ([Download APK](${apkUrl}))`
      );
    });

    it("renders Base Preview Build safely when MATCHED_BUILD_ARTIFACT_URL is set without MATCHED_BUILD_ID", () => {
      const apkUrl = "https://expo.dev/artifacts/eas/SZmfWwdkEbW3qbWvEKQg5tD-bzcRjvpwbkCf9A1qgqM.apk";
      const output = body({
        UPDATE_ID: "grp-456-abc",
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: "rt-123" }]),
        RUNTIME_VERSION: "rt-123",
        MATCHED_BUILD_ID: "",
        MATCHED_BUILD_ARTIFACT_URL: apkUrl,
      });

      expect(output).toContain(`- **Base Preview Build**: [Download APK](${apkUrl})`);
      expect(output).not.toContain("[](https://");
    });
  });

  describe("fetchBuildArtifactUrl", () => {
    it("extracts artifacts.buildUrl from Expo GraphQL API", async () => {
      const apkUrl = "https://expo.dev/artifacts/eas/SZmfWwdkEbW3qbWvEKQg5tD-bzcRjvpwbkCf9A1qgqM.apk";
      const fetchMock = vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: {
              builds: {
                byId: {
                  id: "bld-1",
                  status: "FINISHED",
                  expirationDate: new Date(Date.now() + 86_400_000).toISOString(),
                  artifacts: { buildUrl: apkUrl },
                },
              },
            },
          }),
          { status: 200 }
        )
      ) as unknown as typeof fetch;

      await expect(
        fetchBuildArtifactUrl("bld-1", { EXPO_TOKEN: "expo-tok" }, fetchMock)
      ).resolves.toBe(apkUrl);
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.expo.dev/graphql",
        expect.objectContaining({ method: "POST" })
      );
    });

    it("falls back to artifacts.applicationArchiveUrl when buildUrl is absent", async () => {
      const apkUrl = "https://expo.dev/artifacts/eas/fallback-archive.apk";
      const fetchMock = vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: {
              builds: {
                byId: {
                  id: "bld-2",
                  status: "FINISHED",
                  artifacts: { applicationArchiveUrl: apkUrl },
                },
              },
            },
          }),
          { status: 200 }
        )
      ) as unknown as typeof fetch;

      await expect(
        fetchBuildArtifactUrl("bld-2", { EXPO_ACCESS_TOKEN: "expo-tok" }, fetchMock)
      ).resolves.toBe(apkUrl);
    });

    it("returns null gracefully when build artifact is expired or not FINISHED", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const expiredFetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: {
              builds: {
                byId: {
                  id: "bld-old",
                  status: "FINISHED",
                  expirationDate: "2025-01-01T00:00:00.000Z",
                  artifacts: { buildUrl: "https://expo.dev/artifacts/eas/expired.apk" },
                },
              },
            },
          }),
          { status: 200 }
        )
      ) as unknown as typeof fetch;

      await expect(
        fetchBuildArtifactUrl("bld-old", { EXPO_TOKEN: "expo-tok" }, expiredFetch)
      ).resolves.toBeNull();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("expired"));

      const unfinishedFetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: {
              builds: {
                byId: {
                  id: "bld-err",
                  status: "ERRORED",
                  artifacts: { buildUrl: "https://expo.dev/artifacts/eas/errored.apk" },
                },
              },
            },
          }),
          { status: 200 }
        )
      ) as unknown as typeof fetch;

      await expect(
        fetchBuildArtifactUrl("bld-err", { EXPO_TOKEN: "expo-tok" }, unfinishedFetch)
      ).resolves.toBeNull();
    });

    it("returns null gracefully when EXPO_TOKEN is missing, buildId is empty, or GraphQL fails", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const fetchMock = vi.fn(async () => new Response("Internal Error", { status: 500 })) as unknown as typeof fetch;

      await expect(fetchBuildArtifactUrl("", { EXPO_TOKEN: "expo-tok" }, fetchMock)).resolves.toBeNull();
      await expect(fetchBuildArtifactUrl("bld-1", {}, fetchMock)).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();

      await expect(
        fetchBuildArtifactUrl("bld-1", { EXPO_TOKEN: "expo-tok" }, fetchMock)
      ).resolves.toBeNull();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Could not resolve artifact URL"));
    });
  });

  describe("main() error and skip handling", () => {
    it("skips gracefully when SYNX_GITHUB_COMMENT_TOKEN is missing", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      await main({});
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("SYNX_GITHUB_COMMENT_TOKEN not set"));
    });

    it("skips gracefully when COMMIT_SHA is missing", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      await main({ SYNX_GITHUB_COMMENT_TOKEN: "dummy-token" });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("No commit SHA"));
    });

    it("throws error when OTA update runtime mismatch occurs", async () => {
      // Mock global fetch to return dummy pulls and comments response
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        json: async () => [{ merged_at: "2026-11-08T00:00:00Z", number: 42, html_url: "https://github.com/pull/42" }],
      } as any);

      await expect(
        main({
          SYNX_GITHUB_COMMENT_TOKEN: "dummy-token",
          COMMIT_SHA: "abc1234567890",
          UPDATE_ID: "grp-mismatch",
          UPDATES_JSON: JSON.stringify([{ runtimeVersion: "bad-hash" }]),
          FINGERPRINT_HASH: "good-hash",
        })
      ).rejects.toThrow(/OTA update runtime mismatch/);

      fetchSpy.mockRestore();
    });
  });

  describe("GitHub App JWT & installation token authentication (#189)", () => {
    it("normalizes escaped \\n sequences in PEM private keys", () => {
      const normalized = normalizePrivateKey("line1\\nline2\\nline3  ");
      expect(normalized).toBe("line1\nline2\nline3");
    });

    it("signs a valid RS256 JWT with issuer, iat, and exp claims", async () => {
      const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
      const escapedPem = privateKey.replace(/\n/g, "\\n");
      const nowSec = 1_700_000_000;

      const jwt = createAppJwt("123456", escapedPem, nowSec);
      const parts = jwt.split(".");
      expect(parts).toHaveLength(3);

      const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      expect(header).toEqual({ alg: "RS256", typ: "JWT" });
      expect(payload).toEqual({
        iss: "123456",
        iat: nowSec - 60,
        exp: nowSec + 9 * 60,
      });

      const verifier = crypto.createVerify("RSA-SHA256");
      verifier.update(`${parts[0]}.${parts[1]}`);
      verifier.end();
      expect(verifier.verify(publicKey, Buffer.from(parts[2], "base64url"))).toBe(true);
    });

    describe("mangled private key values from secret stores (ERR_OSSL_UNSUPPORTED)", () => {
      it("rebuilds a PEM whose newlines were collapsed into spaces", async () => {
        const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
        const oneLine = privateKey.replace(/\n/g, " ");

        const normalized = normalizePrivateKey(oneLine);
        expect(normalized.startsWith("-----BEGIN PRIVATE KEY-----\n")).toBe(true);
        expect(normalized.endsWith("\n-----END PRIVATE KEY-----")).toBe(true);
        expect(verifyJwtSignature(createAppJwt("123456", oneLine, 1_700_000_000), publicKey)).toBe(true);
      });

      it("accepts a PEM with surrounding quotes, CRLF line endings, or escaped \\r\\n", async () => {
        const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
        const variants = [
          `"${privateKey}"`,
          `'${privateKey}'`,
          privateKey.replace(/\n/g, "\r\n"),
          privateKey.replace(/\n/g, "\\r\\n"),
        ];
        for (const variant of variants) {
          expect(normalizePrivateKey(variant)).toBe(normalizePrivateKey(privateKey));
          expect(verifyJwtSignature(createAppJwt("123456", variant, 1_700_000_000), publicKey)).toBe(true);
        }
      });

      it("decodes a base64-encoded PEM stored as a single line", async () => {
        const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
        const encoded = Buffer.from(privateKey, "utf8").toString("base64");

        expect(normalizePrivateKey(encoded)).toBe(normalizePrivateKey(privateKey));
        expect(verifyJwtSignature(createAppJwt("123456", encoded, 1_700_000_000), publicKey)).toBe(true);
      });

      it("rebuilds a one-line PKCS#1 'RSA PRIVATE KEY' (GitHub's download format) without changing its label", async () => {
        const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
        const pkcs1 = crypto
          .createPrivateKey(privateKey)
          .export({ type: "pkcs1", format: "pem" })
          .toString()
          .trim();
        const oneLine = pkcs1.replace(/\n/g, " ");

        const normalized = normalizePrivateKey(oneLine);
        expect(normalized.startsWith("-----BEGIN RSA PRIVATE KEY-----\n")).toBe(true);
        expect(normalized).toBe(pkcs1);
        expect(verifyJwtSignature(createAppJwt("123456", oneLine, 1_700_000_000), publicKey)).toBe(true);
      });

      it("throws a clear error that never echoes the secret when the key can't be parsed", () => {
        const garbage = "-----BEGIN PRIVATE KEY----- not-a-real-key-body -----END PRIVATE KEY-----";
        let caught: any;
        try {
          createAppJwt("123456", garbage, 1_700_000_000);
        } catch (err) {
          caught = err;
        }
        expect(caught?.code).toBe(INVALID_PRIVATE_KEY_CODE);
        expect(caught?.message).toContain(
          "GitHub App private key (SYNX_GITHUB_APP_PRIVATE_KEY) could not be parsed"
        );
        expect(caught?.message).not.toContain("not-a-real-key-body");

        expect(() => createAppJwt("123456", "just-some-token-value", 1_700_000_000)).toThrow(
          /No '-----BEGIN \.\.\. PRIVATE KEY-----' marker was found/
        );
      });
    });

    describe("EAS file-type environment variables", () => {
      it("reads the key from the file path EAS injects for file variables", async () => {
        const { privateKey } = await generateEphemeralRsaPemPair();
        const fakeFs = {
          existsSync: vi.fn((p: string) => p === "/home/expo/env/SYNX_GITHUB_APP_PRIVATE_KEY.pem"),
          readFileSync: vi.fn(() => privateKey),
        };

        expect(loadPrivateKey("/home/expo/env/SYNX_GITHUB_APP_PRIVATE_KEY.pem", fakeFs as any)).toBe(privateKey);
        expect(fakeFs.readFileSync).toHaveBeenCalledWith("/home/expo/env/SYNX_GITHUB_APP_PRIVATE_KEY.pem", "utf8");
      });

      it("returns PEM text and non-existent paths unchanged without touching the filesystem for PEMs", async () => {
        const { privateKey } = await generateEphemeralRsaPemPair();
        const fakeFs = { existsSync: vi.fn(() => false), readFileSync: vi.fn() };

        expect(loadPrivateKey(privateKey, fakeFs as any)).toBe(privateKey);
        expect(fakeFs.existsSync).not.toHaveBeenCalled();
        expect(loadPrivateKey("/missing/key.pem", fakeFs as any)).toBe("/missing/key.pem");
        expect(fakeFs.readFileSync).not.toHaveBeenCalled();
      });

      it("signs with a key loaded from a file path inside getInstallationToken", async () => {
        const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
        const keyPath = "/home/expo/env/key.pem";
        const fakeFs = {
          existsSync: vi.fn((p: string) => p === keyPath),
          readFileSync: vi.fn(() => privateKey),
        };
        const fetchMock = vi.fn(async (url: string, init?: any) => {
          const jwt = String(init?.headers?.Authorization || "").replace("Bearer ", "");
          expect(verifyJwtSignature(jwt, publicKey)).toBe(true);
          return { ok: true, json: async () => ({ token: "ghs_from_file_key" }) } as any;
        });

        const auth = await getInstallationToken(
          {
            SYNX_GITHUB_APP_ID: "123456",
            SYNX_GITHUB_APP_PRIVATE_KEY: keyPath,
            SYNX_GITHUB_APP_INSTALLATION_ID: "999",
          },
          fetchMock as any,
          fakeFs as any
        );
        expect(auth).toEqual({ token: "ghs_from_file_key", source: "github-app" });
        expect(fetchMock).toHaveBeenCalledWith(
          "https://api.github.com/app/installations/999/access_tokens",
          expect.objectContaining({ method: "POST" })
        );
      });
    });

    it("falls back to SYNX_GITHUB_COMMENT_TOKEN when the App private key is malformed", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const fetchMock = vi.fn();

      const auth = await getInstallationToken(
        {
          SYNX_GITHUB_APP_ID: "123456",
          SYNX_GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY----- broken -----END RSA PRIVATE KEY-----",
          SYNX_GITHUB_COMMENT_TOKEN: "pat-fallback-token",
        },
        fetchMock as any
      );

      expect(auth).toEqual({ token: "pat-fallback-token", source: "pat" });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Falling back to SYNX_GITHUB_COMMENT_TOKEN"));
    });

    it("still fails loudly on a malformed App private key when no PAT fallback is configured", async () => {
      await expect(
        getInstallationToken(
          {
            SYNX_GITHUB_APP_ID: "123456",
            SYNX_GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY----- broken -----END RSA PRIVATE KEY-----",
          },
          vi.fn() as any
        )
      ).rejects.toMatchObject({ code: INVALID_PRIVATE_KEY_CODE });
    });

    it("resolves installation dynamically and exchanges JWT for an installation token", async () => {
      const { privateKey } = await generateEphemeralRsaPemPair();
      const calls: { url: string; method?: string; auth?: string }[] = [];

      const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = init?.headers as Record<string, string> | undefined;
        calls.push({ url, method: init?.method, auth: headers?.Authorization });

        if (url === "https://api.github.com/repos/sYnVerse/sYnX/installation") {
          return new Response(JSON.stringify({ id: 987654 }), { status: 200 });
        }
        if (url === "https://api.github.com/app/installations/987654/access_tokens") {
          return new Response(JSON.stringify({ token: "ghs_app_install_tok" }), { status: 201 });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      }) as unknown as typeof fetch;

      const result = await getInstallationToken(
        {
          SYNX_GITHUB_APP_ID: "555111",
          SYNX_GITHUB_APP_PRIVATE_KEY: privateKey,
        },
        mockFetch
      );

      expect(result).toEqual({ token: "ghs_app_install_tok", source: "github-app" });
      expect(calls).toHaveLength(2);
      expect(calls[0].method).toBe("GET");
      expect(calls[0].auth).toMatch(/^Bearer eyJ/);
      expect(calls[1].method).toBe("POST");
      expect(calls[1].auth).toBe(calls[0].auth);
    });

    it("uses static SYNX_GITHUB_APP_INSTALLATION_ID without calling /installation", async () => {
      const { privateKey } = await generateEphemeralRsaPemPair();
      const urls: string[] = [];

      const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        urls.push(url);
        return new Response(JSON.stringify({ token: "ghs_static_tok" }), { status: 201 });
      }) as unknown as typeof fetch;

      const result = await getInstallationToken(
        {
          GITHUB_APP_ID: "555111",
          GITHUB_APP_PRIVATE_KEY: privateKey,
          SYNX_GITHUB_APP_INSTALLATION_ID: "424242",
        },
        mockFetch
      );

      expect(result).toEqual({ token: "ghs_static_tok", source: "github-app" });
      expect(urls).toEqual(["https://api.github.com/app/installations/424242/access_tokens"]);
    });

    it("falls back to SYNX_GITHUB_COMMENT_TOKEN when App ID or key is absent", async () => {
      const mockFetch = vi.fn() as unknown as typeof fetch;
      const result = await getInstallationToken(
        {
          SYNX_GITHUB_APP_ID: "555111",
          SYNX_GITHUB_COMMENT_TOKEN: "github_pat_fallback",
        },
        mockFetch
      );

      expect(result).toEqual({ token: "github_pat_fallback", source: "pat" });
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("uses the exchanged installation token when posting PR comments in main()", async () => {
      const { privateKey } = await generateEphemeralRsaPemPair();
      const requestLog: { url: string; auth?: string }[] = [];

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = String(input);
        const headers = init?.headers as Record<string, string> | undefined;
        requestLog.push({ url, auth: headers?.Authorization });

        if (url === "https://api.github.com/app/installations/777/access_tokens") {
          return new Response(JSON.stringify({ token: "ghs_exchanged_token" }), { status: 201 });
        }
        if (url === "https://api.github.com/repos/sYnVerse/sYnX/commits/deadbeef1234/pulls") {
          return new Response(JSON.stringify([{ number: 99, merged_at: "2026-11-20T00:00:00Z" }]), {
            status: 200,
          });
        }
        if (url === "https://api.github.com/repos/sYnVerse/sYnX/issues/99/comments") {
          return new Response(
            JSON.stringify({ html_url: "https://github.com/sYnVerse/sYnX/pull/99#issuecomment-1" }),
            { status: 201 }
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      await main({
        SYNX_GITHUB_APP_ID: "12345",
        SYNX_GITHUB_APP_PRIVATE_KEY: privateKey,
        SYNX_GITHUB_APP_INSTALLATION_ID: "777",
        SYNX_GITHUB_COMMENT_TOKEN: "pat-should-not-be-used",
        COMMIT_SHA: "deadbeef1234",
        UPDATE_ID: "grp-1",
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: "fp-1" }]),
        FINGERPRINT_HASH: "fp-1",
      });

      expect(requestLog.map((r) => r.url)).toEqual([
        "https://api.github.com/app/installations/777/access_tokens",
        "https://api.github.com/repos/sYnVerse/sYnX/commits/deadbeef1234/pulls",
        "https://api.github.com/repos/sYnVerse/sYnX/issues/99/comments",
      ]);
      expect(requestLog[0].auth).toMatch(/^Bearer eyJ/);
      expect(requestLog[1].auth).toBe("Bearer ghs_exchanged_token");
      expect(requestLog[2].auth).toBe("Bearer ghs_exchanged_token");
      fetchSpy.mockRestore();
    });

    it("throws when GitHub App installation token exchange returns an HTTP error", async () => {
      const { privateKey } = await generateEphemeralRsaPemPair();
      const mockFetch = vi.fn(async () => new Response("Unauthorized", { status: 401 })) as unknown as typeof fetch;

      await expect(
        getInstallationToken(
          {
            SYNX_GITHUB_APP_ID: "12345",
            SYNX_GITHUB_APP_PRIVATE_KEY: privateKey,
            SYNX_GITHUB_APP_INSTALLATION_ID: "777",
          },
          mockFetch
        )
      ).rejects.toThrow(/401 Unauthorized/);
    });

    it("resolves direct APK artifact URL via Expo GraphQL when main() comments on an APK build", async () => {
      const apkUrl = "https://expo.dev/artifacts/eas/direct-preview-build.apk";
      let postedComment = "";

      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "https://api.expo.dev/graphql") {
          return new Response(
            JSON.stringify({
              data: {
                builds: {
                  byId: {
                    id: "bld-900",
                    status: "FINISHED",
                    artifacts: { buildUrl: apkUrl },
                  },
                },
              },
            }),
            { status: 200 }
          );
        }
        if (url === "https://api.github.com/repos/sYnVerse/sYnX/commits/deadbeef1234/pulls") {
          return new Response(JSON.stringify([{ number: 312, merged_at: null }]), { status: 200 });
        }
        if (url === "https://api.github.com/repos/sYnVerse/sYnX/issues/312/comments") {
          postedComment = JSON.parse(String(init?.body)).body;
          return new Response(
            JSON.stringify({ html_url: "https://github.com/sYnVerse/sYnX/pull/312#issuecomment-1" }),
            { status: 201 }
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as unknown as typeof fetch;

      await main(
        {
          SYNX_GITHUB_COMMENT_TOKEN: "ghp_test",
          EXPO_TOKEN: "expo_tok",
          COMMIT_SHA: "deadbeef1234",
          BUILD_ID: "bld-900",
          BUILD_STATUS: "success",
          APP_VERSION: "4.1.0",
          APP_BUILD_VERSION: "32",
        },
        { fetchImpl: fetchMock }
      );

      expect(postedComment).toContain(`**[Download APK](${apkUrl})**`);
      expect(postedComment).toContain(encodeURIComponent(apkUrl));
      expect(postedComment).toContain(
        "- **Expo Build**: [bld-900](https://expo.dev/accounts/chris-tran/projects/synx/builds/bld-900)"
      );
    });

    it("resolves MATCHED_BUILD_ID artifact URL via Expo GraphQL when main() comments on an OTA update", async () => {
      const apkUrl = "https://expo.dev/artifacts/eas/matched-preview-build.apk";
      let postedComment = "";

      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "https://api.expo.dev/graphql") {
          return new Response(
            JSON.stringify({
              data: {
                builds: {
                  byId: {
                    id: "bld-matched-1",
                    status: "FINISHED",
                    artifacts: { buildUrl: apkUrl },
                  },
                },
              },
            }),
            { status: 200 }
          );
        }
        if (url === "https://api.github.com/repos/sYnVerse/sYnX/commits/deadbeef1234/pulls") {
          return new Response(JSON.stringify([{ number: 312, merged_at: null }]), { status: 200 });
        }
        if (url === "https://api.github.com/repos/sYnVerse/sYnX/issues/312/comments") {
          postedComment = JSON.parse(String(init?.body)).body;
          return new Response(
            JSON.stringify({ html_url: "https://github.com/sYnVerse/sYnX/pull/312#issuecomment-2" }),
            { status: 201 }
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as unknown as typeof fetch;

      await main(
        {
          SYNX_GITHUB_COMMENT_TOKEN: "ghp_test",
          EXPO_TOKEN: "expo_tok",
          COMMIT_SHA: "deadbeef1234",
          UPDATE_ID: "grp-ota-1",
          UPDATES_JSON: JSON.stringify([{ runtimeVersion: "fp-ota-1" }]),
          FINGERPRINT_HASH: "fp-ota-1",
          MATCHED_BUILD_ID: "bld-matched-1",
        },
        { fetchImpl: fetchMock }
      );

      expect(postedComment).toContain(
        `- **Base Preview Build**: [bld-matc](https://expo.dev/accounts/chris-tran/projects/synx/builds/bld-matched-1) ([Download APK](${apkUrl}))`
      );
    });
  });
});

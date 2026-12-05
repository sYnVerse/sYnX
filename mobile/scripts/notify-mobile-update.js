/**
 * EAS Workflow step: notifies registered mobile devices (via the Worker
 * `/api/v1/mobile/update-notify` endpoint) when an Android preview OTA update
 * is published or a fresh preview APK is compiled.
 *
 * Required env (soft-skips when unset):
 *   - MOBILE_UPDATE_NOTIFY_SECRET (shared Bearer secret matching Worker env)
 *
 * Optional:
 *   - MOBILE_UPDATE_NOTIFY_URL (default: https://synx.christran.io/api/v1/mobile/update-notify)
 *   - EXPO_TOKEN (for resolving direct APK URL on native_build runs)
 */
const { fetchExpoBuildArtifactUrl } = require("./update-android-download-url");

const DEFAULT_NOTIFY_URL = "https://synx.christran.io/api/v1/mobile/update-notify";
const DEFAULT_ANDROID_DOWNLOAD_URL = "https://synx.christran.io/download/android";

function parseUpdateRuntimeVersion(updatesJson) {
  if (!updatesJson) return null;
  try {
    const parsed = typeof updatesJson === "string" ? JSON.parse(updatesJson) : updatesJson;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed[0].runtimeVersion || null;
    }
    if (parsed && typeof parsed === "object" && parsed.runtimeVersion) {
      return parsed.runtimeVersion;
    }
  } catch {
    return null;
  }
  return null;
}

function parsePositiveInt(value) {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isInteger(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }
  return null;
}

async function buildNotifyRequestPayload(env = process.env, fetchImpl = globalThis.fetch) {
  const channel = (env.UPDATE_CHANNEL || "preview").trim().toLowerCase() || "preview";
  const updateId = (env.UPDATE_ID || "").trim();
  const buildId = (env.BUILD_ID || "").trim();
  const buildStatus = (env.BUILD_STATUS || "").trim();

  if (updateId) {
    const runtimeVersion =
      parseUpdateRuntimeVersion(env.UPDATES_JSON) ||
      (env.MATCHED_RUNTIME_VERSION || env.FINGERPRINT_HASH || env.RUNTIME_VERSION || "").trim() ||
      null;
    if (!runtimeVersion) {
      return null;
    }
    return {
      kind: "ota",
      platform: "android",
      channel,
      runtimeVersion,
      updateId,
    };
  }

  if (buildStatus === "success" && buildId) {
    const runtimeVersion =
      (env.RUNTIME_VERSION || env.FINGERPRINT_HASH || "").trim() || null;
    const appVersion = (env.APP_VERSION || "").trim() || null;
    const buildVersion = parsePositiveInt(env.APP_BUILD_VERSION);
    if (buildVersion == null && !runtimeVersion) {
      return null;
    }

    let downloadUrl = DEFAULT_ANDROID_DOWNLOAD_URL;
    if ((env.EXPO_TOKEN || env.EXPO_ACCESS_TOKEN || "").trim()) {
      try {
        downloadUrl = await fetchExpoBuildArtifactUrl(buildId, env, fetchImpl);
      } catch (err) {
        console.warn(
          `Could not resolve direct APK URL, falling back to ${DEFAULT_ANDROID_DOWNLOAD_URL}: ${err instanceof Error ? err.message : "unknown error"}`
        );
      }
    }

    return {
      kind: "native_build",
      platform: "android",
      channel,
      ...(runtimeVersion ? { runtimeVersion } : {}),
      ...(appVersion ? { appVersion } : {}),
      ...(buildVersion != null ? { buildVersion } : {}),
      downloadUrl,
    };
  }

  return null;
}

async function main(env = process.env, fetchImpl = globalThis.fetch) {
  const secret = (env.MOBILE_UPDATE_NOTIFY_SECRET || "").trim();
  if (!secret) {
    console.warn("MOBILE_UPDATE_NOTIFY_SECRET not set; skipping device push notification.");
    return { skipped: true, reason: "missing_secret" };
  }

  const payload = await buildNotifyRequestPayload(env, fetchImpl);
  if (!payload) {
    console.warn("No eligible OTA update or native build outputs; skipping device push notification.");
    return { skipped: true, reason: "no_eligible_update" };
  }

  const notifyUrl = (env.MOBILE_UPDATE_NOTIFY_URL || DEFAULT_NOTIFY_URL).trim();
  const res = await fetchImpl(notifyUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${secret}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`Mobile update notify HTTP ${res.status}: ${await res.text()}`);
  }

  const result = await res.json();
  const kindLabel = payload.kind === "ota" ? "ota" : "native_build";
  console.log(`Notified ${result.sent ?? 0}/${result.targeted ?? 0} device(s) for ${kindLabel}.`);
  return { skipped: false, payload, result };
}

if (require.main === module) {
  main().catch((err) => {
    // Soft-fail warning so push delivery issues don't mask successful builds/comments.
    console.warn("Failed to notify mobile devices:", err);
  });
}

module.exports = {
  main,
  buildNotifyRequestPayload,
  parseUpdateRuntimeVersion,
  parsePositiveInt,
};

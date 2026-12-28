/**
 * EAS Workflow step: notifies registered mobile devices (via the Worker
 * `/api/v1/mobile/update-notify` endpoint) when an Android preview OTA update
 * is published or a fresh preview APK is compiled. A run that does both sends one
 * notification for each, and the APK notification skips devices that get the OTA one.
 *
 * Required env (soft-skips when unset):
 *   - MOBILE_UPDATE_NOTIFY_SECRET (shared Bearer secret matching Worker env)
 *
 * Optional:
 *   - MOBILE_UPDATE_NOTIFY_URL (default: https://synx.christran.io/api/v1/mobile/update-notify)
 *   - UPDATE_NOTIFY_URGENT ("true" or "1" to bypass quiet hours for critical/hotfix alerts)
 *   - R2_APK_PUBLIC_BASE_URL (default: https://apk.christran.io)
 *   - R2_APK_PREFIX (default: synx/)
 *   - BUILD_ARTIFACT_URL / R2_DOWNLOAD_URL (override derived per-build R2 URL)
 */
const { buildApkObjectKey, buildPublicApkUrl } = require('./r2-apk-storage');
const { isValidHttpUrl } = require('./update-android-download-url');

const DEFAULT_NOTIFY_URL = 'https://synx.christran.io/api/v1/mobile/update-notify';
const DEFAULT_ANDROID_DOWNLOAD_URL = 'https://synx.christran.io/download/android';

function parseUpdateRuntimeVersion(updatesJson) {
  if (!updatesJson) return null;
  try {
    const parsed = typeof updatesJson === 'string' ? JSON.parse(updatesJson) : updatesJson;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed[0].runtimeVersion || null;
    }
    if (parsed && typeof parsed === 'object' && parsed.runtimeVersion) {
      return parsed.runtimeVersion;
    }
  } catch {
    return null;
  }
  return null;
}

function parsePositiveInt(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string') {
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

function parseBooleanEnv(value) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase();
  return normalized === 'true' || normalized === '1';
}

function resolveOtaNotifyPayload(env, channel, urgent) {
  const updateId = (env.UPDATE_ID || '').trim();
  if (!updateId) return null;
  const runtimeVersion =
    parseUpdateRuntimeVersion(env.UPDATES_JSON) ||
    (env.MATCHED_RUNTIME_VERSION || env.FINGERPRINT_HASH || env.RUNTIME_VERSION || '').trim() ||
    null;
  if (!runtimeVersion) return null;

  return {
    kind: 'ota',
    platform: 'android',
    channel,
    runtimeVersion,
    updateId,
    ...(urgent ? { urgent: true } : {}),
  };
}

function resolveNativeBuildNotifyPayload(env, channel, otaRuntimeVersion, urgent) {
  const buildId = (env.BUILD_ID || '').trim();
  const isSuccess = (env.BUILD_STATUS || '').trim() === 'success';
  if (!isSuccess || !buildId) return null;
  const runtimeVersion = (env.RUNTIME_VERSION || env.FINGERPRINT_HASH || '').trim() || null;
  const appVersion = (env.APP_VERSION || '').trim() || null;
  const buildVersion = parsePositiveInt(env.APP_BUILD_VERSION);
  if (buildVersion == null && !runtimeVersion) return null;

  const explicitUrl = (env.BUILD_ARTIFACT_URL || env.R2_DOWNLOAD_URL || '').trim();
  const downloadUrl = isValidHttpUrl(explicitUrl)
    ? explicitUrl
    : buildPublicApkUrl(
        buildApkObjectKey({ appVersion, buildId, prefix: env.R2_APK_PREFIX }),
        env.R2_APK_PUBLIC_BASE_URL,
      );

  return {
    kind: 'native_build',
    platform: 'android',
    channel,
    ...(runtimeVersion ? { runtimeVersion } : {}),
    ...(appVersion ? { appVersion } : {}),
    ...(buildVersion != null ? { buildVersion } : {}),
    ...(otaRuntimeVersion ? { excludeRuntimeVersions: [otaRuntimeVersion] } : {}),
    ...(urgent ? { urgent: true } : {}),
    downloadUrl,
  };
}

/**
 * Builds every notify payload this run needs, OTA first.
 *
 * A run can publish an OTA update, build a new APK, or both. Each gets its own
 * payload. When both exist, the APK payload excludes the OTA runtime so a device
 * that can simply apply the OTA update is not also sent the APK push.
 */
async function buildNotifyRequestPayloads(env = process.env) {
  const channel = (env.UPDATE_CHANNEL || 'preview').trim().toLowerCase() || 'preview';
  const urgent = parseBooleanEnv(env.UPDATE_NOTIFY_URGENT);
  const payloads = [];

  const otaPayload = resolveOtaNotifyPayload(env, channel, urgent);
  if (otaPayload) payloads.push(otaPayload);

  const nativePayload = resolveNativeBuildNotifyPayload(
    env,
    channel,
    otaPayload ? otaPayload.runtimeVersion : null,
    urgent,
  );
  if (nativePayload) payloads.push(nativePayload);

  return payloads;
}

/** First payload for this run (OTA when there is one), or null when nothing is eligible. */
async function buildNotifyRequestPayload(env = process.env, fetchImpl = globalThis.fetch) {
  const payloads = await buildNotifyRequestPayloads(env, fetchImpl);
  return payloads[0] ?? null;
}

async function postNotifyPayload(notifyUrl, secret, payload, fetchImpl) {
  return fetchImpl(notifyUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${secret}`,
    },
    body: JSON.stringify(payload),
  });
}

function logNotifyResult(kindLabel, result) {
  if (result.duplicate) {
    console.log(
      `Skipped duplicate ${kindLabel} notification (status=${result.status || 'unknown'}).`,
    );
    return;
  }
  if (result.deferred) {
    const when = result.scheduledFor
      ? new Date(result.scheduledFor).toISOString()
      : 'next delivery window';
    console.log(`Deferred ${kindLabel} notification until ${when}.`);
    return;
  }
  console.log(`Notified ${result.sent ?? 0}/${result.targeted ?? 0} device(s) for ${kindLabel}.`);
}

async function sendNotifyPayload(notifyUrl, secret, payload, fetchImpl) {
  let sentPayload = payload;
  let res = await postNotifyPayload(notifyUrl, secret, sentPayload, fetchImpl);

  // The Worker rejects download links outside its host allowlist with a 400. The
  // default /download/android redirect is always allowed, so retry once with it
  // instead of losing the whole native build notification.
  if (
    res.status === 400 &&
    payload.kind === 'native_build' &&
    payload.downloadUrl !== DEFAULT_ANDROID_DOWNLOAD_URL
  ) {
    console.warn(
      `Notify endpoint rejected the APK link; retrying with ${DEFAULT_ANDROID_DOWNLOAD_URL}.`,
    );
    sentPayload = { ...payload, downloadUrl: DEFAULT_ANDROID_DOWNLOAD_URL };
    res = await postNotifyPayload(notifyUrl, secret, sentPayload, fetchImpl);
  }

  if (!res.ok) {
    throw new Error(`Mobile update notify HTTP ${res.status}: ${await res.text()}`);
  }

  const result = await res.json();
  logNotifyResult(sentPayload.kind === 'ota' ? 'ota' : 'native_build', result);
  return { payload: sentPayload, result };
}

async function main(env = process.env, fetchImpl = globalThis.fetch) {
  const secret = (env.MOBILE_UPDATE_NOTIFY_SECRET || '').trim();
  if (!secret) {
    console.warn('MOBILE_UPDATE_NOTIFY_SECRET not set; skipping device push notification.');
    return { skipped: true, reason: 'missing_secret' };
  }

  const payloads = await buildNotifyRequestPayloads(env, fetchImpl);
  if (payloads.length === 0) {
    console.warn(
      'No eligible OTA update or native build outputs; skipping device push notification.',
    );
    return { skipped: true, reason: 'no_eligible_update' };
  }

  const notifyUrl = (env.MOBILE_UPDATE_NOTIFY_URL || DEFAULT_NOTIFY_URL).trim();
  const results = [];
  const errors = [];
  // Send every payload even if one fails, so an OTA push is not lost to an APK error or vice versa.
  for (const payload of payloads) {
    try {
      results.push(await sendNotifyPayload(notifyUrl, secret, payload, fetchImpl));
    } catch (err) {
      errors.push(err);
    }
  }
  if (errors.length > 0) {
    throw errors.length === 1
      ? errors[0]
      : new Error(errors.map((e) => (e instanceof Error ? e.message : String(e))).join('; '));
  }

  return {
    skipped: false,
    payload: results[0].payload,
    result: results[0].result,
    payloads: results.map((entry) => entry.payload),
    results: results.map((entry) => entry.result),
  };
}

if (require.main === module) {
  main().catch((err) => {
    // Soft-fail warning so push delivery issues don't mask successful builds/comments.
    console.warn('Failed to notify mobile devices:', err);
  });
}

module.exports = {
  main,
  buildNotifyRequestPayload,
  buildNotifyRequestPayloads,
  parseUpdateRuntimeVersion,
  parsePositiveInt,
};

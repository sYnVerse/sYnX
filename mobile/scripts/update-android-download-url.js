/**
 * After a successful Android preview APK build, point the Worker
 * `/download/android` redirect at that APK by updating the
 * `ANDROID_DOWNLOAD_URL` Worker secret.
 *
 * Required env (when updating Cloudflare):
 *   - BUILD_ID (EAS build id)
 *   - EXPO_TOKEN (or EXPO_ACCESS_TOKEN) to resolve the APK artifact URL
 *   - CLOUDFLARE_API_TOKEN
 *   - CLOUDFLARE_ACCOUNT_ID
 *
 * Optional:
 *   - CLOUDFLARE_WORKER_NAME (default: synx)
 *   - ANDROID_DOWNLOAD_URL (skip Expo lookup when already known)
 *
 * Skips without failing when credentials are missing.
 */

const fs = require('node:fs');
const {
  DEFAULT_R2_BUCKET,
  DEFAULT_R2_PREFIX,
  DEFAULT_R2_PUBLIC_BASE_URL,
  DEFAULT_R2_KEEP_COUNT,
  buildApkObjectKey,
  buildPublicApkUrl,
  uploadApkFromUrlToR2,
  pruneOldApksInR2,
  normalizePrefix,
  normalizeKeepCount,
} = require('./r2-apk-storage');

const EXPO_GRAPHQL = 'https://api.expo.dev/graphql';
const DEFAULT_WORKER_NAME = 'synx';

function isValidHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function fetchExpoBuildInfo(buildId, env = process.env, fetchImpl = globalThis.fetch) {
  const normalizedBuildId = typeof buildId === 'string' ? buildId.trim() : '';
  if (!normalizedBuildId) {
    throw new Error('buildId is required to resolve the APK URL');
  }
  const token = (env.EXPO_TOKEN || env.EXPO_ACCESS_TOKEN || '').trim();
  if (!token) {
    throw new Error('EXPO_TOKEN (or EXPO_ACCESS_TOKEN) is required to resolve the APK URL');
  }

  const query = `
    query NativeUpdatePreviewArtifact($buildId: ID!) {
      builds {
        byId(buildId: $buildId) {
          id
          platform
          status
          appVersion
          expirationDate
          artifacts {
            buildUrl
            applicationArchiveUrl
          }
        }
      }
    }
  `;

  const res = await fetchImpl(EXPO_GRAPHQL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables: { buildId: normalizedBuildId } }),
  });

  if (!res.ok) {
    throw new Error(`Expo GraphQL HTTP ${res.status}: ${await res.text()}`);
  }

  const payload = await res.json();
  if (payload.errors?.length) {
    throw new Error(`Expo GraphQL errors: ${JSON.stringify(payload.errors)}`);
  }

  const build = payload?.data?.builds?.byId;
  if (!build) {
    throw new Error(`Build ${normalizedBuildId} not found`);
  }
  if (build.status && build.status !== 'FINISHED') {
    throw new Error(`Build ${normalizedBuildId} has status ${build.status} (expected FINISHED)`);
  }
  if (build.expirationDate) {
    const expiresAt = Date.parse(build.expirationDate);
    if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
      throw new Error(`Build ${normalizedBuildId} artifact expired at ${build.expirationDate}`);
    }
  }

  const candidate = build.artifacts?.buildUrl || build.artifacts?.applicationArchiveUrl;
  const buildUrl = typeof candidate === 'string' ? candidate.trim() : '';
  if (!isValidHttpUrl(buildUrl)) {
    throw new Error(`No artifacts.buildUrl for build ${normalizedBuildId}`);
  }
  return {
    buildUrl,
    appVersion: typeof build.appVersion === 'string' ? build.appVersion.trim() : '',
  };
}

async function fetchExpoBuildArtifactUrl(buildId, env = process.env, fetchImpl = globalThis.fetch) {
  const info = await fetchExpoBuildInfo(buildId, env, fetchImpl);
  return info.buildUrl;
}

async function updateCloudflareWorkerSecret(
  secretName,
  secretValue,
  env = process.env,
  fetchImpl = globalThis.fetch,
) {
  const token = (env.CLOUDFLARE_API_TOKEN || '').trim();
  const accountId = (env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const workerName = (env.CLOUDFLARE_WORKER_NAME || DEFAULT_WORKER_NAME).trim();

  if (!token || !accountId) {
    throw new Error('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required');
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${workerName}/secrets`;
  const res = await fetchImpl(endpoint, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: secretName,
      text: secretValue,
      type: 'secret_text',
    }),
  });

  if (!res.ok) {
    throw new Error(`Cloudflare secrets API HTTP ${res.status}: ${await res.text()}`);
  }

  return res.json();
}

async function updateCloudflareAndroidDownloadUrl(
  downloadUrl,
  env = process.env,
  fetchImpl = globalThis.fetch,
) {
  return updateCloudflareWorkerSecret('ANDROID_DOWNLOAD_URL', downloadUrl, env, fetchImpl);
}

function hasCloudflareCredentials(env = process.env) {
  return Boolean(
    (env.CLOUDFLARE_API_TOKEN || '').trim() && (env.CLOUDFLARE_ACCOUNT_ID || '').trim(),
  );
}

async function resolveDownloadUrl(env = process.env, fetchImpl = globalThis.fetch) {
  const direct = (env.ANDROID_DOWNLOAD_URL || '').trim();
  if (direct && !direct.includes('/download/android')) {
    return direct;
  }

  const buildId = (env.BUILD_ID || '').trim();
  if (!buildId) {
    throw new Error(
      'BUILD_ID is required when ANDROID_DOWNLOAD_URL is not set to a concrete APK URL',
    );
  }

  return fetchExpoBuildArtifactUrl(buildId, env, fetchImpl);
}

function exportWorkflowOutput(downloadUrl, env = process.env) {
  const outputPath = (env.EAS_OUTPUT || env.GITHUB_OUTPUT || '').trim();
  if (!outputPath) return;
  fs.appendFileSync(outputPath, `download_url=${downloadUrl}\n`, 'utf8');
}

async function main(env = process.env, fetchImpl = globalThis.fetch) {
  const buildStatus = (env.BUILD_STATUS || '').trim();
  const buildId = (env.BUILD_ID || '').trim();

  if (buildStatus && buildStatus !== 'success') {
    console.warn(`Skipping ANDROID_DOWNLOAD_URL update because BUILD_STATUS=${buildStatus}`);
    return { skipped: true, reason: 'build_not_success' };
  }

  const direct = (env.ANDROID_DOWNLOAD_URL || '').trim();
  if (!buildId && !direct) {
    console.warn('No BUILD_ID / ANDROID_DOWNLOAD_URL; skipping Worker download URL update.');
    return { skipped: true, reason: 'missing_build_id' };
  }

  if (!hasCloudflareCredentials(env)) {
    console.warn(
      'CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID not set; skipping ANDROID_DOWNLOAD_URL update.',
    );
    return { skipped: true, reason: 'missing_cloudflare_credentials' };
  }

  let downloadUrl;
  let objectKey = null;
  let resolvedAppVersion = (env.APP_VERSION || '').trim();

  if (direct && !direct.includes('/download/android')) {
    downloadUrl = direct;
  } else {
    const { buildUrl: expoArtifactUrl, appVersion } = await fetchExpoBuildInfo(
      buildId,
      env,
      fetchImpl,
    );
    resolvedAppVersion = resolvedAppVersion || appVersion;
    const accountId = (env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const apiToken = (env.CLOUDFLARE_API_TOKEN || '').trim();
    const bucket = (env.R2_APK_BUCKET || DEFAULT_R2_BUCKET).trim();
    const prefix = normalizePrefix(env.R2_APK_PREFIX || DEFAULT_R2_PREFIX);
    const baseUrl = (env.R2_APK_PUBLIC_BASE_URL || DEFAULT_R2_PUBLIC_BASE_URL).trim();
    const keepCount = normalizeKeepCount(env.R2_APK_KEEP_COUNT || DEFAULT_R2_KEEP_COUNT);

    objectKey = buildApkObjectKey({
      appVersion: resolvedAppVersion,
      buildId,
      prefix,
    });

    await uploadApkFromUrlToR2({
      sourceUrl: expoArtifactUrl,
      objectKey,
      accountId,
      apiToken,
      bucket,
      fetchImpl,
    });

    await pruneOldApksInR2({
      prefix,
      keepCount,
      accountId,
      apiToken,
      bucket,
      fetchImpl,
    });

    downloadUrl = buildPublicApkUrl(objectKey, baseUrl);
  }

  await updateCloudflareAndroidDownloadUrl(downloadUrl, env, fetchImpl);
  exportWorkflowOutput(downloadUrl, env);

  const metadataSecrets = [
    ['MOBILE_LATEST_APP_VERSION', resolvedAppVersion],
    ['MOBILE_LATEST_BUILD_VERSION', (env.APP_BUILD_VERSION || '').trim()],
    ['MOBILE_LATEST_RUNTIME_VERSION', (env.RUNTIME_VERSION || '').trim()],
  ];
  const updatedSecrets = ['ANDROID_DOWNLOAD_URL'];
  for (const [secretName, secretValue] of metadataSecrets) {
    if (!secretValue) continue;
    try {
      await updateCloudflareWorkerSecret(secretName, secretValue, env, fetchImpl);
      updatedSecrets.push(secretName);
    } catch (err) {
      console.warn(
        `Warning: failed to update ${secretName} secret (ANDROID_DOWNLOAD_URL was updated): ${err?.message || err}`,
      );
    }
  }

  console.log(
    `Updated ${updatedSecrets.join(', ')} for Worker (ANDROID_DOWNLOAD_URL=${downloadUrl})`,
  );
  return { skipped: false, downloadUrl, updatedSecrets, ...(objectKey ? { objectKey } : {}) };
}

if (require.main === module) {
  main()
    .then((result) => {
      if (result?.skipped) {
        // Missing credentials / no new APK is a soft skip so preview comments still run.
        process.exitCode = 0;
        return;
      }
      process.exitCode = 0;
    })
    .catch((err) => {
      console.error(err);
      // Hard failures (Expo artifact lookup or Cloudflare secret write) must fail
      // the job so a stale ANDROID_DOWNLOAD_URL is not left unnoticed.
      process.exitCode = 1;
    });
}

module.exports = {
  main,
  fetchExpoBuildInfo,
  fetchExpoBuildArtifactUrl,
  updateCloudflareWorkerSecret,
  updateCloudflareAndroidDownloadUrl,
  resolveDownloadUrl,
  hasCloudflareCredentials,
  isValidHttpUrl,
};

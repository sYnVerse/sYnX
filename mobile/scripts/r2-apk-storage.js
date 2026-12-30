/**
 * Cloudflare R2 storage helpers for hosting Android preview APKs.
 *
 * Uses Node's built-in `fetch` against the Cloudflare R2 REST API
 * (`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`) with zero extra dependencies.
 *
 * Config defaults (overridable via env):
 *   - R2_APK_BUCKET (default: "mobile-apk")
 *   - R2_APK_PREFIX (default: "synx/")
 *   - R2_APK_PUBLIC_BASE_URL (default: "https://apk.christran.io")
 *   - R2_APK_KEEP_COUNT (default: 2)
 *
 * One-time backfill CLI:
 *   node mobile/scripts/r2-apk-storage.js --backfill
 */

const DEFAULT_R2_BUCKET = 'mobile-apk';
const DEFAULT_R2_PREFIX = 'synx/';
const DEFAULT_R2_PUBLIC_BASE_URL = 'https://apk.christran.io';
const DEFAULT_R2_KEEP_COUNT = 2;
const DEFAULT_EXPO_PROJECT_FULL_NAME = '@chris-tran/synx';
const EXPO_GRAPHQL = 'https://api.expo.dev/graphql';

function normalizePrefix(prefix = DEFAULT_R2_PREFIX) {
  const raw = typeof prefix === 'string' ? prefix.trim() : DEFAULT_R2_PREFIX;
  if (!raw) return '';
  const stripped = raw.replace(/^\/+/, '');
  return stripped.endsWith('/') ? stripped : `${stripped}/`;
}

/** @param {unknown} [keepCount] */
function normalizeKeepCount(keepCount = DEFAULT_R2_KEEP_COUNT) {
  const parsed = Number(keepCount);
  if (Number.isInteger(parsed) && parsed >= 1) {
    return parsed;
  }
  return DEFAULT_R2_KEEP_COUNT;
}

function encodeR2ObjectKey(objectKey) {
  return String(objectKey)
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function buildR2ObjectApiUrl(accountId, bucket, objectKey) {
  const acct = encodeURIComponent(String(accountId).trim());
  const bkt = encodeURIComponent(String(bucket).trim());
  const key = encodeR2ObjectKey(objectKey);
  return `https://api.cloudflare.com/client/v4/accounts/${acct}/r2/buckets/${bkt}/objects/${key}`;
}

/** @param {unknown} value */
function coerceScalarString(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

/** @param {{ appVersion?: string | number | null, buildId?: string | number | null, prefix?: string }} [options] */
function buildApkObjectKey({ appVersion, buildId, prefix = DEFAULT_R2_PREFIX } = {}) {
  const normalizedPrefix = normalizePrefix(prefix);
  const shortBuildId =
    coerceScalarString(buildId)
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 8) || 'unknown';
  const cleanVersion = coerceScalarString(appVersion)
    .trim()
    .replace(/^v/i, '')
    .replace(/[^a-zA-Z0-9._-]/g, '');

  const filename = cleanVersion
    ? `synx-${cleanVersion}-${shortBuildId}.apk`
    : `synx-${shortBuildId}.apk`;
  return `${normalizedPrefix}${filename}`;
}

/**
 * @param {unknown} objectKey
 * @param {unknown} [baseUrl]
 */
function buildPublicApkUrl(objectKey, baseUrl = DEFAULT_R2_PUBLIC_BASE_URL) {
  const cleanBase = (coerceScalarString(baseUrl) || DEFAULT_R2_PUBLIC_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  const cleanKey = coerceScalarString(objectKey).trim().replace(/^\/+/, '');
  if (!cleanKey) {
    throw new Error('objectKey is required to build public APK URL');
  }
  return `${cleanBase}/${cleanKey}`;
}

function sanitizeApkFileName(objectKey) {
  const rawBase = String(objectKey || '')
    .trim()
    .split('/')
    .pop();
  const sanitized = (rawBase || '').replace(/[^A-Za-z0-9._-]/g, '');
  return sanitized && sanitized !== '.' && sanitized !== '..' ? sanitized : 'synx.apk';
}

async function uploadApkFromUrlToR2({
  sourceUrl,
  objectKey,
  accountId,
  apiToken,
  bucket = DEFAULT_R2_BUCKET,
  fetchImpl = globalThis.fetch,
}) {
  if (!sourceUrl || typeof sourceUrl !== 'string') {
    throw new Error('sourceUrl is required to upload APK to R2');
  }
  if (!objectKey || typeof objectKey !== 'string') {
    throw new Error('objectKey is required to upload APK to R2');
  }
  if (!accountId || !apiToken) {
    throw new Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required for R2 upload');
  }

  const downloadRes = await fetchImpl(sourceUrl);
  if (!downloadRes.ok) {
    throw new Error(`Failed to download APK from ${sourceUrl}: HTTP ${downloadRes.status}`);
  }
  const arrayBuffer = await downloadRes.arrayBuffer();
  if (!arrayBuffer || arrayBuffer.byteLength === 0) {
    throw new Error(`Downloaded APK from ${sourceUrl} was empty`);
  }

  const fileName = sanitizeApkFileName(objectKey);
  const putUrl = buildR2ObjectApiUrl(accountId, bucket, objectKey);
  const putRes = await fetchImpl(putUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
    body: Buffer.from(arrayBuffer),
  });

  if (!putRes.ok) {
    throw new Error(`Cloudflare R2 upload HTTP ${putRes.status}: ${await putRes.text()}`);
  }

  return {
    objectKey,
    bucket,
    bytes: arrayBuffer.byteLength,
  };
}

function getObjectTimestampMs(obj) {
  const raw = obj?.last_modified || obj?.uploaded || obj?.lastModified || '';
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
}

async function listR2Objects({
  prefix = DEFAULT_R2_PREFIX,
  accountId,
  apiToken,
  bucket = DEFAULT_R2_BUCKET,
  fetchImpl = globalThis.fetch,
}) {
  const normalizedPrefix = normalizePrefix(prefix);
  const objects = [];
  let cursor = '';

  do {
    const params = new URLSearchParams();
    if (normalizedPrefix) params.set('prefix', normalizedPrefix);
    params.set('per_page', '100');
    if (cursor) params.set('cursor', cursor);

    const listUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      accountId,
    )}/r2/buckets/${encodeURIComponent(bucket)}/objects?${params.toString()}`;

    const listRes = await fetchImpl(listUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiToken}`,
      },
    });
    if (!listRes.ok) {
      throw new Error(`Cloudflare R2 list HTTP ${listRes.status}: ${await listRes.text()}`);
    }

    const payload = await listRes.json();
    const pageObjects = Array.isArray(payload?.result)
      ? payload.result
      : Array.isArray(payload?.result?.objects)
        ? payload.result.objects
        : [];
    objects.push(...pageObjects);

    const nextCursor = payload?.result_info?.cursor;
    cursor =
      payload?.result_info?.is_truncated !== false &&
      typeof nextCursor === 'string' &&
      nextCursor.length > 0
        ? nextCursor
        : '';
  } while (cursor);

  return objects;
}

async function pruneOldApksInR2({
  prefix = DEFAULT_R2_PREFIX,
  keepCount = DEFAULT_R2_KEEP_COUNT,
  accountId,
  apiToken,
  bucket = DEFAULT_R2_BUCKET,
  fetchImpl = globalThis.fetch,
}) {
  if (!accountId || !apiToken) {
    throw new Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required for R2 prune');
  }

  const normalizedKeep = normalizeKeepCount(keepCount);
  const objects = await listR2Objects({ prefix, accountId, apiToken, bucket, fetchImpl });

  const apkObjects = objects
    .filter((obj) => obj && typeof obj.key === 'string' && obj.key.endsWith('.apk'))
    .sort((a, b) => {
      const diff = getObjectTimestampMs(b) - getObjectTimestampMs(a);
      if (diff !== 0) return diff;
      return b.key.localeCompare(a.key);
    });

  const kept = apkObjects.slice(0, normalizedKeep);
  const toDelete = apkObjects.slice(normalizedKeep);

  for (const item of toDelete) {
    const delUrl = buildR2ObjectApiUrl(accountId, bucket, item.key);
    const delRes = await fetchImpl(delUrl, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${apiToken}`,
      },
    });
    if (!delRes.ok) {
      throw new Error(
        `Cloudflare R2 delete ${item.key} HTTP ${delRes.status}: ${await delRes.text()}`,
      );
    }
  }

  return {
    kept: kept.map((o) => o.key),
    deleted: toDelete.map((o) => o.key),
  };
}

async function fetchRecentFinishedPreviewBuilds(
  env = process.env,
  fetchImpl = globalThis.fetch,
  limit = 20,
) {
  const token = (env.EXPO_TOKEN || env.EXPO_ACCESS_TOKEN || '').trim();
  if (!token) {
    throw new Error('EXPO_TOKEN (or EXPO_ACCESS_TOKEN) is required for --backfill');
  }
  const fullName = (env.EXPO_PROJECT_FULL_NAME || DEFAULT_EXPO_PROJECT_FULL_NAME).trim();

  const query = `
    query RecentPreviewAndroidBuilds($fullName: String!, $limit: Int!) {
      app {
        byFullName(fullName: $fullName) {
          builds(offset: 0, limit: $limit, filter: { platform: ANDROID, status: FINISHED, buildProfile: "preview" }) {
            id
            appVersion
            createdAt
            expirationDate
            artifacts {
              buildUrl
              applicationArchiveUrl
            }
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
    body: JSON.stringify({ query, variables: { fullName, limit } }),
  });

  if (!res.ok) {
    throw new Error(`Expo GraphQL HTTP ${res.status}: ${await res.text()}`);
  }

  const payload = await res.json();
  if (payload.errors?.length) {
    throw new Error(`Expo GraphQL errors: ${JSON.stringify(payload.errors)}`);
  }

  return payload?.data?.app?.byFullName?.builds || [];
}

async function runBackfill(env = process.env, fetchImpl = globalThis.fetch) {
  const accountId = (env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiToken = (env.CLOUDFLARE_API_TOKEN || '').trim();
  if (!accountId || !apiToken) {
    throw new Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required for --backfill');
  }

  const bucket = (env.R2_APK_BUCKET || DEFAULT_R2_BUCKET).trim();
  const prefix = normalizePrefix(env.R2_APK_PREFIX || DEFAULT_R2_PREFIX);
  const baseUrl = (env.R2_APK_PUBLIC_BASE_URL || DEFAULT_R2_PUBLIC_BASE_URL).trim();
  const keepCount = normalizeKeepCount(env.R2_APK_KEEP_COUNT || DEFAULT_R2_KEEP_COUNT);

  const builds = await fetchRecentFinishedPreviewBuilds(env, fetchImpl);
  const now = Date.now();
  const eligible = builds.filter((b) => {
    const url = b?.artifacts?.buildUrl || b?.artifacts?.applicationArchiveUrl;
    if (typeof url !== 'string' || !url.trim()) return false;
    if (b.expirationDate) {
      const expiresAt = Date.parse(b.expirationDate);
      if (Number.isFinite(expiresAt) && expiresAt <= now) return false;
    }
    return true;
  });

  const selected = eligible.slice(0, keepCount);
  const uploaded = [];
  for (const build of selected) {
    const sourceUrl = (build.artifacts.buildUrl || build.artifacts.applicationArchiveUrl).trim();
    const objectKey = buildApkObjectKey({
      appVersion: build.appVersion,
      buildId: build.id,
      prefix,
    });
    await uploadApkFromUrlToR2({
      sourceUrl,
      objectKey,
      accountId,
      apiToken,
      bucket,
      fetchImpl,
    });
    uploaded.push({
      buildId: build.id,
      objectKey,
      publicUrl: buildPublicApkUrl(objectKey, baseUrl),
    });
  }

  const pruned = await pruneOldApksInR2({
    prefix,
    keepCount,
    accountId,
    apiToken,
    bucket,
    fetchImpl,
  });

  return { uploaded, pruned };
}

if (require.main === module && process.argv.includes('--backfill')) {
  runBackfill()
    .then((result) => {
      console.log(
        `Backfilled ${result.uploaded.length} APK(s) to R2; pruned ${result.pruned.deleted.length} old APK(s).`,
      );
      for (const item of result.uploaded) {
        console.log(`  - ${item.buildId}: ${item.publicUrl}`);
      }
      process.exitCode = 0;
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}

module.exports = {
  DEFAULT_R2_BUCKET,
  DEFAULT_R2_PREFIX,
  DEFAULT_R2_PUBLIC_BASE_URL,
  DEFAULT_R2_KEEP_COUNT,
  buildApkObjectKey,
  buildPublicApkUrl,
  uploadApkFromUrlToR2,
  pruneOldApksInR2,
  runBackfill,
  normalizePrefix,
  normalizeKeepCount,
};

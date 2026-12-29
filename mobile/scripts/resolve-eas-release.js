/**
 * Resolves EAS Update (OTA) or EAS Build (APK) metadata from Expo's GraphQL API
 * for a given commit SHA (or explicit UPDATE_ID / BUILD_ID overrides), and
 * writes normalized outputs to GITHUB_OUTPUT (or EAS_OUTPUT) for downstream
 * GitHub Actions steps (`update-android-download-url.js`,
 * `notify-mobile-update.js`, and `post-build-comment.js`).
 *
 * Required env:
 *   - EXPO_TOKEN (or EXPO_ACCESS_TOKEN)
 *
 * Optional env:
 *   - EXPO_PROJECT_ID (default: cf164c52-5a77-472a-9120-768ab5499a2d)
 *   - COMMIT_SHA (or GITHUB_SHA)
 *   - RELEASE_MODE: "auto" | "ota" | "apk" (default: "auto")
 *   - STATUS_CONTEXT: GitHub commit status context (used when RELEASE_MODE=auto)
 *   - UPDATE_ID: explicit EAS Update group ID (or update ID) override
 *   - BUILD_ID: explicit EAS Build ID override
 *   - UPDATE_CHANNEL (default: "preview")
 *   - BUILD_PROFILE (default: "preview")
 *   - PLATFORM (default: "android")
 *   - GITHUB_OUTPUT / EAS_OUTPUT: output file path
 */

const fs = require('node:fs');

const EXPO_GRAPHQL = 'https://api.expo.dev/graphql';
const DEFAULT_PROJECT_ID = 'cf164c52-5a77-472a-9120-768ab5499a2d';
const DEFAULT_CHANNEL = 'preview';
const DEFAULT_BUILD_PROFILE = 'preview';
const DEFAULT_PLATFORM = 'android';

const OTA_CONTEXT_RE = /Publish OTA preview update/i;
const APK_CONTEXT_RE = /Build Android preview APK/i;

function normalizePlatform(platform) {
  const value = String(platform || DEFAULT_PLATFORM)
    .trim()
    .toLowerCase();
  if (value === 'ios') return { lower: 'ios', graphql: 'IOS' };
  return { lower: 'android', graphql: 'ANDROID' };
}

function commitHashesMatch(a, b) {
  const left = typeof a === 'string' ? a.trim().toLowerCase() : '';
  const right = typeof b === 'string' ? b.trim().toLowerCase() : '';
  if (!left || !right) return false;
  if (left === right) return true;
  const shorter = left.length < right.length ? left : right;
  const longer = left.length < right.length ? right : left;
  return shorter.length >= 7 && longer.startsWith(shorter);
}

function inferReleaseMode(env = process.env) {
  const explicit = String(env.RELEASE_MODE || 'auto')
    .trim()
    .toLowerCase();
  if (explicit === 'ota' || explicit === 'apk') return explicit;

  const updateId = String(env.UPDATE_ID || '').trim();
  const buildId = String(env.BUILD_ID || '').trim();
  if (updateId && !buildId) return 'ota';
  if (buildId && !updateId) return 'apk';

  const context = String(env.STATUS_CONTEXT || '').trim();
  if (OTA_CONTEXT_RE.test(context)) return 'ota';
  if (APK_CONTEXT_RE.test(context)) return 'apk';

  return 'auto';
}

function getExpoToken(env = process.env) {
  return String(env.EXPO_TOKEN || env.EXPO_ACCESS_TOKEN || '').trim();
}

async function expoGraphqlRequest(
  query,
  variables,
  env = process.env,
  fetchImpl = globalThis.fetch,
) {
  const token = getExpoToken(env);
  if (!token) {
    throw new Error(
      'EXPO_TOKEN (or EXPO_ACCESS_TOKEN) is required to resolve EAS release metadata',
    );
  }

  const res = await fetchImpl(EXPO_GRAPHQL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    throw new Error(`Expo GraphQL HTTP ${res.status}: ${await res.text()}`);
  }

  const payload = await res.json();
  if (payload.errors?.length) {
    throw new Error(`Expo GraphQL errors: ${JSON.stringify(payload.errors)}`);
  }
  return payload.data || {};
}

async function fetchBranchUpdates(
  { projectId, channel, platform },
  env = process.env,
  fetchImpl = globalThis.fetch,
) {
  const query = `
    query ResolveBranchUpdates($appId: String!, $branch: String!, $platform: AppPlatform!) {
      app {
        byId(appId: $appId) {
          updateBranchByName(name: $branch) {
            updates(offset: 0, limit: 25, filter: { platform: $platform }) {
              id
              group
              platform
              runtimeVersion
              gitCommitHash
              createdAt
              message
            }
          }
        }
      }
    }
  `;

  const data = await expoGraphqlRequest(
    query,
    {
      appId: projectId,
      branch: channel,
      platform: normalizePlatform(platform).graphql,
    },
    env,
    fetchImpl,
  );

  const updates = data?.app?.byId?.updateBranchByName?.updates;
  return Array.isArray(updates) ? updates : [];
}

async function fetchProjectBuilds(
  { projectId, platform, buildProfile },
  env = process.env,
  fetchImpl = globalThis.fetch,
) {
  const query = `
    query ResolveProjectBuilds($appId: String!, $platform: AppPlatform!, $buildProfile: String!) {
      app {
        byId(appId: $appId) {
          builds(
            offset: 0
            limit: 25
            filter: { platform: $platform, buildProfile: $buildProfile, status: FINISHED }
          ) {
            id
            platform
            status
            buildProfile
            appVersion
            appBuildVersion
            runtimeVersion
            gitCommitHash
            createdAt
            completedAt
          }
        }
      }
    }
  `;

  const data = await expoGraphqlRequest(
    query,
    {
      appId: projectId,
      platform: normalizePlatform(platform).graphql,
      buildProfile,
    },
    env,
    fetchImpl,
  );

  const builds = data?.app?.byId?.builds;
  return Array.isArray(builds) ? builds : [];
}

async function fetchBuildById(buildId, env = process.env, fetchImpl = globalThis.fetch) {
  const query = `
    query ResolveBuildById($buildId: ID!) {
      builds {
        byId(buildId: $buildId) {
          id
          platform
          status
          buildProfile
          appVersion
          appBuildVersion
          runtimeVersion
          gitCommitHash
          createdAt
          completedAt
        }
      }
    }
  `;

  const data = await expoGraphqlRequest(query, { buildId }, env, fetchImpl);
  return data?.builds?.byId || null;
}

function emptyOutputs() {
  return {
    mode: '',
    commit_sha: '',
    update_id: '',
    updates_json: '',
    update_status: '',
    build_id: '',
    build_status: '',
    app_version: '',
    app_build_version: '',
    runtime_version: '',
    matched_build_id: '',
    matched_app_version: '',
    matched_runtime_version: '',
    fingerprint_hash: '',
  };
}

function normalizeOtaOutputs(update, matchedBuild, commitSha, platform) {
  const runtimeVersion = String(update.runtimeVersion || '').trim();
  const groupId = String(update.group || update.id || '').trim();
  const resolvedPlatform = String(update.platform || platform)
    .trim()
    .toLowerCase();

  return {
    ...emptyOutputs(),
    mode: 'ota',
    commit_sha: commitSha || String(update.gitCommitHash || '').trim(),
    update_id: groupId,
    updates_json: JSON.stringify([
      {
        id: String(update.id || '').trim(),
        group: groupId,
        runtimeVersion,
        platform: resolvedPlatform,
      },
    ]),
    update_status: 'success',
    app_version: matchedBuild ? String(matchedBuild.appVersion || '').trim() : '',
    app_build_version:
      matchedBuild && matchedBuild.appBuildVersion != null
        ? String(matchedBuild.appBuildVersion).trim()
        : '',
    runtime_version: runtimeVersion,
    matched_build_id: matchedBuild ? String(matchedBuild.id || '').trim() : '',
    matched_app_version: matchedBuild ? String(matchedBuild.appVersion || '').trim() : '',
    matched_runtime_version: matchedBuild ? String(matchedBuild.runtimeVersion || '').trim() : '',
    fingerprint_hash: runtimeVersion,
  };
}

function normalizeApkOutputs(build, commitSha) {
  const runtimeVersion = String(build.runtimeVersion || '').trim();

  return {
    ...emptyOutputs(),
    mode: 'apk',
    commit_sha: commitSha || String(build.gitCommitHash || '').trim(),
    build_id: String(build.id || '').trim(),
    build_status: 'success',
    app_version: String(build.appVersion || '').trim(),
    app_build_version: build.appBuildVersion != null ? String(build.appBuildVersion).trim() : '',
    runtime_version: runtimeVersion,
    fingerprint_hash: runtimeVersion,
  };
}

async function resolveOtaRelease(
  { projectId, channel, platform, buildProfile, commitSha, updateId },
  env = process.env,
  fetchImpl = globalThis.fetch,
) {
  const updates = await fetchBranchUpdates({ projectId, channel, platform }, env, fetchImpl);
  const matchedUpdate = updateId
    ? updates.find((u) => u.group === updateId || u.id === updateId)
    : updates.find((u) => commitHashesMatch(u.gitCommitHash, commitSha));

  if (!matchedUpdate) {
    const target = updateId ? `update ID ${updateId}` : `commit ${commitSha}`;
    throw new Error(
      `No ${normalizePlatform(platform).lower} EAS Update found on branch "${channel}" for ${target}`,
    );
  }

  let matchedBuild = null;
  const runtimeVersion = String(matchedUpdate.runtimeVersion || '').trim();
  if (runtimeVersion) {
    try {
      const builds = await fetchProjectBuilds(
        { projectId, platform, buildProfile },
        env,
        fetchImpl,
      );
      matchedBuild =
        builds.find((b) => String(b.runtimeVersion || '').trim() === runtimeVersion) || null;
    } catch (err) {
      console.warn(
        `Warning: could not look up matching base preview build for runtime ${runtimeVersion}: ${err?.message || err}`,
      );
    }
  }

  return normalizeOtaOutputs(matchedUpdate, matchedBuild, commitSha, platform);
}

async function resolveApkRelease(
  { projectId, platform, buildProfile, commitSha, buildId },
  env = process.env,
  fetchImpl = globalThis.fetch,
) {
  let matchedBuild = null;
  if (buildId) {
    matchedBuild = await fetchBuildById(buildId, env, fetchImpl);
    if (!matchedBuild) {
      throw new Error(`No EAS Build found for build ID ${buildId}`);
    }
    if (matchedBuild.status && matchedBuild.status !== 'FINISHED') {
      throw new Error(`EAS Build ${buildId} has status ${matchedBuild.status} (expected FINISHED)`);
    }
  } else {
    const builds = await fetchProjectBuilds({ projectId, platform, buildProfile }, env, fetchImpl);
    matchedBuild = builds.find((b) => commitHashesMatch(b.gitCommitHash, commitSha)) || null;
    if (!matchedBuild) {
      throw new Error(
        `No finished ${normalizePlatform(platform).lower} EAS Build (profile "${buildProfile}") found for commit ${commitSha}`,
      );
    }
  }

  return normalizeApkOutputs(matchedBuild, commitSha);
}

function formatGithubOutput(outputs) {
  const lines = [];
  for (const [key, rawValue] of Object.entries(outputs)) {
    const value = rawValue == null ? '' : String(rawValue);
    if (value.includes('\n') || value.includes('\r')) {
      const delimiter = '__SYNX_EOF__';
      lines.push(`${key}<<${delimiter}`, value, delimiter);
    } else {
      lines.push(`${key}=${value}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function writeOutputs(outputs, env = process.env) {
  const outputPath = String(env.GITHUB_OUTPUT || env.EAS_OUTPUT || '').trim();
  if (!outputPath) return;
  fs.appendFileSync(outputPath, formatGithubOutput(outputs), 'utf8');
}

async function main(env = process.env, fetchImpl = globalThis.fetch) {
  const token = getExpoToken(env);
  if (!token) {
    throw new Error(
      'EXPO_TOKEN (or EXPO_ACCESS_TOKEN) is required to resolve EAS release metadata',
    );
  }

  const projectId = String(env.EXPO_PROJECT_ID || DEFAULT_PROJECT_ID).trim() || DEFAULT_PROJECT_ID;
  const channel = String(env.UPDATE_CHANNEL || DEFAULT_CHANNEL).trim() || DEFAULT_CHANNEL;
  const buildProfile =
    String(env.BUILD_PROFILE || DEFAULT_BUILD_PROFILE).trim() || DEFAULT_BUILD_PROFILE;
  const platform = String(env.PLATFORM || DEFAULT_PLATFORM).trim() || DEFAULT_PLATFORM;
  const commitSha = String(env.COMMIT_SHA || env.GITHUB_SHA || '').trim();
  const updateId = String(env.UPDATE_ID || '').trim();
  const buildId = String(env.BUILD_ID || '').trim();
  const mode = inferReleaseMode(env);

  if (!commitSha && !updateId && !buildId) {
    throw new Error(
      'One of COMMIT_SHA, UPDATE_ID, or BUILD_ID is required to resolve EAS release metadata',
    );
  }

  let outputs;
  if (mode === 'ota') {
    outputs = await resolveOtaRelease(
      { projectId, channel, platform, buildProfile, commitSha, updateId },
      env,
      fetchImpl,
    );
  } else if (mode === 'apk') {
    outputs = await resolveApkRelease(
      { projectId, platform, buildProfile, commitSha, buildId },
      env,
      fetchImpl,
    );
  } else {
    // Auto mode: prefer matching OTA update for commit, fall back to APK build.
    try {
      outputs = await resolveOtaRelease(
        { projectId, channel, platform, buildProfile, commitSha, updateId },
        env,
        fetchImpl,
      );
    } catch (otaErr) {
      try {
        outputs = await resolveApkRelease(
          { projectId, platform, buildProfile, commitSha, buildId },
          env,
          fetchImpl,
        );
      } catch (apkErr) {
        throw new Error(
          `Could not resolve EAS release in auto mode for commit ${commitSha}: OTA (${otaErr?.message || otaErr}); APK (${apkErr?.message || apkErr})`,
          { cause: apkErr },
        );
      }
    }
  }

  writeOutputs(outputs, env);
  console.log(
    `Resolved EAS ${outputs.mode.toUpperCase()} release for commit ${outputs.commit_sha.slice(0, 7) || 'unknown'} ` +
      `(update_id=${outputs.update_id || '-'}, build_id=${outputs.build_id || '-'}, runtime=${outputs.runtime_version || '-'})`,
  );
  return outputs;
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

module.exports = {
  EXPO_GRAPHQL,
  DEFAULT_PROJECT_ID,
  inferReleaseMode,
  commitHashesMatch,
  normalizePlatform,
  expoGraphqlRequest,
  fetchBranchUpdates,
  fetchProjectBuilds,
  fetchBuildById,
  resolveOtaRelease,
  resolveApkRelease,
  formatGithubOutput,
  writeOutputs,
  main,
};

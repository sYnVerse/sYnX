/**
 * EAS Workflow step: after an Android preview workflow run on main, comment on
 * the pull request that produced the commit (or the commit itself on direct push)
 * with details on whether an Over-The-Air (OTA) update was published or a fresh
 * Android preview APK was compiled.
 *
 * Authentication (in priority order):
 * 1. GitHub App (.pem private key + App ID) — mints an RS256 JWT via Node's
 *    built-in `crypto` and exchanges it for a short-lived installation token so
 *    comments are posted as `sYnVerse-Gemini[bot]` without an expiring PAT:
 *      - `SYNX_GITHUB_APP_ID` (or `GITHUB_APP_ID`)
 *      - `SYNX_GITHUB_APP_PRIVATE_KEY` (or `GITHUB_APP_PRIVATE_KEY`, PEM format)
 *      - `SYNX_GITHUB_APP_INSTALLATION_ID` (optional; resolved dynamically via
 *        `/repos/{owner}/{repo}/installation` when omitted)
 * 2. `SYNX_GITHUB_COMMENT_TOKEN` — fallback fine-grained PAT for local runs or
 *    environments without GitHub App keys.
 * 3. `GITHUB_TOKEN` — final fallback provided automatically by GitHub Actions.
 *
 * Artifact download lookup:
 * - Derives per-build Cloudflare R2 APK URLs (`https://apk.christran.io/synx/...apk`)
 *   from `BUILD_ID` + `APP_VERSION` (or `R2_APK_PUBLIC_BASE_URL` / `R2_APK_PREFIX`).
 * - Optional `BUILD_ARTIFACT_URL` / `MATCHED_BUILD_ARTIFACT_URL` overrides.
 *
 * Skips (without failing the workflow) when no credentials are configured.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const { buildApkObjectKey, buildPublicApkUrl } = require('./r2-apk-storage');
const { isValidHttpUrl } = require('./update-android-download-url');
const { renderQrUnicode } = require('./qrcode');

const DEFAULT_REPO = 'sYnVerse/sYnX';
const INVALID_PRIVATE_KEY_CODE = 'INVALID_GITHUB_APP_PRIVATE_KEY';
const GITHUB_API_BASE = 'https://api.github.com';

function deriveR2ArtifactUrl(buildId, appVersion, env = process.env) {
  const normalizedBuildId = typeof buildId === 'string' ? buildId.trim() : '';
  if (!normalizedBuildId) return '';
  const objectKey = buildApkObjectKey({
    appVersion: typeof appVersion === 'string' ? appVersion.trim() : '',
    buildId: normalizedBuildId,
    prefix: env.R2_APK_PREFIX,
  });
  return buildPublicApkUrl(objectKey, env.R2_APK_PUBLIC_BASE_URL);
}

function githubHeaders(token, extra = {}) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  };
}

const PEM_BLOCK_RE = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/;

/**
 * Normalizes a PEM private key copied into an env var. Secret UIs and .env files
 * often mangle multi-line values, so this accepts:
 *   - escaped `\n` / `\r\n` sequences and Windows CRLF line endings
 *   - surrounding single or double quotes
 *   - a base64-encoded PEM (one line, no BEGIN marker)
 *   - a PEM collapsed onto one line (newlines turned into spaces), by rebuilding
 *     the body into standard 64-character lines
 */
function normalizePrivateKey(rawKey) {
  let key = String(rawKey || '').trim();

  const quoted =
    key.length >= 2 &&
    ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'")));
  if (quoted) key = key.slice(1, -1).trim();

  key = key.replace(/\\r\\n|\\n|\\r/g, '\n').replace(/\r\n?/g, '\n');

  if (!key.includes('-----BEGIN') && /^[A-Za-z0-9+/=\s]+$/.test(key)) {
    const decoded = Buffer.from(key.replace(/\s+/g, ''), 'base64').toString('utf8');
    if (decoded.includes('-----BEGIN')) {
      key = decoded.replace(/\r\n?/g, '\n').trim();
    }
  }

  const match = key.match(PEM_BLOCK_RE);
  // Encrypted PEMs carry "Proc-Type:" headers that must keep their own lines.
  if (match && !match[2].includes(':')) {
    const label = match[1].trim();
    const bodyLines = match[2].replace(/\s+/g, '').match(/.{1,64}/g) || [];
    key = `-----BEGIN ${label}-----\n${bodyLines.join('\n')}\n-----END ${label}-----`;
  }

  return key.trim();
}

/**
 * Returns the raw private key from an env value. EAS "file" environment variables
 * hold a path to the uploaded file instead of its contents, so read it when the
 * value is an existing file path rather than PEM text.
 */
/**
 * @param {string} rawValue
 * @param {{ existsSync: (p: string) => boolean; readFileSync: (p: string, enc: string) => string }} [fsImpl]
 */
function loadPrivateKey(rawValue, fsImpl = fs) {
  const value = (rawValue || '').trim();
  if (!value || value.includes('-----BEGIN')) return value;
  const looksLikePath =
    /^(\/|\.{1,2}[\\/]|[A-Za-z]:[\\/]|~[\\/])/.test(value) || /\.pem$/i.test(value);
  if (looksLikePath) {
    try {
      if (fsImpl.existsSync(value)) return fsImpl.readFileSync(value, 'utf8');
    } catch {
      // Fall through and treat the value as key text.
    }
  }
  return value;
}

/** Parses the PEM into a KeyObject, throwing a clear (secret-free) error when it can't. */
function parsePrivateKey(normalizedKey) {
  try {
    return crypto.createPrivateKey(normalizedKey);
  } catch (err) {
    const hasMarker = normalizedKey.includes('-----BEGIN');
    const hint = hasMarker
      ? "The PEM markers are present but the key body didn't decode; the value may be truncated or not the GitHub App's private key."
      : "No '-----BEGIN ... PRIVATE KEY-----' marker was found; store the full .pem contents (or its base64 encoding).";
    const error = new Error(
      `GitHub App private key (SYNX_GITHUB_APP_PRIVATE_KEY) could not be parsed (${err.code || err.message}). ${hint}`,
    );
    error.code = INVALID_PRIVATE_KEY_CODE;
    throw error;
  }
}

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

/** Creates an RS256 GitHub App JWT valid for 9 minutes (with -60s clock skew). */
function createAppJwt(appId, privateKeyPem, nowSec = Math.floor(Date.now() / 1000)) {
  const normalizedId = String(appId || '').trim();
  const normalizedKey = normalizePrivateKey(privateKeyPem);
  if (!normalizedId) throw new Error('GitHub App ID is required to create JWT');
  if (!normalizedKey) throw new Error('GitHub App private key is required to create JWT');
  const keyObject = parsePrivateKey(normalizedKey);

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: nowSec - 60,
      exp: nowSec + 9 * 60,
      iss: normalizedId,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(keyObject).toString('base64url');
  return `${signingInput}.${signature}`;
}

async function resolveInstallationId(jwt, repo, env = process.env, fetchImpl = globalThis.fetch) {
  const configured = (
    env.SYNX_GITHUB_APP_INSTALLATION_ID ||
    env.GITHUB_APP_INSTALLATION_ID ||
    ''
  ).trim();
  if (configured) return configured;

  const path = `/repos/${repo}/installation`;
  const res = await fetchImpl(`${GITHUB_API_BASE}${path}`, {
    method: 'GET',
    headers: githubHeaders(jwt),
  });
  if (!res.ok) {
    throw new Error(`GitHub GET ${path}: ${res.status} ${await res.text()}`);
  }
  const data = await res.json();
  if (!data || data.id == null) {
    throw new Error(`GitHub GET ${path}: missing installation id in response`);
  }
  return String(data.id);
}

/**
 * Resolves a GitHub token from App credentials (preferred) or PAT fallback.
 * Returns `{ token, source }` or `null` when neither credential set is present.
 */
/**
 * @param {Record<string, string | undefined>} [env]
 * @param {typeof globalThis.fetch} [fetchImpl]
 * @param {{ existsSync: (p: string) => boolean; readFileSync: (p: string, enc: string) => string }} [fsImpl]
 */
async function getInstallationToken(env = process.env, fetchImpl = globalThis.fetch, fsImpl = fs) {
  const appId = (env.SYNX_GITHUB_APP_ID || env.GITHUB_APP_ID || '').trim();
  const privateKey = loadPrivateKey(
    env.SYNX_GITHUB_APP_PRIVATE_KEY || env.GITHUB_APP_PRIVATE_KEY || '',
    fsImpl,
  ).trim();
  const pat = (env.SYNX_GITHUB_COMMENT_TOKEN || '').trim();
  const ghToken = (env.GITHUB_TOKEN || '').trim();

  if (appId && privateKey) {
    const repo = env.GITHUB_REPOSITORY || DEFAULT_REPO;
    let jwt;
    try {
      jwt = createAppJwt(appId, privateKey);
    } catch (err) {
      // A malformed key shouldn't block commenting when a token fallback exists.
      if (err && err.code === INVALID_PRIVATE_KEY_CODE) {
        if (pat) {
          console.warn(`${err.message} Falling back to SYNX_GITHUB_COMMENT_TOKEN.`);
          return { token: pat, source: 'pat' };
        }
        if (ghToken) {
          console.warn(`${err.message} Falling back to GITHUB_TOKEN.`);
          return { token: ghToken, source: 'github-token' };
        }
      }
      throw err;
    }
    const installationId = await resolveInstallationId(jwt, repo, env, fetchImpl);
    const path = `/app/installations/${installationId}/access_tokens`;
    const res = await fetchImpl(`${GITHUB_API_BASE}${path}`, {
      method: 'POST',
      headers: githubHeaders(jwt),
    });
    if (!res.ok) {
      throw new Error(`GitHub POST ${path}: ${res.status} ${await res.text()}`);
    }
    const data = await res.json();
    if (!data || !data.token) {
      throw new Error(`GitHub POST ${path}: missing installation token in response`);
    }
    return { token: data.token, source: 'github-app' };
  }

  if (pat) {
    return { token: pat, source: 'pat' };
  }

  if (ghToken) {
    return { token: ghToken, source: 'github-token' };
  }

  return null;
}

function hasAuthCredentials(env = process.env) {
  const appId = (env.SYNX_GITHUB_APP_ID || env.GITHUB_APP_ID || '').trim();
  const privateKey = (env.SYNX_GITHUB_APP_PRIVATE_KEY || env.GITHUB_APP_PRIVATE_KEY || '').trim();
  const pat = (env.SYNX_GITHUB_COMMENT_TOKEN || '').trim();
  const ghToken = (env.GITHUB_TOKEN || '').trim();
  return Boolean((appId && privateKey) || pat || ghToken);
}

async function gh(
  path,
  init = {},
  env = process.env,
  tokenOverride = null,
  fetchImpl = globalThis.fetch,
) {
  const repo = env.GITHUB_REPOSITORY || DEFAULT_REPO;
  const token = tokenOverride || env.SYNX_GITHUB_COMMENT_TOKEN || env.GITHUB_TOKEN;
  const res = await fetchImpl(`${GITHUB_API_BASE}/repos/${repo}${path}`, {
    ...init,
    headers: {
      ...githubHeaders(token, { 'Content-Type': 'application/json' }),
      ...init.headers,
    },
  });
  if (!res.ok)
    throw new Error(`GitHub ${init.method || 'GET'} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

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

function formatBasePreviewBuildLine(matchedBuildId, matchedBuildArtifactUrl) {
  if (matchedBuildId && matchedBuildArtifactUrl) {
    return `- **Base Preview Build**: \`${matchedBuildId.slice(0, 8)}\` ([Download APK](${matchedBuildArtifactUrl}))`;
  }
  if (matchedBuildId) {
    return `- **Base Preview Build**: \`${matchedBuildId.slice(0, 8)}\``;
  }
  if (matchedBuildArtifactUrl) {
    return `- **Base Preview Build**: [Download APK](${matchedBuildArtifactUrl})`;
  }
  return null;
}

function renderQrCodeBlock(url) {
  if (typeof url !== 'string' || !isValidHttpUrl(url)) return null;
  try {
    return ['```text', renderQrUnicode(url.trim()), '```'].join('\n');
  } catch {
    return null;
  }
}

function body(env = process.env, overrides = {}) {
  const {
    BUILD_ID,
    BUILD_STATUS,
    BUILD_ARTIFACT_URL,
    APP_VERSION,
    APP_BUILD_VERSION,
    COMMIT_SHA,
    WORKFLOW_URL,
    UPDATE_ID,
    UPDATES_JSON,
    UPDATE_STATUS,
    UPDATE_CHANNEL,
    RUNTIME_VERSION,
    FINGERPRINT_HASH,
    MATCHED_RUNTIME_VERSION,
    MATCHED_BUILD_ID,
    MATCHED_APP_VERSION,
    MATCHED_BUILD_ARTIFACT_URL,
  } = env;

  const rawBuildArtifactUrl = overrides.BUILD_ARTIFACT_URL ?? BUILD_ARTIFACT_URL;
  const rawMatchedBuildArtifactUrl =
    overrides.MATCHED_BUILD_ARTIFACT_URL ?? MATCHED_BUILD_ARTIFACT_URL;
  const buildId = typeof BUILD_ID === 'string' ? BUILD_ID.trim() : '';
  const matchedBuildId = typeof MATCHED_BUILD_ID === 'string' ? MATCHED_BUILD_ID.trim() : '';
  const buildArtifactUrl =
    typeof rawBuildArtifactUrl === 'string' && isValidHttpUrl(rawBuildArtifactUrl)
      ? rawBuildArtifactUrl.trim()
      : deriveR2ArtifactUrl(buildId, APP_VERSION, env);
  const matchedBuildArtifactUrl =
    typeof rawMatchedBuildArtifactUrl === 'string' && isValidHttpUrl(rawMatchedBuildArtifactUrl)
      ? rawMatchedBuildArtifactUrl.trim()
      : deriveR2ArtifactUrl(matchedBuildId, MATCHED_APP_VERSION || APP_VERSION, env);

  const publishedRuntime = parseUpdateRuntimeVersion(UPDATES_JSON);
  const expectedRuntime = MATCHED_RUNTIME_VERSION || FINGERPRINT_HASH || RUNTIME_VERSION;
  const runtimeVersion = publishedRuntime || expectedRuntime;
  const commitShort = (COMMIT_SHA || '').slice(0, 7);

  const basePreviewBuildLine = formatBasePreviewBuildLine(matchedBuildId, matchedBuildArtifactUrl);

  // 1. Successful OTA update published
  if (UPDATE_ID) {
    const isMismatch = Boolean(
      publishedRuntime && expectedRuntime && publishedRuntime !== expectedRuntime,
    );
    if (isMismatch) {
      const lines = [
        `### ⚠️ Over-The-Air (OTA) runtime version mismatch`,
        '',
        `- **Channel**: \`${UPDATE_CHANNEL || 'preview'}\``,
        `- **Published Runtime**: \`${publishedRuntime}\``,
        `- **Expected Runtime (Preview APK)**: \`${expectedRuntime}\``,
        `- **Update Group ID**: \`${UPDATE_ID}\``,
        basePreviewBuildLine,
        '',
        '⚠️ **Warning**: The published update targets a runtime version that does not match the native preview APK. Installed preview devices will not download this update.',
      ];
      if (commitShort) {
        lines.push('', `Commit \`${commitShort}\``);
      }
      return lines.filter((l) => l !== null).join('\n');
    }

    const lines = [
      `### 🚀 Over-The-Air (OTA) preview update published`,
      '',
      `- **Channel**: \`${UPDATE_CHANNEL || 'preview'}\``,
      runtimeVersion ? `- **Runtime Version**: \`${runtimeVersion}\`` : null,
      `- **Update Group ID**: \`${UPDATE_ID}\``,
      basePreviewBuildLine,
      '',
      'Devices running the preview build will automatically receive this update on next app launch, or you can check immediately via **Settings > About & Release Notes > Check for updates**.',
    ];
    const baseQrBlock = renderQrCodeBlock(matchedBuildArtifactUrl);
    if (baseQrBlock) {
      lines.push(
        '',
        '<details>',
        '<summary>Scan QR code to install matching base preview APK</summary>',
        '',
        baseQrBlock,
        '',
        `**[Download APK](${matchedBuildArtifactUrl})**`,
        '',
        '</details>',
      );
    }
    if (commitShort) {
      lines.push('', `Commit \`${commitShort}\``);
    }
    return lines.filter((l) => l !== null).join('\n');
  }

  // 2. Failed OTA update
  if (UPDATE_STATUS === 'failure') {
    const lines = [
      `### ❌ Over-The-Air (OTA) preview update failed`,
      '',
      WORKFLOW_URL ? `[Workflow run](${WORKFLOW_URL})` : null,
      runtimeVersion ? `- **Runtime Version**: \`${runtimeVersion}\`` : null,
    ];
    if (commitShort) {
      lines.push('', `Commit \`${commitShort}\``);
    }
    return lines.filter((l) => l !== null).join('\n');
  }

  // 3. Android APK build succeeded or failed
  const ok = BUILD_STATUS === 'success' && Boolean(buildId);
  const downloadUrl = buildArtifactUrl || WORKFLOW_URL || null;
  const apkQrBlock = ok ? renderQrCodeBlock(downloadUrl) : null;
  const version = APP_VERSION
    ? `v${APP_VERSION}${APP_BUILD_VERSION ? ` (${APP_BUILD_VERSION})` : ''}`
    : '';

  const failedLinks = [
    buildId
      ? `[Build logs](https://expo.dev/accounts/chris-tran/projects/synx/builds/${buildId})`
      : null,
    WORKFLOW_URL ? `[Workflow run](${WORKFLOW_URL})` : null,
  ].filter(Boolean);

  const lines = ok
    ? [
        `### 📱 Android preview build ready ${version}`.trim(),
        '',
        downloadUrl ? `**[Download APK](${downloadUrl})**` : null,
        apkQrBlock ? '' : null,
        apkQrBlock,
        '',
        apkQrBlock
          ? 'Scan the QR code above or open the link on your Android device to install the APK.'
          : 'Open the link above on your Android device to install the APK.',
      ]
    : [
        `### ❌ Android preview build ${BUILD_STATUS || 'failed'}`,
        '',
        failedLinks.length > 0 ? failedLinks.join(' · ') : null,
      ];

  if (runtimeVersion) {
    lines.push('', `- Native Runtime Fingerprint: \`${runtimeVersion}\``);
  }
  if (commitShort) {
    lines.push('', `Commit \`${commitShort}\``);
  }
  return lines.filter((l) => l !== null).join('\n');
}

async function main(env = process.env, deps = {}) {
  if (!hasAuthCredentials(env)) {
    console.warn(
      'Neither GitHub App credentials (SYNX_GITHUB_APP_ID / SYNX_GITHUB_APP_PRIVATE_KEY) nor GITHUB_TOKEN nor SYNX_GITHUB_COMMENT_TOKEN not set; skipping GitHub comment.',
    );
    return;
  }
  const commitSha = env.COMMIT_SHA;
  if (!commitSha) {
    console.warn('No commit SHA (manual run?); skipping GitHub comment.');
    return;
  }
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const fsImpl = deps.fsImpl || fs;
  const auth = await getInstallationToken(env, fetchImpl, fsImpl);
  if (!auth) {
    console.warn('GitHub credentials unavailable; skipping GitHub comment.');
    return;
  }
  const token = auth.token;
  let buildArtifactUrl = env.BUILD_ARTIFACT_URL;
  if (
    env.BUILD_STATUS === 'success' &&
    typeof env.BUILD_ID === 'string' &&
    env.BUILD_ID.trim() &&
    !isValidHttpUrl(buildArtifactUrl)
  ) {
    buildArtifactUrl = deriveR2ArtifactUrl(env.BUILD_ID, env.APP_VERSION, env);
  }
  let matchedBuildArtifactUrl = env.MATCHED_BUILD_ARTIFACT_URL;
  if (
    env.UPDATE_ID &&
    typeof env.MATCHED_BUILD_ID === 'string' &&
    env.MATCHED_BUILD_ID.trim() &&
    !isValidHttpUrl(matchedBuildArtifactUrl)
  ) {
    matchedBuildArtifactUrl = deriveR2ArtifactUrl(
      env.MATCHED_BUILD_ID,
      env.MATCHED_APP_VERSION || env.APP_VERSION,
      env,
    );
  }
  const pulls = await gh(`/commits/${commitSha}/pulls`, {}, env, token, fetchImpl);
  const pr = pulls.find((p) => p.merged_at) || pulls[0];
  const commentBody = body(env, {
    BUILD_ARTIFACT_URL: buildArtifactUrl,
    MATCHED_BUILD_ARTIFACT_URL: matchedBuildArtifactUrl,
  });
  if (pr) {
    const c = await gh(
      `/issues/${pr.number}/comments`,
      { method: 'POST', body: JSON.stringify({ body: commentBody }) },
      env,
      token,
      fetchImpl,
    );
    console.log(`Commented on pull request (${auth.source}): ${c.html_url}`);
  } else {
    const c = await gh(
      `/commits/${commitSha}/comments`,
      { method: 'POST', body: JSON.stringify({ body: commentBody }) },
      env,
      token,
      fetchImpl,
    );
    console.log(`Commented on commit (${auth.source}): ${c.html_url}`);
  }

  const publishedRuntime = parseUpdateRuntimeVersion(env.UPDATES_JSON);
  const expectedRuntime =
    env.MATCHED_RUNTIME_VERSION || env.FINGERPRINT_HASH || env.RUNTIME_VERSION;
  if (
    env.UPDATE_ID &&
    publishedRuntime &&
    expectedRuntime &&
    publishedRuntime !== expectedRuntime
  ) {
    throw new Error(
      `OTA update runtime mismatch: published=${publishedRuntime}, expected=${expectedRuntime}`,
    );
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  body,
  main,
  gh,
  parseUpdateRuntimeVersion,
  deriveR2ArtifactUrl,
  normalizePrivateKey,
  loadPrivateKey,
  createAppJwt,
  resolveInstallationId,
  getInstallationToken,
  INVALID_PRIVATE_KEY_CODE,
};

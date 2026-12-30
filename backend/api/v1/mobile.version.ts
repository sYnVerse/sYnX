import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import {
  resolveNativeUpdateConfig,
  checkNativeUpdateRequired,
  parseBuildNumber,
  type NativePlatformConfig,
  type NativeUpdateClientContext,
} from '@synx/shared';

function toStringEnvMap(rawEnv: Env): Record<string, string | undefined> {
  const record: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(rawEnv)) {
    if (typeof value === 'string') {
      record[key] = value;
    }
  }
  return record;
}

function tryGetEnv(context: unknown): Record<string, string | undefined> | null {
  try {
    const rawEnv = getCloudflareContext(context).env;
    return rawEnv ? toStringEnvMap(rawEnv) : null;
  } catch {
    return null;
  }
}

export async function loader({ request, context }: ApiRouteArgs) {
  const url = new URL(request.url);
  const platform =
    url.searchParams.get('platform') || request.headers.get('X-sYnX-Platform') || 'android';
  const appVersion =
    url.searchParams.get('version') || request.headers.get('X-sYnX-Client-Version') || null;
  const rawBuild =
    url.searchParams.get('build') ||
    url.searchParams.get('binaryVersion') ||
    request.headers.get('X-App-Build') ||
    request.headers.get('X-sYnX-Build-Number') ||
    request.headers.get('X-sYnX-Binary-Version') ||
    null;
  const buildVersion = parseBuildNumber(rawBuild);
  const runtimeVersion =
    url.searchParams.get('runtimeVersion') || request.headers.get('X-sYnX-Runtime-Version') || null;

  const env = tryGetEnv(context);
  const effectiveConfig: NativePlatformConfig = resolveNativeUpdateConfig(platform, env);

  const client: NativeUpdateClientContext = {
    platform,
    appVersion,
    buildVersion,
    runtimeVersion,
  };

  const channel = (
    url.searchParams.get('channel') ||
    request.headers.get('X-sYnX-Channel') ||
    ''
  ).toLowerCase();

  const rawEvaluation = checkNativeUpdateRequired(client, effectiveConfig);
  const evaluation =
    channel === 'development' ? { ...rawEvaluation, isBlocking: false } : rawEvaluation;

  const headers: Record<string, string> = {
    'Cache-Control': 'private, no-cache, no-store',
  };
  // Only set the required header for hard blocks. Optional updates are
  // communicated in the JSON body so clients do not escalate a soft prompt.
  if (evaluation.updateRequired && evaluation.isBlocking) {
    headers['X-sYnX-Native-Update-Required'] = '1';
    headers['X-sYnX-Native-Update-Url'] = evaluation.downloadUrl;
  }

  // Always 200 for 3.9.0 compatibility — outdated clients still get headers + JSON.
  return Response.json(
    {
      ...evaluation,
      current: {
        appVersion,
        buildVersion,
        runtimeVersion,
      },
      latest: {
        latestVersion: effectiveConfig.latestVersion,
        minVersion: effectiveConfig.minVersion,
        latestBuildVersion: effectiveConfig.latestBuildVersion,
        minBuildVersion: effectiveConfig.minBuildVersion,
        latestRuntimeVersion: effectiveConfig.latestRuntimeVersion,
        downloadUrl: effectiveConfig.downloadUrl,
        playStoreUrl: effectiveConfig.playStoreUrl ?? null,
        appStoreId: effectiveConfig.appStoreId ?? null,
        iosDownloadUrl: effectiveConfig.iosDownloadUrl ?? null,
        androidPackageId: effectiveConfig.androidPackageId ?? null,
        isBlocking: effectiveConfig.isBlocking ?? false,
      },
    },
    { headers },
  );
}

import * as Sentry from '@sentry/cloudflare';
import {
  RESTRICTIVE_DATA_COLLECTION,
  scrubBreadcrumb,
  scrubEvent,
  scrubSpan,
} from '@synx/shared/sentry-scrub';

declare const SYNX_SENTRY_RELEASE: string | undefined;

type SentryEnv = Env & {
  ALLOW_DEV_TEST_AUTH?: string;
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
};

const MCP_PATH_EXACT = /^\/mcp\/?$/;
const DEFAULT_PROD_SAMPLE_RATE = 0.1;
const FULL_SAMPLE_RATE = 1.0;

export const SYNX_CRON_MONITOR_SLUGS: Record<string, string> = {
  '* * * * *': 'synx-scheduled-minute',
};

export function resolveCronMonitorSlug(cron: string): string | undefined {
  return SYNX_CRON_MONITOR_SLUGS[cron];
}

function readBuildSentryRelease(): string | undefined {
  if (typeof SYNX_SENTRY_RELEASE !== 'string') return undefined;
  const trimmed = SYNX_SENTRY_RELEASE.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function resolveServerSentryRelease(
  env: Pick<SentryEnv, 'SENTRY_RELEASE' | 'CF_VERSION_METADATA'>,
  buildRelease: string | undefined = readBuildSentryRelease(),
): string | undefined {
  return env.SENTRY_RELEASE?.trim() || buildRelease?.trim() || env.CF_VERSION_METADATA?.id;
}

export interface TraceSamplingContext {
  name?: string;
  attributes?: Record<string, unknown>;
  normalizedRequest?: { url?: string };
  location?: { pathname?: string };
}

function extractPathname(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  if (raw.startsWith('/')) {
    const cut = raw.search(/[?#]/);
    return cut === -1 ? raw : raw.slice(0, cut);
  }
  try {
    return new URL(raw).pathname;
  } catch {
    return null;
  }
}

function extractPathFromSpanName(name: unknown): string | null {
  if (typeof name !== 'string' || name.length === 0) return null;
  const trimmed = name.trim();
  const spaceIndex = trimmed.indexOf(' ');
  const candidate = spaceIndex === -1 ? trimmed : trimmed.slice(spaceIndex + 1);
  return extractPathname(candidate);
}

function resolveRequestPathname(context: TraceSamplingContext): string | null {
  const attrs = context.attributes;
  const candidates = [
    extractPathname(context.normalizedRequest?.url),
    extractPathname(attrs?.['url.path']),
    extractPathname(attrs?.['http.target']),
    extractPathname(attrs?.['url.full']),
    extractPathname(context.location?.pathname),
    extractPathFromSpanName(context.name),
  ];
  return candidates.find((path) => path !== null) ?? null;
}

export function isMcpTraceContext(context: TraceSamplingContext): boolean {
  const pathname = resolveRequestPathname(context);
  return pathname !== null && MCP_PATH_EXACT.test(pathname);
}

export function createTracesSampler(environment: string) {
  const isDev = environment === 'development';
  return (context: TraceSamplingContext): number => {
    if (isDev) return FULL_SAMPLE_RATE;
    return isMcpTraceContext(context) ? FULL_SAMPLE_RATE : DEFAULT_PROD_SAMPLE_RATE;
  };
}

export function resolveServerSentryEnvironment(
  env: Pick<SentryEnv, 'SENTRY_ENVIRONMENT' | 'ALLOW_DEV_TEST_AUTH'>,
): string {
  const explicit = env.SENTRY_ENVIRONMENT?.trim();
  if (explicit) return explicit;
  if (env.ALLOW_DEV_TEST_AUTH === 'true') return 'e2e';
  return 'production';
}

export default Sentry.defineCloudflareOptions((env: SentryEnv) => {
  const environment = resolveServerSentryEnvironment(env);
  const release = resolveServerSentryRelease(env);

  return {
    dsn: env.SENTRY_DSN || undefined,
    enabled: Boolean(env.SENTRY_DSN),
    environment,
    ...(release ? { release } : {}),
    integrations: [
      Sentry.cronTriggersIntegration({
        monitorSlug: resolveCronMonitorSlug,
      }),
    ],
    tracesSampler: createTracesSampler(environment),
    dataCollection: RESTRICTIVE_DATA_COLLECTION,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSendSpan: scrubSpan,
    beforeSend: scrubEvent,
  };
});

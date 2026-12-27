import { defineCloudflareOptions } from "@sentry/cloudflare";
import {
  RESTRICTIVE_DATA_COLLECTION,
  scrubBreadcrumb,
  scrubEvent,
  scrubSpan,
} from "@synx/shared/sentry-scrub";

type SentryEnv = Env & {
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
};

const MCP_PATH_EXACT = /^\/mcp\/?$/;
const DEFAULT_PROD_SAMPLE_RATE = 0.1;
const FULL_SAMPLE_RATE = 1.0;

export interface TraceSamplingContext {
  name?: string;
  attributes?: Record<string, unknown>;
  normalizedRequest?: { url?: string };
  location?: { pathname?: string };
}

function extractPathname(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  if (raw.startsWith("/")) {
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
  if (typeof name !== "string" || name.length === 0) return null;
  const trimmed = name.trim();
  const spaceIndex = trimmed.indexOf(" ");
  const candidate = spaceIndex === -1 ? trimmed : trimmed.slice(spaceIndex + 1);
  return extractPathname(candidate);
}

function resolveRequestPathname(context: TraceSamplingContext): string | null {
  const attrs = context.attributes;
  const candidates = [
    extractPathname(context.normalizedRequest?.url),
    extractPathname(attrs?.["url.path"]),
    extractPathname(attrs?.["http.target"]),
    extractPathname(attrs?.["url.full"]),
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
  const isDev = environment === "development";
  return (context: TraceSamplingContext): number => {
    if (isDev) return FULL_SAMPLE_RATE;
    return isMcpTraceContext(context) ? FULL_SAMPLE_RATE : DEFAULT_PROD_SAMPLE_RATE;
  };
}

export default defineCloudflareOptions((env: SentryEnv) => {
  const environment = env.SENTRY_ENVIRONMENT || "production";
  const release = env.SENTRY_RELEASE || env.CF_VERSION_METADATA?.id;

  return {
    dsn: env.SENTRY_DSN || undefined,
    enabled: Boolean(env.SENTRY_DSN),
    environment,
    ...(release ? { release } : {}),
    tracesSampler: createTracesSampler(environment),
    dataCollection: RESTRICTIVE_DATA_COLLECTION,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSendSpan: scrubSpan,
    beforeSend: scrubEvent,
  };
});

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

export default defineCloudflareOptions((env: SentryEnv) => {
  const environment = env.SENTRY_ENVIRONMENT || "production";
  const isDev = environment === "development";
  const release = env.SENTRY_RELEASE || env.CF_VERSION_METADATA?.id;

  return {
    dsn: env.SENTRY_DSN || undefined,
    enabled: Boolean(env.SENTRY_DSN),
    environment,
    ...(release ? { release } : {}),
    tracesSampleRate: isDev ? 1.0 : 0.1,
    dataCollection: RESTRICTIVE_DATA_COLLECTION,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSendSpan: scrubSpan,
    beforeSend: scrubEvent,
  };
});

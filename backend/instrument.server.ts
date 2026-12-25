import { defineCloudflareOptions } from "@sentry/cloudflare";
import type { Breadcrumb, ErrorEvent, StreamedSpanJSON } from "@sentry/core";

type SentryEnv = Env & {
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
};

const SENSITIVE_KEY_PATTERN =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token|x-synx-client-id|x-guest-id|x-guest-session|access_?token|refresh_?token|id_?token|csrf_?token|session_?token|device_?token|token|client_?secret|secret|password|email|phone|phone_?number|webhook|webhook_?url|discord_?webhook|fcm_?.*|twilio_?.*|resend_?.*|firebase_?.*|title|text|content|description|note|notes|body|task|tasks|todo|todos|subtask|subtasks|item|items|list|list_?title|list_?name|checklist|comment|comments|payload|search|query)$/i;

const SENSITIVE_SPAN_ATTR_PREFIX_PATTERN =
  /^(http\.request\.header\.|http\.response\.header\.|http\.request\.body|http\.response\.body|http\.query|url\.query|url\.fragment|user\.|enduser\.|client\.address|network\.peer\.address|db\.statement\.parameters|db\.query\.parameter|db\.operation\.parameter)/i;

const SENSITIVE_BREADCRUMB_DATA_KEYS =
  /^(cookies|headers|request_?headers|response_?headers|body|data|request_?body|response_?body|query|query_?string|search|params|arguments|args|input|output|title|text|content|description|note|notes|task|tasks|todo|todos|list_?title|list_?name)$/i;

const URL_DATA_KEYS = /^(url|from|to|http\.url|url\.full|href)$/i;

const SENSITIVE_VALUE_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
];

function stripUrlQueryAndHash(raw: string): string {
  const queryIdx = raw.indexOf("?");
  const hashIdx = raw.indexOf("#");
  let end = raw.length;
  if (queryIdx !== -1 && queryIdx < end) end = queryIdx;
  if (hashIdx !== -1 && hashIdx < end) end = hashIdx;
  return raw.slice(0, end);
}

function scrubString(value: string): string {
  let out = value.replace(/https?:\/\/[^\s"'<>?#]+[?#][^\s"'<>]*/gi, (match) =>
    stripUrlQueryAndHash(match),
  );
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    out = out.replace(pattern, "[Filtered]");
  }
  return out;
}

function scrubSensitiveValue(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === "string") return scrubString(value);
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => scrubSensitiveValue(item, depth + 1));
  }

  const scrubbed: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      scrubbed[key] = "[Filtered]";
    } else if (URL_DATA_KEYS.test(key) && typeof entry === "string") {
      scrubbed[key] = scrubString(stripUrlQueryAndHash(entry));
    } else {
      scrubbed[key] = scrubSensitiveValue(entry, depth + 1);
    }
  }
  return scrubbed;
}

function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  const next: Breadcrumb = { ...breadcrumb };
  if (next.message) {
    next.message = scrubString(next.message);
  }
  if (next.data) {
    const cleanData: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(next.data)) {
      if (SENSITIVE_BREADCRUMB_DATA_KEYS.test(key) || SENSITIVE_KEY_PATTERN.test(key)) {
        cleanData[key] = "[Filtered]";
      } else if (URL_DATA_KEYS.test(key) && typeof entry === "string") {
        cleanData[key] = scrubString(stripUrlQueryAndHash(entry));
      } else {
        cleanData[key] = scrubSensitiveValue(entry);
      }
    }
    next.data = cleanData;
  }
  return next;
}

function scrubSpan(span: StreamedSpanJSON): StreamedSpanJSON {
  const nextAttributes: Record<string, unknown> = {};
  if (span.attributes) {
    for (const [key, value] of Object.entries(span.attributes)) {
      if (
        SENSITIVE_SPAN_ATTR_PREFIX_PATTERN.test(key) ||
        SENSITIVE_KEY_PATTERN.test(key)
      ) {
        continue;
      }
      if (URL_DATA_KEYS.test(key) && typeof value === "string") {
        nextAttributes[key] = scrubString(stripUrlQueryAndHash(value));
      } else if (typeof value === "string") {
        nextAttributes[key] = scrubString(value);
      } else {
        nextAttributes[key] = scrubSensitiveValue(value);
      }
    }
  }
  const cleanName = scrubString(span.name);
  return {
    ...span,
    name:
      cleanName.includes("?") || cleanName.includes("#")
        ? stripUrlQueryAndHash(cleanName)
        : cleanName,
    attributes: nextAttributes as StreamedSpanJSON["attributes"],
  };
}

function scrubEvent(event: ErrorEvent): ErrorEvent {
  delete event.user;

  if (event.message) {
    event.message = scrubString(event.message);
  }
  if (event.exception?.values) {
    event.exception.values = event.exception.values.map((ex) => ({
      ...ex,
      ...(ex.value ? { value: scrubString(ex.value) } : {}),
    }));
  }
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.query_string;
    delete event.request.headers;
    if (event.request.url) {
      event.request.url = scrubString(stripUrlQueryAndHash(event.request.url));
    }
  }
  if (event.extra) {
    event.extra = scrubSensitiveValue(event.extra) as Record<string, unknown>;
  }
  if (event.contexts) {
    event.contexts = scrubSensitiveValue(event.contexts) as typeof event.contexts;
  }
  if (event.tags) {
    event.tags = scrubSensitiveValue(event.tags) as typeof event.tags;
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
  }
  return event;
}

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
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSendSpan: scrubSpan,
    beforeSend: scrubEvent,
  };
});

/**
 * Shared, zero-dependency Sentry event/breadcrumb/span scrubbing helpers.
 *
 * Mirrored to `mobile/src/shared/sentry-scrub.ts` via
 * `node mobile/scripts/sync-shared.js`. Keep this module free of SDK imports
 * so backend (`@sentry/cloudflare`), web (`@sentry/react-router`), and mobile
 * (`@sentry/react-native`) can all share the exact same privacy baseline.
 */

const FILTERED = "[Filtered]";
const MAX_SCRUB_DEPTH = 6;

/**
 * Exhaustive Sentry v11 `dataCollection` config with all 11 categories disabled.
 * Used by backend (`@sentry/cloudflare`) and web (`@sentry/react-router`).
 * `@sentry/react-native@8.41.0` omits `dataCollection` and uses `sendDefaultPii: false`.
 */
export interface RestrictiveDataCollection {
  userInfo: false;
  cookies: false;
  httpHeaders: false;
  httpBodies: [];
  urlQueryParams: false;
  graphQL: { document: false; variables: false };
  genAI: { inputs: false; outputs: false };
  mcp: { inputs: false; outputs: false };
  databaseQueryData: false;
  queues: false;
  stackFrameVariables: false;
}

export const RESTRICTIVE_DATA_COLLECTION: RestrictiveDataCollection = {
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
};

const SENSITIVE_KEY_PATTERN =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token|x-synx-client-id|x-guest-id|x-guest-session|access_?token|refresh_?token|id_?token|csrf_?token|session_?token|device_?token|token|client_?secret|secret|password|email|phone|phone_?number|webhook|webhook_?url|discord_?webhook|fcm_?.*|twilio_?.*|resend_?.*|firebase_?.*|title|text|content|description|note|notes|body|task|tasks|todo|todos|subtask|subtasks|item|items|list|list_?title|list_?name|checklist|comment|comments|payload|search|query)$/i;

const SENSITIVE_SPAN_ATTR_PREFIX_PATTERN =
  /^(http\.request\.header\.|http\.response\.header\.|http\.request\.body|http\.response\.body|http\.query|url\.query|url\.fragment|user\.|enduser\.|client\.address|network\.peer\.address|db\.statement\.parameters|db\.query\.parameter|db\.operation\.parameter)/i;

const SENSITIVE_BREADCRUMB_DATA_KEYS =
  /^(cookies|headers|request_?headers|response_?headers|body|data|request_?body|response_?body|query|query_?string|search|params|arguments|args|input|output|title|text|content|description|note|notes|task|tasks|todo|todos|list_?title|list_?name)$/i;

const URL_DATA_KEYS = /^(url|from|to|http\.url|url\.full|href)$/i;

const INLINE_URL_QUERY_OR_HASH_PATTERN = /https?:\/\/[^\s"'<>?#]+[?#][^\s"'<>]*/gi;

const SENSITIVE_VALUE_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
];

export interface ScrubbableRequest {
  url?: string;
  cookies?: unknown;
  data?: unknown;
  query_string?: unknown;
  headers?: unknown;
  env?: unknown;
}

export interface ScrubbableExceptionValue {
  value?: string;
}

export interface ScrubbableBreadcrumb {
  message?: string;
  data?: Record<string, unknown>;
}

export interface ScrubbableSpan {
  name: string;
  attributes?: Record<string, unknown>;
}

export interface ScrubbableEvent {
  user?: unknown;
  message?: string;
  exception?: {
    values?: ScrubbableExceptionValue[];
  };
  request?: ScrubbableRequest;
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  breadcrumbs?: ScrubbableBreadcrumb[];
}

export function stripUrlQueryAndHash(raw: string): string {
  const queryIdx = raw.indexOf("?");
  const hashIdx = raw.indexOf("#");
  let end = raw.length;
  if (queryIdx !== -1 && queryIdx < end) end = queryIdx;
  if (hashIdx !== -1 && hashIdx < end) end = hashIdx;
  return raw.slice(0, end);
}

export function scrubString(value: string): string {
  let out = value.replace(INLINE_URL_QUERY_OR_HASH_PATTERN, stripUrlQueryAndHash);
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    out = out.replace(pattern, FILTERED);
  }
  return out;
}

function scrubUrlField(value: string): string {
  return scrubString(stripUrlQueryAndHash(value));
}

function isSensitiveKey(key: string, extraSensitiveKeys?: RegExp): boolean {
  return (
    SENSITIVE_KEY_PATTERN.test(key) ||
    Boolean(extraSensitiveKeys && extraSensitiveKeys.test(key))
  );
}

export function scrubValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return scrubString(value);
  if (typeof value !== "object") return value;
  if (depth > MAX_SCRUB_DEPTH) return FILTERED;
  if (Array.isArray(value)) {
    return value.map((item) => scrubValue(item, depth + 1));
  }
  return scrubRecord(value as Record<string, unknown>, depth + 1);
}

export function scrubRecord(
  record: Record<string, unknown>,
  depth = 0,
  extraSensitiveKeys?: RegExp,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (isSensitiveKey(key, extraSensitiveKeys)) {
      out[key] = FILTERED;
    } else if (URL_DATA_KEYS.test(key) && typeof entry === "string") {
      out[key] = scrubUrlField(entry);
    } else {
      out[key] = scrubValue(entry, depth);
    }
  }
  return out;
}

export function scrubRequest(request: ScrubbableRequest): void {
  delete request.cookies;
  delete request.data;
  delete request.query_string;
  delete request.headers;
  delete request.env;
  if (typeof request.url === "string") {
    request.url = scrubUrlField(request.url);
  }
}

export function scrubExceptionValues<T extends ScrubbableExceptionValue>(
  values: T[],
): T[] {
  return values.map((ex) =>
    ex.value ? { ...ex, value: scrubString(ex.value) } : ex,
  );
}

export function scrubContexts<T extends Record<string, unknown>>(contexts: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(contexts)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) continue;
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      out[key] = scrubRecord(entry as Record<string, unknown>, 1);
    } else {
      out[key] = scrubValue(entry, 1);
    }
  }
  return out as T;
}

export function scrubBreadcrumb<T extends ScrubbableBreadcrumb>(breadcrumb: T): T {
  const next: T = { ...breadcrumb };
  if (next.message) {
    next.message = scrubString(next.message);
  }
  if (next.data) {
    next.data = scrubRecord(next.data, 0, SENSITIVE_BREADCRUMB_DATA_KEYS);
  }
  return next;
}

function scrubSpanAttributes(
  attributes: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (SENSITIVE_SPAN_ATTR_PREFIX_PATTERN.test(key) || SENSITIVE_KEY_PATTERN.test(key)) {
      continue;
    }
    if (URL_DATA_KEYS.test(key) && typeof value === "string") {
      out[key] = scrubUrlField(value);
    } else {
      out[key] = scrubValue(value);
    }
  }
  return out;
}

export function scrubSpan<T extends ScrubbableSpan>(span: T): T {
  return {
    ...span,
    name: scrubString(span.name),
    attributes: span.attributes ? scrubSpanAttributes(span.attributes) : {},
  };
}

export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  delete event.user;

  if (event.message) {
    event.message = scrubString(event.message);
  }
  if (event.exception?.values) {
    event.exception.values = scrubExceptionValues(event.exception.values);
  }
  if (event.request) {
    scrubRequest(event.request);
  }
  if (event.extra) {
    event.extra = scrubRecord(event.extra);
  }
  if (event.contexts) {
    event.contexts = scrubContexts(event.contexts);
  }
  if (event.tags) {
    event.tags = scrubRecord(event.tags) as T["tags"];
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
  }
  return event;
}

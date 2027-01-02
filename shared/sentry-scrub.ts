/**
 * Shared, zero-dependency Sentry event/breadcrumb/span scrubbing helpers.
 *
 * Mirrored to `mobile/src/shared/sentry-scrub.ts` via
 * `node mobile/scripts/sync-shared.js`. Keep this module free of SDK imports
 * so backend (`@sentry/cloudflare`), web (`@sentry/react-router`), and mobile
 * (`@sentry/react-native`) can all share the exact same privacy baseline.
 */

const FILTERED = '[Filtered]';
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
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token|x-synx-client-id|x-guest-id|x-guest-session|access_?token|refresh_?token|id_?token|csrf_?token|session_?token|device_?token|token|client_?secret|secret|password|email|phone|phone_?number|webhook|webhook_?url|discord_?webhook|fcm_?.*|twilio_?.*|resend_?.*|firebase_?.*|title|text|content|description|note|notes|body|task|tasks|todo|todos|subtask|subtasks|item|items|list|list_?title|list_?name|checklist|comment|comments|payload|search|query|prompt|prompts|transcript|transcripts|image|images|image_?uri|model_?output|ai_?input|ai_?output|gen_?ai.*)$/i;

const SENSITIVE_SPAN_ATTR_PREFIX_PATTERN =
  /^(http\.request\.header\.|http\.response\.header\.|http\.request\.body|http\.response\.body|http\.query|url\.query|url\.fragment|user\.|enduser\.|client\.address|network\.peer\.address|db\.statement\.parameters|db\.query\.parameter|db\.operation\.parameter|mcp\.request\.argument|mcp\.tool\.result|mcp\.tool\.output|mcp\.prompt\.result|mcp\.resource\.uri|mcp\.logging\.message)/i;

const SENSITIVE_BREADCRUMB_DATA_KEYS =
  /^(cookies|headers|request_?headers|response_?headers|body|data|request_?body|response_?body|query|query_?string|search|params|arguments|args|input|output|title|text|content|description|note|notes|task|tasks|todo|todos|list_?title|list_?name|prompt|prompts|transcript|transcripts|image|images|image_?uri|model_?output|ai_?input|ai_?output)$/i;

const URL_DATA_KEYS = /^(url|from|to|http\.url|url\.full|href)$/i;

const INLINE_URL_QUERY_OR_HASH_PATTERN = /https?:\/\/[^\s"'<>?#]+[?#][^\s"'<>]*/gi;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object') return false;
  if (value === null) return false;
  return !Array.isArray(value);
}

function isUrlString(key: string, value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return URL_DATA_KEYS.test(key);
}

function clampCutIndex(current: number, candidate: number): number {
  if (candidate === -1) return current;
  return Math.min(current, candidate);
}

export function stripUrlQueryAndHash(raw: string): string {
  const afterQuery = clampCutIndex(raw.length, raw.indexOf('?'));
  const end = clampCutIndex(afterQuery, raw.indexOf('#'));
  return raw.slice(0, end);
}

export function scrubString(value: string): string {
  const withoutUrls = value.replace(INLINE_URL_QUERY_OR_HASH_PATTERN, stripUrlQueryAndHash);
  return SENSITIVE_VALUE_PATTERNS.reduce(
    (out, pattern) => out.replace(pattern, FILTERED),
    withoutUrls,
  );
}

function scrubOptionalString(value: string | undefined): string | undefined {
  return value ? scrubString(value) : value;
}

function scrubUrlField(value: string): string {
  return scrubString(stripUrlQueryAndHash(value));
}

function isSensitiveKey(key: string, extraSensitiveKeys?: RegExp): boolean {
  if (SENSITIVE_KEY_PATTERN.test(key)) return true;
  return Boolean(extraSensitiveKeys?.test(key));
}

export function scrubValue(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === 'string') return scrubString(value);
  if (typeof value !== 'object') return value;
  if (depth > MAX_SCRUB_DEPTH) return FILTERED;
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
  if (!isPlainObject(value)) return value;
  return scrubRecord(value, depth + 1);
}

function scrubRecordEntryValue(
  key: string,
  entry: unknown,
  depth: number,
  extraSensitiveKeys?: RegExp,
): unknown {
  if (isSensitiveKey(key, extraSensitiveKeys)) return FILTERED;
  if (isUrlString(key, entry)) return scrubUrlField(entry);
  return scrubValue(entry, depth);
}

export function scrubRecord(
  record: Record<string, unknown>,
  depth = 0,
  extraSensitiveKeys?: RegExp,
): Record<string, unknown> {
  const entries = Object.entries(record).map(([key, entry]) => [
    key,
    scrubRecordEntryValue(key, entry, depth, extraSensitiveKeys),
  ]);
  return Object.fromEntries(entries);
}

export function scrubRequest(request: ScrubbableRequest | undefined): void {
  if (!request) return;
  delete request.cookies;
  delete request.data;
  delete request.query_string;
  delete request.headers;
  delete request.env;
  if (typeof request.url === 'string') {
    request.url = scrubUrlField(request.url);
  }
}

export function scrubExceptionValues<T extends ScrubbableExceptionValue>(values: T[]): T[] {
  return values.map((ex) => (ex.value ? { ...ex, value: scrubString(ex.value) } : ex));
}

export function scrubContexts<T extends Record<string, unknown>>(contexts: T): T {
  const out = { ...contexts };
  for (const key of Object.keys(out)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      Reflect.deleteProperty(out, key);
    } else {
      const value = Reflect.get(out, key);
      const cleaned = isPlainObject(value) ? scrubRecord(value, 1) : scrubValue(value, 1);
      Reflect.set(out, key, cleaned);
    }
  }
  return out;
}

export function scrubBreadcrumb<T extends ScrubbableBreadcrumb>(breadcrumb: T): T {
  const next: T = { ...breadcrumb };
  next.message = scrubOptionalString(next.message);
  if (next.data) {
    next.data = scrubRecord(next.data, 0, SENSITIVE_BREADCRUMB_DATA_KEYS);
  }
  return next;
}

function isSensitiveSpanKey(key: string): boolean {
  if (SENSITIVE_SPAN_ATTR_PREFIX_PATTERN.test(key)) return true;
  return SENSITIVE_KEY_PATTERN.test(key);
}

function scrubSpanEntry(entry: [string, unknown]): [string, unknown] | null {
  const [key, value] = entry;
  if (isSensitiveSpanKey(key)) return null;
  const cleaned = isUrlString(key, value) ? scrubUrlField(value) : scrubValue(value);
  return [key, cleaned];
}

function scrubSpanAttributes(attributes: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(attributes)
    .map(scrubSpanEntry)
    .filter((entry): entry is [string, unknown] => entry !== null);
  return Object.fromEntries(entries);
}

export function scrubSpan<T extends ScrubbableSpan>(span: T): T {
  return {
    ...span,
    name: scrubString(span.name),
    attributes: span.attributes ? scrubSpanAttributes(span.attributes) : {},
  };
}

export function isValidSentryUserId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function scrubUser(user: unknown): { id: string } | undefined {
  if (!isPlainObject(user)) return undefined;
  const id = user.id;
  if (!isValidSentryUserId(id)) return undefined;
  return { id };
}

function scrubEventCollections(event: ScrubbableEvent): void {
  event.extra = event.extra ? scrubRecord(event.extra) : event.extra;
  event.contexts = event.contexts ? scrubContexts(event.contexts) : event.contexts;
  event.tags = event.tags ? scrubRecord(event.tags) : event.tags;
  event.breadcrumbs = event.breadcrumbs?.map(scrubBreadcrumb);
}

export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  const scrubbedUser = scrubUser(event.user);
  if (scrubbedUser) {
    event.user = scrubbedUser;
  } else {
    delete event.user;
  }
  event.message = scrubOptionalString(event.message);
  if (event.exception?.values) {
    event.exception.values = scrubExceptionValues(event.exception.values);
  }
  scrubRequest(event.request);
  scrubEventCollections(event);
  return event;
}

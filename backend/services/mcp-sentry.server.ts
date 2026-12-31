import * as Sentry from '@sentry/cloudflare';
import { isValidSentryUserId } from '@synx/shared/sentry-scrub';
import { sanitizeMcpClientId } from './auth.server';

const TRACKED_MCP_METHODS = new Set([
  'server/discover',
  'initialize',
  'ping',
  'tools/list',
  'tools/call',
]);

const MCP_PROTOCOL_VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SPAN_STATUS_ERROR = 2;

export type McpErrorReporter = (err: unknown) => void;

export interface McpSpanOptions {
  method: string;
  toolName?: string;
  clientId?: string | null;
  protocolVersion?: string | null;
  run: (reportError: McpErrorReporter) => Promise<Response>;
}

/**
 * Attaches the opaque sYnID user UUID to the current request's Sentry isolation
 * scope, or clears it (`null`) for unauthenticated / non-UUID callers.
 */
export function setMcpSentryUser(userId: string | null | undefined): void {
  Sentry.setUser(isValidSentryUserId(userId) ? { id: userId } : null);
}

/**
 * Returns true when the JSON-RPC method should emit an `mcp.server` span.
 * Restricting to known protocol methods prevents high-cardinality or untrusted
 * method strings from entering Sentry span names or attributes.
 */
export function isTrackedMcpMethod(method: string): boolean {
  return TRACKED_MCP_METHODS.has(method);
}

/**
 * Accepts only ISO-date MCP protocol versions (e.g. `2025-06-18`) so untrusted
 * `Mcp-Protocol-Version` headers can never inject arbitrary text into spans.
 */
export function sanitizeMcpProtocolVersion(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return MCP_PROTOCOL_VERSION_PATTERN.test(trimmed) ? trimmed : null;
}

export function buildMcpSpanName(method: string, toolName?: string): string {
  if (method === 'tools/call' && toolName) {
    return `tools/call ${toolName}`;
  }
  return method;
}

export function buildMcpSpanAttributes(
  options: Omit<McpSpanOptions, 'run'>,
): Record<string, string> {
  const attributes: Record<string, string> = {
    'mcp.method.name': options.method,
    'mcp.transport': 'http',
    'network.transport': 'tcp',
  };

  if (options.method === 'tools/call' && options.toolName) {
    attributes['mcp.tool.name'] = options.toolName;
  }

  const safeClientId = sanitizeMcpClientId(options.clientId);
  if (safeClientId) {
    attributes['mcp.client.id'] = safeClientId;
  }

  const safeProtocolVersion = sanitizeMcpProtocolVersion(options.protocolVersion);
  if (safeProtocolVersion) {
    attributes['mcp.protocol.version'] = safeProtocolVersion;
  }

  return attributes;
}

function recordMcpSpanError(
  span: { setStatus: (status: { code: 2; message: string }) => unknown } | undefined,
  err: unknown,
): void {
  span?.setStatus({ code: SPAN_STATUS_ERROR, message: 'internal_error' });
  Sentry.captureException(err);
}

/**
 * Wraps MCP JSON-RPC dispatch in a manual Sentry `mcp.server` span with safe,
 * non-PII attributes only. Never attaches tool arguments, outputs, user task or
 * list content, or bearer tokens.
 */
export async function runWithMcpSpan(options: McpSpanOptions): Promise<Response> {
  const name = buildMcpSpanName(options.method, options.toolName);
  const attributes = buildMcpSpanAttributes(options);

  return Sentry.startSpan({ op: 'mcp.server', name, attributes }, async (span) => {
    let reported = false;
    const reportError: McpErrorReporter = (err: unknown): void => {
      reported = true;
      recordMcpSpanError(span, err);
    };

    try {
      return await options.run(reportError);
    } catch (err) {
      if (!reported) {
        reportError(err);
      }
      throw err;
    }
  });
}

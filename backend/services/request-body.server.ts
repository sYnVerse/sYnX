import * as v from "valibot";

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ParseJsonBodyResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: Response };

export interface ParseJsonBodyOptions {
  allowEmpty?: boolean;
}

export type ReadRequestBodyResult =
  | { ok: true; text: string }
  | { ok: false; tooLarge: boolean };

/**
 * Reads a request body as UTF-8 text while enforcing a strict maximum byte size.
 * Rejects oversized `Content-Length` headers immediately and also tracks streamed
 * byte length so chunked or spoofed headers cannot bypass the limit.
 */
export async function readRequestBodyWithLimit(
  request: Request,
  maxBytes: number
): Promise<ReadRequestBodyResult> {
  const limit = Math.max(0, Math.floor(maxBytes));
  const rawContentLength = request.headers.get("Content-Length");
  if (rawContentLength !== null) {
    const parsedLength = Number(rawContentLength.trim());
    if (Number.isFinite(parsedLength) && parsedLength > limit) {
      return { ok: false, tooLarge: true };
    }
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > limit) {
        try {
          await reader.cancel();
        } catch {
          // Best-effort cancellation when aborting oversized uploads
        }
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, tooLarge: false };
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: new TextDecoder().decode(combined) };
}

const OBJECT_SCHEMA_TYPES = new Set([
  "object",
  "strict_object",
  "loose_object",
  "object_with_rest",
]);

/**
 * Formats Valibot validation issues into a backwards-compatible 400 JSON
 * response containing both a readable `error` string and structured `issues`.
 */
export function validationErrorResponse(
  issues: readonly [v.BaseIssue<unknown>, ...v.BaseIssue<unknown>[]]
): Response {
  const formatted: ValidationIssue[] = issues.map((issue) => ({
    path: v.getDotPath(issue) ?? "",
    message: issue.message,
  }));
  return Response.json(
    {
      error: formatted[0]?.message || "Invalid request body",
      issues: formatted,
    },
    { status: 400 }
  );
}

/**
 * Reads and parses a JSON request body and validates it against a Valibot schema.
 *
 * - Malformed JSON returns 400 `{ error: "Invalid JSON body" }`.
 * - Valibot validation failures return 400 `{ error, issues: [{ path, message }] }`.
 * - When `options.allowEmpty` is true, an empty/whitespace body validates `{}`.
 */
export async function parseJsonBody<
  TSchema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>,
>(
  request: Request,
  schema: TSchema,
  options?: ParseJsonBodyOptions
): Promise<ParseJsonBodyResult<v.InferOutput<TSchema>>> {
  let rawBody: unknown;
  try {
    if (options?.allowEmpty) {
      const rawText = await request.text();
      rawBody = rawText.trim().length === 0 ? {} : JSON.parse(rawText);
    } else {
      rawBody = await request.json();
    }
  } catch {
    return {
      ok: false,
      response: Response.json({ error: "Invalid JSON body" }, { status: 400 }),
    };
  }

  if (
    Array.isArray(rawBody) &&
    "type" in schema &&
    typeof schema.type === "string" &&
    OBJECT_SCHEMA_TYPES.has(schema.type)
  ) {
    const message = "Invalid type: Expected Object but received Array";
    return {
      ok: false,
      response: Response.json(
        {
          error: message,
          issues: [{ path: "", message }],
        },
        { status: 400 }
      ),
    };
  }

  const parsed = v.safeParse(schema, rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      response: validationErrorResponse(parsed.issues),
    };
  }

  return { ok: true, data: parsed.output };
}

/**
 * Logs an unexpected server or D1 error and returns a generic 500 JSON response
 * without leaking internal error details to clients.
 */
export function internalServerError(scope: string, message: string, err: unknown): Response {
  console.error(`[${scope}] ${message}:`, err);
  return Response.json({ error: "Internal server error" }, { status: 500 });
}

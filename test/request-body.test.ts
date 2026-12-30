import { describe, it, expect, vi, afterEach } from 'vitest';
import * as v from 'valibot';
import { internalServerError, parseJsonBody } from '../backend/services/request-body.server';

const SampleSchema = v.object({
  title: v.pipe(v.string(), v.minLength(1, 'Title is required')),
  nested: v.optional(
    v.object({
      count: v.pipe(v.number(), v.minValue(1, 'Count must be at least 1')),
    }),
  ),
  tags: v.optional(v.array(v.pipe(v.string(), v.minLength(1, 'Tag cannot be empty')))),
});

const OptionalSchema = v.object({
  note: v.optional(v.string()),
});

function makeJsonRequest(body: string | undefined, method = 'POST'): Request {
  return new Request('https://synx.test/api/v1/example', {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body } : {}),
  });
}

describe('parseJsonBody', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses and returns validated data for valid JSON', async () => {
    const req = makeJsonRequest(JSON.stringify({ title: 'Buy milk', nested: { count: 2 } }));
    const res = await parseJsonBody(req, SampleSchema);

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('Expected ok result');
    expect(res.data).toEqual({ title: 'Buy milk', nested: { count: 2 } });
  });

  it("returns 400 with { error: 'Invalid JSON body' } for malformed JSON or empty body by default", async () => {
    for (const raw of ['{bad json', '', '   ']) {
      const res = await parseJsonBody(makeJsonRequest(raw), SampleSchema);
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error('Expected error result');
      expect(res.response.status).toBe(400);
      expect(await res.response.json()).toEqual({ error: 'Invalid JSON body' });
    }
  });

  it('returns 400 with readable error and structured dot-path issues on Valibot failure', async () => {
    const req = makeJsonRequest(
      JSON.stringify({
        title: '',
        nested: { count: 0 },
        tags: ['ok', ''],
      }),
    );
    const res = await parseJsonBody(req, SampleSchema);

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('Expected error result');
    expect(res.response.status).toBe(400);
    const body = await res.response.json<{
      error: string;
      issues: Array<{ path: string; message: string }>;
    }>();
    expect(body.error).toBe('Title is required');
    expect(body.issues).toEqual([
      { path: 'title', message: 'Title is required' },
      { path: 'nested.count', message: 'Count must be at least 1' },
      { path: 'tags.1', message: 'Tag cannot be empty' },
    ]);
  });

  it('uses empty string path for root-level validation issues and rejects arrays for all object schema variants', async () => {
    const objectSchemas = [
      OptionalSchema,
      v.strictObject({ note: v.optional(v.string()) }),
      v.looseObject({ note: v.optional(v.string()) }),
      v.objectWithRest({ note: v.optional(v.string()) }, v.string()),
    ];

    for (const schema of objectSchemas) {
      for (const payload of ['not-an-object', ['not', 'an', 'object']]) {
        const req = makeJsonRequest(JSON.stringify(payload));
        const res = await parseJsonBody(req, schema);

        expect(res.ok).toBe(false);
        if (res.ok) throw new Error('Expected error result');
        expect(res.response.status).toBe(400);
        const body = await res.response.json<{
          error: string;
          issues: Array<{ path: string; message: string }>;
        }>();
        expect(typeof body.error).toBe('string');
        expect(body.error.length).toBeGreaterThan(0);
        expect(body.issues).toHaveLength(1);
        expect(body.issues[0].path).toBe('');
      }
    }
  });

  it('supports allowEmpty: true for empty and whitespace bodies while rejecting malformed non-empty bodies', async () => {
    const emptyReq = makeJsonRequest(undefined);
    const emptyRes = await parseJsonBody(emptyReq, OptionalSchema, { allowEmpty: true });
    expect(emptyRes.ok).toBe(true);
    if (!emptyRes.ok) throw new Error('Expected ok result');
    expect(emptyRes.data).toEqual({});

    const whitespaceReq = makeJsonRequest('  \n\t ');
    const whitespaceRes = await parseJsonBody(whitespaceReq, OptionalSchema, { allowEmpty: true });
    expect(whitespaceRes.ok).toBe(true);
    if (!whitespaceRes.ok) throw new Error('Expected ok result');
    expect(whitespaceRes.data).toEqual({});

    const requiredWithEmpty = await parseJsonBody(makeJsonRequest(''), SampleSchema, {
      allowEmpty: true,
    });
    expect(requiredWithEmpty.ok).toBe(false);
    if (requiredWithEmpty.ok) throw new Error('Expected error result');
    expect(requiredWithEmpty.response.status).toBe(400);
    const payload = await requiredWithEmpty.response.json<{
      error: string;
      issues: Array<{ path: string; message: string }>;
    }>();
    expect(payload.issues[0]?.path).toBe('title');

    const malformedReq = makeJsonRequest('{not-json');
    const malformedRes = await parseJsonBody(malformedReq, OptionalSchema, { allowEmpty: true });
    expect(malformedRes.ok).toBe(false);
    if (malformedRes.ok) throw new Error('Expected error result');
    expect(malformedRes.response.status).toBe(400);
    expect(await malformedRes.response.json()).toEqual({ error: 'Invalid JSON body' });

    const validNonEmpty = await parseJsonBody(
      makeJsonRequest(JSON.stringify({ note: 'hello' })),
      OptionalSchema,
      { allowEmpty: true },
    );
    expect(validNonEmpty.ok).toBe(true);
    if (!validNonEmpty.ok) throw new Error('Expected ok result');
    expect(validNonEmpty.data).toEqual({ note: 'hello' });
  });

  it('logs unexpected errors in internalServerError and returns generic 500', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = internalServerError('test-scope', 'Query failed', new Error('D1_ERROR: secret'));

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal server error' });
  });
});

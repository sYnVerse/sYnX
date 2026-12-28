const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
});

interface HtmlCharCursor {
  text: string;
  pos: number;
}

interface TextSpanBounds {
  text: string;
  start: number;
  minBound: number;
}

function decodeCodePoint(spec: { code: number; fallback: string }): string {
  return Number.isFinite(spec.code) && spec.code > 0 && spec.code < 0x110000
    ? String.fromCodePoint(spec.code)
    : spec.fallback;
}

export function decodeHtmlEntities(raw: string): string {
  return raw.replace(
    /&(amp|quot|apos|lt|gt|nbsp|#(\d+)|#x([0-9a-f]+));/gi,
    (match, name: string, dec?: string, hex?: string) => {
      if (dec !== undefined) return decodeCodePoint({ code: Number(dec), fallback: match });
      if (hex !== undefined) return decodeCodePoint({ code: parseInt(hex, 16), fallback: match });
      const lower = name.toLowerCase();
      return Object.hasOwn(NAMED_HTML_ENTITIES, lower) ? NAMED_HTML_ENTITIES[lower] : match;
    },
  );
}

export function cleanDecodedHtmlText(raw: string): string {
  return decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim();
}

interface CharCodeSpec {
  code: number;
}

export function isHtmlWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function isAttrNameBoundary(spec: CharCodeSpec): boolean {
  return spec.code === 0 || isHtmlWhitespace(spec.code) || spec.code === 47 || spec.code === 60;
}

function isQuoteCode(spec: CharCodeSpec): boolean {
  return spec.code === 34 || spec.code === 39;
}

function isAttrValueStop(spec: CharCodeSpec): boolean {
  return isHtmlWhitespace(spec.code) || spec.code === 47;
}

function isAttrNameStop(spec: CharCodeSpec): boolean {
  return isHtmlWhitespace(spec.code) || spec.code === 61 || spec.code === 62 || spec.code === 47;
}

function skipQuotedSpan(cursor: HtmlCharCursor): number | null {
  const endQuote = cursor.text.indexOf(cursor.text[cursor.pos], cursor.pos + 1);
  return endQuote === -1 ? null : endQuote + 1;
}

function stepTagNameOrValue(cursor: HtmlCharCursor): number | 'stop' | null {
  const code = cursor.text.charCodeAt(cursor.pos);
  if (isAttrValueStop({ code })) return 'stop';
  if (!isQuoteCode({ code })) return cursor.pos + 1;
  return skipQuotedSpan(cursor);
}

function skipTagNameOrValue(cursor: HtmlCharCursor): number | null {
  let pos = cursor.pos;
  while (pos < cursor.text.length) {
    const next = stepTagNameOrValue({ text: cursor.text, pos });
    if (next === 'stop') return pos;
    if (next === null) return null;
    pos = next;
  }
  return pos;
}

function skipWhitespaceAndSlashes(cursor: HtmlCharCursor): number {
  let pos = cursor.pos;
  while (pos < cursor.text.length && isAttrValueStop({ code: cursor.text.charCodeAt(pos) })) {
    pos++;
  }
  return pos;
}

function skipWhitespace(cursor: HtmlCharCursor): number {
  let pos = cursor.pos;
  while (pos < cursor.text.length && isHtmlWhitespace(cursor.text.charCodeAt(pos))) {
    pos++;
  }
  return pos;
}

function readAttrName(cursor: HtmlCharCursor): { name: string; next: number } {
  let pos = cursor.pos;
  while (pos < cursor.text.length && !isAttrNameStop({ code: cursor.text.charCodeAt(pos) })) {
    pos++;
  }
  return { name: cursor.text.slice(cursor.pos, pos), next: pos };
}

interface TagScanContext {
  tag: string;
  lowerTag: string;
  names: readonly string[];
}

interface TagCursorState {
  ctx: TagScanContext;
  cursor: number;
}

function readUnquotedAttrValue(state: TagCursorState): { value: string; next: number } {
  let pos = state.cursor;
  while (pos < state.ctx.lowerTag.length) {
    const ch = state.ctx.lowerTag.charCodeAt(pos);
    if (isHtmlWhitespace(ch) || ch === 62) break;
    pos++;
  }
  return { value: state.ctx.tag.slice(state.cursor, pos), next: pos };
}

function readAttrValue(state: TagCursorState): { value: string; next: number } | null {
  if (!isQuoteCode({ code: state.ctx.lowerTag.charCodeAt(state.cursor) })) {
    return readUnquotedAttrValue(state);
  }
  const endQuote = state.ctx.tag.indexOf(state.ctx.tag[state.cursor], state.cursor + 1);
  return endQuote === -1
    ? null
    : { value: state.ctx.tag.slice(state.cursor + 1, endQuote), next: endQuote + 1 };
}

interface AttrStepResult {
  done: boolean;
  value: string | null;
  nextCursor: number;
}

interface TagAttrEnd {
  ctx: TagScanContext;
  name: string;
  eqPos: number;
}

function finishTagAttribute(end: TagAttrEnd): AttrStepResult {
  const valueStart = skipWhitespace({ text: end.ctx.lowerTag, pos: end.eqPos + 1 });
  if (valueStart >= end.ctx.lowerTag.length)
    return { done: true, value: null, nextCursor: valueStart };
  const parsed = readAttrValue({ ctx: end.ctx, cursor: valueStart });
  if (!parsed) return { done: true, value: null, nextCursor: valueStart };
  if (end.ctx.names.includes(end.name))
    return { done: true, value: parsed.value, nextCursor: parsed.next };
  return { done: false, value: null, nextCursor: parsed.next };
}

function readNextTagAttribute(state: TagCursorState): AttrStepResult {
  const afterSkip = skipTagNameOrValue({ text: state.ctx.lowerTag, pos: state.cursor });
  if (afterSkip === null) return { done: true, value: null, nextCursor: state.cursor };
  const nameStart = skipWhitespaceAndSlashes({ text: state.ctx.lowerTag, pos: afterSkip });
  if (nameStart >= state.ctx.lowerTag.length || state.ctx.lowerTag.charCodeAt(nameStart) === 62) {
    return { done: true, value: null, nextCursor: nameStart };
  }

  const { name, next: afterName } = readAttrName({ text: state.ctx.lowerTag, pos: nameStart });
  if (!name) return { done: false, value: null, nextCursor: afterName + 1 };

  const eqPos = skipWhitespace({ text: state.ctx.lowerTag, pos: afterName });
  if (eqPos >= state.ctx.lowerTag.length || state.ctx.lowerTag.charCodeAt(eqPos) !== 61) {
    return { done: false, value: null, nextCursor: eqPos };
  }
  return finishTagAttribute({ ctx: state.ctx, name, eqPos });
}

/**
 * Linear-time HTML attribute reader (zero regex backtracking).
 * Looks up the first matching attribute name in a single opening tag slice.
 */
export function getHtmlAttribute(
  tag: string,
  lowerTag: string,
  names: readonly string[],
): string | null {
  const ctx: TagScanContext = { tag, lowerTag, names };
  let cursor = 0;
  while (cursor < lowerTag.length) {
    const step = readNextTagAttribute({ ctx, cursor });
    if (step.done) return step.value;
    cursor = step.nextCursor;
  }
  return null;
}

export function hasClassToken(classValue: string | null, token: string): boolean {
  if (!classValue) return false;
  const lower = classValue.toLowerCase();
  let start = 0;
  while (start < lower.length) {
    start = skipWhitespace({ text: lower, pos: start });
    if (start >= lower.length) break;
    let end = start;
    while (end < lower.length && !isHtmlWhitespace(lower.charCodeAt(end))) end++;
    if (end - start === token.length && lower.slice(start, end) === token) {
      return true;
    }
    start = end;
  }
  return false;
}

function skipWhitespaceBackward(bounds: TextSpanBounds): number {
  let pos = bounds.start;
  while (pos >= bounds.minBound && isHtmlWhitespace(bounds.text.charCodeAt(pos))) pos--;
  return pos;
}

function hasIdKeywordAtEnd(bounds: TextSpanBounds): boolean {
  if (bounds.start - 1 < bounds.minBound) return false;
  const isId =
    bounds.text.charCodeAt(bounds.start) === 100 &&
    bounds.text.charCodeAt(bounds.start - 1) === 105;
  if (!isId) return false;
  const before = bounds.start - 2 >= 0 ? bounds.text.charCodeAt(bounds.start - 2) : 0;
  return isAttrNameBoundary({ code: before });
}

export function matchesIdAttrValue(lower: string, valueStart: number, minBound: number): boolean {
  if (valueStart <= minBound) return false;
  if (!isQuoteCode({ code: lower.charCodeAt(valueStart - 1) })) return false;
  const eqPos = skipWhitespaceBackward({ text: lower, start: valueStart - 2, minBound });
  if (eqPos < minBound || lower.charCodeAt(eqPos) !== 61) return false;
  const idEnd = skipWhitespaceBackward({ text: lower, start: eqPos - 1, minBound });
  return hasIdKeywordAtEnd({ text: lower, start: idEnd, minBound });
}

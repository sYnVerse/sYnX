const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: " ",
});

export function decodeHtmlEntities(raw: string): string {
  return raw.replace(
    /&(amp|quot|apos|lt|gt|nbsp|#(\d+)|#x([0-9a-f]+));/gi,
    (match, name: string, dec?: string, hex?: string) => {
      if (dec !== undefined) return decodeCodePoint(Number(dec), match);
      if (hex !== undefined) return decodeCodePoint(parseInt(hex, 16), match);
      const lower = name.toLowerCase();
      return Object.hasOwn(NAMED_HTML_ENTITIES, lower)
        ? NAMED_HTML_ENTITIES[lower]
        : match;
    }
  );
}

function decodeCodePoint(code: number, fallback: string): string {
  return Number.isFinite(code) && code > 0 && code < 0x110000
    ? String.fromCodePoint(code)
    : fallback;
}

export function cleanDecodedHtmlText(raw: string): string {
  return decodeHtmlEntities(raw).replace(/\s+/g, " ").trim();
}

export function isHtmlWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function isAttrNameBoundary(code: number): boolean {
  return code === 0 || isHtmlWhitespace(code) || code === 47 || code === 60;
}

function isQuoteCode(code: number): boolean {
  return code === 34 || code === 39;
}

function skipTagNameOrValue(lowerTag: string, cursor: number): number | null {
  const len = lowerTag.length;
  let pos = cursor;
  while (pos < len) {
    const ch = lowerTag.charCodeAt(pos);
    if (isHtmlWhitespace(ch) || ch === 47) break;
    if (isQuoteCode(ch)) {
      const endQuote = lowerTag.indexOf(lowerTag[pos], pos + 1);
      if (endQuote === -1) return null;
      pos = endQuote + 1;
      continue;
    }
    pos++;
  }
  return pos;
}

function skipWhitespaceAndSlashes(lowerTag: string, cursor: number): number {
  let pos = cursor;
  while (pos < lowerTag.length) {
    const ch = lowerTag.charCodeAt(pos);
    if (!isHtmlWhitespace(ch) && ch !== 47) break;
    pos++;
  }
  return pos;
}

function skipWhitespace(lowerTag: string, cursor: number): number {
  let pos = cursor;
  while (pos < lowerTag.length && isHtmlWhitespace(lowerTag.charCodeAt(pos))) {
    pos++;
  }
  return pos;
}

function readAttrName(lowerTag: string, cursor: number): { name: string; next: number } {
  let pos = cursor;
  while (pos < lowerTag.length) {
    const ch = lowerTag.charCodeAt(pos);
    if (isHtmlWhitespace(ch) || ch === 61 || ch === 62 || ch === 47) break;
    pos++;
  }
  return { name: lowerTag.slice(cursor, pos), next: pos };
}

function readAttrValue(tag: string, lowerTag: string, cursor: number): { value: string; next: number } | null {
  const quoteCode = lowerTag.charCodeAt(cursor);
  if (isQuoteCode(quoteCode)) {
    const endQuote = tag.indexOf(tag[cursor], cursor + 1);
    if (endQuote === -1) return null;
    return { value: tag.slice(cursor + 1, endQuote), next: endQuote + 1 };
  }
  let pos = cursor;
  while (pos < lowerTag.length) {
    const ch = lowerTag.charCodeAt(pos);
    if (isHtmlWhitespace(ch) || ch === 62) break;
    pos++;
  }
  return { value: tag.slice(cursor, pos), next: pos };
}

/**
 * Linear-time HTML attribute reader (zero regex backtracking).
 * Looks up the first matching attribute name in a single opening tag slice.
 */
export function getHtmlAttribute(
  tag: string,
  lowerTag: string,
  names: readonly string[]
): string | null {
  let cursor = 0;
  while (cursor < lowerTag.length) {
    const afterSkip = skipTagNameOrValue(lowerTag, cursor);
    if (afterSkip === null) return null;
    cursor = skipWhitespaceAndSlashes(lowerTag, afterSkip);
    if (cursor >= lowerTag.length || lowerTag.charCodeAt(cursor) === 62) break;

    const { name, next: afterName } = readAttrName(lowerTag, cursor);
    if (!name) {
      cursor = afterName + 1;
      continue;
    }

    cursor = skipWhitespace(lowerTag, afterName);
    if (cursor >= lowerTag.length || lowerTag.charCodeAt(cursor) !== 61) continue;
    cursor = skipWhitespace(lowerTag, cursor + 1);
    if (cursor >= lowerTag.length) return null;

    const parsed = readAttrValue(tag, lowerTag, cursor);
    if (!parsed) return null;
    if (names.includes(name)) return parsed.value;
    cursor = parsed.next;
  }
  return null;
}

export function hasClassToken(classValue: string | null, token: string): boolean {
  if (!classValue) return false;
  const lower = classValue.toLowerCase();
  let start = 0;
  while (start < lower.length) {
    start = skipWhitespace(lower, start);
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

export function matchesIdAttrValue(lower: string, valueStart: number, minBound: number): boolean {
  if (valueStart <= minBound) return false;
  if (!isQuoteCode(lower.charCodeAt(valueStart - 1))) return false;

  let pos = valueStart - 2;
  while (pos >= minBound && isHtmlWhitespace(lower.charCodeAt(pos))) pos--;
  if (pos < minBound || lower.charCodeAt(pos) !== 61) return false;
  pos--;
  while (pos >= minBound && isHtmlWhitespace(lower.charCodeAt(pos))) pos--;
  if (pos - 1 < minBound) return false;
  if (lower.charCodeAt(pos) !== 100 || lower.charCodeAt(pos - 1) !== 105) return false;
  const before = pos - 2 >= 0 ? lower.charCodeAt(pos - 2) : 0;
  return isAttrNameBoundary(before);
}

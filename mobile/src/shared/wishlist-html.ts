/**
 * Pure HTML / OpenGraph / JSON-LD / Amazon product metadata parser for Wishlist Mode (#489).
 * Shared across Cloudflare Worker backend and React Native mobile client-side fallback.
 */

import { parseSafeHttpsUrl } from "./wishlist-store";
import { formatWishlistPrice } from "./wishlist-url";

export const MAX_NOTES_SNIPPET = 240;

export const CHALLENGE_TITLE_PATTERNS: readonly RegExp[] = [
  /^robot check$/i,
  /sorry!?\s*something went wrong/i,
  /^amazon(?:\.[a-z.]+)?$/i,
  /^access denied$/i,
  /^just a moment\.{0,3}$/i,
  /attention required/i,
  /verify you are human/i,
  /pardon our interruption/i,
  /^cloudflare$/i,
  /^security check$/i,
  /^captcha$/i,
  /^bot detection$/i,
  /^request blocked$/i,
];

/**
 * Returns true if an HTML `<title>` / `og:title` matches known bot-block / CAPTCHA pages.
 */
export function isChallengePageTitle(title: string | null | undefined): boolean {
  if (!title) return false;
  const cleaned = title.trim().replace(/\s+/g, " ");
  if (!cleaned) return false;
  return CHALLENGE_TITLE_PATTERNS.some((re) => re.test(cleaned));
}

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
      if (dec !== undefined) {
        const code = Number(dec);
        return Number.isFinite(code) && code > 0 && code < 0x110000
          ? String.fromCodePoint(code)
          : match;
      }
      if (hex !== undefined) {
        const code = parseInt(hex, 16);
        return Number.isFinite(code) && code > 0 && code < 0x110000
          ? String.fromCodePoint(code)
          : match;
      }
      const lower = name.toLowerCase();
      return Object.hasOwn(NAMED_HTML_ENTITIES, lower)
        ? NAMED_HTML_ENTITIES[lower]
        : match;
    }
  );
}

function isHtmlWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function isAttrNameBoundary(code: number): boolean {
  return code === 0 || isHtmlWhitespace(code) || code === 47 || code === 60; // \0, ws, '/', '<'
}

/**
 * Linear-time HTML attribute reader (zero regex backtracking).
 * Looks up the first matching attribute name in a single opening tag slice.
 */
function getHtmlAttribute(tag: string, lowerTag: string, names: readonly string[]): string | null {
  let cursor = 0;
  const len = lowerTag.length;

  while (cursor < len) {
    // Advance to the start of the next attribute name (after whitespace or '/')
    while (cursor < len && !isHtmlWhitespace(lowerTag.charCodeAt(cursor)) && lowerTag.charCodeAt(cursor) !== 47) {
      // Skip quoted attribute values so we don't match fake attributes inside quotes
      const ch = lowerTag.charCodeAt(cursor);
      if (ch === 34 || ch === 39) {
        const endQuote = lowerTag.indexOf(lowerTag[cursor], cursor + 1);
        if (endQuote === -1) return null;
        cursor = endQuote + 1;
        continue;
      }
      cursor++;
    }
    while (cursor < len && (isHtmlWhitespace(lowerTag.charCodeAt(cursor)) || lowerTag.charCodeAt(cursor) === 47)) {
      cursor++;
    }
    if (cursor >= len || lowerTag.charCodeAt(cursor) === 62) break; // '>'

    const nameStart = cursor;
    while (
      cursor < len &&
      !isHtmlWhitespace(lowerTag.charCodeAt(cursor)) &&
      lowerTag.charCodeAt(cursor) !== 61 && // '='
      lowerTag.charCodeAt(cursor) !== 62 && // '>'
      lowerTag.charCodeAt(cursor) !== 47 // '/'
    ) {
      cursor++;
    }
    const attrName = lowerTag.slice(nameStart, cursor);
    if (!attrName) {
      cursor++;
      continue;
    }

    while (cursor < len && isHtmlWhitespace(lowerTag.charCodeAt(cursor))) cursor++;
    if (cursor >= len || lowerTag.charCodeAt(cursor) !== 61) {
      // Boolean attribute with no '='
      continue;
    }
    cursor++; // skip '='
    while (cursor < len && isHtmlWhitespace(lowerTag.charCodeAt(cursor))) cursor++;
    if (cursor >= len) return null;

    let value: string;
    const quoteCode = lowerTag.charCodeAt(cursor);
    if (quoteCode === 34 || quoteCode === 39) {
      const endQuote = tag.indexOf(tag[cursor], cursor + 1);
      if (endQuote === -1) return null;
      value = tag.slice(cursor + 1, endQuote);
      cursor = endQuote + 1;
    } else {
      const valStart = cursor;
      while (
        cursor < len &&
        !isHtmlWhitespace(lowerTag.charCodeAt(cursor)) &&
        lowerTag.charCodeAt(cursor) !== 62
      ) {
        cursor++;
      }
      value = tag.slice(valStart, cursor);
    }

    if (names.includes(attrName)) {
      return value;
    }
  }

  return null;
}

function hasClassToken(classValue: string | null, token: string): boolean {
  if (!classValue) return false;
  const lower = classValue.toLowerCase();
  const len = lower.length;
  let start = 0;
  while (start < len) {
    while (start < len && isHtmlWhitespace(lower.charCodeAt(start))) start++;
    if (start >= len) break;
    let end = start;
    while (end < len && !isHtmlWhitespace(lower.charCodeAt(end))) end++;
    if (end - start === token.length && lower.slice(start, end) === token) {
      return true;
    }
    start = end;
  }
  return false;
}

function matchesIdAttrValue(lower: string, valueStart: number, minBound: number): boolean {
  if (valueStart <= minBound) return false;
  const quote = lower.charCodeAt(valueStart - 1);
  if (quote !== 34 && quote !== 39) return false; // '"' or "'"

  let pos = valueStart - 2;
  while (pos >= minBound && isHtmlWhitespace(lower.charCodeAt(pos))) pos--;
  if (pos < minBound || lower.charCodeAt(pos) !== 61) return false; // '='
  pos--;
  while (pos >= minBound && isHtmlWhitespace(lower.charCodeAt(pos))) pos--;
  if (pos - 1 < minBound) return false;
  if (lower.charCodeAt(pos) !== 100 || lower.charCodeAt(pos - 1) !== 105) return false; // 'd', 'i'
  const before = pos - 2 >= 0 ? lower.charCodeAt(pos - 2) : 0;
  return isAttrNameBoundary(before);
}

export function extractMetaContent(html: string, keys: readonly string[]): string | null {
  const lower = html.toLowerCase();
  let cursor = 0;

  while (cursor < lower.length) {
    const start = lower.indexOf("<meta", cursor);
    if (start === -1) break;
    const afterName = start + 5;
    if (afterName >= lower.length || !isHtmlWhitespace(lower.charCodeAt(afterName))) {
      cursor = afterName;
      continue;
    }
    const end = lower.indexOf(">", afterName);
    if (end === -1) break;

    const tag = html.slice(start, end + 1);
    const lowerTag = lower.slice(start, end + 1);
    const key = (getHtmlAttribute(tag, lowerTag, ["property", "name"]) ?? "").trim().toLowerCase();
    if (key && keys.includes(key)) {
      const value = (getHtmlAttribute(tag, lowerTag, ["content"]) ?? "").trim();
      if (value) {
        return decodeHtmlEntities(value).replace(/\s+/g, " ").trim();
      }
    }

    cursor = end + 1;
  }

  return null;
}

export function extractTitleTag(html: string): string | null {
  const lower = html.toLowerCase();
  let cursor = 0;

  while (cursor < lower.length) {
    const start = lower.indexOf("<title", cursor);
    if (start === -1) return null;
    const afterName = start + 6;
    if (afterName >= lower.length) return null;
    const nextCode = lower.charCodeAt(afterName);
    if (nextCode !== 62 && nextCode !== 47 && !isHtmlWhitespace(nextCode)) {
      cursor = afterName;
      continue;
    }
    const openEnd = lower.indexOf(">", afterName);
    if (openEnd === -1) return null;
    if (lower.charCodeAt(openEnd - 1) === 47) {
      cursor = openEnd + 1;
      continue;
    }
    const closeStart = lower.indexOf("</title", openEnd + 1);
    if (closeStart === -1) return null;
    const rawTitle = html.slice(openEnd + 1, closeStart);
    const decoded = decodeHtmlEntities(rawTitle).replace(/\s+/g, " ").trim();
    return decoded || null;
  }

  return null;
}

export function extractJsonLdProduct(html: string): {
  title?: string | null;
  image?: string | null;
  price?: string | null;
  currency?: string | null;
} | null {
  const lower = html.toLowerCase();

  const visit = (node: unknown): {
    title?: string | null;
    image?: string | null;
    price?: string | null;
    currency?: string | null;
  } | null => {
    if (!node || typeof node !== "object") return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = visit(item);
        if (found) return found;
      }
      return null;
    }
    const obj = node as Record<string, unknown>;
    const rawType = obj["@type"];
    const isProduct =
      rawType === "Product" ||
      (Array.isArray(rawType) && rawType.includes("Product"));

    if (isProduct) {
      const name = typeof obj.name === "string" ? obj.name.trim() : null;
      let image: string | null = null;
      if (typeof obj.image === "string") {
        image = obj.image;
      } else if (Array.isArray(obj.image) && typeof obj.image[0] === "string") {
        image = obj.image[0];
      }
      let price: string | null = null;
      let currency: string | null = null;
      const offers = Array.isArray(obj.offers) ? obj.offers[0] : obj.offers;
      if (offers && typeof offers === "object") {
        const offerObj = offers as Record<string, unknown>;
        const rawPrice = offerObj.price ?? offerObj.lowPrice;
        if (typeof rawPrice === "number" || typeof rawPrice === "string") {
          price = String(rawPrice).trim() || null;
        }
        if (typeof offerObj.priceCurrency === "string") {
          currency = offerObj.priceCurrency.trim() || null;
        }
      }
      return { title: name, image, price, currency };
    }

    if (Array.isArray(obj["@graph"])) {
      return visit(obj["@graph"]);
    }
    return null;
  };

  let cursor = 0;
  while (cursor < lower.length) {
    const start = lower.indexOf("<script", cursor);
    if (start === -1) break;
    const afterName = start + 7;
    if (afterName >= lower.length) break;
    const nextCode = lower.charCodeAt(afterName);
    if (nextCode !== 62 && !isHtmlWhitespace(nextCode)) {
      cursor = afterName;
      continue;
    }
    const openEnd = lower.indexOf(">", afterName);
    if (openEnd === -1) break;

    const tag = html.slice(start, openEnd + 1);
    const lowerTag = lower.slice(start, openEnd + 1);
    const scriptType = (getHtmlAttribute(tag, lowerTag, ["type"]) ?? "").trim().toLowerCase();
    const closeStart = lower.indexOf("</script", openEnd + 1);
    if (closeStart === -1) break;

    if (scriptType === "application/ld+json") {
      const rawJson = html.slice(openEnd + 1, closeStart).trim();
      if (rawJson) {
        try {
          const parsed = JSON.parse(rawJson);
          const found = visit(parsed);
          if (found) return found;
        } catch {
          // Ignore invalid JSON-LD blocks
        }
      }
    }

    cursor = closeStart + 8;
  }

  return null;
}

export function extractAmazonSelectors(html: string): {
  title?: string | null;
  image?: string | null;
  price?: string | null;
} {
  const lower = html.toLowerCase();

  let title: string | null = null;
  let titleCursor = 0;
  while (titleCursor < lower.length) {
    const idx = lower.indexOf("producttitle", titleCursor);
    if (idx === -1) break;
    const afterVal = idx + 12;
    const quoteCode = idx > 0 ? lower.charCodeAt(idx - 1) : 0;
    const closingQuote = afterVal < lower.length ? lower.charCodeAt(afterVal) : 0;
    if (
      (quoteCode === 34 || quoteCode === 39) &&
      closingQuote === quoteCode &&
      matchesIdAttrValue(lower, idx, titleCursor)
    ) {
      const openEnd = lower.indexOf(">", afterVal + 1);
      if (openEnd === -1) break;
      const closeStart = lower.indexOf("</", openEnd + 1);
      if (closeStart === -1) break;
      const cleaned = decodeHtmlEntities(html.slice(openEnd + 1, closeStart))
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned) {
        title = cleaned;
        break;
      }
      titleCursor = closeStart + 2;
      continue;
    }
    titleCursor = afterVal;
  }

  let image: string | null = null;
  let imgCursor = 0;
  while (imgCursor < lower.length) {
    const start = lower.indexOf("<img", imgCursor);
    if (start === -1) break;
    const afterName = start + 4;
    if (afterName >= lower.length || !isHtmlWhitespace(lower.charCodeAt(afterName))) {
      imgCursor = afterName;
      continue;
    }
    const openEnd = lower.indexOf(">", afterName);
    if (openEnd === -1) break;
    const tag = html.slice(start, openEnd + 1);
    const lowerTag = lower.slice(start, openEnd + 1);
    const idAttr = (getHtmlAttribute(tag, lowerTag, ["id"]) ?? "").trim().toLowerCase();
    if (idAttr === "landingimage") {
      const hiRes = getHtmlAttribute(tag, lowerTag, ["data-old-hires"]);
      const src = getHtmlAttribute(tag, lowerTag, ["src"]);
      const candidate = (hiRes ?? src ?? "").trim();
      if (candidate) {
        image = decodeHtmlEntities(candidate);
        break;
      }
    }
    imgCursor = openEnd + 1;
  }

  let price: string | null = null;
  let tagCursor = 0;
  while (tagCursor < lower.length && !price) {
    const priceTagStart = lower.indexOf("<", tagCursor);
    if (priceTagStart === -1) break;
    const priceTagEnd = lower.indexOf(">", priceTagStart + 1);
    if (priceTagEnd === -1) break;
    tagCursor = priceTagEnd + 1;

    // Fast pre-check before parsing attributes
    const tagLower = lower.slice(priceTagStart, priceTagEnd + 1);
    if (!tagLower.includes("a-price")) continue;

    const priceTag = html.slice(priceTagStart, priceTagEnd + 1);
    const priceClass = getHtmlAttribute(priceTag, tagLower, ["class"]);
    if (!hasClassToken(priceClass, "a-price")) continue;

    const searchStart = priceTagEnd + 1;
    const searchEnd = Math.min(lower.length, searchStart + 400);
    let offCursor = searchStart;
    while (offCursor < searchEnd) {
      const offTagStart = lower.indexOf("<", offCursor);
      if (offTagStart === -1 || offTagStart >= searchEnd) break;
      const offTagEnd = lower.indexOf(">", offTagStart + 1);
      if (offTagEnd === -1) break;
      offCursor = offTagEnd + 1;

      const offTagLower = lower.slice(offTagStart, offTagEnd + 1);
      if (!offTagLower.includes("a-offscreen")) continue;

      const offTag = html.slice(offTagStart, offTagEnd + 1);
      const offClass = getHtmlAttribute(offTag, offTagLower, ["class"]);
      if (!hasClassToken(offClass, "a-offscreen")) continue;

      const closeLt = lower.indexOf("<", offTagEnd + 1);
      if (closeLt !== -1) {
        const cleaned = decodeHtmlEntities(html.slice(offTagEnd + 1, closeLt))
          .replace(/\s+/g, " ")
          .trim();
        if (cleaned) {
          price = cleaned;
          break;
        }
      }
    }
  }

  return { title, image, price };
}

export function resolveHttpsImageUrl(rawImage: string | null | undefined, baseUrl: string): string | null {
  if (!rawImage) return null;
  try {
    const resolved = new URL(rawImage.trim(), baseUrl).toString();
    return parseSafeHttpsUrl(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

export interface ParsedWishlistHtmlMetadata {
  blocked: boolean;
  title: string | null;
  imageUrl: string | null;
  price: string | null;
  notes: string | null;
}

/**
 * Parses HTML metadata into normalized wishlist autofill fields.
 * Exported directly so unit tests and mobile client-side fallback can verify/reuse
 * OG, JSON-LD, Amazon selectors, and challenge filtering.
 */
export function parseWishlistHtmlMetadata(
  html: string,
  finalUrl: string
): ParsedWishlistHtmlMetadata {
  const ogTitle = extractMetaContent(html, ["og:title"]);
  const twitterTitle = extractMetaContent(html, ["twitter:title"]);
  const pageTitle = extractTitleTag(html);
  const amazon = extractAmazonSelectors(html);
  const jsonLd = extractJsonLdProduct(html);

  const primaryTitle = ogTitle || twitterTitle || amazon.title || jsonLd?.title || pageTitle || null;
  if (isChallengePageTitle(primaryTitle) || isChallengePageTitle(pageTitle)) {
    return {
      blocked: true,
      title: null,
      imageUrl: null,
      price: null,
      notes: null,
    };
  }

  const rawImage =
    extractMetaContent(html, ["og:image", "og:image:secure_url"]) ||
    extractMetaContent(html, ["twitter:image", "twitter:image:src"]) ||
    amazon.image ||
    jsonLd?.image ||
    null;

  const metaPriceAmount = extractMetaContent(html, [
    "product:price:amount",
    "og:price:amount",
  ]);
  const metaPriceCurrency = extractMetaContent(html, [
    "product:price:currency",
    "og:price:currency",
  ]);

  const rawPrice = metaPriceAmount || jsonLd?.price || amazon.price || null;
  const price = formatWishlistPrice(rawPrice, metaPriceCurrency || jsonLd?.currency);

  const rawDesc =
    extractMetaContent(html, ["og:description"]) ||
    extractMetaContent(html, ["twitter:description"]) ||
    null;
  const notes = rawDesc
    ? rawDesc.length > MAX_NOTES_SNIPPET
      ? `${rawDesc.slice(0, MAX_NOTES_SNIPPET - 1).trim()}…`
      : rawDesc
    : null;

  return {
    blocked: false,
    title: primaryTitle ? primaryTitle.slice(0, 200) : null,
    imageUrl: resolveHttpsImageUrl(rawImage, finalUrl),
    price,
    notes,
  };
}

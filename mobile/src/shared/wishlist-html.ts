/**
 * Pure HTML / OpenGraph / JSON-LD / Amazon product metadata parser for Wishlist Mode (#489).
 * Shared across Cloudflare Worker backend and React Native mobile client-side fallback.
 */

import {
  cleanDecodedHtmlText,
  decodeHtmlEntities,
  getHtmlAttribute,
  hasClassToken,
  isHtmlWhitespace,
  matchesIdAttrValue,
} from './wishlist-html-scan';
import { parseSafeHttpsUrl } from './wishlist-store';
import { formatWishlistPrice } from './wishlist-url';

export { decodeHtmlEntities };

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
  const cleaned = title.trim().replace(/\s+/g, ' ');
  if (!cleaned) return false;
  return CHALLENGE_TITLE_PATTERNS.some((re) => re.test(cleaned));
}

export function extractMetaContent(html: string, keys: readonly string[]): string | null {
  const lower = html.toLowerCase();
  let cursor = 0;

  while (cursor < lower.length) {
    const start = lower.indexOf('<meta', cursor);
    if (start === -1) break;
    const afterName = start + 5;
    if (afterName >= lower.length || !isHtmlWhitespace(lower.charCodeAt(afterName))) {
      cursor = afterName;
      continue;
    }
    const end = lower.indexOf('>', afterName);
    if (end === -1) break;

    const tag = html.slice(start, end + 1);
    const lowerTag = lower.slice(start, end + 1);
    const key = (getHtmlAttribute(tag, lowerTag, ['property', 'name']) ?? '').trim().toLowerCase();
    if (key && keys.includes(key)) {
      const value = (getHtmlAttribute(tag, lowerTag, ['content']) ?? '').trim();
      if (value) return cleanDecodedHtmlText(value);
    }
    cursor = end + 1;
  }
  return null;
}

export function extractTitleTag(html: string): string | null {
  const lower = html.toLowerCase();
  let cursor = 0;

  while (cursor < lower.length) {
    const start = lower.indexOf('<title', cursor);
    if (start === -1) return null;
    const afterName = start + 6;
    if (afterName >= lower.length) return null;
    const nextCode = lower.charCodeAt(afterName);
    if (nextCode !== 62 && nextCode !== 47 && !isHtmlWhitespace(nextCode)) {
      cursor = afterName;
      continue;
    }
    const openEnd = lower.indexOf('>', afterName);
    if (openEnd === -1) return null;
    if (lower.charCodeAt(openEnd - 1) === 47) {
      cursor = openEnd + 1;
      continue;
    }
    const closeStart = lower.indexOf('</title', openEnd + 1);
    if (closeStart === -1) return null;
    return cleanDecodedHtmlText(html.slice(openEnd + 1, closeStart)) || null;
  }
  return null;
}

interface JsonLdProductInfo {
  title?: string | null;
  image?: string | null;
  price?: string | null;
  currency?: string | null;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function extractOfferPrice(offers: unknown): { price: string | null; currency: string | null } {
  const firstOffer: unknown = Array.isArray(offers) ? offers[0] : offers;
  if (!isObjectRecord(firstOffer)) {
    return { price: null, currency: null };
  }
  const rawPrice = firstOffer.price ?? firstOffer.lowPrice;
  const price =
    typeof rawPrice === 'number' || typeof rawPrice === 'string'
      ? String(rawPrice).trim() || null
      : null;
  const currency =
    typeof firstOffer.priceCurrency === 'string' ? firstOffer.priceCurrency.trim() || null : null;
  return { price, currency };
}

function extractJsonLdImage(rawImage: unknown): string | null {
  if (typeof rawImage === 'string') return rawImage;
  if (Array.isArray(rawImage) && typeof rawImage[0] === 'string') return rawImage[0];
  return null;
}

function findProductInJsonLd(node: unknown): JsonLdProductInfo | null {
  if (!isObjectRecord(node)) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findProductInJsonLd(item);
      if (found) return found;
    }
    return null;
  }
  const rawType = node['@type'];
  const isProduct =
    rawType === 'Product' || (Array.isArray(rawType) && rawType.includes('Product'));
  if (isProduct) {
    const title = typeof node.name === 'string' ? node.name.trim() : null;
    const { price, currency } = extractOfferPrice(node.offers);
    return { title, image: extractJsonLdImage(node.image), price, currency };
  }
  return Array.isArray(node['@graph']) ? findProductInJsonLd(node['@graph']) : null;
}

function parseJsonLdBlock(rawJson: string): JsonLdProductInfo | null {
  const trimmed = rawJson.trim();
  if (!trimmed) return null;
  try {
    return findProductInJsonLd(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

export function extractJsonLdProduct(html: string): JsonLdProductInfo | null {
  const lower = html.toLowerCase();
  let cursor = 0;

  while (cursor < lower.length) {
    const start = lower.indexOf('<script', cursor);
    if (start === -1) break;
    const afterName = start + 7;
    if (afterName >= lower.length) break;
    const nextCode = lower.charCodeAt(afterName);
    if (nextCode !== 62 && !isHtmlWhitespace(nextCode)) {
      cursor = afterName;
      continue;
    }
    const openEnd = lower.indexOf('>', afterName);
    if (openEnd === -1) break;
    const closeStart = lower.indexOf('</script', openEnd + 1);
    if (closeStart === -1) break;

    const scriptType = (
      getHtmlAttribute(html.slice(start, openEnd + 1), lower.slice(start, openEnd + 1), ['type']) ??
      ''
    )
      .trim()
      .toLowerCase();
    if (scriptType === 'application/ld+json') {
      const found = parseJsonLdBlock(html.slice(openEnd + 1, closeStart));
      if (found) return found;
    }
    cursor = closeStart + 8;
  }
  return null;
}

function extractAmazonTitle(html: string, lower: string): string | null {
  let cursor = 0;
  while (cursor < lower.length) {
    const idx = lower.indexOf('producttitle', cursor);
    if (idx === -1) return null;
    const afterVal = idx + 12;
    const quoteCode = idx > 0 ? lower.charCodeAt(idx - 1) : 0;
    const closingQuote = afterVal < lower.length ? lower.charCodeAt(afterVal) : 0;
    const isQuoted = (quoteCode === 34 || quoteCode === 39) && closingQuote === quoteCode;
    if (!isQuoted || !matchesIdAttrValue(lower, idx, cursor)) {
      cursor = afterVal;
      continue;
    }
    const openEnd = lower.indexOf('>', afterVal + 1);
    if (openEnd === -1) return null;
    const closeStart = lower.indexOf('</', openEnd + 1);
    if (closeStart === -1) return null;
    const cleaned = cleanDecodedHtmlText(html.slice(openEnd + 1, closeStart));
    if (cleaned) return cleaned;
    cursor = closeStart + 2;
  }
  return null;
}

function extractAmazonImage(html: string, lower: string): string | null {
  let cursor = 0;
  while (cursor < lower.length) {
    const start = lower.indexOf('<img', cursor);
    if (start === -1) return null;
    const afterName = start + 4;
    if (afterName >= lower.length || !isHtmlWhitespace(lower.charCodeAt(afterName))) {
      cursor = afterName;
      continue;
    }
    const openEnd = lower.indexOf('>', afterName);
    if (openEnd === -1) return null;
    const tag = html.slice(start, openEnd + 1);
    const lowerTag = lower.slice(start, openEnd + 1);
    const idAttr = (getHtmlAttribute(tag, lowerTag, ['id']) ?? '').trim().toLowerCase();
    if (idAttr === 'landingimage') {
      const candidate = (
        getHtmlAttribute(tag, lowerTag, ['data-old-hires']) ??
        getHtmlAttribute(tag, lowerTag, ['src']) ??
        ''
      ).trim();
      if (candidate) return decodeHtmlEntities(candidate);
    }
    cursor = openEnd + 1;
  }
  return null;
}

function findOffscreenPriceText(html: string, lower: string, searchStart: number): string | null {
  const searchEnd = Math.min(lower.length, searchStart + 400);
  let cursor = searchStart;
  while (cursor < searchEnd) {
    const start = lower.indexOf('<', cursor);
    if (start === -1 || start >= searchEnd) return null;
    const end = lower.indexOf('>', start + 1);
    if (end === -1) return null;
    cursor = end + 1;

    const tagLower = lower.slice(start, end + 1);
    if (!tagLower.includes('a-offscreen')) continue;
    if (
      !hasClassToken(
        getHtmlAttribute(html.slice(start, end + 1), tagLower, ['class']),
        'a-offscreen',
      )
    ) {
      continue;
    }
    const closeLt = lower.indexOf('<', end + 1);
    if (closeLt === -1) continue;
    const cleaned = cleanDecodedHtmlText(html.slice(end + 1, closeLt));
    if (cleaned) return cleaned;
  }
  return null;
}

function extractAmazonPrice(html: string, lower: string): string | null {
  let cursor = 0;
  while (cursor < lower.length) {
    const start = lower.indexOf('<', cursor);
    if (start === -1) return null;
    const end = lower.indexOf('>', start + 1);
    if (end === -1) return null;
    cursor = end + 1;

    const tagLower = lower.slice(start, end + 1);
    if (!tagLower.includes('a-price')) continue;
    if (
      !hasClassToken(getHtmlAttribute(html.slice(start, end + 1), tagLower, ['class']), 'a-price')
    ) {
      continue;
    }
    const found = findOffscreenPriceText(html, lower, cursor);
    if (found) return found;
  }
  return null;
}

export function extractAmazonSelectors(html: string): {
  title?: string | null;
  image?: string | null;
  price?: string | null;
} {
  const lower = html.toLowerCase();
  return {
    title: extractAmazonTitle(html, lower),
    image: extractAmazonImage(html, lower),
    price: extractAmazonPrice(html, lower),
  };
}

export function resolveHttpsImageUrl(
  rawImage: string | null | undefined,
  baseUrl: string,
): string | null {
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

function formatNotesSnippet(rawDesc: string | null): string | null {
  if (!rawDesc) return null;
  return rawDesc.length > MAX_NOTES_SNIPPET
    ? `${rawDesc.slice(0, MAX_NOTES_SNIPPET - 1).trim()}…`
    : rawDesc;
}

/**
 * Parses HTML metadata into normalized wishlist autofill fields.
 */
export function parseWishlistHtmlMetadata(
  html: string,
  finalUrl: string,
): ParsedWishlistHtmlMetadata {
  const ogTitle = extractMetaContent(html, ['og:title']);
  const twitterTitle = extractMetaContent(html, ['twitter:title']);
  const pageTitle = extractTitleTag(html);
  const amazon = extractAmazonSelectors(html);
  const jsonLd = extractJsonLdProduct(html);

  const primaryTitle =
    ogTitle || twitterTitle || amazon.title || jsonLd?.title || pageTitle || null;
  if (isChallengePageTitle(primaryTitle) || isChallengePageTitle(pageTitle)) {
    return { blocked: true, title: null, imageUrl: null, price: null, notes: null };
  }

  const rawImage =
    extractMetaContent(html, ['og:image', 'og:image:secure_url']) ||
    extractMetaContent(html, ['twitter:image', 'twitter:image:src']) ||
    amazon.image ||
    jsonLd?.image ||
    null;

  const metaPriceAmount = extractMetaContent(html, ['product:price:amount', 'og:price:amount']);
  const metaPriceCurrency = extractMetaContent(html, [
    'product:price:currency',
    'og:price:currency',
  ]);
  const rawPrice = metaPriceAmount || jsonLd?.price || amazon.price || null;
  const rawDesc =
    extractMetaContent(html, ['og:description']) ||
    extractMetaContent(html, ['twitter:description']) ||
    null;

  return {
    blocked: false,
    title: primaryTitle ? primaryTitle.slice(0, 200) : null,
    imageUrl: resolveHttpsImageUrl(rawImage, finalUrl),
    price: formatWishlistPrice(rawPrice, metaPriceCurrency || jsonLd?.currency),
    notes: formatNotesSnippet(rawDesc),
  };
}

/**
 * Shared URL parsing, Share-sheet splitting, tracking-param stripping, and
 * generic multi-retailer slug title extraction for Wishlist Mode (#489).
 */

import { parseSafeHttpUrl } from './wishlist-store';

const TRACKING_EXACT_PARAMS = new Set([
  'ref',
  'ref_',
  'tag',
  'dib',
  'dib_tag',
  'qid',
  'sr',
  'keywords',
  'sprefix',
  'crid',
  'th',
  'psc',
  'linkcode',
  'linkid',
  'fbclid',
  'gclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'si',
  'spm',
]);

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"')\]]+/i;
const TRAILING_URL_PUNCT = new Set(['.', ',', ';', ':', '!', '?']);
const SEPARATOR_CHARS = new Set(['-', '–', '—', ':', '|', ',']);

function trimTrailingChars(value: string, isTrimChar: (ch: string) => boolean): string {
  let end = value.length;
  while (end > 0 && isTrimChar(value[end - 1])) end--;
  return end === value.length ? value : value.slice(0, end);
}

function isSeparatorOrWhitespace(ch: string): boolean {
  return SEPARATOR_CHARS.has(ch) || /\s/.test(ch);
}

export interface SplitShareTextResult {
  title: string | null;
  url: string | null;
}

function cleanShareTitleCandidate(rawTitle: string): string | null {
  const cleaned = trimTrailingChars(rawTitle.replace(/^[-–—:|,\s]+/, ''), isSeparatorOrWhitespace)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^check out(?: this)?(?:\s+on\s+\w+)?[:\s-]+/i, '')
    .replace(/^i found this[:\s-]+/i, '')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Splits combined Share-sheet / pasted text into `{ title, url }`.
 */
export function splitWishlistShareText(raw: string | null | undefined): SplitShareTextResult {
  if (!raw || typeof raw !== 'string') return { title: null, url: null };
  const trimmed = raw.trim();
  if (!trimmed) return { title: null, url: null };

  const match = trimmed.match(URL_IN_TEXT_RE);
  if (!match || match.index === undefined) return { title: trimmed, url: null };

  const rawUrl = trimTrailingChars(match[0], (ch) => TRAILING_URL_PUNCT.has(ch));
  if (!parseSafeHttpUrl(rawUrl)) return { title: trimmed, url: null };

  const before = trimmed.slice(0, match.index).trim();
  const after = trimmed.slice(match.index + match[0].length).trim();
  return { title: cleanShareTitleCandidate(before || after), url: rawUrl };
}

/**
 * Strips noisy tracking/analytics parameters and Amazon's trailing `/ref=...` suffix.
 */
export function stripWishlistTrackingParams(rawUrl: string): string {
  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) return rawUrl.trim();

  parsed.pathname = parsed.pathname.replace(/\/ref=[^/]*$/i, '');
  const keysToDelete = Array.from(parsed.searchParams.keys()).filter((key) => {
    const lower = key.toLowerCase();
    return lower.startsWith('utm_') || TRACKING_EXACT_PARAMS.has(lower);
  });
  for (const key of keysToDelete) parsed.searchParams.delete(key);
  if (parsed.hash === '#') parsed.hash = '';
  return parsed.toString();
}

const SLUG_PATTERNS: readonly RegExp[] = [
  /^\/([^/]+)\/(?:dp|gp\/product)\/[A-Z0-9]{8,14}(?:\/|$)/i,
  /^\/ip\/([^/]+)\/\d+(?:\/|$)/i,
  /^\/p\/([^/]+)\/-\/A-\d+(?:\/|$)/i,
  /^\/site\/([^/]+)\/\d+\.p(?:\/|$)/i,
  /^\/p\/([^/]+)\/\d+(?:\/|$)/i,
  /^\/products?\/([^/]+)(?:\/|$)/i,
];

const NON_SLUG_SEGMENTS = new Set([
  'dp',
  'gp',
  'product',
  'products',
  'item',
  'items',
  'ip',
  'p',
  'd',
  'site',
  's',
  'shop',
  'buy',
  'listing',
  'ref',
]);

const ID_SEGMENT_RE =
  /^(?:\d+|A-\d+|B0[A-Z0-9]{8}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|ref=.*)$/i;

function isLikelyIdSegment(segment: string): boolean {
  return !segment || ID_SEGMENT_RE.test(segment);
}

function isUsableSlugSegment(segment: string): boolean {
  return !NON_SLUG_SEGMENTS.has(segment.toLowerCase()) && !isLikelyIdSegment(segment);
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function formatSlugSegment(rawSegment: string): string | null {
  const cleaned = safeDecode(rawSegment)
    .replace(/\.(?:html?|php|aspx?|p)$/i, '')
    .replace(/[-_+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 2 || /^\d+$/.test(cleaned) || !/[a-zA-Z]/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function findPatternSlugTitle(pathname: string): string | null {
  for (const pattern of SLUG_PATTERNS) {
    const candidate = pathname.match(pattern)?.[1];
    if (!candidate || !isUsableSlugSegment(candidate)) continue;
    const formatted = formatSlugSegment(candidate);
    if (formatted) return formatted;
  }
  return null;
}

function findFallbackSlugTitle(pathname: string): string | null {
  for (const seg of pathname.split('/').filter(Boolean)) {
    if (!isUsableSlugSegment(seg) || (!seg.includes('-') && !seg.includes('_'))) continue;
    const formatted = formatSlugSegment(seg);
    if (formatted && formatted.split(' ').length >= 2) return formatted;
  }
  return null;
}

/**
 * Extracts a clean human-readable fallback title from common e-commerce URL slugs.
 */
export function extractTitleFromProductUrl(rawUrl: string | null | undefined): string | null {
  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) return null;
  const pathname = parsed.pathname.replace(/\/ref=[^/]*$/i, '');
  return findPatternSlugTitle(pathname) ?? findFallbackSlugTitle(pathname);
}

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  USD: '$',
  CAD: '$',
  AUD: '$',
  EUR: '€',
  GBP: '£',
};

/**
 * Normalizes a flexible price display string (e.g. "49.99" -> "$49.99").
 */
export function formatWishlistPrice(
  raw: string | null | undefined,
  currency?: string | null,
): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return trimmed;
  const upper = (currency || 'USD').toUpperCase();
  const symbol = CURRENCY_SYMBOLS[upper];
  return symbol ? `${symbol}${trimmed}` : `${upper} ${trimmed}`;
}

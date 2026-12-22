/**
 * Shared URL parsing, Share-sheet splitting, tracking-param stripping, and
 * generic multi-retailer slug title extraction for Wishlist Mode (#489).
 */

import { parseSafeHttpUrl } from "./wishlist-store";

const TRACKING_EXACT_PARAMS = new Set([
  "ref",
  "ref_",
  "tag",
  "dib",
  "dib_tag",
  "qid",
  "sr",
  "keywords",
  "sprefix",
  "crid",
  "th",
  "psc",
  "linkcode",
  "linkid",
  "fbclid",
  "gclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "si",
  "spm",
]);

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"')\]]+/i;
const TRAILING_URL_PUNCT = new Set([".", ",", ";", ":", "!", "?"]);
const SEPARATOR_CHARS = new Set(["-", "–", "—", ":", "|", ","]);

function trimTrailingChars(value: string, isTrimChar: (ch: string) => boolean): string {
  let end = value.length;
  while (end > 0 && isTrimChar(value[end - 1])) {
    end--;
  }
  return end === value.length ? value : value.slice(0, end);
}

function isSeparatorOrWhitespace(ch: string): boolean {
  return SEPARATOR_CHARS.has(ch) || /\s/.test(ch);
}

export interface SplitShareTextResult {
  title: string | null;
  url: string | null;
}

/**
 * Splits combined Share-sheet / pasted text such as:
 *   `"Sony WH-1000XM5 Headphones https://a.co/d/abc123"` -> `{ title: "Sony WH-1000XM5 Headphones", url: "https://a.co/d/abc123" }`
 *   `"https://example.com/item"` -> `{ title: null, url: "https://example.com/item" }`
 *   `"Plain text without link"` -> `{ title: "Plain text without link", url: null }`
 */
export function splitWishlistShareText(raw: string | null | undefined): SplitShareTextResult {
  if (!raw || typeof raw !== "string") {
    return { title: null, url: null };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { title: null, url: null };
  }

  const match = trimmed.match(URL_IN_TEXT_RE);
  if (!match || match.index === undefined) {
    return { title: trimmed, url: null };
  }

  const rawUrl = trimTrailingChars(match[0], (ch) => TRAILING_URL_PUNCT.has(ch));
  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) {
    return { title: trimmed, url: null };
  }

  const before = trimmed.slice(0, match.index).trim();
  const after = trimmed.slice(match.index + match[0].length).trim();
  let titleCandidate = before || after;
  // Clean common Share-sheet separators around the URL (e.g. "Product Name - https://...")
  titleCandidate = trimTrailingChars(
    titleCandidate.replace(/^[-–—:|,\s]+/, ""),
    isSeparatorOrWhitespace
  )
    .replace(/\s+/g, " ")
    .trim();

  // Strip common mobile share prefixes like "Check out this product:"
  titleCandidate = titleCandidate
    .replace(/^check out(?: this)?(?:\s+on\s+\w+)?[:\s-]+/i, "")
    .replace(/^i found this[:\s-]+/i, "")
    .trim();

  return {
    title: titleCandidate.length > 0 ? titleCandidate : null,
    url: rawUrl,
  };
}

/**
 * Strips noisy tracking/analytics parameters (`ref`, `tag`, `utm_*`, `dib`, `dib_tag`, `qid`, `sr`, etc.)
 * from an HTTP/HTTPS URL and removes Amazon's trailing `/ref=...` path segment.
 */
export function stripWishlistTrackingParams(rawUrl: string): string {
  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) return rawUrl.trim();

  // Remove Amazon-style `/ref=...` path suffix
  parsed.pathname = parsed.pathname.replace(/\/ref=[^/]*$/i, "");

  const keysToDelete: string[] = [];
  for (const key of parsed.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_EXACT_PARAMS.has(lower)) {
      keysToDelete.push(key);
    }
  }
  for (const key of keysToDelete) {
    parsed.searchParams.delete(key);
  }

  // Drop empty hash fragments
  if (parsed.hash === "#") {
    parsed.hash = "";
  }

  return parsed.toString();
}

const SLUG_PATTERNS: readonly RegExp[] = [
  // Amazon: /<slug>/dp/<ASIN> or /<slug>/gp/product/<ASIN>
  /^\/([^/]+)\/(?:dp|gp\/product)\/[A-Z0-9]{8,14}(?:\/|$)/i,
  // Walmart: /ip/<slug>/<id>
  /^\/ip\/([^/]+)\/\d+(?:\/|$)/i,
  // Target: /p/<slug>/-/A-<id>
  /^\/p\/([^/]+)\/-\/A-\d+(?:\/|$)/i,
  // Best Buy: /site/<slug>/<id>.p
  /^\/site\/([^/]+)\/\d+\.p(?:\/|$)/i,
  // Home Depot / generic: /p/<slug>/<id>
  /^\/p\/([^/]+)\/\d+(?:\/|$)/i,
  // Shopify / generic: /products/<slug> or /product/<slug>
  /^\/products?\/([^/]+)(?:\/|$)/i,
];

const NON_SLUG_SEGMENTS = new Set([
  "dp",
  "gp",
  "product",
  "products",
  "item",
  "items",
  "ip",
  "p",
  "d",
  "site",
  "s",
  "shop",
  "buy",
  "listing",
  "ref",
]);

function isLikelyIdSegment(segment: string): boolean {
  if (!segment) return true;
  if (/^\d+$/.test(segment)) return true;
  if (/^A-\d+$/i.test(segment)) return true;
  if (/^B0[A-Z0-9]{8}$/i.test(segment)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)) return true;
  if (/^ref=/i.test(segment)) return true;
  return false;
}

function formatSlugSegment(rawSegment: string): string | null {
  let decoded = rawSegment;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    // Keep raw segment if malformed percent-encoding
  }
  const cleaned = decoded
    .replace(/\.(?:html?|php|aspx?|p)$/i, "")
    .replace(/[-_+]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length < 2) return null;
  if (/^\d+$/.test(cleaned)) return null;
  if (!/[a-zA-Z]/.test(cleaned)) return null;
  return cleaned;
}

/**
 * Extracts a clean human-readable fallback title from common e-commerce URL slugs
 * (Amazon, Walmart, Target, Best Buy, Home Depot, Shopify, generic stores).
 * Returns null if no meaningful slug segment exists.
 */
export function extractTitleFromProductUrl(rawUrl: string | null | undefined): string | null {
  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) return null;

  const pathname = parsed.pathname.replace(/\/ref=[^/]*$/i, "");

  for (const pattern of SLUG_PATTERNS) {
    const match = pathname.match(pattern);
    if (match && match[1]) {
      const candidate = match[1];
      if (!NON_SLUG_SEGMENTS.has(candidate.toLowerCase()) && !isLikelyIdSegment(candidate)) {
        const formatted = formatSlugSegment(candidate);
        if (formatted) return formatted;
      }
    }
  }

  // Secondary check: look for a descriptive hyphenated segment with >= 2 words
  const segments = pathname.split("/").filter(Boolean);
  for (const seg of segments) {
    const lower = seg.toLowerCase();
    if (NON_SLUG_SEGMENTS.has(lower) || isLikelyIdSegment(seg)) continue;
    if (seg.includes("-") || seg.includes("_")) {
      const formatted = formatSlugSegment(seg);
      if (formatted && formatted.split(" ").length >= 2) {
        return formatted;
      }
    }
  }

  return null;
}

/**
 * Normalizes a flexible price display string (e.g. "49.99" -> "$49.99", "$49.99" -> "$49.99").
 */
export function formatWishlistPrice(raw: string | null | undefined, currency?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d{1,2})?$/.test(trimmed)) {
    const upper = (currency || "USD").toUpperCase();
    if (upper === "USD" || upper === "CAD" || upper === "AUD") {
      return `$${trimmed}`;
    }
    if (upper === "EUR") return `€${trimmed}`;
    if (upper === "GBP") return `£${trimmed}`;
    return `${upper} ${trimmed}`;
  }
  return trimmed;
}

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

export function extractMetaContent(html: string, keys: readonly string[]): string | null {
  const metaTagRe = /<meta\s+[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaTagRe.exec(html)) !== null) {
    const tag = match[0];
    const propMatch = tag.match(/(?:property|name)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const key = (propMatch?.[1] ?? propMatch?.[2] ?? propMatch?.[3] ?? "").trim().toLowerCase();
    if (!key || !keys.includes(key)) continue;
    const contentMatch = tag.match(/content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const value = (contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? "").trim();
    if (value) {
      return decodeHtmlEntities(value).replace(/\s+/g, " ").trim();
    }
  }
  return null;
}

export function extractTitleTag(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m?.[1]) return null;
  const decoded = decodeHtmlEntities(m[1]).replace(/\s+/g, " ").trim();
  return decoded || null;
}

export function extractJsonLdProduct(html: string): {
  title?: string | null;
  image?: string | null;
  price?: string | null;
  currency?: string | null;
} | null {
  const scriptRe = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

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

  while ((match = scriptRe.exec(html)) !== null) {
    const rawJson = match[1]?.trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      const found = visit(parsed);
      if (found) return found;
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  }
  return null;
}

export function extractAmazonSelectors(html: string): {
  title?: string | null;
  image?: string | null;
  price?: string | null;
} {
  let title: string | null = null;
  const titleMatch = html.match(/id\s*=\s*["']productTitle["'][^>]*>([\s\S]*?)<\//i);
  if (titleMatch?.[1]) {
    const cleaned = decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, " ").trim();
    if (cleaned) title = cleaned;
  }

  let image: string | null = null;
  const imgTagMatch = html.match(/<img[^>]*id\s*=\s*["']landingImage["'][^>]*>/i);
  if (imgTagMatch?.[0]) {
    const hiResMatch = imgTagMatch[0].match(/data-old-hires\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const srcMatch = imgTagMatch[0].match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const candidate = (hiResMatch?.[1] ?? hiResMatch?.[2] ?? srcMatch?.[1] ?? srcMatch?.[2] ?? "").trim();
    if (candidate) image = decodeHtmlEntities(candidate);
  }

  let price: string | null = null;
  const priceMatch = html.match(
    /class\s*=\s*["'][^"']*\ba-price\b[^"']*["'][\s\S]{0,400}?class\s*=\s*["'][^"']*\ba-offscreen\b[^"']*["'][^>]*>([^<]+)</i
  );
  if (priceMatch?.[1]) {
    const cleaned = decodeHtmlEntities(priceMatch[1]).replace(/\s+/g, " ").trim();
    if (cleaned) price = cleaned;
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

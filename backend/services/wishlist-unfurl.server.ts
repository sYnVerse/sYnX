/**
 * OpenGraph / JSON-LD / Amazon product metadata unfurl service (#489).
 * Includes strict SSRF validation, manual redirect checking, streaming body cap,
 * generic WAF/CAPTCHA detection, and multi-retailer URL slug fallback.
 */

import {
  extractTitleFromProductUrl,
  formatWishlistPrice,
  normalizeStoreHostname,
  parseSafeHttpsUrl,
  stripWishlistTrackingParams,
  type UnfurlWishlistResult,
} from "@synx/shared";

export const UNFURL_TIMEOUT_MS = 4000;
export const UNFURL_MAX_BYTES = 256 * 1024;
export const UNFURL_MAX_REDIRECTS = 3;
const MAX_NOTES_SNIPPET = 240;

const BLOCKED_STATUS_CODES = new Set([401, 403, 406, 429, 503]);

const CHALLENGE_TITLE_PATTERNS: readonly RegExp[] = [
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

function isBlockedIpv4(a: number, b: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local + cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  return false;
}

function parseIpv4Literal(host: string): [number, number, number, number] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const nums = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums as [number, number, number, number];
}

function isBlockedIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host.includes(":")) return false;

  // Unspecified or loopback
  if (host === "::" || host === "::1" || host === "0:0:0:0:0:0:0:1" || host === "0:0:0:0:0:0:0:0") {
    return true;
  }

  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (host.startsWith("::ffff:")) {
    const rest = host.slice("::ffff:".length);
    const v4 = parseIpv4Literal(rest);
    if (v4) {
      return isBlockedIpv4(v4[0], v4[1]);
    }
    const hexMatch = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      return isBlockedIpv4(a, b);
    }
    return true;
  }

  // Expand first hextet — fail closed on any leading "::" (e.g. ::127.0.0.1, ::2)
  const firstSegment = host.split(":")[0];
  if (!firstSegment) return true;
  const firstHextet = parseInt(firstSegment, 16);
  if (!Number.isFinite(firstHextet)) return true;

  // NAT64 well-known prefix 64:ff9b::/96 (can embed private/loopback IPv4)
  if (host.startsWith("64:ff9b:")) return true;
  // Multicast ff00::/8
  if ((firstHextet & 0xff00) === 0xff00) return true;
  // Unique local addresses fc00::/7 (fc00..fdff)
  if ((firstHextet & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10 (fe80..febf)
  if ((firstHextet & 0xffc0) === 0xfe80) return true;

  return false;
}

/**
 * Validates that a target URL is safe for server-side fetching (SSRF guard).
 * Allows only `http:`/`https:` targeting public hostnames/IPs.
 */
export function validateUnfurlTargetUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return null;

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return null;
  }

  // IPv6 literal
  if (host.startsWith("[") || host.includes(":")) {
    if (isBlockedIpv6(host)) return null;
    return parsed;
  }

  // Single integer / hex / octal IPv4 encodings (e.g. http://2130706433 or http://0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
    return null;
  }

  // Dotted IPv4 literal
  const ipv4 = parseIpv4Literal(host);
  if (ipv4) {
    if (isBlockedIpv4(ipv4[0], ipv4[1])) return null;
    return parsed;
  }

  // Reject single-label internal hostnames (e.g. "redis", "metadata")
  if (!host.includes(".")) {
    return null;
  }

  return parsed;
}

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

function decodeHtmlEntities(raw: string): string {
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

function extractMetaContent(html: string, keys: readonly string[]): string | null {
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

function extractTitleTag(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m?.[1]) return null;
  const decoded = decodeHtmlEntities(m[1]).replace(/\s+/g, " ").trim();
  return decoded || null;
}

function extractJsonLdProduct(html: string): {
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

function extractAmazonSelectors(html: string): {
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

function resolveHttpsImageUrl(rawImage: string | null | undefined, baseUrl: string): string | null {
  if (!rawImage) return null;
  try {
    const resolved = new URL(rawImage.trim(), baseUrl).toString();
    return parseSafeHttpsUrl(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

/**
 * Parses HTML metadata into normalized wishlist autofill fields.
 * Exported directly so unit tests can verify OG, JSON-LD, Amazon selectors, and challenge filtering.
 */
export function parseWishlistHtmlMetadata(
  html: string,
  finalUrl: string
): {
  blocked: boolean;
  title: string | null;
  imageUrl: string | null;
  price: string | null;
  notes: string | null;
} {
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

async function readBodyCapped(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - totalBytes;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        totalBytes += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false, ignoreBOM: false }).decode(merged);
}

function buildFallbackResult(
  canonicalUrl: string,
  domain: string | null,
  blocked: boolean
): UnfurlWishlistResult {
  const slugTitle = extractTitleFromProductUrl(canonicalUrl);
  if (slugTitle) {
    return {
      ok: true,
      partial: true,
      blocked,
      url: canonicalUrl,
      domain: domain ?? undefined,
      title: slugTitle,
      imageUrl: null,
      price: null,
      notes: null,
    };
  }
  return {
    ok: false,
    blocked,
    url: canonicalUrl,
    domain: domain ?? undefined,
  };
}

/**
 * Fetches a product URL safely (SSRF-guarded, max 3 manual redirects, 4s timeout, 256 KB cap)
 * and extracts OpenGraph / JSON-LD / Amazon metadata with generic URL slug fallback.
 */
export async function unfurlWishlistUrl(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<UnfurlWishlistResult> {
  const initialTarget = validateUnfurlTargetUrl(rawUrl);
  if (!initialTarget) {
    return { ok: false, blocked: false };
  }

  let currentUrl = initialTarget;
  let response: Response | null = null;
  let blocked = false;

  try {
    for (let hop = 0; hop <= UNFURL_MAX_REDIRECTS; hop++) {
      response = await fetchImpl(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(UNFURL_TIMEOUT_MS),
        headers: {
          "User-Agent":
            "Mozilla/5.0 (compatible; sYnXWishlistBot/1.0; +https://synx.christran.io)",
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "Accept-Language": "en-US,en;q=0.8",
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("Location");
        await response.body?.cancel().catch(() => {});
        if (!location || hop === UNFURL_MAX_REDIRECTS) {
          const canonical = stripWishlistTrackingParams(currentUrl.toString());
          return buildFallbackResult(canonical, normalizeStoreHostname(canonical), false);
        }
        let nextResolved: string;
        try {
          nextResolved = new URL(location, currentUrl.toString()).toString();
        } catch {
          return { ok: false, blocked: false };
        }
        const validatedNext = validateUnfurlTargetUrl(nextResolved);
        if (!validatedNext) {
          return { ok: false, blocked: false };
        }
        currentUrl = validatedNext;
        continue;
      }

      break;
    }
  } catch {
    const canonical = stripWishlistTrackingParams(currentUrl.toString());
    return buildFallbackResult(canonical, normalizeStoreHostname(canonical), false);
  }

  const canonicalUrl = stripWishlistTrackingParams(currentUrl.toString());
  const domain = normalizeStoreHostname(canonicalUrl);

  if (!response) {
    return buildFallbackResult(canonicalUrl, domain, false);
  }

  if (BLOCKED_STATUS_CODES.has(response.status)) {
    blocked = true;
    return buildFallbackResult(canonicalUrl, domain, true);
  }

  if (!response.ok) {
    return buildFallbackResult(canonicalUrl, domain, false);
  }

  const contentType = (response.headers.get("Content-Type") || "").toLowerCase();
  if (contentType && !contentType.includes("text/html") && !contentType.includes("application/xhtml")) {
    return buildFallbackResult(canonicalUrl, domain, false);
  }

  let html = "";
  try {
    html = await readBodyCapped(response, UNFURL_MAX_BYTES);
  } catch {
    return buildFallbackResult(canonicalUrl, domain, false);
  }

  const parsed = parseWishlistHtmlMetadata(html, canonicalUrl);
  if (parsed.blocked) {
    return buildFallbackResult(canonicalUrl, domain, true);
  }

  const fallbackTitle = parsed.title || extractTitleFromProductUrl(canonicalUrl);
  const hasAnyRichData = Boolean(parsed.title || parsed.imageUrl || parsed.price);

  if (!hasAnyRichData && !fallbackTitle) {
    return {
      ok: false,
      blocked,
      url: canonicalUrl,
      domain: domain ?? undefined,
    };
  }

  return {
    ok: true,
    partial: !parsed.title || (!parsed.imageUrl && !parsed.price),
    blocked: false,
    url: canonicalUrl,
    domain: domain ?? undefined,
    title: fallbackTitle,
    imageUrl: parsed.imageUrl,
    price: parsed.price,
    notes: parsed.notes,
  };
}

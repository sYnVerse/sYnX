/**
 * OpenGraph / JSON-LD / Amazon product metadata unfurl service (#489).
 * Includes strict SSRF validation, manual redirect checking, streaming body cap,
 * generic WAF/CAPTCHA detection, link-preview UA retry, and multi-retailer URL slug fallback.
 */

import {
  extractTitleFromProductUrl,
  isChallengePageTitle,
  normalizeStoreHostname,
  parseWishlistHtmlMetadata,
  stripWishlistTrackingParams,
  type UnfurlWishlistResult,
} from '@synx/shared';

export { isChallengePageTitle, parseWishlistHtmlMetadata };

export const UNFURL_TIMEOUT_MS = 5500;
export const UNFURL_MAX_BYTES = 768 * 1024;
export const UNFURL_MAX_REDIRECTS = 5;

const PRIMARY_USER_AGENT =
  'Mozilla/5.0 (compatible; sYnXWishlistBot/1.0; +https://synx.christran.io)';
const RETRY_USER_AGENT = 'WhatsApp/2.24.0 A';

const BLOCKED_STATUS_CODES = new Set([401, 403, 406, 429, 503]);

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
  const nums: [number, number, number, number] = [
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    Number(m[4]),
  ];
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

function isBlockedIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host.includes(':')) return false;

  // Unspecified or loopback
  if (host === '::' || host === '::1' || host === '0:0:0:0:0:0:0:1' || host === '0:0:0:0:0:0:0:0') {
    return true;
  }

  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (host.startsWith('::ffff:')) {
    const rest = host.slice('::ffff:'.length);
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
  const firstSegment = host.split(':')[0];
  if (!firstSegment) return true;
  const firstHextet = parseInt(firstSegment, 16);
  if (!Number.isFinite(firstHextet)) return true;

  // NAT64 well-known prefix 64:ff9b::/96 (can embed private/loopback IPv4)
  if (host.startsWith('64:ff9b:')) return true;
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

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return null;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return null;
  }

  // IPv6 literal
  if (host.startsWith('[') || host.includes(':')) {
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
  if (!host.includes('.')) {
    return null;
  }

  return parsed;
}

async function readBodyCapped(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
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
  return new TextDecoder('utf-8', { fatal: false, ignoreBOM: false }).decode(merged);
}

function buildFallbackResult(
  canonicalUrl: string,
  domain: string | null,
  blocked: boolean,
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

interface UnfurlAttemptOutcome {
  blocked: boolean;
  canonicalUrl: string;
  domain: string | null;
  result: UnfurlWishlistResult;
}

async function attemptUnfurlFetch(
  initialTarget: URL,
  fetchImpl: typeof fetch,
  userAgent: string,
): Promise<UnfurlAttemptOutcome> {
  let currentUrl = initialTarget;
  let response: Response | null = null;

  try {
    for (let hop = 0; hop <= UNFURL_MAX_REDIRECTS; hop++) {
      response = await fetchImpl(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(UNFURL_TIMEOUT_MS),
        headers: {
          'User-Agent': userAgent,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Language': 'en-US,en;q=0.8',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('Location');
        await response.body?.cancel().catch(() => {});
        if (!location || hop === UNFURL_MAX_REDIRECTS) {
          const canonical = stripWishlistTrackingParams(currentUrl.toString());
          const domain = normalizeStoreHostname(canonical);
          return {
            blocked: false,
            canonicalUrl: canonical,
            domain,
            result: buildFallbackResult(canonical, domain, false),
          };
        }
        let nextResolved: string;
        try {
          nextResolved = new URL(location, currentUrl.toString()).toString();
        } catch {
          return {
            blocked: false,
            canonicalUrl: stripWishlistTrackingParams(currentUrl.toString()),
            domain: normalizeStoreHostname(currentUrl.toString()),
            result: { ok: false, blocked: false },
          };
        }
        const validatedNext = validateUnfurlTargetUrl(nextResolved);
        if (!validatedNext) {
          return {
            blocked: false,
            canonicalUrl: stripWishlistTrackingParams(currentUrl.toString()),
            domain: normalizeStoreHostname(currentUrl.toString()),
            result: { ok: false, blocked: false },
          };
        }
        currentUrl = validatedNext;
        continue;
      }

      break;
    }
  } catch {
    const canonical = stripWishlistTrackingParams(currentUrl.toString());
    const domain = normalizeStoreHostname(canonical);
    return {
      blocked: false,
      canonicalUrl: canonical,
      domain,
      result: buildFallbackResult(canonical, domain, false),
    };
  }

  const canonicalUrl = stripWishlistTrackingParams(currentUrl.toString());
  const domain = normalizeStoreHostname(canonicalUrl);

  if (!response) {
    return {
      blocked: false,
      canonicalUrl,
      domain,
      result: buildFallbackResult(canonicalUrl, domain, false),
    };
  }

  if (BLOCKED_STATUS_CODES.has(response.status)) {
    return {
      blocked: true,
      canonicalUrl,
      domain,
      result: buildFallbackResult(canonicalUrl, domain, true),
    };
  }

  if (!response.ok) {
    return {
      blocked: false,
      canonicalUrl,
      domain,
      result: buildFallbackResult(canonicalUrl, domain, false),
    };
  }

  const contentType = (response.headers.get('Content-Type') || '').toLowerCase();
  if (
    contentType &&
    !contentType.includes('text/html') &&
    !contentType.includes('application/xhtml')
  ) {
    return {
      blocked: false,
      canonicalUrl,
      domain,
      result: buildFallbackResult(canonicalUrl, domain, false),
    };
  }

  let html = '';
  try {
    html = await readBodyCapped(response, UNFURL_MAX_BYTES);
  } catch {
    return {
      blocked: false,
      canonicalUrl,
      domain,
      result: buildFallbackResult(canonicalUrl, domain, false),
    };
  }

  const parsed = parseWishlistHtmlMetadata(html, canonicalUrl);
  if (parsed.blocked) {
    return {
      blocked: true,
      canonicalUrl,
      domain,
      result: buildFallbackResult(canonicalUrl, domain, true),
    };
  }

  const fallbackTitle = parsed.title || extractTitleFromProductUrl(canonicalUrl);
  const hasAnyRichData = Boolean(parsed.title || parsed.imageUrl || parsed.price);

  if (!hasAnyRichData && !fallbackTitle) {
    return {
      blocked: false,
      canonicalUrl,
      domain,
      result: {
        ok: false,
        blocked: false,
        url: canonicalUrl,
        domain: domain ?? undefined,
      },
    };
  }

  return {
    blocked: false,
    canonicalUrl,
    domain,
    result: {
      ok: true,
      partial: !parsed.title || (!parsed.imageUrl && !parsed.price),
      blocked: false,
      url: canonicalUrl,
      domain: domain ?? undefined,
      title: fallbackTitle,
      imageUrl: parsed.imageUrl,
      price: parsed.price,
      notes: parsed.notes,
    },
  };
}

/**
 * Fetches a product URL safely (SSRF-guarded, max 5 manual redirects, 5.5s timeout, 768 KB cap)
 * and extracts OpenGraph / JSON-LD / Amazon metadata. Retries once with a link-preview UA
 * on WAF/challenge responses before returning a generic URL slug fallback.
 */
export async function unfurlWishlistUrl(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UnfurlWishlistResult> {
  const initialTarget = validateUnfurlTargetUrl(rawUrl);
  if (!initialTarget) {
    return { ok: false, blocked: false };
  }

  const firstAttempt = await attemptUnfurlFetch(initialTarget, fetchImpl, PRIMARY_USER_AGENT);
  if (!firstAttempt.blocked) {
    return firstAttempt.result;
  }

  const retryAttempt = await attemptUnfurlFetch(initialTarget, fetchImpl, RETRY_USER_AGENT);
  if (!retryAttempt.blocked && retryAttempt.result.ok && !retryAttempt.result.partial) {
    return retryAttempt.result;
  }
  if (!retryAttempt.blocked && retryAttempt.result.ok) {
    return retryAttempt.result;
  }

  return buildFallbackResult(
    retryAttempt.canonicalUrl || firstAttempt.canonicalUrl,
    retryAttempt.domain ?? firstAttempt.domain,
    true,
  );
}

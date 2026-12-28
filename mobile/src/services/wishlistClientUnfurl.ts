/**
 * Pure-JS client-side wishlist unfurl fallback (OTA-safe, no native deps).
 * Runs directly on the user's device/residential IP when the Worker unfurler
 * is blocked by retailer bot defenses (Amazon, Best Buy, Target, Walmart).
 */

import type { UnfurlWishlistResult } from '../shared';
import { parseWishlistHtmlMetadata } from '../shared/wishlist-html';
import { normalizeStoreHostname, parseSafeHttpUrl } from '../shared/wishlist-store';
import { stripWishlistTrackingParams } from '../shared/wishlist-url';

export const CLIENT_UNFURL_TIMEOUT_MS = 6000;
export const CLIENT_UNFURL_MAX_BYTES = 768 * 1024;

const MOBILE_CHROME_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

const BLOCKED_STATUS_CODES = new Set([401, 403, 406, 429, 503]);

async function readClientBodyCapped(response: Response, maxBytes: number): Promise<string> {
  if (response.body && typeof response.body.getReader === 'function') {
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

  const text = await response.text();
  return text.length > maxBytes ? text.slice(0, maxBytes) : text;
}

/**
 * Fetches a product URL from the mobile client and extracts OpenGraph / JSON-LD / Amazon
 * metadata using the shared pure-JS parser. Never throws.
 */
export async function unfurlWishlistUrlClient(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UnfurlWishlistResult> {
  const safeTarget = parseSafeHttpUrl(rawUrl);
  if (!safeTarget) {
    return { ok: false, blocked: false };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CLIENT_UNFURL_TIMEOUT_MS);

  try {
    const response = await fetchImpl(safeTarget.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': MOBILE_CHROME_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });

    const canonicalUrl = stripWishlistTrackingParams(response.url || safeTarget.toString());
    const domain = normalizeStoreHostname(canonicalUrl);

    if (BLOCKED_STATUS_CODES.has(response.status)) {
      return {
        ok: false,
        blocked: true,
        url: canonicalUrl,
        domain: domain ?? undefined,
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        blocked: false,
        url: canonicalUrl,
        domain: domain ?? undefined,
      };
    }

    const html = await readClientBodyCapped(response, CLIENT_UNFURL_MAX_BYTES);
    const parsed = parseWishlistHtmlMetadata(html, canonicalUrl);

    if (parsed.blocked) {
      return {
        ok: false,
        blocked: true,
        url: canonicalUrl,
        domain: domain ?? undefined,
      };
    }

    const hasAnyRichData = Boolean(parsed.title || parsed.imageUrl || parsed.price);
    if (!hasAnyRichData) {
      return {
        ok: false,
        blocked: false,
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
      title: parsed.title,
      imageUrl: parsed.imageUrl,
      price: parsed.price,
      notes: parsed.notes,
    };
  } catch {
    return { ok: false, blocked: false };
  } finally {
    clearTimeout(timeoutId);
  }
}

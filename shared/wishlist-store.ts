/**
 * Shared store pill derivation and URL normalization helpers for Wishlist Mode (#489).
 * Kept dependency-free so Web, Mobile, and Cloudflare Workers share identical behavior.
 */

export type WishlistStoreAccent =
  | 'amber'
  | 'red'
  | 'blue'
  | 'slate'
  | 'orange'
  | 'green'
  | 'rose'
  | 'neutral';

export interface WishlistStorePill {
  domain: string;
  label: string;
  accent: WishlistStoreAccent;
  isCurated: boolean;
}

const HOSTNAME_PREFIX_RE = /^(?:www|m|mobile|smile|shop)\./i;

const CURATED_RETAILERS: ReadonlyArray<{
  domains: readonly string[];
  label: string;
  accent: WishlistStoreAccent;
}> = Object.freeze([
  { domains: ['amazon.com', 'a.co', 'amzn.to'], label: 'Amazon', accent: 'amber' },
  { domains: ['target.com'], label: 'Target', accent: 'red' },
  { domains: ['walmart.com'], label: 'Walmart', accent: 'blue' },
  { domains: ['bestbuy.com'], label: 'Best Buy', accent: 'blue' },
  { domains: ['apple.com'], label: 'Apple', accent: 'slate' },
  { domains: ['homedepot.com'], label: 'Home Depot', accent: 'orange' },
  { domains: ['lowes.com'], label: "Lowe's", accent: 'blue' },
  { domains: ['costco.com'], label: 'Costco', accent: 'red' },
  { domains: ['etsy.com'], label: 'Etsy', accent: 'orange' },
  { domains: ['ebay.com'], label: 'eBay', accent: 'blue' },
  { domains: ['rei.com'], label: 'REI', accent: 'green' },
  { domains: ['ikea.com'], label: 'IKEA', accent: 'blue' },
  { domains: ['lego.com'], label: 'LEGO', accent: 'red' },
  { domains: ['sephora.com'], label: 'Sephora', accent: 'rose' },
  { domains: ['nike.com'], label: 'Nike', accent: 'slate' },
]);

/**
 * Parses an HTTP/HTTPS URL safely, returning null for empty, invalid, or non-http(s) strings.
 */
export function parseSafeHttpUrl(raw: string | null | undefined): URL | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Parses an HTTPS-only URL safely (used for product thumbnail images).
 */
export function parseSafeHttpsUrl(raw: string | null | undefined): URL | null {
  const parsed = parseSafeHttpUrl(raw);
  return parsed && parsed.protocol === 'https:' ? parsed : null;
}

/**
 * Extracts and normalizes a hostname by lowercasing and stripping storefront prefixes.
 */
export function normalizeStoreHostname(rawUrl: string | null | undefined): string | null {
  const parsed = parseSafeHttpUrl(rawUrl);
  let host = parsed?.hostname.toLowerCase() ?? '';
  if (!host) return null;
  while (HOSTNAME_PREFIX_RE.test(host)) {
    host = host.replace(HOSTNAME_PREFIX_RE, '');
  }
  return host || null;
}

function findCuratedRetailer(domain: string) {
  return (
    CURATED_RETAILERS.find((retailer) =>
      retailer.domains.some(
        (candidate) => domain === candidate || domain.endsWith(`.${candidate}`),
      ),
    ) ?? null
  );
}

/**
 * Derives a clickable store pill descriptor from `item_url`.
 */
export function getWishlistStorePill(itemUrl: string | null | undefined): WishlistStorePill | null {
  const domain = normalizeStoreHostname(itemUrl);
  if (!domain) return null;
  const retailer = findCuratedRetailer(domain);
  return retailer
    ? { domain, label: retailer.label, accent: retailer.accent, isCurated: true }
    : { domain, label: domain, accent: 'neutral', isCurated: false };
}

const WEB_PILL_CLASSES: Readonly<Record<WishlistStoreAccent, string>> = {
  amber:
    'bg-amber-50 text-amber-800 border-amber-200/80 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30 dark:hover:bg-amber-500/25',
  red: 'bg-red-50 text-red-800 border-red-200/80 hover:bg-red-100 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30 dark:hover:bg-red-500/25',
  blue: 'bg-blue-50 text-blue-800 border-blue-200/80 hover:bg-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30 dark:hover:bg-blue-500/25',
  orange:
    'bg-orange-50 text-orange-800 border-orange-200/80 hover:bg-orange-100 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30 dark:hover:bg-orange-500/25',
  green:
    'bg-emerald-50 text-emerald-800 border-emerald-200/80 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 dark:hover:bg-emerald-500/25',
  rose: 'bg-rose-50 text-rose-800 border-rose-200/80 hover:bg-rose-100 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30 dark:hover:bg-rose-500/25',
  slate:
    'bg-slate-100 text-slate-800 border-slate-300/80 hover:bg-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:border-slate-400/30 dark:hover:bg-slate-500/30',
  neutral:
    'bg-gray-100 text-gray-700 border-gray-200/80 hover:bg-gray-200 dark:bg-white/10 dark:text-gray-200 dark:border-white/15 dark:hover:bg-white/15',
};

interface PillColorToken {
  bg: string;
  fg: string;
  border: string;
}

const DARK_PILL_COLORS: Readonly<Record<WishlistStoreAccent, PillColorToken>> = {
  amber: { bg: 'rgba(245,158,11,0.16)', fg: '#fcd34d', border: 'rgba(245,158,11,0.32)' },
  red: { bg: 'rgba(239,68,68,0.16)', fg: '#fca5a5', border: 'rgba(239,68,68,0.32)' },
  blue: { bg: 'rgba(59,130,246,0.16)', fg: '#93c5fd', border: 'rgba(59,130,246,0.32)' },
  orange: { bg: 'rgba(249,115,22,0.16)', fg: '#fdba74', border: 'rgba(249,115,22,0.32)' },
  green: { bg: 'rgba(16,185,129,0.16)', fg: '#6ee7b7', border: 'rgba(16,185,129,0.32)' },
  rose: { bg: 'rgba(244,63,94,0.16)', fg: '#fda4af', border: 'rgba(244,63,94,0.32)' },
  slate: { bg: 'rgba(148,163,184,0.20)', fg: '#e2e8f0', border: 'rgba(148,163,184,0.35)' },
  neutral: { bg: 'rgba(255,255,255,0.09)', fg: '#e5e7eb', border: 'rgba(255,255,255,0.16)' },
};

const LIGHT_PILL_COLORS: Readonly<Record<WishlistStoreAccent, PillColorToken>> = {
  amber: { bg: '#fffbeb', fg: '#92400e', border: 'rgba(253,230,138,0.85)' },
  red: { bg: '#fef2f2', fg: '#991b1b', border: 'rgba(254,202,202,0.85)' },
  blue: { bg: '#eff6ff', fg: '#1e40af', border: 'rgba(191,219,254,0.85)' },
  orange: { bg: '#fff7ed', fg: '#9a3412', border: 'rgba(254,215,170,0.85)' },
  green: { bg: '#ecfdf5', fg: '#065f46', border: 'rgba(167,243,208,0.85)' },
  rose: { bg: '#fff1f2', fg: '#9f1239', border: 'rgba(254,205,211,0.85)' },
  slate: { bg: '#f1f5f9', fg: '#1e293b', border: 'rgba(203,213,225,0.85)' },
  neutral: { bg: '#f3f4f6', fg: '#374151', border: 'rgba(229,231,235,0.9)' },
};

/**
 * Theme-aware Tailwind classes for rendering a store pill on Web (light + dark mode).
 */
export function getWishlistStorePillWebClasses(accent: WishlistStoreAccent): string {
  return WEB_PILL_CLASSES[accent] ?? WEB_PILL_CLASSES.neutral;
}

/**
 * Theme-aware color tokens for rendering a store pill on Mobile (React Native).
 */
export function getWishlistStorePillColors(
  accent: WishlistStoreAccent,
  isDark: boolean,
): { bg: string; fg: string; border: string } {
  const palette = isDark ? DARK_PILL_COLORS : LIGHT_PILL_COLORS;
  return palette[accent] ?? palette.neutral;
}

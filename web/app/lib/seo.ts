import type { MetaDescriptor } from "react-router";

export const SITE_URL = "https://synx.christran.io";
export const SITE_NAME = "sYnX";
export const DEFAULT_TITLE = "sYnX | Sync your tasks. Execute your day.";
export const DEFAULT_DESCRIPTION =
  "sYnX: Sync your tasks. Execute your day. Real-time collaborative to-do lists, smart scheduling, and spoiler-free wishlists across Web and Android.";
export const DEFAULT_OG_IMAGE = `${SITE_URL}/og-image.png`;

export const SOFTWARE_APPLICATION_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "sYnX",
  applicationCategory: "ProductivityApplication",
  operatingSystem: "Web, Android",
  url: SITE_URL,
  description: DEFAULT_DESCRIPTION,
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
  },
  author: {
    "@type": "Person",
    name: "Chris Tran",
    url: "https://christran.io",
  },
} as const;

export function buildDefaultMeta({
  title = DEFAULT_TITLE,
  description = DEFAULT_DESCRIPTION,
  canonicalUrl,
  ogType = "website",
  noindex = false,
}: {
  title?: string;
  description?: string;
  canonicalUrl?: string;
  ogType?: string;
  noindex?: boolean;
} = {}): MetaDescriptor[] {
  const descriptors: MetaDescriptor[] = [
    { title },
    { name: "description", content: description },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:type", content: ogType },
    { property: "og:site_name", content: SITE_NAME },
    { property: "og:image", content: DEFAULT_OG_IMAGE },
    { property: "og:image:width", content: "1200" },
    { property: "og:image:height", content: "630" },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: title },
    { name: "twitter:description", content: description },
    { name: "twitter:image", content: DEFAULT_OG_IMAGE },
  ];

  if (canonicalUrl) {
    descriptors.push({ property: "og:url", content: canonicalUrl });
    descriptors.push({ tagName: "link", rel: "canonical", href: canonicalUrl });
  }

  if (noindex) {
    descriptors.push({ name: "robots", content: "noindex, nofollow" });
  }

  return descriptors;
}

interface ListMetaCandidate {
  id?: string;
  name?: string | null;
  share_mode?: string | null;
  is_wishlist?: boolean | number | null;
}

interface ListLoaderMetaData {
  activeListId?: string | null;
  lists?: ListMetaCandidate[] | null;
}

/**
 * Generates SEO/OpenGraph metadata for `/list/:id` and `/:id`.
 *
 * Security / Privacy invariant:
 * - Always emits `noindex, nofollow` so user and shared lists are never indexed.
 * - NEVER exposes a list's title, owner, or item count unless the list is
 *   genuinely publicly accessible via its link (`share_mode` is set and not
 *   `"private"`).
 */
export function buildListPageMeta(
  loaderData: ListLoaderMetaData | undefined | null,
  routeListId?: string | null
): MetaDescriptor[] {
  const targetId = routeListId ?? loaderData?.activeListId ?? null;
  const activeList =
    targetId && Array.isArray(loaderData?.lists)
      ? loaderData.lists.find((l) => l && l.id === targetId)
      : undefined;

  const isPubliclyAccessible = Boolean(
    activeList &&
      activeList.share_mode &&
      activeList.share_mode !== "private" &&
      activeList.name &&
      activeList.name.trim().length > 0
  );

  if (!isPubliclyAccessible || !activeList) {
    return buildDefaultMeta({
      title: "Shared List | sYnX",
      description: "Sign in to view this list on sYnX.",
      noindex: true,
    });
  }

  const safeName = activeList.name!.trim();
  const isWishlist = Boolean(activeList.is_wishlist);

  const title = isWishlist
    ? `${safeName} — Wishlist on sYnX`
    : `${safeName} | sYnX`;
  const description = isWishlist
    ? "View and claim items on this wishlist with sYnX."
    : "Collaborate in real time on this list with sYnX.";

  return buildDefaultMeta({
    title,
    description,
    noindex: true,
  });
}

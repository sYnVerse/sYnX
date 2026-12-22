/**
 * Wishlist Mode (#489) server helpers:
 * - Guest claimer cookie validation & SHA-256 hashing
 * - Gift metadata field validation
 * - Fail-closed Surprise Mode claim projection
 */

import {
  parseSafeHttpUrl,
  parseSafeHttpsUrl,
  stripWishlistTrackingParams,
} from "@synx/shared";
import {
  MAX_WISHLIST_CLAIMER_NAME_LENGTH,
  MAX_WISHLIST_NOTES_LENGTH,
  MAX_WISHLIST_PRICE_LENGTH,
  MAX_WISHLIST_URL_LENGTH,
} from "@synx/shared/write-limits";
import { parseWishlistClaimerCookie } from "./auth-cookies.server";

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuidV4(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_V4_RE.test(value.trim());
}

/**
 * Returns the validated `synx_wishlist_claimer` UUIDv4 token from the request, or null if missing/invalid.
 */
export function getWishlistClaimerToken(request: Request): string | null {
  const raw = parseWishlistClaimerCookie(request);
  if (!raw || !isValidUuidV4(raw)) return null;
  return raw.trim();
}

/**
 * Computes a lowercase hex SHA-256 digest using Web Crypto (available in Cloudflare Workers & Node 20+).
 */
export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(hashBuffer);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Returns the SHA-256 hash of the caller's `synx_wishlist_claimer` cookie token, or null if absent/invalid.
 */
export async function getWishlistClaimerTokenHash(request: Request): Promise<string | null> {
  const token = getWishlistClaimerToken(request);
  if (!token) return null;
  return sha256Hex(token);
}

/**
 * Constant-time string comparison for hex digests.
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function normalizeClaimerName(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (!collapsed) return null;
  return collapsed.slice(0, MAX_WISHLIST_CLAIMER_NAME_LENGTH);
}

export interface WishlistItemFieldInput {
  itemUrl?: string | null;
  itemPrice?: string | null;
  itemImageUrl?: string | null;
  itemNotes?: string | null;
}

export interface ValidatedWishlistItemFields {
  itemUrl?: string | null;
  itemPrice?: string | null;
  itemImageUrl?: string | null;
  itemNotes?: string | null;
}

/**
 * Validates and normalizes optional wishlist metadata fields.
 * - `itemUrl`: `http:` or `https:` only (tracking params stripped)
 * - `itemImageUrl`: `https:` only
 * - `itemPrice`: trimmed string <= 40 chars
 * - `itemNotes`: trimmed string <= 1000 chars
 * Fields set to `undefined` are omitted (leave unchanged on update).
 * Empty strings normalize to `null` (clear value).
 */
export function validateWishlistItemFields(
  input: WishlistItemFieldInput
): { ok: true; values: ValidatedWishlistItemFields } | { ok: false; error: string } {
  const values: ValidatedWishlistItemFields = {};

  if (input.itemUrl !== undefined) {
    if (input.itemUrl === null || input.itemUrl.trim() === "") {
      values.itemUrl = null;
    } else {
      const trimmed = input.itemUrl.trim();
      if (trimmed.length > MAX_WISHLIST_URL_LENGTH) {
        return { ok: false, error: `Product URL must be ${MAX_WISHLIST_URL_LENGTH} characters or less.` };
      }
      if (!parseSafeHttpUrl(trimmed)) {
        return { ok: false, error: "Product URL must start with http:// or https://." };
      }
      values.itemUrl = stripWishlistTrackingParams(trimmed);
    }
  }

  if (input.itemImageUrl !== undefined) {
    if (input.itemImageUrl === null || input.itemImageUrl.trim() === "") {
      values.itemImageUrl = null;
    } else {
      const trimmed = input.itemImageUrl.trim();
      if (trimmed.length > MAX_WISHLIST_URL_LENGTH) {
        return { ok: false, error: `Image URL must be ${MAX_WISHLIST_URL_LENGTH} characters or less.` };
      }
      if (!parseSafeHttpsUrl(trimmed)) {
        return { ok: false, error: "Image URL must start with https://." };
      }
      values.itemImageUrl = trimmed;
    }
  }

  if (input.itemPrice !== undefined) {
    if (input.itemPrice === null || input.itemPrice.trim() === "") {
      values.itemPrice = null;
    } else {
      const trimmed = input.itemPrice.trim();
      if (trimmed.length > MAX_WISHLIST_PRICE_LENGTH) {
        return { ok: false, error: `Price must be ${MAX_WISHLIST_PRICE_LENGTH} characters or less.` };
      }
      values.itemPrice = trimmed;
    }
  }

  if (input.itemNotes !== undefined) {
    if (input.itemNotes === null || input.itemNotes.trim() === "") {
      values.itemNotes = null;
    } else {
      const trimmed = input.itemNotes.trim();
      if (trimmed.length > MAX_WISHLIST_NOTES_LENGTH) {
        return { ok: false, error: `Notes must be ${MAX_WISHLIST_NOTES_LENGTH} characters or less.` };
      }
      values.itemNotes = trimmed;
    }
  }

  return { ok: true, values };
}

export interface WishlistListFlags {
  is_wishlist?: number | boolean | null;
  hide_claims_from_owner?: number | boolean | null;
  owner_id: string;
}

export function isListWishlist(list: Pick<WishlistListFlags, "is_wishlist"> | null | undefined): boolean {
  return Boolean(list?.is_wishlist);
}

/**
 * Surprise Mode defaults ON for wishlist lists if `hide_claims_from_owner` is null/undefined.
 */
export function isSurpriseModeActive(list: WishlistListFlags | null | undefined): boolean {
  if (!list || !Boolean(list.is_wishlist)) return false;
  if (list.hide_claims_from_owner === undefined || list.hide_claims_from_owner === null) {
    return true;
  }
  return Boolean(list.hide_claims_from_owner);
}

export interface TodoClaimColumns {
  claimed_at?: number | null;
  claimed_by_user_id?: string | null;
  claimed_by_name?: string | null;
  claimer_token_hash?: string | null;
}

export interface ProjectedClaimState {
  isClaimed: boolean;
  claimedByName: string | null;
  claimedAt: number | null;
  claimedByMe: boolean;
}

export const STRIPPED_CLAIM_STATE: ProjectedClaimState = Object.freeze({
  isClaimed: false,
  claimedByName: null,
  claimedAt: null,
  claimedByMe: false,
});

/**
 * Projects raw D1 claim columns into viewer-safe API fields.
 * - Never exposes `claimed_by_user_id` or `claimer_token_hash`.
 * - Enforces spoiler-free Surprise Mode: owners ALWAYS receive stripped state
 *   while `is_wishlist === 1 && hide_claims_from_owner === 1`.
 */
export function projectTodoClaimState(
  row: TodoClaimColumns,
  list: WishlistListFlags | null | undefined,
  viewer: {
    userId?: string | null;
    isLoggedIn?: boolean;
    claimerTokenHash?: string | null;
  }
): ProjectedClaimState {
  const isOwner = Boolean(viewer.isLoggedIn && viewer.userId && list && list.owner_id === viewer.userId);
  if (isOwner && isSurpriseModeActive(list)) {
    return { ...STRIPPED_CLAIM_STATE };
  }

  const claimedAt = row.claimed_at != null ? Number(row.claimed_at) : null;
  const isClaimed = claimedAt !== null && Number.isFinite(claimedAt);
  if (!isClaimed) {
    return { ...STRIPPED_CLAIM_STATE };
  }

  const matchedUser =
    Boolean(viewer.isLoggedIn && viewer.userId && row.claimed_by_user_id) &&
    row.claimed_by_user_id === viewer.userId;
  const matchedCookie =
    Boolean(viewer.claimerTokenHash && row.claimer_token_hash) &&
    timingSafeEqualStrings(row.claimer_token_hash!, viewer.claimerTokenHash!);

  return {
    isClaimed: true,
    claimedByName: row.claimed_by_name ? String(row.claimed_by_name) : null,
    claimedAt,
    claimedByMe: matchedUser || matchedCookie,
  };
}

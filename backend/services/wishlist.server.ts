/**
 * Wishlist Mode (#489) server helpers:
 * - Guest claimer cookie validation & SHA-256 hashing
 * - Gift metadata field validation
 * - Fail-closed Surprise Mode claim projection
 */

import { parseSafeHttpUrl, parseSafeHttpsUrl, stripWishlistTrackingParams } from '@synx/shared';
import {
  MAX_WISHLIST_CLAIMER_NAME_LENGTH,
  MAX_WISHLIST_NOTES_LENGTH,
  MAX_WISHLIST_PRICE_LENGTH,
  MAX_WISHLIST_URL_LENGTH,
} from '@synx/shared/write-limits';
import { parseWishlistClaimerCookie } from './auth-cookies.server';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuidV4(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_V4_RE.test(value.trim());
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
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(hashBuffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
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
  if (typeof raw !== 'string') return null;
  const collapsed = raw.trim().replace(/\s+/g, ' ');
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

type FieldResult = { ok: true; value: string | null } | { ok: false; error: string };

function validateOptionalTextField(
  raw: string | null,
  maxLength: number,
  label: string,
): FieldResult {
  if (raw === null || raw.trim() === '') return { ok: true, value: null };
  const trimmed = raw.trim();
  if (trimmed.length > maxLength) {
    return { ok: false, error: `${label} must be ${maxLength} characters or less.` };
  }
  return { ok: true, value: trimmed };
}

function validateOptionalUrlField(
  raw: string | null,
  options: {
    label: string;
    schemeError: string;
    isSafe: (url: string) => unknown;
    transform?: (url: string) => string;
  },
): FieldResult {
  const base = validateOptionalTextField(raw, MAX_WISHLIST_URL_LENGTH, options.label);
  if (!base.ok || base.value === null) return base;
  if (!options.isSafe(base.value)) {
    return { ok: false, error: options.schemeError };
  }
  return { ok: true, value: options.transform ? options.transform(base.value) : base.value };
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
  input: WishlistItemFieldInput,
): { ok: true; values: ValidatedWishlistItemFields } | { ok: false; error: string } {
  const values: ValidatedWishlistItemFields = {};

  const checks: Array<[keyof ValidatedWishlistItemFields, () => FieldResult]> = [];
  if (input.itemUrl !== undefined) {
    checks.push([
      'itemUrl',
      () =>
        validateOptionalUrlField(input.itemUrl!, {
          label: 'Product URL',
          schemeError: 'Product URL must start with http:// or https://.',
          isSafe: parseSafeHttpUrl,
          transform: stripWishlistTrackingParams,
        }),
    ]);
  }
  if (input.itemImageUrl !== undefined) {
    checks.push([
      'itemImageUrl',
      () =>
        validateOptionalUrlField(input.itemImageUrl!, {
          label: 'Image URL',
          schemeError: 'Image URL must start with https://.',
          isSafe: parseSafeHttpsUrl,
        }),
    ]);
  }
  if (input.itemPrice !== undefined) {
    checks.push([
      'itemPrice',
      () => validateOptionalTextField(input.itemPrice!, MAX_WISHLIST_PRICE_LENGTH, 'Price'),
    ]);
  }
  if (input.itemNotes !== undefined) {
    checks.push([
      'itemNotes',
      () => validateOptionalTextField(input.itemNotes!, MAX_WISHLIST_NOTES_LENGTH, 'Notes'),
    ]);
  }

  for (const [key, run] of checks) {
    const res = run();
    if (!res.ok) return res;
    values[key] = res.value;
  }

  return { ok: true, values };
}

export interface WishlistListFlags {
  is_wishlist?: number | boolean | null;
  hide_claims_from_owner?: number | boolean | null;
  owner_id: string;
}

export function isListWishlist(
  list: Pick<WishlistListFlags, 'is_wishlist'> | null | undefined,
): boolean {
  return Boolean(list?.is_wishlist);
}

/**
 * Surprise Mode defaults ON for wishlist lists if `hide_claims_from_owner` is null/undefined.
 */
export function isSurpriseModeActive(list: WishlistListFlags | null | undefined): boolean {
  if (!list || !list.is_wishlist) return false;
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
  },
): ProjectedClaimState {
  const isOwner = Boolean(
    viewer.isLoggedIn && viewer.userId && list && list.owner_id === viewer.userId,
  );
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

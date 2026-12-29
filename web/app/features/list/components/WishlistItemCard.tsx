import { useState } from 'react';
import {
  getWishlistStorePill,
  getWishlistStorePillWebClasses,
  parseSafeHttpsUrl,
} from '@synx/shared';
import { isTempTodoId } from '../optimistic-ids';

export interface WishlistItemView {
  id: string;
  text: string;
  itemUrl?: string | null;
  itemPrice?: string | null;
  itemImageUrl?: string | null;
  itemNotes?: string | null;
  isClaimed?: boolean;
  claimedByName?: string | null;
  claimedAt?: number | null;
  claimedByMe?: boolean;
  canDeleteDirectly?: boolean;
  pendingDelete?: boolean;
}

interface WishlistItemCardProps<T extends WishlistItemView = WishlistItemView> {
  todo: T;
  isOwner: boolean;
  canEdit: boolean;
  isWishlistSurpriseMode: boolean;
  onEdit?: (todo: T) => void;
  onDelete?: (todo: T) => void;
  onClaim?: (todoId: string, name: string | null) => Promise<{ ok: boolean; error?: string }>;
  onUnclaim?: (todoId: string) => Promise<{ ok: boolean; error?: string }>;
}

/**
 * Compact gift card for Wishlist Mode (#489).
 * - Owner view (Surprise Mode ON): zero claim indicators.
 * - Guest / non-owner view: Claim gift button with optional inline name input,
 *   Claimed badge, and Unclaim button only when `todo.claimedByMe === true`.
 */
export function WishlistItemCard<T extends WishlistItemView>({
  todo,
  isOwner,
  canEdit,
  isWishlistSurpriseMode,
  onEdit,
  onDelete,
  onClaim,
  onUnclaim,
}: WishlistItemCardProps<T>) {
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const [claimFormOpen, setClaimFormOpen] = useState(false);
  const [claimerName, setClaimerName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isOptimisticPending = isTempTodoId(todo.id);
  const effectiveCanEdit = canEdit && !isOptimisticPending;
  const imgFailed = failedImageUrl !== null && failedImageUrl === (todo.itemImageUrl ?? null);
  const safeImageUrl = !imgFailed ? (parseSafeHttpsUrl(todo.itemImageUrl)?.href ?? null) : null;
  const storePill = getWishlistStorePill(todo.itemUrl);
  const showClaimState = !isOwner || !isWishlistSurpriseMode;
  const isClaimed = showClaimState && Boolean(todo.isClaimed);
  const claimedByMe = showClaimState && Boolean(todo.claimedByMe);

  const handleConfirmClaim = async () => {
    if (isOptimisticPending || !onClaim || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    const res = await onClaim(todo.id, claimerName.trim() || null);
    setSubmitting(false);
    if (res.ok) {
      setClaimFormOpen(false);
      setClaimerName('');
    } else {
      setErrorMsg(res.error || 'Could not claim this gift.');
    }
  };

  const handleUnclaim = async () => {
    if (isOptimisticPending || !onUnclaim || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    const res = await onUnclaim(todo.id);
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Could not unclaim this gift.');
    }
  };

  return (
    <li
      data-testid={`wishlist-card-${todo.id}`}
      data-optimistic-pending={isOptimisticPending ? 'true' : undefined}
      aria-busy={isOptimisticPending || undefined}
      className={`group rounded-2xl border p-3.5 transition-all duration-200 flex flex-col gap-3 ${
        isClaimed && !isOwner
          ? 'bg-emerald-500/[0.04] border-emerald-500/20'
          : 'bg-white/[0.025] hover:bg-white/[0.04] border-white/[0.06]'
      } ${isOptimisticPending ? 'opacity-75' : 'opacity-100'}`}
    >
      <div className="flex items-start gap-3.5 min-w-0">
        {safeImageUrl ? (
          <img
            src={safeImageUrl}
            alt={todo.text}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailedImageUrl(todo.itemImageUrl ?? null)}
            className="w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-xl object-cover shrink-0 bg-white/[0.04] border border-white/[0.06]"
          />
        ) : (
          <div
            className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl shrink-0 bg-white/[0.03] border border-white/[0.06] flex items-center justify-center text-2xl select-none"
            aria-hidden="true"
          >
            🎁
          </div>
        )}

        <div className="min-w-0 flex-1 flex flex-col gap-1.5">
          <div className="flex items-start justify-between gap-2 min-w-0">
            <h3
              className={`text-sm font-semibold leading-snug break-words min-w-0 ${
                isClaimed && !isOwner ? 'text-slate-300' : 'text-slate-100'
              }`}
            >
              {todo.text}
            </h3>

            {effectiveCanEdit && (
              <div className="flex items-center gap-1 shrink-0 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                {onEdit && (
                  <button
                    type="button"
                    onClick={() => onEdit(todo)}
                    title="Edit gift"
                    aria-label="Edit gift"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
                      />
                    </svg>
                  </button>
                )}
                {onDelete && !todo.pendingDelete && (
                  <button
                    type="button"
                    onClick={() => onDelete(todo)}
                    title={
                      !isOwner && todo.canDeleteDirectly === false
                        ? 'Request delete'
                        : 'Remove gift'
                    }
                    aria-label={
                      !isOwner && todo.canDeleteDirectly === false
                        ? 'Request delete'
                        : 'Remove gift'
                    }
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                      />
                    </svg>
                  </button>
                )}
                {todo.pendingDelete && (
                  <span
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/25 text-amber-200 whitespace-nowrap"
                    title="Waiting for the list owner"
                  >
                    Delete requested
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {storePill && todo.itemUrl && (
              <a
                href={todo.itemUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border transition-colors ${getWishlistStorePillWebClasses(storePill.accent)}`}
              >
                <span>{storePill.label}</span>
                <svg
                  className="w-3 h-3 opacity-80"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M14 3h7m0 0v7m0-7L10 14M5 5H3v16h16v-2"
                  />
                </svg>
              </a>
            )}

            {todo.itemPrice && (
              <span className="inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] text-slate-200">
                {todo.itemPrice}
              </span>
            )}

            {showClaimState && isClaimed && (
              <span
                data-testid={`wishlist-claimed-badge-${todo.id}`}
                className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300"
              >
                <span>✓</span>
                <span>{todo.claimedByName ? `Claimed by ${todo.claimedByName}` : 'Claimed'}</span>
              </span>
            )}
          </div>

          {todo.itemNotes && (
            <p className="text-xs text-slate-400 leading-relaxed whitespace-pre-wrap break-words">
              {todo.itemNotes}
            </p>
          )}
        </div>
      </div>

      {/* Non-owner Claim / Unclaim Controls */}
      {!isOwner && !isOptimisticPending && onClaim && onUnclaim && (
        <div className="flex flex-col gap-2 pt-2 border-t border-white/[0.05]">
          {!isClaimed && !claimFormOpen && (
            <div className="flex items-center justify-end">
              <button
                type="button"
                data-testid={`wishlist-claim-btn-${todo.id}`}
                onClick={() => {
                  setErrorMsg(null);
                  setClaimFormOpen(true);
                }}
                className="text-xs font-semibold px-3.5 py-1.5 rounded-xl bg-themeAccentFrom hover:bg-themeAccentTo text-white shadow-sm transition-colors cursor-pointer"
              >
                Claim gift
              </button>
            </div>
          )}

          {!isClaimed && claimFormOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleConfirmClaim();
              }}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
            >
              <input
                type="text"
                value={claimerName}
                onChange={(e) => setClaimerName(e.target.value)}
                maxLength={60}
                placeholder="Your name (optional)"
                className="flex-1 min-w-0 text-xs rounded-xl bg-white/[0.04] border border-white/[0.08] text-slate-100 placeholder-slate-500 px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
              />
              <div className="flex items-center gap-1.5 justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setClaimFormOpen(false);
                    setErrorMsg(null);
                  }}
                  className="text-xs font-semibold px-3 py-1.5 rounded-xl text-slate-400 hover:text-slate-200 bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.06] transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="text-xs font-semibold px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Claiming...' : 'Confirm'}
                </button>
              </div>
            </form>
          )}

          {isClaimed && claimedByMe && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-emerald-300/90 font-medium">
                You claimed this gift
              </span>
              <button
                type="button"
                data-testid={`wishlist-unclaim-btn-${todo.id}`}
                disabled={submitting}
                onClick={() => void handleUnclaim()}
                className="text-xs font-semibold px-3 py-1 rounded-xl text-slate-300 hover:text-rose-300 bg-white/[0.04] hover:bg-rose-500/15 border border-white/[0.08] hover:border-rose-500/30 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Updating...' : 'Unclaim'}
              </button>
            </div>
          )}

          {errorMsg && <p className="text-[11px] text-rose-400 font-medium">{errorMsg}</p>}
        </div>
      )}
    </li>
  );
}

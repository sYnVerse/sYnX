import { useState } from 'react';
import {
  extractTitleFromProductUrl,
  normalizeStoreHostname,
  parseSafeHttpUrl,
  parseSafeHttpsUrl,
  splitWishlistShareText,
  stripWishlistTrackingParams,
  type UnfurlWishlistResult,
} from '@synx/shared';
import type { WishlistItemView } from './WishlistItemCard';
import {
  MAX_TASK_TEXT_LENGTH,
  MAX_WISHLIST_NOTES_LENGTH,
  MAX_WISHLIST_PRICE_LENGTH,
  MAX_WISHLIST_URL_LENGTH,
} from '@synx/shared/write-limits';
import { WebModal } from '~/components/WebModal';

export interface WishlistItemDraft {
  id?: string;
  text: string;
  itemUrl: string;
  itemPrice: string;
  itemImageUrl: string;
  itemNotes: string;
}

function parseOptionalString(raw: object, key: string): string | undefined {
  if (!(key in raw)) return undefined;
  const value: unknown = Reflect.get(raw, key);
  return typeof value === 'string' ? value : undefined;
}

function parseUnfurlWishlistResult(raw: unknown): UnfurlWishlistResult {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false };
  }
  return {
    ok: 'ok' in raw && raw.ok === true,
    partial: 'partial' in raw && raw.partial === true,
    url: parseOptionalString(raw, 'url'),
    domain: parseOptionalString(raw, 'domain'),
    title: parseOptionalString(raw, 'title'),
    imageUrl: parseOptionalString(raw, 'imageUrl'),
    price: parseOptionalString(raw, 'price'),
    notes: parseOptionalString(raw, 'notes'),
  };
}

interface WishlistItemModalProps {
  open: boolean;
  editingTodo: WishlistItemView | null;
  isLoggedIn: boolean;
  onClose: () => void;
  onSave: (draft: WishlistItemDraft) => void;
}

function WishlistItemModalBody({
  editingTodo,
  isLoggedIn,
  onClose,
  onSave,
}: Omit<WishlistItemModalProps, 'open'>) {
  const [title, setTitle] = useState(editingTodo?.text ?? '');
  const [itemUrl, setItemUrl] = useState(editingTodo?.itemUrl ?? '');
  const [itemPrice, setItemPrice] = useState(editingTodo?.itemPrice ?? '');
  const [itemImageUrl, setItemImageUrl] = useState(editingTodo?.itemImageUrl ?? '');
  const [itemNotes, setItemNotes] = useState(editingTodo?.itemNotes ?? '');
  const [isUnfurling, setIsUnfurling] = useState(false);
  const [unfurlHint, setUnfurlHint] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  const runUnfurl = async (rawInput: string, currentTitle: string) => {
    const split = splitWishlistShareText(rawInput);
    const extractedUrl = split.url;
    if (!extractedUrl) {
      setUnfurlHint('Paste a valid http:// or https:// product link to auto-fill details.');
      return;
    }

    const cleanedUrl = stripWishlistTrackingParams(extractedUrl);
    setItemUrl(cleanedUrl);
    if (split.title && !currentTitle.trim()) {
      setTitle(split.title);
    }

    const domain = normalizeStoreHostname(cleanedUrl);
    const slugFallback = extractTitleFromProductUrl(cleanedUrl);

    if (!isLoggedIn) {
      if (!currentTitle.trim() && !split.title && slugFallback) {
        setTitle(slugFallback);
      }
      setUnfurlHint(
        domain
          ? `Sign in to auto-fetch full details from ${domain} — or fill them in below.`
          : 'Sign in to auto-fetch product details.',
      );
      return;
    }

    setIsUnfurling(true);
    setUnfurlHint(null);

    try {
      const res = await fetch('/api/v1/wishlist/unfurl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ url: cleanedUrl }),
      });
      const data = parseUnfurlWishlistResult(await res.json());
      if (data.url) {
        setItemUrl(data.url);
      }
      if (data.ok) {
        if (data.title && !currentTitle.trim() && !split.title) {
          setTitle(data.title);
        }
        if (data.price && !itemPrice.trim()) {
          setItemPrice(data.price);
        }
        if (data.imageUrl && !itemImageUrl.trim()) {
          setPreviewFailed(false);
          setItemImageUrl(data.imageUrl);
        }
        if (data.notes && !itemNotes.trim()) {
          setItemNotes(data.notes);
        }
        if (data.partial) {
          const hintDomain = data.domain || domain || 'this site';
          setUnfurlHint(`Couldn't auto-fetch full details from ${hintDomain} — fill in manually.`);
        }
      } else {
        if (!currentTitle.trim() && !split.title && slugFallback) {
          setTitle(slugFallback);
        }
        const hintDomain = data.domain || domain || 'this site';
        setUnfurlHint(`Couldn't auto-fetch full details from ${hintDomain} — fill in manually.`);
      }
    } catch {
      if (!currentTitle.trim() && !split.title && slugFallback) {
        setTitle(slugFallback);
      }
      const hintDomain = domain || 'this site';
      setUnfurlHint(`Couldn't auto-fetch full details from ${hintDomain} — fill in manually.`);
    } finally {
      setIsUnfurling(false);
    }
  };

  const handlePasteClick = async () => {
    if (!navigator.clipboard?.readText) {
      setUnfurlHint('Clipboard access was denied — paste the link directly into the field.');
      return;
    }
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      setUnfurlHint('Clipboard access was denied — paste the link directly into the field.');
      return;
    }
    if (!text.trim() || !splitWishlistShareText(text).url) {
      setUnfurlHint("Clipboard doesn't contain a valid http:// or https:// product link.");
      return;
    }
    void runUnfurl(text, title);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setValidationError('Gift title is required.');
      return;
    }
    const trimmedUrl = itemUrl.trim();
    if (trimmedUrl && !parseSafeHttpUrl(trimmedUrl)) {
      setValidationError('Product URL must start with http:// or https://.');
      return;
    }
    const trimmedImage = itemImageUrl.trim();
    if (trimmedImage && !parseSafeHttpsUrl(trimmedImage)) {
      setValidationError('Image URL must start with https://.');
      return;
    }
    setValidationError(null);
    onSave({
      id: editingTodo?.id,
      text: trimmedTitle,
      itemUrl: trimmedUrl ? stripWishlistTrackingParams(trimmedUrl) : '',
      itemPrice: itemPrice.trim(),
      itemImageUrl: trimmedImage,
      itemNotes: itemNotes.trim(),
    });
    onClose();
  };

  const previewUrl = !previewFailed ? (parseSafeHttpsUrl(itemImageUrl)?.href ?? null) : null;

  return (
    <WebModal open onRequestClose={onClose} panelClassName="max-w-lg w-full p-6">
      <h3 className="text-base font-bold text-slate-100 mb-1 font-display">
        {editingTodo ? 'Edit Gift' : 'Add Gift'}
      </h3>
      <p className="text-xs text-slate-400 mb-4">
        Paste a product link (or share text) to auto-fill gift details.
      </p>

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label
            htmlFor="wishlist-item-url"
            className="block text-xs font-semibold text-slate-400 mb-1"
          >
            Product URL
          </label>
          <div className="flex gap-2">
            <input
              id="wishlist-item-url"
              type="text"
              value={itemUrl}
              maxLength={MAX_WISHLIST_URL_LENGTH}
              onChange={(e) => {
                setItemUrl(e.target.value);
                setUnfurlHint(null);
              }}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text');
                if (pasted && /https?:\/\//i.test(pasted)) {
                  e.preventDefault();
                  void runUnfurl(pasted, title);
                }
              }}
              placeholder="https://amazon.com/dp/... or paste share text"
              className="flex-1 min-w-0 text-sm rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 placeholder-slate-500 px-3.5 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
            />
            <button
              type="button"
              aria-label="Paste product link from clipboard"
              disabled={isUnfurling}
              onClick={() => void handlePasteClick()}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 transition-colors disabled:opacity-40 cursor-pointer shrink-0"
            >
              {isUnfurling ? 'Fetching…' : 'Paste'}
            </button>
          </div>
          {unfurlHint && <p className="text-[11px] text-amber-300/85 mt-1.5">{unfurlHint}</p>}
        </div>

        <div>
          <label
            htmlFor="wishlist-item-title"
            className="block text-xs font-semibold text-slate-400 mb-1"
          >
            Title <span className="text-rose-400">*</span>
          </label>
          <input
            id="wishlist-item-title"
            type="text"
            value={title}
            maxLength={MAX_TASK_TEXT_LENGTH}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Sony WH-1000XM5 Headphones"
            className="w-full text-sm rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 placeholder-slate-500 px-3.5 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="wishlist-item-price"
              className="block text-xs font-semibold text-slate-400 mb-1"
            >
              Price (optional)
            </label>
            <input
              id="wishlist-item-price"
              type="text"
              value={itemPrice}
              maxLength={MAX_WISHLIST_PRICE_LENGTH}
              onChange={(e) => setItemPrice(e.target.value)}
              placeholder="$49.99"
              className="w-full text-sm rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 placeholder-slate-500 px-3.5 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
            />
          </div>

          <div>
            <label
              htmlFor="wishlist-item-image"
              className="block text-xs font-semibold text-slate-400 mb-1"
            >
              Image URL (https://, optional)
            </label>
            <input
              id="wishlist-item-image"
              type="text"
              value={itemImageUrl}
              maxLength={MAX_WISHLIST_URL_LENGTH}
              onChange={(e) => {
                setPreviewFailed(false);
                setItemImageUrl(e.target.value);
              }}
              placeholder="https://..."
              className="w-full text-sm rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 placeholder-slate-500 px-3.5 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
            />
          </div>
        </div>

        {previewUrl && (
          <div className="flex items-center gap-3 p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
            <img
              src={previewUrl}
              alt="Gift preview"
              referrerPolicy="no-referrer"
              onError={() => setPreviewFailed(true)}
              className="w-14 h-14 rounded-lg object-cover bg-white/[0.04] shrink-0"
            />
            <span className="text-[11px] text-slate-400 truncate">Thumbnail preview</span>
          </div>
        )}

        <div>
          <label
            htmlFor="wishlist-item-notes"
            className="block text-xs font-semibold text-slate-400 mb-1"
          >
            Notes (optional)
          </label>
          <textarea
            id="wishlist-item-notes"
            value={itemNotes}
            maxLength={MAX_WISHLIST_NOTES_LENGTH}
            onChange={(e) => setItemNotes(e.target.value)}
            rows={2}
            placeholder="Size, color, preferred retailer, etc."
            className="w-full text-sm rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 placeholder-slate-500 px-3.5 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 resize-none"
          />
        </div>

        {validationError && <p className="text-xs text-rose-400 font-medium">{validationError}</p>}

        <div className="flex gap-2.5 justify-end pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-semibold text-slate-400 hover:text-slate-200 bg-white/[0.02] hover:bg-white/[0.04] border border-white/[0.05] rounded-xl transition-all cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!title.trim()}
            className="px-4 py-2 text-xs font-semibold text-white bg-themeAccentFrom enabled:hover:bg-themeAccentTo rounded-xl shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {editingTodo ? 'Save Gift' : 'Add Gift'}
          </button>
        </div>
      </form>
    </WebModal>
  );
}

export function WishlistItemModal({
  open,
  editingTodo,
  isLoggedIn,
  onClose,
  onSave,
}: WishlistItemModalProps) {
  if (!open) return null;
  return (
    <WishlistItemModalBody
      key={editingTodo?.id ?? 'new'}
      editingTodo={editingTodo}
      isLoggedIn={isLoggedIn}
      onClose={onClose}
      onSave={onSave}
    />
  );
}

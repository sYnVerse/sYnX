import { useState, type RefObject } from 'react';
import { href, type FetcherWithComponents } from 'react-router';
import type { GuestActionPayload } from '~/guest-context';
import { MAX_CATEGORY_LENGTH, MAX_LIST_NAME_LENGTH } from '@synx/shared/write-limits';
import { PRESET_CATEGORIES } from '@synx/shared';
import { WebModal } from '~/components/WebModal';
import { UnsavedChangesModal } from '~/components/UnsavedChangesModal';
import { useRegisterUnsavedChanges } from '~/hooks/useUnsavedChangesGuard';
import type { GuestList } from '../guest-lists';

interface ListDialogsProps {
  showUnsavedPrompt: boolean;
  setShowUnsavedPrompt: (show: boolean) => void;
  resetSettings: () => void;
  setIsProfileOpen: (open: boolean) => void;
  handleSaveSettings: () => boolean;

  listToRename: { id: string; name: string } | null;
  setListToRename: (val: { id: string; name: string } | null) => void;
  renameInput: string;
  setRenameInput: (val: string) => void;
  renameListInputRef: RefObject<HTMLInputElement | null>;

  isLoggedIn: boolean;
  isSharedServerList: boolean;
  handleGuestAction: (intent: string, payload?: GuestActionPayload) => void;
  listFetcher: FetcherWithComponents<unknown>;

  listToDelete: { id: string; name: string } | null;
  setListToDelete: (val: { id: string; name: string } | null) => void;
  lists: GuestList[];
  userId: string;
  guestLists: GuestList[];
  navigate: (to: string) => void;

  isCreateListOpen: boolean;
  setIsCreateListOpen: (open: boolean) => void;
  createListInputRef: RefObject<HTMLInputElement | null>;
  newListInput: string;
  setNewListInput: (val: string) => void;
  newListCategory: string;
  setNewListCategory: (val: string | ((curr: string) => string)) => void;
  customCategoryInput: string;
  setCustomCategoryInput: (val: string) => void;

  listToEditCategory: {
    id: string;
    name: string;
    category?: string | null;
    is_wishlist?: number | boolean | null;
    hide_claims_from_owner?: number | boolean | null;
  } | null;
  setListToEditCategory: (
    val: {
      id: string;
      name: string;
      category?: string | null;
      is_wishlist?: number | boolean | null;
      hide_claims_from_owner?: number | boolean | null;
    } | null,
  ) => void;
  editCategorySelection: string;
  setEditCategorySelection: (val: string | ((curr: string) => string)) => void;
  editCustomCategoryInput: string;
  setEditCustomCategoryInput: (val: string) => void;
  editCategoryInputRef: RefObject<HTMLInputElement | null>;
}

function resolveCategoryValue(selection: string, customInput: string): string {
  if (selection === 'Custom') return customInput.trim() || 'Custom';
  return selection || '';
}

export function ListDialogs({
  showUnsavedPrompt,
  setShowUnsavedPrompt,
  resetSettings,
  setIsProfileOpen,
  handleSaveSettings,

  listToRename,
  setListToRename,
  renameInput,
  setRenameInput,
  renameListInputRef,

  isLoggedIn,
  isSharedServerList,
  handleGuestAction,
  listFetcher,

  listToDelete,
  setListToDelete,
  lists,
  userId,
  guestLists,
  navigate,

  isCreateListOpen,
  setIsCreateListOpen,
  createListInputRef,
  newListInput,
  setNewListInput,
  newListCategory,
  setNewListCategory,
  customCategoryInput,
  setCustomCategoryInput,

  listToEditCategory,
  setListToEditCategory,
  editCategorySelection,
  setEditCategorySelection,
  editCustomCategoryInput,
  setEditCustomCategoryInput,
  editCategoryInputRef,
}: ListDialogsProps) {
  const [showRenameDiscard, setShowRenameDiscard] = useState(false);
  const [showCreateDiscard, setShowCreateDiscard] = useState(false);
  const [showEditCategoryDiscard, setShowEditCategoryDiscard] = useState(false);

  const [newIsWishlist, setNewIsWishlist] = useState(false);
  const [newHideClaims, setNewHideClaims] = useState(true);
  const [editIsWishlist, setEditIsWishlist] = useState(false);
  const [editHideClaims, setEditHideClaims] = useState(true);
  const [syncedEditListId, setSyncedEditListId] = useState<string | null>(null);

  const currentEditListId = listToEditCategory?.id ?? null;
  if (currentEditListId !== syncedEditListId) {
    setSyncedEditListId(currentEditListId);
    if (listToEditCategory) {
      setEditIsWishlist(Boolean(listToEditCategory.is_wishlist));
      setEditHideClaims(
        listToEditCategory.hide_claims_from_owner === undefined ||
          listToEditCategory.hide_claims_from_owner === null
          ? true
          : Boolean(listToEditCategory.hide_claims_from_owner),
      );
    }
  }

  const initialEditIsWishlist = Boolean(listToEditCategory?.is_wishlist);
  const initialEditHideClaims =
    listToEditCategory?.hide_claims_from_owner === undefined ||
    listToEditCategory?.hide_claims_from_owner === null
      ? true
      : Boolean(listToEditCategory?.hide_claims_from_owner);

  const renameDirty = !!listToRename && renameInput.trim() !== listToRename.name;
  const createDirty =
    isCreateListOpen &&
    (newListInput.trim().length > 0 ||
      newListCategory.length > 0 ||
      customCategoryInput.trim().length > 0 ||
      newIsWishlist);

  const editDirty =
    !!listToEditCategory &&
    (resolveCategoryValue(editCategorySelection, editCustomCategoryInput) !==
      (listToEditCategory.category || '') ||
      editIsWishlist !== initialEditIsWishlist ||
      editHideClaims !== initialEditHideClaims);

  const clearListDialogsDirty = useRegisterUnsavedChanges(
    'list-dialogs',
    renameDirty || createDirty || editDirty,
  );

  const requestCloseRename = () => {
    if (renameDirty) {
      setShowRenameDiscard(true);
      return;
    }
    setListToRename(null);
  };

  const requestCloseCreate = () => {
    if (createDirty) {
      setShowCreateDiscard(true);
      return;
    }
    setNewListInput('');
    setCustomCategoryInput('');
    setIsCreateListOpen(false);
  };

  const requestCloseEditCategory = () => {
    if (editDirty) {
      setShowEditCategoryDiscard(true);
      return;
    }
    setListToEditCategory(null);
  };

  const closeCreateClean = () => {
    setNewListInput('');
    setCustomCategoryInput('');
    setNewIsWishlist(false);
    setNewHideClaims(true);
    setIsCreateListOpen(false);
  };

  const handleCreateListSubmit = () => {
    const trimmedName = newListInput.trim();
    if (!trimmedName) return;

    const finalCategory = resolveCategoryValue(newListCategory, customCategoryInput);
    const effectiveIsWishlist = newIsWishlist;
    if (!isLoggedIn) {
      const newId = crypto.randomUUID();
      handleGuestAction('createList', {
        id: newId,
        name: trimmedName,
        category: finalCategory,
        ...(effectiveIsWishlist ? { isWishlist: true, hideClaimsFromOwner: newHideClaims } : {}),
      });
      closeCreateClean();
      clearListDialogsDirty();
      navigate(href('/:id', { id: newId }));
    } else {
      const payload: Record<string, string> = {
        intent: 'createList',
        listName: trimmedName,
        category: finalCategory,
      };
      if (effectiveIsWishlist) {
        payload.isWishlist = 'true';
        payload.hideClaimsFromOwner = newHideClaims ? 'true' : 'false';
      }
      void listFetcher.submit(payload, { method: 'post' });
      closeCreateClean();
    }
  };

  const handleRenameListSubmit = () => {
    const trimmedName = renameInput.trim();
    if (!listToRename || !trimmedName) return;

    if (!isLoggedIn && !isSharedServerList) {
      handleGuestAction('renameList', { listId: listToRename.id, newName: trimmedName });
    } else {
      void listFetcher.submit(
        { intent: 'renameList', listId: listToRename.id, newName: trimmedName },
        { method: 'post' },
      );
    }
    setListToRename(null);
  };

  const handleEditCategorySubmit = () => {
    if (!listToEditCategory) return;

    const finalCategory = resolveCategoryValue(editCategorySelection, editCustomCategoryInput);
    const wishlistSettingsChanged =
      editIsWishlist !== initialEditIsWishlist || editHideClaims !== initialEditHideClaims;
    if (!isLoggedIn) {
      handleGuestAction('updateListCategory', {
        id: listToEditCategory.id,
        category: finalCategory,
        ...(wishlistSettingsChanged
          ? { isWishlist: editIsWishlist, hideClaimsFromOwner: editHideClaims }
          : {}),
      });
    } else {
      const payload: Record<string, string> = {
        intent: 'updateListCategory',
        listId: listToEditCategory.id,
        category: finalCategory,
      };
      if (wishlistSettingsChanged) {
        payload.isWishlist = editIsWishlist ? 'true' : 'false';
        payload.hideClaimsFromOwner = editHideClaims ? 'true' : 'false';
      }
      void listFetcher.submit(payload, { method: 'post' });
    }
    setListToEditCategory(null);
  };

  return (
    <>
      {/* ── Unsaved Settings Prompt Modal (explicit choice) ── */}
      <WebModal
        open={showUnsavedPrompt}
        onRequestClose={() => setShowUnsavedPrompt(false)}
        dismissible={false}
        blur="md"
        zIndexClassName="z-[60]"
        panelClassName="max-w-md w-full p-6"
        asDialog
        aria-modal="true"
      >
        <h3 className="text-base font-bold text-slate-100 font-display mb-2">
          Unsaved Notification Settings
        </h3>
        <p className="text-xs text-slate-400 mb-6">
          You have unsaved changes to your notification preferences. Would you like to save or
          discard your changes before exiting?
        </p>
        <div className="flex flex-col sm:flex-row gap-2 justify-end">
          <button
            type="button"
            onClick={() => setShowUnsavedPrompt(false)}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 bg-white/[0.05] hover:bg-white/[0.1] transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              resetSettings();
              setShowUnsavedPrompt(false);
              setIsProfileOpen(false);
            }}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-rose-300 bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 transition-colors cursor-pointer"
          >
            Discard
          </button>
          <button
            type="button"
            onClick={() => {
              const saved = handleSaveSettings();
              if (saved) {
                setShowUnsavedPrompt(false);
                setIsProfileOpen(false);
              }
            }}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-themeAccentFrom hover:bg-themeAccentTo shadow-md transition-colors cursor-pointer"
          >
            Save Changes
          </button>
        </div>
      </WebModal>

      {/* ── Rename List Dialog Modal ──────────────────────── */}
      <WebModal
        open={!!listToRename}
        onRequestClose={requestCloseRename}
        closeOnEscape={!showRenameDiscard}
        panelClassName="max-w-sm w-full p-6"
      >
        <h3 className="text-base font-bold text-slate-200 mb-3 font-display">Rename List</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleRenameListSubmit();
          }}
        >
          <input
            ref={renameListInputRef}
            type="text"
            value={renameInput}
            maxLength={MAX_LIST_NAME_LENGTH}
            onChange={(e) => setRenameInput(e.target.value)}
            className="w-full text-sm rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 placeholder-slate-500 px-3.5 py-2.5 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 transition-all duration-200 mb-5"
            placeholder="Enter new list name..."
          />
          <div className="flex gap-2.5 justify-end">
            <button
              type="button"
              onClick={requestCloseRename}
              className="px-3.5 py-2 text-xs font-semibold text-slate-400 hover:text-slate-200 bg-white/[0.02] hover:bg-white/[0.04] border border-white/[0.05] rounded-xl transition-all duration-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!renameInput.trim()}
              className="px-4 py-2 text-xs font-semibold text-white bg-themeAccentFrom enabled:hover:bg-themeAccentTo rounded-xl shadow-lg transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Save Changes
            </button>
          </div>
        </form>
      </WebModal>

      <UnsavedChangesModal
        open={showRenameDiscard}
        title="Unsaved changes"
        message="You have unsaved changes to this list name. Discard them?"
        onCancel={() => setShowRenameDiscard(false)}
        onDiscard={() => {
          setShowRenameDiscard(false);
          setListToRename(null);
        }}
      />

      {/* ── Delete List Dialog Modal (explicit choice) ───── */}
      {listToDelete &&
        (() => {
          const deletingOwned =
            !isLoggedIn || lists.find((l) => l.id === listToDelete.id)?.owner_id === userId;
          return (
            <WebModal
              open
              onRequestClose={() => setListToDelete(null)}
              dismissible={false}
              panelClassName="max-w-sm w-full p-6"
              asDialog
              aria-modal="true"
            >
              <h3 className="text-base font-bold text-slate-200 mb-2 font-display">
                {deletingOwned ? 'Delete this list?' : 'Request list deletion?'}
              </h3>
              <p className="text-xs text-slate-400 mb-5">
                {deletingOwned ? (
                  <>
                    Are you sure you want to delete{' '}
                    <span className="text-rose-400 font-semibold">
                      &quot;{listToDelete.name}&quot;
                    </span>
                    ? This will permanently delete all tasks inside this list. This action is
                    irreversible.
                  </>
                ) : (
                  <>
                    Ask the owner to delete{' '}
                    <span className="text-rose-400 font-semibold">
                      &quot;{listToDelete.name}&quot;
                    </span>
                    ? They&apos;ll need to approve before the list is removed.
                  </>
                )}
              </p>
              <div className="flex gap-2.5 justify-end">
                <button
                  type="button"
                  onClick={() => setListToDelete(null)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-400 hover:text-slate-200 bg-white/[0.02] hover:bg-white/[0.04] border border-white/[0.05] rounded-xl transition-all duration-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!isLoggedIn && !isSharedServerList) {
                      handleGuestAction('deleteList', { listId: listToDelete.id });
                      const remaining = guestLists.filter((l) => l.id !== listToDelete.id);
                      if (remaining.length > 0) {
                        navigate(href('/:id', { id: remaining[0].id }));
                      } else {
                        navigate(href('/:id', { id: userId }));
                      }
                      setListToDelete(null);
                    } else {
                      void listFetcher.submit(
                        { intent: 'deleteList', listId: listToDelete.id },
                        { method: 'post' },
                      );
                      setListToDelete(null);
                    }
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-xl shadow-lg transition-all duration-200"
                >
                  {deletingOwned ? 'Delete List' : 'Send request'}
                </button>
              </div>
            </WebModal>
          );
        })()}

      {/* ── Create List Dialog Modal ──────────────────────── */}
      <WebModal
        open={isCreateListOpen}
        onRequestClose={requestCloseCreate}
        closeOnEscape={!showCreateDiscard}
        panelClassName="max-w-md w-full p-6"
      >
        <h3 className="text-base font-bold text-slate-200 mb-3 font-display">Create New List</h3>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleCreateListSubmit();
          }}
        >
          <label
            htmlFor="create-list-name"
            className="block text-xs font-semibold text-slate-400 mb-1.5"
          >
            List Name
          </label>
          <input
            id="create-list-name"
            ref={createListInputRef}
            type="text"
            value={newListInput}
            maxLength={MAX_LIST_NAME_LENGTH}
            onChange={(e) => setNewListInput(e.target.value)}
            className="w-full text-sm rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 placeholder-slate-500 px-3.5 py-2.5 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 transition-all duration-200 mb-4"
            placeholder="Enter list name (e.g., Shopping, Work)..."
          />

          <span className="block text-xs font-semibold text-slate-400 mb-1.5">
            Select Category Tag
          </span>
          <div className="flex flex-wrap gap-1.5 mb-4">
            <button
              type="button"
              onClick={() => setNewListCategory('')}
              className={`text-xs px-3 py-1.5 rounded-lg border font-medium cursor-pointer transition-all ${
                !newListCategory
                  ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText font-bold shadow-sm'
                  : 'bg-white/[0.02] border-white/[0.06] text-slate-400 hover:text-slate-200'
              }`}
            >
              🚫 None
            </button>
            {PRESET_CATEGORIES.map(({ name, emoji }) => (
              <button
                key={name}
                type="button"
                onClick={() => {
                  const next = newListCategory === name ? '' : name;
                  setNewListCategory(next);
                  if (next === 'Wishlist') {
                    setNewIsWishlist(true);
                    setNewHideClaims(true);
                  }
                }}
                className={`text-xs px-3 py-1.5 rounded-lg border font-medium cursor-pointer transition-all ${
                  newListCategory === name
                    ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText font-bold shadow-sm'
                    : 'bg-white/[0.02] border-white/[0.06] text-slate-400 hover:text-slate-200'
                }`}
              >
                {emoji} {name}
              </button>
            ))}
          </div>

          {newListCategory === 'Custom' && (
            <div className="mb-4">
              <label
                htmlFor="create-list-custom-category"
                className="block text-xs font-semibold text-slate-400 mb-1"
              >
                Custom Category Name
              </label>
              <input
                id="create-list-custom-category"
                type="text"
                value={customCategoryInput}
                maxLength={MAX_CATEGORY_LENGTH}
                onChange={(e) => setCustomCategoryInput(e.target.value)}
                className="w-full text-sm rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 placeholder-slate-500 px-3.5 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
                placeholder="e.g. Project Alpha..."
              />
            </div>
          )}

          <div className="mb-4 rounded-xl bg-white/[0.025] border border-white/[0.06] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <label
                  htmlFor="create-list-wishlist"
                  className="text-xs font-semibold text-slate-200 block cursor-pointer"
                >
                  🎁 Wishlist Mode
                </label>
                <span className="text-[11px] text-slate-400">
                  Let family &amp; friends claim gifts without signing in.
                </span>
              </div>
              <input
                id="create-list-wishlist"
                type="checkbox"
                checked={newIsWishlist}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setNewIsWishlist(checked);
                  if (checked) {
                    setNewHideClaims(true);
                    const hasCategory =
                      (newListCategory && newListCategory !== 'Custom') ||
                      customCategoryInput.trim().length > 0;
                    if (!hasCategory) {
                      setNewListCategory('Wishlist');
                      setCustomCategoryInput('');
                    }
                  }
                }}
                className="w-4 h-4 accent-themeAccentFrom rounded cursor-pointer shrink-0"
              />
            </div>
            {newIsWishlist && (
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.05]">
                <div>
                  <label
                    htmlFor="create-list-surprise"
                    className="text-xs font-semibold text-slate-200 block cursor-pointer"
                  >
                    Surprise Mode
                  </label>
                  <span className="text-[11px] text-slate-400">Hide claimed gifts from me.</span>
                </div>
                <input
                  id="create-list-surprise"
                  type="checkbox"
                  checked={newHideClaims}
                  onChange={(e) => setNewHideClaims(e.target.checked)}
                  className="w-4 h-4 accent-themeAccentFrom rounded cursor-pointer shrink-0"
                />
              </div>
            )}
          </div>

          <div className="flex gap-2.5 justify-end mt-2">
            <button
              type="button"
              onClick={requestCloseCreate}
              className="px-3.5 py-2 text-xs font-semibold text-slate-400 hover:text-slate-200 bg-white/[0.02] hover:bg-white/[0.04] border border-white/[0.05] rounded-xl transition-all duration-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!newListInput.trim()}
              className="px-4 py-2 text-xs font-semibold text-white bg-themeAccentFrom enabled:hover:bg-themeAccentTo rounded-xl shadow-lg transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Create List
            </button>
          </div>
        </form>
      </WebModal>

      <UnsavedChangesModal
        open={showCreateDiscard}
        title="Unsaved changes"
        message="You have unsaved changes for this new list. Discard them?"
        onCancel={() => setShowCreateDiscard(false)}
        onDiscard={() => {
          setShowCreateDiscard(false);
          closeCreateClean();
        }}
      />

      {/* ── Edit List Category Modal ──────────────────────── */}
      <WebModal
        open={!!listToEditCategory}
        onRequestClose={requestCloseEditCategory}
        closeOnEscape={!showEditCategoryDiscard}
        panelClassName="max-w-md w-full p-6"
      >
        <h3 className="text-base font-bold text-slate-200 mb-1 font-display">Edit Category Tag</h3>
        <p className="text-xs text-slate-400 mb-4">
          Set or update the category tag for &quot;{listToEditCategory?.name}&quot;
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleEditCategorySubmit();
          }}
        >
          <div className="flex flex-wrap gap-1.5 mb-4">
            <button
              type="button"
              onClick={() => setEditCategorySelection('')}
              className={`text-xs px-3 py-1.5 rounded-lg border font-medium cursor-pointer transition-all ${
                !editCategorySelection
                  ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText font-bold shadow-sm'
                  : 'bg-white/[0.02] border-white/[0.06] text-slate-400 hover:text-slate-200'
              }`}
            >
              🚫 None
            </button>
            {PRESET_CATEGORIES.map(({ name, emoji }) => (
              <button
                key={name}
                type="button"
                onClick={() => {
                  const next = editCategorySelection === name ? '' : name;
                  setEditCategorySelection(next);
                  if (next === 'Wishlist' && !editIsWishlist) {
                    setEditIsWishlist(true);
                    setEditHideClaims(true);
                  }
                }}
                className={`text-xs px-3 py-1.5 rounded-lg border font-medium cursor-pointer transition-all ${
                  editCategorySelection === name
                    ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText font-bold shadow-sm'
                    : 'bg-white/[0.02] border-white/[0.06] text-slate-400 hover:text-slate-200'
                }`}
              >
                {emoji} {name}
              </button>
            ))}
          </div>

          {editCategorySelection === 'Custom' && (
            <div className="mb-4">
              <label
                htmlFor="edit-list-custom-category"
                className="block text-xs font-semibold text-slate-400 mb-1"
              >
                Custom Category Name
              </label>
              <input
                id="edit-list-custom-category"
                ref={editCategoryInputRef}
                type="text"
                value={editCustomCategoryInput}
                maxLength={MAX_CATEGORY_LENGTH}
                onChange={(e) => setEditCustomCategoryInput(e.target.value)}
                className="w-full text-sm rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 placeholder-slate-500 px-3.5 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
                placeholder="e.g. Special Project..."
              />
            </div>
          )}

          <div className="mb-4 rounded-xl bg-white/[0.025] border border-white/[0.06] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <label
                  htmlFor="edit-list-wishlist"
                  className="text-xs font-semibold text-slate-200 block cursor-pointer"
                >
                  🎁 Wishlist Mode
                </label>
                <span className="text-[11px] text-slate-400">Independent of category tag.</span>
              </div>
              <input
                id="edit-list-wishlist"
                type="checkbox"
                checked={editIsWishlist}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setEditIsWishlist(checked);
                  if (checked) {
                    setEditHideClaims(true);
                    const hasCategory =
                      (editCategorySelection && editCategorySelection !== 'Custom') ||
                      editCustomCategoryInput.trim().length > 0;
                    if (!hasCategory) {
                      setEditCategorySelection('Wishlist');
                      setEditCustomCategoryInput('');
                    }
                  }
                }}
                className="w-4 h-4 accent-themeAccentFrom rounded cursor-pointer shrink-0"
              />
            </div>
            {editIsWishlist && (
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.05]">
                <div>
                  <label
                    htmlFor="edit-list-surprise"
                    className="text-xs font-semibold text-slate-200 block cursor-pointer"
                  >
                    Surprise Mode
                  </label>
                  <span className="text-[11px] text-slate-400">Hide claimed gifts from me.</span>
                </div>
                <input
                  id="edit-list-surprise"
                  type="checkbox"
                  checked={editHideClaims}
                  onChange={(e) => setEditHideClaims(e.target.checked)}
                  className="w-4 h-4 accent-themeAccentFrom rounded cursor-pointer shrink-0"
                />
              </div>
            )}
          </div>

          <div className="flex gap-2.5 justify-end mt-2">
            <button
              type="button"
              onClick={requestCloseEditCategory}
              className="px-3.5 py-2 text-xs font-semibold text-slate-400 hover:text-slate-200 bg-white/[0.02] hover:bg-white/[0.04] border border-white/[0.05] rounded-xl transition-all duration-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-themeAccentFrom hover:bg-themeAccentTo rounded-xl shadow-lg transition-all duration-200"
            >
              Save Category
            </button>
          </div>
        </form>
      </WebModal>

      <UnsavedChangesModal
        open={showEditCategoryDiscard}
        title="Unsaved changes"
        message="You have unsaved category changes. Discard them?"
        onCancel={() => setShowEditCategoryDiscard(false)}
        onDiscard={() => {
          setShowEditCategoryDiscard(false);
          setListToEditCategory(null);
        }}
      />
    </>
  );
}

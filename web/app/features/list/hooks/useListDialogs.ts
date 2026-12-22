import { useEffect, useRef, useState } from "react";

interface UseListDialogsOptions {
  showUnsavedPrompt: boolean;
  showActivityModal: boolean;
  isChangelogOpen: boolean;
  isProfileOpen: boolean;
  /** Kept for call-site compatibility; Escape is owned by WebModal now. */
  setShowUnsavedPrompt?: (show: boolean) => void;
  setShowActivityModal?: (show: boolean) => void;
  handleCloseChangelog?: () => void;
  requestCloseProfile?: () => void;
}

/**
 * List-page dialog open state. Escape / outside dismiss are owned by WebModal
 * on each dialog (including dirty ask-before-close and explicit-choice mode).
 */
export function useListDialogs(options: UseListDialogsOptions) {
  const [listToDelete, setListToDelete] = useState<{ id: string; name: string } | null>(null);
  const [listToRename, setListToRename] = useState<{ id: string; name: string } | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [isCreateListOpen, setIsCreateListOpen] = useState(false);
  const [newListInput, setNewListInput] = useState("");
  const [newListCategory, setNewListCategory] = useState("");
  const [customCategoryInput, setCustomCategoryInput] = useState("");

  const [listToEditCategory, setListToEditCategory] = useState<{
    id: string;
    name: string;
    category?: string | null;
    is_wishlist?: number | boolean | null;
    hide_claims_from_owner?: number | boolean | null;
  } | null>(null);
  const [editCategorySelection, setEditCategorySelection] = useState("");
  const [editCustomCategoryInput, setEditCustomCategoryInput] = useState("");

  const renameListInputRef = useRef<HTMLInputElement>(null);
  const createListInputRef = useRef<HTMLInputElement>(null);
  const editCategoryInputRef = useRef<HTMLInputElement>(null);

  const isAnyModalOpen =
    options.isProfileOpen ||
    options.isChangelogOpen ||
    !!listToRename ||
    !!listToDelete ||
    isCreateListOpen ||
    !!listToEditCategory ||
    options.showUnsavedPrompt ||
    options.showActivityModal;

  useEffect(() => {
    if (listToRename) {
      renameListInputRef.current?.focus();
    }
  }, [listToRename]);

  useEffect(() => {
    if (isCreateListOpen) {
      createListInputRef.current?.focus();
    }
  }, [isCreateListOpen]);

  useEffect(() => {
    if (listToEditCategory && editCategorySelection === "Custom") {
      editCategoryInputRef.current?.focus();
    }
  }, [listToEditCategory, editCategorySelection]);

  return {
    listToDelete,
    setListToDelete,
    listToRename,
    setListToRename,
    renameInput,
    setRenameInput,
    isCreateListOpen,
    setIsCreateListOpen,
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
    renameListInputRef,
    createListInputRef,
    editCategoryInputRef,
    isAnyModalOpen,
  };
}

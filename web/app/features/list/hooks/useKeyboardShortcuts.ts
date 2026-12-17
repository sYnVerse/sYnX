import { useEffect, useRef } from "react";

export type ShortcutAction =
  | "focus_search"
  | "focus_quick_add"
  | "next_task"
  | "prev_task"
  | "toggle_cheat_sheet"
  | "close_cheat_sheet"
  | "toggle_global_search"
  | "exit_selection_mode";

export interface ShortcutKeyEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: EventTarget | null;
}

export interface ResolveShortcutOptions {
  isModalOpen?: boolean;
  isCheatSheetOpen?: boolean;
  isGlobalSearchOpen?: boolean;
  isSelectionMode?: boolean;
}

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * Returns true when the event target is a form control or contenteditable element
 * where single-key shortcuts must be suppressed.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
    closest?: (selector: string) => unknown;
  };

  if (typeof el.tagName === "string" && EDITABLE_TAGS.has(el.tagName.toUpperCase())) {
    return true;
  }

  if (el.isContentEditable) {
    return true;
  }

  if (typeof el.getAttribute === "function") {
    const ce = el.getAttribute("contenteditable");
    if (ce !== null && ce !== "false") {
      return true;
    }
  }

  if (typeof el.closest === "function") {
    const editableAncestor = el.closest('[contenteditable]:not([contenteditable="false"])');
    if (editableAncestor) {
      return true;
    }
  }

  return false;
}

/**
 * Returns true if any modal dialog is currently open in the document.
 */
export function hasOpenModalInDom(doc: Document | undefined): boolean {
  if (!doc || typeof doc.querySelector !== "function") return false;
  return Boolean(doc.querySelector('[aria-modal="true"], [role="dialog"], dialog[open]'));
}

/**
 * Resolves a keydown event into a global shortcut action, or null when suppressed.
 *
 * `Cmd/Ctrl+K` (without `Alt`) toggles the global quick switcher even when focus is in
 * an input, unless another non-switcher modal is open.
 */
export function resolveShortcutAction(
  e: ShortcutKeyEventLike,
  options: ResolveShortcutOptions = {}
): ShortcutAction | null {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
    if (options.isModalOpen && !options.isGlobalSearchOpen) {
      return null;
    }
    return "toggle_global_search";
  }

  if (e.ctrlKey || e.metaKey || e.altKey) {
    return null;
  }

  if (e.key === "Escape" && options.isCheatSheetOpen) {
    return "close_cheat_sheet";
  }

  if (isEditableTarget(e.target)) {
    return null;
  }

  if (
    e.key === "Escape" &&
    options.isSelectionMode &&
    !options.isModalOpen &&
    !options.isCheatSheetOpen &&
    !options.isGlobalSearchOpen
  ) {
    return "exit_selection_mode";
  }

  if (e.key === "?" && options.isCheatSheetOpen && !options.isModalOpen && !options.isGlobalSearchOpen) {
    return "toggle_cheat_sheet";
  }

  if (options.isModalOpen || options.isCheatSheetOpen || options.isGlobalSearchOpen) {
    return null;
  }

  switch (e.key) {
    case "/":
      return "focus_search";
    case "n":
    case "N":
    case "c":
    case "C":
      return "focus_quick_add";
    case "j":
    case "J":
      return "next_task";
    case "k":
    case "K":
      return "prev_task";
    case "?":
      return "toggle_cheat_sheet";
    default:
      return null;
  }
}

export interface UseKeyboardShortcutsOptions {
  enabled?: boolean;
  isModalOpen?: boolean;
  isCheatSheetOpen?: boolean;
  isGlobalSearchOpen?: boolean;
  isSelectionMode?: boolean;
  onFocusSearch?: () => boolean | void;
  onFocusQuickAdd?: () => boolean | void;
  onNavigateTask?: (direction: "next" | "prev") => void;
  onToggleCheatSheet?: () => void;
  onCloseCheatSheet?: () => void;
  onToggleGlobalSearch?: () => void;
  onExitSelectionMode?: () => void;
}

/**
 * Registers global keyboard shortcuts on Web while respecting form inputs,
 * contenteditable regions, open modals, and modifier key combinations.
 */
export function useKeyboardShortcuts({
  enabled = true,
  isModalOpen = false,
  isCheatSheetOpen = false,
  isGlobalSearchOpen = false,
  isSelectionMode = false,
  onFocusSearch,
  onFocusQuickAdd,
  onNavigateTask,
  onToggleCheatSheet,
  onCloseCheatSheet,
  onToggleGlobalSearch,
  onExitSelectionMode,
}: UseKeyboardShortcutsOptions): void {
  const handlersRef = useRef({
    onFocusSearch,
    onFocusQuickAdd,
    onNavigateTask,
    onToggleCheatSheet,
    onCloseCheatSheet,
    onToggleGlobalSearch,
    onExitSelectionMode,
  });

  useEffect(() => {
    handlersRef.current = {
      onFocusSearch,
      onFocusQuickAdd,
      onNavigateTask,
      onToggleCheatSheet,
      onCloseCheatSheet,
      onToggleGlobalSearch,
      onExitSelectionMode,
    };
  });

  useEffect(() => {
    if (!enabled || typeof document === "undefined") return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const domModalOpen = hasOpenModalInDom(document);
      const action = resolveShortcutAction(e, {
        isModalOpen:
          isModalOpen ||
          (!isCheatSheetOpen && !isGlobalSearchOpen && domModalOpen),
        isCheatSheetOpen,
        isGlobalSearchOpen,
        isSelectionMode,
      });
      if (!action) return;

      const handlers = handlersRef.current;
      switch (action) {
        case "focus_search":
          if (handlers.onFocusSearch?.() !== false) {
            e.preventDefault();
          }
          break;
        case "focus_quick_add":
          if (handlers.onFocusQuickAdd?.() !== false) {
            e.preventDefault();
          }
          break;
        case "next_task":
          e.preventDefault();
          handlers.onNavigateTask?.("next");
          break;
        case "prev_task":
          e.preventDefault();
          handlers.onNavigateTask?.("prev");
          break;
        case "toggle_cheat_sheet":
          e.preventDefault();
          handlers.onToggleCheatSheet?.();
          break;
        case "close_cheat_sheet":
          e.preventDefault();
          handlers.onCloseCheatSheet?.();
          break;
        case "toggle_global_search":
          e.preventDefault();
          handlers.onToggleGlobalSearch?.();
          break;
        case "exit_selection_mode":
          e.preventDefault();
          handlers.onExitSelectionMode?.();
          break;
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [enabled, isModalOpen, isCheatSheetOpen, isGlobalSearchOpen, isSelectionMode]);
}

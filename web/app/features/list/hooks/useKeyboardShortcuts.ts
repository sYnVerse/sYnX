import { useEffect, useRef } from 'react';

export type ShortcutAction =
  | 'focus_search'
  | 'focus_quick_add'
  | 'next_task'
  | 'prev_task'
  | 'toggle_cheat_sheet'
  | 'close_cheat_sheet'
  | 'toggle_global_search'
  | 'exit_selection_mode';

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

interface EditableElementLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const CONTENT_EDITABLE_ANCESTOR_SELECTOR = '[contenteditable]:not([contenteditable="false"])';

const SINGLE_KEY_ACTIONS: Readonly<Record<string, ShortcutAction>> = {
  '/': 'focus_search',
  n: 'focus_quick_add',
  N: 'focus_quick_add',
  c: 'focus_quick_add',
  C: 'focus_quick_add',
  j: 'next_task',
  J: 'next_task',
  k: 'prev_task',
  K: 'prev_task',
  '?': 'toggle_cheat_sheet',
};

function hasEditableTag(el: EditableElementLike): boolean {
  return typeof el.tagName === 'string' && EDITABLE_TAGS.has(el.tagName.toUpperCase());
}

function hasContentEditableAttribute(el: EditableElementLike): boolean {
  if (typeof el.getAttribute !== 'function') return false;
  const ce = el.getAttribute('contenteditable');
  return ce !== null && ce !== 'false';
}

function isInsideContentEditable(el: EditableElementLike): boolean {
  return (
    typeof el.closest === 'function' && Boolean(el.closest(CONTENT_EDITABLE_ANCESTOR_SELECTOR))
  );
}

/**
 * Returns true when the event target is a form control or contenteditable element
 * where single-key shortcuts must be suppressed.
 */
function isEditableElementLike(target: object): target is EditableElementLike {
  return 'tagName' in target || 'isContentEditable' in target || 'getAttribute' in target;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object' || !isEditableElementLike(target)) return false;
  if (hasEditableTag(target) || target.isContentEditable) return true;
  return hasContentEditableAttribute(target) || isInsideContentEditable(target);
}

/**
 * Returns true if any modal dialog is currently open in the document.
 */
export function hasOpenModalInDom(doc: Document | undefined): boolean {
  if (!doc || typeof doc.querySelector !== 'function') return false;
  return Boolean(doc.querySelector('[aria-modal="true"], [role="dialog"], dialog[open]'));
}

function isCmdOrCtrlK(e: ShortcutKeyEventLike): boolean {
  const hasPrimaryMod = e.metaKey || e.ctrlKey;
  return hasPrimaryMod && !e.altKey && e.key.toLowerCase() === 'k';
}

function hasAnyModifier(e: ShortcutKeyEventLike): boolean {
  return e.ctrlKey || e.metaKey || e.altKey;
}

function isOtherOverlayOpen(options: ResolveShortcutOptions): boolean {
  return Boolean(options.isModalOpen || options.isCheatSheetOpen || options.isGlobalSearchOpen);
}

function resolveOverlayShortcut(
  key: string,
  options: ResolveShortcutOptions,
): ShortcutAction | null {
  if (key === 'Escape' && options.isSelectionMode && !isOtherOverlayOpen(options)) {
    return 'exit_selection_mode';
  }
  const canToggleCheatSheet =
    options.isCheatSheetOpen && !options.isModalOpen && !options.isGlobalSearchOpen;
  if (key === '?' && canToggleCheatSheet) {
    return 'toggle_cheat_sheet';
  }
  return null;
}

/**
 * Resolves a keydown event into a global shortcut action, or null when suppressed.
 *
 * `Cmd/Ctrl+K` (without `Alt`) toggles the global quick switcher even when focus is in
 * an input, unless another non-switcher modal is open.
 */
export function resolveShortcutAction(
  e: ShortcutKeyEventLike,
  options: ResolveShortcutOptions = {},
): ShortcutAction | null {
  if (isCmdOrCtrlK(e)) {
    const blockedByOtherModal = Boolean(options.isModalOpen && !options.isGlobalSearchOpen);
    return blockedByOtherModal ? null : 'toggle_global_search';
  }

  if (hasAnyModifier(e)) return null;
  if (e.key === 'Escape' && options.isCheatSheetOpen) return 'close_cheat_sheet';
  if (isEditableTarget(e.target)) return null;

  const overlayAction = resolveOverlayShortcut(e.key, options);
  if (overlayAction) return overlayAction;
  if (isOtherOverlayOpen(options)) return null;

  return SINGLE_KEY_ACTIONS[e.key] ?? null;
}

export interface UseKeyboardShortcutsOptions {
  enabled?: boolean;
  isModalOpen?: boolean;
  isCheatSheetOpen?: boolean;
  isGlobalSearchOpen?: boolean;
  isSelectionMode?: boolean;
  onFocusSearch?: () => boolean | void;
  onFocusQuickAdd?: () => boolean | void;
  onNavigateTask?: (direction: 'next' | 'prev') => void;
  onToggleCheatSheet?: () => void;
  onCloseCheatSheet?: () => void;
  onToggleGlobalSearch?: () => void;
  onExitSelectionMode?: () => void;
}

type ShortcutHandlers = Pick<
  UseKeyboardShortcutsOptions,
  | 'onFocusSearch'
  | 'onFocusQuickAdd'
  | 'onNavigateTask'
  | 'onToggleCheatSheet'
  | 'onCloseCheatSheet'
  | 'onToggleGlobalSearch'
  | 'onExitSelectionMode'
>;

function dispatchShortcutAction(
  action: ShortcutAction,
  handlers: ShortcutHandlers,
  e: KeyboardEvent,
): void {
  if (action === 'focus_search') {
    if (handlers.onFocusSearch?.() !== false) e.preventDefault();
    return;
  }
  if (action === 'focus_quick_add') {
    if (handlers.onFocusQuickAdd?.() !== false) e.preventDefault();
    return;
  }
  e.preventDefault();
  switch (action) {
    case 'next_task':
      handlers.onNavigateTask?.('next');
      break;
    case 'prev_task':
      handlers.onNavigateTask?.('prev');
      break;
    case 'toggle_cheat_sheet':
      handlers.onToggleCheatSheet?.();
      break;
    case 'close_cheat_sheet':
      handlers.onCloseCheatSheet?.();
      break;
    case 'toggle_global_search':
      handlers.onToggleGlobalSearch?.();
      break;
    case 'exit_selection_mode':
      handlers.onExitSelectionMode?.();
      break;
  }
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
  const handlersRef = useRef<ShortcutHandlers>({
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
    if (!enabled || typeof document === 'undefined') return undefined;

    const handleKeyDown = (e: KeyboardEvent) => {
      const domModalOpen = hasOpenModalInDom(document);
      const effectiveModalOpen =
        isModalOpen || (!isCheatSheetOpen && !isGlobalSearchOpen && domModalOpen);
      const action = resolveShortcutAction(e, {
        isModalOpen: effectiveModalOpen,
        isCheatSheetOpen,
        isGlobalSearchOpen,
        isSelectionMode,
      });
      if (!action) return;
      dispatchShortcutAction(action, handlersRef.current, e);
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled, isModalOpen, isCheatSheetOpen, isGlobalSearchOpen, isSelectionMode]);
}

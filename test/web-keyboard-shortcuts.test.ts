import { describe, expect, it } from 'vitest';
import {
  hasOpenModalInDom,
  isEditableTarget,
  resolveShortcutAction,
  type ShortcutKeyEventLike,
} from '../web/app/features/list/hooks/useKeyboardShortcuts';

function makeTarget(props: {
  tagName: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => object | null;
}): EventTarget {
  const el = Object.create(EventTarget.prototype);
  return Object.assign(el, props);
}

function makeKeyEvent(
  key: string,
  overrides: Partial<ShortcutKeyEventLike> = {},
): ShortcutKeyEventLike {
  return {
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: makeTarget({ tagName: 'BODY' }),
    ...overrides,
  };
}

describe('Web global keyboard shortcuts (#398)', () => {
  it('dispatches /, n, c, j, k, and ? when no input or modal is active', () => {
    expect(resolveShortcutAction(makeKeyEvent('/'))).toBe('focus_search');
    expect(resolveShortcutAction(makeKeyEvent('n'))).toBe('focus_quick_add');
    expect(resolveShortcutAction(makeKeyEvent('N'))).toBe('focus_quick_add');
    expect(resolveShortcutAction(makeKeyEvent('c'))).toBe('focus_quick_add');
    expect(resolveShortcutAction(makeKeyEvent('C'))).toBe('focus_quick_add');
    expect(resolveShortcutAction(makeKeyEvent('j'))).toBe('next_task');
    expect(resolveShortcutAction(makeKeyEvent('k'))).toBe('prev_task');
    expect(resolveShortcutAction(makeKeyEvent('?'))).toBe('toggle_cheat_sheet');
  });

  it('never hijacks modifier shortcuts such as Ctrl/Cmd+C or Alt+N', () => {
    expect(resolveShortcutAction(makeKeyEvent('c', { ctrlKey: true }))).toBeNull();
    expect(resolveShortcutAction(makeKeyEvent('c', { metaKey: true }))).toBeNull();
    expect(resolveShortcutAction(makeKeyEvent('n', { ctrlKey: true }))).toBeNull();
    expect(resolveShortcutAction(makeKeyEvent('n', { altKey: true }))).toBeNull();
    expect(resolveShortcutAction(makeKeyEvent('/', { metaKey: true }))).toBeNull();
  });

  it('strictly suppresses shortcuts inside input, textarea, select, and contenteditable targets', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT', 'input', 'textarea']) {
      const target = makeTarget({ tagName });
      expect(isEditableTarget(target)).toBe(true);
      expect(resolveShortcutAction(makeKeyEvent('/', { target }))).toBeNull();
      expect(resolveShortcutAction(makeKeyEvent('n', { target }))).toBeNull();
      expect(resolveShortcutAction(makeKeyEvent('?', { target }))).toBeNull();
    }

    const contentEditableEl = makeTarget({
      tagName: 'DIV',
      isContentEditable: true,
    });
    expect(isEditableTarget(contentEditableEl)).toBe(true);
    expect(resolveShortcutAction(makeKeyEvent('j', { target: contentEditableEl }))).toBeNull();

    const nestedInContentEditable = makeTarget({
      tagName: 'SPAN',
      isContentEditable: false,
      getAttribute: () => null,
      closest: (sel: string) => (sel.includes('contenteditable') ? {} : null),
    });
    expect(isEditableTarget(nestedInContentEditable)).toBe(true);
    expect(
      resolveShortcutAction(makeKeyEvent('k', { target: nestedInContentEditable })),
    ).toBeNull();
  });

  it('suppresses shortcuts when a modal is open, except Escape closing the cheat sheet', () => {
    expect(resolveShortcutAction(makeKeyEvent('/'), { isModalOpen: true })).toBeNull();
    expect(resolveShortcutAction(makeKeyEvent('?'), { isModalOpen: true })).toBeNull();
    expect(resolveShortcutAction(makeKeyEvent('Escape'), { isModalOpen: true })).toBeNull();

    // When cheat sheet is open without another modal, ? toggles it and Escape closes it
    expect(
      resolveShortcutAction(makeKeyEvent('/'), { isCheatSheetOpen: true, isModalOpen: false }),
    ).toBeNull();
    expect(
      resolveShortcutAction(makeKeyEvent('?'), { isCheatSheetOpen: true, isModalOpen: false }),
    ).toBe('toggle_cheat_sheet');
    expect(
      resolveShortcutAction(makeKeyEvent('?'), { isCheatSheetOpen: true, isModalOpen: true }),
    ).toBeNull();
    expect(
      resolveShortcutAction(makeKeyEvent('Escape'), {
        isModalOpen: true,
        isCheatSheetOpen: true,
      }),
    ).toBe('close_cheat_sheet');
  });

  it('detects open modal dialogs in the DOM', () => {
    expect(hasOpenModalInDom(undefined)).toBe(false);
    expect(
      hasOpenModalInDom(
        Object.assign(Object.create(Document.prototype), { querySelector: () => null }),
      ),
    ).toBe(false);
    expect(
      hasOpenModalInDom(
        Object.assign(Object.create(Document.prototype), { querySelector: () => ({}) }),
      ),
    ).toBe(true);
  });
});

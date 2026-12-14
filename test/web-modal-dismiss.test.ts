import type { ComponentProps, ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { type El, findFirst, findAll, collectText } from "./helpers/jsxTree";

// Covers the shared web dialog shell (WebModal) and the explicit-choice
// UnsavedChangesModal: ordinary dialogs close on an outside click and on Escape,
// confirmations stay open until a button is pressed, and callers can guard
// closing when there are unsaved changes.

const mocks = vi.hoisted(() => {
  type Effect = { fn: () => void | (() => void); cleanup?: void | (() => void) };
  const effects: Effect[] = [];
  let hookStates: unknown[] = [];
  let hookIndex = 0;

  const resetHooks = () => {
    effects.length = 0;
    hookStates = [];
    hookIndex = 0;
  };
  const beginRender = () => {
    hookIndex = 0;
  };

  const useEffect = (fn: () => void | (() => void)) => {
    const entry: Effect = { fn };
    entry.cleanup = fn();
    effects.push(entry);
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for("react.fragment") };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useEffect,
    useEffectEvent: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(hookStates[idx] as T) : next;
      };
      return [hookStates[idx] as T, setState] as const;
    },
    useRef: <T>(initial: T) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx] as { current: T };
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useMemo: <T>(factory: () => T) => factory(),
    useOptimistic: <T>(passthrough: T) => [passthrough, () => {}] as const,
    useContext: (ctx: { _currentValue?: unknown }) => ctx?._currentValue,
    createContext: <T>(defaultValue: T) => ({
      _currentValue: defaultValue,
      Provider: ({ children }: { children?: ReactNode }) => children,
    }),
  };
  react.default = react;

  const makeFetcher = () => ({
    state: "idle",
    data: undefined,
    Form: "form",
    submit: vi.fn(),
    load: vi.fn(),
  });

  return { effects, react, jsxRuntime, resetHooks, beginRender, makeFetcher };
});

vi.mock("react", () => mocks.react);
vi.mock("../node_modules/react", () => mocks.react);
vi.mock("../node_modules/react/index.js", () => mocks.react);
vi.mock("react/jsx-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-runtime.js", () => mocks.jsxRuntime);
vi.mock("react/jsx-dev-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-dev-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-dev-runtime.js", () => mocks.jsxRuntime);
vi.mock("react-router", () => ({
  useFetcher: () => mocks.makeFetcher(),
  href: (path: string) => path,
}));
vi.mock("../web/app/guest-context", () => ({
  GUEST_REMINDER_HINT: "Sign in to enable reminders",
  GuestContext: {
    _currentValue: {
      isLoggedIn: true,
      canSetReminders: true,
      onGuestAction: vi.fn(),
    },
  },
}));

import { WebModal } from "../web/app/components/WebModal";
import { UnsavedChangesModal } from "../web/app/components/UnsavedChangesModal";
import { SubtaskCompletionModal } from "../web/app/features/list/components/SubtaskCompletionModal";
import { ListDialogs } from "../web/app/features/list/components/ListDialogs";
import { EditTaskModal } from "../web/app/components/calendar/EditTaskModal";
import { QuickAddTaskModal } from "../web/app/components/calendar/QuickAddTaskModal";

type KeyListener = (event: { key: string; preventDefault: () => void }) => void;

function expandTree(node: unknown, stopAt: Set<unknown> = new Set()): unknown {
  if (node == null || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map((child) => expandTree(child, stopAt));
  const el = node as El;
  if (typeof el.type === "function" && !stopAt.has(el.type)) {
    const rendered = (el.type as (props: Record<string, unknown>) => unknown)(el.props);
    return expandTree(rendered, stopAt);
  }
  if (el.props?.children !== undefined) {
    return {
      ...el,
      props: {
        ...el.props,
        children: expandTree(el.props.children, stopAt),
      },
    };
  }
  return el;
}

const textOf = (node: unknown) => collectText(node).replace(/\s+/g, " ");

const buttonLabelled = (tree: unknown, label: string) =>
  findFirst(tree, (el) => el.type === "button" && collectText(el).trim() === label) ?? undefined;

const dismissButton = (tree: unknown) =>
  findFirst(tree, (el) => el.type === "button" && el.props["aria-label"] === "Dismiss") ??
  undefined;

let keydownListeners: KeyListener[];
let originalDocument: unknown;
let originalWindow: unknown;
let originalFetch: unknown;

beforeEach(() => {
  mocks.resetHooks();
  keydownListeners = [];
  originalDocument = (globalThis as { document?: unknown }).document;
  originalWindow = (globalThis as { window?: unknown }).window;
  originalFetch = (globalThis as { fetch?: unknown }).fetch;
  (globalThis as { document?: unknown }).document = {
    addEventListener: vi.fn((type: string, listener: KeyListener) => {
      if (type === "keydown") keydownListeners.push(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: KeyListener) => {
      if (type === "keydown") {
        keydownListeners = keydownListeners.filter((l) => l !== listener);
      }
    }),
  };
  (globalThis as { window?: unknown }).window = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  (globalThis as { fetch?: unknown }).fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ completions: [] }),
  });
});

afterEach(() => {
  (globalThis as { document?: unknown }).document = originalDocument;
  (globalThis as { window?: unknown }).window = originalWindow;
  (globalThis as { fetch?: unknown }).fetch = originalFetch;
});

function renderDialog(props: Partial<ComponentProps<typeof WebModal>> = {}) {
  const onRequestClose = vi.fn();
  const marker = { type: "marker", props: {}, key: null };
  const tree = WebModal({
    open: true,
    onRequestClose,
    children: marker as unknown as ReactNode,
    ...props,
  });
  return { tree, onRequestClose, marker };
}

function renderPrompt(props: Partial<ComponentProps<typeof UnsavedChangesModal>> = {}) {
  const onCancel = vi.fn();
  const onDiscard = vi.fn();
  const raw = UnsavedChangesModal({
    open: true,
    onCancel,
    onDiscard,
    ...props,
  });
  return { tree: expandTree(raw), onCancel, onDiscard };
}

describe("WebModal", () => {
  it("renders nothing and registers no Escape listener when closed", () => {
    const { tree } = renderDialog({ open: false });
    expect(tree).toBeNull();
    expect(keydownListeners).toHaveLength(0);
  });

  it("closes when the backdrop outside the panel is clicked", () => {
    const { tree, onRequestClose } = renderDialog();
    const backdrop = dismissButton(tree);
    expect(backdrop).toBeDefined();
    expect(backdrop!.props["aria-label"]).toBe("Dismiss");
    (backdrop!.props.onClick as () => void)();
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it("closes when Escape is pressed", () => {
    const { onRequestClose } = renderDialog();
    expect(keydownListeners).toHaveLength(1);
    const preventDefault = vi.fn();
    keydownListeners[0]({ key: "Escape", preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it("ignores non-Escape keys", () => {
    const { onRequestClose } = renderDialog();
    const preventDefault = vi.fn();
    keydownListeners[0]({ key: "Enter", preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(onRequestClose).not.toHaveBeenCalled();
  });

  it("does not close on backdrop click or Escape when dismissible is false", () => {
    const { tree, onRequestClose } = renderDialog({ dismissible: false });
    expect(dismissButton(tree)).toBeUndefined();
    expect(keydownListeners).toHaveLength(0);
    expect(onRequestClose).not.toHaveBeenCalled();
  });

  it("removes its Escape listener on cleanup", () => {
    renderDialog();
    expect(keydownListeners).toHaveLength(1);
    for (const entry of mocks.effects) {
      if (typeof entry.cleanup === "function") entry.cleanup();
    }
    expect(keydownListeners).toHaveLength(0);
  });

  it("forwards aria attributes and children to the panel", () => {
    const { tree, marker } = renderDialog({
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "dlg-title",
    });
    const panel = findAll(tree, (el) => el.props.role === "dialog")[0];
    expect(panel).toBeDefined();
    expect(panel.props["aria-modal"]).toBe("true");
    expect(panel.props["aria-labelledby"]).toBe("dlg-title");
    expect(findAll(panel, (el) => el === (marker as unknown as El))).toHaveLength(1);
  });
});

describe("UnsavedChangesModal", () => {
  it("cannot be dismissed by clicking outside or pressing Escape", () => {
    const { tree } = renderPrompt();
    expect(dismissButton(tree)).toBeUndefined();
    expect(keydownListeners).toHaveLength(0);
    const modal = findFirst(tree, (el) => el.props.role === "dialog");
    expect(modal).not.toBeNull();
    expect(modal!.props.role).toBe("dialog");
    expect(modal!.props["aria-modal"]).toBe("true");
  });

  it("shows the default title and message", () => {
    const { tree } = renderPrompt();
    const text = textOf(tree);
    expect(text).toContain("Unsaved changes");
    expect(text).toContain("You have unsaved changes");
  });

  it("keeps editing on Cancel and discards only on Discard", () => {
    const { tree, onCancel, onDiscard } = renderPrompt();
    (buttonLabelled(tree, "Cancel")!.props.onClick as () => void)();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onDiscard).not.toHaveBeenCalled();
    (buttonLabelled(tree, "Discard")!.props.onClick as () => void)();
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("only offers Save when a save handler is provided", () => {
    expect(buttonLabelled(renderPrompt().tree, "Save Changes")).toBeUndefined();
    const onSave = vi.fn();
    const { tree } = renderPrompt({ onSave });
    (buttonLabelled(tree, "Save Changes")!.props.onClick as () => void)();
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("uses a custom title, message and save label", () => {
    const { tree } = renderPrompt({
      title: "Leave without saving?",
      message: "Your edits will be lost.",
      onSave: vi.fn(),
      saveLabel: "Save task",
    });
    const text = textOf(tree);
    expect(text).toContain("Leave without saving?");
    expect(text).toContain("Your edits will be lost.");
    expect(buttonLabelled(tree, "Save task")).toBeDefined();
  });
});

describe("web modal wiring", () => {
  const stopAtShell = new Set<unknown>([WebModal, UnsavedChangesModal]);

  it("keeps confirmations open until a button is picked (SubtaskCompletionModal & ListDialogs delete)", () => {
    mocks.beginRender();
    const subTree = expandTree(
      SubtaskCompletionModal({
        prompt: {
          todo: { id: "t-1", text: "Pack" } as never,
          incompleteCount: 2,
          pendingDeleteCount: 0,
        },
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      }),
      stopAtShell
    );
    const subShell = findFirst(subTree, (el) => el.type === WebModal);
    expect(subShell).not.toBeNull();
    expect(subShell!.props.open).toBe(true);
    expect(subShell!.props.dismissible).toBe(false);

    mocks.resetHooks();
    mocks.beginRender();
    const dialogsTree = expandTree(
      ListDialogs({
        showUnsavedPrompt: false,
        setShowUnsavedPrompt: vi.fn(),
        resetSettings: vi.fn(),
        setIsProfileOpen: vi.fn(),
        handleSaveSettings: () => true,
        listToRename: null,
        setListToRename: vi.fn(),
        renameInput: "",
        setRenameInput: vi.fn(),
        renameListInputRef: { current: null },
        isLoggedIn: true,
        isSharedServerList: false,
        handleGuestAction: vi.fn(),
        listFetcher: mocks.makeFetcher() as never,
        listToDelete: { id: "list-1", name: "Work" },
        setListToDelete: vi.fn(),
        lists: [{ id: "list-1", name: "Work", owner_id: "user-1" } as never],
        userId: "user-1",
        guestLists: [],
        navigate: vi.fn(),
        isCreateListOpen: false,
        setIsCreateListOpen: vi.fn(),
        createListInputRef: { current: null },
        newListInput: "",
        setNewListInput: vi.fn(),
        newListCategory: "",
        setNewListCategory: vi.fn(),
        customCategoryInput: "",
        setCustomCategoryInput: vi.fn(),
        listToEditCategory: null,
        setListToEditCategory: vi.fn(),
        editCategorySelection: "",
        setEditCategorySelection: vi.fn(),
        editCustomCategoryInput: "",
        setEditCustomCategoryInput: vi.fn(),
        editCategoryInputRef: { current: null },
      }),
      stopAtShell
    );
    const deleteShell = findFirst(
      dialogsTree,
      (el) => el.type === WebModal && el.props.open === true
    );
    expect(deleteShell).not.toBeNull();
    expect(deleteShell!.props.dismissible).toBe(false);
  });

  it("guards closing in EditTaskModal and QuickAddTaskModal when input has changed", () => {
    const onEditClose = vi.fn();
    mocks.resetHooks();
    mocks.beginRender();
    const editProps = {
      todo: {
        id: "t-1",
        list_id: "list-1",
        text: "Initial title",
        completed: 0,
        created_at: 1_700_000_000_000,
        priority: "none" as const,
        reminder_at: null,
        reminder_sent: 0,
        recurrence: "none" as const,
        is_owner: 1,
      } as never,
      onClose: onEditClose,
    };

    const cleanEditTree = expandTree(EditTaskModal(editProps), stopAtShell);
    const cleanEditShell = findFirst(cleanEditTree, (el) => el.type === WebModal);
    expect(cleanEditShell).not.toBeNull();
    (cleanEditShell!.props.onRequestClose as () => void)();
    expect(onEditClose).toHaveBeenCalledTimes(1);

    const editInput = findFirst(
      cleanEditTree,
      (el) => el.type === "input" && el.props.value === "Initial title"
    );
    expect(editInput).not.toBeNull();
    (editInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "Edited title" },
    });

    mocks.beginRender();
    const dirtyEditTree = expandTree(EditTaskModal(editProps), stopAtShell);
    const dirtyEditShell = findFirst(dirtyEditTree, (el) => el.type === WebModal);
    (dirtyEditShell!.props.onRequestClose as () => void)();

    mocks.beginRender();
    const promptedEditTree = expandTree(EditTaskModal(editProps), stopAtShell);
    const editUnsavedPrompt = findFirst(
      promptedEditTree,
      (el) => el.type === UnsavedChangesModal
    );
    expect(editUnsavedPrompt).not.toBeNull();
    expect(editUnsavedPrompt!.props.open).toBe(true);
    expect(onEditClose).toHaveBeenCalledTimes(1);

    // QuickAddTaskModal (clean -> closes; dirty -> shows UnsavedChangesModal)
    const onQuickClose = vi.fn();
    const quickProps = {
      date: new Date("2026-12-14T12:00:00Z"),
      activeListId: "list-1",
      onClose: onQuickClose,
    };

    mocks.resetHooks();
    mocks.beginRender();
    const cleanQuickTree = expandTree(QuickAddTaskModal(quickProps), stopAtShell);
    const cleanQuickShell = findFirst(cleanQuickTree, (el) => el.type === WebModal);
    expect(cleanQuickShell).not.toBeNull();
    (cleanQuickShell!.props.onRequestClose as () => void)();
    expect(onQuickClose).toHaveBeenCalledTimes(1);

    const quickInput = findFirst(cleanQuickTree, (el) => el.type === "input");
    expect(quickInput).not.toBeNull();
    (quickInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "Draft quick task" },
    });

    mocks.beginRender();
    const dirtyQuickTree = expandTree(QuickAddTaskModal(quickProps), stopAtShell);
    const dirtyQuickShell = findFirst(dirtyQuickTree, (el) => el.type === WebModal);
    (dirtyQuickShell!.props.onRequestClose as () => void)();

    mocks.beginRender();
    const promptedQuickTree = expandTree(QuickAddTaskModal(quickProps), stopAtShell);
    const quickUnsavedPrompt = findFirst(
      promptedQuickTree,
      (el) => el.type === UnsavedChangesModal
    );
    expect(quickUnsavedPrompt).not.toBeNull();
    expect(quickUnsavedPrompt!.props.open).toBe(true);
    expect(onQuickClose).toHaveBeenCalledTimes(1);
  });
});

import type { ComponentProps, ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Covers the shared web dialog shell (WebModal) and the explicit-choice
// UnsavedChangesModal: ordinary dialogs close on an outside click and on Escape,
// confirmations stay open until a button is pressed, and callers can guard
// closing when there are unsaved changes.

const mocks = vi.hoisted(() => {
  type Effect = { fn: () => void | (() => void); cleanup?: void | (() => void) };
  const effects: Effect[] = [];
  const useEffect = (fn: () => void | (() => void)) => {
    // Run effects straight away so the keydown listener is registered.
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
  const react = { default: {}, useEffect, ...jsxRuntime };
  return { effects, react, jsxRuntime };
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

import { WebModal } from "../web/app/components/WebModal";
import { UnsavedChangesModal } from "../web/app/components/UnsavedChangesModal";
import ListDialogsSource from "../web/app/features/list/components/ListDialogs.tsx?raw";
import SubtaskCompletionModalSource from "../web/app/features/list/components/SubtaskCompletionModal.tsx?raw";
import EditTaskModalSource from "../web/app/components/calendar/EditTaskModal.tsx?raw";
import QuickAddTaskModalSource from "../web/app/components/calendar/QuickAddTaskModal.tsx?raw";

type El = { type: unknown; props: Record<string, any>; key: unknown };
type KeyListener = (event: { key: string; preventDefault: () => void }) => void;

function walk(node: any, visit: (el: El) => void): void {
  if (node == null || typeof node === "boolean" || typeof node === "string" || typeof node === "number") {
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  visit(node as El);
  walk((node as El).props?.children, visit);
}

function findAll(tree: unknown, pred: (el: El) => boolean): El[] {
  const found: El[] = [];
  walk(tree, (el) => {
    if (pred(el)) found.push(el);
  });
  return found;
}

function textOf(node: any): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf(node.props?.children);
}

const buttonLabelled = (tree: unknown, label: string) =>
  findAll(tree, (el) => el.type === "button" && textOf(el).trim() === label)[0];

const dismissButton = (tree: unknown) =>
  findAll(tree, (el) => el.type === "button" && el.props["aria-label"] === "Dismiss")[0];

let keydownListeners: KeyListener[];
let originalDocument: unknown;

beforeEach(() => {
  mocks.effects.length = 0;
  keydownListeners = [];
  originalDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    addEventListener: vi.fn((type: string, listener: KeyListener) => {
      if (type === "keydown") keydownListeners.push(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: KeyListener) => {
      if (type === "keydown") keydownListeners = keydownListeners.filter((l) => l !== listener);
    }),
  };
});

afterEach(() => {
  (globalThis as { document?: unknown }).document = originalDocument;
});

function pressEscape() {
  const event = { key: "Escape", preventDefault: vi.fn() };
  for (const listener of [...keydownListeners]) listener(event);
  return event;
}

function renderWebModal(props: Partial<ComponentProps<typeof WebModal>> = {}) {
  const onRequestClose = vi.fn();
  const tree = WebModal({
    open: true,
    onRequestClose,
    children: "Panel content" as unknown as ReactNode,
    ...props,
  });
  return { tree, onRequestClose };
}

describe("WebModal outside click", () => {
  it("closes when the dimmed area outside the dialog is clicked", () => {
    const { tree, onRequestClose } = renderWebModal();
    const dismiss = dismissButton(tree);
    expect(dismiss).toBeDefined();
    dismiss.props.onClick();
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it("renders no outside-click target when dismissible is false", () => {
    const { tree, onRequestClose } = renderWebModal({ dismissible: false });
    expect(dismissButton(tree)).toBeUndefined();
    expect(findAll(tree, (el) => typeof el.props?.onClick === "function")).toHaveLength(0);
    expect(onRequestClose).not.toHaveBeenCalled();
  });

  it("renders nothing and listens for nothing while closed", () => {
    const { tree } = renderWebModal({ open: false });
    expect(tree).toBeNull();
    expect(keydownListeners).toHaveLength(0);
  });

  it("shows its children in the panel", () => {
    const { tree } = renderWebModal();
    expect(textOf(tree)).toContain("Panel content");
  });
});

describe("WebModal Escape", () => {
  it("closes on Escape and stops the browser default", () => {
    const { onRequestClose } = renderWebModal();
    const event = pressEscape();
    expect(onRequestClose).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it("ignores other keys", () => {
    const { onRequestClose } = renderWebModal();
    for (const listener of keydownListeners) {
      listener({ key: "Enter", preventDefault: vi.fn() });
      listener({ key: "a", preventDefault: vi.fn() });
    }
    expect(onRequestClose).not.toHaveBeenCalled();
  });

  it("does not listen for Escape when dismissible is false", () => {
    const { onRequestClose } = renderWebModal({ dismissible: false });
    expect(keydownListeners).toHaveLength(0);
    pressEscape();
    expect(onRequestClose).not.toHaveBeenCalled();
  });

  it("does not listen for Escape when closeOnEscape is false, but outside click still works", () => {
    const { tree, onRequestClose } = renderWebModal({ closeOnEscape: false });
    expect(keydownListeners).toHaveLength(0);
    pressEscape();
    expect(onRequestClose).not.toHaveBeenCalled();
    dismissButton(tree).props.onClick();
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it("removes its Escape listener when it unmounts", () => {
    renderWebModal();
    expect(keydownListeners).toHaveLength(1);
    for (const effect of mocks.effects) {
      if (typeof effect.cleanup === "function") effect.cleanup();
    }
    expect(keydownListeners).toHaveLength(0);
  });
});

describe("WebModal with an unsaved-changes guard", () => {
  function guarded(dirty: boolean) {
    const close = vi.fn();
    const showUnsavedPrompt = vi.fn();
    // Same pattern the form dialogs use: ask when dirty, otherwise just close.
    const requestClose = () => (dirty ? showUnsavedPrompt() : close());
    const rendered = renderWebModal({ onRequestClose: requestClose });
    return { ...rendered, close, showUnsavedPrompt };
  }

  it("asks instead of closing on outside click or Escape when there are unsaved changes", () => {
    const { tree, close, showUnsavedPrompt } = guarded(true);
    dismissButton(tree).props.onClick();
    pressEscape();
    expect(showUnsavedPrompt).toHaveBeenCalledTimes(2);
    expect(close).not.toHaveBeenCalled();
  });

  it("closes on outside click or Escape when nothing has changed", () => {
    const { tree, close, showUnsavedPrompt } = guarded(false);
    dismissButton(tree).props.onClick();
    pressEscape();
    expect(close).toHaveBeenCalledTimes(2);
    expect(showUnsavedPrompt).not.toHaveBeenCalled();
  });
});

describe("UnsavedChangesModal", () => {
  function renderPrompt(props: Partial<ComponentProps<typeof UnsavedChangesModal>> = {}) {
    const onCancel = vi.fn();
    const onDiscard = vi.fn();
    const tree = UnsavedChangesModal({ open: true, onCancel, onDiscard, ...props }) as unknown as El;
    return { tree, onCancel, onDiscard };
  }

  it("is an explicit-choice dialog: no outside click or Escape dismiss", () => {
    const { tree } = renderPrompt();
    expect(tree.type).toBe(WebModal);
    expect(tree.props.dismissible).toBe(false);
    expect(tree.props.role).toBe("dialog");
    expect(tree.props["aria-modal"]).toBe("true");
  });

  it("shows the default title and message", () => {
    const { tree } = renderPrompt();
    const text = textOf(tree);
    expect(text).toContain("Unsaved changes");
    expect(text).toContain("You have unsaved changes");
  });

  it("keeps editing on Cancel and discards only on Discard", () => {
    const { tree, onCancel, onDiscard } = renderPrompt();
    buttonLabelled(tree, "Cancel").props.onClick();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onDiscard).not.toHaveBeenCalled();
    buttonLabelled(tree, "Discard").props.onClick();
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("only offers Save when a save handler is provided", () => {
    expect(buttonLabelled(renderPrompt().tree, "Save Changes")).toBeUndefined();
    const onSave = vi.fn();
    const { tree } = renderPrompt({ onSave });
    buttonLabelled(tree, "Save Changes").props.onClick();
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
  it("keeps confirmations open until a button is picked", () => {
    expect(SubtaskCompletionModalSource).toContain("dismissible={false}");
    expect(ListDialogsSource).toContain("dismissible={false}");
  });

  it("asks before discarding in editors that have typed input", () => {
    expect(EditTaskModalSource).toContain("UnsavedChangesModal");
    expect(QuickAddTaskModalSource).toContain("UnsavedChangesModal");
  });
});

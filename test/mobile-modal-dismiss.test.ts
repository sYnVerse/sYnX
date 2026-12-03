import type { ComponentProps, ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";

// Covers the shared mobile modal shell (MobileModal) and the discard guard
// (confirmDiscardIfNeeded) added so ordinary sheets close on an outside tap,
// while confirmations and permission prompts stay open until a button is pressed.

const mocks = vi.hoisted(() => {
  (globalThis as unknown as { __DEV__?: boolean }).__DEV__ = false;
  const Modal = function Modal() {
    return null;
  };
  const View = function View() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const KeyboardAvoidingView = function KeyboardAvoidingView() {
    return null;
  };
  const reactNative = {
    Modal,
    View,
    TouchableOpacity,
    KeyboardAvoidingView,
    Platform: { OS: "ios" },
    StyleSheet: {
      create: <T>(styles: T) => styles,
      absoluteFill: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
    },
    Alert: { alert: vi.fn() },
  };
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for("react.fragment") };
  const react = { default: {}, ...jsxRuntime };
  return { reactNative, jsxRuntime, react };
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
vi.mock("react-native", () => mocks.reactNative);
vi.mock("../node_modules/react-native", () => mocks.reactNative);
vi.mock("../node_modules/react-native/index.js", () => mocks.reactNative);

import { confirmDiscardIfNeeded } from "../mobile/src/utils/confirmDiscard";
import { MobileModal } from "../mobile/src/components/MobileModal";
import CalendarAccessSoftAskSource from "../mobile/src/components/CalendarAccessSoftAsk.tsx?raw";
import NotificationSoftAskSource from "../mobile/src/components/NotificationSoftAsk.tsx?raw";
import TaskModalSource from "../mobile/src/components/TaskModal.tsx?raw";
import SubtaskEditModalSource from "../mobile/src/components/SubtaskEditModal.tsx?raw";
import TaskBreakdownModalSource from "../mobile/src/components/TaskBreakdownModal.tsx?raw";
import EditListModalSource from "../mobile/src/components/EditListModal.tsx?raw";
import ListsScreenSource from "../mobile/src/screens/ListsScreen.tsx?raw";
import TasksScreenSource from "../mobile/src/screens/TasksScreen.tsx?raw";
import ChangelogModalSource from "../mobile/src/components/ChangelogModal.tsx?raw";
import WelcomeTutorialModalSource from "../mobile/src/components/WelcomeTutorialModal.tsx?raw";

const { Modal, View, TouchableOpacity, KeyboardAvoidingView, Alert } = mocks.reactNative;

type El = { type: unknown; props: Record<string, any>; key: unknown };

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

function renderModal(props: Partial<ComponentProps<typeof MobileModal>> = {}) {
  const onRequestClose = vi.fn();
  const marker = { type: "marker", props: {}, key: null };
  const tree = MobileModal({
    visible: true,
    onRequestClose,
    children: marker as unknown as ReactNode,
    ...props,
  });
  return { tree, onRequestClose, marker };
}

const pressables = (tree: unknown) =>
  findAll(tree, (el) => typeof el.props?.onPress === "function");

beforeEach(() => {
  Alert.alert.mockReset();
});

describe("confirmDiscardIfNeeded", () => {
  it("closes immediately without asking when nothing has changed", () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(false, onClose);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it("asks before closing when there are unsaved changes, and does not close yet", () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(true, onClose);
    expect(onClose).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = Alert.alert.mock.calls[0];
    expect(title).toBe("Unsaved changes");
    expect(message).toBe("You have unsaved changes. Discard them?");
    expect(buttons.map((b: { text: string }) => b.text)).toEqual(["Cancel", "Discard"]);
  });

  it("keeps editing on Cancel: the modal stays open", () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(true, onClose);
    const cancel = Alert.alert.mock.calls[0][2][0];
    expect(cancel.style).toBe("cancel");
    // Cancel has no handler, so pressing it can only dismiss the alert.
    expect(cancel.onPress).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes only once when the user chooses Discard", () => {
    const onClose = vi.fn();
    confirmDiscardIfNeeded(true, onClose);
    const discard = Alert.alert.mock.calls[0][2][1];
    expect(discard.style).toBe("destructive");
    discard.onPress();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uses a custom title and message when given", () => {
    confirmDiscardIfNeeded(true, vi.fn(), { title: "Leave list?", message: "Your edits will be lost." });
    const [title, message] = Alert.alert.mock.calls[0];
    expect(title).toBe("Leave list?");
    expect(message).toBe("Your edits will be lost.");
  });
});

describe("MobileModal", () => {
  it("renders a slide-in transparent Modal that forwards Android back to onRequestClose", () => {
    const { tree, onRequestClose } = renderModal();
    const modal = tree as unknown as El;
    expect(modal.type).toBe(Modal);
    expect(modal.props.visible).toBe(true);
    expect(modal.props.transparent).toBe(true);
    expect(modal.props.animationType).toBe("slide");
    expect(modal.props.onRequestClose).toBe(onRequestClose);
  });

  it("closes when the dimmed area outside a sheet is tapped", () => {
    const { tree, onRequestClose } = renderModal();
    const backdrop = findAll(tree, (el) => el.type === TouchableOpacity);
    expect(backdrop).toHaveLength(1);
    expect(backdrop[0].props.accessibilityRole).toBe("button");
    expect(backdrop[0].props.accessibilityLabel).toBe("Dismiss");
    backdrop[0].props.onPress();
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it("closes when the dimmed area around a centered dialog is tapped", () => {
    const { tree, onRequestClose } = renderModal({ presentation: "center" });
    expect((tree as unknown as El).props.animationType).toBe("fade");
    const backdrop = findAll(tree, (el) => el.type === TouchableOpacity);
    expect(backdrop).toHaveLength(1);
    backdrop[0].props.onPress();
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it("lets callers rename the backdrop's accessibility label", () => {
    const { tree } = renderModal({ dismissAccessibilityLabel: "Close sheet" });
    const [backdrop] = findAll(tree, (el) => el.type === TouchableOpacity);
    expect(backdrop.props.accessibilityLabel).toBe("Close sheet");
  });

  it("does not dismiss on an outside tap when dismissible is false (sheet)", () => {
    const { tree, onRequestClose } = renderModal({ dismissible: false });
    expect(pressables(tree)).toHaveLength(0);
    expect(findAll(tree, (el) => el.type === TouchableOpacity)).toHaveLength(0);
    // The empty top area is still laid out so the sheet sits at the bottom.
    expect(findAll(tree, (el) => el.type === View).length).toBeGreaterThan(0);
    expect(onRequestClose).not.toHaveBeenCalled();
  });

  it("does not dismiss on an outside tap when dismissible is false (centered)", () => {
    const { tree, onRequestClose } = renderModal({ presentation: "center", dismissible: false });
    expect(pressables(tree)).toHaveLength(0);
    expect(onRequestClose).not.toHaveBeenCalled();
  });

  it("still forwards Android back to onRequestClose when not dismissible", () => {
    // Soft-asks map Android back to their explicit "Not now" choice.
    const { tree, onRequestClose } = renderModal({ dismissible: false, presentation: "center" });
    expect((tree as unknown as El).props.onRequestClose).toBe(onRequestClose);
  });

  it("renders its children inside the modal", () => {
    const { tree, marker } = renderModal();
    expect(findAll(tree, (el) => el === (marker as unknown as El))).toHaveLength(1);
  });

  it("avoids the keyboard for sheets but not for centered dialogs by default", () => {
    const sheet = renderModal().tree;
    expect(findAll(sheet, (el) => el.type === KeyboardAvoidingView)).toHaveLength(1);
    const centered = renderModal({ presentation: "center" }).tree;
    expect(findAll(centered, (el) => el.type === KeyboardAvoidingView)).toHaveLength(0);
  });

  it("asks before discarding when the backdrop is tapped on a dirty form", () => {
    const onClose = vi.fn();
    const dirty = true;
    const { tree } = renderModal({
      onRequestClose: () => confirmDiscardIfNeeded(dirty, onClose),
    });
    const [backdrop] = findAll(tree, (el) => el.type === TouchableOpacity);
    backdrop.props.onPress();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    Alert.alert.mock.calls[0][2][1].onPress();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes straight away when the backdrop is tapped on a clean form", () => {
    const onClose = vi.fn();
    const { tree } = renderModal({
      onRequestClose: () => confirmDiscardIfNeeded(false, onClose),
    });
    const [backdrop] = findAll(tree, (el) => el.type === TouchableOpacity);
    backdrop.props.onPress();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before discarding on Android back too", () => {
    const onClose = vi.fn();
    const { tree } = renderModal({
      onRequestClose: () => confirmDiscardIfNeeded(true, onClose),
    });
    (tree as unknown as El).props.onRequestClose();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("mobile modal wiring", () => {
  it("keeps permission soft-asks open until a button is pressed", () => {
    expect(CalendarAccessSoftAskSource).toContain("<MobileModal");
    expect(CalendarAccessSoftAskSource).toContain("dismissible={false}");
    expect(NotificationSoftAskSource).toContain("<MobileModal");
    expect(NotificationSoftAskSource).toContain("dismissible={false}");
  });

  it("asks before discarding in editors that have typed input", () => {
    for (const source of [
      TaskModalSource,
      SubtaskEditModalSource,
      TaskBreakdownModalSource,
      EditListModalSource,
      ListsScreenSource,
    ]) {
      expect(source).toContain("confirmDiscardIfNeeded");
    }
  });

  it("uses the shared MobileModal instead of the bare React Native Modal", () => {
    const bareModalImport = /import\s*\{[^}]*\bModal\b[^}]*\}\s*from\s*"react-native"/;
    for (const source of [
      CalendarAccessSoftAskSource,
      NotificationSoftAskSource,
      TaskModalSource,
      SubtaskEditModalSource,
      EditListModalSource,
      ChangelogModalSource,
      WelcomeTutorialModalSource,
      TasksScreenSource,
      ListsScreenSource,
    ]) {
      expect(source).not.toMatch(bareModalImport);
      expect(source).toContain("MobileModal");
    }
  });
});

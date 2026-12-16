import { describe, it, expect, vi, beforeEach } from "vitest";
import { collectText, findAll, findFirst, flattenStyle, type El } from "./helpers/jsxTree";

const mocks = vi.hoisted(() => {
  let hookStates: unknown[] = [];
  let hookIndex = 0;

  const resetHookState = () => {
    hookStates = [];
    hookIndex = 0;
  };
  const beginRender = () => {
    hookIndex = 0;
  };

  const Modal = function Modal() {
    return null;
  };
  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const KeyboardAvoidingView = function KeyboardAvoidingView() {
    return null;
  };

  const primitives = new Set<unknown>([
    Modal,
    View,
    Text,
    TouchableOpacity,
    KeyboardAvoidingView,
  ]);

  const react = {
    Fragment: Symbol.for("react.fragment"),
    createElement: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => {
      const flatChildren = children.length === 1 ? children[0] : children.length === 0 ? undefined : children;
      const mergedProps = flatChildren !== undefined ? { ...(props ?? {}), children: flatChildren } : { ...(props ?? {}) };
      if (typeof type === "function" && !primitives.has(type)) {
        return (type as (p: Record<string, unknown>) => unknown)(mergedProps);
      }
      return { type, props: mergedProps };
    },
    useState: <T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] = typeof next === "function" ? (next as (prev: T) => T)(hookStates[idx] as T) : next;
      };
      return [hookStates[idx] as T, setState];
    },
    useEffect: () => {},
    useSyncExternalStore: <T,>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T
    ): T => getSnapshot(),
  };

  const jsxRuntime = {
    Fragment: react.Fragment,
    jsx: (type: unknown, props: Record<string, unknown>) => react.createElement(type, props),
    jsxs: (type: unknown, props: Record<string, unknown>) => react.createElement(type, props),
    jsxDEV: (type: unknown, props: Record<string, unknown>) => react.createElement(type, props),
  };

  const reactNative = {
    Modal,
    View,
    Text,
    TouchableOpacity,
    KeyboardAvoidingView,
    Platform: { OS: "android" as const },
    StyleSheet: {
      create: <T>(styles: T) => styles,
      absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
    },
  };

  const theme = {
    bg: "#0F172A",
    surface: "#1E293B",
    cardBg: "#1E293B",
    cardActiveBg: "#1E2540",
    cardBorder: "rgba(255, 255, 255, 0.08)",
    textPrimary: "#F8FAFC",
    textSecondary: "#CBD5E1",
    textMuted: "#94A3B8",
    accent: "#6366F1",
    accentLight: "rgba(99, 102, 241, 0.15)",
    onAccent: "#FFFFFF",
    tabBarBg: "rgba(15, 23, 42, 0.85)",
    tabBarBorder: "rgba(255, 255, 255, 0.12)",
    inputBg: "#1E293B",
    inputBorder: "rgba(255, 255, 255, 0.1)",
    inputPlaceholder: "#94A3B8",
    danger: "#F43F5E",
    success: "#34D399",
    shadowColor: "#000000",
    badgeSuccessBg: "rgba(16, 185, 129, 0.2)",
    badgeSuccessFg: "#6EE7B7",
    badgeSuccessBorder: "rgba(52, 211, 153, 0.45)",
  };

  return {
    resetHookState,
    beginRender,
    react,
    jsxRuntime,
    reactNative,
    theme,
    Modal,
    Text,
    TouchableOpacity,
  };
});

vi.mock("react", () => mocks.react);
vi.mock("../node_modules/react", () => mocks.react);
vi.mock("../node_modules/react/index.js", () => mocks.react);
vi.mock("react/jsx-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-runtime.js", () => mocks.jsxRuntime);
vi.mock("react/jsx-dev-runtime", () => mocks.jsxRuntime);
vi.mock("../node_modules/react/jsx-dev-runtime.js", () => mocks.jsxRuntime);
vi.mock("react-native", () => mocks.reactNative);
vi.mock("../node_modules/react-native", () => mocks.reactNative);
vi.mock("../mobile/src/context/ThemeContext", () => ({
  useTheme: () => ({ theme: mocks.theme, hapticsEnabled: false }),
}));

import {
  dismissCurrentAppAlert,
  getCurrentAppAlert,
  resetAppAlertsForTest,
  selectAppAlertButton,
  showAppAlert,
  subscribeAppAlert,
} from "../mobile/src/utils/appAlert";
import { AppAlertModal } from "../mobile/src/components/AppAlertModal";

function renderModal(): El {
  mocks.resetHookState();
  mocks.beginRender();
  return AppAlertModal({}) as unknown as El;
}

describe("appAlert store", () => {
  beforeEach(() => {
    resetAppAlertsForTest();
  });

  it("defaults to a single OK button when buttons are omitted", () => {
    showAppAlert("Notice", "Something happened");
    const current = getCurrentAppAlert();
    expect(current).not.toBeNull();
    expect(current?.title).toBe("Notice");
    expect(current?.message).toBe("Something happened");
    expect(current?.buttons).toEqual([{ text: "OK", style: "default" }]);
    expect(current?.cancelable).toBe(false);
  });

  it("closes current alert before invoking onPress so chained alerts display immediately", () => {
    const observedDuringPress: (string | null)[] = [];
    showAppAlert("First", "Confirm?", [
      {
        text: "Proceed",
        onPress: () => {
          observedDuringPress.push(getCurrentAppAlert()?.title ?? null);
          showAppAlert("Follow-up Error", "Connection failed");
        },
      },
    ]);

    const firstBtn = getCurrentAppAlert()!.buttons[0];
    selectAppAlertButton(firstBtn);

    expect(observedDuringPress).toEqual([null]);
    expect(getCurrentAppAlert()?.title).toBe("Follow-up Error");
    expect(getCurrentAppAlert()?.message).toBe("Connection failed");
  });

  it("queues additional alerts FIFO when one is already visible", () => {
    const events: (string | null)[] = [];
    const unsub = subscribeAppAlert((alert) => {
      events.push(alert?.title ?? null);
    });

    showAppAlert("Alert 1");
    showAppAlert("Alert 2");
    showAppAlert("Alert 3");

    expect(getCurrentAppAlert()?.title).toBe("Alert 1");

    dismissCurrentAppAlert();
    expect(getCurrentAppAlert()?.title).toBe("Alert 2");

    dismissCurrentAppAlert();
    expect(getCurrentAppAlert()?.title).toBe("Alert 3");

    dismissCurrentAppAlert();
    expect(getCurrentAppAlert()).toBeNull();
    expect(events).toEqual(["Alert 1", "Alert 2", "Alert 3", null]);
    unsub();
  });

  it("invokes onDismiss only when dismissCurrentAppAlert(true) is called", () => {
    const onDismiss = vi.fn();
    showAppAlert("Dismissible", "Tap outside", undefined, {
      cancelable: true,
      onDismiss,
    });
    expect(getCurrentAppAlert()?.cancelable).toBe(true);

    dismissCurrentAppAlert(false);
    expect(onDismiss).not.toHaveBeenCalled();

    showAppAlert("Dismissible 2", "Tap outside", undefined, {
      cancelable: true,
      onDismiss,
    });
    dismissCurrentAppAlert(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("AppAlertModal component", () => {
  beforeEach(() => {
    resetAppAlertsForTest();
  });

  it("renders title, message, and 3-button subtask prompt in a vertical stack", () => {
    const onCancel = vi.fn();
    const onPromote = vi.fn();
    const onComplete = vi.fn();

    showAppAlert(
      "Complete subtasks too?",
      "This task has 2 open subtasks.",
      [
        { text: "Cancel", style: "cancel", onPress: onCancel },
        { text: "No, keep open", onPress: onPromote },
        { text: "Yes, complete all", onPress: onComplete },
      ],
      { cancelable: true, onDismiss: onCancel }
    );

    const tree = renderModal();
    const modal = findFirst(tree, (el) => el.type === mocks.Modal);
    expect(modal?.props.visible).toBe(true);

    const card = findFirst(tree, (el) => el.props.testID === "app-alert-modal");
    expect(card).not.toBeNull();
    expect(collectText(findFirst(tree, (el) => el.props.testID === "app-alert-title"))).toBe(
      "Complete subtasks too?"
    );
    expect(collectText(findFirst(tree, (el) => el.props.testID === "app-alert-message"))).toBe(
      "This task has 2 open subtasks."
    );

    const buttons = findAll(
      card,
      (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityRole === "button"
    );
    expect(buttons.map((b) => collectText(b))).toEqual([
      "Cancel",
      "No, keep open",
      "Yes, complete all",
    ]);

    // 3+ buttons render in a vertical stack (column) so none truncate on Android.
    const actionsRow = findFirst(
      card,
      (el) => flattenStyle(el.props.style).flexDirection === "column"
    );
    expect(actionsRow).not.toBeNull();

    (buttons[2].props.onPress as () => void)();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();
  });

  it("styles destructive button with danger color and fires onPress", () => {
    const onDelete = vi.fn();
    showAppAlert("Delete Task", 'Are you sure you want to delete "Buy milk"?', [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: onDelete },
    ]);

    const tree = renderModal();
    const card = findFirst(tree, (el) => el.props.testID === "app-alert-modal");
    const buttons = findAll(
      card,
      (el) => el.type === mocks.TouchableOpacity && el.props.accessibilityRole === "button"
    );
    const deleteBtn = buttons.find((b) => collectText(b) === "Delete")!;
    expect(deleteBtn).toBeDefined();

    const deleteText = findFirst(
      deleteBtn,
      (el) => el.type === mocks.Text && collectText(el) === "Delete"
    );
    expect(flattenStyle(deleteText?.props.style).color).toBe(mocks.theme.danger);

    (deleteBtn.props.onPress as () => void)();
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();
  });

  it("handles onRequestClose according to cancelable flag", () => {
    const onCancel = vi.fn();
    const onDismiss = vi.fn();

    // cancelable: false ignores onRequestClose
    showAppAlert("Confirm", "Stay open", [
      { text: "Cancel", style: "cancel", onPress: onCancel },
      { text: "OK" },
    ]);
    let tree = renderModal();
    let modal = findFirst(tree, (el) => el.type === mocks.Modal)!;
    (modal.props.onRequestClose as () => void)();
    expect(getCurrentAppAlert()).not.toBeNull();
    expect(onCancel).not.toHaveBeenCalled();

    // cancelable: true with both a cancel button and onDismiss invokes onDismiss only
    resetAppAlertsForTest();
    showAppAlert(
      "Cancelable",
      undefined,
      [
        { text: "No thanks", style: "cancel", onPress: onCancel },
        { text: "Use", onPress: vi.fn() },
      ],
      { cancelable: true, onDismiss }
    );
    tree = renderModal();
    modal = findFirst(tree, (el) => el.type === mocks.Modal)!;
    (modal.props.onRequestClose as () => void)();
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    expect(getCurrentAppAlert()).toBeNull();

    // cancelable: true with a cancel button and NO onDismiss invokes cancel button's onPress
    resetAppAlertsForTest();
    showAppAlert(
      "Cancelable No Dismiss",
      undefined,
      [
        { text: "Cancel", style: "cancel", onPress: onCancel },
        { text: "OK", onPress: vi.fn() },
      ],
      { cancelable: true }
    );
    tree = renderModal();
    modal = findFirst(tree, (el) => el.type === mocks.Modal)!;
    (modal.props.onRequestClose as () => void)();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();

    // cancelable: true without a cancel button invokes onDismiss
    onDismiss.mockClear();
    showAppAlert("Info", "Tap outside", [{ text: "OK" }], {
      cancelable: true,
      onDismiss,
    });
    tree = renderModal();
    modal = findFirst(tree, (el) => el.type === mocks.Modal)!;
    (modal.props.onRequestClose as () => void)();
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(getCurrentAppAlert()).toBeNull();
  });
});

describe("mobile/src Alert.alert guardrail", () => {
  it("contains zero Alert.alert( calls in mobile/src/", () => {
    const mobileSources = import.meta.glob("../mobile/src/**/*.{ts,tsx}", {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>;

    const entries = Object.entries(mobileSources);
    expect(entries.length).toBeGreaterThan(20);

    const violations = entries
      .filter(([, content]) => /Alert\.alert\s*\(/.test(content))
      .map(([filePath]) => filePath);

    expect(violations).toEqual([]);
  });
});

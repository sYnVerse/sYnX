import { beforeEach, describe, expect, it, vi } from "vitest";
import { findFirst, collectText } from "./helpers/jsxTree";
import { searchCrossList } from "../shared/global-search";

const mocks = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__DEV__ = false;
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for("react.fragment") };
  const react: Record<string, unknown> = { ...jsxRuntime };
  react.default = react;

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const ScrollView = function ScrollView() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const IconMock = function IconMock() {
    return null;
  };

  return {
    jsxRuntime,
    react,
    View,
    Text,
    ScrollView,
    TouchableOpacity,
    ActivityIndicator,
    IconMock,
  };
});

vi.mock("react", () => mocks.react);
vi.mock("react/jsx-runtime", () => mocks.jsxRuntime);
vi.mock("react/jsx-dev-runtime", () => mocks.jsxRuntime);
vi.mock("react-native", () => ({
  View: mocks.View,
  Text: mocks.Text,
  ScrollView: mocks.ScrollView,
  TouchableOpacity: mocks.TouchableOpacity,
  ActivityIndicator: mocks.ActivityIndicator,
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
vi.mock("lucide-react-native", () => ({
  FolderKanban: mocks.IconMock,
}));
vi.mock("../mobile/src/context/ThemeContext", () => ({
  useTheme: () => ({
    theme: {
      accent: "#6366f1",
      accentLight: "#e0e7ff",
      cardBg: "#1e293b",
      cardBorder: "#334155",
      textMuted: "#94a3b8",
      textPrimary: "#f8fafc",
    },
  }),
}));

import { GlobalSearchResults } from "../mobile/src/components/GlobalSearchResults";

describe("mobile GlobalSearchResults (#395)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders grouped list/task matches and invokes tap-to-navigate callbacks", () => {
    const onSelectList = vi.fn();
    const onSelectTask = vi.fn();
    const results = searchCrossList({
      lists: [{ id: "l1", name: "Groceries" }],
      todos: [
        {
          id: "t1",
          listId: "l1",
          listName: "Groceries",
          text: "Buy oat milk",
          completed: false,
        },
      ],
      query: "grocer",
    });

    const resultsWithTasks = searchCrossList({
      lists: [{ id: "l1", name: "Groceries" }],
      todos: [
        {
          id: "t1",
          listId: "l1",
          listName: "Groceries",
          text: "Buy groceries",
          completed: false,
        },
      ],
      query: "grocer",
    });

    const tree = GlobalSearchResults({
      query: "grocer",
      results: resultsWithTasks,
      onSelectList,
      onSelectTask,
    });

    const listBtn = findFirst(
      tree,
      (node) => node.props.testID === "mobile-global-search-list-l1"
    );
    const taskBtn = findFirst(
      tree,
      (node) => node.props.testID === "mobile-global-search-task-t1"
    );
    expect(listBtn).toBeTruthy();
    expect(taskBtn).toBeTruthy();
    expect(results.lists.length).toBe(1);

    (listBtn!.props.onPress as () => void)();
    (taskBtn!.props.onPress as () => void)();
    expect(onSelectList).toHaveBeenCalledWith({ id: "l1", name: "Groceries" });
    expect(onSelectTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: "t1", listId: "l1" })
    );
  });

  it("renders empty no-results state when nothing matches", () => {
    const tree = GlobalSearchResults({
      query: "zzzz",
      results: searchCrossList({ lists: [], todos: [], query: "zzzz" }),
      onSelectList: vi.fn(),
      onSelectTask: vi.fn(),
    });

    const empty = findFirst(
      tree,
      (node) => node.props.testID === "global-search-empty"
    );
    expect(empty).toBeTruthy();
    expect(collectText(tree)).toContain("No matching lists or tasks");
  });
});

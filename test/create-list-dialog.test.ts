import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { env } from "cloudflare:test";
import type { ListRow } from "../backend/services/api-helpers.server";
import type { ListActionContext } from "../web/app/features/list/actions/context";

type VNode = {
  type: unknown;
  props: Record<string, any>;
  key?: unknown;
};

const mocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, any> | null, key?: unknown): VNode => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for("react.fragment") };
  const react = {
    default: {},
    useState: <T,>(initial: T): [T, (v: T) => void] => [initial, () => {}],
    useCallback: <T extends (...args: never[]) => unknown>(fn: T): T => fn,
    useMemo: <T,>(fn: () => T): T => fn(),
    ...jsxRuntime,
  };
  return { react, jsxRuntime };
});

const storageState = vi.hoisted(() => ({
  raw: null as string | null,
  writes: [] as Array<{ key: string; value: string }>,
}));

vi.mock("react", () => mocks.react);
vi.mock("../node_modules/react", () => mocks.react);
vi.mock("../node_modules/react/index.js", () => mocks.react);
vi.mock("react/jsx-runtime", () => mocks.jsxRuntime);
vi.mock("react/jsx-dev-runtime", () => mocks.jsxRuntime);

vi.mock("react-router", () => ({
  href: (_pattern: string, params?: { id?: string }) => `/${params?.id ?? ""}`,
  redirect: (url: string) => new Response(null, { status: 302, headers: { Location: url } }),
}));

vi.mock("~/components/WebModal", () => ({
  WebModal: ({ open, children }: { open: boolean; children: unknown }) =>
    open ? mocks.react.jsx("div", { "data-testid": "web-modal", children }) : null,
}));

vi.mock("~/components/UnsavedChangesModal", () => ({
  UnsavedChangesModal: () => null,
}));

vi.mock("~/client-storage", () => ({
  readStoredValue: () => storageState.raw,
  useHydrated: () => true,
  useStoredValue: () => [storageState.raw, () => {}] as const,
  writeStoredValue: (key: string, value: string) => {
    storageState.raw = value;
    storageState.writes.push({ key, value });
  },
  writeStoredValueStrict: (key: string, value: string) => {
    storageState.raw = value;
    storageState.writes.push({ key, value });
  },
}));

import { ListDialogs } from "../web/app/features/list/components/ListDialogs";
import { useGuestLists } from "../web/app/features/list/hooks/useGuestLists";
import { handleCreateList } from "../web/app/features/list/actions/lists.server";

function findNodes(node: unknown, predicate: (n: VNode) => boolean): VNode[] {
  const results: VNode[] = [];
  if (!node || typeof node !== "object") return results;
  if (Array.isArray(node)) {
    for (const child of node) results.push(...findNodes(child, predicate));
    return results;
  }
  const vnode = node as VNode;
  if (predicate(vnode)) results.push(vnode);
  if (vnode.props && "children" in vnode.props) {
    results.push(...findNodes(vnode.props.children, predicate));
  }
  return results;
}

function nodeText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return nodeText((node as VNode).props?.children);
  }
  return "";
}

function makeListDialogsProps(overrides: Record<string, any> = {}) {
  return {
    showUnsavedPrompt: false,
    setShowUnsavedPrompt: vi.fn(),
    resetSettings: vi.fn(),
    setIsProfileOpen: vi.fn(),
    handleSaveSettings: vi.fn(() => true),

    listToRename: null,
    setListToRename: vi.fn(),
    renameInput: "",
    setRenameInput: vi.fn(),
    renameListInputRef: { current: null },

    isLoggedIn: false,
    isSharedServerList: false,
    handleGuestAction: vi.fn(),
    listFetcher: { submit: vi.fn(), state: "idle", data: undefined } as any,

    listToDelete: null,
    setListToDelete: vi.fn(),
    lists: [],
    userId: "guest-1",
    guestLists: [],
    navigate: vi.fn(),

    isCreateListOpen: true,
    setIsCreateListOpen: vi.fn(),
    createListInputRef: { current: null },
    newListInput: "Shopping",
    setNewListInput: vi.fn(),
    newListCategory: "Personal",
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
    ...overrides,
  };
}

describe("Create List dialog Enter-key submit and category persistence (#350)", () => {
  beforeEach(() => {
    storageState.raw = null;
    storageState.writes.length = 0;
  });

  afterEach(async () => {
    await env.DB.exec("DELETE FROM list_activity");
    await env.DB.exec("DELETE FROM todos");
    await env.DB.exec("DELETE FROM lists");
  });

  it("wraps Create List fields and buttons in <form onSubmit> with type='submit' only on Create List", () => {
    const props = makeListDialogsProps({
      newListInput: "Roadmap",
      newListCategory: "Custom",
      customCategoryInput: "Project Alpha",
    });
    const tree = ListDialogs(props);
    const forms = findNodes(tree, (n) => n.type === "form");
    expect(forms).toHaveLength(1);

    const form = forms[0];
    expect(typeof form.props.onSubmit).toBe("function");

    const nameInput = findNodes(form, (n) => n.type === "input" && n.props.id === "create-list-name");
    const customInput = findNodes(
      form,
      (n) => n.type === "input" && n.props.id === "create-list-custom-category"
    );
    expect(nameInput).toHaveLength(1);
    expect(customInput).toHaveLength(1);

    const buttons = findNodes(form, (n) => n.type === "button");
    const submitButtons = buttons.filter((b) => b.props.type === "submit");
    const nonSubmitButtons = buttons.filter((b) => b.props.type !== "submit");

    expect(submitButtons).toHaveLength(1);
    expect(nodeText(submitButtons[0]).trim()).toBe("Create List");
    expect(nonSubmitButtons.length).toBeGreaterThan(1);
    for (const btn of nonSubmitButtons) {
      expect(btn.props.type).toBe("button");
    }
  });

  it("submits via form onSubmit with preset or custom category and ignores blank list names", () => {
    const blankProps = makeListDialogsProps({ newListInput: "   " });
    const blankTree = ListDialogs(blankProps);
    const [blankForm] = findNodes(blankTree, (n) => n.type === "form");
    const preventDefault = vi.fn();

    blankForm.props.onSubmit({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(blankProps.handleGuestAction).not.toHaveBeenCalled();
    expect(blankProps.setIsCreateListOpen).not.toHaveBeenCalled();

    const customProps = makeListDialogsProps({
      isLoggedIn: false,
      newListInput: "  Launch Plan  ",
      newListCategory: "Custom",
      customCategoryInput: "  Project Alpha  ",
    });
    const customTree = ListDialogs(customProps);
    const [customForm] = findNodes(customTree, (n) => n.type === "form");

    customForm.props.onSubmit({ preventDefault: vi.fn() });
    expect(customProps.handleGuestAction).toHaveBeenCalledWith(
      "createList",
      expect.objectContaining({
        name: "Launch Plan",
        category: "Project Alpha",
      })
    );
    expect(customProps.setIsCreateListOpen).toHaveBeenCalledWith(false);
    expect(customProps.navigate).toHaveBeenCalledTimes(1);

    const signedInProps = makeListDialogsProps({
      isLoggedIn: true,
      newListInput: "  Groceries  ",
      newListCategory: "Shopping",
    });
    const signedInTree = ListDialogs(signedInProps);
    const [signedInForm] = findNodes(signedInTree, (n) => n.type === "form");

    signedInForm.props.onSubmit({ preventDefault: vi.fn() });
    expect(signedInProps.listFetcher.submit).toHaveBeenCalledWith(
      {
        intent: "createList",
        listName: "Groceries",
        category: "Shopping",
      },
      { method: "post" }
    );
    expect(signedInProps.setIsCreateListOpen).toHaveBeenCalledWith(false);
  });

  it("guest createList preserves preset and custom category and omits empty category", () => {
    const { handleGuestAction } = useGuestLists({
      isLoggedIn: false,
      userId: "guest-user",
      serverLists: [],
      activeListId: undefined,
    });

    handleGuestAction("createList", {
      id: "list-preset",
      name: "Work Tasks",
      category: "Work",
    });
    let saved = JSON.parse(storageState.raw!) as Array<{ id: string; category?: string }>;
    expect(saved.find((l) => l.id === "list-preset")?.category).toBe("Work");

    handleGuestAction("createList", {
      id: "list-custom",
      name: "Alpha Tasks",
      category: "  Project Alpha  ",
    });
    saved = JSON.parse(storageState.raw!) as Array<{ id: string; category?: string }>;
    expect(saved.find((l) => l.id === "list-custom")?.category).toBe("Project Alpha");

    handleGuestAction("createList", {
      id: "list-empty",
      name: "Plain Tasks",
      category: "   ",
    });
    saved = JSON.parse(storageState.raw!) as Array<{ id: string; category?: string }>;
    const emptyList = saved.find((l) => l.id === "list-empty");
    expect(emptyList).toBeDefined();
    expect("category" in emptyList!).toBe(false);
  });

  it("signed-in handleCreateList binds trimmed preset and custom category into D1 INSERT INTO lists", async () => {
    const makeCtx = (formData: FormData): ListActionContext => ({
      isLoggedIn: true,
      userId: "user-350",
      email: "user350@example.com",
      formData,
      db: env.DB,
      activeListId: "",
      intent: "createList",
      hasOwnership: true,
      isCollaborative: false,
      activeShareMode: "private",
      listOwnerId: "user-350",
      todoManager: null as any,
      env: {} as any,
      scheduleActivityLog: () => {},
      request: new Request("http://localhost/"),
      waitUntil: () => {},
    });

    const presetForm = new FormData();
    presetForm.append("listName", "Work List");
    presetForm.append("category", "  Work  ");
    const presetRes = await handleCreateList(makeCtx(presetForm));
    expect(presetRes.status).toBe(302);
    const presetId = presetRes.headers.get("Location")!.replace("/", "");

    const presetRow = await env.DB.prepare("SELECT name, category FROM lists WHERE id = ?")
      .bind(presetId)
      .first<Pick<ListRow, "name" | "category">>();
    expect(presetRow).toEqual({ name: "Work List", category: "Work" });

    const customForm = new FormData();
    customForm.append("listName", "Alpha List");
    customForm.append("category", "  Project Alpha  ");
    const customRes = await handleCreateList(makeCtx(customForm));
    expect(customRes.status).toBe(302);
    const customId = customRes.headers.get("Location")!.replace("/", "");

    const customRow = await env.DB.prepare("SELECT name, category FROM lists WHERE id = ?")
      .bind(customId)
      .first<Pick<ListRow, "name" | "category">>();
    expect(customRow).toEqual({ name: "Alpha List", category: "Project Alpha" });
  });
});

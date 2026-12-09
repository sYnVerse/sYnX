import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import TaskModalSource from "../mobile/src/components/TaskModal.tsx?raw";
import SubtaskEditModalSource from "../mobile/src/components/SubtaskEditModal.tsx?raw";
import EditListModalSource from "../mobile/src/components/EditListModal.tsx?raw";
import ShareListModalSource from "../mobile/src/components/ShareListModal.tsx?raw";
import TaskRowSource from "../mobile/src/components/TaskRow.tsx?raw";
import TaskBreakdownModalSource from "../mobile/src/components/TaskBreakdownModal.tsx?raw";
import TasksScreenSource from "../mobile/src/screens/TasksScreen.tsx?raw";
import ListsScreenSource from "../mobile/src/screens/ListsScreen.tsx?raw";
import CalendarScreenSource from "../mobile/src/screens/CalendarScreen.tsx?raw";

const harness = vi.hoisted(() => {
  (globalThis as unknown as { __DEV__?: boolean }).__DEV__ = false;
  type HookState = {
    hooks: any[];
    effects: { deps?: any[]; cleanup?: () => void; fn: () => void | (() => void) }[];
  };
  const instances = new Map<string, HookState>();
  const mountedPaths = new Set<string>();
  let currentPath = "";
  let hookIdx = 0;
  let pendingEffects: { path: string; idx: number }[] = [];
  let rootRenderFn: (() => void) | null = null;

  const isSameDeps = (a?: any[], b?: any[]) => {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  };

  function getInstance(path: string): HookState {
    let inst = instances.get(path);
    if (!inst) {
      inst = { hooks: [], effects: [] };
      instances.set(path, inst);
    }
    return inst;
  }

  function scheduleRender() {
    if (rootRenderFn) rootRenderFn();
  }

  const ContextStack = new Map<symbol, any[]>();

  function createContext<T>(defaultValue: T) {
    const id = Symbol("Context");
    const Provider = ({ value, children }: { value: T; children?: any }) => ({
      $$typeof: Symbol.for("react.context.provider"),
      id,
      value,
      children,
    });
    return { id, _currentValue: defaultValue, Provider };
  }

  function useContext<T>(ctx: any): T {
    const stack = ContextStack.get(ctx.id);
    if (stack && stack.length > 0) return stack[stack.length - 1];
    return ctx._currentValue;
  }

  function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = inst.hooks[idx];
      const val = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      if (!Object.is(prev, val)) {
        inst.hooks[idx] = val;
        scheduleRender();
      }
    };
    return [inst.hooks[idx], setState];
  }

  function useRef<T>(initial: T): { current: T } {
    const idx = hookIdx++;
    const inst = getInstance(currentPath);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = { current: initial };
    }
    return inst.hooks[idx];
  }

  function hookUseMemo<T>(factory: () => T, deps?: any[]): T {
    const idx = hookIdx++;
    const inst = getInstance(currentPath);
    const prev = inst.hooks[idx];
    if (!prev || !isSameDeps(prev.deps, deps)) {
      const value = factory();
      inst.hooks[idx] = { value, deps };
      return value;
    }
    return prev.value;
  }

  function useCallback<T extends (...args: any[]) => any>(fn: T, deps: any[]): T {
    return hookUseMemo(() => fn, deps);
  }

  function useEffect(fn: () => void | (() => void), deps?: any[]) {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    const prev = inst.hooks[idx];
    if (!prev || !deps || !isSameDeps(prev.deps, deps)) {
      inst.hooks[idx] = { deps };
      inst.effects[idx] = { deps, cleanup: prev?.cleanup, fn };
      pendingEffects.push({ path, idx });
    }
  }

  function useSyncExternalStore<T>(
    subscribe: (onStoreChange: () => void) => () => void,
    getSnapshot: () => T
  ): T {
    const [, forceUpdate] = useState(0);
    const snap = getSnapshot();
    useEffect(() => {
      return subscribe(() => forceUpdate((n) => n + 1));
    }, [subscribe]);
    return snap;
  }

  const Fragment = Symbol.for("react.fragment");

  function createElement(type: any, props: any, ...children: any[]) {
    const flatChildren =
      children.length === 0 ? props?.children : children.length === 1 ? children[0] : children;
    return {
      $$typeof: Symbol.for("react.transitional.element"),
      type,
      key: props?.key ?? null,
      props: { ...(props || {}), children: flatChildren },
    };
  }

  function jsx(type: any, props: any, key?: any) {
    return {
      $$typeof: Symbol.for("react.transitional.element"),
      type,
      key: key ?? null,
      props: props || {},
    };
  }

  const reactMock = {
    default: null as any,
    Fragment,
    createContext,
    useContext,
    useState,
    useRef,
    useMemo: hookUseMemo,
    useCallback,
    useEffect,
    useLayoutEffect: useEffect,
    useSyncExternalStore,
    createElement,
  };
  reactMock.default = reactMock;

  const jsxRuntimeMock = { Fragment, jsx, jsxs: jsx, jsxDEV: jsx };

  function renderNode(node: any, path: string, nextMounted: Set<string>): any {
    if (node == null || typeof node === "boolean") return null;
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) {
      return node.map((child, i) => {
        const keyPart =
          child && typeof child === "object" && child.key != null ? `k:${child.key}` : `i:${i}`;
        return renderNode(child, `${path}/${keyPart}`, nextMounted);
      });
    }
    if (typeof node !== "object") return null;

    if (node.$$typeof === Symbol.for("react.context.provider")) {
      let stack = ContextStack.get(node.id);
      if (!stack) {
        stack = [];
        ContextStack.set(node.id, stack);
      }
      stack.push(node.value);
      try {
        return renderNode(node.children, `${path}/ctx`, nextMounted);
      } finally {
        stack.pop();
      }
    }

    if (node.type === Fragment) {
      return renderNode(node.props?.children, `${path}/frag`, nextMounted);
    }

    if (typeof node.type === "function") {
      const compName = node.type.name || "Fn";
      const compPath = `${path}/${compName}${node.key != null ? `#${node.key}` : ""}`;
      nextMounted.add(compPath);
      const prevPath = currentPath;
      const prevIdx = hookIdx;
      currentPath = compPath;
      hookIdx = 0;
      let out: any;
      try {
        out = node.type(node.props || {});
      } finally {
        currentPath = prevPath;
        hookIdx = prevIdx;
      }
      return {
        kind: "component",
        name: compName,
        props: node.props,
        child: renderNode(out, compPath, nextMounted),
      };
    }

    const hostName = typeof node.type === "string" ? node.type : "Host";
    return {
      kind: "host",
      type: hostName,
      props: node.props || {},
      children: renderNode(node.props?.children, `${path}/${hostName}`, nextMounted),
    };
  }

  function flushEffects() {
    for (let guard = 0; guard < 15 && pendingEffects.length > 0; guard++) {
      const batch = pendingEffects.splice(0, pendingEffects.length);
      for (const { path, idx } of batch) {
        const inst = instances.get(path);
        const eff = inst?.effects[idx];
        if (!eff) continue;
        if (typeof eff.cleanup === "function") eff.cleanup();
        const cleanup = eff.fn();
        eff.cleanup = typeof cleanup === "function" ? cleanup : undefined;
      }
    }
  }

  function unmountMissing(nextMounted: Set<string>) {
    for (const path of Array.from(mountedPaths)) {
      if (!nextMounted.has(path)) {
        const inst = instances.get(path);
        if (inst) {
          for (const eff of inst.effects) {
            if (eff?.cleanup) eff.cleanup();
          }
          instances.delete(path);
        }
        mountedPaths.delete(path);
      }
    }
    for (const p of nextMounted) mountedPaths.add(p);
  }

  function mount(elementFactory: () => any) {
    let rendering = false;
    let rerenderQueued = false;
    const render = () => {
      if (rendering) {
        rerenderQueued = true;
        return;
      }
      rendering = true;
      try {
        do {
          rerenderQueued = false;
          const nextMounted = new Set<string>();
          renderNode(elementFactory(), "root", nextMounted);
          unmountMissing(nextMounted);
          flushEffects();
        } while (rerenderQueued);
      } finally {
        rendering = false;
      }
    };
    rootRenderFn = render;
    render();
    return render;
  }

  function resetTree() {
    for (const inst of instances.values()) {
      for (const eff of inst.effects) {
        if (eff?.cleanup) eff.cleanup();
      }
    }
    instances.clear();
    mountedPaths.clear();
    pendingEffects = [];
    rootRenderFn = null;
  }

  return { reactMock, jsxRuntimeMock, mount, resetTree };
});

const mocks = vi.hoisted(() => {
  return {
    reactNative: {
      Platform: { OS: "android" },
      Alert: { alert: vi.fn() },
    },
    haptics: {
      impactAsync: vi.fn(async () => {}),
      notificationAsync: vi.fn(async () => {}),
      ImpactFeedbackStyle: { Light: "light" },
      NotificationFeedbackType: { Success: "success", Error: "error" },
    },
    apiClient: {
      get: vi.fn<(...args: any[]) => any>(),
      post: vi.fn<(...args: any[]) => any>(),
      put: vi.fn<(...args: any[]) => any>(),
      delete: vi.fn<(...args: any[]) => any>(),
    },
    calendar: {
      syncTaskToNativeCalendar: vi.fn(async () => null),
      removeTaskFromNativeCalendar: vi.fn(async () => {}),
    },
    showError: vi.fn(),
    showSuccess: vi.fn(),
    showToast: vi.fn(),
  };
});

vi.mock("react", () => harness.reactMock);
vi.mock("../node_modules/react", () => harness.reactMock);
vi.mock("../node_modules/react/index.js", () => harness.reactMock);
vi.mock("react/jsx-runtime", () => harness.jsxRuntimeMock);
vi.mock("../node_modules/react/jsx-runtime", () => harness.jsxRuntimeMock);
vi.mock("../node_modules/react/jsx-runtime.js", () => harness.jsxRuntimeMock);
vi.mock("react/jsx-dev-runtime", () => harness.jsxRuntimeMock);
vi.mock("../node_modules/react/jsx-dev-runtime", () => harness.jsxRuntimeMock);
vi.mock("../node_modules/react/jsx-dev-runtime.js", () => harness.jsxRuntimeMock);
vi.mock("react-native", () => mocks.reactNative);
vi.mock("../node_modules/react-native", () => mocks.reactNative);
vi.mock("../node_modules/react-native/index.js", () => mocks.reactNative);
vi.mock("expo-haptics", () => mocks.haptics);
vi.mock("../node_modules/expo-haptics", () => mocks.haptics);
vi.mock("../node_modules/expo-haptics/build/Haptics.js", () => mocks.haptics);
vi.mock("../mobile/src/api/client", () => ({
  apiClient: mocks.apiClient,
}));
vi.mock("../mobile/src/services/calendar", () => mocks.calendar);
vi.mock("../mobile/src/context/ThemeContext", () => ({
  useTheme: () => ({ hapticsEnabled: true }),
}));
vi.mock("../mobile/src/context/ToastContext", () => ({
  useToast: () => ({
    showError: mocks.showError,
    showSuccess: mocks.showSuccess,
    showToast: mocks.showToast,
  }),
}));

import {
  QueryClient,
  QueryClientProvider,
} from "../node_modules/@tanstack/react-query/build/modern/index.js";
import { useSetTodoCompleted } from "../mobile/src/hooks/useSetTodoCompleted";
import { useStartTodo } from "../mobile/src/hooks/useStartTodo";
import { useTaskMutations } from "../mobile/src/hooks/useTaskMutations";
import { useSubtaskMutations } from "../mobile/src/hooks/useSubtaskMutations";
import { useListMutations, type UseListMutationsOptions } from "../mobile/src/hooks/useListMutations";
import { isTempTodoId } from "../mobile/src/utils/optimisticIds";
import { getSharedNameNotice, type TodoItem, type TodoList } from "../shared";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushAsync(turns = 8) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe("mobile instant optimistic UI & tap-time haptics (#303)", () => {
  let queryClient: QueryClient;

  const baseList: TodoList = {
    id: "list-1",
    name: "Personal",
    category: null,
    shareMode: "private",
    ownerId: "user-1",
    isOwner: true,
    canEdit: true,
    isArchived: false,
    archivedAt: null,
    createdAt: 1000,
  };

  const baseList2: TodoList = {
    id: "list-2",
    name: "Shared Project",
    category: "Work",
    shareMode: "public_edit",
    ownerId: "user-2",
    isOwner: false,
    canEdit: true,
    isArchived: false,
    archivedAt: null,
    createdAt: 1001,
  };

  const archivedList: TodoList = {
    id: "list-arch",
    name: "Old Trips",
    category: null,
    shareMode: "private",
    ownerId: "user-1",
    isOwner: true,
    canEdit: true,
    isArchived: true,
    archivedAt: 1_700_000_000_000,
    createdAt: 900,
  };

  const baseTask: TodoItem = {
    id: "todo-1",
    listId: "list-1",
    text: "Buy milk",
    completed: false,
    priority: "low",
    recurrence: "none",
    reminderAt: 1_800_000_000_000,
    reminderSent: false,
    canDeleteDirectly: true,
    createdAt: 1000,
  };

  const childSubtask: TodoItem = {
    id: "sub-1",
    listId: "list-1",
    parentId: "todo-1",
    text: "Check fridge",
    completed: false,
    priority: "none",
    recurrence: "none",
    reminderSent: false,
    durationMinutes: 5,
    canDeleteDirectly: true,
    createdAt: 1001,
  };

  beforeEach(() => {
    harness.resetTree();
    vi.clearAllMocks();
    mocks.apiClient.get.mockReset();
    mocks.apiClient.post.mockReset();
    mocks.apiClient.put.mockReset();
    mocks.apiClient.delete.mockReset();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    queryClient.setQueryData(["lists", "all"], [baseList, baseList2]);
    queryClient.setQueryData(["lists", "archived"], [archivedList]);
    queryClient.setQueryData(["list_meta", "list-1"], baseList);
    queryClient.setQueryData(["todos", "list-1"], [baseTask, childSubtask]);
  });

  afterEach(() => {
    harness.resetTree();
  });

  function mountAllHooks(listId = "list-1", listOptions?: UseListMutationsOptions) {
    let completedApi!: ReturnType<typeof useSetTodoCompleted>;
    let startApi!: ReturnType<typeof useStartTodo>;
    let taskApi!: ReturnType<typeof useTaskMutations>;
    let subtaskApi!: ReturnType<typeof useSubtaskMutations>;
    let listApi!: ReturnType<typeof useListMutations>;
    const Probe = () => {
      completedApi = useSetTodoCompleted(listId);
      startApi = useStartTodo(listId);
      taskApi = useTaskMutations(listId);
      subtaskApi = useSubtaskMutations(baseTask, {
        onAddErrorRollback: mocks.showToast,
      });
      listApi = useListMutations(listOptions);
      return null;
    };
    harness.mount(() =>
      harness.reactMock.createElement(
        QueryClientProvider,
        { client: queryClient },
        harness.reactMock.createElement(Probe, null)
      )
    );
    return () => ({
      completedApi,
      startApi,
      taskApi,
      subtaskApi,
      listApi,
    });
  }

  describe("optimistic task creation & temp-ID guards", () => {
    it("inserts temp task and fires success haptic immediately before HTTP resolves, then reconciles to server todo without double haptic", async () => {
      const deferred = createDeferred<{ data: { todo: TodoItem; unarchivedList: boolean } }>();
      mocks.apiClient.post.mockImplementationOnce(() => deferred.promise);

      const getHooks = mountAllHooks();
      getHooks().taskApi.createMutation.mutate({
        text: "Call dentist",
        priority: "high",
        recurrence: "none",
        durationMinutes: 15,
      });
      await flushAsync();

      expect(mocks.haptics.notificationAsync).toHaveBeenCalledTimes(1);
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledWith("success");

      const during = queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
      const tempItem = during.find((t) => t.text === "Call dentist");
      expect(tempItem).toBeDefined();
      expect(isTempTodoId(tempItem!.id)).toBe(true);
      expect(tempItem!.priority).toBe("high");
      expect(tempItem!.durationMinutes).toBe(15);

      // Premature actions against temp ID must be cleanly ignored with zero HTTP calls
      getHooks().completedApi.setCompleted(tempItem!, true);
      getHooks().startApi.toggleStartTodo(tempItem!, Date.now());
      getHooks().taskApi.updateMutation.mutate({
        id: tempItem!.id,
        payload: { text: "Should ignore" },
      });
      getHooks().taskApi.deleteMutation.mutate(tempItem!.id);
      getHooks().taskApi.reorderMutation.mutate({
        orderedIds: [baseTask.id, tempItem!.id],
      });
      await flushAsync();
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
      expect(mocks.apiClient.put).not.toHaveBeenCalled();
      expect(mocks.apiClient.delete).not.toHaveBeenCalled();

      const serverTodo: TodoItem = {
        ...tempItem!,
        id: "todo-server-99",
        createdAt: 2000,
      };
      deferred.resolve({ data: { todo: serverTodo, unarchivedList: false } });
      await flushAsync();

      const after = queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
      expect(after.some((t) => isTempTodoId(t.id))).toBe(false);
      expect(after.filter((t) => t.text === "Call dentist")).toHaveLength(1);
      expect(after.find((t) => t.id === "todo-server-99")?.text).toBe("Call dentist");
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledTimes(1);
      expect(mocks.calendar.syncTaskToNativeCalendar).toHaveBeenCalledWith(
        expect.objectContaining({ id: "todo-server-99" }),
        { listName: "Personal" }
      );
    });

    it("rolls back optimistic temp task, fires error haptic, and shows toast if create fails", async () => {
      const deferred = createDeferred<{ data: { todo: TodoItem } }>();
      mocks.apiClient.post.mockImplementationOnce(() => deferred.promise);

      const getHooks = mountAllHooks();
      getHooks().taskApi.createMutation.mutate({
        text: "Offline failed task",
        priority: "none",
        recurrence: "none",
      });
      await flushAsync();

      expect(
        queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])?.some(
          (t) => t.text === "Offline failed task"
        )
      ).toBe(true);

      deferred.reject({ response: { data: { error: "Network unavailable" } } });
      await flushAsync();

      const after = queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
      expect(after.some((t) => t.text === "Offline failed task")).toBe(false);
      expect(after.some((t) => t.id === "todo-1")).toBe(true);
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledWith("error");
      expect(mocks.showError).toHaveBeenCalledWith("Network unavailable");
    });
  });

  describe("optimistic task deletion", () => {
    it("removes task and subtasks immediately on direct delete, fires tap-time haptic, and rolls back on failure", async () => {
      const deferred = createDeferred<{ data: { pendingApproval: boolean } }>();
      mocks.apiClient.delete.mockImplementationOnce(() => deferred.promise);

      const getHooks = mountAllHooks();
      getHooks().taskApi.deleteMutation.mutate({ id: "todo-1", deletesDirectly: true });
      await flushAsync();

      expect(mocks.haptics.impactAsync).toHaveBeenCalledTimes(1);
      expect(mocks.haptics.impactAsync).toHaveBeenCalledWith("light");
      expect(queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])).toEqual([]);

      deferred.reject({ response: { data: { error: "Delete failed" } } });
      await flushAsync();

      const restored = queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
      expect(restored.map((t) => t.id)).toEqual(["todo-1", "sub-1"]);
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledWith("error");
      expect(mocks.showError).toHaveBeenCalledWith("Delete failed");
    });

    it("optimistically marks pendingDelete for collaborator deletes and rolls back on failure", async () => {
      const collaboratorTask: TodoItem = {
        ...baseTask,
        canDeleteDirectly: false,
      };
      queryClient.setQueryData(["list_meta", "list-2"], {
        ...baseList2,
        isOwner: false,
      });
      queryClient.setQueryData(["todos", "list-2"], [collaboratorTask]);

      const deferred = createDeferred<{ data: { pendingApproval: boolean; message: string } }>();
      mocks.apiClient.delete.mockImplementationOnce(() => deferred.promise);

      const getHooks = mountAllHooks("list-2");
      getHooks().taskApi.deleteMutation.mutate({ id: "todo-1", deletesDirectly: false });
      await flushAsync();

      expect(mocks.haptics.impactAsync).toHaveBeenCalledWith("light");
      const during = queryClient.getQueryData<TodoItem[]>(["todos", "list-2"])!;
      expect(during).toHaveLength(1);
      expect(during[0].pendingDelete).toBe(true);

      deferred.reject({ response: { data: { error: "Forbidden" } } });
      await flushAsync();

      const after = queryClient.getQueryData<TodoItem[]>(["todos", "list-2"])!;
      expect(after[0].pendingDelete).toBeFalsy();
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledWith("error");
    });

    it("preserves concurrent optimistic creates and sibling edits when direct delete fails and rolls back", async () => {
      const siblingTask: TodoItem = {
        ...baseTask,
        id: "todo-sibling",
        text: "Sibling original",
        createdAt: 1002,
      };
      queryClient.setQueryData(["todos", "list-1"], [baseTask, childSubtask, siblingTask]);

      const dDelete = createDeferred<{ data: { pendingApproval: boolean } }>();
      const dCreate = createDeferred<{ data: { todo: TodoItem; unarchivedList: boolean } }>();
      const dUpdate = createDeferred<{ data: { todo: TodoItem } }>();
      mocks.apiClient.delete.mockImplementationOnce(() => dDelete.promise);
      mocks.apiClient.post.mockImplementationOnce(() => dCreate.promise);
      mocks.apiClient.put.mockImplementationOnce(() => dUpdate.promise);

      const getHooks = mountAllHooks();
      getHooks().taskApi.deleteMutation.mutate({ id: "todo-1", deletesDirectly: true });
      getHooks().taskApi.createMutation.mutate({
        text: "Concurrent new task",
        priority: "high",
        recurrence: "none",
      });
      getHooks().taskApi.updateMutation.mutate({
        id: "todo-sibling",
        payload: { text: "Sibling edited concurrently" },
      });
      await flushAsync();

      // Only the deleted task/subtask should disappear; concurrent create & edit remain
      const during = queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
      expect(during.some((t) => t.id === "todo-1")).toBe(false);
      expect(during.some((t) => t.text === "Concurrent new task")).toBe(true);
      expect(during.find((t) => t.id === "todo-sibling")?.text).toBe("Sibling edited concurrently");

      // Delete fails -> restores only todo-1 and childSubtask without wiping concurrent temp_ or sibling edit
      dDelete.reject({ response: { data: { error: "Delete failed" } } });
      await flushAsync();

      const afterRollback = queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
      expect(afterRollback.some((t) => t.id === "todo-1")).toBe(true);
      expect(afterRollback.some((t) => t.id === "sub-1")).toBe(true);
      expect(afterRollback.some((t) => t.text === "Concurrent new task")).toBe(true);
      expect(afterRollback.find((t) => t.id === "todo-sibling")?.text).toBe(
        "Sibling edited concurrently"
      );

      // Settle remaining deferred requests cleanly
      dCreate.resolve({
        data: {
          todo: { ...baseTask, id: "todo-new-server", text: "Concurrent new task" },
          unarchivedList: false,
        },
      });
      dUpdate.resolve({
        data: {
          todo: { ...siblingTask, text: "Sibling edited concurrently" },
        },
      });
      await flushAsync();
    });

    it("restores task and shows Delete requested if server unexpectedly requires approval", async () => {
      const deferred = createDeferred<{ data: { pendingApproval: boolean; message: string } }>();
      mocks.apiClient.delete.mockImplementationOnce(() => deferred.promise);

      const getHooks = mountAllHooks();
      getHooks().taskApi.deleteMutation.mutate({ id: "todo-1", deletesDirectly: true });
      await flushAsync();
      expect(queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])).toEqual([]);

      deferred.resolve({
        data: { pendingApproval: true, message: "Owner approval required" },
      });
      await flushAsync();

      const after = queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
      expect(after.find((t) => t.id === "todo-1")?.pendingDelete).toBe(true);
      expect(mocks.showToast).toHaveBeenCalledWith("Owner approval required", "info");
    });
  });

  describe("tap-time confirmation haptics on completion & timers", () => {
    it("fires completion and timer haptics immediately on tap before HTTP resolves without double-firing on success", async () => {
      const soloTask: TodoItem = {
        ...baseTask,
        id: "todo-solo",
        text: "Solo task",
      };
      queryClient.setQueryData(["todos", "list-1"], [baseTask, childSubtask, soloTask]);

      const dStart = createDeferred<{ data: { success: boolean; todo: TodoItem } }>();
      const dComplete = createDeferred<{ data: { todo: TodoItem; rescheduled: boolean } }>();
      mocks.apiClient.post
        .mockImplementationOnce(() => dStart.promise)
        .mockImplementationOnce(() => dComplete.promise);

      const getHooks = mountAllHooks();
      getHooks().startApi.toggleStartTodo(soloTask, 5000);
      await flushAsync();

      expect(mocks.haptics.impactAsync).toHaveBeenCalledTimes(1);
      dStart.resolve({ data: { success: true, todo: { ...soloTask, startedAt: 5000 } } });
      await flushAsync();
      expect(mocks.haptics.impactAsync).toHaveBeenCalledTimes(1);

      getHooks().completedApi.setCompleted(soloTask, true);
      await flushAsync();
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledTimes(1);
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledWith("success");

      dComplete.resolve({ data: { todo: { ...soloTask, completed: true }, rescheduled: false } });
      await flushAsync();
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledTimes(1);
    });

    it("sends baseFields on POST /start and query-param baseStartedAt on DELETE /start", async () => {
      const soloTask: TodoItem = {
        ...baseTask,
        id: "todo-start-params",
        text: "Timer param task",
      };
      queryClient.setQueryData(["todos", "list-1"], [soloTask]);

      mocks.apiClient.post.mockResolvedValueOnce({
        data: { success: true, todo: { ...soloTask, startedAt: 5000 } },
      });
      mocks.apiClient.delete.mockResolvedValueOnce({
        data: { success: true, todo: { ...soloTask, startedAt: null } },
      });

      const getHooks = mountAllHooks();
      getHooks().startApi.toggleStartTodo(soloTask, 5000);
      await flushAsync();

      expect(mocks.apiClient.post).toHaveBeenCalledWith("/api/v1/todos/todo-start-params/start", {
        startedAt: 5000,
        baseFields: { startedAt: null },
      });

      getHooks().startApi.toggleStartTodo({ ...soloTask, startedAt: 5000 }, 6000);
      await flushAsync();

      expect(mocks.apiClient.delete).toHaveBeenCalledWith(
        "/api/v1/todos/todo-start-params/start",
        { params: { baseStartedAt: "5000" } }
      );
    });
  });

  describe("optimistic subtask add, remove, update, and reorder", () => {
    it("adds subtask optimistically with temp ID, reconciles on success, and rolls back draft text on error", async () => {
      const addDeferred1 = createDeferred<{ data: { todo: TodoItem } }>();
      const addDeferred2 = createDeferred<{ data: { todo: TodoItem } }>();
      mocks.apiClient.post
        .mockImplementationOnce(() => addDeferred1.promise)
        .mockImplementationOnce(() => addDeferred2.promise);

      const getHooks = mountAllHooks();
      getHooks().subtaskApi.addSubtaskMutation.mutate({
        text: "Pack charger",
        durationMinutes: null,
      });
      await flushAsync();

      expect(mocks.haptics.impactAsync).toHaveBeenCalledTimes(1);
      const during = queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
      const tempSub = during.find((t) => t.text === "Pack charger" && t.parentId === "todo-1");
      expect(tempSub).toBeDefined();
      expect(isTempTodoId(tempSub!.id)).toBe(true);

      // Guard removing temp subtask
      getHooks().subtaskApi.removeSubtaskMutation.mutate(tempSub!.id);
      await flushAsync();
      expect(mocks.apiClient.delete).not.toHaveBeenCalled();

      addDeferred1.resolve({
        data: { todo: { ...tempSub!, id: "sub-server-2" } },
      });
      await flushAsync();
      const settled = queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
      expect(settled.some((t) => isTempTodoId(t.id))).toBe(false);
      expect(settled.find((t) => t.id === "sub-server-2")?.text).toBe("Pack charger");

      // Failure rollback removes temp subtask and triggers draft restore callback
      getHooks().subtaskApi.addSubtaskMutation.mutate({
        text: "Failing subtask",
        durationMinutes: null,
      });
      await flushAsync();
      expect(
        queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])?.some(
          (t) => t.text === "Failing subtask"
        )
      ).toBe(true);

      addDeferred2.reject({ response: { data: { error: "Subtask error" } } });
      await flushAsync();
      expect(
        queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])?.some(
          (t) => t.text === "Failing subtask"
        )
      ).toBe(false);
      expect(mocks.showToast).toHaveBeenCalledWith("Failing subtask");
      expect(mocks.showError).toHaveBeenCalledWith("Subtask error");
    });

    it("optimistically removes subtask and restores snapshot if delete fails", async () => {
      const deferred = createDeferred<{ data: { pendingApproval: boolean } }>();
      mocks.apiClient.delete.mockImplementationOnce(() => deferred.promise);

      const getHooks = mountAllHooks();
      getHooks().subtaskApi.removeSubtaskMutation.mutate("sub-1");
      await flushAsync();

      expect(mocks.haptics.impactAsync).toHaveBeenCalledWith("light");
      expect(
        queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])?.some((t) => t.id === "sub-1")
      ).toBe(false);

      deferred.reject({ response: { data: { error: "Cannot remove" } } });
      await flushAsync();

      expect(
        queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])?.some((t) => t.id === "sub-1")
      ).toBe(true);
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledWith("error");
    });

    it("preserves concurrent optimistic subtask adds when removeSubtaskMutation fails and rolls back", async () => {
      const dDelete = createDeferred<{ data: { pendingApproval: boolean } }>();
      const dAdd = createDeferred<{ data: { todo: TodoItem } }>();
      mocks.apiClient.delete.mockImplementationOnce(() => dDelete.promise);
      mocks.apiClient.post.mockImplementationOnce(() => dAdd.promise);

      const getHooks = mountAllHooks();
      getHooks().subtaskApi.removeSubtaskMutation.mutate("sub-1");
      getHooks().subtaskApi.addSubtaskMutation.mutate({
        text: "Concurrent subtask",
        durationMinutes: null,
      });
      await flushAsync();

      const during = queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
      expect(during.some((t) => t.id === "sub-1")).toBe(false);
      expect(during.some((t) => t.text === "Concurrent subtask")).toBe(true);

      dDelete.reject({ response: { data: { error: "Delete failed" } } });
      await flushAsync();

      const afterRollback = queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
      expect(afterRollback.some((t) => t.id === "sub-1")).toBe(true);
      expect(afterRollback.some((t) => t.text === "Concurrent subtask")).toBe(true);

      dAdd.resolve({
        data: { todo: { ...childSubtask, id: "sub-concurrent-server", text: "Concurrent subtask" } },
      });
      await flushAsync();
    });
  });

  describe("optimistic list management mutations (#303)", () => {
    it("optimistically updates list details and still rolls back if component unmounts immediately (EditListModal fire-and-close)", async () => {
      const deferred = createDeferred<{ data: { list: TodoList } }>();
      mocks.apiClient.put.mockImplementationOnce(() => deferred.promise);

      let showEditor = true;
      let listMutationsRef!: ReturnType<typeof useListMutations>;
      const EditorProbe = () => {
        listMutationsRef = useListMutations();
        return null;
      };
      const rerender = harness.mount(() =>
        harness.reactMock.createElement(
          QueryClientProvider,
          { client: queryClient },
          showEditor ? harness.reactMock.createElement(EditorProbe, null) : null
        )
      );

      listMutationsRef.updateListMutation.mutate({
        id: "list-1",
        name: "🛒 Groceries",
        category: "Shopping",
      });
      // Immediately close modal before HTTP resolves
      showEditor = false;
      rerender();
      await flushAsync();

      expect(mocks.haptics.impactAsync).toHaveBeenCalledWith("light");
      const allDuring = queryClient.getQueryData<TodoList[]>(["lists", "all"])!;
      const metaDuring = queryClient.getQueryData<TodoList>(["list_meta", "list-1"])!;
      expect(allDuring.find((l) => l.id === "list-1")?.name).toBe("🛒 Groceries");
      expect(metaDuring.name).toBe("🛒 Groceries");

      deferred.reject({ response: { data: { error: "Server busy" } } });
      await flushAsync();

      const allAfter = queryClient.getQueryData<TodoList[]>(["lists", "all"])!;
      const metaAfter = queryClient.getQueryData<TodoList>(["list_meta", "list-1"])!;
      expect(allAfter.find((l) => l.id === "list-1")?.name).toBe("Personal");
      expect(metaAfter.name).toBe("Personal");
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledWith("error");
      expect(mocks.showError).toHaveBeenCalledWith("Server busy");
    });

    it("optimistically updates shareMode, keeps latest on out-of-order responses, and rolls back on error", async () => {
      const d1 = createDeferred<{ data: { list: TodoList } }>();
      const d2 = createDeferred<{ data: { list: TodoList } }>();
      mocks.apiClient.put
        .mockImplementationOnce(() => d1.promise)
        .mockImplementationOnce(() => d2.promise);

      const getHooks = mountAllHooks();
      getHooks().listApi.shareModeMutation.mutate({ id: "list-1", shareMode: "public_read" });
      getHooks().listApi.shareModeMutation.mutate({ id: "list-1", shareMode: "public_edit" });
      await flushAsync();

      expect(mocks.haptics.impactAsync).toHaveBeenCalledTimes(2);
      expect(queryClient.getQueryData<TodoList>(["list_meta", "list-1"])?.shareMode).toBe(
        "public_edit"
      );

      // Earlier response resolves with stale public_read -> must NOT clobber public_edit
      d1.resolve({ data: { list: { ...baseList, shareMode: "public_read" } } });
      await flushAsync();
      expect(queryClient.getQueryData<TodoList>(["list_meta", "list-1"])?.shareMode).toBe(
        "public_edit"
      );

      // Latest request fails -> rolls back to seq 1 confirmed state ("public_read")
      d2.reject({ response: { data: { error: "Rate limited" } } });
      await flushAsync();
      expect(queryClient.getQueryData<TodoList>(["list_meta", "list-1"])?.shareMode).toBe(
        "public_read"
      );
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledWith("error");
    });

    it("optimistically archives and unarchives lists across caches and rolls back on error", async () => {
      const dArch = createDeferred<{ data: { archivedAt: number } }>();
      const dUnarch = createDeferred<{ data: Record<string, never> }>();
      mocks.apiClient.post.mockImplementationOnce(() => dArch.promise);
      mocks.apiClient.delete.mockImplementationOnce(() => dUnarch.promise);

      const getHooks = mountAllHooks();
      getHooks().listApi.archiveListMutation.mutate("list-1");
      await flushAsync();

      expect(mocks.haptics.impactAsync).toHaveBeenCalledWith("light");
      expect(
        queryClient.getQueryData<TodoList[]>(["lists", "all"])?.some((l) => l.id === "list-1")
      ).toBe(false);
      expect(
        queryClient
          .getQueryData<TodoList[]>(["lists", "archived"])
          ?.some((l) => l.id === "list-1")
      ).toBe(true);
      expect(queryClient.getQueryData<TodoList>(["list_meta", "list-1"])?.isArchived).toBe(true);

      dArch.reject({ response: { data: { error: "Archive failed" } } });
      await flushAsync();
      expect(
        queryClient.getQueryData<TodoList[]>(["lists", "all"])?.some((l) => l.id === "list-1")
      ).toBe(true);
      expect(
        queryClient
          .getQueryData<TodoList[]>(["lists", "archived"])
          ?.some((l) => l.id === "list-1")
      ).toBe(false);
      expect(queryClient.getQueryData<TodoList>(["list_meta", "list-1"])?.isArchived).toBe(false);

      // Unarchive optimistic move + rollback
      getHooks().listApi.unarchiveListMutation.mutate("list-arch");
      await flushAsync();
      expect(
        queryClient.getQueryData<TodoList[]>(["lists", "all"])?.some((l) => l.id === "list-arch")
      ).toBe(true);
      expect(
        queryClient
          .getQueryData<TodoList[]>(["lists", "archived"])
          ?.some((l) => l.id === "list-arch")
      ).toBe(false);

      dUnarch.reject({ response: { data: { error: "Unarchive failed" } } });
      await flushAsync();
      expect(
        queryClient
          .getQueryData<TodoList[]>(["lists", "archived"])
          ?.some((l) => l.id === "list-arch")
      ).toBe(true);
    });

    it("optimistically removes directly-deleted lists and restores on error", async () => {
      const deferred = createDeferred<{ data: { pendingApproval: boolean } }>();
      mocks.apiClient.delete.mockImplementationOnce(() => deferred.promise);

      const getHooks = mountAllHooks();
      getHooks().listApi.deleteListMutation.mutate({ id: "list-1", deletesDirectly: true });
      await flushAsync();

      expect(mocks.haptics.impactAsync).toHaveBeenCalledWith("light");
      expect(
        queryClient.getQueryData<TodoList[]>(["lists", "all"])?.some((l) => l.id === "list-1")
      ).toBe(false);

      deferred.reject({ response: { data: { error: "Delete failed" } } });
      await flushAsync();
      expect(
        queryClient.getQueryData<TodoList[]>(["lists", "all"])?.some((l) => l.id === "list-1")
      ).toBe(true);
      expect(mocks.haptics.notificationAsync).toHaveBeenCalledWith("error");
    });

    it("guards updateListMutation per list so stale failure never clobbers newer edit or concurrent list edits", async () => {
      const u1 = createDeferred<{ data: { list: TodoList } }>();
      const u2 = createDeferred<{ data: { list: TodoList } }>();
      mocks.apiClient.put
        .mockImplementationOnce(() => u1.promise)
        .mockImplementationOnce(() => u2.promise);

      const getHooks = mountAllHooks();
      getHooks().listApi.updateListMutation.mutate({
        id: "list-1",
        name: "First Draft",
        category: null,
      });
      getHooks().listApi.updateListMutation.mutate({
        id: "list-1",
        name: "Second Draft",
        category: "Work",
      });
      // Concurrent edit to list-2 in cache while list-1 updates are in flight
      queryClient.setQueryData<TodoList[]>(["lists", "all"], (old) =>
        old ? old.map((l) => (l.id === "list-2" ? { ...l, name: "Edited List 2" } : l)) : old
      );
      await flushAsync();

      // Earlier request fails while newer request is still in flight -> must NOT overwrite Second Draft or List 2
      u1.reject({ response: { data: { error: "Stale timeout" } } });
      await flushAsync();
      expect(
        queryClient.getQueryData<TodoList[]>(["lists", "all"])?.find((l) => l.id === "list-1")?.name
      ).toBe("Second Draft");
      expect(mocks.showError).not.toHaveBeenCalled();

      // Latest request fails -> rolls back list-1 to baseline ("Personal") while preserving list-2 edit
      u2.reject({ response: { data: { error: "Update failed" } } });
      await flushAsync();
      const after = queryClient.getQueryData<TodoList[]>(["lists", "all"])!;
      expect(after.find((l) => l.id === "list-1")?.name).toBe("Personal");
      expect(after.find((l) => l.id === "list-2")?.name).toBe("Edited List 2");
    });

    it("guards notifySharedName toast inside shareModeMutation and delivers it even if ShareListModal unmounts", async () => {
      const dSlowPublic = createDeferred<{ data: { list: TodoList } }>();
      const dFastPrivate = createDeferred<{ data: { list: TodoList } }>();
      mocks.apiClient.put
        .mockImplementationOnce(() => dSlowPublic.promise)
        .mockImplementationOnce(() => dFastPrivate.promise);

      let showShareModal = true;
      let listMutationsRef!: ReturnType<typeof useListMutations>;
      const ShareProbe = () => {
        listMutationsRef = useListMutations();
        return null;
      };
      const rerender = harness.mount(() =>
        harness.reactMock.createElement(
          QueryClientProvider,
          { client: queryClient },
          showShareModal ? harness.reactMock.createElement(ShareProbe, null) : null
        )
      );

      // Rapid toggle: public_read (slow) then private (fast)
      listMutationsRef.shareModeMutation.mutate({
        id: "list-1",
        shareMode: "public_read",
        notifySharedName: true,
      });
      listMutationsRef.shareModeMutation.mutate({
        id: "list-1",
        shareMode: "private",
        notifySharedName: false,
      });
      await flushAsync();

      dFastPrivate.resolve({ data: { list: { ...baseList, shareMode: "private" } } });
      await flushAsync();
      dSlowPublic.resolve({ data: { list: { ...baseList, shareMode: "public_read" } } });
      await flushAsync();
      // Stale public_read response must NOT fire the public share notice toast
      expect(mocks.showSuccess).not.toHaveBeenCalled();

      // Single public_read toggle followed by immediate unmount must still deliver the notice toast
      const dUnmountPublic = createDeferred<{ data: { list: TodoList } }>();
      mocks.apiClient.put.mockImplementationOnce(() => dUnmountPublic.promise);
      listMutationsRef.shareModeMutation.mutate({
        id: "list-1",
        shareMode: "public_read",
        notifySharedName: true,
      });
      showShareModal = false;
      rerender();
      await flushAsync();

      dUnmountPublic.resolve({ data: { list: { ...baseList, shareMode: "public_read" } } });
      await flushAsync();
      expect(mocks.showSuccess).toHaveBeenCalledWith(getSharedNameNotice("public_read"));
    });

    it("preserves concurrent list edits when deleteListMutation or archiveListMutation rolls back", async () => {
      const dDelete = createDeferred<{ data: { pendingApproval: boolean } }>();
      mocks.apiClient.delete.mockImplementationOnce(() => dDelete.promise);

      const getHooks = mountAllHooks();
      getHooks().listApi.deleteListMutation.mutate({ id: "list-1", deletesDirectly: true });
      await flushAsync();

      // Concurrent change to list-2 while list-1 delete is in flight
      queryClient.setQueryData<TodoList[]>(["lists", "all"], (old) =>
        old ? old.map((l) => (l.id === "list-2" ? { ...l, name: "Renamed Shared" } : l)) : old
      );

      dDelete.reject({ response: { data: { error: "Delete failed" } } });
      await flushAsync();

      const restored = queryClient.getQueryData<TodoList[]>(["lists", "all"])!;
      expect(restored.some((l) => l.id === "list-1")).toBe(true);
      expect(restored.find((l) => l.id === "list-2")?.name).toBe("Renamed Shared");
    });
  });

  describe("source wiring guards (#303)", () => {
    it("closes TaskModal, SubtaskEditModal, and EditListModal synchronously without waiting on network", () => {
      expect(TaskModalSource).toContain('typeof (result as Promise<void>).then === "function"');
      expect(SubtaskEditModalSource).toContain('typeof (result as Promise<void>).then === "function"');
      expect(EditListModalSource).toContain("updateListMutation.mutate(");
      expect(EditListModalSource).not.toContain("disabled={!editName.trim() || updateListMutation.isPending}");
      expect(ShareListModalSource).toContain("useListMutations");
      expect(ShareListModalSource).toContain("notifySharedName: makingPublic");
      expect(ShareListModalSource).not.toContain("disabled={shareModeMutation.isPending}");
      expect(TasksScreenSource).toContain("createMutation.mutate(task)");
      expect(TasksScreenSource).toContain("updateMutation.mutate({ id: editingTask.id, payload: updated })");
      expect(TasksScreenSource).not.toContain("await createMutation.mutateAsync");
      expect(TasksScreenSource).not.toContain("await updateMutation.mutateAsync");
      expect(CalendarScreenSource).toContain("createMutation.mutate(newTodo)");
      expect(CalendarScreenSource).not.toContain("await createMutation.mutateAsync");
      expect(TaskRowSource).toContain("isTempTodoId(item.id)");
      expect(TaskBreakdownModalSource).toContain("isTempTodoId(st.id)");
    });

    it("keeps ListsScreen on the Lists tab on optimistic active-list delete/remove and settles TasksScreen navigation on server success", () => {
      expect(ListsScreenSource).toContain("onSelectList(remainingActive[0].id, { stayOnListsTab: true })");
      expect(ListsScreenSource).toContain("onSelectList(nextOwned.id, { stayOnListsTab: true })");

      // TasksScreen must defer navigation & settled list toasts until useListMutations success callbacks
      const archiveHandlerMatch = TasksScreenSource.match(
        /const handleArchiveOrUnarchiveActiveList = \(\) => \{([\s\S]*?)\n {2}\};/
      );
      expect(archiveHandlerMatch?.[1]).toBeDefined();
      expect(archiveHandlerMatch![1]).not.toContain("showToast");
      expect(archiveHandlerMatch![1]).not.toContain("onGoToMyLists");
      expect(TasksScreenSource).toContain("isMountedRef.current");
    });
  });
});

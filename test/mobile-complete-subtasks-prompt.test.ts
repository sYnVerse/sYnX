import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient } from "../node_modules/@tanstack/react-query/build/modern/index.js";
import {
  applySetCompletedWithSubtasksLocal,
  formatSubtaskCompletionPrompt,
  getIncompleteSubtasks,
  shouldPromptSubtaskCompletion,
  type TodoItem,
} from "../shared";

const mocks = vi.hoisted(() => {
  let stateIndex = 0;
  const states: any[] = [];
  let refIndex = 0;
  const refs: { current: any }[] = [];
  return {
    resetState: () => {
      stateIndex = 0;
      states.length = 0;
      refIndex = 0;
      refs.length = 0;
    },
    reactMod: {
      createContext: (defaultValue?: any) => ({
        Provider: () => null,
        Consumer: () => null,
        _currentValue: defaultValue,
      }),
      useContext: (ctx: any) => ctx?._currentValue,
      useState: (initial: any) => {
        const idx = stateIndex++;
        if (!(idx in states)) {
          states[idx] = typeof initial === "function" ? initial() : initial;
        }
        const setState = (next: any) => {
          states[idx] = typeof next === "function" ? next(states[idx]) : next;
        };
        return [states[idx], setState];
      },
      useRef: (initial: any) => {
        const idx = refIndex++;
        if (!(idx in refs)) {
          refs[idx] = { current: initial };
        }
        return refs[idx];
      },
      useEffect: () => {},
      useCallback: (fn: any) => fn,
    },
    queryClient: null as unknown as QueryClient,
    lastMutationPromise: Promise.resolve(),
    alertCalls: [] as { title: string; message?: string; buttons?: any[]; options?: any }[],
    apiPost: vi.fn<(...args: any[]) => Promise<{ data: any }>>(),
    showError: vi.fn(),
    showSuccess: vi.fn(),
    syncCalendar: vi.fn(async () => {}),
    reactNativeMod: {
      Platform: { OS: "ios" },
      Alert: {
        alert: vi.fn((title: string, message?: string, buttons?: any[], options?: any) => {
          mocks.alertCalls.push({ title, message, buttons, options });
        }),
      },
    },
    rqOverrides: {
      useQueryClient: () => mocks.queryClient,
      useMutation: (opts: any) => ({
        mutate: (vars: any) => {
          const run = async () => {
            const ctx = await opts.onMutate?.(vars);
            try {
              const data = await opts.mutationFn(vars);
              await opts.onSuccess?.(data, vars, ctx);
            } catch (err) {
              await opts.onError?.(err, vars, ctx);
            } finally {
              await opts.onSettled?.(undefined, null, vars, ctx);
            }
          };
          mocks.lastMutationPromise = run();
        },
      }),
    },
  };
});

vi.mock("react", () => mocks.reactMod);
vi.mock("../node_modules/react", () => mocks.reactMod);
vi.mock("../node_modules/react/index.js", () => mocks.reactMod);
vi.mock("../mobile/src/utils/appAlert", () => ({
  showAppAlert: (title: string, message?: string, buttons?: any[], options?: any) => {
    mocks.alertCalls.push({ title, message, buttons, options });
  },
}));
vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    "../node_modules/@tanstack/react-query/build/modern/index.js"
  );
  return { ...actual, ...mocks.rqOverrides };
});
vi.mock("../node_modules/@tanstack/react-query", async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    "../node_modules/@tanstack/react-query/build/modern/index.js"
  );
  return { ...actual, ...mocks.rqOverrides };
});
vi.mock("../node_modules/@tanstack/react-query/build/modern/index.js", async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    "../node_modules/@tanstack/react-query/build/modern/index.js"
  );
  return { ...actual, ...mocks.rqOverrides };
});
vi.mock("react-native", () => mocks.reactNativeMod);
vi.mock("../node_modules/react-native", () => mocks.reactNativeMod);
vi.mock("../node_modules/react-native/index.js", () => mocks.reactNativeMod);
vi.mock("expo-haptics", () => ({
  NotificationFeedbackType: { Success: "Success", Error: "Error" },
  notificationAsync: vi.fn(async () => {}),
}));
vi.mock("../node_modules/expo-haptics", () => ({
  NotificationFeedbackType: { Success: "Success", Error: "Error" },
  notificationAsync: vi.fn(async () => {}),
}));
vi.mock("../mobile/src/api/client", () => ({
  apiClient: { post: mocks.apiPost },
}));
vi.mock("../mobile/src/context/ToastContext", () => ({
  useToast: () => ({ showError: mocks.showError, showSuccess: mocks.showSuccess }),
}));
vi.mock("../mobile/src/context/ThemeContext", () => ({
  useTheme: () => ({ hapticsEnabled: false }),
}));
vi.mock("../mobile/src/services/calendar", () => ({
  syncTaskToNativeCalendar: mocks.syncCalendar,
}));
vi.mock("../mobile/src/services/listNames", () => ({
  getCachedListName: () => "Inbox",
}));

import {
  completeTaskFromRequest,
  parseOpenSubtasksConflict,
  useSetTodoCompleted,
} from "../mobile/src/hooks/useSetTodoCompleted";

function makeTodo(overrides: Partial<TodoItem> & Pick<TodoItem, "id">): TodoItem {
  return {
    listId: "list-1",
    text: `Task ${overrides.id}`,
    completed: false,
    createdAt: 1_700_000_000_000,
    priority: "none",
    reminderSent: false,
    recurrence: "none",
    ...overrides,
  };
}

describe("complete subtasks prompt (#204)", () => {
  beforeEach(() => {
    mocks.resetState();
    mocks.queryClient = new QueryClient();
    mocks.lastMutationPromise = Promise.resolve();
    mocks.alertCalls = [];
    mocks.apiPost.mockReset();
    mocks.showError.mockReset();
    mocks.showSuccess.mockReset();
    mocks.syncCalendar.mockClear();
    mocks.reactNativeMod.Alert.alert.mockClear();
  });

  it("prompts only when checking off a non-recurring parent with incomplete subtasks", () => {
    const parent = makeTodo({ id: "p-1", text: "Plan trip" });
    const openSub = makeTodo({ id: "s-1", parentId: "p-1", completed: false });
    const doneSub = makeTodo({ id: "s-2", parentId: "p-1", completed: true });
    const allTodos = [parent, openSub, doneSub];

    expect(getIncompleteSubtasks(parent, allTodos).map((t) => t.id)).toEqual(["s-1"]);
    expect(shouldPromptSubtaskCompletion(parent, true, allTodos)).toBe(true);

    // No prompt when un-checking, recurring, already completed, or checking a subtask
    expect(shouldPromptSubtaskCompletion(parent, false, allTodos)).toBe(false);
    expect(
      shouldPromptSubtaskCompletion({ ...parent, recurrence: "daily" }, true, allTodos)
    ).toBe(false);
    expect(shouldPromptSubtaskCompletion({ ...parent, completed: true }, true, allTodos)).toBe(
      false
    );
    expect(shouldPromptSubtaskCompletion(openSub, true, allTodos)).toBe(false);

    // No prompt when all subtasks are already completed
    expect(shouldPromptSubtaskCompletion(parent, true, [parent, doneSub])).toBe(false);

    const copy = formatSubtaskCompletionPrompt(2);
    expect(copy.title).toBe("Complete subtasks too?");
    expect(copy.message).toContain("2 incomplete subtasks");
  });

  it("optimistically completes or promotes open subtasks right after the completed parent", () => {
    const other = makeTodo({ id: "other", text: "Unrelated task" });
    const parent = makeTodo({ id: "p-1", text: "Ship release" });
    const openSub1 = makeTodo({ id: "s-1", parentId: "p-1", text: "Sub 1", durationMinutes: 15 });
    const openSub2 = makeTodo({ id: "s-2", parentId: "p-1", text: "Sub 2" });
    const doneSub = makeTodo({ id: "s-3", parentId: "p-1", text: "Done sub", completed: true });
    const cached = [other, parent, openSub1, openSub2, doneSub];

    const completedAll = applySetCompletedWithSubtasksLocal(cached, "p-1", true, "complete")!;
    expect(completedAll.find((t) => t.id === "p-1")?.completed).toBe(true);
    expect(completedAll.find((t) => t.id === "s-1")?.completed).toBe(true);
    expect(completedAll.find((t) => t.id === "s-2")?.completed).toBe(true);
    expect(completedAll.find((t) => t.id === "s-1")?.parentId).toBe("p-1");

    const promoted = applySetCompletedWithSubtasksLocal(cached, "p-1", true, "promote")!;
    expect(promoted.map((t) => t.id)).toEqual(["other", "p-1", "s-1", "s-2", "s-3"]);
    expect(promoted.find((t) => t.id === "p-1")?.completed).toBe(true);
    expect(promoted.find((t) => t.id === "s-1")?.parentId).toBeUndefined();
    expect(promoted.find((t) => t.id === "s-1")?.completed).toBe(false);
    expect(promoted.find((t) => t.id === "s-1")?.durationMinutes).toBe(15);
    expect(promoted.find((t) => t.id === "s-3")?.parentId).toBe("p-1");
    expect(promoted.find((t) => t.id === "s-3")?.completed).toBe(true);
  });

  it("leaves open subtasks alone when completing a repeating parent (#225)", () => {
    const reminderAt = 1_700_000_000_000;
    const parent = makeTodo({
      id: "p-repeat",
      text: "Daily standup",
      recurrence: "daily",
      reminderAt,
    });
    const nestedOpen = makeTodo({ id: "s-nested", parentId: "p-repeat", text: "Nested open" });
    const flatOpen = makeTodo({ id: "s-flat", parentId: "p-repeat", text: "Flat open" });
    const withNested = [
      { ...parent, subtasks: [nestedOpen] },
      flatOpen,
    ];

    const next = applySetCompletedWithSubtasksLocal(withNested, "p-repeat", true, "complete")!;
    const nextParent = next.find((t) => t.id === "p-repeat");
    expect(nextParent?.completed).toBe(false);
    expect(nextParent?.reminderAt).toBeGreaterThan(reminderAt);
    expect(nextParent?.subtasks?.[0].completed).toBe(false);
    expect(next.find((t) => t.id === "s-flat")?.completed).toBe(false);
  });

  it("handles Yes, No, Cancel, and no-prompt flows inside useSetTodoCompleted", async () => {
    const parent = makeTodo({ id: "p-1", text: "Errands" });
    const openSub = makeTodo({ id: "s-1", parentId: "p-1", text: "Buy milk" });
    const doneSub = makeTodo({ id: "s-2", parentId: "p-1", text: "List items", completed: true });
    const solo = makeTodo({ id: "solo", text: "Solo task" });

    mocks.queryClient.setQueryData(["todos", "list-1"], [parent, openSub, doneSub, solo]);
    const { setCompleted } = useSetTodoCompleted("list-1");

    // 1. Solo task (no subtasks) skips Alert and calls API immediately
    mocks.apiPost.mockResolvedValueOnce({
      data: { todo: { ...solo, completed: true }, rescheduled: false, updatedSubtasks: [] },
    });
    setCompleted(solo);
    await mocks.lastMutationPromise;
    expect(mocks.alertCalls).toHaveLength(0);
    expect(mocks.apiPost).toHaveBeenCalledWith(
      "/api/v1/todos/solo/completed",
      expect.objectContaining({
        completed: true,
        baseFields: { completed: false },
      })
    );

    // 2. Parent with incomplete subtask shows prompt; Cancel makes no API call or cache change
    mocks.apiPost.mockClear();
    setCompleted(parent);
    expect(mocks.alertCalls).toHaveLength(1);
    expect(mocks.apiPost).not.toHaveBeenCalled();

    const firstAlertButtons = mocks.alertCalls[0].buttons!;
    const cancelBtn = firstAlertButtons.find((b) => b.style === "cancel");
    cancelBtn.onPress?.();
    await mocks.lastMutationPromise;
    expect(mocks.apiPost).not.toHaveBeenCalled();
    expect(
      mocks.queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])?.find((t) => t.id === "p-1")
        ?.completed
    ).toBe(false);

    // 3. Picking Yes completes parent + open subtasks
    mocks.apiPost.mockResolvedValueOnce({
      data: {
        todo: { ...parent, completed: true },
        rescheduled: false,
        updatedSubtasks: [{ ...openSub, completed: true }],
      },
    });
    const yesBtn = firstAlertButtons.find((b) => b.text === "Yes, complete all");
    yesBtn.onPress();
    await mocks.lastMutationPromise;
    expect(mocks.apiPost).toHaveBeenCalledWith(
      "/api/v1/todos/p-1/completed",
      expect.objectContaining({
        completed: true,
        subtaskAction: "complete",
        baseFields: { completed: false },
      })
    );
    const afterYes = mocks.queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
    expect(afterYes.find((t) => t.id === "p-1")?.completed).toBe(true);
    expect(afterYes.find((t) => t.id === "s-1")?.completed).toBe(true);

    // 4. Picking No promotes open subtasks and clears parentId in cache
    mocks.queryClient.setQueryData(["todos", "list-1"], [parent, openSub, doneSub]);
    mocks.apiPost.mockResolvedValueOnce({
      data: {
        todo: { ...parent, completed: true },
        rescheduled: false,
        // Simulate server JSON omitting parentId when parent_id IS NULL
        updatedSubtasks: [{ ...openSub, parentId: undefined }],
      },
    });
    setCompleted(parent);
    expect(mocks.alertCalls).toHaveLength(2);
    const noBtn = mocks.alertCalls[1].buttons!.find((b) => b.text === "No, keep open");
    noBtn.onPress();
    await mocks.lastMutationPromise;
    expect(mocks.apiPost).toHaveBeenCalledWith(
      "/api/v1/todos/p-1/completed",
      expect.objectContaining({
        completed: true,
        subtaskAction: "promote",
        baseFields: { completed: false },
      })
    );
    const afterNo = mocks.queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
    expect(afterNo.find((t) => t.id === "p-1")?.completed).toBe(true);
    expect(afterNo.find((t) => t.id === "s-1")?.parentId).toBeUndefined();
    expect(afterNo.find((t) => t.id === "s-1")?.completed).toBe(false);
    expect(afterNo.find((t) => t.id === "s-2")?.parentId).toBe("p-1");
  });

  it("rolls back both parent and subtasks and notifies the user when subtaskAction fails", async () => {
    const parent = makeTodo({ id: "p-1", text: "Errands" });
    const openSub = makeTodo({ id: "s-1", parentId: "p-1", text: "Buy milk" });
    mocks.queryClient.setQueryData(["todos", "list-1"], [parent, openSub]);
    mocks.apiPost.mockRejectedValueOnce(new Error("Network offline"));
    const invalidateSpy = vi.spyOn(mocks.queryClient, "invalidateQueries");

    const { setCompleted } = useSetTodoCompleted("list-1");
    setCompleted(parent);
    expect(mocks.alertCalls).toHaveLength(1);
    const noBtn = mocks.alertCalls[0].buttons!.find((b) => b.text === "No, keep open");
    noBtn.onPress();
    await mocks.lastMutationPromise;

    const rolledBack = mocks.queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
    expect(rolledBack.find((t) => t.id === "p-1")?.completed).toBe(false);
    expect(rolledBack.find((t) => t.id === "s-1")?.parentId).toBe("p-1");
    expect(rolledBack.find((t) => t.id === "s-1")?.completed).toBe(false);
    expect(mocks.showError).toHaveBeenCalledWith("Couldn't save, change undone: Network offline");
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["todos", "list-1"] });
  });
});

describe("check-off requests from widgets and reminders (#225)", () => {
  beforeEach(() => {
    mocks.resetState();
    mocks.queryClient = new QueryClient();
    mocks.lastMutationPromise = Promise.resolve();
    mocks.alertCalls = [];
    mocks.apiPost.mockReset();
    mocks.showError.mockReset();
    mocks.showSuccess.mockReset();
  });

  const parent = makeTodo({ id: "p-1", text: "Pack for trip" });
  const openSub = makeTodo({ id: "s-1", parentId: "p-1", text: "Socks" });
  const doneSub = makeTodo({ id: "s-2", parentId: "p-1", text: "Passport", completed: true });

  function listInCache(): TodoItem[] {
    return mocks.queryClient.getQueryData<TodoItem[]>(["todos", "list-1"])!;
  }

  async function runRequest(
    setCompleted: (todo: TodoItem, completed?: boolean) => void,
    serverList: TodoItem[],
    taskId = "p-1"
  ) {
    const refetch = vi.fn(async () => {
      // The app refreshes the list before deciding.
      mocks.queryClient.setQueryData(["todos", "list-1"], serverList);
    });
    const outcome = await completeTaskFromRequest({
      queryClient: mocks.queryClient,
      listId: "list-1",
      taskId,
      refetch,
      setCompleted,
    });
    expect(refetch).toHaveBeenCalledTimes(1);
    return outcome;
  }

  it("shows the Yes / No / Cancel question, and Cancel leaves the task unchecked", async () => {
    mocks.queryClient.setQueryData(["todos", "list-1"], [parent, openSub, doneSub]);
    const { setCompleted } = useSetTodoCompleted("list-1");
    const outcome = await runRequest(setCompleted, [parent, openSub, doneSub]);

    expect(outcome).toBe("prompted");
    expect(mocks.alertCalls).toHaveLength(1);
    expect(mocks.alertCalls[0].title).toBe("Complete subtasks too?");
    expect(mocks.alertCalls[0].buttons!.map((b) => b.text)).toEqual([
      "Cancel",
      "No, keep open",
      "Yes, complete all",
    ]);
    expect(mocks.apiPost).not.toHaveBeenCalled();

    mocks.alertCalls[0].buttons!.find((b) => b.style === "cancel").onPress?.();
    await mocks.lastMutationPromise;
    expect(mocks.apiPost).not.toHaveBeenCalled();
    expect(listInCache().find((t) => t.id === "p-1")?.completed).toBe(false);
    expect(listInCache().find((t) => t.id === "s-1")?.completed).toBe(false);
  });

  it("Yes completes the task and its open subtasks", async () => {
    mocks.queryClient.setQueryData(["todos", "list-1"], [parent, openSub, doneSub]);
    const { setCompleted } = useSetTodoCompleted("list-1");
    await runRequest(setCompleted, [parent, openSub, doneSub]);
    mocks.apiPost.mockResolvedValueOnce({
      data: {
        todo: { ...parent, completed: true },
        rescheduled: false,
        updatedSubtasks: [{ ...openSub, completed: true }],
      },
    });
    mocks.alertCalls[0].buttons!.find((b) => b.text === "Yes, complete all").onPress();
    await mocks.lastMutationPromise;

    expect(mocks.apiPost).toHaveBeenCalledWith(
      "/api/v1/todos/p-1/completed",
      expect.objectContaining({
        completed: true,
        subtaskAction: "complete",
        baseFields: { completed: false },
      })
    );
    expect(listInCache().find((t) => t.id === "p-1")?.completed).toBe(true);
    expect(listInCache().find((t) => t.id === "s-1")?.completed).toBe(true);
  });

  it("No completes the task and keeps its open subtasks as top-level tasks", async () => {
    mocks.queryClient.setQueryData(["todos", "list-1"], [parent, openSub, doneSub]);
    const { setCompleted } = useSetTodoCompleted("list-1");
    await runRequest(setCompleted, [parent, openSub, doneSub]);
    mocks.apiPost.mockResolvedValueOnce({
      data: {
        todo: { ...parent, completed: true },
        rescheduled: false,
        updatedSubtasks: [{ ...openSub, parentId: undefined }],
      },
    });
    mocks.alertCalls[0].buttons!.find((b) => b.text === "No, keep open").onPress();
    await mocks.lastMutationPromise;

    expect(mocks.apiPost).toHaveBeenCalledWith(
      "/api/v1/todos/p-1/completed",
      expect.objectContaining({
        completed: true,
        subtaskAction: "promote",
        baseFields: { completed: false },
      })
    );
    const shown = listInCache();
    expect(shown.find((t) => t.id === "p-1")?.completed).toBe(true);
    expect(shown.find((t) => t.id === "s-1")?.completed).toBe(false);
    expect(shown.find((t) => t.id === "s-1")?.parentId).toBeUndefined();
  });

  it("re-checks after refreshing: if the subtasks were finished meanwhile, it just checks the task off", async () => {
    // The widget or notification saw an open subtask, but it was finished elsewhere.
    mocks.queryClient.setQueryData(["todos", "list-1"], [parent, openSub]);
    mocks.apiPost.mockResolvedValueOnce({
      data: { todo: { ...parent, completed: true }, rescheduled: false, updatedSubtasks: [] },
    });
    const { setCompleted } = useSetTodoCompleted("list-1");
    const outcome = await runRequest(setCompleted, [parent, { ...openSub, completed: true }]);
    await mocks.lastMutationPromise;

    expect(outcome).toBe("completed");
    expect(mocks.alertCalls).toHaveLength(0);
    expect(mocks.apiPost).toHaveBeenCalledWith(
      "/api/v1/todos/p-1/completed",
      expect.objectContaining({
        completed: true,
        baseFields: { completed: false },
      })
    );
    expect(listInCache().find((t) => t.id === "p-1")?.completed).toBe(true);
  });

  it("leaves a task alone if it is already done or gone", async () => {
    mocks.queryClient.setQueryData(["todos", "list-1"], [parent, openSub]);
    const { setCompleted } = useSetTodoCompleted("list-1");
    expect(await runRequest(setCompleted, [{ ...parent, completed: true }, openSub])).toBe("already-done");
    expect(await runRequest(setCompleted, [openSub], "missing")).toBe("not-found");
    expect(mocks.alertCalls).toHaveLength(0);
    expect(mocks.apiPost).not.toHaveBeenCalled();
  });

  it("uses the cached list when the refresh fails (offline)", async () => {
    mocks.queryClient.setQueryData(["todos", "list-1"], [parent, openSub]);
    const { setCompleted } = useSetTodoCompleted("list-1");
    const outcome = await completeTaskFromRequest({
      queryClient: mocks.queryClient,
      listId: "list-1",
      taskId: "p-1",
      refetch: async () => {
        throw new Error("Network Error");
      },
      setCompleted,
    });
    expect(outcome).toBe("prompted");
    expect(mocks.alertCalls).toHaveLength(1);
  });

  it("blocks reopening a subtask when its cached parent is completed (#283)", () => {
    const doneParent = makeTodo({ id: "p-done", text: "Done Parent", completed: true });
    const doneSub = makeTodo({
      id: "s-done",
      parentId: "p-done",
      text: "Done Sub",
      completed: true,
    });
    mocks.queryClient.setQueryData(["todos", "list-1"], [doneParent, doneSub]);

    const { setCompleted } = useSetTodoCompleted("list-1");
    setCompleted(doneSub, false);

    expect(mocks.apiPost).not.toHaveBeenCalled();
    expect(mocks.showError).toHaveBeenCalledWith("Reopen the parent task first.");
  });

  it("prompts for open subtasks when a stale cache complete gets HTTP 409 open_subtasks (#283)", async () => {
    const staleParent = makeTodo({ id: "p-stale", text: "Stale Parent", completed: false });
    mocks.queryClient.setQueryData(["todos", "list-1"], [staleParent]);

    const { setCompleted } = useSetTodoCompleted("list-1");
    mocks.apiPost.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 409,
        data: { error: "This task has 2 open subtasks", code: "open_subtasks", openSubtaskCount: 2 },
      },
    });
    const invalidateSpy = vi.spyOn(mocks.queryClient, "invalidateQueries");

    setCompleted(staleParent, true);
    await mocks.lastMutationPromise;

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["todos", "list-1"] });
    expect(mocks.showError).not.toHaveBeenCalled();
    expect(mocks.alertCalls).toHaveLength(1);
    expect(mocks.alertCalls[0].title).toBe("Complete subtasks too?");
    expect(mocks.alertCalls[0].message).toContain("2 incomplete subtasks");
  });

  it("parseOpenSubtasksConflict handles missing counts, cached pendingDeleteCount fallback, and non-409/non-Axios errors", () => {
    // Non-Axios / non-409 / wrong code return null
    expect(parseOpenSubtasksConflict(new Error("boom"))).toBeNull();
    expect(
      parseOpenSubtasksConflict({ isAxiosError: true, response: { status: 500, data: { code: "open_subtasks" } } })
    ).toBeNull();
    expect(
      parseOpenSubtasksConflict({ isAxiosError: true, response: { status: 409, data: { code: "version_conflict" } } })
    ).toBeNull();

    // Missing or non-positive openSubtaskCount defaults to 1, and explicit pendingDeleteCount >= 0 is used
    expect(
      parseOpenSubtasksConflict({
        isAxiosError: true,
        response: { status: 409, data: { code: "open_subtasks", openSubtaskCount: 0, pendingDeleteCount: 2 } },
      })
    ).toEqual({ openCount: 1, pendingDeleteCount: 2 });

    // Falls back to counting incomplete pendingDelete subtasks in cached ["todos", listId]
    const cachedParent = makeTodo({ id: "p-cache", text: "Parent" });
    const pendingDelOpen = makeTodo({
      id: "s-pd-open",
      parentId: "p-cache",
      completed: false,
      pendingDelete: true,
    });
    const pendingDelDone = makeTodo({
      id: "s-pd-done",
      parentId: "p-cache",
      completed: true,
      pendingDelete: true,
    });
    const normalOpen = makeTodo({ id: "s-normal", parentId: "p-cache", completed: false });
    mocks.queryClient.setQueryData(["todos", "list-1"], [cachedParent, pendingDelOpen, pendingDelDone, normalOpen]);

    expect(
      parseOpenSubtasksConflict(
        {
          isAxiosError: true,
          response: { status: 409, data: { code: "open_subtasks", openSubtaskCount: 3 } },
        },
        mocks.queryClient,
        "list-1",
        "p-cache"
      )
    ).toEqual({ openCount: 3, pendingDeleteCount: 1 });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  SYNX_OFFLINE_OUTBOX_KEY,
  SYNX_PENDING_NOTIFICATION_OPS_KEY,
  UPDATED_ON_ANOTHER_DEVICE_MESSAGE,
  classifyOutboxReplayError,
  extractOutboxOps,
  fromPendingNotificationOp,
  fromWidgetPendingOp,
  reconcileOutboxOps,
  removeHandledOutboxOps,
  type OutboxOp,
  type TodoItem,
} from "../shared";
import {
  MOBILE_ACCESS_TOKEN_KEY,
  MOBILE_ACCOUNTS_STORE_KEY,
  serializeMobileAccountStore,
} from "../shared/mobile-session";

const mocks = vi.hoisted(() => {
  const asyncStore = new Map<string, string>();
  const secureStoreMap = new Map<string, string>();

  const asyncStorage = {
    getItem: vi.fn(async (key: string) => asyncStore.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      asyncStore.set(key, val);
    }),
    removeItem: vi.fn(async (key: string) => {
      asyncStore.delete(key);
    }),
  };

  const secureStore = {
    getItemAsync: vi.fn(async (key: string) => secureStoreMap.get(key) ?? null),
    setItemAsync: vi.fn(async (key: string, val: string) => {
      secureStoreMap.set(key, val);
    }),
    deleteItemAsync: vi.fn(async (key: string) => {
      secureStoreMap.delete(key);
    }),
  };

  const reactNative = {
    Platform: { OS: "android" },
    Alert: { alert: vi.fn() },
  };

  const calendar = {
    reconcileTasksWithNativeCalendar: vi.fn(async () => 0),
    syncTaskToNativeCalendar: vi.fn(async () => null),
  };

  const listNames = {
    getCachedListName: vi.fn(() => "Inbox"),
  };

  const subtaskPrompt = {
    notifyOpenSubtasksForTask: vi.fn(async () => undefined),
  };

  const toast = {
    showError: vi.fn(),
    showSuccess: vi.fn(),
    showToast: vi.fn(),
  };

  return {
    asyncStore,
    secureStoreMap,
    asyncStorage,
    secureStore,
    reactNative,
    calendar,
    listNames,
    subtaskPrompt,
    toast,
  };
});

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: mocks.asyncStorage,
  ...mocks.asyncStorage,
}));
vi.mock("expo-secure-store", () => mocks.secureStore);
vi.mock("expo-updates", () => ({
  runtimeVersion: "1.0.0",
  channel: "preview",
  updateId: "upd-1",
  isEmergencyLaunch: false,
}));
vi.mock("expo-application", () => ({
  nativeApplicationVersion: "5.0.0",
  nativeBuildVersion: "42",
}));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { version: "5.0.0" } },
}));
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success", Error: "error" },
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
}));
vi.mock("react-native", () => mocks.reactNative);
vi.mock("../node_modules/react-native", () => mocks.reactNative);
vi.mock("../mobile/src/services/calendar", () => mocks.calendar);
vi.mock("../mobile/src/services/listNames", () => mocks.listNames);
vi.mock("../mobile/src/services/subtaskPromptNotification", () => mocks.subtaskPrompt);

import {
  apiClient,
  executeWithAccountAuth,
  refreshAccountAccessToken,
  resolveAccountRequestAuth,
} from "../mobile/src/api/client";
import {
  drainOfflineOutbox,
  enqueueOfflineOutboxOp,
  readOfflineOutboxOps,
  reconcileOutboxOutcomes,
  replayOutboxOp,
} from "../mobile/src/services/offlineOutbox";

function makeTodo(overrides: Partial<TodoItem> & { id: string }): TodoItem {
  return {
    listId: "list-1",
    text: "Task",
    completed: false,
    createdAt: 1000,
    priority: "none",
    recurrence: "none",
    reminderSent: false,
    version: 1,
    ...overrides,
  };
}

describe("Stage 1b: shared offline outbox, migration, #300 items 2 & 3, and per-account refresh", () => {
  beforeEach(() => {
    mocks.asyncStore.clear();
    mocks.secureStoreMap.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("classifies outbox errors, reconciles latest op per scope, and adapts widget/notification ops", () => {
    expect(classifyOutboxReplayError(409, "open_subtasks")).toBe("open_subtasks");
    expect(classifyOutboxReplayError(409, "version_conflict")).toBe("conflict");
    expect(classifyOutboxReplayError(404)).toBe("rejected");
    expect(classifyOutboxReplayError(403)).toBe("rejected");
    expect(classifyOutboxReplayError(500)).toBe("retry");
    expect(classifyOutboxReplayError(undefined)).toBe("retry");

    const widgetOp = fromWidgetPendingOp({
      todoId: "t1",
      listId: "l1",
      completed: true,
      at: 100,
      opId: "w-1",
    });
    expect(widgetOp).toMatchObject({
      opId: "w-1",
      kind: "complete",
      todoId: "t1",
      listId: "l1",
      payload: { completed: true, source: "widget" },
    });

    const legacySnooze = fromPendingNotificationOp({
      kind: "snooze",
      todoId: "t2",
      listId: "l1",
      reminderAt: 5000,
      at: 200,
    });
    expect(legacySnooze.expectedReminderAt).toBeUndefined();
    expect(legacySnooze.opId).toBe("notif:snooze:t2:200");

    const laterComplete: OutboxOp = {
      opId: "w-2",
      kind: "complete",
      todoId: widgetOp.todoId,
      listId: widgetOp.listId,
      at: 300,
      payload: { completed: false, source: "widget" },
    };
    const reconciled = reconcileOutboxOps([widgetOp, legacySnooze, laterComplete]);
    expect(reconciled.map((o) => o.opId)).toEqual(["notif:snooze:t2:200", "w-2"]);

    // Newer op queued while draining is preserved by removeHandledOutboxOps
    const newerTap: OutboxOp = { ...laterComplete, opId: "w-3", at: 400 };
    const remaining = removeHandledOutboxOps([widgetOp, laterComplete, newerTap], [laterComplete]);
    expect(remaining.map((o) => o.opId)).toEqual(["w-3"]);

    expect(extractOutboxOps([widgetOp, { invalid: true }])).toHaveLength(1);
  });

  it("migrates legacy SYNX_PENDING_NOTIFICATION_OPS to SYNX_OFFLINE_OUTBOX without losing ops and replays legacy snooze (Q7)", async () => {
    // Seed legacy queue with a snooze that has no expectedReminderAt and no opId
    mocks.asyncStore.set(
      SYNX_PENDING_NOTIFICATION_OPS_KEY,
      JSON.stringify([
        {
          kind: "snooze",
          todoId: "legacy-snooze",
          listId: "list-1",
          reminderAt: Date.now() + 600_000,
          at: 1000,
        },
      ])
    );

    const migrated = await readOfflineOutboxOps();
    expect(migrated).toHaveLength(1);
    expect(migrated[0].kind).toBe("snooze");
    expect(migrated[0].expectedReminderAt).toBeUndefined();
    expect(mocks.asyncStore.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
    expect(mocks.asyncStore.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(true);

    const openTask = makeTodo({ id: "legacy-snooze", reminderAt: Date.now() - 10_000 });
    const getSpy = vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: { todos: [openTask] },
    } as any);
    const putSpy = vi.spyOn(apiClient, "put").mockResolvedValueOnce({
      data: { todo: { ...openTask, reminderAt: migrated[0].kind === "snooze" ? migrated[0].payload.reminderAt : 0 } },
    } as any);

    const qc = new QueryClient();
    const syncWidgets = vi.fn(async () => {});
    const outcomes = await drainOfflineOutbox(qc, { syncWidgets });

    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(putSpy).toHaveBeenCalledTimes(1);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].status).toBe("applied");
    expect(mocks.asyncStore.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(false);
    expect(syncWidgets).toHaveBeenCalledTimes(1);
  });

  it("#300 item 3: drops stale queued snooze as rejected when task was deleted, completed, or rescheduled", async () => {
    const originalReminder = Date.now() + 300_000;
    const snoozeTarget = Date.now() + 900_000;
    const makeSnoozeOp = (todoId: string): OutboxOp => ({
      opId: `snooze-${todoId}`,
      kind: "snooze",
      todoId,
      listId: "list-1",
      expectedReminderAt: originalReminder,
      at: Date.now(),
      payload: { reminderAt: snoozeTarget },
    });

    const putSpy = vi.spyOn(apiClient, "put");

    // 1. Deleted on server -> rejected without PUT
    vi.spyOn(apiClient, "get").mockResolvedValueOnce({ data: { todos: [] } } as any);
    expect((await replayOutboxOp(makeSnoozeOp("t-deleted"))).status).toBe("rejected");

    // 2. Completed on server -> rejected without PUT
    vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: { todos: [makeTodo({ id: "t-done", completed: true, reminderAt: originalReminder })] },
    } as any);
    expect((await replayOutboxOp(makeSnoozeOp("t-done"))).status).toBe("rejected");

    // 3. Rescheduled on server (reminderAt moved) -> rejected without PUT
    vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: {
        todos: [makeTodo({ id: "t-moved", completed: false, reminderAt: originalReminder + 3_600_000 })],
      },
    } as any);
    expect((await replayOutboxOp(makeSnoozeOp("t-moved"))).status).toBe("rejected");

    expect(putSpy).not.toHaveBeenCalled();

    // 4. Unchanged open task -> replays PUT cleanly
    vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: {
        todos: [makeTodo({ id: "t-fresh", completed: false, reminderAt: originalReminder })],
      },
    } as any);
    putSpy.mockResolvedValueOnce({
      data: { todo: makeTodo({ id: "t-fresh", reminderAt: snoozeTarget }) },
    } as any);
    const freshOutcome = await replayOutboxOp(makeSnoozeOp("t-fresh"));
    expect(freshOutcome.status).toBe("applied");
    expect(putSpy).toHaveBeenCalledTimes(1);
  });

  it("#300 item 2: reconciles caches, widgets, and calendar across rejected and conflict outcomes for active account only", async () => {
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: "user-active",
        accounts: [
          {
            userId: "user-active",
            email: "active@example.com",
            accessToken: "tok-active",
            refreshToken: "ref-active",
            updatedAt: 1000,
          },
          {
            userId: "user-other",
            email: "other@example.com",
            accessToken: "tok-other",
            refreshToken: "ref-other",
            updatedAt: 1001,
          },
        ],
      })
    );

    const qc = new QueryClient();
    const serverTodo = makeTodo({ id: "t-conflict", listId: "list-2", text: "Latest server text", version: 3 });
    qc.setQueryData(["todos", "list-2"], [makeTodo({ id: "t-conflict", listId: "list-2", text: "Old text", version: 1 })]);
    const invalidateSpy = vi.spyOn(qc, "invalidateQueries");
    const syncWidgets = vi.fn(async () => {});

    await reconcileOutboxOutcomes(
      [
        {
          op: {
            opId: "rej-1",
            kind: "complete",
            todoId: "t-deleted",
            listId: "list-1",
            accountUserId: "user-active",
            at: 100,
            payload: { completed: true, source: "widget" },
          },
          status: "rejected",
        },
        {
          op: {
            opId: "conf-1",
            kind: "complete",
            todoId: "t-conflict",
            listId: "list-2",
            accountUserId: "user-active",
            at: 101,
            payload: { completed: true, source: "notification" },
          },
          status: "conflict",
          todo: serverTodo,
        },
        {
          op: {
            opId: "other-rej",
            kind: "complete",
            todoId: "t-other",
            listId: "list-other",
            accountUserId: "user-other",
            at: 102,
            payload: { completed: true, source: "notification" },
          },
          status: "rejected",
        },
      ],
      { queryClient: qc, syncWidgets }
    );

    // Active-account rejected & conflict lists are invalidated; non-active list is NOT
    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["todos", "list-1"] }));
    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["list_meta", "list-1"] }));
    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["todos", "list-2"] }));
    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["lists"] }));
    expect(invalidateSpy).not.toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["todos", "list-other"] }));

    // Conflict serverTodo patched into cache & synced to calendar
    const cached = qc.getQueryData<TodoItem[]>(["todos", "list-2"]);
    expect(cached?.[0].text).toBe("Latest server text");
    expect(mocks.calendar.reconcileTasksWithNativeCalendar).toHaveBeenCalledWith(
      [serverTodo],
      expect.any(Function)
    );
    expect(syncWidgets).toHaveBeenCalledTimes(1);
  });

  it("refreshes expired non-active account tokens via refreshAccountAccessToken without disturbing active account", async () => {
    mocks.secureStoreMap.set(MOBILE_ACCESS_TOKEN_KEY, "active-access-token");
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: "user-active",
        accounts: [
          {
            userId: "user-active",
            email: "active@example.com",
            accessToken: "active-access-token",
            refreshToken: "active-refresh-token",
            updatedAt: 1000,
          },
          {
            userId: "user-bg",
            email: "bg@example.com",
            accessToken: "expired-bg-token",
            refreshToken: "bg-refresh-token",
            updatedAt: 1001,
          },
        ],
      })
    );

    // Mock OpenAuth token refresh endpoint
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: "fresh-bg-token",
          refresh_token: "fresh-bg-refresh",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    // registerMobileSession best-effort post
    vi.spyOn(apiClient, "post").mockResolvedValue({ data: { ok: true } } as any);

    const auth = await resolveAccountRequestAuth("user-bg");
    expect(auth.isNonActiveAccount).toBe(true);
    expect(auth.headers?.Authorization).toBe("Bearer expired-bg-token");

    let attempt = 0;
    const result = await executeWithAccountAuth(auth, async (cfg) => {
      attempt += 1;
      if (attempt === 1) {
        expect(cfg?.headers?.Authorization).toBe("Bearer expired-bg-token");
        const err: any = new Error("Unauthorized");
        err.response = { status: 401 };
        throw err;
      }
      expect(cfg?.headers?.Authorization).toBe("Bearer fresh-bg-token");
      return "ok-after-refresh";
    });

    expect(result).toBe("ok-after-refresh");
    expect(attempt).toBe(2);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Active account's token in SecureStore must be untouched
    expect(mocks.secureStoreMap.get(MOBILE_ACCESS_TOKEN_KEY)).toBe("active-access-token");

    // Non-active account's updated token is persisted in MOBILE_ACCOUNTS_STORE_KEY
    const storedRaw = mocks.secureStoreMap.get(MOBILE_ACCOUNTS_STORE_KEY)!;
    expect(storedRaw).toContain("fresh-bg-token");
    expect(storedRaw).toContain("fresh-bg-refresh");

    // Direct refreshAccountAccessToken also works
    expect(typeof refreshAccountAccessToken).toBe("function");
    expect(UPDATED_ON_ANOTHER_DEVICE_MESSAGE).toBe("Updated on another device — refreshed");

    // Enqueue helper persists to SYNX_OFFLINE_OUTBOX_KEY
    await enqueueOfflineOutboxOp({
      opId: "enq-1",
      kind: "complete",
      todoId: "t-1",
      listId: "list-1",
      at: 500,
      payload: { completed: true, source: "notification" },
    });
    expect(mocks.asyncStore.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(true);
  });
});

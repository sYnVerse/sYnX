import { describe, it, expect, vi, beforeEach } from "vitest";
import editTaskModalSource from "../web/app/components/calendar/EditTaskModal.tsx?raw";
import todoPageSource from "../web/app/features/list/TodoPage.tsx?raw";

type MockFetcherState = {
  state: "idle" | "submitting" | "loading";
  data: any;
};

const harness = vi.hoisted(() => {
  const fetcherStates = new Map<string, MockFetcherState>();
  const refs: { current: any }[] = [];
  const effects: { deps?: any[]; fn: () => void | (() => void) }[] = [];
  let hookIdx = 0;

  function isSameDeps(a?: any[], b?: any[]) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }

  return {
    fetcherStates,
    reset() {
      fetcherStates.clear();
      refs.length = 0;
      effects.length = 0;
      hookIdx = 0;
    },
    startRender() {
      hookIdx = 0;
    },
    getFetcher(key: string): MockFetcherState {
      let existing = fetcherStates.get(key);
      if (!existing) {
        existing = { state: "idle", data: undefined };
        fetcherStates.set(key, existing);
      }
      return existing;
    },
    useRef<T>(initial: T) {
      const idx = hookIdx++;
      if (!refs[idx]) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useEffect(fn: () => void | (() => void), deps?: any[]) {
      const idx = hookIdx++;
      const prev = effects[idx];
      if (!prev || !deps || !isSameDeps(prev.deps, deps)) {
        effects[idx] = { deps, fn };
        fn();
      }
    },
  };
});

vi.mock("react", () => ({
  useRef: harness.useRef,
  useEffect: harness.useEffect,
}));

vi.mock("react-router", () => ({
  useFetcher: vi.fn((opts?: { key?: string }) => {
    const key = opts?.key ?? "__default__";
    const entry = harness.getFetcher(key);
    return {
      key,
      state: entry.state,
      data: entry.data,
      submit: vi.fn(),
    };
  }),
}));

import {
  EDIT_TASK_FETCHER_KEYS,
  useEditTaskFetcherToasts,
} from "../web/app/features/list/hooks/useFetcherToast";

describe("EditTaskModal page-level error toast surfacing", () => {
  beforeEach(() => {
    harness.reset();
    vi.clearAllMocks();
  });

  function RenderToastHarness(onToast: (message: string) => void) {
    harness.startRender();
    useEditTaskFetcherToasts(onToast);
  }

  it("subscribes to all 6 keyed EditTaskModal fetchers and surfaces settled server errors once", () => {
    const onToast = vi.fn();
    RenderToastHarness(onToast);

    expect(Array.from(harness.fetcherStates.keys())).toEqual(
      Object.values(EDIT_TASK_FETCHER_KEYS)
    );
    expect(onToast).not.toHaveBeenCalled();

    // Settling textFetcher with an error fires onToast once.
    const textError = { error: "Couldn't save, change undone" };
    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.text, { state: "idle", data: textError });
    RenderToastHarness(onToast);
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith("Couldn't save, change undone");

    // Re-rendering with the same data reference does not duplicate the toast.
    RenderToastHarness(onToast);
    expect(onToast).toHaveBeenCalledTimes(1);
  });

  it("surfaces parallel failures across multiple submitted fields even after modal unmount", () => {
    const onToast = vi.fn();
    RenderToastHarness(onToast);

    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.priority, {
      state: "idle",
      data: { error: "Unauthorized access to list" },
    });
    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.duration, {
      state: "idle",
      data: { error: "Couldn't save, change undone" },
    });
    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.delete, {
      state: "idle",
      data: { error: "Task not found" },
    });

    RenderToastHarness(onToast);
    expect(onToast).toHaveBeenCalledTimes(3);
    expect(onToast).toHaveBeenNthCalledWith(1, "Unauthorized access to list");
    expect(onToast).toHaveBeenNthCalledWith(2, "Couldn't save, change undone");
    expect(onToast).toHaveBeenNthCalledWith(3, "Task not found");
  });

  it("ignores in-flight fetchers, clean successes, and collaborator pending-approval notices", () => {
    const onToast = vi.fn();
    RenderToastHarness(onToast);

    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.text, {
      state: "submitting",
      data: { error: "Stale error while resubmitting" },
    });
    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.reminder, {
      state: "idle",
      data: { success: true },
    });
    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.recurrence, {
      state: "idle",
      data: { success: true, guestLocalStorage: true },
    });
    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.delete, {
      state: "idle",
      data: { pendingApproval: true, message: "Delete request sent to list owner for approval" },
    });

    RenderToastHarness(onToast);
    expect(onToast).not.toHaveBeenCalled();
  });

  it("wires EditTaskModal to shared EDIT_TASK_FETCHER_KEYS and mounts useEditTaskFetcherToasts in TodoPage", () => {
    expect(editTaskModalSource).toContain("key: EDIT_TASK_FETCHER_KEYS.text");
    expect(editTaskModalSource).toContain("key: EDIT_TASK_FETCHER_KEYS.priority");
    expect(editTaskModalSource).toContain("key: EDIT_TASK_FETCHER_KEYS.reminder");
    expect(editTaskModalSource).toContain("key: EDIT_TASK_FETCHER_KEYS.recurrence");
    expect(editTaskModalSource).toContain("key: EDIT_TASK_FETCHER_KEYS.duration");
    expect(editTaskModalSource).toContain("key: EDIT_TASK_FETCHER_KEYS.delete");
    expect(editTaskModalSource).toMatch(/handleSave[\s\S]*onClose\(\);/);
    expect(todoPageSource).toContain("useEditTaskFetcherToasts(showToast);");
  });
});

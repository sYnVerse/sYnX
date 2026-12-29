import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env } from 'cloudflare:test';
import type { Todo } from '../backend/services/to-do-manager';
import { TodoManager } from '../backend/services/to-do-manager';
import { loader as listLoader } from '../web/app/features/list/loader.server';
import { handleCreateTask } from '../web/app/features/list/actions/tasks.server';
import { buildOptimisticTodoEntry } from '../web/app/features/list/optimistic-creates';
import {
  CREATE_TASK_FALLBACK_ERROR,
  OptimisticCreateRunners,
  computeOptimisticCreateSortOrder,
  isTempTodoId,
  mergeOptimisticCreateTodos,
  mergeOptimisticSmartViewTasks,
  pruneSyncedOptimisticCreateEntries,
  pruneSyncedOptimisticCreateEntriesWithRevision,
  resolveOptimisticCreateSettlement,
  useOptimisticCreates,
  type OptimisticCreateEntry,
  type OptimisticCreateResponse,
  type PendingCreateSubmission,
} from '../web/app/features/list/hooks/useOptimisticCreates';

const reactHarness = vi.hoisted(() => {
  type HookState = {
    hooks: unknown[];
    effects: Array<{ deps?: unknown[]; cleanup?: () => void; fn: () => void | (() => void) }>;
  };
  const instances = new Map<string, HookState>();
  let currentPath = 'root';
  let hookIdx = 0;
  let pendingEffects: Array<{ path: string; idx: number }> = [];
  let rootRenderFn: (() => void) | null = null;
  let renderingDepth = 0;
  let rerenderRequested = false;

  const isSameDeps = (a?: unknown[], b?: unknown[]) => {
    if (!a || !b) return false;
    return a.length === b.length && a.every((val, idx) => Object.is(val, b[idx]));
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
    if (renderingDepth > 0) {
      rerenderRequested = true;
      return;
    }
    rootRenderFn?.();
  }

  function useState(initial: unknown): [unknown, (next: unknown) => void] {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] =
        typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
    }
    const setState = (next: unknown) => {
      const prev = inst.hooks[idx];
      const val = typeof next === 'function' ? Reflect.apply(next, undefined, [prev]) : next;
      if (!Object.is(prev, val)) {
        inst.hooks[idx] = val;
        scheduleRender();
      }
    };
    return [inst.hooks[idx], setState];
  }

  function useRef(initial: unknown): unknown {
    const idx = hookIdx++;
    const inst = getInstance(currentPath);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = { current: initial };
    }
    return inst.hooks[idx];
  }

  function hookUseMemo(factory: () => unknown, deps?: unknown[]): unknown {
    const idx = hookIdx++;
    const inst = getInstance(currentPath);
    const rawPrev = inst.hooks[idx];
    const prev = rawPrev && typeof rawPrev === 'object' && 'value' in rawPrev ? rawPrev : undefined;
    const prevDeps = prev && 'deps' in prev && Array.isArray(prev.deps) ? prev.deps : undefined;
    if (!prev || !isSameDeps(prevDeps, deps)) {
      const value = factory();
      inst.hooks[idx] = { value, deps };
      return value;
    }
    return prev.value;
  }

  function useCallback(fn: unknown, deps: unknown[]): unknown {
    return hookUseMemo(() => fn, deps);
  }

  function useEffect(fn: () => void | (() => void), deps?: unknown[]) {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    const rawPrev = inst.hooks[idx];
    const prev = rawPrev && typeof rawPrev === 'object' && 'deps' in rawPrev ? rawPrev : undefined;
    const prevDeps = prev && Array.isArray(prev.deps) ? prev.deps : undefined;
    const prevCleanup =
      prev && 'cleanup' in prev && typeof prev.cleanup === 'function' ? prev.cleanup : undefined;
    if (!prev || !deps || !isSameDeps(prevDeps, deps)) {
      inst.hooks[idx] = { deps };
      inst.effects[idx] = { deps, cleanup: prevCleanup, fn };
      pendingEffects.push({ path, idx });
    }
  }

  function createElement(
    type: unknown,
    props: Record<string, unknown> | null,
    ...children: unknown[]
  ) {
    return { type, props: { ...(props || {}), children } };
  }

  function flushEffects() {
    while (pendingEffects.length > 0) {
      const batch = pendingEffects.splice(0, pendingEffects.length);
      for (const { path, idx } of batch) {
        const inst = instances.get(path);
        const eff = inst?.effects[idx];
        if (!eff) continue;
        eff.cleanup?.();
        eff.cleanup = undefined;
        const cleanup = eff.fn();
        if (typeof cleanup === 'function') eff.cleanup = cleanup;
      }
    }
  }

  function runRender<T>(path: string, fn: () => T): T {
    let result!: T;
    let passes = 0;
    do {
      rerenderRequested = false;
      currentPath = path;
      hookIdx = 0;
      renderingDepth++;
      try {
        result = fn();
      } finally {
        renderingDepth--;
      }
      passes++;
    } while (rerenderRequested && passes < 10);
    return result;
  }

  function reset() {
    for (const inst of instances.values()) {
      for (const eff of inst.effects) {
        eff?.cleanup?.();
      }
    }
    instances.clear();
    pendingEffects = [];
    rootRenderFn = null;
    renderingDepth = 0;
    rerenderRequested = false;
  }

  return {
    useState,
    useRef,
    useMemo: hookUseMemo,
    useCallback,
    useEffect,
    createElement,
    Fragment: Symbol('Fragment'),
    flushEffects,
    runRender,
    reset,
    setRootRender(fn: () => void) {
      rootRenderFn = fn;
    },
  };
});

type MockFetcherEntry = {
  state: 'idle' | 'submitting' | 'loading';
  data: OptimisticCreateResponse | undefined;
  submitCalls: Array<{ payload: Record<string, string>; action?: string }>;
  resolvePending: Array<(res?: { data?: OptimisticCreateResponse; reject?: Error }) => void>;
};

const fetcherHarness = vi.hoisted(() => {
  const fetchers = new Map<string, MockFetcherEntry>();
  let onChange: (() => void) | null = null;
  let shouldRejectSubmit = false;

  function getOrCreate(key: string): MockFetcherEntry {
    let entry = fetchers.get(key);
    if (!entry) {
      entry = { state: 'idle', data: undefined, submitCalls: [], resolvePending: [] };
      fetchers.set(key, entry);
    }
    return entry;
  }

  function useFetcher(opts?: { key?: string }) {
    const key = opts?.key || 'default';
    const entry = getOrCreate(key);
    return {
      state: entry.state,
      data: entry.data,
      submit: (payload: Record<string, string>, options?: { method?: string; action?: string }) => {
        entry.submitCalls.push({ payload, action: options?.action });
        if (shouldRejectSubmit) {
          return Promise.reject(new Error('network error'));
        }
        entry.state = 'submitting';
        onChange?.();
        return new Promise<void>((resolve) => {
          entry.resolvePending.push((outcome) => {
            entry.state = 'idle';
            entry.data = outcome?.data;
            onChange?.();
            resolve();
          });
        });
      },
    };
  }

  return {
    fetchers,
    useFetcher,
    setOnChange(fn: () => void) {
      onChange = fn;
    },
    setRejectSubmit(val: boolean) {
      shouldRejectSubmit = val;
    },
    getEntry(key: string) {
      return fetchers.get(key);
    },
    settle(key: string, data: OptimisticCreateResponse | undefined) {
      const entry = fetchers.get(key);
      const resolver = entry?.resolvePending.shift();
      resolver?.({ data });
    },
    reset() {
      fetchers.clear();
      onChange = null;
      shouldRejectSubmit = false;
    },
  };
});

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    Fragment: reactHarness.Fragment,
    createElement: reactHarness.createElement,
    useState: reactHarness.useState,
    useRef: reactHarness.useRef,
    useMemo: reactHarness.useMemo,
    useCallback: reactHarness.useCallback,
    useEffect: reactHarness.useEffect,
  };
});

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    useFetcher: fetcherHarness.useFetcher,
  };
});

interface RoundTripCounter {
  batchCalls: number;
  singleCalls: number;
  batchSizes: number[];
  batchSqls: string[][];
  singleSqls: string[];
  reset: () => void;
}

function createCountingD1(
  rawDb: D1Database,
  options?: { failSqlSubstrings?: string[] },
): { db: D1Database; stats: RoundTripCounter } {
  const rawStmtMap = new WeakMap<object, D1PreparedStatement>();
  const sqlMap = new WeakMap<object, string>();
  const failPatterns = options?.failSqlSubstrings ?? [];
  const stats: RoundTripCounter = {
    batchCalls: 0,
    singleCalls: 0,
    batchSizes: [],
    batchSqls: [],
    singleSqls: [],
    reset: () => {
      stats.batchCalls = 0;
      stats.singleCalls = 0;
      stats.batchSizes = [];
      stats.batchSqls = [];
      stats.singleSqls = [];
    },
  };

  const shouldFail = (sql: string) => failPatterns.some((pattern) => sql.includes(pattern));
  const countedMethods = new Set<PropertyKey>(['all', 'first', 'run']);

  function wrapStatement(stmt: D1PreparedStatement, sql: string): D1PreparedStatement {
    const proxy = new Proxy(stmt, {
      get(target, prop) {
        if (prop === 'bind') {
          return (...values: unknown[]) => wrapStatement(target.bind(...values), sql);
        }
        if (countedMethods.has(prop)) {
          return async (...args: unknown[]) => {
            stats.singleCalls++;
            stats.singleSqls.push(sql);
            if (shouldFail(sql)) {
              throw new Error(`Injected D1 failure for: ${sql}`);
            }
            const methodFn = Reflect.get(target, prop, target);
            if (typeof methodFn !== 'function') {
              throw new Error(`Expected D1 method ${String(prop)}`);
            }
            return Reflect.apply(methodFn, target, args);
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    rawStmtMap.set(proxy, stmt);
    sqlMap.set(proxy, sql);
    return proxy;
  }

  const db = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === 'prepare') {
        return (query: string) => wrapStatement(target.prepare(query), query);
      }
      if (prop === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          stats.batchCalls++;
          stats.batchSizes.push(statements.length);
          const sqls = statements.map((s) => sqlMap.get(s) ?? '');
          stats.batchSqls.push(sqls);
          for (const sql of sqls) {
            if (shouldFail(sql)) {
              throw new Error(`Injected D1 batch failure for: ${sql}`);
            }
          }
          const unwrapped = statements.map((s) => rawStmtMap.get(s) ?? s);
          return target.batch(unwrapped);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  return { db, stats };
}

function makeTodo(overrides: Partial<Todo> = {}): Todo {
  return {
    id: overrides.id ?? 'todo-1',
    listId: overrides.listId ?? 'list-1',
    text: overrides.text ?? 'Existing task',
    completed: overrides.completed ?? false,
    createdAt: overrides.createdAt ?? 1_000,
    priority: overrides.priority ?? 'none',
    recurrence: overrides.recurrence ?? 'none',
    version: overrides.version ?? 1,
    canDeleteDirectly: overrides.canDeleteDirectly ?? true,
    ...overrides,
  };
}

describe('issue #575: handleCreateTask returns created todo', () => {
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM task_completions'),
      env.DB.prepare('DELETE FROM list_activity'),
      env.DB.prepare('DELETE FROM list_archives'),
      env.DB.prepare('DELETE FROM pending_delete_requests'),
      env.DB.prepare('DELETE FROM shared_list_access'),
      env.DB.prepare('DELETE FROM todos'),
      env.DB.prepare('DELETE FROM lists'),
      env.DB.prepare('DELETE FROM user_settings'),
    ]);
  });

  it('returns { success: true, todo, unarchivedList } with task metadata for top-level and subtask creates', async () => {
    const listId = 'list-create-ret-1';
    const userId = 'user-create-ret-1';
    await env.DB.prepare(
      'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(listId, 'Work', userId, Date.now(), 'private')
      .run();

    const makeCtx = (fields: Record<string, string>) => {
      const formData = new FormData();
      for (const [k, v] of Object.entries(fields)) formData.set(k, v);
      return {
        request: new Request(`http://localhost/${listId}`, { method: 'POST' }),
        formData,
        isLoggedIn: true,
        db: env.DB,
        activeListId: listId,
        todoManager: new TodoManager(env.DB, listId),
        userId,
        email: 'owner@example.com',
        hasOwnership: true,
        isCollaborative: false,
        activeShareMode: 'private' as const,
        scheduleActivityLog: () => {},
        waitUntil: () => {},
        env: { DB: env.DB },
        listOwnerId: userId,
        actorClientId: 'client-1',
        actorDeviceId: 'device-1',
      };
    };

    const parentRes = await handleCreateTask(
      makeCtx({
        intent: 'create',
        text: 'Prepare release notes',
        priority: 'high',
        durationMinutes: '30',
        recurrence: 'none',
      }),
    );

    if (parentRes instanceof Response || !parentRes || typeof parentRes !== 'object') {
      throw new Error('Expected create task object');
    }
    const parentObj: Record<string, any> = Object.assign({}, parentRes);
    expect(parentObj.success).toBe(true);
    expect(parentObj.unarchivedList).toBe(false);
    expect(parentObj.todo.id).toBeTruthy();
    expect(parentObj.todo.listId).toBe(listId);
    expect(parentObj.todo.text).toBe('Prepare release notes');
    expect(parentObj.todo.priority).toBe('high');
    expect(parentObj.todo.durationMinutes).toBe(30);
    expect(parentObj.todo.completed).toBe(false);
    expect(parentObj.todo.version).toBe(1);
    expect(parentObj.todo.createdBy).toBe(userId);
    expect(parentObj.todo.canDeleteDirectly).toBe(true);

    const clientTodoId = crypto.randomUUID();
    const subRes = await handleCreateTask(
      makeCtx({
        intent: 'create',
        text: 'Verify changelog order',
        parentId: parentObj.todo.id,
        priority: 'none',
        clientTodoId,
      }),
    );

    if (subRes instanceof Response || !subRes || typeof subRes !== 'object') {
      throw new Error('Expected subtask create object');
    }
    const subObj: Record<string, any> = Object.assign({}, subRes);
    expect(subObj.success).toBe(true);
    expect(subObj.todo.id).toBe(clientTodoId);
    expect(subObj.listRevision).toBeGreaterThanOrEqual(1);
    expect(subObj.todo.parentId).toBe(parentObj.todo.id);
    expect(subObj.todo.text).toBe('Verify changelog order');
    expect(subObj.todo.canDeleteDirectly).toBe(true);

    // Non-owner read-only user gets canDeleteDirectly: false (not hasOwnership || isLoggedIn)
    const readOnlyRaw = await handleCreateTask({
      ...makeCtx({
        intent: 'create',
        text: 'Viewer task',
        priority: 'none',
      }),
      userId: 'viewer-user-1',
      hasOwnership: false,
      activeShareMode: 'public_read',
    });
    if (readOnlyRaw instanceof Response || !readOnlyRaw || typeof readOnlyRaw !== 'object') {
      throw new Error('Expected read-only create object');
    }
    const readOnlyRes: Record<string, any> = Object.assign({}, readOnlyRaw);
    expect(readOnlyRes.todo.canDeleteDirectly).toBe(false);
  });
});

describe('issue #575: optimistic create helpers and lifecycle', () => {
  beforeEach(() => {
    reactHarness.reset();
    fetcherHarness.reset();
  });

  afterEach(() => {
    reactHarness.reset();
    fetcherHarness.reset();
  });

  it('merges pending and unsynced saved entries and prunes once loader includes saved id', () => {
    const server = [makeTodo({ id: 'srv-1', text: 'Existing' })];
    const pendingEntry: OptimisticCreateEntry = {
      tempId: 'temp_1',
      listId: 'list-1',
      status: 'pending',
      tempTodo: makeTodo({ id: 'temp_1', text: 'New pending' }),
    };
    const savedEntry: OptimisticCreateEntry = {
      tempId: 'temp_2',
      listId: 'list-1',
      status: 'saved',
      tempTodo: makeTodo({ id: 'temp_2', text: 'New saved' }),
      savedTodo: makeTodo({ id: 'srv-2', text: 'New saved', version: 1 }),
    };
    const otherListEntry: OptimisticCreateEntry = {
      tempId: 'temp_3',
      listId: 'list-2',
      status: 'pending',
      tempTodo: makeTodo({ id: 'temp_3', listId: 'list-2', text: 'Other list' }),
    };

    const mergedBeforeReload = mergeOptimisticCreateTodos(
      server,
      [pendingEntry, savedEntry, otherListEntry],
      'list-1',
    );
    expect(mergedBeforeReload.map((t) => t.id)).toEqual(['temp_1', 'srv-2', 'srv-1']);

    // Reload returns stale data without srv-2: keep both pending and saved local rows
    const prunedStale = pruneSyncedOptimisticCreateEntries(
      [pendingEntry, savedEntry, otherListEntry],
      server,
      'list-1',
    );
    expect(prunedStale).toHaveLength(3);

    // Reload includes srv-2: prune saved entry while keeping pending and other-list entries
    const reloaded = [makeTodo({ id: 'srv-2', text: 'New saved from server' }), ...server];
    const prunedSynced = pruneSyncedOptimisticCreateEntries(
      [pendingEntry, savedEntry, otherListEntry],
      reloaded,
      'list-1',
    );
    expect(prunedSynced.map((e) => e.tempId)).toEqual(['temp_1', 'temp_3']);
    const mergedAfterReload = mergeOptimisticCreateTodos(reloaded, prunedSynced, 'list-1');
    expect(mergedAfterReload.map((t) => t.id)).toEqual(['temp_1', 'srv-2', 'srv-1']);
  });

  it('computes optimistic sortOrder and resolves settlement outcomes accurately', () => {
    expect(
      computeOptimisticCreateSortOrder([
        makeTodo({ id: 'a', sortOrder: 2 }),
        makeTodo({ id: 'b', sortOrder: -3 }),
      ]),
    ).toBe(-4);
    expect(computeOptimisticCreateSortOrder([makeTodo({ id: 'a', sortOrder: 0 })])).toBe(-1);
    expect(computeOptimisticCreateSortOrder([])).toBe(0);

    const savedTodo = makeTodo({ id: 'real-1', text: 'Saved' });
    expect(
      resolveOptimisticCreateSettlement({
        threw: false,
        data: { success: true, todo: savedTodo, listRevision: 5, unarchivedList: true },
      }),
    ).toEqual({ kind: 'saved', todo: savedTodo, listRevision: 5, unarchivedList: true });
    expect(
      resolveOptimisticCreateSettlement({
        threw: false,
        data: { error: 'List is full' },
      }),
    ).toEqual({ kind: 'error', message: 'List is full' });
    expect(resolveOptimisticCreateSettlement({ threw: false, data: undefined })).toEqual({
      kind: 'error',
      message: CREATE_TASK_FALLBACK_ERROR,
    });
    expect(resolveOptimisticCreateSettlement({ threw: true, data: undefined })).toEqual({
      kind: 'error',
      message: CREATE_TASK_FALLBACK_ERROR,
    });
  });

  it('ignores active list serverTodos when computing sortOrder for another list', () => {
    const otherListEntry = buildOptimisticTodoEntry(
      {
        listId: 'list-2',
        formPayload: { intent: 'create', text: 'Cross list task' },
        tempTodo: { text: 'Cross list task', priority: 'none', recurrence: 'none' },
      },
      {
        tempId: 'temp_cross',
        clientTodoId: 'client-cross',
        activeListId: 'list-1',
        serverTodos: [makeTodo({ id: 'srv-1', listId: 'list-1', sortOrder: -50 })],
        entries: [
          {
            tempId: 'temp_other_sibling',
            listId: 'list-2',
            status: 'pending',
            tempTodo: makeTodo({ id: 'temp_other_sibling', listId: 'list-2', sortOrder: -2 }),
          },
        ],
      },
    );
    expect(otherListEntry.tempTodo.sortOrder).toBe(-3);

    const freshOtherListEntry = buildOptimisticTodoEntry(
      {
        listId: 'list-3',
        formPayload: { intent: 'create', text: 'Fresh list task' },
        tempTodo: { text: 'Fresh list task', priority: 'none', recurrence: 'none' },
      },
      {
        tempId: 'temp_fresh',
        clientTodoId: 'client-fresh',
        activeListId: 'list-1',
        serverTodos: [makeTodo({ id: 'srv-1', listId: 'list-1', sortOrder: -50 })],
        entries: [],
      },
    );
    expect(freshOtherListEntry.tempTodo.sortOrder).toBe(0);
  });

  const setupOptimisticHarness = (initialTodos: Todo[]) => {
    const toasts: string[] = [];
    let currentServerTodos = initialTodos;
    let latestHook!: ReturnType<typeof useOptimisticCreates>;

    const renderAll = () => {
      latestHook = reactHarness.runRender('hook', () =>
        useOptimisticCreates({
          serverTodos: currentServerTodos,
          activeListId: 'list-1',
          showToast: (m) => toasts.push(m),
        }),
      );
      const runRunnerChildren = (prefix: string, rawTree: unknown) => {
        if (!rawTree || typeof rawTree !== 'object' || !('props' in rawTree)) return;
        const treeProps = rawTree.props;
        if (!treeProps || typeof treeProps !== 'object' || !('children' in treeProps)) return;
        const firstChild = Array.isArray(treeProps.children) ? treeProps.children[0] : undefined;
        if (!Array.isArray(firstChild)) return;
        for (const child of firstChild) {
          if (
            child &&
            typeof child === 'object' &&
            'type' in child &&
            typeof child.type === 'function' &&
            'props' in child &&
            child.props &&
            typeof child.props === 'object' &&
            'submission' in child.props &&
            child.props.submission &&
            typeof child.props.submission === 'object' &&
            'seq' in child.props.submission
          ) {
            const runnerFn = child.type;
            const runnerProps = child.props;
            reactHarness.runRender(`${prefix}-${String(child.props.submission.seq)}`, () =>
              Reflect.apply(runnerFn, undefined, [runnerProps]),
            );
          }
        }
      };
      const runnerTree = reactHarness.runRender('runners', () =>
        OptimisticCreateRunners({
          submissions: latestHook.pendingSubmissions,
          onSettled: latestHook.handleCreateSettled,
        }),
      );
      runRunnerChildren('runner', runnerTree);
      reactHarness.flushEffects();
    };

    reactHarness.setRootRender(renderAll);
    fetcherHarness.setOnChange(renderAll);
    renderAll();

    return {
      toasts,
      renderAll,
      getHook: () => latestHook,
      setServerTodos: (next: Todo[]) => {
        currentServerTodos = next;
      },
    };
  };

  it('shows task on submit, swaps to saved task, survives stale reload, and clears on synced reload', async () => {
    const h = setupOptimisticHarness([
      makeTodo({ id: 'existing-1', text: 'Existing', sortOrder: 0 }),
    ]);

    const tempId = h.getHook().submitOptimisticCreate({
      listId: 'list-1',
      formPayload: { intent: 'create', text: 'Milk', priority: 'none' },
      tempTodo: { text: 'Milk', priority: 'none', recurrence: 'none' },
    });
    h.renderAll();

    expect(isTempTodoId(tempId)).toBe(true);
    expect(h.getHook().mergedTodos.map((t) => t.id)).toEqual([tempId, 'existing-1']);
    expect(h.getHook().mergedTodos[0].text).toBe('Milk');
    expect(h.getHook().mergedTodos[0].sortOrder).toBe(-1);

    const savedTodo = makeTodo({ id: 'srv-milk', text: 'Milk', sortOrder: -1, version: 1 });
    fetcherHarness.settle('optimistic-create-1', {
      success: true,
      todo: savedTodo,
      unarchivedList: false,
    });
    await Promise.resolve();
    await Promise.resolve();
    h.renderAll();

    expect(h.getHook().mergedTodos.map((t) => t.id)).toEqual(['srv-milk', 'existing-1']);
    expect(h.toasts).toEqual([]);

    // Stale reload without srv-milk keeps local saved row
    h.setServerTodos([makeTodo({ id: 'existing-1', text: 'Existing (updated)', sortOrder: 0 })]);
    h.renderAll();
    expect(h.getHook().mergedTodos.map((t) => t.id)).toEqual(['srv-milk', 'existing-1']);

    // Reload containing srv-milk drops overlay and displays server row
    h.setServerTodos([
      makeTodo({ id: 'srv-milk', text: 'Milk (from loader)', sortOrder: -1, version: 2 }),
      makeTodo({ id: 'existing-1', text: 'Existing (updated)', sortOrder: 0 }),
    ]);
    h.renderAll();
    expect(h.getHook().mergedTodos.map((t) => `${t.id}:${t.text}`)).toEqual([
      'srv-milk:Milk (from loader)',
      'existing-1:Existing (updated)',
    ]);
  });

  it('rolls back and shows server error or fallback error on failure and supports concurrent subtask creates', async () => {
    const h = setupOptimisticHarness([makeTodo({ id: 'parent-1', text: 'Parent' })]);

    const sub1 = h.getHook().submitOptimisticCreate({
      listId: 'list-1',
      formPayload: { intent: 'create', text: 'Sub 1', parentId: 'parent-1', priority: 'none' },
      tempTodo: { text: 'Sub 1', parentId: 'parent-1', priority: 'none', recurrence: 'none' },
    });
    const sub2 = h.getHook().submitOptimisticCreate({
      listId: 'list-1',
      formPayload: { intent: 'create', text: 'Sub 2', parentId: 'parent-1', priority: 'none' },
      tempTodo: { text: 'Sub 2', parentId: 'parent-1', priority: 'none', recurrence: 'none' },
    });
    h.renderAll();

    expect(h.getHook().mergedTodos.map((t) => t.id)).toEqual([sub1, sub2, 'parent-1']);

    fetcherHarness.settle('optimistic-create-1', { error: 'Parent task not found' });
    await Promise.resolve();
    await Promise.resolve();
    h.renderAll();

    expect(h.getHook().mergedTodos.map((t) => t.id)).toEqual([sub2, 'parent-1']);
    expect(h.toasts).toEqual(['Parent task not found']);

    fetcherHarness.settle('optimistic-create-2', undefined);
    await Promise.resolve();
    await Promise.resolve();
    h.renderAll();

    expect(h.getHook().mergedTodos.map((t) => t.id)).toEqual(['parent-1']);
    expect(h.toasts).toEqual(['Parent task not found', CREATE_TASK_FALLBACK_ERROR]);

    fetcherHarness.setRejectSubmit(true);
    const sub3 = h.getHook().submitOptimisticCreate({
      listId: 'list-1',
      formPayload: { intent: 'create', text: 'Sub 3', parentId: 'parent-1', priority: 'none' },
      tempTodo: { text: 'Sub 3', parentId: 'parent-1', priority: 'none', recurrence: 'none' },
    });
    h.renderAll();
    expect(h.getHook().mergedTodos.some((t) => t.id === sub3)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    h.renderAll();

    expect(h.getHook().mergedTodos.map((t) => t.id)).toEqual(['parent-1']);
    expect(h.toasts).toEqual([
      'Parent task not found',
      CREATE_TASK_FALLBACK_ERROR,
      CREATE_TASK_FALLBACK_ERROR,
    ]);
  });

  it('prevents duplicate rows on loader overlap with clientTodoId, including duplicate titles', () => {
    const clientA = '11111111-1111-4111-8111-111111111111';
    const clientB = '22222222-2222-4222-8222-222222222222';
    const entryA: OptimisticCreateEntry = {
      tempId: 'temp_a',
      clientTodoId: clientA,
      listId: 'list-1',
      status: 'pending',
      tempTodo: makeTodo({ id: 'temp_a', text: 'Same Title', canDeleteDirectly: false }),
    };
    const entryB: OptimisticCreateEntry = {
      tempId: 'temp_b',
      clientTodoId: clientB,
      listId: 'list-1',
      status: 'pending',
      tempTodo: makeTodo({ id: 'temp_b', text: 'Same Title', canDeleteDirectly: false }),
    };

    // Loader arrives BEFORE settlement with clientA already saved; clientB is still pending
    const loaderTodos = [makeTodo({ id: clientA, text: 'Same Title' })];
    const merged = mergeOptimisticCreateTodos(loaderTodos, [entryA, entryB], 'list-1');
    expect(merged.map((t) => t.id)).toEqual(['temp_b', clientA]);

    const pruned = pruneSyncedOptimisticCreateEntriesWithRevision([entryA, entryB], {
      serverTodos: loaderTodos,
      activeListId: 'list-1',
    });
    expect(pruned.newlySeenIds).toEqual([clientA]);
    expect(pruned.entries.map((e) => e.tempId)).toEqual(['temp_b']);
  });

  it('never resurrects a saved task deleted locally or remotely, while keeping stale reloads', async () => {
    const h = setupOptimisticHarness([makeTodo({ id: 'existing-1', text: 'Existing' })]);
    const unarchivedLists: string[] = [];

    // Re-render once with revision tracking + unarchive callback
    let revision = 10;
    let currentTodos = [makeTodo({ id: 'existing-1', text: 'Existing' })];
    let hook!: ReturnType<typeof useOptimisticCreates>;
    const render = () => {
      hook = reactHarness.runRender('rev-hook', () =>
        useOptimisticCreates({
          serverTodos: currentTodos,
          activeListId: 'list-1',
          activeListRevision: revision,
          showToast: (m) => h.toasts.push(m),
          onListUnarchived: (id) => unarchivedLists.push(id),
        }),
      );
      const runnerTree = reactHarness.runRender('rev-runners', () =>
        OptimisticCreateRunners({
          submissions: hook.pendingSubmissions,
          onSettled: hook.handleCreateSettled,
        }),
      );
      const runRevChildren = (rawTree: unknown) => {
        if (!rawTree || typeof rawTree !== 'object' || !('props' in rawTree)) return;
        const treeProps = rawTree.props;
        if (!treeProps || typeof treeProps !== 'object' || !('children' in treeProps)) return;
        const firstChild = Array.isArray(treeProps.children) ? treeProps.children[0] : undefined;
        if (!Array.isArray(firstChild)) return;
        for (const child of firstChild) {
          if (
            child &&
            typeof child === 'object' &&
            'type' in child &&
            typeof child.type === 'function' &&
            'props' in child &&
            child.props &&
            typeof child.props === 'object' &&
            'submission' in child.props &&
            child.props.submission &&
            typeof child.props.submission === 'object' &&
            'seq' in child.props.submission
          ) {
            const runnerFn = child.type;
            const runnerProps = child.props;
            reactHarness.runRender(`rev-runner-${String(child.props.submission.seq)}`, () =>
              Reflect.apply(runnerFn, undefined, [runnerProps]),
            );
          }
        }
      };
      runRevChildren(runnerTree);
      reactHarness.flushEffects();
    };
    reactHarness.setRootRender(render);
    fetcherHarness.setOnChange(render);
    render();

    // Create two tasks concurrently -> strictly decreasing sortOrder and canDeleteDirectly defaults false
    const t1 = hook.submitOptimisticCreate({
      listId: 'list-1',
      formPayload: { intent: 'create', text: 'First', priority: 'none' },
      tempTodo: { text: 'First', priority: 'none', recurrence: 'none' },
    });
    const t2 = hook.submitOptimisticCreate({
      listId: 'list-1',
      formPayload: { intent: 'create', text: 'Second', priority: 'none' },
      tempTodo: { text: 'Second', priority: 'none', recurrence: 'none' },
    });
    render();
    const row1 = hook.mergedTodos.find((t) => t.id === t1);
    const row2 = hook.mergedTodos.find((t) => t.id === t2);
    expect(row1?.canDeleteDirectly).toBe(false);
    expect(row1?.sortOrder).toBe(0);
    expect(row2?.sortOrder).toBe(-1);

    // Settle t1 with listRevision 11 and unarchivedList: true
    const saved1 = makeTodo({ id: 'srv-1', text: 'First', sortOrder: 0, version: 1 });
    fetcherHarness.settle('optimistic-create-1', {
      success: true,
      todo: saved1,
      listRevision: 11,
      unarchivedList: true,
    });
    // Settle t2 with listRevision 12
    const saved2 = makeTodo({ id: 'srv-2', text: 'Second', sortOrder: -1, version: 1 });
    fetcherHarness.settle('optimistic-create-2', {
      success: true,
      todo: saved2,
      listRevision: 12,
      unarchivedList: false,
    });
    await Promise.resolve();
    await Promise.resolve();
    render();
    expect(unarchivedLists).toEqual(['list-1']);

    // Stale reload (revision 10 < 11) lacking both ids keeps both saved rows
    currentTodos = [makeTodo({ id: 'existing-1', text: 'Existing', version: 2 })];
    render();
    expect(hook.mergedTodos.map((t) => t.id)).toEqual(['srv-1', 'srv-2', 'existing-1']);

    // Local delete of srv-1 before loader ever included it -> permanently dismissed
    hook.dismissOptimisticCreateById('srv-1');
    render();
    expect(hook.mergedTodos.map((t) => t.id)).toEqual(['srv-2', 'existing-1']);

    // Remote delete of srv-2: reload at revision 12 (>= savedRevision) omits srv-2 -> dropped permanently
    revision = 12;
    currentTodos = [makeTodo({ id: 'existing-1', text: 'Existing', version: 3 })];
    render();
    expect(hook.mergedTodos.map((t) => t.id)).toEqual(['existing-1']);

    // Even if an older stale reload arrives later, neither srv-1 nor srv-2 is resurrected
    revision = 10;
    currentTodos = [makeTodo({ id: 'existing-1', text: 'Existing', version: 4 })];
    render();
    expect(hook.mergedTodos.map((t) => t.id)).toEqual(['existing-1']);
  });

  it('pins fetcher.submit action to originating list even after switching lists before submit', () => {
    let activeListId = 'list-a';
    let hook!: ReturnType<typeof useOptimisticCreates>;
    const render = () => {
      hook = reactHarness.runRender('route-hook', () =>
        useOptimisticCreates({
          serverTodos: [],
          activeListId,
          showToast: () => {},
        }),
      );
      const runnerTree = reactHarness.runRender('route-runners', () =>
        OptimisticCreateRunners({
          submissions: hook.pendingSubmissions,
          onSettled: hook.handleCreateSettled,
        }),
      );
      const runRouteChildren = (rawTree: unknown) => {
        if (!rawTree || typeof rawTree !== 'object' || !('props' in rawTree)) return;
        const treeProps = rawTree.props;
        if (!treeProps || typeof treeProps !== 'object' || !('children' in treeProps)) return;
        const firstChild = Array.isArray(treeProps.children) ? treeProps.children[0] : undefined;
        if (!Array.isArray(firstChild)) return;
        for (const child of firstChild) {
          if (
            child &&
            typeof child === 'object' &&
            'type' in child &&
            typeof child.type === 'function' &&
            'props' in child &&
            child.props &&
            typeof child.props === 'object' &&
            'submission' in child.props &&
            child.props.submission &&
            typeof child.props.submission === 'object' &&
            'seq' in child.props.submission
          ) {
            const runnerFn = child.type;
            const runnerProps = child.props;
            reactHarness.runRender(`route-runner-${String(child.props.submission.seq)}`, () =>
              Reflect.apply(runnerFn, undefined, [runnerProps]),
            );
          }
        }
      };
      runRouteChildren(runnerTree);
      reactHarness.flushEffects();
    };
    reactHarness.setRootRender(render);
    fetcherHarness.setOnChange(render);

    // First render without flushing effects so we can switch lists before runner mounts
    hook = reactHarness.runRender('route-hook', () =>
      useOptimisticCreates({ serverTodos: [], activeListId, showToast: () => {} }),
    );
    hook.submitOptimisticCreate({
      listId: 'list-a',
      formPayload: { intent: 'create', text: 'Pinned task', priority: 'none' },
      tempTodo: { text: 'Pinned task', priority: 'none', recurrence: 'none' },
    });
    activeListId = 'list-b';
    render();

    const submitCall = fetcherHarness.getEntry('optimistic-create-1')?.submitCalls[0];
    expect(submitCall?.action).toBe('/list-a');
    expect(submitCall?.payload.clientTodoId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it('merges optimistic entries into Smart Views while keeping pendingDelete and archive rules', () => {
    const serverSmart = [
      {
        id: 'existing-smart',
        listId: 'list-1',
        listName: 'Work',
        text: 'Existing',
        completed: false,
        priority: 'none' as const,
        recurrence: 'none' as const,
        reminderAt: null,
        durationMinutes: null,
        startedAt: null,
        parentId: null,
        createdAt: 1_000,
        canEdit: true,
        pendingDelete: true,
      },
    ];
    const entries: OptimisticCreateEntry[] = [
      {
        tempId: 'temp_sv_1',
        clientTodoId: 'uuid-sv-1',
        listId: 'list-1',
        status: 'pending',
        tempTodo: makeTodo({ id: 'temp_sv_1', listId: 'list-1', text: 'Pending SV' }),
      },
      {
        tempId: 'temp_sv_arch',
        listId: 'list-arch',
        status: 'pending',
        tempTodo: makeTodo({ id: 'temp_sv_arch', listId: 'list-arch', text: 'Still archived' }),
      },
      {
        tempId: 'temp_sv_unarch',
        listId: 'list-arch',
        status: 'saved',
        unarchivedList: true,
        tempTodo: makeTodo({ id: 'temp_sv_unarch', listId: 'list-arch', text: 'Unarchived' }),
        savedTodo: makeTodo({ id: 'srv-unarch', listId: 'list-arch', text: 'Unarchived' }),
      },
      {
        tempId: 'temp_sv_dup',
        clientTodoId: 'existing-smart',
        listId: 'list-1',
        status: 'pending',
        tempTodo: makeTodo({ id: 'temp_sv_dup', listId: 'list-1', text: 'Duplicate' }),
      },
    ];
    const lists = [
      { id: 'list-1', name: 'Work', archived_at: null },
      { id: 'list-arch', name: 'Archive', archived_at: 500 },
    ];

    const merged = mergeOptimisticSmartViewTasks(serverSmart, entries, lists);
    expect(merged.map((t) => `${t.id}:${t.listName}:${t.canEdit}`)).toEqual([
      'temp_sv_1:Work:false',
      'srv-unarch:Archive:true',
      'existing-smart:Work:true',
    ]);
    expect(merged.find((t) => t.id === 'existing-smart')?.pendingDelete).toBe(true);
  });
});

describe('issue #575: batched listLoader', () => {
  const ownerId = 'user-loader-owner';
  const otherId = 'user-loader-other';
  const ownedListId = 'list-loader-owned';
  const archivedListId = 'list-loader-archived';
  const sharedListId = 'list-loader-shared';
  const vaultId = 'vault-loader-1';
  const authCookie = `synx_auth_session=e2e_test_session:${ownerId}:owner@example.com; synx_account_vault=${vaultId}`;

  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM web_account_slots'),
      env.DB.prepare('DELETE FROM task_completions'),
      env.DB.prepare('DELETE FROM list_activity'),
      env.DB.prepare('DELETE FROM list_archives'),
      env.DB.prepare('DELETE FROM pending_delete_requests'),
      env.DB.prepare('DELETE FROM shared_list_access'),
      env.DB.prepare('DELETE FROM todos'),
      env.DB.prepare('DELETE FROM lists'),
      env.DB.prepare('DELETE FROM user_settings'),
    ]);

    const now = 1_700_000_000_000;
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO user_settings (user_id, email, display_name, time_zone, archive_suggestions_enabled) VALUES (?, ?, ?, ?, ?)',
      ).bind(ownerId, 'owner@example.com', 'Owner Name', 'America/Los_Angeles', 1),
      env.DB.prepare(
        'INSERT INTO user_settings (user_id, email, display_name) VALUES (?, ?, ?)',
      ).bind(otherId, 'other@example.com', 'Shared Owner'),
      env.DB.prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
      ).bind(ownedListId, 'Owned List', ownerId, now, 'private'),
      env.DB.prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
      ).bind(archivedListId, 'Archived List', ownerId, now + 1, 'private'),
      env.DB.prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
      ).bind(sharedListId, 'Shared List', otherId, now + 2, 'public_edit'),
      env.DB.prepare(
        'INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)',
      ).bind(ownerId, sharedListId, now + 10),
      env.DB.prepare(
        'INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)',
      ).bind(ownerId, archivedListId, now + 20),
      env.DB.prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at, priority, recurrence, duration_minutes, created_by, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
      ).bind('todo-owned-1', ownedListId, 'Buy coffee', 0, now + 30, 'high', 'none', 15, ownerId),
      env.DB.prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at, priority, recurrence, created_by, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
      ).bind('todo-shared-1', sharedListId, 'Bring snacks', 0, now + 31, 'none', 'none', otherId),
      env.DB.prepare(
        'INSERT INTO pending_delete_requests (id, list_id, requester_id, target_type, target_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).bind('pdr-1', ownedListId, otherId, 'task', 'todo-owned-1', now + 40),
      env.DB.prepare(
        'INSERT INTO task_completions (id, todo_id, list_id, user_id, task_text, completed_at, duration_seconds, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind('tc-1', 'todo-owned-1', ownedListId, ownerId, 'Buy coffee', now + 50, 900, 'web'),
      env.DB.prepare(
        'INSERT INTO web_account_slots (vault_id, user_id, email, display_name, access_token, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).bind(vaultId, ownerId, 'owner@example.com', 'Owner Name', 'tok-1', now + 60),
    ]);
  });

  it('batches signed-in list load reads into 2 round trips and runs profile sync in waitUntil', async () => {
    const { db, stats } = createCountingD1(env.DB);
    const waitUntilPromises: Promise<unknown>[] = [];

    const asPayload = (raw: unknown): Record<string, any> => {
      if (raw && typeof raw === 'object' && !(raw instanceof Response)) {
        return Object.assign({}, raw);
      }
      throw new Error('Expected loader payload object');
    };
    const asResponse = (raw: unknown): Response => {
      if (raw instanceof Response) return raw;
      throw new Error('Expected Response');
    };

    const req = new Request(`http://localhost/${ownedListId}`, {
      headers: { Cookie: authCookie },
    });
    const res = asPayload(
      await listLoader({
        request: req,
        params: { id: ownedListId },
        context: {
          cloudflare: {
            env: { DB: db, ALLOW_DEV_TEST_AUTH: 'true' },
            ctx: { waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p) },
          },
        },
      }),
    );

    // Blocking critical-path reads execute in exactly 2 batch round trips:
    // batch 1 (bootstrap: 4 queries) and batch 2 (list details: 5 queries).
    // Pending deletes and completion stats live in batch 2 so redirects skip them.
    expect(stats.batchSizes.slice(0, 2)).toEqual([4, 5]);
    expect(stats.batchSqls[0].join(' | ')).toContain('FROM lists WHERE owner_id');
    expect(stats.batchSqls[0].join(' | ')).toContain('FROM shared_list_access');
    expect(stats.batchSqls[0].join(' | ')).toContain('FROM user_settings WHERE user_id');
    expect(stats.batchSqls[0].join(' | ')).toContain('FROM web_account_slots');
    expect(stats.batchSqls[0].join(' | ')).not.toContain('FROM pending_delete_requests');
    expect(stats.batchSqls[0].join(' | ')).not.toContain('FROM task_completions');
    expect(stats.batchSqls[1].join(' | ')).toContain('user_id IN');
    expect(stats.batchSqls[1].join(' | ')).toContain('FROM todos WHERE list_id IN');
    // Unordered todo query preserves exact pre-PR tie ordering
    expect(stats.batchSqls[1].find((s) => s.includes('FROM todos WHERE list_id IN'))).not.toContain(
      'ORDER BY',
    );
    expect(stats.batchSqls[1].join(' | ')).toContain('FROM list_archives');
    expect(stats.batchSqls[1].join(' | ')).toContain('FROM pending_delete_requests');
    expect(stats.batchSqls[1].join(' | ')).toContain('FROM task_completions');
    // Profile upsert + provider profile sync pushed to waitUntil
    expect(waitUntilPromises.length).toBe(2);
    // Any extra calls after batch 2 must only come from deferred/waitUntil work
    for (const sql of stats.batchSqls.slice(2).flat()) {
      expect(sql).toMatch(/list_activity|lists WHERE id = \?/);
    }
    for (const sql of stats.singleSqls) {
      expect(sql).toMatch(
        /INSERT INTO user_settings|SELECT display_name, avatar_url|FROM pending_delete_requests|FROM lists WHERE id = \?/,
      );
    }
    await Promise.all(waitUntilPromises);
    await res.ownedPendingDeleteRequests;
    await res.listActivity;

    expect(res.isLoggedIn).toBe(true);
    expect(res.settings.displayName).toBe('Owner Name');
    expect(res.signedInAccounts.map((a: { userId: string }) => a.userId)).toEqual([ownerId]);
    const lists: Array<{
      id: string;
      owner_display_name: string;
      archived_at: number | null;
      todos: Todo[];
    }> = res.lists;
    expect(lists.map((l) => l.id)).toEqual([ownedListId, archivedListId, sharedListId]);
    expect(lists.find((l) => l.id === sharedListId)?.owner_display_name).toBe('Shared Owner');
    expect(lists.find((l) => l.id === archivedListId)?.archived_at).not.toBeNull();
    expect(res.todos[0].pendingDelete).toBe(true);
    expect(res.completionStatsByTodoId['todo-owned-1']?.lastDurationSeconds).toBe(900);
    expect(res.pendingDeleteRequests.map((r: { id: string }) => r.id)).toEqual(['pdr-1']);
  });

  it('redirects when user has no lists or active list is missing', async () => {
    const asPayload = (raw: unknown): Record<string, any> => {
      if (raw && typeof raw === 'object' && !(raw instanceof Response)) {
        return Object.assign({}, raw);
      }
      throw new Error('Expected loader payload object');
    };
    const asResponse = (raw: unknown): Response => {
      if (raw instanceof Response) return raw;
      throw new Error('Expected Response');
    };

    const emptyUserCookie = 'synx_auth_session=e2e_test_session:user-empty-lists:empty@example.com';
    const noListsRes = asResponse(
      await listLoader({
        request: new Request('http://localhost/missing', { headers: { Cookie: emptyUserCookie } }),
        params: { id: 'missing' },
        context: { cloudflare: { env: { DB: env.DB, ALLOW_DEV_TEST_AUTH: 'true' } } },
      }),
    );

    expect(noListsRes).toBeInstanceOf(Response);
    expect(noListsRes.status).toBe(302);
    expect(noListsRes.headers.get('Location')).toMatch(/^\/[0-9a-f-]+$/);

    // Existing user opening a missing list redirects to first non-archived list
    // without running pending-delete or completion-stats reads.
    const { db: missingDb, stats: missingStats } = createCountingD1(env.DB);
    const missingRes = asResponse(
      await listLoader({
        request: new Request('http://localhost/does-not-exist', {
          headers: { Cookie: authCookie },
        }),
        params: { id: 'does-not-exist' },
        context: { cloudflare: { env: { DB: missingDb, ALLOW_DEV_TEST_AUTH: 'true' } } },
      }),
    );

    expect(missingRes).toBeInstanceOf(Response);
    expect(missingRes.status).toBe(302);
    expect(missingRes.headers.get('Location')).toBe(`/${ownedListId}`);
    const allMissingSql = [...missingStats.batchSqls.flat(), ...missingStats.singleSqls].join(
      ' | ',
    );
    expect(allMissingSql).not.toContain('FROM pending_delete_requests');
    expect(allMissingSql).not.toContain('FROM task_completions');
    // When waitUntil is missing, syncUserProfileOnSignIn is awaited cleanly instead of left unhandled
    expect(missingStats.singleSqls.some((s) => s.includes('INSERT INTO user_settings'))).toBe(true);

    // Viewable shared list missing from owned/shared-with-me STILL loads pending deletes & completion stats
    const freshSharedListId = 'list-fresh-shared';
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
      ).bind(freshSharedListId, 'Fresh Shared', otherId, 1_700_000_000_100, 'public_edit'),
      env.DB.prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at, priority, recurrence, created_by, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
      ).bind(
        'todo-fresh-1',
        freshSharedListId,
        'Fresh task',
        0,
        1_700_000_000_101,
        'none',
        'none',
        otherId,
      ),
    ]);
    const { db: freshDb, stats: freshStats } = createCountingD1(env.DB);
    const freshRes = asPayload(
      await listLoader({
        request: new Request(`http://localhost/${freshSharedListId}`, {
          headers: { Cookie: authCookie },
        }),
        params: { id: freshSharedListId },
        context: { cloudflare: { env: { DB: freshDb, ALLOW_DEV_TEST_AUTH: 'true' } } },
      }),
    );
    expect(freshRes.todos.map((t: Todo) => t.id)).toEqual(['todo-fresh-1']);
    expect(freshStats.batchSqls[1].join(' | ')).toContain('FROM pending_delete_requests');
    expect(freshStats.batchSqls[1].join(' | ')).toContain('FROM task_completions');
  });

  it('isolates a single failing read during batch fallback instead of failing the page', async () => {
    const asPayload = (raw: unknown): Record<string, any> => {
      if (raw && typeof raw === 'object' && !(raw instanceof Response)) {
        return Object.assign({}, raw);
      }
      throw new Error('Expected loader payload object');
    };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { db } = createCountingD1(env.DB, {
        failSqlSubstrings: ['FROM task_completions'],
      });
      const res = asPayload(
        await listLoader({
          request: new Request(`http://localhost/${ownedListId}`, {
            headers: { Cookie: authCookie },
          }),
          params: { id: ownedListId },
          context: { cloudflare: { env: { DB: db, ALLOW_DEV_TEST_AUTH: 'true' } } },
        }),
      );

      // Failed completion stats fall back to {} while everything else still loads cleanly
      expect(res.completionStatsByTodoId).toEqual({});
      expect(res.todos.map((t: Todo) => t.id)).toEqual(['todo-owned-1']);
      expect(res.settings.displayName).toBe('Owner Name');
      expect(res.pendingDeleteRequests.map((r: { id: string }) => r.id)).toEqual(['pdr-1']);
      expect(res.signedInAccounts.map((a: { userId: string }) => a.userId)).toEqual([ownerId]);
      expect(errorSpy).toHaveBeenCalledWith(
        'Failed to load task completion stats:',
        expect.any(Error),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('isolates a failing read in batch 2 and keeps guest shared-list reads batched', async () => {
    const asPayload = (raw: unknown): Record<string, any> => {
      if (raw && typeof raw === 'object' && !(raw instanceof Response)) {
        return Object.assign({}, raw);
      }
      throw new Error('Expected loader payload object');
    };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { db } = createCountingD1(env.DB, {
        failSqlSubstrings: ['FROM list_archives'],
      });
      const res = asPayload(
        await listLoader({
          request: new Request(`http://localhost/${ownedListId}`, {
            headers: { Cookie: authCookie },
          }),
          params: { id: ownedListId },
          context: { cloudflare: { env: { DB: db, ALLOW_DEV_TEST_AUTH: 'true' } } },
        }),
      );

      const lists: Array<{ id: string; archived_at: number | null }> = res.lists;
      expect(lists.find((l) => l.id === archivedListId)?.archived_at).toBeNull();
      expect(res.todos.map((t: Todo) => t.id)).toEqual(['todo-owned-1']);
      expect(errorSpy).toHaveBeenCalledWith(
        'Failed to load archived list state:',
        expect.any(Error),
      );
    } finally {
      errorSpy.mockRestore();
    }

    const { db: guestDb, stats: guestStats } = createCountingD1(env.DB);
    const guestRes = asPayload(
      await listLoader({
        request: new Request(`http://localhost/${sharedListId}`),
        params: { id: sharedListId },
        context: { cloudflare: { env: { DB: guestDb } } },
      }),
    );
    const guestPayload: Record<string, any> =
      guestRes.data && typeof guestRes.data === 'object' ? guestRes.data : guestRes;
    expect(guestPayload.isLoggedIn).toBe(false);
    expect(guestPayload.todos.map((t: Todo) => t.id)).toEqual(['todo-shared-1']);
    expect(guestStats.singleCalls).toBe(1);
    expect(guestStats.batchCalls).toBe(1);
  });
});

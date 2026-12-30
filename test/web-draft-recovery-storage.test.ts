import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, findFirst } from './helpers/jsxTree';
import {
  RECOVERED_DRAFT_TTL_MS,
  UNSAVED_EDIT_BADGE_LABEL,
  applyRecoveredDraftToValues,
  countRecoveredDraftsByList,
  getRecoveredDraftScope,
  getRecoveredDraftStorageKey,
  hasNonExpiredRecoveredDraftForTodo,
  resolveModalSaveBaseValues,
  type RecoveredTaskDraft,
} from '../shared/draft-recovery';

type EffectEntry = {
  deps?: unknown[];
  create: () => void | (() => void);
  cleanup?: void | (() => void);
};

const mocks = vi.hoisted(() => {
  let hookStates: unknown[] = [];
  let hookIndex = 0;
  let effects: EffectEntry[] = [];

  const resetHooks = () => {
    for (const e of effects) {
      if (e && typeof e.cleanup === 'function') e.cleanup();
    }
    hookStates = [];
    hookIndex = 0;
    effects = [];
  };

  const beginRender = () => {
    hookIndex = 0;
  };

  const flushEffects = () => {
    for (const e of effects) {
      if (!e) continue;
      if (typeof e.cleanup === 'function') e.cleanup();
      e.cleanup = e.create();
    }
  };

  const unmountAll = () => {
    for (const e of effects) {
      if (e && typeof e.cleanup === 'function') {
        e.cleanup();
        e.cleanup = undefined;
      }
    }
  };

  const depsChanged = (prev?: unknown[], next?: unknown[]) => {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i++) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });

  const react: Record<string, unknown> = {
    jsx,
    jsxs: jsx,
    jsxDEV: jsx,
    Fragment: Symbol.for('react.fragment'),
    useState: (initial: unknown) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] =
          typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
      }
      const setState = (next: unknown) => {
        hookStates[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [hookStates[idx]]) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useRef: (initial: unknown) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx];
    },
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
    useEffect: (create: () => void | (() => void), deps?: unknown[]) => {
      const idx = hookIndex++;
      const existing = effects[idx];
      if (!existing || depsChanged(existing.deps, deps)) {
        if (existing && typeof existing.cleanup === 'function') {
          existing.cleanup();
        }
        effects[idx] = { deps, create };
      }
    },
  };

  return {
    react,
    resetHooks,
    beginRender,
    flushEffects,
    unmountAll,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.react);
vi.mock('react/jsx-dev-runtime', () => mocks.react);

import {
  countWebRecoveredDraftsForSignOut,
  loadRecoveredDraftMap,
  purgeWebRecoveredDraftsOnSignOut,
  removeRecoveredDraftFromStorage,
  saveRecoveredDraftToStorage,
  useTaskDraftAutoSave,
} from '../web/app/features/list/draft-recovery-storage';
import { SmartViewPanel } from '../web/app/features/list/components/SmartViewPanel';

function createLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

function makeDraft(overrides: Partial<RecoveredTaskDraft> = {}): RecoveredTaskDraft {
  return {
    version: 1,
    kind: 'modal',
    todoId: 'todo-1',
    listId: 'list-1',
    userId: 'user-1',
    isGuest: false,
    isSubtask: false,
    dirtyFields: ['text'],
    draftValues: { text: 'Updated title' },
    baseFields: { text: 'Original title' },
    isConflict: false,
    conflictingFields: [],
    savedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('Web draft recovery storage & auto-save', () => {
  let docListeners: Map<string, Set<EventListener>>;
  let winListeners: Map<string, Set<EventListener>>;
  let docVisibility: 'visible' | 'hidden';

  beforeEach(() => {
    vi.useFakeTimers();
    mocks.resetHooks();
    docListeners = new Map();
    winListeners = new Map();
    docVisibility = 'visible';

    const storageMock = createLocalStorageMock();
    vi.stubGlobal('localStorage', storageMock);
    vi.stubGlobal('document', {
      get visibilityState() {
        return docVisibility;
      },
      addEventListener: vi.fn((type: string, fn: EventListener) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: EventListener) => {
        docListeners.get(type)?.delete(fn);
      }),
    });
    vi.stubGlobal('window', {
      localStorage: storageMock,
      addEventListener: vi.fn((type: string, fn: EventListener) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: EventListener) => {
        winListeners.get(type)?.delete(fn);
      }),
    });
  });

  afterEach(() => {
    mocks.unmountAll();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('saves, loads, prunes 7-day expired drafts, and clears on save/discard', () => {
    const now = 1_700_000_000_000;
    const key = getRecoveredDraftStorageKey(
      getRecoveredDraftScope({ isGuest: false, userId: 'user-1' }),
    );

    const fresh = makeDraft({ todoId: 'todo-fresh', listId: 'list-a', savedAt: now - 1000 });
    const expired = makeDraft({
      todoId: 'todo-expired',
      listId: 'list-b',
      savedAt: now - RECOVERED_DRAFT_TTL_MS - 1,
    });

    expect(saveRecoveredDraftToStorage(key, fresh, now)).toBe(true);
    expect(saveRecoveredDraftToStorage(key, expired, now)).toBe(true);

    const loaded = loadRecoveredDraftMap(key, now);
    expect(Object.keys(loaded.drafts)).toEqual(['todo-fresh']);

    expect(countRecoveredDraftsByList(loaded.drafts, now)).toEqual({ 'list-a': 1 });
    expect(hasNonExpiredRecoveredDraftForTodo(loaded.drafts, 'todo-fresh', now)).toBe(true);
    expect(hasNonExpiredRecoveredDraftForTodo(loaded.drafts, 'todo-expired', now)).toBe(false);

    // Restores onto latest server task and preserves conflict-safe baseFields
    const restored = applyRecoveredDraftToValues(
      { text: 'Server title', priority: 'high', durationMinutes: 30 },
      fresh,
    );
    expect(restored).toEqual({
      text: 'Updated title',
      priority: 'high',
      durationMinutes: 30,
    });
    const saveBase = resolveModalSaveBaseValues(
      { text: 'Server title', priority: 'high', durationMinutes: 30 },
      fresh,
    );
    expect(saveBase.text).toBe('Original title');

    // Clearing removes the draft
    removeRecoveredDraftFromStorage(key, 'todo-fresh', now);
    expect(loadRecoveredDraftMap(key, now).drafts).toEqual({});
  });

  it('debounce-saves active edits and flushes synchronously on visibilitychange (hidden) and pagehide', () => {
    const key = getRecoveredDraftStorageKey(
      getRecoveredDraftScope({ isGuest: false, userId: 'user-1' }),
    );
    const onSaveDraft = vi.fn((draft: RecoveredTaskDraft) => {
      saveRecoveredDraftToStorage(key, draft, draft.savedAt);
    });

    mocks.beginRender();
    const { markSavedOrDiscarded } = useTaskDraftAutoSave({
      enabled: true,
      isDirty: true,
      todoId: 'todo-1',
      changeKey: 'Updated title',
      debounceMs: 400,
      buildDraft: () => makeDraft({ savedAt: Date.now() }),
      onSaveDraft,
    });
    mocks.flushEffects();

    // Not saved immediately before debounce
    expect(onSaveDraft).not.toHaveBeenCalled();

    // Debounce fires at 400ms
    vi.advanceTimersByTime(400);
    expect(onSaveDraft).toHaveBeenCalledTimes(1);

    // Reset and test visibilitychange -> hidden synchronous flush
    onSaveDraft.mockClear();
    mocks.beginRender();
    useTaskDraftAutoSave({
      enabled: true,
      isDirty: true,
      todoId: 'todo-1',
      changeKey: 'Tab killed edit',
      debounceMs: 400,
      buildDraft: () =>
        makeDraft({ draftValues: { text: 'Tab killed edit' }, savedAt: Date.now() }),
      onSaveDraft,
    });
    mocks.flushEffects();

    docVisibility = 'hidden';
    for (const fn of docListeners.get('visibilitychange') ?? []) {
      fn(new Event('visibilitychange'));
    }
    expect(onSaveDraft).toHaveBeenCalledTimes(1);
    expect(onSaveDraft.mock.calls[0][0].draftValues.text).toBe('Tab killed edit');

    // Test pagehide synchronous flush
    onSaveDraft.mockClear();
    mocks.beginRender();
    useTaskDraftAutoSave({
      enabled: true,
      isDirty: true,
      todoId: 'todo-1',
      changeKey: 'Pagehide edit',
      debounceMs: 400,
      buildDraft: () => makeDraft({ draftValues: { text: 'Pagehide edit' }, savedAt: Date.now() }),
      onSaveDraft,
    });
    mocks.flushEffects();

    for (const fn of winListeners.get('pagehide') ?? []) {
      fn(new Event('pagehide'));
    }
    expect(onSaveDraft).toHaveBeenCalledTimes(1);
    expect(onSaveDraft.mock.calls[0][0].draftValues.text).toBe('Pagehide edit');

    // markSavedOrDiscarded cancels pending timer
    onSaveDraft.mockClear();
    mocks.beginRender();
    const ctrl = useTaskDraftAutoSave({
      enabled: true,
      isDirty: true,
      todoId: 'todo-1',
      changeKey: 'Pending cancel',
      debounceMs: 400,
      buildDraft: () => makeDraft({ savedAt: Date.now() }),
      onSaveDraft,
    });
    mocks.flushEffects();
    ctrl.markSavedOrDiscarded();
    markSavedOrDiscarded();
    vi.advanceTimersByTime(500);
    expect(onSaveDraft).not.toHaveBeenCalled();
  });

  it('re-arms debounce on sequential edits and clears auto-saved draft when reverted clean', () => {
    const onSaveDraft = vi.fn();
    const onClearDraft = vi.fn();

    mocks.beginRender();
    useTaskDraftAutoSave({
      enabled: true,
      isDirty: true,
      todoId: 'todo-seq',
      changeKey: 'First edit',
      debounceMs: 400,
      buildDraft: () =>
        makeDraft({ todoId: 'todo-seq', draftValues: { text: 'First edit' }, savedAt: Date.now() }),
      onSaveDraft,
      onClearDraft,
      preserveExistingDraft: false,
    });
    mocks.flushEffects();

    vi.advanceTimersByTime(400);
    expect(onSaveDraft).toHaveBeenCalledTimes(1);
    expect(onSaveDraft.mock.calls[0][0].draftValues.text).toBe('First edit');

    // Second edit updates changeKey and triggers a second debounced save
    mocks.beginRender();
    useTaskDraftAutoSave({
      enabled: true,
      isDirty: true,
      todoId: 'todo-seq',
      changeKey: 'Second edit',
      debounceMs: 400,
      buildDraft: () =>
        makeDraft({
          todoId: 'todo-seq',
          draftValues: { text: 'Second edit' },
          savedAt: Date.now(),
        }),
      onSaveDraft,
      onClearDraft,
      preserveExistingDraft: false,
    });
    mocks.flushEffects();

    vi.advanceTimersByTime(400);
    expect(onSaveDraft).toHaveBeenCalledTimes(2);
    expect(onSaveDraft.mock.calls[1][0].draftValues.text).toBe('Second edit');

    // Reverting back to clean clears the auto-saved draft
    mocks.beginRender();
    useTaskDraftAutoSave({
      enabled: true,
      isDirty: false,
      todoId: 'todo-seq',
      changeKey: 'Original title',
      debounceMs: 400,
      buildDraft: () => null,
      onSaveDraft,
      onClearDraft,
      preserveExistingDraft: false,
    });
    mocks.flushEffects();

    expect(onClearDraft).toHaveBeenCalledTimes(1);
    expect(onClearDraft).toHaveBeenCalledWith('todo-seq');
  });

  it('shows Unsaved edit badge in SmartViewPanel and counts/purges scoped drafts on sign-out', () => {
    const now = Date.now();
    const draft = makeDraft({ todoId: 't-smart', listId: 'l-1', savedAt: now });
    const tree = SmartViewPanel({
      kind: 'today',
      tasks: [
        {
          id: 't-smart',
          listId: 'l-1',
          listName: 'Work',
          text: 'Review PR',
          completed: false,
          priority: 'medium',
          recurrence: 'none',
          reminderAt: now,
          createdAt: now,
        },
      ],
      recoveredDrafts: { 't-smart': draft },
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete: vi.fn(),
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
    });

    const badge = findFirst(
      tree,
      (n) => n.props['data-testid'] === 'smart-view-unsaved-badge-t-smart',
    );
    expect(badge).not.toBeNull();
    expect(collectText(badge!)).toContain(UNSAVED_EDIT_BADGE_LABEL);

    // Sign-out counting and scoped purge keeps guest drafts intact
    const userKey = getRecoveredDraftStorageKey(
      getRecoveredDraftScope({ isGuest: false, userId: 'user-signout' }),
    );
    const guestKey = getRecoveredDraftStorageKey(getRecoveredDraftScope({ isGuest: true }));
    saveRecoveredDraftToStorage(
      userKey,
      makeDraft({ todoId: 'u1', userId: 'user-signout', savedAt: now }),
      now,
    );
    saveRecoveredDraftToStorage(
      guestKey,
      makeDraft({ todoId: 'g1', isGuest: true, userId: undefined, savedAt: now }),
      now,
    );

    expect(countWebRecoveredDraftsForSignOut({ userId: 'user-signout', now })).toBe(1);
    purgeWebRecoveredDraftsOnSignOut({ userId: 'user-signout' });
    expect(countWebRecoveredDraftsForSignOut({ userId: 'user-signout', now })).toBe(0);
    expect(Object.keys(loadRecoveredDraftMap(guestKey, now).drafts)).toEqual(['g1']);
  });
});

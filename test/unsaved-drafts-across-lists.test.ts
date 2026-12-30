import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import type { FetcherWithComponents } from 'react-router';
import { findFirst, collectText } from './helpers/jsxTree';
import {
  RECOVERED_DRAFT_TTL_MS,
  UNSAVED_EDIT_BADGE_LABEL,
  countRecoveredDraftsByList,
  hasNonExpiredRecoveredDraftForTodo,
  type RecoveredTaskDraft,
} from '../shared/draft-recovery';

const mocks = vi.hoisted(() => {
  let hookStates: unknown[] = [];
  let hookIndex = 0;

  const resetHooks = () => {
    hookStates = [];
    hookIndex = 0;
  };
  const beginRender = () => {
    hookIndex = 0;
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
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
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
    useContext: (ctx: unknown) =>
      typeof ctx === 'object' && ctx !== null ? Reflect.get(ctx, '_currentValue') : undefined,
    createContext: <T>(defaultValue: T) => ({
      _currentValue: defaultValue,
      Provider: ({ children }: { children?: unknown }) => children,
    }),
    useOptimistic: <T>(passthrough: T) => [passthrough, () => {}] as const,
    Suspense: ({ children }: { children?: unknown }) => children,
  };
  react.default = react;

  const makeFetcher = () => ({
    state: 'idle',
    data: undefined,
    Form: 'form',
    submit: vi.fn(),
    load: vi.fn(),
  });

  return { react, jsxRuntime, resetHooks, beginRender, makeFetcher };
});

vi.mock('react', () => mocks.react);
vi.mock('../node_modules/react', () => mocks.react);
vi.mock('../node_modules/react/index.js', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime.js', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => mocks.jsxRuntime);
vi.mock('react-router', () => ({
  useFetcher: () => mocks.makeFetcher(),
  useRevalidator: () => ({ revalidate: vi.fn(), state: 'idle' }),
  href: (path: string) => path,
  Link: ({ children, ...rest }: { children?: unknown }) => ({ type: 'a', props: rest, children }),
  Await: ({ children }: { children?: unknown }) => children,
}));
vi.mock('../web/app/guest-context', () => ({
  GuestContext: {
    _currentValue: {
      isLoggedIn: true,
      canSetReminders: true,
      currentUserId: 'user-1',
      listOwnerId: 'user-1',
      onGuestAction: vi.fn(),
    },
  },
}));
vi.mock('../web/app/components/SignOutConfirmModal', () => ({
  SignOutConfirmModal: () => null,
  useSignOutConfirm: () => ({
    pendingSignOut: false,
    handleSignOutSubmit: vi.fn(),
    cancelSignOut: vi.fn(),
    confirmSignOut: vi.fn(),
  }),
}));

import { TodoItem } from '../web/app/features/list/components/TodoItem';
import { Sidebar } from '../web/app/features/list/components/Sidebar';

function makeDraft(
  overrides: Partial<RecoveredTaskDraft> & { todoId: string; listId: string },
): RecoveredTaskDraft {
  return {
    version: 1,
    kind: 'modal',
    dirtyFields: ['text'],
    draftValues: { text: 'Updated task' },
    baseFields: { text: 'Original task' },
    isConflict: false,
    conflictingFields: [],
    savedAt: 1_000_000,
    ...overrides,
  };
}

describe('unsaved drafts across lists (#340)', () => {
  beforeEach(() => {
    mocks.resetHooks();
  });

  it('groups non-expired drafts by listId and skips expired drafts', () => {
    const now = 10_000_000_000;
    const drafts: Record<string, RecoveredTaskDraft> = {
      'todo-1': makeDraft({ todoId: 'todo-1', listId: 'list-a', savedAt: now - 1000 }),
      'todo-2': makeDraft({ todoId: 'todo-2', listId: 'list-a', savedAt: now - 5000 }),
      'todo-3': makeDraft({ todoId: 'todo-3', listId: 'list-b', savedAt: now - 2000 }),
      'todo-expired': makeDraft({
        todoId: 'todo-expired',
        listId: 'list-b',
        savedAt: now - RECOVERED_DRAFT_TTL_MS - 1,
      }),
      'todo-expired-only': makeDraft({
        todoId: 'todo-expired-only',
        listId: 'list-c',
        savedAt: now - RECOVERED_DRAFT_TTL_MS - 100,
      }),
    };

    expect(countRecoveredDraftsByList(drafts, now)).toEqual({
      'list-a': 2,
      'list-b': 1,
    });
  });

  it('checks whether a todo has a non-expired recovered draft', () => {
    const now = 10_000_000_000;
    const drafts: Record<string, RecoveredTaskDraft> = {
      'todo-fresh': makeDraft({ todoId: 'todo-fresh', listId: 'list-a', savedAt: now - 1000 }),
      'todo-stale': makeDraft({
        todoId: 'todo-stale',
        listId: 'list-a',
        savedAt: now - RECOVERED_DRAFT_TTL_MS - 1,
      }),
    };

    expect(hasNonExpiredRecoveredDraftForTodo(drafts, 'todo-fresh', now)).toBe(true);
    expect(hasNonExpiredRecoveredDraftForTodo(drafts, 'todo-stale', now)).toBe(false);
    expect(hasNonExpiredRecoveredDraftForTodo(drafts, 'todo-missing', now)).toBe(false);
  });

  it('renders unsaved draft badge in web TodoItem only when hasUnsavedDraft is true', () => {
    const onOpenDetails = vi.fn();
    const baseProps = {
      todo: {
        id: 'todo-1',
        listId: 'list-a',
        text: 'Buy milk',
        completed: false,
        createdAt: 1_700_000_000_000,
        priority: 'none' as const,
      },
      subtasks: [],
      isLoggedIn: true,
      canEdit: true,
      canSetReminders: true,
      onGuestAction: vi.fn(),
      onOpenDetails,
    };

    mocks.beginRender();
    const withDraftTree = TodoItem({ ...baseProps, hasUnsavedDraft: true });
    const badge = findFirst(
      withDraftTree,
      (el) => el.props['data-testid'] === 'unsaved-draft-badge-todo-1',
    );
    expect(badge).not.toBeNull();
    expect(collectText(badge)).toContain(UNSAVED_EDIT_BADGE_LABEL);
    if (typeof badge!.props.onClick === 'function') {
      Reflect.apply(badge!.props.onClick, undefined, []);
    }
    expect(onOpenDetails).toHaveBeenCalledWith(baseProps.todo);

    mocks.resetHooks();
    mocks.beginRender();
    const cleanTree = TodoItem({ ...baseProps, hasUnsavedDraft: false });
    expect(
      findFirst(cleanTree, (el) => el.props['data-testid'] === 'unsaved-draft-badge-todo-1'),
    ).toBeNull();
  });

  it('renders unsaved draft count indicator in web Sidebar when draftCountsByList is non-zero', () => {
    const settingsFetcher: FetcherWithComponents<unknown> = {
      state: 'idle',
      data: undefined,
      Form: Object.assign(({ children }: { children?: ReactNode }) => children ?? null, {
        $$typeof: Symbol.for('react.forward_ref'),
        render: () => null,
      }),
      submit: vi.fn(),
      load: vi.fn(),
      formMethod: undefined,
      formAction: undefined,
      formEncType: undefined,
      formData: undefined,
      json: undefined,
      text: undefined,
      reset: vi.fn(),
    };
    const baseSidebarProps = {
      isSidebarOpen: true,
      setIsSidebarOpen: vi.fn(),
      isCreatingList: false,
      lists: [
        {
          id: 'list-a',
          name: 'Work',
          share_mode: 'private',
          owner_id: 'user-1',
          created_at: 1_700_000_000_000,
          todos: [],
        },
      ],
      activeListId: 'list-a',
      userId: 'user-1',
      pendingDeleteRequests: [],
      setListToDelete: vi.fn(),
      setListToRename: vi.fn(),
      setRenameInput: vi.fn(),
      settingsFetcher,
      setIsCreateListOpen: vi.fn(),
      isLoggedIn: true,
      profileLabel: { primary: 'Chris', secondary: 'chris@example.com', initials: 'C' },
      setIsProfileOpen: vi.fn(),
    };

    mocks.beginRender();
    const withDrafts = Sidebar({
      ...baseSidebarProps,
      draftCountsByList: { 'list-a': 2 },
    });
    const draftBadge = findFirst(
      withDrafts,
      (el) => el.props.title === '2 unsaved edits' || el.props['aria-label'] === '2 unsaved edits',
    );
    expect(draftBadge).not.toBeNull();
    expect(collectText(draftBadge)).toContain('2');

    mocks.resetHooks();
    mocks.beginRender();
    const withoutDrafts = Sidebar({
      ...baseSidebarProps,
      draftCountsByList: {},
    });
    expect(
      findFirst(
        withoutDrafts,
        (el) =>
          typeof el.props['aria-label'] === 'string' &&
          el.props['aria-label'].includes('unsaved edit'),
      ),
    ).toBeNull();
  });
});

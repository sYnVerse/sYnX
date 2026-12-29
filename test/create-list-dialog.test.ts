import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, type ComponentProps } from 'react';
import { env } from 'cloudflare:test';
import type { ListRow } from '../backend/services/api-helpers.server';
import { TodoManager } from '../backend/services/to-do-manager';
import type { ListActionContext } from '../web/app/features/list/actions/context';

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
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react = {
    default: {},
    useState: <T>(initial: T): [T, (v: T) => void] => [initial, () => {}],
    useCallback: <T extends (...args: never[]) => unknown>(fn: T): T => fn,
    useMemo: <T>(fn: () => T): T => fn(),
    useEffect: () => {},
    useContext: (ctx: unknown) =>
      ctx && typeof ctx === 'object' ? Reflect.get(ctx, '_currentValue') : undefined,
    createContext: (defaultValue: unknown) => {
      const ctx = {
        Provider: ({ children }: { children?: unknown }) => children,
      };
      Object.defineProperty(ctx, '_currentValue', {
        value: defaultValue,
        writable: true,
        configurable: true,
      });
      return ctx;
    },
    ...jsxRuntime,
  };
  return { react, jsxRuntime };
});

const storageState = vi.hoisted(() => ({
  raw: null as string | null,
  writes: [] as Array<{ key: string; value: string }>,
}));

vi.mock('react', () => mocks.react);
vi.mock('../node_modules/react', () => mocks.react);
vi.mock('../node_modules/react/index.js', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);

vi.mock('react-router', () => ({
  href: (_pattern: string, params?: { id?: string }) => `/${params?.id ?? ''}`,
  redirect: (url: string) => new Response(null, { status: 302, headers: { Location: url } }),
}));

vi.mock('~/components/WebModal', () => ({
  WebModal: ({ open, children }: { open: boolean; children: unknown }) =>
    open ? mocks.react.jsx('div', { 'data-testid': 'web-modal', children }) : null,
}));

vi.mock('~/components/UnsavedChangesModal', () => ({
  UnsavedChangesModal: () => null,
}));

vi.mock('~/client-storage', () => ({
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

import { ListDialogs } from '../web/app/features/list/components/ListDialogs';
import { useGuestLists } from '../web/app/features/list/hooks/useGuestLists';
import { handleCreateList } from '../web/app/features/list/actions/lists.server';

import { WebModal } from '~/components/WebModal';

function isVNode(node: unknown): node is VNode {
  return (
    typeof node === 'object' &&
    node !== null &&
    'type' in node &&
    'props' in node &&
    typeof node.props === 'object' &&
    node.props !== null
  );
}

function findNodes(node: unknown, predicate: (n: VNode) => boolean): VNode[] {
  const results: VNode[] = [];
  if (!node || typeof node !== 'object') return results;
  if (Array.isArray(node)) {
    for (const child of node) results.push(...findNodes(child, predicate));
    return results;
  }
  if (!isVNode(node)) return results;
  if (node.type === WebModal && !node.props.open) {
    return results;
  }
  if (predicate(node)) results.push(node);
  if ('children' in node.props) {
    results.push(...findNodes(node.props.children, predicate));
  }
  return results;
}

function nodeText(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (isVNode(node)) {
    return nodeText(node.props.children);
  }
  return '';
}

function makeMockFetcher(): ComponentProps<typeof ListDialogs>['listFetcher'] {
  return {
    state: 'idle',
    data: undefined,
    formMethod: undefined,
    formAction: undefined,
    formEncType: undefined,
    text: undefined,
    formData: undefined,
    json: undefined,
    load: vi.fn(),
    submit: vi.fn(),
    Form: Object.assign(
      ({ children, ...rest }: ComponentProps<'form'>) => createElement('form', rest, children),
      { $$typeof: Symbol.for('react.forward_ref'), render: () => null },
    ),
    unstable_reset: vi.fn(),
  };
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
    renameInput: '',
    setRenameInput: vi.fn(),
    renameListInputRef: { current: null },

    isLoggedIn: false,
    isSharedServerList: false,
    handleGuestAction: vi.fn(),
    listFetcher: makeMockFetcher(),

    listToDelete: null,
    setListToDelete: vi.fn(),
    lists: [],
    userId: 'guest-1',
    guestLists: [],
    navigate: vi.fn(),

    isCreateListOpen: true,
    setIsCreateListOpen: vi.fn(),
    createListInputRef: { current: null },
    newListInput: 'Shopping',
    setNewListInput: vi.fn(),
    newListCategory: 'Personal',
    setNewListCategory: vi.fn(),
    customCategoryInput: '',
    setCustomCategoryInput: vi.fn(),

    listToEditCategory: null,
    setListToEditCategory: vi.fn(),
    editCategorySelection: '',
    setEditCategorySelection: vi.fn(),
    editCustomCategoryInput: '',
    setEditCustomCategoryInput: vi.fn(),
    editCategoryInputRef: { current: null },
    ...overrides,
  };
}

function renderDialogForm(overrides: Record<string, any> = {}) {
  const props = makeListDialogsProps(overrides);
  const tree = ListDialogs(props);
  const forms = findNodes(tree, (n) => n.type === 'form');
  return { props, tree, forms, form: forms[0] };
}

function submitDialogForm(overrides: Record<string, any>) {
  const ctx = renderDialogForm(overrides);
  const preventDefault = vi.fn();
  ctx.form.props.onSubmit({ preventDefault });
  return { ...ctx, preventDefault };
}

function toggleWishlistCheckbox(overrides: Record<string, any>, id: string, checked: boolean) {
  const props = makeListDialogsProps(overrides);
  const tree = ListDialogs(props);
  const [checkbox] = findNodes(tree, (n) => n.type === 'input' && n.props.id === id);
  checkbox.props.onChange({ target: { checked } });
  return props;
}

function expectSubmitButtonStyles(className: string) {
  expect(className).toContain('enabled:hover:bg-themeAccentTo');
  expect(className).toContain('disabled:opacity-50');
  expect(className).toContain('disabled:cursor-not-allowed');
}

describe('Create List dialog Enter-key submit and category persistence (#350)', () => {
  beforeEach(() => {
    storageState.raw = null;
    storageState.writes.length = 0;
  });

  afterEach(async () => {
    await env.DB.exec('DELETE FROM list_activity');
    await env.DB.exec('DELETE FROM todos');
    await env.DB.exec('DELETE FROM lists');
  });

  it("wraps Create List fields and buttons in <form onSubmit> with type='submit' only on Create List", () => {
    const { forms, form } = renderDialogForm({
      newListInput: 'Roadmap',
      newListCategory: 'Custom',
      customCategoryInput: 'Project Alpha',
    });
    expect(forms).toHaveLength(1);
    expect(typeof form.props.onSubmit).toBe('function');
    expect(
      findNodes(form, (n) => n.type === 'input' && n.props.id === 'create-list-name'),
    ).toHaveLength(1);
    expect(
      findNodes(form, (n) => n.type === 'input' && n.props.id === 'create-list-custom-category'),
    ).toHaveLength(1);

    const buttons = findNodes(form, (n) => n.type === 'button');
    const submitButtons = buttons.filter((b) => b.props.type === 'submit');
    const nonSubmitButtons = buttons.filter((b) => b.props.type !== 'submit');

    expect(submitButtons).toHaveLength(1);
    expect(nodeText(submitButtons[0]).trim()).toBe('Create List');
    expect(submitButtons[0].props.disabled).toBe(false);
    expectSubmitButtonStyles(submitButtons[0].props.className);
    expect(nonSubmitButtons.length).toBeGreaterThan(1);
    for (const btn of nonSubmitButtons) expect(btn.props.type).toBe('button');

    const { tree: blankTree } = renderDialogForm({ newListInput: '   ' });
    const [blankSubmit] = findNodes(
      blankTree,
      (n) => n.type === 'button' && n.props.type === 'submit',
    );
    expect(blankSubmit.props.disabled).toBe(true);
  });

  it('submits via form onSubmit with preset or custom category and ignores blank list names', () => {
    const blank = submitDialogForm({ newListInput: '   ' });
    expect(blank.preventDefault).toHaveBeenCalledTimes(1);
    expect(blank.props.handleGuestAction).not.toHaveBeenCalled();
    expect(blank.props.setIsCreateListOpen).not.toHaveBeenCalled();

    const custom = submitDialogForm({
      isLoggedIn: false,
      newListInput: '  Launch Plan  ',
      newListCategory: 'Custom',
      customCategoryInput: '  Project Alpha  ',
    });
    expect(custom.props.handleGuestAction).toHaveBeenCalledWith(
      'createList',
      expect.objectContaining({ name: 'Launch Plan', category: 'Project Alpha' }),
    );
    expect(custom.props.setIsCreateListOpen).toHaveBeenCalledWith(false);
    expect(custom.props.navigate).toHaveBeenCalledTimes(1);

    const signedIn = submitDialogForm({
      isLoggedIn: true,
      newListInput: '  Groceries  ',
      newListCategory: 'Shopping',
    });
    expect(signedIn.props.listFetcher.submit).toHaveBeenCalledWith(
      { intent: 'createList', listName: 'Groceries', category: 'Shopping' },
      { method: 'post' },
    );
    expect(signedIn.props.setIsCreateListOpen).toHaveBeenCalledWith(false);
  });

  it('auto-selects Wishlist category when enabling Wishlist Mode only if no category is chosen', () => {
    // 1. Create List: empty category -> auto-selects "Wishlist"
    const emptyCreate = toggleWishlistCheckbox(
      { newListCategory: '', customCategoryInput: '' },
      'create-list-wishlist',
      true,
    );
    expect(emptyCreate.setNewListCategory).toHaveBeenCalledWith('Wishlist');
    expect(emptyCreate.setCustomCategoryInput).toHaveBeenCalledWith('');

    // 2. Create List: Custom mode with blank input -> exits custom mode and selects "Wishlist"
    const blankCustom = toggleWishlistCheckbox(
      { newListCategory: 'Custom', customCategoryInput: '   ' },
      'create-list-wishlist',
      true,
    );
    expect(blankCustom.setNewListCategory).toHaveBeenCalledWith('Wishlist');
    expect(blankCustom.setCustomCategoryInput).toHaveBeenCalledWith('');

    // 3. Create List: existing custom tag "Birthday" -> preserved
    const customTag = toggleWishlistCheckbox(
      { newListCategory: 'Custom', customCategoryInput: 'Birthday' },
      'create-list-wishlist',
      true,
    );
    expect(customTag.setNewListCategory).not.toHaveBeenCalled();

    // 4. Create List: existing preset "Shopping" -> preserved; toggling OFF does not clear
    const presetOn = toggleWishlistCheckbox(
      { newListCategory: 'Shopping' },
      'create-list-wishlist',
      true,
    );
    expect(presetOn.setNewListCategory).not.toHaveBeenCalled();
    const presetOff = toggleWishlistCheckbox(
      { newListCategory: 'Shopping' },
      'create-list-wishlist',
      false,
    );
    expect(presetOff.setNewListCategory).not.toHaveBeenCalled();

    // 5. Edit List: empty category -> auto-selects "Wishlist"
    const emptyEdit = toggleWishlistCheckbox(
      {
        isCreateListOpen: false,
        listToEditCategory: { id: 'list-1', name: 'My List', category: null },
        editCategorySelection: '',
        editCustomCategoryInput: '',
      },
      'edit-list-wishlist',
      true,
    );
    expect(emptyEdit.setEditCategorySelection).toHaveBeenCalledWith('Wishlist');
    expect(emptyEdit.setEditCustomCategoryInput).toHaveBeenCalledWith('');

    // 6. Edit List: existing custom tag "Birthday" -> preserved
    const editCustom = toggleWishlistCheckbox(
      {
        isCreateListOpen: false,
        listToEditCategory: { id: 'list-1', name: 'My List', category: 'Birthday' },
        editCategorySelection: 'Custom',
        editCustomCategoryInput: 'Birthday',
      },
      'edit-list-wishlist',
      true,
    );
    expect(editCustom.setEditCategorySelection).not.toHaveBeenCalled();
  });

  it('Rename List dialog uses <form onSubmit>, disables Save Changes when blank, and submits trimmed name', () => {
    const blank = submitDialogForm({
      isCreateListOpen: false,
      listToRename: { id: 'list-1', name: 'Old Name' },
      renameInput: '   ',
    });
    expect(blank.forms).toHaveLength(1);
    const renameButtons = findNodes(blank.form, (n) => n.type === 'button');
    const saveButtons = renameButtons.filter((b) => b.props.type === 'submit');
    expect(saveButtons).toHaveLength(1);
    expect(nodeText(saveButtons[0]).trim()).toBe('Save Changes');
    expect(saveButtons[0].props.disabled).toBe(true);
    expectSubmitButtonStyles(saveButtons[0].props.className);
    expect(renameButtons.filter((b) => b.props.type === 'button')).toHaveLength(1);
    expect(blank.preventDefault).toHaveBeenCalledTimes(1);
    expect(blank.props.handleGuestAction).not.toHaveBeenCalled();
    expect(blank.props.listFetcher.submit).not.toHaveBeenCalled();
    expect(blank.props.setListToRename).not.toHaveBeenCalled();

    const guest = submitDialogForm({
      isCreateListOpen: false,
      isLoggedIn: false,
      isSharedServerList: false,
      listToRename: { id: 'list-1', name: 'Old Name' },
      renameInput: '  New Guest Name  ',
    });
    const [guestSaveBtn] = findNodes(
      guest.form,
      (n) => n.type === 'button' && n.props.type === 'submit',
    );
    expect(guestSaveBtn.props.disabled).toBe(false);
    expect(guest.props.handleGuestAction).toHaveBeenCalledWith('renameList', {
      listId: 'list-1',
      newName: 'New Guest Name',
    });
    expect(guest.props.setListToRename).toHaveBeenCalledWith(null);

    const signedIn = submitDialogForm({
      isCreateListOpen: false,
      isLoggedIn: true,
      listToRename: { id: 'list-2', name: 'Old Name' },
      renameInput: '  New Server Name  ',
    });
    expect(signedIn.props.listFetcher.submit).toHaveBeenCalledWith(
      { intent: 'renameList', listId: 'list-2', newName: 'New Server Name' },
      { method: 'post' },
    );
    expect(signedIn.props.setListToRename).toHaveBeenCalledWith(null);

    const sharedGuest = submitDialogForm({
      isCreateListOpen: false,
      isLoggedIn: false,
      isSharedServerList: true,
      listToRename: { id: 'list-shared', name: 'Old Shared Name' },
      renameInput: '  New Shared Name  ',
    });
    expect(sharedGuest.props.listFetcher.submit).toHaveBeenCalledWith(
      { intent: 'renameList', listId: 'list-shared', newName: 'New Shared Name' },
      { method: 'post' },
    );
    expect(sharedGuest.props.handleGuestAction).not.toHaveBeenCalled();
    expect(sharedGuest.props.setListToRename).toHaveBeenCalledWith(null);
  });

  it("Edit List Category dialog uses <form onSubmit> with type='submit' on Save Category and submits preset, custom, or empty", () => {
    const empty = submitDialogForm({
      isCreateListOpen: false,
      isLoggedIn: false,
      listToEditCategory: { id: 'list-1', name: 'Tasks', category: 'Work' },
      editCategorySelection: '',
      editCustomCategoryInput: '',
    });
    expect(empty.forms).toHaveLength(1);
    const buttons = findNodes(empty.form, (n) => n.type === 'button');
    const submitButtons = buttons.filter((b) => b.props.type === 'submit');
    const nonSubmitButtons = buttons.filter((b) => b.props.type !== 'submit');
    expect(submitButtons).toHaveLength(1);
    expect(nodeText(submitButtons[0]).trim()).toBe('Save Category');
    expect(submitButtons[0].props.disabled).toBeUndefined();
    expect(nonSubmitButtons.length).toBeGreaterThan(1);
    for (const btn of nonSubmitButtons) expect(btn.props.type).toBe('button');
    expect(empty.preventDefault).toHaveBeenCalledTimes(1);
    expect(empty.props.handleGuestAction).toHaveBeenCalledWith('updateListCategory', {
      id: 'list-1',
      category: '',
    });
    expect(empty.props.setListToEditCategory).toHaveBeenCalledWith(null);

    const custom = submitDialogForm({
      isCreateListOpen: false,
      isLoggedIn: false,
      listToEditCategory: { id: 'list-1', name: 'Tasks', category: null },
      editCategorySelection: 'Custom',
      editCustomCategoryInput: '  Special Project  ',
    });
    expect(
      findNodes(
        custom.form,
        (n) => n.type === 'input' && n.props.id === 'edit-list-custom-category',
      ),
    ).toHaveLength(1);
    expect(custom.props.handleGuestAction).toHaveBeenCalledWith('updateListCategory', {
      id: 'list-1',
      category: 'Special Project',
    });
    expect(custom.props.setListToEditCategory).toHaveBeenCalledWith(null);

    const signedIn = submitDialogForm({
      isCreateListOpen: false,
      isLoggedIn: true,
      listToEditCategory: { id: 'list-2', name: 'Tasks', category: null },
      editCategorySelection: 'Work',
      editCustomCategoryInput: '',
    });
    expect(signedIn.props.listFetcher.submit).toHaveBeenCalledWith(
      { intent: 'updateListCategory', listId: 'list-2', category: 'Work' },
      { method: 'post' },
    );
    expect(signedIn.props.setListToEditCategory).toHaveBeenCalledWith(null);
  });

  it('guest createList preserves preset and custom category and omits empty category', () => {
    const { handleGuestAction } = useGuestLists({
      isLoggedIn: false,
      userId: 'guest-user',
      serverLists: [],
      activeListId: undefined,
    });

    const parseSavedLists = (raw: string): Array<{ id: string; category?: string }> => {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        throw new Error('Expected saved guest lists to be an array');
      }
      return parsed.map((item) => {
        if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string') {
          throw new Error('Expected guest list entry with string id');
        }
        return {
          id: item.id,
          ...('category' in item && typeof item.category === 'string'
            ? { category: item.category }
            : {}),
        };
      });
    };

    handleGuestAction('createList', { id: 'list-preset', name: 'Work Tasks', category: 'Work' });
    let saved = parseSavedLists(storageState.raw!);
    expect(saved.find((l) => l.id === 'list-preset')?.category).toBe('Work');

    handleGuestAction('createList', {
      id: 'list-custom',
      name: 'Alpha Tasks',
      category: '  Project Alpha  ',
    });
    saved = parseSavedLists(storageState.raw!);
    expect(saved.find((l) => l.id === 'list-custom')?.category).toBe('Project Alpha');

    handleGuestAction('createList', { id: 'list-empty', name: 'Plain Tasks', category: '   ' });
    saved = parseSavedLists(storageState.raw!);
    const emptyList = saved.find((l) => l.id === 'list-empty');
    expect(emptyList).toBeDefined();
    expect('category' in emptyList!).toBe(false);
  });

  it('signed-in handleCreateList binds trimmed preset and custom category into D1 INSERT INTO lists', async () => {
    const makeCtx = (formData: FormData): ListActionContext => ({
      isLoggedIn: true,
      userId: 'user-350',
      email: 'user350@example.com',
      formData,
      db: env.DB,
      activeListId: '',
      intent: 'createList',
      hasOwnership: true,
      isCollaborative: false,
      activeShareMode: 'private',
      listOwnerId: 'user-350',
      todoManager: new TodoManager(env.DB, ''),
      env,
      scheduleActivityLog: () => {},
      request: new Request('http://localhost/'),
      waitUntil: () => {},
    });

    for (const [listName, rawCat, expectedName, expectedCat] of [
      ['Work List', '  Work  ', 'Work List', 'Work'],
      ['Alpha List', '  Project Alpha  ', 'Alpha List', 'Project Alpha'],
    ] as const) {
      const form = new FormData();
      form.append('listName', listName);
      form.append('category', rawCat);
      const res = await handleCreateList(makeCtx(form));
      expect(res.status).toBe(302);
      const id = res.headers.get('Location')!.replace('/', '');
      const row = await env.DB.prepare('SELECT name, category FROM lists WHERE id = ?')
        .bind(id)
        .first<Pick<ListRow, 'name' | 'category'>>();
      expect(row).toEqual({ name: expectedName, category: expectedCat });
    }
  });
});

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, expandJsxTree, findAll, findFirst } from './helpers/jsxTree';
import type { Todo } from '../backend/services/to-do-manager';
import type { SmartViewTask } from '../shared/smart-views';
import todoPageRaw from '../web/app/features/list/TodoPage.tsx?raw';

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
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] =
          typeof next === 'function' ? (next as (prev: T) => T)(hookStates[idx] as T) : next;
      };
      return [hookStates[idx] as T, setState] as const;
    },
    useRef: <T>(initial: T) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx] as { current: T };
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
    useSyncExternalStore: (
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => unknown,
    ) => getSnapshot(),
    useOptimistic: <T>(passthrough: T) => [passthrough, () => {}] as const,
    startTransition: (fn: () => void) => fn(),
    useContext: (ctx: { _currentValue?: unknown }) => ctx?._currentValue,
    createContext: <T>(defaultValue: T) => ({
      _currentValue: defaultValue,
      Provider: ({ children }: { children?: ReactNode }) => children,
    }),
  };
  react.default = react;

  const makeFetcher = () => ({
    state: 'idle',
    data: undefined,
    Form: 'form',
    submit: vi.fn(),
    load: vi.fn(),
  });

  const guestActionMock = vi.fn();

  return { react, jsxRuntime, resetHooks, beginRender, makeFetcher, guestActionMock };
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
  href: (path: string, params?: Record<string, string>) =>
    params?.id ? path.replace(':id', params.id) : path,
  Await: ({ children }: { children?: ReactNode }) => children,
  Link: 'a',
}));
vi.mock('../web/app/guest-context', () => ({
  GuestContext: {
    _currentValue: {
      isLoggedIn: false,
      canSetReminders: true,
      currentUserId: 'guest-user',
      listOwnerId: 'guest-user',
      onGuestAction: mocks.guestActionMock,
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
vi.mock('../web/app/components/WebModal', () => ({
  WebModal: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? { type: 'div', props: { 'data-testid': 'mock-web-modal', children }, key: null } : null,
}));

import {
  CHRISTMAS_SNOWFLAKES,
  CHRISTMAS_THEME_ID,
  DEFAULT_WEB_THEME,
  FESTIVE_ANIMATIONS_STORAGE_KEY,
  WINTER_NIGHT_PALETTE,
  resolveFestiveAnimationsEnabled,
  resolveWebTheme,
  shouldRunFestiveAnimations,
} from '../web/app/features/list/christmas-theme';
import {
  ChristmasSleighGlide,
  ChristmasSnowOverlay,
  ChristmasSnowman,
  ChristmasSparkleBurst,
  FrostSnowdriftTrim,
} from '../web/app/features/list/components/ChristmasDecorations';
import { ProfileModal } from '../web/app/features/list/components/ProfileModal';
import { WhatsNewModal } from '../web/app/features/list/components/WhatsNewModal';
import { Sidebar } from '../web/app/features/list/components/Sidebar';
import { TodoItem } from '../web/app/features/list/components/TodoItem';
import { SmartViewPanel } from '../web/app/features/list/components/SmartViewPanel';

function makeTodo(overrides: Partial<Todo> & { id: string }): Todo {
  return {
    listId: 'list-1',
    text: 'Wrap presents',
    completed: false,
    createdAt: 1000,
    priority: 'none',
    ...overrides,
  };
}

function makeSmartTask(overrides: Partial<SmartViewTask> & { id: string }): SmartViewTask {
  return {
    listId: 'list-1',
    listName: 'Holiday Prep',
    text: 'Bake gingerbread',
    completed: false,
    priority: 'none',
    createdAt: 1000,
    canEdit: true,
    ...overrides,
  };
}

describe("Web Christmas ('Winter Night') theme (#467)", () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.guestActionMock.mockReset();
  });

  it('gates festive animations on theme, toggle, prefers-reduced-motion, and document.hidden', () => {
    expect(resolveFestiveAnimationsEnabled(null)).toBe(true);
    expect(resolveFestiveAnimationsEnabled('true')).toBe(true);
    expect(resolveFestiveAnimationsEnabled('false')).toBe(false);

    expect(
      shouldRunFestiveAnimations({
        theme: CHRISTMAS_THEME_ID,
        festiveAnimationsEnabled: true,
        prefersReducedMotion: false,
        isDocumentHidden: false,
      }),
    ).toBe(true);

    expect(
      shouldRunFestiveAnimations({
        theme: 'midnight',
        festiveAnimationsEnabled: true,
        prefersReducedMotion: false,
      }),
    ).toBe(false);

    expect(
      shouldRunFestiveAnimations({
        theme: CHRISTMAS_THEME_ID,
        festiveAnimationsEnabled: false,
        prefersReducedMotion: false,
      }),
    ).toBe(false);

    expect(
      shouldRunFestiveAnimations({
        theme: CHRISTMAS_THEME_ID,
        festiveAnimationsEnabled: true,
        prefersReducedMotion: true,
      }),
    ).toBe(false);

    expect(
      shouldRunFestiveAnimations({
        theme: CHRISTMAS_THEME_ID,
        festiveAnimationsEnabled: true,
        prefersReducedMotion: false,
        isDocumentHidden: true,
      }),
    ).toBe(false);
  });

  it('renders falling snow overlay when active and pauses when document is hidden', () => {
    expect(ChristmasSnowOverlay({ active: false, paused: false })).toBeNull();

    const runningTree = ChristmasSnowOverlay({ active: true, paused: false });
    const runningOverlay = findFirst(
      runningTree,
      (el) => el.props['data-testid'] === 'christmas-snow-overlay',
    )!;
    expect(runningOverlay).toBeDefined();
    expect(String(runningOverlay.props.className)).toContain('pointer-events-none');
    expect(runningOverlay.props['data-paused']).toBe('false');

    const runningFlakes = findAll(runningTree, (el) => el.type === 'span');
    expect(runningFlakes).toHaveLength(CHRISTMAS_SNOWFLAKES.length);
    expect((runningFlakes[0].props.style as Record<string, unknown>).animationPlayState).toBe(
      'running',
    );

    const pausedTree = ChristmasSnowOverlay({ active: true, paused: true });
    const pausedOverlay = findFirst(
      pausedTree,
      (el) => el.props['data-testid'] === 'christmas-snow-overlay',
    )!;
    expect(pausedOverlay.props['data-paused']).toBe('true');
    const pausedFlakes = findAll(pausedTree, (el) => el.type === 'span');
    expect((pausedFlakes[0].props.style as Record<string, unknown>).animationPlayState).toBe(
      'paused',
    );
  });

  it('renders frost trim, sleigh glide (only when active), bouncing snowman, and check-off sparkles', () => {
    const trimTree = FrostSnowdriftTrim({});
    const trim = findFirst(trimTree, (el) => el.props['data-testid'] === 'christmas-frost-trim');
    expect(trim).toBeDefined();
    expect(String(trim!.props.className)).toContain('pointer-events-none');

    expect(ChristmasSleighGlide({ active: false })).toBeNull();
    const sleighTree = ChristmasSleighGlide({ active: true });
    const sleigh = findFirst(
      sleighTree,
      (el) => el.props['data-testid'] === 'christmas-sleigh-glide',
    );
    expect(sleigh).toBeDefined();
    expect(sleigh?.props['data-paused']).toBe('false');
    const runningSleighActor = findFirst(sleighTree, (el) =>
      String(el.props.className ?? '').includes('animate-christmas-sleigh-glide'),
    );
    expect((runningSleighActor!.props.style as Record<string, unknown>).animationPlayState).toBe(
      'running',
    );

    const pausedSleighTree = ChristmasSleighGlide({ active: true, paused: true });
    expect(
      findFirst(pausedSleighTree, (el) => el.props['data-testid'] === 'christmas-sleigh-glide')
        ?.props['data-paused'],
    ).toBe('true');
    const pausedSleighActor = findFirst(pausedSleighTree, (el) =>
      String(el.props.className ?? '').includes('animate-christmas-sleigh-glide'),
    );
    expect((pausedSleighActor!.props.style as Record<string, unknown>).animationPlayState).toBe(
      'paused',
    );

    const staticSnowman = ChristmasSnowman({ bounceSeq: 0, animate: true });
    expect(
      findFirst(staticSnowman, (el) => el.props['data-testid'] === 'christmas-snowman')?.props[
        'data-bouncing'
      ],
    ).toBe('false');

    const bouncingSnowman = ChristmasSnowman({ bounceSeq: 2, animate: true });
    const bouncingEl = findFirst(
      bouncingSnowman,
      (el) => el.props['data-testid'] === 'christmas-snowman',
    )!;
    expect(bouncingEl.props['data-bouncing']).toBe('true');
    expect(
      findFirst(bouncingSnowman, (el) =>
        String(el.props.className ?? '').includes('animate-christmas-snowman-bounce'),
      ),
    ).toBeDefined();

    const gatedSnowman = ChristmasSnowman({ bounceSeq: 2, animate: false });
    expect(
      findFirst(gatedSnowman, (el) => el.props['data-testid'] === 'christmas-snowman')?.props[
        'data-bouncing'
      ],
    ).toBe('false');

    const sparkleTree = ChristmasSparkleBurst();
    const sparkleSvgs = findAll(sparkleTree, (el) => el.type === 'svg');
    expect(sparkleSvgs).toHaveLength(4);
  });

  it('renders Christmas theme picker and Festive animations toggle in ProfileModal', () => {
    const changeTheme = vi.fn();
    const setFestiveAnimationsEnabled = vi.fn();
    const baseProps = {
      isProfileOpen: true,
      requestCloseProfile: vi.fn(),
      profileLabel: { primary: 'Guest', secondary: 'Unsaved', initials: 'G' },
      displayNameInput: '',
      setDisplayNameInput: vi.fn(),
      email: '',
      userId: 'guest-user',
      showToast: vi.fn(),
      pendingNameSuggestion: null,
      acceptNameSuggestion: vi.fn(),
      dismissNameSuggestion: vi.fn(),
      isLoggedIn: false,
      homeTimeZoneInput: 'UTC',
      setHomeTimeZoneInput: vi.fn(),
      timeZoneOptions: ['UTC'],
      browserTimeZone: 'UTC',
      stats: { totalLists: 1, totalTasks: 2, completedTasks: 1 },
      changeTheme,
      emailEnabled: false,
      setEmailEnabled: vi.fn(),
      smsEnabled: false,
      setSmsEnabled: vi.fn(),
      phoneInput: '',
      setPhoneInput: vi.fn(),
      phoneCarrier: '',
      setPhoneCarrier: vi.fn(),
      discordEnabled: false,
      setDiscordEnabled: vi.fn(),
      discordInput: '',
      setDiscordInput: vi.fn(),
      handleSaveSettings: () => true,
      setIsProfileOpen: vi.fn(),
      setIsChangelogOpenedManually: vi.fn(),
      handleExportData: vi.fn(),
      handleExportCompletionsCsv: vi.fn(),
      smartQuickAddEnabled: true,
      setSmartQuickAddEnabled: vi.fn(),
      festiveAnimationsEnabled: true,
      setFestiveAnimationsEnabled,
      prefersReducedMotion: false,
    };

    const renderProfile = (overrides: { theme: string; prefersReducedMotion?: boolean }) =>
      expandJsxTree(ProfileModal({ ...baseProps, initialCategory: 'appearance', ...overrides }));
    const midnightTree = renderProfile({ theme: 'midnight' });
    const christmasBtn = findFirst(
      midnightTree,
      (el) => el.type === 'button' && el.props['data-testid'] === 'theme-option-christmas',
    )!;
    expect(christmasBtn).toBeDefined();
    expect(collectText(christmasBtn)).toContain('Christmas');
    expect(
      findFirst(midnightTree, (el) => el.props['data-testid'] === 'festive-animations-toggle'),
    ).toBeNull();
    (christmasBtn.props.onClick as () => void)();
    expect(changeTheme).toHaveBeenCalledWith('christmas');

    mocks.beginRender();
    const christmasTree = renderProfile({ theme: 'christmas' });
    const toggle = findFirst(
      christmasTree,
      (el) => el.props['data-testid'] === 'festive-animations-toggle',
    )!;
    expect(toggle.props['aria-checked']).toBe(true);
    (toggle.props.onClick as () => void)();
    expect(setFestiveAnimationsEnabled).toHaveBeenCalledWith(false);

    mocks.beginRender();
    const reducedTree = renderProfile({ theme: 'christmas', prefersReducedMotion: true });
    expect(collectText(reducedTree)).toContain('OS Reduce Motion is enabled');
  });

  it('shows one-tap Enable Christmas Theme CTA and active badge in WhatsNewModal', () => {
    const onEnableChristmasTheme = vi.fn();
    const inactiveTree = WhatsNewModal({
      isChangelogOpen: true,
      handleCloseChangelog: vi.fn(),
      isChristmasTheme: false,
      onEnableChristmasTheme,
    });
    const enableBtn = findFirst(
      inactiveTree,
      (el) => el.type === 'button' && el.props['data-testid'] === 'whats-new-enable-christmas',
    )!;
    expect(enableBtn).toBeDefined();
    expect(collectText(enableBtn)).toContain('Enable Christmas Theme');
    (enableBtn.props.onClick as () => void)();
    expect(onEnableChristmasTheme).toHaveBeenCalledTimes(1);

    const activeTree = WhatsNewModal({
      isChangelogOpen: true,
      handleCloseChangelog: vi.fn(),
      isChristmasTheme: true,
      onEnableChristmasTheme,
    });
    expect(
      findFirst(activeTree, (el) => el.props['data-testid'] === 'whats-new-enable-christmas'),
    ).toBeNull();
    const activeBadge = findFirst(
      activeTree,
      (el) => el.props['data-testid'] === 'whats-new-christmas-active',
    )!;
    expect(activeBadge).toBeDefined();
    expect(collectText(activeBadge)).toContain('Christmas Theme Active');
  });

  it('renders frosted sidebar decorations in Sidebar when Christmas theme is active', () => {
    const tree = Sidebar({
      isSidebarOpen: false,
      setIsSidebarOpen: vi.fn(),
      isCreatingList: false,
      lists: [],
      activeListId: 'list-1',
      userId: 'guest-user',
      pendingDeleteRequests: [],
      setListToDelete: vi.fn(),
      setListToRename: vi.fn(),
      setRenameInput: vi.fn(),
      settingsFetcher: mocks.makeFetcher() as never,
      setIsCreateListOpen: vi.fn(),
      isLoggedIn: false,
      profileLabel: { primary: 'Guest', secondary: 'Unsaved', initials: 'G' },
      setIsProfileOpen: vi.fn(),
      isChristmasTheme: true,
      festiveAnimationsActive: true,
      snowmanBounceSeq: 1,
    });

    const aside = findFirst(tree, (el) => el.type === 'aside')!;
    expect(String(aside.props.className)).toContain('backdrop-blur-md');
    expect(findFirst(tree, (el) => el.type === FrostSnowdriftTrim)).toBeDefined();
    expect(findFirst(tree, (el) => el.type === ChristmasSleighGlide)?.props.active).toBe(true);
    const snowman = findFirst(tree, (el) => el.type === ChristmasSnowman)!;
    expect(snowman.props.bounceSeq).toBe(1);
    expect(snowman.props.animate).toBe(true);
  });

  it('triggers check-off sparkle burst and celebrate callback in TodoItem and SmartViewPanel only when enabled', () => {
    const onCelebrate = vi.fn();
    const todo = makeTodo({ id: 't-1', completed: false });

    const renderTodo = (festiveSparklesEnabled: boolean) => {
      mocks.beginRender();
      return TodoItem({
        todo,
        festiveSparklesEnabled,
        onFestiveCelebrate: onCelebrate,
      });
    };

    const firstTree = renderTodo(true);
    expect(findFirst(firstTree, (el) => el.type === ChristmasSparkleBurst)).toBeNull();

    const form = findFirst(
      firstTree,
      (el) => el.type === 'form' && typeof el.props.onSubmit === 'function',
    )!;
    (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault: vi.fn(),
    });
    expect(onCelebrate).toHaveBeenCalledTimes(1);

    const afterCheckTree = renderTodo(true);
    expect(findFirst(afterCheckTree, (el) => el.type === ChristmasSparkleBurst)).toBeDefined();

    // When festiveSparklesEnabled is false, no sparkle burst is rendered
    mocks.resetHooks();
    const disabledTree = renderTodo(false);
    const disabledForm = findFirst(
      disabledTree,
      (el) => el.type === 'form' && typeof el.props.onSubmit === 'function',
    )!;
    (disabledForm.props.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault: vi.fn(),
    });
    const afterDisabledTree = renderTodo(false);
    expect(findFirst(afterDisabledTree, (el) => el.type === ChristmasSparkleBurst)).toBeNull();

    // SmartViewPanel check-off sparkle
    mocks.resetHooks();
    const smartTask = makeSmartTask({ id: 'sv-1', completed: false });
    const onToggleComplete = vi.fn();
    mocks.beginRender();
    const svInitial = SmartViewPanel({
      kind: 'today',
      tasks: [smartTask],
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete,
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
      festiveSparklesEnabled: true,
    });
    expect(findFirst(svInitial, (el) => el.type === ChristmasSparkleBurst)).toBeNull();

    const checkBtn = findFirst(
      svInitial,
      (el) => el.type === 'button' && el.props['aria-label'] === 'Mark "Bake gingerbread" complete',
    )!;
    (checkBtn.props.onClick as () => void)();
    expect(onToggleComplete).toHaveBeenCalledWith(smartTask);

    mocks.beginRender();
    const svAfter = SmartViewPanel({
      kind: 'today',
      tasks: [smartTask],
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete,
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
      festiveSparklesEnabled: true,
    });
    expect(findFirst(svAfter, (el) => el.type === ChristmasSparkleBurst)).toBeDefined();
  });

  it('wires Winter Night palette, animation classes, and localStorage persistence keys', () => {
    expect(WINTER_NIGHT_PALETTE).toEqual({
      background: '#09141C',
      card: '#122533',
      icyBorder: 'rgba(186, 230, 253, 0.16)',
      accentPrimary: '#E11D48',
      accentSecondary: '#DC2626',
      success: '#16A34A',
      gold: '#F59E0B',
    });

    expect(DEFAULT_WEB_THEME).toBe(CHRISTMAS_THEME_ID);
    expect(resolveWebTheme(null)).toBe(CHRISTMAS_THEME_ID);
    expect(resolveWebTheme(undefined)).toBe(CHRISTMAS_THEME_ID);
    expect(resolveWebTheme('')).toBe(CHRISTMAS_THEME_ID);
    expect(resolveWebTheme('midnight')).toBe('midnight');
    expect(resolveWebTheme('emerald')).toBe('emerald');

    expect(todoPageRaw).toMatch(/useStoredValue\(['"]synx_theme['"]\)/);
    expect(todoPageRaw).toContain('resolveWebTheme(');
    expect(FESTIVE_ANIMATIONS_STORAGE_KEY).toBe('synx_festive_animations');
    expect(todoPageRaw).toContain('FESTIVE_ANIMATIONS_STORAGE_KEY');
    expect(todoPageRaw).toContain('ChristmasSnowOverlay');
    expect(todoPageRaw).toContain('FrostSnowdriftTrim');
    expect(todoPageRaw).toContain('usePrefersReducedMotion');
    expect(todoPageRaw).toContain('useDocumentHidden');

    const snowTree = ChristmasSnowOverlay({ active: true, paused: false });
    expect(
      findFirst(snowTree, (el) =>
        String(el.props.className ?? '').includes('animate-christmas-snow-fall'),
      ),
    ).toBeDefined();
    const sleighTree = ChristmasSleighGlide({ active: true });
    expect(
      findFirst(sleighTree, (el) =>
        String(el.props.className ?? '').includes('animate-christmas-sleigh-glide'),
      ),
    ).toBeDefined();
    const sparkleTree = ChristmasSparkleBurst();
    expect(
      findFirst(sparkleTree, (el) =>
        String(el.props.className ?? '').includes('animate-christmas-sparkle-burst'),
      ),
    ).toBeDefined();
  });
});

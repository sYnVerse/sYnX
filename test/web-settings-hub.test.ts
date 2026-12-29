import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, expandJsxTree, findAll, findFirst } from './helpers/jsxTree';
import {
  SETTINGS_CATEGORIES,
  parseSettingsCategoryParam,
} from '../web/app/features/list/components/settings/types';

const mocks = vi.hoisted(() => {
  const hookState: unknown[] = [];
  const effectDeps: (readonly unknown[] | undefined)[] = [];
  let pendingEffects: (() => void)[] = [];
  let hookIdx = 0;

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    Suspense: ({ children }: { children?: unknown }) => children ?? null,
    useState: (initial: unknown) => {
      const idx = hookIdx++;
      if (!(idx in hookState)) {
        hookState[idx] =
          typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
      }
      const setState = (next: unknown) => {
        hookState[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [hookState[idx]]) : next;
      };
      return [hookState[idx], setState] as const;
    },
    useEffect: (effect: () => void, deps?: readonly unknown[]) => {
      const idx = hookIdx++;
      const prevDeps = effectDeps[idx];
      const changed =
        !deps ||
        !prevDeps ||
        deps.length !== prevDeps.length ||
        deps.some((dep, i) => !Object.is(dep, prevDeps[i]));
      if (changed) {
        effectDeps[idx] = deps;
        pendingEffects.push(effect);
      }
    },
  };
  react.default = react;

  return {
    jsxRuntime,
    react,
    resetHooks: () => {
      hookState.length = 0;
      effectDeps.length = 0;
      pendingEffects = [];
      hookIdx = 0;
    },
    beginRender: () => {
      hookIdx = 0;
      pendingEffects = [];
    },
    flushEffects: () => {
      const effects = pendingEffects;
      pendingEffects = [];
      for (const effect of effects) effect();
    },
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('react-router', () => ({
  Await: () => null,
  href: (path: string) => path,
}));
vi.mock('~/components/WebModal', () => ({
  WebModal: ({ children }: { children?: unknown }) => ({ type: 'WebModal', props: { children } }),
}));
vi.mock('~/components/SignOutConfirmModal', () => ({
  SignOutConfirmModal: () => null,
  useSignOutConfirm: () => ({
    pendingSignOut: null,
    handleSignOutSubmit: vi.fn(),
    cancelSignOut: vi.fn(),
    confirmSignOut: vi.fn(),
  }),
}));
vi.mock('~/components/profile-avatar', () => ({
  ProfileAvatar: () => null,
}));
vi.mock('~/profile-label', () => ({
  getProfileLabel: ({ email, displayName }: { email: string; displayName?: string }) => ({
    primary: displayName || email || 'User',
    secondary: email,
    initials: 'U',
  }),
}));
vi.mock('../web/app/features/list/components/GoogleTasksSettingsCard', () => ({
  GoogleTasksSettingsCard: function GoogleTasksSettingsCard() {
    return { type: 'div', props: { 'data-testid': 'google-tasks-card' } };
  },
}));

import { ProfileModal } from '../web/app/features/list/components/ProfileModal';

function makeBaseProps() {
  return {
    isProfileOpen: true,
    requestCloseProfile: vi.fn(),
    profileLabel: { primary: 'Chris', secondary: 'chris@example.com', initials: 'C' },
    displayNameInput: 'Chris',
    setDisplayNameInput: vi.fn(),
    email: 'chris@example.com',
    userId: 'user-1',
    showToast: vi.fn(),
    pendingNameSuggestion: null,
    acceptNameSuggestion: vi.fn(),
    dismissNameSuggestion: vi.fn(),
    isLoggedIn: true,
    homeTimeZoneInput: 'America/Los_Angeles',
    setHomeTimeZoneInput: vi.fn(),
    timeZoneOptions: ['America/Los_Angeles'],
    browserTimeZone: 'America/Los_Angeles',
    stats: { totalLists: 2, totalTasks: 5, completedTasks: 3 },
    theme: 'midnight',
    changeTheme: vi.fn(),
    emailEnabled: true,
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
    archiveSuggestionsEnabled: true,
    setArchiveSuggestionsEnabled: vi.fn(),
    onOpenKeyboardShortcuts: vi.fn(),
    onOpenTimeInsights: vi.fn(),
  };
}

describe('Web Settings categorized hub (#569)', () => {
  beforeEach(() => {
    mocks.resetHooks();
  });

  it('parses deep-link settings query params including google-tasks -> integrations', () => {
    expect(parseSettingsCategoryParam('google-tasks')).toBe('integrations');
    expect(parseSettingsCategoryParam('mcp')).toBe('integrations');
    expect(parseSettingsCategoryParam('privacy')).toBe('about');
    expect(parseSettingsCategoryParam('appearance')).toBe('appearance');
    expect(parseSettingsCategoryParam('TASKS')).toBe('tasks');
    expect(parseSettingsCategoryParam('notifications')).toBe('notifications');
    expect(parseSettingsCategoryParam('account')).toBe('account');
    expect(parseSettingsCategoryParam('about')).toBe('about');
    expect(parseSettingsCategoryParam('unknown')).toBeNull();
    expect(parseSettingsCategoryParam(null)).toBeNull();
  });

  it('renders all 6 category nav items and switches focused content across categories', () => {
    const props = makeBaseProps();
    const render = () => {
      mocks.beginRender();
      return expandJsxTree(ProfileModal(props));
    };

    let tree = render();
    const navBtns = findAll(
      tree,
      (el) =>
        el.type === 'button' &&
        typeof el.props['data-testid'] === 'string' &&
        el.props['data-testid'].startsWith('settings-nav-'),
    );
    expect(navBtns).toHaveLength(SETTINGS_CATEGORIES.length);
    expect(
      findFirst(tree, (el) => el.props['data-testid'] === 'settings-section-account'),
    ).not.toBeNull();
    expect(
      findFirst(tree, (el) => el.props['data-testid'] === 'settings-section-integrations'),
    ).toBeNull();

    // Switch to Integrations -> shows MCP & Google Tasks
    const invokeClick = (node: { props: Record<string, unknown> }) => {
      const fn = node.props.onClick;
      if (typeof fn !== 'function') throw new Error('Expected onClick to be a function');
      Reflect.apply(fn, undefined, []);
    };
    const intBtn = findFirst(
      tree,
      (el) => el.props['data-testid'] === 'settings-nav-integrations',
    )!;
    invokeClick(intBtn);
    tree = render();
    expect(findFirst(tree, (el) => el.props['data-testid'] === 'mcp-settings-card')).not.toBeNull();
    expect(
      findFirst(tree, (el) => el.props['data-testid'] === 'settings-mobile-back'),
    ).not.toBeNull();

    // Clicking Back returns narrow viewport to hub list
    const backBtn = findFirst(tree, (el) => el.props['data-testid'] === 'settings-mobile-back')!;
    invokeClick(backBtn);
    tree = render();
    expect(findFirst(tree, (el) => el.props['data-testid'] === 'settings-mobile-back')).toBeNull();

    // Switch to About -> shows Privacy Policy link & What's new button
    const aboutBtn = findFirst(tree, (el) => el.props['data-testid'] === 'settings-nav-about')!;
    invokeClick(aboutBtn);
    tree = render();
    expect(findFirst(tree, (el) => el.type === 'a' && el.props.href === '/privacy')).not.toBeNull();
    expect(collectText(tree)).toContain("What's new?");
  });

  it('opens directly to Integrations when initialCategory is integrations (/?settings=google-tasks)', () => {
    mocks.beginRender();
    const tree = expandJsxTree(
      ProfileModal({ ...makeBaseProps(), initialCategory: 'integrations' }),
    );
    expect(
      findFirst(tree, (el) => el.props['data-testid'] === 'settings-section-integrations'),
    ).not.toBeNull();
    expect(findFirst(tree, (el) => el.props['data-testid'] === 'mcp-settings-card')).not.toBeNull();
    expect(
      findFirst(tree, (el) => el.props['data-testid'] === 'settings-mobile-back'),
    ).not.toBeNull();
  });

  it('saves from Account when signed in without breaking Notifications save', () => {
    const handleSaveSettings = vi.fn(() => true);
    const props = { ...makeBaseProps(), handleSaveSettings };
    const render = (overrides: Record<string, unknown> = {}) => {
      mocks.beginRender();
      return expandJsxTree(ProfileModal({ ...props, ...overrides }));
    };

    // Signed-in Account section exposes a save button wired to handleSaveSettings
    let tree = render();
    const invokeClick = (node: { props: Record<string, unknown> }) => {
      const fn = node.props.onClick;
      if (typeof fn !== 'function') throw new Error('Expected onClick to be a function');
      Reflect.apply(fn, undefined, []);
    };
    const accountSaveBtn = findFirst(
      tree,
      (el) => el.type === 'button' && el.props['data-testid'] === 'account-save-btn',
    );
    expect(accountSaveBtn).not.toBeNull();
    invokeClick(accountSaveBtn!);
    expect(handleSaveSettings).toHaveBeenCalledTimes(1);

    // Notifications section keeps its Save Preferences button wired to handleSaveSettings
    const notifNavBtn = findFirst(
      tree,
      (el) => el.props['data-testid'] === 'settings-nav-notifications',
    )!;
    invokeClick(notifNavBtn);
    tree = render();
    const notifSaveBtn = findFirst(
      tree,
      (el) => el.type === 'button' && collectText(el).includes('Save Preferences'),
    );
    expect(notifSaveBtn).not.toBeNull();
    invokeClick(notifSaveBtn!);
    expect(handleSaveSettings).toHaveBeenCalledTimes(2);

    // Guest Account section hides the save button
    mocks.resetHooks();
    const guestTree = render({ isLoggedIn: false });
    expect(
      findFirst(
        guestTree,
        (el) => el.type === 'button' && el.props['data-testid'] === 'account-save-btn',
      ),
    ).toBeNull();
  });

  it('clears deep-linked initialCategory so later opens start at Account hub', () => {
    let initialCategory: 'integrations' | undefined = 'integrations';
    const onInitialCategoryApplied = vi.fn(() => {
      initialCategory = undefined;
    });
    const render = () => {
      mocks.beginRender();
      const tree = expandJsxTree(
        ProfileModal({ ...makeBaseProps(), initialCategory, onInitialCategoryApplied }),
      );
      mocks.flushEffects();
      return tree;
    };

    // Deep-link mount opens Integrations detail and schedules clearing the deep link
    let tree = render();
    expect(
      findFirst(tree, (el) => el.props['data-testid'] === 'settings-section-integrations'),
    ).not.toBeNull();
    expect(
      findFirst(tree, (el) => el.props['data-testid'] === 'settings-mobile-back'),
    ).not.toBeNull();
    expect(onInitialCategoryApplied).toHaveBeenCalledTimes(1);
    expect(initialCategory).toBeUndefined();

    // Re-rendering after clearing keeps Integrations open for this session
    tree = render();
    expect(
      findFirst(tree, (el) => el.props['data-testid'] === 'settings-section-integrations'),
    ).not.toBeNull();
    expect(
      findFirst(tree, (el) => el.props['data-testid'] === 'settings-mobile-back'),
    ).not.toBeNull();
    expect(onInitialCategoryApplied).toHaveBeenCalledTimes(1);

    // Next normal open after closing/unmounting starts on Account hub without detail Back button
    mocks.resetHooks();
    tree = render();
    expect(
      findFirst(tree, (el) => el.props['data-testid'] === 'settings-section-account'),
    ).not.toBeNull();
    expect(findFirst(tree, (el) => el.props['data-testid'] === 'settings-mobile-back')).toBeNull();
  });

  it('adds aria-labels on category and narrow Back buttons keeping aria-current', () => {
    mocks.beginRender();
    const tree = expandJsxTree(
      ProfileModal({ ...makeBaseProps(), initialCategory: 'integrations' }),
    );

    const backBtn = findFirst(tree, (el) => el.props['data-testid'] === 'settings-mobile-back');
    expect(backBtn?.props['aria-label']).toBe('Back to settings categories');

    for (const category of SETTINGS_CATEGORIES) {
      const btn = findFirst(
        tree,
        (el) => el.props['data-testid'] === `settings-nav-${category.id}`,
      );
      expect(btn?.props['aria-label']).toBe(`${category.label}: ${category.description}`);
      expect(btn?.props['aria-current']).toBe(category.id === 'integrations' ? 'page' : undefined);
    }
  });
});

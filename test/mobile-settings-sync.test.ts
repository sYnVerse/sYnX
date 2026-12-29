import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    writable: true,
    configurable: true,
  });
  type HookState = {
    hooks: any[];
    effects: { deps?: any[]; cleanup?: () => void; fn: () => void | (() => void) }[];
  };
  const instances = new Map<string, HookState>();
  let currentPath = 'root';
  let hookIdx = 0;
  const pendingEffects: { path: string; idx: number }[] = [];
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
    rootRenderFn?.();
  }

  const isInitializer = <T>(value: T | (() => T)): value is () => T =>
    typeof value === 'function';
  const isUpdater = <T>(value: T | ((prev: T) => T)): value is (prev: T) => T =>
    typeof value === 'function';

  function hookUseState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = isInitializer(initial) ? initial() : initial;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev: T = inst.hooks[idx];
      const val = isUpdater(next) ? next(prev) : next;
      if (!Object.is(prev, val)) {
        inst.hooks[idx] = val;
        scheduleRender();
      }
    };
    return [inst.hooks[idx], setState];
  }

  function hookUseRef<T>(initial: T): { current: T } {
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

  function hookUseCallback<T extends (...args: any[]) => any>(fn: T, deps: any[]): T {
    return hookUseMemo(() => fn, deps);
  }

  function hookUseEffect(fn: () => void | (() => void), deps?: any[]) {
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

  function flushEffects() {
    for (let guard = 0; guard < 15 && pendingEffects.length > 0; guard++) {
      const batch = pendingEffects.splice(0, pendingEffects.length);
      for (const { path, idx } of batch) {
        const inst = instances.get(path);
        const eff = inst?.effects[idx];
        if (!eff) continue;
        eff.cleanup?.();
        const cleanup = eff.fn();
        eff.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
      }
    }
  }

  const reactMock: Record<string, unknown> = {
    useState: hookUseState,
    useRef: hookUseRef,
    useMemo: hookUseMemo,
    useCallback: hookUseCallback,
    useEffect: hookUseEffect,
  };
  reactMock.default = reactMock;

  function renderHook<T>(fn: () => T) {
    let latest!: T;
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
          currentPath = 'root';
          hookIdx = 0;
          latest = fn();
          flushEffects();
        } while (rerenderQueued);
      } finally {
        rendering = false;
      }
    };
    rootRenderFn = render;
    render();
    return {
      get current(): T {
        return latest;
      },
      rerender: render,
      unmount: () => {
        for (const inst of instances.values()) {
          for (const eff of inst.effects) {
            eff?.cleanup?.();
          }
        }
        instances.clear();
        pendingEffects.length = 0;
        rootRenderFn = null;
      },
    };
  }

  return { reactMock, renderHook, scheduleRender };
});

const mocks = vi.hoisted(() => ({
  snoozeMinutes: 10,
  updateSnoozeMinutesPreference: vi.fn(async (minutes: number) => minutes),
  setSnoozeMinutesLocal: vi.fn(async (minutes: number | null) => minutes ?? 10),
  setArchiveSuggestionsEnabledLocal: vi.fn(async () => {}),
  callMobileApi: vi.fn(),
  showError: vi.fn(),
  showSuccess: vi.fn(),
  appStateListeners: [] as Array<(state: string) => void>,
}));

vi.mock('react', () => harness.reactMock);
vi.mock('../node_modules/react', () => harness.reactMock);
vi.mock('../node_modules/react/index.js', () => harness.reactMock);
vi.mock('react-native', () => ({
  Linking: { openSettings: vi.fn(async () => {}) },
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn((_ev: string, cb: (state: string) => void) => {
      mocks.appStateListeners.push(cb);
      return {
        remove: vi.fn(() => {
          mocks.appStateListeners = mocks.appStateListeners.filter((l) => l !== cb);
        }),
      };
    }),
  },
}));
vi.mock('../node_modules/react-native', () => ({
  Linking: { openSettings: vi.fn(async () => {}) },
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn((_ev: string, cb: (state: string) => void) => {
      mocks.appStateListeners.push(cb);
      return { remove: vi.fn() };
    }),
  },
}));
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
}));
vi.mock('../node_modules/expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/notifications', () => ({
  getPushPermissionStatus: vi.fn(async () => 'granted'),
  hasStoredPushToken: vi.fn(async () => true),
  isPushDisabledByUser: vi.fn(async () => false),
  setPushDisabledByUser: vi.fn(async () => {}),
  registerPushTokenIfPermitted: vi.fn(async () => null),
  requestAndRegisterPush: vi.fn(async () => null),
  unregisterPushToken: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/snoozePreferences', () => ({
  useSnoozePreferences: () => ({ snoozeMinutes: mocks.snoozeMinutes }),
  updateSnoozeMinutesPreference: mocks.updateSnoozeMinutesPreference,
  setSnoozeMinutesLocal: mocks.setSnoozeMinutesLocal,
}));
vi.mock('../mobile/src/services/archivePreferences', () => ({
  setArchiveSuggestionsEnabledLocal: mocks.setArchiveSuggestionsEnabledLocal,
}));
vi.mock('../mobile/src/services/timeZoneSync', () => ({
  getKnownHomeTimeZone: () => null,
}));
vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: mocks.callMobileApi,
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showError: mocks.showError,
    showSuccess: mocks.showSuccess,
  }),
}));
vi.mock('../mobile/src/utils/appAlert', () => ({
  showAppAlert: vi.fn(),
}));

import { useNotificationsSettings } from '../mobile/src/hooks/settings/useNotificationsSettings';
import { useSettingsHubSync } from '../mobile/src/hooks/settings/useSettingsHubSync';
import { notifyUserSettingsChanged } from '../mobile/src/services/userSettingsSync';

const EMPTY_CHANNELS = {
  emailEnabled: false,
  smsEnabled: false,
  phoneNumber: '',
  phoneCarrier: '',
  discordWebhookUrl: '',
};

describe('useNotificationsSettings custom snooze remote sync (#572)', () => {
  beforeEach(() => {
    mocks.snoozeMinutes = 10;
    mocks.appStateListeners = [];
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('tracks later remote snooze values when the user is not editing the custom field', () => {
    const hook = harness.renderHook(() =>
      useNotificationsSettings({
        initialChannels: EMPTY_CHANNELS,
        channelsLoaded: true,
        onSaveChannels: async () => true,
        triggerImpact: () => {},
      }),
    );

    expect(hook.current.customSnoozeInput).toBe('');

    // Preset (10) -> custom (25) updates the custom input text.
    mocks.snoozeMinutes = 25;
    hook.rerender();
    expect(hook.current.customSnoozeInput).toBe('25');

    // Custom (25) -> custom (40) updates to the latest remote value.
    mocks.snoozeMinutes = 40;
    hook.rerender();
    expect(hook.current.customSnoozeInput).toBe('40');

    // Custom (40) -> preset (15) clears the custom input text.
    mocks.snoozeMinutes = 15;
    hook.rerender();
    expect(hook.current.customSnoozeInput).toBe('');

    hook.unmount();
  });

  it('does not overwrite the custom snooze input while the user is editing it', () => {
    const hook = harness.renderHook(() =>
      useNotificationsSettings({
        initialChannels: EMPTY_CHANNELS,
        channelsLoaded: true,
        onSaveChannels: async () => true,
        triggerImpact: () => {},
      }),
    );

    hook.current.handleChangeCustomSnoozeInput('77');
    expect(hook.current.customSnoozeInput).toBe('77');

    // Remote changes while user has an unapplied draft must leave the draft intact.
    mocks.snoozeMinutes = 25;
    hook.rerender();
    expect(hook.current.customSnoozeInput).toBe('77');

    mocks.snoozeMinutes = 45;
    hook.rerender();
    expect(hook.current.customSnoozeInput).toBe('77');

    hook.unmount();
  });
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

describe('useSettingsHubSync dirty guards and stale response cancellation (#572)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('skips writing remote snooze locally and skips onLoadedClean while the form is dirty', async () => {
    const isDirtyRef = { current: true };
    const onLoadedClean = vi.fn();
    const refreshHubPermissionSummaries = vi.fn(async () => {});

    mocks.callMobileApi.mockResolvedValueOnce({
      data: {
        settings: {
          displayNameSet: true,
          displayName: 'Remote Name',
          snoozeMinutes: 45,
          emailEnabled: true,
          smsEnabled: false,
          phoneNumber: '',
          phoneCarrier: '',
          discordWebhookUrl: '',
        },
      },
    });

    const hook = harness.renderHook(() =>
      useSettingsHubSync({
        userId: 'user-dirty',
        isDirtyRef,
        onLoadedClean,
        refreshHubPermissionSummaries,
        showError: mocks.showError,
      }),
    );

    await flushMicrotasks();
    expect(mocks.setSnoozeMinutesLocal).not.toHaveBeenCalled();
    expect(onLoadedClean).not.toHaveBeenCalled();

    // Once the form is clean, remote snooze is written locally and onLoadedClean fires.
    isDirtyRef.current = false;
    mocks.callMobileApi.mockResolvedValueOnce({
      data: {
        settings: {
          displayNameSet: true,
          displayName: 'Remote Name',
          snoozeMinutes: 30,
          emailEnabled: true,
          smsEnabled: false,
          phoneNumber: '',
          phoneCarrier: '',
          discordWebhookUrl: '',
        },
      },
    });
    notifyUserSettingsChanged('notifications');
    await flushMicrotasks();

    expect(mocks.setSnoozeMinutesLocal).toHaveBeenCalledWith(30);
    expect(onLoadedClean).toHaveBeenCalledTimes(1);

    hook.unmount();
  });

  it('aborts and ignores older overlapping loadHubSettings responses', async () => {
    const first = createDeferred<{ data: { settings: Record<string, unknown> } }>();
    const second = createDeferred<{ data: { settings: Record<string, unknown> } }>();
    const signals: Array<AbortSignal | undefined> = [];

    mocks.callMobileApi.mockImplementation(
      (_endpoint: unknown, _body: unknown, config?: { signal?: AbortSignal }) => {
        signals.push(config?.signal);
        return signals.length === 1 ? first.promise : second.promise;
      },
    );

    const isDirtyRef = { current: false };
    const onLoadedClean = vi.fn();
    const refreshHubPermissionSummaries = vi.fn(async () => {});

    const hook = harness.renderHook(() =>
      useSettingsHubSync({
        userId: 'user-race',
        isDirtyRef,
        onLoadedClean,
        refreshHubPermissionSummaries,
        showError: mocks.showError,
      }),
    );

    await flushMicrotasks();
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);

    // Start a newer load before the first one finishes.
    notifyUserSettingsChanged('all');
    await flushMicrotasks();
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    // Newer response resolves first and applies.
    second.resolve({
      data: {
        settings: {
          displayNameSet: true,
          displayName: 'New Name',
          snoozeMinutes: 30,
          emailEnabled: true,
        },
      },
    });
    await flushMicrotasks();
    expect(hook.current.hubDisplayName).toBe('New Name');
    expect(mocks.setSnoozeMinutesLocal).toHaveBeenCalledWith(30);
    expect(refreshHubPermissionSummaries).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: 'New Name', emailEnabled: true }),
    );

    // Stale first response resolves later and must be ignored.
    first.resolve({
      data: {
        settings: {
          displayNameSet: true,
          displayName: 'Stale Name',
          snoozeMinutes: 15,
          emailEnabled: false,
        },
      },
    });
    await flushMicrotasks();
    expect(hook.current.hubDisplayName).toBe('New Name');
    expect(mocks.setSnoozeMinutesLocal).toHaveBeenCalledTimes(1);
    expect(mocks.setSnoozeMinutesLocal).not.toHaveBeenCalledWith(15);

    hook.unmount();
  });

  it('cancels an in-flight loadHubSettings request on unmount', async () => {
    const pending = createDeferred<{ data: { settings: Record<string, unknown> } }>();
    let capturedSignal: AbortSignal | undefined;

    mocks.callMobileApi.mockImplementation(
      (_endpoint: unknown, _body: unknown, config?: { signal?: AbortSignal }) => {
        capturedSignal = config?.signal;
        return pending.promise;
      },
    );

    const onLoadedClean = vi.fn();
    const hook = harness.renderHook(() =>
      useSettingsHubSync({
        userId: 'user-unmount',
        isDirtyRef: { current: false },
        onLoadedClean,
        refreshHubPermissionSummaries: vi.fn(async () => {}),
        showError: mocks.showError,
      }),
    );

    await flushMicrotasks();
    expect(capturedSignal?.aborted).toBe(false);

    hook.unmount();
    expect(capturedSignal?.aborted).toBe(true);

    pending.resolve({
      data: { settings: { displayNameSet: true, displayName: 'Late', snoozeMinutes: 60 } },
    });
    await flushMicrotasks();
    expect(mocks.setSnoozeMinutesLocal).not.toHaveBeenCalled();
    expect(onLoadedClean).not.toHaveBeenCalled();
  });
});

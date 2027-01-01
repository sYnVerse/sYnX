import { beforeEach, describe, expect, it, vi } from 'vitest';
import type React from 'react';
import type { FetcherWithComponents } from 'react-router';

const harness = vi.hoisted(() => {
  const states: any[] = [];
  const memos: { value: any; deps?: unknown[] }[] = [];
  const effects: { deps?: unknown[]; cleanup?: () => void }[] = [];
  let hookIdx = 0;
  let needsRerender = false;
  const unsavedRegistry = new Map<string, boolean>();
  const storedValues = new Map<string, string | null>();

  const depsEqual = (a?: unknown[], b?: unknown[]) => {
    if (!a || !b) return false;
    if (a.length !== b.length) return false;
    return a.every((item, i) => Object.is(item, b[i]));
  };

  function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const idx = hookIdx++;
    if (!(idx in states)) {
      states[idx] = typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = states[idx];
      const value = typeof next === 'function' ? Reflect.apply(next, undefined, [prev]) : next;
      if (!Object.is(prev, value)) {
        states[idx] = value;
        needsRerender = true;
      }
    };
    return [states[idx], setState];
  }

  function useMemo<T>(factory: () => T, deps?: unknown[]): T {
    const idx = hookIdx++;
    const prev = memos[idx];
    if (!prev || !depsEqual(prev.deps, deps)) {
      const value = factory();
      memos[idx] = { value, deps };
      return value;
    }
    return prev.value;
  }

  function useEffect(fn: () => void | (() => void), deps?: unknown[]) {
    const idx = hookIdx++;
    const prev = effects[idx];
    if (!prev || !deps || !depsEqual(prev.deps, deps)) {
      prev?.cleanup?.();
      const cleanup = fn();
      effects[idx] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
    }
  }

  const react = { useState, useMemo, useEffect };

  return {
    react,
    unsavedRegistry,
    storedValues,
    reset() {
      for (const e of effects) e?.cleanup?.();
      states.length = 0;
      memos.length = 0;
      effects.length = 0;
      hookIdx = 0;
      needsRerender = false;
      unsavedRegistry.clear();
      storedValues.clear();
    },
    render<T>(fn: () => T): T {
      let result!: T;
      for (let i = 0; i < 10; i++) {
        hookIdx = 0;
        needsRerender = false;
        result = fn();
        if (!needsRerender) return result;
      }
      throw new Error('Exceeded maximum re-renders while testing useProfileSettings');
    },
  };
});

vi.mock('react', () => harness.react);
vi.mock('~/client-storage', () => ({
  useStoredValue: (key: string) =>
    [
      harness.storedValues.get(key) ?? null,
      (val: string | null) => {
        harness.storedValues.set(key, val);
      },
    ] as const,
}));
vi.mock('~/hooks/useUnsavedChangesGuard', () => ({
  useRegisterUnsavedChanges: (id: string, isDirty: boolean) => {
    harness.unsavedRegistry.set(id, isDirty);
  },
}));

import { useProfileSettings } from '../web/app/features/list/hooks/useProfileSettings';

type ProfileSettingsInput = Parameters<typeof useProfileSettings>[0];
type SettingsInput = NonNullable<ProfileSettingsInput['settings']>;

function createMockFetcher(): FetcherWithComponents<unknown> {
  const fetcher = {
    state: 'idle' as const,
    data: undefined,
    formMethod: undefined,
    formAction: undefined,
    formEncType: undefined,
    formData: undefined,
    json: undefined,
    text: undefined,
    submit: vi.fn(async () => {}),
    load: vi.fn(async () => {}),
    reset: vi.fn(),
    unstable_reset: vi.fn(),
    Form: Object.assign(({ children }: { children?: React.ReactNode }) => children ?? null, {
      $$typeof: Symbol.for('react.forward_ref'),
      render: () => null,
    }),
  };
  return fetcher;
}

function mountProfileSettings(initial: Partial<ProfileSettingsInput> = {}) {
  const setIsProfileOpen = vi.fn((open: boolean) => {
    props.isProfileOpen = open;
  });
  const showToast = vi.fn();
  const props: ProfileSettingsInput = {
    settings: {
      emailEnabled: true,
      smsEnabled: false,
      phoneNumber: '',
      phoneCarrier: '',
      discordWebhookUrl: '',
      displayName: 'Chris',
      displayNameSet: true,
      timeZone: null,
    },
    hydrated: true,
    isProfileOpen: true,
    setIsProfileOpen,
    settingsFetcher: createMockFetcher(),
    suggestionFetcher: createMockFetcher(),
    timeZoneFetcher: createMockFetcher(),
    showToast,
    ...initial,
  };

  let latest = harness.render(() => useProfileSettings(props));
  const rerender = (patch?: Partial<ProfileSettingsInput>) => {
    if (patch) Object.assign(props, patch);
    latest = harness.render(() => useProfileSettings(props));
    return latest;
  };
  const act = (fn: () => void) => {
    fn();
    latest = harness.render(() => useProfileSettings(props));
    return latest;
  };

  return {
    get current() {
      return latest;
    },
    rerender,
    act,
    setIsProfileOpen,
    showToast,
  };
}

describe('useProfileSettings background revalidation (#646)', () => {
  beforeEach(() => {
    harness.reset();
  });

  it('syncs homeTimeZone from null to detected zone without marking open pristine form dirty', () => {
    const baseSettings: SettingsInput = {
      emailEnabled: true,
      smsEnabled: false,
      phoneNumber: '',
      phoneCarrier: '',
      discordWebhookUrl: '',
      displayName: 'Chris',
      displayNameSet: true,
      timeZone: null,
    };
    const hook = mountProfileSettings({ settings: baseSettings, isProfileOpen: true });

    expect(hook.current.homeTimeZoneInput).toBe('');
    expect(hook.current.isSettingsDirty).toBe(false);
    expect(harness.unsavedRegistry.get('profile-settings')).toBe(false);

    // Background initTimeZone finishes and loader revalidates with detected zone.
    hook.rerender({ settings: { ...baseSettings, timeZone: 'America/Los_Angeles' } });

    expect(hook.current.homeTimeZoneInput).toBe('America/Los_Angeles');
    expect(hook.current.isSettingsDirty).toBe(false);
    expect(harness.unsavedRegistry.get('profile-settings')).toBe(false);

    // Closing the modal closes immediately without the unsaved-changes prompt.
    hook.act(() => hook.current.requestCloseProfile());
    expect(hook.current.showUnsavedPrompt).toBe(false);
    expect(hook.setIsProfileOpen).toHaveBeenCalledWith(false);
  });

  it('syncs homeTimeZone from empty string to detected zone without marking open pristine form dirty', () => {
    const baseSettings: SettingsInput = {
      displayName: 'Chris',
      displayNameSet: true,
      timeZone: '',
    };
    const hook = mountProfileSettings({ settings: baseSettings, isProfileOpen: true });

    hook.rerender({ settings: { ...baseSettings, timeZone: 'America/Los_Angeles' } });

    expect(hook.current.homeTimeZoneInput).toBe('America/Los_Angeles');
    expect(hook.current.isSettingsDirty).toBe(false);
    hook.act(() => hook.current.requestCloseProfile());
    expect(hook.current.showUnsavedPrompt).toBe(false);
    expect(hook.setIsProfileOpen).toHaveBeenCalledWith(false);
  });

  it('preserves edited displayNameInput while still populating untouched homeTimeZoneInput', () => {
    const baseSettings: SettingsInput = {
      displayName: 'Chris',
      displayNameSet: true,
      timeZone: null,
    };
    const hook = mountProfileSettings({ settings: baseSettings, isProfileOpen: true });

    hook.act(() => hook.current.setDisplayNameInput('Chris Edited'));
    expect(hook.current.isSettingsDirty).toBe(true);

    hook.rerender({ settings: { ...baseSettings, timeZone: 'America/Los_Angeles' } });

    expect(hook.current.displayNameInput).toBe('Chris Edited');
    expect(hook.current.homeTimeZoneInput).toBe('America/Los_Angeles');
    expect(hook.current.isSettingsDirty).toBe(true);
    expect(harness.unsavedRegistry.get('profile-settings')).toBe(true);

    hook.act(() => hook.current.requestCloseProfile());
    expect(hook.current.showUnsavedPrompt).toBe(true);
    expect(hook.setIsProfileOpen).not.toHaveBeenCalled();
  });

  it('preserves edited fields when open and resets all fields when closed across saved updates', () => {
    const initialSettings: SettingsInput = {
      displayName: 'Chris',
      displayNameSet: true,
      timeZone: 'America/Chicago',
      emailEnabled: false,
      phoneNumber: '5551112222',
    };
    const remoteSettings: SettingsInput = {
      ...initialSettings,
      displayName: 'Remote Updated Name',
      timeZone: 'America/Los_Angeles',
      emailEnabled: true,
      phoneNumber: '5559990000',
    };

    // Open modal: local edits to displayName and homeTimeZone survive; untouched fields sync.
    const openHook = mountProfileSettings({ settings: initialSettings, isProfileOpen: true });
    openHook.act(() => {
      openHook.current.setDisplayNameInput('My Local Name');
      openHook.current.setHomeTimeZoneInput('America/New_York');
    });
    openHook.rerender({ settings: remoteSettings });

    expect(openHook.current.displayNameInput).toBe('My Local Name');
    expect(openHook.current.homeTimeZoneInput).toBe('America/New_York');
    expect(openHook.current.emailEnabled).toBe(true);
    expect(openHook.current.phoneInput).toBe('5559990000');
    expect(openHook.current.isSettingsDirty).toBe(true);

    // Closed modal: stale local drafts are reset completely on saved settings change.
    harness.reset();
    const closedHook = mountProfileSettings({ settings: initialSettings, isProfileOpen: false });
    closedHook.act(() => {
      closedHook.current.setDisplayNameInput('Stale Draft');
      closedHook.current.setHomeTimeZoneInput('Europe/London');
    });
    closedHook.rerender({ settings: remoteSettings });

    expect(closedHook.current.displayNameInput).toBe('Remote Updated Name');
    expect(closedHook.current.homeTimeZoneInput).toBe('America/Los_Angeles');
    expect(closedHook.current.emailEnabled).toBe(true);
    expect(closedHook.current.phoneInput).toBe('5559990000');
    expect(closedHook.current.isSettingsDirty).toBe(false);
  });

  it('treats whitespace-only homeTimeZoneInput as matching empty previously synced value', () => {
    const baseSettings: SettingsInput = { timeZone: '' };
    const hook = mountProfileSettings({ settings: baseSettings, isProfileOpen: true });

    hook.act(() => hook.current.setHomeTimeZoneInput('   '));
    hook.rerender({ settings: { ...baseSettings, timeZone: 'America/Los_Angeles' } });

    expect(hook.current.homeTimeZoneInput).toBe('America/Los_Angeles');
    expect(hook.current.isSettingsDirty).toBe(false);
  });
});

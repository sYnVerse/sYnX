import { describe, expect, it, vi } from 'vitest';
import {
  NO_PHONE_CARRIER_LABEL,
  PHONE_CARRIERS,
  findPhoneCarrier,
  phoneCarrierGatewayDomain,
} from '../shared/phone-carriers';
import * as mobileCarriers from '../mobile/src/shared/phone-carriers';
import { PHONE_CARRIERS as SHARED_INDEX_CARRIERS } from '../shared';
import { PHONE_CARRIERS as MOBILE_INDEX_CARRIERS } from '../mobile/src/shared';
import serverSource from '../backend/server.ts?raw';
import * as mobileTheme from '../mobile/src/theme/theme';
import { findAll, findFirst, collectText, expandJsxTree } from './helpers/jsxTree';

const isZeroArgFn = (value: unknown): value is () => unknown => typeof value === 'function';
const isChangeHandler = (
  value: unknown,
): value is (e: { target: { value: string } }) => void => typeof value === 'function';

const webMocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    Suspense: ({ children }: { children?: unknown }) => children,
    useState: (initial: unknown) => [isZeroArgFn(initial) ? initial() : initial, () => {}],
    useEffect: () => {},
  };
  react.default = react;
  return { jsxRuntime, react };
});

vi.mock('react', () => webMocks.react);
vi.mock('react/jsx-runtime', () => webMocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => webMocks.jsxRuntime);
vi.mock('react-router', () => ({
  Await: ({ children }: { children?: unknown }) => children,
  href: (p: string) => p,
}));
vi.mock('~/components/profile-avatar', () => ({
  ProfileAvatar: () => null,
}));
vi.mock('~/profile-label', () => ({
  getProfileLabel: () => ({ primary: 'Test', secondary: 'test@example.com', initials: 'T' }),
}));
vi.mock('~/components/SignOutConfirmModal', () => ({
  SignOutConfirmModal: () => null,
  useSignOutConfirm: () => ({
    pendingSignOut: false,
    handleSignOutSubmit: vi.fn(),
    cancelSignOut: vi.fn(),
    confirmSignOut: vi.fn(),
  }),
}));
vi.mock('~/components/WebModal', () => ({
  WebModal: ({ open, children }: { open: boolean; children?: unknown }) => (open ? children : null),
}));
vi.mock('~/constants/changelog', () => ({
  WEB_VERSION: '0.0.0',
}));

import { ProfileModal } from '../web/app/features/list/components/ProfileModal';

// The values people already have saved in user_settings.phone_carrier, and the
// gateway each one was sent to before the list moved into shared/. These must
// never change, or saved carriers would stop working.
const SAVED_CARRIER_GATEWAYS: Record<string, string> = {
  verizon: 'vtext.com',
  att: 'txt.att.net',
  tmobile: 'tmomail.net',
  sprint: 'messaging.sprintpcs.com',
  boost: 'myboostmobile.com',
  cricket: 'sms.cricketwireless.net',
  uscellular: 'email.uscc.net',
  googlefi: 'msg.fi.google.com',
};

describe('shared phone carrier list', () => {
  it('lists the same 8 carriers, in the web dropdown order', () => {
    expect(PHONE_CARRIERS.map((c) => [c.id, c.label])).toEqual([
      ['verizon', 'Verizon'],
      ['att', 'AT&T'],
      ['tmobile', 'T-Mobile'],
      ['sprint', 'Sprint'],
      ['googlefi', 'Google Fi'],
      ['boost', 'Boost Mobile'],
      ['cricket', 'Cricket Wireless'],
      ['uscellular', 'US Cellular'],
    ]);
  });

  it('keeps every saved carrier value and its gateway domain unchanged', () => {
    const gateways = Object.fromEntries(PHONE_CARRIERS.map((c) => [c.id, c.gatewayDomain]));
    expect(gateways).toEqual(SAVED_CARRIER_GATEWAYS);
    for (const [id, domain] of Object.entries(SAVED_CARRIER_GATEWAYS)) {
      expect(phoneCarrierGatewayDomain(id)).toBe(domain);
    }
  });

  it('has unique ids', () => {
    expect(new Set(PHONE_CARRIERS.map((c) => c.id)).size).toBe(PHONE_CARRIERS.length);
  });

  it('matches saved values case-insensitively, like the reminder sender always did', () => {
    expect(phoneCarrierGatewayDomain('TMobile')).toBe('tmomail.net');
    expect(findPhoneCarrier(' GoogleFi ')?.label).toBe('Google Fi');
  });

  it('returns nothing for no carrier or an unknown one', () => {
    expect(findPhoneCarrier('')).toBeUndefined();
    expect(findPhoneCarrier(null)).toBeUndefined();
    expect(phoneCarrierGatewayDomain('unknown')).toBeUndefined();
  });

  it('is exported from shared/index for web and mobile', () => {
    expect(SHARED_INDEX_CARRIERS).toBe(PHONE_CARRIERS);
    expect(MOBILE_INDEX_CARRIERS).toEqual(PHONE_CARRIERS);
  });

  it("mobile's mirrored copy matches the shared one", () => {
    expect(mobileCarriers.PHONE_CARRIERS).toEqual(PHONE_CARRIERS);
    expect(mobileCarriers.NO_PHONE_CARRIER_LABEL).toBe(NO_PHONE_CARRIER_LABEL);
    expect(NO_PHONE_CARRIER_LABEL).toBe('None (Twilio)');
  });
});

describe('carrier list is not duplicated', () => {
  it('web settings render <select> options matching all shared PHONE_CARRIERS', () => {
    const setPhoneCarrier = vi.fn();
    const tree = expandJsxTree(
      ProfileModal({
        isProfileOpen: true,
        initialCategory: 'notifications',
        requestCloseProfile: vi.fn(),
        profileLabel: { primary: 'Test User', secondary: 'test@example.com', initials: 'TU' },
        displayNameInput: 'Test User',
        setDisplayNameInput: vi.fn(),
        email: 'test@example.com',
        userId: 'user-1',
        showToast: vi.fn(),
        pendingNameSuggestion: null,
        acceptNameSuggestion: vi.fn(),
        dismissNameSuggestion: vi.fn(),
        isLoggedIn: true,
        homeTimeZoneInput: 'UTC',
        setHomeTimeZoneInput: vi.fn(),
        timeZoneOptions: ['UTC'],
        browserTimeZone: 'UTC',
        stats: { totalLists: 1, totalTasks: 2, completedTasks: 1 },
        theme: 'dark',
        changeTheme: vi.fn(),
        emailEnabled: false,
        setEmailEnabled: vi.fn(),
        smsEnabled: true,
        setSmsEnabled: vi.fn(),
        phoneInput: '+15551234567',
        setPhoneInput: vi.fn(),
        phoneCarrier: 'verizon',
        setPhoneCarrier,
        discordEnabled: false,
        setDiscordEnabled: vi.fn(),
        discordInput: '',
        setDiscordInput: vi.fn(),
        handleSaveSettings: () => true,
        setIsProfileOpen: vi.fn(),
        setIsChangelogOpenedManually: vi.fn(),
        handleExportData: vi.fn(),
        handleExportCompletionsCsv: vi.fn(),
        smartQuickAddEnabled: false,
        setSmartQuickAddEnabled: vi.fn(),
      }),
    );

    const carrierSelect = findFirst(
      tree,
      (el) => el.type === 'select' && el.props.value === 'verizon',
    );
    expect(carrierSelect).not.toBeNull();
    const options = findAll(carrierSelect, (el) => el.type === 'option');
    expect(options.map((o) => [o.props.value, collectText(o)])).toEqual([
      ['', '-- Mobile Carrier (Optional / Twilio) --'],
      ...PHONE_CARRIERS.map((c) => [c.id, c.label]),
    ]);
    const onChange = carrierSelect?.props.onChange;
    expect(isChangeHandler(onChange)).toBe(true);
    if (isChangeHandler(onChange)) {
      onChange({ target: { value: 'tmobile' } });
    }
    expect(setPhoneCarrier).toHaveBeenCalledWith('tmobile');
  });

  it('the reminder sender looks up gateways from the shared list', () => {
    expect(serverSource).toContain('phoneCarrierGatewayDomain(reminder.phoneCarrier)');
    expect(serverSource).not.toContain('vtext.com');
  });

  it('mobile theme module does not define or export carrier data', () => {
    expect('PHONE_CARRIERS' in mobileTheme).toBe(false);
    expect(mobileTheme.typography).toBeDefined();
  });
});

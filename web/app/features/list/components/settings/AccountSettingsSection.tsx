import { Suspense, type FormEvent } from 'react';
import { Await, href } from 'react-router';
import { ProfileAvatar } from '~/components/profile-avatar';
import { getProfileLabel } from '~/profile-label';
import type { WebAccountSummary } from '@synx/backend/services/account-vault.server';
import { describeTimeZone, isValidTimeZone } from '@synx/shared';
import type { SettingsData } from './types';

const MAX_ACCOUNTS = 5;

function buildAccountsList(
  isLoggedIn: boolean,
  signedInAccounts: WebAccountSummary[],
  activeSummary: WebAccountSummary,
): WebAccountSummary[] {
  if (!isLoggedIn) return [];
  if (signedInAccounts.length === 0) return [activeSummary];
  return signedInAccounts.some((acc) => acc.userId === activeSummary.userId)
    ? signedInAccounts
    : [activeSummary, ...signedInAccounts];
}

function AvatarBadge({
  avatarUrl,
  initials,
  providerProfile,
}: {
  avatarUrl?: string | null;
  initials: string;
  providerProfile?: Promise<{ avatarUrl: string | null } | null>;
}) {
  const cls =
    'w-16 h-16 rounded-full bg-gradient-to-tr from-themeAccentFrom to-themeAccentTo flex items-center justify-center text-white font-extrabold text-xl shadow-xl shadow-themeAccentFrom/10 mb-3 border border-white/10 relative';
  const dot = (
    <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-500 border-2 border-slate-900 rounded-full" />
  );
  if (!providerProfile) {
    return (
      <ProfileAvatar url={avatarUrl} initials={initials} className={cls}>
        {dot}
      </ProfileAvatar>
    );
  }
  return (
    <Suspense
      fallback={
        <ProfileAvatar url={avatarUrl} initials={initials} className={cls}>
          {dot}
        </ProfileAvatar>
      }
    >
      <Await resolve={providerProfile}>
        {(profile) => (
          <ProfileAvatar url={profile?.avatarUrl ?? avatarUrl} initials={initials} className={cls}>
            {dot}
          </ProfileAvatar>
        )}
      </Await>
    </Suspense>
  );
}

function ProfileHeader({
  displayName,
  email,
  userId,
  avatarUrl,
  initials,
  providerProfile,
  showToast,
}: {
  displayName: string;
  email: string;
  userId: string;
  avatarUrl?: string | null;
  initials: string;
  providerProfile?: Promise<{ avatarUrl: string | null } | null>;
  showToast: (msg: string) => void;
}) {
  return (
    <div className="flex flex-col items-center text-center mb-6">
      <AvatarBadge avatarUrl={avatarUrl} initials={initials} providerProfile={providerProfile} />
      <h3 className="text-base font-bold text-slate-200 font-display">{displayName}</h3>
      <p className="text-xs text-slate-400 mt-0.5 truncate max-w-full">{email}</p>
      <div className="flex items-center gap-1.5 mt-1 bg-white/[0.03] border border-white/[0.06] rounded-lg px-2.5 py-1 max-w-full">
        <span className="text-[10px] font-mono text-slate-400 select-all truncate">
          User ID: {userId}
        </span>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(userId).catch(() => {});
            showToast('✓ Copied User ID!');
          }}
          className="text-slate-500 hover:text-themeAccentText transition-colors bg-transparent cursor-pointer shrink-0"
          title="Copy User ID"
        >
          Copy
        </button>
      </div>
    </div>
  );
}

function DisplayNameField({
  displayNameInput,
  setDisplayNameInput,
  pendingNameSuggestion,
  acceptNameSuggestion,
  dismissNameSuggestion,
}: {
  displayNameInput: string;
  setDisplayNameInput: (name: string) => void;
  pendingNameSuggestion: string | null;
  acceptNameSuggestion: (name: string) => void;
  dismissNameSuggestion: () => void;
}) {
  return (
    <div className="mb-6">
      <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
        Display name
      </h4>
      {pendingNameSuggestion && !displayNameInput.trim() && (
        <div
          role="status"
          className="mb-2.5 rounded-lg border border-themeAccentRing/30 bg-themeAccentBg p-3 text-left"
        >
          <p className="text-xs text-slate-200">
            Use <span className="font-semibold">&ldquo;{pendingNameSuggestion}&rdquo;</span> as your
            display name? It will be visible to people you share lists with.
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => acceptNameSuggestion(pendingNameSuggestion)}
              className="text-[11px] font-semibold text-white bg-themeAccentFrom hover:bg-themeAccentTo rounded-md px-2.5 py-1 transition-colors cursor-pointer"
            >
              Use this name
            </button>
            <button
              type="button"
              onClick={dismissNameSuggestion}
              className="text-[11px] font-semibold text-slate-400 hover:text-slate-200 rounded-md px-2.5 py-1 border border-white/10 transition-colors cursor-pointer bg-transparent"
            >
              No thanks
            </button>
          </div>
        </div>
      )}
      <input
        type="text"
        value={displayNameInput}
        onChange={(e) => setDisplayNameInput(e.target.value.slice(0, 64))}
        placeholder="sYnX user"
        maxLength={64}
        className="w-full rounded-lg bg-slate-950 border border-white/[0.08] text-slate-200 text-sm px-3 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
      />
      <p className="text-[10px] text-slate-500 mt-1.5">
        Shown to people who open your shared lists. Your email is never shared.
      </p>
    </div>
  );
}

function HomeTimeZoneField({
  homeTimeZoneInput,
  setHomeTimeZoneInput,
  timeZoneOptions,
  browserTimeZone,
}: {
  homeTimeZoneInput: string;
  setHomeTimeZoneInput: (zone: string) => void;
  timeZoneOptions: string[];
  browserTimeZone: string;
}) {
  const trimmedZone = homeTimeZoneInput.trim();
  return (
    <div className="mb-6">
      <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
        Home time zone
      </h4>
      <input
        type="text"
        list="home-time-zone-options"
        value={homeTimeZoneInput}
        onChange={(e) => setHomeTimeZoneInput(e.target.value.slice(0, 64))}
        placeholder="Search, e.g. America/Los_Angeles"
        aria-label="Home time zone"
        spellCheck={false}
        autoComplete="off"
        className="w-full rounded-lg bg-slate-950 border border-white/[0.08] text-slate-200 text-sm px-3 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
      />
      <datalist id="home-time-zone-options">
        {timeZoneOptions.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
      {browserTimeZone && browserTimeZone !== trimmedZone && (
        <button
          type="button"
          onClick={() => setHomeTimeZoneInput(browserTimeZone)}
          className="mt-1.5 text-[11px] font-semibold text-themeAccentText hover:underline cursor-pointer"
        >
          Use this browser&apos;s zone ({browserTimeZone})
        </button>
      )}
      <p className="text-[10px] text-slate-500 mt-1.5">
        Repeating tasks stay at the same local time in this zone, even when the clocks change.
        {isValidTimeZone(trimmedZone) ? ` Currently ${describeTimeZone(trimmedZone)}.` : ''}
      </p>
    </div>
  );
}

function UsageMetricsCard({
  stats,
}: {
  stats: { totalLists: number; totalTasks: number; completedTasks: number };
}) {
  const donePct =
    stats.totalTasks > 0 ? Math.round((stats.completedTasks / stats.totalTasks) * 100) : 0;
  return (
    <div className="mb-6">
      <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
        Usage Metrics
      </h4>
      <div className="grid grid-cols-3 gap-2.5">
        <div className="bg-white/[0.02] border border-white/[0.04] rounded-xl p-3 text-center">
          <div className="text-lg font-extrabold text-themeAccentText">{stats.totalLists}</div>
          <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Lists</div>
        </div>
        <div className="bg-white/[0.02] border border-white/[0.04] rounded-xl p-3 text-center">
          <div className="text-lg font-extrabold text-themeAccentText">{stats.totalTasks}</div>
          <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Tasks</div>
        </div>
        <div className="bg-white/[0.02] border border-white/[0.04] rounded-xl p-3 text-center">
          <div className="text-lg font-extrabold text-themeAccentText">{donePct}%</div>
          <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Done</div>
        </div>
      </div>
    </div>
  );
}

function ActiveAccountRow({
  account,
  accountLabel,
  activeAvatarUrl,
}: {
  account: WebAccountSummary;
  accountLabel: { primary: string; initials: string };
  activeAvatarUrl?: string | null;
}) {
  return (
    <div
      data-testid="account-row-active"
      className="flex items-center gap-2.5 rounded-lg bg-themeAccentBg border border-themeAccentRing/30 px-3 py-2"
    >
      <ProfileAvatar
        url={account.avatarUrl ?? activeAvatarUrl}
        initials={accountLabel.initials}
        className="w-8 h-8 rounded-full bg-gradient-to-tr from-themeAccentFrom to-themeAccentTo flex items-center justify-center text-white font-bold text-xs shrink-0"
      />
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-slate-200 truncate">{accountLabel.primary}</div>
        <div className="text-[10px] text-slate-400 truncate">{account.email}</div>
      </div>
      <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 bg-emerald-500/15 border border-emerald-500/30 rounded-full px-2 py-0.5 shrink-0">
        Active
      </span>
    </div>
  );
}

function SwitchAccountRow({
  account,
  accountLabel,
}: {
  account: WebAccountSummary;
  accountLabel: { primary: string; initials: string };
}) {
  return (
    <form method="post" action={href('/accounts/switch')}>
      <input type="hidden" name="targetUserId" value={account.userId} />
      <button
        type="submit"
        data-testid={`switch-account-${account.userId}`}
        className="w-full flex items-center gap-2.5 rounded-lg bg-white/[0.02] hover:bg-white/[0.06] border border-white/[0.06] px-3 py-2 text-left transition-colors cursor-pointer"
      >
        <ProfileAvatar
          url={account.avatarUrl}
          initials={accountLabel.initials}
          className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-200 font-bold text-xs shrink-0"
        />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-slate-200 truncate">
            {accountLabel.primary}
          </div>
          <div className="text-[10px] text-slate-400 truncate">{account.email}</div>
        </div>
        <span className="text-[11px] font-semibold text-themeAccentText shrink-0">Switch</span>
      </button>
    </form>
  );
}

function AddAccountButton({ accountCount }: { accountCount: number }) {
  if (accountCount < MAX_ACCOUNTS) {
    return (
      <a
        href={`${href('/login')}?addAccount=1`}
        data-testid="add-account-btn"
        className="block w-full text-center text-xs font-semibold text-slate-200 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] rounded-lg px-3 py-2 transition-colors"
      >
        + Add account
      </a>
    );
  }
  return (
    <button
      type="button"
      disabled
      data-testid="add-account-btn"
      className="w-full text-center text-xs font-semibold text-slate-500 bg-white/[0.02] border border-white/[0.04] rounded-lg px-3 py-2 cursor-not-allowed"
    >
      Maximum {MAX_ACCOUNTS} accounts reached
    </button>
  );
}

function AccountSwitcherCard({
  accountsList,
  activeUserId,
  activeAvatarUrl,
}: {
  accountsList: WebAccountSummary[];
  activeUserId: string;
  activeAvatarUrl?: string | null;
}) {
  return (
    <div className="mb-6" data-testid="accounts-section">
      <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
        Accounts ({accountsList.length}/{MAX_ACCOUNTS})
      </h4>
      <div className="bg-white/[0.02] border border-white/[0.04] rounded-xl p-3 space-y-2">
        {accountsList.map((account) => {
          const accountLabel = getProfileLabel({
            email: account.email,
            displayName: account.displayName,
            displayNameSet: true,
          });
          if (account.userId === activeUserId) {
            return (
              <ActiveAccountRow
                key={account.userId}
                account={account}
                accountLabel={accountLabel}
                activeAvatarUrl={activeAvatarUrl}
              />
            );
          }
          return (
            <SwitchAccountRow
              key={account.userId}
              account={account}
              accountLabel={accountLabel}
            />
          );
        })}
        <AddAccountButton accountCount={accountsList.length} />
      </div>
    </div>
  );
}

function SessionActions({
  isLoggedIn,
  accountCount,
  handleSignOutSubmit,
}: {
  isLoggedIn: boolean;
  accountCount: number;
  handleSignOutSubmit: (e: FormEvent<HTMLFormElement>, options?: { all?: boolean }) => void;
}) {
  if (!isLoggedIn) {
    return (
      <a
        href={href('/login')}
        className="w-full flex items-center justify-between text-xs font-semibold text-themeAccentText hover:text-themeAccentText bg-themeAccentBg hover:bg-themeAccentBg/20 border border-themeAccentRing/20 rounded-xl px-4 py-3 transition-all duration-200 cursor-pointer"
      >
        <span className="flex items-center gap-2">Sign In to Save Indefinitely</span>
        <span className="text-[10px] text-themeAccentText/85">Persist Data</span>
      </a>
    );
  }
  return (
    <div className="space-y-2">
      <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
        Session &amp; Danger Zone
      </h4>
      <form
        action={href('/logout')}
        method="post"
        className="w-full"
        onSubmit={(e) => handleSignOutSubmit(e)}
      >
        <button
          type="submit"
          data-testid="sign-out-btn"
          className="w-full flex items-center justify-between text-xs font-semibold text-rose-400 hover:text-rose-300 bg-rose-500/10 hover:bg-rose-500/15 border border-rose-500/20 rounded-xl px-4 py-3 transition-all duration-200 cursor-pointer"
        >
          <span>Sign Out</span>
          <span className="text-[10px] text-rose-400/80">End Session</span>
        </button>
      </form>
      {accountCount >= 2 && (
        <form
          action={href('/logout')}
          method="post"
          className="w-full"
          onSubmit={(e) => handleSignOutSubmit(e, { all: true })}
        >
          <input type="hidden" name="all" value="true" />
          <button
            type="submit"
            data-testid="sign-out-all-btn"
            className="w-full flex items-center justify-between text-xs font-semibold text-rose-300 hover:text-rose-200 bg-rose-500/5 hover:bg-rose-500/15 border border-rose-500/20 rounded-xl px-4 py-2.5 transition-all duration-200 cursor-pointer"
          >
            <span>Sign out of all accounts</span>
            <span className="text-[10px] text-rose-300/80">All ({accountCount})</span>
          </button>
        </form>
      )}
    </div>
  );
}

export interface AccountSettingsSectionProps {
  profileLabel: { primary: string; secondary: string; initials: string };
  settings?: SettingsData;
  providerProfile?: Promise<{
    avatarUrl: string | null;
    suggestedDisplayName: string | null;
  } | null>;
  displayNameInput: string;
  setDisplayNameInput: (name: string) => void;
  email: string;
  userId: string;
  showToast: (msg: string) => void;
  pendingNameSuggestion: string | null;
  acceptNameSuggestion: (name: string) => void;
  dismissNameSuggestion: () => void;
  isLoggedIn: boolean;
  signedInAccounts: WebAccountSummary[];
  homeTimeZoneInput: string;
  setHomeTimeZoneInput: (zone: string) => void;
  timeZoneOptions: string[];
  browserTimeZone: string;
  stats: { totalLists: number; totalTasks: number; completedTasks: number };
  handleSaveSettings: () => boolean;
  handleSignOutSubmit: (e: FormEvent<HTMLFormElement>, options?: { all?: boolean }) => void;
}

function AccountSaveButton({ onSave }: { onSave: () => boolean }) {
  return (
    <button
      type="button"
      data-testid="account-save-btn"
      onClick={onSave}
      className="w-full mb-6 text-center text-xs font-semibold text-white bg-themeAccentFrom hover:bg-themeAccentTo rounded-xl py-2.5 transition-all cursor-pointer shadow-md active:scale-[0.98]"
    >
      Save Account Changes
    </button>
  );
}

export function AccountSettingsSection(props: AccountSettingsSectionProps) {
  const activeSummary: WebAccountSummary = {
    userId: props.userId,
    email: props.email,
    displayName: props.displayNameInput.trim() || props.settings?.displayName || 'sYnX user',
    avatarUrl: props.settings?.avatarUrl ?? null,
  };
  const accountsList = buildAccountsList(props.isLoggedIn, props.signedInAccounts, activeSummary);

  return (
    <div data-testid="settings-section-account">
      <ProfileHeader
        displayName={activeSummary.displayName}
        email={props.email}
        userId={props.userId}
        avatarUrl={props.settings?.avatarUrl}
        initials={props.profileLabel.initials}
        providerProfile={props.providerProfile}
        showToast={props.showToast}
      />
      <DisplayNameField
        displayNameInput={props.displayNameInput}
        setDisplayNameInput={props.setDisplayNameInput}
        pendingNameSuggestion={props.pendingNameSuggestion}
        acceptNameSuggestion={props.acceptNameSuggestion}
        dismissNameSuggestion={props.dismissNameSuggestion}
      />
      {props.isLoggedIn && (
        <>
          <HomeTimeZoneField
            homeTimeZoneInput={props.homeTimeZoneInput}
            setHomeTimeZoneInput={props.setHomeTimeZoneInput}
            timeZoneOptions={props.timeZoneOptions}
            browserTimeZone={props.browserTimeZone}
          />
          <AccountSaveButton onSave={props.handleSaveSettings} />
        </>
      )}
      <UsageMetricsCard stats={props.stats} />
      {props.isLoggedIn && (
        <AccountSwitcherCard
          accountsList={accountsList}
          activeUserId={props.userId}
          activeAvatarUrl={props.settings?.avatarUrl}
        />
      )}
      <SessionActions
        isLoggedIn={props.isLoggedIn}
        accountCount={accountsList.length}
        handleSignOutSubmit={props.handleSignOutSubmit}
      />
    </div>
  );
}

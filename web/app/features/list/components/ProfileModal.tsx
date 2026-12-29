import { useEffect, useState, type FormEvent } from 'react';
import { SignOutConfirmModal, useSignOutConfirm } from '~/components/SignOutConfirmModal';
import { WebModal } from '~/components/WebModal';
import { AccountSettingsSection } from './settings/AccountSettingsSection';
import { AppearanceSettingsSection } from './settings/AppearanceSettingsSection';
import { TasksSettingsSection } from './settings/TasksSettingsSection';
import { NotificationsSettingsSection } from './settings/NotificationsSettingsSection';
import { IntegrationsSettingsSection } from './settings/IntegrationsSettingsSection';
import { AboutSettingsSection } from './settings/AboutSettingsSection';
import {
  SETTINGS_CATEGORIES,
  type ProfileModalProps,
  type SettingsCategoryId,
} from './settings/types';

export type { ProfileModalProps, SettingsCategoryId } from './settings/types';

function renderSettingsSection(
  category: SettingsCategoryId,
  props: ProfileModalProps,
  handleSignOutSubmit: (e: FormEvent<HTMLFormElement>, options?: { all?: boolean }) => void,
) {
  switch (category) {
    case 'appearance':
      return (
        <AppearanceSettingsSection
          theme={props.theme}
          changeTheme={props.changeTheme}
          festiveAnimationsEnabled={props.festiveAnimationsEnabled}
          setFestiveAnimationsEnabled={props.setFestiveAnimationsEnabled}
          prefersReducedMotion={props.prefersReducedMotion}
        />
      );
    case 'tasks':
      return (
        <TasksSettingsSection
          isLoggedIn={props.isLoggedIn}
          smartQuickAddEnabled={props.smartQuickAddEnabled}
          setSmartQuickAddEnabled={props.setSmartQuickAddEnabled}
          archiveSuggestionsEnabled={props.archiveSuggestionsEnabled}
          setArchiveSuggestionsEnabled={props.setArchiveSuggestionsEnabled}
          handleExportData={props.handleExportData}
          handleExportCompletionsCsv={props.handleExportCompletionsCsv}
          setIsProfileOpen={props.setIsProfileOpen}
          onOpenKeyboardShortcuts={props.onOpenKeyboardShortcuts}
          onOpenTimeInsights={props.onOpenTimeInsights}
        />
      );
    case 'notifications':
      return (
        <NotificationsSettingsSection
          isLoggedIn={props.isLoggedIn}
          email={props.email}
          emailEnabled={props.emailEnabled}
          setEmailEnabled={props.setEmailEnabled}
          smsEnabled={props.smsEnabled}
          setSmsEnabled={props.setSmsEnabled}
          phoneInput={props.phoneInput}
          setPhoneInput={props.setPhoneInput}
          phoneCarrier={props.phoneCarrier}
          setPhoneCarrier={props.setPhoneCarrier}
          discordEnabled={props.discordEnabled}
          setDiscordEnabled={props.setDiscordEnabled}
          discordInput={props.discordInput}
          setDiscordInput={props.setDiscordInput}
          handleSaveSettings={props.handleSaveSettings}
        />
      );
    case 'integrations':
      return (
        <IntegrationsSettingsSection
          isOpen={props.isProfileOpen}
          isLoggedIn={props.isLoggedIn}
          showToast={props.showToast}
        />
      );
    case 'about':
      return (
        <AboutSettingsSection
          setIsProfileOpen={props.setIsProfileOpen}
          setIsChangelogOpenedManually={props.setIsChangelogOpenedManually}
        />
      );
    case 'account':
    default:
      return (
        <AccountSettingsSection
          profileLabel={props.profileLabel}
          settings={props.settings}
          providerProfile={props.providerProfile}
          displayNameInput={props.displayNameInput}
          setDisplayNameInput={props.setDisplayNameInput}
          email={props.email}
          userId={props.userId}
          showToast={props.showToast}
          pendingNameSuggestion={props.pendingNameSuggestion}
          acceptNameSuggestion={props.acceptNameSuggestion}
          dismissNameSuggestion={props.dismissNameSuggestion}
          isLoggedIn={props.isLoggedIn}
          signedInAccounts={props.signedInAccounts ?? []}
          homeTimeZoneInput={props.homeTimeZoneInput}
          setHomeTimeZoneInput={props.setHomeTimeZoneInput}
          timeZoneOptions={props.timeZoneOptions}
          browserTimeZone={props.browserTimeZone}
          stats={props.stats}
          handleSaveSettings={props.handleSaveSettings}
          handleSignOutSubmit={handleSignOutSubmit}
        />
      );
  }
}

export function ProfileModal(props: ProfileModalProps) {
  const { pendingSignOut, handleSignOutSubmit, cancelSignOut, confirmSignOut } = useSignOutConfirm(
    props.userId,
  );
  const defaultCategory: SettingsCategoryId = props.initialCategory ?? 'account';
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(defaultCategory);
  const [mobileDetailOpen, setMobileDetailOpen] = useState<boolean>(Boolean(props.initialCategory));
  const [prevInitialCategory, setPrevInitialCategory] = useState(props.initialCategory);
  if (prevInitialCategory !== props.initialCategory) {
    setPrevInitialCategory(props.initialCategory);
    if (props.initialCategory) {
      setActiveCategory(props.initialCategory);
      setMobileDetailOpen(true);
    }
  }

  const { initialCategory, onInitialCategoryApplied } = props;
  useEffect(() => {
    if (initialCategory) {
      onInitialCategoryApplied?.();
    }
  }, [initialCategory, onInitialCategoryApplied]);

  const activeMeta =
    SETTINGS_CATEGORIES.find((cat) => cat.id === activeCategory) ?? SETTINGS_CATEGORIES[0];

  const handleSelectCategory = (id: SettingsCategoryId) => {
    setActiveCategory(id);
    setMobileDetailOpen(true);
  };

  return (
    <>
      <WebModal
        open={props.isProfileOpen}
        onRequestClose={props.requestCloseProfile}
        layout="scroll"
        panelClassName="max-w-3xl w-full shadow-2xl p-0 relative overflow-hidden"
      >
        <div className="absolute -top-24 -right-24 w-48 h-48 bg-themeAccentFrom/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06]">
          <div className="flex items-center gap-2 min-w-0">
            {mobileDetailOpen && (
              <button
                type="button"
                data-testid="settings-mobile-back"
                aria-label="Back to settings categories"
                onClick={() => setMobileDetailOpen(false)}
                className="md:hidden text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded-lg px-2.5 py-1 cursor-pointer shrink-0"
              >
                ← Back
              </button>
            )}
            <h2 className="text-sm font-bold text-slate-100 truncate">
              <span className="hidden md:inline">Settings</span>
              <span className="md:hidden">{mobileDetailOpen ? activeMeta.label : 'Settings'}</span>
            </h2>
          </div>
          <button
            type="button"
            onClick={props.requestCloseProfile}
            aria-label="Close settings"
            className="text-slate-400 hover:text-slate-200 transition-colors bg-transparent cursor-pointer shrink-0"
          >
            <svg
              className="w-5 h-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[210px_minmax(0,1fr)] min-h-[420px] max-h-[75vh]">
          <nav
            aria-label="Settings categories"
            className={`p-3 md:border-r border-white/[0.06] space-y-1 overflow-y-auto ${
              mobileDetailOpen ? 'hidden md:block' : 'block'
            }`}
          >
            {SETTINGS_CATEGORIES.map((category) => {
              const selected = activeCategory === category.id;
              return (
                <button
                  key={category.id}
                  type="button"
                  data-testid={`settings-nav-${category.id}`}
                  aria-label={`${category.label}: ${category.description}`}
                  aria-current={selected ? 'page' : undefined}
                  onClick={() => handleSelectCategory(category.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                    selected
                      ? 'md:bg-themeAccentBg md:border-themeAccentRing/40 md:text-themeAccentText bg-white/[0.02] border-white/[0.04] text-slate-200'
                      : 'bg-transparent border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                  }`}
                >
                  <div className="text-xs font-semibold truncate">{category.label}</div>
                  <div className="text-[10px] text-slate-500 truncate md:hidden">
                    {category.description}
                  </div>
                </button>
              );
            })}
          </nav>

          <section
            aria-label={`${activeMeta.label} settings`}
            className={`p-5 overflow-y-auto min-w-0 ${mobileDetailOpen ? 'block' : 'hidden md:block'}`}
          >
            <div className="hidden md:block mb-4">
              <h3 className="text-base font-bold text-slate-100">{activeMeta.label}</h3>
              <p className="text-[11px] text-slate-500">{activeMeta.description}</p>
            </div>
            {renderSettingsSection(activeCategory, props, handleSignOutSubmit)}
          </section>
        </div>
      </WebModal>
      <SignOutConfirmModal
        pendingSignOut={pendingSignOut}
        onCancel={cancelSignOut}
        onConfirm={confirmSignOut}
      />
    </>
  );
}

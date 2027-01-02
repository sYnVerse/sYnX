const THEME_OPTIONS = [
  {
    id: 'system',
    name: 'System',
    bg: 'bg-gradient-to-br from-[#020617] from-50% to-amber-50 to-50% border-indigo-500/50',
  },
  { id: 'midnight', name: 'Midnight Indigo', bg: 'bg-[#020617] border-indigo-500/50' },
  { id: 'emerald', name: 'Emerald Forest', bg: 'bg-emerald-950 border-emerald-500/50' },
  { id: 'sunset', name: 'Sunset Rose', bg: 'bg-stone-900 border-rose-500/50' },
  { id: 'cyberpunk', name: 'Cyberpunk Neon', bg: 'bg-black border-pink-500/50' },
  { id: 'pastel', name: 'Light Pastel', bg: 'bg-amber-50 border-indigo-500/50' },
  {
    id: 'christmas',
    name: 'Christmas (Winter Night)',
    bg: 'bg-[#09141C] border-rose-500/70',
  },
] as const;

export interface AppearanceSettingsSectionProps {
  theme: string;
  changeTheme: (themeId: string) => void;
  festiveAnimationsEnabled?: boolean;
  setFestiveAnimationsEnabled?: (enabled: boolean) => void;
  prefersReducedMotion?: boolean;
}

export function AppearanceSettingsSection({
  theme,
  changeTheme,
  festiveAnimationsEnabled = true,
  setFestiveAnimationsEnabled,
  prefersReducedMotion = false,
}: AppearanceSettingsSectionProps) {
  return (
    <div data-testid="settings-section-appearance">
      <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
        Color Themes
      </h4>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-6">
        {THEME_OPTIONS.map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid={`theme-option-${t.id}`}
            onClick={() => changeTheme(t.id)}
            className={`flex items-center gap-2 p-2.5 rounded-xl border text-xs font-semibold transition-all duration-200 text-left cursor-pointer
              ${
                theme === t.id
                  ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText shadow-md'
                  : 'bg-white/[0.02] border-white/[0.04] text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
              }`}
          >
            <span className={`w-3.5 h-3.5 rounded-full border ${t.bg} flex-shrink-0`} />
            <span className="truncate">{t.name}</span>
          </button>
        ))}
      </div>

      {theme === 'christmas' && setFestiveAnimationsEnabled && (
        <div className="bg-white/[0.02] border border-white/[0.04] rounded-xl p-4 text-xs">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="font-semibold text-slate-300">Festive animations</p>
              <p className="text-[10px] text-slate-500">
                {prefersReducedMotion
                  ? 'Paused automatically because OS Reduce Motion is enabled'
                  : 'Falling snow, sleigh glide, snowman bounce, and check-off sparkles'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={festiveAnimationsEnabled}
              aria-label="Festive animations"
              data-testid="festive-animations-toggle"
              onClick={() => setFestiveAnimationsEnabled(!festiveAnimationsEnabled)}
              className={`w-9 h-5 rounded-full p-0.5 transition-colors cursor-pointer focus:outline-none relative shrink-0
                ${festiveAnimationsEnabled ? 'bg-themeAccentFrom' : 'bg-slate-800'}`}
            >
              <div
                className={`w-4 h-4 bg-white rounded-full transition-transform duration-200
                ${festiveAnimationsEnabled ? 'translate-x-4' : 'translate-x-0'}`}
              />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

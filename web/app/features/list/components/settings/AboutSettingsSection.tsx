import { WEB_VERSION } from '~/constants/changelog';

export interface AboutSettingsSectionProps {
  setIsProfileOpen: (open: boolean) => void;
  setIsChangelogOpenedManually: (open: boolean) => void;
}

export function AboutSettingsSection({
  setIsProfileOpen,
  setIsChangelogOpenedManually,
}: AboutSettingsSectionProps) {
  return (
    <div data-testid="settings-section-about" className="space-y-4">
      <div className="bg-white/[0.02] border border-white/[0.04] rounded-xl p-4 text-xs">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="font-bold text-slate-200 text-sm">sYnX Web</span>
          <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
            {WEB_VERSION}
          </span>
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          Fast, real-time task lists synced across web, mobile, and Wear OS.
        </p>
      </div>

      <div className="space-y-2">
        <button
          type="button"
          onClick={() => {
            setIsProfileOpen(false);
            setIsChangelogOpenedManually(true);
          }}
          className="w-full flex items-center justify-between text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.05] rounded-xl px-4 py-3 transition-all duration-200 cursor-pointer"
        >
          <span>What&apos;s new? / Version Log</span>
          <span className="text-[10px] text-slate-500">View</span>
        </button>

        <a
          href="/privacy"
          className="w-full flex items-center justify-between text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.05] rounded-xl px-4 py-3 transition-all duration-200"
        >
          <span>Privacy Policy</span>
          <span className="text-[10px] text-slate-500">Open</span>
        </a>
      </div>
    </div>
  );
}

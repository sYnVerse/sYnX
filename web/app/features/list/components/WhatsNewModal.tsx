import { WEB_CHANGELOG, WEB_VERSION } from '~/constants/changelog';
import { sortChangelogItems } from '@synx/shared';
import { WebModal } from '~/components/WebModal';
import { ChristmasSnowflakeIcon } from './ChristmasDecorations';

interface WhatsNewModalProps {
  isChangelogOpen: boolean;
  handleCloseChangelog: () => void;
  isChristmasTheme?: boolean;
  onEnableChristmasTheme?: () => void;
}

export function WhatsNewModal({
  isChangelogOpen,
  handleCloseChangelog,
  isChristmasTheme = false,
  onEnableChristmasTheme,
}: WhatsNewModalProps) {
  return (
    <WebModal
      open={isChangelogOpen}
      onRequestClose={handleCloseChangelog}
      layout="scroll"
      panelClassName="max-w-md w-full shadow-2xl p-6 relative overflow-hidden text-slate-100"
    >
      {/* Glow design */}
      <div className="absolute -top-24 -right-24 w-48 h-48 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

      {/* Top Header */}
      <div className="flex items-center justify-between mb-4 border-b border-white/[0.08] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-extrabold text-slate-100 font-display">What&apos;s new?</h2>
            <span className="inline-flex items-center gap-1 leading-none text-xs font-bold text-emerald-400 bg-emerald-500/10 px-2 py-1 rounded-md border border-emerald-500/20 shrink-0">
              {isChristmasTheme && (
                <ChristmasSnowflakeIcon className="w-3.5 h-3.5 text-sky-300 shrink-0 block" />
              )}
              <span>{WEB_VERSION}</span>
            </span>
          </div>
          <p className="text-[11px] text-slate-400">Latest updates, features & fixes</p>
        </div>
        <button
          type="button"
          onClick={handleCloseChangelog}
          aria-label="Close what's new"
          className="text-slate-400 hover:text-slate-200 transition-colors bg-transparent cursor-pointer"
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

      {/* Changes list */}
      <div className="max-h-[55vh] overflow-y-auto pr-1 space-y-5 custom-scrollbar mb-5">
        {WEB_CHANGELOG.map((release) => {
          const isChristmasRelease = release.version === 'v7.4.0';
          return (
            <div key={release.version} className="space-y-2">
              <div className="flex items-center gap-2 border-b border-white/[0.04] pb-1">
                {isChristmasRelease && (
                  <ChristmasSnowflakeIcon className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                )}
                <span className="text-xs font-extrabold text-emerald-400">{release.version}</span>
                {release.date && <span className="text-[10px] text-slate-500">{release.date}</span>}
              </div>
              {isChristmasRelease && (isChristmasTheme || onEnableChristmasTheme) && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 rounded-xl border border-sky-200/20 bg-[#122533]/85 px-3 py-2.5">
                  <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                    <ChristmasSnowflakeIcon className="w-4 h-4 text-sky-300 shrink-0 mt-0.5 sm:mt-0 block" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-100 leading-snug">
                        Winter Night Christmas Theme
                      </p>
                      <p className="text-[10px] text-slate-400 leading-snug">
                        Frosted ice chrome, snow &amp; festive animations
                      </p>
                    </div>
                  </div>
                  {isChristmasTheme ? (
                    <span
                      data-testid="whats-new-christmas-active"
                      className="self-start sm:self-center inline-flex items-center gap-1.5 leading-none shrink-0 whitespace-nowrap rounded-lg bg-emerald-600/20 border border-emerald-500/40 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300"
                    >
                      <ChristmasSnowflakeIcon className="w-3 h-3 text-emerald-300 shrink-0 block" />
                      <span>Christmas Theme Active</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      data-testid="whats-new-enable-christmas"
                      onClick={onEnableChristmasTheme}
                      className="self-start sm:self-center shrink-0 whitespace-nowrap rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-[11px] font-bold text-white transition-colors cursor-pointer shadow-sm"
                    >
                      Enable Christmas Theme
                    </button>
                  )}
                </div>
              )}
              <div className="space-y-2.5">
                {sortChangelogItems(release.changes).map((item, i) => (
                  <div key={i} className="flex items-start gap-2.5 text-xs">
                    <span
                      className={`inline-flex items-center justify-center shrink-0 w-11 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide text-center ${
                        item.type === 'NEW'
                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                          : item.type === 'IMPR'
                            ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30'
                            : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                      }`}
                    >
                      {item.type}
                    </span>
                    <span className="text-slate-300 leading-relaxed">{item.text}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* Primary Action Button */}
      <button
        type="button"
        onClick={handleCloseChangelog}
        className="w-full text-center text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-600 rounded-xl py-3 transition-all cursor-pointer shadow-md active:scale-[0.98]"
      >
        Got it!
      </button>
    </WebModal>
  );
}

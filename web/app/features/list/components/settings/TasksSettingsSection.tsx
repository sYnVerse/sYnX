function BehaviorToggleRow({
  title,
  description,
  checked,
  testId,
  onToggle,
  bordered = false,
}: {
  title: string;
  description: string;
  checked: boolean;
  testId: string;
  onToggle: () => void;
  bordered?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-3 ${bordered ? 'pt-3 mt-3 border-t border-white/[0.04]' : ''}`}
    >
      <div>
        <p className="font-semibold text-slate-300">{title}</p>
        <p className="text-[10px] text-slate-500">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        data-testid={testId}
        onClick={onToggle}
        className={`w-9 h-5 rounded-full p-0.5 transition-colors cursor-pointer focus:outline-none relative shrink-0
          ${checked ? 'bg-themeAccentFrom' : 'bg-slate-800'}`}
      >
        <div
          className={`w-4 h-4 bg-white rounded-full transition-transform duration-200
          ${checked ? 'translate-x-4' : 'translate-x-0'}`}
        />
      </button>
    </div>
  );
}

function TaskDataTools(props: {
  isLoggedIn: boolean;
  handleExportData: () => void;
  handleExportCompletionsCsv: () => void;
  setIsProfileOpen: (open: boolean) => void;
  onOpenKeyboardShortcuts?: () => void;
  onOpenTimeInsights?: () => void;
}) {
  return (
    <div>
      <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
        Data &amp; Tools
      </h4>
      <div className="space-y-2">
        <button
          type="button"
          onClick={props.handleExportData}
          className="w-full flex items-center justify-between text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.05] rounded-xl px-4 py-3 transition-all duration-200 cursor-pointer"
        >
          <span>Export All Lists (JSON)</span>
          <span className="text-[10px] text-slate-500">Download</span>
        </button>

        {props.isLoggedIn && (
          <button
            type="button"
            data-testid="export-completions-csv"
            onClick={props.handleExportCompletionsCsv}
            className="w-full flex items-center justify-between text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.05] rounded-xl px-4 py-3 transition-all duration-200 cursor-pointer"
          >
            <span>Export Completions (CSV)</span>
            <span className="text-[10px] text-slate-500">Download</span>
          </button>
        )}

        {props.onOpenTimeInsights && (
          <button
            type="button"
            data-testid="profile-open-time-insights"
            onClick={() => {
              props.setIsProfileOpen(false);
              props.onOpenTimeInsights?.();
            }}
            className="w-full flex items-center justify-between text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.05] rounded-xl px-4 py-3 transition-all duration-200 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <span className="text-sm leading-none">📊</span>
              Time Insights
            </span>
            <span className="text-[10px] text-slate-500">Dashboard</span>
          </button>
        )}

        {props.onOpenKeyboardShortcuts && (
          <button
            type="button"
            data-testid="open-keyboard-shortcuts-btn"
            onClick={props.onOpenKeyboardShortcuts}
            className="w-full flex items-center justify-between text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.05] rounded-xl px-4 py-3 transition-all duration-200 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <kbd className="inline-flex items-center justify-center w-5 h-5 text-[10px] font-mono font-bold text-themeAccentText bg-themeAccentBg border border-themeAccentRing/30 rounded">
                ?
              </kbd>
              Keyboard shortcuts
            </span>
            <span className="text-[10px] text-slate-500">View</span>
          </button>
        )}
      </div>
    </div>
  );
}

export interface TasksSettingsSectionProps {
  isLoggedIn: boolean;
  smartQuickAddEnabled: boolean;
  setSmartQuickAddEnabled: (enabled: boolean) => void;
  archiveSuggestionsEnabled?: boolean;
  setArchiveSuggestionsEnabled?: (enabled: boolean) => void;
  handleExportData: () => void;
  handleExportCompletionsCsv: () => void;
  setIsProfileOpen: (open: boolean) => void;
  onOpenKeyboardShortcuts?: () => void;
  onOpenTimeInsights?: () => void;
}

export function TasksSettingsSection(props: TasksSettingsSectionProps) {
  const archiveEnabled = props.archiveSuggestionsEnabled ?? true;
  return (
    <div data-testid="settings-section-tasks">
      <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
        Task Input &amp; Behavior
      </h4>
      <div className="bg-white/[0.02] border border-white/[0.04] rounded-xl p-4 mb-6 text-xs">
        <BehaviorToggleRow
          title="Smart Quick Add"
          description="Detect dates, times, repeats, priority, and duration as you type"
          checked={props.smartQuickAddEnabled}
          testId="smart-quick-add-toggle"
          onToggle={() => props.setSmartQuickAddEnabled(!props.smartQuickAddEnabled)}
        />
        {props.isLoggedIn && props.setArchiveSuggestionsEnabled && (
          <BehaviorToggleRow
            title="Suggest archiving completed lists"
            description="Prompt to archive when you finish the last task in a list"
            checked={archiveEnabled}
            testId="archive-suggestions-toggle"
            onToggle={() => props.setArchiveSuggestionsEnabled?.(!archiveEnabled)}
            bordered
          />
        )}
      </div>
      <TaskDataTools
        isLoggedIn={props.isLoggedIn}
        handleExportData={props.handleExportData}
        handleExportCompletionsCsv={props.handleExportCompletionsCsv}
        setIsProfileOpen={props.setIsProfileOpen}
        onOpenKeyboardShortcuts={props.onOpenKeyboardShortcuts}
        onOpenTimeInsights={props.onOpenTimeInsights}
      />
    </div>
  );
}

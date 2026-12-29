import { GoogleTasksSettingsCard } from '../GoogleTasksSettingsCard';
import { MCP_CLAUDE_CODE_COMMAND, MCP_ENDPOINT_URL, MCP_VSCODE_INSTALL_URL } from '~/constants/mcp';

export interface IntegrationsSettingsSectionProps {
  isOpen: boolean;
  isLoggedIn: boolean;
  showToast: (msg: string) => void;
}

export function IntegrationsSettingsSection({
  isOpen,
  isLoggedIn,
  showToast,
}: IntegrationsSettingsSectionProps) {
  return (
    <div data-testid="settings-section-integrations">
      <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
        Connect AI Assistant (MCP)
      </h4>
      <div
        className="bg-white/[0.02] border border-white/[0.04] rounded-xl p-4 mb-6 text-xs space-y-3"
        data-testid="mcp-settings-card"
      >
        <p className="text-[11px] text-slate-400 leading-relaxed">
          Connect Claude Code, VS Code, Cursor, or Gemini CLI over Streamable HTTP with sYnID OAuth
          2.1.
        </p>
        <div className="flex items-center gap-1.5 bg-slate-950 border border-white/[0.08] rounded-lg px-2.5 py-2">
          <code className="text-[11px] font-mono text-emerald-300 truncate flex-1 select-all">
            {MCP_ENDPOINT_URL}
          </code>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(MCP_ENDPOINT_URL).catch(() => {});
              showToast('✓ Copied MCP endpoint URL!');
            }}
            className="text-[10px] font-semibold text-slate-300 hover:text-themeAccentText bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded px-2 py-1 shrink-0 transition-colors cursor-pointer"
          >
            Copy URL
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={MCP_VSCODE_INSTALL_URL}
            className="inline-flex items-center justify-center rounded-lg bg-themeAccentFrom hover:bg-themeAccentTo px-3 py-1.5 text-[11px] font-semibold text-white transition-colors"
          >
            Install in VS Code
          </a>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(MCP_CLAUDE_CODE_COMMAND).catch(() => {});
              showToast('✓ Copied Claude Code command!');
            }}
            className="inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
          >
            Copy Claude Code cmd
          </button>
          <a
            href="/features#mcp"
            className="inline-flex items-center justify-center rounded-lg border border-white/10 bg-transparent hover:bg-white/[0.05] px-3 py-1.5 text-[11px] font-semibold text-slate-300 hover:text-white transition-colors"
          >
            All setup guides
          </a>
        </div>
      </div>

      <GoogleTasksSettingsCard isOpen={isOpen} isLoggedIn={isLoggedIn} showToast={showToast} />
    </div>
  );
}

import {
  MCP_CLAUDE_CODE_COMMAND,
  MCP_ENDPOINT_URL,
  MCP_VSCODE_CONFIG,
  MCP_VSCODE_INSTALL_URL,
} from '@synx/shared/mcp';

export { MCP_CLAUDE_CODE_COMMAND, MCP_ENDPOINT_URL, MCP_VSCODE_CONFIG, MCP_VSCODE_INSTALL_URL };

export const MCP_RESOURCE_METADATA_URL =
  'https://synx.christran.io/.well-known/oauth-protected-resource';
export const MCP_SERVER_CARD_URL = 'https://synx.christran.io/.well-known/mcp/server-card.json';
export const MCP_MANIFEST_URL = 'https://synx.christran.io/.well-known/mcp';

export const MCP_CURSOR_CONFIG = JSON.stringify(
  {
    mcpServers: {
      synx: {
        url: MCP_ENDPOINT_URL,
      },
    },
  },
  null,
  2,
);

export const MCP_GEMINI_CLI_CONFIG = JSON.stringify(
  {
    mcpServers: {
      synx: {
        httpUrl: MCP_ENDPOINT_URL,
      },
    },
  },
  null,
  2,
);

export interface McpClientSnippet {
  id: 'claude-code' | 'vscode' | 'cursor' | 'gemini-cli';
  label: string;
  hint: string;
  snippet: string;
  copyLabel: string;
  installUrl?: string;
  installLabel?: string;
}

export const MCP_CLIENT_SNIPPETS: readonly McpClientSnippet[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    hint: 'Run in your terminal to add sYnX over Streamable HTTP:',
    snippet: MCP_CLAUDE_CODE_COMMAND,
    copyLabel: 'Copy command',
  },
  {
    id: 'vscode',
    label: 'VS Code',
    hint: 'Add to .vscode/mcp.json or install with one click:',
    snippet: MCP_VSCODE_CONFIG,
    copyLabel: 'Copy JSON',
    installUrl: MCP_VSCODE_INSTALL_URL,
    installLabel: 'Install in VS Code',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    hint: 'Add to .cursor/mcp.json (or ~/.cursor/mcp.json):',
    snippet: MCP_CURSOR_CONFIG,
    copyLabel: 'Copy JSON',
  },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    hint: 'Add to ~/.gemini/settings.json (or .gemini/settings.json):',
    snippet: MCP_GEMINI_CLI_CONFIG,
    copyLabel: 'Copy JSON',
  },
];

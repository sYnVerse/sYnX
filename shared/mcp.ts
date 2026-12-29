export const MCP_ENDPOINT_URL = 'https://synx.christran.io/mcp';
export const MCP_SETUP_GUIDES_URL = 'https://synx.christran.io/features#mcp';
export const MCP_CLAUDE_CODE_COMMAND = `claude mcp add --transport http synx ${MCP_ENDPOINT_URL}`;
export const MCP_VSCODE_CONFIG = JSON.stringify(
  {
    servers: {
      synx: {
        type: 'http',
        url: MCP_ENDPOINT_URL,
      },
    },
  },
  null,
  2,
);
export const MCP_VSCODE_INSTALL_URL = `vscode:mcp/install?${encodeURIComponent(
  JSON.stringify({
    name: 'synx',
    type: 'http',
    url: MCP_ENDPOINT_URL,
  }),
)}`;

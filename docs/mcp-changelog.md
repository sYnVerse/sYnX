# sYnX MCP Server Changelog

Independent SemVer changelog for the sYnX remote MCP server (`MCP_SERVER_VERSION` in `backend/services/mcp-server.server.ts`).
Dates use plain Pacific calendar dates (`America/Los_Angeles`).

## v1.1.0 (2026-12-31)

### Added

- `2026-07-28` stateless MCP protocol support with `server/discover`, cache hint TTLs (`SEP-2549`), and portable JSON Schema fixes (`7f22e7d`, PR #614).
- Discovery endpoints: SEP-1649 Server Card (`/.well-known/mcp/server-card.json`), SEP-1960 Manifest (`/.well-known/mcp`), and Official MCP Registry `server.json` (PR #533 via release #528, `58d4bbb`).
- Rich MCP server metadata (`description`, `websiteUrl`, HTTPS `icons`, and `resource_name`) across `initialize`, Server Card, Manifest, and OAuth Protected Resource Metadata (`7cb7dee`, PR #612).
- Sentry MCP tracing instrumentation (`backend/services/mcp-sentry.server.ts`, release #547, `00a419a`) and opaque sYnID user UUID attribution (`7cea0db`, PR #630).

### Changed

- Hardened resource-scoped OAuth audience isolation, per-tool scope enforcement, verified `list_activity` attribution, and per-client rate limiting (PR #533 via release #528, `58d4bbb`).
- Internal Code Health refactoring, formatting, and lint warning cleanup (`48c26fe` PR #557, `f8b1e70`, `6cef224` PR #615).
- Extracted single-source `MCP_SERVER_VERSION` constant and wired `MCP_SERVER_INFO.version` so `initialize`, `server/discover`, `/.well-known/mcp/server-card.json`, and `/.well-known/mcp` stay in sync (Issue #639).

## v1.0.0 (2026-12-24)

### Added

- Initial OAuth-protected remote Streamable HTTP MCP server at `/mcp` with `/.well-known/oauth-protected-resource` metadata and core task/list tools (`efca1be`, PR #527).

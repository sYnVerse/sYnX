-- Migration number: 0019 	 2026-12-24
--
-- Adds optional verified OAuth client identifier (e.g. `mcp:<clientId>`) to
-- list_activity so List History accurately traces which AI/MCP client made
-- each change from signed JWT claims rather than client-supplied headers.

ALTER TABLE list_activity ADD COLUMN actor_client_id TEXT;

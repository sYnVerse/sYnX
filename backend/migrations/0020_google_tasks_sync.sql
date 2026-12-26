-- Migration number: 0020 	 2026-12-26
--
-- Google Tasks two-way sync alongside device calendar sync (#203).
-- Additive schema only: adds todos.updated_at for two-way conflict resolution
-- plus tables for encrypted Google connections, list/task links, retry queue,
-- and server-side OAuth PKCE state.

ALTER TABLE todos ADD COLUMN updated_at INTEGER;

UPDATE todos SET updated_at = created_at WHERE updated_at IS NULL;

CREATE TABLE IF NOT EXISTS google_connections (
  user_id TEXT PRIMARY KEY,
  google_account_id TEXT NOT NULL,
  google_email TEXT,
  encrypted_refresh_token TEXT NOT NULL,
  scope TEXT NOT NULL,
  sync_enabled INTEGER NOT NULL DEFAULT 1,
  needs_reconnect INTEGER NOT NULL DEFAULT 0,
  last_sync_at INTEGER,
  last_pull_at INTEGER,
  last_pull_changed_at INTEGER,
  last_error TEXT,
  last_error_at INTEGER,
  daily_request_date TEXT,
  daily_request_count INTEGER NOT NULL DEFAULT 0,
  connected_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS google_list_links (
  list_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  google_list_id TEXT NOT NULL,
  google_list_title TEXT NOT NULL,
  sync_enabled INTEGER NOT NULL DEFAULT 1,
  is_imported INTEGER NOT NULL DEFAULT 0,
  last_updated_min TEXT,
  last_synced_at INTEGER,
  last_error TEXT,
  UNIQUE(user_id, google_list_id),
  FOREIGN KEY(list_id) REFERENCES lists(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_google_list_links_user
  ON google_list_links(user_id);

CREATE TABLE IF NOT EXISTS google_task_links (
  todo_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  list_id TEXT NOT NULL,
  google_list_id TEXT NOT NULL,
  google_task_id TEXT NOT NULL,
  etag TEXT,
  synced_text TEXT,
  synced_due_date TEXT,
  synced_completed INTEGER NOT NULL DEFAULT 0,
  synced_parent_id TEXT,
  synced_notes_meta TEXT,
  last_synced_at INTEGER NOT NULL,
  UNIQUE(user_id, google_list_id, google_task_id),
  FOREIGN KEY(todo_id) REFERENCES todos(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_google_task_links_user_list
  ON google_task_links(user_id, list_id);

CREATE TABLE IF NOT EXISTS google_sync_queue (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  op_type TEXT NOT NULL,
  list_id TEXT,
  todo_id TEXT,
  google_list_id TEXT,
  google_task_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER NOT NULL,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_google_sync_queue_due
  ON google_sync_queue(next_retry_at, attempts);

CREATE INDEX IF NOT EXISTS idx_google_sync_queue_user
  ON google_sync_queue(user_id, op_type);

CREATE TABLE IF NOT EXISTS google_oauth_states (
  state TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  return_to TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_google_oauth_states_expires
  ON google_oauth_states(expires_at);

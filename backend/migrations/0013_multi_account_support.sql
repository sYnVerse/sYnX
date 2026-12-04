-- Multi-account support (#270):
-- 1. Server-side per-browser web account vault mapping an HttpOnly vault_id
--    cookie to up to 5 active signed-in sYnX accounts.
-- 2. Allow multiple signed-in users on mobile to register the same device push
--    token simultaneously (UNIQUE(user_id, token) instead of UNIQUE(token)).

CREATE TABLE IF NOT EXISTS web_account_slots (
  vault_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  display_name TEXT,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  session_id TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (vault_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_web_account_slots_vault ON web_account_slots(vault_id, updated_at DESC);

CREATE TABLE device_tokens_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token TEXT NOT NULL,
  platform TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(user_id, token)
);

INSERT OR IGNORE INTO device_tokens_new (id, user_id, token, platform, updated_at)
  SELECT id, user_id, token, platform, updated_at FROM device_tokens;

DROP TABLE device_tokens;

ALTER TABLE device_tokens_new RENAME TO device_tokens;

CREATE INDEX IF NOT EXISTS idx_device_tokens_user_id ON device_tokens(user_id);

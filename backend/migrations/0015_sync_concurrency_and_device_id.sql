ALTER TABLE todos ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE lists ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE device_tokens ADD COLUMN device_id TEXT;
CREATE INDEX IF NOT EXISTS idx_device_tokens_user_device ON device_tokens(user_id, device_id);

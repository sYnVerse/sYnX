ALTER TABLE device_tokens ADD COLUMN channel TEXT;
ALTER TABLE device_tokens ADD COLUMN runtime_version TEXT;
ALTER TABLE device_tokens ADD COLUMN app_version TEXT;
ALTER TABLE device_tokens ADD COLUMN build_version INTEGER;
CREATE INDEX IF NOT EXISTS idx_device_tokens_channel_platform ON device_tokens(channel, platform);

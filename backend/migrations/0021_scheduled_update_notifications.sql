-- Migration number: 0021 	 2026-12-26
--
-- Deferred release, OTA, and native-build push notification queue (#546).
-- Non-urgent update broadcasts arriving outside the configured delivery window
-- are enqueued here with a unique idempotency_key and dispatched by the
-- existing every-minute Worker cron when scheduled_for <= now.

CREATE TABLE IF NOT EXISTS scheduled_update_notifications (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  platform TEXT NOT NULL,
  channel TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  scheduled_for INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  targeted INTEGER,
  sent INTEGER,
  failed INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  sent_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_scheduled_update_notifications_due
  ON scheduled_update_notifications(status, scheduled_for);

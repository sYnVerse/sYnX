-- Per-user notification opt-out for shared lists (#484)
ALTER TABLE shared_list_access ADD COLUMN notifications_muted INTEGER NOT NULL DEFAULT 0;

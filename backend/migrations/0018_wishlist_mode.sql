-- Wishlist Mode & Surprise Mode (#489)
ALTER TABLE lists ADD COLUMN is_wishlist INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lists ADD COLUMN hide_claims_from_owner INTEGER NOT NULL DEFAULT 1;

ALTER TABLE todos ADD COLUMN item_url TEXT;
ALTER TABLE todos ADD COLUMN item_price TEXT;
ALTER TABLE todos ADD COLUMN item_image_url TEXT;
ALTER TABLE todos ADD COLUMN item_notes TEXT;
ALTER TABLE todos ADD COLUMN claimed_at INTEGER;
ALTER TABLE todos ADD COLUMN claimed_by_user_id TEXT;
ALTER TABLE todos ADD COLUMN claimed_by_name TEXT;
ALTER TABLE todos ADD COLUMN claimer_token_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_todos_list_claimed_at
  ON todos(list_id, claimed_at)
  WHERE claimed_at IS NOT NULL;

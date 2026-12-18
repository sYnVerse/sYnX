-- Phase 1 of Epic #447: preserve recurring task schedule anchors (#435)
ALTER TABLE todos ADD COLUMN recurrence_anchor_at INTEGER;
ALTER TABLE task_completions ADD COLUMN previous_recurrence_anchor_at INTEGER;

UPDATE todos
SET recurrence_anchor_at = reminder_at
WHERE recurrence IS NOT NULL
  AND recurrence != 'none'
  AND reminder_at IS NOT NULL
  AND recurrence_anchor_at IS NULL;

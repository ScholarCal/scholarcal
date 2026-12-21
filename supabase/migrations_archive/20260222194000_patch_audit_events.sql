/*
  # Patch audit_events to unified schema
*/

-- Add missing columns (idempotent)
ALTER TABLE audit_events
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS subject_id UUID,
  ADD COLUMN IF NOT EXISTS subject_table TEXT;

-- Enforce event_type check constraint
ALTER TABLE audit_events
  DROP CONSTRAINT IF EXISTS audit_events_event_type_check;

ALTER TABLE audit_events
  ADD CONSTRAINT audit_events_event_type_check
  CHECK (event_type IN (
    'ingest', 'merge', 'propose', 'confirm',
    'cancel', 'needs_review', 'sync_start', 'sync_end'
  ));

-- Replace RLS policies with user_id-based only
DROP POLICY IF EXISTS "Users can view their own audit events" ON audit_events;
DROP POLICY IF EXISTS "Users can insert audit events for own records" ON audit_events;

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users access own audit events" ON audit_events;
CREATE POLICY "Users access own audit events"
  ON audit_events
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS audit_events_user_idx
  ON audit_events (user_id, occurred_at DESC);

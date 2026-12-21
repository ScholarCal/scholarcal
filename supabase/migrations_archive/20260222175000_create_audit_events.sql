/*
  # Create audit_events table for commitment/event ledger logging
*/

CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  event_type text NOT NULL,
  actor_type text NOT NULL,
  actor_id text,
  payload jsonb DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  signature text
);

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'audit_events'
      AND policyname = 'Users can view their own audit events'
  ) THEN
    CREATE POLICY "Users can view their own audit events"
      ON audit_events
      FOR SELECT
      TO authenticated
      USING (
        actor_id = auth.uid()::text
        OR EXISTS (
          SELECT 1 FROM user_events ue
          WHERE ue.id::text = audit_events.entity_id
          AND ue.user_id = auth.uid()
        )
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'audit_events'
      AND policyname = 'Users can insert audit events for own records'
  ) THEN
    CREATE POLICY "Users can insert audit events for own records"
      ON audit_events
      FOR INSERT
      TO authenticated
      WITH CHECK (
        actor_id = auth.uid()::text
        OR EXISTS (
          SELECT 1 FROM user_events ue
          WHERE ue.id::text = audit_events.entity_id
          AND ue.user_id = auth.uid()
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS audit_events_entity_idx ON audit_events(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS audit_events_occurred_at_idx ON audit_events(occurred_at DESC);

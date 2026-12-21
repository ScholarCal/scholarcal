/*
  # Create event_links and sync_runs tables
*/

-- event_links
CREATE TABLE IF NOT EXISTS event_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_event_id UUID NOT NULL REFERENCES user_events(id) ON DELETE CASCADE,
  external_event_id UUID NOT NULL REFERENCES external_events(id) ON DELETE CASCADE,
  link_type TEXT NOT NULL DEFAULT 'source'
    CHECK (link_type IN ('source', 'mirror', 'reference')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_event_id, external_event_id)
);

CREATE INDEX IF NOT EXISTS event_links_user_event_idx
  ON event_links (user_event_id);

CREATE INDEX IF NOT EXISTS event_links_external_event_idx
  ON event_links (external_event_id);

ALTER TABLE event_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users access own event links" ON event_links;
CREATE POLICY "Users access own event links"
  ON event_links
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM user_events ue
      WHERE ue.id = event_links.user_event_id
        AND ue.user_id = auth.uid()
    )
  );

-- sync_runs
CREATE TABLE IF NOT EXISTS sync_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES calendar_integrations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'success', 'partial', 'failed')),
  events_fetched INTEGER NOT NULL DEFAULT 0,
  events_inserted INTEGER NOT NULL DEFAULT 0,
  events_updated INTEGER NOT NULL DEFAULT 0,
  events_staled INTEGER NOT NULL DEFAULT 0,
  error_detail JSONB,
  window_start TIMESTAMPTZ,
  window_end TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS sync_runs_connection_idx
  ON sync_runs (connection_id, started_at DESC);

CREATE INDEX IF NOT EXISTS sync_runs_user_idx
  ON sync_runs (user_id, started_at DESC);

ALTER TABLE sync_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users access own sync runs" ON sync_runs;
CREATE POLICY "Users access own sync runs"
  ON sync_runs
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'meeting_sessions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE meeting_sessions;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'meeting_summaries'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE meeting_summaries;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'meeting_recommendations'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE meeting_recommendations;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'meeting_action_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE meeting_action_items;
  END IF;
END
$$;

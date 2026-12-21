DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'meeting_transcript_segments'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE meeting_transcript_segments;
  END IF;
END $$;

-- Behavioural check of 20261120150000_meeting_live_insights.sql (MTG-028) on the
-- restored baseline. The knowledge index migrations it enqueues into are
-- (re-)applied first; both are idempotent.
\ir ../migrations/20261118130000_knowledge_chunks_vector_search.sql
\ir ../migrations/20261119100000_knowledge_meeting_people.sql
\ir ../migrations/20261120150000_meeting_live_insights.sql
-- Re-applying is a no-op.
\ir ../migrations/20261120150000_meeting_live_insights.sql

BEGIN;
INSERT INTO auth.users(id, email) VALUES
  ('b1111111-1111-4111-8111-111111111111', 'notes-owner@example.invalid')
ON CONFLICT DO NOTHING;
SET LOCAL session_replication_role = replica;
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tgrelid::regclass AS rel, tgname FROM pg_trigger WHERE tgname LIKE 'knowledge_enqueue_live_insights_%' LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ALWAYS TRIGGER %I', t.rel, t.tgname);
  END LOOP;
END $$;

DO $$
DECLARE
  v_owner uuid := 'b1111111-1111-4111-8111-111111111111';
  v_meeting uuid := gen_random_uuid();
  v_count int;
BEGIN
  INSERT INTO public.meeting_sessions(id, user_id, title, started_at)
  VALUES (v_meeting, v_owner, 'CS 101 lecture', '2026-11-20T15:00Z');
  DELETE FROM public.knowledge_index_queue;

  INSERT INTO public.meeting_live_insights(meeting_id, user_id, kind, text, normalized_key, transcript_ms)
  VALUES (v_meeting, v_owner, 'question', 'What is a K-map?', 'karnaugh map', 4000),
         (v_meeting, v_owner, 'topic', 'Boolean algebra', 'algebra boolean', 1000);
  ASSERT (SELECT count(*) FROM public.knowledge_index_queue WHERE source_type = 'meeting_summary' AND source_id = v_meeting::text) = 1,
    'one insert statement must enqueue the meeting summary once';

  -- The dedupe key makes a repeat a no-op (the route upserts with ignoreDuplicates).
  INSERT INTO public.meeting_live_insights(meeting_id, user_id, kind, text, normalized_key, transcript_ms)
  VALUES (v_meeting, v_owner, 'question', 'what is a k map', 'karnaugh map', 9000)
  ON CONFLICT (meeting_id, kind, normalized_key) DO NOTHING;
  SELECT count(*) INTO v_count FROM public.meeting_live_insights WHERE meeting_id = v_meeting;
  ASSERT v_count = 2, 'a repeated question must not add a row';
  ASSERT (SELECT transcript_ms FROM public.meeting_live_insights WHERE meeting_id = v_meeting AND kind = 'question') = 4000,
    'the first sighting keeps its transcript time';

  DELETE FROM public.knowledge_index_queue;
  UPDATE public.meeting_live_insights SET answer = 'A grid for simplifying Boolean expressions.', answered_at = now()
  WHERE meeting_id = v_meeting AND kind = 'question';
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'meeting_summary' AND source_id = v_meeting::text),
    'storing an answer must re-index the meeting summary';

  DELETE FROM public.knowledge_index_queue;
  DELETE FROM public.meeting_live_insights WHERE meeting_id = v_meeting AND kind = 'topic';
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'meeting_summary' AND source_id = v_meeting::text),
    'a delete must re-index the meeting summary';

  BEGIN
    INSERT INTO public.meeting_live_insights(meeting_id, user_id, kind, text, normalized_key)
    VALUES (v_meeting, v_owner, 'summary', 'x', 'x');
    RAISE EXCEPTION 'unknown kinds must be rejected';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Deleting the meeting removes its notes (FK actions need the origin role).
  PERFORM set_config('session_replication_role', 'origin', true);
  DELETE FROM public.meeting_sessions WHERE id = v_meeting;
  ASSERT NOT EXISTS (SELECT 1 FROM public.meeting_live_insights WHERE meeting_id = v_meeting), 'notes cascade with the meeting';
END $$;

DO $$
BEGIN
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.meeting_live_insights'::regclass), 'RLS must be on';
  ASSERT NOT has_table_privilege('anon', 'public.meeting_live_insights', 'SELECT'), 'anon must not read notes';
  ASSERT (SELECT count(*) FROM pg_policies WHERE tablename = 'meeting_live_insights') = 4, 'owner policies for select/insert/update/delete';
END $$;
ROLLBACK;

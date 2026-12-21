-- Behavioural check of 20261118130000_knowledge_chunks_vector_search.sql on a
-- restored baseline (pgvector image). Run after scripts/test-schema-baseline.mjs:
-- the baseline re-application there requires an exact schema match, so this
-- forward migration must not be present before it.
\ir ../migrations/20261118130000_knowledge_chunks_vector_search.sql
-- Re-applying is a no-op.
\ir ../migrations/20261118130000_knowledge_chunks_vector_search.sql
-- Meeting people (KNW-006): action items and participants re-index meetings.
\ir ../migrations/20261119100000_knowledge_meeting_people.sql
\ir ../migrations/20261119100000_knowledge_meeting_people.sql

BEGIN;
INSERT INTO auth.users(id, email) VALUES
  ('a1111111-1111-4111-8111-111111111111', 'knowledge-owner@example.invalid'),
  ('a2222222-2222-4222-8222-222222222222', 'knowledge-other@example.invalid')
ON CONFLICT DO NOTHING;
-- Only this migration's triggers fire: the baseline's own user_events
-- triggers (reminders, provider sync) are out of scope here.
SET LOCAL session_replication_role = replica;
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tgrelid::regclass AS rel, tgname FROM pg_trigger WHERE tgname LIKE 'knowledge_enqueue_%' LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ALWAYS TRIGGER %I', t.rel, t.tgname);
  END LOOP;
END $$;

DO $$
DECLARE
  v_owner uuid := 'a1111111-1111-4111-8111-111111111111';
  v_other uuid := 'a2222222-2222-4222-8222-222222222222';
  v_event uuid;
  v_vec vector := array_fill(0.01::real, ARRAY[1536])::vector;
  v_count integer;
BEGIN
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.knowledge_chunks'::regclass), 'knowledge_chunks must have RLS';
  ASSERT NOT has_function_privilege('authenticated', 'public.search_knowledge_chunks(uuid,vector,text,integer,text[],timestamptz,timestamptz,double precision,double precision,integer)', 'EXECUTE'), 'search RPC must be service-role only';
  ASSERT has_function_privilege('service_role', 'public.search_knowledge_chunks(uuid,vector,text,integer,text[],timestamptz,timestamptz,double precision,double precision,integer)', 'EXECUTE'), 'service role must execute search RPC';
  ASSERT NOT has_table_privilege('authenticated', 'public.knowledge_chunks', 'INSERT'), 'clients must not write chunks';
  ASSERT NOT has_table_privilege('authenticated', 'public.knowledge_index_queue', 'SELECT'), 'queue is service-role only';
  ASSERT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname IN ('knowledge_chunks_embedding_hnsw_idx', 'knowledge_chunks_embedding_ivfflat_idx')), 'vector index must exist';

  -- An event write enqueues; a no-op update does not; a cancel does.
  INSERT INTO public.user_events(user_id, title, start_time, end_time, status)
  VALUES (v_owner, 'Golden grant review', '2026-11-03T15:00Z', '2026-11-03T16:00Z', 'confirmed')
  RETURNING id INTO v_event;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE user_id = v_owner AND source_type = 'calendar_event' AND source_id = v_event::text), 'event insert must enqueue';
  UPDATE public.knowledge_index_queue SET attempts = 3 WHERE source_id = v_event::text;
  UPDATE public.user_events SET title = title WHERE id = v_event;
  ASSERT (SELECT attempts FROM public.knowledge_index_queue WHERE source_id = v_event::text) = 3, 'no-op update must not enqueue';
  UPDATE public.user_events SET status = 'canceled' WHERE id = v_event;
  ASSERT (SELECT attempts FROM public.knowledge_index_queue WHERE source_id = v_event::text) = 0, 'cancel must re-enqueue';

  INSERT INTO public.knowledge_chunks(user_id, source_type, source_id, chunk_index, content, content_hash, metadata, occurred_at, embedding, embedded_at)
  VALUES
    (v_owner, 'calendar_event', v_event::text, 0, 'Calendar event: grant review', 'h1', '{"title":"Golden grant review"}', '2026-11-03T15:00Z', v_vec, now()),
    (v_other, 'note', 'n1', 0, 'Golden secret', 'h2', '{"title":"Golden"}', '2026-11-03T15:00Z', v_vec, now());

  SELECT count(*) INTO v_count FROM public.search_knowledge_chunks(v_owner, NULL, 'Golden', 10);
  ASSERT v_count = 1, format('keyword search must return only the owner''s chunk, got %s', v_count);
  SELECT count(*) INTO v_count FROM public.search_knowledge_chunks(v_owner, NULL, 'what did we decide in the grant meeting?', 10);
  ASSERT v_count = 1, format('a natural-language question must match on any term, got %s', v_count);
  SELECT count(*) INTO v_count FROM public.search_knowledge_chunks(v_owner, NULL, 'grant -review', 10);
  ASSERT v_count = 0, format('an exclusion must keep AND semantics, got %s', v_count);
  SELECT count(*) INTO v_count FROM public.search_knowledge_chunks(v_owner, v_vec, 'unrelated words', 10);
  ASSERT v_count = 1, format('semantic search must return only the owner''s chunk, got %s', v_count);
  SELECT count(*) INTO v_count FROM public.search_knowledge_chunks(NULL, v_vec, 'Golden', 10);
  ASSERT v_count = 0, 'a null owner must match nothing';
  SELECT count(*) INTO v_count FROM public.match_related_knowledge(v_owner, 'calendar_event', v_event::text, 10);
  ASSERT v_count = 0, 'related must exclude the anchor and other owners';

  -- A long transcript that out-ranks everything must not crowd the page:
  -- at most two chunks per source, capped before the limit.
  INSERT INTO public.knowledge_chunks(user_id, source_type, source_id, chunk_index, content, content_hash, metadata, occurred_at, embedding, embedded_at)
  SELECT v_owner, 'meeting_transcript', 'long-meeting', g, repeat('Golden Golden Golden budget ', 5), 'ht' || g, '{"title":"Golden sync"}', '2026-11-02T15:00Z', v_vec, now()
  FROM generate_series(0, 39) g;
  INSERT INTO public.knowledge_chunks(user_id, source_type, source_id, chunk_index, content, content_hash, metadata, occurred_at, embedding, embedded_at)
  VALUES (v_owner, 'note', 'golden-note', 0, 'Travel plan mentions Golden once', 'hn', '{"title":"Trip"}', '2026-11-01T15:00Z', v_vec, now());
  SELECT count(*) INTO v_count FROM public.search_knowledge_chunks(v_owner, NULL, 'Golden', 5);
  ASSERT v_count = 4, format('keyword page must hold 2 transcript chunks + note + event, got %s', v_count);
  ASSERT (SELECT count(*) FROM public.search_knowledge_chunks(v_owner, NULL, 'Golden', 5) s WHERE s.source_type = 'meeting_transcript') = 2, 'at most two chunks per source';
  ASSERT EXISTS (SELECT 1 FROM public.search_knowledge_chunks(v_owner, NULL, 'Golden', 5) s WHERE s.source_id = 'golden-note'), 'the note must survive the transcript';
  ASSERT EXISTS (SELECT 1 FROM public.search_knowledge_chunks(v_owner, v_vec, 'Golden', 5) s WHERE s.source_id = 'golden-note'), 'hybrid: the note must survive the transcript';
  ASSERT (SELECT count(*) FROM public.search_knowledge_chunks(v_owner, v_vec, 'Golden', 5) s WHERE s.source_type = 'meeting_transcript') = 2, 'hybrid: at most two chunks per source';
END $$;

-- Metadata-only edits of indexed columns re-enqueue (KNW-004).
DO $$
DECLARE
  v_owner uuid := 'a1111111-1111-4111-8111-111111111111';
  v_other uuid := 'a2222222-2222-4222-8222-222222222222';
  v_meeting uuid := gen_random_uuid();
  v_note uuid;
  v_event uuid;
  v_inbox uuid;
  v_sent uuid;
BEGIN
  INSERT INTO public.notes(id, user_id, title, content_json, plain_text, schema_version, version, tags, source_provider, source_metadata, is_pinned, created_at, updated_at, meeting_id, occurred_at)
  VALUES (gen_random_uuid(), v_owner, 'Grant prep', '{}', 'body', 1, 1, ARRAY['a'], 'scholarcal', '{}', false, now(), now(), v_meeting, now())
  RETURNING id INTO v_note;
  INSERT INTO public.user_events(user_id, title, start_time, end_time, status)
  VALUES (v_owner, 'Standup', '2026-11-03T15:00Z', '2026-11-03T16:00Z', 'confirmed')
  RETURNING id INTO v_event;
  INSERT INTO public.inbox_messages(id, user_id, provider, message_id, from_email, received_at)
  VALUES (gen_random_uuid(), v_owner, 'google', 'm1', 'a@example.com', now())
  RETURNING id INTO v_inbox;
  INSERT INTO public.sent_emails(id, user_id, provider, recipient_to, subject, sent_at, created_at)
  VALUES (gen_random_uuid(), v_owner, 'google', ARRAY['b@example.com'], 'Hi', now(), now())
  RETURNING id INTO v_sent;
  INSERT INTO public.meeting_summaries(id, meeting_id, user_id, style, summary_markdown, decisions, risks, created_at, updated_at)
  VALUES (gen_random_uuid(), v_meeting, v_owner, 'briefing', 'Summary', '[]', '[]', now(), now());

  DELETE FROM public.knowledge_index_queue;
  UPDATE public.notes SET tags = ARRAY['b'] WHERE id = v_note;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'note' AND source_id = v_note::text), 'note tags change must enqueue';
  DELETE FROM public.knowledge_index_queue;
  UPDATE public.notes SET archived_at = now() WHERE id = v_note;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'note' AND source_id = v_note::text), 'note archive must enqueue';
  DELETE FROM public.knowledge_index_queue;
  UPDATE public.notes SET is_pinned = true WHERE id = v_note;
  ASSERT NOT EXISTS (SELECT 1 FROM public.knowledge_index_queue), 'an unindexed column must not enqueue';

  UPDATE public.user_events SET all_day = true WHERE id = v_event;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'calendar_event' AND source_id = v_event::text), 'event all_day change must enqueue';
  DELETE FROM public.knowledge_index_queue;
  UPDATE public.user_events SET kind = 'task_block' WHERE id = v_event;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'calendar_event' AND source_id = v_event::text), 'event kind change must enqueue';
  DELETE FROM public.knowledge_index_queue;

  UPDATE public.inbox_messages SET from_email = 'c@example.com' WHERE id = v_inbox;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'email' AND source_id = 'inbox:' || v_inbox::text), 'inbox sender change must enqueue';
  DELETE FROM public.knowledge_index_queue;
  UPDATE public.sent_emails SET subject = 'Hello' WHERE id = v_sent;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'email' AND source_id = 'sent:' || v_sent::text), 'sent mail edit must enqueue';
  DELETE FROM public.knowledge_index_queue;

  -- A meeting note's indexed text depends on its meeting summary.
  UPDATE public.meeting_summaries SET headline = 'Decided' WHERE meeting_id = v_meeting;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'note' AND source_id = v_note::text), 'summary change must enqueue the meeting note';
  DELETE FROM public.knowledge_index_queue;

  -- Moving a row to another owner re-indexes it for both (old chunks go).
  UPDATE public.notes SET user_id = v_other WHERE id = v_note;
  ASSERT (SELECT count(*) FROM public.knowledge_index_queue WHERE source_type = 'note' AND source_id = v_note::text AND user_id IN (v_owner, v_other)) = 2, 'owner change must enqueue old and new owner';
END $$;

-- Shared-calendar events are only searchable while the owner can read them
-- (owner of the calendar or accepted member, as lib/sharedCalendars/access.ts).
DO $$
DECLARE
  v_owner uuid := 'a1111111-1111-4111-8111-111111111111';
  v_other uuid := 'a2222222-2222-4222-8222-222222222222';
  v_cal uuid := gen_random_uuid();
  v_event uuid;
  v_personal uuid;
  v_vec vector := array_fill(0.02::real, ARRAY[1536])::vector;
  v_count integer;
BEGIN
  INSERT INTO public.shared_calendars(id, name, owner_id, calendar_type, default_member_visibility)
  VALUES (v_cal, 'Board', v_other, 'collaborative', false);
  INSERT INTO public.shared_calendar_members(id, calendar_id, user_id, role, accepted_at, can_view_owner_calendar)
  VALUES (gen_random_uuid(), v_cal, v_owner, 'editor', now(), false);
  INSERT INTO public.user_events(user_id, title, start_time, end_time, status, shared_calendar_id)
  VALUES (v_owner, 'Zebra board review', '2026-11-05T15:00Z', '2026-11-05T16:00Z', 'confirmed', v_cal)
  RETURNING id INTO v_event;
  INSERT INTO public.user_events(user_id, title, start_time, end_time, status)
  VALUES (v_owner, 'Zebra personal', '2026-11-05T15:00Z', '2026-11-05T16:00Z', 'confirmed')
  RETURNING id INTO v_personal;
  INSERT INTO public.knowledge_chunks(user_id, source_type, source_id, chunk_index, content, content_hash, metadata, occurred_at, embedding, embedded_at)
  VALUES
    (v_owner, 'calendar_event', v_event::text, 0, 'Calendar event: Zebra board review', 'hz1', jsonb_build_object('title', 'Zebra board review', 'calendar_id', v_cal), '2026-11-05T15:00Z', v_vec, now()),
    (v_owner, 'calendar_event', v_personal::text, 0, 'Calendar event: Zebra personal', 'hz2', '{"title":"Zebra personal"}', '2026-11-05T15:00Z', v_vec, now());

  SELECT count(*) INTO v_count FROM public.search_knowledge_chunks(v_owner, NULL, 'Zebra', 10);
  ASSERT v_count = 2, format('a member sees their shared-calendar event, got %s', v_count);
  ASSERT (SELECT count(*) FROM public.match_related_knowledge(v_owner, 'calendar_event', v_personal::text, 10, ARRAY['calendar_event'], 0.1) r WHERE r.source_id = v_event::text) = 1, 'related includes it while a member';

  DELETE FROM public.knowledge_index_queue;
  DELETE FROM public.shared_calendar_members WHERE calendar_id = v_cal AND user_id = v_owner;
  -- Revocation is immediate at query time, before any re-index runs.
  ASSERT NOT EXISTS (SELECT 1 FROM public.search_knowledge_chunks(v_owner, NULL, 'Zebra', 10) s WHERE s.source_id = v_event::text), 'keyword search must hide a left calendar''s event';
  ASSERT NOT EXISTS (SELECT 1 FROM public.search_knowledge_chunks(v_owner, v_vec, 'Zebra', 10) s WHERE s.source_id = v_event::text), 'hybrid search must hide a left calendar''s event';
  ASSERT EXISTS (SELECT 1 FROM public.search_knowledge_chunks(v_owner, NULL, 'Zebra', 10) s WHERE s.source_id = v_personal::text), 'personal events stay visible';
  ASSERT NOT EXISTS (SELECT 1 FROM public.match_related_knowledge(v_owner, 'calendar_event', v_personal::text, 10, ARRAY['calendar_event'], 0.1) r WHERE r.source_id = v_event::text), 'related must hide a left calendar''s event';
  ASSERT NOT EXISTS (SELECT 1 FROM public.match_related_knowledge(v_owner, 'calendar_event', v_event::text, 10, ARRAY['calendar_event'], 0.1)), 'a left calendar''s event cannot anchor related';
  -- And the membership change queued the event, so the re-index deletes its chunks.
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE user_id = v_owner AND source_type = 'calendar_event' AND source_id = v_event::text), 'leaving a calendar must enqueue its events';

  -- The calendar's owner always sees it.
  DELETE FROM public.knowledge_index_queue;
  UPDATE public.shared_calendars SET owner_id = v_owner WHERE id = v_cal;
  ASSERT EXISTS (SELECT 1 FROM public.search_knowledge_chunks(v_owner, NULL, 'Zebra', 10) s WHERE s.source_id = v_event::text), 'the calendar owner sees its events';
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_id = v_event::text), 'an ownership change must enqueue the calendar''s events';
END $$;

-- Index writes are compare-and-set on the queue claim (KNW-004).
DO $$
DECLARE
  v_owner uuid := 'a1111111-1111-4111-8111-111111111111';
  v_token uuid;
  v_new_token uuid;
  v_vec jsonb := to_jsonb(array_fill(0.03::real, ARRAY[1536]));
  v_ok boolean;
  v_count integer;
BEGIN
  ASSERT NOT has_function_privilege('authenticated', 'public.knowledge_apply_source(uuid,text,text,uuid,integer,jsonb)', 'EXECUTE'), 'apply RPC must be service-role only';
  DELETE FROM public.knowledge_index_queue;

  SELECT c.claim_token INTO v_token FROM public.knowledge_claim_sources(v_owner, 'note', ARRAY['cas-note']) c;
  ASSERT v_token IS NOT NULL, 'claim_sources must enqueue and return a token';
  v_ok := public.knowledge_apply_source(v_owner, 'note', 'cas-note', v_token, 2, jsonb_build_array(
    jsonb_build_object('chunk_index', 0, 'content', 'rev one a', 'content_hash', 'a1', 'metadata', '{"title":"t"}'::jsonb, 'occurred_at', '2026-11-01T00:00Z', 'embedding', v_vec),
    jsonb_build_object('chunk_index', 1, 'content', 'rev one b', 'content_hash', 'b1', 'metadata', '{"title":"t"}'::jsonb, 'occurred_at', '2026-11-01T00:00Z', 'embedding', v_vec)));
  ASSERT v_ok, 'a current claim must write';
  ASSERT (SELECT count(*) FROM public.knowledge_chunks WHERE source_id = 'cas-note' AND embedding IS NOT NULL) = 2, 'both chunks written with embeddings';
  ASSERT NOT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_id = 'cas-note'), 'a successful write clears its entry';

  -- A source write between claim and apply voids the claim.
  SELECT c.claim_token INTO v_token FROM public.knowledge_claim_sources(v_owner, 'note', ARRAY['cas-note']) c;
  PERFORM public.knowledge_enqueue_source(v_owner, 'note', 'cas-note');
  v_ok := public.knowledge_apply_source(v_owner, 'note', 'cas-note', v_token, 0, '[]'::jsonb);
  ASSERT NOT v_ok, 'a voided claim must be refused';
  ASSERT (SELECT count(*) FROM public.knowledge_chunks WHERE source_id = 'cas-note') = 2, 'a refused write changes nothing';
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_id = 'cas-note' AND claim_token IS NULL), 'the entry stays queued';

  -- Failed entries back off instead of being dropped: not due = not claimed,
  -- due again = claimed, however many attempts it took.
  UPDATE public.knowledge_index_queue SET attempts = 9, next_attempt_at = clock_timestamp() + interval '1 hour' WHERE source_id = 'cas-note';
  SELECT count(*) INTO v_count FROM public.knowledge_claim_queue(v_owner, 10, 300) c WHERE c.source_id = 'cas-note';
  ASSERT v_count = 0, 'an entry backing off must not be claimed yet';
  UPDATE public.knowledge_index_queue SET next_attempt_at = clock_timestamp() - interval '1 second' WHERE source_id = 'cas-note';

  -- Drain claims: a leased entry is not handed to a second worker.
  SELECT c.claim_token INTO v_new_token FROM public.knowledge_claim_queue(v_owner, 10, 300) c WHERE c.source_id = 'cas-note';
  ASSERT v_new_token IS NOT NULL, 'claim_queue must claim the due entry, even after many failed attempts';
  SELECT count(*) INTO v_count FROM public.knowledge_claim_queue(v_owner, 10, 300) c WHERE c.source_id = 'cas-note';
  ASSERT v_count = 0, 'a leased entry must not be claimed twice';

  -- Metadata-only rows keep the vector only while the content hash matches;
  -- a smaller chunk count truncates.
  v_ok := public.knowledge_apply_source(v_owner, 'note', 'cas-note', v_new_token, 1, jsonb_build_array(
    jsonb_build_object('chunk_index', 0, 'content', 'rev one a', 'content_hash', 'a1', 'metadata', '{"title":"t2"}'::jsonb, 'occurred_at', '2026-11-01T00:00Z', 'embedding', NULL)));
  ASSERT v_ok, 'metadata-only write with a current claim';
  ASSERT (SELECT embedding IS NOT NULL AND metadata ->> 'title' = 't2' FROM public.knowledge_chunks WHERE source_id = 'cas-note' AND chunk_index = 0), 'metadata-only keeps the embedding';
  ASSERT (SELECT count(*) FROM public.knowledge_chunks WHERE source_id = 'cas-note') = 1, 'trailing chunk truncated';
  SELECT c.claim_token INTO v_token FROM public.knowledge_claim_sources(v_owner, 'note', ARRAY['cas-note']) c;
  v_ok := public.knowledge_apply_source(v_owner, 'note', 'cas-note', v_token, 1, jsonb_build_array(
    jsonb_build_object('chunk_index', 0, 'content', 'changed', 'content_hash', 'a2', 'metadata', '{"title":"t2"}'::jsonb, 'occurred_at', '2026-11-01T00:00Z', 'embedding', NULL)));
  ASSERT (SELECT embedding IS NULL AND embedded_at IS NULL FROM public.knowledge_chunks WHERE source_id = 'cas-note' AND chunk_index = 0), 'a changed hash never keeps a stale vector';
END $$;
-- KNW-006: who a meeting involved is part of its summary and transcript
-- chunks, so action items, participants and summaries re-enqueue both.
DO $$
DECLARE
  v_owner uuid := 'a1111111-1111-4111-8111-111111111111';
  v_meeting uuid := gen_random_uuid();
  v_item uuid;
BEGIN
  INSERT INTO public.meeting_sessions(id, user_id, title, started_at, participants)
  VALUES (v_meeting, v_owner, 'Career advising', '2026-11-16T18:43Z', '[]'::jsonb);
  DELETE FROM public.knowledge_index_queue;
  INSERT INTO public.meeting_action_items(id, meeting_id, user_id, owner_name, task, status, created_at, updated_at)
  VALUES (gen_random_uuid(), v_meeting, v_owner, 'Isaac Golden', 'Send the internship list', 'open', now(), now())
  RETURNING id INTO v_item;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'meeting_summary' AND source_id = v_meeting::text), 'action item insert must enqueue the meeting summary';
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'meeting_transcript' AND source_id = v_meeting::text), 'action item insert must enqueue the transcript';
  DELETE FROM public.knowledge_index_queue;
  UPDATE public.meeting_action_items SET confidence = 0.5 WHERE id = v_item;
  ASSERT NOT EXISTS (SELECT 1 FROM public.knowledge_index_queue), 'an unindexed action-item column must not enqueue';
  UPDATE public.meeting_action_items SET owner_name = 'Golden' WHERE id = v_item;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'meeting_summary' AND source_id = v_meeting::text), 'action item owner change must enqueue';
  DELETE FROM public.knowledge_index_queue;
  UPDATE public.meeting_sessions SET participants = '[{"name":"Isaac Golden","email":"golden@example.edu"}]'::jsonb WHERE id = v_meeting;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'meeting_transcript' AND source_id = v_meeting::text), 'participants change must enqueue';
  DELETE FROM public.knowledge_index_queue;
  INSERT INTO public.meeting_summaries(id, meeting_id, user_id, style, summary_markdown, decisions, risks, created_at, updated_at)
  VALUES (gen_random_uuid(), v_meeting, v_owner, 'briefing', 'Isaac Golden suggested applying early.', '[]', '[]', now(), now());
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'meeting_transcript' AND source_id = v_meeting::text), 'a summary write must enqueue the transcript (people header)';
  DELETE FROM public.knowledge_index_queue;
  DELETE FROM public.meeting_action_items WHERE id = v_item;
  ASSERT EXISTS (SELECT 1 FROM public.knowledge_index_queue WHERE source_type = 'meeting_summary' AND source_id = v_meeting::text), 'action item delete must enqueue';
END $$;
ROLLBACK;

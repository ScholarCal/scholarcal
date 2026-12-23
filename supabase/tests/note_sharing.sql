-- ORG-007: 20261223130000_note_sharing.sql on a restored baseline (pgvector).
-- Shared and organization notes appear in the reader's knowledge search,
-- checked at query time; every other private source stays owner-only.
\ir ../migrations/20261118130000_knowledge_chunks_vector_search.sql
\ir ../migrations/20261119100000_knowledge_meeting_people.sql
\ir ../migrations/20261223100000_organizations.sql
\ir ../migrations/20261223130000_note_sharing.sql
-- Re-applying is a no-op.
\ir ../migrations/20261223130000_note_sharing.sql

BEGIN;
-- Only the rows under test: skip the baseline's own triggers.
SET LOCAL session_replication_role = replica;

INSERT INTO auth.users(id, email) VALUES
  ('e7111111-1111-4111-8111-111111111111', 'author@example.invalid'),
  ('e7222222-2222-4222-8222-222222222222', 'reader@example.invalid'),
  ('e7333333-3333-4333-8333-333333333333', 'member@example.invalid'),
  ('e7444444-4444-4444-8444-444444444444', 'invitee@example.invalid');

INSERT INTO public.organizations(id, name, owner_id) VALUES
  ('0b000000-0000-4000-8000-000000000001', 'Acme', 'e7111111-1111-4111-8111-111111111111');
INSERT INTO public.organization_members(organization_id, user_id, role, accepted_at) VALUES
  ('0b000000-0000-4000-8000-000000000001', 'e7111111-1111-4111-8111-111111111111', 'owner', now()),
  ('0b000000-0000-4000-8000-000000000001', 'e7333333-3333-4333-8333-333333333333', 'member', now()),
  ('0b000000-0000-4000-8000-000000000001', 'e7444444-4444-4444-8444-444444444444', 'member', NULL);

INSERT INTO public.notes(id, user_id, title, content_json, plain_text, organization_id) VALUES
  ('0f000000-0000-4000-8000-000000000001', 'e7111111-1111-4111-8111-111111111111', 'Shared', '{}', 'zebra shared', NULL),
  ('0f000000-0000-4000-8000-000000000002', 'e7111111-1111-4111-8111-111111111111', 'Private', '{}', 'zebra private', NULL),
  ('0f000000-0000-4000-8000-000000000003', 'e7111111-1111-4111-8111-111111111111', 'Org', '{}', 'zebra org', '0b000000-0000-4000-8000-000000000001');
INSERT INTO public.note_shares(note_id, shared_with_user_id, permission, shared_by) VALUES
  ('0f000000-0000-4000-8000-000000000001', 'e7222222-2222-4222-8222-222222222222', 'view', 'e7111111-1111-4111-8111-111111111111');

DO $$
DECLARE
  v_author uuid := 'e7111111-1111-4111-8111-111111111111';
  v_reader uuid := 'e7222222-2222-4222-8222-222222222222';
  v_member uuid := 'e7333333-3333-4333-8333-333333333333';
  v_invitee uuid := 'e7444444-4444-4444-8444-444444444444';
  v_vec vector := array_fill(0.01::real, ARRAY[1536])::vector;
  v_ids text[];
BEGIN
  ASSERT NOT has_function_privilege('authenticated', 'public.search_knowledge_chunks(uuid,vector,text,integer,text[],timestamptz,timestamptz,double precision,double precision,integer)', 'EXECUTE'), 'search RPC stays service-role only';
  ASSERT NOT has_function_privilege('authenticated', 'public.knowledge_readable_shared_notes(uuid)', 'EXECUTE'), 'helper stays service-role only';

  -- The new notice type is accepted.
  INSERT INTO public.notification_queue(user_id, entity_type, entity_id, channel, title, body, scheduled_for, status, idempotency_key)
  VALUES (v_reader, 'note', gen_random_uuid(), 'in_app', 't', 'b', now(), 'pending', 'note-share-test-1');

  INSERT INTO public.knowledge_chunks(user_id, source_type, source_id, chunk_index, content, content_hash, metadata, occurred_at, embedding, embedded_at)
  VALUES
    (v_author, 'note', '0f000000-0000-4000-8000-000000000001', 0, 'Note: Shared - zebra shared', 's1', '{"title":"Shared"}', now(), v_vec, now()),
    (v_author, 'note', '0f000000-0000-4000-8000-000000000002', 0, 'Note: Private - zebra private', 's2', '{"title":"Private"}', now(), v_vec, now()),
    (v_author, 'note', '0f000000-0000-4000-8000-000000000003', 0, 'Note: Org - zebra org', 's3', '{"title":"Org"}', now(), v_vec, now()),
    (v_author, 'meeting_summary', gen_random_uuid()::text, 0, 'Meeting: zebra plans', 's4', '{"title":"Zebra"}', now(), v_vec, now()),
    (v_author, 'meeting_transcript', gen_random_uuid()::text, 0, 'Transcript: zebra talk', 's5', '{"title":"Zebra"}', now(), v_vec, now()),
    (v_author, 'email', 'sent:' || gen_random_uuid()::text, 0, 'Email: zebra mail', 's6', '{"title":"Zebra"}', now(), v_vec, now());

  -- Reader with a share: finds the shared note (keyword and semantic), never the private note or the author's meetings/emails.
  SELECT array_agg(source_id ORDER BY source_id) INTO v_ids FROM public.search_knowledge_chunks(v_reader, NULL, 'zebra', 20);
  ASSERT v_ids = ARRAY['0f000000-0000-4000-8000-000000000001'], format('reader keyword search must find only the shared note, got %s', v_ids);
  SELECT array_agg(source_id ORDER BY source_id) INTO v_ids FROM public.search_knowledge_chunks(v_reader, v_vec, 'unrelated', 20);
  ASSERT v_ids = ARRAY['0f000000-0000-4000-8000-000000000001'], format('reader semantic search must find only the shared note, got %s', v_ids);
  ASSERT (SELECT owner_user_id FROM public.search_knowledge_chunks(v_reader, NULL, 'zebra', 20) LIMIT 1) = v_author, 'hits carry the author';

  -- Accepted org member: finds the org note only.
  SELECT array_agg(source_id ORDER BY source_id) INTO v_ids FROM public.search_knowledge_chunks(v_member, v_vec, 'zebra', 20);
  ASSERT v_ids = ARRAY['0f000000-0000-4000-8000-000000000003'], format('member must find only the org note, got %s', v_ids);

  -- Pending invitee: nothing.
  ASSERT NOT EXISTS (SELECT 1 FROM public.search_knowledge_chunks(v_invitee, v_vec, 'zebra', 20)), 'pending invitee finds nothing';

  -- The author still sees everything of theirs.
  ASSERT (SELECT count(*) FROM public.search_knowledge_chunks(v_author, NULL, 'zebra', 20)) = 6, 'author sees own six sources';

  -- Related: the reader can anchor on the shared note and gets no private source back.
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.match_related_knowledge(v_reader, 'note', '0f000000-0000-4000-8000-000000000001', 20)
  ), 'reader related results contain nothing the reader cannot read';
  ASSERT EXISTS (
    SELECT 1 FROM public.match_related_knowledge(v_member, 'note', '0f000000-0000-4000-8000-000000000003', 20)
  ) = false, 'member related results contain nothing else of the author';
  ASSERT (SELECT count(*) FROM public.match_related_knowledge(v_author, 'note', '0f000000-0000-4000-8000-000000000001', 20)) = 5, 'author related unchanged';

  -- Revoking the share hides it at once; leaving the org hides the org note.
  DELETE FROM public.note_shares WHERE note_id = '0f000000-0000-4000-8000-000000000001';
  ASSERT NOT EXISTS (SELECT 1 FROM public.search_knowledge_chunks(v_reader, v_vec, 'zebra', 20)), 'revoked share finds nothing';
  DELETE FROM public.organization_members WHERE user_id = v_member;
  ASSERT NOT EXISTS (SELECT 1 FROM public.search_knowledge_chunks(v_member, v_vec, 'zebra', 20)), 'former member finds nothing';

  -- A deleted note disappears for readers even before re-indexing.
  INSERT INTO public.note_shares(note_id, shared_with_user_id, permission) VALUES ('0f000000-0000-4000-8000-000000000001', v_reader, 'view');
  UPDATE public.notes SET deleted_at = now() WHERE id = '0f000000-0000-4000-8000-000000000001';
  ASSERT NOT EXISTS (SELECT 1 FROM public.search_knowledge_chunks(v_reader, v_vec, 'zebra', 20)), 'deleted shared note finds nothing';
END $$;

ROLLBACK;

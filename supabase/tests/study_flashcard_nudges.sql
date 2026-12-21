-- Behavioural check of 20261120160000_study_flashcard_nudges.sql on a
-- restored baseline. Run after scripts/test-schema-baseline.mjs.
\ir ../migrations/20261120160000_study_flashcard_nudges.sql
-- Re-applying is a no-op.
\ir ../migrations/20261120160000_study_flashcard_nudges.sql

BEGIN;
INSERT INTO auth.users(id, email) VALUES
  ('c1111111-1111-4111-8111-111111111111', 'study-owner@example.invalid'),
  ('c2222222-2222-4222-8222-222222222222', 'study-other@example.invalid')
ON CONFLICT DO NOTHING;

INSERT INTO public.notes(id, user_id, title, plain_text) VALUES
  ('c3333333-3333-4333-8333-333333333333', 'c1111111-1111-4111-8111-111111111111', 'Thermo', 'Entropy :: measure of disorder'),
  ('c4444444-4444-4444-8444-444444444444', 'c2222222-2222-4222-8222-222222222222', 'Other', 'Not yours :: really not');

DO $$
BEGIN
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.study_card_reviews'::regclass), 'reviews must have RLS';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.study_nudge_preferences'::regclass), 'preferences must have RLS';
  ASSERT NOT has_table_privilege('anon', 'public.study_card_reviews', 'SELECT'), 'anon must not read reviews';
  ASSERT NOT has_function_privilege('authenticated', 'public.configure_study_nudge_scheduler()', 'EXECUTE'), 'scheduler setup is service-only';
  ASSERT NOT has_function_privilege('authenticated', 'public.study_nudge_candidates(uuid,integer)', 'EXECUTE'), 'candidate list is service-only';
  -- Distinct, ordered, keyset-paged owners.
  ASSERT (SELECT array_agg(user_id) FROM public.study_nudge_candidates(NULL, 1)) = ARRAY['c1111111-1111-4111-8111-111111111111'::uuid], 'first page';
  ASSERT (SELECT array_agg(user_id) FROM public.study_nudge_candidates('c1111111-1111-4111-8111-111111111111', 10)) @> ARRAY['c2222222-2222-4222-8222-222222222222'::uuid], 'next page';
  ASSERT NOT EXISTS (SELECT 1 FROM public.study_nudge_candidates('c1111111-1111-4111-8111-111111111111', 10) WHERE user_id <= 'c1111111-1111-4111-8111-111111111111'), 'keyset excludes earlier owners';
  -- No pg_cron in the test database: the scheduler reports it did nothing.
  ASSERT public.configure_study_nudge_scheduler() = false, 'scheduler must skip without pg_cron';

  -- The queue accepts study_card jobs and still rejects unknown entity types.
  INSERT INTO public.notification_queue(user_id, entity_type, entity_id, channel, title, body, scheduled_for, idempotency_key)
  VALUES ('c1111111-1111-4111-8111-111111111111', 'study_card', 'c3333333-3333-4333-8333-333333333333', 'push', 'Recall check', 'Define: Entropy', now(), 'study-nudge:test:push');
  BEGIN
    INSERT INTO public.notification_queue(user_id, entity_type, entity_id, channel, title, body, scheduled_for, idempotency_key)
    VALUES ('c1111111-1111-4111-8111-111111111111', 'flashcard', 'c3333333-3333-4333-8333-333333333333', 'push', 'x', 'y', now(), 'study-nudge:test:bad');
    RAISE EXCEPTION 'unknown entity_type was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Slot checks.
  BEGIN
    INSERT INTO public.study_nudge_preferences(user_id, slots) VALUES ('c1111111-1111-4111-8111-111111111111', ARRAY['25:00']);
    RAISE EXCEPTION 'invalid slot was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO public.study_nudge_preferences(user_id) VALUES ('c1111111-1111-4111-8111-111111111111');
  ASSERT (SELECT slots = ARRAY['10:00', '19:00'] AND enabled FROM public.study_nudge_preferences WHERE user_id = 'c1111111-1111-4111-8111-111111111111'), 'defaults';
END $$;

-- RLS as the owner: own note ok, someone else's note refused, other rows invisible.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c1111111-1111-4111-8111-111111111111', true);
INSERT INTO public.study_card_reviews(user_id, card_key, note_id, interval_days, repetitions, due_at, last_grade)
VALUES ('c1111111-1111-4111-8111-111111111111', 'n:c3333333-3333-4333-8333-333333333333:abc', 'c3333333-3333-4333-8333-333333333333', 1, 1, now() + interval '1 day', 'good')
ON CONFLICT (user_id, card_key) DO UPDATE SET repetitions = excluded.repetitions + 1;
DO $$
BEGIN
  BEGIN
    INSERT INTO public.study_card_reviews(user_id, card_key, note_id)
    VALUES ('c1111111-1111-4111-8111-111111111111', 'n:c4444444-4444-4444-8444-444444444444:abc', 'c4444444-4444-4444-8444-444444444444');
    RAISE EXCEPTION 'review of another user''s note was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  ASSERT (SELECT count(*) FROM public.study_card_reviews) = 1, 'owner sees own review only';
END $$;
SELECT set_config('request.jwt.claim.sub', 'c2222222-2222-4222-8222-222222222222', true);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.study_card_reviews) = 0, 'other users see no reviews';
  ASSERT (SELECT count(*) FROM public.study_nudge_preferences) = 0, 'other users see no preferences';
END $$;
RESET ROLE;

-- Deleting a note removes its review history. (User triggers on notes, such as
-- the usage-resource guard, are not under test here; FK cascades still run.)
ALTER TABLE public.notes DISABLE TRIGGER USER;
DELETE FROM public.notes WHERE id = 'c3333333-3333-4333-8333-333333333333';
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.study_card_reviews) = 0, 'reviews cascade with their note';
END $$;
ROLLBACK;

-- Behavioural check of 20261210120000_assistant_chat_sessions.sql (AST-031..033)
-- on a restored baseline. Run after scripts/test-schema-baseline.mjs.
\ir ../migrations/20261210120000_assistant_chat_sessions.sql
-- Re-applying is a no-op.
\ir ../migrations/20261210120000_assistant_chat_sessions.sql

-- No retention job is scheduled (pg_cron is optional, so check only if present).
DO $$
DECLARE v_jobs integer := 0;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM cron.job WHERE jobname = $1' INTO v_jobs USING 'assistant-chat-retention';
  END IF;
  ASSERT v_jobs = 0, 'no assistant-chat-retention cron job may exist';
END $$;

BEGIN;
INSERT INTO auth.users(id, email) VALUES
  ('d1111111-1111-4111-8111-111111111111', 'chat-owner@example.invalid'),
  ('d2222222-2222-4222-8222-222222222222', 'chat-other@example.invalid')
ON CONFLICT DO NOTHING;

DO $$
BEGIN
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.assistant_chat_sessions'::regclass), 'sessions must have RLS';
  ASSERT NOT has_table_privilege('anon', 'public.assistant_chat_sessions', 'SELECT'), 'anon must not read chats';
  -- Owner decision: chats are kept until deleted, so there is no expiry.
  ASSERT to_regprocedure('public.purge_assistant_chats(integer)') IS NULL, 'no automatic chat deletion function';
END $$;

-- The insert trigger creates the conversation, titles it by the first user
-- message and bumps last activity on every message.
INSERT INTO public.assistant_messages(user_id, session_id, role, content, created_at) VALUES
  ('d1111111-1111-4111-8111-111111111111', 'a1111111-1111-4111-8111-111111111111', 'user', E'  Plan my\n afternoon  ', now() - interval '2 hours'),
  ('d1111111-1111-4111-8111-111111111111', 'a1111111-1111-4111-8111-111111111111', 'assistant', 'Here is a plan.', now() - interval '1 hour');
-- Someone else's message reusing that id neither errors nor touches the owner's row.
INSERT INTO public.assistant_messages(user_id, session_id, role, content, created_at) VALUES
  ('d2222222-2222-4222-8222-222222222222', 'a1111111-1111-4111-8111-111111111111', 'user', 'hijack', now());
-- Non-UUID legacy threads get no conversation row.
INSERT INTO public.assistant_messages(user_id, session_id, role, content) VALUES
  ('d1111111-1111-4111-8111-111111111111', 'legacy', 'user', 'old thread');

DO $$
DECLARE v record;
BEGIN
  SELECT * INTO v FROM public.assistant_chat_sessions WHERE id = 'a1111111-1111-4111-8111-111111111111';
  ASSERT v.user_id = 'd1111111-1111-4111-8111-111111111111', 'owner keeps the conversation';
  ASSERT v.title = 'Plan my afternoon', format('title from first user message, got %s', v.title);
  ASSERT v.updated_at > now() - interval '61 minutes' AND v.updated_at < now() - interval '59 minutes', 'last activity is the owner''s last message';
  ASSERT (SELECT count(*) FROM public.assistant_chat_sessions) = 1, 'only one conversation row';
END $$;

-- Backfill: messages written before the trigger existed get a row on re-run.
SET session_replication_role = replica;
INSERT INTO public.assistant_messages(user_id, session_id, role, content, created_at) VALUES
  ('d1111111-1111-4111-8111-111111111111', 'b1111111-1111-4111-8111-111111111111', 'assistant', 'Earlier reply', now() - interval '3 days'),
  ('d1111111-1111-4111-8111-111111111111', 'b1111111-1111-4111-8111-111111111111', 'user', 'Earlier question', now() - interval '4 days');
SET session_replication_role = origin;
\ir ../migrations/20261210120000_assistant_chat_sessions.sql
DO $$
BEGIN
  ASSERT (SELECT title FROM public.assistant_chat_sessions WHERE id = 'b1111111-1111-4111-8111-111111111111') = 'Earlier question', 'backfill titles by first user message';
  ASSERT (SELECT updated_at::date FROM public.assistant_chat_sessions WHERE id = 'b1111111-1111-4111-8111-111111111111') = (now() - interval '3 days')::date, 'backfill uses last message time';
END $$;

-- RLS: a signed-in user sees only their own conversations.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd2222222-2222-4222-8222-222222222222', true);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.assistant_chat_sessions) = 0, 'other user sees no chats';
END $$;
RESET ROLE;

-- A chat with no activity for over a year is still kept, with its messages.
INSERT INTO public.assistant_messages(user_id, session_id, role, content, created_at) VALUES
  ('d1111111-1111-4111-8111-111111111111', 'c1111111-1111-4111-8111-111111111111', 'user', 'old chat', now() - interval '400 days');
DO $$ BEGIN
  ASSERT EXISTS (SELECT 1 FROM public.assistant_chat_sessions WHERE id = 'c1111111-1111-4111-8111-111111111111'), 'old chats are kept';
END $$;
ROLLBACK;

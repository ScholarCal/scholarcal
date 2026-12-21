-- AST-031..033: server-owned assistant conversations, kept until the owner deletes them.
--
-- One row per Ask ScholarCal conversation. The id is the existing
-- assistant_messages.session_id (a UUID minted by the client or the server),
-- so the messages need no rewrite. updated_at is the last activity (the chat
-- list is ordered by it). pending_state holds the proposal or workflow the
-- latest assistant reply is waiting on, so a reopened chat can show its card.
--
-- Additive and re-runnable. Chats are kept until the owner deletes one or
-- clears all; there is no automatic expiry. Deleting is done by the
-- application and removes the messages for real.

CREATE TABLE IF NOT EXISTS public.assistant_chat_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text,
  pending_state jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_assistant_chat_sessions_user_updated
  ON public.assistant_chat_sessions (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_assistant_chat_sessions_updated
  ON public.assistant_chat_sessions (updated_at);

ALTER TABLE public.assistant_chat_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assistant_chat_sessions_own ON public.assistant_chat_sessions;
CREATE POLICY assistant_chat_sessions_own ON public.assistant_chat_sessions
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

REVOKE ALL ON TABLE public.assistant_chat_sessions FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.assistant_chat_sessions TO authenticated, service_role;

-- Every writer of assistant_messages (the schedule route, the history route,
-- older web builds) keeps the conversation row current: created on the first
-- message, titled by the first user message, and bumped on every message.
-- The message row's own RLS check already pinned NEW.user_id to the caller;
-- the definer rights only let the upsert skip (instead of erroring on) a
-- conversation id that belongs to someone else, which it never updates.
CREATE OR REPLACE FUNCTION public.touch_assistant_chat_session()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.session_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.assistant_chat_sessions AS s (id, user_id, title, created_at, updated_at)
  VALUES (
    NEW.session_id::uuid,
    NEW.user_id,
    CASE WHEN NEW.role = 'user' THEN left(regexp_replace(btrim(NEW.content), '\s+', ' ', 'g'), 80) END,
    NEW.created_at,
    NEW.created_at
  )
  ON CONFLICT (id) DO UPDATE
    SET updated_at = greatest(s.updated_at, EXCLUDED.updated_at),
        title = coalesce(s.title, EXCLUDED.title)
    WHERE s.user_id = EXCLUDED.user_id;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS assistant_messages_touch_session ON public.assistant_messages;
CREATE TRIGGER assistant_messages_touch_session
  AFTER INSERT ON public.assistant_messages
  FOR EACH ROW EXECUTE FUNCTION public.touch_assistant_chat_session();
REVOKE ALL ON FUNCTION public.touch_assistant_chat_session() FROM PUBLIC, anon;

-- Backfill conversations for existing UUID session ids.
INSERT INTO public.assistant_chat_sessions (id, user_id, title, created_at, updated_at)
SELECT
  m.session_id::uuid,
  m.user_id,
  (
    SELECT left(regexp_replace(btrim(f.content), '\s+', ' ', 'g'), 80)
    FROM public.assistant_messages f
    WHERE f.user_id = m.user_id AND f.session_id = m.session_id AND f.role = 'user'
    ORDER BY f.created_at
    LIMIT 1
  ),
  min(m.created_at),
  max(m.created_at)
FROM public.assistant_messages m
WHERE m.session_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
GROUP BY m.user_id, m.session_id
ON CONFLICT (id) DO NOTHING;

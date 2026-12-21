-- CMP-REC-001..006: a paired agent (scoped API key, e.g. Warden) asks the
-- owner's ScholarCal calendar companion to record. The agent never records;
-- the companion shows its consent dialog and only the owner's Start begins a
-- recording. Requests live two minutes, one pending per user, five per ten
-- minutes (enforced by the API), and the agent only ever reads the status.
--
-- Only the service role touches these tables; every API query filters by
-- user_id explicitly.
--
-- Idempotent. Rollback:
--   DROP FUNCTION IF EXISTS public.touch_companion_presence(uuid, timestamptz);
--   DROP TABLE IF EXISTS public.companion_presence;
--   DROP TABLE IF EXISTS public.companion_recording_requests;

CREATE TABLE IF NOT EXISTS public.companion_recording_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requester_label text NOT NULL CHECK (char_length(requester_label) BETWEEN 1 AND 40),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  calendar_event_id uuid,
  participants jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(participants) = 'array' AND jsonb_array_length(participants) <= 20),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'started', 'declined', 'expired', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  decided_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes')
);

-- One pending request per user: a second one waits for the first to resolve.
CREATE UNIQUE INDEX IF NOT EXISTS companion_recording_requests_one_pending
  ON public.companion_recording_requests (user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS companion_recording_requests_user_created
  ON public.companion_recording_requests (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.companion_presence (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL
);

ALTER TABLE public.companion_recording_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.companion_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.companion_recording_requests FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.companion_presence FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.companion_recording_requests TO service_role;
GRANT ALL ON TABLE public.companion_presence TO service_role;

-- Called on every companion poll; writes at most once a minute per user.
CREATE OR REPLACE FUNCTION public.touch_companion_presence(p_user_id uuid, p_now timestamptz DEFAULT now())
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO public.companion_presence AS presence (user_id, last_seen_at)
  VALUES (p_user_id, p_now)
  ON CONFLICT (user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at
  WHERE presence.last_seen_at < excluded.last_seen_at - interval '60 seconds';
$$;
REVOKE ALL ON FUNCTION public.touch_companion_presence(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_companion_presence(uuid, timestamptz) TO service_role;

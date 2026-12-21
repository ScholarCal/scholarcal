-- AI-written study cards for meetings (STD-009).
--
-- meeting_study_cards: one row per meeting, written by the server once the
-- meeting's summary is ready. Up to 10 short fact/formula cards and a short
-- topic used to label cards from notes titled like "Meeting — 11/3/2026".
-- The owner can read their rows; only the service role writes them.
--
-- Additive and idempotent.
--
-- Rollback:
--   drop table if exists public.meeting_study_cards;

CREATE TABLE IF NOT EXISTS public.meeting_study_cards (
  meeting_id uuid PRIMARY KEY REFERENCES public.meeting_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  topic text CHECK (topic IS NULL OR char_length(topic) <= 120),
  cards jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(cards) = 'array' AND jsonb_array_length(cards) <= 10),
  model text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS meeting_study_cards_user_idx ON public.meeting_study_cards (user_id);

ALTER TABLE public.meeting_study_cards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meeting_study_cards_owner_select ON public.meeting_study_cards;
CREATE POLICY meeting_study_cards_owner_select ON public.meeting_study_cards
  FOR SELECT TO authenticated USING (user_id = auth.uid());

REVOKE ALL ON public.meeting_study_cards FROM anon;
GRANT SELECT ON public.meeting_study_cards TO authenticated;
GRANT ALL ON public.meeting_study_cards TO service_role;

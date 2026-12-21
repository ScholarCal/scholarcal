-- MTG-021: persist the live insights shown while recording (lecture and
-- meeting modes): questions (with the answer when one was asked for), key
-- topics and insights, each with the transcript time it came up. Additive.
-- Owner-only RLS. Repeated insights collapse on (meeting, kind, normalized_key).
-- New rows re-index the meeting's knowledge summary document so ask/search
-- can use them.

CREATE TABLE IF NOT EXISTS public.meeting_live_insights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL REFERENCES public.meeting_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('question', 'insight', 'topic', 'answer')),
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 2000),
  normalized_key text NOT NULL CHECK (char_length(normalized_key) BETWEEN 1 AND 500),
  answer text CHECK (answer IS NULL OR char_length(answer) <= 20000),
  answered_at timestamptz,
  transcript_ms integer CHECK (transcript_ms IS NULL OR transcript_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meeting_live_insights_dedupe UNIQUE (meeting_id, kind, normalized_key)
);

CREATE INDEX IF NOT EXISTS meeting_live_insights_user_meeting_idx
  ON public.meeting_live_insights (user_id, meeting_id, transcript_ms);

ALTER TABLE public.meeting_live_insights ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meeting_live_insights_owner_select ON public.meeting_live_insights;
CREATE POLICY meeting_live_insights_owner_select ON public.meeting_live_insights
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- Writes must also own the meeting, so nobody can attach notes to another
-- user's meeting id.
DROP POLICY IF EXISTS meeting_live_insights_owner_insert ON public.meeting_live_insights;
CREATE POLICY meeting_live_insights_owner_insert ON public.meeting_live_insights
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.meeting_sessions m WHERE m.id = meeting_id AND m.user_id = auth.uid())
  );

DROP POLICY IF EXISTS meeting_live_insights_owner_update ON public.meeting_live_insights;
CREATE POLICY meeting_live_insights_owner_update ON public.meeting_live_insights
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.meeting_sessions m WHERE m.id = meeting_id AND m.user_id = auth.uid())
  );

DROP POLICY IF EXISTS meeting_live_insights_owner_delete ON public.meeting_live_insights;
CREATE POLICY meeting_live_insights_owner_delete ON public.meeting_live_insights
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

REVOKE ALL ON public.meeting_live_insights FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meeting_live_insights TO authenticated;
GRANT ALL ON public.meeting_live_insights TO service_role;

-- Knowledge index: the meeting_summary document (lib/knowledge/sources.ts)
-- now includes these notes, so any change re-indexes it. Statement-level and
-- best-effort, like the transcript trigger: indexing must never fail a write.
CREATE OR REPLACE FUNCTION public.knowledge_enqueue_live_insight_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  BEGIN
    INSERT INTO public.knowledge_index_queue (user_id, source_type, source_id, enqueued_at, attempts, last_error, claim_token, claimed_at, next_attempt_at)
    SELECT changed.user_id, 'meeting_summary', changed.meeting_id::text, clock_timestamp(), 0, NULL, NULL, NULL, clock_timestamp()
    FROM (SELECT DISTINCT changed_rows.user_id, changed_rows.meeting_id FROM changed_rows) AS changed
    WHERE changed.user_id IS NOT NULL AND changed.meeting_id IS NOT NULL
    ON CONFLICT (user_id, source_type, source_id)
    DO UPDATE SET enqueued_at = EXCLUDED.enqueued_at, attempts = 0, last_error = NULL, claim_token = NULL, claimed_at = NULL, next_attempt_at = EXCLUDED.next_attempt_at;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'knowledge index enqueue skipped for live insights: %', SQLERRM;
  END;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.knowledge_enqueue_live_insight_changes() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS knowledge_enqueue_live_insights_insert ON public.meeting_live_insights;
CREATE TRIGGER knowledge_enqueue_live_insights_insert
  AFTER INSERT ON public.meeting_live_insights
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.knowledge_enqueue_live_insight_changes();
DROP TRIGGER IF EXISTS knowledge_enqueue_live_insights_update ON public.meeting_live_insights;
CREATE TRIGGER knowledge_enqueue_live_insights_update
  AFTER UPDATE ON public.meeting_live_insights
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.knowledge_enqueue_live_insight_changes();
DROP TRIGGER IF EXISTS knowledge_enqueue_live_insights_delete ON public.meeting_live_insights;
CREATE TRIGGER knowledge_enqueue_live_insights_delete
  AFTER DELETE ON public.meeting_live_insights
  REFERENCING OLD TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.knowledge_enqueue_live_insight_changes();

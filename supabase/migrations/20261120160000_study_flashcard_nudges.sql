-- Note flashcards and study nudges (STD-001..STD-006).
--
-- 1. study_card_reviews: the owner's SM-2 review history, one row per card
--    (`n:<note id>:<hash>`). Cards themselves are derived from notes on read.
-- 2. study_nudge_preferences: per-owner on/off and local reminder slots.
--    No row means the defaults (on, 10:00 and 19:00).
-- 3. notification_queue.entity_type also accepts 'study_card', so the hourly
--    sweep can enqueue in-app/push nudges that reminders-dispatch delivers.
-- 4. study_nudge_candidates(): distinct owners for the sweep, keyset-paged.
-- 5. An hourly pg_cron job calls /api/cron/study-nudges with the internal key,
--    configured the same way as the provider-operation scheduler (vault
--    secrets first, then app.* settings). Skipped where pg_cron/pg_net or the
--    secrets are missing; re-run `select public.configure_study_nudge_scheduler();`
--    once they exist.
--
-- Additive and idempotent: IF NOT EXISTS / DROP ... IF EXISTS throughout.
--
-- Rollback:
--   select cron.unschedule('study-nudges') where exists (select 1 from cron.job where jobname = 'study-nudges');
--   drop function if exists public.configure_study_nudge_scheduler();
--   drop function if exists public.study_nudge_candidates(uuid, integer);
--   delete from public.notification_queue where entity_type = 'study_card';
--   restore notification_queue_entity_type_check without 'study_card';
--   drop table if exists public.study_nudge_preferences, public.study_card_reviews;

CREATE TABLE IF NOT EXISTS public.study_card_reviews (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  card_key text NOT NULL CHECK (char_length(card_key) BETWEEN 3 AND 200),
  note_id uuid NOT NULL REFERENCES public.notes(id) ON DELETE CASCADE,
  ease numeric(4,2) NOT NULL DEFAULT 2.5 CHECK (ease >= 1.3 AND ease <= 5),
  interval_days integer NOT NULL DEFAULT 0 CHECK (interval_days BETWEEN 0 AND 365),
  repetitions integer NOT NULL DEFAULT 0 CHECK (repetitions >= 0),
  lapses integer NOT NULL DEFAULT 0 CHECK (lapses >= 0),
  due_at timestamptz NOT NULL DEFAULT now(),
  last_reviewed_at timestamptz,
  last_grade text CHECK (last_grade IS NULL OR last_grade IN ('again', 'hard', 'good', 'easy')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, card_key)
);

CREATE INDEX IF NOT EXISTS study_card_reviews_due_idx ON public.study_card_reviews (due_at, user_id);
CREATE INDEX IF NOT EXISTS study_card_reviews_note_idx ON public.study_card_reviews (note_id);

ALTER TABLE public.study_card_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS study_card_reviews_owner_select ON public.study_card_reviews;
CREATE POLICY study_card_reviews_owner_select ON public.study_card_reviews
  FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS study_card_reviews_owner_insert ON public.study_card_reviews;
CREATE POLICY study_card_reviews_owner_insert ON public.study_card_reviews
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.notes n WHERE n.id = note_id AND n.user_id = auth.uid())
  );
DROP POLICY IF EXISTS study_card_reviews_owner_update ON public.study_card_reviews;
CREATE POLICY study_card_reviews_owner_update ON public.study_card_reviews
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.notes n WHERE n.id = note_id AND n.user_id = auth.uid())
  );
DROP POLICY IF EXISTS study_card_reviews_owner_delete ON public.study_card_reviews;
CREATE POLICY study_card_reviews_owner_delete ON public.study_card_reviews
  FOR DELETE TO authenticated USING (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_card_reviews TO authenticated;
GRANT ALL ON public.study_card_reviews TO service_role;

CREATE TABLE IF NOT EXISTS public.study_nudge_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  slots text[] NOT NULL DEFAULT ARRAY['10:00', '19:00']::text[]
    CHECK (
      cardinality(slots) BETWEEN 1 AND 4
      AND array_to_string(slots, ',') ~ '^([01][0-9]|2[0-3]):[0-5][0-9](,([01][0-9]|2[0-3]):[0-5][0-9])*$'
    ),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.study_nudge_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS study_nudge_preferences_owner ON public.study_nudge_preferences;
CREATE POLICY study_nudge_preferences_owner ON public.study_nudge_preferences
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_nudge_preferences TO authenticated;
GRANT ALL ON public.study_nudge_preferences TO service_role;

ALTER TABLE public.notification_queue DROP CONSTRAINT IF EXISTS notification_queue_entity_type_check;
ALTER TABLE public.notification_queue ADD CONSTRAINT notification_queue_entity_type_check CHECK (
  entity_type = ANY (ARRAY[
    'event'::text, 'task'::text, 'booking'::text, 'contact_request'::text,
    'contact_connection'::text, 'calendar_invitation'::text, 'agent_message'::text,
    'study_card'::text
  ])
);

-- Distinct candidate owners for the hourly sweep, keyset-paged by user id, so
-- the sweep never pages through raw note rows (where owners with many notes
-- would crowd others out of a capped response).
CREATE OR REPLACE FUNCTION public.study_nudge_candidates(p_after uuid DEFAULT NULL, p_limit integer DEFAULT 1000)
 RETURNS TABLE(user_id uuid)
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT candidate.user_id
  FROM (
    SELECT n.user_id FROM public.notes n WHERE n.deleted_at IS NULL AND n.archived_at IS NULL
    UNION
    SELECT r.user_id FROM public.study_card_reviews r
  ) candidate
  WHERE p_after IS NULL OR candidate.user_id > p_after
  ORDER BY candidate.user_id
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 1000), 1), 1000);
$function$;

REVOKE ALL ON FUNCTION public.study_nudge_candidates(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.study_nudge_candidates(uuid, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.configure_study_nudge_scheduler()
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_use_vault boolean := false;
  v_guc_ready boolean := false;
  v_command text;
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF to_regclass('cron.job') IS NULL OR to_regnamespace('net') IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'study-nudges') THEN
    PERFORM cron.unschedule('study-nudges');
  END IF;

  v_guc_ready := NULLIF(current_setting('app.scholarcal_app_url', true), '') IS NOT NULL
    AND NULLIF(current_setting('app.internal_api_key', true), '') IS NOT NULL;
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE $configured$
      SELECT
        EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'scholarcal_app_url' AND decrypted_secret <> '')
        AND EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'scholarcal_internal_api_key' AND decrypted_secret <> '')
    $configured$
    INTO v_use_vault;
  END IF;
  IF NOT v_use_vault AND NOT v_guc_ready THEN
    RETURN false;
  END IF;

  IF v_use_vault THEN
    v_command := $command$
      SELECT net.http_post(
        url := rtrim((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'scholarcal_app_url'), '/') || '/api/cron/study-nudges',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-internal-api-key', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'scholarcal_internal_api_key')
        ),
        body := '{}'::jsonb
      );
    $command$;
  ELSE
    v_command := $command$
      SELECT net.http_post(
        url := rtrim(current_setting('app.scholarcal_app_url'), '/') || '/api/cron/study-nudges',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-internal-api-key', current_setting('app.internal_api_key')
        ),
        body := '{}'::jsonb
      );
    $command$;
  END IF;

  -- Minute 5 of every hour: each one-hour slot window contains exactly one run.
  PERFORM cron.schedule('study-nudges', '5 * * * *', v_command);
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.configure_study_nudge_scheduler() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.configure_study_nudge_scheduler() TO service_role;

SELECT public.configure_study_nudge_scheduler();

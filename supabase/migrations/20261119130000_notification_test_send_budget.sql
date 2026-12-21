-- NTF-012: per-user budget for the signed-in "Send test notification" action
-- (POST /api/notifications/test): at most 3 sends per rolling 10 minutes.
--
-- Deployment-wide and atomic, like consume_contact_lookup_budget(): a
-- module-level counter in the route would be per Vercel instance. The limit and
-- window are fixed inside the function — authenticated users can call RPCs
-- directly, so they must not be able to pass their own limit.
--
-- The route falls back to an in-process limiter if this function is missing
-- (migration not yet applied), so deploying the code first is safe.
--
-- Idempotent. Rollback:
--   DROP FUNCTION IF EXISTS public.consume_notification_test_budget();
--   DROP TABLE IF EXISTS public.notification_test_sends;

CREATE TABLE IF NOT EXISTS public.notification_test_sends (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_test_sends_user_created
  ON public.notification_test_sends (user_id, created_at DESC);

-- Only the SECURITY DEFINER function below touches this table.
ALTER TABLE public.notification_test_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notification_test_sends FROM PUBLIC, anon, authenticated;

-- Returns 0 when a send was consumed, otherwise the seconds until the oldest
-- send in the window ages out (always >= 1).
CREATE OR REPLACE FUNCTION public.consume_notification_test_budget()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_count integer;
  v_oldest timestamptz;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  -- Serialize concurrent taps from the same user so two requests cannot both
  -- see two prior sends and both proceed.
  PERFORM pg_advisory_xact_lock(hashtextextended('notification_test_budget:' || v_user_id::text, 0));

  DELETE FROM public.notification_test_sends
  WHERE user_id = v_user_id
    AND created_at <= now() - interval '10 minutes';

  SELECT count(*), min(created_at)
  INTO v_count, v_oldest
  FROM public.notification_test_sends
  WHERE user_id = v_user_id;

  IF v_count >= 3 THEN
    RETURN GREATEST(1, ceil(extract(epoch FROM (v_oldest + interval '10 minutes' - now())))::integer);
  END IF;

  INSERT INTO public.notification_test_sends (user_id) VALUES (v_user_id);
  RETURN 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_notification_test_budget() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_notification_test_budget() TO authenticated, service_role;

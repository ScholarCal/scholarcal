-- Shared, database-authoritative weekly quotas. Weeks start Monday at 00:00
-- UTC. Reservations make check + consume atomic, support idempotent retries,
-- and can be released when paid upstream work fails.

ALTER TABLE public.feature_policy
  ADD COLUMN IF NOT EXISTS weekly_quota integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.feature_policy'::regclass
      AND conname = 'feature_policy_weekly_quota_nonnegative'
  ) THEN
    ALTER TABLE public.feature_policy
      ADD CONSTRAINT feature_policy_weekly_quota_nonnegative
      CHECK (weekly_quota IS NULL OR weekly_quota >= 0);
  END IF;
END
$$;

-- Some installations may apply this migration before the provider-neutral
-- billing migration. Define a protected legacy resolver only when one does not
-- already exist; the provider billing migration can safely replace it later.
DO $migration$
BEGIN
  IF to_regprocedure('public.effective_billing_tier(uuid)') IS NULL THEN
    EXECUTE $sql$
      CREATE FUNCTION public.effective_billing_tier(p_user_id uuid)
      RETURNS billing_tier
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = public, pg_temp
      AS $function$
        SELECT CASE
          WHEN settings.billing_tier = 'dev'::billing_tier THEN 'dev'::billing_tier
          WHEN settings.billing_status IN ('active', 'trialing') THEN settings.billing_tier
          ELSE 'free'::billing_tier
        END
        FROM (SELECT 1) AS fallback
        LEFT JOIN public.user_settings AS settings ON settings.user_id = p_user_id
      $function$
    $sql$;
  END IF;
END
$migration$;

REVOKE ALL ON FUNCTION public.effective_billing_tier(uuid) FROM PUBLIC;

INSERT INTO public.feature_policy (billing_tier, feature, enabled, weekly_quota)
VALUES
  ('free',     'notes_created',          true, 10),
  ('free',     'meetings_recorded',      true, 1),
  ('free',     'meetings_transcription', true, 30),
  ('free',     'ai_scheduling',          true, 10),
  ('pro',      'notes_created',          true, 40),
  ('pro',      'meetings_recorded',      true, 4),
  ('pro',      'meetings_transcription', true, 180),
  ('pro',      'ai_scheduling',          true, 60),
  ('team_pro', 'notes_created',          true, 40),
  ('team_pro', 'meetings_recorded',      true, 4),
  ('team_pro', 'meetings_transcription', true, 180),
  ('team_pro', 'ai_scheduling',          true, 60),
  ('max',      'notes_created',          true, 100),
  ('max',      'meetings_recorded',      true, 12),
  ('max',      'meetings_transcription', true, 480),
  ('max',      'ai_scheduling',          true, 250),
  ('team_max', 'notes_created',          true, 100),
  ('team_max', 'meetings_recorded',      true, 12),
  ('team_max', 'meetings_transcription', true, 480),
  ('team_max', 'ai_scheduling',          true, 250),
  ('dev',      'notes_created',          true, NULL),
  ('dev',      'meetings_recorded',      true, NULL),
  ('dev',      'meetings_transcription', true, NULL),
  ('dev',      'ai_scheduling',          true, NULL)
ON CONFLICT (billing_tier, feature) DO UPDATE SET
  enabled = EXCLUDED.enabled,
  weekly_quota = EXCLUDED.weekly_quota,
  updated_at = now();

CREATE TABLE IF NOT EXISTS public.feature_weekly_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  feature feature_key NOT NULL,
  week_start timestamptz NOT NULL,
  used_units integer NOT NULL DEFAULT 0 CHECK (used_units >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, feature, week_start)
);

CREATE TABLE IF NOT EXISTS public.feature_usage_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  feature feature_key NOT NULL,
  billing_tier billing_tier NOT NULL,
  week_start timestamptz NOT NULL,
  units integer NOT NULL CHECK (units > 0),
  limit_units integer CHECK (limit_units IS NULL OR limit_units >= 0),
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  release_reason text,
  released_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, feature, week_start, idempotency_key)
);

CREATE INDEX IF NOT EXISTS feature_usage_reservations_user_week_idx
  ON public.feature_usage_reservations (user_id, week_start, feature, status);

ALTER TABLE public.feature_weekly_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feature_usage_reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS feature_weekly_usage_read_own ON public.feature_weekly_usage;
CREATE POLICY feature_weekly_usage_read_own
  ON public.feature_weekly_usage
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS feature_usage_reservations_read_own ON public.feature_usage_reservations;
CREATE POLICY feature_usage_reservations_read_own
  ON public.feature_usage_reservations
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.reserve_weekly_feature_usage_for_user(
  p_user_id uuid,
  p_feature feature_key,
  p_units integer,
  p_idempotency_key text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tier billing_tier;
  v_limit integer;
  v_policy_enabled boolean := false;
  v_week_start timestamptz := date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_reset_at timestamptz;
  v_used integer := 0;
  v_reservation public.feature_usage_reservations%ROWTYPE;
  v_remaining integer;
  v_has_policy boolean := false;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_units IS NULL OR p_units <= 0 OR p_units > 100000 THEN
    RAISE EXCEPTION 'Usage units must be between 1 and 100000' USING ERRCODE = '22023';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid usage idempotency key' USING ERRCODE = '22023';
  END IF;
  IF p_metadata IS NULL OR jsonb_typeof(p_metadata) <> 'object' THEN
    RAISE EXCEPTION 'Usage metadata must be an object' USING ERRCODE = '22023';
  END IF;

  v_reset_at := v_week_start + interval '7 days';
  v_tier := COALESCE(public.effective_billing_tier(p_user_id), 'free'::billing_tier);

  -- One lock per account, feature, and week serializes quota decisions without
  -- forcing unrelated users or features to wait for each other.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_user_id::text || ':' || p_feature::text || ':' || v_week_start::text,
    0
  ));

  SELECT policy.enabled, policy.weekly_quota
  INTO v_policy_enabled, v_limit
  FROM public.feature_policy AS policy
  WHERE policy.billing_tier = v_tier
    AND policy.feature = p_feature;
  v_has_policy := FOUND;

  IF NOT v_has_policy OR NOT v_policy_enabled THEN
    v_limit := 0;
  END IF;

  SELECT *
  INTO v_reservation
  FROM public.feature_usage_reservations AS reservation
  WHERE reservation.user_id = p_user_id
    AND reservation.feature = p_feature
    AND reservation.week_start = v_week_start
    AND reservation.idempotency_key = p_idempotency_key
  FOR UPDATE;

  SELECT COALESCE(usage.used_units, 0)
  INTO v_used
  FROM (SELECT 1) AS fallback
  LEFT JOIN public.feature_weekly_usage AS usage
    ON usage.user_id = p_user_id
    AND usage.feature = p_feature
    AND usage.week_start = v_week_start;

  IF v_reservation.id IS NOT NULL AND v_reservation.status = 'active' THEN
    v_remaining := CASE WHEN v_limit IS NULL THEN NULL ELSE greatest(v_limit - v_used, 0) END;
    RETURN jsonb_build_object(
      'allowed', true,
      'reservationId', v_reservation.id,
      'feature', p_feature,
      'tier', v_reservation.billing_tier,
      'limit', v_reservation.limit_units,
      'used', v_used,
      'requested', v_reservation.units,
      'remaining', v_remaining,
      'weekStart', v_week_start,
      'resetAt', v_reset_at,
      'idempotent', true
    );
  END IF;

  IF v_limit IS NOT NULL AND v_used + p_units > v_limit THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reservationId', NULL,
      'feature', p_feature,
      'tier', v_tier,
      'limit', v_limit,
      'used', v_used,
      'requested', p_units,
      'remaining', greatest(v_limit - v_used, 0),
      'weekStart', v_week_start,
      'resetAt', v_reset_at,
      'idempotent', false
    );
  END IF;

  INSERT INTO public.feature_weekly_usage (user_id, feature, week_start, used_units)
  VALUES (p_user_id, p_feature, v_week_start, p_units)
  ON CONFLICT (user_id, feature, week_start) DO UPDATE SET
    used_units = public.feature_weekly_usage.used_units + EXCLUDED.used_units,
    updated_at = now()
  RETURNING used_units INTO v_used;

  IF v_reservation.id IS NULL THEN
    INSERT INTO public.feature_usage_reservations (
      user_id,
      feature,
      billing_tier,
      week_start,
      units,
      limit_units,
      idempotency_key,
      metadata
    )
    VALUES (
      p_user_id,
      p_feature,
      v_tier,
      v_week_start,
      p_units,
      v_limit,
      p_idempotency_key,
      p_metadata
    )
    RETURNING * INTO v_reservation;
  ELSE
    UPDATE public.feature_usage_reservations
    SET
      billing_tier = v_tier,
      units = p_units,
      limit_units = v_limit,
      status = 'active',
      metadata = p_metadata,
      release_reason = NULL,
      released_at = NULL,
      updated_at = now()
    WHERE id = v_reservation.id
    RETURNING * INTO v_reservation;
  END IF;

  v_remaining := CASE WHEN v_limit IS NULL THEN NULL ELSE greatest(v_limit - v_used, 0) END;
  RETURN jsonb_build_object(
    'allowed', true,
    'reservationId', v_reservation.id,
    'feature', p_feature,
    'tier', v_tier,
    'limit', v_limit,
    'used', v_used,
    'requested', p_units,
    'remaining', v_remaining,
    'weekStart', v_week_start,
    'resetAt', v_reset_at,
    'idempotent', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_weekly_feature_usage_for_user(uuid, feature_key, integer, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.reserve_weekly_feature_usage(
  p_feature feature_key,
  p_units integer DEFAULT 1,
  p_idempotency_key text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_id uuid := auth.uid();
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  RETURN public.reserve_weekly_feature_usage_for_user(
    caller_id,
    p_feature,
    p_units,
    p_idempotency_key,
    p_metadata
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_weekly_feature_usage(feature_key, integer, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reserve_weekly_feature_usage(feature_key, integer, text, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.refund_weekly_feature_usage_for_user(
  p_user_id uuid,
  p_reservation_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reservation public.feature_usage_reservations%ROWTYPE;
  v_used integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_reservation
  FROM public.feature_usage_reservations
  WHERE id = p_reservation_id
    AND user_id = p_user_id;

  IF v_reservation.id IS NULL THEN
    RAISE EXCEPTION 'Usage reservation not found' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_user_id::text || ':' || v_reservation.feature::text || ':' || v_reservation.week_start::text,
    0
  ));

  SELECT *
  INTO v_reservation
  FROM public.feature_usage_reservations
  WHERE id = p_reservation_id
    AND user_id = p_user_id
  FOR UPDATE;

  IF v_reservation.status = 'released' THEN
    SELECT COALESCE(used_units, 0)
    INTO v_used
    FROM public.feature_weekly_usage
    WHERE user_id = p_user_id
      AND feature = v_reservation.feature
      AND week_start = v_reservation.week_start;

    RETURN jsonb_build_object(
      'released', false,
      'reservationId', v_reservation.id,
      'feature', v_reservation.feature,
      'used', COALESCE(v_used, 0)
    );
  END IF;

  UPDATE public.feature_weekly_usage
  SET used_units = greatest(used_units - v_reservation.units, 0), updated_at = now()
  WHERE user_id = p_user_id
    AND feature = v_reservation.feature
    AND week_start = v_reservation.week_start
  RETURNING used_units INTO v_used;

  UPDATE public.feature_usage_reservations
  SET
    status = 'released',
    release_reason = NULLIF(left(COALESCE(p_reason, ''), 500), ''),
    released_at = now(),
    updated_at = now()
  WHERE id = v_reservation.id;

  RETURN jsonb_build_object(
    'released', true,
    'reservationId', v_reservation.id,
    'feature', v_reservation.feature,
    'used', COALESCE(v_used, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.refund_weekly_feature_usage_for_user(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.refund_weekly_feature_usage_for_user(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.get_weekly_feature_usage_summary()
RETURNS TABLE (
  feature feature_key,
  billing_tier billing_tier,
  limit_units integer,
  used_units integer,
  remaining_units integer,
  week_start timestamptz,
  reset_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_id uuid := auth.uid();
  resolved_tier billing_tier;
  current_week timestamptz := date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  resolved_tier := COALESCE(public.effective_billing_tier(caller_id), 'free'::billing_tier);

  RETURN QUERY
  SELECT
    policy.feature,
    resolved_tier,
    policy.weekly_quota,
    COALESCE(usage.used_units, 0),
    CASE
      WHEN policy.weekly_quota IS NULL THEN NULL
      ELSE greatest(policy.weekly_quota - COALESCE(usage.used_units, 0), 0)
    END,
    current_week,
    current_week + interval '7 days'
  FROM public.feature_policy AS policy
  LEFT JOIN public.feature_weekly_usage AS usage
    ON usage.user_id = caller_id
    AND usage.feature = policy.feature
    AND usage.week_start = current_week
  WHERE policy.billing_tier = resolved_tier
    AND policy.enabled
    AND policy.feature IN (
      'notes_created'::feature_key,
      'meetings_recorded'::feature_key,
      'meetings_transcription'::feature_key,
      'ai_scheduling'::feature_key
    )
  ORDER BY policy.feature::text;
END;
$$;

REVOKE ALL ON FUNCTION public.get_weekly_feature_usage_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_weekly_feature_usage_summary() TO authenticated;

-- A quota rejection raised by a database trigger uses a distinct SQLSTATE so
-- API routes can return the same structured USAGE_LIMIT_REACHED response as a
-- direct reservation RPC.
CREATE OR REPLACE FUNCTION public.raise_weekly_usage_limit(p_decision jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '%', p_decision::text USING ERRCODE = 'PQU01';
END;
$$;

REVOKE ALL ON FUNCTION public.raise_weekly_usage_limit(jsonb) FROM PUBLIC;

ALTER TABLE public.notes
  ADD COLUMN IF NOT EXISTS usage_reservation_id uuid
    REFERENCES public.feature_usage_reservations(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS notes_usage_reservation_unique
  ON public.notes (usage_reservation_id)
  WHERE usage_reservation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.reserve_note_creation_usage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key text;
  v_decision jsonb;
BEGIN
  IF NEW.usage_reservation_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.feature_usage_reservations AS reservation
      WHERE reservation.id = NEW.usage_reservation_id
        AND reservation.user_id = NEW.user_id
        AND reservation.feature = 'notes_created'::feature_key
        AND reservation.status = 'active'
        AND reservation.units = 1
        AND reservation.week_start = date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    ) THEN
      RAISE EXCEPTION 'Invalid note usage reservation' USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  END IF;

  v_key := left(
    CASE
      WHEN NEW.last_mutation_id IS NOT NULL THEN 'note:mutation:' || NEW.last_mutation_id::text
      WHEN NEW.source_metadata ->> 'import_fingerprint' IS NOT NULL
        THEN 'note:import:' || (NEW.source_metadata ->> 'import_fingerprint')
      WHEN NEW.source_external_id IS NOT NULL
        THEN 'note:source:' || NEW.source_provider || ':' || NEW.source_external_id
      ELSE 'note:id:' || NEW.id::text
    END,
    200
  );

  v_decision := public.reserve_weekly_feature_usage_for_user(
    NEW.user_id,
    'notes_created'::feature_key,
    1,
    v_key,
    jsonb_build_object('noteId', NEW.id, 'sourceProvider', NEW.source_provider)
  );

  IF NOT COALESCE((v_decision ->> 'allowed')::boolean, false) THEN
    PERFORM public.raise_weekly_usage_limit(v_decision);
  END IF;
  NEW.usage_reservation_id := (v_decision ->> 'reservationId')::uuid;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reserve_note_creation_usage ON public.notes;
CREATE TRIGGER trg_reserve_note_creation_usage
  BEFORE INSERT ON public.notes
  FOR EACH ROW EXECUTE FUNCTION public.reserve_note_creation_usage();

ALTER TABLE public.meeting_sessions
  ADD COLUMN IF NOT EXISTS usage_reservation_id uuid
    REFERENCES public.feature_usage_reservations(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS meeting_sessions_usage_reservation_unique
  ON public.meeting_sessions (usage_reservation_id)
  WHERE usage_reservation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.reserve_recorded_meeting_usage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key text;
  v_decision jsonb;
BEGIN
  IF NEW.status NOT IN ('recording'::meeting_status, 'processing'::meeting_status) THEN
    RETURN NEW;
  END IF;

  IF NEW.usage_reservation_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.feature_usage_reservations AS reservation
      WHERE reservation.id = NEW.usage_reservation_id
        AND reservation.user_id = NEW.user_id
        AND reservation.feature = 'meetings_recorded'::feature_key
        AND reservation.status = 'active'
        AND reservation.units = 1
        AND reservation.week_start = date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    ) THEN
      RAISE EXCEPTION 'Invalid meeting usage reservation' USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  END IF;

  v_key := left(
    COALESCE(
      NULLIF(NEW.metadata ->> 'quota_idempotency_key', ''),
      'meeting:id:' || NEW.id::text
    ),
    200
  );
  v_decision := public.reserve_weekly_feature_usage_for_user(
    NEW.user_id,
    'meetings_recorded'::feature_key,
    1,
    v_key,
    jsonb_build_object('meetingId', NEW.id, 'source', NEW.source)
  );

  IF NOT COALESCE((v_decision ->> 'allowed')::boolean, false) THEN
    PERFORM public.raise_weekly_usage_limit(v_decision);
  END IF;
  NEW.usage_reservation_id := (v_decision ->> 'reservationId')::uuid;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reserve_recorded_meeting_usage ON public.meeting_sessions;
CREATE TRIGGER trg_reserve_recorded_meeting_usage
  BEFORE INSERT OR UPDATE OF status ON public.meeting_sessions
  FOR EACH ROW EXECUTE FUNCTION public.reserve_recorded_meeting_usage();

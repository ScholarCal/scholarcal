-- User-scoped API routes need to account for successful media work without
-- granting clients arbitrary INSERT access to the usage ledger. This function
-- derives the actor from auth.uid(), accepts only consumption event types, and
-- makes retries for the same media job idempotent.

WITH duplicate_usage AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY user_id, feature, event_type, ref_type, ref_id
      ORDER BY created_at, id
    ) AS duplicate_number
  FROM feature_usage_ledger
  WHERE actor_type = 'user' AND ref_type IS NOT NULL AND ref_id IS NOT NULL
)
DELETE FROM feature_usage_ledger AS ledger
USING duplicate_usage
WHERE ledger.id = duplicate_usage.id
  AND duplicate_usage.duplicate_number > 1;

CREATE UNIQUE INDEX IF NOT EXISTS feature_usage_user_job_event_unique
  ON feature_usage_ledger (user_id, feature, event_type, ref_type, ref_id)
  WHERE actor_type = 'user' AND ref_type IS NOT NULL AND ref_id IS NOT NULL;

CREATE OR REPLACE FUNCTION consume_user_feature_usage(
  p_feature feature_key,
  p_event_types TEXT[],
  p_ref_type TEXT DEFAULT NULL,
  p_ref_id UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_id UUID := auth.uid();
  inserted_count INTEGER := 0;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_event_types IS NULL
    OR cardinality(p_event_types) = 0
    OR EXISTS (
      SELECT 1
      FROM unnest(p_event_types) AS requested(event_type)
      WHERE requested.event_type NOT IN ('trial_consumed', 'job_created')
    )
  THEN
    RAISE EXCEPTION 'Unsupported usage event type' USING ERRCODE = '22023';
  END IF;

  INSERT INTO feature_usage_ledger (
    actor_type,
    user_id,
    feature,
    units,
    event_type,
    ref_type,
    ref_id
  )
  SELECT
    'user'::actor_kind,
    caller_id,
    p_feature,
    1,
    requested.event_type,
    p_ref_type,
    p_ref_id
  FROM unnest(p_event_types) AS requested(event_type)
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  RETURN inserted_count;
END;
$$;

REVOKE ALL ON FUNCTION consume_user_feature_usage(feature_key, TEXT[], TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION consume_user_feature_usage(feature_key, TEXT[], TEXT, UUID) TO authenticated;

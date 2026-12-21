-- Production App Review may exercise StoreKit only in Apple's sandbox. The
-- application promotes a verified sandbox period for an exact synthetic user
-- allowlist and marks the resulting provider row in metadata. Database paid
-- resolution remains production-only; no general sandbox row is authoritative.

-- Keep purchase-attempt recency independent of the long-lived row's original
-- creation timestamp. This is additive for environments that already applied
-- an earlier revision of the purchase-claim migration.
ALTER TABLE public.billing_purchase_claims
  ADD COLUMN IF NOT EXISTS attempt_started_at timestamptz;

UPDATE public.billing_purchase_claims
SET attempt_started_at = COALESCE(attempt_started_at, updated_at, created_at, now())
WHERE attempt_started_at IS NULL;

ALTER TABLE public.billing_purchase_claims
  ALTER COLUMN attempt_started_at SET DEFAULT now(),
  ALTER COLUMN attempt_started_at SET NOT NULL;

CREATE OR REPLACE FUNCTION public.protect_billing_purchase_attempt_start()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.attempt_started_at := COALESCE(NEW.attempt_started_at, now());
  ELSIF NEW.claim_token IS DISTINCT FROM OLD.claim_token
    OR NEW.provider IS DISTINCT FROM OLD.provider
    OR NEW.plan_key IS DISTINCT FROM OLD.plan_key
    OR (NEW.status = 'open' AND OLD.status <> 'open')
    OR (
      NEW.status = 'open'
      AND OLD.lease_expires_at <= now()
      AND NEW.lease_expires_at > OLD.lease_expires_at
    )
  THEN
    NEW.attempt_started_at := now();
  ELSE
    -- Settlement, pending, and Checkout attachment updates cannot move the
    -- immutable start of the current purchase attempt.
    NEW.attempt_started_at := OLD.attempt_started_at;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_billing_purchase_attempt_start
  ON public.billing_purchase_claims;
CREATE TRIGGER trg_protect_billing_purchase_attempt_start
  BEFORE INSERT OR UPDATE ON public.billing_purchase_claims
  FOR EACH ROW EXECUTE FUNCTION public.protect_billing_purchase_attempt_start();

CREATE OR REPLACE FUNCTION public.complete_matching_app_store_purchase_claim(
  p_user_id uuid,
  p_plan_key text,
  p_source_signed_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('billing-purchase:' || p_user_id::text, 0));
  UPDATE public.billing_purchase_claims SET
    status = 'completed',
    completed_at = now(),
    lease_expires_at = now() + interval '2 hours',
    updated_at = now()
  WHERE user_id = p_user_id
    AND provider = 'app_store'
    AND plan_key = p_plan_key
    AND status IN ('open', 'pending')
    -- The claim row is recycled. Compare against this immutable attempt start,
    -- not created_at/updated_at, so an old current entitlement cannot close a
    -- later attempt and a pending-state update cannot invalidate a real one.
    AND p_source_signed_at >= attempt_started_at - interval '5 minutes';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_matching_app_store_purchase_claim(uuid, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_matching_app_store_purchase_claim(uuid, text, timestamptz) TO service_role;

-- Append-only evidence for exceptional operator release of an Apple Ask-to-Buy
-- claim that never receives a terminal transaction. The application exposes no
-- user-authenticated route for this operation.
CREATE TABLE IF NOT EXISTS public.billing_purchase_claim_operator_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  claim_id uuid NOT NULL,
  user_id uuid NOT NULL,
  action text NOT NULL CHECK (action = 'release_indefinite_app_store_claim'),
  operator_ref text NOT NULL CHECK (char_length(operator_ref) BETWEEN 3 AND 200),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 20 AND 500),
  evidence text NOT NULL CHECK (char_length(evidence) BETWEEN 20 AND 2000),
  previous_lease_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS billing_purchase_claim_operator_audit_user_created_idx
  ON public.billing_purchase_claim_operator_audit (user_id, created_at DESC);

ALTER TABLE public.billing_purchase_claim_operator_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_purchase_claim_operator_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.billing_purchase_claim_operator_audit TO service_role;
REVOKE ALL ON SEQUENCE public.billing_purchase_claim_operator_audit_id_seq
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.operator_release_pending_app_store_claim(
  p_user_id uuid,
  p_operator_ref text,
  p_reason text,
  p_evidence text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_claim public.billing_purchase_claims%ROWTYPE;
  v_released_at timestamptz := now();
  v_operator_ref text := btrim(COALESCE(p_operator_ref, ''));
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_evidence text := btrim(COALESCE(p_evidence, ''));
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL
    OR char_length(v_operator_ref) NOT BETWEEN 3 AND 200
    OR char_length(v_reason) NOT BETWEEN 20 AND 500
    OR char_length(v_evidence) NOT BETWEEN 20 AND 2000
  THEN
    RAISE EXCEPTION 'Operator, reason, and verification evidence are required' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('billing-purchase:' || p_user_id::text, 0));
  SELECT * INTO v_claim
  FROM public.billing_purchase_claims
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_claim.id IS NULL THEN
    RAISE EXCEPTION 'No purchase claim exists for this account' USING ERRCODE = 'P0002';
  END IF;
  IF v_claim.provider <> 'app_store'
    OR v_claim.status <> 'pending'
    OR isfinite(v_claim.lease_expires_at)
  THEN
    RAISE EXCEPTION 'Only an indefinitely pending App Store claim can be operator-released'
      USING ERRCODE = '55000';
  END IF;

  UPDATE public.billing_purchase_claims SET
    status = 'released',
    lease_expires_at = v_released_at,
    release_reason = left('operator_release: ' || v_reason, 500),
    completed_at = NULL,
    updated_at = v_released_at
  WHERE id = v_claim.id
    AND status = 'pending'
    AND provider = 'app_store'
    AND NOT isfinite(lease_expires_at);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase claim changed during operator release' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.billing_purchase_claim_operator_audit (
    claim_id,
    user_id,
    action,
    operator_ref,
    reason,
    evidence,
    previous_lease_expires_at,
    created_at
  ) VALUES (
    v_claim.id,
    p_user_id,
    'release_indefinite_app_store_claim',
    v_operator_ref,
    v_reason,
    v_evidence,
    v_claim.lease_expires_at,
    v_released_at
  );

  RETURN jsonb_build_object(
    'claimId', v_claim.id,
    'userId', p_user_id,
    'status', 'released',
    'releasedAt', v_released_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.operator_release_pending_app_store_claim(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.operator_release_pending_app_store_claim(uuid, text, text, text) TO service_role;

-- One commerce lease per account prevents two devices/providers from opening
-- overlapping purchase flows. The lease is server-owned; clients receive only
-- the random token needed to settle their own App Store sheet.

CREATE TABLE IF NOT EXISTS public.billing_purchase_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('stripe', 'app_store')),
  plan_key text NOT NULL CHECK (plan_key IN ('pro_monthly', 'pro_annual', 'max_monthly', 'max_annual')),
  claim_token uuid NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('open', 'pending', 'completed', 'released')),
  lease_expires_at timestamptz NOT NULL,
  checkout_session_id text,
  checkout_session_url text,
  checkout_request_fingerprint text CHECK (
    checkout_request_fingerprint IS NULL OR checkout_request_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  release_reason text,
  attempt_started_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT billing_purchase_claim_stripe_session_pair CHECK (
    (checkout_session_id IS NULL AND checkout_session_url IS NULL)
    OR provider = 'stripe'
  )
);

ALTER TABLE public.billing_purchase_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_purchase_claims FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_billing_purchase_for_user(
  p_user_id uuid,
  p_provider text,
  p_plan_key text,
  p_claim_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_claim public.billing_purchase_claims%ROWTYPE;
  v_conflict_provider text;
  v_now timestamptz := now();
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_claim_token IS NULL
    OR p_provider NOT IN ('stripe', 'app_store')
    OR p_plan_key NOT IN ('pro_monthly', 'pro_annual', 'max_monthly', 'max_annual')
  THEN
    RAISE EXCEPTION 'Invalid purchase claim' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('billing-purchase:' || p_user_id::text, 0));

  -- Recoverable payment states are commerce conflicts even when they no longer
  -- grant product access. Starting another provider can otherwise double bill.
  SELECT subscription.provider
  INTO v_conflict_provider
  FROM public.billing_provider_subscriptions AS subscription
  WHERE subscription.user_id = p_user_id
    AND subscription.environment = 'production'
    AND subscription.status IN (
      'active', 'trialing', 'grace_period', 'past_due', 'paused',
      'incomplete', 'unpaid'
    )
    AND NOT (p_provider = 'app_store' AND subscription.provider = 'app_store')
  ORDER BY subscription.updated_at DESC
  LIMIT 1;

  IF v_conflict_provider IS NOT NULL THEN
    RETURN jsonb_build_object(
      'outcome', 'subscription_conflict',
      'provider', v_conflict_provider
    );
  END IF;

  SELECT * INTO v_claim
  FROM public.billing_purchase_claims
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_claim.id IS NOT NULL
    AND v_claim.lease_expires_at > v_now
    AND v_claim.status IN ('open', 'pending', 'completed')
  THEN
    IF v_claim.status = 'open'
      AND v_claim.provider = 'stripe'
      AND p_provider = 'stripe'
      AND v_claim.plan_key = p_plan_key
    THEN
      IF v_claim.checkout_session_id IS NULL THEN
        -- A network timeout may have hidden a successfully-created Checkout
        -- session. Resume with the original token/idempotency key; never open a
        -- second payment or release an ambiguous first attempt.
        RETURN jsonb_build_object(
          'outcome', 'resume',
          'claimId', v_claim.id,
          'claimToken', v_claim.claim_token,
          'provider', v_claim.provider,
          'planKey', v_claim.plan_key,
          'leaseExpiresAt', v_claim.lease_expires_at
        );
      END IF;
      RETURN jsonb_build_object(
        'outcome', 'existing',
        'claimId', v_claim.id,
        'provider', v_claim.provider,
        'planKey', v_claim.plan_key,
        'leaseExpiresAt', v_claim.lease_expires_at,
        'checkoutSessionId', v_claim.checkout_session_id,
        'checkoutSessionUrl', v_claim.checkout_session_url
      );
    END IF;

    RETURN jsonb_build_object(
      'outcome', CASE WHEN v_claim.status = 'completed' THEN 'subscription_conflict' ELSE 'busy' END,
      'claimId', v_claim.id,
      'provider', v_claim.provider,
      'leaseExpiresAt', v_claim.lease_expires_at,
      'retryAfterSeconds', CASE
        WHEN v_claim.lease_expires_at = 'infinity'::timestamptz THEN NULL
        ELSE greatest(
          1,
          least(
            2147483647::numeric,
            ceil(extract(epoch FROM (v_claim.lease_expires_at - v_now)))
          )::integer
        )
      END
    );
  END IF;

  IF v_claim.id IS NULL THEN
    INSERT INTO public.billing_purchase_claims (
      user_id, provider, plan_key, claim_token, status, lease_expires_at,
      attempt_started_at
    ) VALUES (
      p_user_id, p_provider, p_plan_key, p_claim_token, 'open',
      v_now + CASE WHEN p_provider = 'app_store' THEN interval '2 hours' ELSE interval '35 minutes' END,
      v_now
    ) RETURNING * INTO v_claim;
  ELSE
    UPDATE public.billing_purchase_claims SET
      provider = p_provider,
      plan_key = p_plan_key,
      claim_token = p_claim_token,
      status = 'open',
      lease_expires_at = v_now
        + CASE WHEN p_provider = 'app_store' THEN interval '2 hours' ELSE interval '35 minutes' END,
      checkout_session_id = NULL,
      checkout_session_url = NULL,
      checkout_request_fingerprint = NULL,
      release_reason = NULL,
      attempt_started_at = v_now,
      completed_at = NULL,
      updated_at = v_now
    WHERE id = v_claim.id
    RETURNING * INTO v_claim;
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'claimed',
    'claimId', v_claim.id,
    'claimToken', v_claim.claim_token,
    'provider', v_claim.provider,
    'planKey', v_claim.plan_key,
    'leaseExpiresAt', v_claim.lease_expires_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.bind_stripe_purchase_claim_request(
  p_user_id uuid,
  p_claim_id uuid,
  p_claim_token uuid,
  p_fingerprint text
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
  IF p_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid Checkout request fingerprint' USING ERRCODE = '22023';
  END IF;
  UPDATE public.billing_purchase_claims SET
    checkout_request_fingerprint = COALESCE(checkout_request_fingerprint, p_fingerprint),
    updated_at = now()
  WHERE id = p_claim_id
    AND user_id = p_user_id
    AND provider = 'stripe'
    AND claim_token = p_claim_token
    AND status = 'open'
    AND lease_expires_at > now()
    AND (checkout_request_fingerprint IS NULL OR checkout_request_fingerprint = p_fingerprint);
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.attach_stripe_checkout_to_purchase_claim(
  p_user_id uuid,
  p_claim_id uuid,
  p_claim_token uuid,
  p_session_id text,
  p_session_url text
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
  UPDATE public.billing_purchase_claims SET
    checkout_session_id = p_session_id,
    checkout_session_url = p_session_url,
    updated_at = now()
  WHERE id = p_claim_id
    AND user_id = p_user_id
    AND provider = 'stripe'
    AND claim_token = p_claim_token
    AND status = 'open'
    AND checkout_request_fingerprint IS NOT NULL
    AND lease_expires_at > now();
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_app_store_purchase_claim_pending(
  p_user_id uuid,
  p_claim_token uuid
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
  UPDATE public.billing_purchase_claims SET
    status = 'pending',
    -- Ask-to-Buy can resolve days later. Never recycle this claim based on a
    -- client clock; a verified transaction update (or an operator after Apple
    -- verification) must close it.
    lease_expires_at = 'infinity'::timestamptz,
    updated_at = now()
  WHERE user_id = p_user_id
    AND provider = 'app_store'
    AND claim_token = p_claim_token
    AND status = 'open';
  RETURN FOUND;
END;
$$;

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
    -- Do not let a device's pre-existing current entitlement close a newly
    -- opened purchase claim. The verified Apple event must be contemporaneous
    -- with or newer than this purchase attempt.
    AND p_source_signed_at >= attempt_started_at - interval '5 minutes';
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_billing_purchase_claim_for_user(
  p_user_id uuid,
  p_claim_token uuid,
  p_status text,
  p_reason text DEFAULT NULL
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
  IF p_status NOT IN ('completed', 'released') THEN
    RAISE EXCEPTION 'Invalid claim settlement' USING ERRCODE = '22023';
  END IF;
  UPDATE public.billing_purchase_claims SET
    status = p_status,
    release_reason = CASE WHEN p_status = 'released' THEN left(COALESCE(p_reason, 'released'), 500) ELSE NULL END,
    completed_at = CASE WHEN p_status = 'completed' THEN now() ELSE NULL END,
    updated_at = now()
  WHERE user_id = p_user_id
    AND claim_token = p_claim_token
    AND status = 'open';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_billing_purchase_for_user(uuid, text, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bind_stripe_purchase_claim_request(uuid, uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.attach_stripe_checkout_to_purchase_claim(uuid, uuid, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.settle_billing_purchase_claim_for_user(uuid, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_app_store_purchase_claim_pending(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_matching_app_store_purchase_claim(uuid, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_billing_purchase_for_user(uuid, text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.bind_stripe_purchase_claim_request(uuid, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.attach_stripe_checkout_to_purchase_claim(uuid, uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_billing_purchase_claim_for_user(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_app_store_purchase_claim_pending(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_matching_app_store_purchase_claim(uuid, text, timestamptz) TO service_role;

-- Apple verification happens in application code, then the verified payload is
-- committed together with claim revalidation and settlement in one database
-- transaction. This closes the lease-expiry/recycle TOCTOU window.
CREATE OR REPLACE FUNCTION public.complete_app_store_purchase_claim(
  p_user_id uuid,
  p_claim_token uuid,
  p_entitlements jsonb
)
RETURNS billing_tier
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_claim public.billing_purchase_claims%ROWTYPE;
  v_entitlement jsonb;
  v_tier billing_tier;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_claim_token IS NULL
    OR jsonb_typeof(p_entitlements) <> 'array'
    OR jsonb_array_length(p_entitlements) <> 1
  THEN
    RAISE EXCEPTION 'Invalid claimed App Store purchase' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('billing-purchase:' || p_user_id::text, 0));
  SELECT * INTO v_claim
  FROM public.billing_purchase_claims
  WHERE user_id = p_user_id
    AND claim_token = p_claim_token
  FOR UPDATE;

  IF v_claim.id IS NULL
    OR v_claim.provider <> 'app_store'
    OR v_claim.status NOT IN ('open', 'pending')
    OR v_claim.lease_expires_at <= now()
  THEN
    RAISE EXCEPTION 'App Store purchase claim is stale or not owned by this account' USING ERRCODE = '55000';
  END IF;

  v_entitlement := p_entitlements -> 0;
  IF v_claim.plan_key <> v_entitlement ->> 'productKey' THEN
    RAISE EXCEPTION 'App Store purchase claim product mismatch' USING ERRCODE = '22023';
  END IF;

  PERFORM public.upsert_app_store_provider_subscription(
    p_user_id,
    v_entitlement ->> 'environment',
    v_entitlement ->> 'originalTransactionId',
    v_entitlement ->> 'transactionId',
    v_entitlement ->> 'productKey',
    (v_entitlement ->> 'billingTier')::billing_tier,
    v_entitlement ->> 'status',
    (v_entitlement ->> 'currentPeriodStart')::timestamptz,
    (v_entitlement ->> 'currentPeriodEnd')::timestamptz,
    NULLIF(v_entitlement ->> 'gracePeriodEnd', '')::timestamptz,
    COALESCE((v_entitlement ->> 'cancelAtPeriodEnd')::boolean, false),
    (v_entitlement ->> 'sourceSignedAt')::timestamptz,
    COALESCE(v_entitlement -> 'metadata', '{}'::jsonb)
  );

  UPDATE public.billing_purchase_claims SET
    status = 'completed',
    completed_at = now(),
    lease_expires_at = now() + interval '2 hours',
    release_reason = NULL,
    updated_at = now()
  WHERE id = v_claim.id
    AND status IN ('open', 'pending');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'App Store purchase claim changed during completion' USING ERRCODE = '40001';
  END IF;

  v_tier := public.refresh_effective_billing_tier(p_user_id);
  RETURN v_tier;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_app_store_purchase_claim(uuid, uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_app_store_purchase_claim(uuid, uuid, jsonb) TO service_role;

-- Developer accounts (admin-granted `dev` tier) exist for testing and must be
-- able to exercise the App Store purchase flow. Their grant carries no billing
-- relationship, so it is excluded from the cross-provider commerce-conflict
-- scan. All other admin/stripe-managed paid tiers remain blocked.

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
  -- Admin-granted developer access is not a billing relationship and is
  -- excluded so developers can test real purchases.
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
    AND NOT (subscription.provider = 'admin' AND subscription.billing_tier = 'dev')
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

REVOKE ALL ON FUNCTION public.claim_billing_purchase_for_user(uuid, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_billing_purchase_for_user(uuid, text, text, uuid) TO service_role;

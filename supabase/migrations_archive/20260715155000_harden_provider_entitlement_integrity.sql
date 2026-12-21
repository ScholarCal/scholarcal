-- Paid access is derived only from bounded production provider records.
-- Client mirrors and sandbox transactions are never entitlement authorities.

-- Quarantine malformed rows before enforcing the invariant. Keeping the row is
-- useful for billing support and audit, but it must not grant access.
UPDATE public.billing_provider_subscriptions
SET status = 'invalid_period',
    metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
      'integrity_invalidated_at', now(),
      'integrity_invalidated_reason', 'missing_or_invalid_entitlement_period'
    ),
    updated_at = now()
WHERE status IN ('active', 'trialing', 'grace_period')
  AND (
    current_period_start IS NULL
    OR current_period_end IS NULL
    OR NOT isfinite(current_period_start)
    OR NOT isfinite(current_period_end)
    OR current_period_end <= current_period_start
    OR (grace_period_end IS NOT NULL AND NOT isfinite(grace_period_end))
    OR (
      status = 'grace_period'
      AND (grace_period_end IS NULL OR grace_period_end <= current_period_end)
    )
  );

ALTER TABLE public.billing_provider_subscriptions
  DROP CONSTRAINT IF EXISTS billing_provider_entitled_period_valid;
ALTER TABLE public.billing_provider_subscriptions
  ADD CONSTRAINT billing_provider_entitled_period_valid
  CHECK (
    status NOT IN ('active', 'trialing', 'grace_period')
    OR (
      current_period_start IS NOT NULL
      AND current_period_end IS NOT NULL
      AND isfinite(current_period_start)
      AND isfinite(current_period_end)
      AND current_period_end > current_period_start
      AND (grace_period_end IS NULL OR isfinite(grace_period_end))
      AND (
        status <> 'grace_period'
        OR (grace_period_end IS NOT NULL AND grace_period_end > current_period_end)
      )
    )
  );

CREATE OR REPLACE FUNCTION public.effective_billing_tier(p_user_id uuid)
RETURNS billing_tier
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  resolved billing_tier;
BEGIN
  SELECT subscription.billing_tier
  INTO resolved
  FROM public.billing_provider_subscriptions AS subscription
  WHERE subscription.user_id = p_user_id
    -- Sandbox/TestFlight purchases belong on an isolated test backend. They
    -- must never unlock the production web, extension, or desktop products.
    AND subscription.environment = 'production'
    AND subscription.status IN ('active', 'trialing', 'grace_period')
    AND subscription.current_period_start IS NOT NULL
    AND subscription.current_period_end IS NOT NULL
    AND isfinite(subscription.current_period_start)
    AND isfinite(subscription.current_period_end)
    AND subscription.current_period_end > subscription.current_period_start
    AND (
      (
        subscription.status IN ('active', 'trialing')
        AND subscription.current_period_end > now()
      )
      OR (
        subscription.status = 'grace_period'
        AND subscription.grace_period_end IS NOT NULL
        AND isfinite(subscription.grace_period_end)
        AND subscription.grace_period_end > subscription.current_period_end
        AND subscription.grace_period_end > now()
      )
    )
  ORDER BY CASE subscription.billing_tier
    WHEN 'dev' THEN 60
    WHEN 'team_max' THEN 50
    WHEN 'max' THEN 40
    WHEN 'team_pro' THEN 30
    WHEN 'pro' THEN 20
    ELSE 10
  END DESC
  LIMIT 1;

  RETURN COALESCE(resolved, 'free'::billing_tier);
END;
$$;

REVOKE ALL ON FUNCTION public.effective_billing_tier(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.effective_billing_tier(uuid) TO service_role;

-- Before the billing-field trigger existed, authenticated users could write
-- their own paid/dev mirror. Recompute every mirror solely from a valid
-- production provider row. Explicit admin grants remain supported through a
-- bounded provider='admin', environment='production' record; a legacy dev flag
-- alone is intentionally not preserved.
WITH resolved_tiers AS (
  SELECT
    settings.user_id,
    public.effective_billing_tier(settings.user_id) AS billing_tier
  FROM public.user_settings AS settings
)
UPDATE public.user_settings AS settings
SET billing_tier = resolved.billing_tier,
    billing_status = CASE
      WHEN resolved.billing_tier = 'free'::billing_tier THEN 'inactive'
      ELSE 'active'
    END,
    updated_at = now()
FROM resolved_tiers AS resolved
WHERE settings.user_id = resolved.user_id
  AND (
    settings.billing_tier IS DISTINCT FROM resolved.billing_tier
    OR settings.billing_status IS DISTINCT FROM CASE
      WHEN resolved.billing_tier = 'free'::billing_tier THEN 'inactive'
      ELSE 'active'
    END
  );

-- Device restore/currentEntitlements snapshots are not authoritative absence
-- proofs. Expiry is accepted only through verified Apple server data.
DROP FUNCTION IF EXISTS public.expire_absent_app_store_subscriptions(uuid, text, text[]);

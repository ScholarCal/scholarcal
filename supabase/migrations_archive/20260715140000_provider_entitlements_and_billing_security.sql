-- Provider-neutral subscription state. Stripe and StoreKit remain separate
-- commerce systems, while ScholarCal resolves both to one logical entitlement.

CREATE TABLE IF NOT EXISTS public.billing_provider_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('stripe', 'app_store', 'admin')),
  environment text NOT NULL DEFAULT 'production' CHECK (environment IN ('production', 'sandbox')),
  external_customer_id text,
  external_subscription_id text NOT NULL,
  product_key text NOT NULL,
  billing_tier billing_tier NOT NULL,
  status text NOT NULL,
  current_period_start timestamptz,
  current_period_end timestamptz,
  grace_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, environment, external_subscription_id)
);

CREATE INDEX IF NOT EXISTS billing_provider_subscriptions_user_status_idx
  ON public.billing_provider_subscriptions (user_id, status, current_period_end DESC);

ALTER TABLE public.billing_provider_subscriptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS billing_provider_subscriptions_read_own ON public.billing_provider_subscriptions;
CREATE POLICY billing_provider_subscriptions_read_own
  ON public.billing_provider_subscriptions
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

-- Webhook event IDs are the replay boundary. Clients receive no access.
CREATE TABLE IF NOT EXISTS public.billing_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('stripe', 'app_store')),
  event_id text NOT NULL,
  event_type text NOT NULL,
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'processed', 'failed')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id)
);

ALTER TABLE public.billing_webhook_events ENABLE ROW LEVEL SECURITY;

-- Billing columns were added to a pre-existing FOR ALL user_settings policy.
-- Prevent an authenticated client from upgrading itself through PostgREST while
-- preserving ordinary preference inserts and updates.
CREATE OR REPLACE FUNCTION public.protect_user_billing_authority()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND COALESCE(auth.role(), '') <> 'service_role' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.billing_tier <> 'free'::billing_tier
        OR NEW.billing_status <> 'inactive'
        OR NEW.stripe_price_id IS NOT NULL
        OR NEW.stripe_subscription_id IS NOT NULL
        OR NEW.billing_cycle <> 'monthly'
      THEN
        RAISE EXCEPTION 'Billing fields are server managed' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.billing_tier IS DISTINCT FROM OLD.billing_tier
      OR NEW.billing_status IS DISTINCT FROM OLD.billing_status
      OR NEW.stripe_price_id IS DISTINCT FROM OLD.stripe_price_id
      OR NEW.stripe_subscription_id IS DISTINCT FROM OLD.stripe_subscription_id
      OR NEW.billing_cycle IS DISTINCT FROM OLD.billing_cycle
    THEN
      RAISE EXCEPTION 'Billing fields are server managed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_user_billing_authority ON public.user_settings;
CREATE TRIGGER trg_protect_user_billing_authority
  BEFORE INSERT OR UPDATE ON public.user_settings
  FOR EACH ROW EXECUTE FUNCTION public.protect_user_billing_authority();

-- Legacy crypto checkout is disabled in the application. Remove the old FOR
-- ALL policy as defense in depth so clients cannot forge payment parameters.
DROP POLICY IF EXISTS "users_own_crypto_payments" ON public.crypto_payments;
DROP POLICY IF EXISTS crypto_payments_read_own ON public.crypto_payments;
CREATE POLICY crypto_payments_read_own
  ON public.crypto_payments
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.effective_billing_tier(p_user_id uuid)
RETURNS billing_tier
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  resolved billing_tier;
  legacy_tier billing_tier;
  legacy_status text;
  has_provider_rows boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.billing_provider_subscriptions WHERE user_id = p_user_id
  ) INTO has_provider_rows;

  SELECT subscription.billing_tier
  INTO resolved
  FROM public.billing_provider_subscriptions AS subscription
  WHERE subscription.user_id = p_user_id
    AND subscription.status IN ('active', 'trialing', 'grace_period')
    AND COALESCE(subscription.grace_period_end, subscription.current_period_end, 'infinity'::timestamptz) > now()
  ORDER BY CASE subscription.billing_tier
    WHEN 'dev' THEN 60
    WHEN 'team_max' THEN 50
    WHEN 'max' THEN 40
    WHEN 'team_pro' THEN 30
    WHEN 'pro' THEN 20
    ELSE 10
  END DESC
  LIMIT 1;

  IF resolved IS NOT NULL THEN RETURN resolved; END IF;

  SELECT billing_tier, billing_status
  INTO legacy_tier, legacy_status
  FROM public.user_settings
  WHERE user_id = p_user_id;

  IF legacy_tier = 'dev'::billing_tier THEN RETURN legacy_tier; END IF;
  IF NOT has_provider_rows
    AND legacy_tier IS NOT NULL
    AND legacy_status IN ('active', 'trialing')
  THEN
    RETURN legacy_tier;
  END IF;
  RETURN 'free'::billing_tier;
END;
$$;

REVOKE ALL ON FUNCTION public.effective_billing_tier(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.effective_billing_tier(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.refresh_effective_billing_tier(p_user_id uuid)
RETURNS billing_tier
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  resolved billing_tier := public.effective_billing_tier(p_user_id);
BEGIN
  INSERT INTO public.user_settings (user_id, billing_tier, billing_status)
  VALUES (
    p_user_id,
    resolved,
    CASE WHEN resolved = 'free'::billing_tier THEN 'inactive' ELSE 'active' END
  )
  ON CONFLICT (user_id) DO UPDATE SET
    billing_tier = EXCLUDED.billing_tier,
    billing_status = EXCLUDED.billing_status,
    updated_at = now();
  RETURN resolved;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_effective_billing_tier(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.refresh_effective_billing_tier(uuid) TO service_role;

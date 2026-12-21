-- StoreKit 2 transactions are verified by the server before these service-only
-- RPCs are called. The functions provide atomic ownership and ordering checks
-- around the shared provider-neutral subscription table.

CREATE OR REPLACE FUNCTION public.upsert_app_store_provider_subscription(
  p_user_id uuid,
  p_environment text,
  p_original_transaction_id text,
  p_transaction_id text,
  p_product_key text,
  p_billing_tier billing_tier,
  p_status text,
  p_current_period_start timestamptz,
  p_current_period_end timestamptz,
  p_grace_period_end timestamptz,
  p_cancel_at_period_end boolean,
  p_source_signed_at timestamptz,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  existing_record public.billing_provider_subscriptions%ROWTYPE;
  existing_source_signed_at timestamptz;
BEGIN
  IF p_environment NOT IN ('production', 'sandbox') THEN
    RAISE EXCEPTION 'Invalid App Store environment' USING ERRCODE = '22023';
  END IF;
  IF p_product_key NOT IN ('pro_monthly', 'pro_annual', 'max_monthly', 'max_annual')
    OR p_billing_tier NOT IN ('pro'::billing_tier, 'max'::billing_tier)
  THEN
    RAISE EXCEPTION 'Invalid App Store product mapping' USING ERRCODE = '22023';
  END IF;
  IF p_status NOT IN ('active', 'grace_period', 'expired', 'revoked') THEN
    RAISE EXCEPTION 'Invalid App Store subscription status' USING ERRCODE = '22023';
  END IF;
  IF p_current_period_end <= p_current_period_start THEN
    RAISE EXCEPTION 'Invalid App Store subscription period' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO existing_record
  FROM public.billing_provider_subscriptions
  WHERE provider = 'app_store'
    AND environment = p_environment
    AND external_subscription_id = p_original_transaction_id
  FOR UPDATE;

  IF FOUND THEN
    IF existing_record.user_id <> p_user_id THEN
      RAISE EXCEPTION 'App Store transaction is already bound to another account' USING ERRCODE = '42501';
    END IF;

    -- An old renewal or refund must never overwrite a newer paid period. For
    -- the same period, the most recently Apple-signed event wins.
    IF existing_record.current_period_end > p_current_period_end THEN
      RETURN false;
    END IF;
    BEGIN
      existing_source_signed_at := NULLIF(existing_record.metadata ->> 'source_signed_at', '')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format THEN
      existing_source_signed_at := NULL;
    END;
    IF existing_record.current_period_end = p_current_period_end
      AND existing_source_signed_at IS NOT NULL
      AND existing_source_signed_at > p_source_signed_at
    THEN
      RETURN false;
    END IF;
  END IF;

  INSERT INTO public.billing_provider_subscriptions (
    user_id,
    provider,
    environment,
    external_customer_id,
    external_subscription_id,
    product_key,
    billing_tier,
    status,
    current_period_start,
    current_period_end,
    grace_period_end,
    cancel_at_period_end,
    metadata,
    updated_at
  ) VALUES (
    p_user_id,
    'app_store',
    p_environment,
    p_user_id::text,
    p_original_transaction_id,
    p_product_key,
    p_billing_tier,
    p_status,
    p_current_period_start,
    p_current_period_end,
    p_grace_period_end,
    p_cancel_at_period_end,
    COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'transaction_id', p_transaction_id,
      'source_signed_at', p_source_signed_at
    ),
    now()
  )
  ON CONFLICT (provider, environment, external_subscription_id) DO UPDATE SET
    product_key = EXCLUDED.product_key,
    billing_tier = EXCLUDED.billing_tier,
    status = EXCLUDED.status,
    current_period_start = EXCLUDED.current_period_start,
    current_period_end = EXCLUDED.current_period_end,
    grace_period_end = EXCLUDED.grace_period_end,
    cancel_at_period_end = EXCLUDED.cancel_at_period_end,
    metadata = EXCLUDED.metadata,
    updated_at = now();

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_app_store_provider_subscription(
  uuid, text, text, text, text, billing_tier, text, timestamptz,
  timestamptz, timestamptz, boolean, timestamptz, jsonb
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_app_store_provider_subscription(
  uuid, text, text, text, text, billing_tier, text, timestamptz,
  timestamptz, timestamptz, boolean, timestamptz, jsonb
) TO service_role;

CREATE OR REPLACE FUNCTION public.expire_absent_app_store_subscriptions(
  p_user_id uuid,
  p_environment text,
  p_present_original_transaction_ids text[] DEFAULT ARRAY[]::text[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  affected integer;
BEGIN
  IF p_environment NOT IN ('production', 'sandbox') THEN
    RAISE EXCEPTION 'Invalid App Store environment' USING ERRCODE = '22023';
  END IF;

  UPDATE public.billing_provider_subscriptions
  SET status = 'expired',
      grace_period_end = NULL,
      updated_at = now()
  WHERE user_id = p_user_id
    AND provider = 'app_store'
    AND environment = p_environment
    AND status IN ('active', 'grace_period')
    AND NOT (external_subscription_id = ANY(COALESCE(p_present_original_transaction_ids, ARRAY[]::text[])));

  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_absent_app_store_subscriptions(uuid, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.expire_absent_app_store_subscriptions(uuid, text, text[]) TO service_role;

-- CRD-001..004: credits shadow meter, phase 1 (docs/spec/credits.md).
--
-- Records what each metered operation WOULD cost in credits while the weekly
-- feature_policy limits stay authoritative. Nothing here blocks, holds or
-- charges anything: phase 1 writes only credit_wallets (status 'shadow') and
-- credit_operations (mode 'shadow'). credit_grants, credit_allocations and
-- credit_ledger are created now so later phases add behaviour, not schema;
-- credit_topups waits for the purchase phase.
--
-- Server-only: RLS on with no policies and no grants to anon/authenticated.
-- The service role (createAdminClient) is the only writer.
--
-- Plans use internal tier keys; display names live in PLAN_CATALOG
-- (pro = Plus $3.99, max = Pro $7.99). Proposed monthly grants:
-- free 100, pro 500, max 1,200; team_pro/team_max inherit pro/max.
--
-- Additive and idempotent. Rollback:
--   DROP FUNCTION IF EXISTS public.record_credit_shadow_operation(uuid, text, text, text, integer, text, numeric, integer, numeric, jsonb, jsonb, boolean);
--   DROP TABLE IF EXISTS public.credit_ledger, public.credit_allocations, public.credit_operations,
--     public.credit_grants, public.credit_plan_grants, public.credit_tariffs, public.credit_wallets;

CREATE TABLE IF NOT EXISTS public.credit_wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'shadow' CHECK (status IN ('shadow', 'active', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_wallets_account_id_key UNIQUE (account_id)
);

CREATE TABLE IF NOT EXISTS public.credit_tariffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_kind text NOT NULL CHECK (operation_kind IN (
    'connected_agent_change', 'ai_scheduling', 'youtube_summary', 'meeting_transcription'
  )),
  version integer NOT NULL CHECK (version > 0),
  unit text NOT NULL CHECK (unit IN ('change', 'request', 'video_up_to_30_min', 'started_audio_minute')),
  credits_per_unit integer NOT NULL CHECK (credits_per_unit >= 0),
  effective_from timestamptz NOT NULL,
  effective_to timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_tariffs_kind_version_key UNIQUE (operation_kind, version),
  CONSTRAINT credit_tariffs_range_check CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE TABLE IF NOT EXISTS public.credit_plan_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  billing_tier public.billing_tier NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  monthly_credits integer NOT NULL CHECK (monthly_credits >= 0),
  effective_from timestamptz NOT NULL,
  effective_to timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_plan_grants_tier_version_key UNIQUE (billing_tier, version),
  CONSTRAINT credit_plan_grants_range_check CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE TABLE IF NOT EXISTS public.credit_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES public.credit_wallets(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('monthly', 'purchase', 'adjustment')),
  source_ref text NOT NULL,
  issued_credits integer NOT NULL CHECK (issued_credits >= 0),
  available_credits integer NOT NULL CHECK (available_credits >= 0),
  held_credits integer NOT NULL DEFAULT 0 CHECK (held_credits >= 0),
  valid_from timestamptz NOT NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_grants_source_ref_key UNIQUE (source_ref),
  CONSTRAINT credit_grants_balance_check CHECK (available_credits + held_credits <= issued_credits),
  CONSTRAINT credit_grants_validity_check CHECK (expires_at IS NULL OR expires_at > valid_from)
);

CREATE INDEX IF NOT EXISTS credit_grants_wallet_idx ON public.credit_grants (wallet_id, expires_at);

CREATE TABLE IF NOT EXISTS public.credit_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES public.credit_wallets(id) ON DELETE CASCADE,
  agent_id uuid,
  operation_kind text NOT NULL CHECK (operation_kind IN (
    'connected_agent_change', 'ai_scheduling', 'youtube_summary', 'meeting_transcription'
  )),
  origin text NOT NULL CHECK (origin IN ('app', 'connected_agent')),
  mode text NOT NULL DEFAULT 'shadow' CHECK (mode IN ('shadow', 'live')),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  request_fingerprint text,
  tariff_version integer NOT NULL CHECK (tariff_version > 0),
  units integer NOT NULL CHECK (units >= 0),
  quoted_max_credits integer NOT NULL CHECK (quoted_max_credits >= 0),
  actual_credits integer CHECK (actual_credits >= 0),
  status text NOT NULL CHECK (status IN ('shadow', 'held', 'settled', 'released', 'reconciling')),
  hold_expires_at timestamptz,
  effect_ref text,
  provider_cost_usd numeric(12, 6) CHECK (provider_cost_usd >= 0),
  provider_usage jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_operations_wallet_idempotency_key UNIQUE (wallet_id, idempotency_key),
  CONSTRAINT credit_operations_actual_le_quote CHECK (actual_credits IS NULL OR actual_credits <= quoted_max_credits)
);

CREATE INDEX IF NOT EXISTS credit_operations_kind_created_idx ON public.credit_operations (operation_kind, created_at);
CREATE INDEX IF NOT EXISTS credit_operations_wallet_created_idx ON public.credit_operations (wallet_id, created_at);

CREATE TABLE IF NOT EXISTS public.credit_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES public.credit_operations(id) ON DELETE CASCADE,
  grant_id uuid NOT NULL REFERENCES public.credit_grants(id) ON DELETE CASCADE,
  held_credits integer NOT NULL DEFAULT 0 CHECK (held_credits >= 0),
  settled_credits integer NOT NULL DEFAULT 0 CHECK (settled_credits >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_allocations_operation_grant_key UNIQUE (operation_id, grant_id)
);

CREATE TABLE IF NOT EXISTS public.credit_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES public.credit_wallets(id) ON DELETE CASCADE,
  grant_id uuid REFERENCES public.credit_grants(id) ON DELETE SET NULL,
  operation_id uuid REFERENCES public.credit_operations(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN ('grant', 'reserve', 'settle', 'release', 'expire', 'adjust')),
  available_delta integer NOT NULL DEFAULT 0,
  held_delta integer NOT NULL DEFAULT 0,
  event_key text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_ledger_event_key_key UNIQUE (event_key)
);

CREATE INDEX IF NOT EXISTS credit_ledger_wallet_created_idx ON public.credit_ledger (wallet_id, created_at);

-- The ledger is append-only.
CREATE OR REPLACE FUNCTION public.credit_ledger_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'credit_ledger is append-only';
END
$function$;

DROP TRIGGER IF EXISTS credit_ledger_append_only ON public.credit_ledger;
CREATE TRIGGER credit_ledger_append_only
  BEFORE UPDATE OR DELETE ON public.credit_ledger
  FOR EACH ROW EXECUTE FUNCTION public.credit_ledger_append_only();

-- Server-only tables.
DO $grants$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'credit_wallets', 'credit_tariffs', 'credit_plan_grants', 'credit_grants',
    'credit_operations', 'credit_allocations', 'credit_ledger'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', v_table);
    -- Explicit, so the server can read and write even where default grants differ.
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_table);
  END LOOP;
END
$grants$;

-- Proposed beta rates, tariff version 1 (docs/spec/credits.md §2).
INSERT INTO public.credit_tariffs (operation_kind, version, unit, credits_per_unit, effective_from, notes)
VALUES
  ('connected_agent_change', 1, 'change',               1, '2026-11-20T00:00:00Z', 'Book, move or cancel one event through a connected agent key.'),
  ('ai_scheduling',          1, 'request',              3, '2026-11-20T00:00:00Z', 'One completed ScholarCal AI scheduling request.'),
  ('youtube_summary',        1, 'video_up_to_30_min',   8, '2026-11-20T00:00:00Z', 'One saved summary of a captioned video up to 30 minutes; longer videos are quoted separately.'),
  ('meeting_transcription',  1, 'started_audio_minute', 2, '2026-11-20T00:00:00Z', 'Per started audio minute, rounded once per recording.')
ON CONFLICT (operation_kind, version) DO NOTHING;

-- Grants start on a month boundary (the report resolves the grant in force
-- at the start of each month), so the rollout month is compared too.
INSERT INTO public.credit_plan_grants (billing_tier, version, monthly_credits, effective_from)
VALUES
  ('free',     1, 100,  '2026-11-01T00:00:00Z'),
  ('pro',      1, 500,  '2026-11-01T00:00:00Z'),
  ('max',      1, 1200, '2026-11-01T00:00:00Z'),
  ('team_pro', 1, 500,  '2026-11-01T00:00:00Z'),
  ('team_max', 1, 1200, '2026-11-01T00:00:00Z')
ON CONFLICT (billing_tier, version) DO NOTHING;

-- One shadow record per (account, idempotency key). Creates the shadow wallet
-- on first use. p_replace = true lets a per-recording total be recomputed as
-- chunks settle (meeting transcription rounds once per recording); otherwise a
-- repeated key is a no-op. A replacement only lands when its measured
-- quantity (p_metadata.measure, e.g. audio seconds; units when absent) is at
-- least the stored one, so an older snapshot finishing last cannot move a
-- total backwards. Returns the operation id.
CREATE OR REPLACE FUNCTION public.record_credit_shadow_operation(
  p_account_id uuid,
  p_operation_kind text,
  p_origin text,
  p_idempotency_key text,
  p_tariff_version integer,
  p_agent_id text,
  p_units numeric,
  p_credits integer,
  p_provider_cost_usd numeric,
  p_provider_usage jsonb,
  p_metadata jsonb,
  p_replace boolean
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_wallet_id uuid;
  v_operation_id uuid;
  v_agent_id uuid;
BEGIN
  INSERT INTO public.credit_wallets (account_id)
  VALUES (p_account_id)
  ON CONFLICT (account_id) DO NOTHING;

  SELECT id INTO v_wallet_id FROM public.credit_wallets WHERE account_id = p_account_id;

  BEGIN
    v_agent_id := nullif(p_agent_id, '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    v_agent_id := NULL;
  END;

  INSERT INTO public.credit_operations AS op (
    wallet_id, agent_id, operation_kind, origin, mode, idempotency_key, tariff_version,
    units, quoted_max_credits, actual_credits, status, provider_cost_usd, provider_usage, metadata
  )
  VALUES (
    v_wallet_id, v_agent_id, p_operation_kind, p_origin, 'shadow', p_idempotency_key, p_tariff_version,
    ceil(p_units)::integer, p_credits, p_credits, 'shadow', p_provider_cost_usd,
    coalesce(p_provider_usage, '{}'::jsonb), coalesce(p_metadata, '{}'::jsonb)
  )
  ON CONFLICT (wallet_id, idempotency_key) DO UPDATE
    SET units = excluded.units,
        quoted_max_credits = excluded.quoted_max_credits,
        actual_credits = excluded.actual_credits,
        tariff_version = excluded.tariff_version,
        provider_cost_usd = excluded.provider_cost_usd,
        provider_usage = excluded.provider_usage,
        metadata = excluded.metadata,
        updated_at = now()
    WHERE p_replace AND op.mode = 'shadow'
      AND coalesce((excluded.metadata ->> 'measure')::numeric, excluded.units)
        >= coalesce((op.metadata ->> 'measure')::numeric, op.units)
  RETURNING op.id INTO v_operation_id;

  IF v_operation_id IS NULL THEN
    SELECT id INTO v_operation_id
    FROM public.credit_operations
    WHERE wallet_id = v_wallet_id AND idempotency_key = p_idempotency_key;
  END IF;

  RETURN v_operation_id;
END
$function$;

REVOKE ALL ON FUNCTION public.record_credit_shadow_operation(uuid, text, text, text, integer, text, numeric, integer, numeric, jsonb, jsonb, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_credit_shadow_operation(uuid, text, text, text, integer, text, numeric, integer, numeric, jsonb, jsonb, boolean) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_credit_shadow_operation(uuid, text, text, text, integer, text, numeric, integer, numeric, jsonb, jsonb, boolean) TO service_role;

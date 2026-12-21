-- Account-bound, single-redemption campaign offers. The email carries the raw
-- opaque token; the database only retains its SHA-256 digest. A leaked database
-- row cannot be converted into an offer link.
CREATE TABLE IF NOT EXISTS public.campaign_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_key TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  plan_key TEXT NOT NULL CHECK (plan_key = 'pro_monthly'),
  trial_months SMALLINT NOT NULL DEFAULT 2 CHECK (trial_months = 2),
  expires_at TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  checkout_session_id TEXT UNIQUE,
  redeemed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT campaign_offers_one_offer_per_user UNIQUE (campaign_key, user_id),
  CONSTRAINT campaign_offers_expiry_after_creation CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS campaign_offers_eligible_idx
  ON public.campaign_offers (campaign_key, expires_at)
  WHERE redeemed_at IS NULL;

ALTER TABLE public.campaign_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.campaign_offers FROM anon, authenticated;

COMMENT ON TABLE public.campaign_offers IS
  'Service-role-only early-supporter offer audience and redemption ledger. Raw tokens are never stored.';

-- Billing tiers + Stripe price catalog (Pro/Max + Team per-seat)

DO $$ BEGIN
  CREATE TYPE billing_tier AS ENUM ('free', 'pro', 'max', 'team_pro', 'team_max', 'dev');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS billing_tier billing_tier NOT NULL DEFAULT 'free',
  ADD COLUMN IF NOT EXISTS billing_status text NOT NULL DEFAULT 'inactive',
  ADD COLUMN IF NOT EXISTS stripe_price_id text,
  ADD COLUMN IF NOT EXISTS stripe_subscription_id text,
  ADD COLUMN IF NOT EXISTS billing_cycle text NOT NULL DEFAULT 'monthly';

CREATE TABLE IF NOT EXISTS billing_price_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_key text NOT NULL UNIQUE,
  display_name text NOT NULL,
  billing_tier billing_tier NOT NULL,
  stripe_price_id text,
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  currency text NOT NULL DEFAULT 'usd',
  interval text NOT NULL DEFAULT 'month',
  is_team boolean NOT NULL DEFAULT false,
  per_seat boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE billing_price_catalog ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY "billing_price_catalog_read" ON billing_price_catalog
    FOR SELECT TO authenticated USING (active = true);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

INSERT INTO billing_price_catalog (plan_key, display_name, billing_tier, stripe_price_id, amount_cents, is_team, per_seat, interval)
VALUES
  ('pro_monthly', 'Pro Monthly', 'pro', null, 899, false, false, 'month'),
  ('pro_annual', 'Pro Annual', 'pro', null, 8990, false, false, 'year'),
  ('max_monthly', 'Max Monthly', 'max', null, 1899, false, false, 'month'),
  ('max_annual', 'Max Annual', 'max', null, 18990, false, false, 'year'),
  ('team_pro_monthly', 'Team Pro Monthly', 'team_pro', null, 699, true, true, 'month'),
  ('team_pro_annual', 'Team Pro Annual', 'team_pro', null, 6990, true, true, 'year'),
  ('team_max_monthly', 'Team Max Monthly', 'team_max', null, 1699, true, true, 'month'),
  ('team_max_annual', 'Team Max Annual', 'team_max', null, 16990, true, true, 'year')
ON CONFLICT (plan_key) DO UPDATE
SET
  display_name = EXCLUDED.display_name,
  billing_tier = EXCLUDED.billing_tier,
  amount_cents = EXCLUDED.amount_cents,
  is_team = EXCLUDED.is_team,
  per_seat = EXCLUDED.per_seat,
  interval = EXCLUDED.interval,
  active = true,
  updated_at = now();

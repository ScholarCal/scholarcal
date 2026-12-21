/*
  # "Join me on ScholarCal" referral links

  referral_codes: one short shareable code per user (scholarcal.com/r/<code>).
  referrals: who signed up from whose link. A person is credited to at most one
  referrer, enforced by the unique referred_user_id.

  Writes happen server-side with the service role (lib/referrals). Users can
  read their own code and the referrals credited to them. They can never write,
  so nobody can credit themselves.
*/

CREATE TABLE IF NOT EXISTS public.referral_codes (
  user_id    UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  code       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS referral_codes_code_key
  ON public.referral_codes (code);

CREATE TABLE IF NOT EXISTS public.referrals (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referred_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT referrals_not_self CHECK (referrer_user_id <> referred_user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS referrals_referred_user_id_key
  ON public.referrals (referred_user_id);

CREATE INDEX IF NOT EXISTS referrals_referrer_user_id_idx
  ON public.referrals (referrer_user_id);

ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'referral_codes' AND policyname = 'referral_codes_select_own'
  ) THEN
    CREATE POLICY referral_codes_select_own ON public.referral_codes
      FOR SELECT TO authenticated USING (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'referrals' AND policyname = 'referrals_select_own'
  ) THEN
    CREATE POLICY referrals_select_own ON public.referrals
      FOR SELECT TO authenticated USING (referrer_user_id = auth.uid());
  END IF;
END $$;

-- Wallet → user lookup for crypto wallet auth / in-app wallet linking.
-- Replaces the unbounded auth.users scan (listUsers) with an indexed lookup.

CREATE TABLE IF NOT EXISTS public.wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  wallet_address text NOT NULL,
  chain text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chain, wallet_address)
);

CREATE INDEX IF NOT EXISTS wallet_accounts_user_id_idx ON public.wallet_accounts (user_id);

ALTER TABLE public.wallet_accounts ENABLE ROW LEVEL SECURITY;

-- Users may see their own linked wallets; all writes go through the
-- service role (wallet auth endpoint), so no insert/update/delete policies.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'wallet_accounts'
      AND policyname = 'users_view_own_wallets'
  ) THEN
    CREATE POLICY users_view_own_wallets ON public.wallet_accounts
      FOR SELECT USING (auth.uid() = user_id);
  END IF;
END $$;

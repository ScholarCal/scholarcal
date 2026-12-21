-- Crypto payments table for Solana Pay integration
CREATE TABLE IF NOT EXISTS crypto_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan_key TEXT NOT NULL,
  amount_sol NUMERIC,
  amount_usdc NUMERIC,
  token TEXT NOT NULL CHECK (token IN ('SOL', 'USDC')),
  recipient_wallet TEXT NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  tx_signature TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'expired', 'failed')),
  expires_at TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_crypto_payments_user ON crypto_payments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crypto_payments_reference ON crypto_payments (reference) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_crypto_payments_pending_expiry ON crypto_payments (expires_at) WHERE status = 'pending';

ALTER TABLE crypto_payments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_own_crypto_payments"
  ON crypto_payments FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Expand crypto_payments for multi-chain support (ETH, BTC alongside SOL/USDC)

-- Drop and recreate the token CHECK constraint to allow new tokens
ALTER TABLE crypto_payments DROP CONSTRAINT IF EXISTS crypto_payments_token_check;
ALTER TABLE crypto_payments ADD CONSTRAINT crypto_payments_token_check
  CHECK (token IN ('SOL', 'USDC', 'ETH', 'BTC', 'USDT'));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'crypto_payments' AND column_name = 'chain'
  ) THEN
    ALTER TABLE crypto_payments ADD COLUMN chain TEXT NOT NULL DEFAULT 'solana'
      CHECK (chain IN ('solana', 'ethereum', 'bitcoin'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'crypto_payments' AND column_name = 'amount_eth'
  ) THEN
    ALTER TABLE crypto_payments ADD COLUMN amount_eth NUMERIC;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'crypto_payments' AND column_name = 'amount_btc'
  ) THEN
    ALTER TABLE crypto_payments ADD COLUMN amount_btc NUMERIC;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'crypto_payments' AND column_name = 'sender_wallet'
  ) THEN
    ALTER TABLE crypto_payments ADD COLUMN sender_wallet TEXT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'crypto_payments' AND column_name = 'swap_tx_signature'
  ) THEN
    ALTER TABLE crypto_payments ADD COLUMN swap_tx_signature TEXT;
  END IF;
END
$$;

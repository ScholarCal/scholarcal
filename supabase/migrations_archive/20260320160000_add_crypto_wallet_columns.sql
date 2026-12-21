-- Add crypto wallet address columns to user_settings.
-- These are written by POST /api/billing/crypto/wallet after wallet connection.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_settings' AND column_name = 'crypto_wallet_solana'
  ) THEN
    ALTER TABLE user_settings ADD COLUMN crypto_wallet_solana TEXT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_settings' AND column_name = 'crypto_wallet_ethereum'
  ) THEN
    ALTER TABLE user_settings ADD COLUMN crypto_wallet_ethereum TEXT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_settings' AND column_name = 'crypto_wallet_bitcoin'
  ) THEN
    ALTER TABLE user_settings ADD COLUMN crypto_wallet_bitcoin TEXT;
  END IF;
END $$;

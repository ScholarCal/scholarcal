-- Short-lived codes that let two people connect their ScholarCal agents by
-- showing a QR code, instead of the app reading their address book.
--
-- This is the table the /api/contacts/pair routes have always assumed and which
-- was never created — generating a code returned a 500 against production.
--
-- Privacy is the point of the feature: pairing by code means the app never asks
-- for contacts access, so there is no NSContactsUsageDescription, no contacts
-- entry in App Privacy, and nothing for App Review to weigh. Keep it that way.

CREATE TABLE IF NOT EXISTS public.contact_pairing_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Short enough to read aloud, random enough not to guess within its lifetime.
  code text NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  redeemed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  redeemed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Codes are looked up by value on every redemption, and must be unique or two
-- people could hold the same one.
CREATE UNIQUE INDEX IF NOT EXISTS contact_pairing_tokens_code_key
  ON public.contact_pairing_tokens (code);

-- "Show me my active codes" and the sweep below both filter on the owner.
CREATE INDEX IF NOT EXISTS contact_pairing_tokens_user_id_idx
  ON public.contact_pairing_tokens (user_id, created_at DESC);

ALTER TABLE public.contact_pairing_tokens ENABLE ROW LEVEL SECURITY;

-- Deliberately no client policies at all. Every read and write goes through the
-- service-role routes, which is what lets a redeemer's request touch a token
-- that belongs to someone else without that person's rows being readable in
-- general. This mirrors contact_connection_requests, where the comment reads:
-- "There are intentionally no client INSERT/UPDATE/DELETE policies."
DROP POLICY IF EXISTS "Owners read their pairing tokens" ON public.contact_pairing_tokens;
CREATE POLICY "Owners read their pairing tokens"
  ON public.contact_pairing_tokens
  FOR SELECT
  USING (auth.uid() = user_id);

COMMENT ON TABLE public.contact_pairing_tokens IS
  'Single-use, short-lived agent pairing codes. Redeemed via /api/contacts/pair/[code]/accept under service role.';

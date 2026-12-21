-- SMS consent and verification.
--
-- `phone_number` alone was never enough to justify sending. A2P 10DLC
-- registration asks how consent is captured, and a STOP that keeps sending is
-- the fastest way to lose a sending number, so proof-of-control and consent
-- are recorded separately from the number itself.
--
-- Additive and idempotent: existing rows keep their phone number and simply
-- read as unverified until the user completes the flow, which is the correct
-- default — we have no evidence they consented.

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sms_opt_out_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sms_opt_in_at TIMESTAMPTZ,
  -- Only a hash is stored: a readable code in the database is a code an
  -- attacker with read access can use.
  ADD COLUMN IF NOT EXISTS phone_verification_code_hash TEXT,
  ADD COLUMN IF NOT EXISTS phone_verification_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS phone_verification_attempts SMALLINT NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.user_settings.phone_verified_at IS
  'Set when the user proved control of phone_number via a one-time code. Cleared whenever phone_number changes.';
COMMENT ON COLUMN public.user_settings.sms_opt_out_at IS
  'Set when the recipient replied STOP. Outranks notify_sms — re-enabling the toggle must not resume sending.';

-- Changing the number invalidates the proof that the old one was controlled.
-- Enforced in the database rather than in a route, because more than one
-- surface (web settings, mobile, admin) can write this column.
CREATE OR REPLACE FUNCTION public.reset_phone_verification_on_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.phone_number IS DISTINCT FROM OLD.phone_number THEN
    NEW.phone_verified_at := NULL;
    NEW.phone_verification_code_hash := NULL;
    NEW.phone_verification_expires_at := NULL;
    NEW.phone_verification_attempts := 0;
    -- A new number has not opted out; a fresh consent decision applies to it.
    NEW.sms_opt_out_at := NULL;
    NEW.sms_opt_in_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_settings_reset_phone_verification ON public.user_settings;
CREATE TRIGGER user_settings_reset_phone_verification
  BEFORE UPDATE OF phone_number ON public.user_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.reset_phone_verification_on_change();

-- Sending requires a verified, non-opted-out number. Partial index so the
-- dispatch worker's eligibility check stays cheap as the table grows.
CREATE INDEX IF NOT EXISTS user_settings_sms_sendable_idx
  ON public.user_settings (user_id)
  WHERE phone_verified_at IS NOT NULL
    AND sms_opt_out_at IS NULL
    AND notify_sms = true;

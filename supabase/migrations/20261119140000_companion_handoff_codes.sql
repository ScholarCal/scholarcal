-- SEC-010 / CMP-002: single-use, PKCE-bound handoff codes for the desktop
-- tray companion (app/api/companion/session/route.ts).
--
-- The desktop app's main process asks for a code with the companion's PKCE
-- challenge; the companion redeems it once, within 60 seconds, by presenting
-- the matching verifier. Only hashes are stored: the code itself and the
-- verifier never reach the database. Service role only.
--
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS public.companion_handoff_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  challenge text NOT NULL CHECK (challenge ~ '^[A-Za-z0-9_-]{43}$'),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT companion_handoff_codes_code_hash_key UNIQUE (code_hash),
  CONSTRAINT companion_handoff_codes_ttl_check CHECK (expires_at <= created_at + interval '60 seconds')
);

COMMENT ON TABLE public.companion_handoff_codes IS
  'Single-use, 60-second PKCE-bound codes that hand a desktop session to the ScholarCal tray companion. Service role only.';

CREATE INDEX IF NOT EXISTS companion_handoff_codes_expires_idx
  ON public.companion_handoff_codes (expires_at);

ALTER TABLE public.companion_handoff_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.companion_handoff_codes FROM PUBLIC;
REVOKE ALL ON TABLE public.companion_handoff_codes FROM anon, authenticated;

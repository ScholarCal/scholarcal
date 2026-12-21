-- Verified machines (DEV-001, DEV-022..026, docs/spec/device-agents.md).
-- One row per computer running the ScholarCal companion. The companion
-- generates the device key and keeps the private half in the OS keychain;
-- only the public key is stored here. Presence is per device (last_seen_at),
-- next to the older per-user companion_presence, which is left unchanged.
--
-- Additive and idempotent. Rollback:
--   DROP TABLE IF EXISTS public.device_enrollment_codes;
--   DROP TABLE IF EXISTS public.agent_devices;
--   (and restore claw_agent_identities_kind_check to ('platform','external')
--    after deleting kind = 'device' rows)

-- A device is a Clawdentity identity of a new kind.
ALTER TABLE public.claw_agent_identities DROP CONSTRAINT IF EXISTS claw_agent_identities_kind_check;
ALTER TABLE public.claw_agent_identities ADD CONSTRAINT claw_agent_identities_kind_check
  CHECK (kind = ANY (ARRAY['platform'::text, 'external'::text, 'device'::text]));

CREATE TABLE IF NOT EXISTS public.agent_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  identity_id uuid NOT NULL REFERENCES public.claw_agent_identities(id) ON DELETE CASCADE,
  did text NOT NULL,
  public_key text NOT NULL CHECK (char_length(public_key) = 43),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  platform text NOT NULL CHECK (platform IN ('macos', 'windows', 'linux')),
  runtimes jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(runtimes) = 'array' AND jsonb_array_length(runtimes) <= 24),
  mcp_api_key_id uuid REFERENCES public.api_keys(id) ON DELETE SET NULL,
  approved_at timestamptz NOT NULL,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One active record per device key, so a key can never belong to two owners.
CREATE UNIQUE INDEX IF NOT EXISTS agent_devices_active_public_key_idx
  ON public.agent_devices (public_key) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS agent_devices_owner_idx
  ON public.agent_devices (user_id) WHERE revoked_at IS NULL;

-- Single-use codes the signed-in desktop app hands its companion so the
-- companion can add the machine, on any plan (Free included).
CREATE TABLE IF NOT EXISTS public.device_enrollment_codes (
  code_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS device_enrollment_codes_expiry_idx
  ON public.device_enrollment_codes (expires_at);

-- Device and code rows are read and written only by server routes.
ALTER TABLE public.agent_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_enrollment_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_devices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.device_enrollment_codes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.agent_devices TO service_role;
GRANT ALL ON TABLE public.device_enrollment_codes TO service_role;

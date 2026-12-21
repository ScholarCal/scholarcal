-- Approvals the owner answers with one tap (DEV-032..037,
-- docs/spec/device-agents.md). An agent asks before a step that needs the
-- owner's yes; the owner answers once from any signed-in device; any of the
-- owner's agents can read that answer for that one request. Only server
-- routes touch this table, and every query filters by user_id.
--
-- Additive and idempotent. Rollback:
--   DROP TABLE IF EXISTS public.agent_approvals;

CREATE TABLE IF NOT EXISTS public.agent_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- The machine whose agent asked, when it asked through a machine's key.
  requested_by_device_id uuid REFERENCES public.agent_devices(id) ON DELETE SET NULL,
  requested_by_label text CHECK (requested_by_label IS NULL OR char_length(requested_by_label) <= 64),
  request_id uuid NOT NULL,
  action text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 160),
  detail text CHECK (detail IS NULL OR char_length(detail) <= 2000),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'declined', 'expired')),
  decided_via text CHECK (decided_via IS NULL OR decided_via IN ('ios', 'android', 'web', 'desktop')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  decided_at timestamptz
);

-- A retried request never asks the owner twice (DEV-033).
CREATE UNIQUE INDEX IF NOT EXISTS agent_approvals_owner_request_idx
  ON public.agent_approvals (user_id, request_id);
CREATE INDEX IF NOT EXISTS agent_approvals_owner_pending_idx
  ON public.agent_approvals (user_id, created_at DESC) WHERE status = 'pending';

ALTER TABLE public.agent_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_approvals FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.agent_approvals TO service_role;

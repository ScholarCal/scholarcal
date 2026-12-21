-- Google agent access and held AI emails (SEC-013..015).
--
-- google_agent_grants: the owner's grant to ScholarCal's agent OAuth client,
-- the one Google requires AI-driven Calendar and Gmail calls to use through
-- its MCP servers from Feb 1, 2027. Kept apart from calendar_integrations so
-- calendar sync stays on the ordinary client. Tokens are stored the same way
-- calendar_integrations stores Google's today.
--
-- held_agent_emails: mail an AI step wrote, waiting for the owner's Send
-- click. Nothing here goes out until the owner presses Send in ScholarCal.
--
-- Only server routes touch these tables, and every query filters by user_id.
-- Additive and idempotent. Rollback:
--   DROP TABLE IF EXISTS public.held_agent_emails;
--   DROP TABLE IF EXISTS public.google_agent_grants;

CREATE TABLE IF NOT EXISTS public.google_agent_grants (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  access_token text,
  refresh_token text,
  token_expires_at timestamptz,
  scopes text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'expired', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.google_agent_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.google_agent_grants FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.google_agent_grants TO service_role;

CREATE TABLE IF NOT EXISTS public.held_agent_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source text NOT NULL
    CHECK (source IN ('ask_scholarcal', 'workflow_auto_step', 'automation', 'agent_negotiation', 'a2a_fallback', 'public_api_agent')),
  provider text NOT NULL DEFAULT 'google'
    CHECK (provider IN ('google', 'microsoft')),
  to_recipients text[] NOT NULL,
  cc_recipients text[] NOT NULL DEFAULT '{}',
  bcc_recipients text[] NOT NULL DEFAULT '{}',
  subject text NOT NULL CHECK (char_length(subject) <= 998),
  body text NOT NULL CHECK (char_length(body) <= 100000),
  -- Where the draft came from (workflow id, negotiation id): shown to the
  -- owner, never used to address the mail.
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'discarded', 'failed')),
  provider_message_id text,
  error text CHECK (error IS NULL OR char_length(error) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '14 days'),
  CONSTRAINT held_agent_emails_has_recipient CHECK (cardinality(to_recipients) >= 1)
);

CREATE INDEX IF NOT EXISTS held_agent_emails_owner_pending_idx
  ON public.held_agent_emails (user_id, created_at DESC) WHERE status = 'pending';

ALTER TABLE public.held_agent_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.held_agent_emails FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.held_agent_emails TO service_role;

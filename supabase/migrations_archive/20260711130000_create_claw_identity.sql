-- Clawdentity interop (draft-ravikiran-clawdentity-protocol-00):
-- agent identities, custodied platform-agent keys, revocations,
-- request-nonce replay protection, and the bilateral pair trust store.

-- One row per agent identity. 'platform' = ScholarCal's built-in agent
-- (private key custodied in claw_agent_secrets); 'external' = a BYO agent
-- (OpenClaw etc.) whose owner registered only its public key.
CREATE TABLE IF NOT EXISTS public.claw_agent_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  did text NOT NULL UNIQUE,
  owner_did text NOT NULL,
  name text NOT NULL,
  framework text NOT NULL DEFAULT 'scholarcal',
  public_key text NOT NULL,
  kind text NOT NULL DEFAULT 'external' CHECK (kind IN ('platform', 'external')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  current_jti text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS claw_agent_identities_user_idx ON public.claw_agent_identities (user_id);

ALTER TABLE public.claw_agent_identities ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'claw_agent_identities' AND policyname = 'claw_identities_own'
  ) THEN
    CREATE POLICY claw_identities_own ON public.claw_agent_identities
      FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

-- Custodied private keys for platform agents. Service-role only: RLS
-- enabled with no policies.
CREATE TABLE IF NOT EXISTS public.claw_agent_secrets (
  identity_id uuid PRIMARY KEY REFERENCES public.claw_agent_identities(id) ON DELETE CASCADE,
  private_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.claw_agent_secrets ENABLE ROW LEVEL SECURITY;

-- AIT revocations feeding the signed CRL.
CREATE TABLE IF NOT EXISTS public.claw_revocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  jti text NOT NULL UNIQUE,
  agent_did text NOT NULL,
  reason text,
  revoked_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.claw_revocations ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'claw_revocations' AND policyname = 'claw_revocations_own'
  ) THEN
    CREATE POLICY claw_revocations_own ON public.claw_revocations
      FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

-- Replay protection: (agent_did, nonce) must be unique inside the timestamp
-- window. Service-role only (verification runs without a user session).
CREATE TABLE IF NOT EXISTS public.claw_request_nonces (
  agent_did text NOT NULL,
  nonce text NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_did, nonce)
);

CREATE INDEX IF NOT EXISTS claw_request_nonces_seen_idx ON public.claw_request_nonces (seen_at);

ALTER TABLE public.claw_request_nonces ENABLE ROW LEVEL SECURITY;

-- Bilateral trust store: messages flow only when the ordered pair
-- (peer → local) exists. Human-approved via the pairing ceremony.
CREATE TABLE IF NOT EXISTS public.claw_agent_pairs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  local_did text NOT NULL,
  peer_did text NOT NULL,
  peer_agent_name text,
  peer_human_name text,
  peer_proxy_origin text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (local_did, peer_did)
);

CREATE INDEX IF NOT EXISTS claw_agent_pairs_user_idx ON public.claw_agent_pairs (user_id);

ALTER TABLE public.claw_agent_pairs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'claw_agent_pairs' AND policyname = 'claw_pairs_select_own'
  ) THEN
    CREATE POLICY claw_pairs_select_own ON public.claw_agent_pairs
      FOR SELECT USING (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'claw_agent_pairs' AND policyname = 'claw_pairs_update_own'
  ) THEN
    CREATE POLICY claw_pairs_update_own ON public.claw_agent_pairs
      FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

-- Inbound Clawdentity messages delivered to a local agent.
CREATE TABLE IF NOT EXISTS public.claw_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  from_did text NOT NULL,
  to_did text NOT NULL,
  conversation_id text,
  content_type text NOT NULL DEFAULT 'application/json',
  payload jsonb NOT NULL DEFAULT '{}',
  verified boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS claw_messages_user_idx ON public.claw_messages (user_id, created_at DESC);

ALTER TABLE public.claw_messages ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'claw_messages' AND policyname = 'claw_messages_select_own'
  ) THEN
    CREATE POLICY claw_messages_select_own ON public.claw_messages
      FOR SELECT USING (auth.uid() = user_id);
  END IF;
END $$;

-- Contact-specific A2A discovery and durable inbound/outbound task state.

ALTER TABLE public.claw_agent_pairs
  ADD COLUMN IF NOT EXISTS peer_contact_email text;

CREATE UNIQUE INDEX IF NOT EXISTS claw_pairs_user_peer_email_unique
  ON public.claw_agent_pairs (user_id, lower(peer_contact_email))
  WHERE peer_contact_email IS NOT NULL AND status = 'active';

CREATE TABLE IF NOT EXISTS public.a2a_inbound_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  local_did text NOT NULL,
  peer_did text NOT NULL,
  message_id text NOT NULL,
  negotiation_id uuid NOT NULL REFERENCES public.agent_booking_negotiations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (peer_did, message_id)
);

CREATE INDEX IF NOT EXISTS a2a_inbound_user_idx
  ON public.a2a_inbound_requests (user_id, created_at DESC);

ALTER TABLE public.a2a_inbound_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY a2a_inbound_requests_own ON public.a2a_inbound_requests
  FOR SELECT USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.a2a_outbound_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  negotiation_id uuid REFERENCES public.agent_booking_negotiations(id) ON DELETE CASCADE,
  pair_id uuid NOT NULL REFERENCES public.claw_agent_pairs(id) ON DELETE CASCADE,
  local_did text NOT NULL,
  peer_did text NOT NULL,
  endpoint text NOT NULL,
  remote_task_id text NOT NULL,
  remote_context_id text,
  status text NOT NULL DEFAULT 'working'
    CHECK (status IN ('submitted', 'working', 'input-required', 'completed', 'failed', 'canceled', 'dead_letter')),
  attempts integer NOT NULL DEFAULT 0,
  next_poll_at timestamptz NOT NULL DEFAULT now(),
  last_polled_at timestamptz,
  last_error text,
  response jsonb,
  email_fallback_sent boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '72 hours'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pair_id, remote_task_id)
);

CREATE INDEX IF NOT EXISTS a2a_outbound_due_idx
  ON public.a2a_outbound_tasks (status, next_poll_at)
  WHERE status IN ('submitted', 'working', 'input-required');

ALTER TABLE public.a2a_outbound_tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY a2a_outbound_tasks_own ON public.a2a_outbound_tasks
  FOR SELECT USING (auth.uid() = user_id);

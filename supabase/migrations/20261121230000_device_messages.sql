-- Messages between the owner's own machines (DEV-027..030,
-- docs/spec/device-agents.md). The companion or an agent on one verified
-- machine sends a message to another; the target machine's companion collects
-- it and an agent there answers. Only server routes touch this table, and every
-- query filters by user_id.
--
-- Additive and idempotent. Rollback:
--   DROP TABLE IF EXISTS public.device_messages;

CREATE TABLE IF NOT EXISTS public.device_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  to_device_id uuid NOT NULL REFERENCES public.agent_devices(id) ON DELETE CASCADE,
  from_device_id uuid REFERENCES public.agent_devices(id) ON DELETE SET NULL,
  from_label text CHECK (from_label IS NULL OR char_length(from_label) <= 64),
  message_id uuid NOT NULL,
  thread_id uuid NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
  runtime text CHECK (runtime IS NULL OR runtime IN ('claude-code', 'codex')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'delivered', 'answered', 'failed', 'expired')),
  reply text CHECK (reply IS NULL OR char_length(reply) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  delivered_at timestamptz,
  answered_at timestamptz
);

-- A retried message never arrives twice (DEV-028).
CREATE UNIQUE INDEX IF NOT EXISTS device_messages_target_message_idx
  ON public.device_messages (to_device_id, message_id);
CREATE INDEX IF NOT EXISTS device_messages_queue_idx
  ON public.device_messages (to_device_id, created_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS device_messages_owner_recent_idx
  ON public.device_messages (user_id, created_at DESC);

ALTER TABLE public.device_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.device_messages FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.device_messages TO service_role;

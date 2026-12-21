CREATE TABLE IF NOT EXISTS public.assistant_clarification_contracts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL DEFAULT 'legacy',
  contract_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'resolved', 'expired', 'canceled', 'failed')),
  prompt TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  resolution JSONB NULL,
  source TEXT NOT NULL DEFAULT 'assistant.schedule',
  expires_at TIMESTAMPTZ NULL,
  resolved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_assistant_clarification_contracts_user_session_status
  ON public.assistant_clarification_contracts (user_id, session_id, status, created_at DESC);

ALTER TABLE public.assistant_clarification_contracts ENABLE ROW LEVEL SECURITY;

CREATE POLICY assistant_clarification_contracts_own
  ON public.assistant_clarification_contracts
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

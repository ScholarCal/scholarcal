/*
  Mathematical contract spec hardening for automations + agent messages:
  - run/step TTL windows
  - step DAG dependencies
  - step idempotency keys
  - explicit pre/post predicates and write-sets
  - agent message provenance/risk metadata
*/

ALTER TABLE IF EXISTS public.automation_runs
  ADD COLUMN IF NOT EXISTS risk_policy TEXT NOT NULL DEFAULT 'static'
    CHECK (risk_policy IN ('static', 'risk_based')),
  ADD COLUMN IF NOT EXISTS contract_ttl_seconds INTEGER NOT NULL DEFAULT 3600
    CHECK (contract_ttl_seconds BETWEEN 30 AND 86400),
  ADD COLUMN IF NOT EXISTS contract_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS contract_meta JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE IF EXISTS public.automation_run_steps
  ADD COLUMN IF NOT EXISTS requires_confirmation BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS depends_on_step_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS preconditions JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS postconditions JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS write_set TEXT[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS step_idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS step_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS contract_meta JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_automation_run_steps_waiting_confirmation
  ON public.automation_run_steps (run_id, status, step_order)
  WHERE status = 'awaiting_confirmation';

CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_run_steps_user_idempotency
  ON public.automation_run_steps (user_id, step_idempotency_key)
  WHERE step_idempotency_key IS NOT NULL;

ALTER TABLE IF EXISTS public.agent_messages
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS trust_level TEXT NOT NULL DEFAULT 'confirm'
    CHECK (trust_level IN ('auto', 'confirm', 'deny', 'irreversible')),
  ADD COLUMN IF NOT EXISTS risk_policy TEXT NOT NULL DEFAULT 'static'
    CHECK (risk_policy IN ('static', 'risk_based')),
  ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_messages_target_idempotency
  ON public.agent_messages (to_agent_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

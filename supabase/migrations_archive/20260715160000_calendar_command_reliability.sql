-- Canonical event command receipts and per-calendar provider replicas.
-- Additive by design: existing user_events/external_events/event_links remain
-- available while writers migrate to the command service.

ALTER TABLE public.user_events
  ADD COLUMN IF NOT EXISTS all_day boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS availability_verification text NOT NULL DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS last_command_id text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_events'::regclass
      AND conname = 'user_events_availability_verification_check'
  ) THEN
    ALTER TABLE public.user_events
      ADD CONSTRAINT user_events_availability_verification_check
      CHECK (availability_verification IN ('not_required', 'verified', 'overridden', 'failed'));
  END IF;
END $$;

ALTER TABLE public.external_calendars
  ADD COLUMN IF NOT EXISTS is_write_default boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS use_for_availability boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.event_commands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_event_id uuid REFERENCES public.user_events(id) ON DELETE SET NULL,
  idempotency_key text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('create', 'update', 'cancel')),
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'committed', 'partially_synced', 'failed')),
  expected_version integer,
  receipt jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.event_replicas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_event_id uuid NOT NULL REFERENCES public.user_events(id) ON DELETE CASCADE,
  external_calendar_row_id uuid NOT NULL REFERENCES public.external_calendars(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google', 'microsoft')),
  external_calendar_id text NOT NULL,
  external_event_id text,
  provider_link text,
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'synced', 'pending_retry', 'failed', 'deleting', 'deleted')),
  event_version integer NOT NULL DEFAULT 1,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_error text,
  last_attempt_at timestamptz,
  synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_event_id, external_calendar_row_id)
);

CREATE TABLE IF NOT EXISTS public.event_provider_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_event_id uuid NOT NULL REFERENCES public.user_events(id) ON DELETE CASCADE,
  event_replica_id uuid REFERENCES public.event_replicas(id) ON DELETE CASCADE,
  external_calendar_row_id uuid NOT NULL REFERENCES public.external_calendars(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google', 'microsoft')),
  operation text NOT NULL CHECK (operation IN ('create', 'update', 'cancel')),
  idempotency_key text NOT NULL,
  event_version integer NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'succeeded', 'retry', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS event_commands_user_created_idx
  ON public.event_commands (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS user_events_user_last_command_uidx
  ON public.user_events (user_id, last_command_id)
  WHERE last_command_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS event_replicas_event_idx
  ON public.event_replicas (user_event_id, state);
CREATE INDEX IF NOT EXISTS event_provider_operations_due_idx
  ON public.event_provider_operations (status, next_attempt_at)
  WHERE status IN ('pending', 'retry');

ALTER TABLE public.event_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_replicas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_provider_operations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_commands_owner ON public.event_commands;
CREATE POLICY event_commands_owner ON public.event_commands
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS event_replicas_owner ON public.event_replicas;
CREATE POLICY event_replicas_owner ON public.event_replicas
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS event_provider_operations_owner ON public.event_provider_operations;
CREATE POLICY event_provider_operations_owner ON public.event_provider_operations
  FOR SELECT USING (auth.uid() = user_id);

-- Authenticated writes are intentionally limited to the owning user. Background
-- retries use the service role, which bypasses RLS.
DROP POLICY IF EXISTS event_commands_owner_insert ON public.event_commands;
CREATE POLICY event_commands_owner_insert ON public.event_commands
  FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS event_commands_owner_update ON public.event_commands;
CREATE POLICY event_commands_owner_update ON public.event_commands
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS event_replicas_owner_insert ON public.event_replicas;
CREATE POLICY event_replicas_owner_insert ON public.event_replicas
  FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS event_replicas_owner_update ON public.event_replicas;
CREATE POLICY event_replicas_owner_update ON public.event_replicas
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS event_provider_operations_owner_insert ON public.event_provider_operations;
CREATE POLICY event_provider_operations_owner_insert ON public.event_provider_operations
  FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS event_provider_operations_owner_update ON public.event_provider_operations;
CREATE POLICY event_provider_operations_owner_update ON public.event_provider_operations
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Claim a user command before the canonical write. The unique key plus row
-- lock makes HTTP retries idempotent; failed or abandoned claims can be
-- reclaimed without allowing two live writers through at once.
CREATE OR REPLACE FUNCTION public.claim_event_command(
  p_idempotency_key text,
  p_operation text,
  p_expected_version integer DEFAULT NULL
)
RETURNS TABLE (
  claimed boolean,
  command_id uuid,
  command_status text,
  user_event_id uuid,
  receipt jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_command public.event_commands%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF p_operation NOT IN ('create', 'update', 'cancel') THEN
    RAISE EXCEPTION 'INVALID_EVENT_OPERATION' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.event_commands (
    user_id, idempotency_key, operation, status, expected_version
  ) VALUES (
    v_user_id, p_idempotency_key, p_operation, 'processing', p_expected_version
  )
  ON CONFLICT (user_id, idempotency_key) DO NOTHING
  RETURNING * INTO v_command;

  IF FOUND THEN
    RETURN QUERY SELECT true, v_command.id, v_command.status,
      v_command.user_event_id, v_command.receipt;
    RETURN;
  END IF;

  SELECT * INTO v_command
  FROM public.event_commands
  WHERE user_id = v_user_id AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF v_command.operation <> p_operation THEN
    RAISE EXCEPTION 'IDEMPOTENCY_KEY_OPERATION_MISMATCH' USING ERRCODE = '22023';
  END IF;

  IF v_command.status = 'failed'
     OR (v_command.status = 'processing' AND v_command.updated_at < now() - interval '5 minutes') THEN
    UPDATE public.event_commands
       SET status = 'processing', error = NULL, expected_version = p_expected_version,
           updated_at = now()
     WHERE id = v_command.id
     RETURNING * INTO v_command;
    RETURN QUERY SELECT true, v_command.id, v_command.status,
      v_command.user_event_id, v_command.receipt;
    RETURN;
  END IF;

  RETURN QUERY SELECT false, v_command.id, v_command.status,
    v_command.user_event_id, v_command.receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_event_command(text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_event_command(text, text, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_event_provider_operations(
  p_worker_id text,
  p_limit integer DEFAULT 25,
  p_now timestamptz DEFAULT now(),
  p_lease_seconds integer DEFAULT 120
)
RETURNS SETOF public.event_provider_operations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Recover work whose process died while holding the lease.
  UPDATE public.event_provider_operations
     SET status = 'retry', locked_at = NULL, locked_by = NULL,
         next_attempt_at = p_now, updated_at = p_now,
         last_error = COALESCE(last_error, 'WORKER_LEASE_EXPIRED')
   WHERE status = 'processing'
     AND locked_at < p_now - make_interval(secs => greatest(p_lease_seconds, 30));

  RETURN QUERY
  WITH candidates AS (
    SELECT id
      FROM public.event_provider_operations
     WHERE status IN ('pending', 'retry')
       AND next_attempt_at <= p_now
       AND attempts < 8
     ORDER BY next_attempt_at, created_at
     LIMIT greatest(1, least(p_limit, 100))
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.event_provider_operations operation
       SET status = 'processing', attempts = operation.attempts + 1,
           locked_at = p_now, locked_by = p_worker_id, updated_at = p_now
      FROM candidates
     WHERE operation.id = candidates.id
    RETURNING operation.*
  )
  SELECT * FROM claimed;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_event_provider_operations(text, integer, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_event_provider_operations(text, integer, timestamptz, integer)
  TO service_role;

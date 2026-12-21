-- Reminder/notification reliability foundation.
--
-- This migration deliberately hardens the existing notification_queue so old
-- clients can keep reading notification history while new workers gain atomic
-- claims, bounded retries, stale-event invalidation, and delivery-attempt audit.

CREATE OR REPLACE FUNCTION public.coerce_legacy_reminder_schedule(p_value text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_value jsonb;
BEGIN
  IF p_value IS NULL OR btrim(p_value) = '' OR lower(btrim(p_value)) = 'null' THEN
    RETURN '[]'::jsonb;
  END IF;

  v_value := p_value::jsonb;
  -- Some historical writers double-encoded the JSON array as a JSON string.
  IF jsonb_typeof(v_value) = 'string' THEN
    v_value := (v_value #>> '{}')::jsonb;
  END IF;
  IF jsonb_typeof(v_value) <> 'array' THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN v_value;
EXCEPTION WHEN OTHERS THEN
  RETURN '[]'::jsonb;
END;
$$;

CREATE OR REPLACE FUNCTION public.coerce_legacy_reminded_at(p_value text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_value jsonb;
BEGIN
  IF p_value IS NULL OR btrim(p_value) = '' OR lower(btrim(p_value)) = 'null' THEN
    RETURN '{}'::jsonb;
  END IF;
  v_value := p_value::jsonb;
  IF jsonb_typeof(v_value) = 'string' THEN
    v_value := (v_value #>> '{}')::jsonb;
  END IF;
  IF jsonb_typeof(v_value) <> 'object' THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN v_value;
EXCEPTION WHEN OTHERS THEN
  -- A legacy TIMESTAMPTZ meant only "some reminder fired" and cannot identify
  -- a rule/channel safely, so it is quarantined rather than guessed.
  RETURN '{}'::jsonb;
END;
$$;

CREATE TABLE IF NOT EXISTS public.reminder_migration_diagnostics (
  event_id uuid PRIMARY KEY REFERENCES public.user_events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  raw_reminder_schedule text,
  raw_reminded_at text,
  reason text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.reminder_migration_diagnostics ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reminder_migration_diagnostics FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reminder_migration_diagnostics TO service_role;

INSERT INTO public.reminder_migration_diagnostics (
  event_id, user_id, raw_reminder_schedule, reason
)
SELECT
  id,
  user_id,
  reminder_schedule::text,
  'LEGACY_REMINDER_SCHEDULE_UNPARSEABLE'
FROM public.user_events
WHERE reminder_schedule IS NOT NULL
  AND btrim(reminder_schedule::text) NOT IN ('', '[]', 'null')
  AND public.coerce_legacy_reminder_schedule(reminder_schedule::text) = '[]'::jsonb
ON CONFLICT (event_id) DO NOTHING;

INSERT INTO public.reminder_migration_diagnostics (
  event_id, user_id, raw_reminded_at, reason
)
SELECT
  id,
  user_id,
  reminded_at::text,
  'LEGACY_REMINDED_AT_CANNOT_IDENTIFY_RULE'
FROM public.user_events
WHERE reminded_at IS NOT NULL
  AND btrim(reminded_at::text) NOT IN ('', '{}', 'null')
  AND public.coerce_legacy_reminded_at(reminded_at::text) = '{}'::jsonb
ON CONFLICT (event_id) DO UPDATE SET
  raw_reminded_at = EXCLUDED.raw_reminded_at,
  reason = public.reminder_migration_diagnostics.reason || ';' || EXCLUDED.reason;

ALTER TABLE public.user_events
  ALTER COLUMN reminder_schedule DROP DEFAULT,
  ALTER COLUMN reminded_at DROP DEFAULT;

ALTER TABLE public.user_events
  ALTER COLUMN reminder_schedule TYPE jsonb
    USING public.coerce_legacy_reminder_schedule(reminder_schedule::text),
  ALTER COLUMN reminded_at TYPE jsonb
    USING public.coerce_legacy_reminded_at(reminded_at::text);

UPDATE public.user_events
SET reminder_schedule = '[]'::jsonb
WHERE reminder_schedule IS NULL;

UPDATE public.user_events
SET reminded_at = '{}'::jsonb
WHERE reminded_at IS NULL;

ALTER TABLE public.user_events
  ALTER COLUMN reminder_schedule SET DEFAULT '[]'::jsonb,
  ALTER COLUMN reminder_schedule SET NOT NULL,
  ALTER COLUMN reminded_at SET DEFAULT '{}'::jsonb,
  ALTER COLUMN reminded_at SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_events'::regclass
      AND conname = 'user_events_reminder_schedule_array_check'
  ) THEN
    ALTER TABLE public.user_events
      ADD CONSTRAINT user_events_reminder_schedule_array_check
      CHECK (jsonb_typeof(reminder_schedule) = 'array');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_events'::regclass
      AND conname = 'user_events_reminded_at_object_check'
  ) THEN
    ALTER TABLE public.user_events
      ADD CONSTRAINT user_events_reminded_at_object_check
      CHECK (jsonb_typeof(reminded_at) = 'object');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.event_reminder_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_event_id uuid NOT NULL REFERENCES public.user_events(id) ON DELETE CASCADE,
  event_version integer NOT NULL CHECK (event_version > 0),
  rule_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('relative_offset', 'local_time')),
  offset_minutes integer CHECK (offset_minutes BETWEEN 0 AND 43200),
  local_time time,
  day_relation text CHECK (day_relation IS NULL OR day_relation IN ('event_day', 'day_before')),
  channels text[] NOT NULL,
  timezone text NOT NULL DEFAULT 'UTC',
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_event_id, event_version, rule_key),
  CHECK (channels <@ ARRAY['in_app', 'push', 'email', 'sms']::text[]),
  CHECK (cardinality(channels) > 0),
  CHECK (
    (kind = 'relative_offset' AND offset_minutes IS NOT NULL AND local_time IS NULL)
    OR
    (kind = 'local_time' AND local_time IS NOT NULL AND day_relation IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS event_reminder_rules_event_idx
  ON public.event_reminder_rules (user_event_id, event_version, enabled);

ALTER TABLE public.event_reminder_rules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_reminder_rules_owner_read ON public.event_reminder_rules;
CREATE POLICY event_reminder_rules_owner_read ON public.event_reminder_rules
  FOR SELECT USING (auth.uid() = user_id);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.event_reminder_rules FROM PUBLIC, anon, authenticated;

ALTER TABLE public.notification_queue
  DROP CONSTRAINT IF EXISTS notification_queue_status_check;

ALTER TABLE public.notification_queue
  ADD COLUMN IF NOT EXISTS reminder_rule_id uuid REFERENCES public.event_reminder_rules(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS event_version integer,
  ADD COLUMN IF NOT EXISTS occurrence_key text,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS locked_by text,
  ADD COLUMN IF NOT EXISTS claim_token uuid,
  ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS failure_code text;

UPDATE public.notification_queue
SET next_attempt_at = COALESCE(next_attempt_at, scheduled_for)
WHERE next_attempt_at IS NULL;

UPDATE public.notification_queue
SET attempts = LEAST(GREATEST(attempts, 0), max_attempts)
WHERE attempts < 0 OR attempts > max_attempts;

CREATE OR REPLACE FUNCTION public.try_timestamptz(p_value text)
RETURNS timestamptz
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
BEGIN
  RETURN p_value::timestamptz;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

UPDATE public.notification_queue
SET expires_at = public.try_timestamptz(payload ->> 'start_time')
WHERE expires_at IS NULL
  AND entity_type = 'event'
  AND payload ? 'start_time';

UPDATE public.notification_queue
SET status = CASE
      WHEN attempts >= max_attempts THEN 'dead_letter'
      WHEN expires_at IS NOT NULL AND expires_at <= now() THEN 'expired'
      ELSE 'retry'
    END,
    next_attempt_at = now(),
    failure_code = COALESCE(failure_code, 'LEGACY_DELIVERY_FAILED')
WHERE status = 'failed';

ALTER TABLE public.notification_queue
  ALTER COLUMN next_attempt_at SET DEFAULT now(),
  ALTER COLUMN next_attempt_at SET NOT NULL,
  ADD CONSTRAINT notification_queue_status_check
    CHECK (status IN (
      'pending', 'processing', 'retry', 'sent', 'read', 'failed',
      'canceled', 'dead_letter', 'expired'
    )),
  ADD CONSTRAINT notification_queue_max_attempts_check
    CHECK (max_attempts BETWEEN 1 AND 20),
  ADD CONSTRAINT notification_queue_attempts_check
    CHECK (attempts BETWEEN 0 AND max_attempts);

CREATE INDEX IF NOT EXISTS notification_queue_due_claim_idx
  ON public.notification_queue (next_attempt_at, scheduled_for)
  WHERE status IN ('pending', 'retry');

CREATE INDEX IF NOT EXISTS notification_queue_processing_lease_idx
  ON public.notification_queue (lease_expires_at)
  WHERE status = 'processing';

CREATE INDEX IF NOT EXISTS notification_queue_event_version_idx
  ON public.notification_queue (entity_id, event_version, status)
  WHERE entity_type = 'event';

-- A signed-in user may acknowledge an in-app delivery, but may not forge job
-- claims/outcomes or rewrite reminder content through the broad legacy policy.
DROP POLICY IF EXISTS "users_update_own_in_app_notification_queue" ON public.notification_queue;
CREATE POLICY "users_mark_own_in_app_notification_read"
  ON public.notification_queue
  FOR UPDATE
  USING (auth.uid() = user_id AND channel = 'in_app')
  WITH CHECK (auth.uid() = user_id AND channel = 'in_app' AND status = 'read');
REVOKE UPDATE ON public.notification_queue FROM authenticated;
GRANT UPDATE (status) ON public.notification_queue TO authenticated;

CREATE TABLE IF NOT EXISTS public.notification_delivery_attempts (
  id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  queue_id uuid NOT NULL REFERENCES public.notification_queue(id) ON DELETE CASCADE,
  attempt_number integer NOT NULL,
  channel text NOT NULL,
  worker_id text NOT NULL,
  claim_token uuid NOT NULL,
  provider text,
  provider_message_id text,
  correlation_id text,
  started_at timestamptz NOT NULL,
  completed_at timestamptz,
  outcome text NOT NULL CHECK (outcome IN (
    'started', 'delivered', 'retry_scheduled', 'dead_letter',
    'expired', 'deferred', 'abandoned', 'cancelled'
  )),
  retryable boolean,
  error_code text,
  error_message text,
  UNIQUE (queue_id, attempt_number)
);

CREATE INDEX IF NOT EXISTS notification_delivery_attempts_queue_idx
  ON public.notification_delivery_attempts (queue_id, started_at DESC);

ALTER TABLE public.notification_delivery_attempts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notification_delivery_attempts_owner_read ON public.notification_delivery_attempts;
CREATE POLICY notification_delivery_attempts_owner_read ON public.notification_delivery_attempts
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.notification_queue q
      WHERE q.id = notification_delivery_attempts.queue_id
        AND q.user_id = auth.uid()
    )
  );
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.notification_delivery_attempts FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.notification_scheduler_heartbeats (
  scheduler_id text PRIMARY KEY,
  last_started_at timestamptz,
  last_completed_at timestamptz,
  last_status text NOT NULL DEFAULT 'unknown'
    CHECK (last_status IN ('unknown', 'running', 'healthy', 'failed')),
  last_error text,
  last_metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.notification_scheduler_heartbeats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_scheduler_heartbeats FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_scheduler_heartbeats TO service_role;

CREATE OR REPLACE FUNCTION public.sync_event_notification_jobs(
  p_user_id uuid,
  p_event_id uuid,
  p_event_version integer,
  p_rules jsonb,
  p_jobs jsonb,
  p_now timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event_version integer;
  v_cancelled integer := 0;
  v_planned integer := 0;
  v_expected integer := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
    AND auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Cannot plan reminders for another user' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(COALESCE(p_rules, '[]'::jsonb)) <> 'array'
    OR jsonb_typeof(COALESCE(p_jobs, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Reminder rules and jobs must be JSON arrays' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(COALESCE(p_rules, '[]'::jsonb)) > 100
    OR jsonb_array_length(COALESCE(p_jobs, '[]'::jsonb)) > 500 THEN
    RAISE EXCEPTION 'Reminder plan exceeds bounded size' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('event-reminders:' || p_event_id::text, 0));
  SELECT version INTO v_event_version
  FROM public.user_events
  WHERE id = p_event_id AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_event_version < 1 OR p_event_version <> v_event_version THEN
    RAISE EXCEPTION 'Reminder event version is stale' USING ERRCODE = '40001';
  END IF;

  UPDATE public.event_reminder_rules r
  SET enabled = false, updated_at = p_now
  WHERE r.user_id = p_user_id
    AND r.user_event_id = p_event_id
    AND r.enabled
    AND (
      r.event_version <> p_event_version
      OR NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(COALESCE(p_rules, '[]'::jsonb)) item
        WHERE item ->> 'rule_key' = r.rule_key
      )
    );

  INSERT INTO public.event_reminder_rules (
    user_id, user_event_id, event_version, rule_key, kind,
    offset_minutes, local_time, day_relation, channels, timezone, enabled, updated_at
  )
  SELECT
    p_user_id,
    p_event_id,
    p_event_version,
    rule.rule_key,
    rule.kind,
    rule.offset_minutes,
    CASE WHEN rule.local_time IS NULL THEN NULL ELSE rule.local_time::time END,
    rule.day_relation,
    ARRAY(SELECT jsonb_array_elements_text(COALESCE(rule.channels, '[]'::jsonb))),
    COALESCE(NULLIF(rule.timezone, ''), 'UTC'),
    true,
    p_now
  FROM jsonb_to_recordset(COALESCE(p_rules, '[]'::jsonb)) AS rule(
    rule_key text,
    kind text,
    offset_minutes integer,
    local_time text,
    day_relation text,
    channels jsonb,
    timezone text
  )
  ON CONFLICT (user_event_id, event_version, rule_key) DO UPDATE SET
    kind = EXCLUDED.kind,
    offset_minutes = EXCLUDED.offset_minutes,
    local_time = EXCLUDED.local_time,
    day_relation = EXCLUDED.day_relation,
    channels = EXCLUDED.channels,
    timezone = EXCLUDED.timezone,
    enabled = true,
    updated_at = p_now;

  UPDATE public.notification_queue q
  SET status = 'canceled',
      failure_code = 'NOTIFICATION_JOB_OBSOLETE',
      last_error = 'Reminder was superseded by a newer event plan',
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE q.user_id = p_user_id
    AND q.entity_type = 'event'
    AND q.entity_id = p_event_id
    AND q.status IN ('pending', 'processing', 'retry', 'failed')
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(COALESCE(p_jobs, '[]'::jsonb)) item
      WHERE item ->> 'idempotency_key' = q.idempotency_key
    );
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;

  v_expected := jsonb_array_length(COALESCE(p_jobs, '[]'::jsonb));

  INSERT INTO public.notification_queue (
    user_id, entity_type, entity_id, channel, title, body, payload,
    scheduled_for, status, attempts, idempotency_key, reminder_rule_id,
    event_version, occurrence_key, next_attempt_at, expires_at, max_attempts,
    last_error, failure_code, sent_at, locked_at, locked_by, claim_token,
    lease_expires_at
  )
  SELECT
    p_user_id,
    'event',
    p_event_id,
    job.channel,
    job.title,
    job.body,
    COALESCE(job.payload, '{}'::jsonb),
    job.scheduled_for,
    'pending',
    0,
    job.idempotency_key,
    rule.id,
    p_event_version,
    job.occurrence_key,
    job.scheduled_for,
    job.expires_at,
    5,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL
  FROM jsonb_to_recordset(COALESCE(p_jobs, '[]'::jsonb)) AS job(
    rule_key text,
    channel text,
    title text,
    body text,
    payload jsonb,
    scheduled_for timestamptz,
    expires_at timestamptz,
    occurrence_key text,
    idempotency_key text
  )
  JOIN public.event_reminder_rules rule
    ON rule.user_event_id = p_event_id
   AND rule.event_version = p_event_version
   AND rule.rule_key = job.rule_key
   AND rule.enabled
  WHERE job.channel = ANY(rule.channels)
    AND job.scheduled_for < job.expires_at
    AND char_length(job.idempotency_key) BETWEEN 8 AND 200
  ON CONFLICT (idempotency_key) DO UPDATE SET
    reminder_rule_id = EXCLUDED.reminder_rule_id,
    event_version = EXCLUDED.event_version,
    occurrence_key = EXCLUDED.occurrence_key,
    channel = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.channel ELSE EXCLUDED.channel END,
    title = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.title ELSE EXCLUDED.title END,
    body = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.body ELSE EXCLUDED.body END,
    payload = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.payload ELSE EXCLUDED.payload END,
    scheduled_for = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.scheduled_for ELSE EXCLUDED.scheduled_for END,
    next_attempt_at = CASE WHEN notification_queue.status IN ('sent', 'read', 'processing') THEN notification_queue.next_attempt_at ELSE EXCLUDED.next_attempt_at END,
    expires_at = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.expires_at ELSE EXCLUDED.expires_at END,
    status = CASE WHEN notification_queue.status IN ('sent', 'read', 'processing') THEN notification_queue.status ELSE 'pending' END,
    attempts = CASE WHEN notification_queue.status IN ('sent', 'read', 'processing') THEN notification_queue.attempts ELSE 0 END,
    last_error = CASE WHEN notification_queue.status IN ('sent', 'read', 'processing') THEN notification_queue.last_error ELSE NULL END,
    failure_code = CASE WHEN notification_queue.status IN ('sent', 'read', 'processing') THEN notification_queue.failure_code ELSE NULL END,
    updated_at = p_now
  WHERE notification_queue.user_id = p_user_id
    AND notification_queue.entity_type = 'event'
    AND notification_queue.entity_id = p_event_id;
  GET DIAGNOSTICS v_planned = ROW_COUNT;

  IF v_planned <> v_expected THEN
    RAISE EXCEPTION 'One or more reminder jobs failed validation or collided with another entity'
      USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object('planned', v_planned, 'cancelled', v_cancelled);
END;
$$;

CREATE OR REPLACE FUNCTION public.invalidate_event_notification_jobs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event_id uuid := COALESCE(NEW.id, OLD.id);
  v_user_id uuid := COALESCE(NEW.user_id, OLD.user_id);
  v_reason text;
BEGIN
  IF TG_OP = 'DELETE' OR NEW.status IN ('canceled', 'completed') THEN
    v_reason := 'EVENT_INACTIVE';
  ELSIF NEW.start_time IS DISTINCT FROM OLD.start_time
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.reminder_schedule IS DISTINCT FROM OLD.reminder_schedule THEN
    v_reason := 'NOTIFICATION_JOB_OBSOLETE';
  ELSE
    RETURN NEW;
  END IF;

  UPDATE public.notification_delivery_attempts attempt
  SET completed_at = now(),
      outcome = 'cancelled',
      retryable = false,
      error_code = v_reason,
      error_message = CASE
        WHEN v_reason = 'EVENT_INACTIVE' THEN 'Event was canceled, completed, or deleted'
        ELSE 'Event timing, version, or reminder rules changed'
      END
  FROM public.notification_queue queue
  WHERE queue.id = attempt.queue_id
    AND queue.user_id = v_user_id
    AND queue.entity_type = 'event'
    AND queue.entity_id = v_event_id
    AND queue.status = 'processing'
    AND attempt.claim_token = queue.claim_token
    AND attempt.outcome = 'started';

  UPDATE public.notification_queue
  SET status = 'canceled',
      failure_code = v_reason,
      last_error = CASE
        WHEN v_reason = 'EVENT_INACTIVE' THEN 'Event was canceled, completed, or deleted'
        ELSE 'Event timing, version, or reminder rules changed'
      END,
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE user_id = v_user_id
    AND entity_type = 'event'
    AND entity_id = v_event_id
    AND status IN ('pending', 'processing', 'retry', 'failed');

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_invalidate_event_notification_jobs ON public.user_events;
CREATE TRIGGER trg_invalidate_event_notification_jobs
  AFTER UPDATE OF status, start_time, reminder_schedule, version OR DELETE
  ON public.user_events
  FOR EACH ROW
  EXECUTE FUNCTION public.invalidate_event_notification_jobs();

CREATE OR REPLACE FUNCTION public.claim_notification_jobs(
  p_worker_id text,
  p_limit integer DEFAULT 100,
  p_now timestamptz DEFAULT now(),
  p_lease_seconds integer DEFAULT 120
)
RETURNS SETOF public.notification_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.notification_queue%ROWTYPE;
  v_claimed public.notification_queue%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF char_length(COALESCE(p_worker_id, '')) NOT BETWEEN 1 AND 120
    OR p_limit NOT BETWEEN 1 AND 500
    OR p_lease_seconds NOT BETWEEN 30 AND 900 THEN
    RAISE EXCEPTION 'Invalid claim parameters' USING ERRCODE = '22023';
  END IF;

  UPDATE public.notification_delivery_attempts attempt
  SET completed_at = p_now,
      outcome = 'abandoned',
      retryable = true,
      error_code = 'CLAIM_LEASE_EXPIRED',
      error_message = 'Worker claim lease expired before settlement'
  FROM public.notification_queue q
  WHERE q.id = attempt.queue_id
    AND q.status = 'processing'
    AND q.lease_expires_at <= p_now
    AND attempt.claim_token = q.claim_token
    AND attempt.outcome = 'started';

  UPDATE public.notification_queue
  SET status = CASE WHEN attempts >= max_attempts THEN 'dead_letter' ELSE 'retry' END,
      next_attempt_at = p_now,
      failure_code = 'CLAIM_LEASE_EXPIRED',
      last_error = 'Worker claim lease expired before settlement',
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE status = 'processing'
    AND lease_expires_at <= p_now;

  UPDATE public.notification_queue
  SET status = 'expired',
      failure_code = 'NOTIFICATION_JOB_EXPIRED',
      last_error = 'Notification expired before it could be delivered',
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE status IN ('pending', 'retry')
    AND expires_at IS NOT NULL
    AND expires_at <= p_now;

  UPDATE public.notification_queue q
  SET status = 'canceled',
      failure_code = 'NOTIFICATION_JOB_OBSOLETE',
      last_error = 'Canonical event no longer matches this notification job',
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE q.entity_type = 'event'
    AND q.status IN ('pending', 'retry')
    AND NOT EXISTS (
      SELECT 1
      FROM public.user_events event
      WHERE event.id = q.entity_id
        AND event.user_id = q.user_id
        AND event.status NOT IN ('canceled', 'completed')
        AND (q.event_version IS NULL OR event.version = q.event_version)
        AND (
          NOT (q.payload ? 'start_time')
          OR public.try_timestamptz(q.payload ->> 'start_time') IS NULL
          OR event.start_time = public.try_timestamptz(q.payload ->> 'start_time')
        )
    );

  FOR v_job IN
    SELECT q.*
    FROM public.notification_queue q
    WHERE q.status IN ('pending', 'retry')
      AND q.scheduled_for <= p_now
      AND q.next_attempt_at <= p_now
      AND q.attempts < q.max_attempts
      AND (q.expires_at IS NULL OR q.expires_at > p_now)
    ORDER BY q.scheduled_for, q.id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  LOOP
    UPDATE public.notification_queue
    SET status = 'processing',
        attempts = attempts + 1,
        last_attempt_at = p_now,
        locked_at = p_now,
        locked_by = p_worker_id,
        claim_token = gen_random_uuid(),
        lease_expires_at = p_now + make_interval(secs => p_lease_seconds)
    WHERE id = v_job.id
    RETURNING * INTO v_claimed;

    INSERT INTO public.notification_delivery_attempts (
      queue_id, attempt_number, channel, worker_id, claim_token,
      started_at, outcome, correlation_id
    ) VALUES (
      v_claimed.id,
      v_claimed.attempts,
      v_claimed.channel,
      p_worker_id,
      v_claimed.claim_token,
      p_now,
      'started',
      v_claimed.claim_token::text
    );

    RETURN NEXT v_claimed;
  END LOOP;
  RETURN;
END;
$$;

CREATE OR REPLACE FUNCTION public.notification_claim_is_current(
  p_queue_id uuid,
  p_claim_token uuid,
  p_now timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.notification_queue%ROWTYPE;
  v_current boolean := true;
  v_status text := 'canceled';
  v_code text := 'NOTIFICATION_JOB_OBSOLETE';
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_job
  FROM public.notification_queue
  WHERE id = p_queue_id
  FOR UPDATE;
  IF NOT FOUND OR v_job.status <> 'processing' OR v_job.claim_token IS DISTINCT FROM p_claim_token THEN
    RETURN false;
  END IF;

  IF v_job.expires_at IS NOT NULL AND v_job.expires_at <= p_now THEN
    v_current := false;
    v_status := 'expired';
    v_code := 'NOTIFICATION_JOB_EXPIRED';
  ELSIF v_job.entity_type = 'event' AND NOT EXISTS (
    SELECT 1
    FROM public.user_events event
    WHERE event.id = v_job.entity_id
      AND event.user_id = v_job.user_id
      AND event.status NOT IN ('canceled', 'completed')
      AND (v_job.event_version IS NULL OR event.version = v_job.event_version)
      AND (
        NOT (v_job.payload ? 'start_time')
        OR public.try_timestamptz(v_job.payload ->> 'start_time') IS NULL
        OR event.start_time = public.try_timestamptz(v_job.payload ->> 'start_time')
      )
  ) THEN
    v_current := false;
  END IF;

  IF v_current THEN RETURN true; END IF;

  UPDATE public.notification_queue
  SET status = v_status,
      failure_code = v_code,
      last_error = 'Canonical entity changed before delivery',
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE id = p_queue_id;

  UPDATE public.notification_delivery_attempts
  SET completed_at = p_now,
      outcome = CASE WHEN v_status = 'expired' THEN 'expired' ELSE 'cancelled' END,
      retryable = false,
      error_code = v_code,
      error_message = 'Canonical entity changed before delivery'
  WHERE queue_id = p_queue_id
    AND claim_token = p_claim_token
    AND outcome = 'started';
  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_notification_job(
  p_queue_id uuid,
  p_claim_token uuid,
  p_success boolean,
  p_retryable boolean DEFAULT true,
  p_provider text DEFAULT NULL,
  p_provider_message_id text DEFAULT NULL,
  p_error_code text DEFAULT NULL,
  p_error_message text DEFAULT NULL,
  p_now timestamptz DEFAULT now()
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.notification_queue%ROWTYPE;
  v_status text;
  v_next_attempt timestamptz;
  v_delay_seconds integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_job
  FROM public.notification_queue
  WHERE id = p_queue_id
  FOR UPDATE;

  IF NOT FOUND OR v_job.status <> 'processing' OR v_job.claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'Notification claim is stale' USING ERRCODE = '40001';
  END IF;

  IF p_success THEN
    v_status := 'sent';
  ELSE
    v_delay_seconds := LEAST(3600, (30 * power(2, GREATEST(0, v_job.attempts - 1)))::integer)
      + mod(abs(hashtext(v_job.id::text || ':' || v_job.attempts::text)), 30);
    v_next_attempt := p_now + make_interval(secs => v_delay_seconds);
    IF v_job.expires_at IS NOT NULL AND (
      v_job.expires_at <= p_now OR v_next_attempt >= v_job.expires_at
    ) THEN
      v_status := 'expired';
    ELSIF NOT p_retryable OR v_job.attempts >= v_job.max_attempts THEN
      v_status := 'dead_letter';
    ELSE
      v_status := 'retry';
    END IF;
  END IF;

  UPDATE public.notification_queue
  SET status = v_status,
      sent_at = CASE WHEN v_status = 'sent' THEN p_now ELSE sent_at END,
      next_attempt_at = CASE WHEN v_status = 'retry' THEN v_next_attempt ELSE next_attempt_at END,
      failure_code = CASE WHEN v_status = 'sent' THEN NULL ELSE COALESCE(p_error_code, upper(v_status)) END,
      last_error = CASE WHEN v_status = 'sent' THEN NULL ELSE left(COALESCE(p_error_message, 'Notification delivery failed'), 2000) END,
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE id = p_queue_id;

  UPDATE public.notification_delivery_attempts
  SET completed_at = p_now,
      outcome = CASE v_status
        WHEN 'sent' THEN 'delivered'
        WHEN 'retry' THEN 'retry_scheduled'
        WHEN 'expired' THEN 'expired'
        ELSE 'dead_letter'
      END,
      retryable = CASE WHEN p_success THEN NULL ELSE p_retryable END,
      provider = p_provider,
      provider_message_id = p_provider_message_id,
      error_code = CASE WHEN p_success THEN NULL ELSE p_error_code END,
      error_message = CASE WHEN p_success THEN NULL ELSE left(p_error_message, 2000) END
  WHERE queue_id = p_queue_id
    AND claim_token = p_claim_token
    AND outcome = 'started';

  INSERT INTO public.notification_delivery_logs (queue_id, provider_message_id, status, error)
  VALUES (
    p_queue_id,
    p_provider_message_id,
    CASE WHEN p_success THEN 'sent' ELSE v_status END,
    CASE WHEN p_success THEN NULL ELSE p_error_message END
  );

  RETURN v_status;
END;
$$;

CREATE OR REPLACE FUNCTION public.defer_notification_job(
  p_queue_id uuid,
  p_claim_token uuid,
  p_available_at timestamptz,
  p_reason text,
  p_now timestamptz DEFAULT now()
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.notification_queue%ROWTYPE;
  v_status text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_job
  FROM public.notification_queue
  WHERE id = p_queue_id
  FOR UPDATE;
  IF NOT FOUND OR v_job.status <> 'processing' OR v_job.claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'Notification claim is stale' USING ERRCODE = '40001';
  END IF;

  v_status := CASE
    WHEN v_job.expires_at IS NOT NULL AND p_available_at >= v_job.expires_at THEN 'expired'
    ELSE 'retry'
  END;

  UPDATE public.notification_queue
  SET status = v_status,
      next_attempt_at = CASE WHEN v_status = 'retry' THEN GREATEST(p_available_at, p_now + interval '1 second') ELSE next_attempt_at END,
      failure_code = CASE WHEN v_status = 'expired' THEN 'MISSED_DUE_TO_QUIET_HOURS' ELSE 'DEFERRED_DUE_TO_QUIET_HOURS' END,
      last_error = left(COALESCE(p_reason, 'Deferred by delivery policy'), 2000),
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE id = p_queue_id;

  UPDATE public.notification_delivery_attempts
  SET completed_at = p_now,
      outcome = CASE WHEN v_status = 'expired' THEN 'expired' ELSE 'deferred' END,
      retryable = v_status = 'retry',
      error_code = CASE WHEN v_status = 'expired' THEN 'MISSED_DUE_TO_QUIET_HOURS' ELSE 'DEFERRED_DUE_TO_QUIET_HOURS' END,
      error_message = left(p_reason, 2000)
  WHERE queue_id = p_queue_id
    AND claim_token = p_claim_token
    AND outcome = 'started';

  RETURN v_status;
END;
$$;

CREATE OR REPLACE FUNCTION public.heartbeat_notification_scheduler(
  p_scheduler_id text,
  p_phase text,
  p_metrics jsonb DEFAULT '{}'::jsonb,
  p_error text DEFAULT NULL,
  p_now timestamptz DEFAULT now()
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF char_length(COALESCE(p_scheduler_id, '')) NOT BETWEEN 1 AND 120
    OR p_phase NOT IN ('started', 'completed', 'failed') THEN
    RAISE EXCEPTION 'Invalid heartbeat parameters' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.notification_scheduler_heartbeats (
    scheduler_id, last_started_at, last_completed_at, last_status,
    last_error, last_metrics, updated_at
  ) VALUES (
    p_scheduler_id,
    CASE WHEN p_phase = 'started' THEN p_now ELSE NULL END,
    CASE WHEN p_phase IN ('completed', 'failed') THEN p_now ELSE NULL END,
    CASE p_phase WHEN 'started' THEN 'running' WHEN 'completed' THEN 'healthy' ELSE 'failed' END,
    p_error,
    COALESCE(p_metrics, '{}'::jsonb),
    p_now
  )
  ON CONFLICT (scheduler_id) DO UPDATE SET
    last_started_at = CASE WHEN p_phase = 'started' THEN p_now ELSE notification_scheduler_heartbeats.last_started_at END,
    last_completed_at = CASE WHEN p_phase IN ('completed', 'failed') THEN p_now ELSE notification_scheduler_heartbeats.last_completed_at END,
    last_status = CASE p_phase WHEN 'started' THEN 'running' WHEN 'completed' THEN 'healthy' ELSE 'failed' END,
    last_error = p_error,
    last_metrics = COALESCE(p_metrics, '{}'::jsonb),
    updated_at = p_now;
END;
$$;

CREATE OR REPLACE FUNCTION public.notification_scheduler_health(p_now timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cron_configured boolean := false;
  v_function_url_configured boolean := false;
  v_service_key_configured boolean := false;
  v_vault_function_url_configured boolean := false;
  v_vault_service_key_configured boolean := false;
  v_last_heartbeat timestamptz;
  v_last_status text;
  v_pending bigint;
  v_retry bigint;
  v_dead_letter bigint;
  v_oldest_due timestamptz;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname = $1)'
      INTO v_cron_configured
      USING 'reminders-dispatch';
  END IF;
  v_function_url_configured := NULLIF(current_setting('app.supabase_functions_url', true), '') IS NOT NULL;
  v_service_key_configured := NULLIF(current_setting('app.service_role_key', true), '') IS NOT NULL;
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE $health$
      SELECT
        EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'supabase_functions_url' AND decrypted_secret <> ''),
        EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'service_role_key' AND decrypted_secret <> '')
    $health$
    INTO v_vault_function_url_configured, v_vault_service_key_configured;
    v_function_url_configured := v_function_url_configured OR v_vault_function_url_configured;
    v_service_key_configured := v_service_key_configured OR v_vault_service_key_configured;
  END IF;

  SELECT max(last_completed_at),
         (array_agg(last_status ORDER BY updated_at DESC))[1]
  INTO v_last_heartbeat, v_last_status
  FROM public.notification_scheduler_heartbeats
  WHERE scheduler_id = 'edge-reminders-dispatch';

  SELECT
    count(*) FILTER (WHERE status = 'pending'),
    count(*) FILTER (WHERE status = 'retry'),
    count(*) FILTER (WHERE status = 'dead_letter'),
    min(scheduled_for) FILTER (
      WHERE status IN ('pending', 'retry')
        AND scheduled_for <= p_now
        AND next_attempt_at <= p_now
    )
  INTO v_pending, v_retry, v_dead_letter, v_oldest_due
  FROM public.notification_queue;

  RETURN jsonb_build_object(
    'configured', v_cron_configured,
    'function_url_configured', v_function_url_configured,
    'service_key_configured', v_service_key_configured,
    'healthy', v_cron_configured
      AND v_function_url_configured
      AND v_service_key_configured
      AND v_last_heartbeat IS NOT NULL
      AND v_last_heartbeat >= p_now - interval '3 minutes'
      AND COALESCE(v_last_status, '') IN ('healthy', 'running'),
    'last_heartbeat_at', v_last_heartbeat,
    'last_status', v_last_status,
    'pending', COALESCE(v_pending, 0),
    'retry', COALESCE(v_retry, 0),
    'dead_letter', COALESCE(v_dead_letter, 0),
    'oldest_due_at', v_oldest_due
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.configure_notification_scheduler()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_function_url_configured boolean := false;
  v_service_key_configured boolean := false;
  v_vault_function_url_configured boolean := false;
  v_vault_service_key_configured boolean := false;
  v_use_vault boolean := false;
  v_command text;
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF to_regclass('cron.job') IS NULL OR to_regnamespace('net') IS NULL THEN
    RETURN false;
  END IF;

  v_function_url_configured := NULLIF(current_setting('app.supabase_functions_url', true), '') IS NOT NULL;
  v_service_key_configured := NULLIF(current_setting('app.service_role_key', true), '') IS NOT NULL;
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE $configured$
      SELECT
        EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'supabase_functions_url' AND decrypted_secret <> ''),
        EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'service_role_key' AND decrypted_secret <> '')
    $configured$
    INTO v_vault_function_url_configured, v_vault_service_key_configured;
    v_use_vault := v_vault_function_url_configured AND v_vault_service_key_configured;
    v_function_url_configured := v_function_url_configured OR v_vault_function_url_configured;
    v_service_key_configured := v_service_key_configured OR v_vault_service_key_configured;
  END IF;
  IF NOT v_function_url_configured OR NOT v_service_key_configured THEN
    RETURN false;
  END IF;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'reminders-dispatch') THEN
    PERFORM cron.unschedule('reminders-dispatch');
  END IF;

  IF v_use_vault THEN
    v_command := $command$
      SELECT net.http_post(
        url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'supabase_functions_url') || '/reminders-dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'service_role_key')
        ),
        body := '{}'::jsonb
      );
    $command$;
  ELSE
    v_command := $command$
      SELECT net.http_post(
        url := current_setting('app.supabase_functions_url') || '/reminders-dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || current_setting('app.service_role_key')
        ),
        body := '{}'::jsonb
      );
    $command$;
  END IF;

  PERFORM cron.schedule('reminders-dispatch', '*/1 * * * *', v_command);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_event_notification_jobs(uuid, uuid, integer, jsonb, jsonb, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_event_notification_jobs(uuid, uuid, integer, jsonb, jsonb, timestamptz) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.claim_notification_jobs(text, integer, timestamptz, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notification_claim_is_current(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_notification_job(uuid, uuid, boolean, boolean, text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.defer_notification_job(uuid, uuid, timestamptz, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.heartbeat_notification_scheduler(text, text, jsonb, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notification_scheduler_health(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.configure_notification_scheduler() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_notification_jobs(text, integer, timestamptz, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.notification_claim_is_current(uuid, uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_notification_job(uuid, uuid, boolean, boolean, text, text, text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.defer_notification_job(uuid, uuid, timestamptz, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.heartbeat_notification_scheduler(text, text, jsonb, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.notification_scheduler_health(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.configure_notification_scheduler() TO service_role;

-- Configure immediately when Vault/GUC secrets are already present. Otherwise
-- the health endpoint remains 503 until operations stores them and invokes the
-- same service-role-only function.
SELECT public.configure_notification_scheduler();

-- Retire the pre-queue SMS scanner so one durable dispatcher owns all channels.
DO $$
DECLARE
  v_legacy_job_exists boolean := false;
BEGIN
  -- Keep every cron reference dynamic so local/test Postgres instances without
  -- pg_cron can apply the schema and report an unhealthy scheduler cleanly.
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname = $1)'
      INTO v_legacy_job_exists
      USING 'send-sms-reminders';

    IF v_legacy_job_exists THEN
      EXECUTE 'SELECT cron.unschedule($1)' USING 'send-sms-reminders';
    END IF;
  END IF;
END $$;

-- Logged-out calendar invitation responses.
--
-- The response token is a bearer credential. It is deliberately readable only
-- by service_role; authenticated participants continue to receive every
-- non-secret invitation column through the existing RLS policy.

ALTER TABLE public.calendar_event_invitations
  ADD COLUMN IF NOT EXISTS response_token text,
  ADD COLUMN IF NOT EXISTS response_token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS responded_at timestamptz,
  ADD COLUMN IF NOT EXISTS responded_via text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.calendar_event_invitations'::regclass
       AND conname = 'calendar_event_invitations_responded_via_check'
  ) THEN
    ALTER TABLE public.calendar_event_invitations
      ADD CONSTRAINT calendar_event_invitations_responded_via_check
      CHECK (responded_via IS NULL OR responded_via IN ('app', 'link', 'sms'));
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS calendar_event_invitations_response_token_idx
  ON public.calendar_event_invitations(response_token)
  WHERE response_token IS NOT NULL;

CREATE OR REPLACE FUNCTION public.ensure_calendar_invitation_response_token()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.response_token IS NULL THEN
    LOOP
      -- 24 random bytes = 192 bits. translate/rtrim produces base64url with no
      -- padding, so the value is safe as one path segment.
      NEW.response_token := translate(
        rtrim(encode(extensions.gen_random_bytes(24), 'base64'), '='),
        '+/',
        '-_'
      );
      EXIT WHEN NOT EXISTS (
        SELECT 1
          FROM public.calendar_event_invitations AS invitation
         WHERE invitation.response_token = NEW.response_token
      );
    END LOOP;
  END IF;
  NEW.response_token_expires_at := COALESCE(
    NEW.response_token_expires_at,
    NEW.proposed_start_time
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS calendar_event_invitations_ensure_response_token
  ON public.calendar_event_invitations;
CREATE TRIGGER calendar_event_invitations_ensure_response_token
  BEFORE INSERT ON public.calendar_event_invitations
  FOR EACH ROW EXECUTE FUNCTION public.ensure_calendar_invitation_response_token();

UPDATE public.calendar_event_invitations
   SET response_token = translate(
         rtrim(encode(extensions.gen_random_bytes(24), 'base64'), '='),
         '+/',
         '-_'
       ),
       response_token_expires_at = COALESCE(
         response_token_expires_at,
         proposed_start_time
       )
 WHERE response_token IS NULL;

UPDATE public.calendar_event_invitations
   SET response_token_expires_at = proposed_start_time
 WHERE response_token_expires_at IS NULL;

ALTER TABLE public.calendar_event_invitations
  ALTER COLUMN response_token SET NOT NULL,
  ALTER COLUMN response_token_expires_at SET NOT NULL;

-- A direct request to reschedule is distinct from a flexible invitation or an
-- automatically detected fixed conflict, but it uses the existing job table.
ALTER TABLE public.calendar_invitation_negotiation_jobs
  DROP CONSTRAINT IF EXISTS calendar_invitation_negotiation_jobs_reason_check;
ALTER TABLE public.calendar_invitation_negotiation_jobs
  ADD CONSTRAINT calendar_invitation_negotiation_jobs_reason_check
  CHECK (reason IN ('flexible_request', 'fixed_conflict', 'recipient_reschedule'));

-- Internal transition engine. Existing authenticated wrappers use
-- p_allow_revision=false, preserving their current behavior. The token wrapper
-- uses true so a recipient can correct a mis-tap before the event begins.
CREATE OR REPLACE FUNCTION public.calendar_event_invitation_response_transition(
  p_invitation_id uuid,
  p_actor_id uuid,
  p_response text,
  p_via text,
  p_allow_revision boolean DEFAULT false
)
RETURNS TABLE(
  invitation_status text,
  participant_id uuid,
  recipient_event_id uuid,
  negotiation_job_id uuid,
  negotiation_job_status text,
  requires_negotiation boolean,
  transitioned boolean,
  response_recorded_at timestamptz,
  response_recorded_via text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_invitation public.calendar_event_invitations%ROWTYPE;
  v_participant public.calendar_event_participants%ROWTYPE;
  v_recipient_event_id uuid;
  v_job public.calendar_invitation_negotiation_jobs%ROWTYPE;
  v_has_conflict boolean := false;
  v_reason text;
  v_sender_status text;
  v_now timestamptz := now();
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_response NOT IN ('accept', 'decline', 'reschedule') THEN
    RAISE EXCEPTION 'Invalid invitation response' USING ERRCODE = '22023';
  END IF;
  IF p_via NOT IN ('app', 'link', 'sms') THEN
    RAISE EXCEPTION 'Invalid invitation response channel' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_invitation
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.id = p_invitation_id
     AND invitation.recipient_user_id = p_actor_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Incoming invitation not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_participant
    FROM public.calendar_event_participants AS participant
   WHERE participant.invitation_id = v_invitation.id;
  v_recipient_event_id := v_participant.recipient_event_id;

  -- Preserve the authenticated accept RPC's existing retry receipts.
  IF NOT p_allow_revision
     AND p_response = 'accept'
     AND v_invitation.status IN ('accepted', 'negotiation_pending') THEN
    IF v_invitation.status = 'negotiation_pending' THEN
      SELECT * INTO v_job
        FROM public.calendar_invitation_negotiation_jobs AS job
       WHERE job.invitation_id = v_invitation.id;
      RETURN QUERY SELECT
        v_invitation.status,
        v_participant.id,
        v_participant.recipient_event_id,
        v_job.id,
        v_job.status,
        true,
        true,
        v_invitation.responded_at,
        v_invitation.responded_via;
    ELSE
      RETURN QUERY SELECT
        v_invitation.status,
        v_participant.id,
        v_participant.recipient_event_id,
        NULL::uuid,
        NULL::text,
        false,
        true,
        v_invitation.responded_at,
        v_invitation.responded_via;
    END IF;
    RETURN;
  END IF;

  IF NOT p_allow_revision AND v_invitation.status <> 'pending' THEN
    RAISE EXCEPTION 'Invitation is no longer pending' USING ERRCODE = 'P0002';
  END IF;

  IF v_invitation.status = 'cancelled' THEN
    RAISE EXCEPTION 'Invitation is no longer available' USING ERRCODE = 'P0002';
  END IF;

  IF p_response = 'decline' THEN
    UPDATE public.user_events AS event
       SET status = 'canceled',
           version = COALESCE(event.version, 1) + 1,
           updated_at = v_now
     WHERE event.id = v_participant.recipient_event_id
       AND event.user_id = v_invitation.recipient_user_id
       AND event.status <> 'canceled';

    UPDATE public.calendar_event_participants
       SET state = 'cancelled', updated_at = v_now
     WHERE invitation_id = v_invitation.id;

    UPDATE public.calendar_invitation_negotiation_jobs
       SET status = 'cancelled', updated_at = v_now
     WHERE invitation_id = v_invitation.id
       AND status NOT IN ('completed', 'cancelled');

    UPDATE public.calendar_event_invitations
       SET status = 'declined', responded_at = v_now, responded_via = p_via
     WHERE id = v_invitation.id;

    RETURN QUERY SELECT
      'declined'::text,
      v_participant.id,
      v_participant.recipient_event_id,
      NULL::uuid,
      NULL::text,
      false,
      true,
      v_now,
      p_via;
    RETURN;
  END IF;

  -- Accepting or requesting another time still requires the original sender
  -- event and bilateral connection to be live.
  SELECT event.status INTO v_sender_status
    FROM public.user_events AS event
   WHERE event.id = v_invitation.sender_event_id
     AND event.user_id = v_invitation.sender_user_id;
  IF v_sender_status IS NULL OR v_sender_status = 'canceled' THEN
    UPDATE public.calendar_event_invitations
       SET status = 'cancelled', cancelled_at = v_now,
           responded_at = COALESCE(responded_at, v_now)
     WHERE id = v_invitation.id;
    RETURN QUERY SELECT
      'cancelled'::text,
      v_participant.id,
      v_participant.recipient_event_id,
      NULL::uuid,
      NULL::text,
      false,
      true,
      v_invitation.responded_at,
      v_invitation.responded_via;
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.contact_connections AS connection
     WHERE connection.id = v_invitation.contact_connection_id
       AND connection.status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.claw_agent_pairs AS pair
     WHERE pair.contact_connection_id = v_invitation.contact_connection_id
       AND pair.user_id = v_invitation.recipient_user_id
       AND pair.local_did = v_invitation.recipient_agent_did
       AND pair.peer_did = v_invitation.sender_agent_did
       AND pair.status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.claw_agent_pairs AS pair
     WHERE pair.contact_connection_id = v_invitation.contact_connection_id
       AND pair.user_id = v_invitation.sender_user_id
       AND pair.local_did = v_invitation.sender_agent_did
       AND pair.peer_did = v_invitation.recipient_agent_did
       AND pair.status = 'active'
  ) THEN
    RAISE EXCEPTION 'The contact or agent connection is no longer active'
      USING ERRCODE = '42501';
  END IF;

  IF p_response = 'reschedule' THEN
    v_reason := 'recipient_reschedule';
    v_has_conflict := true;
  ELSIF v_invitation.invitation_kind = 'fixed' THEN
    SELECT EXISTS (
      SELECT 1
        FROM public.user_events AS event
       WHERE event.user_id = p_actor_id
         AND event.status IN ('proposed', 'tentative', 'confirmed', 'scheduled', 'locked')
         AND event.start_time < v_invitation.proposed_end_time
         AND event.end_time > v_invitation.proposed_start_time
         AND (v_recipient_event_id IS NULL OR event.id <> v_recipient_event_id)
    ) INTO v_has_conflict;
  END IF;

  IF p_response = 'reschedule'
     OR v_invitation.invitation_kind = 'flexible'
     OR v_has_conflict THEN
    v_reason := COALESCE(v_reason, CASE
      WHEN v_invitation.invitation_kind = 'flexible' THEN 'flexible_request'
      ELSE 'fixed_conflict'
    END);

    UPDATE public.user_events AS event
       SET status = 'canceled',
           version = COALESCE(event.version, 1) + 1,
           updated_at = v_now
     WHERE event.id = v_participant.recipient_event_id
       AND event.user_id = v_invitation.recipient_user_id
       AND event.status <> 'canceled';

    INSERT INTO public.calendar_event_participants (
      invitation_id, contact_connection_id, sender_user_id, recipient_user_id,
      sender_event_id, recipient_event_id, state
    ) VALUES (
      v_invitation.id, v_invitation.contact_connection_id,
      v_invitation.sender_user_id, v_invitation.recipient_user_id,
      v_invitation.sender_event_id, v_recipient_event_id,
      'negotiation_pending'
    )
    ON CONFLICT (invitation_id) DO UPDATE SET
      state = 'negotiation_pending',
      updated_at = v_now
    RETURNING * INTO v_participant;

    INSERT INTO public.calendar_invitation_negotiation_jobs (
      invitation_id, participant_id, contact_connection_id, sender_user_id,
      recipient_user_id, reason, status, attempts, available_at, payload
    ) VALUES (
      v_invitation.id, v_participant.id, v_invitation.contact_connection_id,
      v_invitation.sender_user_id, v_invitation.recipient_user_id,
      v_reason, 'pending', 0, v_now,
      jsonb_build_object(
        'invitation_id', v_invitation.id,
        'kind', v_invitation.invitation_kind,
        'title', v_invitation.event_title,
        'duration_minutes', v_invitation.duration_minutes,
        'timeframe_start', COALESCE(v_invitation.timeframe_start, v_invitation.proposed_start_time),
        'timeframe_end', COALESCE(v_invitation.timeframe_end, v_invitation.proposed_end_time),
        'timezone', v_invitation.timezone,
        'sender_agent_did', v_invitation.sender_agent_did,
        'recipient_agent_did', v_invitation.recipient_agent_did
      )
    )
    ON CONFLICT (invitation_id) DO UPDATE SET
      participant_id = EXCLUDED.participant_id,
      reason = EXCLUDED.reason,
      status = 'pending',
      negotiation_id = NULL,
      attempts = 0,
      available_at = v_now,
      claimed_at = NULL,
      last_error = NULL,
      payload = EXCLUDED.payload,
      updated_at = v_now,
      completed_at = NULL
    RETURNING * INTO v_job;

    UPDATE public.calendar_event_invitations
       SET status = 'negotiation_pending', responded_at = v_now, responded_via = p_via
     WHERE id = v_invitation.id;

    RETURN QUERY SELECT
      'negotiation_pending'::text,
      v_participant.id,
      v_participant.recipient_event_id,
      v_job.id,
      v_job.status,
      true,
      true,
      v_now,
      p_via;
    RETURN;
  END IF;

  -- Free fixed acceptance. Reuse a cancelled recipient copy when possible so
  -- corrections do not create duplicate calendar history.
  IF v_recipient_event_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.user_events AS event
     WHERE event.id = v_recipient_event_id
       AND event.user_id = v_invitation.recipient_user_id
  ) THEN
    UPDATE public.user_events
       SET title = v_invitation.event_title,
           description = v_invitation.event_description,
           start_time = v_invitation.proposed_start_time,
           end_time = v_invitation.proposed_end_time,
           status = 'confirmed',
           source = 'invitation',
           commitment_state = 'acknowledged',
           color = v_invitation.event_color,
           location = v_invitation.event_location,
           all_day = v_invitation.all_day,
           availability_verification = 'not_required',
           version = COALESCE(version, 1) + 1,
           updated_at = v_now
     WHERE id = v_recipient_event_id;
  ELSE
    INSERT INTO public.user_events (
      user_id, title, description, start_time, end_time, status, source,
      commitment_state, color, location, all_day, availability_verification,
      version, last_command_id
    ) VALUES (
      p_actor_id, v_invitation.event_title, v_invitation.event_description,
      v_invitation.proposed_start_time, v_invitation.proposed_end_time,
      'confirmed', 'invitation', 'acknowledged', v_invitation.event_color,
      v_invitation.event_location, v_invitation.all_day, 'not_required', 1,
      'calendar-invitation:' || v_invitation.id::text || ':recipient'
    )
    RETURNING id INTO v_recipient_event_id;
  END IF;

  INSERT INTO public.calendar_event_participants (
    invitation_id, contact_connection_id, sender_user_id, recipient_user_id,
    sender_event_id, recipient_event_id, state
  ) VALUES (
    v_invitation.id, v_invitation.contact_connection_id,
    v_invitation.sender_user_id, v_invitation.recipient_user_id,
    v_invitation.sender_event_id, v_recipient_event_id, 'acknowledged'
  )
  ON CONFLICT (invitation_id) DO UPDATE SET
    recipient_event_id = EXCLUDED.recipient_event_id,
    state = 'acknowledged',
    updated_at = v_now
  RETURNING * INTO v_participant;

  UPDATE public.calendar_invitation_negotiation_jobs
     SET status = 'cancelled', updated_at = v_now
   WHERE invitation_id = v_invitation.id
     AND status NOT IN ('completed', 'cancelled');

  UPDATE public.calendar_event_invitations
     SET status = 'accepted', responded_at = v_now, responded_via = p_via
   WHERE id = v_invitation.id;

  RETURN QUERY SELECT
    'accepted'::text,
    v_participant.id,
    v_recipient_event_id,
    NULL::uuid,
    NULL::text,
    false,
    true,
    v_now,
    p_via;
END;
$$;

-- Preserve the authenticated RPC's signature and response shape.
CREATE OR REPLACE FUNCTION public.accept_calendar_event_invitation(p_invitation_id uuid)
RETURNS TABLE(
  invitation_status text,
  participant_id uuid,
  recipient_event_id uuid,
  negotiation_job_id uuid,
  negotiation_job_status text,
  requires_negotiation boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  SELECT transition.invitation_status,
         transition.participant_id,
         transition.recipient_event_id,
         transition.negotiation_job_id,
         transition.negotiation_job_status,
         transition.requires_negotiation
    FROM public.calendar_event_invitation_response_transition(
      p_invitation_id, auth.uid(), 'accept', 'app', false
    ) AS transition;
END;
$$;

CREATE OR REPLACE FUNCTION public.decline_calendar_event_invitation(p_invitation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_transitioned boolean := false;
  v_actor_id uuid := auth.uid();
BEGIN
  -- The legacy decline RPC returned false (rather than raising) for a missing,
  -- wrong-recipient, or already-answered row. Preserve that contract exactly.
  PERFORM 1
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.id = p_invitation_id
     AND invitation.recipient_user_id = v_actor_id
     AND invitation.status = 'pending'
   FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  SELECT transition.transitioned INTO v_transitioned
    FROM public.calendar_event_invitation_response_transition(
      p_invitation_id, v_actor_id, 'decline', 'app', false
    ) AS transition;
  RETURN COALESCE(v_transitioned, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_to_calendar_event_invitation_by_token(
  p_token text,
  p_response text
)
RETURNS TABLE(
  invitation_status text,
  participant_id uuid,
  recipient_event_id uuid,
  negotiation_job_id uuid,
  negotiation_job_status text,
  requires_negotiation boolean,
  responded_at timestamptz,
  responded_via text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_invitation public.calendar_event_invitations%ROWTYPE;
BEGIN
  IF p_response NOT IN ('accept', 'decline', 'reschedule') THEN
    RAISE EXCEPTION 'Invalid invitation response' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_invitation
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.response_token = p_token
   FOR UPDATE;

  IF NOT FOUND
     OR v_invitation.status = 'cancelled'
     OR v_invitation.response_token_expires_at <= now() THEN
    RAISE EXCEPTION 'Invitation link unavailable' USING ERRCODE = 'P0002';
  END IF;

  RETURN QUERY
  SELECT transition.invitation_status,
         transition.participant_id,
         transition.recipient_event_id,
         transition.negotiation_job_id,
         transition.negotiation_job_status,
         transition.requires_negotiation,
         transition.response_recorded_at,
         transition.response_recorded_via
    FROM public.calendar_event_invitation_response_transition(
      v_invitation.id,
      v_invitation.recipient_user_id,
      p_response,
      'link',
      true
    ) AS transition;
END;
$$;

-- Sanitized page projection. Keeping lookup inside an RPC prevents PostgREST
-- from placing the bearer token in a database query-string URL.
CREATE OR REPLACE FUNCTION public.get_calendar_event_invitation_by_response_token(p_token text)
RETURNS TABLE(
  sender_name text,
  recipient_name text,
  event_title text,
  proposed_start_time timestamptz,
  proposed_end_time timestamptz,
  all_day boolean,
  timezone text,
  invitation_status text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT invitation.sender_name,
         invitation.recipient_name,
         invitation.event_title,
         invitation.proposed_start_time,
         invitation.proposed_end_time,
         invitation.all_day,
         invitation.timezone,
         invitation.status
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.response_token = p_token
     AND invitation.status <> 'cancelled'
     AND invitation.response_token_expires_at > now()
   LIMIT 1
$$;

-- Deployment-wide rolling-window limiter. Only digests are retained; neither
-- the bearer token nor the source IP is written to PostgreSQL.
CREATE TABLE IF NOT EXISTS public.invitation_response_rate_limit_events (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  subject_kind text NOT NULL CHECK (subject_kind IN ('token', 'ip')),
  subject_digest text NOT NULL CHECK (char_length(subject_digest) = 64),
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invitation_response_rate_limit_events_lookup_idx
  ON public.invitation_response_rate_limit_events(subject_kind, subject_digest, occurred_at DESC);

ALTER TABLE public.invitation_response_rate_limit_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.consume_invitation_response_budget(
  p_token_digest text,
  p_ip_digest text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_token_count integer;
  v_ip_count integer;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_token_digest !~ '^[0-9a-f]{64}$' OR p_ip_digest !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid rate-limit digest' USING ERRCODE = '22023';
  END IF;

  -- Stable lock ordering prevents two concurrent requests from both passing.
  PERFORM pg_advisory_xact_lock(hashtextextended('invitation-ip:' || p_ip_digest, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('invitation-token:' || p_token_digest, 0));

  DELETE FROM public.invitation_response_rate_limit_events
   WHERE occurred_at < now() - interval '5 minutes';

  SELECT count(*) INTO v_token_count
    FROM public.invitation_response_rate_limit_events
   WHERE subject_kind = 'token'
     AND subject_digest = p_token_digest
     AND occurred_at > now() - interval '1 minute';

  SELECT count(*) INTO v_ip_count
    FROM public.invitation_response_rate_limit_events
   WHERE subject_kind = 'ip'
     AND subject_digest = p_ip_digest
     AND occurred_at > now() - interval '1 minute';

  IF v_token_count >= 12 OR v_ip_count >= 60 THEN
    RETURN false;
  END IF;

  INSERT INTO public.invitation_response_rate_limit_events(subject_kind, subject_digest)
  VALUES ('token', p_token_digest), ('ip', p_ip_digest);
  RETURN true;
END;
$$;

-- Do not expose the bearer column through PostgREST to either participant.
REVOKE SELECT ON public.calendar_event_invitations FROM anon, authenticated;
GRANT SELECT (
  id, contact_connection_id, sender_user_id, recipient_user_id, sender_event_id,
  sender_event_version, sender_agent_did, recipient_agent_did, sender_name,
  sender_email, recipient_name, recipient_email, invitation_kind, status,
  event_title, event_description, event_location, event_color,
  proposed_start_time, proposed_end_time, all_day, timezone, duration_minutes,
  timeframe_start, timeframe_end, message, idempotency_key, created_at,
  responded_at, responded_via, response_token_expires_at, cancelled_at
) ON public.calendar_event_invitations TO authenticated;

REVOKE ALL ON TABLE public.invitation_response_rate_limit_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.invitation_response_rate_limit_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.invitation_response_rate_limit_events_id_seq TO service_role;

REVOKE ALL ON FUNCTION public.ensure_calendar_invitation_response_token() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.calendar_event_invitation_response_transition(uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.respond_to_calendar_event_invitation_by_token(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_calendar_event_invitation_by_response_token(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_invitation_response_budget(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.respond_to_calendar_event_invitation_by_token(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_calendar_event_invitation_by_response_token(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_invitation_response_budget(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.accept_calendar_event_invitation(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.decline_calendar_event_invitation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_calendar_event_invitation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decline_calendar_event_invitation(uuid) TO authenticated;

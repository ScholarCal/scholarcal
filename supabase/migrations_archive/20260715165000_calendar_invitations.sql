-- Registered-user calendar invitations with participant-safe acknowledgements.
-- Fixed invitations create a recipient-owned canonical event only when the
-- recipient's local projection is free. Flexible requests and fixed conflicts
-- enqueue negotiation work; they never pretend that negotiation completed.

CREATE TABLE IF NOT EXISTS public.calendar_event_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_connection_id uuid NOT NULL REFERENCES public.contact_connections(id) ON DELETE CASCADE,
  sender_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sender_event_id uuid REFERENCES public.user_events(id) ON DELETE SET NULL,
  sender_event_version integer NOT NULL DEFAULT 1,
  sender_agent_did text NOT NULL,
  recipient_agent_did text NOT NULL,
  sender_name text NOT NULL,
  sender_email text NOT NULL,
  recipient_name text NOT NULL,
  recipient_email text NOT NULL,
  invitation_kind text NOT NULL DEFAULT 'fixed'
    CHECK (invitation_kind IN ('fixed', 'flexible')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'negotiation_pending', 'declined', 'cancelled')),
  event_title text NOT NULL,
  event_description text,
  event_location text,
  event_color text,
  proposed_start_time timestamptz NOT NULL,
  proposed_end_time timestamptz NOT NULL,
  all_day boolean NOT NULL DEFAULT false,
  timezone text NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 525600),
  timeframe_start timestamptz,
  timeframe_end timestamptz,
  message text,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  cancelled_at timestamptz,
  CHECK (sender_user_id <> recipient_user_id),
  CHECK (proposed_end_time > proposed_start_time),
  CHECK (char_length(timezone) BETWEEN 1 AND 100),
  CHECK (message IS NULL OR char_length(message) <= 2000),
  CHECK (char_length(idempotency_key) BETWEEN 8 AND 200),
  CHECK (
    invitation_kind = 'fixed'
    OR (
      duration_minutes BETWEEN 15 AND 480
      AND timeframe_start IS NOT NULL
      AND timeframe_end IS NOT NULL
      AND timeframe_end > timeframe_start
    )
  ),
  UNIQUE (sender_user_id, idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS calendar_event_invitations_one_active_recipient
  ON public.calendar_event_invitations (sender_event_id, recipient_user_id)
  WHERE sender_event_id IS NOT NULL
    AND status IN ('pending', 'accepted', 'negotiation_pending');

CREATE INDEX IF NOT EXISTS calendar_event_invitations_recipient_idx
  ON public.calendar_event_invitations (recipient_user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS calendar_event_invitations_sender_idx
  ON public.calendar_event_invitations (sender_user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.calendar_event_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invitation_id uuid NOT NULL UNIQUE
    REFERENCES public.calendar_event_invitations(id) ON DELETE CASCADE,
  contact_connection_id uuid NOT NULL
    REFERENCES public.contact_connections(id) ON DELETE CASCADE,
  sender_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sender_event_id uuid REFERENCES public.user_events(id) ON DELETE SET NULL,
  recipient_event_id uuid REFERENCES public.user_events(id) ON DELETE SET NULL,
  state text NOT NULL
    CHECK (state IN ('acknowledged', 'negotiation_pending', 'cancelled')),
  sender_acknowledged_at timestamptz NOT NULL DEFAULT now(),
  recipient_acknowledged_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (sender_user_id <> recipient_user_id),
  CHECK (state <> 'acknowledged' OR recipient_event_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS calendar_event_participants_sender_event_idx
  ON public.calendar_event_participants (sender_event_id)
  WHERE sender_event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS calendar_event_participants_recipient_event_idx
  ON public.calendar_event_participants (recipient_event_id)
  WHERE recipient_event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.calendar_invitation_negotiation_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invitation_id uuid NOT NULL UNIQUE
    REFERENCES public.calendar_event_invitations(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL UNIQUE
    REFERENCES public.calendar_event_participants(id) ON DELETE CASCADE,
  contact_connection_id uuid NOT NULL
    REFERENCES public.contact_connections(id) ON DELETE CASCADE,
  sender_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('flexible_request', 'fixed_conflict')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'claimed', 'negotiating', 'completed', 'failed', 'cancelled')),
  negotiation_id uuid REFERENCES public.agent_booking_negotiations(id) ON DELETE SET NULL,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  last_error text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CHECK (sender_user_id <> recipient_user_id),
  CHECK (status <> 'completed' OR negotiation_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS calendar_invitation_negotiation_jobs_due_idx
  ON public.calendar_invitation_negotiation_jobs (status, available_at)
  WHERE status IN ('pending', 'failed');

ALTER TABLE public.calendar_event_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_event_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_invitation_negotiation_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY calendar_event_invitations_participants_read
  ON public.calendar_event_invitations
  FOR SELECT
  USING (auth.uid() = sender_user_id OR auth.uid() = recipient_user_id);

CREATE POLICY calendar_event_participants_participants_read
  ON public.calendar_event_participants
  FOR SELECT
  USING (auth.uid() = sender_user_id OR auth.uid() = recipient_user_id);

CREATE POLICY calendar_invitation_negotiation_jobs_participants_read
  ON public.calendar_invitation_negotiation_jobs
  FOR SELECT
  USING (auth.uid() = sender_user_id OR auth.uid() = recipient_user_id);

-- No direct client mutation policies are intentional. Participant checks,
-- event-copy creation, and state transitions stay inside the functions below.

CREATE OR REPLACE FUNCTION public.create_calendar_event_invitation(
  p_sender_event_id uuid,
  p_contact_connection_id uuid,
  p_invitation_kind text,
  p_timezone text,
  p_message text,
  p_duration_minutes integer,
  p_timeframe_start timestamptz,
  p_timeframe_end timestamptz,
  p_idempotency_key text
)
RETURNS TABLE(invitation_id uuid, invitation_status text, invitation_kind text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_connection public.contact_connections%ROWTYPE;
  v_sender_event public.user_events%ROWTYPE;
  v_recipient_user_id uuid;
  v_sender_agent_did text;
  v_sender_peer_did text;
  v_recipient_agent_did text;
  v_recipient_peer_did text;
  v_sender_email text;
  v_sender_metadata jsonb;
  v_recipient_email text;
  v_recipient_metadata jsonb;
  v_sender_name text;
  v_recipient_name text;
  v_duration_minutes integer;
  v_existing public.calendar_event_invitations%ROWTYPE;
  v_created public.calendar_event_invitations%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_invitation_kind NOT IN ('fixed', 'flexible') THEN
    RAISE EXCEPTION 'Invitation kind must be fixed or flexible' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(trim(COALESCE(p_timezone, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Timezone is required' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(trim(COALESCE(p_idempotency_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Idempotency key is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.sender_user_id = v_actor_id
     AND invitation.idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.sender_event_id IS DISTINCT FROM p_sender_event_id
      OR v_existing.contact_connection_id IS DISTINCT FROM p_contact_connection_id
      OR v_existing.invitation_kind IS DISTINCT FROM p_invitation_kind THEN
      RAISE EXCEPTION 'Idempotency key was already used for a different invitation'
        USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT v_existing.id, v_existing.status, v_existing.invitation_kind;
    RETURN;
  END IF;

  SELECT * INTO v_connection
    FROM public.contact_connections AS connection
   WHERE connection.id = p_contact_connection_id
     AND connection.status = 'active'
     AND (connection.user_a_id = v_actor_id OR connection.user_b_id = v_actor_id)
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An active contact connection is required' USING ERRCODE = '42501';
  END IF;

  v_recipient_user_id := CASE
    WHEN v_connection.user_a_id = v_actor_id THEN v_connection.user_b_id
    ELSE v_connection.user_a_id
  END;

  SELECT * INTO v_sender_event
    FROM public.user_events AS event
   WHERE event.id = p_sender_event_id
     AND event.user_id = v_actor_id
     AND event.status <> 'canceled';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sender event not found or cancelled' USING ERRCODE = 'P0002';
  END IF;

  SELECT pair.local_did, pair.peer_did
    INTO v_sender_agent_did, v_sender_peer_did
    FROM public.claw_agent_pairs AS pair
   WHERE pair.contact_connection_id = v_connection.id
     AND pair.user_id = v_actor_id
     AND pair.status = 'active'
   LIMIT 1;

  SELECT pair.local_did, pair.peer_did
    INTO v_recipient_agent_did, v_recipient_peer_did
    FROM public.claw_agent_pairs AS pair
   WHERE pair.contact_connection_id = v_connection.id
     AND pair.user_id = v_recipient_user_id
     AND pair.status = 'active'
   LIMIT 1;

  IF v_sender_agent_did IS NULL
    OR v_recipient_agent_did IS NULL
    OR v_sender_peer_did <> v_recipient_agent_did
    OR v_recipient_peer_did <> v_sender_agent_did THEN
    RAISE EXCEPTION 'Active bilateral ScholarCal agent pairing is required' USING ERRCODE = '42501';
  END IF;

  IF p_invitation_kind = 'flexible' THEN
    IF p_duration_minutes IS NULL
      OR p_duration_minutes NOT BETWEEN 15 AND 480
      OR p_timeframe_start IS NULL
      OR p_timeframe_end IS NULL
      OR p_timeframe_end <= p_timeframe_start THEN
      RAISE EXCEPTION 'Flexible invitations require a 15-480 minute duration and valid timeframe'
        USING ERRCODE = '22023';
    END IF;
    v_duration_minutes := p_duration_minutes;
  ELSE
    v_duration_minutes := GREATEST(
      1,
      CEIL(EXTRACT(epoch FROM (v_sender_event.end_time - v_sender_event.start_time)) / 60.0)::integer
    );
  END IF;

  SELECT lower(u.email), u.raw_user_meta_data
    INTO v_sender_email, v_sender_metadata
    FROM auth.users AS u
   WHERE u.id = v_actor_id;
  SELECT lower(u.email), u.raw_user_meta_data
    INTO v_recipient_email, v_recipient_metadata
    FROM auth.users AS u
   WHERE u.id = v_recipient_user_id;

  IF v_sender_email IS NULL OR v_recipient_email IS NULL THEN
    RAISE EXCEPTION 'Both connected users need verified email identities' USING ERRCODE = '23514';
  END IF;

  v_sender_name := COALESCE(
    NULLIF(trim(v_sender_metadata ->> 'full_name'), ''),
    NULLIF(trim(v_sender_metadata ->> 'name'), ''),
    NULLIF(trim(v_sender_metadata ->> 'display_name'), ''),
    split_part(v_sender_email, '@', 1),
    'ScholarCal User'
  );
  v_recipient_name := COALESCE(
    NULLIF(trim(v_recipient_metadata ->> 'full_name'), ''),
    NULLIF(trim(v_recipient_metadata ->> 'name'), ''),
    NULLIF(trim(v_recipient_metadata ->> 'display_name'), ''),
    split_part(v_recipient_email, '@', 1),
    'ScholarCal User'
  );

  INSERT INTO public.calendar_event_invitations (
    contact_connection_id,
    sender_user_id,
    recipient_user_id,
    sender_event_id,
    sender_event_version,
    sender_agent_did,
    recipient_agent_did,
    sender_name,
    sender_email,
    recipient_name,
    recipient_email,
    invitation_kind,
    event_title,
    event_description,
    event_location,
    event_color,
    proposed_start_time,
    proposed_end_time,
    all_day,
    timezone,
    duration_minutes,
    timeframe_start,
    timeframe_end,
    message,
    idempotency_key
  ) VALUES (
    v_connection.id,
    v_actor_id,
    v_recipient_user_id,
    v_sender_event.id,
    COALESCE(v_sender_event.version, 1),
    v_sender_agent_did,
    v_recipient_agent_did,
    v_sender_name,
    v_sender_email,
    v_recipient_name,
    v_recipient_email,
    p_invitation_kind,
    v_sender_event.title,
    v_sender_event.description,
    v_sender_event.location,
    v_sender_event.color,
    v_sender_event.start_time,
    v_sender_event.end_time,
    COALESCE(v_sender_event.all_day, false),
    trim(p_timezone),
    v_duration_minutes,
    CASE WHEN p_invitation_kind = 'flexible' THEN p_timeframe_start ELSE NULL END,
    CASE WHEN p_invitation_kind = 'flexible' THEN p_timeframe_end ELSE NULL END,
    NULLIF(trim(COALESCE(p_message, '')), ''),
    p_idempotency_key
  )
  RETURNING * INTO v_created;

  RETURN QUERY SELECT v_created.id, v_created.status, v_created.invitation_kind;
END;
$$;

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
DECLARE
  v_actor_id uuid := auth.uid();
  v_invitation public.calendar_event_invitations%ROWTYPE;
  v_participant_id uuid;
  v_recipient_event_id uuid;
  v_job_id uuid;
  v_job_status text;
  v_has_conflict boolean := false;
  v_reason text;
  v_sender_status text;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_invitation
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.id = p_invitation_id
     AND invitation.recipient_user_id = v_actor_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Incoming invitation not found' USING ERRCODE = 'P0002';
  END IF;

  -- Acceptance is idempotent. A client retry after a lost response links back
  -- to the one participant/copy or negotiation job instead of duplicating it.
  IF v_invitation.status IN ('accepted', 'negotiation_pending') THEN
    SELECT participant.id, participant.recipient_event_id
      INTO v_participant_id, v_recipient_event_id
      FROM public.calendar_event_participants AS participant
     WHERE participant.invitation_id = v_invitation.id;

    IF v_invitation.status = 'negotiation_pending' THEN
      SELECT job.id, job.status INTO v_job_id, v_job_status
        FROM public.calendar_invitation_negotiation_jobs AS job
       WHERE job.invitation_id = v_invitation.id;
      RETURN QUERY SELECT v_invitation.status, v_participant_id, v_recipient_event_id, v_job_id, v_job_status, true;
    ELSE
      RETURN QUERY SELECT v_invitation.status, v_participant_id, v_recipient_event_id, NULL::uuid, NULL::text, false;
    END IF;
    RETURN;
  END IF;

  IF v_invitation.status <> 'pending' THEN
    RAISE EXCEPTION 'Invitation is no longer pending' USING ERRCODE = 'P0002';
  END IF;

  SELECT event.status INTO v_sender_status
    FROM public.user_events AS event
   WHERE event.id = v_invitation.sender_event_id
     AND event.user_id = v_invitation.sender_user_id;
  IF v_sender_status IS NULL OR v_sender_status = 'canceled' THEN
    UPDATE public.calendar_event_invitations
       SET status = 'cancelled', cancelled_at = now(), responded_at = now()
     WHERE id = v_invitation.id;
    RETURN QUERY SELECT 'cancelled'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text, false;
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
    RAISE EXCEPTION 'The contact or agent connection is no longer active' USING ERRCODE = '42501';
  END IF;

  IF v_invitation.invitation_kind = 'fixed' THEN
    SELECT EXISTS (
      SELECT 1
        FROM public.user_events AS event
       WHERE event.user_id = v_actor_id
         AND event.status IN ('proposed', 'tentative', 'confirmed', 'scheduled', 'locked')
         AND event.start_time < v_invitation.proposed_end_time
         AND event.end_time > v_invitation.proposed_start_time
    ) INTO v_has_conflict;
  END IF;

  IF v_invitation.invitation_kind = 'flexible' OR v_has_conflict THEN
    v_reason := CASE
      WHEN v_invitation.invitation_kind = 'flexible' THEN 'flexible_request'
      ELSE 'fixed_conflict'
    END;

    INSERT INTO public.calendar_event_participants (
      invitation_id,
      contact_connection_id,
      sender_user_id,
      recipient_user_id,
      sender_event_id,
      recipient_event_id,
      state
    ) VALUES (
      v_invitation.id,
      v_invitation.contact_connection_id,
      v_invitation.sender_user_id,
      v_invitation.recipient_user_id,
      v_invitation.sender_event_id,
      NULL,
      'negotiation_pending'
    )
    RETURNING id INTO v_participant_id;

    INSERT INTO public.calendar_invitation_negotiation_jobs (
      invitation_id,
      participant_id,
      contact_connection_id,
      sender_user_id,
      recipient_user_id,
      reason,
      status,
      payload
    ) VALUES (
      v_invitation.id,
      v_participant_id,
      v_invitation.contact_connection_id,
      v_invitation.sender_user_id,
      v_invitation.recipient_user_id,
      v_reason,
      'pending',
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
    RETURNING id INTO v_job_id;

    UPDATE public.calendar_event_invitations
       SET status = 'negotiation_pending', responded_at = now()
     WHERE id = v_invitation.id;

    RETURN QUERY SELECT 'negotiation_pending'::text, v_participant_id, NULL::uuid, v_job_id, 'pending'::text, true;
    RETURN;
  END IF;

  INSERT INTO public.user_events (
    user_id,
    title,
    description,
    start_time,
    end_time,
    status,
    source,
    commitment_state,
    color,
    location,
    all_day,
    availability_verification,
    version,
    last_command_id
  ) VALUES (
    v_actor_id,
    v_invitation.event_title,
    v_invitation.event_description,
    v_invitation.proposed_start_time,
    v_invitation.proposed_end_time,
    'confirmed',
    'invitation',
    'acknowledged',
    v_invitation.event_color,
    v_invitation.event_location,
    v_invitation.all_day,
    'not_required',
    1,
    'calendar-invitation:' || v_invitation.id::text || ':recipient'
  )
  RETURNING id INTO v_recipient_event_id;

  INSERT INTO public.calendar_event_participants (
    invitation_id,
    contact_connection_id,
    sender_user_id,
    recipient_user_id,
    sender_event_id,
    recipient_event_id,
    state
  ) VALUES (
    v_invitation.id,
    v_invitation.contact_connection_id,
    v_invitation.sender_user_id,
    v_invitation.recipient_user_id,
    v_invitation.sender_event_id,
    v_recipient_event_id,
    'acknowledged'
  )
  RETURNING id INTO v_participant_id;

  UPDATE public.calendar_event_invitations
     SET status = 'accepted', responded_at = now()
   WHERE id = v_invitation.id;

  RETURN QUERY SELECT 'accepted'::text, v_participant_id, v_recipient_event_id, NULL::uuid, NULL::text, false;
END;
$$;

CREATE OR REPLACE FUNCTION public.decline_calendar_event_invitation(p_invitation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_updated_count integer;
BEGIN
  UPDATE public.calendar_event_invitations
     SET status = 'declined', responded_at = now()
   WHERE id = p_invitation_id
     AND recipient_user_id = auth.uid()
     AND status = 'pending';
  GET DIAGNOSTICS v_updated_count = ROW_COUNT;
  RETURN v_updated_count = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_calendar_event_invitation(p_invitation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_invitation public.calendar_event_invitations%ROWTYPE;
BEGIN
  SELECT * INTO v_invitation
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.id = p_invitation_id
     AND invitation.sender_user_id = v_actor_id
     AND invitation.status IN ('pending', 'accepted', 'negotiation_pending')
   FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.calendar_event_invitations
     SET status = 'cancelled', cancelled_at = now(), responded_at = COALESCE(responded_at, now())
   WHERE id = v_invitation.id;

  UPDATE public.calendar_event_participants
     SET state = 'cancelled', updated_at = now()
   WHERE invitation_id = v_invitation.id;

  UPDATE public.user_events AS event
     SET status = 'canceled', version = COALESCE(event.version, 1) + 1, updated_at = now()
    FROM public.calendar_event_participants AS participant
   WHERE participant.invitation_id = v_invitation.id
     AND participant.recipient_event_id = event.id
     AND event.user_id = v_invitation.recipient_user_id;

  UPDATE public.calendar_invitation_negotiation_jobs
     SET status = 'cancelled', updated_at = now()
   WHERE invitation_id = v_invitation.id
     AND status NOT IN ('completed', 'cancelled');

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_calendar_invitations_for_deleted_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status <> 'canceled' OR OLD.status = 'canceled' THEN
      RETURN NEW;
    END IF;
  END IF;

  UPDATE public.user_events AS recipient_event
     SET status = 'canceled',
         version = COALESCE(recipient_event.version, 1) + 1,
         updated_at = now()
    FROM public.calendar_event_participants AS participant
   WHERE participant.sender_event_id = OLD.id
     AND participant.recipient_event_id = recipient_event.id;

  UPDATE public.calendar_event_invitations
     SET status = 'cancelled', cancelled_at = now(), responded_at = COALESCE(responded_at, now())
   WHERE sender_event_id = OLD.id
     AND status IN ('pending', 'accepted', 'negotiation_pending');

  UPDATE public.calendar_event_participants
     SET state = 'cancelled', updated_at = now()
   WHERE sender_event_id = OLD.id;

  UPDATE public.calendar_invitation_negotiation_jobs AS job
     SET status = 'cancelled', updated_at = now()
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.sender_event_id = OLD.id
     AND job.invitation_id = invitation.id
     AND job.status NOT IN ('completed', 'cancelled');

  IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS user_events_cancel_calendar_invitations ON public.user_events;
CREATE TRIGGER user_events_cancel_calendar_invitations
  BEFORE UPDATE OF status OR DELETE ON public.user_events
  FOR EACH ROW EXECUTE FUNCTION public.cancel_calendar_invitations_for_deleted_event();

CREATE OR REPLACE FUNCTION public.cancel_calendar_invitations_for_revoked_connection()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.status = 'active' AND NEW.status = 'revoked' THEN
    UPDATE public.calendar_event_invitations
       SET status = 'cancelled', cancelled_at = now(), responded_at = COALESCE(responded_at, now())
     WHERE contact_connection_id = NEW.id
       AND status IN ('pending', 'negotiation_pending');

    UPDATE public.calendar_event_participants
       SET state = 'cancelled', updated_at = now()
     WHERE contact_connection_id = NEW.id
       AND state = 'negotiation_pending';

    UPDATE public.calendar_invitation_negotiation_jobs
       SET status = 'cancelled', updated_at = now()
     WHERE contact_connection_id = NEW.id
       AND status NOT IN ('completed', 'cancelled');
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_calendar_invitation_copies_for_deleted_connection()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.user_events AS recipient_event
     SET status = 'canceled',
         version = COALESCE(recipient_event.version, 1) + 1,
         updated_at = now()
    FROM public.calendar_event_participants AS participant
   WHERE participant.contact_connection_id = OLD.id
     AND participant.recipient_event_id = recipient_event.id;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS contact_connections_cancel_calendar_copies_on_delete ON public.contact_connections;
CREATE TRIGGER contact_connections_cancel_calendar_copies_on_delete
  BEFORE DELETE ON public.contact_connections
  FOR EACH ROW EXECUTE FUNCTION public.cancel_calendar_invitation_copies_for_deleted_connection();

DROP TRIGGER IF EXISTS contact_connections_cancel_calendar_invitations ON public.contact_connections;
CREATE TRIGGER contact_connections_cancel_calendar_invitations
  AFTER UPDATE OF status ON public.contact_connections
  FOR EACH ROW EXECUTE FUNCTION public.cancel_calendar_invitations_for_revoked_connection();

REVOKE ALL ON FUNCTION public.create_calendar_event_invitation(uuid, uuid, text, text, text, integer, timestamptz, timestamptz, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.accept_calendar_event_invitation(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.decline_calendar_event_invitation(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_calendar_event_invitation(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_calendar_invitations_for_deleted_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_calendar_invitations_for_revoked_connection() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_calendar_invitation_copies_for_deleted_connection() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.create_calendar_event_invitation(uuid, uuid, text, text, text, integer, timestamptz, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_calendar_event_invitation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decline_calendar_event_invitation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_calendar_event_invitation(uuid) TO authenticated;

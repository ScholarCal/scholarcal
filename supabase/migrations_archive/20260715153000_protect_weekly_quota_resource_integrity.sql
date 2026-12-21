-- Keep a successful weekly-usage reservation attached to exactly one durable
-- note or meeting. Authenticated clients still use the normal tables through
-- RLS, but they cannot detach or hard-delete the row to recycle its reservation.

-- Public API meetings are invitations/placeholders until recording actually
-- begins. The original enum omitted that product state even though the route
-- has always written it.
ALTER TYPE public.meeting_status ADD VALUE IF NOT EXISTS 'scheduled' BEFORE 'recording';

ALTER TABLE public.meeting_sessions
  ADD COLUMN IF NOT EXISTS recording_quota_exempt_reason text
    CHECK (recording_quota_exempt_reason IS NULL OR recording_quota_exempt_reason = 'note_import');

CREATE OR REPLACE FUNCTION public.protect_bound_weekly_usage_resource()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF COALESCE(auth.role(), '') = 'service_role' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
    AND NEW.usage_reservation_id IS DISTINCT FROM OLD.usage_reservation_id
  THEN
    RAISE EXCEPTION 'Usage reservation bindings are server managed' USING ERRCODE = '42501';
  END IF;

  IF TG_TABLE_NAME = 'meeting_sessions'
    AND TG_OP = 'UPDATE'
    AND NEW.recording_quota_exempt_reason IS DISTINCT FROM OLD.recording_quota_exempt_reason
  THEN
    RAISE EXCEPTION 'Recording quota exemptions are server managed' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' AND OLD.usage_reservation_id IS NOT NULL THEN
    RAISE EXCEPTION 'Quota-backed resources must be soft deleted' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_note_usage_binding ON public.notes;
CREATE TRIGGER trg_protect_note_usage_binding
  BEFORE UPDATE OF usage_reservation_id OR DELETE ON public.notes
  FOR EACH ROW EXECUTE FUNCTION public.protect_bound_weekly_usage_resource();

DROP TRIGGER IF EXISTS trg_protect_meeting_usage_binding ON public.meeting_sessions;
CREATE TRIGGER trg_protect_meeting_usage_binding
  BEFORE UPDATE OF usage_reservation_id, recording_quota_exempt_reason OR DELETE ON public.meeting_sessions
  FOR EACH ROW EXECUTE FUNCTION public.protect_bound_weekly_usage_resource();

-- Recording/processing meetings consume the recorded-meeting allowance.
-- Scheduled placeholders and inert completed/failed/canceled containers do
-- not, but unbound containers are rejected by every paid artifact path. A
-- narrow service-role exemption exists only for server-verified note imports,
-- which count against notes but are not recordings.
CREATE OR REPLACE FUNCTION public.reserve_recorded_meeting_usage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key text;
  v_decision jsonb;
  v_trusted_import boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_trusted_import := COALESCE(auth.role(), '') = 'service_role'
      AND NEW.metadata ->> 'quota_exempt_reason' = 'note_import';

    -- Never trust a client-supplied exemption column. The trigger derives it
    -- exclusively from the narrow service-role import path.
    NEW.recording_quota_exempt_reason := NULL;

    IF v_trusted_import THEN
      IF NEW.usage_reservation_id IS NOT NULL THEN
        RAISE EXCEPTION 'Quota-exempt imports cannot supply a usage reservation' USING ERRCODE = '22023';
      END IF;
      NEW.recording_quota_exempt_reason := 'note_import';
      RETURN NEW;
    END IF;

    IF NEW.status::text = 'scheduled' THEN
      IF NEW.usage_reservation_id IS NOT NULL THEN
        RAISE EXCEPTION 'Scheduled meetings cannot consume a recording reservation' USING ERRCODE = '22023';
      END IF;
      RETURN NEW;
    END IF;

    -- Completed/failed/canceled containers are not recordings by themselves.
    -- They may carry a reservation only when the caller explicitly reserved
    -- and supplied one (validated below); otherwise artifact generation stays
    -- unavailable.
    IF NEW.status NOT IN ('recording'::meeting_status, 'processing'::meeting_status)
      AND NEW.usage_reservation_id IS NULL
    THEN
      RETURN NEW;
    END IF;
  ELSE
    -- The recording allowance belongs to the durable meeting, not to each
    -- later status transition. In particular, a meeting that crosses a weekly
    -- reset must remain stoppable/processable with its original reservation.
    IF OLD.usage_reservation_id IS NOT NULL THEN
      IF NEW.usage_reservation_id IS DISTINCT FROM OLD.usage_reservation_id THEN
        RAISE EXCEPTION 'Usage reservation bindings are server managed' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;

    IF NEW.status NOT IN ('recording'::meeting_status, 'processing'::meeting_status) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.usage_reservation_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.feature_usage_reservations AS reservation
      WHERE reservation.id = NEW.usage_reservation_id
        AND reservation.user_id = NEW.user_id
        AND reservation.feature = 'meetings_recorded'::feature_key
        AND reservation.status = 'active'
        AND reservation.units = 1
        AND reservation.week_start = date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    ) THEN
      RAISE EXCEPTION 'Invalid meeting usage reservation' USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  END IF;

  v_key := left(
    COALESCE(
      NULLIF(NEW.metadata ->> 'quota_idempotency_key', ''),
      'meeting:id:' || NEW.id::text
    ),
    200
  );
  v_decision := public.reserve_weekly_feature_usage_for_user(
    NEW.user_id,
    'meetings_recorded'::feature_key,
    1,
    v_key,
    jsonb_build_object('meetingId', NEW.id, 'source', NEW.source)
  );

  IF NOT COALESCE((v_decision ->> 'allowed')::boolean, false) THEN
    PERFORM public.raise_weekly_usage_limit(v_decision);
  END IF;
  NEW.usage_reservation_id := (v_decision ->> 'reservationId')::uuid;
  RETURN NEW;
END;
$$;

-- Import assembly spans several inserts. If a later checkpoint fails, remove
-- the partial meeting and note and release the note reservation in one database
-- transaction so neither a free note nor a lost allowance can survive.
CREATE OR REPLACE FUNCTION public.cleanup_failed_note_import(
  p_user_id uuid,
  p_meeting_id uuid,
  p_reason text DEFAULT 'note_import_failed'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reservation_id uuid;
  v_refund jsonb;
  v_released integer := 0;
  v_notes_deleted integer := 0;
  v_meetings_deleted integer := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  FOR v_reservation_id IN
    SELECT DISTINCT note.usage_reservation_id
    FROM public.notes AS note
    JOIN public.feature_usage_reservations AS reservation
      ON reservation.id = note.usage_reservation_id
    WHERE note.user_id = p_user_id
      AND note.meeting_id = p_meeting_id
      AND reservation.user_id = p_user_id
      AND reservation.feature = 'notes_created'::feature_key
      AND note.usage_reservation_id IS NOT NULL
  LOOP
    v_refund := public.refund_weekly_feature_usage_for_user(
      p_user_id,
      v_reservation_id,
      left(COALESCE(p_reason, 'note_import_failed'), 500)
    );
    IF COALESCE((v_refund ->> 'released')::boolean, false) THEN
      v_released := v_released + 1;
    END IF;
  END LOOP;

  DELETE FROM public.notes
  WHERE user_id = p_user_id
    AND meeting_id = p_meeting_id;
  GET DIAGNOSTICS v_notes_deleted = ROW_COUNT;

  DELETE FROM public.meeting_sessions
  WHERE id = p_meeting_id
    AND user_id = p_user_id
    AND recording_quota_exempt_reason = 'note_import';
  GET DIAGNOSTICS v_meetings_deleted = ROW_COUNT;

  RETURN jsonb_build_object(
    'releasedReservations', v_released,
    'deletedNotes', v_notes_deleted,
    'deletedMeetings', v_meetings_deleted
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_failed_note_import(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cleanup_failed_note_import(uuid, uuid, text) TO service_role;

-- One capture, one charge.
--
-- Every meeting now produces a note: the AI summary is written into a real
-- document so its markdown and LaTeX render and the user can edit it. That note
-- is a consequence of recording, not something the user sat down and created.
--
-- `reserve_note_creation_usage` keys off NEW.user_id rather than auth.uid(), so
-- it fires for every client including service-role — there is no way to avoid
-- the charge from application code. Without this, a capture spends both a
-- `meetings_recorded` unit at /api/meetings/start and a `notes_created` unit
-- when its summary lands.
--
-- Worse than the double charge: a user at their note limit would have the
-- trigger raise inside the summary write. Application code treats attaching as
-- best-effort so that cannot fail the summary, but the result is still a
-- meeting whose summary silently never becomes editable.
--
-- The exemption is bounded. `notes.meeting_id` is a foreign key to
-- meeting_sessions and `enforce_note_link_ownership` rejects linking a meeting
-- owned by anyone else, so a client cannot mint free notes without first
-- creating meetings — which are themselves metered.
--
-- Idempotent: CREATE OR REPLACE, and the trigger is unchanged.

CREATE OR REPLACE FUNCTION public.reserve_note_creation_usage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key text;
  v_decision jsonb;
BEGIN
  IF NEW.usage_reservation_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.feature_usage_reservations AS reservation
      WHERE reservation.id = NEW.usage_reservation_id
        AND reservation.user_id = NEW.user_id
        AND reservation.feature = 'notes_created'::feature_key
        AND reservation.status = 'active'
        AND reservation.units = 1
        AND reservation.week_start = date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    ) THEN
      RAISE EXCEPTION 'Invalid note usage reservation' USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  END IF;

  -- A note that exists because a meeting produced it was already paid for by
  -- the meeting. Ownership of that meeting is enforced separately by
  -- enforce_note_link_ownership.
  IF NEW.meeting_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  v_key := left(
    CASE
      WHEN NEW.last_mutation_id IS NOT NULL THEN 'note:mutation:' || NEW.last_mutation_id::text
      WHEN NEW.source_metadata ->> 'import_fingerprint' IS NOT NULL
        THEN 'note:import:' || (NEW.source_metadata ->> 'import_fingerprint')
      WHEN NEW.source_external_id IS NOT NULL
        THEN 'note:source:' || NEW.source_provider || ':' || NEW.source_external_id
      ELSE 'note:id:' || NEW.id::text
    END,
    200
  );

  v_decision := public.reserve_weekly_feature_usage_for_user(
    NEW.user_id,
    'notes_created'::feature_key,
    1,
    v_key,
    jsonb_build_object('noteId', NEW.id, 'sourceProvider', NEW.source_provider)
  );

  IF NOT COALESCE((v_decision ->> 'allowed')::boolean, false) THEN
    PERFORM public.raise_weekly_usage_limit(v_decision);
  END IF;
  NEW.usage_reservation_id := (v_decision ->> 'reservationId')::uuid;
  RETURN NEW;
END;
$$;

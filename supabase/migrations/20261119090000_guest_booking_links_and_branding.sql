-- Guest booking links and booking-page branding (BKL-001..BKL-007 in
-- docs/spec/calendar-scheduling.md section 5.4).
--
-- * booking_link_reservations.visitor_note stores the guest's optional note.
-- * reserve_booking_link_slot() serialises reservations per link owner with a
--   transaction advisory lock and refuses any slot that overlaps another
--   confirmed reservation on ANY of the owner's links, so two concurrent guests
--   (or two links with different durations) cannot double-book the owner.
-- * booking_link_reservations.event_linked_at records that a reservation was
--   linked to its owner event. event_id is ON DELETE SET NULL, so a confirmed
--   reservation with event_linked_at set and event_id NULL is one whose event
--   the owner deleted: it no longer holds time on any link, matching the
--   pre-2.9 behaviour where only the owner's events blocked other links. A
--   NULL event_id with no event_linked_at is a booking still in flight and
--   keeps holding its time.
-- * booking_link_rate_limit_events + consume_booking_link_budget() give the
--   public booking routes a deployment-wide per-IP and per-link budget. Only
--   HMAC digests are stored, never the IP or slug.
-- * booking_page_branding holds an owner's logo, background image (re-encoded
--   WebP data URLs, same storage pattern as user_appearance) and background
--   colour. Owners read/write their own row through RLS; guests only ever see
--   it through server routes that use the service role with an explicit owner
--   filter and the paid-tier gate (canCustomizeBookingPage).
--
-- Additive and idempotent: IF NOT EXISTS / OR REPLACE / DROP POLICY IF EXISTS.

ALTER TABLE public.booking_link_reservations
  ADD COLUMN IF NOT EXISTS visitor_note text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'booking_link_reservations_visitor_note_length'
       AND conrelid = 'public.booking_link_reservations'::regclass
  ) THEN
    ALTER TABLE public.booking_link_reservations
      ADD CONSTRAINT booking_link_reservations_visitor_note_length
      CHECK (visitor_note IS NULL OR char_length(visitor_note) <= 1000);
  END IF;
END $$;

ALTER TABLE public.booking_link_reservations
  ADD COLUMN IF NOT EXISTS event_linked_at timestamptz;

CREATE OR REPLACE FUNCTION public.booking_link_reservations_mark_event_linked()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.event_id IS NOT NULL AND NEW.event_linked_at IS NULL THEN
    NEW.event_linked_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.booking_link_reservations_mark_event_linked() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS booking_link_reservations_mark_event_linked ON public.booking_link_reservations;
CREATE TRIGGER booking_link_reservations_mark_event_linked
  BEFORE INSERT OR UPDATE OF event_id ON public.booking_link_reservations
  FOR EACH ROW EXECUTE FUNCTION public.booking_link_reservations_mark_event_linked();

-- Backfill: rows that already carry an event were linked; confirmed rows older
-- than an hour with no event are either deleted-event bookings or leftovers
-- of a failed booking, and neither should hold time. Re-running only touches
-- rows that are still unmarked.
UPDATE public.booking_link_reservations
   SET event_linked_at = created_at
 WHERE event_linked_at IS NULL
   AND (event_id IS NOT NULL OR created_at < now() - interval '1 hour');

CREATE INDEX IF NOT EXISTS booking_link_reservations_confirmed_window_idx
  ON public.booking_link_reservations USING btree (booking_link_id, slot_start, slot_end)
  WHERE (status = 'confirmed');

CREATE OR REPLACE FUNCTION public.reserve_booking_link_slot(
  p_booking_link_id uuid,
  p_slot_start timestamptz,
  p_slot_end timestamptz,
  p_visitor_name text,
  p_visitor_email text,
  p_timezone text,
  p_visitor_note text DEFAULT NULL
)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner uuid;
  v_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_slot_end <= p_slot_start THEN
    RAISE EXCEPTION 'Invalid slot' USING ERRCODE = '22023';
  END IF;

  SELECT owner_user_id INTO v_owner
    FROM public.booking_links
   WHERE id = p_booking_link_id AND is_active;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Booking link unavailable' USING ERRCODE = 'P0002';
  END IF;

  -- One lock per owner: every link of the same owner competes for it.
  PERFORM pg_advisory_xact_lock(hashtextextended('booking-link-owner:' || v_owner::text, 0));

  -- A reservation whose event the owner deleted (event_id cleared by the FK,
  -- event_linked_at set) no longer holds time; lib/bookingLinks/publicLink.ts
  -- (isActiveReservation) applies the same rule to the offered slots.
  IF EXISTS (
    SELECT 1
      FROM public.booking_link_reservations r
      JOIN public.booking_links l ON l.id = r.booking_link_id
     WHERE l.owner_user_id = v_owner
       AND r.status = 'confirmed'
       AND NOT (r.event_id IS NULL AND r.event_linked_at IS NOT NULL)
       AND r.slot_start < p_slot_end
       AND r.slot_end > p_slot_start
  ) THEN
    RETURN NULL;
  END IF;

  -- The unique (booking_link_id, slot_start) key would otherwise keep a freed
  -- start unbookable on its own link. Anything left at this start overlaps the
  -- requested slot, so after the check above it can only be a stale row.
  DELETE FROM public.booking_link_reservations
   WHERE booking_link_id = p_booking_link_id
     AND slot_start = p_slot_start
     AND (status <> 'confirmed' OR (event_id IS NULL AND event_linked_at IS NOT NULL));

  INSERT INTO public.booking_link_reservations
    (booking_link_id, slot_start, slot_end, visitor_name, visitor_email, timezone, visitor_note)
  VALUES
    (p_booking_link_id, p_slot_start, p_slot_end, p_visitor_name, p_visitor_email, p_timezone, NULLIF(p_visitor_note, ''))
  RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION
  WHEN unique_violation THEN
    RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.reserve_booking_link_slot(uuid, timestamptz, timestamptz, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_booking_link_slot(uuid, timestamptz, timestamptz, text, text, text, text) TO service_role;

CREATE TABLE IF NOT EXISTS public.booking_link_rate_limit_events (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  subject_kind text NOT NULL
    CONSTRAINT booking_link_rate_limit_events_subject_kind_check
    CHECK (subject_kind IN ('view_link', 'view_ip', 'book_link', 'book_ip')),
  subject_digest text NOT NULL
    CONSTRAINT booking_link_rate_limit_events_subject_digest_check
    CHECK (subject_digest ~ '^[0-9a-f]{64}$'),
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS booking_link_rate_limit_events_lookup_idx
  ON public.booking_link_rate_limit_events USING btree (subject_kind, subject_digest, occurred_at DESC);

ALTER TABLE public.booking_link_rate_limit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.booking_link_rate_limit_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.booking_link_rate_limit_events TO service_role;

CREATE OR REPLACE FUNCTION public.consume_booking_link_budget(p_action text, p_link_digest text, p_ip_digest text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_window interval;
  v_link_limit integer;
  v_ip_limit integer;
  v_link_count integer;
  v_ip_count integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_link_digest !~ '^[0-9a-f]{64}$' OR p_ip_digest !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid rate-limit digest' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'view' THEN
    v_window := interval '1 minute'; v_link_limit := 600; v_ip_limit := 120;
  ELSIF p_action = 'book' THEN
    v_window := interval '10 minutes'; v_link_limit := 30; v_ip_limit := 10;
  ELSE
    RAISE EXCEPTION 'Invalid rate-limit action' USING ERRCODE = '22023';
  END IF;

  -- Stable lock ordering prevents two concurrent requests from both passing.
  PERFORM pg_advisory_xact_lock(hashtextextended('booking-ip:' || p_action || ':' || p_ip_digest, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('booking-link:' || p_action || ':' || p_link_digest, 0));

  DELETE FROM public.booking_link_rate_limit_events
   WHERE occurred_at < now() - interval '30 minutes';

  SELECT count(*) INTO v_link_count
    FROM public.booking_link_rate_limit_events
   WHERE subject_kind = p_action || '_link'
     AND subject_digest = p_link_digest
     AND occurred_at > now() - v_window;

  SELECT count(*) INTO v_ip_count
    FROM public.booking_link_rate_limit_events
   WHERE subject_kind = p_action || '_ip'
     AND subject_digest = p_ip_digest
     AND occurred_at > now() - v_window;

  IF v_link_count >= v_link_limit OR v_ip_count >= v_ip_limit THEN
    RETURN false;
  END IF;

  INSERT INTO public.booking_link_rate_limit_events(subject_kind, subject_digest)
  VALUES (p_action || '_link', p_link_digest), (p_action || '_ip', p_ip_digest);
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_booking_link_budget(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_booking_link_budget(text, text, text) TO service_role;

CREATE TABLE IF NOT EXISTS public.booking_page_branding (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  logo_data text
    CONSTRAINT booking_page_branding_logo_data_check
    CHECK (logo_data IS NULL OR (char_length(logo_data) <= 400000 AND logo_data ~ '^data:image/webp;base64,[A-Za-z0-9+/]+={0,2}$')),
  background_data text
    CONSTRAINT booking_page_branding_background_data_check
    CHECK (background_data IS NULL OR (char_length(background_data) <= 2800000 AND background_data ~ '^data:image/webp;base64,[A-Za-z0-9+/]+={0,2}$')),
  background_color text
    CONSTRAINT booking_page_branding_background_color_check
    CHECK (background_color IS NULL OR background_color ~ '^#[0-9a-fA-F]{6}$'),
  has_logo boolean GENERATED ALWAYS AS (logo_data IS NOT NULL) STORED,
  has_background boolean GENERATED ALWAYS AS (background_data IS NOT NULL) STORED,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.booking_page_branding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.booking_page_branding FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.booking_page_branding TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.booking_page_branding TO service_role;

DROP POLICY IF EXISTS "owners manage booking page branding" ON public.booking_page_branding;
CREATE POLICY "owners manage booking page branding" ON public.booking_page_branding
  AS PERMISSIVE FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

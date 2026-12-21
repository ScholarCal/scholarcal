-- Make connected-calendar scheduling preferences internally consistent and
-- serialize write-default changes per user/provider. This migration depends on
-- the preference columns introduced by 20260715160000.

-- Hold both preference-bearing relations against concurrent writes for the
-- whole migration transaction. Without this, a sync/settings write can land
-- between normalization and trigger installation and preserve invalid state.
LOCK TABLE public.calendar_integrations, public.external_calendars
  IN SHARE ROW EXCLUSIVE MODE;

-- Newly discovered calendars participate in sync only. Availability and write
-- targeting are deliberate user choices made through the serialized Settings
-- update path, so discovery cannot race an integration revocation into an
-- enabled scheduling preference.
ALTER TABLE public.external_calendars
  ALTER COLUMN use_for_availability SET DEFAULT false;

-- A hidden/disabled calendar cannot remain a destination or availability
-- source. Normalize legacy combinations before installing the trigger.
UPDATE public.external_calendars
SET is_write_default = false,
    use_for_availability = false,
    updated_at = now()
WHERE sync_enabled = false
  AND (is_write_default = true OR use_for_availability = true);

UPDATE public.external_calendars ec
SET is_write_default = CASE
      WHEN ci.provider NOT IN ('google', 'microsoft')
        OR ci.status IS DISTINCT FROM 'active'
        OR ec.is_read_only = true
      THEN false
      ELSE ec.is_write_default
    END,
    use_for_availability = CASE
      WHEN ci.provider NOT IN ('google', 'microsoft')
        OR ci.status IS DISTINCT FROM 'active'
      THEN false
      ELSE ec.use_for_availability
    END,
    updated_at = now()
FROM public.calendar_integrations ci
WHERE ci.id = ec.connection_id
  AND (
    (ec.is_write_default = true AND (
      ci.provider NOT IN ('google', 'microsoft')
      OR ci.status IS DISTINCT FROM 'active'
      OR ec.is_read_only = true
    ))
    OR (ec.use_for_availability = true AND (
      ci.provider NOT IN ('google', 'microsoft')
      OR ci.status IS DISTINCT FROM 'active'
    ))
  );

-- Retain the most recently changed default if legacy/concurrent API calls left
-- more than one default for the same user and provider.
WITH ranked_defaults AS (
  SELECT
    ec.id,
    row_number() OVER (
      PARTITION BY ec.user_id, ci.provider
      ORDER BY ec.updated_at DESC NULLS LAST, ec.id DESC
    ) AS position
  FROM public.external_calendars ec
  JOIN public.calendar_integrations ci ON ci.id = ec.connection_id
  WHERE ec.is_write_default = true
)
UPDATE public.external_calendars ec
SET is_write_default = false,
    updated_at = now()
FROM ranked_defaults ranked
WHERE ec.id = ranked.id
  AND ranked.position > 1;

-- Preference updates and integration lifecycle changes share one transaction
-- lock acquired by a BEFORE STATEMENT trigger. Acquiring it before PostgreSQL
-- locks any target calendar row avoids the row-lock/advisory-lock inversion
-- that can otherwise deadlock two simultaneous default switches. These writes
-- are rare, so global serialization is preferable to a race-prone per-row lock.
CREATE OR REPLACE FUNCTION public.serialize_calendar_preference_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended('scholarcal:calendar-preferences', 0)
  );
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS external_calendars_preferences_serialize
  ON public.external_calendars;
CREATE TRIGGER external_calendars_preferences_serialize
BEFORE UPDATE OF sync_enabled, is_write_default, use_for_availability
ON public.external_calendars
FOR EACH STATEMENT
EXECUTE FUNCTION public.serialize_calendar_preference_writes();

CREATE OR REPLACE FUNCTION public.enforce_external_calendar_preferences()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_provider text;
  v_status text;
BEGIN
  SELECT ci.provider, ci.status
    INTO v_provider, v_status
    FROM public.calendar_integrations ci
   WHERE ci.id = NEW.connection_id
     AND ci.user_id = NEW.user_id;

  IF v_provider IS NULL THEN
    RAISE EXCEPTION 'Calendar integration is unavailable'
      USING ERRCODE = '23503';
  END IF;

  -- Calendar discovery inserts do not select scheduling destinations or
  -- availability sources. A later serialized Settings update opts in.
  IF TG_OP = 'INSERT' THEN
    NEW.is_write_default := false;
    NEW.use_for_availability := false;
  ELSIF NEW.connection_id IS DISTINCT FROM OLD.connection_id THEN
    -- Moving a row between integrations/provider buckets never carries a
    -- scheduling choice across implicitly; the user must reselect it.
    NEW.is_write_default := false;
    NEW.use_for_availability := false;
  END IF;

  -- Provider discovery/upsert paths also pass through this trigger. Coerce
  -- impossible preferences instead of rejecting the entire discovery write
  -- (Canvas/Apple rows historically inherit use_for_availability = true).
  IF NEW.sync_enabled = false
    OR v_provider NOT IN ('google', 'microsoft')
    OR v_status IS DISTINCT FROM 'active' THEN
    NEW.is_write_default := false;
    NEW.use_for_availability := false;
  END IF;

  IF NEW.is_read_only = true THEN
    NEW.is_write_default := false;
  END IF;

  IF TG_OP = 'UPDATE'
    AND NEW.is_write_default = true
    AND NEW.is_write_default IS DISTINCT FROM OLD.is_write_default THEN
    -- The BEFORE STATEMENT guard has already serialized this switch before any
    -- target row was locked. Clear the previous default in this transaction.
    UPDATE public.external_calendars other
       SET is_write_default = false,
           updated_at = now()
      FROM public.calendar_integrations other_integration
     WHERE other.connection_id = other_integration.id
       AND other.user_id = NEW.user_id
       AND other.id <> NEW.id
       AND other.is_write_default = true
       AND other_integration.provider = v_provider;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS external_calendars_preferences_guard
  ON public.external_calendars;
CREATE TRIGGER external_calendars_preferences_guard
BEFORE INSERT OR UPDATE OF
  connection_id,
  sync_enabled,
  is_write_default,
  use_for_availability,
  is_read_only
ON public.external_calendars
FOR EACH ROW
EXECUTE FUNCTION public.enforce_external_calendar_preferences();

REVOKE ALL ON FUNCTION public.enforce_external_calendar_preferences()
  FROM PUBLIC, anon, authenticated;

-- Connection expiry/revocation must not leave a stale destination selected.
-- Returning an integration to active never restores these flags implicitly;
-- the user must deliberately reselect the calendar in settings.
CREATE OR REPLACE FUNCTION public.clear_inactive_calendar_preferences()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.provider IS DISTINCT FROM OLD.provider
    OR NEW.provider NOT IN ('google', 'microsoft')
    OR NEW.status IS DISTINCT FROM 'active' THEN
    UPDATE public.external_calendars
       SET is_write_default = false,
           use_for_availability = false,
           updated_at = now()
     WHERE connection_id = NEW.id
       AND (is_write_default = true OR use_for_availability = true);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS calendar_integrations_preferences_serialize
  ON public.calendar_integrations;
CREATE TRIGGER calendar_integrations_preferences_serialize
BEFORE UPDATE OF provider, status
ON public.calendar_integrations
FOR EACH STATEMENT
EXECUTE FUNCTION public.serialize_calendar_preference_writes();

DROP TRIGGER IF EXISTS calendar_integrations_preferences_guard
  ON public.calendar_integrations;
CREATE TRIGGER calendar_integrations_preferences_guard
AFTER UPDATE OF provider, status
ON public.calendar_integrations
FOR EACH ROW
EXECUTE FUNCTION public.clear_inactive_calendar_preferences();

REVOKE ALL ON FUNCTION public.clear_inactive_calendar_preferences()
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.serialize_calendar_preference_writes()
  FROM PUBLIC, anon, authenticated;

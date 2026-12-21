-- Remove Canvas course calendars left behind by an older external_id scheme.
--
-- Canvas course calendars were once keyed by the bare course id ("193554") and
-- are now keyed by context code ("course_193554"). lib/integrations/canvas.ts
-- writes only the prefixed form, so the bare rows are orphans: they cannot be
-- refreshed, they never receive events, and they exist only to duplicate every
-- course in the user's calendar settings list.
--
-- Scope is deliberately narrow. Only rows that are all of:
--   * on a Canvas connection,
--   * keyed by a bare numeric external_id, and
--   * referenced by no external_events row
-- are removed. A row that somehow still holds events is left alone rather than
-- taking its events with it.
--
-- Idempotent: re-running deletes nothing because the rows are already gone.

DELETE FROM public.external_calendars ec
USING public.calendar_integrations ci
WHERE ci.id = ec.connection_id
  AND ci.provider = 'canvas'
  AND ec.external_id ~ '^[0-9]+$'
  AND NOT EXISTS (
    SELECT 1
    FROM public.external_events ee
    WHERE ee.user_id = ec.user_id
      AND ee.external_calendar_id = ec.external_id
  );

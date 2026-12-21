-- A provider calendar can be shared by multiple ScholarCal users. Provider,
-- calendar, and event IDs therefore identify an event only within a user's
-- cache, not globally across every account.

CREATE UNIQUE INDEX IF NOT EXISTS external_events_user_provider_calendar_event_uidx
  ON public.external_events (user_id, provider, external_calendar_id, external_event_id);

-- Drop the legacy table-level UNIQUE constraint by its columns rather than its
-- generated name. PostgreSQL shortens generated identifiers differently across
-- versions when they exceed NAMEDATALEN.
DO $$
DECLARE
  legacy_constraint RECORD;
BEGIN
  FOR legacy_constraint IN
    SELECT constraint_row.conname
    FROM pg_constraint AS constraint_row
    JOIN pg_class AS table_row
      ON table_row.oid = constraint_row.conrelid
    JOIN pg_namespace AS schema_row
      ON schema_row.oid = table_row.relnamespace
    WHERE schema_row.nspname = 'public'
      AND table_row.relname = 'external_events'
      AND constraint_row.contype = 'u'
      AND (
        SELECT array_agg(attribute_row.attname ORDER BY key_column.ordinality)
        FROM unnest(constraint_row.conkey) WITH ORDINALITY AS key_column(attnum, ordinality)
        JOIN pg_attribute AS attribute_row
          ON attribute_row.attrelid = constraint_row.conrelid
         AND attribute_row.attnum = key_column.attnum
      ) = ARRAY['provider', 'external_calendar_id', 'external_event_id']::name[]
  LOOP
    EXECUTE format(
      'ALTER TABLE public.external_events DROP CONSTRAINT %I',
      legacy_constraint.conname
    );
  END LOOP;
END
$$;

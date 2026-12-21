-- Run against an empty disposable database with psql -v ON_ERROR_STOP=1 -f this-file.
BEGIN;
CREATE TABLE public.user_events (
  user_id uuid, title text, description text, start_time timestamptz, end_time timestamptz,
  status text, created_at timestamptz, updated_at timestamptz, recurrence_rule text,
  parent_event_id uuid, is_recurring boolean, location text, reminder_time timestamptz,
  color text, all_day boolean
);

-- A new preview has no legacy events table. This must succeed without data changes.
\ir ../migrations_archive/20250717000134_curly_flower.sql
DO $$ BEGIN
  ASSERT (SELECT count(*) = 0 FROM public.user_events), 'Fresh database must remain empty';
END $$;

CREATE TABLE public.events (
  created_by uuid, title text, description text, start_time timestamptz, end_time timestamptz,
  status text, created_at timestamptz, updated_at timestamptz
);
INSERT INTO public.events VALUES (
  '11111111-1111-4111-8111-111111111111', 'Legacy meeting', 'Keep me',
  '2026-10-12T14:00Z', '2026-10-12T15:00Z', 'confirmed', now(), now()
);

-- Existing installations still import data; repeating must not duplicate it.
\ir ../migrations_archive/20250717000134_curly_flower.sql
\ir ../migrations_archive/20250717000134_curly_flower.sql
DO $$ BEGIN
  ASSERT (SELECT count(*) = 1 FROM public.user_events), 'Import must be idempotent';
  ASSERT (SELECT description = 'Keep me' AND user_id = '11111111-1111-4111-8111-111111111111'
          FROM public.user_events), 'Import must preserve content and owner';
  ASSERT (SELECT count(*) = 1 FROM public.events), 'Legacy source must be preserved';
END $$;
ROLLBACK;

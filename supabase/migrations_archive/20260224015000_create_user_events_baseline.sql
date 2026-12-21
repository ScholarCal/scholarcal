-- Ensure user_events exists for unified events API and proposal/commit flows

CREATE TABLE IF NOT EXISTS public.user_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed',
  source TEXT,
  commitment_state TEXT,
  reminder_time TIMESTAMPTZ,
  reminder_schedule TEXT,
  reminded_at TIMESTAMPTZ,
  recurrence_rule TEXT,
  parent_event_id UUID REFERENCES public.user_events(id) ON DELETE SET NULL,
  is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_user_events_user_time
  ON public.user_events (user_id, start_time);

CREATE INDEX IF NOT EXISTS idx_user_events_status
  ON public.user_events (status);

ALTER TABLE public.user_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_events'
      AND policyname = 'user_events_select_own'
  ) THEN
    CREATE POLICY user_events_select_own
      ON public.user_events
      FOR SELECT
      USING (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_events'
      AND policyname = 'user_events_insert_own'
  ) THEN
    CREATE POLICY user_events_insert_own
      ON public.user_events
      FOR INSERT
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_events'
      AND policyname = 'user_events_update_own'
  ) THEN
    CREATE POLICY user_events_update_own
      ON public.user_events
      FOR UPDATE
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_events'
      AND policyname = 'user_events_delete_own'
  ) THEN
    CREATE POLICY user_events_delete_own
      ON public.user_events
      FOR DELETE
      USING (auth.uid() = user_id);
  END IF;
END $$;

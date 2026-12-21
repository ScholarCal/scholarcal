DROP POLICY IF EXISTS user_events_select_own ON public.user_events;
DROP POLICY IF EXISTS user_events_insert_own ON public.user_events;
DROP POLICY IF EXISTS user_events_update_own ON public.user_events;
DROP POLICY IF EXISTS user_events_delete_own ON public.user_events;

CREATE POLICY user_events_select_accessible
  ON public.user_events
  FOR SELECT
  USING (
    auth.uid() = user_id
    OR (
      shared_calendar_id IS NOT NULL
      AND shared_calendar_id IN (
        SELECT calendar_id
        FROM public.shared_calendar_members
        WHERE user_id = auth.uid()
          AND accepted_at IS NOT NULL
      )
    )
  );

CREATE POLICY user_events_insert_accessible
  ON public.user_events
  FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    AND (
      shared_calendar_id IS NULL
      OR shared_calendar_id IN (
        SELECT calendar_id
        FROM public.shared_calendar_members
        WHERE user_id = auth.uid()
          AND accepted_at IS NOT NULL
          AND role IN ('owner', 'editor')
      )
    )
  );

CREATE POLICY user_events_update_accessible
  ON public.user_events
  FOR UPDATE
  USING (
    (
      auth.uid() = user_id
      AND shared_calendar_id IS NULL
    )
    OR (
      shared_calendar_id IS NOT NULL
      AND shared_calendar_id IN (
        SELECT calendar_id
        FROM public.shared_calendar_members
        WHERE user_id = auth.uid()
          AND accepted_at IS NOT NULL
          AND role IN ('owner', 'editor')
      )
    )
  )
  WITH CHECK (
    (
      auth.uid() = user_id
      AND shared_calendar_id IS NULL
    )
    OR (
      shared_calendar_id IS NOT NULL
      AND shared_calendar_id IN (
        SELECT calendar_id
        FROM public.shared_calendar_members
        WHERE user_id = auth.uid()
          AND accepted_at IS NOT NULL
          AND role IN ('owner', 'editor')
      )
    )
  );

CREATE POLICY user_events_delete_accessible
  ON public.user_events
  FOR DELETE
  USING (
    (
      auth.uid() = user_id
      AND shared_calendar_id IS NULL
    )
    OR (
      shared_calendar_id IS NOT NULL
      AND shared_calendar_id IN (
        SELECT calendar_id
        FROM public.shared_calendar_members
        WHERE user_id = auth.uid()
          AND accepted_at IS NOT NULL
          AND role IN ('owner', 'editor')
      )
    )
  );

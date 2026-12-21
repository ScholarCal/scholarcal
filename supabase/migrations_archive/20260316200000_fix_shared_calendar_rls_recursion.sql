/*
  Fix infinite recursion in shared_calendar_members RLS policies.

  Root cause: user_events policies query shared_calendar_members,
  whose own RLS policies query shared_calendars, whose RLS policies
  query shared_calendar_members again → infinite loop.

  Fix: SECURITY DEFINER helper functions that bypass RLS for the
  membership lookups used in user_events policies.
*/

-- Helper: check if a user is an accepted member of a shared calendar
CREATE OR REPLACE FUNCTION public.is_shared_calendar_member(
  p_user_id UUID,
  p_calendar_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.shared_calendar_members
    WHERE user_id = p_user_id
      AND calendar_id = p_calendar_id
      AND accepted_at IS NOT NULL
  );
$$;

-- Helper: check if a user is an owner or editor of a shared calendar
CREATE OR REPLACE FUNCTION public.is_shared_calendar_editor(
  p_user_id UUID,
  p_calendar_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.shared_calendar_members
    WHERE user_id = p_user_id
      AND calendar_id = p_calendar_id
      AND accepted_at IS NOT NULL
      AND role IN ('owner', 'editor')
  );
$$;

-- Restrict these to authenticated users only
REVOKE ALL ON FUNCTION public.is_shared_calendar_member(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_shared_calendar_member(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_shared_calendar_member(UUID, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.is_shared_calendar_editor(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_shared_calendar_editor(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_shared_calendar_editor(UUID, UUID) TO service_role;

-- Now replace the recursive user_events policies

DROP POLICY IF EXISTS user_events_select_accessible ON public.user_events;
DROP POLICY IF EXISTS user_events_insert_accessible ON public.user_events;
DROP POLICY IF EXISTS user_events_update_accessible ON public.user_events;
DROP POLICY IF EXISTS user_events_delete_accessible ON public.user_events;

CREATE POLICY user_events_select_accessible
  ON public.user_events
  FOR SELECT
  USING (
    auth.uid() = user_id
    OR (
      shared_calendar_id IS NOT NULL
      AND public.is_shared_calendar_member(auth.uid(), shared_calendar_id)
    )
  );

CREATE POLICY user_events_insert_accessible
  ON public.user_events
  FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    AND (
      shared_calendar_id IS NULL
      OR public.is_shared_calendar_editor(auth.uid(), shared_calendar_id)
    )
  );

CREATE POLICY user_events_update_accessible
  ON public.user_events
  FOR UPDATE
  USING (
    (auth.uid() = user_id AND shared_calendar_id IS NULL)
    OR (
      shared_calendar_id IS NOT NULL
      AND public.is_shared_calendar_editor(auth.uid(), shared_calendar_id)
    )
  )
  WITH CHECK (
    (auth.uid() = user_id AND shared_calendar_id IS NULL)
    OR (
      shared_calendar_id IS NOT NULL
      AND public.is_shared_calendar_editor(auth.uid(), shared_calendar_id)
    )
  );

CREATE POLICY user_events_delete_accessible
  ON public.user_events
  FOR DELETE
  USING (
    (auth.uid() = user_id AND shared_calendar_id IS NULL)
    OR (
      shared_calendar_id IS NOT NULL
      AND public.is_shared_calendar_editor(auth.uid(), shared_calendar_id)
    )
  );

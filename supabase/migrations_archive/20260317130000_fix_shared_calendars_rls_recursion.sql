/*
  Fix infinite recursion between shared_calendars and shared_calendar_members RLS policies.

  Root cause:
    - shared_calendars_member_read queries shared_calendar_members (has RLS)
    - shared_calendar_members_owner queries shared_calendars (has RLS)
    - → infinite loop

  Fix: Replace both circular policies with SECURITY DEFINER function calls
  that bypass RLS for the cross-table lookups.
*/

-- Helper: check if a user owns a shared calendar (bypasses RLS)
CREATE OR REPLACE FUNCTION public.is_shared_calendar_owner(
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
    FROM public.shared_calendars
    WHERE id = p_calendar_id
      AND owner_id = p_user_id
  );
$$;

REVOKE ALL ON FUNCTION public.is_shared_calendar_owner(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_shared_calendar_owner(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_shared_calendar_owner(UUID, UUID) TO service_role;

-- Drop the circular policies
DROP POLICY IF EXISTS shared_calendars_member_read ON public.shared_calendars;
DROP POLICY IF EXISTS shared_calendar_members_owner ON public.shared_calendar_members;

-- Recreate shared_calendars_member_read using the existing SECURITY DEFINER function
-- (is_shared_calendar_member was created in 20260316200000)
CREATE POLICY shared_calendars_member_read ON public.shared_calendars
  FOR SELECT USING (
    public.is_shared_calendar_member(auth.uid(), id)
  );

-- Recreate shared_calendar_members_owner using the new SECURITY DEFINER function
CREATE POLICY shared_calendar_members_owner ON public.shared_calendar_members
  USING (
    public.is_shared_calendar_owner(auth.uid(), calendar_id)
  );

-- Roster for a shared calendar: who actually has access, and who is still pending.
--
-- Motivated by a real incident. An invite link was accepted through Sign in with
-- Apple using Hide My Email, which minted a fresh account on a private relay
-- address. That account took the editor seat while the intended person's real
-- account was never added, and the only symptom was "I cannot see the calendar".
-- Nothing in the product could show who had actually accepted, so a five second
-- check took a database session instead.
--
-- Why a SECURITY DEFINER function rather than a view or a direct select:
--   * RLS on shared_calendar_members deliberately shows a non-owner only their
--     own row, so a member cannot enumerate co-members by querying the table.
--   * Member identity lives in auth.users, which the `authenticated` role cannot
--     read at all.
-- Both are correct defaults. This function is the one narrow, authorized hole:
-- it verifies the caller belongs to the calendar before returning anything, and
-- returns only identity, role and acceptance state.

CREATE OR REPLACE FUNCTION public.get_shared_calendar_members(p_calendar_id uuid)
RETURNS TABLE(
  member_kind text,        -- 'member' | 'invitation'
  user_id uuid,
  email text,
  role text,
  is_owner boolean,
  accepted_at timestamptz,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_owner_id uuid;
  v_is_member boolean;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT sc.owner_id INTO v_owner_id
  FROM public.shared_calendars sc
  WHERE sc.id = p_calendar_id;

  IF v_owner_id IS NULL THEN
    -- Same error for "does not exist" and "not yours", so this cannot be used to
    -- probe which calendar ids are real.
    RAISE EXCEPTION 'Calendar not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.shared_calendar_members scm
    WHERE scm.calendar_id = p_calendar_id AND scm.user_id = v_actor
  ) INTO v_is_member;

  IF NOT v_is_member AND v_owner_id <> v_actor THEN
    RAISE EXCEPTION 'Calendar not found' USING ERRCODE = 'P0002';
  END IF;

  -- Accepted members are visible to every member. Knowing who can read and write
  -- a calendar you are on is not optional information.
  RETURN QUERY
  SELECT
    'member'::text,
    scm.user_id,
    u.email::text,
    scm.role::text,
    (scm.user_id = v_owner_id),
    scm.accepted_at,
    NULL::timestamptz
  FROM public.shared_calendar_members scm
  JOIN auth.users u ON u.id = scm.user_id
  WHERE scm.calendar_id = p_calendar_id
  ORDER BY (scm.user_id = v_owner_id) DESC, scm.created_at;

  -- Outstanding invitations name a third party who has not yet chosen to join,
  -- so they are shown to the owner only. The owner is also the person who needs
  -- them, since spotting "I invited X but Y accepted" is the point.
  IF v_owner_id = v_actor THEN
    RETURN QUERY
    SELECT
      'invitation'::text,
      NULL::uuid,
      sci.invited_email::text,
      sci.role::text,
      false,
      NULL::timestamptz,
      sci.expires_at
    FROM public.shared_calendar_invitations sci
    WHERE sci.calendar_id = p_calendar_id
      AND sci.consumed_at IS NULL
      AND sci.declined_at IS NULL
      AND sci.expires_at > now()
    ORDER BY sci.created_at;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_shared_calendar_members(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_calendar_members(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.get_shared_calendar_members(uuid) IS
  'Roster for a shared calendar. Authorizes the caller as a member first. Accepted members are visible to all members; pending invitations to the owner only.';

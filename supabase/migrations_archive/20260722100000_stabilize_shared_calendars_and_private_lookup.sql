-- Shared-calendar schema parity, atomic ownership, secure one-time invitations,
-- and a deployment-wide contact lookup budget.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Some production projects predate the migration ledger entry that defines
-- this private bridge. Keep it here as an idempotent compatibility repair;
-- browser roles never receive execute permission.
CREATE OR REPLACE FUNCTION public.get_supabase_user_id_by_email(p_email text)
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = auth, public
AS $$
  SELECT id FROM auth.users WHERE lower(email) = lower(trim(p_email)) LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_supabase_user_id_by_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_supabase_user_id_by_email(text) TO service_role;

ALTER TABLE public.shared_calendars
  ADD COLUMN IF NOT EXISTS calendar_type text NOT NULL DEFAULT 'collaborative',
  ADD COLUMN IF NOT EXISTS default_member_visibility boolean NOT NULL DEFAULT false;

ALTER TABLE public.shared_calendar_members
  ADD COLUMN IF NOT EXISTS can_view_owner_calendar boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.shared_calendars'::regclass
      AND conname = 'shared_calendars_calendar_type_check'
  ) THEN
    ALTER TABLE public.shared_calendars
      ADD CONSTRAINT shared_calendars_calendar_type_check
      CHECK (calendar_type IN ('personal', 'collaborative', 'work'));
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.shared_calendar_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_id uuid NOT NULL REFERENCES public.shared_calendars(id) ON DELETE CASCADE,
  inviter_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  invited_email text,
  role text NOT NULL DEFAULT 'viewer' CHECK (role IN ('editor', 'viewer')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  consumed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  declined_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (invited_email IS NULL OR invited_email = lower(trim(invited_email))),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS shared_calendar_invitations_calendar_idx
  ON public.shared_calendar_invitations(calendar_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS shared_calendar_invitations_pending_email_unique
  ON public.shared_calendar_invitations(calendar_id, invited_email)
  WHERE invited_email IS NOT NULL AND consumed_at IS NULL AND declined_at IS NULL;

ALTER TABLE public.shared_calendar_invitations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS shared_calendar_invitations_owner_read ON public.shared_calendar_invitations;
CREATE POLICY shared_calendar_invitations_owner_read
  ON public.shared_calendar_invitations
  FOR SELECT
  USING (public.is_shared_calendar_owner(auth.uid(), calendar_id));

CREATE OR REPLACE FUNCTION public.create_shared_calendar(
  p_name text,
  p_color text DEFAULT '#6366f1',
  p_description text DEFAULT NULL,
  p_calendar_type text DEFAULT 'collaborative',
  p_default_member_visibility boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_calendar public.shared_calendars%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF NULLIF(trim(p_name), '') IS NULL OR char_length(trim(p_name)) > 100 THEN
    RAISE EXCEPTION 'Calendar name must be between 1 and 100 characters' USING ERRCODE = '22023';
  END IF;
  IF p_color !~ '^#[0-9a-fA-F]{3,8}$' THEN
    RAISE EXCEPTION 'Invalid calendar color' USING ERRCODE = '22023';
  END IF;
  IF p_calendar_type NOT IN ('personal', 'collaborative', 'work') THEN
    RAISE EXCEPTION 'Invalid calendar type' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.shared_calendars (
    name, owner_id, color, description, calendar_type, default_member_visibility
  ) VALUES (
    trim(p_name), v_user_id, p_color, NULLIF(trim(p_description), ''),
    p_calendar_type, COALESCE(p_default_member_visibility, false)
  )
  RETURNING * INTO v_calendar;

  INSERT INTO public.shared_calendar_members (
    calendar_id, user_id, role, accepted_at, can_view_owner_calendar
  ) VALUES (
    v_calendar.id, v_user_id, 'owner', now(), true
  )
  ON CONFLICT (calendar_id, user_id) DO UPDATE SET
    role = 'owner',
    accepted_at = COALESCE(public.shared_calendar_members.accepted_at, EXCLUDED.accepted_at),
    can_view_owner_calendar = true;

  RETURN to_jsonb(v_calendar);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_shared_calendar_invitation(
  p_calendar_id uuid,
  p_role text DEFAULT 'viewer',
  p_invited_email text DEFAULT NULL,
  p_expires_at timestamptz DEFAULT (now() + interval '7 days')
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_email text := NULLIF(lower(trim(p_invited_email)), '');
  v_token text := encode(gen_random_bytes(32), 'hex');
  v_invitation public.shared_calendar_invitations%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF NOT public.is_shared_calendar_owner(v_user_id, p_calendar_id) THEN
    RAISE EXCEPTION 'Only the calendar owner may create invitations' USING ERRCODE = '42501';
  END IF;
  IF p_role NOT IN ('editor', 'viewer') THEN
    RAISE EXCEPTION 'Invitation role must be editor or viewer' USING ERRCODE = '22023';
  END IF;
  IF p_expires_at <= now() OR p_expires_at > now() + interval '30 days' THEN
    RAISE EXCEPTION 'Invitation expiry must be within the next 30 days' USING ERRCODE = '22023';
  END IF;

  IF v_email IS NOT NULL THEN
    UPDATE public.shared_calendar_invitations
    SET declined_at = now()
    WHERE calendar_id = p_calendar_id
      AND invited_email = v_email
      AND consumed_at IS NULL
      AND declined_at IS NULL
      AND expires_at <= now();

    IF EXISTS (
      SELECT 1 FROM auth.users
      WHERE id = v_user_id AND lower(email) = v_email
    ) THEN
      RAISE EXCEPTION 'You are already the owner of this calendar' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO public.shared_calendar_invitations (
    calendar_id, inviter_user_id, invited_email, role, token_hash, expires_at
  ) VALUES (
    p_calendar_id, v_user_id, v_email, p_role,
    encode(digest(v_token, 'sha256'), 'hex'), p_expires_at
  )
  RETURNING * INTO v_invitation;

  RETURN jsonb_build_object(
    'id', v_invitation.id,
    'calendar_id', v_invitation.calendar_id,
    'invited_email', v_invitation.invited_email,
    'role', v_invitation.role,
    'token', v_token,
    'expires_at', v_invitation.expires_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_shared_calendar_invitation(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
STABLE
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_email text;
  v_invitation public.shared_calendar_invitations%ROWTYPE;
  v_calendar public.shared_calendars%ROWTYPE;
  v_owner_name text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  SELECT lower(email) INTO v_user_email FROM auth.users WHERE id = v_user_id;

  SELECT * INTO v_invitation
  FROM public.shared_calendar_invitations
  WHERE token_hash = encode(digest(p_token, 'sha256'), 'hex');

  IF NOT FOUND OR v_invitation.declined_at IS NOT NULL OR v_invitation.expires_at <= now() THEN
    RAISE EXCEPTION 'Invitation is invalid or expired' USING ERRCODE = 'P0002';
  END IF;
  IF v_invitation.consumed_at IS NOT NULL AND v_invitation.consumed_by <> v_user_id THEN
    RAISE EXCEPTION 'Invitation has already been used' USING ERRCODE = '23505';
  END IF;
  IF v_invitation.invited_email IS NOT NULL AND v_invitation.invited_email <> v_user_email THEN
    RAISE EXCEPTION 'Invitation belongs to a different email address' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_calendar FROM public.shared_calendars WHERE id = v_invitation.calendar_id;
  SELECT COALESCE(
    NULLIF(trim(raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(trim(raw_user_meta_data ->> 'name'), ''),
    NULLIF(split_part(email, '@', 1), ''),
    'Another ScholarCal User'
  ) INTO v_owner_name
  FROM auth.users
  WHERE id = v_calendar.owner_id;

  RETURN jsonb_build_object(
    'id', v_invitation.id,
    'calendar_id', v_calendar.id,
    'calendar_name', v_calendar.name,
    'calendar_color', v_calendar.color,
    'owner_name', COALESCE(v_owner_name, 'Another ScholarCal User'),
    'role', v_invitation.role,
    'expires_at', v_invitation.expires_at,
    'accepted', v_invitation.consumed_by = v_user_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_shared_calendar_invitation(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_email text;
  v_invitation public.shared_calendar_invitations%ROWTYPE;
  v_membership public.shared_calendar_members%ROWTYPE;
  v_default_visibility boolean := false;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  SELECT lower(email) INTO v_user_email FROM auth.users WHERE id = v_user_id;

  SELECT * INTO v_invitation
  FROM public.shared_calendar_invitations
  WHERE token_hash = encode(digest(p_token, 'sha256'), 'hex')
  FOR UPDATE;

  IF NOT FOUND OR v_invitation.declined_at IS NOT NULL OR v_invitation.expires_at <= now() THEN
    RAISE EXCEPTION 'Invitation is invalid or expired' USING ERRCODE = 'P0002';
  END IF;
  IF v_invitation.consumed_at IS NOT NULL THEN
    IF v_invitation.consumed_by <> v_user_id THEN
      RAISE EXCEPTION 'Invitation has already been used' USING ERRCODE = '23505';
    END IF;
    SELECT * INTO v_membership
    FROM public.shared_calendar_members
    WHERE calendar_id = v_invitation.calendar_id AND user_id = v_user_id;
    RETURN jsonb_build_object('membership', to_jsonb(v_membership), 'idempotent', true);
  END IF;
  IF v_invitation.invited_email IS NOT NULL AND v_invitation.invited_email <> v_user_email THEN
    RAISE EXCEPTION 'Invitation belongs to a different email address' USING ERRCODE = '42501';
  END IF;

  SELECT default_member_visibility INTO v_default_visibility
  FROM public.shared_calendars WHERE id = v_invitation.calendar_id;

  INSERT INTO public.shared_calendar_members (
    calendar_id, user_id, role, invited_email, accepted_at, can_view_owner_calendar
  ) VALUES (
    v_invitation.calendar_id, v_user_id, v_invitation.role,
    v_invitation.invited_email, now(), COALESCE(v_default_visibility, false)
  )
  ON CONFLICT (calendar_id, user_id) DO UPDATE SET
    role = CASE
      WHEN public.shared_calendar_members.role = 'owner' THEN 'owner'
      ELSE EXCLUDED.role
    END,
    accepted_at = COALESCE(public.shared_calendar_members.accepted_at, EXCLUDED.accepted_at),
    can_view_owner_calendar = CASE
      WHEN public.shared_calendar_members.role = 'owner' THEN true
      ELSE EXCLUDED.can_view_owner_calendar
    END
  RETURNING * INTO v_membership;

  UPDATE public.shared_calendar_invitations
  SET consumed_at = now(), consumed_by = v_user_id
  WHERE id = v_invitation.id;

  RETURN jsonb_build_object('membership', to_jsonb(v_membership), 'idempotent', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.decline_shared_calendar_invitation(p_token text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_email text;
  v_invitation public.shared_calendar_invitations%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  SELECT lower(email) INTO v_user_email FROM auth.users WHERE id = v_user_id;
  SELECT * INTO v_invitation
  FROM public.shared_calendar_invitations
  WHERE token_hash = encode(digest(p_token, 'sha256'), 'hex')
  FOR UPDATE;

  IF NOT FOUND OR v_invitation.expires_at <= now() THEN
    RAISE EXCEPTION 'Invitation is invalid or expired' USING ERRCODE = 'P0002';
  END IF;
  IF v_invitation.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Accepted invitations cannot be declined' USING ERRCODE = '23505';
  END IF;
  IF v_invitation.invited_email IS NOT NULL AND v_invitation.invited_email <> v_user_email THEN
    RAISE EXCEPTION 'Invitation belongs to a different email address' USING ERRCODE = '42501';
  END IF;

  UPDATE public.shared_calendar_invitations SET declined_at = now()
  WHERE id = v_invitation.id AND declined_at IS NULL;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.create_shared_calendar(text, text, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_shared_calendar_invitation(uuid, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_shared_calendar_invitation(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.accept_shared_calendar_invitation(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.decline_shared_calendar_invitation(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_shared_calendar(text, text, text, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_shared_calendar_invitation(uuid, text, text, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_shared_calendar_invitation(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.accept_shared_calendar_invitation(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.decline_shared_calendar_invitation(text) TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.contact_lookup_rate_limits (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0)
);

ALTER TABLE public.contact_lookup_rate_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.consume_contact_lookup_budget()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_count integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  INSERT INTO public.contact_lookup_rate_limits(user_id, window_started_at, request_count)
  VALUES (v_user_id, now(), 1)
  ON CONFLICT (user_id) DO UPDATE SET
    window_started_at = CASE
      WHEN public.contact_lookup_rate_limits.window_started_at <= now() - interval '60 seconds'
        THEN now()
      ELSE public.contact_lookup_rate_limits.window_started_at
    END,
    request_count = CASE
      WHEN public.contact_lookup_rate_limits.window_started_at <= now() - interval '60 seconds'
        THEN 1
      ELSE public.contact_lookup_rate_limits.request_count + 1
    END
  RETURNING request_count INTO v_count;

  RETURN v_count <= 8;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_contact_lookup_budget() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_contact_lookup_budget() TO authenticated;

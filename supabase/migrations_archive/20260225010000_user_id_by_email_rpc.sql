/*
  # RPC: get_supabase_user_id_by_email

  Used by the NextAuth JWT callback to resolve the Supabase UUID for a
  Google-signed-in user. NextAuth's token.sub is Google's own numeric ID, not
  a Supabase UUID — this function bridges the two by looking up auth.users
  by email address.

  Security:
  - SECURITY DEFINER allows access to auth.users (internal schema).
  - search_path pinned to prevent search-path injection.
  - REVOKE from PUBLIC, GRANT to service_role only — never callable from the browser.
*/

CREATE OR REPLACE FUNCTION public.get_supabase_user_id_by_email(p_email TEXT)
RETURNS UUID
LANGUAGE SQL
SECURITY DEFINER
SET search_path = auth, public
AS $$
  SELECT id FROM auth.users WHERE email = p_email LIMIT 1;
$$;

-- Only service_role (backend) can call this — browser/anon cannot
REVOKE ALL ON FUNCTION public.get_supabase_user_id_by_email(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_supabase_user_id_by_email(TEXT) TO service_role;

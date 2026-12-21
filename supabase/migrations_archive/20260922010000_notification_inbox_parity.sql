-- Email-bound invitations are addressable from a signed-in inbox without
-- exposing/reconstructing bearer link tokens. Shared link invitations remain link-only.
CREATE OR REPLACE FUNCTION public.pending_shared_calendar_invitations()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT COALESCE(jsonb_agg(jsonb_build_object(
   'id', i.id, 'calendar_id', i.calendar_id, 'calendar_name', c.name,
   'owner_name', COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', 'Calendar owner'),
   'role', i.role
 ) ORDER BY i.created_at DESC), '[]'::jsonb)
 FROM public.shared_calendar_invitations i
 JOIN public.shared_calendars c ON c.id = i.calendar_id
 JOIN auth.users u ON u.id = i.inviter_user_id
 WHERE i.invited_email = (SELECT lower(email) FROM auth.users WHERE id = auth.uid())
 AND i.consumed_at IS NULL AND i.declined_at IS NULL AND i.expires_at > now();
$$;

CREATE OR REPLACE FUNCTION public.respond_shared_calendar_inbox(p_invitation_id uuid, p_decision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
 v_user_id uuid := auth.uid();
 v_email text;
 v_inv public.shared_calendar_invitations%ROWTYPE;
 v_visibility boolean;
BEGIN
 IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000'; END IF;
 IF p_decision NOT IN ('accept', 'decline') THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE = '22023'; END IF;
 SELECT lower(email) INTO v_email FROM auth.users WHERE id = v_user_id;
 SELECT * INTO v_inv FROM public.shared_calendar_invitations
 WHERE id = p_invitation_id AND invited_email = v_email FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found' USING ERRCODE = 'P0002'; END IF;
 IF v_inv.consumed_at IS NOT NULL THEN
   IF v_inv.consumed_by = v_user_id AND p_decision = 'accept' THEN RETURN jsonb_build_object('success', true, 'idempotent', true); END IF;
   RAISE EXCEPTION 'Invitation already resolved' USING ERRCODE = '23505';
 END IF;
 IF v_inv.declined_at IS NOT NULL THEN
   IF p_decision = 'decline' THEN RETURN jsonb_build_object('success', true, 'idempotent', true); END IF;
   RAISE EXCEPTION 'Invitation already declined' USING ERRCODE = '23505';
 END IF;
 IF v_inv.expires_at <= now() THEN RAISE EXCEPTION 'Invitation expired' USING ERRCODE = 'P0002'; END IF;
 IF p_decision = 'decline' THEN
   UPDATE public.shared_calendar_invitations SET declined_at = now() WHERE id = v_inv.id;
 ELSE
   SELECT default_member_visibility INTO v_visibility FROM public.shared_calendars WHERE id = v_inv.calendar_id;
   INSERT INTO public.shared_calendar_members(calendar_id, user_id, role, invited_email, accepted_at, can_view_owner_calendar)
   VALUES (v_inv.calendar_id, v_user_id, v_inv.role, v_email, now(), COALESCE(v_visibility, false))
   ON CONFLICT (calendar_id, user_id) DO UPDATE SET
     role = CASE WHEN shared_calendar_members.role IN ('owner', 'editor') THEN shared_calendar_members.role ELSE EXCLUDED.role END,
     accepted_at = COALESCE(shared_calendar_members.accepted_at, EXCLUDED.accepted_at);
   UPDATE public.shared_calendar_invitations SET consumed_at = now(), consumed_by = v_user_id WHERE id = v_inv.id;
 END IF;
 RETURN jsonb_build_object('success', true, 'idempotent', false);
END;
$$;
REVOKE ALL ON FUNCTION public.pending_shared_calendar_invitations() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.respond_shared_calendar_inbox(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pending_shared_calendar_invitations() TO authenticated;
GRANT EXECUTE ON FUNCTION public.respond_shared_calendar_inbox(uuid, text) TO authenticated;

-- Health recognizes the scoped dispatch credential used by the deployed cron.
CREATE OR REPLACE FUNCTION public.notification_scheduler_health(p_now timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cron_configured boolean := false;
  v_function_url_configured boolean := false;
  v_service_key_configured boolean := false;
  v_vault_function_url_configured boolean := false;
  v_vault_service_key_configured boolean := false;
  v_last_heartbeat timestamptz;
  v_last_status text;
  v_pending bigint;
  v_retry bigint;
  v_dead_letter bigint;
  v_oldest_due timestamptz;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname = $1 AND active)'

      INTO v_cron_configured
      USING 'reminders-dispatch';
  END IF;
  v_function_url_configured := NULLIF(current_setting('app.supabase_functions_url', true), '') IS NOT NULL;
  v_service_key_configured := NULLIF(current_setting('app.service_role_key', true), '') IS NOT NULL;
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE $health$
      SELECT
        EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'supabase_functions_url' AND decrypted_secret <> ''),
        EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name IN ('service_role_key', 'reminders_dispatch_key') AND decrypted_secret <> '')
    $health$
    INTO v_vault_function_url_configured, v_vault_service_key_configured;
    v_function_url_configured := v_function_url_configured OR v_vault_function_url_configured;
    v_service_key_configured := v_service_key_configured OR v_vault_service_key_configured;
  END IF;

  SELECT max(last_completed_at),
         (array_agg(last_status ORDER BY updated_at DESC))[1]
  INTO v_last_heartbeat, v_last_status
  FROM public.notification_scheduler_heartbeats
  WHERE scheduler_id = 'edge-reminders-dispatch';

  SELECT
    count(*) FILTER (WHERE status = 'pending'),
    count(*) FILTER (WHERE status = 'retry'),
    count(*) FILTER (WHERE status = 'dead_letter'),
    min(scheduled_for) FILTER (
      WHERE status IN ('pending', 'retry')
        AND scheduled_for <= p_now
        AND next_attempt_at <= p_now
    )
  INTO v_pending, v_retry, v_dead_letter, v_oldest_due
  FROM public.notification_queue;

  RETURN jsonb_build_object(
    'configured', v_cron_configured,
    'function_url_configured', v_function_url_configured,
    'service_key_configured', v_service_key_configured,
    'healthy', v_cron_configured
      AND v_function_url_configured
      AND v_service_key_configured
      AND v_last_heartbeat IS NOT NULL
      AND v_last_heartbeat >= p_now - interval '3 minutes'
      AND COALESCE(v_last_status, '') IN ('healthy', 'running'),
    'last_heartbeat_at', v_last_heartbeat,
    'last_status', v_last_status,
    'pending', COALESCE(v_pending, 0),
    'retry', COALESCE(v_retry, 0),
    'dead_letter', COALESCE(v_dead_letter, 0),
    'oldest_due_at', v_oldest_due
  );
END;
$$;


-- Hard-delete a ScholarCal account atomically. Most user-owned tables already
-- cascade from auth.users; the explicit deletes below cover historical tables
-- and cross-user agent/calendar relationships that predate those constraints.
CREATE OR REPLACE FUNCTION public.delete_user_account(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user id is required';
  END IF;

  -- Remove shared agent protocol rows before auth.users cascades agent_profiles.
  DELETE FROM public.agent_messages
  WHERE from_agent_id IN (SELECT id FROM public.agent_profiles WHERE user_id = p_user_id)
     OR to_agent_id IN (SELECT id FROM public.agent_profiles WHERE user_id = p_user_id);

  DELETE FROM public.agent_negotiations
  WHERE initiator_agent_id IN (SELECT id FROM public.agent_profiles WHERE user_id = p_user_id)
     OR responder_agent_id IN (SELECT id FROM public.agent_profiles WHERE user_id = p_user_id);

  -- Historical billing tables use the Stripe customer id rather than FKs.
  DELETE FROM public.stripe_orders
  WHERE customer_id IN (SELECT customer_id FROM public.stripe_customers WHERE user_id = p_user_id);
  DELETE FROM public.stripe_subscriptions
  WHERE customer_id IN (SELECT customer_id FROM public.stripe_customers WHERE user_id = p_user_id);
  DELETE FROM public.stripe_customers WHERE user_id = p_user_id;

  -- Historical user-owned tables without ON DELETE CASCADE.
  DELETE FROM public.sent_emails WHERE user_id = p_user_id;
  DELETE FROM public.event_comments WHERE user_id = p_user_id;
  DELETE FROM public.workflow_steps
  WHERE workflow_id IN (SELECT id FROM public.workflows WHERE user_id = p_user_id);
  DELETE FROM public.workflows WHERE user_id = p_user_id;
  DELETE FROM public.trust_config WHERE user_id = p_user_id;

  -- Detach cross-user events before removing calendars owned by this account.
  UPDATE public.user_events
  SET shared_calendar_id = NULL
  WHERE shared_calendar_id IN (SELECT id FROM public.shared_calendars WHERE owner_id = p_user_id);
  DELETE FROM public.shared_calendar_members WHERE user_id = p_user_id;
  DELETE FROM public.shared_calendars WHERE owner_id = p_user_id;

  DELETE FROM auth.users WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_user_account(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_user_account(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.delete_user_account(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.delete_user_account(uuid) TO service_role;

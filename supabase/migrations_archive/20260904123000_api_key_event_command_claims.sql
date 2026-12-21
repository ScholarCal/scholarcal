-- API keys are authenticated by the application and use the service-role
-- client, so auth.uid() is intentionally null. Give that trusted caller a
-- separate command-claim entrypoint instead of weakening the user-facing RPC.
CREATE OR REPLACE FUNCTION public.claim_event_command_for_user(
  p_user_id uuid,
  p_idempotency_key text,
  p_operation text,
  p_expected_version integer DEFAULT NULL
)
RETURNS TABLE (
  claimed boolean,
  command_id uuid,
  command_status text,
  user_event_id uuid,
  receipt jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_command public.event_commands%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'USER_ID_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF p_operation NOT IN ('create', 'update', 'cancel') THEN
    RAISE EXCEPTION 'INVALID_EVENT_OPERATION' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.event_commands (
    user_id, idempotency_key, operation, status, expected_version
  ) VALUES (
    p_user_id, p_idempotency_key, p_operation, 'processing', p_expected_version
  )
  ON CONFLICT (user_id, idempotency_key) DO NOTHING
  RETURNING * INTO v_command;

  IF FOUND THEN
    RETURN QUERY SELECT true, v_command.id, v_command.status,
      v_command.user_event_id, v_command.receipt;
    RETURN;
  END IF;

  SELECT * INTO v_command
  FROM public.event_commands
  WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF v_command.operation <> p_operation THEN
    RAISE EXCEPTION 'IDEMPOTENCY_KEY_OPERATION_MISMATCH' USING ERRCODE = '22023';
  END IF;

  IF v_command.status = 'failed'
     OR (v_command.status = 'processing' AND v_command.updated_at < now() - interval '5 minutes') THEN
    UPDATE public.event_commands
       SET status = 'processing', error = NULL, expected_version = p_expected_version,
           updated_at = now()
     WHERE id = v_command.id
     RETURNING * INTO v_command;
    RETURN QUERY SELECT true, v_command.id, v_command.status,
      v_command.user_event_id, v_command.receipt;
    RETURN;
  END IF;

  RETURN QUERY SELECT false, v_command.id, v_command.status,
    v_command.user_event_id, v_command.receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_event_command_for_user(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_event_command_for_user(uuid, text, text, integer) TO service_role;

-- The same identity bridge is required before API-key assistant requests can
-- reserve their AI usage. The function already accepts an explicit user id;
-- keep it service-role-only and let the authenticated application call it.
GRANT EXECUTE ON FUNCTION public.reserve_weekly_feature_usage_for_user(uuid, feature_key, integer, text, jsonb) TO service_role;

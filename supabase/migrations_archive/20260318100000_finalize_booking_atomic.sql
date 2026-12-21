-- Atomic finalize booking RPC — prevents TOCTOU race condition.
-- Uses pg_advisory_xact_lock to serialize concurrent finalize attempts.

CREATE OR REPLACE FUNCTION finalize_booking_atomic(
  p_negotiation_id UUID,
  p_candidate_id UUID,
  p_owner_user_id UUID,
  p_lock_ttl_seconds INT DEFAULT 180,
  p_require_conflict_check BOOLEAN DEFAULT TRUE,
  p_host_agent_id TEXT DEFAULT 'host-agent',
  p_guest_agent_id TEXT DEFAULT 'guest-agent'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_candidate RECORD;
  v_conflict_id UUID;
  v_lock_token TEXT;
  v_lock_id UUID;
  v_booking_id UUID;
  v_expires_at TIMESTAMPTZ;
BEGIN
  -- Serialize on negotiation ID to prevent concurrent finalize
  PERFORM pg_advisory_xact_lock(hashtext(p_negotiation_id::text));

  -- 1. Fetch candidate
  SELECT id, negotiation_id, start_time, end_time, timezone
    INTO v_candidate
    FROM agent_booking_candidates
   WHERE id = p_candidate_id
     AND negotiation_id = p_negotiation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CANDIDATE_NOT_FOUND';
  END IF;

  -- 2. Conflict check with proper time overlap
  IF p_require_conflict_check THEN
    SELECT id INTO v_conflict_id
      FROM bookings
     WHERE owner_user_id = p_owner_user_id
       AND status = 'scheduled'
       AND start_time < v_candidate.end_time
       AND end_time > v_candidate.start_time
     LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'SLOT_CONFLICT: overlapping booking %', v_conflict_id;
    END IF;
  END IF;

  -- 3. Create lock
  v_lock_token := gen_random_uuid()::text;
  v_expires_at := now() + (p_lock_ttl_seconds || ' seconds')::interval;

  INSERT INTO booking_locks (
    negotiation_id, candidate_id, owner_user_id,
    lock_status, lock_token, expires_at
  ) VALUES (
    p_negotiation_id, p_candidate_id, p_owner_user_id,
    'active', v_lock_token, v_expires_at
  )
  RETURNING id INTO v_lock_id;

  -- 4. Create booking
  INSERT INTO bookings (
    owner_user_id, negotiation_id, candidate_id,
    title, start_time, end_time, timezone,
    host_agent_id, guest_agent_id, status, metadata
  ) VALUES (
    p_owner_user_id, p_negotiation_id, p_candidate_id,
    'Negotiated booking ' || p_negotiation_id::text,
    v_candidate.start_time, v_candidate.end_time, v_candidate.timezone,
    p_host_agent_id, p_guest_agent_id, 'scheduled',
    jsonb_build_object('lock_id', v_lock_id)
  )
  RETURNING id INTO v_booking_id;

  -- 5. Update negotiation status
  UPDATE agent_booking_negotiations
     SET status = 'finalized', agreed_candidate_id = p_candidate_id
   WHERE id = p_negotiation_id;

  -- 6. Consume lock
  UPDATE booking_locks
     SET lock_status = 'consumed'
   WHERE id = v_lock_id;

  RETURN jsonb_build_object(
    'lock_id', v_lock_id,
    'booking_id', v_booking_id
  );
END;
$$;

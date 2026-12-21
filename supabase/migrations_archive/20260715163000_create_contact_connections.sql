-- Bilateral ScholarCal contact requests and the internal agent trust they grant.
--
-- A contact stays the owner's private address-book entry. Explicitly saving an
-- entry in Contacts calls a definer function that resolves its normalized email
-- privately; background contact intelligence never sends social requests.

CREATE TABLE IF NOT EXISTS public.contact_connection_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requester_contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  requester_name text NOT NULL,
  requester_email text NOT NULL,
  recipient_name text NOT NULL,
  recipient_email text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  CHECK (requester_user_id <> recipient_user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS contact_connection_requests_one_pending_pair
  ON public.contact_connection_requests (
    LEAST(requester_user_id, recipient_user_id),
    GREATEST(requester_user_id, recipient_user_id)
  )
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS contact_connection_requests_recipient_idx
  ON public.contact_connection_requests (recipient_user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS contact_connection_requests_requester_idx
  ON public.contact_connection_requests (requester_user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.contact_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_b_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_request_id uuid REFERENCES public.contact_connection_requests(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CHECK (user_a_id < user_b_id),
  UNIQUE (user_a_id, user_b_id)
);

CREATE INDEX IF NOT EXISTS contact_connections_user_a_idx
  ON public.contact_connections (user_a_id, status);

CREATE INDEX IF NOT EXISTS contact_connections_user_b_idx
  ON public.contact_connections (user_b_id, status);

ALTER TABLE public.claw_agent_pairs
  ADD COLUMN IF NOT EXISTS contact_connection_id uuid
    REFERENCES public.contact_connections(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS claw_agent_pairs_contact_connection_idx
  ON public.claw_agent_pairs (contact_connection_id)
  WHERE contact_connection_id IS NOT NULL;

ALTER TABLE public.contact_connection_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_connections ENABLE ROW LEVEL SECURITY;

CREATE POLICY contact_connection_requests_participants_read
  ON public.contact_connection_requests
  FOR SELECT
  USING (auth.uid() = requester_user_id OR auth.uid() = recipient_user_id);

CREATE POLICY contact_connections_participants_read
  ON public.contact_connections
  FOR SELECT
  USING (auth.uid() = user_a_id OR auth.uid() = user_b_id);

-- There are intentionally no client INSERT/UPDATE/DELETE policies. Mutations
-- flow through the trigger and the narrow functions below.

CREATE OR REPLACE FUNCTION public.sync_contact_connection_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_normalized_email text;
  v_old_normalized_email text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.contact_connection_requests
       SET status = 'cancelled', responded_at = now()
     WHERE requester_user_id = OLD.user_id
       AND requester_contact_id = OLD.id
       AND status = 'pending';
    RETURN OLD;
  END IF;

  v_normalized_email := lower(trim(COALESCE(NEW.email, '')));
  v_old_normalized_email := lower(trim(COALESCE(OLD.email, '')));
  IF v_old_normalized_email IS DISTINCT FROM v_normalized_email THEN
    UPDATE public.contact_connection_requests
       SET status = 'cancelled', responded_at = now()
     WHERE requester_user_id = NEW.user_id
       AND requester_contact_id = NEW.id
       AND status = 'pending';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS contacts_sync_connection_request ON public.contacts;
CREATE TRIGGER contacts_sync_connection_request
  AFTER UPDATE OF email OR DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.sync_contact_connection_request();

CREATE OR REPLACE FUNCTION public.queue_contact_connection_request(p_contact_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_contact public.contacts%ROWTYPE;
  v_requester_email text;
  v_requester_metadata jsonb;
  v_requester_name text;
  v_recipient_user_id uuid;
  v_recipient_email text;
  v_normalized_email text;
  v_user_a_id uuid;
  v_user_b_id uuid;
  v_registered boolean := false;
  v_queued boolean := false;
  v_already_connected boolean := false;
  v_already_pending boolean := false;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_contact
    FROM public.contacts AS contact
   WHERE contact.id = p_contact_id
     AND contact.user_id = v_actor_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact not found' USING ERRCODE = 'P0002';
  END IF;

  v_normalized_email := lower(trim(COALESCE(v_contact.email, '')));
  IF v_normalized_email = '' THEN
    RETURN jsonb_build_object(
      'registered', false,
      'queued', false,
      'already_connected', false,
      'already_pending', false
    );
  END IF;

  SELECT u.id, lower(u.email)
    INTO v_recipient_user_id, v_recipient_email
    FROM auth.users AS u
   WHERE lower(u.email) = v_normalized_email
   LIMIT 1;

  -- Always return the same result for an external address or the actor's own
  -- address. The API never exposes this private membership lookup result.
  IF v_recipient_user_id IS NULL OR v_recipient_user_id = v_actor_id THEN
    RETURN jsonb_build_object(
      'registered', false,
      'queued', false,
      'already_connected', false,
      'already_pending', false
    );
  END IF;

  v_registered := true;

  v_user_a_id := LEAST(v_actor_id, v_recipient_user_id);
  v_user_b_id := GREATEST(v_actor_id, v_recipient_user_id);

  IF EXISTS (
    SELECT 1
      FROM public.contact_connections AS connection
     WHERE connection.user_a_id = v_user_a_id
       AND connection.user_b_id = v_user_b_id
       AND connection.status = 'active'
  ) OR EXISTS (
    SELECT 1
      FROM public.contact_connection_requests AS request
     WHERE LEAST(request.requester_user_id, request.recipient_user_id) = v_user_a_id
       AND GREATEST(request.requester_user_id, request.recipient_user_id) = v_user_b_id
       AND request.status = 'pending'
  ) THEN
    v_already_connected := EXISTS (
      SELECT 1
        FROM public.contact_connections AS connection
       WHERE connection.user_a_id = v_user_a_id
         AND connection.user_b_id = v_user_b_id
         AND connection.status = 'active'
    );
    v_already_pending := NOT v_already_connected;
    RETURN jsonb_build_object(
      'registered', true,
      'queued', false,
      'already_connected', v_already_connected,
      'already_pending', v_already_pending
    );
  END IF;

  SELECT lower(u.email), u.raw_user_meta_data
    INTO v_requester_email, v_requester_metadata
    FROM auth.users AS u
   WHERE u.id = v_actor_id;

  IF v_requester_email IS NULL THEN
    RETURN jsonb_build_object(
      'registered', false,
      'queued', false,
      'already_connected', false,
      'already_pending', false
    );
  END IF;

  v_requester_name := COALESCE(
    NULLIF(trim(v_requester_metadata ->> 'full_name'), ''),
    NULLIF(trim(v_requester_metadata ->> 'name'), ''),
    NULLIF(trim(v_requester_metadata ->> 'display_name'), ''),
    NULLIF(trim(v_requester_metadata ->> 'user_name'), ''),
    split_part(v_requester_email, '@', 1),
    'ScholarCal User'
  );

  INSERT INTO public.contact_connection_requests (
    requester_user_id,
    recipient_user_id,
    requester_contact_id,
    requester_name,
    requester_email,
    recipient_name,
    recipient_email
  ) VALUES (
    v_actor_id,
    v_recipient_user_id,
    v_contact.id,
    v_requester_name,
    v_requester_email,
    v_contact.name,
    v_recipient_email
  )
  ON CONFLICT DO NOTHING;

  v_queued := true;
  RETURN jsonb_build_object(
    'registered', v_registered,
    'queued', v_queued,
    'already_connected', false,
    'already_pending', false
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_contact_connection_request(
  p_request_id uuid,
  p_recipient_agent_did text,
  p_requester_agent_did text,
  p_recipient_agent_name text,
  p_requester_agent_name text,
  p_proxy_origin text
)
RETURNS TABLE(connection_id uuid, paired boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_request public.contact_connection_requests%ROWTYPE;
  v_connection_id uuid;
  v_user_a_id uuid;
  v_user_b_id uuid;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request
    FROM public.contact_connection_requests AS request
   WHERE request.id = p_request_id
     AND request.recipient_user_id = v_actor_id
     AND request.status = 'pending'
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact request not found or no longer pending' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.claw_agent_identities AS identity
     WHERE identity.user_id = v_request.recipient_user_id
       AND identity.did = p_recipient_agent_did
       AND identity.kind = 'platform'
       AND identity.status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.claw_agent_identities AS identity
     WHERE identity.user_id = v_request.requester_user_id
       AND identity.did = p_requester_agent_did
       AND identity.kind = 'platform'
       AND identity.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Active platform agents are required for both users' USING ERRCODE = '23514';
  END IF;

  -- Acceptance makes the address book bilateral without creating another
  -- request: the original pending request suppresses the contact trigger.
  IF NOT EXISTS (
    SELECT 1 FROM public.contacts AS contact
     WHERE contact.user_id = v_request.recipient_user_id
       AND lower(contact.email) = lower(v_request.requester_email)
  ) THEN
    INSERT INTO public.contacts (user_id, name, email)
    VALUES (v_request.recipient_user_id, v_request.requester_name, v_request.requester_email);
  END IF;

  v_user_a_id := LEAST(v_request.requester_user_id, v_request.recipient_user_id);
  v_user_b_id := GREATEST(v_request.requester_user_id, v_request.recipient_user_id);

  INSERT INTO public.contact_connections (
    user_a_id, user_b_id, source_request_id, status, revoked_by, revoked_at, updated_at
  ) VALUES (
    v_user_a_id, v_user_b_id, v_request.id, 'active', NULL, NULL, now()
  )
  ON CONFLICT (user_a_id, user_b_id) DO UPDATE
    SET source_request_id = EXCLUDED.source_request_id,
        status = 'active',
        revoked_by = NULL,
        revoked_at = NULL,
        updated_at = now()
  RETURNING id INTO v_connection_id;

  INSERT INTO public.claw_agent_pairs (
    user_id,
    local_did,
    peer_did,
    peer_agent_name,
    peer_human_name,
    peer_proxy_origin,
    peer_contact_email,
    status,
    contact_connection_id
  ) VALUES
    (
      v_request.recipient_user_id,
      p_recipient_agent_did,
      p_requester_agent_did,
      p_requester_agent_name,
      v_request.requester_name,
      p_proxy_origin,
      v_request.requester_email,
      'active',
      v_connection_id
    ),
    (
      v_request.requester_user_id,
      p_requester_agent_did,
      p_recipient_agent_did,
      p_recipient_agent_name,
      v_request.recipient_name,
      p_proxy_origin,
      v_request.recipient_email,
      'active',
      v_connection_id
    )
  ON CONFLICT (local_did, peer_did) DO UPDATE
    SET peer_agent_name = EXCLUDED.peer_agent_name,
        peer_human_name = EXCLUDED.peer_human_name,
        peer_proxy_origin = EXCLUDED.peer_proxy_origin,
        peer_contact_email = EXCLUDED.peer_contact_email,
        status = 'active',
        contact_connection_id = EXCLUDED.contact_connection_id;

  UPDATE public.contact_connection_requests
     SET status = 'accepted', responded_at = now()
   WHERE id = v_request.id;

  UPDATE public.contact_connection_requests
     SET status = 'cancelled', responded_at = now()
   WHERE id <> v_request.id
     AND status = 'pending'
     AND LEAST(requester_user_id, recipient_user_id) = v_user_a_id
     AND GREATEST(requester_user_id, recipient_user_id) = v_user_b_id;

  RETURN QUERY SELECT v_connection_id, true;
END;
$$;

CREATE OR REPLACE FUNCTION public.decline_contact_connection_request(p_request_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_updated_count integer;
BEGIN
  UPDATE public.contact_connection_requests
     SET status = 'declined', responded_at = now()
   WHERE id = p_request_id
     AND recipient_user_id = auth.uid()
     AND status = 'pending';
  GET DIAGNOSTICS v_updated_count = ROW_COUNT;
  RETURN v_updated_count = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_contact_connection_request(p_request_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_updated_count integer;
BEGIN
  UPDATE public.contact_connection_requests
     SET status = 'cancelled', responded_at = now()
   WHERE id = p_request_id
     AND requester_user_id = auth.uid()
     AND status = 'pending';
  GET DIAGNOSTICS v_updated_count = ROW_COUNT;
  RETURN v_updated_count = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_contact_connection(p_connection_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_updated_count integer;
BEGIN
  UPDATE public.contact_connections
     SET status = 'revoked',
         revoked_by = v_actor_id,
         revoked_at = now(),
         updated_at = now()
   WHERE id = p_connection_id
     AND status = 'active'
     AND (user_a_id = v_actor_id OR user_b_id = v_actor_id);
  GET DIAGNOSTICS v_updated_count = ROW_COUNT;

  IF v_updated_count = 1 THEN
    UPDATE public.claw_agent_pairs
       SET status = 'revoked'
     WHERE contact_connection_id = p_connection_id
       AND status = 'active';
  END IF;

  RETURN v_updated_count = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_contact_connection_request(uuid, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.decline_contact_connection_request(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_contact_connection_request(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_contact_connection(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sync_contact_connection_request() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.queue_contact_connection_request(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.accept_contact_connection_request(uuid, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decline_contact_connection_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_contact_connection_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_contact_connection(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.queue_contact_connection_request(uuid) TO authenticated;

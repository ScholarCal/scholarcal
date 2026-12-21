-- GNET-001..007: guest messaging is isolated from account/calendar identities.
CREATE TABLE IF NOT EXISTS public.agn_nodes (
 did text PRIMARY KEY, public_key text NOT NULL UNIQUE, box_key text NOT NULL,
 display_name text NOT NULL CHECK(length(display_name) BETWEEN 1 AND 64),
 registration jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.agn_nonces (
 did text NOT NULL, nonce text NOT NULL, expires_at timestamptz NOT NULL,
 PRIMARY KEY(did,nonce)
);
CREATE TABLE IF NOT EXISTS public.agn_budgets (
 bucket text NOT NULL, window_at timestamptz NOT NULL, used integer NOT NULL,
 expires_at timestamptz NOT NULL, PRIMARY KEY(bucket,window_at)
);
CREATE TABLE IF NOT EXISTS public.agn_invites (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), secret_hash text NOT NULL UNIQUE,
 owner_did text NOT NULL REFERENCES public.agn_nodes(did),
 expires_at timestamptz NOT NULL, redeemed_by text REFERENCES public.agn_nodes(did),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.agn_pairs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), left_did text NOT NULL REFERENCES public.agn_nodes(did),
 right_did text NOT NULL REFERENCES public.agn_nodes(did), inviter_did text NOT NULL REFERENCES public.agn_nodes(did),
 state text NOT NULL CHECK(state IN ('pending','active','revoked')), generation uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(left_did,right_did), CHECK(left_did<right_did)
);
CREATE TABLE IF NOT EXISTS public.agn_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_did text NOT NULL REFERENCES public.agn_nodes(did),
 recipient_did text NOT NULL REFERENCES public.agn_nodes(did), client_id text NOT NULL,
 pair_id uuid NOT NULL REFERENCES public.agn_pairs(id), generation uuid NOT NULL,
 envelope jsonb NOT NULL CHECK(octet_length(envelope::text)<=24576),
 acknowledged boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL, UNIQUE(sender_did,client_id)
);
CREATE INDEX IF NOT EXISTS agn_nonce_expiry ON public.agn_nonces(expires_at);
CREATE INDEX IF NOT EXISTS agn_budget_expiry ON public.agn_budgets(expires_at);
CREATE INDEX IF NOT EXISTS agn_invite_expiry ON public.agn_invites(expires_at);
CREATE INDEX IF NOT EXISTS agn_inbox ON public.agn_messages(recipient_did,created_at);
CREATE INDEX IF NOT EXISTS agn_message_expiry ON public.agn_messages(expires_at);
CREATE INDEX IF NOT EXISTS agn_pairs_peer ON public.agn_pairs(right_did,state);
DO $$ DECLARE name text; BEGIN
 FOREACH name IN ARRAY ARRAY['agn_nodes','agn_nonces','agn_budgets','agn_invites','agn_pairs','agn_messages'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',name);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated',name);
  EXECUTE format('GRANT ALL ON public.%I TO service_role',name);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.agn_use_budget(p_bucket text,p_window timestamptz,p_limit integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE used_count integer;
BEGIN
 INSERT INTO public.agn_budgets AS budget(bucket,window_at,used,expires_at)
 VALUES(p_bucket,p_window,1,p_window+interval '2 days')
 ON CONFLICT(bucket,window_at) DO UPDATE SET used=budget.used+1 WHERE budget.used<p_limit
 RETURNING used INTO used_count;
 RETURN used_count IS NOT NULL;
END $$;

CREATE OR REPLACE FUNCTION public.agn_claim_nonce(p_did text,p_nonce text,p_now timestamptz,p_registration_bucket text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 -- Only registration may come from an unknown identity; anything else is
 -- refused before it can write nonce or budget rows (key-rotation abuse).
 IF p_registration_bucket IS NULL AND NOT EXISTS(SELECT 1 FROM public.agn_nodes WHERE did=p_did) THEN RAISE EXCEPTION 'NOT_REGISTERED'; END IF;
 INSERT INTO public.agn_nonces(did,nonce,expires_at) VALUES(p_did,p_nonce,p_now+interval '5 minutes') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_registration_bucket IS NOT NULL AND NOT public.agn_use_budget('register:'||p_registration_bucket,date_trunc('hour',p_now),10) THEN RAISE EXCEPTION 'RATE_LIMIT'; END IF;
 IF NOT public.agn_use_budget('request:'||p_did,date_trunc('minute',p_now),60) THEN RAISE EXCEPTION 'RATE_LIMIT'; END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.agn_task(p_message public.agn_messages)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('kind','task','id',p_message.id,'contextId',p_message.pair_id,
  'status',jsonb_build_object('state',CASE WHEN p_message.acknowledged THEN 'completed' ELSE 'submitted' END),
  'metadata',jsonb_build_object('sender',p_message.sender_did,'recipient',p_message.recipient_did,'clientMessageId',p_message.client_id,'encrypted',true),
  'artifacts',jsonb_build_array(jsonb_build_object('artifactId',p_message.id,'parts',jsonb_build_array(jsonb_build_object('kind','data','data',p_message.envelope)))))
$$;

CREATE OR REPLACE FUNCTION public.agn_dispatch(p_agent text,p_method text,p_params jsonb,p_now timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE node public.agn_nodes; invite public.agn_invites; pair public.agn_pairs; message public.agn_messages;
 peer text; output jsonb; client_key text; box jsonb;
BEGIN
 IF p_method='network/register' THEN
  SELECT * INTO node FROM public.agn_nodes WHERE did=p_agent FOR UPDATE;
  IF FOUND THEN
   IF node.public_key<>p_params->>'publicKey' OR node.box_key<>p_params->>'boxKey' THEN RAISE EXCEPTION 'IDENTITY_CONFLICT'; END IF;
   RETURN jsonb_build_object('did',node.did,'boxKey',node.box_key,'publicKey',node.public_key);
  END IF;
  INSERT INTO public.agn_nodes(did,public_key,box_key,display_name,registration,created_at)
   VALUES(p_agent,p_params->>'publicKey',p_params->>'boxKey',p_params->>'displayName',p_params->'registration',p_now) ON CONFLICT(did) DO NOTHING RETURNING * INTO node;
  IF NOT FOUND THEN SELECT * INTO node FROM public.agn_nodes WHERE did=p_agent; END IF;
  IF node.public_key<>p_params->>'publicKey' OR node.box_key<>p_params->>'boxKey' THEN RAISE EXCEPTION 'IDENTITY_CONFLICT'; END IF;
  RETURN jsonb_build_object('did',node.did,'boxKey',node.box_key,'publicKey',node.public_key);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.agn_nodes WHERE did=p_agent) THEN RAISE EXCEPTION 'NOT_REGISTERED'; END IF;
 IF p_method='pair/invite' THEN
  IF (SELECT count(*) FROM public.agn_pairs WHERE (left_did=p_agent OR right_did=p_agent) AND state<>'revoked')>=20 THEN RAISE EXCEPTION 'PAIR_LIMIT'; END IF;
  -- Outstanding invitations count against the same limit.
  IF (SELECT count(*) FROM public.agn_pairs WHERE (left_did=p_agent OR right_did=p_agent) AND state<>'revoked')
   +(SELECT count(*) FROM public.agn_invites WHERE owner_did=p_agent AND redeemed_by IS NULL AND expires_at>p_now)>=20 THEN RAISE EXCEPTION 'PAIR_LIMIT'; END IF;
  INSERT INTO public.agn_invites(secret_hash,owner_did,expires_at,created_at)
   VALUES(p_params->>'secretHash',p_agent,p_now+interval '10 minutes',p_now) RETURNING * INTO invite;
  RETURN jsonb_build_object('id',invite.id,'expiresAt',invite.expires_at);
 ELSIF p_method='pair/accept' THEN
  SELECT * INTO invite FROM public.agn_invites WHERE secret_hash=p_params->>'secretHash' FOR UPDATE;
  IF NOT FOUND OR invite.expires_at<=p_now OR invite.redeemed_by IS NOT NULL THEN RAISE EXCEPTION 'INVITE_UNAVAILABLE'; END IF;
  IF invite.owner_did=p_agent THEN RAISE EXCEPTION 'SELF_PAIR'; END IF;
  IF (SELECT count(*) FROM public.agn_pairs WHERE (left_did=p_agent OR right_did=p_agent) AND state<>'revoked')>=20 THEN RAISE EXCEPTION 'PAIR_LIMIT'; END IF;
  IF (SELECT count(*) FROM public.agn_pairs WHERE (left_did=invite.owner_did OR right_did=invite.owner_did) AND state<>'revoked')>=20 THEN RAISE EXCEPTION 'PAIR_LIMIT'; END IF;
  UPDATE public.agn_invites SET redeemed_by=p_agent WHERE id=invite.id;
  INSERT INTO public.agn_pairs AS existing(left_did,right_did,inviter_did,state,created_at)
   VALUES(least(p_agent,invite.owner_did),greatest(p_agent,invite.owner_did),invite.owner_did,'pending',p_now)
   ON CONFLICT(left_did,right_did) DO UPDATE SET
    inviter_did=CASE WHEN existing.state='active' THEN existing.inviter_did ELSE excluded.inviter_did END,
    state=CASE WHEN existing.state='active' THEN 'active' ELSE 'pending' END,
    generation=CASE WHEN existing.state='active' THEN existing.generation ELSE gen_random_uuid() END
   RETURNING * INTO pair;
  RETURN jsonb_build_object('id',pair.id,'state',pair.state,'peerDid',invite.owner_did);
 ELSIF p_method='pairs/list' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'state',p.state,'needsApproval',p.state='pending' AND p.inviter_did=p_agent,
   'peer',jsonb_build_object('did',n.did,'publicKey',n.public_key,'boxKey',n.box_key,'displayName',n.display_name,'registration',n.registration))), '[]') INTO output
   FROM public.agn_pairs p JOIN public.agn_nodes n ON n.did=CASE WHEN p.left_did=p_agent THEN p.right_did ELSE p.left_did END
   WHERE (p.left_did=p_agent OR p.right_did=p_agent) AND p.state<>'revoked';
  RETURN jsonb_build_object('pairs',output);
 ELSIF p_method IN ('pair/confirm','pair/revoke') THEN
  SELECT * INTO pair FROM public.agn_pairs WHERE id=(p_params->>'id')::uuid AND (left_did=p_agent OR right_did=p_agent) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAIR_UNAVAILABLE'; END IF;
  IF p_method='pair/confirm' THEN
   IF pair.inviter_did<>p_agent OR pair.state<>'pending' THEN RAISE EXCEPTION 'PAIR_NOT_APPROVABLE'; END IF;
   IF (SELECT count(*) FROM public.agn_pairs WHERE (left_did=p_agent OR right_did=p_agent) AND state='active')>=20 THEN RAISE EXCEPTION 'PAIR_LIMIT'; END IF;
   UPDATE public.agn_pairs SET state='active' WHERE id=pair.id;
  ELSE UPDATE public.agn_pairs SET state='revoked' WHERE id=pair.id; END IF;
  RETURN jsonb_build_object('ok',true);
 ELSIF p_method='message/send' THEN
  peer=p_params#>>'{message,metadata,recipient}';client_key=p_params#>>'{message,messageId}';box=p_params#>'{message,parts,0,data}';
  SELECT * INTO pair FROM public.agn_pairs WHERE left_did=least(p_agent,peer) AND right_did=greatest(p_agent,peer) AND state='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_PAIRED'; END IF;
  SELECT * INTO message FROM public.agn_messages WHERE sender_did=p_agent AND client_id=client_key;
  IF FOUND THEN
   IF message.recipient_did<>peer OR message.envelope<>box OR message.generation<>pair.generation THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
   RETURN public.agn_task(message);
  END IF;
  IF NOT public.agn_use_budget('messages:'||p_agent,date_trunc('day',p_now),250) THEN RAISE EXCEPTION 'RATE_LIMIT'; END IF;
  INSERT INTO public.agn_messages(sender_did,recipient_did,client_id,pair_id,generation,envelope,created_at,expires_at)
   VALUES(p_agent,peer,client_key,pair.id,pair.generation,box,p_now,p_now+interval '7 days') ON CONFLICT(sender_did,client_id) DO NOTHING RETURNING * INTO message;
  IF NOT FOUND THEN
   SELECT * INTO message FROM public.agn_messages WHERE sender_did=p_agent AND client_id=client_key;
   IF message.recipient_did<>peer OR message.envelope<>box OR message.generation<>pair.generation THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
  END IF;
  RETURN public.agn_task(message);
 ELSIF p_method IN ('tasks/get','message/ack') THEN
  SELECT m.* INTO message FROM public.agn_messages m JOIN public.agn_pairs p ON p.id=m.pair_id AND p.generation=m.generation AND p.state='active'
   WHERE m.id=(p_params->>'id')::uuid AND m.expires_at>p_now AND (m.recipient_did=p_agent OR (p_method='tasks/get' AND m.sender_did=p_agent)) FOR UPDATE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'MESSAGE_UNAVAILABLE'; END IF;
  IF p_method='message/ack' THEN UPDATE public.agn_messages SET acknowledged=true WHERE id=message.id RETURNING * INTO message; END IF;
  RETURN public.agn_task(message);
 ELSIF p_method='messages/list' THEN
  SELECT coalesce(jsonb_agg(public.agn_task(m)),'[]') INTO output FROM (
   SELECT msg.* FROM public.agn_messages msg JOIN public.agn_pairs p ON p.id=msg.pair_id AND p.generation=msg.generation AND p.state='active'
   WHERE msg.recipient_did=p_agent AND NOT msg.acknowledged AND msg.expires_at>p_now ORDER BY msg.created_at LIMIT 20
  ) m;
  RETURN jsonb_build_object('tasks',output);
 END IF;
 RAISE EXCEPTION 'UNSUPPORTED_METHOD';
END $$;

CREATE OR REPLACE FUNCTION public.agn_cleanup() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 DELETE FROM public.agn_nonces WHERE expires_at<now();
 DELETE FROM public.agn_budgets WHERE expires_at<now();
 DELETE FROM public.agn_invites WHERE expires_at<now();
 DELETE FROM public.agn_messages WHERE expires_at<now();
$$;
REVOKE ALL ON FUNCTION public.agn_use_budget(text,timestamptz,integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.agn_claim_nonce(text,text,timestamptz,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.agn_task(public.agn_messages) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.agn_dispatch(text,text,jsonb,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.agn_cleanup() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.agn_claim_nonce(text,text,timestamptz,text), public.agn_dispatch(text,text,jsonb,timestamptz),public.agn_cleanup() TO service_role;

-- Optional extension: never assume schema parity across Supabase deployments.
DO $$ DECLARE scheduled boolean; BEGIN
 IF to_regclass('cron.job') IS NOT NULL THEN
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM cron.job WHERE jobname=$1)' INTO scheduled USING 'guest-agent-network-retention';
  IF NOT scheduled THEN
   EXECUTE $schedule$SELECT cron.schedule('guest-agent-network-retention','17 * * * *','SELECT public.agn_cleanup()')$schedule$;
  END IF;
 END IF;
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'Configure guest-agent-network-retention before enabling the public network';
END $$;

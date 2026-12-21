-- Canonical application schema captured from ScholarCal on 2026-10-12.
-- Existing databases are accepted only if their schema matches the reviewed snapshot.
-- No production data or credential values are included. No scheduler is activated.
-- See docs/runbooks/supabase-migration-history-reconciliation.md before release.
DO $scholarcal_baseline$
DECLARE actual_fingerprint text;
BEGIN
  PERFORM set_config('search_path','public,extensions',true);
  IF to_regclass('public.user_events') IS NOT NULL THEN
    SELECT fingerprint INTO actual_fingerprint FROM (
WITH session_config AS (SELECT set_config('search_path','public,extensions',true))
SELECT md5(jsonb_build_object(
  'tables', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text COLLATE "C"),'[]'::jsonb) FROM (SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relreplident,c.reloptions,pg_get_userbyid(c.relowner) owner,jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) columns FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE n.nspname='public' AND c.relkind IN('r','p') AND a.attnum>0 AND NOT a.attisdropped GROUP BY c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relreplident,c.reloptions,c.relowner) x),
  'enums', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text COLLATE "C"),'[]'::jsonb) FROM (SELECT t.typname,array_agg(e.enumlabel ORDER BY e.enumsortorder) labels FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace JOIN pg_enum e ON e.enumtypid=t.oid WHERE n.nspname='public' GROUP BY t.typname) x),
  'constraints', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text COLLATE "C"),'[]'::jsonb) FROM (SELECT c.relname,t.conname,t.contype,t.convalidated,pg_get_constraintdef(t.oid) definition FROM pg_constraint t JOIN pg_class c ON c.oid=t.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public') x),
  'functions', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text COLLATE "C"),'[]'::jsonb) FROM (SELECT p.proname,pg_get_function_identity_arguments(p.oid) args,pg_get_userbyid(p.proowner) owner,replace(pg_get_functiondef(p.oid),chr(13)||chr(10),chr(10)) definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')) x),
  'views', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text COLLATE "C"),'[]'::jsonb) FROM (SELECT c.relname,c.relkind,c.reloptions,pg_get_userbyid(c.relowner) owner,pg_get_viewdef(c.oid) definition FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN('v','m')) x),
  'indexes', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text COLLATE "C"),'[]'::jsonb) FROM (SELECT c.relname,i.relname index_name,ix.indisreplident,pg_get_indexdef(i.oid) definition FROM pg_index ix JOIN pg_class i ON i.oid=ix.indexrelid JOIN pg_class c ON c.oid=ix.indrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT EXISTS(SELECT 1 FROM pg_constraint t WHERE t.conindid=i.oid)) x),
  'policies', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text COLLATE "C"),'[]'::jsonb) FROM (SELECT schemaname,tablename,policyname,permissive,roles::text roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public') x),
  'triggers', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text COLLATE "C"),'[]'::jsonb) FROM (SELECT c.relname,t.tgname,pg_get_triggerdef(t.oid) definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal) x),
  'relation_grants', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text COLLATE "C"),'[]'::jsonb) FROM (SELECT c.relname,c.relkind,CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END grantee,a.privilege_type,a.is_grantable FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault(CASE WHEN c.relkind='S' THEN 'S'::"char" ELSE 'r'::"char" END,c.relowner)))a WHERE n.nspname='public' AND c.relkind IN('r','p','v','m','S')) x),
  'function_grants', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text COLLATE "C"),'[]'::jsonb) FROM (SELECT p.proname,pg_get_function_identity_arguments(p.oid) args,CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END grantee,a.privilege_type,a.is_grantable FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))a WHERE n.nspname='public' AND p.prokind='f' AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')) x),
  'publication_tables', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text COLLATE "C"),'[]'::jsonb) FROM (SELECT pubname,schemaname,tablename FROM pg_publication_tables WHERE schemaname='public') x)
)::text) AS fingerprint FROM session_config
    ) schema_state;
    IF actual_fingerprint IS DISTINCT FROM 'a386545fce732821a1347e90a6e88e8e' THEN
      RAISE EXCEPTION 'ScholarCal baseline mismatch: expected %, found %. Re-audit the schema before deployment.', 'a386545fce732821a1347e90a6e88e8e', actual_fingerprint;
    END IF;
    RAISE NOTICE 'ScholarCal schema matches the reviewed baseline; schema and data preserved.';
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
  ) THEN
    RAISE EXCEPTION 'ScholarCal baseline requires an empty application schema or an exact reviewed schema match.';
  END IF;
  PERFORM set_config('check_function_bodies','off',true);
  CREATE SCHEMA IF NOT EXISTS extensions;
  CREATE SCHEMA IF NOT EXISTS vault;
  CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
  CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
  CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
  -- Managed platform extensions can be absent in a standalone PostgreSQL test.
  -- Application scheduler functions are restored, but configuration remains a separate release step.
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name='pg_cron') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name='pg_net') THEN
    CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name='supabase_vault') THEN
    CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;
  END IF;


CREATE TYPE public."access_decision" AS ENUM ('allowed','trial_allowed','upgrade_required','payment_required','quota_exceeded','rate_limited');

CREATE TYPE public."actor_kind" AS ENUM ('user','guest');

CREATE TYPE public."agent_booking_message_type" AS ENUM ('proposal','counter','accept','reject','cancel','system');

CREATE TYPE public."agent_booking_negotiation_status" AS ENUM ('proposed','countered','agreed','finalizing','finalized','expired','canceled','failed');

CREATE TYPE public."billing_tier" AS ENUM ('free','pro','max','team_pro','team_max','dev');

CREATE TYPE public."booking_lock_status" AS ENUM ('active','released','expired','consumed');

CREATE TYPE public."booking_status" AS ENUM ('scheduled','canceled','completed','no_show');

CREATE TYPE public."feature_key" AS ENUM ('meetings_transcription','youtube_single','youtube_playlist','notes_created','meetings_recorded','ai_scheduling');

CREATE TYPE public."meeting_action_status" AS ENUM ('open','in_progress','completed','canceled');

CREATE TYPE public."meeting_recommendation_type" AS ENUM ('questions','search_queries','next_actions');

CREATE TYPE public."meeting_status" AS ENUM ('scheduled','recording','processing','completed','failed','canceled');

CREATE TYPE public."meeting_summary_style" AS ENUM ('briefing','detailed','bullet');

CREATE TYPE public."queue_tier" AS ENUM ('dev','max','pro','free','guest_paid','guest_free');

CREATE TYPE public."stripe_order_status" AS ENUM ('pending','completed','canceled');

CREATE TYPE public."stripe_subscription_status" AS ENUM ('not_started','incomplete','incomplete_expired','trialing','active','past_due','canceled','unpaid','paused');

CREATE TABLE public."a2a_inbound_requests" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "local_did" text NOT NULL,
  "peer_did" text NOT NULL,
  "message_id" text NOT NULL,
  "negotiation_id" uuid,
  "created_at" timestamp with time zone NOT NULL,
  "skill" text NOT NULL,
  "task_id" uuid,
  "task_state" text NOT NULL,
  "context_id" text,
  "response" jsonb NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "viewed_at" timestamp with time zone
);

CREATE TABLE public."a2a_outbound_tasks" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "negotiation_id" uuid,
  "pair_id" uuid NOT NULL,
  "local_did" text NOT NULL,
  "peer_did" text NOT NULL,
  "endpoint" text NOT NULL,
  "remote_task_id" text NOT NULL,
  "remote_context_id" text,
  "status" text NOT NULL,
  "attempts" integer NOT NULL,
  "next_poll_at" timestamp with time zone NOT NULL,
  "last_polled_at" timestamp with time zone,
  "last_error" text,
  "response" jsonb,
  "email_fallback_sent" boolean NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."agent_booking_candidates" (
  "id" uuid NOT NULL,
  "negotiation_id" uuid NOT NULL,
  "proposed_by_agent_id" text NOT NULL,
  "start_time" timestamp with time zone NOT NULL,
  "end_time" timestamp with time zone NOT NULL,
  "timezone" text NOT NULL,
  "status" text NOT NULL,
  "rank" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."agent_booking_messages" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "negotiation_id" uuid NOT NULL,
  "message_type" agent_booking_message_type NOT NULL,
  "from_agent_id" text NOT NULL,
  "payload" jsonb NOT NULL,
  "note" text,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."agent_booking_negotiations" (
  "id" uuid NOT NULL,
  "owner_user_id" uuid NOT NULL,
  "host_agent_id" text NOT NULL,
  "guest_agent_id" text NOT NULL,
  "guest_endpoint" text,
  "title" text NOT NULL,
  "duration_minutes" integer NOT NULL,
  "timeframe_start" timestamp with time zone NOT NULL,
  "timeframe_end" timestamp with time zone NOT NULL,
  "timezone" text NOT NULL,
  "constraints" jsonb NOT NULL,
  "status" agent_booking_negotiation_status NOT NULL,
  "agreed_candidate_id" uuid,
  "idempotency_key" text NOT NULL,
  "expires_at" timestamp with time zone,
  "metadata" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."agent_messages" (
  "id" uuid NOT NULL,
  "conversation_id" uuid NOT NULL,
  "from_agent_id" uuid NOT NULL,
  "to_agent_id" uuid NOT NULL,
  "message_type" text NOT NULL,
  "payload" jsonb NOT NULL,
  "status" text NOT NULL,
  "requires_user_confirmation" boolean,
  "user_confirmed" boolean,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "idempotency_key" text,
  "trust_level" text NOT NULL,
  "risk_policy" text NOT NULL,
  "meta" jsonb NOT NULL
);

CREATE TABLE public."agent_negotiations" (
  "id" uuid NOT NULL,
  "conversation_id" uuid NOT NULL,
  "initiator_agent_id" uuid NOT NULL,
  "responder_agent_id" uuid NOT NULL,
  "status" text NOT NULL,
  "subject" text NOT NULL,
  "agreed_time_start" timestamp with time zone,
  "agreed_time_end" timestamp with time zone,
  "resulting_event_ids" jsonb,
  "round_count" integer,
  "max_rounds" integer,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone
);

CREATE TABLE public."agent_profiles" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "display_name" text NOT NULL,
  "preferences" jsonb,
  "auto_accept_threshold" real,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "agent_type" text NOT NULL,
  "webhook_url" text,
  "capabilities" text[],
  "public_profile" boolean NOT NULL
);

CREATE TABLE public."agent_suggestions" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "type" text NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "severity" text NOT NULL,
  "suggested_action" jsonb,
  "context" jsonb,
  "status" text NOT NULL,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone
);

CREATE TABLE public."api_keys" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "key_hash" text NOT NULL,
  "key_prefix" text NOT NULL,
  "label" text NOT NULL,
  "scopes" text[] NOT NULL,
  "last_used_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."assistant_clarification_contracts" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "session_id" text NOT NULL,
  "contract_type" text NOT NULL,
  "status" text NOT NULL,
  "prompt" text NOT NULL,
  "payload" jsonb NOT NULL,
  "resolution" jsonb,
  "source" text NOT NULL,
  "expires_at" timestamp with time zone,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."assistant_messages" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role" text NOT NULL,
  "content" text NOT NULL,
  "metadata" jsonb,
  "created_at" timestamp with time zone NOT NULL,
  "session_id" text NOT NULL
);

CREATE TABLE public."audit_events" (
  "id" uuid NOT NULL,
  "tenant_id" text,
  "entity_type" text NOT NULL,
  "entity_id" text NOT NULL,
  "event_type" text NOT NULL,
  "actor_type" text NOT NULL,
  "actor_id" text,
  "payload" jsonb,
  "occurred_at" timestamp with time zone NOT NULL,
  "signature" text,
  "user_id" uuid,
  "subject_id" uuid,
  "subject_table" text
);

CREATE TABLE public."automation_run_steps" (
  "id" uuid NOT NULL,
  "run_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "step_order" integer NOT NULL,
  "contract_type" text NOT NULL,
  "risk_level" text NOT NULL,
  "status" text NOT NULL,
  "payload" jsonb NOT NULL,
  "result" jsonb NOT NULL,
  "error" text,
  "created_at" timestamp with time zone NOT NULL,
  "completed_at" timestamp with time zone,
  "requires_confirmation" boolean NOT NULL,
  "depends_on_step_ids" uuid[] NOT NULL,
  "preconditions" jsonb NOT NULL,
  "postconditions" jsonb NOT NULL,
  "write_set" text[] NOT NULL,
  "step_idempotency_key" text,
  "step_expires_at" timestamp with time zone,
  "contract_meta" jsonb NOT NULL
);

CREATE TABLE public."automation_runs" (
  "id" uuid NOT NULL,
  "automation_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "trigger_source" text NOT NULL,
  "status" text NOT NULL,
  "idempotency_key" text,
  "input_payload" jsonb NOT NULL,
  "result_payload" jsonb NOT NULL,
  "error" text,
  "created_at" timestamp with time zone NOT NULL,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "risk_policy" text NOT NULL,
  "contract_ttl_seconds" integer NOT NULL,
  "contract_expires_at" timestamp with time zone,
  "contract_meta" jsonb NOT NULL
);

CREATE TABLE public."automations" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "source" text NOT NULL,
  "trigger_type" text NOT NULL,
  "trigger_config" jsonb NOT NULL,
  "workflow_spec" jsonb NOT NULL,
  "risk_summary" jsonb NOT NULL,
  "validation_errors" jsonb NOT NULL,
  "state" text NOT NULL,
  "n8n_workflow_id" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."billing_price_catalog" (
  "id" uuid NOT NULL,
  "plan_key" text NOT NULL,
  "display_name" text NOT NULL,
  "billing_tier" billing_tier NOT NULL,
  "stripe_price_id" text,
  "amount_cents" integer NOT NULL,
  "currency" text NOT NULL,
  "interval" text NOT NULL,
  "is_team" boolean NOT NULL,
  "per_seat" boolean NOT NULL,
  "active" boolean NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."billing_provider_subscriptions" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "environment" text NOT NULL,
  "external_customer_id" text,
  "external_subscription_id" text NOT NULL,
  "product_key" text NOT NULL,
  "billing_tier" billing_tier NOT NULL,
  "status" text NOT NULL,
  "current_period_start" timestamp with time zone,
  "current_period_end" timestamp with time zone,
  "grace_period_end" timestamp with time zone,
  "cancel_at_period_end" boolean NOT NULL,
  "metadata" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."billing_purchase_claim_operator_audit" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "claim_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "action" text NOT NULL,
  "operator_ref" text NOT NULL,
  "reason" text NOT NULL,
  "evidence" text NOT NULL,
  "previous_lease_expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."billing_purchase_claims" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "plan_key" text NOT NULL,
  "claim_token" uuid NOT NULL,
  "status" text NOT NULL,
  "lease_expires_at" timestamp with time zone NOT NULL,
  "checkout_session_id" text,
  "checkout_session_url" text,
  "checkout_request_fingerprint" text,
  "release_reason" text,
  "attempt_started_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "completed_at" timestamp with time zone
);

CREATE TABLE public."billing_webhook_events" (
  "id" uuid NOT NULL,
  "provider" text NOT NULL,
  "event_id" text NOT NULL,
  "event_type" text NOT NULL,
  "status" text NOT NULL,
  "error" text,
  "created_at" timestamp with time zone NOT NULL,
  "processed_at" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."booking_audit_events" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "booking_id" uuid,
  "negotiation_id" uuid,
  "actor_user_id" uuid,
  "actor_agent_id" text,
  "event_type" text NOT NULL,
  "payload" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."booking_link_reservations" (
  "id" uuid NOT NULL,
  "booking_link_id" uuid NOT NULL,
  "slot_start" timestamp with time zone NOT NULL,
  "slot_end" timestamp with time zone NOT NULL,
  "visitor_name" text NOT NULL,
  "visitor_email" text NOT NULL,
  "timezone" text NOT NULL,
  "event_id" uuid,
  "status" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."booking_links" (
  "id" uuid NOT NULL,
  "owner_user_id" uuid NOT NULL,
  "slug" text NOT NULL,
  "destination_kind" text NOT NULL,
  "shared_calendar_id" uuid,
  "external_calendar_id" uuid,
  "duration_minutes" integer NOT NULL,
  "availability_rules" jsonb,
  "reminder_schedule" jsonb,
  "is_active" boolean NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."booking_locks" (
  "id" uuid NOT NULL,
  "negotiation_id" uuid NOT NULL,
  "candidate_id" uuid NOT NULL,
  "owner_user_id" uuid NOT NULL,
  "lock_status" booking_lock_status NOT NULL,
  "lock_token" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."bookings" (
  "id" uuid NOT NULL,
  "owner_user_id" uuid NOT NULL,
  "negotiation_id" uuid,
  "candidate_id" uuid,
  "title" text NOT NULL,
  "start_time" timestamp with time zone NOT NULL,
  "end_time" timestamp with time zone NOT NULL,
  "timezone" text NOT NULL,
  "host_agent_id" text NOT NULL,
  "guest_agent_id" text NOT NULL,
  "status" booking_status NOT NULL,
  "provider_event_id" text,
  "meet_link" text,
  "metadata" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."calendar_event_invitations" (
  "id" uuid NOT NULL,
  "contact_connection_id" uuid NOT NULL,
  "sender_user_id" uuid NOT NULL,
  "recipient_user_id" uuid NOT NULL,
  "sender_event_id" uuid,
  "sender_event_version" integer NOT NULL,
  "sender_agent_did" text NOT NULL,
  "recipient_agent_did" text NOT NULL,
  "sender_name" text NOT NULL,
  "sender_email" text NOT NULL,
  "recipient_name" text NOT NULL,
  "recipient_email" text NOT NULL,
  "invitation_kind" text NOT NULL,
  "status" text NOT NULL,
  "event_title" text NOT NULL,
  "event_description" text,
  "event_location" text,
  "event_color" text,
  "proposed_start_time" timestamp with time zone NOT NULL,
  "proposed_end_time" timestamp with time zone NOT NULL,
  "all_day" boolean NOT NULL,
  "timezone" text NOT NULL,
  "duration_minutes" integer NOT NULL,
  "timeframe_start" timestamp with time zone,
  "timeframe_end" timestamp with time zone,
  "message" text,
  "idempotency_key" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "responded_at" timestamp with time zone,
  "cancelled_at" timestamp with time zone,
  "response_token" text NOT NULL,
  "response_token_expires_at" timestamp with time zone NOT NULL,
  "responded_via" text
);

CREATE TABLE public."calendar_event_participants" (
  "id" uuid NOT NULL,
  "invitation_id" uuid NOT NULL,
  "contact_connection_id" uuid NOT NULL,
  "sender_user_id" uuid NOT NULL,
  "recipient_user_id" uuid NOT NULL,
  "sender_event_id" uuid,
  "recipient_event_id" uuid,
  "state" text NOT NULL,
  "sender_acknowledged_at" timestamp with time zone NOT NULL,
  "recipient_acknowledged_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."calendar_integrations" (
  "id" uuid NOT NULL,
  "user_email" text,
  "provider" text NOT NULL,
  "grant_id" text,
  "access_token" text,
  "refresh_token" text,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "user_id" uuid,
  "canvas_domain" text,
  "canvas_access_token" text,
  "canvas_token_added_at" timestamp with time zone,
  "institution_base_url" text,
  "status" text NOT NULL,
  "scopes" text[],
  "last_sync_at" timestamp with time zone,
  "sync_cursor" text,
  "token_expires_at" timestamp with time zone,
  "provider_metadata" jsonb,
  "inbox_sync_cursor" text,
  "last_inbox_sync_at" timestamp with time zone
);

CREATE TABLE public."calendar_invitation_negotiation_jobs" (
  "id" uuid NOT NULL,
  "invitation_id" uuid NOT NULL,
  "participant_id" uuid NOT NULL,
  "contact_connection_id" uuid NOT NULL,
  "sender_user_id" uuid NOT NULL,
  "recipient_user_id" uuid NOT NULL,
  "reason" text NOT NULL,
  "status" text NOT NULL,
  "negotiation_id" uuid,
  "attempts" integer NOT NULL,
  "available_at" timestamp with time zone NOT NULL,
  "claimed_at" timestamp with time zone,
  "last_error" text,
  "payload" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "completed_at" timestamp with time zone
);

CREATE TABLE public."calendar_subscription_events" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "subscription_id" uuid NOT NULL,
  "event_uid" text NOT NULL,
  "event_hash" text NOT NULL,
  "user_event_id" uuid NOT NULL,
  "is_stale" boolean NOT NULL,
  "last_seen_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."calendar_subscriptions" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "name" text,
  "feed_url" text NOT NULL,
  "provider_hint" text,
  "enabled" boolean NOT NULL,
  "last_synced_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "next_sync_at" timestamp with time zone NOT NULL,
  "etag" text,
  "last_modified" text,
  "consecutive_failures" integer NOT NULL,
  "last_unchanged_at" timestamp with time zone,
  "content_hash" text
);

CREATE TABLE public."campaign_email_recipients" (
  "id" uuid NOT NULL,
  "campaign_key" text NOT NULL,
  "user_id" uuid NOT NULL,
  "email_normalized" text NOT NULL,
  "recipient_name" text,
  "offer_id" uuid NOT NULL,
  "unsubscribe_token_hash" text NOT NULL,
  "status" text NOT NULL,
  "provider_message_id" text,
  "sent_at" timestamp with time zone,
  "unsubscribed_at" timestamp with time zone,
  "error" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "send_attempt_id" uuid,
  "send_started_at" timestamp with time zone
);

CREATE TABLE public."campaign_offers" (
  "id" uuid NOT NULL,
  "campaign_key" text NOT NULL,
  "user_id" uuid NOT NULL,
  "token_hash" text NOT NULL,
  "plan_key" text NOT NULL,
  "trial_months" smallint NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "sent_at" timestamp with time zone,
  "checkout_session_id" text,
  "redeemed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."claw_agent_identities" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "did" text NOT NULL,
  "owner_did" text NOT NULL,
  "name" text NOT NULL,
  "framework" text NOT NULL,
  "public_key" text NOT NULL,
  "kind" text NOT NULL,
  "status" text NOT NULL,
  "current_jti" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."claw_agent_pairs" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "local_did" text NOT NULL,
  "peer_did" text NOT NULL,
  "peer_agent_name" text,
  "peer_human_name" text,
  "peer_proxy_origin" text,
  "status" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "peer_contact_email" text,
  "contact_connection_id" uuid
);

CREATE TABLE public."claw_agent_secrets" (
  "identity_id" uuid NOT NULL,
  "private_key" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."claw_messages" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "from_did" text NOT NULL,
  "to_did" text NOT NULL,
  "conversation_id" text,
  "content_type" text NOT NULL,
  "payload" jsonb NOT NULL,
  "verified" boolean NOT NULL,
  "status" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."claw_request_nonces" (
  "agent_did" text NOT NULL,
  "nonce" text NOT NULL,
  "seen_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."claw_revocations" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "jti" text NOT NULL,
  "agent_did" text NOT NULL,
  "reason" text,
  "revoked_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."contact_connection_requests" (
  "id" uuid NOT NULL,
  "requester_user_id" uuid NOT NULL,
  "recipient_user_id" uuid NOT NULL,
  "requester_contact_id" uuid,
  "requester_name" text NOT NULL,
  "requester_email" text NOT NULL,
  "recipient_name" text NOT NULL,
  "recipient_email" text NOT NULL,
  "status" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "responded_at" timestamp with time zone
);

CREATE TABLE public."contact_connections" (
  "id" uuid NOT NULL,
  "user_a_id" uuid NOT NULL,
  "user_b_id" uuid NOT NULL,
  "source_request_id" uuid,
  "status" text NOT NULL,
  "revoked_by" uuid,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone
);

CREATE TABLE public."contact_lookup_rate_limits" (
  "user_id" uuid NOT NULL,
  "window_started_at" timestamp with time zone NOT NULL,
  "request_count" integer NOT NULL
);

CREATE TABLE public."contact_messages" (
  "id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "name" text NOT NULL,
  "email" text NOT NULL,
  "phone" text,
  "message" text NOT NULL,
  "source" text NOT NULL,
  "notified_at" timestamp with time zone,
  "notify_error" text,
  "handled" boolean NOT NULL
);

CREATE TABLE public."contact_pairing_tokens" (
  "id" uuid NOT NULL,
  "code" text NOT NULL,
  "user_id" uuid NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "redeemed_by" uuid,
  "redeemed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."contacts" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "name" text NOT NULL,
  "email" text,
  "phone" text,
  "role" text,
  "organization" text,
  "notes" text,
  "context" jsonb,
  "meeting_count" integer,
  "email_count" integer,
  "last_contacted_at" timestamp with time zone,
  "created_at" timestamp with time zone,
  "birthday" date
);

CREATE TABLE public."course_color_preferences" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "course_key" text NOT NULL,
  "color" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."crypto_payments" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "plan_key" text NOT NULL,
  "amount_sol" numeric,
  "amount_usdc" numeric,
  "token" text NOT NULL,
  "recipient_wallet" text NOT NULL,
  "reference" text NOT NULL,
  "tx_signature" text,
  "status" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "confirmed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "chain" text NOT NULL,
  "amount_eth" numeric,
  "amount_btc" numeric,
  "sender_wallet" text,
  "swap_tx_signature" text
);

CREATE TABLE public."email_suppressions" (
  "email_normalized" text NOT NULL,
  "reason" text NOT NULL,
  "source_program" text,
  "detail" text,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."enterprise_bookings" (
  "id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "slot_start" timestamp with time zone NOT NULL,
  "slot_end" timestamp with time zone NOT NULL,
  "timezone" text NOT NULL,
  "contact_name" text NOT NULL,
  "contact_email" text NOT NULL,
  "company" text NOT NULL,
  "team_size" text,
  "use_case" text,
  "status" text NOT NULL,
  "event_id" uuid
);

CREATE TABLE public."entitlement_decisions" (
  "id" uuid NOT NULL,
  "actor_type" actor_kind NOT NULL,
  "user_id" uuid,
  "guest_id" uuid,
  "feature" feature_key NOT NULL,
  "decision" access_decision NOT NULL,
  "reason_code" text NOT NULL,
  "policy_snapshot" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."event_commands" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "user_event_id" uuid,
  "idempotency_key" text NOT NULL,
  "operation" text NOT NULL,
  "status" text NOT NULL,
  "expected_version" integer,
  "receipt" jsonb NOT NULL,
  "error" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."event_comments" (
  "id" uuid NOT NULL,
  "event_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "content" text NOT NULL,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone
);

CREATE TABLE public."event_links" (
  "id" uuid NOT NULL,
  "user_event_id" uuid NOT NULL,
  "external_event_id" uuid NOT NULL,
  "link_type" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."event_provider_operations" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "user_event_id" uuid NOT NULL,
  "event_replica_id" uuid,
  "external_calendar_row_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "operation" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "event_version" integer NOT NULL,
  "payload" jsonb NOT NULL,
  "status" text NOT NULL,
  "attempts" integer NOT NULL,
  "next_attempt_at" timestamp with time zone NOT NULL,
  "locked_at" timestamp with time zone,
  "locked_by" text,
  "last_error" text,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."event_reminder_rules" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "user_event_id" uuid NOT NULL,
  "event_version" integer NOT NULL,
  "rule_key" text NOT NULL,
  "kind" text NOT NULL,
  "offset_minutes" integer,
  "local_time" time without time zone,
  "day_relation" text,
  "channels" text[] NOT NULL,
  "timezone" text NOT NULL,
  "enabled" boolean NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."event_reminders" (
  "id" uuid NOT NULL,
  "event_id" uuid NOT NULL,
  "reminder_type" text NOT NULL,
  "minutes_before" integer NOT NULL,
  "sent_at" timestamp with time zone,
  "created_at" timestamp with time zone
);

CREATE TABLE public."event_replicas" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "user_event_id" uuid NOT NULL,
  "external_calendar_row_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "external_calendar_id" text NOT NULL,
  "external_event_id" text,
  "provider_link" text,
  "state" text NOT NULL,
  "event_version" integer NOT NULL,
  "warnings" jsonb NOT NULL,
  "last_error" text,
  "last_attempt_at" timestamp with time zone,
  "synced_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."external_calendars" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "connection_id" uuid NOT NULL,
  "external_id" text NOT NULL,
  "context_code" text,
  "name" text NOT NULL,
  "color" text,
  "is_primary" boolean NOT NULL,
  "is_read_only" boolean NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "sync_enabled" boolean NOT NULL,
  "is_write_default" boolean NOT NULL,
  "use_for_availability" boolean NOT NULL
);

CREATE TABLE public."external_events" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "external_calendar_id" text NOT NULL,
  "external_event_id" text NOT NULL,
  "source_type" text NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "location" text,
  "start_time" timestamp with time zone NOT NULL,
  "end_time" timestamp with time zone NOT NULL,
  "all_day" boolean NOT NULL,
  "timezone" text,
  "status" text,
  "source_metadata" jsonb NOT NULL,
  "content_hash" text,
  "last_seen_at" timestamp with time zone,
  "is_stale" boolean NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."feature_policy" (
  "id" uuid NOT NULL,
  "billing_tier" billing_tier NOT NULL,
  "feature" feature_key NOT NULL,
  "enabled" boolean NOT NULL,
  "lifetime_trial_count" integer NOT NULL,
  "daily_quota" integer NOT NULL,
  "monthly_quota" integer NOT NULL,
  "max_active_jobs" integer NOT NULL,
  "playlist_max_items" integer NOT NULL,
  "max_media_minutes" integer NOT NULL,
  "queue_tier" queue_tier NOT NULL,
  "processing_sla_hours" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "weekly_quota" integer
);

CREATE TABLE public."feature_usage_ledger" (
  "id" uuid NOT NULL,
  "actor_type" actor_kind NOT NULL,
  "user_id" uuid,
  "guest_id" uuid,
  "feature" feature_key NOT NULL,
  "units" integer NOT NULL,
  "event_type" text NOT NULL,
  "ref_type" text,
  "ref_id" uuid,
  "metadata" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."feature_usage_reservations" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "feature" feature_key NOT NULL,
  "billing_tier" billing_tier NOT NULL,
  "week_start" timestamp with time zone NOT NULL,
  "units" integer NOT NULL,
  "limit_units" integer,
  "idempotency_key" text NOT NULL,
  "status" text NOT NULL,
  "metadata" jsonb NOT NULL,
  "release_reason" text,
  "released_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."feature_weekly_usage" (
  "user_id" uuid NOT NULL,
  "feature" feature_key NOT NULL,
  "week_start" timestamp with time zone NOT NULL,
  "used_units" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."guest_sessions" (
  "id" uuid NOT NULL,
  "guest_token_hash" text NOT NULL,
  "first_seen_at" timestamp with time zone NOT NULL,
  "last_seen_at" timestamp with time zone NOT NULL,
  "last_ip" inet,
  "user_agent" text,
  "paid_credits" integer NOT NULL,
  "metadata" jsonb NOT NULL
);

CREATE TABLE public."inbox_messages" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "message_id" text NOT NULL,
  "thread_id" text,
  "from_email" text NOT NULL,
  "from_name" text,
  "to_emails" text[],
  "cc_emails" text[],
  "subject" text,
  "snippet" text,
  "body_preview" text,
  "received_at" timestamp with time zone NOT NULL,
  "is_read" boolean,
  "is_starred" boolean,
  "labels" text[],
  "has_attachments" boolean,
  "importance" text,
  "priority_score" real,
  "category" text,
  "ai_summary" text,
  "triaged_at" timestamp with time zone,
  "content_hash" text,
  "last_seen_at" timestamp with time zone,
  "is_stale" boolean,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone
);

CREATE TABLE public."invitation_response_rate_limit_events" (
  "id" bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  "subject_kind" text NOT NULL,
  "subject_digest" text NOT NULL,
  "occurred_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."mcp_connection_secrets" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "secret_value" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."mcp_connections" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "name" text NOT NULL,
  "server_url" text NOT NULL,
  "transport" text NOT NULL,
  "auth_type" text NOT NULL,
  "auth_secret_id" uuid,
  "allowed_tools" text[] NOT NULL,
  "status" text NOT NULL,
  "last_connected_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "preset_id" text
);

CREATE TABLE public."meeting_action_items" (
  "id" uuid NOT NULL,
  "meeting_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "owner_name" text,
  "owner_email" text,
  "task" text NOT NULL,
  "due_at" timestamp with time zone,
  "deliverable" text,
  "status" meeting_action_status NOT NULL,
  "confidence" numeric(5,4),
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "completed_at" timestamp with time zone
);

CREATE TABLE public."meeting_artifact_jobs" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "meeting_id" uuid NOT NULL,
  "artifact_key" text NOT NULL,
  "status" text NOT NULL,
  "attempt_token" uuid,
  "lease_expires_at" timestamp with time zone,
  "attempt_count" integer NOT NULL,
  "result" jsonb NOT NULL,
  "failure_reason" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "completed_at" timestamp with time zone
);

CREATE TABLE public."meeting_audio_segment_jobs" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "meeting_id" uuid NOT NULL,
  "segment_index" integer NOT NULL,
  "audio_sha256" text NOT NULL,
  "verified_duration_seconds" numeric(10,3) NOT NULL,
  "units" integer NOT NULL,
  "usage_reservation_id" uuid,
  "status" text NOT NULL,
  "attempt_token" uuid,
  "lease_expires_at" timestamp with time zone,
  "attempt_count" integer NOT NULL,
  "transcript_text" text,
  "transcribe_code" text,
  "failure_reason" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "completed_at" timestamp with time zone,
  "peak_input_level" smallint,
  "audio_bytes" integer
);

CREATE TABLE public."meeting_provider_bridge_status" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "external_session_id" text NOT NULL,
  "user_id" uuid NOT NULL,
  "event" text NOT NULL,
  "payload" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."meeting_recommendations" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "meeting_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "item_type" meeting_recommendation_type NOT NULL,
  "text" text NOT NULL,
  "confidence" numeric(5,4),
  "rank" integer NOT NULL,
  "source_context" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."meeting_requests" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "external_event_id" text,
  "organizer_email" text NOT NULL,
  "organizer_name" text,
  "title" text NOT NULL,
  "proposed_start" timestamp with time zone NOT NULL,
  "proposed_end" timestamp with time zone NOT NULL,
  "priority_score" real,
  "auto_action" text,
  "action_reasoning" text,
  "user_decision" text,
  "alternative_times" jsonb,
  "status" text NOT NULL,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone
);

CREATE TABLE public."meeting_sessions" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "title" text NOT NULL,
  "source" text NOT NULL,
  "status" meeting_status NOT NULL,
  "participants" jsonb NOT NULL,
  "tags" text[] NOT NULL,
  "capture_audio" boolean NOT NULL,
  "capture_screen" boolean NOT NULL,
  "capture_system_audio" boolean NOT NULL,
  "mic_device_id" text,
  "consent_confirmed" boolean NOT NULL,
  "consent_disclaimer_version" text,
  "transcript_status" text NOT NULL,
  "summary_status" text NOT NULL,
  "recommendations_status" text NOT NULL,
  "started_at" timestamp with time zone NOT NULL,
  "stopped_at" timestamp with time zone,
  "metadata" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "deleted_at" timestamp with time zone,
  "gated_by_plan" boolean NOT NULL,
  "paywall_required" boolean NOT NULL,
  "feature" feature_key NOT NULL,
  "usage_reservation_id" uuid,
  "recording_quota_exempt_reason" text
);

CREATE TABLE public."meeting_summaries" (
  "id" uuid NOT NULL,
  "meeting_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "style" meeting_summary_style NOT NULL,
  "headline" text,
  "summary_markdown" text NOT NULL,
  "decisions" jsonb NOT NULL,
  "risks" jsonb NOT NULL,
  "follow_up_email_draft" text,
  "model" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "follow_up_message_id" text,
  "follow_up_thread_id" text
);

CREATE TABLE public."meeting_transcript_segments" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "meeting_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "segment_index" integer NOT NULL,
  "started_at_ms" integer,
  "ended_at_ms" integer,
  "speaker_label" text,
  "text" text NOT NULL,
  "language_code" text,
  "confidence" numeric(5,4),
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."native_oauth_states" (
  "state_hash" text NOT NULL,
  "user_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "requested_scopes" text[] NOT NULL,
  "return_url" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."note_drawings" (
  "id" uuid NOT NULL,
  "note_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "scene" jsonb NOT NULL,
  "source_pdf_url" text,
  "source_pdf_name" text,
  "page_count" integer NOT NULL,
  "version" bigint NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."note_revisions" (
  "id" uuid NOT NULL,
  "note_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "version" bigint NOT NULL,
  "title" text NOT NULL,
  "content_json" jsonb NOT NULL,
  "content_markdown" text,
  "plain_text" text NOT NULL,
  "schema_version" integer NOT NULL,
  "reason" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."notes" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "title" text NOT NULL,
  "content_json" jsonb NOT NULL,
  "content_markdown" text,
  "plain_text" text NOT NULL,
  "excerpt" text GENERATED ALWAYS AS ("left"(plain_text, 280)) STORED,
  "schema_version" integer NOT NULL,
  "version" bigint NOT NULL,
  "last_mutation_id" uuid,
  "course_id" uuid,
  "course_name" text,
  "meeting_id" uuid,
  "tags" text[] NOT NULL,
  "source_provider" text NOT NULL,
  "source_external_id" text,
  "source_metadata" jsonb NOT NULL,
  "occurred_at" timestamp with time zone,
  "is_pinned" boolean NOT NULL,
  "archived_at" timestamp with time zone,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "usage_reservation_id" uuid,
  "sort_at" timestamp with time zone GENERATED ALWAYS AS (COALESCE(occurred_at, updated_at)) STORED
);

CREATE TABLE public."notification_delivery_attempts" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "queue_id" uuid NOT NULL,
  "attempt_number" integer NOT NULL,
  "channel" text NOT NULL,
  "worker_id" text NOT NULL,
  "claim_token" uuid NOT NULL,
  "provider" text,
  "provider_message_id" text,
  "correlation_id" text,
  "started_at" timestamp with time zone NOT NULL,
  "completed_at" timestamp with time zone,
  "outcome" text NOT NULL,
  "retryable" boolean,
  "error_code" text,
  "error_message" text
);

CREATE TABLE public."notification_delivery_logs" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "queue_id" uuid NOT NULL,
  "provider_message_id" text,
  "status" text NOT NULL,
  "error" text,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."notification_queue" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "channel" text NOT NULL,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "payload" jsonb NOT NULL,
  "scheduled_for" timestamp with time zone NOT NULL,
  "status" text NOT NULL,
  "attempts" integer NOT NULL,
  "last_error" text,
  "sent_at" timestamp with time zone,
  "idempotency_key" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "reminder_rule_id" uuid,
  "event_version" integer,
  "occurrence_key" text,
  "next_attempt_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone,
  "locked_at" timestamp with time zone,
  "locked_by" text,
  "claim_token" uuid,
  "lease_expires_at" timestamp with time zone,
  "last_attempt_at" timestamp with time zone,
  "max_attempts" integer NOT NULL,
  "failure_code" text
);

CREATE TABLE public."notification_scheduler_heartbeats" (
  "scheduler_id" text NOT NULL,
  "last_started_at" timestamp with time zone,
  "last_completed_at" timestamp with time zone,
  "last_status" text NOT NULL,
  "last_error" text,
  "last_metrics" jsonb NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."notification_subscriptions" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "channel" text NOT NULL,
  "provider" text,
  "endpoint" text NOT NULL,
  "p256dh" text,
  "auth" text,
  "device_label" text,
  "enabled" boolean NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."onboarding_responses" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "question_key" text NOT NULL,
  "response" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."outreach_leads" (
  "id" uuid NOT NULL,
  "email_normalized" text NOT NULL,
  "email" text NOT NULL,
  "contact_name" text,
  "org_name" text,
  "org_industry" text,
  "org_employee_count" integer,
  "country" text,
  "email_verified" boolean NOT NULL,
  "email_confidence" numeric,
  "email_source" text,
  "lead_quality_score" numeric,
  "provenance" jsonb,
  "source_file" text,
  "imported_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "niche" text,
  "city" text,
  "website" text
);

CREATE TABLE public."outreach_sends" (
  "id" uuid NOT NULL,
  "email_normalized" text NOT NULL,
  "program" text NOT NULL,
  "campaign_key" text NOT NULL,
  "sequence_step" smallint NOT NULL,
  "status" text NOT NULL,
  "skip_reason" text,
  "provider" text,
  "provider_message_id" text,
  "error" text,
  "queued_at" timestamp with time zone NOT NULL,
  "sent_at" timestamp with time zone
);

CREATE TABLE public."provider_operation_scheduler_heartbeats" (
  "scheduler_id" text NOT NULL,
  "last_started_at" timestamp with time zone,
  "last_completed_at" timestamp with time zone,
  "last_status" text NOT NULL,
  "last_error" text,
  "last_metrics" jsonb NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."referral_codes" (
  "user_id" uuid NOT NULL,
  "code" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."referrals" (
  "id" uuid NOT NULL,
  "referrer_user_id" uuid NOT NULL,
  "referred_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."reminder_migration_diagnostics" (
  "event_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "raw_reminder_schedule" text,
  "raw_reminded_at" text,
  "reason" text NOT NULL,
  "observed_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."sent_emails" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "recipient_to" text[] NOT NULL,
  "recipient_cc" text[],
  "recipient_bcc" text[],
  "subject" text NOT NULL,
  "body_preview" text,
  "provider_message_id" text,
  "sent_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."shared_calendar_events" (
  "calendar_id" uuid NOT NULL,
  "event_id" uuid NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."shared_calendar_invitations" (
  "id" uuid NOT NULL,
  "calendar_id" uuid NOT NULL,
  "inviter_user_id" uuid NOT NULL,
  "invited_email" text,
  "role" text NOT NULL,
  "token_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  "consumed_by" uuid,
  "declined_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."shared_calendar_members" (
  "id" uuid NOT NULL,
  "calendar_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role" text NOT NULL,
  "invited_email" text,
  "accepted_at" timestamp with time zone,
  "created_at" timestamp with time zone,
  "can_view_owner_calendar" boolean NOT NULL
);

CREATE TABLE public."shared_calendars" (
  "id" uuid NOT NULL,
  "name" text NOT NULL,
  "owner_id" uuid NOT NULL,
  "color" text,
  "description" text,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "calendar_type" text NOT NULL,
  "default_member_visibility" boolean NOT NULL
);

CREATE TABLE public."stripe_customers" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "user_id" uuid NOT NULL,
  "customer_id" text NOT NULL,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "deleted_at" timestamp with time zone
);

CREATE TABLE public."stripe_orders" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "checkout_session_id" text NOT NULL,
  "payment_intent_id" text NOT NULL,
  "customer_id" text NOT NULL,
  "amount_subtotal" bigint NOT NULL,
  "amount_total" bigint NOT NULL,
  "currency" text NOT NULL,
  "payment_status" text NOT NULL,
  "status" stripe_order_status NOT NULL,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "deleted_at" timestamp with time zone
);

CREATE TABLE public."stripe_subscriptions" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "customer_id" text NOT NULL,
  "subscription_id" text,
  "price_id" text,
  "current_period_start" bigint,
  "current_period_end" bigint,
  "cancel_at_period_end" boolean,
  "payment_method_brand" text,
  "payment_method_last4" text,
  "status" stripe_subscription_status NOT NULL,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "deleted_at" timestamp with time zone
);

CREATE TABLE public."study_courses" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "name" text NOT NULL,
  "weight" real NOT NULL,
  "color" text,
  "archived" boolean,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone
);

CREATE TABLE public."study_sessions" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "course_id" uuid NOT NULL,
  "duration_minutes" real NOT NULL,
  "notes" text,
  "logged_at" timestamp with time zone NOT NULL,
  "source" text,
  "event_id" uuid,
  "created_at" timestamp with time zone
);

CREATE TABLE public."sync_runs" (
  "id" uuid NOT NULL,
  "connection_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "started_at" timestamp with time zone NOT NULL,
  "ended_at" timestamp with time zone,
  "status" text NOT NULL,
  "events_fetched" integer NOT NULL,
  "events_inserted" integer NOT NULL,
  "events_updated" integer NOT NULL,
  "events_staled" integer NOT NULL,
  "error_detail" jsonb,
  "window_start" timestamp with time zone,
  "window_end" timestamp with time zone
);

CREATE TABLE public."task_blocks" (
  "id" uuid NOT NULL,
  "task_id" uuid NOT NULL,
  "user_event_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "block_state" text NOT NULL,
  "start_time" timestamp with time zone NOT NULL,
  "end_time" timestamp with time zone NOT NULL,
  "idempotency_key" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."tasks" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "title" text NOT NULL,
  "notes" text,
  "due_at" timestamp with time zone,
  "priority" text NOT NULL,
  "status" text NOT NULL,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "source_type" text NOT NULL,
  "source_ref" text,
  "estimated_hours" numeric(6,2),
  "study_plan_generated_at" timestamp with time zone,
  "study_plan_metadata" jsonb NOT NULL
);

CREATE TABLE public."trust_config" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "action" text NOT NULL,
  "trust_level" text NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."user_appearance" (
  "user_id" uuid NOT NULL,
  "background" jsonb NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "show_in_apps" boolean NOT NULL
);

CREATE TABLE public."user_events" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "start_time" timestamp with time zone NOT NULL,
  "end_time" timestamp with time zone NOT NULL,
  "status" text NOT NULL,
  "source" text,
  "commitment_state" text,
  "reminder_time" timestamp with time zone,
  "reminder_schedule" jsonb NOT NULL,
  "reminded_at" jsonb NOT NULL,
  "recurrence_rule" text,
  "parent_event_id" uuid,
  "is_recurring" boolean NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "conference_type" text,
  "conference_link" text,
  "conference_id" text,
  "conference_host_link" text,
  "conference_metadata" jsonb NOT NULL,
  "shared_calendar_id" uuid,
  "tags" text[],
  "kind" text NOT NULL,
  "task_id" uuid,
  "color" text,
  "location" text,
  "all_day" boolean NOT NULL,
  "version" integer NOT NULL,
  "availability_verification" text NOT NULL,
  "last_command_id" text
);

CREATE TABLE public."user_memory" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "content" text NOT NULL,
  "embedding" vector(1536),
  "category" text NOT NULL,
  "metadata" jsonb,
  "source" text,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone,
  "content_hash" text NOT NULL
);

CREATE TABLE public."user_rules" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "rule_text" text NOT NULL,
  "parsed_condition" jsonb NOT NULL,
  "action_filter" text[],
  "enabled" boolean,
  "priority" integer,
  "created_at" timestamp with time zone
);

CREATE TABLE public."user_settings" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "timezone" text NOT NULL,
  "week_start" text NOT NULL,
  "time_format" text NOT NULL,
  "show_week_numbers" boolean NOT NULL,
  "default_event_duration_minutes" integer NOT NULL,
  "default_event_color" text,
  "default_reminder_minutes" integer[] NOT NULL,
  "notify_in_app" boolean NOT NULL,
  "notify_email" boolean NOT NULL,
  "notify_sms" boolean NOT NULL,
  "notify_push" boolean NOT NULL,
  "quiet_hours_enabled" boolean NOT NULL,
  "quiet_hours_start" time without time zone NOT NULL,
  "quiet_hours_end" time without time zone NOT NULL,
  "auto_sync_enabled" boolean NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "feed_token" uuid,
  "show_public_holidays" boolean NOT NULL,
  "public_holiday_calendar_id" text NOT NULL,
  "billing_tier" billing_tier NOT NULL,
  "billing_status" text NOT NULL,
  "stripe_price_id" text,
  "stripe_subscription_id" text,
  "billing_cycle" text NOT NULL,
  "onboarding_completed_at" timestamp with time zone,
  "tour_completed_at" timestamp with time zone,
  "phone_number" text,
  "synced_event_reminders" boolean NOT NULL,
  "buffer_minutes" integer NOT NULL,
  "day_start_hour" integer NOT NULL,
  "day_end_hour" integer NOT NULL,
  "max_daily_scheduled_hours" integer NOT NULL,
  "phone_verified_at" timestamp with time zone,
  "sms_opt_out_at" timestamp with time zone,
  "sms_opt_in_at" timestamp with time zone,
  "phone_verification_code_hash" text,
  "phone_verification_expires_at" timestamp with time zone,
  "phone_verification_attempts" smallint NOT NULL,
  "welcome_guide_version" integer NOT NULL,
  "walkthrough_progress" jsonb,
  "calendar_scroll_direction" text NOT NULL,
  "birthday" date,
  "share_birthday_with_contacts" boolean NOT NULL,
  "mobile_onboarding_version" integer NOT NULL
);

CREATE TABLE public."wallet_accounts" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "wallet_address" text NOT NULL,
  "chain" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."workflow_dispatch_jobs" (
  "id" uuid NOT NULL,
  "workflow_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "action" text NOT NULL,
  "step_id" uuid,
  "dedupe_key" text NOT NULL,
  "status" text NOT NULL,
  "attempt_count" integer NOT NULL,
  "max_attempts" integer NOT NULL,
  "next_attempt_at" timestamp with time zone NOT NULL,
  "lease_expires_at" timestamp with time zone,
  "locked_by" text,
  "last_error" text,
  "payload" jsonb NOT NULL,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."workflow_steps" (
  "id" uuid NOT NULL,
  "workflow_id" uuid NOT NULL,
  "step_order" integer NOT NULL,
  "action" text NOT NULL,
  "params" jsonb NOT NULL,
  "status" text NOT NULL,
  "result" jsonb,
  "trust_level" text NOT NULL,
  "error" text,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone
);

CREATE TABLE public."workflows" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "status" text NOT NULL,
  "original_message" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."youtube_summary_job_items" (
  "id" uuid NOT NULL,
  "job_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "video_id" text NOT NULL,
  "video_url" text NOT NULL,
  "title" text,
  "status" text NOT NULL,
  "meeting_id" uuid,
  "error" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "attempt_count" integer NOT NULL,
  "lease_token" uuid,
  "lease_expires_at" timestamp with time zone,
  "ingestion_method" text
);

CREATE TABLE public."youtube_summary_jobs" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "playlist_url" text NOT NULL,
  "playlist_id" text,
  "status" text NOT NULL,
  "total_items" integer NOT NULL,
  "processed_items" integer NOT NULL,
  "succeeded_items" integer NOT NULL,
  "failed_items" integer NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "queue_tier" queue_tier NOT NULL,
  "available_after" timestamp with time zone,
  "gated_by_plan" boolean NOT NULL,
  "paywall_required" boolean NOT NULL,
  "estimated_ready_at" timestamp with time zone,
  "feature" feature_key NOT NULL,
  "job_type" text NOT NULL,
  "source_url" text,
  "action_id" uuid
);

CREATE OR REPLACE FUNCTION public.accept_calendar_event_invitation(p_invitation_id uuid)
 RETURNS TABLE(invitation_status text, participant_id uuid, recipient_event_id uuid, negotiation_job_id uuid, negotiation_job_status text, requires_negotiation boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  RETURN QUERY
  SELECT transition.invitation_status,
         transition.participant_id,
         transition.recipient_event_id,
         transition.negotiation_job_id,
         transition.negotiation_job_status,
         transition.requires_negotiation
    FROM public.calendar_event_invitation_response_transition(
      p_invitation_id, auth.uid(), 'accept', 'app', false
    ) AS transition;
END;
$function$;

CREATE OR REPLACE FUNCTION public.accept_contact_connection_request(p_request_id uuid, p_recipient_agent_did text, p_requester_agent_did text, p_recipient_agent_name text, p_requester_agent_name text, p_proxy_origin text)
 RETURNS TABLE(connection_id uuid, paired boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.accept_shared_calendar_invitation(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.attach_meeting_audio_segment_reservation(p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid := auth.uid();
  v_job public.meeting_audio_segment_jobs%ROWTYPE;
  v_reservation public.feature_usage_reservations%ROWTYPE;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_job
  FROM public.meeting_audio_segment_jobs
  WHERE id = p_job_id
    AND user_id = caller_id
  FOR UPDATE;

  IF v_job.id IS NULL
    OR v_job.status <> 'processing'
    OR v_job.attempt_token IS DISTINCT FROM p_attempt_token
  THEN
    RETURN jsonb_build_object('attached', false, 'stale', true);
  END IF;

  SELECT *
  INTO v_reservation
  FROM public.feature_usage_reservations
  WHERE id = p_reservation_id
    AND user_id = caller_id
    AND feature = 'meetings_transcription'::feature_key
    AND status = 'active'
    AND units = v_job.units
    AND week_start = date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  FOR UPDATE;

  IF v_reservation.id IS NULL
    OR v_reservation.idempotency_key <> ('meeting-audio:' || v_job.meeting_id::text || ':' || v_job.segment_index::text)
    OR (v_job.usage_reservation_id IS NOT NULL AND v_job.usage_reservation_id <> v_reservation.id)
  THEN
    RETURN jsonb_build_object('attached', false, 'stale', false);
  END IF;

  UPDATE public.meeting_audio_segment_jobs
  SET usage_reservation_id = v_reservation.id, updated_at = now()
  WHERE id = v_job.id;

  RETURN jsonb_build_object(
    'attached', true,
    'stale', false,
    'jobId', v_job.id,
    'reservationId', v_reservation.id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.attach_stripe_checkout_to_purchase_claim(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_session_id text, p_session_url text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  UPDATE public.billing_purchase_claims SET
    checkout_session_id = p_session_id,
    checkout_session_url = p_session_url,
    updated_at = now()
  WHERE id = p_claim_id
    AND user_id = p_user_id
    AND provider = 'stripe'
    AND claim_token = p_claim_token
    AND status = 'open'
    AND checkout_request_fingerprint IS NOT NULL
    AND lease_expires_at > now();
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.bind_stripe_purchase_claim_request(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_fingerprint text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid Checkout request fingerprint' USING ERRCODE = '22023';
  END IF;
  UPDATE public.billing_purchase_claims SET
    checkout_request_fingerprint = COALESCE(checkout_request_fingerprint, p_fingerprint),
    updated_at = now()
  WHERE id = p_claim_id
    AND user_id = p_user_id
    AND provider = 'stripe'
    AND claim_token = p_claim_token
    AND status = 'open'
    AND lease_expires_at > now()
    AND (checkout_request_fingerprint IS NULL OR checkout_request_fingerprint = p_fingerprint);
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.calendar_event_invitation_response_transition(p_invitation_id uuid, p_actor_id uuid, p_response text, p_via text, p_allow_revision boolean DEFAULT false)
 RETURNS TABLE(invitation_status text, participant_id uuid, recipient_event_id uuid, negotiation_job_id uuid, negotiation_job_status text, requires_negotiation boolean, transitioned boolean, response_recorded_at timestamp with time zone, response_recorded_via text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_invitation public.calendar_event_invitations%ROWTYPE;
  v_participant public.calendar_event_participants%ROWTYPE;
  v_recipient_event_id uuid;
  v_job public.calendar_invitation_negotiation_jobs%ROWTYPE;
  v_has_conflict boolean := false;
  v_reason text;
  v_sender_status text;
  v_now timestamptz := now();
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_response NOT IN ('accept', 'decline', 'reschedule') THEN
    RAISE EXCEPTION 'Invalid invitation response' USING ERRCODE = '22023';
  END IF;
  IF p_via NOT IN ('app', 'link', 'sms') THEN
    RAISE EXCEPTION 'Invalid invitation response channel' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_invitation
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.id = p_invitation_id
     AND invitation.recipient_user_id = p_actor_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Incoming invitation not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_participant
    FROM public.calendar_event_participants AS participant
   WHERE participant.invitation_id = v_invitation.id;
  v_recipient_event_id := v_participant.recipient_event_id;

  -- Preserve the authenticated accept RPC's existing retry receipts.
  IF NOT p_allow_revision
     AND p_response = 'accept'
     AND v_invitation.status IN ('accepted', 'negotiation_pending') THEN
    IF v_invitation.status = 'negotiation_pending' THEN
      SELECT * INTO v_job
        FROM public.calendar_invitation_negotiation_jobs AS job
       WHERE job.invitation_id = v_invitation.id;
      RETURN QUERY SELECT
        v_invitation.status,
        v_participant.id,
        v_participant.recipient_event_id,
        v_job.id,
        v_job.status,
        true,
        true,
        v_invitation.responded_at,
        v_invitation.responded_via;
    ELSE
      RETURN QUERY SELECT
        v_invitation.status,
        v_participant.id,
        v_participant.recipient_event_id,
        NULL::uuid,
        NULL::text,
        false,
        true,
        v_invitation.responded_at,
        v_invitation.responded_via;
    END IF;
    RETURN;
  END IF;

  IF NOT p_allow_revision AND v_invitation.status <> 'pending' THEN
    RAISE EXCEPTION 'Invitation is no longer pending' USING ERRCODE = 'P0002';
  END IF;

  IF v_invitation.status = 'cancelled' THEN
    RAISE EXCEPTION 'Invitation is no longer available' USING ERRCODE = 'P0002';
  END IF;

  IF p_response = 'decline' THEN
    UPDATE public.user_events AS event
       SET status = 'canceled',
           version = COALESCE(event.version, 1) + 1,
           updated_at = v_now
     WHERE event.id = v_participant.recipient_event_id
       AND event.user_id = v_invitation.recipient_user_id
       AND event.status <> 'canceled';

    UPDATE public.calendar_event_participants
       SET state = 'cancelled', updated_at = v_now
     WHERE invitation_id = v_invitation.id;

    UPDATE public.calendar_invitation_negotiation_jobs
       SET status = 'cancelled', updated_at = v_now
     WHERE invitation_id = v_invitation.id
       AND status NOT IN ('completed', 'cancelled');

    UPDATE public.calendar_event_invitations
       SET status = 'declined', responded_at = v_now, responded_via = p_via
     WHERE id = v_invitation.id;

    RETURN QUERY SELECT
      'declined'::text,
      v_participant.id,
      v_participant.recipient_event_id,
      NULL::uuid,
      NULL::text,
      false,
      true,
      v_now,
      p_via;
    RETURN;
  END IF;

  -- Accepting or requesting another time still requires the original sender
  -- event and bilateral connection to be live.
  SELECT event.status INTO v_sender_status
    FROM public.user_events AS event
   WHERE event.id = v_invitation.sender_event_id
     AND event.user_id = v_invitation.sender_user_id;
  IF v_sender_status IS NULL OR v_sender_status = 'canceled' THEN
    UPDATE public.calendar_event_invitations
       SET status = 'cancelled', cancelled_at = v_now,
           responded_at = COALESCE(responded_at, v_now)
     WHERE id = v_invitation.id;
    RETURN QUERY SELECT
      'cancelled'::text,
      v_participant.id,
      v_participant.recipient_event_id,
      NULL::uuid,
      NULL::text,
      false,
      true,
      v_invitation.responded_at,
      v_invitation.responded_via;
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.contact_connections AS connection
     WHERE connection.id = v_invitation.contact_connection_id
       AND connection.status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.claw_agent_pairs AS pair
     WHERE pair.contact_connection_id = v_invitation.contact_connection_id
       AND pair.user_id = v_invitation.recipient_user_id
       AND pair.local_did = v_invitation.recipient_agent_did
       AND pair.peer_did = v_invitation.sender_agent_did
       AND pair.status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.claw_agent_pairs AS pair
     WHERE pair.contact_connection_id = v_invitation.contact_connection_id
       AND pair.user_id = v_invitation.sender_user_id
       AND pair.local_did = v_invitation.sender_agent_did
       AND pair.peer_did = v_invitation.recipient_agent_did
       AND pair.status = 'active'
  ) THEN
    RAISE EXCEPTION 'The contact or agent connection is no longer active'
      USING ERRCODE = '42501';
  END IF;

  IF p_response = 'reschedule' THEN
    v_reason := 'recipient_reschedule';
    v_has_conflict := true;
  ELSIF v_invitation.invitation_kind = 'fixed' THEN
    SELECT EXISTS (
      SELECT 1
        FROM public.user_events AS event
       WHERE event.user_id = p_actor_id
         AND event.status IN ('proposed', 'tentative', 'confirmed', 'scheduled', 'locked')
         AND event.start_time < v_invitation.proposed_end_time
         AND event.end_time > v_invitation.proposed_start_time
         AND (v_recipient_event_id IS NULL OR event.id <> v_recipient_event_id)
    ) INTO v_has_conflict;
  END IF;

  IF p_response = 'reschedule'
     OR v_invitation.invitation_kind = 'flexible'
     OR v_has_conflict THEN
    v_reason := COALESCE(v_reason, CASE
      WHEN v_invitation.invitation_kind = 'flexible' THEN 'flexible_request'
      ELSE 'fixed_conflict'
    END);

    UPDATE public.user_events AS event
       SET status = 'canceled',
           version = COALESCE(event.version, 1) + 1,
           updated_at = v_now
     WHERE event.id = v_participant.recipient_event_id
       AND event.user_id = v_invitation.recipient_user_id
       AND event.status <> 'canceled';

    INSERT INTO public.calendar_event_participants (
      invitation_id, contact_connection_id, sender_user_id, recipient_user_id,
      sender_event_id, recipient_event_id, state
    ) VALUES (
      v_invitation.id, v_invitation.contact_connection_id,
      v_invitation.sender_user_id, v_invitation.recipient_user_id,
      v_invitation.sender_event_id, v_recipient_event_id,
      'negotiation_pending'
    )
    ON CONFLICT (invitation_id) DO UPDATE SET
      state = 'negotiation_pending',
      updated_at = v_now
    RETURNING * INTO v_participant;

    INSERT INTO public.calendar_invitation_negotiation_jobs (
      invitation_id, participant_id, contact_connection_id, sender_user_id,
      recipient_user_id, reason, status, attempts, available_at, payload
    ) VALUES (
      v_invitation.id, v_participant.id, v_invitation.contact_connection_id,
      v_invitation.sender_user_id, v_invitation.recipient_user_id,
      v_reason, 'pending', 0, v_now,
      jsonb_build_object(
        'invitation_id', v_invitation.id,
        'kind', v_invitation.invitation_kind,
        'title', v_invitation.event_title,
        'duration_minutes', v_invitation.duration_minutes,
        'timeframe_start', COALESCE(v_invitation.timeframe_start, v_invitation.proposed_start_time),
        'timeframe_end', COALESCE(v_invitation.timeframe_end, v_invitation.proposed_end_time),
        'timezone', v_invitation.timezone,
        'sender_agent_did', v_invitation.sender_agent_did,
        'recipient_agent_did', v_invitation.recipient_agent_did
      )
    )
    ON CONFLICT (invitation_id) DO UPDATE SET
      participant_id = EXCLUDED.participant_id,
      reason = EXCLUDED.reason,
      status = 'pending',
      negotiation_id = NULL,
      attempts = 0,
      available_at = v_now,
      claimed_at = NULL,
      last_error = NULL,
      payload = EXCLUDED.payload,
      updated_at = v_now,
      completed_at = NULL
    RETURNING * INTO v_job;

    UPDATE public.calendar_event_invitations
       SET status = 'negotiation_pending', responded_at = v_now, responded_via = p_via
     WHERE id = v_invitation.id;

    RETURN QUERY SELECT
      'negotiation_pending'::text,
      v_participant.id,
      v_participant.recipient_event_id,
      v_job.id,
      v_job.status,
      true,
      true,
      v_now,
      p_via;
    RETURN;
  END IF;

  -- Free fixed acceptance. Reuse a cancelled recipient copy when possible so
  -- corrections do not create duplicate calendar history.
  IF v_recipient_event_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.user_events AS event
     WHERE event.id = v_recipient_event_id
       AND event.user_id = v_invitation.recipient_user_id
  ) THEN
    UPDATE public.user_events
       SET title = v_invitation.event_title,
           description = v_invitation.event_description,
           start_time = v_invitation.proposed_start_time,
           end_time = v_invitation.proposed_end_time,
           status = 'confirmed',
           source = 'invitation',
           commitment_state = 'acknowledged',
           color = v_invitation.event_color,
           location = v_invitation.event_location,
           all_day = v_invitation.all_day,
           availability_verification = 'not_required',
           version = COALESCE(version, 1) + 1,
           updated_at = v_now
     WHERE id = v_recipient_event_id;
  ELSE
    INSERT INTO public.user_events (
      user_id, title, description, start_time, end_time, status, source,
      commitment_state, color, location, all_day, availability_verification,
      version, last_command_id
    ) VALUES (
      p_actor_id, v_invitation.event_title, v_invitation.event_description,
      v_invitation.proposed_start_time, v_invitation.proposed_end_time,
      'confirmed', 'invitation', 'acknowledged', v_invitation.event_color,
      v_invitation.event_location, v_invitation.all_day, 'not_required', 1,
      'calendar-invitation:' || v_invitation.id::text || ':recipient'
    )
    RETURNING id INTO v_recipient_event_id;
  END IF;

  INSERT INTO public.calendar_event_participants (
    invitation_id, contact_connection_id, sender_user_id, recipient_user_id,
    sender_event_id, recipient_event_id, state
  ) VALUES (
    v_invitation.id, v_invitation.contact_connection_id,
    v_invitation.sender_user_id, v_invitation.recipient_user_id,
    v_invitation.sender_event_id, v_recipient_event_id, 'acknowledged'
  )
  ON CONFLICT (invitation_id) DO UPDATE SET
    recipient_event_id = EXCLUDED.recipient_event_id,
    state = 'acknowledged',
    updated_at = v_now
  RETURNING * INTO v_participant;

  UPDATE public.calendar_invitation_negotiation_jobs
     SET status = 'cancelled', updated_at = v_now
   WHERE invitation_id = v_invitation.id
     AND status NOT IN ('completed', 'cancelled');

  UPDATE public.calendar_event_invitations
     SET status = 'accepted', responded_at = v_now, responded_via = p_via
   WHERE id = v_invitation.id;

  RETURN QUERY SELECT
    'accepted'::text,
    v_participant.id,
    v_recipient_event_id,
    NULL::uuid,
    NULL::text,
    false,
    true,
    v_now,
    p_via;
END;
$function$;

CREATE OR REPLACE FUNCTION public.can_link_event_to_shared_calendar(p_event_id uuid, p_calendar_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.user_events ue
    WHERE ue.id = p_event_id AND ue.user_id = p_user_id
  )
  AND EXISTS (
    SELECT 1
    FROM public.shared_calendar_members scm
    WHERE scm.calendar_id = p_calendar_id
      AND scm.user_id = p_user_id
      AND scm.accepted_at IS NOT NULL
      AND scm.role IN ('owner', 'editor')
  );
$function$;

CREATE OR REPLACE FUNCTION public.cancel_calendar_event_invitation(p_invitation_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_invitation public.calendar_event_invitations%ROWTYPE;
BEGIN
  SELECT * INTO v_invitation
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.id = p_invitation_id
     AND invitation.sender_user_id = v_actor_id
     AND invitation.status IN ('pending', 'accepted', 'negotiation_pending')
   FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.calendar_event_invitations
     SET status = 'cancelled', cancelled_at = now(), responded_at = COALESCE(responded_at, now())
   WHERE id = v_invitation.id;

  UPDATE public.calendar_event_participants
     SET state = 'cancelled', updated_at = now()
   WHERE invitation_id = v_invitation.id;

  UPDATE public.user_events AS event
     SET status = 'canceled', version = COALESCE(event.version, 1) + 1, updated_at = now()
    FROM public.calendar_event_participants AS participant
   WHERE participant.invitation_id = v_invitation.id
     AND participant.recipient_event_id = event.id
     AND event.user_id = v_invitation.recipient_user_id;

  UPDATE public.calendar_invitation_negotiation_jobs
     SET status = 'cancelled', updated_at = now()
   WHERE invitation_id = v_invitation.id
     AND status NOT IN ('completed', 'cancelled');

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_calendar_invitation_copies_for_deleted_connection()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  UPDATE public.user_events AS recipient_event
     SET status = 'canceled',
         version = COALESCE(recipient_event.version, 1) + 1,
         updated_at = now()
    FROM public.calendar_event_participants AS participant
   WHERE participant.contact_connection_id = OLD.id
     AND participant.recipient_event_id = recipient_event.id;
  RETURN OLD;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_calendar_invitations_for_deleted_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status <> 'canceled' OR OLD.status = 'canceled' THEN
      RETURN NEW;
    END IF;
  END IF;

  UPDATE public.user_events AS recipient_event
     SET status = 'canceled',
         version = COALESCE(recipient_event.version, 1) + 1,
         updated_at = now()
    FROM public.calendar_event_participants AS participant
   WHERE participant.sender_event_id = OLD.id
     AND participant.recipient_event_id = recipient_event.id;

  UPDATE public.calendar_event_invitations
     SET status = 'cancelled', cancelled_at = now(), responded_at = COALESCE(responded_at, now())
   WHERE sender_event_id = OLD.id
     AND status IN ('pending', 'accepted', 'negotiation_pending');

  UPDATE public.calendar_event_participants
     SET state = 'cancelled', updated_at = now()
   WHERE sender_event_id = OLD.id;

  UPDATE public.calendar_invitation_negotiation_jobs AS job
     SET status = 'cancelled', updated_at = now()
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.sender_event_id = OLD.id
     AND job.invitation_id = invitation.id
     AND job.status NOT IN ('completed', 'cancelled');

  IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
  RETURN OLD;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_calendar_invitations_for_revoked_connection()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF OLD.status = 'active' AND NEW.status = 'revoked' THEN
    UPDATE public.calendar_event_invitations
       SET status = 'cancelled', cancelled_at = now(), responded_at = COALESCE(responded_at, now())
     WHERE contact_connection_id = NEW.id
       AND status IN ('pending', 'negotiation_pending');

    UPDATE public.calendar_event_participants
       SET state = 'cancelled', updated_at = now()
     WHERE contact_connection_id = NEW.id
       AND state = 'negotiation_pending';

    UPDATE public.calendar_invitation_negotiation_jobs
       SET status = 'cancelled', updated_at = now()
     WHERE contact_connection_id = NEW.id
       AND status NOT IN ('completed', 'cancelled');
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_contact_connection_request(p_request_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.claim_billing_purchase_for_user(p_user_id uuid, p_provider text, p_plan_key text, p_claim_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_claim public.billing_purchase_claims%ROWTYPE;
  v_conflict_provider text;
  v_now timestamptz := now();
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_claim_token IS NULL
    OR p_provider NOT IN ('stripe', 'app_store')
    OR p_plan_key NOT IN ('pro_monthly', 'pro_annual', 'max_monthly', 'max_annual')
  THEN
    RAISE EXCEPTION 'Invalid purchase claim' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('billing-purchase:' || p_user_id::text, 0));

  -- Recoverable payment states are commerce conflicts even when they no longer
  -- grant product access. Starting another provider can otherwise double bill.
  -- Admin-granted developer access is not a billing relationship and is
  -- excluded so developers can test real purchases.
  SELECT subscription.provider
  INTO v_conflict_provider
  FROM public.billing_provider_subscriptions AS subscription
  WHERE subscription.user_id = p_user_id
    AND subscription.environment = 'production'
    AND subscription.status IN (
      'active', 'trialing', 'grace_period', 'past_due', 'paused',
      'incomplete', 'unpaid'
    )
    AND NOT (p_provider = 'app_store' AND subscription.provider = 'app_store')
    AND NOT (subscription.provider = 'admin' AND subscription.billing_tier = 'dev')
  ORDER BY subscription.updated_at DESC
  LIMIT 1;

  IF v_conflict_provider IS NOT NULL THEN
    RETURN jsonb_build_object(
      'outcome', 'subscription_conflict',
      'provider', v_conflict_provider
    );
  END IF;

  SELECT * INTO v_claim
  FROM public.billing_purchase_claims
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_claim.id IS NOT NULL
    AND v_claim.lease_expires_at > v_now
    AND v_claim.status IN ('open', 'pending', 'completed')
  THEN
    IF v_claim.status = 'open'
      AND v_claim.provider = 'stripe'
      AND p_provider = 'stripe'
      AND v_claim.plan_key = p_plan_key
    THEN
      IF v_claim.checkout_session_id IS NULL THEN
        -- A network timeout may have hidden a successfully-created Checkout
        -- session. Resume with the original token/idempotency key; never open a
        -- second payment or release an ambiguous first attempt.
        RETURN jsonb_build_object(
          'outcome', 'resume',
          'claimId', v_claim.id,
          'claimToken', v_claim.claim_token,
          'provider', v_claim.provider,
          'planKey', v_claim.plan_key,
          'leaseExpiresAt', v_claim.lease_expires_at
        );
      END IF;
      RETURN jsonb_build_object(
        'outcome', 'existing',
        'claimId', v_claim.id,
        'provider', v_claim.provider,
        'planKey', v_claim.plan_key,
        'leaseExpiresAt', v_claim.lease_expires_at,
        'checkoutSessionId', v_claim.checkout_session_id,
        'checkoutSessionUrl', v_claim.checkout_session_url
      );
    END IF;

    RETURN jsonb_build_object(
      'outcome', CASE WHEN v_claim.status = 'completed' THEN 'subscription_conflict' ELSE 'busy' END,
      'claimId', v_claim.id,
      'provider', v_claim.provider,
      'leaseExpiresAt', v_claim.lease_expires_at,
      'retryAfterSeconds', CASE
        WHEN v_claim.lease_expires_at = 'infinity'::timestamptz THEN NULL
        ELSE greatest(
          1,
          least(
            2147483647::numeric,
            ceil(extract(epoch FROM (v_claim.lease_expires_at - v_now)))
          )::integer
        )
      END
    );
  END IF;

  IF v_claim.id IS NULL THEN
    INSERT INTO public.billing_purchase_claims (
      user_id, provider, plan_key, claim_token, status, lease_expires_at,
      attempt_started_at
    ) VALUES (
      p_user_id, p_provider, p_plan_key, p_claim_token, 'open',
      v_now + CASE WHEN p_provider = 'app_store' THEN interval '2 hours' ELSE interval '35 minutes' END,
      v_now
    ) RETURNING * INTO v_claim;
  ELSE
    UPDATE public.billing_purchase_claims SET
      provider = p_provider,
      plan_key = p_plan_key,
      claim_token = p_claim_token,
      status = 'open',
      lease_expires_at = v_now
        + CASE WHEN p_provider = 'app_store' THEN interval '2 hours' ELSE interval '35 minutes' END,
      checkout_session_id = NULL,
      checkout_session_url = NULL,
      checkout_request_fingerprint = NULL,
      release_reason = NULL,
      attempt_started_at = v_now,
      completed_at = NULL,
      updated_at = v_now
    WHERE id = v_claim.id
    RETURNING * INTO v_claim;
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'claimed',
    'claimId', v_claim.id,
    'claimToken', v_claim.claim_token,
    'provider', v_claim.provider,
    'planKey', v_claim.plan_key,
    'leaseExpiresAt', v_claim.lease_expires_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_event_command(p_idempotency_key text, p_operation text, p_expected_version integer DEFAULT NULL::integer)
 RETURNS TABLE(claimed boolean, command_id uuid, command_status text, user_event_id uuid, receipt jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_command public.event_commands%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF p_operation NOT IN ('create', 'update', 'cancel') THEN
    RAISE EXCEPTION 'INVALID_EVENT_OPERATION' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.event_commands (
    user_id, idempotency_key, operation, status, expected_version
  ) VALUES (
    v_user_id, p_idempotency_key, p_operation, 'processing', p_expected_version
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
  WHERE user_id = v_user_id AND idempotency_key = p_idempotency_key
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
$function$;

CREATE OR REPLACE FUNCTION public.claim_event_command_for_user(p_user_id uuid, p_idempotency_key text, p_operation text, p_expected_version integer DEFAULT NULL::integer)
 RETURNS TABLE(claimed boolean, command_id uuid, command_status text, user_event_id uuid, receipt jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.claim_event_provider_operations(p_worker_id text, p_limit integer DEFAULT 25, p_now timestamp with time zone DEFAULT now(), p_lease_seconds integer DEFAULT 120)
 RETURNS SETOF event_provider_operations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- Recover work whose process died while holding the lease.
  UPDATE public.event_provider_operations
     SET status = 'retry', locked_at = NULL, locked_by = NULL,
         next_attempt_at = p_now, updated_at = p_now,
         last_error = COALESCE(last_error, 'WORKER_LEASE_EXPIRED')
   WHERE status = 'processing'
     AND locked_at < p_now - make_interval(secs => greatest(p_lease_seconds, 30));

  RETURN QUERY
  WITH candidates AS (
    SELECT id
      FROM public.event_provider_operations
     WHERE status IN ('pending', 'retry')
       AND next_attempt_at <= p_now
       AND attempts < 8
     ORDER BY next_attempt_at, created_at
     LIMIT greatest(1, least(p_limit, 100))
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.event_provider_operations operation
       SET status = 'processing', attempts = operation.attempts + 1,
           locked_at = p_now, locked_by = p_worker_id, updated_at = p_now
      FROM candidates
     WHERE operation.id = candidates.id
    RETURNING operation.*
  )
  SELECT * FROM claimed;
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_meeting_artifact_job(p_user_id uuid, p_meeting_id uuid, p_artifact_key text, p_attempt_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid := auth.uid();
  caller_role text := COALESCE(auth.role(), '');
  owner_id uuid;
  v_job public.meeting_artifact_jobs%ROWTYPE;
  v_now timestamptz := now();
BEGIN
  owner_id := CASE WHEN caller_role = 'service_role' THEN p_user_id ELSE caller_id END;
  IF owner_id IS NULL
    OR (caller_role <> 'service_role' AND p_user_id IS DISTINCT FROM caller_id)
  THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_artifact_key IS NULL
    OR p_artifact_key NOT IN ('transcription', 'summary', 'recommendations', 'action_items', 'follow_up_events')
    OR p_attempt_token IS NULL
  THEN
    RAISE EXCEPTION 'Invalid artifact claim' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.meeting_sessions AS meeting
    WHERE meeting.id = p_meeting_id
      AND meeting.user_id = owner_id
      AND meeting.deleted_at IS NULL
      AND (
        meeting.recording_quota_exempt_reason = 'note_import'
        OR EXISTS (
          SELECT 1
          FROM public.feature_usage_reservations AS reservation
          WHERE reservation.id = meeting.usage_reservation_id
            AND reservation.user_id = meeting.user_id
            AND reservation.feature = 'meetings_recorded'::feature_key
            AND reservation.status = 'active'
            AND reservation.units = 1
        )
      )
  ) THEN
    RAISE EXCEPTION 'A recorded-meeting reservation is required for artifact processing' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    owner_id::text || ':' || p_meeting_id::text || ':' || p_artifact_key,
    0
  ));

  SELECT *
  INTO v_job
  FROM public.meeting_artifact_jobs AS job
  WHERE job.user_id = owner_id
    AND job.meeting_id = p_meeting_id
    AND job.artifact_key = p_artifact_key
  FOR UPDATE;

  IF v_job.id IS NOT NULL AND v_job.status = 'succeeded' THEN
    RETURN jsonb_build_object(
      'outcome', 'succeeded',
      'jobId', v_job.id,
      'result', v_job.result,
      'idempotent', true
    );
  END IF;

  IF v_job.id IS NOT NULL
    AND v_job.status = 'processing'
    AND v_job.lease_expires_at > v_now
  THEN
    RETURN jsonb_build_object(
      'outcome', 'processing',
      'jobId', v_job.id,
      'result', v_job.result,
      'retryAfterSeconds', greatest(1, ceil(extract(epoch FROM (v_job.lease_expires_at - v_now)))::integer),
      'idempotent', true
    );
  END IF;

  IF v_job.id IS NOT NULL AND v_job.attempt_count >= 3 THEN
    RETURN jsonb_build_object(
      'outcome', 'exhausted',
      'jobId', v_job.id,
      'result', v_job.result,
      'idempotent', true
    );
  END IF;

  IF v_job.id IS NULL THEN
    INSERT INTO public.meeting_artifact_jobs (
      user_id,
      meeting_id,
      artifact_key,
      status,
      attempt_token,
      lease_expires_at
    ) VALUES (
      owner_id,
      p_meeting_id,
      p_artifact_key,
      'processing',
      p_attempt_token,
      v_now + interval '30 minutes'
    )
    RETURNING * INTO v_job;
  ELSE
    UPDATE public.meeting_artifact_jobs
    SET
      status = 'processing',
      attempt_token = p_attempt_token,
      lease_expires_at = v_now + interval '30 minutes',
      attempt_count = attempt_count + 1,
      failure_reason = NULL,
      completed_at = NULL,
      updated_at = v_now
    WHERE id = v_job.id
    RETURNING * INTO v_job;
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'claimed',
    'jobId', v_job.id,
    'result', v_job.result,
    'leaseExpiresAt', v_job.lease_expires_at,
    'attemptCount', v_job.attempt_count,
    'idempotent', v_job.attempt_count > 1
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_meeting_audio_segment(p_meeting_id uuid, p_segment_index integer, p_audio_sha256 text, p_verified_duration_seconds numeric, p_units integer, p_attempt_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid := auth.uid();
  v_job public.meeting_audio_segment_jobs%ROWTYPE;
  v_now timestamptz := now();
  v_hash text := lower(COALESCE(p_audio_sha256, ''));
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_segment_index IS NULL OR p_segment_index < 0 OR p_segment_index > 100000 THEN
    RAISE EXCEPTION 'Invalid segment index' USING ERRCODE = '22023';
  END IF;
  IF v_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid audio digest' USING ERRCODE = '22023';
  END IF;
  IF p_verified_duration_seconds IS NULL
    OR p_verified_duration_seconds <= 0
    OR p_verified_duration_seconds > 90
    OR p_units IS NULL
    OR p_units <= 0
  THEN
    RAISE EXCEPTION 'Invalid verified audio usage' USING ERRCODE = '22023';
  END IF;
  IF p_attempt_token IS NULL THEN
    RAISE EXCEPTION 'Attempt token is required' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.meeting_sessions AS meeting
    WHERE meeting.id = p_meeting_id
      AND meeting.user_id = caller_id
      AND meeting.deleted_at IS NULL
      AND meeting.status IN ('recording'::meeting_status, 'processing'::meeting_status)
  ) THEN
    RAISE EXCEPTION 'Meeting is not accepting audio' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    caller_id::text || ':' || p_meeting_id::text || ':' || p_segment_index::text,
    0
  ));

  SELECT *
  INTO v_job
  FROM public.meeting_audio_segment_jobs AS job
  WHERE job.user_id = caller_id
    AND job.meeting_id = p_meeting_id
    AND job.segment_index = p_segment_index
  FOR UPDATE;

  IF v_job.id IS NOT NULL
    AND (v_job.audio_sha256 <> v_hash OR v_job.units <> p_units)
  THEN
    RETURN jsonb_build_object(
      'outcome', 'conflict',
      'jobId', v_job.id,
      'status', v_job.status,
      'idempotent', false
    );
  END IF;

  IF v_job.id IS NOT NULL AND v_job.status = 'succeeded' THEN
    RETURN jsonb_build_object(
      'outcome', 'succeeded',
      'jobId', v_job.id,
      'status', v_job.status,
      'reservationId', v_job.usage_reservation_id,
      'transcript', v_job.transcript_text,
      'transcribeCode', v_job.transcribe_code,
      'idempotent', true
    );
  END IF;

  IF v_job.id IS NOT NULL
    AND v_job.status = 'processing'
    AND v_job.lease_expires_at > v_now
  THEN
    RETURN jsonb_build_object(
      'outcome', 'processing',
      'jobId', v_job.id,
      'status', v_job.status,
      'reservationId', v_job.usage_reservation_id,
      'retryAfterSeconds', greatest(1, ceil(extract(epoch FROM (v_job.lease_expires_at - v_now)))::integer),
      'idempotent', true
    );
  END IF;

  IF v_job.id IS NULL THEN
    INSERT INTO public.meeting_audio_segment_jobs (
      user_id,
      meeting_id,
      segment_index,
      audio_sha256,
      verified_duration_seconds,
      units,
      status,
      attempt_token,
      lease_expires_at
    ) VALUES (
      caller_id,
      p_meeting_id,
      p_segment_index,
      v_hash,
      p_verified_duration_seconds,
      p_units,
      'processing',
      p_attempt_token,
      v_now + interval '90 seconds'
    )
    RETURNING * INTO v_job;
  ELSE
    UPDATE public.meeting_audio_segment_jobs
    SET
      status = 'processing',
      attempt_token = p_attempt_token,
      lease_expires_at = v_now + interval '90 seconds',
      verified_duration_seconds = p_verified_duration_seconds,
      attempt_count = attempt_count + 1,
      transcript_text = NULL,
      transcribe_code = NULL,
      failure_reason = NULL,
      completed_at = NULL,
      updated_at = v_now
    WHERE id = v_job.id
    RETURNING * INTO v_job;
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'claimed',
    'jobId', v_job.id,
    'status', v_job.status,
    'reservationId', v_job.usage_reservation_id,
    'leaseExpiresAt', v_job.lease_expires_at,
    'attemptCount', v_job.attempt_count,
    'idempotent', v_job.attempt_count > 1
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_notification_jobs(p_worker_id text, p_limit integer DEFAULT 100, p_now timestamp with time zone DEFAULT now(), p_lease_seconds integer DEFAULT 120)
 RETURNS SETOF notification_queue
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.notification_queue%ROWTYPE;
  v_claimed public.notification_queue%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF char_length(COALESCE(p_worker_id, '')) NOT BETWEEN 1 AND 120
    OR p_limit NOT BETWEEN 1 AND 500
    OR p_lease_seconds NOT BETWEEN 30 AND 900 THEN
    RAISE EXCEPTION 'Invalid claim parameters' USING ERRCODE = '22023';
  END IF;

  UPDATE public.notification_delivery_attempts attempt
  SET completed_at = p_now,
      outcome = 'abandoned',
      retryable = true,
      error_code = 'CLAIM_LEASE_EXPIRED',
      error_message = 'Worker claim lease expired before settlement'
  FROM public.notification_queue q
  WHERE q.id = attempt.queue_id
    AND q.status = 'processing'
    AND q.lease_expires_at <= p_now
    AND attempt.claim_token = q.claim_token
    AND attempt.outcome = 'started';

  UPDATE public.notification_queue
  SET status = CASE WHEN attempts >= max_attempts THEN 'dead_letter' ELSE 'retry' END,
      next_attempt_at = p_now,
      failure_code = 'CLAIM_LEASE_EXPIRED',
      last_error = 'Worker claim lease expired before settlement',
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE status = 'processing'
    AND lease_expires_at <= p_now;

  UPDATE public.notification_queue
  SET status = 'expired',
      failure_code = 'NOTIFICATION_JOB_EXPIRED',
      last_error = 'Notification expired before it could be delivered',
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE status IN ('pending', 'retry')
    AND expires_at IS NOT NULL
    AND expires_at <= p_now;

  UPDATE public.notification_queue q
  SET status = 'canceled',
      failure_code = 'NOTIFICATION_JOB_OBSOLETE',
      last_error = 'Canonical event no longer matches this notification job',
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE q.entity_type = 'event'
    AND q.status IN ('pending', 'retry')
    AND NOT EXISTS (
      SELECT 1
      FROM public.user_events event
      WHERE event.id = q.entity_id
        AND event.user_id = q.user_id
        AND event.status NOT IN ('canceled', 'completed')
        AND (q.event_version IS NULL OR event.version = q.event_version)
        AND (
          NOT (q.payload ? 'start_time')
          OR public.try_timestamptz(q.payload ->> 'start_time') IS NULL
          OR event.start_time = public.try_timestamptz(q.payload ->> 'start_time')
        )
    );

  FOR v_job IN
    SELECT q.*
    FROM public.notification_queue q
    WHERE q.status IN ('pending', 'retry')
      AND q.scheduled_for <= p_now
      AND q.next_attempt_at <= p_now
      AND q.attempts < q.max_attempts
      AND (q.expires_at IS NULL OR q.expires_at > p_now)
    ORDER BY q.scheduled_for, q.id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  LOOP
    UPDATE public.notification_queue
    SET status = 'processing',
        attempts = attempts + 1,
        last_attempt_at = p_now,
        locked_at = p_now,
        locked_by = p_worker_id,
        claim_token = gen_random_uuid(),
        lease_expires_at = p_now + make_interval(secs => p_lease_seconds)
    WHERE id = v_job.id
    RETURNING * INTO v_claimed;

    INSERT INTO public.notification_delivery_attempts (
      queue_id, attempt_number, channel, worker_id, claim_token,
      started_at, outcome, correlation_id
    ) VALUES (
      v_claimed.id,
      v_claimed.attempts,
      v_claimed.channel,
      p_worker_id,
      v_claimed.claim_token,
      p_now,
      'started',
      v_claimed.claim_token::text
    );

    RETURN NEXT v_claimed;
  END LOOP;
  RETURN;
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_youtube_summary_item(p_lease_token uuid, p_lease_seconds integer DEFAULT 900)
 RETURNS TABLE(item_id uuid, job_id uuid, user_id uuid, video_id text, video_url text, title text, lease_token uuid, attempt_count integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item public.youtube_summary_job_items%ROWTYPE;
BEGIN
  SELECT i.* INTO v_item
  FROM public.youtube_summary_job_items i
  JOIN public.youtube_summary_jobs j ON j.id = i.job_id
  WHERE (
      i.status = 'queued'
      OR (i.status = 'processing' AND i.lease_expires_at < now())
    )
    AND j.status IN ('queued', 'processing')
    AND (j.available_after IS NULL OR j.available_after <= now())
  ORDER BY j.queue_tier, i.created_at
  FOR UPDATE OF i SKIP LOCKED
  LIMIT 1;

  IF v_item.id IS NULL THEN RETURN; END IF;

  UPDATE public.youtube_summary_job_items AS claimed
  SET status = 'processing',
      lease_token = p_lease_token,
      lease_expires_at = now() + make_interval(secs => LEAST(GREATEST(p_lease_seconds, 60), 3600)),
      attempt_count = claimed.attempt_count + 1,
      error = NULL,
      updated_at = now()
  WHERE claimed.id = v_item.id;

  UPDATE public.youtube_summary_jobs
  SET status = 'processing', updated_at = now()
  WHERE id = v_item.job_id AND status = 'queued';

  RETURN QUERY
  SELECT i.id, i.job_id, i.user_id, i.video_id, i.video_url, i.title,
         i.lease_token, i.attempt_count
  FROM public.youtube_summary_job_items i
  WHERE i.id = v_item.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cleanup_failed_note_import(p_user_id uuid, p_meeting_id uuid, p_reason text DEFAULT 'note_import_failed'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_reservation_id uuid;
  v_refund jsonb;
  v_released integer := 0;
  v_notes_deleted integer := 0;
  v_meetings_deleted integer := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  FOR v_reservation_id IN
    SELECT DISTINCT note.usage_reservation_id
    FROM public.notes AS note
    JOIN public.feature_usage_reservations AS reservation
      ON reservation.id = note.usage_reservation_id
    WHERE note.user_id = p_user_id
      AND note.meeting_id = p_meeting_id
      AND reservation.user_id = p_user_id
      AND reservation.feature = 'notes_created'::feature_key
      AND note.usage_reservation_id IS NOT NULL
  LOOP
    v_refund := public.refund_weekly_feature_usage_for_user(
      p_user_id,
      v_reservation_id,
      left(COALESCE(p_reason, 'note_import_failed'), 500)
    );
    IF COALESCE((v_refund ->> 'released')::boolean, false) THEN
      v_released := v_released + 1;
    END IF;
  END LOOP;

  DELETE FROM public.notes
  WHERE user_id = p_user_id
    AND meeting_id = p_meeting_id;
  GET DIAGNOSTICS v_notes_deleted = ROW_COUNT;

  DELETE FROM public.meeting_sessions
  WHERE id = p_meeting_id
    AND user_id = p_user_id
    AND recording_quota_exempt_reason = 'note_import';
  GET DIAGNOSTICS v_meetings_deleted = ROW_COUNT;

  RETURN jsonb_build_object(
    'releasedReservations', v_released,
    'deletedNotes', v_notes_deleted,
    'deletedMeetings', v_meetings_deleted
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.clear_inactive_calendar_preferences()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.provider IS DISTINCT FROM OLD.provider
    OR NEW.provider NOT IN ('google', 'microsoft')
    OR NEW.status IS DISTINCT FROM 'active' THEN
    UPDATE public.external_calendars
       SET is_write_default = false,
           use_for_availability = false,
           updated_at = now()
     WHERE connection_id = NEW.id
       AND (is_write_default = true OR use_for_availability = true);
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.coerce_legacy_reminded_at(p_value text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_value jsonb;
BEGIN
  IF p_value IS NULL OR btrim(p_value) = '' OR lower(btrim(p_value)) = 'null' THEN
    RETURN '{}'::jsonb;
  END IF;
  v_value := p_value::jsonb;
  IF jsonb_typeof(v_value) = 'string' THEN
    v_value := (v_value #>> '{}')::jsonb;
  END IF;
  IF jsonb_typeof(v_value) <> 'object' THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN v_value;
EXCEPTION WHEN OTHERS THEN
  -- A legacy TIMESTAMPTZ meant only "some reminder fired" and cannot identify
  -- a rule/channel safely, so it is quarantined rather than guessed.
  RETURN '{}'::jsonb;
END;
$function$;

CREATE OR REPLACE FUNCTION public.coerce_legacy_reminder_schedule(p_value text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_value jsonb;
BEGIN
  IF p_value IS NULL OR btrim(p_value) = '' OR lower(btrim(p_value)) = 'null' THEN
    RETURN '[]'::jsonb;
  END IF;

  v_value := p_value::jsonb;
  -- Some historical writers double-encoded the JSON array as a JSON string.
  IF jsonb_typeof(v_value) = 'string' THEN
    v_value := (v_value #>> '{}')::jsonb;
  END IF;
  IF jsonb_typeof(v_value) <> 'array' THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN v_value;
EXCEPTION WHEN OTHERS THEN
  RETURN '[]'::jsonb;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_app_store_purchase_claim(p_user_id uuid, p_claim_token uuid, p_entitlements jsonb)
 RETURNS billing_tier
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_claim public.billing_purchase_claims%ROWTYPE;
  v_entitlement jsonb;
  v_tier billing_tier;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_claim_token IS NULL
    OR jsonb_typeof(p_entitlements) <> 'array'
    OR jsonb_array_length(p_entitlements) <> 1
  THEN
    RAISE EXCEPTION 'Invalid claimed App Store purchase' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('billing-purchase:' || p_user_id::text, 0));
  SELECT * INTO v_claim
  FROM public.billing_purchase_claims
  WHERE user_id = p_user_id
    AND claim_token = p_claim_token
  FOR UPDATE;

  IF v_claim.id IS NULL
    OR v_claim.provider <> 'app_store'
    OR v_claim.status NOT IN ('open', 'pending')
    OR v_claim.lease_expires_at <= now()
  THEN
    RAISE EXCEPTION 'App Store purchase claim is stale or not owned by this account' USING ERRCODE = '55000';
  END IF;

  v_entitlement := p_entitlements -> 0;
  IF v_claim.plan_key <> v_entitlement ->> 'productKey' THEN
    RAISE EXCEPTION 'App Store purchase claim product mismatch' USING ERRCODE = '22023';
  END IF;

  PERFORM public.upsert_app_store_provider_subscription(
    p_user_id,
    v_entitlement ->> 'environment',
    v_entitlement ->> 'originalTransactionId',
    v_entitlement ->> 'transactionId',
    v_entitlement ->> 'productKey',
    (v_entitlement ->> 'billingTier')::billing_tier,
    v_entitlement ->> 'status',
    (v_entitlement ->> 'currentPeriodStart')::timestamptz,
    (v_entitlement ->> 'currentPeriodEnd')::timestamptz,
    NULLIF(v_entitlement ->> 'gracePeriodEnd', '')::timestamptz,
    COALESCE((v_entitlement ->> 'cancelAtPeriodEnd')::boolean, false),
    (v_entitlement ->> 'sourceSignedAt')::timestamptz,
    COALESCE(v_entitlement -> 'metadata', '{}'::jsonb)
  );

  UPDATE public.billing_purchase_claims SET
    status = 'completed',
    completed_at = now(),
    lease_expires_at = now() + interval '2 hours',
    release_reason = NULL,
    updated_at = now()
  WHERE id = v_claim.id
    AND status IN ('open', 'pending');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'App Store purchase claim changed during completion' USING ERRCODE = '40001';
  END IF;

  v_tier := public.refresh_effective_billing_tier(p_user_id);
  RETURN v_tier;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_matching_app_store_purchase_claim(p_user_id uuid, p_plan_key text, p_source_signed_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('billing-purchase:' || p_user_id::text, 0));
  UPDATE public.billing_purchase_claims SET
    status = 'completed',
    completed_at = now(),
    lease_expires_at = now() + interval '2 hours',
    updated_at = now()
  WHERE user_id = p_user_id
    AND provider = 'app_store'
    AND plan_key = p_plan_key
    AND status IN ('open', 'pending')
    -- The claim row is recycled. Compare against this immutable attempt start,
    -- not created_at/updated_at, so an old current entitlement cannot close a
    -- later attempt and a pending-state update cannot invalidate a real one.
    AND p_source_signed_at >= attempt_started_at - interval '5 minutes';
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_meeting_artifact_job(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_result jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid := auth.uid();
  caller_role text := COALESCE(auth.role(), '');
  owner_id uuid;
  v_job public.meeting_artifact_jobs%ROWTYPE;
BEGIN
  owner_id := CASE WHEN caller_role = 'service_role' THEN p_user_id ELSE caller_id END;
  IF owner_id IS NULL
    OR (caller_role <> 'service_role' AND p_user_id IS DISTINCT FROM caller_id)
  THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_result IS NULL OR jsonb_typeof(p_result) <> 'object' THEN
    RAISE EXCEPTION 'Artifact result must be an object' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_job
  FROM public.meeting_artifact_jobs
  WHERE id = p_job_id
    AND user_id = owner_id
  FOR UPDATE;

  IF v_job.id IS NULL
    OR v_job.status <> 'processing'
    OR v_job.attempt_token IS DISTINCT FROM p_attempt_token
  THEN
    RETURN jsonb_build_object('completed', false, 'stale', true);
  END IF;

  UPDATE public.meeting_artifact_jobs
  SET
    status = 'succeeded',
    attempt_token = NULL,
    lease_expires_at = NULL,
    result = p_result,
    failure_reason = NULL,
    completed_at = now(),
    updated_at = now()
  WHERE id = v_job.id;

  RETURN jsonb_build_object('completed', true, 'stale', false, 'jobId', v_job.id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_meeting_audio_segment(p_job_id uuid, p_attempt_token uuid, p_transcript_text text, p_transcribe_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid := auth.uid();
  v_job public.meeting_audio_segment_jobs%ROWTYPE;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_transcript_text IS NOT NULL AND char_length(p_transcript_text) > 2000000 THEN
    RAISE EXCEPTION 'Transcript is too large' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_job
  FROM public.meeting_audio_segment_jobs
  WHERE id = p_job_id
    AND user_id = caller_id
  FOR UPDATE;

  IF v_job.id IS NULL
    OR v_job.status <> 'processing'
    OR v_job.attempt_token IS DISTINCT FROM p_attempt_token
    OR v_job.usage_reservation_id IS NULL
  THEN
    RETURN jsonb_build_object('completed', false, 'stale', true);
  END IF;

  UPDATE public.meeting_audio_segment_jobs
  SET
    status = 'succeeded',
    attempt_token = NULL,
    lease_expires_at = NULL,
    transcript_text = NULLIF(btrim(COALESCE(p_transcript_text, '')), ''),
    transcribe_code = NULLIF(left(COALESCE(p_transcribe_code, ''), 200), ''),
    failure_reason = NULL,
    completed_at = now(),
    updated_at = now()
  WHERE id = v_job.id;

  RETURN jsonb_build_object('completed', true, 'stale', false, 'jobId', v_job.id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_notification_job(p_queue_id uuid, p_claim_token uuid, p_success boolean, p_retryable boolean DEFAULT true, p_provider text DEFAULT NULL::text, p_provider_message_id text DEFAULT NULL::text, p_error_code text DEFAULT NULL::text, p_error_message text DEFAULT NULL::text, p_now timestamp with time zone DEFAULT now())
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.notification_queue%ROWTYPE;
  v_status text;
  v_next_attempt timestamptz;
  v_delay_seconds integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_job
  FROM public.notification_queue
  WHERE id = p_queue_id
  FOR UPDATE;

  IF NOT FOUND OR v_job.status <> 'processing' OR v_job.claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'Notification claim is stale' USING ERRCODE = '40001';
  END IF;

  IF p_success THEN
    v_status := 'sent';
  ELSE
    v_delay_seconds := LEAST(3600, (30 * power(2, GREATEST(0, v_job.attempts - 1)))::integer)
      + mod(abs(hashtext(v_job.id::text || ':' || v_job.attempts::text)), 30);
    v_next_attempt := p_now + make_interval(secs => v_delay_seconds);
    IF v_job.expires_at IS NOT NULL AND (
      v_job.expires_at <= p_now OR v_next_attempt >= v_job.expires_at
    ) THEN
      v_status := 'expired';
    ELSIF NOT p_retryable OR v_job.attempts >= v_job.max_attempts THEN
      v_status := 'dead_letter';
    ELSE
      v_status := 'retry';
    END IF;
  END IF;

  UPDATE public.notification_queue
  SET status = v_status,
      sent_at = CASE WHEN v_status = 'sent' THEN p_now ELSE sent_at END,
      next_attempt_at = CASE WHEN v_status = 'retry' THEN v_next_attempt ELSE next_attempt_at END,
      failure_code = CASE WHEN v_status = 'sent' THEN NULL ELSE COALESCE(p_error_code, upper(v_status)) END,
      last_error = CASE WHEN v_status = 'sent' THEN NULL ELSE left(COALESCE(p_error_message, 'Notification delivery failed'), 2000) END,
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE id = p_queue_id;

  UPDATE public.notification_delivery_attempts
  SET completed_at = p_now,
      outcome = CASE v_status
        WHEN 'sent' THEN 'delivered'
        WHEN 'retry' THEN 'retry_scheduled'
        WHEN 'expired' THEN 'expired'
        ELSE 'dead_letter'
      END,
      retryable = CASE WHEN p_success THEN NULL ELSE p_retryable END,
      provider = p_provider,
      provider_message_id = p_provider_message_id,
      error_code = CASE WHEN p_success THEN NULL ELSE p_error_code END,
      error_message = CASE WHEN p_success THEN NULL ELSE left(p_error_message, 2000) END
  WHERE queue_id = p_queue_id
    AND claim_token = p_claim_token
    AND outcome = 'started';

  INSERT INTO public.notification_delivery_logs (queue_id, provider_message_id, status, error)
  VALUES (
    p_queue_id,
    p_provider_message_id,
    CASE WHEN p_success THEN 'sent' ELSE v_status END,
    CASE WHEN p_success THEN NULL ELSE p_error_message END
  );

  RETURN v_status;
END;
$function$;

CREATE OR REPLACE FUNCTION public.configure_notification_scheduler()
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_function_url_configured boolean := false;
  v_service_key_configured boolean := false;
  v_vault_function_url_configured boolean := false;
  v_vault_service_key_configured boolean := false;
  v_use_vault boolean := false;
  v_command text;
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF to_regclass('cron.job') IS NULL OR to_regnamespace('net') IS NULL THEN
    RETURN false;
  END IF;

  v_function_url_configured := NULLIF(current_setting('app.supabase_functions_url', true), '') IS NOT NULL;
  v_service_key_configured := NULLIF(current_setting('app.service_role_key', true), '') IS NOT NULL;
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE $configured$
      SELECT
        EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'supabase_functions_url' AND decrypted_secret <> ''),
        EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'service_role_key' AND decrypted_secret <> '')
    $configured$
    INTO v_vault_function_url_configured, v_vault_service_key_configured;
    v_use_vault := v_vault_function_url_configured AND v_vault_service_key_configured;
    v_function_url_configured := v_function_url_configured OR v_vault_function_url_configured;
    v_service_key_configured := v_service_key_configured OR v_vault_service_key_configured;
  END IF;
  IF NOT v_function_url_configured OR NOT v_service_key_configured THEN
    RETURN false;
  END IF;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'reminders-dispatch') THEN
    PERFORM cron.unschedule('reminders-dispatch');
  END IF;

  IF v_use_vault THEN
    v_command := $command$
      SELECT net.http_post(
        url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'supabase_functions_url') || '/reminders-dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'service_role_key')
        ),
        body := '{}'::jsonb
      );
    $command$;
  ELSE
    v_command := $command$
      SELECT net.http_post(
        url := current_setting('app.supabase_functions_url') || '/reminders-dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || current_setting('app.service_role_key')
        ),
        body := '{}'::jsonb
      );
    $command$;
  END IF;

  PERFORM cron.schedule('reminders-dispatch', '*/1 * * * *', v_command);
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.configure_provider_operation_scheduler()
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_guc_app_url_configured boolean := false;
  v_guc_internal_key_configured boolean := false;
  v_vault_app_url_configured boolean := false;
  v_vault_internal_key_configured boolean := false;
  v_use_vault boolean := false;
  v_command text;
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF to_regclass('cron.job') IS NULL OR to_regnamespace('net') IS NULL THEN
    RETURN false;
  END IF;

  -- Remove stale definitions before evaluating current configuration. This
  -- prevents a rotated or deleted key from leaving an apparently active job.
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'calendar-provider-operations-dispatch') THEN
    PERFORM cron.unschedule('calendar-provider-operations-dispatch');
  END IF;

  v_guc_app_url_configured := NULLIF(current_setting('app.scholarcal_app_url', true), '') IS NOT NULL;
  v_guc_internal_key_configured := NULLIF(current_setting('app.internal_api_key', true), '') IS NOT NULL;
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE $configured$
      SELECT
        EXISTS (
          SELECT 1 FROM vault.decrypted_secrets
          WHERE name = 'scholarcal_app_url' AND decrypted_secret <> ''
        ),
        EXISTS (
          SELECT 1 FROM vault.decrypted_secrets
          WHERE name = 'scholarcal_internal_api_key' AND decrypted_secret <> ''
        )
    $configured$
    INTO v_vault_app_url_configured, v_vault_internal_key_configured;
    v_use_vault := v_vault_app_url_configured AND v_vault_internal_key_configured;
  END IF;
  IF NOT v_use_vault
    AND NOT (v_guc_app_url_configured AND v_guc_internal_key_configured) THEN
    RETURN false;
  END IF;

  IF v_use_vault THEN
    v_command := $command$
      SELECT net.http_post(
        url := rtrim((
          SELECT decrypted_secret FROM vault.decrypted_secrets
          WHERE name = 'scholarcal_app_url'
        ), '/') || '/api/calendar-operations/dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-internal-api-key', (
            SELECT decrypted_secret FROM vault.decrypted_secrets
            WHERE name = 'scholarcal_internal_api_key'
          )
        ),
        body := '{"limit":25}'::jsonb
      );
    $command$;
  ELSE
    v_command := $command$
      SELECT net.http_post(
        url := rtrim(current_setting('app.scholarcal_app_url'), '/') || '/api/calendar-operations/dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-internal-api-key', current_setting('app.internal_api_key')
        ),
        body := '{"limit":25}'::jsonb
      );
    $command$;
  END IF;

  PERFORM cron.schedule(
    'calendar-provider-operations-dispatch',
    '*/1 * * * *',
    v_command
  );
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.consume_contact_lookup_budget()
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.consume_invitation_response_budget(p_token_digest text, p_ip_digest text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_token_count integer;
  v_ip_count integer;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_token_digest !~ '^[0-9a-f]{64}$' OR p_ip_digest !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid rate-limit digest' USING ERRCODE = '22023';
  END IF;

  -- Stable lock ordering prevents two concurrent requests from both passing.
  PERFORM pg_advisory_xact_lock(hashtextextended('invitation-ip:' || p_ip_digest, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('invitation-token:' || p_token_digest, 0));

  DELETE FROM public.invitation_response_rate_limit_events
   WHERE occurred_at < now() - interval '5 minutes';

  SELECT count(*) INTO v_token_count
    FROM public.invitation_response_rate_limit_events
   WHERE subject_kind = 'token'
     AND subject_digest = p_token_digest
     AND occurred_at > now() - interval '1 minute';

  SELECT count(*) INTO v_ip_count
    FROM public.invitation_response_rate_limit_events
   WHERE subject_kind = 'ip'
     AND subject_digest = p_ip_digest
     AND occurred_at > now() - interval '1 minute';

  IF v_token_count >= 12 OR v_ip_count >= 60 THEN
    RETURN false;
  END IF;

  INSERT INTO public.invitation_response_rate_limit_events(subject_kind, subject_digest)
  VALUES ('token', p_token_digest), ('ip', p_ip_digest);
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.consume_user_feature_usage(p_feature feature_key, p_event_types text[], p_ref_type text DEFAULT NULL::text, p_ref_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id UUID := auth.uid();
  inserted_count INTEGER := 0;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_event_types IS NULL
    OR cardinality(p_event_types) = 0
    OR EXISTS (
      SELECT 1
      FROM unnest(p_event_types) AS requested(event_type)
      WHERE requested.event_type NOT IN ('trial_consumed', 'job_created')
    )
  THEN
    RAISE EXCEPTION 'Unsupported usage event type' USING ERRCODE = '22023';
  END IF;

  INSERT INTO feature_usage_ledger (
    actor_type,
    user_id,
    feature,
    units,
    event_type,
    ref_type,
    ref_id
  )
  SELECT
    'user'::actor_kind,
    caller_id,
    p_feature,
    1,
    requested.event_type,
    p_ref_type,
    p_ref_id
  FROM unnest(p_event_types) AS requested(event_type)
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  RETURN inserted_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.contact_birthdays()
 RETURNS TABLE(contact_user_id uuid, name text, birthday date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    other.user_id AS contact_user_id,
    other.display_name AS name,
    settings.birthday
  FROM (
    SELECT
      CASE WHEN r.requester_user_id = auth.uid() THEN r.recipient_user_id ELSE r.requester_user_id END AS user_id,
      CASE WHEN r.requester_user_id = auth.uid() THEN r.recipient_name ELSE r.requester_name END AS display_name
    FROM public.contact_connection_requests r
    WHERE r.status = 'accepted'
      AND (r.requester_user_id = auth.uid() OR r.recipient_user_id = auth.uid())
  ) AS other
  JOIN public.user_settings settings ON settings.user_id = other.user_id
  WHERE settings.birthday IS NOT NULL
    AND settings.share_birthday_with_contacts
$function$;

CREATE OR REPLACE FUNCTION public.create_calendar_event_invitation(p_sender_event_id uuid, p_contact_connection_id uuid, p_invitation_kind text, p_timezone text, p_message text, p_duration_minutes integer, p_timeframe_start timestamp with time zone, p_timeframe_end timestamp with time zone, p_idempotency_key text)
 RETURNS TABLE(invitation_id uuid, invitation_status text, invitation_kind text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_connection public.contact_connections%ROWTYPE;
  v_sender_event public.user_events%ROWTYPE;
  v_recipient_user_id uuid;
  v_sender_agent_did text;
  v_sender_peer_did text;
  v_recipient_agent_did text;
  v_recipient_peer_did text;
  v_sender_email text;
  v_sender_metadata jsonb;
  v_recipient_email text;
  v_recipient_metadata jsonb;
  v_sender_name text;
  v_recipient_name text;
  v_duration_minutes integer;
  v_existing public.calendar_event_invitations%ROWTYPE;
  v_created public.calendar_event_invitations%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_invitation_kind NOT IN ('fixed', 'flexible') THEN
    RAISE EXCEPTION 'Invitation kind must be fixed or flexible' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(trim(COALESCE(p_timezone, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Timezone is required' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(trim(COALESCE(p_idempotency_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Idempotency key is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.sender_user_id = v_actor_id
     AND invitation.idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.sender_event_id IS DISTINCT FROM p_sender_event_id
      OR v_existing.contact_connection_id IS DISTINCT FROM p_contact_connection_id
      OR v_existing.invitation_kind IS DISTINCT FROM p_invitation_kind THEN
      RAISE EXCEPTION 'Idempotency key was already used for a different invitation'
        USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT v_existing.id, v_existing.status, v_existing.invitation_kind;
    RETURN;
  END IF;

  SELECT * INTO v_connection
    FROM public.contact_connections AS connection
   WHERE connection.id = p_contact_connection_id
     AND connection.status = 'active'
     AND (connection.user_a_id = v_actor_id OR connection.user_b_id = v_actor_id)
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An active contact connection is required' USING ERRCODE = '42501';
  END IF;

  v_recipient_user_id := CASE
    WHEN v_connection.user_a_id = v_actor_id THEN v_connection.user_b_id
    ELSE v_connection.user_a_id
  END;

  SELECT * INTO v_sender_event
    FROM public.user_events AS event
   WHERE event.id = p_sender_event_id
     AND event.user_id = v_actor_id
     AND event.status <> 'canceled';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sender event not found or cancelled' USING ERRCODE = 'P0002';
  END IF;

  SELECT pair.local_did, pair.peer_did
    INTO v_sender_agent_did, v_sender_peer_did
    FROM public.claw_agent_pairs AS pair
   WHERE pair.contact_connection_id = v_connection.id
     AND pair.user_id = v_actor_id
     AND pair.status = 'active'
   LIMIT 1;

  SELECT pair.local_did, pair.peer_did
    INTO v_recipient_agent_did, v_recipient_peer_did
    FROM public.claw_agent_pairs AS pair
   WHERE pair.contact_connection_id = v_connection.id
     AND pair.user_id = v_recipient_user_id
     AND pair.status = 'active'
   LIMIT 1;

  IF v_sender_agent_did IS NULL
    OR v_recipient_agent_did IS NULL
    OR v_sender_peer_did <> v_recipient_agent_did
    OR v_recipient_peer_did <> v_sender_agent_did THEN
    RAISE EXCEPTION 'Active bilateral ScholarCal agent pairing is required' USING ERRCODE = '42501';
  END IF;

  IF p_invitation_kind = 'flexible' THEN
    IF p_duration_minutes IS NULL
      OR p_duration_minutes NOT BETWEEN 15 AND 480
      OR p_timeframe_start IS NULL
      OR p_timeframe_end IS NULL
      OR p_timeframe_end <= p_timeframe_start THEN
      RAISE EXCEPTION 'Flexible invitations require a 15-480 minute duration and valid timeframe'
        USING ERRCODE = '22023';
    END IF;
    v_duration_minutes := p_duration_minutes;
  ELSE
    v_duration_minutes := GREATEST(
      1,
      CEIL(EXTRACT(epoch FROM (v_sender_event.end_time - v_sender_event.start_time)) / 60.0)::integer
    );
  END IF;

  SELECT lower(u.email), u.raw_user_meta_data
    INTO v_sender_email, v_sender_metadata
    FROM auth.users AS u
   WHERE u.id = v_actor_id;
  SELECT lower(u.email), u.raw_user_meta_data
    INTO v_recipient_email, v_recipient_metadata
    FROM auth.users AS u
   WHERE u.id = v_recipient_user_id;

  IF v_sender_email IS NULL OR v_recipient_email IS NULL THEN
    RAISE EXCEPTION 'Both connected users need verified email identities' USING ERRCODE = '23514';
  END IF;

  v_sender_name := COALESCE(
    NULLIF(trim(v_sender_metadata ->> 'full_name'), ''),
    NULLIF(trim(v_sender_metadata ->> 'name'), ''),
    NULLIF(trim(v_sender_metadata ->> 'display_name'), ''),
    split_part(v_sender_email, '@', 1),
    'ScholarCal User'
  );
  v_recipient_name := COALESCE(
    NULLIF(trim(v_recipient_metadata ->> 'full_name'), ''),
    NULLIF(trim(v_recipient_metadata ->> 'name'), ''),
    NULLIF(trim(v_recipient_metadata ->> 'display_name'), ''),
    split_part(v_recipient_email, '@', 1),
    'ScholarCal User'
  );

  INSERT INTO public.calendar_event_invitations (
    contact_connection_id,
    sender_user_id,
    recipient_user_id,
    sender_event_id,
    sender_event_version,
    sender_agent_did,
    recipient_agent_did,
    sender_name,
    sender_email,
    recipient_name,
    recipient_email,
    invitation_kind,
    event_title,
    event_description,
    event_location,
    event_color,
    proposed_start_time,
    proposed_end_time,
    all_day,
    timezone,
    duration_minutes,
    timeframe_start,
    timeframe_end,
    message,
    idempotency_key
  ) VALUES (
    v_connection.id,
    v_actor_id,
    v_recipient_user_id,
    v_sender_event.id,
    COALESCE(v_sender_event.version, 1),
    v_sender_agent_did,
    v_recipient_agent_did,
    v_sender_name,
    v_sender_email,
    v_recipient_name,
    v_recipient_email,
    p_invitation_kind,
    v_sender_event.title,
    v_sender_event.description,
    v_sender_event.location,
    v_sender_event.color,
    v_sender_event.start_time,
    v_sender_event.end_time,
    COALESCE(v_sender_event.all_day, false),
    trim(p_timezone),
    v_duration_minutes,
    CASE WHEN p_invitation_kind = 'flexible' THEN p_timeframe_start ELSE NULL END,
    CASE WHEN p_invitation_kind = 'flexible' THEN p_timeframe_end ELSE NULL END,
    NULLIF(trim(COALESCE(p_message, '')), ''),
    p_idempotency_key
  )
  RETURNING * INTO v_created;

  RETURN QUERY SELECT v_created.id, v_created.status, v_created.invitation_kind;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_shared_calendar(p_name text, p_color text DEFAULT '#6366f1'::text, p_description text DEFAULT NULL::text, p_calendar_type text DEFAULT 'collaborative'::text, p_default_member_visibility boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.create_shared_calendar_invitation(p_calendar_id uuid, p_role text DEFAULT 'viewer'::text, p_invited_email text DEFAULT NULL::text, p_expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval))
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.decline_calendar_event_invitation(p_invitation_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_transitioned boolean := false;
  v_actor_id uuid := auth.uid();
BEGIN
  -- The legacy decline RPC returned false (rather than raising) for a missing,
  -- wrong-recipient, or already-answered row. Preserve that contract exactly.
  PERFORM 1
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.id = p_invitation_id
     AND invitation.recipient_user_id = v_actor_id
     AND invitation.status = 'pending'
   FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  SELECT transition.transitioned INTO v_transitioned
    FROM public.calendar_event_invitation_response_transition(
      p_invitation_id, v_actor_id, 'decline', 'app', false
    ) AS transition;
  RETURN COALESCE(v_transitioned, false);
END;
$function$;

CREATE OR REPLACE FUNCTION public.decline_contact_connection_request(p_request_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.decline_shared_calendar_invitation(p_token text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.defer_notification_job(p_queue_id uuid, p_claim_token uuid, p_available_at timestamp with time zone, p_reason text, p_now timestamp with time zone DEFAULT now())
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.notification_queue%ROWTYPE;
  v_status text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_job
  FROM public.notification_queue
  WHERE id = p_queue_id
  FOR UPDATE;
  IF NOT FOUND OR v_job.status <> 'processing' OR v_job.claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'Notification claim is stale' USING ERRCODE = '40001';
  END IF;

  v_status := CASE
    WHEN v_job.expires_at IS NOT NULL AND p_available_at >= v_job.expires_at THEN 'expired'
    ELSE 'retry'
  END;

  UPDATE public.notification_queue
  SET status = v_status,
      next_attempt_at = CASE WHEN v_status = 'retry' THEN GREATEST(p_available_at, p_now + interval '1 second') ELSE next_attempt_at END,
      failure_code = CASE WHEN v_status = 'expired' THEN 'MISSED_DUE_TO_QUIET_HOURS' ELSE 'DEFERRED_DUE_TO_QUIET_HOURS' END,
      last_error = left(COALESCE(p_reason, 'Deferred by delivery policy'), 2000),
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE id = p_queue_id;

  UPDATE public.notification_delivery_attempts
  SET completed_at = p_now,
      outcome = CASE WHEN v_status = 'expired' THEN 'expired' ELSE 'deferred' END,
      retryable = v_status = 'retry',
      error_code = CASE WHEN v_status = 'expired' THEN 'MISSED_DUE_TO_QUIET_HOURS' ELSE 'DEFERRED_DUE_TO_QUIET_HOURS' END,
      error_message = left(p_reason, 2000)
  WHERE queue_id = p_queue_id
    AND claim_token = p_claim_token
    AND outcome = 'started';

  RETURN v_status;
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_user_account(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.effective_billing_tier(p_user_id uuid)
 RETURNS billing_tier
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  resolved billing_tier;
BEGIN
  SELECT subscription.billing_tier
  INTO resolved
  FROM public.billing_provider_subscriptions AS subscription
  WHERE subscription.user_id = p_user_id
    -- Sandbox/TestFlight purchases belong on an isolated test backend. They
    -- must never unlock the production web, extension, or desktop products.
    AND subscription.environment = 'production'
    AND subscription.status IN ('active', 'trialing', 'grace_period')
    AND subscription.current_period_start IS NOT NULL
    AND subscription.current_period_end IS NOT NULL
    AND isfinite(subscription.current_period_start)
    AND isfinite(subscription.current_period_end)
    AND subscription.current_period_end > subscription.current_period_start
    AND (
      (
        subscription.status IN ('active', 'trialing')
        AND subscription.current_period_end > now()
      )
      OR (
        subscription.status = 'grace_period'
        AND subscription.grace_period_end IS NOT NULL
        AND isfinite(subscription.grace_period_end)
        AND subscription.grace_period_end > subscription.current_period_end
        AND subscription.grace_period_end > now()
      )
    )
  ORDER BY CASE subscription.billing_tier
    WHEN 'dev' THEN 60
    WHEN 'team_max' THEN 50
    WHEN 'max' THEN 40
    WHEN 'team_pro' THEN 30
    WHEN 'pro' THEN 20
    ELSE 10
  END DESC
  LIMIT 1;

  RETURN COALESCE(resolved, 'free'::billing_tier);
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_external_calendar_preferences()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_provider text;
  v_status text;
BEGIN
  SELECT ci.provider, ci.status
    INTO v_provider, v_status
    FROM public.calendar_integrations ci
   WHERE ci.id = NEW.connection_id
     AND ci.user_id = NEW.user_id;

  IF v_provider IS NULL THEN
    RAISE EXCEPTION 'Calendar integration is unavailable'
      USING ERRCODE = '23503';
  END IF;

  -- Calendar discovery inserts do not select scheduling destinations or
  -- availability sources. A later serialized Settings update opts in.
  IF TG_OP = 'INSERT' THEN
    NEW.is_write_default := false;
    NEW.use_for_availability := false;
  ELSIF NEW.connection_id IS DISTINCT FROM OLD.connection_id THEN
    -- Moving a row between integrations/provider buckets never carries a
    -- scheduling choice across implicitly; the user must reselect it.
    NEW.is_write_default := false;
    NEW.use_for_availability := false;
  END IF;

  -- Provider discovery/upsert paths also pass through this trigger. Coerce
  -- impossible preferences instead of rejecting the entire discovery write
  -- (Canvas/Apple rows historically inherit use_for_availability = true).
  IF NEW.sync_enabled = false
    OR v_provider NOT IN ('google', 'microsoft')
    OR v_status IS DISTINCT FROM 'active' THEN
    NEW.is_write_default := false;
    NEW.use_for_availability := false;
  END IF;

  IF NEW.is_read_only = true THEN
    NEW.is_write_default := false;
  END IF;

  IF TG_OP = 'UPDATE'
    AND NEW.is_write_default = true
    AND NEW.is_write_default IS DISTINCT FROM OLD.is_write_default THEN
    -- The BEFORE STATEMENT guard has already serialized this switch before any
    -- target row was locked. Clear the previous default in this transaction.
    UPDATE public.external_calendars other
       SET is_write_default = false,
           updated_at = now()
      FROM public.calendar_integrations other_integration
     WHERE other.connection_id = other_integration.id
       AND other.user_id = NEW.user_id
       AND other.id <> NEW.id
       AND other.is_write_default = true
       AND other_integration.provider = v_provider;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_note_drawing_ownership()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.notes n
    WHERE n.id = NEW.note_id AND n.user_id = NEW.user_id AND n.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'drawing is not attached to a note owned by the drawing owner'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_note_link_ownership()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.course_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.study_courses c
    WHERE c.id = NEW.course_id AND c.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'linked course is not owned by note owner' USING ERRCODE = '23503';
  END IF;

  IF NEW.meeting_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.meeting_sessions m
    WHERE m.id = NEW.meeting_id AND m.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'linked meeting is not owned by note owner' USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.ensure_calendar_invitation_response_token()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.response_token IS NULL THEN
    LOOP
      -- 24 random bytes = 192 bits. translate/rtrim produces base64url with no
      -- padding, so the value is safe as one path segment.
      NEW.response_token := translate(
        rtrim(encode(extensions.gen_random_bytes(24), 'base64'), '='),
        '+/',
        '-_'
      );
      EXIT WHEN NOT EXISTS (
        SELECT 1
          FROM public.calendar_event_invitations AS invitation
         WHERE invitation.response_token = NEW.response_token
      );
    END LOOP;
  END IF;
  NEW.response_token_expires_at := COALESCE(
    NEW.response_token_expires_at,
    NEW.proposed_start_time
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fail_meeting_artifact_job(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid := auth.uid();
  caller_role text := COALESCE(auth.role(), '');
  owner_id uuid;
  v_job public.meeting_artifact_jobs%ROWTYPE;
BEGIN
  owner_id := CASE WHEN caller_role = 'service_role' THEN p_user_id ELSE caller_id END;
  IF owner_id IS NULL
    OR (caller_role <> 'service_role' AND p_user_id IS DISTINCT FROM caller_id)
  THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_job
  FROM public.meeting_artifact_jobs
  WHERE id = p_job_id
    AND user_id = owner_id
  FOR UPDATE;

  IF v_job.id IS NULL
    OR v_job.status <> 'processing'
    OR v_job.attempt_token IS DISTINCT FROM p_attempt_token
  THEN
    RETURN jsonb_build_object('failed', false, 'stale', true);
  END IF;

  UPDATE public.meeting_artifact_jobs
  SET
    status = 'failed',
    attempt_token = NULL,
    lease_expires_at = NULL,
    failure_reason = NULLIF(left(COALESCE(p_reason, 'artifact_processing_failed'), 500), ''),
    updated_at = now()
  WHERE id = v_job.id;

  RETURN jsonb_build_object('failed', true, 'stale', false, 'jobId', v_job.id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.finalize_booking_atomic(p_negotiation_id uuid, p_candidate_id uuid, p_owner_user_id uuid, p_lock_ttl_seconds integer DEFAULT 180, p_require_conflict_check boolean DEFAULT true, p_host_agent_id text DEFAULT 'host-agent'::text, p_guest_agent_id text DEFAULT 'guest-agent'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.get_calendar_event_invitation_by_response_token(p_token text)
 RETURNS TABLE(sender_name text, recipient_name text, event_title text, proposed_start_time timestamp with time zone, proposed_end_time timestamp with time zone, all_day boolean, timezone text, invitation_status text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT invitation.sender_name,
         invitation.recipient_name,
         invitation.event_title,
         invitation.proposed_start_time,
         invitation.proposed_end_time,
         invitation.all_day,
         invitation.timezone,
         invitation.status
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.response_token = p_token
     AND invitation.status <> 'cancelled'
     AND invitation.response_token_expires_at > now()
   LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.get_shared_calendar_invitation(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.get_shared_calendar_members(p_calendar_id uuid)
 RETURNS TABLE(member_kind text, user_id uuid, email text, role text, is_owner boolean, accepted_at timestamp with time zone, expires_at timestamp with time zone, invitation_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
    NULL::timestamptz,
    NULL::uuid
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
      sci.expires_at,
      sci.id
    FROM public.shared_calendar_invitations sci
    WHERE sci.calendar_id = p_calendar_id
      AND sci.consumed_at IS NULL
      AND sci.declined_at IS NULL
      AND sci.expires_at > now()
    ORDER BY sci.created_at;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_supabase_user_id_by_email(p_email text)
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'auth', 'public'
AS $function$
  SELECT id FROM auth.users WHERE lower(email) = lower(trim(p_email)) LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.get_weekly_feature_usage_summary()
 RETURNS TABLE(feature feature_key, billing_tier billing_tier, limit_units integer, used_units integer, remaining_units integer, week_start timestamp with time zone, reset_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid := auth.uid();
  resolved_tier billing_tier;
  current_week timestamptz := date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  resolved_tier := COALESCE(public.effective_billing_tier(caller_id), 'free'::billing_tier);

  RETURN QUERY
  SELECT
    policy.feature,
    resolved_tier,
    policy.weekly_quota,
    COALESCE(usage.used_units, 0),
    CASE
      WHEN policy.weekly_quota IS NULL THEN NULL
      ELSE greatest(policy.weekly_quota - COALESCE(usage.used_units, 0), 0)
    END,
    current_week,
    current_week + interval '7 days'
  FROM public.feature_policy AS policy
  LEFT JOIN public.feature_weekly_usage AS usage
    ON usage.user_id = caller_id
    AND usage.feature = policy.feature
    AND usage.week_start = current_week
  WHERE policy.billing_tier = resolved_tier
    AND policy.enabled
    AND policy.feature IN (
      'notes_created'::feature_key,
      'meetings_recorded'::feature_key,
      'meetings_transcription'::feature_key,
      'ai_scheduling'::feature_key
    )
  ORDER BY policy.feature::text;
END;
$function$;

CREATE OR REPLACE FUNCTION public.heartbeat_notification_scheduler(p_scheduler_id text, p_phase text, p_metrics jsonb DEFAULT '{}'::jsonb, p_error text DEFAULT NULL::text, p_now timestamp with time zone DEFAULT now())
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF char_length(COALESCE(p_scheduler_id, '')) NOT BETWEEN 1 AND 120
    OR p_phase NOT IN ('started', 'completed', 'failed') THEN
    RAISE EXCEPTION 'Invalid heartbeat parameters' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.notification_scheduler_heartbeats (
    scheduler_id, last_started_at, last_completed_at, last_status,
    last_error, last_metrics, updated_at
  ) VALUES (
    p_scheduler_id,
    CASE WHEN p_phase = 'started' THEN p_now ELSE NULL END,
    CASE WHEN p_phase IN ('completed', 'failed') THEN p_now ELSE NULL END,
    CASE p_phase WHEN 'started' THEN 'running' WHEN 'completed' THEN 'healthy' ELSE 'failed' END,
    p_error,
    COALESCE(p_metrics, '{}'::jsonb),
    p_now
  )
  ON CONFLICT (scheduler_id) DO UPDATE SET
    last_started_at = CASE WHEN p_phase = 'started' THEN p_now ELSE notification_scheduler_heartbeats.last_started_at END,
    last_completed_at = CASE WHEN p_phase IN ('completed', 'failed') THEN p_now ELSE notification_scheduler_heartbeats.last_completed_at END,
    last_status = CASE p_phase WHEN 'started' THEN 'running' WHEN 'completed' THEN 'healthy' ELSE 'failed' END,
    last_error = p_error,
    last_metrics = COALESCE(p_metrics, '{}'::jsonb),
    updated_at = p_now;
END;
$function$;

CREATE OR REPLACE FUNCTION public.heartbeat_provider_operation_scheduler(p_scheduler_id text, p_phase text, p_metrics jsonb DEFAULT '{}'::jsonb, p_error text DEFAULT NULL::text, p_now timestamp with time zone DEFAULT now())
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF char_length(COALESCE(p_scheduler_id, '')) NOT BETWEEN 1 AND 120
    OR p_phase NOT IN ('started', 'completed', 'failed') THEN
    RAISE EXCEPTION 'Invalid heartbeat parameters' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.provider_operation_scheduler_heartbeats (
    scheduler_id, last_started_at, last_completed_at, last_status,
    last_error, last_metrics, updated_at
  ) VALUES (
    p_scheduler_id,
    CASE WHEN p_phase = 'started' THEN p_now ELSE NULL END,
    CASE WHEN p_phase IN ('completed', 'failed') THEN p_now ELSE NULL END,
    CASE p_phase WHEN 'started' THEN 'running' WHEN 'completed' THEN 'healthy' ELSE 'failed' END,
    CASE WHEN p_phase = 'failed' THEN left(p_error, 2000) ELSE NULL END,
    COALESCE(p_metrics, '{}'::jsonb),
    p_now
  )
  ON CONFLICT (scheduler_id) DO UPDATE SET
    last_started_at = CASE
      WHEN p_phase = 'started' THEN p_now
      ELSE provider_operation_scheduler_heartbeats.last_started_at
    END,
    last_completed_at = CASE
      WHEN p_phase IN ('completed', 'failed') THEN p_now
      ELSE provider_operation_scheduler_heartbeats.last_completed_at
    END,
    last_status = CASE p_phase
      WHEN 'started' THEN 'running'
      WHEN 'completed' THEN 'healthy'
      ELSE 'failed'
    END,
    last_error = CASE WHEN p_phase = 'failed' THEN left(p_error, 2000) ELSE NULL END,
    last_metrics = COALESCE(p_metrics, '{}'::jsonb),
    updated_at = p_now;
END;
$function$;

CREATE OR REPLACE FUNCTION public.invalidate_event_notification_jobs()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_event_id uuid := COALESCE(NEW.id, OLD.id);
  v_user_id uuid := COALESCE(NEW.user_id, OLD.user_id);
  v_reason text;
BEGIN
  IF TG_OP = 'DELETE' OR NEW.status IN ('canceled', 'completed') THEN
    v_reason := 'EVENT_INACTIVE';
  ELSIF NEW.start_time IS DISTINCT FROM OLD.start_time
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.reminder_schedule IS DISTINCT FROM OLD.reminder_schedule THEN
    v_reason := 'NOTIFICATION_JOB_OBSOLETE';
  ELSE
    RETURN NEW;
  END IF;

  UPDATE public.notification_delivery_attempts attempt
  SET completed_at = now(),
      outcome = 'cancelled',
      retryable = false,
      error_code = v_reason,
      error_message = CASE
        WHEN v_reason = 'EVENT_INACTIVE' THEN 'Event was canceled, completed, or deleted'
        ELSE 'Event timing, version, or reminder rules changed'
      END
  FROM public.notification_queue queue
  WHERE queue.id = attempt.queue_id
    AND queue.user_id = v_user_id
    AND queue.entity_type = 'event'
    AND queue.entity_id = v_event_id
    AND queue.status = 'processing'
    AND attempt.claim_token = queue.claim_token
    AND attempt.outcome = 'started';

  UPDATE public.notification_queue
  SET status = 'canceled',
      failure_code = v_reason,
      last_error = CASE
        WHEN v_reason = 'EVENT_INACTIVE' THEN 'Event was canceled, completed, or deleted'
        ELSE 'Event timing, version, or reminder rules changed'
      END,
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE user_id = v_user_id
    AND entity_type = 'event'
    AND entity_id = v_event_id
    AND status IN ('pending', 'processing', 'retry', 'failed');

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_shared_calendar_editor(p_user_id uuid, p_calendar_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.shared_calendar_members
    WHERE user_id = p_user_id
      AND calendar_id = p_calendar_id
      AND accepted_at IS NOT NULL
      AND role IN ('owner', 'editor')
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_shared_calendar_member(p_user_id uuid, p_calendar_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.shared_calendar_members
    WHERE user_id = p_user_id
      AND calendar_id = p_calendar_id
      AND accepted_at IS NOT NULL
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_shared_calendar_owner(p_user_id uuid, p_calendar_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.shared_calendars
    WHERE id = p_calendar_id
      AND owner_id = p_user_id
  );
$function$;

CREATE OR REPLACE FUNCTION public.mark_app_store_purchase_claim_pending(p_user_id uuid, p_claim_token uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  UPDATE public.billing_purchase_claims SET
    status = 'pending',
    -- Ask-to-Buy can resolve days later. Never recycle this claim based on a
    -- client clock; a verified transaction update (or an operator after Apple
    -- verification) must close it.
    lease_expires_at = 'infinity'::timestamptz,
    updated_at = now()
  WHERE user_id = p_user_id
    AND provider = 'app_store'
    AND claim_token = p_claim_token
    AND status = 'open';
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.match_user_memory(query_embedding vector, match_user_id uuid, match_threshold double precision DEFAULT 0.3, match_count integer DEFAULT 5, filter_categories text[] DEFAULT NULL::text[])
 RETURNS TABLE(id uuid, content text, category text, metadata jsonb, source text, created_at timestamp with time zone, similarity double precision)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
BEGIN
  IF auth.uid() IS DISTINCT FROM match_user_id AND auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Memory access is limited to its owner' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    memory.id,
    memory.content,
    memory.category,
    memory.metadata,
    memory.source,
    memory.created_at,
    1 - (memory.embedding <=> query_embedding) AS similarity
  FROM public.user_memory AS memory
  WHERE memory.user_id = match_user_id
    AND memory.embedding IS NOT NULL
    AND (memory.expires_at IS NULL OR memory.expires_at > now())
    AND (filter_categories IS NULL OR memory.category = ANY(filter_categories))
    AND 1 - (memory.embedding <=> query_embedding) >= match_threshold
  ORDER BY memory.embedding <=> query_embedding, memory.created_at DESC, memory.id
  LIMIT LEAST(GREATEST(match_count, 1), 50);
END;
$function$;

CREATE OR REPLACE FUNCTION public.notification_claim_is_current(p_queue_id uuid, p_claim_token uuid, p_now timestamp with time zone DEFAULT now())
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.notification_queue%ROWTYPE;
  v_current boolean := true;
  v_status text := 'canceled';
  v_code text := 'NOTIFICATION_JOB_OBSOLETE';
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_job
  FROM public.notification_queue
  WHERE id = p_queue_id
  FOR UPDATE;
  IF NOT FOUND OR v_job.status <> 'processing' OR v_job.claim_token IS DISTINCT FROM p_claim_token THEN
    RETURN false;
  END IF;

  IF v_job.expires_at IS NOT NULL AND v_job.expires_at <= p_now THEN
    v_current := false;
    v_status := 'expired';
    v_code := 'NOTIFICATION_JOB_EXPIRED';
  ELSIF v_job.entity_type = 'event' AND NOT EXISTS (
    SELECT 1
    FROM public.user_events event
    WHERE event.id = v_job.entity_id
      AND event.user_id = v_job.user_id
      AND event.status NOT IN ('canceled', 'completed')
      AND (v_job.event_version IS NULL OR event.version = v_job.event_version)
      AND (
        NOT (v_job.payload ? 'start_time')
        OR public.try_timestamptz(v_job.payload ->> 'start_time') IS NULL
        OR event.start_time = public.try_timestamptz(v_job.payload ->> 'start_time')
      )
  ) THEN
    v_current := false;
  END IF;

  IF v_current THEN RETURN true; END IF;

  UPDATE public.notification_queue
  SET status = v_status,
      failure_code = v_code,
      last_error = 'Canonical entity changed before delivery',
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE id = p_queue_id;

  UPDATE public.notification_delivery_attempts
  SET completed_at = p_now,
      outcome = CASE WHEN v_status = 'expired' THEN 'expired' ELSE 'cancelled' END,
      retryable = false,
      error_code = v_code,
      error_message = 'Canonical entity changed before delivery'
  WHERE queue_id = p_queue_id
    AND claim_token = p_claim_token
    AND outcome = 'started';
  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notification_scheduler_health(p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.operator_release_pending_app_store_claim(p_user_id uuid, p_operator_ref text, p_reason text, p_evidence text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_claim public.billing_purchase_claims%ROWTYPE;
  v_released_at timestamptz := now();
  v_operator_ref text := btrim(COALESCE(p_operator_ref, ''));
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_evidence text := btrim(COALESCE(p_evidence, ''));
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL
    OR char_length(v_operator_ref) NOT BETWEEN 3 AND 200
    OR char_length(v_reason) NOT BETWEEN 20 AND 500
    OR char_length(v_evidence) NOT BETWEEN 20 AND 2000
  THEN
    RAISE EXCEPTION 'Operator, reason, and verification evidence are required' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('billing-purchase:' || p_user_id::text, 0));
  SELECT * INTO v_claim
  FROM public.billing_purchase_claims
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_claim.id IS NULL THEN
    RAISE EXCEPTION 'No purchase claim exists for this account' USING ERRCODE = 'P0002';
  END IF;
  IF v_claim.provider <> 'app_store'
    OR v_claim.status <> 'pending'
    OR isfinite(v_claim.lease_expires_at)
  THEN
    RAISE EXCEPTION 'Only an indefinitely pending App Store claim can be operator-released'
      USING ERRCODE = '55000';
  END IF;

  UPDATE public.billing_purchase_claims SET
    status = 'released',
    lease_expires_at = v_released_at,
    release_reason = left('operator_release: ' || v_reason, 500),
    completed_at = NULL,
    updated_at = v_released_at
  WHERE id = v_claim.id
    AND status = 'pending'
    AND provider = 'app_store'
    AND NOT isfinite(lease_expires_at);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase claim changed during operator release' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.billing_purchase_claim_operator_audit (
    claim_id,
    user_id,
    action,
    operator_ref,
    reason,
    evidence,
    previous_lease_expires_at,
    created_at
  ) VALUES (
    v_claim.id,
    p_user_id,
    'release_indefinite_app_store_claim',
    v_operator_ref,
    v_reason,
    v_evidence,
    v_claim.lease_expires_at,
    v_released_at
  );

  RETURN jsonb_build_object(
    'claimId', v_claim.id,
    'userId', p_user_id,
    'status', 'released',
    'releasedAt', v_released_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.pending_shared_calendar_invitations()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.protect_billing_purchase_attempt_start()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.attempt_started_at := COALESCE(NEW.attempt_started_at, now());
  ELSIF NEW.claim_token IS DISTINCT FROM OLD.claim_token
    OR NEW.provider IS DISTINCT FROM OLD.provider
    OR NEW.plan_key IS DISTINCT FROM OLD.plan_key
    OR (NEW.status = 'open' AND OLD.status <> 'open')
    OR (
      NEW.status = 'open'
      AND OLD.lease_expires_at <= now()
      AND NEW.lease_expires_at > OLD.lease_expires_at
    )
  THEN
    NEW.attempt_started_at := now();
  ELSE
    -- Settlement, pending, and Checkout attachment updates cannot move the
    -- immutable start of the current purchase attempt.
    NEW.attempt_started_at := OLD.attempt_started_at;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.protect_bound_weekly_usage_resource()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') = 'service_role' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
    AND NEW.usage_reservation_id IS DISTINCT FROM OLD.usage_reservation_id
  THEN
    RAISE EXCEPTION 'Usage reservation bindings are server managed' USING ERRCODE = '42501';
  END IF;

  IF TG_TABLE_NAME = 'meeting_sessions'
    AND TG_OP = 'UPDATE'
    AND NEW.recording_quota_exempt_reason IS DISTINCT FROM OLD.recording_quota_exempt_reason
  THEN
    RAISE EXCEPTION 'Recording quota exemptions are server managed' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' AND OLD.usage_reservation_id IS NOT NULL THEN
    RAISE EXCEPTION 'Quota-backed resources must be soft deleted' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.protect_user_billing_authority()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND COALESCE(auth.role(), '') <> 'service_role' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.billing_tier <> 'free'::billing_tier
        OR NEW.billing_status <> 'inactive'
        OR NEW.stripe_price_id IS NOT NULL
        OR NEW.stripe_subscription_id IS NOT NULL
        OR NEW.billing_cycle <> 'monthly'
      THEN
        RAISE EXCEPTION 'Billing fields are server managed' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.billing_tier IS DISTINCT FROM OLD.billing_tier
      OR NEW.billing_status IS DISTINCT FROM OLD.billing_status
      OR NEW.stripe_price_id IS DISTINCT FROM OLD.stripe_price_id
      OR NEW.stripe_subscription_id IS DISTINCT FROM OLD.stripe_subscription_id
      OR NEW.billing_cycle IS DISTINCT FROM OLD.billing_cycle
    THEN
      RAISE EXCEPTION 'Billing fields are server managed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.provider_operation_scheduler_health(p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cron_configured boolean := false;
  v_pg_cron_available boolean := false;
  v_pg_net_available boolean := false;
  v_guc_app_url_configured boolean := false;
  v_guc_internal_key_configured boolean := false;
  v_vault_app_url_configured boolean := false;
  v_vault_internal_key_configured boolean := false;
  v_app_url_configured boolean := false;
  v_internal_key_configured boolean := false;
  v_credential_pair_configured boolean := false;
  v_last_started_at timestamptz;
  v_last_completed_at timestamptz;
  v_last_status text;
  v_last_error text;
  v_last_metrics jsonb := '{}'::jsonb;
  v_pending bigint := 0;
  v_retry bigint := 0;
  v_processing bigint := 0;
  v_failed bigint := 0;
  v_cancelled bigint := 0;
  v_succeeded bigint := 0;
  v_due bigint := 0;
  v_stale_processing bigint := 0;
  v_oldest_due timestamptz;
  v_pending_replicas bigint := 0;
  v_queue_healthy boolean := true;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  v_pg_cron_available := to_regclass('cron.job') IS NOT NULL;
  v_pg_net_available := to_regnamespace('net') IS NOT NULL;
  IF v_pg_cron_available THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname = $1 AND active)'
      INTO v_cron_configured
      USING 'calendar-provider-operations-dispatch';
  END IF;

  v_guc_app_url_configured := NULLIF(current_setting('app.scholarcal_app_url', true), '') IS NOT NULL;
  v_guc_internal_key_configured := NULLIF(current_setting('app.internal_api_key', true), '') IS NOT NULL;
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE $health$
      SELECT
        EXISTS (
          SELECT 1 FROM vault.decrypted_secrets
          WHERE name = 'scholarcal_app_url' AND decrypted_secret <> ''
        ),
        EXISTS (
          SELECT 1 FROM vault.decrypted_secrets
          WHERE name = 'scholarcal_internal_api_key' AND decrypted_secret <> ''
        )
    $health$
    INTO v_vault_app_url_configured, v_vault_internal_key_configured;
  END IF;
  v_app_url_configured := v_guc_app_url_configured OR v_vault_app_url_configured;
  v_internal_key_configured := v_guc_internal_key_configured OR v_vault_internal_key_configured;
  -- Both values must come from the same backend because the cron command reads
  -- one backend atomically. A half-Vault/half-GUC setup is not deployable.
  v_credential_pair_configured :=
    (v_vault_app_url_configured AND v_vault_internal_key_configured)
    OR (v_guc_app_url_configured AND v_guc_internal_key_configured);

  SELECT last_started_at, last_completed_at, last_status, last_error, last_metrics
    INTO v_last_started_at, v_last_completed_at, v_last_status, v_last_error, v_last_metrics
    FROM public.provider_operation_scheduler_heartbeats
   WHERE scheduler_id = 'api-calendar-provider-dispatch';

  SELECT
    count(*) FILTER (WHERE status = 'pending'),
    count(*) FILTER (WHERE status = 'retry'),
    count(*) FILTER (WHERE status = 'processing'),
    count(*) FILTER (WHERE status = 'failed'),
    count(*) FILTER (WHERE status = 'cancelled'),
    count(*) FILTER (WHERE status = 'succeeded'),
    count(*) FILTER (
      WHERE status IN ('pending', 'retry') AND next_attempt_at <= p_now AND attempts < 8
    ),
    count(*) FILTER (
      WHERE status = 'processing' AND locked_at < p_now - interval '2 minutes'
    ),
    min(next_attempt_at) FILTER (
      WHERE status IN ('pending', 'retry') AND next_attempt_at <= p_now AND attempts < 8
    )
    INTO v_pending, v_retry, v_processing, v_failed, v_cancelled, v_succeeded,
         v_due, v_stale_processing, v_oldest_due
    FROM public.event_provider_operations;

  SELECT count(*)
    INTO v_pending_replicas
    FROM public.event_replicas
   WHERE state IN ('pending', 'pending_retry', 'deleting');

  -- A recent burst is expected between one-minute scheduler ticks. Health only
  -- fails once due work is more than five minutes late, or a processing lease
  -- has already exceeded its two-minute recovery window.
  v_queue_healthy := COALESCE(v_stale_processing, 0) = 0
    AND (v_oldest_due IS NULL OR v_oldest_due >= p_now - interval '5 minutes');

  RETURN jsonb_build_object(
    'configured', v_cron_configured,
    'pg_cron_available', v_pg_cron_available,
    'pg_net_available', v_pg_net_available,
    'app_url_configured', v_app_url_configured,
    'internal_key_configured', v_internal_key_configured,
    'credential_pair_configured', v_credential_pair_configured,
    'healthy', v_cron_configured
      AND v_pg_cron_available
      AND v_pg_net_available
      AND v_credential_pair_configured
      AND v_last_completed_at IS NOT NULL
      AND v_last_completed_at >= p_now - interval '3 minutes'
      AND COALESCE(v_last_status, '') IN ('healthy', 'running')
      AND v_queue_healthy,
    'scheduler_id', 'api-calendar-provider-dispatch',
    'last_started_at', v_last_started_at,
    'last_completed_at', v_last_completed_at,
    'last_status', v_last_status,
    'last_error', v_last_error,
    'last_metrics', COALESCE(v_last_metrics, '{}'::jsonb),
    'pending', COALESCE(v_pending, 0),
    'retry', COALESCE(v_retry, 0),
    'processing', COALESCE(v_processing, 0),
    'failed', COALESCE(v_failed, 0),
    'cancelled', COALESCE(v_cancelled, 0),
    'succeeded', COALESCE(v_succeeded, 0),
    'due', COALESCE(v_due, 0),
    'stale_processing', COALESCE(v_stale_processing, 0),
    'oldest_due_at', v_oldest_due,
    'queue_healthy', v_queue_healthy,
    'due_backlog_threshold_seconds', 300,
    'pending_replicas', COALESCE(v_pending_replicas, 0)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.queue_contact_connection_request(p_contact_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
    RETURN true;
  END IF;

  SELECT u.id, lower(u.email)
    INTO v_recipient_user_id, v_recipient_email
    FROM auth.users AS u
   WHERE lower(u.email) = v_normalized_email
   LIMIT 1;

  -- Always return the same result for an external address or the actor's own
  -- address. The API never exposes this private membership lookup result.
  IF v_recipient_user_id IS NULL OR v_recipient_user_id = v_actor_id THEN
    RETURN true;
  END IF;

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
    RETURN true;
  END IF;

  SELECT lower(u.email), u.raw_user_meta_data
    INTO v_requester_email, v_requester_metadata
    FROM auth.users AS u
   WHERE u.id = v_actor_id;

  IF v_requester_email IS NULL THEN
    RETURN true;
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

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.raise_weekly_usage_limit(p_decision jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION '%', p_decision::text USING ERRCODE = 'PQU01';
END;
$function$;

CREATE OR REPLACE FUNCTION public.refresh_effective_billing_tier(p_user_id uuid)
 RETURNS billing_tier
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  resolved billing_tier := public.effective_billing_tier(p_user_id);
BEGIN
  INSERT INTO public.user_settings (user_id, billing_tier, billing_status)
  VALUES (
    p_user_id,
    resolved,
    CASE WHEN resolved = 'free'::billing_tier THEN 'inactive' ELSE 'active' END
  )
  ON CONFLICT (user_id) DO UPDATE SET
    billing_tier = EXCLUDED.billing_tier,
    billing_status = EXCLUDED.billing_status,
    updated_at = now();
  RETURN resolved;
END;
$function$;

CREATE OR REPLACE FUNCTION public.refund_weekly_feature_usage_for_user(p_user_id uuid, p_reservation_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_reservation public.feature_usage_reservations%ROWTYPE;
  v_used integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_reservation
  FROM public.feature_usage_reservations
  WHERE id = p_reservation_id
    AND user_id = p_user_id;

  IF v_reservation.id IS NULL THEN
    RAISE EXCEPTION 'Usage reservation not found' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_user_id::text || ':' || v_reservation.feature::text || ':' || v_reservation.week_start::text,
    0
  ));

  SELECT *
  INTO v_reservation
  FROM public.feature_usage_reservations
  WHERE id = p_reservation_id
    AND user_id = p_user_id
  FOR UPDATE;

  IF v_reservation.status = 'released' THEN
    SELECT COALESCE(used_units, 0)
    INTO v_used
    FROM public.feature_weekly_usage
    WHERE user_id = p_user_id
      AND feature = v_reservation.feature
      AND week_start = v_reservation.week_start;

    RETURN jsonb_build_object(
      'released', false,
      'reservationId', v_reservation.id,
      'feature', v_reservation.feature,
      'used', COALESCE(v_used, 0)
    );
  END IF;

  UPDATE public.feature_weekly_usage
  SET used_units = greatest(used_units - v_reservation.units, 0), updated_at = now()
  WHERE user_id = p_user_id
    AND feature = v_reservation.feature
    AND week_start = v_reservation.week_start
  RETURNING used_units INTO v_used;

  UPDATE public.feature_usage_reservations
  SET
    status = 'released',
    release_reason = NULLIF(left(COALESCE(p_reason, ''), 500), ''),
    released_at = now(),
    updated_at = now()
  WHERE id = v_reservation.id;

  RETURN jsonb_build_object(
    'released', true,
    'reservationId', v_reservation.id,
    'feature', v_reservation.feature,
    'used', COALESCE(v_used, 0)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.remove_shared_calendar_member(p_calendar_id uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_owner_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT sc.owner_id INTO v_owner_id
  FROM public.shared_calendars sc
  WHERE sc.id = p_calendar_id;

  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'Calendar not found' USING ERRCODE = 'P0002';
  END IF;

  -- An owner may remove anyone; anyone may remove themselves. A non-owner
  -- removing a third party gets the outsider's answer.
  IF v_actor <> v_owner_id AND v_actor <> p_user_id THEN
    RAISE EXCEPTION 'Calendar not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_user_id = v_owner_id THEN
    RAISE EXCEPTION 'The owner cannot be removed from their own calendar'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.shared_calendar_members
  WHERE calendar_id = p_calendar_id AND user_id = p_user_id;

  -- Removing somebody also withdraws any invitation still outstanding for their
  -- address, or they would simply rejoin through a link they already have.
  UPDATE public.shared_calendar_invitations sci
  SET declined_at = now()
  WHERE sci.calendar_id = p_calendar_id
    AND sci.consumed_at IS NULL
    AND sci.declined_at IS NULL
    AND sci.invited_email = (SELECT lower(u.email) FROM auth.users u WHERE u.id = p_user_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_note_creation_usage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_key text;
  v_decision jsonb;
BEGIN
  IF NEW.usage_reservation_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.feature_usage_reservations AS reservation
      WHERE reservation.id = NEW.usage_reservation_id
        AND reservation.user_id = NEW.user_id
        AND reservation.feature = 'notes_created'::feature_key
        AND reservation.status = 'active'
        AND reservation.units = 1
        AND reservation.week_start = date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    ) THEN
      RAISE EXCEPTION 'Invalid note usage reservation' USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  END IF;

  -- A note that exists because a meeting produced it was already paid for by
  -- the meeting. Ownership of that meeting is enforced separately by
  -- enforce_note_link_ownership.
  IF NEW.meeting_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  v_key := left(
    CASE
      WHEN NEW.last_mutation_id IS NOT NULL THEN 'note:mutation:' || NEW.last_mutation_id::text
      WHEN NEW.source_metadata ->> 'import_fingerprint' IS NOT NULL
        THEN 'note:import:' || (NEW.source_metadata ->> 'import_fingerprint')
      WHEN NEW.source_external_id IS NOT NULL
        THEN 'note:source:' || NEW.source_provider || ':' || NEW.source_external_id
      ELSE 'note:id:' || NEW.id::text
    END,
    200
  );

  v_decision := public.reserve_weekly_feature_usage_for_user(
    NEW.user_id,
    'notes_created'::feature_key,
    1,
    v_key,
    jsonb_build_object('noteId', NEW.id, 'sourceProvider', NEW.source_provider)
  );

  IF NOT COALESCE((v_decision ->> 'allowed')::boolean, false) THEN
    PERFORM public.raise_weekly_usage_limit(v_decision);
  END IF;
  NEW.usage_reservation_id := (v_decision ->> 'reservationId')::uuid;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_recorded_meeting_usage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_key text;
  v_decision jsonb;
  v_trusted_import boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_trusted_import := COALESCE(auth.role(), '') = 'service_role'
      AND NEW.metadata ->> 'quota_exempt_reason' = 'note_import';

    -- Never trust a client-supplied exemption column. The trigger derives it
    -- exclusively from the narrow service-role import path.
    NEW.recording_quota_exempt_reason := NULL;

    IF v_trusted_import THEN
      IF NEW.usage_reservation_id IS NOT NULL THEN
        RAISE EXCEPTION 'Quota-exempt imports cannot supply a usage reservation' USING ERRCODE = '22023';
      END IF;
      NEW.recording_quota_exempt_reason := 'note_import';
      RETURN NEW;
    END IF;

    IF NEW.status::text = 'scheduled' THEN
      IF NEW.usage_reservation_id IS NOT NULL THEN
        RAISE EXCEPTION 'Scheduled meetings cannot consume a recording reservation' USING ERRCODE = '22023';
      END IF;
      RETURN NEW;
    END IF;

    -- Completed/failed/canceled containers are not recordings by themselves.
    -- They may carry a reservation only when the caller explicitly reserved
    -- and supplied one (validated below); otherwise artifact generation stays
    -- unavailable.
    IF NEW.status NOT IN ('recording'::meeting_status, 'processing'::meeting_status)
      AND NEW.usage_reservation_id IS NULL
    THEN
      RETURN NEW;
    END IF;
  ELSE
    -- The recording allowance belongs to the durable meeting, not to each
    -- later status transition. In particular, a meeting that crosses a weekly
    -- reset must remain stoppable/processable with its original reservation.
    IF OLD.usage_reservation_id IS NOT NULL THEN
      IF NEW.usage_reservation_id IS DISTINCT FROM OLD.usage_reservation_id THEN
        RAISE EXCEPTION 'Usage reservation bindings are server managed' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;

    IF NEW.status NOT IN ('recording'::meeting_status, 'processing'::meeting_status) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.usage_reservation_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.feature_usage_reservations AS reservation
      WHERE reservation.id = NEW.usage_reservation_id
        AND reservation.user_id = NEW.user_id
        AND reservation.feature = 'meetings_recorded'::feature_key
        AND reservation.status = 'active'
        AND reservation.units = 1
        AND reservation.week_start = date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    ) THEN
      RAISE EXCEPTION 'Invalid meeting usage reservation' USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  END IF;

  v_key := left(
    COALESCE(
      NULLIF(NEW.metadata ->> 'quota_idempotency_key', ''),
      'meeting:id:' || NEW.id::text
    ),
    200
  );
  v_decision := public.reserve_weekly_feature_usage_for_user(
    NEW.user_id,
    'meetings_recorded'::feature_key,
    1,
    v_key,
    jsonb_build_object('meetingId', NEW.id, 'source', NEW.source)
  );

  IF NOT COALESCE((v_decision ->> 'allowed')::boolean, false) THEN
    PERFORM public.raise_weekly_usage_limit(v_decision);
  END IF;
  NEW.usage_reservation_id := (v_decision ->> 'reservationId')::uuid;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_weekly_feature_usage(p_feature feature_key, p_units integer DEFAULT 1, p_idempotency_key text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid := auth.uid();
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  RETURN public.reserve_weekly_feature_usage_for_user(
    caller_id,
    p_feature,
    p_units,
    p_idempotency_key,
    p_metadata
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_weekly_feature_usage_for_user(p_user_id uuid, p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_tier billing_tier;
  v_limit integer;
  v_policy_enabled boolean := false;
  v_week_start timestamptz := date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_reset_at timestamptz;
  v_used integer := 0;
  v_reservation public.feature_usage_reservations%ROWTYPE;
  v_remaining integer;
  v_has_policy boolean := false;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_units IS NULL OR p_units <= 0 OR p_units > 100000 THEN
    RAISE EXCEPTION 'Usage units must be between 1 and 100000' USING ERRCODE = '22023';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid usage idempotency key' USING ERRCODE = '22023';
  END IF;
  IF p_metadata IS NULL OR jsonb_typeof(p_metadata) <> 'object' THEN
    RAISE EXCEPTION 'Usage metadata must be an object' USING ERRCODE = '22023';
  END IF;

  v_reset_at := v_week_start + interval '7 days';
  v_tier := COALESCE(public.effective_billing_tier(p_user_id), 'free'::billing_tier);

  -- One lock per account, feature, and week serializes quota decisions without
  -- forcing unrelated users or features to wait for each other.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_user_id::text || ':' || p_feature::text || ':' || v_week_start::text,
    0
  ));

  SELECT policy.enabled, policy.weekly_quota
  INTO v_policy_enabled, v_limit
  FROM public.feature_policy AS policy
  WHERE policy.billing_tier = v_tier
    AND policy.feature = p_feature;
  v_has_policy := FOUND;

  IF NOT v_has_policy OR NOT v_policy_enabled THEN
    v_limit := 0;
  END IF;

  SELECT *
  INTO v_reservation
  FROM public.feature_usage_reservations AS reservation
  WHERE reservation.user_id = p_user_id
    AND reservation.feature = p_feature
    AND reservation.week_start = v_week_start
    AND reservation.idempotency_key = p_idempotency_key
  FOR UPDATE;

  SELECT COALESCE(usage.used_units, 0)
  INTO v_used
  FROM (SELECT 1) AS fallback
  LEFT JOIN public.feature_weekly_usage AS usage
    ON usage.user_id = p_user_id
    AND usage.feature = p_feature
    AND usage.week_start = v_week_start;

  IF v_reservation.id IS NOT NULL AND v_reservation.status = 'active' THEN
    v_remaining := CASE WHEN v_limit IS NULL THEN NULL ELSE greatest(v_limit - v_used, 0) END;
    RETURN jsonb_build_object(
      'allowed', true,
      'reservationId', v_reservation.id,
      'feature', p_feature,
      'tier', v_reservation.billing_tier,
      'limit', v_reservation.limit_units,
      'used', v_used,
      'requested', v_reservation.units,
      'remaining', v_remaining,
      'weekStart', v_week_start,
      'resetAt', v_reset_at,
      'idempotent', true
    );
  END IF;

  IF v_limit IS NOT NULL AND v_used + p_units > v_limit THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reservationId', NULL,
      'feature', p_feature,
      'tier', v_tier,
      'limit', v_limit,
      'used', v_used,
      'requested', p_units,
      'remaining', greatest(v_limit - v_used, 0),
      'weekStart', v_week_start,
      'resetAt', v_reset_at,
      'idempotent', false
    );
  END IF;

  INSERT INTO public.feature_weekly_usage (user_id, feature, week_start, used_units)
  VALUES (p_user_id, p_feature, v_week_start, p_units)
  ON CONFLICT (user_id, feature, week_start) DO UPDATE SET
    used_units = public.feature_weekly_usage.used_units + EXCLUDED.used_units,
    updated_at = now()
  RETURNING used_units INTO v_used;

  IF v_reservation.id IS NULL THEN
    INSERT INTO public.feature_usage_reservations (
      user_id,
      feature,
      billing_tier,
      week_start,
      units,
      limit_units,
      idempotency_key,
      metadata
    )
    VALUES (
      p_user_id,
      p_feature,
      v_tier,
      v_week_start,
      p_units,
      v_limit,
      p_idempotency_key,
      p_metadata
    )
    RETURNING * INTO v_reservation;
  ELSE
    UPDATE public.feature_usage_reservations
    SET
      billing_tier = v_tier,
      units = p_units,
      limit_units = v_limit,
      status = 'active',
      metadata = p_metadata,
      release_reason = NULL,
      released_at = NULL,
      updated_at = now()
    WHERE id = v_reservation.id
    RETURNING * INTO v_reservation;
  END IF;

  v_remaining := CASE WHEN v_limit IS NULL THEN NULL ELSE greatest(v_limit - v_used, 0) END;
  RETURN jsonb_build_object(
    'allowed', true,
    'reservationId', v_reservation.id,
    'feature', p_feature,
    'tier', v_tier,
    'limit', v_limit,
    'used', v_used,
    'requested', p_units,
    'remaining', v_remaining,
    'weekStart', v_week_start,
    'resetAt', v_reset_at,
    'idempotent', false
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.reset_phone_verification_on_change()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.phone_number IS DISTINCT FROM OLD.phone_number THEN
    NEW.phone_verified_at := NULL;
    NEW.phone_verification_code_hash := NULL;
    NEW.phone_verification_expires_at := NULL;
    NEW.phone_verification_attempts := 0;
    -- A new number has not opted out; a fresh consent decision applies to it.
    NEW.sms_opt_out_at := NULL;
    NEW.sms_opt_in_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.respond_shared_calendar_inbox(p_invitation_id uuid, p_decision text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.respond_to_calendar_event_invitation_by_token(p_token text, p_response text)
 RETURNS TABLE(invitation_status text, participant_id uuid, recipient_event_id uuid, negotiation_job_id uuid, negotiation_job_status text, requires_negotiation boolean, responded_at timestamp with time zone, responded_via text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_invitation public.calendar_event_invitations%ROWTYPE;
BEGIN
  IF p_response NOT IN ('accept', 'decline', 'reschedule') THEN
    RAISE EXCEPTION 'Invalid invitation response' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_invitation
    FROM public.calendar_event_invitations AS invitation
   WHERE invitation.response_token = p_token
   FOR UPDATE;

  IF NOT FOUND
     OR v_invitation.status = 'cancelled'
     OR v_invitation.response_token_expires_at <= now() THEN
    RAISE EXCEPTION 'Invitation link unavailable' USING ERRCODE = 'P0002';
  END IF;

  RETURN QUERY
  SELECT transition.invitation_status,
         transition.participant_id,
         transition.recipient_event_id,
         transition.negotiation_job_id,
         transition.negotiation_job_status,
         transition.requires_negotiation,
         transition.response_recorded_at,
         transition.response_recorded_via
    FROM public.calendar_event_invitation_response_transition(
      v_invitation.id,
      v_invitation.recipient_user_id,
      p_response,
      'link',
      true
    ) AS transition;
END;
$function$;

CREATE OR REPLACE FUNCTION public.revoke_contact_connection(p_connection_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.revoke_shared_calendar_invitation(p_calendar_id uuid, p_invitation_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_owner_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT sc.owner_id INTO v_owner_id
  FROM public.shared_calendars sc
  WHERE sc.id = p_calendar_id;

  IF v_owner_id IS NULL OR v_owner_id <> v_actor THEN
    RAISE EXCEPTION 'Calendar not found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.shared_calendar_invitations
  SET declined_at = now()
  WHERE id = p_invitation_id
    AND calendar_id = p_calendar_id
    AND consumed_at IS NULL
    AND declined_at IS NULL;

  IF NOT FOUND THEN
    -- Already consumed, already revoked, or never belonged to this calendar.
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = 'P0002';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.serialize_calendar_preference_writes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended('scholarcal:calendar-preferences', 0)
  );
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_event_shared_calendars(p_event_id uuid, p_calendar_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_owner uuid;
  v_home uuid;
  v_calendar_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT ue.user_id, ue.shared_calendar_id INTO v_owner, v_home
  FROM public.user_events ue
  WHERE ue.id = p_event_id;

  IF v_owner IS NULL OR v_owner <> v_actor THEN
    -- Only the event's own author decides where else it appears.
    RAISE EXCEPTION 'Event not found' USING ERRCODE = 'P0002';
  END IF;

  FOREACH v_calendar_id IN ARRAY COALESCE(p_calendar_ids, ARRAY[]::uuid[])
  LOOP
    -- The home calendar is never a link; it would be the same fact twice.
    CONTINUE WHEN v_calendar_id = v_home;

    IF NOT public.can_link_event_to_shared_calendar(p_event_id, v_calendar_id, v_actor) THEN
      RAISE EXCEPTION 'Cannot add this event to that calendar' USING ERRCODE = '42501';
    END IF;
  END LOOP;

  DELETE FROM public.shared_calendar_events sce
  WHERE sce.event_id = p_event_id
    AND NOT (sce.calendar_id = ANY (COALESCE(p_calendar_ids, ARRAY[]::uuid[])));

  INSERT INTO public.shared_calendar_events (calendar_id, event_id, created_by)
  SELECT DISTINCT c.id, p_event_id, v_actor
  FROM unnest(COALESCE(p_calendar_ids, ARRAY[]::uuid[])) AS c(id)
  WHERE c.id IS DISTINCT FROM v_home
  ON CONFLICT (calendar_id, event_id) DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_shared_calendar_member_role(p_calendar_id uuid, p_user_id uuid, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_owner_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  IF p_role NOT IN ('editor', 'viewer') THEN
    -- Ownership is not granted by a role change; it is a property of the
    -- calendar, and transferring it is a different operation entirely.
    RAISE EXCEPTION 'Role must be editor or viewer' USING ERRCODE = '22023';
  END IF;

  SELECT sc.owner_id INTO v_owner_id
  FROM public.shared_calendars sc
  WHERE sc.id = p_calendar_id;

  IF v_owner_id IS NULL OR v_owner_id <> v_actor THEN
    RAISE EXCEPTION 'Calendar not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_user_id = v_owner_id THEN
    RAISE EXCEPTION 'The owner''s role cannot be changed' USING ERRCODE = '42501';
  END IF;

  UPDATE public.shared_calendar_members
  SET role = p_role
  WHERE calendar_id = p_calendar_id AND user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Calendar not found' USING ERRCODE = 'P0002';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_user_memory_content_hash()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
BEGIN
  NEW.content_hash := encode(digest(NEW.category || E'\n' || NEW.content, 'sha256'), 'hex');
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.settle_billing_purchase_claim_for_user(p_user_id uuid, p_claim_token uuid, p_status text, p_reason text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('completed', 'released') THEN
    RAISE EXCEPTION 'Invalid claim settlement' USING ERRCODE = '22023';
  END IF;
  UPDATE public.billing_purchase_claims SET
    status = p_status,
    release_reason = CASE WHEN p_status = 'released' THEN left(COALESCE(p_reason, 'released'), 500) ELSE NULL END,
    completed_at = CASE WHEN p_status = 'completed' THEN now() ELSE NULL END,
    updated_at = now()
  WHERE user_id = p_user_id
    AND claim_token = p_claim_token
    AND status = 'open';
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.settle_meeting_audio_segment_without_usage_for_user(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid, p_terminal_status text, p_reason text, p_transcribe_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.meeting_audio_segment_jobs%ROWTYPE;
  v_reservation_id uuid;
  v_refund jsonb := NULL;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_terminal_status NOT IN ('succeeded', 'failed') THEN
    RAISE EXCEPTION 'Invalid terminal status' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_job
  FROM public.meeting_audio_segment_jobs
  WHERE id = p_job_id
    AND user_id = p_user_id
  FOR UPDATE;

  IF v_job.id IS NULL
    OR v_job.status <> 'processing'
    OR v_job.attempt_token IS DISTINCT FROM p_attempt_token
  THEN
    RETURN jsonb_build_object('settled', false, 'stale', true, 'refunded', false);
  END IF;

  IF v_job.usage_reservation_id IS NOT NULL
    AND p_reservation_id IS NOT NULL
    AND v_job.usage_reservation_id <> p_reservation_id
  THEN
    RAISE EXCEPTION 'Reservation does not match the active audio claim' USING ERRCODE = '22023';
  END IF;

  v_reservation_id := COALESCE(v_job.usage_reservation_id, p_reservation_id);
  IF v_reservation_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.feature_usage_reservations AS reservation
      WHERE reservation.id = v_reservation_id
        AND reservation.user_id = p_user_id
        AND reservation.feature = 'meetings_transcription'::feature_key
        AND reservation.units = v_job.units
        AND reservation.idempotency_key = 'meeting-audio:' || v_job.meeting_id::text || ':' || v_job.segment_index::text
    ) THEN
      RAISE EXCEPTION 'Invalid audio usage reservation' USING ERRCODE = '22023';
    END IF;

    v_refund := public.refund_weekly_feature_usage_for_user(
      p_user_id,
      v_reservation_id,
      left(COALESCE(p_reason, 'audio_segment_not_completed'), 500)
    );
  END IF;

  UPDATE public.meeting_audio_segment_jobs
  SET
    usage_reservation_id = COALESCE(usage_reservation_id, v_reservation_id),
    status = p_terminal_status,
    attempt_token = NULL,
    lease_expires_at = NULL,
    transcript_text = NULL,
    transcribe_code = NULLIF(left(COALESCE(p_transcribe_code, ''), 200), ''),
    failure_reason = NULLIF(left(COALESCE(p_reason, ''), 500), ''),
    completed_at = now(),
    updated_at = now()
  WHERE id = v_job.id;

  RETURN jsonb_build_object(
    'settled', true,
    'stale', false,
    'refunded', COALESCE((v_refund ->> 'released')::boolean, false),
    'jobId', v_job.id,
    'status', p_terminal_status,
    'reservationId', v_reservation_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.settle_youtube_summary_item(p_item_id uuid, p_lease_token uuid, p_status text, p_meeting_id uuid DEFAULT NULL::uuid, p_error text DEFAULT NULL::text, p_ingestion_method text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_job_id UUID;
BEGIN
  IF p_status NOT IN ('completed', 'failed') THEN
    RAISE EXCEPTION 'invalid terminal YouTube item status';
  END IF;

  UPDATE public.youtube_summary_job_items
  SET status = p_status,
      meeting_id = p_meeting_id,
      error = left(p_error, 2000),
      ingestion_method = p_ingestion_method,
      lease_token = NULL,
      lease_expires_at = NULL,
      updated_at = now()
  WHERE id = p_item_id
    AND status = 'processing'
    AND lease_token = p_lease_token
  RETURNING job_id INTO v_job_id;

  IF v_job_id IS NULL THEN RETURN false; END IF;

  UPDATE public.youtube_summary_jobs j
  SET processed_items = counts.processed,
      succeeded_items = counts.succeeded,
      failed_items = counts.failed,
      status = CASE
        WHEN counts.remaining = 0 AND counts.succeeded = 0 AND counts.failed > 0 THEN 'failed'
        WHEN counts.remaining = 0 THEN 'completed'
        ELSE 'processing'
      END,
      last_error = CASE WHEN counts.failed > 0 THEN counts.failed || ' item(s) failed' ELSE NULL END,
      updated_at = now()
  FROM (
    SELECT job_id,
           count(*) FILTER (WHERE status IN ('completed', 'failed'))::INTEGER AS processed,
           count(*) FILTER (WHERE status = 'completed')::INTEGER AS succeeded,
           count(*) FILTER (WHERE status = 'failed')::INTEGER AS failed,
           count(*) FILTER (WHERE status IN ('queued', 'processing'))::INTEGER AS remaining
    FROM public.youtube_summary_job_items
    WHERE job_id = v_job_id
    GROUP BY job_id
  ) counts
  WHERE j.id = counts.job_id;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_contact_connection_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.sync_event_notification_jobs(p_user_id uuid, p_event_id uuid, p_event_version integer, p_rules jsonb, p_jobs jsonb, p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_event_version integer;
  v_cancelled integer := 0;
  v_planned integer := 0;
  v_expected integer := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
    AND auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Cannot plan reminders for another user' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(COALESCE(p_rules, '[]'::jsonb)) <> 'array'
    OR jsonb_typeof(COALESCE(p_jobs, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Reminder rules and jobs must be JSON arrays' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(COALESCE(p_rules, '[]'::jsonb)) > 100
    OR jsonb_array_length(COALESCE(p_jobs, '[]'::jsonb)) > 500 THEN
    RAISE EXCEPTION 'Reminder plan exceeds bounded size' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('event-reminders:' || p_event_id::text, 0));
  SELECT version INTO v_event_version
  FROM public.user_events
  WHERE id = p_event_id AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_event_version < 1 OR p_event_version <> v_event_version THEN
    RAISE EXCEPTION 'Reminder event version is stale' USING ERRCODE = '40001';
  END IF;

  UPDATE public.event_reminder_rules r
  SET enabled = false, updated_at = p_now
  WHERE r.user_id = p_user_id
    AND r.user_event_id = p_event_id
    AND r.enabled
    AND (
      r.event_version <> p_event_version
      OR NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(COALESCE(p_rules, '[]'::jsonb)) item
        WHERE item ->> 'rule_key' = r.rule_key
      )
    );

  INSERT INTO public.event_reminder_rules (
    user_id, user_event_id, event_version, rule_key, kind,
    offset_minutes, local_time, day_relation, channels, timezone, enabled, updated_at
  )
  SELECT
    p_user_id,
    p_event_id,
    p_event_version,
    rule.rule_key,
    rule.kind,
    rule.offset_minutes,
    CASE WHEN rule.local_time IS NULL THEN NULL ELSE rule.local_time::time END,
    rule.day_relation,
    ARRAY(SELECT jsonb_array_elements_text(COALESCE(rule.channels, '[]'::jsonb))),
    COALESCE(NULLIF(rule.timezone, ''), 'UTC'),
    true,
    p_now
  FROM jsonb_to_recordset(COALESCE(p_rules, '[]'::jsonb)) AS rule(
    rule_key text,
    kind text,
    offset_minutes integer,
    local_time text,
    day_relation text,
    channels jsonb,
    timezone text
  )
  ON CONFLICT (user_event_id, event_version, rule_key) DO UPDATE SET
    kind = EXCLUDED.kind,
    offset_minutes = EXCLUDED.offset_minutes,
    local_time = EXCLUDED.local_time,
    day_relation = EXCLUDED.day_relation,
    channels = EXCLUDED.channels,
    timezone = EXCLUDED.timezone,
    enabled = true,
    updated_at = p_now;

  UPDATE public.notification_queue q
  SET status = 'canceled',
      failure_code = 'NOTIFICATION_JOB_OBSOLETE',
      last_error = 'Reminder was superseded by a newer event plan',
      locked_at = NULL,
      locked_by = NULL,
      claim_token = NULL,
      lease_expires_at = NULL
  WHERE q.user_id = p_user_id
    AND q.entity_type = 'event'
    AND q.entity_id = p_event_id
    AND q.status IN ('pending', 'processing', 'retry', 'failed')
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(COALESCE(p_jobs, '[]'::jsonb)) item
      WHERE item ->> 'idempotency_key' = q.idempotency_key
    );
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;

  v_expected := jsonb_array_length(COALESCE(p_jobs, '[]'::jsonb));

  INSERT INTO public.notification_queue (
    user_id, entity_type, entity_id, channel, title, body, payload,
    scheduled_for, status, attempts, idempotency_key, reminder_rule_id,
    event_version, occurrence_key, next_attempt_at, expires_at, max_attempts,
    last_error, failure_code, sent_at, locked_at, locked_by, claim_token,
    lease_expires_at
  )
  SELECT
    p_user_id,
    'event',
    p_event_id,
    job.channel,
    job.title,
    job.body,
    COALESCE(job.payload, '{}'::jsonb),
    job.scheduled_for,
    'pending',
    0,
    job.idempotency_key,
    rule.id,
    p_event_version,
    job.occurrence_key,
    job.scheduled_for,
    job.expires_at,
    5,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL
  FROM jsonb_to_recordset(COALESCE(p_jobs, '[]'::jsonb)) AS job(
    rule_key text,
    channel text,
    title text,
    body text,
    payload jsonb,
    scheduled_for timestamptz,
    expires_at timestamptz,
    occurrence_key text,
    idempotency_key text
  )
  JOIN public.event_reminder_rules rule
    ON rule.user_event_id = p_event_id
   AND rule.event_version = p_event_version
   AND rule.rule_key = job.rule_key
   AND rule.enabled
  WHERE job.channel = ANY(rule.channels)
    AND job.scheduled_for < job.expires_at
    AND char_length(job.idempotency_key) BETWEEN 8 AND 200
  ON CONFLICT (idempotency_key) DO UPDATE SET
    reminder_rule_id = EXCLUDED.reminder_rule_id,
    event_version = EXCLUDED.event_version,
    occurrence_key = EXCLUDED.occurrence_key,
    channel = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.channel ELSE EXCLUDED.channel END,
    title = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.title ELSE EXCLUDED.title END,
    body = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.body ELSE EXCLUDED.body END,
    payload = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.payload ELSE EXCLUDED.payload END,
    scheduled_for = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.scheduled_for ELSE EXCLUDED.scheduled_for END,
    next_attempt_at = CASE WHEN notification_queue.status IN ('sent', 'read', 'processing') THEN notification_queue.next_attempt_at ELSE EXCLUDED.next_attempt_at END,
    expires_at = CASE WHEN notification_queue.status IN ('sent', 'read') THEN notification_queue.expires_at ELSE EXCLUDED.expires_at END,
    status = CASE WHEN notification_queue.status IN ('sent', 'read', 'processing') THEN notification_queue.status ELSE 'pending' END,
    attempts = CASE WHEN notification_queue.status IN ('sent', 'read', 'processing') THEN notification_queue.attempts ELSE 0 END,
    last_error = CASE WHEN notification_queue.status IN ('sent', 'read', 'processing') THEN notification_queue.last_error ELSE NULL END,
    failure_code = CASE WHEN notification_queue.status IN ('sent', 'read', 'processing') THEN notification_queue.failure_code ELSE NULL END,
    updated_at = p_now
  WHERE notification_queue.user_id = p_user_id
    AND notification_queue.entity_type = 'event'
    AND notification_queue.entity_id = p_event_id;
  GET DIAGNOSTICS v_planned = ROW_COUNT;

  IF v_planned <> v_expected THEN
    RAISE EXCEPTION 'One or more reminder jobs failed validation or collided with another entity'
      USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object('planned', v_planned, 'cancelled', v_cancelled);
END;
$function$;

CREATE OR REPLACE FUNCTION public.try_timestamptz(p_value text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN p_value::timestamptz;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_agent_booking_negotiations_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_booking_locks_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_bookings_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_calendar_subscription_events_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_calendar_subscriptions_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_meeting_action_items_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_meeting_provider_bridge_status_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_meeting_sessions_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_meeting_summaries_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_note_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_notification_queue_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_notification_subscriptions_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_user_settings_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
  BEGIN
    NEW.updated_at = now();
    RETURN NEW;
  END;
  $function$;

CREATE OR REPLACE FUNCTION public.update_workflow_dispatch_jobs_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_app_store_provider_subscription(p_user_id uuid, p_environment text, p_original_transaction_id text, p_transaction_id text, p_product_key text, p_billing_tier billing_tier, p_status text, p_current_period_start timestamp with time zone, p_current_period_end timestamp with time zone, p_grace_period_end timestamp with time zone, p_cancel_at_period_end boolean, p_source_signed_at timestamp with time zone, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  existing_record public.billing_provider_subscriptions%ROWTYPE;
  existing_source_signed_at timestamptz;
BEGIN
  IF p_environment NOT IN ('production', 'sandbox') THEN
    RAISE EXCEPTION 'Invalid App Store environment' USING ERRCODE = '22023';
  END IF;
  IF p_product_key NOT IN ('pro_monthly', 'pro_annual', 'max_monthly', 'max_annual')
    OR p_billing_tier NOT IN ('pro'::billing_tier, 'max'::billing_tier)
  THEN
    RAISE EXCEPTION 'Invalid App Store product mapping' USING ERRCODE = '22023';
  END IF;
  IF p_status NOT IN ('active', 'grace_period', 'expired', 'revoked') THEN
    RAISE EXCEPTION 'Invalid App Store subscription status' USING ERRCODE = '22023';
  END IF;
  IF p_current_period_end <= p_current_period_start THEN
    RAISE EXCEPTION 'Invalid App Store subscription period' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO existing_record
  FROM public.billing_provider_subscriptions
  WHERE provider = 'app_store'
    AND environment = p_environment
    AND external_subscription_id = p_original_transaction_id
  FOR UPDATE;

  IF FOUND THEN
    IF existing_record.user_id <> p_user_id THEN
      RAISE EXCEPTION 'App Store transaction is already bound to another account' USING ERRCODE = '42501';
    END IF;

    -- An old renewal or refund must never overwrite a newer paid period. For
    -- the same period, the most recently Apple-signed event wins.
    IF existing_record.current_period_end > p_current_period_end THEN
      RETURN false;
    END IF;
    BEGIN
      existing_source_signed_at := NULLIF(existing_record.metadata ->> 'source_signed_at', '')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format THEN
      existing_source_signed_at := NULL;
    END;
    IF existing_record.current_period_end = p_current_period_end
      AND existing_source_signed_at IS NOT NULL
      AND existing_source_signed_at > p_source_signed_at
    THEN
      RETURN false;
    END IF;
  END IF;

  INSERT INTO public.billing_provider_subscriptions (
    user_id,
    provider,
    environment,
    external_customer_id,
    external_subscription_id,
    product_key,
    billing_tier,
    status,
    current_period_start,
    current_period_end,
    grace_period_end,
    cancel_at_period_end,
    metadata,
    updated_at
  ) VALUES (
    p_user_id,
    'app_store',
    p_environment,
    p_user_id::text,
    p_original_transaction_id,
    p_product_key,
    p_billing_tier,
    p_status,
    p_current_period_start,
    p_current_period_end,
    p_grace_period_end,
    p_cancel_at_period_end,
    COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'transaction_id', p_transaction_id,
      'source_signed_at', p_source_signed_at
    ),
    now()
  )
  ON CONFLICT (provider, environment, external_subscription_id) DO UPDATE SET
    product_key = EXCLUDED.product_key,
    billing_tier = EXCLUDED.billing_tier,
    status = EXCLUDED.status,
    current_period_start = EXCLUDED.current_period_start,
    current_period_end = EXCLUDED.current_period_end,
    grace_period_end = EXCLUDED.grace_period_end,
    cancel_at_period_end = EXCLUDED.cancel_at_period_end,
    metadata = EXCLUDED.metadata,
    updated_at = now();

  RETURN true;
END;
$function$;

ALTER TABLE public."a2a_inbound_requests" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."a2a_inbound_requests" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."a2a_inbound_requests" ALTER COLUMN "skill" SET DEFAULT 'schedule_meeting'::text;

ALTER TABLE public."a2a_inbound_requests" ALTER COLUMN "task_state" SET DEFAULT 'input-required'::text;

ALTER TABLE public."a2a_inbound_requests" ALTER COLUMN "response" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."a2a_inbound_requests" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."a2a_outbound_tasks" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."a2a_outbound_tasks" ALTER COLUMN "status" SET DEFAULT 'working'::text;

ALTER TABLE public."a2a_outbound_tasks" ALTER COLUMN "attempts" SET DEFAULT 0;

ALTER TABLE public."a2a_outbound_tasks" ALTER COLUMN "next_poll_at" SET DEFAULT now();

ALTER TABLE public."a2a_outbound_tasks" ALTER COLUMN "email_fallback_sent" SET DEFAULT false;

ALTER TABLE public."a2a_outbound_tasks" ALTER COLUMN "expires_at" SET DEFAULT (now() + '72:00:00'::interval);

ALTER TABLE public."a2a_outbound_tasks" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."a2a_outbound_tasks" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."agent_booking_candidates" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."agent_booking_candidates" ALTER COLUMN "status" SET DEFAULT 'proposed'::text;

ALTER TABLE public."agent_booking_candidates" ALTER COLUMN "rank" SET DEFAULT 0;

ALTER TABLE public."agent_booking_candidates" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."agent_booking_messages" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."agent_booking_messages" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."agent_booking_negotiations" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."agent_booking_negotiations" ALTER COLUMN "constraints" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."agent_booking_negotiations" ALTER COLUMN "status" SET DEFAULT 'proposed'::agent_booking_negotiation_status;

ALTER TABLE public."agent_booking_negotiations" ALTER COLUMN "metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."agent_booking_negotiations" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."agent_booking_negotiations" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."agent_messages" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."agent_messages" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."agent_messages" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."agent_messages" ALTER COLUMN "requires_user_confirmation" SET DEFAULT false;

ALTER TABLE public."agent_messages" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."agent_messages" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."agent_messages" ALTER COLUMN "trust_level" SET DEFAULT 'confirm'::text;

ALTER TABLE public."agent_messages" ALTER COLUMN "risk_policy" SET DEFAULT 'static'::text;

ALTER TABLE public."agent_messages" ALTER COLUMN "meta" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."agent_negotiations" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."agent_negotiations" ALTER COLUMN "status" SET DEFAULT 'open'::text;

ALTER TABLE public."agent_negotiations" ALTER COLUMN "resulting_event_ids" SET DEFAULT '[]'::jsonb;

ALTER TABLE public."agent_negotiations" ALTER COLUMN "round_count" SET DEFAULT 0;

ALTER TABLE public."agent_negotiations" ALTER COLUMN "max_rounds" SET DEFAULT 3;

ALTER TABLE public."agent_negotiations" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."agent_negotiations" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."agent_profiles" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."agent_profiles" ALTER COLUMN "display_name" SET DEFAULT 'AI Secretary'::text;

ALTER TABLE public."agent_profiles" ALTER COLUMN "preferences" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."agent_profiles" ALTER COLUMN "auto_accept_threshold" SET DEFAULT 0.8;

ALTER TABLE public."agent_profiles" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."agent_profiles" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."agent_profiles" ALTER COLUMN "agent_type" SET DEFAULT 'human_assistant'::text;

ALTER TABLE public."agent_profiles" ALTER COLUMN "capabilities" SET DEFAULT '{}'::text[];

ALTER TABLE public."agent_profiles" ALTER COLUMN "public_profile" SET DEFAULT false;

ALTER TABLE public."agent_suggestions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."agent_suggestions" ALTER COLUMN "severity" SET DEFAULT 'info'::text;

ALTER TABLE public."agent_suggestions" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."agent_suggestions" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."agent_suggestions" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."api_keys" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."api_keys" ALTER COLUMN "label" SET DEFAULT 'default'::text;

ALTER TABLE public."api_keys" ALTER COLUMN "scopes" SET DEFAULT '{agent:read,agent:write}'::text[];

ALTER TABLE public."api_keys" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."assistant_clarification_contracts" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."assistant_clarification_contracts" ALTER COLUMN "session_id" SET DEFAULT 'legacy'::text;

ALTER TABLE public."assistant_clarification_contracts" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."assistant_clarification_contracts" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."assistant_clarification_contracts" ALTER COLUMN "source" SET DEFAULT 'assistant.schedule'::text;

ALTER TABLE public."assistant_clarification_contracts" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."assistant_clarification_contracts" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."assistant_messages" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."assistant_messages" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."assistant_messages" ALTER COLUMN "session_id" SET DEFAULT 'legacy'::text;

ALTER TABLE public."audit_events" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."audit_events" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."audit_events" ALTER COLUMN "occurred_at" SET DEFAULT now();

ALTER TABLE public."automation_run_steps" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."automation_run_steps" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."automation_run_steps" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."automation_run_steps" ALTER COLUMN "result" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."automation_run_steps" ALTER COLUMN "created_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."automation_run_steps" ALTER COLUMN "requires_confirmation" SET DEFAULT false;

ALTER TABLE public."automation_run_steps" ALTER COLUMN "depends_on_step_ids" SET DEFAULT '{}'::uuid[];

ALTER TABLE public."automation_run_steps" ALTER COLUMN "preconditions" SET DEFAULT '[]'::jsonb;

ALTER TABLE public."automation_run_steps" ALTER COLUMN "postconditions" SET DEFAULT '[]'::jsonb;

ALTER TABLE public."automation_run_steps" ALTER COLUMN "write_set" SET DEFAULT '{}'::text[];

ALTER TABLE public."automation_run_steps" ALTER COLUMN "contract_meta" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."automation_runs" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."automation_runs" ALTER COLUMN "trigger_source" SET DEFAULT 'manual'::text;

ALTER TABLE public."automation_runs" ALTER COLUMN "status" SET DEFAULT 'queued'::text;

ALTER TABLE public."automation_runs" ALTER COLUMN "input_payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."automation_runs" ALTER COLUMN "result_payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."automation_runs" ALTER COLUMN "created_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."automation_runs" ALTER COLUMN "risk_policy" SET DEFAULT 'static'::text;

ALTER TABLE public."automation_runs" ALTER COLUMN "contract_ttl_seconds" SET DEFAULT 3600;

ALTER TABLE public."automation_runs" ALTER COLUMN "contract_meta" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."automations" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."automations" ALTER COLUMN "source" SET DEFAULT 'template'::text;

ALTER TABLE public."automations" ALTER COLUMN "trigger_type" SET DEFAULT 'manual'::text;

ALTER TABLE public."automations" ALTER COLUMN "trigger_config" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."automations" ALTER COLUMN "workflow_spec" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."automations" ALTER COLUMN "risk_summary" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."automations" ALTER COLUMN "validation_errors" SET DEFAULT '[]'::jsonb;

ALTER TABLE public."automations" ALTER COLUMN "state" SET DEFAULT 'draft'::text;

ALTER TABLE public."automations" ALTER COLUMN "created_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."automations" ALTER COLUMN "updated_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."billing_price_catalog" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."billing_price_catalog" ALTER COLUMN "currency" SET DEFAULT 'usd'::text;

ALTER TABLE public."billing_price_catalog" ALTER COLUMN "interval" SET DEFAULT 'month'::text;

ALTER TABLE public."billing_price_catalog" ALTER COLUMN "is_team" SET DEFAULT false;

ALTER TABLE public."billing_price_catalog" ALTER COLUMN "per_seat" SET DEFAULT false;

ALTER TABLE public."billing_price_catalog" ALTER COLUMN "active" SET DEFAULT true;

ALTER TABLE public."billing_price_catalog" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."billing_price_catalog" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."billing_provider_subscriptions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."billing_provider_subscriptions" ALTER COLUMN "environment" SET DEFAULT 'production'::text;

ALTER TABLE public."billing_provider_subscriptions" ALTER COLUMN "cancel_at_period_end" SET DEFAULT false;

ALTER TABLE public."billing_provider_subscriptions" ALTER COLUMN "metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."billing_provider_subscriptions" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."billing_provider_subscriptions" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."billing_purchase_claim_operator_audit" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."billing_purchase_claims" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."billing_purchase_claims" ALTER COLUMN "attempt_started_at" SET DEFAULT now();

ALTER TABLE public."billing_purchase_claims" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."billing_purchase_claims" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."billing_webhook_events" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."billing_webhook_events" ALTER COLUMN "status" SET DEFAULT 'processing'::text;

ALTER TABLE public."billing_webhook_events" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."billing_webhook_events" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."booking_audit_events" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."booking_audit_events" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."booking_link_reservations" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."booking_link_reservations" ALTER COLUMN "status" SET DEFAULT 'confirmed'::text;

ALTER TABLE public."booking_link_reservations" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."booking_links" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."booking_links" ALTER COLUMN "destination_kind" SET DEFAULT 'personal'::text;

ALTER TABLE public."booking_links" ALTER COLUMN "duration_minutes" SET DEFAULT 30;

ALTER TABLE public."booking_links" ALTER COLUMN "is_active" SET DEFAULT true;

ALTER TABLE public."booking_links" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."booking_links" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."booking_locks" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."booking_locks" ALTER COLUMN "lock_status" SET DEFAULT 'active'::booking_lock_status;

ALTER TABLE public."booking_locks" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."booking_locks" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."bookings" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."bookings" ALTER COLUMN "status" SET DEFAULT 'scheduled'::booking_status;

ALTER TABLE public."bookings" ALTER COLUMN "metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."bookings" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."bookings" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."calendar_event_invitations" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."calendar_event_invitations" ALTER COLUMN "sender_event_version" SET DEFAULT 1;

ALTER TABLE public."calendar_event_invitations" ALTER COLUMN "invitation_kind" SET DEFAULT 'fixed'::text;

ALTER TABLE public."calendar_event_invitations" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."calendar_event_invitations" ALTER COLUMN "all_day" SET DEFAULT false;

ALTER TABLE public."calendar_event_invitations" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."calendar_event_participants" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."calendar_event_participants" ALTER COLUMN "sender_acknowledged_at" SET DEFAULT now();

ALTER TABLE public."calendar_event_participants" ALTER COLUMN "recipient_acknowledged_at" SET DEFAULT now();

ALTER TABLE public."calendar_event_participants" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."calendar_event_participants" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."calendar_integrations" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."calendar_integrations" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."calendar_integrations" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."calendar_integrations" ALTER COLUMN "status" SET DEFAULT 'active'::text;

ALTER TABLE public."calendar_invitation_negotiation_jobs" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."calendar_invitation_negotiation_jobs" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."calendar_invitation_negotiation_jobs" ALTER COLUMN "attempts" SET DEFAULT 0;

ALTER TABLE public."calendar_invitation_negotiation_jobs" ALTER COLUMN "available_at" SET DEFAULT now();

ALTER TABLE public."calendar_invitation_negotiation_jobs" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."calendar_invitation_negotiation_jobs" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."calendar_invitation_negotiation_jobs" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."calendar_subscription_events" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."calendar_subscription_events" ALTER COLUMN "is_stale" SET DEFAULT false;

ALTER TABLE public."calendar_subscription_events" ALTER COLUMN "last_seen_at" SET DEFAULT now();

ALTER TABLE public."calendar_subscription_events" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."calendar_subscription_events" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."calendar_subscriptions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."calendar_subscriptions" ALTER COLUMN "enabled" SET DEFAULT true;

ALTER TABLE public."calendar_subscriptions" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."calendar_subscriptions" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."calendar_subscriptions" ALTER COLUMN "next_sync_at" SET DEFAULT now();

ALTER TABLE public."calendar_subscriptions" ALTER COLUMN "consecutive_failures" SET DEFAULT 0;

ALTER TABLE public."campaign_email_recipients" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."campaign_email_recipients" ALTER COLUMN "status" SET DEFAULT 'prepared'::text;

ALTER TABLE public."campaign_email_recipients" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."campaign_email_recipients" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."campaign_offers" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."campaign_offers" ALTER COLUMN "trial_months" SET DEFAULT 2;

ALTER TABLE public."campaign_offers" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."campaign_offers" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."claw_agent_identities" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."claw_agent_identities" ALTER COLUMN "framework" SET DEFAULT 'scholarcal'::text;

ALTER TABLE public."claw_agent_identities" ALTER COLUMN "kind" SET DEFAULT 'external'::text;

ALTER TABLE public."claw_agent_identities" ALTER COLUMN "status" SET DEFAULT 'active'::text;

ALTER TABLE public."claw_agent_identities" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."claw_agent_identities" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."claw_agent_pairs" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."claw_agent_pairs" ALTER COLUMN "status" SET DEFAULT 'active'::text;

ALTER TABLE public."claw_agent_pairs" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."claw_agent_secrets" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."claw_messages" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."claw_messages" ALTER COLUMN "content_type" SET DEFAULT 'application/json'::text;

ALTER TABLE public."claw_messages" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."claw_messages" ALTER COLUMN "verified" SET DEFAULT true;

ALTER TABLE public."claw_messages" ALTER COLUMN "status" SET DEFAULT 'received'::text;

ALTER TABLE public."claw_messages" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."claw_request_nonces" ALTER COLUMN "seen_at" SET DEFAULT now();

ALTER TABLE public."claw_revocations" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."claw_revocations" ALTER COLUMN "revoked_at" SET DEFAULT now();

ALTER TABLE public."contact_connection_requests" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."contact_connection_requests" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."contact_connection_requests" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."contact_connections" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."contact_connections" ALTER COLUMN "status" SET DEFAULT 'active'::text;

ALTER TABLE public."contact_connections" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."contact_connections" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."contact_lookup_rate_limits" ALTER COLUMN "window_started_at" SET DEFAULT now();

ALTER TABLE public."contact_lookup_rate_limits" ALTER COLUMN "request_count" SET DEFAULT 0;

ALTER TABLE public."contact_messages" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."contact_messages" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."contact_messages" ALTER COLUMN "source" SET DEFAULT 'contact'::text;

ALTER TABLE public."contact_messages" ALTER COLUMN "handled" SET DEFAULT false;

ALTER TABLE public."contact_pairing_tokens" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."contact_pairing_tokens" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."contacts" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."contacts" ALTER COLUMN "context" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."contacts" ALTER COLUMN "meeting_count" SET DEFAULT 0;

ALTER TABLE public."contacts" ALTER COLUMN "email_count" SET DEFAULT 0;

ALTER TABLE public."contacts" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."course_color_preferences" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."course_color_preferences" ALTER COLUMN "created_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."course_color_preferences" ALTER COLUMN "updated_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."crypto_payments" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."crypto_payments" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."crypto_payments" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."crypto_payments" ALTER COLUMN "chain" SET DEFAULT 'solana'::text;

ALTER TABLE public."email_suppressions" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."enterprise_bookings" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."enterprise_bookings" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."enterprise_bookings" ALTER COLUMN "status" SET DEFAULT 'requested'::text;

ALTER TABLE public."entitlement_decisions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."entitlement_decisions" ALTER COLUMN "policy_snapshot" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."entitlement_decisions" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."event_commands" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."event_commands" ALTER COLUMN "status" SET DEFAULT 'processing'::text;

ALTER TABLE public."event_commands" ALTER COLUMN "receipt" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."event_commands" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."event_commands" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."event_comments" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."event_comments" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."event_comments" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."event_links" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."event_links" ALTER COLUMN "link_type" SET DEFAULT 'source'::text;

ALTER TABLE public."event_links" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."event_provider_operations" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."event_provider_operations" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."event_provider_operations" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."event_provider_operations" ALTER COLUMN "attempts" SET DEFAULT 0;

ALTER TABLE public."event_provider_operations" ALTER COLUMN "next_attempt_at" SET DEFAULT now();

ALTER TABLE public."event_provider_operations" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."event_provider_operations" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."event_reminder_rules" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."event_reminder_rules" ALTER COLUMN "timezone" SET DEFAULT 'UTC'::text;

ALTER TABLE public."event_reminder_rules" ALTER COLUMN "enabled" SET DEFAULT true;

ALTER TABLE public."event_reminder_rules" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."event_reminder_rules" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."event_reminders" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."event_reminders" ALTER COLUMN "minutes_before" SET DEFAULT 15;

ALTER TABLE public."event_reminders" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."event_replicas" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."event_replicas" ALTER COLUMN "state" SET DEFAULT 'pending'::text;

ALTER TABLE public."event_replicas" ALTER COLUMN "event_version" SET DEFAULT 1;

ALTER TABLE public."event_replicas" ALTER COLUMN "warnings" SET DEFAULT '[]'::jsonb;

ALTER TABLE public."event_replicas" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."event_replicas" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."external_calendars" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."external_calendars" ALTER COLUMN "is_primary" SET DEFAULT false;

ALTER TABLE public."external_calendars" ALTER COLUMN "is_read_only" SET DEFAULT true;

ALTER TABLE public."external_calendars" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."external_calendars" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."external_calendars" ALTER COLUMN "sync_enabled" SET DEFAULT true;

ALTER TABLE public."external_calendars" ALTER COLUMN "is_write_default" SET DEFAULT false;

ALTER TABLE public."external_calendars" ALTER COLUMN "use_for_availability" SET DEFAULT false;

ALTER TABLE public."external_events" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."external_events" ALTER COLUMN "source_type" SET DEFAULT 'event'::text;

ALTER TABLE public."external_events" ALTER COLUMN "all_day" SET DEFAULT false;

ALTER TABLE public."external_events" ALTER COLUMN "source_metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."external_events" ALTER COLUMN "is_stale" SET DEFAULT false;

ALTER TABLE public."external_events" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."external_events" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."feature_policy" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."feature_policy" ALTER COLUMN "enabled" SET DEFAULT false;

ALTER TABLE public."feature_policy" ALTER COLUMN "lifetime_trial_count" SET DEFAULT 0;

ALTER TABLE public."feature_policy" ALTER COLUMN "daily_quota" SET DEFAULT 0;

ALTER TABLE public."feature_policy" ALTER COLUMN "monthly_quota" SET DEFAULT 0;

ALTER TABLE public."feature_policy" ALTER COLUMN "max_active_jobs" SET DEFAULT 0;

ALTER TABLE public."feature_policy" ALTER COLUMN "playlist_max_items" SET DEFAULT 0;

ALTER TABLE public."feature_policy" ALTER COLUMN "max_media_minutes" SET DEFAULT 0;

ALTER TABLE public."feature_policy" ALTER COLUMN "queue_tier" SET DEFAULT 'free'::queue_tier;

ALTER TABLE public."feature_policy" ALTER COLUMN "processing_sla_hours" SET DEFAULT 24;

ALTER TABLE public."feature_policy" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."feature_policy" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."feature_usage_ledger" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."feature_usage_ledger" ALTER COLUMN "units" SET DEFAULT 1;

ALTER TABLE public."feature_usage_ledger" ALTER COLUMN "metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."feature_usage_ledger" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."feature_usage_reservations" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."feature_usage_reservations" ALTER COLUMN "status" SET DEFAULT 'active'::text;

ALTER TABLE public."feature_usage_reservations" ALTER COLUMN "metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."feature_usage_reservations" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."feature_usage_reservations" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."feature_weekly_usage" ALTER COLUMN "used_units" SET DEFAULT 0;

ALTER TABLE public."feature_weekly_usage" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."feature_weekly_usage" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."guest_sessions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."guest_sessions" ALTER COLUMN "first_seen_at" SET DEFAULT now();

ALTER TABLE public."guest_sessions" ALTER COLUMN "last_seen_at" SET DEFAULT now();

ALTER TABLE public."guest_sessions" ALTER COLUMN "paid_credits" SET DEFAULT 0;

ALTER TABLE public."guest_sessions" ALTER COLUMN "metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."inbox_messages" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."inbox_messages" ALTER COLUMN "to_emails" SET DEFAULT '{}'::text[];

ALTER TABLE public."inbox_messages" ALTER COLUMN "cc_emails" SET DEFAULT '{}'::text[];

ALTER TABLE public."inbox_messages" ALTER COLUMN "is_read" SET DEFAULT false;

ALTER TABLE public."inbox_messages" ALTER COLUMN "is_starred" SET DEFAULT false;

ALTER TABLE public."inbox_messages" ALTER COLUMN "labels" SET DEFAULT '{}'::text[];

ALTER TABLE public."inbox_messages" ALTER COLUMN "has_attachments" SET DEFAULT false;

ALTER TABLE public."inbox_messages" ALTER COLUMN "importance" SET DEFAULT 'normal'::text;

ALTER TABLE public."inbox_messages" ALTER COLUMN "last_seen_at" SET DEFAULT now();

ALTER TABLE public."inbox_messages" ALTER COLUMN "is_stale" SET DEFAULT false;

ALTER TABLE public."inbox_messages" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."inbox_messages" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."invitation_response_rate_limit_events" ALTER COLUMN "occurred_at" SET DEFAULT now();

ALTER TABLE public."mcp_connection_secrets" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."mcp_connection_secrets" ALTER COLUMN "created_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."mcp_connection_secrets" ALTER COLUMN "updated_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."mcp_connections" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."mcp_connections" ALTER COLUMN "transport" SET DEFAULT 'streamable_http'::text;

ALTER TABLE public."mcp_connections" ALTER COLUMN "auth_type" SET DEFAULT 'none'::text;

ALTER TABLE public."mcp_connections" ALTER COLUMN "allowed_tools" SET DEFAULT '{}'::text[];

ALTER TABLE public."mcp_connections" ALTER COLUMN "status" SET DEFAULT 'inactive'::text;

ALTER TABLE public."mcp_connections" ALTER COLUMN "created_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."mcp_connections" ALTER COLUMN "updated_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."meeting_action_items" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."meeting_action_items" ALTER COLUMN "status" SET DEFAULT 'open'::meeting_action_status;

ALTER TABLE public."meeting_action_items" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."meeting_action_items" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."meeting_artifact_jobs" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."meeting_artifact_jobs" ALTER COLUMN "status" SET DEFAULT 'processing'::text;

ALTER TABLE public."meeting_artifact_jobs" ALTER COLUMN "attempt_count" SET DEFAULT 1;

ALTER TABLE public."meeting_artifact_jobs" ALTER COLUMN "result" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."meeting_artifact_jobs" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."meeting_artifact_jobs" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."meeting_audio_segment_jobs" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."meeting_audio_segment_jobs" ALTER COLUMN "status" SET DEFAULT 'processing'::text;

ALTER TABLE public."meeting_audio_segment_jobs" ALTER COLUMN "attempt_count" SET DEFAULT 1;

ALTER TABLE public."meeting_audio_segment_jobs" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."meeting_audio_segment_jobs" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."meeting_provider_bridge_status" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."meeting_provider_bridge_status" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."meeting_provider_bridge_status" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."meeting_recommendations" ALTER COLUMN "rank" SET DEFAULT 0;

ALTER TABLE public."meeting_recommendations" ALTER COLUMN "source_context" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."meeting_recommendations" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."meeting_requests" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."meeting_requests" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."meeting_requests" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."meeting_requests" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."meeting_sessions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."meeting_sessions" ALTER COLUMN "source" SET DEFAULT 'manual'::text;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "status" SET DEFAULT 'recording'::meeting_status;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "participants" SET DEFAULT '[]'::jsonb;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "tags" SET DEFAULT '{}'::text[];

ALTER TABLE public."meeting_sessions" ALTER COLUMN "capture_audio" SET DEFAULT true;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "capture_screen" SET DEFAULT false;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "capture_system_audio" SET DEFAULT true;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "consent_confirmed" SET DEFAULT false;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "transcript_status" SET DEFAULT 'pending'::text;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "summary_status" SET DEFAULT 'pending'::text;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "recommendations_status" SET DEFAULT 'pending'::text;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "started_at" SET DEFAULT now();

ALTER TABLE public."meeting_sessions" ALTER COLUMN "metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."meeting_sessions" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."meeting_sessions" ALTER COLUMN "gated_by_plan" SET DEFAULT false;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "paywall_required" SET DEFAULT false;

ALTER TABLE public."meeting_sessions" ALTER COLUMN "feature" SET DEFAULT 'meetings_transcription'::feature_key;

ALTER TABLE public."meeting_summaries" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."meeting_summaries" ALTER COLUMN "style" SET DEFAULT 'briefing'::meeting_summary_style;

ALTER TABLE public."meeting_summaries" ALTER COLUMN "decisions" SET DEFAULT '[]'::jsonb;

ALTER TABLE public."meeting_summaries" ALTER COLUMN "risks" SET DEFAULT '[]'::jsonb;

ALTER TABLE public."meeting_summaries" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."meeting_summaries" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."meeting_transcript_segments" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."native_oauth_states" ALTER COLUMN "requested_scopes" SET DEFAULT '{}'::text[];

ALTER TABLE public."native_oauth_states" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."note_drawings" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."note_drawings" ALTER COLUMN "scene" SET DEFAULT '{"appState": {}, "elements": []}'::jsonb;

ALTER TABLE public."note_drawings" ALTER COLUMN "page_count" SET DEFAULT 0;

ALTER TABLE public."note_drawings" ALTER COLUMN "version" SET DEFAULT 1;

ALTER TABLE public."note_drawings" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."note_drawings" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."note_revisions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."note_revisions" ALTER COLUMN "plain_text" SET DEFAULT ''::text;

ALTER TABLE public."note_revisions" ALTER COLUMN "schema_version" SET DEFAULT 1;

ALTER TABLE public."note_revisions" ALTER COLUMN "reason" SET DEFAULT 'manual'::text;

ALTER TABLE public."note_revisions" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."notes" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."notes" ALTER COLUMN "title" SET DEFAULT 'Untitled'::text;

ALTER TABLE public."notes" ALTER COLUMN "content_json" SET DEFAULT '{"type": "doc", "content": [{"type": "paragraph"}]}'::jsonb;

ALTER TABLE public."notes" ALTER COLUMN "plain_text" SET DEFAULT ''::text;

ALTER TABLE public."notes" ALTER COLUMN "schema_version" SET DEFAULT 1;

ALTER TABLE public."notes" ALTER COLUMN "version" SET DEFAULT 1;

ALTER TABLE public."notes" ALTER COLUMN "tags" SET DEFAULT '{}'::text[];

ALTER TABLE public."notes" ALTER COLUMN "source_provider" SET DEFAULT 'scholarcal'::text;

ALTER TABLE public."notes" ALTER COLUMN "source_metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."notes" ALTER COLUMN "is_pinned" SET DEFAULT false;

ALTER TABLE public."notes" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."notes" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."notification_delivery_logs" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."notification_queue" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."notification_queue" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."notification_queue" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."notification_queue" ALTER COLUMN "attempts" SET DEFAULT 0;

ALTER TABLE public."notification_queue" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."notification_queue" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."notification_queue" ALTER COLUMN "next_attempt_at" SET DEFAULT now();

ALTER TABLE public."notification_queue" ALTER COLUMN "max_attempts" SET DEFAULT 5;

ALTER TABLE public."notification_scheduler_heartbeats" ALTER COLUMN "last_status" SET DEFAULT 'unknown'::text;

ALTER TABLE public."notification_scheduler_heartbeats" ALTER COLUMN "last_metrics" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."notification_scheduler_heartbeats" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."notification_subscriptions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."notification_subscriptions" ALTER COLUMN "enabled" SET DEFAULT true;

ALTER TABLE public."notification_subscriptions" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."notification_subscriptions" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."onboarding_responses" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."onboarding_responses" ALTER COLUMN "response" SET DEFAULT '[]'::jsonb;

ALTER TABLE public."onboarding_responses" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."outreach_leads" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."outreach_leads" ALTER COLUMN "email_verified" SET DEFAULT false;

ALTER TABLE public."outreach_leads" ALTER COLUMN "imported_at" SET DEFAULT now();

ALTER TABLE public."outreach_leads" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."outreach_sends" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."outreach_sends" ALTER COLUMN "sequence_step" SET DEFAULT 0;

ALTER TABLE public."outreach_sends" ALTER COLUMN "status" SET DEFAULT 'queued'::text;

ALTER TABLE public."outreach_sends" ALTER COLUMN "queued_at" SET DEFAULT now();

ALTER TABLE public."provider_operation_scheduler_heartbeats" ALTER COLUMN "last_status" SET DEFAULT 'unknown'::text;

ALTER TABLE public."provider_operation_scheduler_heartbeats" ALTER COLUMN "last_metrics" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."provider_operation_scheduler_heartbeats" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."referral_codes" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."referrals" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."referrals" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."reminder_migration_diagnostics" ALTER COLUMN "observed_at" SET DEFAULT now();

ALTER TABLE public."sent_emails" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."sent_emails" ALTER COLUMN "recipient_to" SET DEFAULT '{}'::text[];

ALTER TABLE public."sent_emails" ALTER COLUMN "recipient_cc" SET DEFAULT '{}'::text[];

ALTER TABLE public."sent_emails" ALTER COLUMN "recipient_bcc" SET DEFAULT '{}'::text[];

ALTER TABLE public."sent_emails" ALTER COLUMN "sent_at" SET DEFAULT now();

ALTER TABLE public."sent_emails" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."shared_calendar_events" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."shared_calendar_invitations" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."shared_calendar_invitations" ALTER COLUMN "role" SET DEFAULT 'viewer'::text;

ALTER TABLE public."shared_calendar_invitations" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."shared_calendar_members" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."shared_calendar_members" ALTER COLUMN "role" SET DEFAULT 'viewer'::text;

ALTER TABLE public."shared_calendar_members" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."shared_calendar_members" ALTER COLUMN "can_view_owner_calendar" SET DEFAULT false;

ALTER TABLE public."shared_calendars" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."shared_calendars" ALTER COLUMN "color" SET DEFAULT '#6366f1'::text;

ALTER TABLE public."shared_calendars" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."shared_calendars" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."shared_calendars" ALTER COLUMN "calendar_type" SET DEFAULT 'collaborative'::text;

ALTER TABLE public."shared_calendars" ALTER COLUMN "default_member_visibility" SET DEFAULT false;

ALTER TABLE public."stripe_customers" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."stripe_customers" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."stripe_orders" ALTER COLUMN "status" SET DEFAULT 'pending'::stripe_order_status;

ALTER TABLE public."stripe_orders" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."stripe_orders" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."stripe_subscriptions" ALTER COLUMN "cancel_at_period_end" SET DEFAULT false;

ALTER TABLE public."stripe_subscriptions" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."stripe_subscriptions" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."study_courses" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."study_courses" ALTER COLUMN "weight" SET DEFAULT 0.2;

ALTER TABLE public."study_courses" ALTER COLUMN "color" SET DEFAULT '#6366f1'::text;

ALTER TABLE public."study_courses" ALTER COLUMN "archived" SET DEFAULT false;

ALTER TABLE public."study_courses" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."study_courses" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."study_sessions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."study_sessions" ALTER COLUMN "logged_at" SET DEFAULT now();

ALTER TABLE public."study_sessions" ALTER COLUMN "source" SET DEFAULT 'manual'::text;

ALTER TABLE public."study_sessions" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."sync_runs" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."sync_runs" ALTER COLUMN "started_at" SET DEFAULT now();

ALTER TABLE public."sync_runs" ALTER COLUMN "status" SET DEFAULT 'running'::text;

ALTER TABLE public."sync_runs" ALTER COLUMN "events_fetched" SET DEFAULT 0;

ALTER TABLE public."sync_runs" ALTER COLUMN "events_inserted" SET DEFAULT 0;

ALTER TABLE public."sync_runs" ALTER COLUMN "events_updated" SET DEFAULT 0;

ALTER TABLE public."sync_runs" ALTER COLUMN "events_staled" SET DEFAULT 0;

ALTER TABLE public."task_blocks" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."task_blocks" ALTER COLUMN "block_state" SET DEFAULT 'tentative'::text;

ALTER TABLE public."task_blocks" ALTER COLUMN "created_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."task_blocks" ALTER COLUMN "updated_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."tasks" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."tasks" ALTER COLUMN "priority" SET DEFAULT 'medium'::text;

ALTER TABLE public."tasks" ALTER COLUMN "status" SET DEFAULT 'inbox'::text;

ALTER TABLE public."tasks" ALTER COLUMN "created_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."tasks" ALTER COLUMN "updated_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."tasks" ALTER COLUMN "source_type" SET DEFAULT 'manual'::text;

ALTER TABLE public."tasks" ALTER COLUMN "study_plan_metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."trust_config" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."trust_config" ALTER COLUMN "trust_level" SET DEFAULT 'confirm'::text;

ALTER TABLE public."trust_config" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."user_appearance" ALTER COLUMN "background" SET DEFAULT '{"type": "preset", "preset": "default"}'::jsonb;

ALTER TABLE public."user_appearance" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."user_appearance" ALTER COLUMN "show_in_apps" SET DEFAULT true;

ALTER TABLE public."user_events" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."user_events" ALTER COLUMN "status" SET DEFAULT 'proposed'::text;

ALTER TABLE public."user_events" ALTER COLUMN "reminder_schedule" SET DEFAULT '[]'::jsonb;

ALTER TABLE public."user_events" ALTER COLUMN "reminded_at" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."user_events" ALTER COLUMN "is_recurring" SET DEFAULT false;

ALTER TABLE public."user_events" ALTER COLUMN "created_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."user_events" ALTER COLUMN "updated_at" SET DEFAULT timezone('utc'::text, now());

ALTER TABLE public."user_events" ALTER COLUMN "conference_type" SET DEFAULT 'none'::text;

ALTER TABLE public."user_events" ALTER COLUMN "conference_metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."user_events" ALTER COLUMN "tags" SET DEFAULT '{}'::text[];

ALTER TABLE public."user_events" ALTER COLUMN "kind" SET DEFAULT 'event'::text;

ALTER TABLE public."user_events" ALTER COLUMN "all_day" SET DEFAULT false;

ALTER TABLE public."user_events" ALTER COLUMN "version" SET DEFAULT 1;

ALTER TABLE public."user_events" ALTER COLUMN "availability_verification" SET DEFAULT 'not_required'::text;

ALTER TABLE public."user_memory" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."user_memory" ALTER COLUMN "metadata" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."user_memory" ALTER COLUMN "source" SET DEFAULT 'assistant'::text;

ALTER TABLE public."user_memory" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."user_rules" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."user_rules" ALTER COLUMN "enabled" SET DEFAULT true;

ALTER TABLE public."user_rules" ALTER COLUMN "priority" SET DEFAULT 0;

ALTER TABLE public."user_rules" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."user_settings" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."user_settings" ALTER COLUMN "timezone" SET DEFAULT 'UTC'::text;

ALTER TABLE public."user_settings" ALTER COLUMN "week_start" SET DEFAULT 'sunday'::text;

ALTER TABLE public."user_settings" ALTER COLUMN "time_format" SET DEFAULT '12'::text;

ALTER TABLE public."user_settings" ALTER COLUMN "show_week_numbers" SET DEFAULT false;

ALTER TABLE public."user_settings" ALTER COLUMN "default_event_duration_minutes" SET DEFAULT 60;

ALTER TABLE public."user_settings" ALTER COLUMN "default_reminder_minutes" SET DEFAULT '{}'::integer[];

ALTER TABLE public."user_settings" ALTER COLUMN "notify_in_app" SET DEFAULT true;

ALTER TABLE public."user_settings" ALTER COLUMN "notify_email" SET DEFAULT false;

ALTER TABLE public."user_settings" ALTER COLUMN "notify_sms" SET DEFAULT false;

ALTER TABLE public."user_settings" ALTER COLUMN "notify_push" SET DEFAULT false;

ALTER TABLE public."user_settings" ALTER COLUMN "quiet_hours_enabled" SET DEFAULT false;

ALTER TABLE public."user_settings" ALTER COLUMN "quiet_hours_start" SET DEFAULT '22:00:00'::time without time zone;

ALTER TABLE public."user_settings" ALTER COLUMN "quiet_hours_end" SET DEFAULT '08:00:00'::time without time zone;

ALTER TABLE public."user_settings" ALTER COLUMN "auto_sync_enabled" SET DEFAULT true;

ALTER TABLE public."user_settings" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."user_settings" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."user_settings" ALTER COLUMN "feed_token" SET DEFAULT gen_random_uuid();

ALTER TABLE public."user_settings" ALTER COLUMN "show_public_holidays" SET DEFAULT false;

ALTER TABLE public."user_settings" ALTER COLUMN "public_holiday_calendar_id" SET DEFAULT 'en.usa#holiday@group.v.calendar.google.com'::text;

ALTER TABLE public."user_settings" ALTER COLUMN "billing_tier" SET DEFAULT 'free'::billing_tier;

ALTER TABLE public."user_settings" ALTER COLUMN "billing_status" SET DEFAULT 'inactive'::text;

ALTER TABLE public."user_settings" ALTER COLUMN "billing_cycle" SET DEFAULT 'monthly'::text;

ALTER TABLE public."user_settings" ALTER COLUMN "synced_event_reminders" SET DEFAULT true;

ALTER TABLE public."user_settings" ALTER COLUMN "buffer_minutes" SET DEFAULT 15;

ALTER TABLE public."user_settings" ALTER COLUMN "day_start_hour" SET DEFAULT 9;

ALTER TABLE public."user_settings" ALTER COLUMN "day_end_hour" SET DEFAULT 21;

ALTER TABLE public."user_settings" ALTER COLUMN "max_daily_scheduled_hours" SET DEFAULT 8;

ALTER TABLE public."user_settings" ALTER COLUMN "phone_verification_attempts" SET DEFAULT 0;

ALTER TABLE public."user_settings" ALTER COLUMN "welcome_guide_version" SET DEFAULT 0;

ALTER TABLE public."user_settings" ALTER COLUMN "calendar_scroll_direction" SET DEFAULT 'vertical'::text;

ALTER TABLE public."user_settings" ALTER COLUMN "share_birthday_with_contacts" SET DEFAULT true;

ALTER TABLE public."user_settings" ALTER COLUMN "mobile_onboarding_version" SET DEFAULT 0;

ALTER TABLE public."wallet_accounts" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."wallet_accounts" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."workflow_dispatch_jobs" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."workflow_dispatch_jobs" ALTER COLUMN "status" SET DEFAULT 'queued'::text;

ALTER TABLE public."workflow_dispatch_jobs" ALTER COLUMN "attempt_count" SET DEFAULT 0;

ALTER TABLE public."workflow_dispatch_jobs" ALTER COLUMN "max_attempts" SET DEFAULT 5;

ALTER TABLE public."workflow_dispatch_jobs" ALTER COLUMN "next_attempt_at" SET DEFAULT now();

ALTER TABLE public."workflow_dispatch_jobs" ALTER COLUMN "payload" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."workflow_dispatch_jobs" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."workflow_dispatch_jobs" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."workflow_steps" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."workflow_steps" ALTER COLUMN "params" SET DEFAULT '{}'::jsonb;

ALTER TABLE public."workflow_steps" ALTER COLUMN "status" SET DEFAULT 'pending'::text;

ALTER TABLE public."workflow_steps" ALTER COLUMN "trust_level" SET DEFAULT 'auto'::text;

ALTER TABLE public."workflows" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."workflows" ALTER COLUMN "status" SET DEFAULT 'planning'::text;

ALTER TABLE public."workflows" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."workflows" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."youtube_summary_job_items" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."youtube_summary_job_items" ALTER COLUMN "status" SET DEFAULT 'queued'::text;

ALTER TABLE public."youtube_summary_job_items" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."youtube_summary_job_items" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."youtube_summary_job_items" ALTER COLUMN "attempt_count" SET DEFAULT 0;

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "status" SET DEFAULT 'queued'::text;

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "total_items" SET DEFAULT 0;

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "processed_items" SET DEFAULT 0;

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "succeeded_items" SET DEFAULT 0;

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "failed_items" SET DEFAULT 0;

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "created_at" SET DEFAULT now();

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "updated_at" SET DEFAULT now();

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "queue_tier" SET DEFAULT 'free'::queue_tier;

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "gated_by_plan" SET DEFAULT false;

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "paywall_required" SET DEFAULT false;

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "feature" SET DEFAULT 'youtube_playlist'::feature_key;

ALTER TABLE public."youtube_summary_jobs" ALTER COLUMN "job_type" SET DEFAULT 'playlist'::text;

ALTER TABLE public."a2a_inbound_requests" ADD CONSTRAINT "a2a_inbound_requests_peer_did_message_id_key" UNIQUE (peer_did, message_id);

ALTER TABLE public."a2a_inbound_requests" ADD CONSTRAINT "a2a_inbound_requests_pkey" PRIMARY KEY (id);

ALTER TABLE public."a2a_inbound_requests" ADD CONSTRAINT "a2a_inbound_requests_skill_check" CHECK ((skill = ANY (ARRAY['schedule_meeting'::text, 'share_availability'::text, 'reschedule'::text, 'cancel'::text, 'delegate_task'::text])));

ALTER TABLE public."a2a_inbound_requests" ADD CONSTRAINT "a2a_inbound_requests_task_state_check" CHECK ((task_state = ANY (ARRAY['submitted'::text, 'working'::text, 'input-required'::text, 'completed'::text, 'failed'::text, 'canceled'::text])));

ALTER TABLE public."a2a_outbound_tasks" ADD CONSTRAINT "a2a_outbound_tasks_pair_id_remote_task_id_key" UNIQUE (pair_id, remote_task_id);

ALTER TABLE public."a2a_outbound_tasks" ADD CONSTRAINT "a2a_outbound_tasks_pkey" PRIMARY KEY (id);

ALTER TABLE public."a2a_outbound_tasks" ADD CONSTRAINT "a2a_outbound_tasks_status_check" CHECK ((status = ANY (ARRAY['submitted'::text, 'working'::text, 'input-required'::text, 'completed'::text, 'failed'::text, 'canceled'::text, 'dead_letter'::text])));

ALTER TABLE public."agent_booking_candidates" ADD CONSTRAINT "agent_booking_candidates_check" CHECK ((end_time > start_time));

ALTER TABLE public."agent_booking_candidates" ADD CONSTRAINT "agent_booking_candidates_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_booking_candidates" ADD CONSTRAINT "agent_booking_candidates_status_check" CHECK ((status = ANY (ARRAY['proposed'::text, 'accepted'::text, 'rejected'::text, 'expired'::text])));

ALTER TABLE public."agent_booking_messages" ADD CONSTRAINT "agent_booking_messages_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_booking_negotiations" ADD CONSTRAINT "agent_booking_negotiations_check" CHECK ((timeframe_end > timeframe_start));

ALTER TABLE public."agent_booking_negotiations" ADD CONSTRAINT "agent_booking_negotiations_duration_minutes_check" CHECK (((duration_minutes >= 15) AND (duration_minutes <= 480)));

ALTER TABLE public."agent_booking_negotiations" ADD CONSTRAINT "agent_booking_negotiations_idempotency_key_key" UNIQUE (idempotency_key);

ALTER TABLE public."agent_booking_negotiations" ADD CONSTRAINT "agent_booking_negotiations_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_messages" ADD CONSTRAINT "agent_messages_message_type_check" CHECK ((message_type = ANY (ARRAY['meeting_proposal'::text, 'availability_query'::text, 'availability_response'::text, 'counter_proposal'::text, 'accept'::text, 'decline'::text, 'cancel'::text])));

ALTER TABLE public."agent_messages" ADD CONSTRAINT "agent_messages_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_messages" ADD CONSTRAINT "agent_messages_risk_policy_check" CHECK ((risk_policy = ANY (ARRAY['static'::text, 'risk_based'::text])));

ALTER TABLE public."agent_messages" ADD CONSTRAINT "agent_messages_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'processed'::text, 'expired'::text, 'failed'::text])));

ALTER TABLE public."agent_messages" ADD CONSTRAINT "agent_messages_trust_level_check" CHECK ((trust_level = ANY (ARRAY['auto'::text, 'confirm'::text, 'deny'::text, 'irreversible'::text])));

ALTER TABLE public."agent_negotiations" ADD CONSTRAINT "agent_negotiations_conversation_id_key" UNIQUE (conversation_id);

ALTER TABLE public."agent_negotiations" ADD CONSTRAINT "agent_negotiations_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_negotiations" ADD CONSTRAINT "agent_negotiations_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'agreed'::text, 'declined'::text, 'expired'::text, 'cancelled'::text])));

ALTER TABLE public."agent_profiles" ADD CONSTRAINT "agent_profiles_agent_type_check" CHECK ((agent_type = ANY (ARRAY['human_assistant'::text, 'external_agent'::text])));

ALTER TABLE public."agent_profiles" ADD CONSTRAINT "agent_profiles_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_profiles" ADD CONSTRAINT "agent_profiles_user_id_key" UNIQUE (user_id);

ALTER TABLE public."agent_suggestions" ADD CONSTRAINT "agent_suggestions_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_suggestions" ADD CONSTRAINT "agent_suggestions_severity_check" CHECK ((severity = ANY (ARRAY['info'::text, 'warning'::text, 'critical'::text])));

ALTER TABLE public."agent_suggestions" ADD CONSTRAINT "agent_suggestions_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'dismissed'::text, 'expired'::text])));

ALTER TABLE public."agent_suggestions" ADD CONSTRAINT "agent_suggestions_type_check" CHECK ((type = ANY (ARRAY['back_to_back'::text, 'blocked_hours_violation'::text, 'fragmented_time'::text, 'conflict'::text, 'overbooked_day'::text, 'reschedule_opportunity'::text, 'briefing'::text, 'email_reply_draft'::text])));

ALTER TABLE public."api_keys" ADD CONSTRAINT "api_keys_key_hash_key" UNIQUE (key_hash);

ALTER TABLE public."api_keys" ADD CONSTRAINT "api_keys_pkey" PRIMARY KEY (id);

ALTER TABLE public."assistant_clarification_contracts" ADD CONSTRAINT "assistant_clarification_contracts_pkey" PRIMARY KEY (id);

ALTER TABLE public."assistant_clarification_contracts" ADD CONSTRAINT "assistant_clarification_contracts_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'resolved'::text, 'expired'::text, 'canceled'::text, 'failed'::text])));

ALTER TABLE public."assistant_messages" ADD CONSTRAINT "assistant_messages_pkey" PRIMARY KEY (id);

ALTER TABLE public."assistant_messages" ADD CONSTRAINT "assistant_messages_role_check" CHECK ((role = ANY (ARRAY['user'::text, 'assistant'::text, 'system'::text])));

ALTER TABLE public."audit_events" ADD CONSTRAINT "audit_events_event_type_check" CHECK ((event_type = ANY (ARRAY['ingest'::text, 'merge'::text, 'propose'::text, 'confirm'::text, 'cancel'::text, 'needs_review'::text, 'sync_start'::text, 'sync_end'::text])));

ALTER TABLE public."audit_events" ADD CONSTRAINT "audit_events_pkey" PRIMARY KEY (id);

ALTER TABLE public."automation_run_steps" ADD CONSTRAINT "automation_run_steps_pkey" PRIMARY KEY (id);

ALTER TABLE public."automation_run_steps" ADD CONSTRAINT "automation_run_steps_risk_level_check" CHECK ((risk_level = ANY (ARRAY['LOW'::text, 'MED'::text, 'HIGH'::text, 'IRREVERSIBLE'::text])));

ALTER TABLE public."automation_run_steps" ADD CONSTRAINT "automation_run_steps_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'awaiting_confirmation'::text, 'completed'::text, 'failed'::text, 'skipped'::text])));

ALTER TABLE public."automation_runs" ADD CONSTRAINT "automation_runs_contract_ttl_seconds_check" CHECK (((contract_ttl_seconds >= 30) AND (contract_ttl_seconds <= 86400)));

ALTER TABLE public."automation_runs" ADD CONSTRAINT "automation_runs_pkey" PRIMARY KEY (id);

ALTER TABLE public."automation_runs" ADD CONSTRAINT "automation_runs_risk_policy_check" CHECK ((risk_policy = ANY (ARRAY['static'::text, 'risk_based'::text])));

ALTER TABLE public."automation_runs" ADD CONSTRAINT "automation_runs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'awaiting_confirmation'::text, 'completed'::text, 'failed'::text, 'canceled'::text])));

ALTER TABLE public."automations" ADD CONSTRAINT "automations_pkey" PRIMARY KEY (id);

ALTER TABLE public."automations" ADD CONSTRAINT "automations_source_check" CHECK ((source = ANY (ARRAY['template'::text, 'nlp'::text, 'manual'::text])));

ALTER TABLE public."automations" ADD CONSTRAINT "automations_state_check" CHECK ((state = ANY (ARRAY['draft'::text, 'validated'::text, 'active'::text, 'paused'::text, 'archived'::text])));

ALTER TABLE public."automations" ADD CONSTRAINT "automations_trigger_type_check" CHECK ((trigger_type = ANY (ARRAY['manual'::text, 'schedule'::text, 'event'::text])));

ALTER TABLE public."billing_price_catalog" ADD CONSTRAINT "billing_price_catalog_amount_cents_check" CHECK ((amount_cents >= 0));

ALTER TABLE public."billing_price_catalog" ADD CONSTRAINT "billing_price_catalog_pkey" PRIMARY KEY (id);

ALTER TABLE public."billing_price_catalog" ADD CONSTRAINT "billing_price_catalog_plan_key_key" UNIQUE (plan_key);

ALTER TABLE public."billing_provider_subscriptions" ADD CONSTRAINT "billing_provider_entitled_period_valid" CHECK (((status <> ALL (ARRAY['active'::text, 'trialing'::text, 'grace_period'::text])) OR ((current_period_start IS NOT NULL) AND (current_period_end IS NOT NULL) AND isfinite(current_period_start) AND isfinite(current_period_end) AND (current_period_end > current_period_start) AND ((grace_period_end IS NULL) OR isfinite(grace_period_end)) AND ((status <> 'grace_period'::text) OR ((grace_period_end IS NOT NULL) AND (grace_period_end > current_period_end))))));

ALTER TABLE public."billing_provider_subscriptions" ADD CONSTRAINT "billing_provider_subscription_provider_environment_external_key" UNIQUE (provider, environment, external_subscription_id);

ALTER TABLE public."billing_provider_subscriptions" ADD CONSTRAINT "billing_provider_subscriptions_environment_check" CHECK ((environment = ANY (ARRAY['production'::text, 'sandbox'::text])));

ALTER TABLE public."billing_provider_subscriptions" ADD CONSTRAINT "billing_provider_subscriptions_pkey" PRIMARY KEY (id);

ALTER TABLE public."billing_provider_subscriptions" ADD CONSTRAINT "billing_provider_subscriptions_provider_check" CHECK ((provider = ANY (ARRAY['stripe'::text, 'app_store'::text, 'admin'::text])));

ALTER TABLE public."billing_purchase_claim_operator_audit" ADD CONSTRAINT "billing_purchase_claim_operator_audit_action_check" CHECK ((action = 'release_indefinite_app_store_claim'::text));

ALTER TABLE public."billing_purchase_claim_operator_audit" ADD CONSTRAINT "billing_purchase_claim_operator_audit_evidence_check" CHECK (((char_length(evidence) >= 20) AND (char_length(evidence) <= 2000)));

ALTER TABLE public."billing_purchase_claim_operator_audit" ADD CONSTRAINT "billing_purchase_claim_operator_audit_operator_ref_check" CHECK (((char_length(operator_ref) >= 3) AND (char_length(operator_ref) <= 200)));

ALTER TABLE public."billing_purchase_claim_operator_audit" ADD CONSTRAINT "billing_purchase_claim_operator_audit_pkey" PRIMARY KEY (id);

ALTER TABLE public."billing_purchase_claim_operator_audit" ADD CONSTRAINT "billing_purchase_claim_operator_audit_reason_check" CHECK (((char_length(reason) >= 20) AND (char_length(reason) <= 500)));

ALTER TABLE public."billing_purchase_claims" ADD CONSTRAINT "billing_purchase_claim_stripe_session_pair" CHECK ((((checkout_session_id IS NULL) AND (checkout_session_url IS NULL)) OR (provider = 'stripe'::text)));

ALTER TABLE public."billing_purchase_claims" ADD CONSTRAINT "billing_purchase_claims_checkout_request_fingerprint_check" CHECK (((checkout_request_fingerprint IS NULL) OR (checkout_request_fingerprint ~ '^[0-9a-f]{64}$'::text)));

ALTER TABLE public."billing_purchase_claims" ADD CONSTRAINT "billing_purchase_claims_claim_token_key" UNIQUE (claim_token);

ALTER TABLE public."billing_purchase_claims" ADD CONSTRAINT "billing_purchase_claims_pkey" PRIMARY KEY (id);

ALTER TABLE public."billing_purchase_claims" ADD CONSTRAINT "billing_purchase_claims_plan_key_check" CHECK ((plan_key = ANY (ARRAY['pro_monthly'::text, 'pro_annual'::text, 'max_monthly'::text, 'max_annual'::text])));

ALTER TABLE public."billing_purchase_claims" ADD CONSTRAINT "billing_purchase_claims_provider_check" CHECK ((provider = ANY (ARRAY['stripe'::text, 'app_store'::text])));

ALTER TABLE public."billing_purchase_claims" ADD CONSTRAINT "billing_purchase_claims_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'pending'::text, 'completed'::text, 'released'::text])));

ALTER TABLE public."billing_purchase_claims" ADD CONSTRAINT "billing_purchase_claims_user_id_key" UNIQUE (user_id);

ALTER TABLE public."billing_webhook_events" ADD CONSTRAINT "billing_webhook_events_pkey" PRIMARY KEY (id);

ALTER TABLE public."billing_webhook_events" ADD CONSTRAINT "billing_webhook_events_provider_check" CHECK ((provider = ANY (ARRAY['stripe'::text, 'app_store'::text])));

ALTER TABLE public."billing_webhook_events" ADD CONSTRAINT "billing_webhook_events_provider_event_id_key" UNIQUE (provider, event_id);

ALTER TABLE public."billing_webhook_events" ADD CONSTRAINT "billing_webhook_events_status_check" CHECK ((status = ANY (ARRAY['processing'::text, 'processed'::text, 'failed'::text])));

ALTER TABLE public."booking_audit_events" ADD CONSTRAINT "booking_audit_events_pkey" PRIMARY KEY (id);

ALTER TABLE public."booking_link_reservations" ADD CONSTRAINT "booking_link_reservations_booking_link_id_slot_start_key" UNIQUE (booking_link_id, slot_start);

ALTER TABLE public."booking_link_reservations" ADD CONSTRAINT "booking_link_reservations_order" CHECK ((slot_end > slot_start));

ALTER TABLE public."booking_link_reservations" ADD CONSTRAINT "booking_link_reservations_pkey" PRIMARY KEY (id);

ALTER TABLE public."booking_link_reservations" ADD CONSTRAINT "booking_link_reservations_status_check" CHECK ((status = ANY (ARRAY['confirmed'::text, 'cancelled'::text])));

ALTER TABLE public."booking_links" ADD CONSTRAINT "booking_links_destination" CHECK ((((destination_kind = 'personal'::text) AND (shared_calendar_id IS NULL) AND (external_calendar_id IS NULL)) OR ((destination_kind = 'shared'::text) AND (shared_calendar_id IS NOT NULL) AND (external_calendar_id IS NULL)) OR ((destination_kind = 'external'::text) AND (external_calendar_id IS NOT NULL) AND (shared_calendar_id IS NULL))));

ALTER TABLE public."booking_links" ADD CONSTRAINT "booking_links_destination_kind_check" CHECK ((destination_kind = ANY (ARRAY['personal'::text, 'shared'::text, 'external'::text])));

ALTER TABLE public."booking_links" ADD CONSTRAINT "booking_links_duration_minutes_check" CHECK (((duration_minutes >= 15) AND (duration_minutes <= 240)));

ALTER TABLE public."booking_links" ADD CONSTRAINT "booking_links_pkey" PRIMARY KEY (id);

ALTER TABLE public."booking_links" ADD CONSTRAINT "booking_links_slug_format" CHECK ((slug ~ '^[a-z0-9][a-z0-9-]{5,79}$'::text));

ALTER TABLE public."booking_links" ADD CONSTRAINT "booking_links_slug_key" UNIQUE (slug);

ALTER TABLE public."booking_locks" ADD CONSTRAINT "booking_locks_check" CHECK ((expires_at > created_at));

ALTER TABLE public."booking_locks" ADD CONSTRAINT "booking_locks_lock_token_key" UNIQUE (lock_token);

ALTER TABLE public."booking_locks" ADD CONSTRAINT "booking_locks_pkey" PRIMARY KEY (id);

ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_check" CHECK ((end_time > start_time));

ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_pkey" PRIMARY KEY (id);

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_check" CHECK ((sender_user_id <> recipient_user_id));

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_check1" CHECK ((proposed_end_time > proposed_start_time));

-- BETWEEN preserves the original nested range expression during parse/deparse round trips.

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_check2" CHECK (((invitation_kind = 'fixed'::text) OR ((duration_minutes BETWEEN 15 AND 480) AND (timeframe_start IS NOT NULL) AND (timeframe_end IS NOT NULL) AND (timeframe_end > timeframe_start))));

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_duration_minutes_check" CHECK (((duration_minutes >= 1) AND (duration_minutes <= 525600)));

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_idempotency_key_check" CHECK (((char_length(idempotency_key) >= 8) AND (char_length(idempotency_key) <= 200)));

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_invitation_kind_check" CHECK ((invitation_kind = ANY (ARRAY['fixed'::text, 'flexible'::text])));

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_message_check" CHECK (((message IS NULL) OR (char_length(message) <= 2000)));

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_pkey" PRIMARY KEY (id);

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_responded_via_check" CHECK (((responded_via IS NULL) OR (responded_via = ANY (ARRAY['app'::text, 'link'::text, 'sms'::text]))));

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_sender_user_id_idempotency_key_key" UNIQUE (sender_user_id, idempotency_key);

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'negotiation_pending'::text, 'declined'::text, 'cancelled'::text])));

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_timezone_check" CHECK (((char_length(timezone) >= 1) AND (char_length(timezone) <= 100)));

ALTER TABLE public."calendar_event_participants" ADD CONSTRAINT "calendar_event_participants_check" CHECK ((sender_user_id <> recipient_user_id));

ALTER TABLE public."calendar_event_participants" ADD CONSTRAINT "calendar_event_participants_check1" CHECK (((state <> 'acknowledged'::text) OR (recipient_event_id IS NOT NULL)));

ALTER TABLE public."calendar_event_participants" ADD CONSTRAINT "calendar_event_participants_invitation_id_key" UNIQUE (invitation_id);

ALTER TABLE public."calendar_event_participants" ADD CONSTRAINT "calendar_event_participants_pkey" PRIMARY KEY (id);

ALTER TABLE public."calendar_event_participants" ADD CONSTRAINT "calendar_event_participants_state_check" CHECK ((state = ANY (ARRAY['acknowledged'::text, 'negotiation_pending'::text, 'cancelled'::text])));

ALTER TABLE public."calendar_integrations" ADD CONSTRAINT "calendar_integrations_pkey" PRIMARY KEY (id);

ALTER TABLE public."calendar_integrations" ADD CONSTRAINT "calendar_integrations_provider_check" CHECK ((provider = ANY (ARRAY['canvas'::text, 'google'::text, 'microsoft'::text, 'apple'::text, 'zoom'::text, 'caldav'::text, 'calendly'::text])));

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_check" CHECK ((sender_user_id <> recipient_user_id));

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_check1" CHECK (((status <> 'completed'::text) OR (negotiation_id IS NOT NULL)));

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_invitation_id_key" UNIQUE (invitation_id);

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_participant_id_key" UNIQUE (participant_id);

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_pkey" PRIMARY KEY (id);

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_reason_check" CHECK ((reason = ANY (ARRAY['flexible_request'::text, 'fixed_conflict'::text, 'recipient_reschedule'::text])));

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'claimed'::text, 'negotiating'::text, 'completed'::text, 'failed'::text, 'cancelled'::text])));

ALTER TABLE public."calendar_subscription_events" ADD CONSTRAINT "calendar_subscription_events_pkey" PRIMARY KEY (id);

ALTER TABLE public."calendar_subscription_events" ADD CONSTRAINT "calendar_subscription_events_subscription_id_event_uid_key" UNIQUE (subscription_id, event_uid);

ALTER TABLE public."calendar_subscriptions" ADD CONSTRAINT "calendar_subscriptions_pkey" PRIMARY KEY (id);

ALTER TABLE public."calendar_subscriptions" ADD CONSTRAINT "calendar_subscriptions_user_id_feed_url_key" UNIQUE (user_id, feed_url);

ALTER TABLE public."campaign_email_recipients" ADD CONSTRAINT "campaign_email_recipients_email_normalized" CHECK ((email_normalized = lower(btrim(email_normalized))));

ALTER TABLE public."campaign_email_recipients" ADD CONSTRAINT "campaign_email_recipients_one_per_campaign" UNIQUE (campaign_key, user_id);

ALTER TABLE public."campaign_email_recipients" ADD CONSTRAINT "campaign_email_recipients_pkey" PRIMARY KEY (id);

ALTER TABLE public."campaign_email_recipients" ADD CONSTRAINT "campaign_email_recipients_status_check" CHECK ((status = ANY (ARRAY['prepared'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'uncertain'::text, 'unsubscribed'::text, 'skipped'::text])));

ALTER TABLE public."campaign_email_recipients" ADD CONSTRAINT "campaign_email_recipients_unsubscribe_token_hash_check" CHECK ((unsubscribe_token_hash ~ '^[a-f0-9]{64}$'::text));

ALTER TABLE public."campaign_email_recipients" ADD CONSTRAINT "campaign_email_recipients_unsubscribe_token_hash_key" UNIQUE (unsubscribe_token_hash);

ALTER TABLE public."campaign_offers" ADD CONSTRAINT "campaign_offers_checkout_session_id_key" UNIQUE (checkout_session_id);

ALTER TABLE public."campaign_offers" ADD CONSTRAINT "campaign_offers_expiry_after_creation" CHECK ((expires_at > created_at));

ALTER TABLE public."campaign_offers" ADD CONSTRAINT "campaign_offers_one_offer_per_user" UNIQUE (campaign_key, user_id);

ALTER TABLE public."campaign_offers" ADD CONSTRAINT "campaign_offers_pkey" PRIMARY KEY (id);

ALTER TABLE public."campaign_offers" ADD CONSTRAINT "campaign_offers_plan_key_check" CHECK ((plan_key = 'pro_monthly'::text));

ALTER TABLE public."campaign_offers" ADD CONSTRAINT "campaign_offers_token_hash_check" CHECK ((token_hash ~ '^[a-f0-9]{64}$'::text));

ALTER TABLE public."campaign_offers" ADD CONSTRAINT "campaign_offers_token_hash_key" UNIQUE (token_hash);

ALTER TABLE public."campaign_offers" ADD CONSTRAINT "campaign_offers_trial_months_check" CHECK ((trial_months = 2));

ALTER TABLE public."claw_agent_identities" ADD CONSTRAINT "claw_agent_identities_did_key" UNIQUE (did);

ALTER TABLE public."claw_agent_identities" ADD CONSTRAINT "claw_agent_identities_kind_check" CHECK ((kind = ANY (ARRAY['platform'::text, 'external'::text])));

ALTER TABLE public."claw_agent_identities" ADD CONSTRAINT "claw_agent_identities_pkey" PRIMARY KEY (id);

ALTER TABLE public."claw_agent_identities" ADD CONSTRAINT "claw_agent_identities_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text])));

ALTER TABLE public."claw_agent_pairs" ADD CONSTRAINT "claw_agent_pairs_local_did_peer_did_key" UNIQUE (local_did, peer_did);

ALTER TABLE public."claw_agent_pairs" ADD CONSTRAINT "claw_agent_pairs_pkey" PRIMARY KEY (id);

ALTER TABLE public."claw_agent_pairs" ADD CONSTRAINT "claw_agent_pairs_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text])));

ALTER TABLE public."claw_agent_secrets" ADD CONSTRAINT "claw_agent_secrets_pkey" PRIMARY KEY (identity_id);

ALTER TABLE public."claw_messages" ADD CONSTRAINT "claw_messages_pkey" PRIMARY KEY (id);

ALTER TABLE public."claw_messages" ADD CONSTRAINT "claw_messages_status_check" CHECK ((status = ANY (ARRAY['received'::text, 'processed'::text, 'failed'::text])));

ALTER TABLE public."claw_request_nonces" ADD CONSTRAINT "claw_request_nonces_pkey" PRIMARY KEY (agent_did, nonce);

ALTER TABLE public."claw_revocations" ADD CONSTRAINT "claw_revocations_jti_key" UNIQUE (jti);

ALTER TABLE public."claw_revocations" ADD CONSTRAINT "claw_revocations_pkey" PRIMARY KEY (id);

ALTER TABLE public."contact_connection_requests" ADD CONSTRAINT "contact_connection_requests_check" CHECK ((requester_user_id <> recipient_user_id));

ALTER TABLE public."contact_connection_requests" ADD CONSTRAINT "contact_connection_requests_pkey" PRIMARY KEY (id);

ALTER TABLE public."contact_connection_requests" ADD CONSTRAINT "contact_connection_requests_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'declined'::text, 'cancelled'::text])));

ALTER TABLE public."contact_connections" ADD CONSTRAINT "contact_connections_check" CHECK ((user_a_id < user_b_id));

ALTER TABLE public."contact_connections" ADD CONSTRAINT "contact_connections_pkey" PRIMARY KEY (id);

ALTER TABLE public."contact_connections" ADD CONSTRAINT "contact_connections_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text])));

ALTER TABLE public."contact_connections" ADD CONSTRAINT "contact_connections_user_a_id_user_b_id_key" UNIQUE (user_a_id, user_b_id);

ALTER TABLE public."contact_lookup_rate_limits" ADD CONSTRAINT "contact_lookup_rate_limits_pkey" PRIMARY KEY (user_id);

ALTER TABLE public."contact_lookup_rate_limits" ADD CONSTRAINT "contact_lookup_rate_limits_request_count_check" CHECK ((request_count >= 0));

ALTER TABLE public."contact_messages" ADD CONSTRAINT "contact_messages_pkey" PRIMARY KEY (id);

ALTER TABLE public."contact_pairing_tokens" ADD CONSTRAINT "contact_pairing_tokens_pkey" PRIMARY KEY (id);

ALTER TABLE public."contacts" ADD CONSTRAINT "contacts_pkey" PRIMARY KEY (id);

ALTER TABLE public."contacts" ADD CONSTRAINT "contacts_user_id_email_key" UNIQUE (user_id, email);

ALTER TABLE public."course_color_preferences" ADD CONSTRAINT "course_color_preferences_color_check" CHECK ((color ~ '^#[0-9a-fA-F]{6}$'::text));

ALTER TABLE public."course_color_preferences" ADD CONSTRAINT "course_color_preferences_course_key_check" CHECK ((length(TRIM(BOTH FROM course_key)) > 0));

ALTER TABLE public."course_color_preferences" ADD CONSTRAINT "course_color_preferences_pkey" PRIMARY KEY (id);

ALTER TABLE public."course_color_preferences" ADD CONSTRAINT "course_color_preferences_user_id_course_key_key" UNIQUE (user_id, course_key);

ALTER TABLE public."crypto_payments" ADD CONSTRAINT "crypto_payments_chain_check" CHECK ((chain = ANY (ARRAY['solana'::text, 'ethereum'::text, 'bitcoin'::text])));

ALTER TABLE public."crypto_payments" ADD CONSTRAINT "crypto_payments_pkey" PRIMARY KEY (id);

ALTER TABLE public."crypto_payments" ADD CONSTRAINT "crypto_payments_reference_key" UNIQUE (reference);

ALTER TABLE public."crypto_payments" ADD CONSTRAINT "crypto_payments_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'expired'::text, 'failed'::text])));

ALTER TABLE public."crypto_payments" ADD CONSTRAINT "crypto_payments_token_check" CHECK ((token = ANY (ARRAY['SOL'::text, 'USDC'::text, 'ETH'::text, 'BTC'::text, 'USDT'::text])));

ALTER TABLE public."email_suppressions" ADD CONSTRAINT "email_suppressions_pkey" PRIMARY KEY (email_normalized);

ALTER TABLE public."email_suppressions" ADD CONSTRAINT "email_suppressions_reason_check" CHECK ((reason = ANY (ARRAY['unsubscribed'::text, 'bounced'::text, 'complained'::text, 'manual'::text, 'replied'::text])));

ALTER TABLE public."email_suppressions" ADD CONSTRAINT "email_suppressions_source_program_check" CHECK ((source_program = ANY (ARRAY['cold_outreach'::text, 'user_announcements'::text, 'institutional'::text])));

ALTER TABLE public."enterprise_bookings" ADD CONSTRAINT "enterprise_bookings_pkey" PRIMARY KEY (id);

ALTER TABLE public."enterprise_bookings" ADD CONSTRAINT "enterprise_bookings_slot_order" CHECK ((slot_end > slot_start));

ALTER TABLE public."enterprise_bookings" ADD CONSTRAINT "enterprise_bookings_status_check" CHECK ((status = ANY (ARRAY['requested'::text, 'confirmed'::text, 'declined'::text, 'cancelled'::text])));

ALTER TABLE public."entitlement_decisions" ADD CONSTRAINT "entitlement_decisions_pkey" PRIMARY KEY (id);

ALTER TABLE public."event_commands" ADD CONSTRAINT "event_commands_operation_check" CHECK ((operation = ANY (ARRAY['create'::text, 'update'::text, 'cancel'::text])));

ALTER TABLE public."event_commands" ADD CONSTRAINT "event_commands_pkey" PRIMARY KEY (id);

ALTER TABLE public."event_commands" ADD CONSTRAINT "event_commands_status_check" CHECK ((status = ANY (ARRAY['processing'::text, 'committed'::text, 'partially_synced'::text, 'failed'::text])));

ALTER TABLE public."event_commands" ADD CONSTRAINT "event_commands_user_id_idempotency_key_key" UNIQUE (user_id, idempotency_key);

ALTER TABLE public."event_comments" ADD CONSTRAINT "event_comments_pkey" PRIMARY KEY (id);

ALTER TABLE public."event_links" ADD CONSTRAINT "event_links_link_type_check" CHECK ((link_type = ANY (ARRAY['source'::text, 'mirror'::text, 'reference'::text])));

ALTER TABLE public."event_links" ADD CONSTRAINT "event_links_pkey" PRIMARY KEY (id);

ALTER TABLE public."event_links" ADD CONSTRAINT "event_links_user_event_id_external_event_id_key" UNIQUE (user_event_id, external_event_id);

ALTER TABLE public."event_provider_operations" ADD CONSTRAINT "event_provider_operations_operation_check" CHECK ((operation = ANY (ARRAY['create'::text, 'update'::text, 'cancel'::text])));

ALTER TABLE public."event_provider_operations" ADD CONSTRAINT "event_provider_operations_pkey" PRIMARY KEY (id);

ALTER TABLE public."event_provider_operations" ADD CONSTRAINT "event_provider_operations_provider_check" CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text])));

ALTER TABLE public."event_provider_operations" ADD CONSTRAINT "event_provider_operations_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'succeeded'::text, 'retry'::text, 'failed'::text, 'cancelled'::text])));

ALTER TABLE public."event_provider_operations" ADD CONSTRAINT "event_provider_operations_user_id_idempotency_key_key" UNIQUE (user_id, idempotency_key);

ALTER TABLE public."event_reminder_rules" ADD CONSTRAINT "event_reminder_rules_channels_check" CHECK ((channels <@ ARRAY['in_app'::text, 'push'::text, 'email'::text, 'sms'::text]));

ALTER TABLE public."event_reminder_rules" ADD CONSTRAINT "event_reminder_rules_channels_check1" CHECK ((cardinality(channels) > 0));

ALTER TABLE public."event_reminder_rules" ADD CONSTRAINT "event_reminder_rules_check" CHECK ((((kind = 'relative_offset'::text) AND (offset_minutes IS NOT NULL) AND (local_time IS NULL)) OR ((kind = 'local_time'::text) AND (local_time IS NOT NULL) AND (day_relation IS NOT NULL))));

ALTER TABLE public."event_reminder_rules" ADD CONSTRAINT "event_reminder_rules_day_relation_check" CHECK (((day_relation IS NULL) OR (day_relation = ANY (ARRAY['event_day'::text, 'day_before'::text]))));

ALTER TABLE public."event_reminder_rules" ADD CONSTRAINT "event_reminder_rules_event_version_check" CHECK ((event_version > 0));

ALTER TABLE public."event_reminder_rules" ADD CONSTRAINT "event_reminder_rules_kind_check" CHECK ((kind = ANY (ARRAY['relative_offset'::text, 'local_time'::text])));

ALTER TABLE public."event_reminder_rules" ADD CONSTRAINT "event_reminder_rules_offset_minutes_check" CHECK (((offset_minutes >= 0) AND (offset_minutes <= 43200)));

ALTER TABLE public."event_reminder_rules" ADD CONSTRAINT "event_reminder_rules_pkey" PRIMARY KEY (id);

ALTER TABLE public."event_reminder_rules" ADD CONSTRAINT "event_reminder_rules_user_event_id_event_version_rule_key_key" UNIQUE (user_event_id, event_version, rule_key);

ALTER TABLE public."event_reminders" ADD CONSTRAINT "event_reminders_pkey" PRIMARY KEY (id);

ALTER TABLE public."event_reminders" ADD CONSTRAINT "event_reminders_reminder_type_check" CHECK ((reminder_type = ANY (ARRAY['email'::text, 'sms'::text, 'push'::text])));

ALTER TABLE public."event_replicas" ADD CONSTRAINT "event_replicas_pkey" PRIMARY KEY (id);

ALTER TABLE public."event_replicas" ADD CONSTRAINT "event_replicas_provider_check" CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text])));

ALTER TABLE public."event_replicas" ADD CONSTRAINT "event_replicas_state_check" CHECK ((state = ANY (ARRAY['pending'::text, 'synced'::text, 'pending_retry'::text, 'failed'::text, 'deleting'::text, 'deleted'::text])));

ALTER TABLE public."event_replicas" ADD CONSTRAINT "event_replicas_user_event_id_external_calendar_row_id_key" UNIQUE (user_event_id, external_calendar_row_id);

ALTER TABLE public."external_calendars" ADD CONSTRAINT "external_calendars_connection_id_external_id_key" UNIQUE (connection_id, external_id);

ALTER TABLE public."external_calendars" ADD CONSTRAINT "external_calendars_pkey" PRIMARY KEY (id);

ALTER TABLE public."external_events" ADD CONSTRAINT "external_events_pkey" PRIMARY KEY (id);

ALTER TABLE public."external_events" ADD CONSTRAINT "external_events_provider_check" CHECK ((provider = ANY (ARRAY['canvas'::text, 'google'::text, 'microsoft'::text, 'apple'::text])));

ALTER TABLE public."external_events" ADD CONSTRAINT "external_events_source_type_check" CHECK ((source_type = ANY (ARRAY['event'::text, 'assignment'::text])));

ALTER TABLE public."feature_policy" ADD CONSTRAINT "feature_policy_billing_tier_feature_key" UNIQUE (billing_tier, feature);

ALTER TABLE public."feature_policy" ADD CONSTRAINT "feature_policy_pkey" PRIMARY KEY (id);

ALTER TABLE public."feature_policy" ADD CONSTRAINT "feature_policy_weekly_quota_nonnegative" CHECK (((weekly_quota IS NULL) OR (weekly_quota >= 0)));

ALTER TABLE public."feature_usage_ledger" ADD CONSTRAINT "feature_usage_ledger_check" CHECK ((((actor_type = 'user'::actor_kind) AND (user_id IS NOT NULL) AND (guest_id IS NULL)) OR ((actor_type = 'guest'::actor_kind) AND (guest_id IS NOT NULL) AND (user_id IS NULL))));

ALTER TABLE public."feature_usage_ledger" ADD CONSTRAINT "feature_usage_ledger_event_type_check" CHECK ((event_type = ANY (ARRAY['trial_consumed'::text, 'job_created'::text, 'job_completed'::text, 'job_failed'::text, 'preview'::text, 'paid_unlock'::text])));

ALTER TABLE public."feature_usage_ledger" ADD CONSTRAINT "feature_usage_ledger_pkey" PRIMARY KEY (id);

ALTER TABLE public."feature_usage_ledger" ADD CONSTRAINT "feature_usage_ledger_units_check" CHECK ((units > 0));

ALTER TABLE public."feature_usage_reservations" ADD CONSTRAINT "feature_usage_reservations_idempotency_key_check" CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 200)));

ALTER TABLE public."feature_usage_reservations" ADD CONSTRAINT "feature_usage_reservations_limit_units_check" CHECK (((limit_units IS NULL) OR (limit_units >= 0)));

ALTER TABLE public."feature_usage_reservations" ADD CONSTRAINT "feature_usage_reservations_metadata_check" CHECK ((jsonb_typeof(metadata) = 'object'::text));

ALTER TABLE public."feature_usage_reservations" ADD CONSTRAINT "feature_usage_reservations_pkey" PRIMARY KEY (id);

ALTER TABLE public."feature_usage_reservations" ADD CONSTRAINT "feature_usage_reservations_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'released'::text])));

ALTER TABLE public."feature_usage_reservations" ADD CONSTRAINT "feature_usage_reservations_units_check" CHECK ((units > 0));

ALTER TABLE public."feature_usage_reservations" ADD CONSTRAINT "feature_usage_reservations_user_id_feature_week_start_idemp_key" UNIQUE (user_id, feature, week_start, idempotency_key);

ALTER TABLE public."feature_weekly_usage" ADD CONSTRAINT "feature_weekly_usage_pkey" PRIMARY KEY (user_id, feature, week_start);

ALTER TABLE public."feature_weekly_usage" ADD CONSTRAINT "feature_weekly_usage_used_units_check" CHECK ((used_units >= 0));

ALTER TABLE public."guest_sessions" ADD CONSTRAINT "guest_sessions_guest_token_hash_key" UNIQUE (guest_token_hash);

ALTER TABLE public."guest_sessions" ADD CONSTRAINT "guest_sessions_paid_credits_check" CHECK ((paid_credits >= 0));

ALTER TABLE public."guest_sessions" ADD CONSTRAINT "guest_sessions_pkey" PRIMARY KEY (id);

ALTER TABLE public."inbox_messages" ADD CONSTRAINT "inbox_messages_category_check" CHECK ((category = ANY (ARRAY['scheduling'::text, 'action_required'::text, 'informational'::text, 'marketing'::text, 'social'::text, 'updates'::text, 'forums'::text, 'other'::text])));

ALTER TABLE public."inbox_messages" ADD CONSTRAINT "inbox_messages_importance_check" CHECK ((importance = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text])));

ALTER TABLE public."inbox_messages" ADD CONSTRAINT "inbox_messages_pkey" PRIMARY KEY (id);

ALTER TABLE public."inbox_messages" ADD CONSTRAINT "inbox_messages_provider_check" CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text])));

ALTER TABLE public."inbox_messages" ADD CONSTRAINT "inbox_messages_user_id_provider_message_id_key" UNIQUE (user_id, provider, message_id);

ALTER TABLE public."invitation_response_rate_limit_events" ADD CONSTRAINT "invitation_response_rate_limit_events_pkey" PRIMARY KEY (id);

ALTER TABLE public."invitation_response_rate_limit_events" ADD CONSTRAINT "invitation_response_rate_limit_events_subject_digest_check" CHECK ((char_length(subject_digest) = 64));

ALTER TABLE public."invitation_response_rate_limit_events" ADD CONSTRAINT "invitation_response_rate_limit_events_subject_kind_check" CHECK ((subject_kind = ANY (ARRAY['token'::text, 'ip'::text])));

ALTER TABLE public."mcp_connection_secrets" ADD CONSTRAINT "mcp_connection_secrets_pkey" PRIMARY KEY (id);

ALTER TABLE public."mcp_connections" ADD CONSTRAINT "mcp_connections_auth_type_check" CHECK ((auth_type = ANY (ARRAY['none'::text, 'bearer'::text, 'oauth'::text])));

ALTER TABLE public."mcp_connections" ADD CONSTRAINT "mcp_connections_pkey" PRIMARY KEY (id);

ALTER TABLE public."mcp_connections" ADD CONSTRAINT "mcp_connections_preset_id_check" CHECK (((preset_id IS NULL) OR (preset_id = ANY (ARRAY['google_calendar'::text, 'gmail'::text, 'notion'::text, 'slack'::text, 'linear'::text, 'drive'::text]))));

ALTER TABLE public."mcp_connections" ADD CONSTRAINT "mcp_connections_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text, 'error'::text])));

ALTER TABLE public."mcp_connections" ADD CONSTRAINT "mcp_connections_transport_check" CHECK ((transport = 'streamable_http'::text));

ALTER TABLE public."meeting_action_items" ADD CONSTRAINT "meeting_action_items_pkey" PRIMARY KEY (id);

ALTER TABLE public."meeting_artifact_jobs" ADD CONSTRAINT "meeting_artifact_jobs_artifact_key_check" CHECK ((artifact_key = ANY (ARRAY['transcription'::text, 'summary'::text, 'recommendations'::text, 'action_items'::text, 'follow_up_events'::text])));

ALTER TABLE public."meeting_artifact_jobs" ADD CONSTRAINT "meeting_artifact_jobs_attempt_count_check" CHECK (((attempt_count >= 1) AND (attempt_count <= 3)));

ALTER TABLE public."meeting_artifact_jobs" ADD CONSTRAINT "meeting_artifact_jobs_identity_unique" UNIQUE (user_id, meeting_id, artifact_key);

ALTER TABLE public."meeting_artifact_jobs" ADD CONSTRAINT "meeting_artifact_jobs_pkey" PRIMARY KEY (id);

ALTER TABLE public."meeting_artifact_jobs" ADD CONSTRAINT "meeting_artifact_jobs_processing_lease" CHECK ((((status = 'processing'::text) AND (attempt_token IS NOT NULL) AND (lease_expires_at IS NOT NULL)) OR ((status <> 'processing'::text) AND (attempt_token IS NULL) AND (lease_expires_at IS NULL))));

ALTER TABLE public."meeting_artifact_jobs" ADD CONSTRAINT "meeting_artifact_jobs_result_check" CHECK ((jsonb_typeof(result) = 'object'::text));

ALTER TABLE public."meeting_artifact_jobs" ADD CONSTRAINT "meeting_artifact_jobs_status_check" CHECK ((status = ANY (ARRAY['processing'::text, 'succeeded'::text, 'failed'::text])));

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_attempt_count_check" CHECK ((attempt_count > 0));

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_audio_sha256_check" CHECK ((audio_sha256 ~ '^[0-9a-f]{64}$'::text));

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_identity_unique" UNIQUE (user_id, meeting_id, segment_index);

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_pkey" PRIMARY KEY (id);

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_processing_lease" CHECK ((((status = 'processing'::text) AND (attempt_token IS NOT NULL) AND (lease_expires_at IS NOT NULL)) OR ((status <> 'processing'::text) AND (attempt_token IS NULL) AND (lease_expires_at IS NULL))));

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_segment_index_check" CHECK (((segment_index >= 0) AND (segment_index <= 100000)));

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_status_check" CHECK ((status = ANY (ARRAY['processing'::text, 'succeeded'::text, 'failed'::text])));

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_units_check" CHECK ((units > 0));

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_verified_duration_seconds_check" CHECK (((verified_duration_seconds > (0)::numeric) AND (verified_duration_seconds <= (90)::numeric)));

ALTER TABLE public."meeting_provider_bridge_status" ADD CONSTRAINT "meeting_provider_bridge_status_event_check" CHECK ((event = ANY (ARRAY['transcript.ready'::text, 'summary.ready'::text, 'recommendations.ready'::text, 'meeting.failed'::text])));

ALTER TABLE public."meeting_provider_bridge_status" ADD CONSTRAINT "meeting_provider_bridge_status_external_session_id_user_id_key" UNIQUE (external_session_id, user_id);

ALTER TABLE public."meeting_provider_bridge_status" ADD CONSTRAINT "meeting_provider_bridge_status_pkey" PRIMARY KEY (id);

ALTER TABLE public."meeting_recommendations" ADD CONSTRAINT "meeting_recommendations_pkey" PRIMARY KEY (id);

ALTER TABLE public."meeting_requests" ADD CONSTRAINT "meeting_requests_auto_action_check" CHECK ((auto_action = ANY (ARRAY['accept'::text, 'decline'::text, 'tentative'::text, 'needs_review'::text])));

ALTER TABLE public."meeting_requests" ADD CONSTRAINT "meeting_requests_pkey" PRIMARY KEY (id);

ALTER TABLE public."meeting_requests" ADD CONSTRAINT "meeting_requests_provider_check" CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text])));

ALTER TABLE public."meeting_requests" ADD CONSTRAINT "meeting_requests_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'auto_actioned'::text, 'user_actioned'::text, 'expired'::text])));

ALTER TABLE public."meeting_requests" ADD CONSTRAINT "meeting_requests_user_decision_check" CHECK ((user_decision = ANY (ARRAY['accepted'::text, 'declined'::text, 'tentative'::text, 'counter_proposed'::text])));

ALTER TABLE public."meeting_sessions" ADD CONSTRAINT "meeting_sessions_pkey" PRIMARY KEY (id);

ALTER TABLE public."meeting_sessions" ADD CONSTRAINT "meeting_sessions_recommendations_status_check" CHECK ((recommendations_status = ANY (ARRAY['pending'::text, 'processing'::text, 'ready'::text, 'failed'::text, 'empty'::text])));

ALTER TABLE public."meeting_sessions" ADD CONSTRAINT "meeting_sessions_recording_quota_exempt_reason_check" CHECK (((recording_quota_exempt_reason IS NULL) OR (recording_quota_exempt_reason = 'note_import'::text)));

ALTER TABLE public."meeting_sessions" ADD CONSTRAINT "meeting_sessions_source_check" CHECK ((source = ANY (ARRAY['manual'::text, 'calendar'::text, 'api'::text])));

ALTER TABLE public."meeting_sessions" ADD CONSTRAINT "meeting_sessions_summary_status_check" CHECK ((summary_status = ANY (ARRAY['pending'::text, 'processing'::text, 'ready'::text, 'failed'::text, 'empty'::text])));

ALTER TABLE public."meeting_sessions" ADD CONSTRAINT "meeting_sessions_transcript_status_check" CHECK ((transcript_status = ANY (ARRAY['pending'::text, 'processing'::text, 'ready'::text, 'failed'::text, 'empty'::text])));

ALTER TABLE public."meeting_summaries" ADD CONSTRAINT "meeting_summaries_meeting_id_key" UNIQUE (meeting_id);

ALTER TABLE public."meeting_summaries" ADD CONSTRAINT "meeting_summaries_pkey" PRIMARY KEY (id);

ALTER TABLE public."meeting_transcript_segments" ADD CONSTRAINT "meeting_transcript_segments_meeting_id_segment_index_key" UNIQUE (meeting_id, segment_index);

ALTER TABLE public."meeting_transcript_segments" ADD CONSTRAINT "meeting_transcript_segments_pkey" PRIMARY KEY (id);

ALTER TABLE public."meeting_transcript_segments" ADD CONSTRAINT "meeting_transcript_segments_segment_index_check" CHECK ((segment_index >= 0));

ALTER TABLE public."native_oauth_states" ADD CONSTRAINT "native_oauth_states_pkey" PRIMARY KEY (state_hash);

ALTER TABLE public."native_oauth_states" ADD CONSTRAINT "native_oauth_states_provider_check" CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text])));

ALTER TABLE public."note_drawings" ADD CONSTRAINT "note_drawings_page_count_check" CHECK ((page_count >= 0));

ALTER TABLE public."note_drawings" ADD CONSTRAINT "note_drawings_pkey" PRIMARY KEY (id);

ALTER TABLE public."note_drawings" ADD CONSTRAINT "note_drawings_scene_size" CHECK ((pg_column_size(scene) <= ((5 * 1024) * 1024)));

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_content_root_object" CHECK ((jsonb_typeof(content_json) = 'object'::text));

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_content_size" CHECK ((octet_length((content_json)::text) <= 2500000));

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_markdown_size" CHECK (((content_markdown IS NULL) OR (octet_length(content_markdown) <= 2500000)));

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_note_version_unique" UNIQUE (note_id, version);

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_pkey" PRIMARY KEY (id);

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_plain_text_size" CHECK ((octet_length(plain_text) <= 2500000));

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_reason_check" CHECK ((reason = ANY (ARRAY['manual'::text, 'checkpoint'::text, 'import'::text, 'before_restore'::text])));

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_schema_version_positive" CHECK ((schema_version > 0));

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_title_length" CHECK (((char_length(title) >= 1) AND (char_length(title) <= 300)));

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_version_positive" CHECK ((version > 0));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_content_root_object" CHECK ((jsonb_typeof(content_json) = 'object'::text));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_content_size" CHECK ((octet_length((content_json)::text) <= 2500000));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_course_name_length" CHECK (((course_name IS NULL) OR ((char_length(course_name) >= 1) AND (char_length(course_name) <= 200))));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_id_user_unique" UNIQUE (id, user_id);

ALTER TABLE public."notes" ADD CONSTRAINT "notes_markdown_size" CHECK (((content_markdown IS NULL) OR (octet_length(content_markdown) <= 2500000)));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_pkey" PRIMARY KEY (id);

ALTER TABLE public."notes" ADD CONSTRAINT "notes_plain_text_size" CHECK ((octet_length(plain_text) <= 2500000));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_schema_version_positive" CHECK ((schema_version > 0));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_source_external_id_length" CHECK (((source_external_id IS NULL) OR ((char_length(source_external_id) >= 1) AND (char_length(source_external_id) <= 500))));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_source_metadata_object" CHECK ((jsonb_typeof(source_metadata) = 'object'::text));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_source_metadata_size" CHECK ((octet_length((source_metadata)::text) <= 64000));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_source_provider_check" CHECK ((source_provider = ANY (ARRAY['scholarcal'::text, 'bettercampus'::text, 'generic'::text])));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_tags_count" CHECK ((cardinality(tags) <= 50));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_title_length" CHECK (((char_length(title) >= 1) AND (char_length(title) <= 300)));

ALTER TABLE public."notes" ADD CONSTRAINT "notes_version_positive" CHECK ((version > 0));

ALTER TABLE public."notification_delivery_attempts" ADD CONSTRAINT "notification_delivery_attempts_outcome_check" CHECK ((outcome = ANY (ARRAY['started'::text, 'delivered'::text, 'retry_scheduled'::text, 'dead_letter'::text, 'expired'::text, 'deferred'::text, 'abandoned'::text, 'cancelled'::text])));

ALTER TABLE public."notification_delivery_attempts" ADD CONSTRAINT "notification_delivery_attempts_pkey" PRIMARY KEY (id);

ALTER TABLE public."notification_delivery_attempts" ADD CONSTRAINT "notification_delivery_attempts_queue_id_attempt_number_key" UNIQUE (queue_id, attempt_number);

ALTER TABLE public."notification_delivery_logs" ADD CONSTRAINT "notification_delivery_logs_pkey" PRIMARY KEY (id);

ALTER TABLE public."notification_queue" ADD CONSTRAINT "notification_queue_attempts_check" CHECK (((attempts >= 0) AND (attempts <= max_attempts)));

ALTER TABLE public."notification_queue" ADD CONSTRAINT "notification_queue_channel_check" CHECK ((channel = ANY (ARRAY['in_app'::text, 'email'::text, 'push'::text, 'sms'::text])));

ALTER TABLE public."notification_queue" ADD CONSTRAINT "notification_queue_entity_type_check" CHECK ((entity_type = ANY (ARRAY['event'::text, 'task'::text, 'booking'::text, 'contact_request'::text, 'contact_connection'::text, 'calendar_invitation'::text, 'agent_message'::text])));

ALTER TABLE public."notification_queue" ADD CONSTRAINT "notification_queue_idempotency_key_key" UNIQUE (idempotency_key);

ALTER TABLE public."notification_queue" ADD CONSTRAINT "notification_queue_max_attempts_check" CHECK (((max_attempts >= 1) AND (max_attempts <= 20)));

ALTER TABLE public."notification_queue" ADD CONSTRAINT "notification_queue_pkey" PRIMARY KEY (id);

ALTER TABLE public."notification_queue" ADD CONSTRAINT "notification_queue_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'retry'::text, 'sent'::text, 'read'::text, 'failed'::text, 'canceled'::text, 'dead_letter'::text, 'expired'::text])));

ALTER TABLE public."notification_scheduler_heartbeats" ADD CONSTRAINT "notification_scheduler_heartbeats_last_status_check" CHECK ((last_status = ANY (ARRAY['unknown'::text, 'running'::text, 'healthy'::text, 'failed'::text])));

ALTER TABLE public."notification_scheduler_heartbeats" ADD CONSTRAINT "notification_scheduler_heartbeats_pkey" PRIMARY KEY (scheduler_id);

ALTER TABLE public."notification_subscriptions" ADD CONSTRAINT "notification_subscriptions_channel_check" CHECK ((channel = ANY (ARRAY['web_push'::text, 'mobile_push'::text])));

ALTER TABLE public."notification_subscriptions" ADD CONSTRAINT "notification_subscriptions_pkey" PRIMARY KEY (id);

ALTER TABLE public."notification_subscriptions" ADD CONSTRAINT "notification_subscriptions_provider_check" CHECK ((provider = ANY (ARRAY['webpush'::text, 'apns'::text, 'fcm'::text, 'onesignal'::text])));

ALTER TABLE public."notification_subscriptions" ADD CONSTRAINT "notification_subscriptions_user_id_endpoint_key" UNIQUE (user_id, endpoint);

ALTER TABLE public."onboarding_responses" ADD CONSTRAINT "onboarding_responses_pkey" PRIMARY KEY (id);

ALTER TABLE public."outreach_leads" ADD CONSTRAINT "outreach_leads_email_normalized_key" UNIQUE (email_normalized);

ALTER TABLE public."outreach_leads" ADD CONSTRAINT "outreach_leads_pkey" PRIMARY KEY (id);

ALTER TABLE public."outreach_sends" ADD CONSTRAINT "outreach_sends_pkey" PRIMARY KEY (id);

ALTER TABLE public."outreach_sends" ADD CONSTRAINT "outreach_sends_program_check" CHECK ((program = ANY (ARRAY['cold_outreach'::text, 'user_announcements'::text, 'institutional'::text])));

ALTER TABLE public."outreach_sends" ADD CONSTRAINT "outreach_sends_provider_check" CHECK ((provider = ANY (ARRAY['gmail'::text, 'resend'::text])));

ALTER TABLE public."outreach_sends" ADD CONSTRAINT "outreach_sends_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'sent'::text, 'failed'::text, 'skipped'::text])));

ALTER TABLE public."provider_operation_scheduler_heartbeats" ADD CONSTRAINT "provider_operation_scheduler_heartbeats_last_status_check" CHECK ((last_status = ANY (ARRAY['unknown'::text, 'running'::text, 'healthy'::text, 'failed'::text])));

ALTER TABLE public."provider_operation_scheduler_heartbeats" ADD CONSTRAINT "provider_operation_scheduler_heartbeats_pkey" PRIMARY KEY (scheduler_id);

ALTER TABLE public."referral_codes" ADD CONSTRAINT "referral_codes_pkey" PRIMARY KEY (user_id);

ALTER TABLE public."referrals" ADD CONSTRAINT "referrals_not_self" CHECK ((referrer_user_id <> referred_user_id));

ALTER TABLE public."referrals" ADD CONSTRAINT "referrals_pkey" PRIMARY KEY (id);

ALTER TABLE public."reminder_migration_diagnostics" ADD CONSTRAINT "reminder_migration_diagnostics_pkey" PRIMARY KEY (event_id);

ALTER TABLE public."sent_emails" ADD CONSTRAINT "sent_emails_pkey" PRIMARY KEY (id);

ALTER TABLE public."sent_emails" ADD CONSTRAINT "sent_emails_provider_check" CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text])));

ALTER TABLE public."shared_calendar_events" ADD CONSTRAINT "shared_calendar_events_pkey" PRIMARY KEY (calendar_id, event_id);

ALTER TABLE public."shared_calendar_invitations" ADD CONSTRAINT "shared_calendar_invitations_check" CHECK ((expires_at > created_at));

ALTER TABLE public."shared_calendar_invitations" ADD CONSTRAINT "shared_calendar_invitations_invited_email_check" CHECK (((invited_email IS NULL) OR (invited_email = lower(TRIM(BOTH FROM invited_email)))));

ALTER TABLE public."shared_calendar_invitations" ADD CONSTRAINT "shared_calendar_invitations_pkey" PRIMARY KEY (id);

ALTER TABLE public."shared_calendar_invitations" ADD CONSTRAINT "shared_calendar_invitations_role_check" CHECK ((role = ANY (ARRAY['editor'::text, 'viewer'::text])));

ALTER TABLE public."shared_calendar_invitations" ADD CONSTRAINT "shared_calendar_invitations_token_hash_key" UNIQUE (token_hash);

ALTER TABLE public."shared_calendar_members" ADD CONSTRAINT "shared_calendar_members_pkey" PRIMARY KEY (id);

ALTER TABLE public."shared_calendar_members" ADD CONSTRAINT "shared_calendar_members_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'editor'::text, 'viewer'::text])));

ALTER TABLE public."shared_calendars" ADD CONSTRAINT "shared_calendars_calendar_type_check" CHECK ((calendar_type = ANY (ARRAY['personal'::text, 'collaborative'::text, 'work'::text])));

ALTER TABLE public."shared_calendars" ADD CONSTRAINT "shared_calendars_pkey" PRIMARY KEY (id);

ALTER TABLE public."stripe_customers" ADD CONSTRAINT "stripe_customers_customer_id_key" UNIQUE (customer_id);

ALTER TABLE public."stripe_customers" ADD CONSTRAINT "stripe_customers_pkey" PRIMARY KEY (id);

ALTER TABLE public."stripe_customers" ADD CONSTRAINT "stripe_customers_user_id_key" UNIQUE (user_id);

ALTER TABLE public."stripe_orders" ADD CONSTRAINT "stripe_orders_pkey" PRIMARY KEY (id);

ALTER TABLE public."stripe_subscriptions" ADD CONSTRAINT "stripe_subscriptions_customer_id_key" UNIQUE (customer_id);

ALTER TABLE public."stripe_subscriptions" ADD CONSTRAINT "stripe_subscriptions_pkey" PRIMARY KEY (id);

ALTER TABLE public."study_courses" ADD CONSTRAINT "study_courses_pkey" PRIMARY KEY (id);

ALTER TABLE public."study_courses" ADD CONSTRAINT "study_courses_user_id_name_key" UNIQUE (user_id, name);

ALTER TABLE public."study_courses" ADD CONSTRAINT "study_courses_weight_check" CHECK (((weight >= (0)::double precision) AND (weight <= (1)::double precision)));

ALTER TABLE public."study_sessions" ADD CONSTRAINT "study_sessions_duration_minutes_check" CHECK ((duration_minutes > (0)::double precision));

ALTER TABLE public."study_sessions" ADD CONSTRAINT "study_sessions_pkey" PRIMARY KEY (id);

ALTER TABLE public."study_sessions" ADD CONSTRAINT "study_sessions_source_check" CHECK ((source = ANY (ARRAY['manual'::text, 'calendar_block'::text, 'timer'::text])));

ALTER TABLE public."sync_runs" ADD CONSTRAINT "sync_runs_pkey" PRIMARY KEY (id);

ALTER TABLE public."sync_runs" ADD CONSTRAINT "sync_runs_status_check" CHECK ((status = ANY (ARRAY['running'::text, 'success'::text, 'partial'::text, 'failed'::text])));

ALTER TABLE public."task_blocks" ADD CONSTRAINT "task_blocks_block_state_check" CHECK ((block_state = ANY (ARRAY['tentative'::text, 'confirmed'::text, 'completed'::text, 'canceled'::text])));

ALTER TABLE public."task_blocks" ADD CONSTRAINT "task_blocks_pkey" PRIMARY KEY (id);

ALTER TABLE public."task_blocks" ADD CONSTRAINT "task_blocks_time_valid" CHECK ((end_time > start_time));

ALTER TABLE public."tasks" ADD CONSTRAINT "tasks_pkey" PRIMARY KEY (id);

ALTER TABLE public."tasks" ADD CONSTRAINT "tasks_priority_check" CHECK ((priority = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text])));

ALTER TABLE public."tasks" ADD CONSTRAINT "tasks_source_type_check" CHECK ((source_type = ANY (ARRAY['manual'::text, 'canvas_assignment'::text, 'calendar_event'::text])));

ALTER TABLE public."tasks" ADD CONSTRAINT "tasks_status_check" CHECK ((status = ANY (ARRAY['inbox'::text, 'ready'::text, 'scheduled'::text, 'in_progress'::text, 'completed'::text, 'canceled'::text])));

ALTER TABLE public."trust_config" ADD CONSTRAINT "trust_config_pkey" PRIMARY KEY (id);

ALTER TABLE public."trust_config" ADD CONSTRAINT "trust_config_trust_level_check" CHECK ((trust_level = ANY (ARRAY['auto'::text, 'confirm'::text, 'deny'::text])));

ALTER TABLE public."trust_config" ADD CONSTRAINT "trust_config_user_id_action_key" UNIQUE (user_id, action);

ALTER TABLE public."user_appearance" ADD CONSTRAINT "background_size" CHECK ((octet_length((background)::text) <= 2801000));

ALTER TABLE public."user_appearance" ADD CONSTRAINT "user_appearance_pkey" PRIMARY KEY (user_id);

ALTER TABLE public."user_events" ADD CONSTRAINT "user_events_availability_verification_check" CHECK ((availability_verification = ANY (ARRAY['not_required'::text, 'verified'::text, 'overridden'::text, 'failed'::text])));

ALTER TABLE public."user_events" ADD CONSTRAINT "user_events_conference_type_check" CHECK ((conference_type = ANY (ARRAY['meet'::text, 'zoom'::text, 'teams'::text, 'none'::text])));

ALTER TABLE public."user_events" ADD CONSTRAINT "user_events_kind_check" CHECK ((kind = ANY (ARRAY['event'::text, 'task_block'::text])));

ALTER TABLE public."user_events" ADD CONSTRAINT "user_events_pkey" PRIMARY KEY (id);

ALTER TABLE public."user_events" ADD CONSTRAINT "user_events_reminded_at_object_check" CHECK ((jsonb_typeof(reminded_at) = 'object'::text));

ALTER TABLE public."user_events" ADD CONSTRAINT "user_events_reminder_schedule_array_check" CHECK ((jsonb_typeof(reminder_schedule) = 'array'::text));

ALTER TABLE public."user_memory" ADD CONSTRAINT "user_memory_category_check" CHECK ((category = ANY (ARRAY['preference'::text, 'study_pattern'::text, 'schedule_habit'::text, 'conversation_insight'::text, 'contact_context'::text])));

ALTER TABLE public."user_memory" ADD CONSTRAINT "user_memory_pkey" PRIMARY KEY (id);

ALTER TABLE public."user_rules" ADD CONSTRAINT "user_rules_pkey" PRIMARY KEY (id);

ALTER TABLE public."user_settings" ADD CONSTRAINT "user_settings_buffer_minutes_range" CHECK (((buffer_minutes >= 0) AND (buffer_minutes <= 120)));

ALTER TABLE public."user_settings" ADD CONSTRAINT "user_settings_calendar_scroll_direction_check" CHECK ((calendar_scroll_direction = ANY (ARRAY['vertical'::text, 'horizontal'::text])));

ALTER TABLE public."user_settings" ADD CONSTRAINT "user_settings_day_hours_valid" CHECK (((day_start_hour >= 0) AND (day_start_hour <= 23) AND (day_end_hour >= 1) AND (day_end_hour <= 24) AND (day_end_hour > day_start_hour)));

ALTER TABLE public."user_settings" ADD CONSTRAINT "user_settings_default_event_duration_minutes_check" CHECK (((default_event_duration_minutes >= 5) AND (default_event_duration_minutes <= 1440)));

ALTER TABLE public."user_settings" ADD CONSTRAINT "user_settings_max_daily_scheduled_hours_range" CHECK (((max_daily_scheduled_hours >= 1) AND (max_daily_scheduled_hours <= 24)));

ALTER TABLE public."user_settings" ADD CONSTRAINT "user_settings_pkey" PRIMARY KEY (id);

ALTER TABLE public."user_settings" ADD CONSTRAINT "user_settings_time_format_check" CHECK ((time_format = ANY (ARRAY['12'::text, '24'::text])));

ALTER TABLE public."user_settings" ADD CONSTRAINT "user_settings_user_id_key" UNIQUE (user_id);

ALTER TABLE public."user_settings" ADD CONSTRAINT "user_settings_week_start_check" CHECK ((week_start = ANY (ARRAY['sunday'::text, 'monday'::text])));

ALTER TABLE public."wallet_accounts" ADD CONSTRAINT "wallet_accounts_chain_wallet_address_key" UNIQUE (chain, wallet_address);

ALTER TABLE public."wallet_accounts" ADD CONSTRAINT "wallet_accounts_pkey" PRIMARY KEY (id);

ALTER TABLE public."workflow_dispatch_jobs" ADD CONSTRAINT "workflow_dispatch_jobs_action_check" CHECK ((action = ANY (ARRAY['run'::text, 'confirm'::text, 'skip'::text])));

ALTER TABLE public."workflow_dispatch_jobs" ADD CONSTRAINT "workflow_dispatch_jobs_attempt_count_check" CHECK ((attempt_count >= 0));

ALTER TABLE public."workflow_dispatch_jobs" ADD CONSTRAINT "workflow_dispatch_jobs_max_attempts_check" CHECK (((max_attempts >= 1) AND (max_attempts <= 20)));

ALTER TABLE public."workflow_dispatch_jobs" ADD CONSTRAINT "workflow_dispatch_jobs_pkey" PRIMARY KEY (id);

ALTER TABLE public."workflow_dispatch_jobs" ADD CONSTRAINT "workflow_dispatch_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'retry'::text, 'completed'::text, 'dead_letter'::text, 'cancelled'::text])));

ALTER TABLE public."workflow_steps" ADD CONSTRAINT "workflow_steps_action_check" CHECK ((action = ANY (ARRAY['check_availability'::text, 'resolve_contact'::text, 'create_event'::text, 'add_conferencing'::text, 'send_email'::text, 'draft_email'::text, 'update_event'::text, 'cancel_event'::text, 'study_plan'::text, 'study_blocks'::text, 'task_create'::text, 'task_schedule_block'::text, 'task_complete'::text, 'suggest_study_blocks'::text, 'initiate_negotiation'::text, 'respond_to_negotiation'::text, 'mcp_tool_call'::text])));

ALTER TABLE public."workflow_steps" ADD CONSTRAINT "workflow_steps_pkey" PRIMARY KEY (id);

ALTER TABLE public."workflow_steps" ADD CONSTRAINT "workflow_steps_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'completed'::text, 'failed'::text, 'skipped'::text, 'awaiting_confirmation'::text, 'awaiting_conflict_resolution'::text])));

ALTER TABLE public."workflow_steps" ADD CONSTRAINT "workflow_steps_trust_level_check" CHECK ((trust_level = ANY (ARRAY['auto'::text, 'confirm'::text])));

ALTER TABLE public."workflows" ADD CONSTRAINT "workflows_pkey" PRIMARY KEY (id);

ALTER TABLE public."workflows" ADD CONSTRAINT "workflows_status_check" CHECK ((status = ANY (ARRAY['planning'::text, 'running'::text, 'awaiting_confirmation'::text, 'awaiting_conflict_resolution'::text, 'completed'::text, 'failed'::text, 'cancelled'::text])));

ALTER TABLE public."youtube_summary_job_items" ADD CONSTRAINT "youtube_summary_job_items_job_id_video_id_key" UNIQUE (job_id, video_id);

ALTER TABLE public."youtube_summary_job_items" ADD CONSTRAINT "youtube_summary_job_items_pkey" PRIMARY KEY (id);

ALTER TABLE public."youtube_summary_job_items" ADD CONSTRAINT "youtube_summary_job_items_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'processing'::text, 'completed'::text, 'failed'::text])));

ALTER TABLE public."youtube_summary_jobs" ADD CONSTRAINT "youtube_summary_jobs_job_type_check" CHECK ((job_type = ANY (ARRAY['single'::text, 'playlist'::text])));

ALTER TABLE public."youtube_summary_jobs" ADD CONSTRAINT "youtube_summary_jobs_pkey" PRIMARY KEY (id);

ALTER TABLE public."youtube_summary_jobs" ADD CONSTRAINT "youtube_summary_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'processing'::text, 'completed'::text, 'failed'::text])));

ALTER TABLE public."a2a_inbound_requests" ADD CONSTRAINT "a2a_inbound_requests_negotiation_id_fkey" FOREIGN KEY (negotiation_id) REFERENCES agent_booking_negotiations(id) ON DELETE CASCADE;

ALTER TABLE public."a2a_inbound_requests" ADD CONSTRAINT "a2a_inbound_requests_task_id_fkey" FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL;

ALTER TABLE public."a2a_inbound_requests" ADD CONSTRAINT "a2a_inbound_requests_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."a2a_outbound_tasks" ADD CONSTRAINT "a2a_outbound_tasks_negotiation_id_fkey" FOREIGN KEY (negotiation_id) REFERENCES agent_booking_negotiations(id) ON DELETE CASCADE;

ALTER TABLE public."a2a_outbound_tasks" ADD CONSTRAINT "a2a_outbound_tasks_pair_id_fkey" FOREIGN KEY (pair_id) REFERENCES claw_agent_pairs(id) ON DELETE CASCADE;

ALTER TABLE public."a2a_outbound_tasks" ADD CONSTRAINT "a2a_outbound_tasks_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."agent_booking_candidates" ADD CONSTRAINT "agent_booking_candidates_negotiation_id_fkey" FOREIGN KEY (negotiation_id) REFERENCES agent_booking_negotiations(id) ON DELETE CASCADE;

ALTER TABLE public."agent_booking_messages" ADD CONSTRAINT "agent_booking_messages_negotiation_id_fkey" FOREIGN KEY (negotiation_id) REFERENCES agent_booking_negotiations(id) ON DELETE CASCADE;

ALTER TABLE public."agent_booking_negotiations" ADD CONSTRAINT "agent_booking_negotiations_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."agent_messages" ADD CONSTRAINT "agent_messages_from_agent_id_fkey" FOREIGN KEY (from_agent_id) REFERENCES agent_profiles(id);

ALTER TABLE public."agent_messages" ADD CONSTRAINT "agent_messages_to_agent_id_fkey" FOREIGN KEY (to_agent_id) REFERENCES agent_profiles(id);

ALTER TABLE public."agent_negotiations" ADD CONSTRAINT "agent_negotiations_initiator_agent_id_fkey" FOREIGN KEY (initiator_agent_id) REFERENCES agent_profiles(id);

ALTER TABLE public."agent_negotiations" ADD CONSTRAINT "agent_negotiations_responder_agent_id_fkey" FOREIGN KEY (responder_agent_id) REFERENCES agent_profiles(id);

ALTER TABLE public."agent_profiles" ADD CONSTRAINT "agent_profiles_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."agent_suggestions" ADD CONSTRAINT "agent_suggestions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."api_keys" ADD CONSTRAINT "api_keys_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."assistant_clarification_contracts" ADD CONSTRAINT "assistant_clarification_contracts_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."assistant_messages" ADD CONSTRAINT "assistant_messages_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."audit_events" ADD CONSTRAINT "audit_events_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public."automation_run_steps" ADD CONSTRAINT "automation_run_steps_run_id_fkey" FOREIGN KEY (run_id) REFERENCES automation_runs(id) ON DELETE CASCADE;

ALTER TABLE public."automation_run_steps" ADD CONSTRAINT "automation_run_steps_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."automation_runs" ADD CONSTRAINT "automation_runs_automation_id_fkey" FOREIGN KEY (automation_id) REFERENCES automations(id) ON DELETE CASCADE;

ALTER TABLE public."automation_runs" ADD CONSTRAINT "automation_runs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."automations" ADD CONSTRAINT "automations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."billing_provider_subscriptions" ADD CONSTRAINT "billing_provider_subscriptions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."billing_purchase_claims" ADD CONSTRAINT "billing_purchase_claims_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."booking_audit_events" ADD CONSTRAINT "booking_audit_events_actor_user_id_fkey" FOREIGN KEY (actor_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public."booking_audit_events" ADD CONSTRAINT "booking_audit_events_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE;

ALTER TABLE public."booking_audit_events" ADD CONSTRAINT "booking_audit_events_negotiation_id_fkey" FOREIGN KEY (negotiation_id) REFERENCES agent_booking_negotiations(id) ON DELETE CASCADE;

ALTER TABLE public."booking_link_reservations" ADD CONSTRAINT "booking_link_reservations_booking_link_id_fkey" FOREIGN KEY (booking_link_id) REFERENCES booking_links(id) ON DELETE CASCADE;

ALTER TABLE public."booking_link_reservations" ADD CONSTRAINT "booking_link_reservations_event_id_fkey" FOREIGN KEY (event_id) REFERENCES user_events(id) ON DELETE SET NULL;

ALTER TABLE public."booking_links" ADD CONSTRAINT "booking_links_external_calendar_id_fkey" FOREIGN KEY (external_calendar_id) REFERENCES external_calendars(id) ON DELETE SET NULL;

ALTER TABLE public."booking_links" ADD CONSTRAINT "booking_links_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."booking_links" ADD CONSTRAINT "booking_links_shared_calendar_id_fkey" FOREIGN KEY (shared_calendar_id) REFERENCES shared_calendars(id) ON DELETE SET NULL;

ALTER TABLE public."booking_locks" ADD CONSTRAINT "booking_locks_candidate_id_fkey" FOREIGN KEY (candidate_id) REFERENCES agent_booking_candidates(id) ON DELETE CASCADE;

ALTER TABLE public."booking_locks" ADD CONSTRAINT "booking_locks_negotiation_id_fkey" FOREIGN KEY (negotiation_id) REFERENCES agent_booking_negotiations(id) ON DELETE CASCADE;

ALTER TABLE public."booking_locks" ADD CONSTRAINT "booking_locks_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_candidate_id_fkey" FOREIGN KEY (candidate_id) REFERENCES agent_booking_candidates(id) ON DELETE SET NULL;

ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_negotiation_id_fkey" FOREIGN KEY (negotiation_id) REFERENCES agent_booking_negotiations(id) ON DELETE SET NULL;

ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_contact_connection_id_fkey" FOREIGN KEY (contact_connection_id) REFERENCES contact_connections(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_recipient_user_id_fkey" FOREIGN KEY (recipient_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_sender_event_id_fkey" FOREIGN KEY (sender_event_id) REFERENCES user_events(id) ON DELETE SET NULL;

ALTER TABLE public."calendar_event_invitations" ADD CONSTRAINT "calendar_event_invitations_sender_user_id_fkey" FOREIGN KEY (sender_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_event_participants" ADD CONSTRAINT "calendar_event_participants_contact_connection_id_fkey" FOREIGN KEY (contact_connection_id) REFERENCES contact_connections(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_event_participants" ADD CONSTRAINT "calendar_event_participants_invitation_id_fkey" FOREIGN KEY (invitation_id) REFERENCES calendar_event_invitations(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_event_participants" ADD CONSTRAINT "calendar_event_participants_recipient_event_id_fkey" FOREIGN KEY (recipient_event_id) REFERENCES user_events(id) ON DELETE SET NULL;

ALTER TABLE public."calendar_event_participants" ADD CONSTRAINT "calendar_event_participants_recipient_user_id_fkey" FOREIGN KEY (recipient_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_event_participants" ADD CONSTRAINT "calendar_event_participants_sender_event_id_fkey" FOREIGN KEY (sender_event_id) REFERENCES user_events(id) ON DELETE SET NULL;

ALTER TABLE public."calendar_event_participants" ADD CONSTRAINT "calendar_event_participants_sender_user_id_fkey" FOREIGN KEY (sender_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_integrations" ADD CONSTRAINT "calendar_integrations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_contact_connection_id_fkey" FOREIGN KEY (contact_connection_id) REFERENCES contact_connections(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_invitation_id_fkey" FOREIGN KEY (invitation_id) REFERENCES calendar_event_invitations(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_negotiation_id_fkey" FOREIGN KEY (negotiation_id) REFERENCES agent_booking_negotiations(id) ON DELETE SET NULL;

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_participant_id_fkey" FOREIGN KEY (participant_id) REFERENCES calendar_event_participants(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_recipient_user_id_fkey" FOREIGN KEY (recipient_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_invitation_negotiation_jobs" ADD CONSTRAINT "calendar_invitation_negotiation_jobs_sender_user_id_fkey" FOREIGN KEY (sender_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_subscription_events" ADD CONSTRAINT "calendar_subscription_events_subscription_id_fkey" FOREIGN KEY (subscription_id) REFERENCES calendar_subscriptions(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_subscription_events" ADD CONSTRAINT "calendar_subscription_events_user_event_id_fkey" FOREIGN KEY (user_event_id) REFERENCES user_events(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_subscription_events" ADD CONSTRAINT "calendar_subscription_events_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."calendar_subscriptions" ADD CONSTRAINT "calendar_subscriptions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."campaign_email_recipients" ADD CONSTRAINT "campaign_email_recipients_offer_id_fkey" FOREIGN KEY (offer_id) REFERENCES campaign_offers(id) ON DELETE CASCADE;

ALTER TABLE public."campaign_email_recipients" ADD CONSTRAINT "campaign_email_recipients_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."campaign_offers" ADD CONSTRAINT "campaign_offers_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."claw_agent_identities" ADD CONSTRAINT "claw_agent_identities_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."claw_agent_pairs" ADD CONSTRAINT "claw_agent_pairs_contact_connection_id_fkey" FOREIGN KEY (contact_connection_id) REFERENCES contact_connections(id) ON DELETE SET NULL;

ALTER TABLE public."claw_agent_pairs" ADD CONSTRAINT "claw_agent_pairs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."claw_agent_secrets" ADD CONSTRAINT "claw_agent_secrets_identity_id_fkey" FOREIGN KEY (identity_id) REFERENCES claw_agent_identities(id) ON DELETE CASCADE;

ALTER TABLE public."claw_messages" ADD CONSTRAINT "claw_messages_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."claw_revocations" ADD CONSTRAINT "claw_revocations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."contact_connection_requests" ADD CONSTRAINT "contact_connection_requests_recipient_user_id_fkey" FOREIGN KEY (recipient_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."contact_connection_requests" ADD CONSTRAINT "contact_connection_requests_requester_contact_id_fkey" FOREIGN KEY (requester_contact_id) REFERENCES contacts(id) ON DELETE SET NULL;

ALTER TABLE public."contact_connection_requests" ADD CONSTRAINT "contact_connection_requests_requester_user_id_fkey" FOREIGN KEY (requester_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."contact_connections" ADD CONSTRAINT "contact_connections_revoked_by_fkey" FOREIGN KEY (revoked_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public."contact_connections" ADD CONSTRAINT "contact_connections_source_request_id_fkey" FOREIGN KEY (source_request_id) REFERENCES contact_connection_requests(id) ON DELETE SET NULL;

ALTER TABLE public."contact_connections" ADD CONSTRAINT "contact_connections_user_a_id_fkey" FOREIGN KEY (user_a_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."contact_connections" ADD CONSTRAINT "contact_connections_user_b_id_fkey" FOREIGN KEY (user_b_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."contact_lookup_rate_limits" ADD CONSTRAINT "contact_lookup_rate_limits_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."contact_pairing_tokens" ADD CONSTRAINT "contact_pairing_tokens_redeemed_by_fkey" FOREIGN KEY (redeemed_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public."contact_pairing_tokens" ADD CONSTRAINT "contact_pairing_tokens_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."contacts" ADD CONSTRAINT "contacts_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."course_color_preferences" ADD CONSTRAINT "course_color_preferences_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."crypto_payments" ADD CONSTRAINT "crypto_payments_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."entitlement_decisions" ADD CONSTRAINT "entitlement_decisions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."event_commands" ADD CONSTRAINT "event_commands_user_event_id_fkey" FOREIGN KEY (user_event_id) REFERENCES user_events(id) ON DELETE SET NULL;

ALTER TABLE public."event_commands" ADD CONSTRAINT "event_commands_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."event_comments" ADD CONSTRAINT "event_comments_event_id_fkey" FOREIGN KEY (event_id) REFERENCES user_events(id) ON DELETE CASCADE;

ALTER TABLE public."event_links" ADD CONSTRAINT "event_links_external_event_id_fkey" FOREIGN KEY (external_event_id) REFERENCES external_events(id) ON DELETE CASCADE;

ALTER TABLE public."event_links" ADD CONSTRAINT "event_links_user_event_id_fkey" FOREIGN KEY (user_event_id) REFERENCES user_events(id) ON DELETE CASCADE;

ALTER TABLE public."event_provider_operations" ADD CONSTRAINT "event_provider_operations_event_replica_id_fkey" FOREIGN KEY (event_replica_id) REFERENCES event_replicas(id) ON DELETE CASCADE;

ALTER TABLE public."event_provider_operations" ADD CONSTRAINT "event_provider_operations_external_calendar_row_id_fkey" FOREIGN KEY (external_calendar_row_id) REFERENCES external_calendars(id) ON DELETE CASCADE;

ALTER TABLE public."event_provider_operations" ADD CONSTRAINT "event_provider_operations_user_event_id_fkey" FOREIGN KEY (user_event_id) REFERENCES user_events(id) ON DELETE CASCADE;

ALTER TABLE public."event_provider_operations" ADD CONSTRAINT "event_provider_operations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."event_reminder_rules" ADD CONSTRAINT "event_reminder_rules_user_event_id_fkey" FOREIGN KEY (user_event_id) REFERENCES user_events(id) ON DELETE CASCADE;

ALTER TABLE public."event_reminder_rules" ADD CONSTRAINT "event_reminder_rules_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."event_reminders" ADD CONSTRAINT "event_reminders_event_id_fkey" FOREIGN KEY (event_id) REFERENCES user_events(id) ON DELETE CASCADE;

ALTER TABLE public."event_replicas" ADD CONSTRAINT "event_replicas_external_calendar_row_id_fkey" FOREIGN KEY (external_calendar_row_id) REFERENCES external_calendars(id) ON DELETE CASCADE;

ALTER TABLE public."event_replicas" ADD CONSTRAINT "event_replicas_user_event_id_fkey" FOREIGN KEY (user_event_id) REFERENCES user_events(id) ON DELETE CASCADE;

ALTER TABLE public."event_replicas" ADD CONSTRAINT "event_replicas_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."external_calendars" ADD CONSTRAINT "external_calendars_connection_id_fkey" FOREIGN KEY (connection_id) REFERENCES calendar_integrations(id) ON DELETE CASCADE;

ALTER TABLE public."external_calendars" ADD CONSTRAINT "external_calendars_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."external_events" ADD CONSTRAINT "external_events_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."feature_usage_ledger" ADD CONSTRAINT "feature_usage_ledger_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."feature_usage_reservations" ADD CONSTRAINT "feature_usage_reservations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."feature_weekly_usage" ADD CONSTRAINT "feature_weekly_usage_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."inbox_messages" ADD CONSTRAINT "inbox_messages_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."mcp_connection_secrets" ADD CONSTRAINT "mcp_connection_secrets_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."mcp_connections" ADD CONSTRAINT "mcp_connections_auth_secret_id_fkey" FOREIGN KEY (auth_secret_id) REFERENCES mcp_connection_secrets(id) ON DELETE SET NULL;

ALTER TABLE public."mcp_connections" ADD CONSTRAINT "mcp_connections_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_action_items" ADD CONSTRAINT "meeting_action_items_meeting_id_fkey" FOREIGN KEY (meeting_id) REFERENCES meeting_sessions(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_action_items" ADD CONSTRAINT "meeting_action_items_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_artifact_jobs" ADD CONSTRAINT "meeting_artifact_jobs_meeting_id_fkey" FOREIGN KEY (meeting_id) REFERENCES meeting_sessions(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_artifact_jobs" ADD CONSTRAINT "meeting_artifact_jobs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_meeting_id_fkey" FOREIGN KEY (meeting_id) REFERENCES meeting_sessions(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_usage_reservation_id_fkey" FOREIGN KEY (usage_reservation_id) REFERENCES feature_usage_reservations(id) ON DELETE RESTRICT;

ALTER TABLE public."meeting_audio_segment_jobs" ADD CONSTRAINT "meeting_audio_segment_jobs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_provider_bridge_status" ADD CONSTRAINT "meeting_provider_bridge_status_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_recommendations" ADD CONSTRAINT "meeting_recommendations_meeting_id_fkey" FOREIGN KEY (meeting_id) REFERENCES meeting_sessions(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_recommendations" ADD CONSTRAINT "meeting_recommendations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_requests" ADD CONSTRAINT "meeting_requests_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_sessions" ADD CONSTRAINT "meeting_sessions_usage_reservation_id_fkey" FOREIGN KEY (usage_reservation_id) REFERENCES feature_usage_reservations(id) ON DELETE RESTRICT;

ALTER TABLE public."meeting_sessions" ADD CONSTRAINT "meeting_sessions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_summaries" ADD CONSTRAINT "meeting_summaries_meeting_id_fkey" FOREIGN KEY (meeting_id) REFERENCES meeting_sessions(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_summaries" ADD CONSTRAINT "meeting_summaries_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_transcript_segments" ADD CONSTRAINT "meeting_transcript_segments_meeting_id_fkey" FOREIGN KEY (meeting_id) REFERENCES meeting_sessions(id) ON DELETE CASCADE;

ALTER TABLE public."meeting_transcript_segments" ADD CONSTRAINT "meeting_transcript_segments_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."native_oauth_states" ADD CONSTRAINT "native_oauth_states_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."note_drawings" ADD CONSTRAINT "note_drawings_note_fk" FOREIGN KEY (note_id, user_id) REFERENCES notes(id, user_id) ON DELETE CASCADE;

ALTER TABLE public."note_drawings" ADD CONSTRAINT "note_drawings_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_note_user_fk" FOREIGN KEY (note_id, user_id) REFERENCES notes(id, user_id) ON DELETE CASCADE;

ALTER TABLE public."note_revisions" ADD CONSTRAINT "note_revisions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."notes" ADD CONSTRAINT "notes_course_id_fkey" FOREIGN KEY (course_id) REFERENCES study_courses(id) ON DELETE SET NULL;

ALTER TABLE public."notes" ADD CONSTRAINT "notes_meeting_id_fkey" FOREIGN KEY (meeting_id) REFERENCES meeting_sessions(id) ON DELETE SET NULL;

ALTER TABLE public."notes" ADD CONSTRAINT "notes_usage_reservation_id_fkey" FOREIGN KEY (usage_reservation_id) REFERENCES feature_usage_reservations(id) ON DELETE RESTRICT;

ALTER TABLE public."notes" ADD CONSTRAINT "notes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."notification_delivery_attempts" ADD CONSTRAINT "notification_delivery_attempts_queue_id_fkey" FOREIGN KEY (queue_id) REFERENCES notification_queue(id) ON DELETE CASCADE;

ALTER TABLE public."notification_delivery_logs" ADD CONSTRAINT "notification_delivery_logs_queue_id_fkey" FOREIGN KEY (queue_id) REFERENCES notification_queue(id) ON DELETE CASCADE;

ALTER TABLE public."notification_queue" ADD CONSTRAINT "notification_queue_reminder_rule_id_fkey" FOREIGN KEY (reminder_rule_id) REFERENCES event_reminder_rules(id) ON DELETE SET NULL;

ALTER TABLE public."notification_queue" ADD CONSTRAINT "notification_queue_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."notification_subscriptions" ADD CONSTRAINT "notification_subscriptions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."onboarding_responses" ADD CONSTRAINT "onboarding_responses_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."referral_codes" ADD CONSTRAINT "referral_codes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."referrals" ADD CONSTRAINT "referrals_referred_user_id_fkey" FOREIGN KEY (referred_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."referrals" ADD CONSTRAINT "referrals_referrer_user_id_fkey" FOREIGN KEY (referrer_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."reminder_migration_diagnostics" ADD CONSTRAINT "reminder_migration_diagnostics_event_id_fkey" FOREIGN KEY (event_id) REFERENCES user_events(id) ON DELETE CASCADE;

ALTER TABLE public."reminder_migration_diagnostics" ADD CONSTRAINT "reminder_migration_diagnostics_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."sent_emails" ADD CONSTRAINT "sent_emails_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);

ALTER TABLE public."shared_calendar_events" ADD CONSTRAINT "shared_calendar_events_calendar_id_fkey" FOREIGN KEY (calendar_id) REFERENCES shared_calendars(id) ON DELETE CASCADE;

ALTER TABLE public."shared_calendar_events" ADD CONSTRAINT "shared_calendar_events_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public."shared_calendar_events" ADD CONSTRAINT "shared_calendar_events_event_id_fkey" FOREIGN KEY (event_id) REFERENCES user_events(id) ON DELETE CASCADE;

ALTER TABLE public."shared_calendar_invitations" ADD CONSTRAINT "shared_calendar_invitations_calendar_id_fkey" FOREIGN KEY (calendar_id) REFERENCES shared_calendars(id) ON DELETE CASCADE;

ALTER TABLE public."shared_calendar_invitations" ADD CONSTRAINT "shared_calendar_invitations_consumed_by_fkey" FOREIGN KEY (consumed_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public."shared_calendar_invitations" ADD CONSTRAINT "shared_calendar_invitations_inviter_user_id_fkey" FOREIGN KEY (inviter_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."shared_calendar_members" ADD CONSTRAINT "shared_calendar_members_calendar_id_fkey" FOREIGN KEY (calendar_id) REFERENCES shared_calendars(id) ON DELETE CASCADE;

ALTER TABLE public."stripe_customers" ADD CONSTRAINT "stripe_customers_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);

ALTER TABLE public."study_courses" ADD CONSTRAINT "study_courses_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."study_sessions" ADD CONSTRAINT "study_sessions_course_id_fkey" FOREIGN KEY (course_id) REFERENCES study_courses(id) ON DELETE CASCADE;

ALTER TABLE public."study_sessions" ADD CONSTRAINT "study_sessions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."sync_runs" ADD CONSTRAINT "sync_runs_connection_id_fkey" FOREIGN KEY (connection_id) REFERENCES calendar_integrations(id) ON DELETE CASCADE;

ALTER TABLE public."sync_runs" ADD CONSTRAINT "sync_runs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."task_blocks" ADD CONSTRAINT "task_blocks_task_id_fkey" FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;

ALTER TABLE public."task_blocks" ADD CONSTRAINT "task_blocks_user_event_id_fkey" FOREIGN KEY (user_event_id) REFERENCES user_events(id) ON DELETE CASCADE;

ALTER TABLE public."task_blocks" ADD CONSTRAINT "task_blocks_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."tasks" ADD CONSTRAINT "tasks_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."user_appearance" ADD CONSTRAINT "user_appearance_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."user_events" ADD CONSTRAINT "user_events_parent_event_id_fkey" FOREIGN KEY (parent_event_id) REFERENCES user_events(id) ON DELETE SET NULL;

ALTER TABLE public."user_events" ADD CONSTRAINT "user_events_shared_calendar_id_fkey" FOREIGN KEY (shared_calendar_id) REFERENCES shared_calendars(id);

ALTER TABLE public."user_events" ADD CONSTRAINT "user_events_task_id_fkey" FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL;

ALTER TABLE public."user_events" ADD CONSTRAINT "user_events_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."user_memory" ADD CONSTRAINT "user_memory_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."user_rules" ADD CONSTRAINT "user_rules_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."user_settings" ADD CONSTRAINT "user_settings_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."wallet_accounts" ADD CONSTRAINT "wallet_accounts_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."workflow_dispatch_jobs" ADD CONSTRAINT "workflow_dispatch_jobs_step_id_fkey" FOREIGN KEY (step_id) REFERENCES workflow_steps(id) ON DELETE CASCADE;

ALTER TABLE public."workflow_dispatch_jobs" ADD CONSTRAINT "workflow_dispatch_jobs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."workflow_dispatch_jobs" ADD CONSTRAINT "workflow_dispatch_jobs_workflow_id_fkey" FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE;

ALTER TABLE public."workflow_steps" ADD CONSTRAINT "workflow_steps_workflow_id_fkey" FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE;

ALTER TABLE public."youtube_summary_job_items" ADD CONSTRAINT "youtube_summary_job_items_job_id_fkey" FOREIGN KEY (job_id) REFERENCES youtube_summary_jobs(id) ON DELETE CASCADE;

ALTER TABLE public."youtube_summary_job_items" ADD CONSTRAINT "youtube_summary_job_items_meeting_id_fkey" FOREIGN KEY (meeting_id) REFERENCES meeting_sessions(id) ON DELETE SET NULL;

ALTER TABLE public."youtube_summary_job_items" ADD CONSTRAINT "youtube_summary_job_items_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public."youtube_summary_jobs" ADD CONSTRAINT "youtube_summary_jobs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE INDEX a2a_inbound_mobile_feed_idx ON public.a2a_inbound_requests USING btree (user_id, created_at DESC) WHERE (skill = ANY (ARRAY['schedule_meeting'::text, 'reschedule'::text, 'cancel'::text, 'delegate_task'::text]));

CREATE INDEX a2a_inbound_task_idx ON public.a2a_inbound_requests USING btree (task_id) WHERE (task_id IS NOT NULL);

CREATE INDEX a2a_inbound_user_idx ON public.a2a_inbound_requests USING btree (user_id, created_at DESC);

CREATE INDEX a2a_outbound_due_idx ON public.a2a_outbound_tasks USING btree (status, next_poll_at) WHERE (status = ANY (ARRAY['submitted'::text, 'working'::text, 'input-required'::text]));

CREATE INDEX audit_events_entity_idx ON public.audit_events USING btree (entity_type, entity_id);

CREATE INDEX audit_events_occurred_at_idx ON public.audit_events USING btree (occurred_at DESC);

CREATE INDEX audit_events_user_idx ON public.audit_events USING btree (user_id, occurred_at DESC);

CREATE INDEX billing_provider_subscriptions_user_status_idx ON public.billing_provider_subscriptions USING btree (user_id, status, current_period_end DESC);

CREATE INDEX billing_purchase_claim_operator_audit_user_created_idx ON public.billing_purchase_claim_operator_audit USING btree (user_id, created_at DESC);

CREATE INDEX booking_link_reservations_future_idx ON public.booking_link_reservations USING btree (booking_link_id, slot_start) WHERE (status = 'confirmed'::text);

CREATE INDEX booking_links_owner_created_idx ON public.booking_links USING btree (owner_user_id, created_at DESC);

CREATE UNIQUE INDEX calendar_event_invitations_one_active_recipient ON public.calendar_event_invitations USING btree (sender_event_id, recipient_user_id) WHERE ((sender_event_id IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'accepted'::text, 'negotiation_pending'::text])));

CREATE INDEX calendar_event_invitations_recipient_idx ON public.calendar_event_invitations USING btree (recipient_user_id, status, created_at DESC);

CREATE UNIQUE INDEX calendar_event_invitations_response_token_idx ON public.calendar_event_invitations USING btree (response_token) WHERE (response_token IS NOT NULL);

CREATE INDEX calendar_event_invitations_sender_idx ON public.calendar_event_invitations USING btree (sender_user_id, status, created_at DESC);

CREATE INDEX calendar_event_participants_recipient_event_idx ON public.calendar_event_participants USING btree (recipient_event_id) WHERE (recipient_event_id IS NOT NULL);

CREATE INDEX calendar_event_participants_sender_event_idx ON public.calendar_event_participants USING btree (sender_event_id) WHERE (sender_event_id IS NOT NULL);

CREATE INDEX calendar_integrations_provider_idx ON public.calendar_integrations USING btree (provider);

CREATE INDEX calendar_integrations_status_idx ON public.calendar_integrations USING btree (user_id, status) WHERE (status = 'active'::text);

CREATE INDEX calendar_integrations_user_email_idx ON public.calendar_integrations USING btree (user_email);

CREATE UNIQUE INDEX calendar_integrations_user_id_provider_idx ON public.calendar_integrations USING btree (user_id, provider);

CREATE INDEX calendar_integrations_zoom_user_idx ON public.calendar_integrations USING btree (((provider_metadata ->> 'zoomUserId'::text))) WHERE (provider = 'zoom'::text);

CREATE INDEX calendar_invitation_negotiation_jobs_due_idx ON public.calendar_invitation_negotiation_jobs USING btree (status, available_at) WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text]));

CREATE INDEX campaign_email_recipients_send_idx ON public.campaign_email_recipients USING btree (campaign_key, status, created_at);

CREATE INDEX campaign_offers_eligible_idx ON public.campaign_offers USING btree (campaign_key, expires_at) WHERE (redeemed_at IS NULL);

CREATE INDEX claw_agent_identities_user_idx ON public.claw_agent_identities USING btree (user_id);

CREATE INDEX claw_agent_pairs_contact_connection_idx ON public.claw_agent_pairs USING btree (contact_connection_id) WHERE (contact_connection_id IS NOT NULL);

CREATE INDEX claw_agent_pairs_user_idx ON public.claw_agent_pairs USING btree (user_id);

CREATE INDEX claw_messages_user_idx ON public.claw_messages USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX claw_pairs_user_peer_email_unique ON public.claw_agent_pairs USING btree (user_id, lower(peer_contact_email)) WHERE ((peer_contact_email IS NOT NULL) AND (status = 'active'::text));

CREATE INDEX claw_request_nonces_seen_idx ON public.claw_request_nonces USING btree (seen_at);

CREATE UNIQUE INDEX contact_connection_requests_one_pending_pair ON public.contact_connection_requests USING btree (LEAST(requester_user_id, recipient_user_id), GREATEST(requester_user_id, recipient_user_id)) WHERE (status = 'pending'::text);

CREATE INDEX contact_connection_requests_recipient_idx ON public.contact_connection_requests USING btree (recipient_user_id, status, created_at DESC);

CREATE INDEX contact_connection_requests_requester_idx ON public.contact_connection_requests USING btree (requester_user_id, status, created_at DESC);

CREATE INDEX contact_connections_user_a_idx ON public.contact_connections USING btree (user_a_id, status);

CREATE INDEX contact_connections_user_b_idx ON public.contact_connections USING btree (user_b_id, status);

CREATE INDEX contact_messages_created_idx ON public.contact_messages USING btree (created_at DESC);

CREATE INDEX contact_messages_unhandled_idx ON public.contact_messages USING btree (created_at DESC) WHERE (handled = false);

CREATE UNIQUE INDEX contact_pairing_tokens_code_key ON public.contact_pairing_tokens USING btree (code);

CREATE INDEX contact_pairing_tokens_user_id_idx ON public.contact_pairing_tokens USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX enterprise_bookings_email_slot_key ON public.enterprise_bookings USING btree (lower(contact_email), slot_start);

CREATE INDEX enterprise_bookings_slot_start_idx ON public.enterprise_bookings USING btree (slot_start);

CREATE INDEX enterprise_bookings_status_created_idx ON public.enterprise_bookings USING btree (status, created_at DESC);

CREATE INDEX event_commands_user_created_idx ON public.event_commands USING btree (user_id, created_at DESC);

CREATE INDEX event_comments_event_id_idx ON public.event_comments USING btree (event_id);

CREATE INDEX event_links_external_event_idx ON public.event_links USING btree (external_event_id);

CREATE INDEX event_links_user_event_idx ON public.event_links USING btree (user_event_id);

CREATE INDEX event_provider_operations_due_idx ON public.event_provider_operations USING btree (status, next_attempt_at) WHERE (status = ANY (ARRAY['pending'::text, 'retry'::text]));

CREATE INDEX event_reminder_rules_event_idx ON public.event_reminder_rules USING btree (user_event_id, event_version, enabled);

CREATE INDEX event_reminders_event_id_idx ON public.event_reminders USING btree (event_id);

CREATE INDEX event_reminders_reminder_time_idx ON public.event_reminders USING btree (minutes_before);

CREATE INDEX event_replicas_event_idx ON public.event_replicas USING btree (user_event_id, state);

CREATE INDEX external_calendars_connection_idx ON public.external_calendars USING btree (connection_id);

CREATE INDEX external_calendars_user_idx ON public.external_calendars USING btree (user_id);

CREATE INDEX external_events_hash_idx ON public.external_events USING btree (content_hash) WHERE (content_hash IS NOT NULL);

CREATE INDEX external_events_user_idx ON public.external_events USING btree (user_id);

CREATE UNIQUE INDEX external_events_user_provider_calendar_event_uidx ON public.external_events USING btree (user_id, provider, external_calendar_id, external_event_id);

CREATE INDEX external_events_window_idx ON public.external_events USING btree (user_id, start_time, end_time) WHERE (is_stale = false);

CREATE INDEX feature_usage_reservations_user_week_idx ON public.feature_usage_reservations USING btree (user_id, week_start, feature, status);

CREATE UNIQUE INDEX feature_usage_user_job_event_unique ON public.feature_usage_ledger USING btree (user_id, feature, event_type, ref_type, ref_id) WHERE ((actor_type = 'user'::actor_kind) AND (ref_type IS NOT NULL) AND (ref_id IS NOT NULL));

CREATE INDEX idx_agent_booking_candidates_negotiation ON public.agent_booking_candidates USING btree (negotiation_id, rank, start_time);

CREATE INDEX idx_agent_booking_messages_negotiation ON public.agent_booking_messages USING btree (negotiation_id, created_at);

CREATE INDEX idx_agent_booking_negotiations_owner_status ON public.agent_booking_negotiations USING btree (owner_user_id, status, created_at DESC);

CREATE INDEX idx_agent_messages_conversation ON public.agent_messages USING btree (conversation_id, created_at);

CREATE UNIQUE INDEX idx_agent_messages_target_idempotency ON public.agent_messages USING btree (to_agent_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX idx_agent_messages_to_status ON public.agent_messages USING btree (to_agent_id, status) WHERE (status = 'pending'::text);

CREATE INDEX idx_agent_negotiations_agents ON public.agent_negotiations USING btree (initiator_agent_id, responder_agent_id, status);

CREATE INDEX idx_agent_suggestions_user_status ON public.agent_suggestions USING btree (user_id, status) WHERE (status = 'pending'::text);

CREATE INDEX idx_agent_suggestions_user_type ON public.agent_suggestions USING btree (user_id, type);

CREATE INDEX idx_api_keys_hash ON public.api_keys USING btree (key_hash) WHERE (revoked_at IS NULL);

CREATE INDEX idx_api_keys_user ON public.api_keys USING btree (user_id, created_at DESC);

CREATE INDEX idx_assistant_clarification_contracts_user_session_status ON public.assistant_clarification_contracts USING btree (user_id, session_id, status, created_at DESC);

CREATE INDEX idx_assistant_messages_user_created ON public.assistant_messages USING btree (user_id, created_at);

CREATE INDEX idx_assistant_messages_user_session_created ON public.assistant_messages USING btree (user_id, session_id, created_at);

CREATE INDEX idx_automation_run_steps_run_order ON public.automation_run_steps USING btree (run_id, step_order);

CREATE UNIQUE INDEX idx_automation_run_steps_user_idempotency ON public.automation_run_steps USING btree (user_id, step_idempotency_key) WHERE (step_idempotency_key IS NOT NULL);

CREATE INDEX idx_automation_run_steps_waiting_confirmation ON public.automation_run_steps USING btree (run_id, status, step_order) WHERE (status = 'awaiting_confirmation'::text);

CREATE INDEX idx_automation_runs_user_created ON public.automation_runs USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX idx_automation_runs_user_idempotency ON public.automation_runs USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX idx_automations_user_state ON public.automations USING btree (user_id, state, created_at DESC);

CREATE INDEX idx_booking_audit_events_negotiation ON public.booking_audit_events USING btree (negotiation_id, created_at DESC);

CREATE INDEX idx_booking_locks_owner_status ON public.booking_locks USING btree (owner_user_id, lock_status, expires_at);

CREATE INDEX idx_bookings_owner_time ON public.bookings USING btree (owner_user_id, start_time DESC);

CREATE INDEX idx_calendar_subscription_events_subscription_id ON public.calendar_subscription_events USING btree (subscription_id);

CREATE INDEX idx_calendar_subscriptions_due ON public.calendar_subscriptions USING btree (next_sync_at) WHERE (enabled = true);

CREATE INDEX idx_calendar_subscriptions_user_id ON public.calendar_subscriptions USING btree (user_id);

CREATE INDEX idx_contacts_user_name ON public.contacts USING btree (user_id, lower(name));

CREATE INDEX idx_course_color_preferences_user ON public.course_color_preferences USING btree (user_id);

CREATE INDEX idx_crypto_payments_pending_expiry ON public.crypto_payments USING btree (expires_at) WHERE (status = 'pending'::text);

CREATE INDEX idx_crypto_payments_reference ON public.crypto_payments USING btree (reference) WHERE (status = 'pending'::text);

CREATE INDEX idx_crypto_payments_user ON public.crypto_payments USING btree (user_id, created_at DESC);

CREATE INDEX idx_entitlement_decisions_user_created ON public.entitlement_decisions USING btree (user_id, created_at DESC) WHERE (user_id IS NOT NULL);

CREATE INDEX idx_feature_usage_guest_feature_created ON public.feature_usage_ledger USING btree (guest_id, feature, created_at DESC) WHERE (guest_id IS NOT NULL);

CREATE INDEX idx_feature_usage_user_feature_created ON public.feature_usage_ledger USING btree (user_id, feature, created_at DESC) WHERE (user_id IS NOT NULL);

CREATE INDEX idx_inbox_messages_category ON public.inbox_messages USING btree (user_id, category);

CREATE INDEX idx_inbox_messages_unread ON public.inbox_messages USING btree (user_id, is_read) WHERE (is_read = false);

CREATE INDEX idx_inbox_messages_untriaged ON public.inbox_messages USING btree (user_id, triaged_at) WHERE (triaged_at IS NULL);

CREATE INDEX idx_inbox_messages_user_received ON public.inbox_messages USING btree (user_id, received_at DESC);

CREATE INDEX idx_mcp_connections_user_created ON public.mcp_connections USING btree (user_id, created_at DESC);

CREATE INDEX idx_mcp_connections_user_status ON public.mcp_connections USING btree (user_id, status);

CREATE INDEX idx_meeting_action_items_meeting ON public.meeting_action_items USING btree (meeting_id, status);

CREATE INDEX idx_meeting_provider_bridge_status_user_created ON public.meeting_provider_bridge_status USING btree (user_id, created_at DESC);

CREATE INDEX idx_meeting_recommendations_meeting_rank ON public.meeting_recommendations USING btree (meeting_id, rank);

CREATE INDEX idx_meeting_requests_user_status ON public.meeting_requests USING btree (user_id, status) WHERE (status = 'pending'::text);

CREATE UNIQUE INDEX idx_meeting_sessions_user_import_fingerprint ON public.meeting_sessions USING btree (user_id, ((metadata ->> 'import_fingerprint'::text))) WHERE ((metadata ? 'import_fingerprint'::text) AND (deleted_at IS NULL));

CREATE INDEX idx_meeting_sessions_user_started ON public.meeting_sessions USING btree (user_id, started_at DESC);

CREATE INDEX idx_meeting_sessions_user_status ON public.meeting_sessions USING btree (user_id, status);

CREATE INDEX idx_meeting_summaries_user_created ON public.meeting_summaries USING btree (user_id, created_at DESC);

CREATE INDEX idx_meeting_transcript_meeting_idx ON public.meeting_transcript_segments USING btree (meeting_id, segment_index);

CREATE INDEX idx_native_oauth_states_expiry ON public.native_oauth_states USING btree (expires_at) WHERE (consumed_at IS NULL);

CREATE INDEX idx_note_drawings_user ON public.note_drawings USING btree (user_id, updated_at DESC);

CREATE INDEX idx_note_revisions_note_version ON public.note_revisions USING btree (note_id, version DESC);

CREATE INDEX idx_notes_user_course_updated ON public.notes USING btree (user_id, course_id, updated_at DESC) WHERE (deleted_at IS NULL);

CREATE UNIQUE INDEX idx_notes_user_external_source ON public.notes USING btree (user_id, source_provider, source_external_id) WHERE ((source_external_id IS NOT NULL) AND (deleted_at IS NULL));

CREATE UNIQUE INDEX idx_notes_user_last_mutation ON public.notes USING btree (user_id, last_mutation_id) WHERE ((last_mutation_id IS NOT NULL) AND (deleted_at IS NULL));

CREATE INDEX idx_notes_user_meeting ON public.notes USING btree (user_id, meeting_id) WHERE ((meeting_id IS NOT NULL) AND (deleted_at IS NULL));

CREATE INDEX idx_notes_user_sort_at ON public.notes USING btree (user_id, is_pinned DESC, sort_at DESC) WHERE (deleted_at IS NULL);

CREATE INDEX idx_notes_user_updated ON public.notes USING btree (user_id, is_pinned DESC, updated_at DESC) WHERE (deleted_at IS NULL);

CREATE INDEX idx_notification_delivery_logs_queue ON public.notification_delivery_logs USING btree (queue_id, created_at DESC);

CREATE INDEX idx_notification_queue_status_scheduled ON public.notification_queue USING btree (status, scheduled_for);

CREATE INDEX idx_notification_queue_user_status ON public.notification_queue USING btree (user_id, status);

CREATE INDEX idx_notification_subscriptions_user_enabled ON public.notification_subscriptions USING btree (user_id, enabled);

CREATE INDEX idx_sent_emails_user_id ON public.sent_emails USING btree (user_id);

CREATE INDEX idx_study_courses_user ON public.study_courses USING btree (user_id) WHERE (archived = false);

CREATE INDEX idx_study_sessions_user_course ON public.study_sessions USING btree (user_id, course_id, logged_at DESC);

CREATE INDEX idx_task_blocks_task_state ON public.task_blocks USING btree (task_id, block_state, start_time);

CREATE UNIQUE INDEX idx_task_blocks_user_idempotency ON public.task_blocks USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX idx_task_blocks_user_time ON public.task_blocks USING btree (user_id, start_time);

CREATE INDEX idx_tasks_user_created ON public.tasks USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX idx_tasks_user_source_ref ON public.tasks USING btree (user_id, source_type, source_ref);

CREATE INDEX idx_tasks_user_status_due ON public.tasks USING btree (user_id, status, due_at);

CREATE INDEX idx_user_events_status ON public.user_events USING btree (status);

CREATE INDEX idx_user_events_task ON public.user_events USING btree (user_id, task_id) WHERE (task_id IS NOT NULL);

CREATE INDEX idx_user_events_user_time ON public.user_events USING btree (user_id, start_time);

CREATE INDEX idx_user_memory_embedding ON public.user_memory USING ivfflat (embedding vector_cosine_ops) WITH (lists='100');

CREATE INDEX idx_user_memory_user_cat ON public.user_memory USING btree (user_id, category, created_at DESC);

CREATE INDEX idx_user_rules_user_enabled ON public.user_rules USING btree (user_id) WHERE (enabled = true);

CREATE INDEX idx_user_settings_user_id ON public.user_settings USING btree (user_id);

CREATE UNIQUE INDEX idx_workflow_dispatch_jobs_active_dedupe ON public.workflow_dispatch_jobs USING btree (dedupe_key) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text, 'retry'::text]));

CREATE INDEX idx_workflow_dispatch_jobs_ready ON public.workflow_dispatch_jobs USING btree (status, next_attempt_at, created_at);

CREATE INDEX idx_workflow_dispatch_jobs_workflow ON public.workflow_dispatch_jobs USING btree (workflow_id, created_at DESC);

CREATE INDEX idx_workflow_steps_workflow ON public.workflow_steps USING btree (workflow_id, step_order);

CREATE INDEX idx_workflows_user ON public.workflows USING btree (user_id, created_at DESC);

CREATE INDEX idx_youtube_jobs_queue_pick ON public.youtube_summary_jobs USING btree (status, queue_tier, available_after, created_at);

CREATE INDEX idx_youtube_summary_items_claim ON public.youtube_summary_job_items USING btree (status, lease_expires_at, created_at);

CREATE INDEX idx_youtube_summary_job_items_job_created ON public.youtube_summary_job_items USING btree (job_id, created_at);

CREATE UNIQUE INDEX idx_youtube_summary_jobs_user_action ON public.youtube_summary_jobs USING btree (user_id, action_id) WHERE (action_id IS NOT NULL);

CREATE INDEX idx_youtube_summary_jobs_user_created ON public.youtube_summary_jobs USING btree (user_id, created_at DESC);

CREATE INDEX invitation_response_rate_limit_events_lookup_idx ON public.invitation_response_rate_limit_events USING btree (subject_kind, subject_digest, occurred_at DESC);

CREATE INDEX meeting_artifact_jobs_active_lease_idx ON public.meeting_artifact_jobs USING btree (status, lease_expires_at) WHERE (status = 'processing'::text);

CREATE INDEX meeting_audio_segment_jobs_lease_idx ON public.meeting_audio_segment_jobs USING btree (status, lease_expires_at) WHERE (status = 'processing'::text);

CREATE UNIQUE INDEX meeting_audio_segment_jobs_reservation_unique ON public.meeting_audio_segment_jobs USING btree (usage_reservation_id) WHERE (usage_reservation_id IS NOT NULL);

CREATE UNIQUE INDEX meeting_sessions_usage_reservation_unique ON public.meeting_sessions USING btree (usage_reservation_id) WHERE (usage_reservation_id IS NOT NULL);

CREATE UNIQUE INDEX note_drawings_note_unique ON public.note_drawings USING btree (note_id);

CREATE UNIQUE INDEX notes_id_user_id_key ON public.notes USING btree (id, user_id);

CREATE UNIQUE INDEX notes_usage_reservation_unique ON public.notes USING btree (usage_reservation_id) WHERE (usage_reservation_id IS NOT NULL);

CREATE INDEX notification_delivery_attempts_queue_idx ON public.notification_delivery_attempts USING btree (queue_id, started_at DESC);

CREATE INDEX notification_queue_due_claim_idx ON public.notification_queue USING btree (next_attempt_at, scheduled_for) WHERE (status = ANY (ARRAY['pending'::text, 'retry'::text]));

CREATE INDEX notification_queue_event_version_idx ON public.notification_queue USING btree (entity_id, event_version, status) WHERE (entity_type = 'event'::text);

CREATE INDEX notification_queue_processing_lease_idx ON public.notification_queue USING btree (lease_expires_at) WHERE (status = 'processing'::text);

CREATE INDEX outreach_leads_mailable_idx ON public.outreach_leads USING btree (lead_quality_score DESC) WHERE (email_verified = true);

CREATE INDEX outreach_leads_niche_idx ON public.outreach_leads USING btree (niche) WHERE (niche IS NOT NULL);

CREATE UNIQUE INDEX outreach_sends_idempotency_idx ON public.outreach_sends USING btree (email_normalized, campaign_key, sequence_step);

CREATE INDEX outreach_sends_recent_idx ON public.outreach_sends USING btree (program, sent_at DESC) WHERE (status = 'sent'::text);

CREATE UNIQUE INDEX referral_codes_code_key ON public.referral_codes USING btree (code);

CREATE UNIQUE INDEX referrals_referred_user_id_key ON public.referrals USING btree (referred_user_id);

CREATE INDEX referrals_referrer_user_id_idx ON public.referrals USING btree (referrer_user_id);

CREATE INDEX shared_calendar_events_event_idx ON public.shared_calendar_events USING btree (event_id);

CREATE INDEX shared_calendar_invitations_calendar_idx ON public.shared_calendar_invitations USING btree (calendar_id, created_at DESC);

CREATE UNIQUE INDEX shared_calendar_invitations_pending_email_unique ON public.shared_calendar_invitations USING btree (calendar_id, invited_email) WHERE ((invited_email IS NOT NULL) AND (consumed_at IS NULL) AND (declined_at IS NULL));

CREATE UNIQUE INDEX shared_calendar_members_unique ON public.shared_calendar_members USING btree (calendar_id, user_id);

CREATE INDEX sync_runs_connection_idx ON public.sync_runs USING btree (connection_id, started_at DESC);

CREATE INDEX sync_runs_user_idx ON public.sync_runs USING btree (user_id, started_at DESC);

CREATE INDEX user_events_conference_idx ON public.user_events USING btree (user_id, conference_type) WHERE (conference_type <> 'none'::text);

CREATE INDEX user_events_recurrence_idx ON public.user_events USING btree (is_recurring, parent_event_id);

CREATE UNIQUE INDEX user_events_user_last_command_uidx ON public.user_events USING btree (user_id, last_command_id) WHERE (last_command_id IS NOT NULL);

CREATE UNIQUE INDEX user_memory_owner_category_content_unique ON public.user_memory USING btree (user_id, category, content_hash);

CREATE UNIQUE INDEX user_settings_feed_token_idx ON public.user_settings USING btree (feed_token);

CREATE INDEX user_settings_sms_sendable_idx ON public.user_settings USING btree (user_id) WHERE ((phone_verified_at IS NOT NULL) AND (sms_opt_out_at IS NULL) AND (notify_sms = true));

CREATE INDEX user_settings_user_id_idx ON public.user_settings USING btree (user_id);

CREATE INDEX wallet_accounts_user_id_idx ON public.wallet_accounts USING btree (user_id);

CREATE VIEW public."stripe_user_orders" WITH (security_invoker=true) AS  SELECT c.customer_id,
    o.id AS order_id,
    o.checkout_session_id,
    o.payment_intent_id,
    o.amount_subtotal,
    o.amount_total,
    o.currency,
    o.payment_status,
    o.status AS order_status,
    o.created_at AS order_date
   FROM (stripe_customers c
     LEFT JOIN stripe_orders o ON ((c.customer_id = o.customer_id)))
  WHERE ((c.user_id = auth.uid()) AND (c.deleted_at IS NULL) AND (o.deleted_at IS NULL));

CREATE VIEW public."stripe_user_subscriptions" WITH (security_invoker=true) AS  SELECT c.customer_id,
    s.subscription_id,
    s.status AS subscription_status,
    s.price_id,
    s.current_period_start,
    s.current_period_end,
    s.cancel_at_period_end,
    s.payment_method_brand,
    s.payment_method_last4
   FROM (stripe_customers c
     LEFT JOIN stripe_subscriptions s ON ((c.customer_id = s.customer_id)))
  WHERE ((c.user_id = auth.uid()) AND (c.deleted_at IS NULL) AND (s.deleted_at IS NULL));

CREATE POLICY "a2a_inbound_requests_ack_own" ON public."a2a_inbound_requests" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "a2a_inbound_requests_own" ON public."a2a_inbound_requests" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "a2a_outbound_tasks_own" ON public."a2a_outbound_tasks" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "users_own_agent_booking_candidates" ON public."agent_booking_candidates" AS PERMISSIVE FOR ALL TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM agent_booking_negotiations n
  WHERE ((n.id = agent_booking_candidates.negotiation_id) AND (n.owner_user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM agent_booking_negotiations n
  WHERE ((n.id = agent_booking_candidates.negotiation_id) AND (n.owner_user_id = auth.uid())))));

CREATE POLICY "users_own_agent_booking_messages" ON public."agent_booking_messages" AS PERMISSIVE FOR ALL TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM agent_booking_negotiations n
  WHERE ((n.id = agent_booking_messages.negotiation_id) AND (n.owner_user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM agent_booking_negotiations n
  WHERE ((n.id = agent_booking_messages.negotiation_id) AND (n.owner_user_id = auth.uid())))));

CREATE POLICY "users_own_agent_booking_negotiations" ON public."agent_booking_negotiations" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = owner_user_id)) WITH CHECK ((auth.uid() = owner_user_id));

CREATE POLICY "agent_messages_insert" ON public."agent_messages" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((from_agent_id IN ( SELECT agent_profiles.id
   FROM agent_profiles
  WHERE (agent_profiles.user_id = auth.uid()))));

CREATE POLICY "agent_messages_read" ON public."agent_messages" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((from_agent_id IN ( SELECT agent_profiles.id
   FROM agent_profiles
  WHERE (agent_profiles.user_id = auth.uid()))) OR (to_agent_id IN ( SELECT agent_profiles.id
   FROM agent_profiles
  WHERE (agent_profiles.user_id = auth.uid())))));

CREATE POLICY "agent_messages_update" ON public."agent_messages" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((to_agent_id IN ( SELECT agent_profiles.id
   FROM agent_profiles
  WHERE (agent_profiles.user_id = auth.uid()))));

CREATE POLICY "agent_negotiations_insert" ON public."agent_negotiations" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((initiator_agent_id IN ( SELECT agent_profiles.id
   FROM agent_profiles
  WHERE (agent_profiles.user_id = auth.uid()))));

CREATE POLICY "agent_negotiations_read" ON public."agent_negotiations" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((initiator_agent_id IN ( SELECT agent_profiles.id
   FROM agent_profiles
  WHERE (agent_profiles.user_id = auth.uid()))) OR (responder_agent_id IN ( SELECT agent_profiles.id
   FROM agent_profiles
  WHERE (agent_profiles.user_id = auth.uid())))));

CREATE POLICY "agent_negotiations_update" ON public."agent_negotiations" AS PERMISSIVE FOR UPDATE TO PUBLIC USING (((initiator_agent_id IN ( SELECT agent_profiles.id
   FROM agent_profiles
  WHERE (agent_profiles.user_id = auth.uid()))) OR (responder_agent_id IN ( SELECT agent_profiles.id
   FROM agent_profiles
  WHERE (agent_profiles.user_id = auth.uid())))));

CREATE POLICY "agent_profiles_own" ON public."agent_profiles" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "agent_profiles_read" ON public."agent_profiles" AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);

CREATE POLICY "agent_suggestions_delete" ON public."agent_suggestions" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "agent_suggestions_insert" ON public."agent_suggestions" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "agent_suggestions_select" ON public."agent_suggestions" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "agent_suggestions_update" ON public."agent_suggestions" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "users_own_api_keys" ON public."api_keys" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "assistant_clarification_contracts_own" ON public."assistant_clarification_contracts" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "users_own_messages" ON public."assistant_messages" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users access own audit events" ON public."audit_events" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "automation_run_steps_own" ON public."automation_run_steps" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "automation_runs_own" ON public."automation_runs" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "automations_delete_own" ON public."automations" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "automations_insert_own" ON public."automations" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "automations_select_own" ON public."automations" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "automations_update_own" ON public."automations" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "billing_price_catalog_read" ON public."billing_price_catalog" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((active = true));

CREATE POLICY "billing_provider_subscriptions_read_own" ON public."billing_provider_subscriptions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((auth.uid() = user_id));

CREATE POLICY "users_read_own_booking_audit_events" ON public."booking_audit_events" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((EXISTS ( SELECT 1
   FROM bookings b
  WHERE ((b.id = booking_audit_events.booking_id) AND (b.owner_user_id = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM agent_booking_negotiations n
  WHERE ((n.id = booking_audit_events.negotiation_id) AND (n.owner_user_id = auth.uid()))))));

CREATE POLICY "owners read booking reservations" ON public."booking_link_reservations" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM booking_links l
  WHERE ((l.id = booking_link_reservations.booking_link_id) AND (l.owner_user_id = auth.uid())))));

CREATE POLICY "owners manage booking links" ON public."booking_links" AS PERMISSIVE FOR ALL TO "authenticated" USING ((owner_user_id = auth.uid())) WITH CHECK ((owner_user_id = auth.uid()));

CREATE POLICY "users_own_booking_locks" ON public."booking_locks" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = owner_user_id)) WITH CHECK ((auth.uid() = owner_user_id));

CREATE POLICY "users_own_bookings" ON public."bookings" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = owner_user_id)) WITH CHECK ((auth.uid() = owner_user_id));

CREATE POLICY "calendar_event_invitations_participants_read" ON public."calendar_event_invitations" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((auth.uid() = sender_user_id) OR (auth.uid() = recipient_user_id)));

CREATE POLICY "calendar_event_participants_participants_read" ON public."calendar_event_participants" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((auth.uid() = sender_user_id) OR (auth.uid() = recipient_user_id)));

CREATE POLICY "Users access own integrations" ON public."calendar_integrations" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "calendar_invitation_negotiation_jobs_participants_read" ON public."calendar_invitation_negotiation_jobs" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((auth.uid() = sender_user_id) OR (auth.uid() = recipient_user_id)));

CREATE POLICY "calendar_subscription_events_user_policy" ON public."calendar_subscription_events" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "calendar_subscriptions_user_policy" ON public."calendar_subscriptions" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "claw_identities_own" ON public."claw_agent_identities" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "claw_pairs_select_own" ON public."claw_agent_pairs" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "claw_pairs_update_own" ON public."claw_agent_pairs" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "claw_messages_select_own" ON public."claw_messages" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "claw_revocations_own" ON public."claw_revocations" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "contact_connection_requests_participants_read" ON public."contact_connection_requests" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((auth.uid() = requester_user_id) OR (auth.uid() = recipient_user_id)));

CREATE POLICY "contact_connections_participants_read" ON public."contact_connections" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((auth.uid() = user_a_id) OR (auth.uid() = user_b_id)));

CREATE POLICY "Owners read their pairing tokens" ON public."contact_pairing_tokens" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Users can manage their own contacts" ON public."contacts" AS PERMISSIVE FOR ALL TO PUBLIC USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

CREATE POLICY "own_course_colors" ON public."course_color_preferences" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "crypto_payments_read_own" ON public."crypto_payments" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((auth.uid() = user_id));

CREATE POLICY "entitlement_decisions_user_read_own" ON public."entitlement_decisions" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "event_commands_owner" ON public."event_commands" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "event_commands_owner_insert" ON public."event_commands" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "event_commands_owner_update" ON public."event_commands" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "event_comments_user" ON public."event_comments" AS PERMISSIVE FOR ALL TO PUBLIC USING ((user_id = auth.uid()));

CREATE POLICY "Users access own event links" ON public."event_links" AS PERMISSIVE FOR ALL TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM user_events ue
  WHERE ((ue.id = event_links.user_event_id) AND (ue.user_id = auth.uid())))));

CREATE POLICY "event_provider_operations_owner" ON public."event_provider_operations" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "event_provider_operations_owner_insert" ON public."event_provider_operations" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "event_provider_operations_owner_update" ON public."event_provider_operations" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "event_reminder_rules_owner_read" ON public."event_reminder_rules" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Users can delete own event reminders" ON public."event_reminders" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM user_events
  WHERE ((user_events.id = event_reminders.event_id) AND (user_events.user_id = auth.uid())))));

CREATE POLICY "Users can insert own event reminders" ON public."event_reminders" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM user_events
  WHERE ((user_events.id = event_reminders.event_id) AND (user_events.user_id = auth.uid())))));

CREATE POLICY "Users can update own event reminders" ON public."event_reminders" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM user_events
  WHERE ((user_events.id = event_reminders.event_id) AND (user_events.user_id = auth.uid())))));

CREATE POLICY "Users can view own event reminders" ON public."event_reminders" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM user_events
  WHERE ((user_events.id = event_reminders.event_id) AND (user_events.user_id = auth.uid())))));

CREATE POLICY "event_replicas_owner" ON public."event_replicas" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "event_replicas_owner_insert" ON public."event_replicas" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "event_replicas_owner_update" ON public."event_replicas" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users access own external calendars" ON public."external_calendars" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users access own external events" ON public."external_events" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "feature_policy_read_auth" ON public."feature_policy" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);

CREATE POLICY "feature_usage_user_read_own" ON public."feature_usage_ledger" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "feature_usage_reservations_read_own" ON public."feature_usage_reservations" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((auth.uid() = user_id));

CREATE POLICY "feature_weekly_usage_read_own" ON public."feature_weekly_usage" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((auth.uid() = user_id));

CREATE POLICY "inbox_messages_delete" ON public."inbox_messages" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "inbox_messages_insert" ON public."inbox_messages" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "inbox_messages_select" ON public."inbox_messages" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "inbox_messages_update" ON public."inbox_messages" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "mcp_connections_delete_own" ON public."mcp_connections" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "mcp_connections_insert_own" ON public."mcp_connections" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "mcp_connections_select_own" ON public."mcp_connections" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "mcp_connections_update_own" ON public."mcp_connections" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "users_own_meeting_action_items" ON public."meeting_action_items" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "meeting_artifact_jobs_read_own" ON public."meeting_artifact_jobs" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((auth.uid() = user_id));

CREATE POLICY "meeting_audio_segment_jobs_read_own" ON public."meeting_audio_segment_jobs" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((auth.uid() = user_id));

CREATE POLICY "users_own_meeting_provider_bridge_status" ON public."meeting_provider_bridge_status" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "users_own_meeting_recommendations" ON public."meeting_recommendations" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "meeting_requests_insert" ON public."meeting_requests" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "meeting_requests_select" ON public."meeting_requests" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "meeting_requests_update" ON public."meeting_requests" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "users_own_meeting_sessions" ON public."meeting_sessions" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "users_own_meeting_summaries" ON public."meeting_summaries" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "users_own_meeting_transcript_segments" ON public."meeting_transcript_segments" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "note_drawings_delete_own" ON public."note_drawings" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "note_drawings_insert_own" ON public."note_drawings" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "note_drawings_select_own" ON public."note_drawings" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "note_drawings_update_own" ON public."note_drawings" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "note_revisions_delete_own" ON public."note_revisions" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "note_revisions_insert_own" ON public."note_revisions" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "note_revisions_select_own" ON public."note_revisions" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "notes_delete_own" ON public."notes" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "notes_insert_own" ON public."notes" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "notes_select_own" ON public."notes" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "notes_update_own" ON public."notes" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "notification_delivery_attempts_owner_read" ON public."notification_delivery_attempts" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM notification_queue q
  WHERE ((q.id = notification_delivery_attempts.queue_id) AND (q.user_id = auth.uid())))));

CREATE POLICY "users_read_own_notification_delivery_logs" ON public."notification_delivery_logs" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM notification_queue q
  WHERE ((q.id = notification_delivery_logs.queue_id) AND (q.user_id = auth.uid())))));

CREATE POLICY "users_mark_own_in_app_notification_read" ON public."notification_queue" AS PERMISSIVE FOR UPDATE TO PUBLIC USING (((auth.uid() = user_id) AND (channel = 'in_app'::text))) WITH CHECK (((auth.uid() = user_id) AND (channel = 'in_app'::text) AND (status = 'read'::text)));

CREATE POLICY "users_read_own_notification_queue" ON public."notification_queue" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "users_own_notification_subscriptions" ON public."notification_subscriptions" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can insert own onboarding responses" ON public."onboarding_responses" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can read own onboarding responses" ON public."onboarding_responses" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "referral_codes_select_own" ON public."referral_codes" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((user_id = auth.uid()));

CREATE POLICY "referrals_select_own" ON public."referrals" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((referrer_user_id = auth.uid()));

CREATE POLICY "Users can insert their own sent emails" ON public."sent_emails" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can view their own sent emails" ON public."sent_emails" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "shared_calendar_events_delete" ON public."shared_calendar_events" AS PERMISSIVE FOR DELETE TO PUBLIC USING (((EXISTS ( SELECT 1
   FROM user_events ue
  WHERE ((ue.id = shared_calendar_events.event_id) AND (ue.user_id = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM shared_calendar_members scm
  WHERE ((scm.calendar_id = shared_calendar_events.calendar_id) AND (scm.user_id = auth.uid()) AND (scm.accepted_at IS NOT NULL) AND (scm.role = ANY (ARRAY['owner'::text, 'editor'::text])))))));

CREATE POLICY "shared_calendar_events_insert" ON public."shared_calendar_events" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK (can_link_event_to_shared_calendar(event_id, calendar_id, auth.uid()));

CREATE POLICY "shared_calendar_events_read" ON public."shared_calendar_events" AS PERMISSIVE FOR SELECT TO PUBLIC USING (is_shared_calendar_member(auth.uid(), calendar_id));

CREATE POLICY "shared_calendar_invitations_owner_read" ON public."shared_calendar_invitations" AS PERMISSIVE FOR SELECT TO PUBLIC USING (is_shared_calendar_owner(auth.uid(), calendar_id));

CREATE POLICY "shared_calendar_members_owner" ON public."shared_calendar_members" AS PERMISSIVE FOR ALL TO PUBLIC USING (is_shared_calendar_owner(auth.uid(), calendar_id));

CREATE POLICY "shared_calendar_members_self" ON public."shared_calendar_members" AS PERMISSIVE FOR ALL TO PUBLIC USING ((user_id = auth.uid()));

CREATE POLICY "shared_calendars_member_read" ON public."shared_calendars" AS PERMISSIVE FOR SELECT TO PUBLIC USING (is_shared_calendar_member(auth.uid(), id));

CREATE POLICY "shared_calendars_owner" ON public."shared_calendars" AS PERMISSIVE FOR ALL TO PUBLIC USING ((owner_id = auth.uid()));

CREATE POLICY "Users can view their own customer data" ON public."stripe_customers" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((user_id = auth.uid()) AND (deleted_at IS NULL)));

CREATE POLICY "Users can view their own order data" ON public."stripe_orders" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((customer_id IN ( SELECT stripe_customers.customer_id
   FROM stripe_customers
  WHERE ((stripe_customers.user_id = auth.uid()) AND (stripe_customers.deleted_at IS NULL)))) AND (deleted_at IS NULL)));

CREATE POLICY "Users can view their own subscription data" ON public."stripe_subscriptions" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((customer_id IN ( SELECT stripe_customers.customer_id
   FROM stripe_customers
  WHERE ((stripe_customers.user_id = auth.uid()) AND (stripe_customers.deleted_at IS NULL)))) AND (deleted_at IS NULL)));

CREATE POLICY "own_courses" ON public."study_courses" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "own_sessions" ON public."study_sessions" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Users access own sync runs" ON public."sync_runs" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "task_blocks_delete_own" ON public."task_blocks" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "task_blocks_insert_own" ON public."task_blocks" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "task_blocks_select_own" ON public."task_blocks" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "task_blocks_update_own" ON public."task_blocks" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "tasks_delete_own" ON public."tasks" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "tasks_insert_own" ON public."tasks" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "tasks_select_own" ON public."tasks" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "tasks_update_own" ON public."tasks" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "trust_config_own" ON public."trust_config" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users insert own background" ON public."user_appearance" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users read own background" ON public."user_appearance" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((auth.uid() = user_id));

CREATE POLICY "Users update own background" ON public."user_appearance" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "user_events_delete_accessible" ON public."user_events" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((((auth.uid() = user_id) AND (shared_calendar_id IS NULL)) OR ((shared_calendar_id IS NOT NULL) AND is_shared_calendar_editor(auth.uid(), shared_calendar_id))));

CREATE POLICY "user_events_insert_accessible" ON public."user_events" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK (((auth.uid() = user_id) AND ((shared_calendar_id IS NULL) OR is_shared_calendar_editor(auth.uid(), shared_calendar_id))));

CREATE POLICY "user_events_select_accessible" ON public."user_events" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((auth.uid() = user_id) OR ((shared_calendar_id IS NOT NULL) AND (shared_calendar_id IN ( SELECT shared_calendar_members.calendar_id
   FROM shared_calendar_members
  WHERE ((shared_calendar_members.user_id = auth.uid()) AND (shared_calendar_members.accepted_at IS NOT NULL))))) OR (EXISTS ( SELECT 1
   FROM shared_calendar_events sce
  WHERE ((sce.event_id = user_events.id) AND is_shared_calendar_member(auth.uid(), sce.calendar_id))))));

CREATE POLICY "user_events_update_accessible" ON public."user_events" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((((auth.uid() = user_id) AND (shared_calendar_id IS NULL)) OR ((shared_calendar_id IS NOT NULL) AND is_shared_calendar_editor(auth.uid(), shared_calendar_id)))) WITH CHECK ((((auth.uid() = user_id) AND (shared_calendar_id IS NULL)) OR ((shared_calendar_id IS NOT NULL) AND is_shared_calendar_editor(auth.uid(), shared_calendar_id))));

CREATE POLICY "own_memory" ON public."user_memory" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Users can manage their own rules" ON public."user_rules" AS PERMISSIVE FOR ALL TO PUBLIC USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

CREATE POLICY "Users can insert own settings" ON public."user_settings" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can update own settings" ON public."user_settings" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own settings" ON public."user_settings" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((auth.uid() = user_id));

CREATE POLICY "users_own_settings" ON public."user_settings" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "users_view_own_wallets" ON public."wallet_accounts" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "workflow_dispatch_jobs_delete_own" ON public."workflow_dispatch_jobs" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "workflow_dispatch_jobs_insert_own" ON public."workflow_dispatch_jobs" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "workflow_dispatch_jobs_own" ON public."workflow_dispatch_jobs" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "workflow_dispatch_jobs_update_own" ON public."workflow_dispatch_jobs" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "workflow_steps_own" ON public."workflow_steps" AS PERMISSIVE FOR ALL TO PUBLIC USING ((workflow_id IN ( SELECT workflows.id
   FROM workflows
  WHERE (workflows.user_id = auth.uid())))) WITH CHECK ((workflow_id IN ( SELECT workflows.id
   FROM workflows
  WHERE (workflows.user_id = auth.uid()))));

CREATE POLICY "workflows_own" ON public."workflows" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "youtube_summary_job_items_own" ON public."youtube_summary_job_items" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "youtube_summary_jobs_own" ON public."youtube_summary_jobs" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE TRIGGER trg_agent_booking_negotiations_updated_at BEFORE UPDATE ON public.agent_booking_negotiations FOR EACH ROW EXECUTE FUNCTION update_agent_booking_negotiations_updated_at();

CREATE TRIGGER trg_protect_billing_purchase_attempt_start BEFORE INSERT OR UPDATE ON public.billing_purchase_claims FOR EACH ROW EXECUTE FUNCTION protect_billing_purchase_attempt_start();

CREATE TRIGGER trg_booking_locks_updated_at BEFORE UPDATE ON public.booking_locks FOR EACH ROW EXECUTE FUNCTION update_booking_locks_updated_at();

CREATE TRIGGER trg_bookings_updated_at BEFORE UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION update_bookings_updated_at();

CREATE TRIGGER calendar_event_invitations_ensure_response_token BEFORE INSERT ON public.calendar_event_invitations FOR EACH ROW EXECUTE FUNCTION ensure_calendar_invitation_response_token();

CREATE TRIGGER calendar_integrations_preferences_guard AFTER UPDATE OF provider, status ON public.calendar_integrations FOR EACH ROW EXECUTE FUNCTION clear_inactive_calendar_preferences();

CREATE TRIGGER calendar_integrations_preferences_serialize BEFORE UPDATE OF provider, status ON public.calendar_integrations FOR EACH STATEMENT EXECUTE FUNCTION serialize_calendar_preference_writes();

CREATE TRIGGER trg_calendar_subscription_events_updated_at BEFORE UPDATE ON public.calendar_subscription_events FOR EACH ROW EXECUTE FUNCTION update_calendar_subscription_events_updated_at();

CREATE TRIGGER trg_calendar_subscriptions_updated_at BEFORE UPDATE ON public.calendar_subscriptions FOR EACH ROW EXECUTE FUNCTION update_calendar_subscriptions_updated_at();

CREATE TRIGGER contact_connections_cancel_calendar_copies_on_delete BEFORE DELETE ON public.contact_connections FOR EACH ROW EXECUTE FUNCTION cancel_calendar_invitation_copies_for_deleted_connection();

CREATE TRIGGER contact_connections_cancel_calendar_invitations AFTER UPDATE OF status ON public.contact_connections FOR EACH ROW EXECUTE FUNCTION cancel_calendar_invitations_for_revoked_connection();

CREATE TRIGGER contacts_sync_connection_request AFTER DELETE OR UPDATE OF email ON public.contacts FOR EACH ROW EXECUTE FUNCTION sync_contact_connection_request();

CREATE TRIGGER external_calendars_preferences_guard BEFORE INSERT OR UPDATE OF connection_id, sync_enabled, is_write_default, use_for_availability, is_read_only ON public.external_calendars FOR EACH ROW EXECUTE FUNCTION enforce_external_calendar_preferences();

CREATE TRIGGER external_calendars_preferences_serialize BEFORE UPDATE OF sync_enabled, is_write_default, use_for_availability ON public.external_calendars FOR EACH STATEMENT EXECUTE FUNCTION serialize_calendar_preference_writes();

CREATE TRIGGER trg_meeting_action_items_updated_at BEFORE UPDATE ON public.meeting_action_items FOR EACH ROW EXECUTE FUNCTION update_meeting_action_items_updated_at();

CREATE TRIGGER trg_meeting_provider_bridge_status_updated_at BEFORE UPDATE ON public.meeting_provider_bridge_status FOR EACH ROW EXECUTE FUNCTION update_meeting_provider_bridge_status_updated_at();

CREATE TRIGGER trg_meeting_sessions_updated_at BEFORE UPDATE ON public.meeting_sessions FOR EACH ROW EXECUTE FUNCTION update_meeting_sessions_updated_at();

CREATE TRIGGER trg_protect_meeting_usage_binding BEFORE DELETE OR UPDATE OF usage_reservation_id, recording_quota_exempt_reason ON public.meeting_sessions FOR EACH ROW EXECUTE FUNCTION protect_bound_weekly_usage_resource();

CREATE TRIGGER trg_reserve_recorded_meeting_usage BEFORE INSERT OR UPDATE OF status ON public.meeting_sessions FOR EACH ROW EXECUTE FUNCTION reserve_recorded_meeting_usage();

CREATE TRIGGER trg_meeting_summaries_updated_at BEFORE UPDATE ON public.meeting_summaries FOR EACH ROW EXECUTE FUNCTION update_meeting_summaries_updated_at();

CREATE TRIGGER trg_note_drawings_ownership BEFORE INSERT OR UPDATE OF note_id, user_id ON public.note_drawings FOR EACH ROW EXECUTE FUNCTION enforce_note_drawing_ownership();

CREATE TRIGGER trg_note_drawings_updated_at BEFORE UPDATE ON public.note_drawings FOR EACH ROW EXECUTE FUNCTION update_note_updated_at();

CREATE TRIGGER trg_notes_link_ownership BEFORE INSERT OR UPDATE OF user_id, course_id, meeting_id ON public.notes FOR EACH ROW EXECUTE FUNCTION enforce_note_link_ownership();

CREATE TRIGGER trg_notes_updated_at BEFORE UPDATE ON public.notes FOR EACH ROW EXECUTE FUNCTION update_note_updated_at();

CREATE TRIGGER trg_protect_note_usage_binding BEFORE DELETE OR UPDATE OF usage_reservation_id ON public.notes FOR EACH ROW EXECUTE FUNCTION protect_bound_weekly_usage_resource();

CREATE TRIGGER trg_reserve_note_creation_usage BEFORE INSERT ON public.notes FOR EACH ROW EXECUTE FUNCTION reserve_note_creation_usage();

CREATE TRIGGER trg_notification_queue_updated_at BEFORE UPDATE ON public.notification_queue FOR EACH ROW EXECUTE FUNCTION update_notification_queue_updated_at();

CREATE TRIGGER trg_notification_subscriptions_updated_at BEFORE UPDATE ON public.notification_subscriptions FOR EACH ROW EXECUTE FUNCTION update_notification_subscriptions_updated_at();

CREATE TRIGGER trg_invalidate_event_notification_jobs AFTER DELETE OR UPDATE OF status, start_time, reminder_schedule, version ON public.user_events FOR EACH ROW EXECUTE FUNCTION invalidate_event_notification_jobs();

CREATE TRIGGER user_events_cancel_calendar_invitations BEFORE DELETE OR UPDATE OF status ON public.user_events FOR EACH ROW EXECUTE FUNCTION cancel_calendar_invitations_for_deleted_event();

CREATE TRIGGER user_memory_content_hash_trigger BEFORE INSERT OR UPDATE OF content, category ON public.user_memory FOR EACH ROW EXECUTE FUNCTION set_user_memory_content_hash();

CREATE TRIGGER trg_protect_user_billing_authority BEFORE INSERT OR UPDATE ON public.user_settings FOR EACH ROW EXECUTE FUNCTION protect_user_billing_authority();

CREATE TRIGGER trg_user_settings_updated_at BEFORE UPDATE ON public.user_settings FOR EACH ROW EXECUTE FUNCTION update_user_settings_updated_at();

CREATE TRIGGER user_settings_reset_phone_verification BEFORE UPDATE OF phone_number ON public.user_settings FOR EACH ROW EXECUTE FUNCTION reset_phone_verification_on_change();

CREATE TRIGGER trg_workflow_dispatch_jobs_updated_at BEFORE UPDATE ON public.workflow_dispatch_jobs FOR EACH ROW EXECUTE FUNCTION update_workflow_dispatch_jobs_updated_at();

ALTER TABLE public."a2a_inbound_requests" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."a2a_outbound_tasks" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_booking_candidates" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_booking_messages" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_booking_negotiations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_messages" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_negotiations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_profiles" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_suggestions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."api_keys" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."assistant_clarification_contracts" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."assistant_messages" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."audit_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."automation_run_steps" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."automation_runs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."automations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."billing_price_catalog" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."billing_provider_subscriptions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."billing_purchase_claim_operator_audit" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."billing_purchase_claims" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."billing_webhook_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."booking_audit_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."booking_link_reservations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."booking_links" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."booking_locks" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."bookings" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."calendar_event_invitations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."calendar_event_participants" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."calendar_integrations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."calendar_invitation_negotiation_jobs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."calendar_subscription_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."calendar_subscriptions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."campaign_email_recipients" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."campaign_offers" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."claw_agent_identities" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."claw_agent_pairs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."claw_agent_secrets" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."claw_messages" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."claw_request_nonces" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."claw_revocations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."contact_connection_requests" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."contact_connections" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."contact_lookup_rate_limits" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."contact_messages" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."contact_pairing_tokens" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."contacts" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."course_color_preferences" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."crypto_payments" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."email_suppressions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."enterprise_bookings" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."entitlement_decisions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."event_commands" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."event_comments" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."event_links" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."event_provider_operations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."event_reminder_rules" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."event_reminders" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."event_replicas" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."external_calendars" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."external_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."feature_policy" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."feature_usage_ledger" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."feature_usage_reservations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."feature_weekly_usage" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."guest_sessions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."inbox_messages" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."invitation_response_rate_limit_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."mcp_connection_secrets" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."mcp_connections" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."meeting_action_items" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."meeting_artifact_jobs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."meeting_audio_segment_jobs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."meeting_provider_bridge_status" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."meeting_recommendations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."meeting_requests" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."meeting_sessions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."meeting_summaries" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."meeting_transcript_segments" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."native_oauth_states" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."note_drawings" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."note_revisions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."notes" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."notification_delivery_attempts" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."notification_delivery_logs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."notification_queue" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."notification_scheduler_heartbeats" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."notification_subscriptions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."onboarding_responses" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."outreach_leads" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."outreach_sends" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."provider_operation_scheduler_heartbeats" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."referral_codes" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."referrals" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."reminder_migration_diagnostics" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."sent_emails" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."shared_calendar_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."shared_calendar_invitations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."shared_calendar_members" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."shared_calendars" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."stripe_customers" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."stripe_orders" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."stripe_subscriptions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."study_courses" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."study_sessions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."sync_runs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."task_blocks" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."tasks" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."trust_config" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."user_appearance" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."user_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."user_memory" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."user_rules" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."user_settings" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."wallet_accounts" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."workflow_dispatch_jobs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."workflow_steps" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."workflows" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."youtube_summary_job_items" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."youtube_summary_jobs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."a2a_inbound_requests" OWNER TO "postgres";

REVOKE ALL ON TABLE public."a2a_inbound_requests" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."a2a_outbound_tasks" OWNER TO "postgres";

REVOKE ALL ON TABLE public."a2a_outbound_tasks" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."agent_booking_candidates" OWNER TO "postgres";

REVOKE ALL ON TABLE public."agent_booking_candidates" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."agent_booking_messages" OWNER TO "postgres";

REVOKE ALL ON TABLE public."agent_booking_messages" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."agent_booking_messages_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."agent_booking_messages_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."agent_booking_negotiations" OWNER TO "postgres";

REVOKE ALL ON TABLE public."agent_booking_negotiations" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."agent_messages" OWNER TO "postgres";

REVOKE ALL ON TABLE public."agent_messages" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."agent_negotiations" OWNER TO "postgres";

REVOKE ALL ON TABLE public."agent_negotiations" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."agent_profiles" OWNER TO "postgres";

REVOKE ALL ON TABLE public."agent_profiles" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."agent_suggestions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."agent_suggestions" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."api_keys" OWNER TO "postgres";

REVOKE ALL ON TABLE public."api_keys" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."assistant_clarification_contracts" OWNER TO "postgres";

REVOKE ALL ON TABLE public."assistant_clarification_contracts" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."assistant_messages" OWNER TO "postgres";

REVOKE ALL ON TABLE public."assistant_messages" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."audit_events" OWNER TO "postgres";

REVOKE ALL ON TABLE public."audit_events" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."automation_run_steps" OWNER TO "postgres";

REVOKE ALL ON TABLE public."automation_run_steps" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."automation_runs" OWNER TO "postgres";

REVOKE ALL ON TABLE public."automation_runs" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."automations" OWNER TO "postgres";

REVOKE ALL ON TABLE public."automations" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."billing_price_catalog" OWNER TO "postgres";

REVOKE ALL ON TABLE public."billing_price_catalog" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."billing_provider_subscriptions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."billing_provider_subscriptions" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."billing_purchase_claim_operator_audit" OWNER TO "postgres";

REVOKE ALL ON TABLE public."billing_purchase_claim_operator_audit" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."billing_purchase_claim_operator_audit_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."billing_purchase_claim_operator_audit_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."billing_purchase_claims" OWNER TO "postgres";

REVOKE ALL ON TABLE public."billing_purchase_claims" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."billing_webhook_events" OWNER TO "postgres";

REVOKE ALL ON TABLE public."billing_webhook_events" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."booking_audit_events" OWNER TO "postgres";

REVOKE ALL ON TABLE public."booking_audit_events" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."booking_audit_events_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."booking_audit_events_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."booking_link_reservations" OWNER TO "postgres";

REVOKE ALL ON TABLE public."booking_link_reservations" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."booking_links" OWNER TO "postgres";

REVOKE ALL ON TABLE public."booking_links" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."booking_locks" OWNER TO "postgres";

REVOKE ALL ON TABLE public."booking_locks" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."bookings" OWNER TO "postgres";

REVOKE ALL ON TABLE public."bookings" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."calendar_event_invitations" OWNER TO "postgres";

REVOKE ALL ON TABLE public."calendar_event_invitations" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."calendar_event_participants" OWNER TO "postgres";

REVOKE ALL ON TABLE public."calendar_event_participants" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."calendar_integrations" OWNER TO "postgres";

REVOKE ALL ON TABLE public."calendar_integrations" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."calendar_invitation_negotiation_jobs" OWNER TO "postgres";

REVOKE ALL ON TABLE public."calendar_invitation_negotiation_jobs" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."calendar_subscription_events" OWNER TO "postgres";

REVOKE ALL ON TABLE public."calendar_subscription_events" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."calendar_subscriptions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."calendar_subscriptions" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."campaign_email_recipients" OWNER TO "postgres";

REVOKE ALL ON TABLE public."campaign_email_recipients" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."campaign_offers" OWNER TO "postgres";

REVOKE ALL ON TABLE public."campaign_offers" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."claw_agent_identities" OWNER TO "postgres";

REVOKE ALL ON TABLE public."claw_agent_identities" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."claw_agent_pairs" OWNER TO "postgres";

REVOKE ALL ON TABLE public."claw_agent_pairs" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."claw_agent_secrets" OWNER TO "postgres";

REVOKE ALL ON TABLE public."claw_agent_secrets" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."claw_messages" OWNER TO "postgres";

REVOKE ALL ON TABLE public."claw_messages" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."claw_request_nonces" OWNER TO "postgres";

REVOKE ALL ON TABLE public."claw_request_nonces" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."claw_revocations" OWNER TO "postgres";

REVOKE ALL ON TABLE public."claw_revocations" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."contact_connection_requests" OWNER TO "postgres";

REVOKE ALL ON TABLE public."contact_connection_requests" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."contact_connections" OWNER TO "postgres";

REVOKE ALL ON TABLE public."contact_connections" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."contact_lookup_rate_limits" OWNER TO "postgres";

REVOKE ALL ON TABLE public."contact_lookup_rate_limits" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."contact_messages" OWNER TO "postgres";

REVOKE ALL ON TABLE public."contact_messages" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."contact_pairing_tokens" OWNER TO "postgres";

REVOKE ALL ON TABLE public."contact_pairing_tokens" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."contacts" OWNER TO "postgres";

REVOKE ALL ON TABLE public."contacts" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."course_color_preferences" OWNER TO "postgres";

REVOKE ALL ON TABLE public."course_color_preferences" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."crypto_payments" OWNER TO "postgres";

REVOKE ALL ON TABLE public."crypto_payments" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."email_suppressions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."email_suppressions" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."enterprise_bookings" OWNER TO "postgres";

REVOKE ALL ON TABLE public."enterprise_bookings" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."entitlement_decisions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."entitlement_decisions" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."event_commands" OWNER TO "postgres";

REVOKE ALL ON TABLE public."event_commands" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."event_comments" OWNER TO "postgres";

REVOKE ALL ON TABLE public."event_comments" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."event_links" OWNER TO "postgres";

REVOKE ALL ON TABLE public."event_links" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."event_provider_operations" OWNER TO "postgres";

REVOKE ALL ON TABLE public."event_provider_operations" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."event_reminder_rules" OWNER TO "postgres";

REVOKE ALL ON TABLE public."event_reminder_rules" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."event_reminders" OWNER TO "postgres";

REVOKE ALL ON TABLE public."event_reminders" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."event_replicas" OWNER TO "postgres";

REVOKE ALL ON TABLE public."event_replicas" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."external_calendars" OWNER TO "postgres";

REVOKE ALL ON TABLE public."external_calendars" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."external_events" OWNER TO "postgres";

REVOKE ALL ON TABLE public."external_events" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."feature_policy" OWNER TO "postgres";

REVOKE ALL ON TABLE public."feature_policy" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."feature_usage_ledger" OWNER TO "postgres";

REVOKE ALL ON TABLE public."feature_usage_ledger" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."feature_usage_reservations" OWNER TO "postgres";

REVOKE ALL ON TABLE public."feature_usage_reservations" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."feature_weekly_usage" OWNER TO "postgres";

REVOKE ALL ON TABLE public."feature_weekly_usage" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."guest_sessions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."guest_sessions" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."inbox_messages" OWNER TO "postgres";

REVOKE ALL ON TABLE public."inbox_messages" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."invitation_response_rate_limit_events" OWNER TO "postgres";

REVOKE ALL ON TABLE public."invitation_response_rate_limit_events" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."invitation_response_rate_limit_events_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."invitation_response_rate_limit_events_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."mcp_connection_secrets" OWNER TO "postgres";

REVOKE ALL ON TABLE public."mcp_connection_secrets" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."mcp_connections" OWNER TO "postgres";

REVOKE ALL ON TABLE public."mcp_connections" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."meeting_action_items" OWNER TO "postgres";

REVOKE ALL ON TABLE public."meeting_action_items" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."meeting_artifact_jobs" OWNER TO "postgres";

REVOKE ALL ON TABLE public."meeting_artifact_jobs" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."meeting_audio_segment_jobs" OWNER TO "postgres";

REVOKE ALL ON TABLE public."meeting_audio_segment_jobs" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."meeting_provider_bridge_status" OWNER TO "postgres";

REVOKE ALL ON TABLE public."meeting_provider_bridge_status" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."meeting_provider_bridge_status_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."meeting_provider_bridge_status_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."meeting_recommendations" OWNER TO "postgres";

REVOKE ALL ON TABLE public."meeting_recommendations" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."meeting_recommendations_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."meeting_recommendations_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."meeting_requests" OWNER TO "postgres";

REVOKE ALL ON TABLE public."meeting_requests" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."meeting_sessions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."meeting_sessions" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."meeting_summaries" OWNER TO "postgres";

REVOKE ALL ON TABLE public."meeting_summaries" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."meeting_transcript_segments" OWNER TO "postgres";

REVOKE ALL ON TABLE public."meeting_transcript_segments" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."meeting_transcript_segments_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."meeting_transcript_segments_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."native_oauth_states" OWNER TO "postgres";

REVOKE ALL ON TABLE public."native_oauth_states" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."note_drawings" OWNER TO "postgres";

REVOKE ALL ON TABLE public."note_drawings" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."note_revisions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."note_revisions" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."notes" OWNER TO "postgres";

REVOKE ALL ON TABLE public."notes" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."notification_delivery_attempts" OWNER TO "postgres";

REVOKE ALL ON TABLE public."notification_delivery_attempts" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."notification_delivery_attempts_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."notification_delivery_attempts_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."notification_delivery_logs" OWNER TO "postgres";

REVOKE ALL ON TABLE public."notification_delivery_logs" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."notification_delivery_logs_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."notification_delivery_logs_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."notification_queue" OWNER TO "postgres";

REVOKE ALL ON TABLE public."notification_queue" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."notification_scheduler_heartbeats" OWNER TO "postgres";

REVOKE ALL ON TABLE public."notification_scheduler_heartbeats" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."notification_subscriptions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."notification_subscriptions" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."onboarding_responses" OWNER TO "postgres";

REVOKE ALL ON TABLE public."onboarding_responses" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."outreach_leads" OWNER TO "postgres";

REVOKE ALL ON TABLE public."outreach_leads" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."outreach_sends" OWNER TO "postgres";

REVOKE ALL ON TABLE public."outreach_sends" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."provider_operation_scheduler_heartbeats" OWNER TO "postgres";

REVOKE ALL ON TABLE public."provider_operation_scheduler_heartbeats" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."referral_codes" OWNER TO "postgres";

REVOKE ALL ON TABLE public."referral_codes" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."referrals" OWNER TO "postgres";

REVOKE ALL ON TABLE public."referrals" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."reminder_migration_diagnostics" OWNER TO "postgres";

REVOKE ALL ON TABLE public."reminder_migration_diagnostics" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."sent_emails" OWNER TO "postgres";

REVOKE ALL ON TABLE public."sent_emails" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."shared_calendar_events" OWNER TO "postgres";

REVOKE ALL ON TABLE public."shared_calendar_events" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."shared_calendar_invitations" OWNER TO "postgres";

REVOKE ALL ON TABLE public."shared_calendar_invitations" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."shared_calendar_members" OWNER TO "postgres";

REVOKE ALL ON TABLE public."shared_calendar_members" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."shared_calendars" OWNER TO "postgres";

REVOKE ALL ON TABLE public."shared_calendars" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."stripe_customers" OWNER TO "postgres";

REVOKE ALL ON TABLE public."stripe_customers" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."stripe_customers_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."stripe_customers_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."stripe_orders" OWNER TO "postgres";

REVOKE ALL ON TABLE public."stripe_orders" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."stripe_orders_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."stripe_orders_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."stripe_subscriptions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."stripe_subscriptions" FROM PUBLIC, anon, authenticated, service_role;

ALTER SEQUENCE public."stripe_subscriptions_id_seq" OWNER TO "postgres";

REVOKE ALL ON SEQUENCE public."stripe_subscriptions_id_seq" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."stripe_user_orders" OWNER TO "postgres";

REVOKE ALL ON TABLE public."stripe_user_orders" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."stripe_user_subscriptions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."stripe_user_subscriptions" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."study_courses" OWNER TO "postgres";

REVOKE ALL ON TABLE public."study_courses" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."study_sessions" OWNER TO "postgres";

REVOKE ALL ON TABLE public."study_sessions" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."sync_runs" OWNER TO "postgres";

REVOKE ALL ON TABLE public."sync_runs" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."task_blocks" OWNER TO "postgres";

REVOKE ALL ON TABLE public."task_blocks" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."tasks" OWNER TO "postgres";

REVOKE ALL ON TABLE public."tasks" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."trust_config" OWNER TO "postgres";

REVOKE ALL ON TABLE public."trust_config" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."user_appearance" OWNER TO "postgres";

REVOKE ALL ON TABLE public."user_appearance" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."user_events" OWNER TO "postgres";

REVOKE ALL ON TABLE public."user_events" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."user_memory" OWNER TO "postgres";

REVOKE ALL ON TABLE public."user_memory" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."user_rules" OWNER TO "postgres";

REVOKE ALL ON TABLE public."user_rules" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."user_settings" OWNER TO "postgres";

REVOKE ALL ON TABLE public."user_settings" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."wallet_accounts" OWNER TO "postgres";

REVOKE ALL ON TABLE public."wallet_accounts" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."workflow_dispatch_jobs" OWNER TO "postgres";

REVOKE ALL ON TABLE public."workflow_dispatch_jobs" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."workflow_steps" OWNER TO "postgres";

REVOKE ALL ON TABLE public."workflow_steps" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."workflows" OWNER TO "postgres";

REVOKE ALL ON TABLE public."workflows" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."youtube_summary_job_items" OWNER TO "postgres";

REVOKE ALL ON TABLE public."youtube_summary_job_items" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public."youtube_summary_jobs" OWNER TO "postgres";

REVOKE ALL ON TABLE public."youtube_summary_jobs" FROM PUBLIC, anon, authenticated, service_role;

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE ON TABLE public."a2a_inbound_requests" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE ON TABLE public."a2a_inbound_requests" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."a2a_inbound_requests" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."a2a_inbound_requests" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."a2a_outbound_tasks" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."a2a_outbound_tasks" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."a2a_outbound_tasks" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."a2a_outbound_tasks" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_candidates" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_candidates" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_candidates" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_candidates" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_messages" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_messages" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_messages" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_messages" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."agent_booking_messages_id_seq" TO "anon";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."agent_booking_messages_id_seq" TO "authenticated";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."agent_booking_messages_id_seq" TO "postgres";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."agent_booking_messages_id_seq" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_negotiations" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_negotiations" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_negotiations" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_booking_negotiations" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_messages" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_messages" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_messages" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_messages" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_negotiations" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_negotiations" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_negotiations" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_negotiations" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_profiles" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_profiles" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_profiles" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_profiles" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_suggestions" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_suggestions" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_suggestions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."agent_suggestions" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."api_keys" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."api_keys" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."api_keys" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."api_keys" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."assistant_clarification_contracts" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."assistant_clarification_contracts" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."assistant_clarification_contracts" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."assistant_clarification_contracts" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."assistant_messages" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."assistant_messages" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."assistant_messages" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."assistant_messages" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."audit_events" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."audit_events" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."audit_events" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."audit_events" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automation_run_steps" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automation_run_steps" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automation_run_steps" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automation_run_steps" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automation_runs" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automation_runs" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automation_runs" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automation_runs" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automations" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automations" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automations" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."automations" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_price_catalog" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_price_catalog" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_price_catalog" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_price_catalog" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_provider_subscriptions" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_provider_subscriptions" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_provider_subscriptions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_provider_subscriptions" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_purchase_claim_operator_audit" TO "postgres";

GRANT SELECT ON TABLE public."billing_purchase_claim_operator_audit" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."billing_purchase_claim_operator_audit_id_seq" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_purchase_claims" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_purchase_claims" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_webhook_events" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_webhook_events" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_webhook_events" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."billing_webhook_events" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_audit_events" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_audit_events" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_audit_events" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_audit_events" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."booking_audit_events_id_seq" TO "anon";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."booking_audit_events_id_seq" TO "authenticated";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."booking_audit_events_id_seq" TO "postgres";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."booking_audit_events_id_seq" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_link_reservations" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_link_reservations" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_link_reservations" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_link_reservations" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_links" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_links" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_links" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_links" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_locks" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_locks" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_locks" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."booking_locks" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."bookings" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."bookings" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."bookings" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."bookings" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_event_invitations" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_event_invitations" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_event_invitations" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_event_invitations" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_event_participants" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_event_participants" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_event_participants" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_event_participants" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_integrations" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_integrations" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_integrations" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_integrations" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_invitation_negotiation_jobs" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_invitation_negotiation_jobs" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_invitation_negotiation_jobs" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_invitation_negotiation_jobs" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_subscription_events" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_subscription_events" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_subscription_events" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_subscription_events" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_subscriptions" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_subscriptions" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_subscriptions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."calendar_subscriptions" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."campaign_email_recipients" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."campaign_email_recipients" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."campaign_offers" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."campaign_offers" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_identities" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_identities" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_identities" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_identities" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_pairs" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_pairs" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_pairs" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_pairs" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_secrets" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_secrets" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_secrets" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_agent_secrets" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_messages" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_messages" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_messages" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_messages" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_request_nonces" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_request_nonces" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_request_nonces" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_request_nonces" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_revocations" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_revocations" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_revocations" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."claw_revocations" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_connection_requests" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_connection_requests" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_connection_requests" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_connection_requests" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_connections" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_connections" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_connections" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_connections" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_lookup_rate_limits" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_lookup_rate_limits" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_lookup_rate_limits" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_lookup_rate_limits" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_messages" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_messages" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_messages" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_messages" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_pairing_tokens" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_pairing_tokens" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_pairing_tokens" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contact_pairing_tokens" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contacts" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contacts" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contacts" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."contacts" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."course_color_preferences" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."course_color_preferences" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."course_color_preferences" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."course_color_preferences" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."crypto_payments" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."crypto_payments" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."crypto_payments" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."crypto_payments" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."email_suppressions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."email_suppressions" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."enterprise_bookings" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."enterprise_bookings" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."enterprise_bookings" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."enterprise_bookings" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."entitlement_decisions" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."entitlement_decisions" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."entitlement_decisions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."entitlement_decisions" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_commands" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_commands" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_commands" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_commands" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_comments" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_comments" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_comments" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_comments" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_links" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_links" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_links" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_links" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_provider_operations" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_provider_operations" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_provider_operations" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_provider_operations" TO "service_role";

GRANT MAINTAIN,REFERENCES,SELECT,TRIGGER ON TABLE public."event_reminder_rules" TO "anon";

GRANT MAINTAIN,REFERENCES,SELECT,TRIGGER ON TABLE public."event_reminder_rules" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_reminder_rules" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_reminder_rules" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_reminders" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_reminders" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_reminders" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_reminders" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_replicas" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_replicas" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_replicas" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."event_replicas" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."external_calendars" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."external_calendars" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."external_calendars" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."external_calendars" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."external_events" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."external_events" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."external_events" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."external_events" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_policy" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_policy" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_policy" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_policy" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_usage_ledger" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_usage_ledger" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_usage_ledger" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_usage_ledger" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_usage_reservations" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_usage_reservations" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_usage_reservations" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_usage_reservations" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_weekly_usage" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_weekly_usage" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_weekly_usage" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."feature_weekly_usage" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."guest_sessions" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."guest_sessions" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."guest_sessions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."guest_sessions" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."inbox_messages" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."inbox_messages" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."inbox_messages" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."inbox_messages" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."invitation_response_rate_limit_events" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."invitation_response_rate_limit_events" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."invitation_response_rate_limit_events_id_seq" TO "anon";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."invitation_response_rate_limit_events_id_seq" TO "authenticated";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."invitation_response_rate_limit_events_id_seq" TO "postgres";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."invitation_response_rate_limit_events_id_seq" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."mcp_connection_secrets" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."mcp_connection_secrets" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."mcp_connection_secrets" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."mcp_connection_secrets" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."mcp_connections" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."mcp_connections" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."mcp_connections" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."mcp_connections" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_action_items" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_action_items" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_action_items" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_action_items" TO "service_role";

GRANT MAINTAIN,REFERENCES,SELECT,TRIGGER ON TABLE public."meeting_artifact_jobs" TO "anon";

GRANT MAINTAIN,REFERENCES,SELECT,TRIGGER ON TABLE public."meeting_artifact_jobs" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_artifact_jobs" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_artifact_jobs" TO "service_role";

GRANT SELECT ON TABLE public."meeting_audio_segment_jobs" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_audio_segment_jobs" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_audio_segment_jobs" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_provider_bridge_status" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_provider_bridge_status" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_provider_bridge_status" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_provider_bridge_status" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_provider_bridge_status_id_seq" TO "anon";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_provider_bridge_status_id_seq" TO "authenticated";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_provider_bridge_status_id_seq" TO "postgres";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_provider_bridge_status_id_seq" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_recommendations" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_recommendations" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_recommendations" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_recommendations" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_recommendations_id_seq" TO "anon";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_recommendations_id_seq" TO "authenticated";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_recommendations_id_seq" TO "postgres";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_recommendations_id_seq" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_requests" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_requests" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_requests" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_requests" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_sessions" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_sessions" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_sessions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_sessions" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_summaries" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_summaries" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_summaries" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_summaries" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_transcript_segments" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_transcript_segments" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_transcript_segments" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."meeting_transcript_segments" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_transcript_segments_id_seq" TO "anon";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_transcript_segments_id_seq" TO "authenticated";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_transcript_segments_id_seq" TO "postgres";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."meeting_transcript_segments_id_seq" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."native_oauth_states" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."native_oauth_states" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."native_oauth_states" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."native_oauth_states" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."note_drawings" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."note_drawings" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."note_drawings" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."note_drawings" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."note_revisions" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."note_revisions" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."note_revisions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."note_revisions" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notes" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notes" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notes" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notes" TO "service_role";

GRANT MAINTAIN,REFERENCES,SELECT,TRIGGER ON TABLE public."notification_delivery_attempts" TO "anon";

GRANT MAINTAIN,REFERENCES,SELECT,TRIGGER ON TABLE public."notification_delivery_attempts" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_delivery_attempts" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_delivery_attempts" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."notification_delivery_attempts_id_seq" TO "anon";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."notification_delivery_attempts_id_seq" TO "authenticated";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."notification_delivery_attempts_id_seq" TO "postgres";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."notification_delivery_attempts_id_seq" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_delivery_logs" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_delivery_logs" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_delivery_logs" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_delivery_logs" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."notification_delivery_logs_id_seq" TO "anon";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."notification_delivery_logs_id_seq" TO "authenticated";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."notification_delivery_logs_id_seq" TO "postgres";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."notification_delivery_logs_id_seq" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_queue" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE ON TABLE public."notification_queue" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_queue" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_queue" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_scheduler_heartbeats" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_scheduler_heartbeats" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_subscriptions" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_subscriptions" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_subscriptions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."notification_subscriptions" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."onboarding_responses" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."onboarding_responses" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."onboarding_responses" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."onboarding_responses" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."outreach_leads" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."outreach_leads" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."outreach_leads" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."outreach_leads" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."outreach_sends" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."outreach_sends" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."outreach_sends" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."outreach_sends" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."provider_operation_scheduler_heartbeats" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."provider_operation_scheduler_heartbeats" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."referral_codes" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."referral_codes" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."referral_codes" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."referral_codes" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."referrals" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."referrals" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."referrals" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."referrals" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."reminder_migration_diagnostics" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."reminder_migration_diagnostics" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."sent_emails" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."sent_emails" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."sent_emails" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."sent_emails" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_events" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_events" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_events" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_events" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_invitations" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_invitations" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_invitations" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_invitations" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_members" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_members" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_members" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendar_members" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendars" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendars" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendars" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."shared_calendars" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_customers" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_customers" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_customers" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_customers" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_customers_id_seq" TO "anon";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_customers_id_seq" TO "authenticated";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_customers_id_seq" TO "postgres";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_customers_id_seq" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_orders" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_orders" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_orders" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_orders" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_orders_id_seq" TO "anon";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_orders_id_seq" TO "authenticated";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_orders_id_seq" TO "postgres";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_orders_id_seq" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_subscriptions" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_subscriptions" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_subscriptions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_subscriptions" TO "service_role";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_subscriptions_id_seq" TO "anon";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_subscriptions_id_seq" TO "authenticated";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_subscriptions_id_seq" TO "postgres";

GRANT SELECT,UPDATE,USAGE ON SEQUENCE public."stripe_subscriptions_id_seq" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_user_orders" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_user_orders" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_user_orders" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_user_orders" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_user_subscriptions" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_user_subscriptions" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_user_subscriptions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."stripe_user_subscriptions" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."study_courses" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."study_courses" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."study_courses" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."study_courses" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."study_sessions" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."study_sessions" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."study_sessions" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."study_sessions" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."sync_runs" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."sync_runs" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."sync_runs" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."sync_runs" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."task_blocks" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."task_blocks" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."task_blocks" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."task_blocks" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."tasks" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."tasks" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."tasks" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."tasks" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."trust_config" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."trust_config" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."trust_config" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."trust_config" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_appearance" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_appearance" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_appearance" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_appearance" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_events" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_events" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_events" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_events" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_memory" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_memory" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_memory" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_memory" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_rules" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_rules" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_rules" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_rules" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_settings" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_settings" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_settings" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."user_settings" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."wallet_accounts" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."wallet_accounts" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."wallet_accounts" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."wallet_accounts" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflow_dispatch_jobs" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflow_dispatch_jobs" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflow_dispatch_jobs" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflow_dispatch_jobs" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflow_steps" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflow_steps" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflow_steps" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflow_steps" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflows" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflows" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflows" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."workflows" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."youtube_summary_job_items" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."youtube_summary_job_items" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."youtube_summary_job_items" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."youtube_summary_job_items" TO "service_role";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."youtube_summary_jobs" TO "anon";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."youtube_summary_jobs" TO "authenticated";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."youtube_summary_jobs" TO "postgres";

GRANT DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE ON TABLE public."youtube_summary_jobs" TO "service_role";

ALTER FUNCTION public."update_user_settings_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_user_settings_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_meeting_sessions_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_meeting_sessions_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_meeting_summaries_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_meeting_summaries_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_meeting_action_items_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_meeting_action_items_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_workflow_dispatch_jobs_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_workflow_dispatch_jobs_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_meeting_provider_bridge_status_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_meeting_provider_bridge_status_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_calendar_subscriptions_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_calendar_subscriptions_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_calendar_subscription_events_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_calendar_subscription_events_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_notification_subscriptions_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_notification_subscriptions_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_notification_queue_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_notification_queue_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."is_shared_calendar_member"(p_user_id uuid, p_calendar_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."is_shared_calendar_member"(p_user_id uuid, p_calendar_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."is_shared_calendar_editor"(p_user_id uuid, p_calendar_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."is_shared_calendar_editor"(p_user_id uuid, p_calendar_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."is_shared_calendar_owner"(p_user_id uuid, p_calendar_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."is_shared_calendar_owner"(p_user_id uuid, p_calendar_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."finalize_booking_atomic"(p_negotiation_id uuid, p_candidate_id uuid, p_owner_user_id uuid, p_lock_ttl_seconds integer, p_require_conflict_check boolean, p_host_agent_id text, p_guest_agent_id text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."finalize_booking_atomic"(p_negotiation_id uuid, p_candidate_id uuid, p_owner_user_id uuid, p_lock_ttl_seconds integer, p_require_conflict_check boolean, p_host_agent_id text, p_guest_agent_id text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."contact_birthdays"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."contact_birthdays"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."claim_event_command_for_user"(p_user_id uuid, p_idempotency_key text, p_operation text, p_expected_version integer) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."claim_event_command_for_user"(p_user_id uuid, p_idempotency_key text, p_operation text, p_expected_version integer) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."enforce_note_link_ownership"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."enforce_note_link_ownership"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_note_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_note_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."refresh_effective_billing_tier"(p_user_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."refresh_effective_billing_tier"(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."reset_phone_verification_on_change"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."reset_phone_verification_on_change"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."reserve_weekly_feature_usage_for_user"(p_user_id uuid, p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."reserve_weekly_feature_usage_for_user"(p_user_id uuid, p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."reserve_weekly_feature_usage"(p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."reserve_weekly_feature_usage"(p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."raise_weekly_usage_limit"(p_decision jsonb) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."raise_weekly_usage_limit"(p_decision jsonb) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."reserve_recorded_meeting_usage"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."reserve_recorded_meeting_usage"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."upsert_app_store_provider_subscription"(p_user_id uuid, p_environment text, p_original_transaction_id text, p_transaction_id text, p_product_key text, p_billing_tier billing_tier, p_status text, p_current_period_start timestamp with time zone, p_current_period_end timestamp with time zone, p_grace_period_end timestamp with time zone, p_cancel_at_period_end boolean, p_source_signed_at timestamp with time zone, p_metadata jsonb) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."upsert_app_store_provider_subscription"(p_user_id uuid, p_environment text, p_original_transaction_id text, p_transaction_id text, p_product_key text, p_billing_tier billing_tier, p_status text, p_current_period_start timestamp with time zone, p_current_period_end timestamp with time zone, p_grace_period_end timestamp with time zone, p_cancel_at_period_end boolean, p_source_signed_at timestamp with time zone, p_metadata jsonb) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."claim_billing_purchase_for_user"(p_user_id uuid, p_provider text, p_plan_key text, p_claim_token uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."claim_billing_purchase_for_user"(p_user_id uuid, p_provider text, p_plan_key text, p_claim_token uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_agent_booking_negotiations_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_agent_booking_negotiations_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_booking_locks_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_booking_locks_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."update_bookings_updated_at"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."update_bookings_updated_at"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."pending_shared_calendar_invitations"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."pending_shared_calendar_invitations"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."respond_shared_calendar_inbox"(p_invitation_id uuid, p_decision text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."respond_shared_calendar_inbox"(p_invitation_id uuid, p_decision text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."notification_scheduler_health"(p_now timestamp with time zone) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."notification_scheduler_health"(p_now timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."reserve_note_creation_usage"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."reserve_note_creation_usage"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."delete_user_account"(p_user_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."delete_user_account"(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."consume_user_feature_usage"(p_feature feature_key, p_event_types text[], p_ref_type text, p_ref_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."consume_user_feature_usage"(p_feature feature_key, p_event_types text[], p_ref_type text, p_ref_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."protect_user_billing_authority"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."protect_user_billing_authority"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."enforce_note_drawing_ownership"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."enforce_note_drawing_ownership"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."refund_weekly_feature_usage_for_user"(p_user_id uuid, p_reservation_id uuid, p_reason text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."refund_weekly_feature_usage_for_user"(p_user_id uuid, p_reservation_id uuid, p_reason text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."get_weekly_feature_usage_summary"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."get_weekly_feature_usage_summary"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."claim_meeting_audio_segment"(p_meeting_id uuid, p_segment_index integer, p_audio_sha256 text, p_verified_duration_seconds numeric, p_units integer, p_attempt_token uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."claim_meeting_audio_segment"(p_meeting_id uuid, p_segment_index integer, p_audio_sha256 text, p_verified_duration_seconds numeric, p_units integer, p_attempt_token uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."attach_meeting_audio_segment_reservation"(p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."attach_meeting_audio_segment_reservation"(p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."complete_meeting_audio_segment"(p_job_id uuid, p_attempt_token uuid, p_transcript_text text, p_transcribe_code text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."complete_meeting_audio_segment"(p_job_id uuid, p_attempt_token uuid, p_transcript_text text, p_transcribe_code text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."bind_stripe_purchase_claim_request"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_fingerprint text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."bind_stripe_purchase_claim_request"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_fingerprint text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."settle_meeting_audio_segment_without_usage_for_user"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid, p_terminal_status text, p_reason text, p_transcribe_code text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."settle_meeting_audio_segment_without_usage_for_user"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid, p_terminal_status text, p_reason text, p_transcribe_code text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."protect_bound_weekly_usage_resource"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."protect_bound_weekly_usage_resource"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."cleanup_failed_note_import"(p_user_id uuid, p_meeting_id uuid, p_reason text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."cleanup_failed_note_import"(p_user_id uuid, p_meeting_id uuid, p_reason text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."claim_meeting_artifact_job"(p_user_id uuid, p_meeting_id uuid, p_artifact_key text, p_attempt_token uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."claim_meeting_artifact_job"(p_user_id uuid, p_meeting_id uuid, p_artifact_key text, p_attempt_token uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."get_supabase_user_id_by_email"(p_email text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."get_supabase_user_id_by_email"(p_email text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."complete_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_result jsonb) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."complete_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_result jsonb) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."attach_stripe_checkout_to_purchase_claim"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_session_id text, p_session_url text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."attach_stripe_checkout_to_purchase_claim"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_session_id text, p_session_url text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."settle_billing_purchase_claim_for_user"(p_user_id uuid, p_claim_token uuid, p_status text, p_reason text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."settle_billing_purchase_claim_for_user"(p_user_id uuid, p_claim_token uuid, p_status text, p_reason text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."mark_app_store_purchase_claim_pending"(p_user_id uuid, p_claim_token uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."mark_app_store_purchase_claim_pending"(p_user_id uuid, p_claim_token uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."fail_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reason text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."fail_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reason text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."effective_billing_tier"(p_user_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."effective_billing_tier"(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."complete_app_store_purchase_claim"(p_user_id uuid, p_claim_token uuid, p_entitlements jsonb) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."complete_app_store_purchase_claim"(p_user_id uuid, p_claim_token uuid, p_entitlements jsonb) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."protect_billing_purchase_attempt_start"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."protect_billing_purchase_attempt_start"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."complete_matching_app_store_purchase_claim"(p_user_id uuid, p_plan_key text, p_source_signed_at timestamp with time zone) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."complete_matching_app_store_purchase_claim"(p_user_id uuid, p_plan_key text, p_source_signed_at timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."revoke_contact_connection"(p_connection_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."revoke_contact_connection"(p_connection_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."claim_event_command"(p_idempotency_key text, p_operation text, p_expected_version integer) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."claim_event_command"(p_idempotency_key text, p_operation text, p_expected_version integer) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."operator_release_pending_app_store_claim"(p_user_id uuid, p_operator_ref text, p_reason text, p_evidence text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."operator_release_pending_app_store_claim"(p_user_id uuid, p_operator_ref text, p_reason text, p_evidence text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."claim_event_provider_operations"(p_worker_id text, p_limit integer, p_now timestamp with time zone, p_lease_seconds integer) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."claim_event_provider_operations"(p_worker_id text, p_limit integer, p_now timestamp with time zone, p_lease_seconds integer) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."sync_contact_connection_request"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."sync_contact_connection_request"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."coerce_legacy_reminder_schedule"(p_value text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."coerce_legacy_reminder_schedule"(p_value text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."coerce_legacy_reminded_at"(p_value text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."coerce_legacy_reminded_at"(p_value text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."try_timestamptz"(p_value text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."try_timestamptz"(p_value text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."invalidate_event_notification_jobs"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."invalidate_event_notification_jobs"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."set_user_memory_content_hash"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."set_user_memory_content_hash"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."accept_contact_connection_request"(p_request_id uuid, p_recipient_agent_did text, p_requester_agent_did text, p_recipient_agent_name text, p_requester_agent_name text, p_proxy_origin text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."accept_contact_connection_request"(p_request_id uuid, p_recipient_agent_did text, p_requester_agent_did text, p_recipient_agent_name text, p_requester_agent_name text, p_proxy_origin text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."decline_contact_connection_request"(p_request_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."decline_contact_connection_request"(p_request_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."cancel_contact_connection_request"(p_request_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."cancel_contact_connection_request"(p_request_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."queue_contact_connection_request"(p_contact_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."queue_contact_connection_request"(p_contact_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."sync_event_notification_jobs"(p_user_id uuid, p_event_id uuid, p_event_version integer, p_rules jsonb, p_jobs jsonb, p_now timestamp with time zone) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."sync_event_notification_jobs"(p_user_id uuid, p_event_id uuid, p_event_version integer, p_rules jsonb, p_jobs jsonb, p_now timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."cancel_calendar_invitations_for_deleted_event"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."cancel_calendar_invitations_for_deleted_event"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."cancel_calendar_invitations_for_revoked_connection"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."cancel_calendar_invitations_for_revoked_connection"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."cancel_calendar_invitation_copies_for_deleted_connection"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."cancel_calendar_invitation_copies_for_deleted_connection"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."create_calendar_event_invitation"(p_sender_event_id uuid, p_contact_connection_id uuid, p_invitation_kind text, p_timezone text, p_message text, p_duration_minutes integer, p_timeframe_start timestamp with time zone, p_timeframe_end timestamp with time zone, p_idempotency_key text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."create_calendar_event_invitation"(p_sender_event_id uuid, p_contact_connection_id uuid, p_invitation_kind text, p_timezone text, p_message text, p_duration_minutes integer, p_timeframe_start timestamp with time zone, p_timeframe_end timestamp with time zone, p_idempotency_key text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."accept_calendar_event_invitation"(p_invitation_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."accept_calendar_event_invitation"(p_invitation_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."claim_notification_jobs"(p_worker_id text, p_limit integer, p_now timestamp with time zone, p_lease_seconds integer) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."claim_notification_jobs"(p_worker_id text, p_limit integer, p_now timestamp with time zone, p_lease_seconds integer) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."notification_claim_is_current"(p_queue_id uuid, p_claim_token uuid, p_now timestamp with time zone) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."notification_claim_is_current"(p_queue_id uuid, p_claim_token uuid, p_now timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."configure_notification_scheduler"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."configure_notification_scheduler"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."cancel_calendar_event_invitation"(p_invitation_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."cancel_calendar_event_invitation"(p_invitation_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."complete_notification_job"(p_queue_id uuid, p_claim_token uuid, p_success boolean, p_retryable boolean, p_provider text, p_provider_message_id text, p_error_code text, p_error_message text, p_now timestamp with time zone) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."complete_notification_job"(p_queue_id uuid, p_claim_token uuid, p_success boolean, p_retryable boolean, p_provider text, p_provider_message_id text, p_error_code text, p_error_message text, p_now timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."defer_notification_job"(p_queue_id uuid, p_claim_token uuid, p_available_at timestamp with time zone, p_reason text, p_now timestamp with time zone) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."defer_notification_job"(p_queue_id uuid, p_claim_token uuid, p_available_at timestamp with time zone, p_reason text, p_now timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."heartbeat_notification_scheduler"(p_scheduler_id text, p_phase text, p_metrics jsonb, p_error text, p_now timestamp with time zone) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."heartbeat_notification_scheduler"(p_scheduler_id text, p_phase text, p_metrics jsonb, p_error text, p_now timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."heartbeat_provider_operation_scheduler"(p_scheduler_id text, p_phase text, p_metrics jsonb, p_error text, p_now timestamp with time zone) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."heartbeat_provider_operation_scheduler"(p_scheduler_id text, p_phase text, p_metrics jsonb, p_error text, p_now timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."provider_operation_scheduler_health"(p_now timestamp with time zone) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."provider_operation_scheduler_health"(p_now timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."consume_contact_lookup_budget"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."consume_contact_lookup_budget"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."configure_provider_operation_scheduler"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."configure_provider_operation_scheduler"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."enforce_external_calendar_preferences"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."enforce_external_calendar_preferences"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."clear_inactive_calendar_preferences"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."clear_inactive_calendar_preferences"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."serialize_calendar_preference_writes"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."serialize_calendar_preference_writes"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."match_user_memory"(query_embedding vector, match_user_id uuid, match_threshold double precision, match_count integer, filter_categories text[]) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."match_user_memory"(query_embedding vector, match_user_id uuid, match_threshold double precision, match_count integer, filter_categories text[]) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."claim_youtube_summary_item"(p_lease_token uuid, p_lease_seconds integer) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."claim_youtube_summary_item"(p_lease_token uuid, p_lease_seconds integer) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."settle_youtube_summary_item"(p_item_id uuid, p_lease_token uuid, p_status text, p_meeting_id uuid, p_error text, p_ingestion_method text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."settle_youtube_summary_item"(p_item_id uuid, p_lease_token uuid, p_status text, p_meeting_id uuid, p_error text, p_ingestion_method text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."create_shared_calendar"(p_name text, p_color text, p_description text, p_calendar_type text, p_default_member_visibility boolean) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."create_shared_calendar"(p_name text, p_color text, p_description text, p_calendar_type text, p_default_member_visibility boolean) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."create_shared_calendar_invitation"(p_calendar_id uuid, p_role text, p_invited_email text, p_expires_at timestamp with time zone) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."create_shared_calendar_invitation"(p_calendar_id uuid, p_role text, p_invited_email text, p_expires_at timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."get_shared_calendar_invitation"(p_token text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."get_shared_calendar_invitation"(p_token text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."accept_shared_calendar_invitation"(p_token text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."accept_shared_calendar_invitation"(p_token text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."decline_shared_calendar_invitation"(p_token text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."decline_shared_calendar_invitation"(p_token text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."get_shared_calendar_members"(p_calendar_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."get_shared_calendar_members"(p_calendar_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."remove_shared_calendar_member"(p_calendar_id uuid, p_user_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."remove_shared_calendar_member"(p_calendar_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."set_shared_calendar_member_role"(p_calendar_id uuid, p_user_id uuid, p_role text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."set_shared_calendar_member_role"(p_calendar_id uuid, p_user_id uuid, p_role text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."revoke_shared_calendar_invitation"(p_calendar_id uuid, p_invitation_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."revoke_shared_calendar_invitation"(p_calendar_id uuid, p_invitation_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."can_link_event_to_shared_calendar"(p_event_id uuid, p_calendar_id uuid, p_user_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."can_link_event_to_shared_calendar"(p_event_id uuid, p_calendar_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."set_event_shared_calendars"(p_event_id uuid, p_calendar_ids uuid[]) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."set_event_shared_calendars"(p_event_id uuid, p_calendar_ids uuid[]) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."respond_to_calendar_event_invitation_by_token"(p_token text, p_response text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."respond_to_calendar_event_invitation_by_token"(p_token text, p_response text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."get_calendar_event_invitation_by_response_token"(p_token text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."get_calendar_event_invitation_by_response_token"(p_token text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."consume_invitation_response_budget"(p_token_digest text, p_ip_digest text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."consume_invitation_response_budget"(p_token_digest text, p_ip_digest text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."decline_calendar_event_invitation"(p_invitation_id uuid) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."decline_calendar_event_invitation"(p_invitation_id uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."ensure_calendar_invitation_response_token"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."ensure_calendar_invitation_response_token"() FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public."calendar_event_invitation_response_transition"(p_invitation_id uuid, p_actor_id uuid, p_response text, p_via text, p_allow_revision boolean) OWNER TO "postgres";

REVOKE ALL ON FUNCTION public."calendar_event_invitation_response_transition"(p_invitation_id uuid, p_actor_id uuid, p_response text, p_via text, p_allow_revision boolean) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."accept_calendar_event_invitation"(p_invitation_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."accept_calendar_event_invitation"(p_invitation_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."accept_calendar_event_invitation"(p_invitation_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."accept_calendar_event_invitation"(p_invitation_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."accept_contact_connection_request"(p_request_id uuid, p_recipient_agent_did text, p_requester_agent_did text, p_recipient_agent_name text, p_requester_agent_name text, p_proxy_origin text) TO "anon";

GRANT EXECUTE ON FUNCTION public."accept_contact_connection_request"(p_request_id uuid, p_recipient_agent_did text, p_requester_agent_did text, p_recipient_agent_name text, p_requester_agent_name text, p_proxy_origin text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."accept_contact_connection_request"(p_request_id uuid, p_recipient_agent_did text, p_requester_agent_did text, p_recipient_agent_name text, p_requester_agent_name text, p_proxy_origin text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."accept_contact_connection_request"(p_request_id uuid, p_recipient_agent_did text, p_requester_agent_did text, p_recipient_agent_name text, p_requester_agent_name text, p_proxy_origin text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."accept_shared_calendar_invitation"(p_token text) TO "anon";

GRANT EXECUTE ON FUNCTION public."accept_shared_calendar_invitation"(p_token text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."accept_shared_calendar_invitation"(p_token text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."accept_shared_calendar_invitation"(p_token text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."attach_meeting_audio_segment_reservation"(p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."attach_meeting_audio_segment_reservation"(p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."attach_meeting_audio_segment_reservation"(p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."attach_meeting_audio_segment_reservation"(p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."attach_stripe_checkout_to_purchase_claim"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_session_id text, p_session_url text) TO "anon";

GRANT EXECUTE ON FUNCTION public."attach_stripe_checkout_to_purchase_claim"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_session_id text, p_session_url text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."attach_stripe_checkout_to_purchase_claim"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_session_id text, p_session_url text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."attach_stripe_checkout_to_purchase_claim"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_session_id text, p_session_url text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."bind_stripe_purchase_claim_request"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_fingerprint text) TO "anon";

GRANT EXECUTE ON FUNCTION public."bind_stripe_purchase_claim_request"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_fingerprint text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."bind_stripe_purchase_claim_request"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_fingerprint text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."bind_stripe_purchase_claim_request"(p_user_id uuid, p_claim_id uuid, p_claim_token uuid, p_fingerprint text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."calendar_event_invitation_response_transition"(p_invitation_id uuid, p_actor_id uuid, p_response text, p_via text, p_allow_revision boolean) TO "postgres";

GRANT EXECUTE ON FUNCTION public."can_link_event_to_shared_calendar"(p_event_id uuid, p_calendar_id uuid, p_user_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."can_link_event_to_shared_calendar"(p_event_id uuid, p_calendar_id uuid, p_user_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."can_link_event_to_shared_calendar"(p_event_id uuid, p_calendar_id uuid, p_user_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."can_link_event_to_shared_calendar"(p_event_id uuid, p_calendar_id uuid, p_user_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_event_invitation"(p_invitation_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_event_invitation"(p_invitation_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_event_invitation"(p_invitation_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_event_invitation"(p_invitation_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitation_copies_for_deleted_connection"() TO "anon";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitation_copies_for_deleted_connection"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitation_copies_for_deleted_connection"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitation_copies_for_deleted_connection"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitations_for_deleted_event"() TO "anon";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitations_for_deleted_event"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitations_for_deleted_event"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitations_for_deleted_event"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitations_for_revoked_connection"() TO "anon";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitations_for_revoked_connection"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitations_for_revoked_connection"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."cancel_calendar_invitations_for_revoked_connection"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."cancel_contact_connection_request"(p_request_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."cancel_contact_connection_request"(p_request_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."cancel_contact_connection_request"(p_request_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."cancel_contact_connection_request"(p_request_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."claim_billing_purchase_for_user"(p_user_id uuid, p_provider text, p_plan_key text, p_claim_token uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."claim_billing_purchase_for_user"(p_user_id uuid, p_provider text, p_plan_key text, p_claim_token uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."claim_billing_purchase_for_user"(p_user_id uuid, p_provider text, p_plan_key text, p_claim_token uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."claim_billing_purchase_for_user"(p_user_id uuid, p_provider text, p_plan_key text, p_claim_token uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."claim_event_command"(p_idempotency_key text, p_operation text, p_expected_version integer) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."claim_event_command"(p_idempotency_key text, p_operation text, p_expected_version integer) TO "postgres";

GRANT EXECUTE ON FUNCTION public."claim_event_command"(p_idempotency_key text, p_operation text, p_expected_version integer) TO "service_role";

GRANT EXECUTE ON FUNCTION public."claim_event_command_for_user"(p_user_id uuid, p_idempotency_key text, p_operation text, p_expected_version integer) TO "postgres";

GRANT EXECUTE ON FUNCTION public."claim_event_command_for_user"(p_user_id uuid, p_idempotency_key text, p_operation text, p_expected_version integer) TO "service_role";

GRANT EXECUTE ON FUNCTION public."claim_event_provider_operations"(p_worker_id text, p_limit integer, p_now timestamp with time zone, p_lease_seconds integer) TO "postgres";

GRANT EXECUTE ON FUNCTION public."claim_event_provider_operations"(p_worker_id text, p_limit integer, p_now timestamp with time zone, p_lease_seconds integer) TO "service_role";

GRANT EXECUTE ON FUNCTION public."claim_meeting_artifact_job"(p_user_id uuid, p_meeting_id uuid, p_artifact_key text, p_attempt_token uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."claim_meeting_artifact_job"(p_user_id uuid, p_meeting_id uuid, p_artifact_key text, p_attempt_token uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."claim_meeting_artifact_job"(p_user_id uuid, p_meeting_id uuid, p_artifact_key text, p_attempt_token uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."claim_meeting_artifact_job"(p_user_id uuid, p_meeting_id uuid, p_artifact_key text, p_attempt_token uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."claim_meeting_audio_segment"(p_meeting_id uuid, p_segment_index integer, p_audio_sha256 text, p_verified_duration_seconds numeric, p_units integer, p_attempt_token uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."claim_meeting_audio_segment"(p_meeting_id uuid, p_segment_index integer, p_audio_sha256 text, p_verified_duration_seconds numeric, p_units integer, p_attempt_token uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."claim_meeting_audio_segment"(p_meeting_id uuid, p_segment_index integer, p_audio_sha256 text, p_verified_duration_seconds numeric, p_units integer, p_attempt_token uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."claim_meeting_audio_segment"(p_meeting_id uuid, p_segment_index integer, p_audio_sha256 text, p_verified_duration_seconds numeric, p_units integer, p_attempt_token uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."claim_notification_jobs"(p_worker_id text, p_limit integer, p_now timestamp with time zone, p_lease_seconds integer) TO "postgres";

GRANT EXECUTE ON FUNCTION public."claim_notification_jobs"(p_worker_id text, p_limit integer, p_now timestamp with time zone, p_lease_seconds integer) TO "service_role";

GRANT EXECUTE ON FUNCTION public."claim_youtube_summary_item"(p_lease_token uuid, p_lease_seconds integer) TO "postgres";

GRANT EXECUTE ON FUNCTION public."claim_youtube_summary_item"(p_lease_token uuid, p_lease_seconds integer) TO "service_role";

GRANT EXECUTE ON FUNCTION public."cleanup_failed_note_import"(p_user_id uuid, p_meeting_id uuid, p_reason text) TO "anon";

GRANT EXECUTE ON FUNCTION public."cleanup_failed_note_import"(p_user_id uuid, p_meeting_id uuid, p_reason text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."cleanup_failed_note_import"(p_user_id uuid, p_meeting_id uuid, p_reason text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."cleanup_failed_note_import"(p_user_id uuid, p_meeting_id uuid, p_reason text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."clear_inactive_calendar_preferences"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."clear_inactive_calendar_preferences"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."coerce_legacy_reminded_at"(p_value text) TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."coerce_legacy_reminded_at"(p_value text) TO "anon";

GRANT EXECUTE ON FUNCTION public."coerce_legacy_reminded_at"(p_value text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."coerce_legacy_reminded_at"(p_value text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."coerce_legacy_reminded_at"(p_value text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."coerce_legacy_reminder_schedule"(p_value text) TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."coerce_legacy_reminder_schedule"(p_value text) TO "anon";

GRANT EXECUTE ON FUNCTION public."coerce_legacy_reminder_schedule"(p_value text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."coerce_legacy_reminder_schedule"(p_value text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."coerce_legacy_reminder_schedule"(p_value text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."complete_app_store_purchase_claim"(p_user_id uuid, p_claim_token uuid, p_entitlements jsonb) TO "anon";

GRANT EXECUTE ON FUNCTION public."complete_app_store_purchase_claim"(p_user_id uuid, p_claim_token uuid, p_entitlements jsonb) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."complete_app_store_purchase_claim"(p_user_id uuid, p_claim_token uuid, p_entitlements jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION public."complete_app_store_purchase_claim"(p_user_id uuid, p_claim_token uuid, p_entitlements jsonb) TO "service_role";

GRANT EXECUTE ON FUNCTION public."complete_matching_app_store_purchase_claim"(p_user_id uuid, p_plan_key text, p_source_signed_at timestamp with time zone) TO "anon";

GRANT EXECUTE ON FUNCTION public."complete_matching_app_store_purchase_claim"(p_user_id uuid, p_plan_key text, p_source_signed_at timestamp with time zone) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."complete_matching_app_store_purchase_claim"(p_user_id uuid, p_plan_key text, p_source_signed_at timestamp with time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION public."complete_matching_app_store_purchase_claim"(p_user_id uuid, p_plan_key text, p_source_signed_at timestamp with time zone) TO "service_role";

GRANT EXECUTE ON FUNCTION public."complete_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_result jsonb) TO "anon";

GRANT EXECUTE ON FUNCTION public."complete_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_result jsonb) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."complete_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_result jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION public."complete_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_result jsonb) TO "service_role";

GRANT EXECUTE ON FUNCTION public."complete_meeting_audio_segment"(p_job_id uuid, p_attempt_token uuid, p_transcript_text text, p_transcribe_code text) TO "anon";

GRANT EXECUTE ON FUNCTION public."complete_meeting_audio_segment"(p_job_id uuid, p_attempt_token uuid, p_transcript_text text, p_transcribe_code text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."complete_meeting_audio_segment"(p_job_id uuid, p_attempt_token uuid, p_transcript_text text, p_transcribe_code text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."complete_meeting_audio_segment"(p_job_id uuid, p_attempt_token uuid, p_transcript_text text, p_transcribe_code text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."complete_notification_job"(p_queue_id uuid, p_claim_token uuid, p_success boolean, p_retryable boolean, p_provider text, p_provider_message_id text, p_error_code text, p_error_message text, p_now timestamp with time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION public."complete_notification_job"(p_queue_id uuid, p_claim_token uuid, p_success boolean, p_retryable boolean, p_provider text, p_provider_message_id text, p_error_code text, p_error_message text, p_now timestamp with time zone) TO "service_role";

GRANT EXECUTE ON FUNCTION public."configure_notification_scheduler"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."configure_notification_scheduler"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."configure_provider_operation_scheduler"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."configure_provider_operation_scheduler"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."consume_contact_lookup_budget"() TO "anon";

GRANT EXECUTE ON FUNCTION public."consume_contact_lookup_budget"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."consume_contact_lookup_budget"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."consume_contact_lookup_budget"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."consume_invitation_response_budget"(p_token_digest text, p_ip_digest text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."consume_invitation_response_budget"(p_token_digest text, p_ip_digest text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."consume_user_feature_usage"(p_feature feature_key, p_event_types text[], p_ref_type text, p_ref_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."consume_user_feature_usage"(p_feature feature_key, p_event_types text[], p_ref_type text, p_ref_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."consume_user_feature_usage"(p_feature feature_key, p_event_types text[], p_ref_type text, p_ref_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."consume_user_feature_usage"(p_feature feature_key, p_event_types text[], p_ref_type text, p_ref_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."contact_birthdays"() TO "anon";

GRANT EXECUTE ON FUNCTION public."contact_birthdays"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."contact_birthdays"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."contact_birthdays"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."create_calendar_event_invitation"(p_sender_event_id uuid, p_contact_connection_id uuid, p_invitation_kind text, p_timezone text, p_message text, p_duration_minutes integer, p_timeframe_start timestamp with time zone, p_timeframe_end timestamp with time zone, p_idempotency_key text) TO "anon";

GRANT EXECUTE ON FUNCTION public."create_calendar_event_invitation"(p_sender_event_id uuid, p_contact_connection_id uuid, p_invitation_kind text, p_timezone text, p_message text, p_duration_minutes integer, p_timeframe_start timestamp with time zone, p_timeframe_end timestamp with time zone, p_idempotency_key text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."create_calendar_event_invitation"(p_sender_event_id uuid, p_contact_connection_id uuid, p_invitation_kind text, p_timezone text, p_message text, p_duration_minutes integer, p_timeframe_start timestamp with time zone, p_timeframe_end timestamp with time zone, p_idempotency_key text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."create_calendar_event_invitation"(p_sender_event_id uuid, p_contact_connection_id uuid, p_invitation_kind text, p_timezone text, p_message text, p_duration_minutes integer, p_timeframe_start timestamp with time zone, p_timeframe_end timestamp with time zone, p_idempotency_key text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."create_shared_calendar"(p_name text, p_color text, p_description text, p_calendar_type text, p_default_member_visibility boolean) TO "anon";

GRANT EXECUTE ON FUNCTION public."create_shared_calendar"(p_name text, p_color text, p_description text, p_calendar_type text, p_default_member_visibility boolean) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."create_shared_calendar"(p_name text, p_color text, p_description text, p_calendar_type text, p_default_member_visibility boolean) TO "postgres";

GRANT EXECUTE ON FUNCTION public."create_shared_calendar"(p_name text, p_color text, p_description text, p_calendar_type text, p_default_member_visibility boolean) TO "service_role";

GRANT EXECUTE ON FUNCTION public."create_shared_calendar_invitation"(p_calendar_id uuid, p_role text, p_invited_email text, p_expires_at timestamp with time zone) TO "anon";

GRANT EXECUTE ON FUNCTION public."create_shared_calendar_invitation"(p_calendar_id uuid, p_role text, p_invited_email text, p_expires_at timestamp with time zone) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."create_shared_calendar_invitation"(p_calendar_id uuid, p_role text, p_invited_email text, p_expires_at timestamp with time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION public."create_shared_calendar_invitation"(p_calendar_id uuid, p_role text, p_invited_email text, p_expires_at timestamp with time zone) TO "service_role";

GRANT EXECUTE ON FUNCTION public."decline_calendar_event_invitation"(p_invitation_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."decline_calendar_event_invitation"(p_invitation_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."decline_calendar_event_invitation"(p_invitation_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."decline_calendar_event_invitation"(p_invitation_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."decline_contact_connection_request"(p_request_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."decline_contact_connection_request"(p_request_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."decline_contact_connection_request"(p_request_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."decline_contact_connection_request"(p_request_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."decline_shared_calendar_invitation"(p_token text) TO "anon";

GRANT EXECUTE ON FUNCTION public."decline_shared_calendar_invitation"(p_token text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."decline_shared_calendar_invitation"(p_token text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."decline_shared_calendar_invitation"(p_token text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."defer_notification_job"(p_queue_id uuid, p_claim_token uuid, p_available_at timestamp with time zone, p_reason text, p_now timestamp with time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION public."defer_notification_job"(p_queue_id uuid, p_claim_token uuid, p_available_at timestamp with time zone, p_reason text, p_now timestamp with time zone) TO "service_role";

GRANT EXECUTE ON FUNCTION public."delete_user_account"(p_user_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."delete_user_account"(p_user_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."effective_billing_tier"(p_user_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."effective_billing_tier"(p_user_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."effective_billing_tier"(p_user_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."effective_billing_tier"(p_user_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."enforce_external_calendar_preferences"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."enforce_external_calendar_preferences"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."enforce_note_drawing_ownership"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."enforce_note_drawing_ownership"() TO "anon";

GRANT EXECUTE ON FUNCTION public."enforce_note_drawing_ownership"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."enforce_note_drawing_ownership"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."enforce_note_drawing_ownership"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."enforce_note_link_ownership"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."enforce_note_link_ownership"() TO "anon";

GRANT EXECUTE ON FUNCTION public."enforce_note_link_ownership"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."enforce_note_link_ownership"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."enforce_note_link_ownership"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."ensure_calendar_invitation_response_token"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."fail_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reason text) TO "anon";

GRANT EXECUTE ON FUNCTION public."fail_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reason text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."fail_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reason text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."fail_meeting_artifact_job"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reason text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."finalize_booking_atomic"(p_negotiation_id uuid, p_candidate_id uuid, p_owner_user_id uuid, p_lock_ttl_seconds integer, p_require_conflict_check boolean, p_host_agent_id text, p_guest_agent_id text) TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."finalize_booking_atomic"(p_negotiation_id uuid, p_candidate_id uuid, p_owner_user_id uuid, p_lock_ttl_seconds integer, p_require_conflict_check boolean, p_host_agent_id text, p_guest_agent_id text) TO "anon";

GRANT EXECUTE ON FUNCTION public."finalize_booking_atomic"(p_negotiation_id uuid, p_candidate_id uuid, p_owner_user_id uuid, p_lock_ttl_seconds integer, p_require_conflict_check boolean, p_host_agent_id text, p_guest_agent_id text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."finalize_booking_atomic"(p_negotiation_id uuid, p_candidate_id uuid, p_owner_user_id uuid, p_lock_ttl_seconds integer, p_require_conflict_check boolean, p_host_agent_id text, p_guest_agent_id text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."finalize_booking_atomic"(p_negotiation_id uuid, p_candidate_id uuid, p_owner_user_id uuid, p_lock_ttl_seconds integer, p_require_conflict_check boolean, p_host_agent_id text, p_guest_agent_id text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."get_calendar_event_invitation_by_response_token"(p_token text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."get_calendar_event_invitation_by_response_token"(p_token text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."get_shared_calendar_invitation"(p_token text) TO "anon";

GRANT EXECUTE ON FUNCTION public."get_shared_calendar_invitation"(p_token text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."get_shared_calendar_invitation"(p_token text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."get_shared_calendar_invitation"(p_token text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."get_shared_calendar_members"(p_calendar_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."get_shared_calendar_members"(p_calendar_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."get_shared_calendar_members"(p_calendar_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."get_shared_calendar_members"(p_calendar_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."get_supabase_user_id_by_email"(p_email text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."get_supabase_user_id_by_email"(p_email text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."get_weekly_feature_usage_summary"() TO "anon";

GRANT EXECUTE ON FUNCTION public."get_weekly_feature_usage_summary"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."get_weekly_feature_usage_summary"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."get_weekly_feature_usage_summary"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."heartbeat_notification_scheduler"(p_scheduler_id text, p_phase text, p_metrics jsonb, p_error text, p_now timestamp with time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION public."heartbeat_notification_scheduler"(p_scheduler_id text, p_phase text, p_metrics jsonb, p_error text, p_now timestamp with time zone) TO "service_role";

GRANT EXECUTE ON FUNCTION public."heartbeat_provider_operation_scheduler"(p_scheduler_id text, p_phase text, p_metrics jsonb, p_error text, p_now timestamp with time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION public."heartbeat_provider_operation_scheduler"(p_scheduler_id text, p_phase text, p_metrics jsonb, p_error text, p_now timestamp with time zone) TO "service_role";

GRANT EXECUTE ON FUNCTION public."invalidate_event_notification_jobs"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."invalidate_event_notification_jobs"() TO "anon";

GRANT EXECUTE ON FUNCTION public."invalidate_event_notification_jobs"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."invalidate_event_notification_jobs"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."invalidate_event_notification_jobs"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_editor"(p_user_id uuid, p_calendar_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_editor"(p_user_id uuid, p_calendar_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_editor"(p_user_id uuid, p_calendar_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_editor"(p_user_id uuid, p_calendar_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_member"(p_user_id uuid, p_calendar_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_member"(p_user_id uuid, p_calendar_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_member"(p_user_id uuid, p_calendar_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_member"(p_user_id uuid, p_calendar_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_owner"(p_user_id uuid, p_calendar_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_owner"(p_user_id uuid, p_calendar_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_owner"(p_user_id uuid, p_calendar_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."is_shared_calendar_owner"(p_user_id uuid, p_calendar_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."mark_app_store_purchase_claim_pending"(p_user_id uuid, p_claim_token uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."mark_app_store_purchase_claim_pending"(p_user_id uuid, p_claim_token uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."mark_app_store_purchase_claim_pending"(p_user_id uuid, p_claim_token uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."mark_app_store_purchase_claim_pending"(p_user_id uuid, p_claim_token uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."match_user_memory"(query_embedding vector, match_user_id uuid, match_threshold double precision, match_count integer, filter_categories text[]) TO "anon";

GRANT EXECUTE ON FUNCTION public."match_user_memory"(query_embedding vector, match_user_id uuid, match_threshold double precision, match_count integer, filter_categories text[]) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."match_user_memory"(query_embedding vector, match_user_id uuid, match_threshold double precision, match_count integer, filter_categories text[]) TO "postgres";

GRANT EXECUTE ON FUNCTION public."match_user_memory"(query_embedding vector, match_user_id uuid, match_threshold double precision, match_count integer, filter_categories text[]) TO "service_role";

GRANT EXECUTE ON FUNCTION public."notification_claim_is_current"(p_queue_id uuid, p_claim_token uuid, p_now timestamp with time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION public."notification_claim_is_current"(p_queue_id uuid, p_claim_token uuid, p_now timestamp with time zone) TO "service_role";

GRANT EXECUTE ON FUNCTION public."notification_scheduler_health"(p_now timestamp with time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION public."notification_scheduler_health"(p_now timestamp with time zone) TO "service_role";

GRANT EXECUTE ON FUNCTION public."operator_release_pending_app_store_claim"(p_user_id uuid, p_operator_ref text, p_reason text, p_evidence text) TO "anon";

GRANT EXECUTE ON FUNCTION public."operator_release_pending_app_store_claim"(p_user_id uuid, p_operator_ref text, p_reason text, p_evidence text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."operator_release_pending_app_store_claim"(p_user_id uuid, p_operator_ref text, p_reason text, p_evidence text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."operator_release_pending_app_store_claim"(p_user_id uuid, p_operator_ref text, p_reason text, p_evidence text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."pending_shared_calendar_invitations"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."pending_shared_calendar_invitations"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."pending_shared_calendar_invitations"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."protect_billing_purchase_attempt_start"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."protect_billing_purchase_attempt_start"() TO "anon";

GRANT EXECUTE ON FUNCTION public."protect_billing_purchase_attempt_start"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."protect_billing_purchase_attempt_start"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."protect_billing_purchase_attempt_start"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."protect_bound_weekly_usage_resource"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."protect_bound_weekly_usage_resource"() TO "anon";

GRANT EXECUTE ON FUNCTION public."protect_bound_weekly_usage_resource"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."protect_bound_weekly_usage_resource"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."protect_bound_weekly_usage_resource"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."protect_user_billing_authority"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."protect_user_billing_authority"() TO "anon";

GRANT EXECUTE ON FUNCTION public."protect_user_billing_authority"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."protect_user_billing_authority"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."protect_user_billing_authority"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."provider_operation_scheduler_health"(p_now timestamp with time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION public."provider_operation_scheduler_health"(p_now timestamp with time zone) TO "service_role";

GRANT EXECUTE ON FUNCTION public."queue_contact_connection_request"(p_contact_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."queue_contact_connection_request"(p_contact_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."queue_contact_connection_request"(p_contact_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."queue_contact_connection_request"(p_contact_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."raise_weekly_usage_limit"(p_decision jsonb) TO "anon";

GRANT EXECUTE ON FUNCTION public."raise_weekly_usage_limit"(p_decision jsonb) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."raise_weekly_usage_limit"(p_decision jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION public."raise_weekly_usage_limit"(p_decision jsonb) TO "service_role";

GRANT EXECUTE ON FUNCTION public."refresh_effective_billing_tier"(p_user_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."refresh_effective_billing_tier"(p_user_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."refresh_effective_billing_tier"(p_user_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."refresh_effective_billing_tier"(p_user_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."refund_weekly_feature_usage_for_user"(p_user_id uuid, p_reservation_id uuid, p_reason text) TO "anon";

GRANT EXECUTE ON FUNCTION public."refund_weekly_feature_usage_for_user"(p_user_id uuid, p_reservation_id uuid, p_reason text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."refund_weekly_feature_usage_for_user"(p_user_id uuid, p_reservation_id uuid, p_reason text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."refund_weekly_feature_usage_for_user"(p_user_id uuid, p_reservation_id uuid, p_reason text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."remove_shared_calendar_member"(p_calendar_id uuid, p_user_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."remove_shared_calendar_member"(p_calendar_id uuid, p_user_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."remove_shared_calendar_member"(p_calendar_id uuid, p_user_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."remove_shared_calendar_member"(p_calendar_id uuid, p_user_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."reserve_note_creation_usage"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."reserve_note_creation_usage"() TO "anon";

GRANT EXECUTE ON FUNCTION public."reserve_note_creation_usage"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."reserve_note_creation_usage"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."reserve_note_creation_usage"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."reserve_recorded_meeting_usage"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."reserve_recorded_meeting_usage"() TO "anon";

GRANT EXECUTE ON FUNCTION public."reserve_recorded_meeting_usage"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."reserve_recorded_meeting_usage"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."reserve_recorded_meeting_usage"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."reserve_weekly_feature_usage"(p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) TO "anon";

GRANT EXECUTE ON FUNCTION public."reserve_weekly_feature_usage"(p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."reserve_weekly_feature_usage"(p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION public."reserve_weekly_feature_usage"(p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) TO "service_role";

GRANT EXECUTE ON FUNCTION public."reserve_weekly_feature_usage_for_user"(p_user_id uuid, p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) TO "anon";

GRANT EXECUTE ON FUNCTION public."reserve_weekly_feature_usage_for_user"(p_user_id uuid, p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."reserve_weekly_feature_usage_for_user"(p_user_id uuid, p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION public."reserve_weekly_feature_usage_for_user"(p_user_id uuid, p_feature feature_key, p_units integer, p_idempotency_key text, p_metadata jsonb) TO "service_role";

GRANT EXECUTE ON FUNCTION public."reset_phone_verification_on_change"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."reset_phone_verification_on_change"() TO "anon";

GRANT EXECUTE ON FUNCTION public."reset_phone_verification_on_change"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."reset_phone_verification_on_change"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."reset_phone_verification_on_change"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."respond_shared_calendar_inbox"(p_invitation_id uuid, p_decision text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."respond_shared_calendar_inbox"(p_invitation_id uuid, p_decision text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."respond_shared_calendar_inbox"(p_invitation_id uuid, p_decision text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."respond_to_calendar_event_invitation_by_token"(p_token text, p_response text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."respond_to_calendar_event_invitation_by_token"(p_token text, p_response text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."revoke_contact_connection"(p_connection_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."revoke_contact_connection"(p_connection_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."revoke_contact_connection"(p_connection_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."revoke_contact_connection"(p_connection_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."revoke_shared_calendar_invitation"(p_calendar_id uuid, p_invitation_id uuid) TO "anon";

GRANT EXECUTE ON FUNCTION public."revoke_shared_calendar_invitation"(p_calendar_id uuid, p_invitation_id uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."revoke_shared_calendar_invitation"(p_calendar_id uuid, p_invitation_id uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION public."revoke_shared_calendar_invitation"(p_calendar_id uuid, p_invitation_id uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION public."serialize_calendar_preference_writes"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."serialize_calendar_preference_writes"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."set_event_shared_calendars"(p_event_id uuid, p_calendar_ids uuid[]) TO "anon";

GRANT EXECUTE ON FUNCTION public."set_event_shared_calendars"(p_event_id uuid, p_calendar_ids uuid[]) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."set_event_shared_calendars"(p_event_id uuid, p_calendar_ids uuid[]) TO "postgres";

GRANT EXECUTE ON FUNCTION public."set_event_shared_calendars"(p_event_id uuid, p_calendar_ids uuid[]) TO "service_role";

GRANT EXECUTE ON FUNCTION public."set_shared_calendar_member_role"(p_calendar_id uuid, p_user_id uuid, p_role text) TO "anon";

GRANT EXECUTE ON FUNCTION public."set_shared_calendar_member_role"(p_calendar_id uuid, p_user_id uuid, p_role text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."set_shared_calendar_member_role"(p_calendar_id uuid, p_user_id uuid, p_role text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."set_shared_calendar_member_role"(p_calendar_id uuid, p_user_id uuid, p_role text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."set_user_memory_content_hash"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."set_user_memory_content_hash"() TO "anon";

GRANT EXECUTE ON FUNCTION public."set_user_memory_content_hash"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."set_user_memory_content_hash"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."set_user_memory_content_hash"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."settle_billing_purchase_claim_for_user"(p_user_id uuid, p_claim_token uuid, p_status text, p_reason text) TO "anon";

GRANT EXECUTE ON FUNCTION public."settle_billing_purchase_claim_for_user"(p_user_id uuid, p_claim_token uuid, p_status text, p_reason text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."settle_billing_purchase_claim_for_user"(p_user_id uuid, p_claim_token uuid, p_status text, p_reason text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."settle_billing_purchase_claim_for_user"(p_user_id uuid, p_claim_token uuid, p_status text, p_reason text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."settle_meeting_audio_segment_without_usage_for_user"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid, p_terminal_status text, p_reason text, p_transcribe_code text) TO "anon";

GRANT EXECUTE ON FUNCTION public."settle_meeting_audio_segment_without_usage_for_user"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid, p_terminal_status text, p_reason text, p_transcribe_code text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."settle_meeting_audio_segment_without_usage_for_user"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid, p_terminal_status text, p_reason text, p_transcribe_code text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."settle_meeting_audio_segment_without_usage_for_user"(p_user_id uuid, p_job_id uuid, p_attempt_token uuid, p_reservation_id uuid, p_terminal_status text, p_reason text, p_transcribe_code text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."settle_youtube_summary_item"(p_item_id uuid, p_lease_token uuid, p_status text, p_meeting_id uuid, p_error text, p_ingestion_method text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."settle_youtube_summary_item"(p_item_id uuid, p_lease_token uuid, p_status text, p_meeting_id uuid, p_error text, p_ingestion_method text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."sync_contact_connection_request"() TO "anon";

GRANT EXECUTE ON FUNCTION public."sync_contact_connection_request"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."sync_contact_connection_request"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."sync_contact_connection_request"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."sync_event_notification_jobs"(p_user_id uuid, p_event_id uuid, p_event_version integer, p_rules jsonb, p_jobs jsonb, p_now timestamp with time zone) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."sync_event_notification_jobs"(p_user_id uuid, p_event_id uuid, p_event_version integer, p_rules jsonb, p_jobs jsonb, p_now timestamp with time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION public."sync_event_notification_jobs"(p_user_id uuid, p_event_id uuid, p_event_version integer, p_rules jsonb, p_jobs jsonb, p_now timestamp with time zone) TO "service_role";

GRANT EXECUTE ON FUNCTION public."try_timestamptz"(p_value text) TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."try_timestamptz"(p_value text) TO "anon";

GRANT EXECUTE ON FUNCTION public."try_timestamptz"(p_value text) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."try_timestamptz"(p_value text) TO "postgres";

GRANT EXECUTE ON FUNCTION public."try_timestamptz"(p_value text) TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_agent_booking_negotiations_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_agent_booking_negotiations_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_agent_booking_negotiations_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_agent_booking_negotiations_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_agent_booking_negotiations_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_booking_locks_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_booking_locks_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_booking_locks_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_booking_locks_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_booking_locks_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_bookings_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_bookings_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_bookings_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_bookings_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_bookings_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_calendar_subscription_events_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_calendar_subscription_events_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_calendar_subscription_events_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_calendar_subscription_events_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_calendar_subscription_events_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_calendar_subscriptions_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_calendar_subscriptions_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_calendar_subscriptions_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_calendar_subscriptions_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_calendar_subscriptions_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_meeting_action_items_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_meeting_action_items_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_meeting_action_items_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_meeting_action_items_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_meeting_action_items_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_meeting_provider_bridge_status_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_meeting_provider_bridge_status_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_meeting_provider_bridge_status_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_meeting_provider_bridge_status_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_meeting_provider_bridge_status_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_meeting_sessions_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_meeting_sessions_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_meeting_sessions_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_meeting_sessions_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_meeting_sessions_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_meeting_summaries_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_meeting_summaries_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_meeting_summaries_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_meeting_summaries_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_meeting_summaries_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_note_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_note_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_note_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_note_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_note_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_notification_queue_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_notification_queue_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_notification_queue_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_notification_queue_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_notification_queue_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_notification_subscriptions_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_notification_subscriptions_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_notification_subscriptions_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_notification_subscriptions_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_notification_subscriptions_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_user_settings_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_user_settings_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_user_settings_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_user_settings_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_user_settings_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."update_workflow_dispatch_jobs_updated_at"() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public."update_workflow_dispatch_jobs_updated_at"() TO "anon";

GRANT EXECUTE ON FUNCTION public."update_workflow_dispatch_jobs_updated_at"() TO "authenticated";

GRANT EXECUTE ON FUNCTION public."update_workflow_dispatch_jobs_updated_at"() TO "postgres";

GRANT EXECUTE ON FUNCTION public."update_workflow_dispatch_jobs_updated_at"() TO "service_role";

GRANT EXECUTE ON FUNCTION public."upsert_app_store_provider_subscription"(p_user_id uuid, p_environment text, p_original_transaction_id text, p_transaction_id text, p_product_key text, p_billing_tier billing_tier, p_status text, p_current_period_start timestamp with time zone, p_current_period_end timestamp with time zone, p_grace_period_end timestamp with time zone, p_cancel_at_period_end boolean, p_source_signed_at timestamp with time zone, p_metadata jsonb) TO "anon";

GRANT EXECUTE ON FUNCTION public."upsert_app_store_provider_subscription"(p_user_id uuid, p_environment text, p_original_transaction_id text, p_transaction_id text, p_product_key text, p_billing_tier billing_tier, p_status text, p_current_period_start timestamp with time zone, p_current_period_end timestamp with time zone, p_grace_period_end timestamp with time zone, p_cancel_at_period_end boolean, p_source_signed_at timestamp with time zone, p_metadata jsonb) TO "authenticated";

GRANT EXECUTE ON FUNCTION public."upsert_app_store_provider_subscription"(p_user_id uuid, p_environment text, p_original_transaction_id text, p_transaction_id text, p_product_key text, p_billing_tier billing_tier, p_status text, p_current_period_start timestamp with time zone, p_current_period_end timestamp with time zone, p_grace_period_end timestamp with time zone, p_cancel_at_period_end boolean, p_source_signed_at timestamp with time zone, p_metadata jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION public."upsert_app_store_provider_subscription"(p_user_id uuid, p_environment text, p_original_transaction_id text, p_transaction_id text, p_product_key text, p_billing_tier billing_tier, p_status text, p_current_period_start timestamp with time zone, p_current_period_end timestamp with time zone, p_grace_period_end timestamp with time zone, p_cancel_at_period_end boolean, p_source_signed_at timestamp with time zone, p_metadata jsonb) TO "service_role";

IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN CREATE PUBLICATION "supabase_realtime"; END IF;

ALTER PUBLICATION "supabase_realtime" ADD TABLE public."meeting_action_items";

ALTER PUBLICATION "supabase_realtime" ADD TABLE public."meeting_recommendations";

ALTER PUBLICATION "supabase_realtime" ADD TABLE public."meeting_sessions";

ALTER PUBLICATION "supabase_realtime" ADD TABLE public."meeting_summaries";

ALTER PUBLICATION "supabase_realtime" ADD TABLE public."meeting_transcript_segments";

-- Non-user feature policy reference data, only for a fresh database. Existing rows are preserved by the earlier no-op branch.

INSERT INTO public.feature_policy ("billing_tier","feature","enabled","lifetime_trial_count","daily_quota","monthly_quota","max_active_jobs","playlist_max_items","max_media_minutes","queue_tier","processing_sla_hours","weekly_quota") VALUES
  ('free','meetings_transcription',true,1,0,0,0,0,30,'free',24,30),
  ('free','youtube_single',false,1,0,0,0,0,30,'free',24,NULL),
  ('free','youtube_playlist',false,1,0,0,0,3,60,'free',24,NULL),
  ('free','notes_created',true,0,0,0,0,0,0,'free',24,10),
  ('free','meetings_recorded',true,0,0,0,0,0,0,'free',24,1),
  ('free','ai_scheduling',true,0,0,0,0,0,0,'free',24,10),
  ('pro','meetings_transcription',true,0,5,80,1,0,240,'pro',12,180),
  ('pro','youtube_single',true,0,5,80,1,0,240,'pro',12,NULL),
  ('pro','youtube_playlist',true,0,2,20,1,50,480,'pro',12,NULL),
  ('pro','notes_created',true,0,0,0,0,0,0,'free',24,40),
  ('pro','meetings_recorded',true,0,0,0,0,0,0,'free',24,4),
  ('pro','ai_scheduling',true,0,0,0,0,0,0,'free',24,60),
  ('max','meetings_transcription',true,0,20,400,3,0,1440,'max',1,480),
  ('max','youtube_single',true,0,20,400,3,0,1440,'max',1,NULL),
  ('max','youtube_playlist',true,0,8,100,3,200,2880,'max',1,NULL),
  ('max','notes_created',true,0,0,0,0,0,0,'free',24,100),
  ('max','meetings_recorded',true,0,0,0,0,0,0,'free',24,12),
  ('max','ai_scheduling',true,0,0,0,0,0,0,'free',24,250),
  ('team_pro','meetings_transcription',true,0,0,0,0,0,0,'free',24,180),
  ('team_pro','notes_created',true,0,0,0,0,0,0,'free',24,40),
  ('team_pro','meetings_recorded',true,0,0,0,0,0,0,'free',24,4),
  ('team_pro','ai_scheduling',true,0,0,0,0,0,0,'free',24,60),
  ('team_max','meetings_transcription',true,0,0,0,0,0,0,'free',24,480),
  ('team_max','notes_created',true,0,0,0,0,0,0,'free',24,100),
  ('team_max','meetings_recorded',true,0,0,0,0,0,0,'free',24,12),
  ('team_max','ai_scheduling',true,0,0,0,0,0,0,'free',24,250),
  ('dev','meetings_transcription',true,9999,9999,99999,99,9999,99999,'dev',0,NULL),
  ('dev','youtube_single',true,9999,9999,99999,99,9999,99999,'dev',0,NULL),
  ('dev','youtube_playlist',true,9999,9999,99999,99,9999,99999,'dev',0,NULL),
  ('dev','notes_created',true,0,0,0,0,0,0,'free',24,NULL),
  ('dev','meetings_recorded',true,0,0,0,0,0,0,'free',24,NULL),
  ('dev','ai_scheduling',true,0,0,0,0,0,0,'free',24,NULL);

END
$scholarcal_baseline$;

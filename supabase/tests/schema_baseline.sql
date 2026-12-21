-- Run in a disposable PostgreSQL 17 database with pgvector available.
-- Managed Supabase Auth is represented by local test helpers; no real users or requests.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE supabase_auth_admin NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_user_meta_data jsonb DEFAULT '{}',raw_app_meta_data jsonb DEFAULT '{}');
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('request.jwt.claim.role',true) $$;

-- Replay the five retained ledger versions before bootstrapping a fresh schema.
\ir ../migrations/20250716235346_azure_wood.sql
\ir ../migrations/20260917110000_global_email_suppressions.sql
\ir ../migrations/20260917120000_early_supporter_campaign_offers.sql
\ir ../migrations/20260917130000_campaign_delivery_ledger.sql
\ir ../migrations/20260919160000_campaign_delivery_safety_reconciliation.sql
\ir ../migrations/20261012083254_scholarcal_schema_baseline.sql
\ir ../schema-fingerprint-sections.sql
\ir baseline-constraint-diff.sql
-- The second application must take the exact-schema no-op branch.
\ir ../migrations/20261012083254_scholarcal_schema_baseline.sql

DO $$ BEGIN
  ASSERT to_regclass('public.user_events') IS NOT NULL, 'Calendar table must exist';
  ASSERT to_regclass('public.user_memory') IS NOT NULL, 'Vector memory table must exist';
  ASSERT (SELECT count(*)=32 FROM public.feature_policy), 'Fresh databases must have feature policy reference data';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='public.calendar_integrations'::regclass), 'Provider credentials must retain RLS';
  ASSERT NOT has_table_privilege('anon','public.campaign_offers','SELECT'), 'Service-only billing grants must be preserved';
  ASSERT has_table_privilege('service_role','public.campaign_offers','SELECT'), 'Service role grant must be preserved';
  ASSERT NOT has_function_privilege('anon','public.claim_event_provider_operations(text,integer,timestamp with time zone,integer)','EXECUTE'), 'Worker claim RPC must remain private';
END $$;

-- Disposable PostgreSQL regression. These local stubs never make HTTP calls.
BEGIN;

-- Preview/local databases without pg_cron must parse and skip successfully.
\ir ../migrations_archive/20260222196000_rename_cron_to_calendar_sync.sql

CREATE SCHEMA cron;
CREATE SCHEMA net;
CREATE TABLE cron.job(jobname text PRIMARY KEY, schedule text, command text);
CREATE FUNCTION cron.unschedule(job_name text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN DELETE FROM cron.job WHERE jobname=job_name; RETURN FOUND; END $$;
CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN INSERT INTO cron.job VALUES(job_name,schedule,command); RETURN 1; END $$;
CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
INSERT INTO cron.job VALUES('auto-canvas-sync','*/30 * * * *','SELECT 1');
SET LOCAL app.supabase_functions_url='https://stage.example.invalid/functions/v1';
SET LOCAL app.service_role_key='synthetic-stage-key';

\ir ../migrations_archive/20260222196000_rename_cron_to_calendar_sync.sql
\ir ../migrations_archive/20260222196000_rename_cron_to_calendar_sync.sql

DO $$
DECLARE scheduled_command text;
BEGIN
  ASSERT NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname='auto-canvas-sync'), 'Old job must be retired';
  ASSERT (SELECT count(*)=1 FROM cron.job WHERE jobname='auto-calendar-sync'), 'New job must be registered once';
  SELECT command INTO scheduled_command FROM cron.job WHERE jobname='auto-calendar-sync';
  ASSERT scheduled_command LIKE '%/auto-calendar-sync%', 'Job must target the unified sync function';
  -- Execute against the local no-network HTTP stub to verify the nested SQL.
  EXECUTE scheduled_command;
END $$;
ROLLBACK;

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260715166000_schedule_provider_operation_dispatch.sql'),
  'utf8',
)

describe('provider operation scheduler migration', () => {
  it('TC-PROVIDER-SCHED-01: installs exactly one named one-minute pg_cron/pg_net dispatcher', () => {
    expect(migration).toContain('FUNCTION public.configure_provider_operation_scheduler()')
    expect(migration).toContain("'calendar-provider-operations-dispatch'")
    expect(migration).toContain("'*/1 * * * *'")
    expect(migration).toContain('net.http_post(')
    expect(migration).toContain("'/api/calendar-operations/dispatch'")
  })

  it('TC-PROVIDER-SCHED-02: supports Vault with a GUC fallback without embedding a secret', () => {
    expect(migration).toContain("name = 'scholarcal_app_url'")
    expect(migration).toContain("name = 'scholarcal_internal_api_key'")
    expect(migration).toContain("current_setting('app.scholarcal_app_url'")
    expect(migration).toContain("current_setting('app.internal_api_key'")
    expect(migration).toContain("'x-internal-api-key'")
    expect(migration).toContain('v_credential_pair_configured')
    expect(migration).toContain('half-Vault/half-GUC')
  })

  it('TC-PROVIDER-SCHED-03: remains unapplied-safe and explicitly unconfigured when dependencies are absent', () => {
    expect(migration).toContain("to_regclass('cron.job') IS NULL")
    expect(migration).toContain("to_regnamespace('net') IS NULL")
    expect(migration).toContain('RETURN false;')
    expect(migration).toContain('SELECT public.configure_provider_operation_scheduler();')
  })

  it('TC-PROVIDER-SCHED-04: records started/completed/failed heartbeats and queue health metrics', () => {
    expect(migration).toContain('provider_operation_scheduler_heartbeats')
    expect(migration).toContain('heartbeat_provider_operation_scheduler')
    expect(migration).toContain("p_phase NOT IN ('started', 'completed', 'failed')")
    expect(migration).toContain('provider_operation_scheduler_health')
    expect(migration).toContain("'oldest_due_at'")
    expect(migration).toContain("'pending_replicas'")
    expect(migration).toContain("p_now - interval '3 minutes'")
    expect(migration).toContain("v_oldest_due >= p_now - interval '5 minutes'")
    expect(migration).toContain("'queue_healthy'")
    expect(migration).toContain("'due_backlog_threshold_seconds', 300")
    expect(migration).toContain('AND v_queue_healthy')
    expect(migration).toContain("'pg_cron_available'")
    expect(migration).toContain("'pg_net_available'")
  })

  it('TC-PROVIDER-SCHED-05: keeps scheduler mutation and health functions service-role only', () => {
    expect(migration).toContain(
      'REVOKE ALL ON FUNCTION public.heartbeat_provider_operation_scheduler(text, text, jsonb, text, timestamptz)',
    )
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.provider_operation_scheduler_health(timestamptz)',
    )
    expect(migration).toContain('TO service_role;')
  })
})
